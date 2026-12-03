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
#khLog button[type=submit]{background:#1e3a5f;color:#fff;border-color:#1e3a5f}#khLog .e{color:#c0392b;font-size:12.5px;min-height:16px;margin-top:6px}`;
  document.head.appendChild(css);
  let authBtn = null;
  function paintAuth() {
    if (!document.body) return;
    if (!authBtn) { authBtn = document.createElement('button'); authBtn.id = 'khAuth'; authBtn.type = 'button'; authBtn.addEventListener('click', onAuth); document.body.appendChild(authBtn); }
    authBtn.textContent = canWrite ? '✓ Đang sửa · Đăng xuất' : '🔒 Đăng nhập để sửa';
    authBtn.classList.toggle('on', canWrite);
    const rb = document.getElementById('bRestore'); if (rb) rb.classList.toggle('hide', !canWrite);
  }
  async function onAuth() {
    if (canWrite) { if (!confirm('Đăng xuất khỏi chế độ sửa?')) return; await fetch('/api/logout', { method: 'POST', headers: H }); location.reload(); return; }
    const w = document.createElement('div'); w.id = 'khLog';
    w.innerHTML = `<form><h3>Đăng nhập để sửa</h3><p>Nhập mật khẩu sửa dữ liệu (do người quản trị đặt trên Vercel).</p><input type="password" autocomplete="current-password" placeholder="Mật khẩu" required><div class="e"></div><div class="r"><button type="button" data-x>Hủy</button><button type="submit">Đăng nhập</button></div></form>`;
    document.body.appendChild(w); const inp = w.querySelector('input'); inp.focus();
    w.addEventListener('click', e => { if (e.target === w || e.target.closest('[data-x]')) w.remove(); });
    w.querySelector('form').addEventListener('submit', async e => {
      e.preventDefault(); const b = w.querySelector('[type=submit]'); b.disabled = true;
      try { await api('/api/login', { password: inp.value }); location.reload(); }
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
