// Tài khoản Planner cho trang Quản lý tồn kho: đăng nhập, xem phiên, sửa số liệu mã của mình, nhật ký cập nhật.
import crypto from 'node:crypto';
import { pipeline, redis, key, json, sameOrigin, canWrite, clientInfo, makeCookie as makeEditCookie } from './_lib.js';
import { SEED } from './_kho_seed.js';

// Mặc định (mật khẩu đã băm). Có thể thay bằng biến môi trường KHO_USERS = "user:matkhau:Tên Planner;user2:..."
const DEF = {   // chỉ giữ duy nhất tài khoản quản trị admindieukhien (đã bỏ các tài khoản Planner và dieukhien)
  admindieukhien: { pl: 'admin', salt: '21940fcaebaf5021', hash: '0e79a1b681f91c2bf15640b33e9793043f4c913992dc51ad5f9e1b9a4d7bd021' }
};
function users() { return DEF; }   // chỉ admindieukhien / admin123 (bỏ qua KHO_USERS)
export function checkUser(u, p) {
  const rec = users()[String(u || '').trim().toLowerCase()];
  if (!rec) return null;
  let ok = false;
  if (rec.pass !== undefined) { const a = crypto.createHash('sha256').update(String(p || '')).digest(), b = crypto.createHash('sha256').update(rec.pass).digest(); ok = crypto.timingSafeEqual(a, b); }
  else { const h = crypto.scryptSync(String(p || ''), rec.salt, 32, { N: 16384, r: 8, p: 1 }); ok = crypto.timingSafeEqual(h, Buffer.from(rec.hash, 'hex')); }
  if (!ok) return null;
  const user = String(u).trim().toLowerCase();
  return rec.pl === 'admin' ? { role: 'editor', user, pl: '' } : { role: 'planner', user, pl: rec.pl };
}
const SECRET = process.env.SESSION_SECRET || process.env.EDIT_PASSWORD || 'dev-secret';
const sign = v => crypto.createHmac('sha256', 'kho|' + SECRET).update(v).digest('base64url');
export function makeCookie(user, days = 30) {
  const exp = Date.now() + days * 864e5, v = user + '.' + exp;
  return `khms_k=${v}.${sign(v)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${days * 86400}`;
}
function session(req) {
  const k = sessionK(req); if (k) return k;
  if (canWrite(req)) return { role: 'editor', user: 'admindieukhien', pl: '' };   // đăng nhập ở trang 1 = admindieukhien cho cả 4 trang
  return null;
}
export function sessionK(req) {
  const m = /(?:^|;\s*)khms_k=([^;]+)/.exec(req.headers.get('cookie') || '');
  if (!m) return null;
  const p = m[1].split('.'); if (p.length !== 3) return null;
  const v = p[0] + '.' + p[1], a = Buffer.from(sign(v)), b = Buffer.from(p[2]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b) || +p[1] < Date.now()) return null;
  const rec = users()[p[0]]; if (!rec) return null;
  return rec.pl === 'admin' ? { role: 'editor', user: p[0], pl: '' } : { role: 'planner', user: p[0], pl: rec.pl };
}
const FIELDS = { dx: 3, kk: 5, kdm: 6 };   // SL cuối kỳ = BDSC + ĐM (tự tính trên trang)
const PLS = ['Lý Ngọc Lĩnh', 'Võ Quang Minh', 'Nguyễn Thanh Hải', 'Planner Điều khiển'];
async function baseRow(code) {
  try {
    const raw = await redis('HGET', key('col:khms_settings'), 'kho2026');
    if (raw) { const d = JSON.parse(raw).data || {}; const r = (d.rows || []).find(x => x[0] === code); const sp = d.stock && d.stock[code]; if (r) return { pl: r[2], kh: +r[3] || 0, pr: +r[4] || 0, dx: sp && sp[2] != null ? +sp[2] || 0 : +r[5] || 0, ck: +r[6] || 0, kk: sp ? +sp[0] || 0 : +r[12] || 0, kdm: sp ? +sp[1] || 0 : +r[13] || 0, at: +d.updatedAt || 0, sAt: +d.stockAt || 0 }; return null; }
  } catch { }
  const s = SEED[code]; if (!s) return null;
  return { pl: s[0], kh: s[1], pr: s[2], dx: s[3], ck: s[4], kk: s[5], kdm: s[6], at: 0 };
}
const tries = globalThis.__khoTries || (globalThis.__khoTries = new Map());

export async function GET(req) {
  const me = session(req);
  const [ed, lg, tlr] = await pipeline([['HGETALL', key('kho:edits')], ['LRANGE', key('kho:log'), 0, 2999], ['HGETALL', key('kho:tl')]]);
  const tl = {}; const ta = tlr || []; for (let i = 0; i < ta.length; i += 2) { try { tl[ta[i]] = JSON.parse(ta[i + 1]); } catch { } }
  const edits = {}; const a = ed || []; for (let i = 0; i < a.length; i += 2) { try { edits[a[i]] = JSON.parse(a[i + 1]); } catch { } }
  const log = (lg || []).map(x => { try { return typeof x === 'string' ? JSON.parse(x) : x; } catch { return null; } }).filter(Boolean);
  return json({ me, edits, log, tl });
}

export async function POST(req) {
  if (!sameOrigin(req)) return json({ error: 'Yêu cầu không hợp lệ.' }, 403);
  let b = {}; try { b = await req.json(); } catch { }
  if (b.action === 'logout') { const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); h.append('Set-Cookie', 'khms_k=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0'); h.append('Set-Cookie', 'khms_s=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0'); return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h }); }
  if (b.action === 'login') {
    const ip = req.headers.get('x-forwarded-for') || 'x', t = tries.get(ip) || { n: 0, at: 0 };
    if (t.n >= 8 && Date.now() - t.at < 10 * 60e3) return json({ error: 'Sai quá nhiều lần, thử lại sau 10 phút.' }, 429);
    const u = checkUser(b.user, b.password);
    try { await pipeline([['LPUSH', key('auth:log'), JSON.stringify({ t: Date.now(), ok: !!u, vid: 'kho:' + String(b.user || '').slice(0, 20), ...clientInfo(req) })], ['LTRIM', key('auth:log'), 0, 499]]); } catch { }
    if (!u) { tries.set(ip, { n: t.n + 1, at: Date.now() }); await new Promise(r => setTimeout(r, 600)); return json({ error: 'Tên đăng nhập hoặc mật khẩu không đúng.' }, 401); }
    tries.delete(ip);
    const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    h.append('Set-Cookie', makeCookie(u.user));
    if (u.role === 'editor') h.append('Set-Cookie', makeEditCookie());   // admin dùng chung cho cả trang Kế hoạch mua sắm
    return new Response(JSON.stringify({ ok: true, me: u }), { status: 200, headers: h });
  }
  /* Trang 3 – Rà soát tối ưu hóa VT ĐK: Planner chọn Đề xuất / ghi chú cho từng dòng (khóa = STT) */
  const RY = /^20\d\d$/.test(String(b.y || '')) && String(b.y) !== '2026' ? String(b.y) : '';
  const rsK = n => key(RY ? n + ':' + RY : n);
  if (b.action === 'rsyears') {
    const ys = await redis('SMEMBERS', key('rs:years')) || [];
    return json({ years: ['2026', ...ys.filter(y => y !== '2026')].sort() });
  }
  if (b.action === 'rsaddyear') {
    const me = session(req); if (!me || me.role !== 'editor') return json({ error: 'Chỉ admindieukhien mới được thêm năm rà soát.' }, 403);
    const y = String(b.y || ''); if (!/^20\d\d$/.test(y)) return json({ error: 'Năm không hợp lệ.' }, 400);
    await redis('SADD', key('rs:years'), y); return json({ ok: true });
  }
  if (b.action === 'rsbaseget') {
    if (!RY) return json({ rows: null });
    const raw = await redis('GET', rsK('rs:base')); let d = null; try { d = raw ? JSON.parse(raw) : null; } catch { }
    return json({ d });
  }
  if (b.action === 'rsbase') {
    const me = session(req); if (!me || me.role !== 'editor') return json({ error: 'Chỉ admindieukhien mới được Import danh sách rà soát.' }, 403);
    if (!RY) return json({ error: 'Năm 2026 dùng danh sách gốc, không thay được.' }, 400);
    const rows = Array.isArray(b.rows) ? b.rows.slice(0, 20000) : []; if (!rows.length) return json({ error: 'File không có dòng nào.' }, 400);
    const d = { asOf: String(b.asOf || '').slice(0, 40), src: String(b.src || '').slice(0, 120), due: String(b.due || '').slice(0, 40), rows: rows.map(r => Array.isArray(r) ? r.slice(0, 11).map(x => typeof x === 'number' ? x : String(x ?? '').normalize('NFC').slice(0, 300)) : []) };
    await pipeline([['SET', rsK('rs:base'), JSON.stringify(d)], ['SADD', key('rs:years'), RY]]);
    return json({ ok: true, n: d.rows.length });
  }
  if (b.action === 'rsget') {
    const a = await redis('HGETALL', rsK('rs:edits')) || []; const e = {};
    for (let i = 0; i < a.length; i += 2) { try { e[a[i]] = JSON.parse(a[i + 1]); } catch { } }
    return json({ e, me: session(req) });
  }
  if (b.action === 'rsset') {
    const me = session(req); if (!me) return json({ error: 'Cần đăng nhập tài khoản Planner để nhập rà soát.' }, 401);
    const stt = String(b.stt || ''), f = String(b.field || ''); let v = String(b.value ?? '').normalize('NFC').trim().slice(0, 500);
    if (!/^\d{1,6}$/.test(stt)) return json({ error: 'Dòng không hợp lệ.' }, 400);
    if (!['o', 'k', 'p', 'q', 'z', 'a', 'mt', 'dv', 'sty', 'ct', 'kp', 'mp', 'ha', 'nh'].includes(f)) return json({ error: 'Cột không hợp lệ.' }, 400);
    if ((f === 'ct' || f === 'mp') && v && !/^x$/i.test(v)) return json({ error: 'Cột này chỉ nhập X hoặc để trống.' }, 400);
    if (f === 'kp') { v = v.replace('%', '').replace(',', '.').trim(); if (v && !(/^\d+(\.\d+)?$/.test(v) && +v <= 100)) return json({ error: 'Kém PC nhập % từ 0 đến 100.' }, 400); }
    if (f === 'a') { v = v.replace(/\s/g, '').replace(',', '.'); if (v && !/^\d+(\.\d+)?$/.test(v)) return json({ error: 'SL tồn kho thực tế phải là số ≥ 0.' }, 400); }
    if (f === 'o' && v && !['Phục hồi (Nhà máy)', 'Phục hồi (Thuê dịch vụ)', 'Thanh lý', 'Giữ lại sử dụng'].includes(v)) return json({ error: 'Đề xuất không hợp lệ.' }, 400);
    const k = rsK('rs:edits'), raw = await redis('HGET', k, stt); let cur = {}; try { cur = raw ? JSON.parse(raw) : {}; } catch { }
    const next = { ...cur, [f]: v, by: me.user, at: Date.now() };
    await pipeline([['HSET', k, stt, JSON.stringify(next)], ['LPUSH', rsK('rs:log'), JSON.stringify({ t: next.at, u: me.user, stt, f, old: cur[f] ?? null, v })], ['LTRIM', rsK('rs:log'), 0, 4999]]);
    return json({ ok: true, edit: next });
  }
  /* Trang 3 – Import Excel rà soát: chỉ admindieukhien, ghi nhiều dòng một lần (khóa = STT) */
  if (b.action === 'rsbulk') {
    const me = session(req); if (!me || me.role !== 'editor') return json({ error: 'Chỉ tài khoản admindieukhien mới được Import dữ liệu rà soát.' }, 403);
    const items = Array.isArray(b.items) ? b.items.slice(0, 6000) : []; if (!items.length) return json({ error: 'Không có dòng nào để ghi.' }, 400);
    const OK = ['Phục hồi (Nhà máy)', 'Phục hồi (Thuê dịch vụ)', 'Thanh lý', 'Giữ lại sử dụng'];
    const k = rsK('rs:edits'), cur = {}; const a = await redis('HGETALL', k) || []; for (let i = 0; i < a.length; i += 2) { try { cur[a[i]] = JSON.parse(a[i + 1]); } catch { } }
    const now = Date.now(), cmds = []; let n = 0;
    for (const it of items) {
      const stt = String(it && it.stt || ''); if (!/^\d{1,6}$/.test(stt) || !it.f || typeof it.f !== 'object') continue;
      const nx = { ...(cur[stt] || {}) }; let ch = 0;
      for (const f of ['o', 'k', 'p', 'q', 'z', 'a', 'mt', 'dv', 'sty', 'ct', 'kp', 'mp', 'ha', 'nh']) {
        if (!(f in it.f)) continue; let v = String(it.f[f] ?? '').normalize('NFC').trim().slice(0, 500);
        if (f === 'a') { v = v.replace(/\s/g, '').replace(',', '.'); if (v && !/^\d+(\.\d+)?$/.test(v)) continue; }
        if (f === 'o' && v && !OK.includes(v)) continue;
        if ((f === 'ct' || f === 'mp') && v && !/^x$/i.test(v)) continue;
        if (f === 'kp') { v = v.replace('%', '').replace(',', '.').trim(); if (v && !(/^\d+(\.\d+)?$/.test(v) && +v <= 100)) continue; }
        if (String(nx[f] ?? '') !== v) { nx[f] = v; ch = 1; }
      }
      if (ch) { nx.by = me.user; nx.at = now; cmds.push(['HSET', k, stt, JSON.stringify(nx)]); n++; }
    }
    if (cmds.length) { cmds.push(['LPUSH', rsK('rs:log'), JSON.stringify({ t: now, u: me.user, stt: '*', f: 'import', v: n + ' dòng' })], ['LTRIM', rsK('rs:log'), 0, 4999]); for (let i = 0; i < cmds.length; i += 400) await pipeline(cmds.slice(i, i + 400)); }
    return json({ ok: true, n });
  }
  /* Trang 2 – chọn / bỏ chọn vật tư thanh lý: admindieukhien mọi mã, Planner chỉ mã của mình */
  if (b.action === 'tlset') {
    const me = session(req); if (!me) return json({ error: 'Cần đăng nhập tài khoản Planner hoặc admindieukhien.' }, 401);
    const code = String(b.code || '').trim(), on = !!b.v;
    if (!/^[0-9A-Za-z._-]{3,30}$/.test(code)) return json({ error: 'Mã vật tư không hợp lệ.' }, 400);
    const base = await baseRow(code); if (!base) return json({ error: 'Không tìm thấy mã ' + code }, 404);
    const er = await redis('HGET', key('kho:edits'), code); let cur = null; try { cur = er ? JSON.parse(er) : null; } catch { }
    const owner = (cur && cur.pl && (cur.at || 0) >= base.at) ? cur.pl : base.pl;
    if (me.role !== 'editor' && me.pl !== owner) return json({ error: 'Mã này thuộc ' + owner + ': chỉ Planner ' + owner + ' hoặc admindieukhien mới được chọn thanh lý.' }, 403);
    const now = Date.now(), rec = { v: on, pl: owner, by: me.user, at: now };
    await pipeline([['HSET', key('kho:tl'), code, JSON.stringify(rec)], ['INCR', key('rev')]]);
    return json({ ok: true, tl: rec });
  }
  if (b.action === 'undo') {
    const me = session(req); if (!me) return json({ error: 'Cần đăng nhập tài khoản Planner.' }, 401);
    const code = String(b.code || ''), base = await baseRow(code); if (!base) return json({ error: 'Không tìm thấy mã ' + code }, 404);
    const k = key('kho:edits'), curRaw = await redis('HGET', k, code); let cur = null; try { cur = curRaw ? JSON.parse(curRaw) : null; } catch { }
    if (!cur || !cur.pl || (cur.at || 0) < base.at) return json({ error: 'Mã này không có lần chuyển Planner nào để hoàn tác.' }, 400);
    if (base.sAt && (cur.at || 0) <= base.sAt) { cur = { ...cur }; delete cur.kk; delete cur.kdm; delete cur.dx; } // bản sửa SL cũ hơn lần cập nhật tồn kho → không làm sống lại
    const lg = await redis('LRANGE', key('kho:log'), 0, 4999); let last = null;
    for (const x of lg || []) { let o; try { o = typeof x === 'string' ? JSON.parse(x) : x; } catch { continue; } if (o.code === code && o.f === 'pl') { last = o; break; } }
    if (!last || last.v !== cur.pl) return json({ error: 'Không tìm thấy lần chuyển gần nhất.' }, 400);
    if (me.role !== 'editor' && last.u !== me.user) return json({ error: 'Chỉ người đã chuyển hoặc quản trị mới hoàn tác được.' }, 403);
    const now = Date.now(), next = { ...cur, by: me.user, at: now }; if (last.old === base.pl) delete next.pl; else next.pl = last.old;
    next.mv = [...(cur.mv || []), { f: cur.pl, to: last.old, t: now, u: me.user, undo: 1 }].slice(-30);
    await pipeline([['HSET', k, code, JSON.stringify(next)], ['LPUSH', key('kho:log'), JSON.stringify({ t: now, u: me.user, pl: last.old, code, f: 'pl', old: cur.pl, v: last.old, pr: base.pr, undo: 1 })], ['LTRIM', key('kho:log'), 0, 4999], ['INCR', key('rev')]]);
    return json({ ok: true, edit: next });
  }
  if (b.action === 'approve' || b.action === 'reject') {
    const me = session(req); if (!me) return json({ error: 'Cần đăng nhập.' }, 401);
    const code = String(b.code || ''), base = await baseRow(code); if (!base) return json({ error: 'Không tìm thấy mã ' + code }, 404);
    const k = key('kho:edits'), curRaw = await redis('HGET', k, code); let cur = null; try { cur = curRaw ? JSON.parse(curRaw) : null; } catch { }
    if (!cur || !cur.req || (cur.at || 0) < base.at) return json({ error: 'Mã này không có đề nghị chuyển nào đang chờ.' }, 400);
    if (base.sAt && (cur.at || 0) <= base.sAt) { cur = { ...cur }; delete cur.kk; delete cur.kdm; delete cur.dx; } // bản sửa SL cũ hơn lần cập nhật tồn kho → không làm sống lại
    const rq = cur.req, owner = cur.pl || base.pl, now = Date.now();
    if (b.action === 'approve' && me.role !== 'editor') return json({ error: 'Chỉ admindieukhien mới duyệt được.' }, 403);
    if (b.action === 'reject' && me.role !== 'editor' && rq.by !== me.user) return json({ error: 'Chỉ người đề nghị hoặc admindieukhien mới hủy được.' }, 403);
    const next = { ...cur, by: me.user, at: now }; delete next.req;
    if (b.action === 'approve') { if (rq.to === base.pl) delete next.pl; else next.pl = rq.to; next.mv = [...(cur.mv || []), { f: owner, to: rq.to, t: now, u: me.user, rq: rq.by }].slice(-30); }
    const lg = { t: now, u: me.user, pl: owner, code, f: b.action === 'approve' ? 'pl' : 'rej', old: owner, v: rq.to, pr: base.pr, rq: rq.by };
    await pipeline([['HSET', k, code, JSON.stringify(next)], ['LPUSH', key('kho:log'), JSON.stringify(lg)], ['LTRIM', key('kho:log'), 0, 4999], ['INCR', key('rev')]]);
    return json({ ok: true, edit: next });
  }
  if (b.action === 'set') {
    const me = session(req); if (!me) return json({ error: 'Cần đăng nhập tài khoản Planner.' }, 401);
    const code = String(b.code || ''), f = String(b.field || ''), v = f === 'pl' || f === 'name' ? String(b.value || '').normalize('NFC').trim() : Number(b.value);
    if (f === 'pr' && (me.role !== 'editor' || !isFinite(v) || v < 0 || v > 1e11)) return json({ error: me.role !== 'editor' ? 'Chỉ admindieukhien mới sửa được đơn giá.' : 'Đơn giá không hợp lệ.' }, me.role !== 'editor' ? 403 : 400);
    if (!(f in FIELDS) && f !== 'pl' && f !== 'name' && f !== 'pr') return json({ error: 'Cột không được phép sửa.' }, 400);
    if (f === 'name' && (me.role !== 'editor' || !v || v.length > 300)) return json({ error: me.role !== 'editor' ? 'Chỉ admindieukhien mới sửa được tên vật tư.' : 'Tên vật tư không hợp lệ.' }, me.role !== 'editor' ? 403 : 400);
    if (f !== 'name' && f !== 'pr' && (f === 'pl' ? !PLS.includes(v) : (!isFinite(v) || v < 0 || v > 1e7))) return json({ error: f === 'pl' ? 'Planner không hợp lệ.' : 'Số lượng không hợp lệ.' }, 400);
    const base = await baseRow(code); if (!base) return json({ error: 'Không tìm thấy mã ' + code }, 404);
    const k = key('kho:edits'), curRaw = await redis('HGET', k, code);
    let cur = null; try { cur = curRaw ? JSON.parse(curRaw) : null; } catch { }
    if (cur && (cur.at || 0) < base.at) cur = null;               // đã Import Data mới hơn → bỏ bản sửa cũ
    if (cur && base.sAt && (cur.at || 0) <= base.sAt) { cur = { ...cur }; delete cur.kk; delete cur.kdm; delete cur.dx; } // đã cập nhật SL tồn kho mới hơn
    const owner = (cur && cur.pl) || base.pl;
    if (me.role === 'planner' && owner !== me.pl) return json({ error: 'Mã này thuộc ' + owner + ', bạn chỉ sửa được mã của ' + me.pl + '.' }, 403);
    if (f === 'pl' && v === owner) return json({ error: 'Mã này đang thuộc ' + owner + ', hãy chọn Planner khác.' }, 400);
    if (f === 'pl' && me.role !== 'editor') {   // Planner chỉ gửi đề nghị, chờ admindieukhien duyệt
      const now = Date.now(), next = { ...(cur || {}), req: { to: v, by: me.user, at: now }, at: Math.max(now, (cur && cur.at) || 0) };
      await pipeline([['HSET', k, code, JSON.stringify(next)], ['LPUSH', key('kho:log'), JSON.stringify({ t: now, u: me.user, pl: owner, code, f: 'req', old: owner, v, pr: base.pr })], ['LTRIM', key('kho:log'), 0, 4999], ['INCR', key('rev')]]);
      return json({ ok: true, edit: next, pending: true });
    }
    const old = f === 'pl' ? owner : f === 'name' ? ((cur && cur.name) || '') : (cur && cur[f] !== undefined ? cur[f] : base[f]);
    const val = f === 'pl' || f === 'name' ? v : f === 'pr' ? Math.round(v) : Math.round(v * 1000) / 1000, now = Date.now();
    const next = { ...(cur || {}), [f]: val, by: me.user, at: now }; let auto = null;
    if (f === 'kk' || f === 'kdm') { // tồn kho giảm → cộng vào SL đăng ký đã xuất, không vượt SL dự kiến 2026
      const ev = x => (cur && cur[x] !== undefined ? +cur[x] : +base[x]) || 0, oT = ev('kk') + ev('kdm'), nT = oT - ev(f) + val, dec = oT - nT, dx0 = ev('dx');
      if (dec > 0 && base.kh > 0) { const dxn = Math.max(dx0, Math.min(base.kh, Math.round((dx0 + dec) * 1000) / 1000)); if (dxn !== dx0) { next.dx = dxn; auto = { t: now, u: me.user, pl: owner, code, f: 'dx', old: dx0, v: dxn, pr: base.pr, auto: 1 }; } }
    }
    if (f === 'pl') { if (val === base.pl) delete next.pl; delete next.req; next.mv = [...((cur && cur.mv) || []), { f: owner, to: val, t: now, u: me.user }].slice(-30); }
    if (f === 'name' || f === 'pr') { await pipeline([['HSET', k, code, JSON.stringify(next)], ['INCR', key('rev')]]); return json({ ok: true, edit: next }); }
    await pipeline([['HSET', k, code, JSON.stringify(next)], ['LPUSH', key('kho:log'), JSON.stringify({ t: now, u: me.user, pl: owner, code, f, old, v: val, pr: base.pr })], ...(auto ? [['LPUSH', key('kho:log'), JSON.stringify(auto)]] : []), ['LTRIM', key('kho:log'), 0, 4999], ['INCR', key('rev')]]);
    return json({ ok: true, edit: next });
  }
  return json({ error: 'Thao tác lạ' }, 400);
}
