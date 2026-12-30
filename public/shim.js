/* KHMS X.ĐK — lớp thay thế "claude.use(...)" để trang chạy độc lập trên Vercel.
   db  → /api/state (đọc, tự cập nhật mỗi vài giây) + /api/write (ghi)
   assets → Vercel Blob (tải thẳng từ trình duyệt) ; /_blob/<id> → tệp
   downloads → tải tệp về máy ; user → đăng nhập bằng mật khẩu sửa */
(function () {
  'use strict';
  const POLL_MS = 5000;
  const H = { 'Content-Type': 'application/json', 'x-khms': '1' };
  let cols = null, rev = -1, canWrite = false, loading = null;
  const colSubs = new Map(), docSubs = new Map(), errSubs = new Set();

  const err = (message, code) => Object.assign(new Error(message), { code });
  async function api(path, body) {
    const r = await fetch(path, { method: 'POST', headers: H, body: JSON.stringify(body || {}), credentials: 'same-origin' });
    let j = {}; try { j = await r.json(); } catch (e) { }
    if (r.status === 401) { canWrite = false; paintAuth(); throw err('Cần đăng nhập để sửa dữ liệu — bấm “🔒 Đăng nhập” ở góc dưới bên trái.', 'unauthenticated'); }
    if (!r.ok) throw err(j.error || ('Lỗi máy chủ ' + r.status), 'server');
    return j;
  }

  /* ---------------- dữ liệu ---------------- */
  function snapCol(col) {
    const o = (cols && cols[col]) || {};
    const docs = Object.keys(o).map(id => ({ id, exists: true, data: () => JSON.parse(JSON.stringify(o[id].data || {})) }));
    return { docs, size: docs.length, empty: !docs.length, metadata: { fromCache: false }, forEach: f => docs.forEach(f) };
  }
  function snapDoc(path) {
    const [col, id] = path.split('/'); const e = cols && cols[col] && cols[col][id];
    return { id, exists: !!e, data: () => e ? JSON.parse(JSON.stringify(e.data || {})) : undefined, metadata: { fromCache: false } };
  }
  function emit() {
    for (const [col, set] of colSubs) { const s = snapCol(col); set.forEach(cb => { try { cb(s); } catch (e) { console.error(e); } }); }
    for (const [path, set] of docSubs) { const s = snapDoc(path); set.forEach(cb => { try { cb(s); } catch (e) { console.error(e); } }); }
  }
  async function refresh(force) {
    if (loading) return loading;
    loading = (async () => {
      try {
        const r = await fetch('/api/state' + (force || !cols ? '' : '?rev=' + rev), { cache: 'no-store', credentials: 'same-origin' });
        if (!r.ok) throw err('Không đọc được dữ liệu (' + r.status + ')', 'unavailable');
        const j = await r.json();
        if (j.canWrite !== canWrite) { canWrite = !!j.canWrite; paintAuth(); }
        if (!j.same) { cols = j.cols; rev = j.rev; emit(); }
      } catch (e) { if (!cols) errSubs.forEach(f => { try { f(e); } catch (_) { } }); }
      finally { loading = null; }
    })();
    return loading;
  }
  setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, POLL_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });

  function localApply(op, path, data) {
    const [col, id] = path.split('/'); if (!cols) return;
    cols[col] = cols[col] || {};
    if (op === 'delete') delete cols[col][id];
    else if (op === 'update') cols[col][id] = { data: { ...((cols[col][id] || {}).data || {}), ...data } };
    else cols[col][id] = { data };
    emit();
  }
  async function writeOp(op, path, data) {
    const clean = data === undefined ? undefined : JSON.parse(JSON.stringify(data));
    const j = await api('/api/write', { ops: [{ op, path, data: clean }] });
    localApply(op, path, clean); rev = -1; // buộc lần đọc sau lấy bản đầy đủ
    refresh(true);
    return j;
  }
  const db = {
    collection(col) {
      return {
        onSnapshot(cb, onErr) {
          if (!colSubs.has(col)) colSubs.set(col, new Set());
          colSubs.get(col).add(cb); if (onErr) errSubs.add(onErr);
          if (cols) setTimeout(() => cb(snapCol(col))); else refresh();
          return () => { colSubs.get(col).delete(cb); if (onErr) errSubs.delete(onErr); };
        },
        doc: id => db.doc(col + '/' + id)
      };
    },
    doc(path) {
      return {
        id: path.split('/')[1],
        set: data => writeOp('set', path, data),
        update: data => writeOp('update', path, data),
        delete: () => writeOp('delete', path),
        async get() { await refresh(); return snapDoc(path); },
        onSnapshot(cb) {
          if (!docSubs.has(path)) docSubs.set(path, new Set());
          docSubs.get(path).add(cb);
          if (cols) setTimeout(() => cb(snapDoc(path))); else refresh();
          return () => docSubs.get(path).delete(cb);
        }
      };
    }
  };

  /* ---------------- tệp đính kèm (Vercel Blob) ---------------- */
  let blobLib = null;
  const loadBlob = () => blobLib || (blobLib = import('https://esm.sh/@vercel/blob@2.9.0/client'));
  const newId = () => 'f' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
  async function uploadBlob(blob, id, type, name) {
    if (!canWrite) throw err('Cần đăng nhập để tải tệp lên.', 'unauthenticated');
    const { upload } = await loadBlob();
    const safe = String(name || id).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w.-]+/g, '_').slice(-80) || id;
    const r = await upload('khms/' + id + '-' + safe, blob, { access: 'public', handleUploadUrl: '/api/upload', contentType: type || blob.type || 'application/octet-stream', multipart: blob.size > 8 * 1024 * 1024 });
    await api('/api/blob-register', { id, url: r.url });
    return { id };
  }
  const assets = {
    upload: (blob, opt) => uploadBlob(blob, newId(), (opt && opt.type) || blob.type, blob.name),
    async delete(id) { await api('/api/blob-register', { id, remove: true }); }
  };

  /* ---------------- tải về ---------------- */
  const downloads = {
    async save({ filename, data }) {
      const b = data instanceof Blob ? data : new Blob([data]);
      const u = URL.createObjectURL(b), a = document.createElement('a');
      a.href = u; a.download = filename || 'tep'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 60000);
    }
  };

  /* ---------------- thống kê truy cập ---------------- */
  let vid = ''; try { vid = localStorage.getItem('khms-vid') || ''; if (!/^[\w-]{6,40}$/.test(vid)) { vid = 'v' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); localStorage.setItem('khms-vid', vid); } } catch (e) { vid = ''; }
  (() => { return;   /* đã bỏ thống kê truy cập */
    let hid = '', acc = 0;
    try { hid = sessionStorage.getItem('khms-hid') || ''; acc = +sessionStorage.getItem('khms-dur') || 0; } catch (e) { }
    if (!hid) {
      hid = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      try { sessionStorage.setItem('khms-hid', hid); sessionStorage.setItem('khms-dur', '0'); } catch (e) { }
      fetch('/api/hit', { method: 'POST', headers: H, body: JSON.stringify({ vid, hid }), keepalive: true }).catch(() => { });
    }
    // thời lượng xem = thời gian trang thực sự hiển thị trên màn hình (cộng dồn trong cùng tab)
    let since = document.visibilityState === 'visible' ? Date.now() : 0, sent = -1;
    const total = () => Math.round(acc + (since ? (Date.now() - since) / 1000 : 0));
    const send = () => { const d = total(); try { sessionStorage.setItem('khms-dur', String(d)); } catch (e) { } if (d === sent) return; sent = d; fetch('/api/hit', { method: 'POST', headers: H, body: JSON.stringify({ hid, dur: d }), keepalive: true }).catch(() => { }); };
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { if (!since) since = Date.now(); } else { if (since) { acc += (Date.now() - since) / 1000; since = 0; } send(); } });
    addEventListener('pagehide', send);
    setTimeout(send, 15000); setInterval(() => { if (since) send(); }, 60000);
  })();

  /* ---------------- người dùng / đăng nhập ---------------- */
  const user = { async id() { await refresh(); return canWrite ? 'editor' : null; }, async can(p) { await refresh(); return p === 'data.write' ? canWrite : true; } };

  const css = document.createElement('style');
  css.textContent = `#khAuth{position:fixed;left:12px;bottom:12px;z-index:9000;font:600 12px/1 system-ui,sans-serif;background:#1e3a5f;color:#fff;border:0;border-radius:999px;padding:9px 14px;box-shadow:0 4px 14px rgba(0,0,0,.18);cursor:pointer}
#khAuth.on{background:#fff;color:#1e3a5f;border:1px solid #c5ccd8}
body.shooting #khAuth{display:none!important}
#khLog{position:fixed;inset:0;z-index:9500;background:rgba(15,25,40,.45);display:flex;align-items:center;justify-content:center;padding:16px}
#khLog form{background:#fff;border-radius:14px;padding:20px;width:min(340px,100%);font:14px system-ui,sans-serif;color:#1e2a3a;box-shadow:0 20px 50px rgba(0,0,0,.25)}
#khLog h3{margin:0 0 6px;font-size:16px}#khLog p{margin:0 0 12px;color:#5b6b80;font-size:13px}
#khLog input{width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #c5ccd8;border-radius:8px;font-size:15px}
#khLog .r{display:flex;gap:8px;justify-content:flex-end;margin-top:14px}
#khLog button{padding:8px 14px;border-radius:8px;border:1px solid #c5ccd8;background:#fff;cursor:pointer;font-weight:600}
#khLog button[type=submit]{background:#1e3a5f;color:#fff;border-color:#1e3a5f}#khLog .e{color:#c0392b;font-size:12.5px;min-height:16px;margin-top:6px}
#khStatB{position:fixed;bottom:12px;z-index:9000;font:600 12px/1 system-ui,sans-serif;background:#0c8a80;color:#fff;border:0;border-radius:999px;padding:9px 14px;box-shadow:0 4px 14px rgba(0,0,0,.18);cursor:pointer}
body.shooting #khStatB{display:none!important}body:has(.ovl,.modal,#khStat) #khStatB{display:none}
#khStat{position:fixed;inset:0;z-index:9500;background:rgba(15,25,40,.45);display:flex;align-items:center;justify-content:center;padding:16px;font:14px/1.4 system-ui,sans-serif;color:#12302c}
#khStat .bx{background:#fff;border-radius:16px;width:min(760px,100%);max-height:calc(100dvh - 32px);overflow:auto;box-shadow:0 20px 50px rgba(0,0,0,.25);padding:18px 20px 20px}
#khStat .hd{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:12px}#khStat h3{margin:0;font-size:17px}
#khStat .x{border:1px solid #c9d8d4;background:#fff;border-radius:8px;width:32px;height:32px;font-size:18px;cursor:pointer;line-height:1}
#khStat .g{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
#khStat .c{border:1.5px solid #0c8a80;border-radius:12px;padding:10px 12px;background:#f3fbf9}
#khStat .c h4{margin:0 0 6px;font-size:12.5px;color:#0c8a80;text-transform:uppercase;letter-spacing:.03em}
#khStat .row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;padding:2px 0;font-size:13px;color:#4c625d}#khStat .row b{font-size:20px;color:#12302c;font-variant-numeric:tabular-nums}
#khStat .row.s b{font-size:14px}
#khStat .sec{margin-top:16px}#khStat .sec h5{margin:0 0 8px;font-size:13.5px}
#khStat .ch{display:grid;grid-template-columns:repeat(14,minmax(0,1fr));gap:4px;align-items:end;height:130px;padding-top:16px;border-bottom:1px solid #dbe8e4}
#khStat .col{display:flex;flex-direction:column;justify-content:flex-end;align-items:center;height:100%;position:relative}
#khStat .bar{width:70%;max-width:26px;border-radius:5px 5px 0 0;background:#9fd9cf;position:relative;min-height:2px}#khStat .bar i{position:absolute;left:0;right:0;bottom:0;background:#0c8a80;border-radius:5px 5px 0 0}
#khStat .col span{position:absolute;top:-16px;font-size:10.5px;font-weight:700;color:#12302c}
#khStat .xl{display:grid;grid-template-columns:repeat(14,minmax(0,1fr));gap:4px;font-size:10px;color:#6b807b;text-align:center;margin-top:3px}
#khStat .lg{display:flex;gap:14px;font-size:12px;color:#4c625d;margin-top:6px}#khStat .lg i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:5px;vertical-align:-1px}
#khStat table{width:100%;border-collapse:collapse;font-size:12.5px}#khStat th,#khStat td{text-align:left;padding:6px 6px;border-bottom:1px solid #e6efec;white-space:nowrap}#khStat th{color:#5d736e;font-weight:600;font-size:11.5px}
#khStat .tw{overflow:auto;max-height:260px;border:1px solid #e6efec;border-radius:10px}#khStat .ok{color:#0c8a80;font-weight:700}#khStat .no{color:#d9452b;font-weight:700}
#khStat .nt{font-size:11.5px;color:#6b807b;margin-top:10px}
#khStat table{min-width:0!important;width:100%!important;table-layout:auto!important}#khStat th,#khStat td{width:auto!important;min-width:0!important;position:static!important;background:none!important}#khStat thead th{background:#f3fbf9!important;position:sticky!important;top:0}
@media (max-width:640px){#khStat{padding:8px}#khStat .bx{padding:14px}#khStat .g{grid-template-columns:1fr}#khStat .c{display:grid;grid-template-columns:1fr 1fr;column-gap:14px;padding:9px 12px}#khStat .c h4{grid-column:1/-1;margin-bottom:2px}#khStat .row{flex-direction:column-reverse;align-items:flex-start;gap:0;font-size:12px;padding:3px 0}#khStat .row b,#khStat .row.s b{font-size:18px}#khStat .row.s b{font-size:15px}#khStat .ch,#khStat .xl{grid-template-columns:repeat(7,minmax(0,1fr))}#khStat .col.o,#khStat .xl .o{display:none}#khStatB{padding:8px 12px}}
#khAuth i,#khStatB i{font-style:normal}#khStatB[hidden]{display:none!important}
#khAuth,#khStatB{left:12px!important;min-width:38px;height:38px;padding:0 11px!important;display:inline-flex;align-items:center;justify-content:center;font-size:15px!important;line-height:1;opacity:.94;transition:opacity .15s,box-shadow .15s}
#khAuth{bottom:12px!important}#khStatB{bottom:58px!important}
#khAuth .t,#khStatB .t{display:inline-block;max-width:0;overflow:hidden;white-space:pre;font-size:12.5px;font-weight:600;transition:max-width .25s ease}
#khAuth:hover .t,#khStatB:hover .t,#khAuth:focus-visible .t,#khStatB:focus-visible .t{max-width:220px}
#khAuth:hover,#khStatB:hover{opacity:1;box-shadow:0 6px 18px rgba(0,0,0,.22)}
@media (hover:none){#khAuth .t,#khStatB .t{display:none}#khAuth,#khStatB{width:38px;padding:0!important}}
@media (prefers-color-scheme:dark){#khStat .bx{background:#15211f;color:#e6f2ef}#khStat .c{background:#132522}#khStat .row b{color:#e6f2ef}#khStat .col span{color:#e6f2ef}#khStat .x{background:#15211f;color:#e6f2ef}}`;
  document.head.appendChild(css);
  let authBtn = null;
  function paintAuth() {
    if (!document.body) return;
    if (!authBtn) { authBtn = document.createElement('button'); authBtn.id = 'khAuth'; authBtn.type = 'button'; authBtn.addEventListener('click', onAuth); document.body.appendChild(authBtn); }
    authBtn.innerHTML = canWrite ? '<i>✓</i><span class="t"> Đang sửa · Đăng xuất</span>' : '<i>🔒</i><span class="t"> Đăng nhập để sửa</span>'; authBtn.title = canWrite ? 'Đang sửa · bấm để đăng xuất' : 'Đăng nhập để sửa'; authBtn.setAttribute('aria-label', authBtn.title);
    authBtn.classList.toggle('on', canWrite);
    const rb = document.getElementById('bRestore'); if (rb) rb.classList.toggle('hide', !canWrite);
    let sb = document.getElementById('khStatB');
    if (false && canWrite && !sb) { sb = document.createElement('button'); sb.id = 'khStatB'; sb.type = 'button'; sb.innerHTML = '<i>📊</i><span class="t"> Thống kê truy cập</span>'; sb.title = 'Thống kê truy cập'; sb.setAttribute('aria-label', 'Thống kê truy cập'); sb.addEventListener('click', openStats); document.body.appendChild(sb); }
    if (sb) sb.remove();
  }
  const fmtD = d => d.slice(8, 10) + '/' + d.slice(5, 7);
  const dow = d => ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(d + 'T00:00:00Z').getUTCDay()];
  const escH = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  async function openStats() {
    if (document.getElementById('khStat')) return;
    const w = document.createElement('div'); w.id = 'khStat'; w.setAttribute('role', 'dialog'); w.setAttribute('aria-label', 'Thống kê truy cập');
    w.innerHTML = '<div class="bx"><div class="hd"><h3>Thống kê truy cập</h3><button class="x" type="button" data-x aria-label="Đóng">×</button></div><p>Đang tải…</p></div>';
    document.body.appendChild(w);
    const close = () => { w.remove(); document.removeEventListener('keydown', esc, true); };
    const esc = e => { if (e.key === 'Escape') { e.stopImmediatePropagation(); e.preventDefault(); close(); } };
    document.addEventListener('keydown', esc, true);
    w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-x]')) close(); });
    let j; try { const r = await fetch('/api/stats', { cache: 'no-store', credentials: 'same-origin' }); j = await r.json(); if (!r.ok) throw new Error(j.error || r.status); }
    catch (x) { w.querySelector('p').textContent = 'Không tải được thống kê: ' + x.message; return; }
    const D = j.days, T = D[D.length - 1], Y = D[D.length - 2] || {}, W = D.slice(-7), sum = (a, k) => a.reduce((s, x) => s + x[k], 0);
    const last = D.slice(-14), mx = Math.max(1, ...last.map(x => Math.max(x.uv, x.lu)));
    const card = (t, rows) => `<div class="c"><h4>${t}</h4>${rows.map(([l, v, sm]) => `<div class="row${sm ? ' s' : ''}"><span>${l}</span><b>${v}</b></div>`).join('')}</div>`;
    const bars = last.map((x, i) => `<div class="col${i < 7 ? ' o' : ''}" title="${fmtD(x.d)}: ${x.uv} người truy cập · ${x.visits} lượt mở · ${x.lu} người đăng nhập sửa"><span>${x.uv || ''}</span><div class="bar" style="height:${x.uv / mx * 100}%"><i style="height:${x.uv ? x.lu / x.uv * 100 : 0}%"></i></div></div>`).join('');
    const xl = last.map((x, i) => `<div class="${i < 7 ? 'o' : ''}">${dow(x.d)}<br>${fmtD(x.d)}</div>`).join('');
    const fdur = x => x == null ? '—' : x < 60 ? x + ' giây' : x < 3600 ? Math.floor(x / 60) + ' phút' + (x % 60 && x < 600 ? ' ' + (x % 60) + ' giây' : '') : Math.floor(x / 3600) + ' giờ ' + Math.round(x % 3600 / 60) + ' phút';
    const logged = new Set(j.log.filter(e => e.ok && e.vid).map(e => e.vid));
    const vToday = (j.visits || []).filter(v => new Date(v.t + 7 * 3600e3).toISOString().slice(0, 10) === T.d && v.dur != null), v7 = (j.visits || []).filter(v => v.t > Date.now() - 7 * 864e5 && v.dur != null);
    const avg = a => a.length ? Math.round(a.reduce((s, v) => s + v.dur, 0) / a.length) : null;
    const vrows = (j.visits || []).map(v => { const t = new Date(v.t + 7 * 3600e3).toISOString(); return `<tr><td>${t.slice(8, 10)}/${t.slice(5, 7)} ${t.slice(11, 16)}</td><td><b>${fdur(v.dur)}</b></td><td>${escH(v.dev)}</td><td>${escH([v.br, v.os].filter(Boolean).join(' · '))}</td><td>${escH(v.city || '')}</td><td>${escH(v.vid ? '#' + v.vid : '')}${v.vid && logged.has(v.vid) ? ' <span class="ok" title="Máy này từng đăng nhập sửa">✓ sửa</span>' : ''}</td></tr>`; }).join('') || '<tr><td colspan="6">Chưa có lượt truy cập nào được ghi nhận.</td></tr>';
    const rows = j.log.map(e => { const t = new Date(e.t + 7 * 3600e3).toISOString(); return `<tr><td>${t.slice(8, 10)}/${t.slice(5, 7)} ${t.slice(11, 16)}</td><td class="${e.ok ? 'ok' : 'no'}">${e.ok ? '✓ Thành công' : '✗ Sai mật khẩu'}</td><td>${escH(e.dev)}</td><td>${escH([e.br, e.os].filter(Boolean).join(' · '))}</td><td>${escH(e.city || '')}</td><td>${escH(e.vid ? '#' + e.vid : '')}</td></tr>`; }).join('') || '<tr><td colspan="6">Chưa có lượt đăng nhập nào được ghi nhận.</td></tr>';
    w.querySelector('.bx').innerHTML = `<div class="hd"><h3>Thống kê truy cập</h3><button class="x" type="button" data-x aria-label="Đóng">×</button></div>
      <div class="g">
        ${card('Hôm nay · ' + fmtD(T.d), [['Người truy cập', T.uv], ['Người đăng nhập sửa', T.lu], ['Lượt mở trang', T.visits, 1], ['Lượt đăng nhập', T.logins, 1], ['Xem trung bình / lượt', fdur(avg(vToday)), 1]])}
        ${card('7 ngày qua', [['Người truy cập', j.week.uv], ['Người đăng nhập sửa', j.week.lu], ['Lượt mở trang', sum(W, 'visits'), 1], ['Lượt đăng nhập', sum(W, 'logins'), 1], ['Xem trung bình / lượt', fdur(avg(v7)), 1]])}
        ${card('30 ngày qua', [['Người truy cập', j.month.uv], ['Người đăng nhập sửa', j.month.lu], ['Lượt mở trang', sum(D, 'visits'), 1], ['Đăng nhập sai', sum(D, 'fails'), 1]])}
      </div>
      <div class="sec"><h5>Người truy cập theo ngày</h5><div class="ch">${bars}</div><div class="xl">${xl}</div>
        <div class="lg"><span><i style="background:#9fd9cf"></i>Người truy cập</span><span><i style="background:#0c8a80"></i>Trong đó đăng nhập sửa</span></div></div>
      <div class="sec"><h5>Lịch sử truy cập gần đây</h5><div class="tw"><table><thead><tr><th>Giờ vào</th><th>Thời gian xem</th><th>Thiết bị</th><th>Trình duyệt</th><th>Nơi</th><th>Mã máy</th></tr></thead><tbody>${vrows}</tbody></table></div></div>
      <div class="sec"><h5>Lịch sử đăng nhập gần đây</h5><div class="tw"><table><thead><tr><th>Thời gian</th><th>Kết quả</th><th>Thiết bị</th><th>Trình duyệt</th><th>Nơi</th><th>Mã máy</th></tr></thead><tbody>${rows}</tbody></table></div></div>
      <p class="nt">“Người” được đếm theo từng trình duyệt/thiết bị (mỗi máy tính hoặc điện thoại tính là 1 người, kể cả mở nhiều lần trong ngày). Vì mọi người dùng chung một mật khẩu nên không phân biệt được tên; “Mã máy” giúp nhận ra cùng một thiết bị. “Thời gian xem” là lúc trang thực sự hiện trên màn hình (chuyển sang ứng dụng khác thì không tính), cập nhật mỗi phút nên lượt đang mở có thể còn tăng thêm. Lịch sử truy cập bắt đầu ghi từ khi cập nhật bản này; hôm qua: ${Y.uv || 0} người truy cập.</p>`;
  }
  async function onAuth() {
    if (canWrite) { if (!confirm('Đăng xuất khỏi chế độ sửa?')) return; await fetch('/api/logout', { method: 'POST', headers: H }); location.reload(); return; }
    const w = document.createElement('div'); w.id = 'khLog';
    w.innerHTML = `<form><h3>Đăng nhập để sửa</h3><p>Nhập mật khẩu sửa dữ liệu (do người quản trị đặt trên Vercel).</p><input type="password" autocomplete="current-password" placeholder="Mật khẩu" required><div class="e"></div><div class="r"><button type="button" data-x>Hủy</button><button type="submit">Đăng nhập</button></div></form>`;
    document.body.appendChild(w); const inp = w.querySelector('input'); inp.focus();
    w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-x]')) w.remove(); });
    w.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const b = w.querySelector('[type=submit]'); b.disabled = true;
      try { await api('/api/login', { password: inp.value, vid }); location.reload(); }
      catch (x) { w.querySelector('.e').textContent = x.message; b.disabled = false; inp.select(); }
    });
  }

  /* ---------------- khôi phục từ tệp sao lưu ---------------- */
  const MIME = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', txt: 'text/plain', csv: 'text/csv', doc: 'application/msword', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xls: 'application/vnd.ms-excel', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', ppt: 'application/vnd.ms-powerpoint', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: 'application/zip' };
  window.khmsRestore = async function (file, onStep) {
    if (!canWrite) throw err('Hãy đăng nhập trước.', 'unauthenticated');
    const b = JSON.parse(await file.text());
    if (!b || b.app !== 'khms-xdk' || !b.cols) throw err('Đây không phải tệp sao lưu KHMS.', 'bad');
    const items = b.cols.khms_items || {}, files = b.files || {};
    const list = []; for (const id in items) for (const f of (items[id].files || [])) list.push(f);
    let n = 0, miss = 0;
    for (const f of list) {
      onStep && onStep(`Đang tải tệp ${++n}/${list.length}: ${f.name || ''}`);
      const b64 = files[f.id]; if (!b64) { miss++; continue; }
      const bin = atob(b64), u8 = new Uint8Array(bin.length); for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
      const ext = String(f.name || '').split('.').pop().toLowerCase();
      await uploadBlob(new Blob([u8], { type: MIME[ext] || 'application/octet-stream' }), f.id, MIME[ext], f.name);
      f.mode = 'raw'; delete f.chunks; f.size = u8.length;
    }
    for (const id in items) items[id].files = (items[id].files || []).filter(f => files[f.id]);
    onStep && onStep('Đang ghi dữ liệu…');
    await api('/api/restore', { app: b.app, cols: b.cols });
    await refresh(true);
    return { orders: Object.keys(b.cols.khms_orders || {}).length, items: Object.keys(items).length, files: list.length - miss, miss };
  };

  window.claude = window.claude || {};
  window.claude.use = async function (name) {
    if (name === 'db') return db;
    if (name === 'assets') return assets;
    if (name === 'downloads') return downloads;
    if (name === 'user') return user;
    return null;
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paintAuth); else paintAuth();
})();
