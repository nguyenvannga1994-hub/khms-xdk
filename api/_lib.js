// Thư viện dùng chung: lưu dữ liệu trong Redis (Upstash / Vercel KV) qua REST, xác thực bằng cookie ký HMAC.
import crypto from 'node:crypto';

const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
const PREFIX = process.env.KHMS_PREFIX || 'khms:';
export const COLS = ['khms_orders', 'khms_items', 'khms_settings'];

// Bộ nhớ tạm khi chạy thử trên máy (không có Redis)
const mem = globalThis.__khmsMem || (globalThis.__khmsMem = new Map());

export async function redis(...cmd) {
  if (!URL_ || !TOKEN) return memCmd(cmd);
  const r = await fetch(URL_, { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error('Redis: ' + j.error);
  return j.result;
}
export async function pipeline(cmds) {
  if (!cmds.length) return [];
  if (!URL_ || !TOKEN) return cmds.map(memCmd);
  const r = await fetch(URL_.replace(/\/$/, '') + '/pipeline', { method: 'POST', headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' }, body: JSON.stringify(cmds) });
  const j = await r.json();
  return j.map(x => { if (x.error) throw new Error('Redis: ' + x.error); return x.result; });
}
function memCmd([c, k, ...a]) {
  c = c.toUpperCase();
  if (c === 'GET') return mem.has(k) ? mem.get(k) : null;
  if (c === 'SET') { mem.set(k, String(a[0])); return 'OK'; }
  if (c === 'INCR') { const v = (+mem.get(k) || 0) + 1; mem.set(k, String(v)); return v; }
  if (c === 'DEL') { mem.delete(k); return 1; }
  if (c === 'EXPIRE') return 1;
  if (c === 'MGET') return [k, ...a].map(x => mem.has(x) ? mem.get(x) : null);
  if (c === 'LPUSH') { const l = Array.isArray(mem.get(k)) ? mem.get(k) : []; l.unshift(...a.reverse()); mem.set(k, l); return l.length; }
  if (c === 'LTRIM') { const l = Array.isArray(mem.get(k)) ? mem.get(k) : []; mem.set(k, l.slice(+a[0], +a[1] + 1)); return 'OK'; }
  if (c === 'LRANGE') { const l = Array.isArray(mem.get(k)) ? mem.get(k) : []; return l.slice(+a[0], +a[1] === -1 ? undefined : +a[1] + 1); }
  if (c === 'SADD') { const st = mem.get(k) instanceof Set ? mem.get(k) : new Set(); a.forEach(x => st.add(x)); mem.set(k, st); return 1; }
  if (c === 'SMEMBERS') return mem.get(k) instanceof Set ? [...mem.get(k)] : [];
  if (c === 'PFADD') { const st = mem.get(k) instanceof Set ? mem.get(k) : new Set(); a.forEach(x => st.add(x)); mem.set(k, st); return 1; }
  if (c === 'PFCOUNT') { const u = new Set(); [k, ...a].forEach(x => { if (mem.get(x) instanceof Set) mem.get(x).forEach(v => u.add(v)); }); return u.size; }
  const h = mem.get(k) instanceof Map ? mem.get(k) : new Map();
  if (c === 'HGETALL') { const o = []; for (const [f, v] of h) o.push(f, v); return o; }
  if (c === 'HGET') return h.has(a[0]) ? h.get(a[0]) : null;
  if (c === 'HMGET') return a.map(f => h.has(f) ? h.get(f) : null);
  if (c === 'HSET') { for (let i = 0; i < a.length; i += 2) h.set(a[i], a[i + 1]); mem.set(k, h); return 1; }
  if (c === 'HDEL') { h.delete(a[0]); mem.set(k, h); return 1; }
  throw new Error('mem: ' + c);
}
export const key = s => PREFIX + s;
export const usingMemory = () => !URL_ || !TOKEN;

// ---- xác thực ----
const SECRET = process.env.SESSION_SECRET || process.env.EDIT_PASSWORD || 'dev-secret';
const sign = v => crypto.createHmac('sha256', 'v2|' + SECRET).update(v).digest('base64url');   // v2: vô hiệu các phiên đăng nhập bằng mật khẩu cũ
export function makeCookie(days = 30) {
  const exp = Date.now() + days * 864e5, v = 'editor.' + exp;
  return `khms_s=${v}.${sign(v)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${days * 86400}`;
}
export function canWrite(req) {
  if (!process.env.SESSION_SECRET && !process.env.EDIT_PASSWORD) return false;
  const m = /(?:^|;\s*)khms_s=([^;]+)/.exec(req.headers.get('cookie') || '');
  if (!m) return false;
  const p = m[1].split('.'); if (p.length !== 3) return false;
  const v = p[0] + '.' + p[1];
  const a = Buffer.from(sign(v)), b = Buffer.from(p[2]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  return +p[1] > Date.now();
}
export function checkPassword(pw) {
  const real = process.env.EDIT_PASSWORD || '';
  if (!real) return false;
  const a = crypto.createHash('sha256').update(String(pw || '')).digest(), b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}
// chống gửi chéo trang: chỉ chấp nhận yêu cầu ghi có header riêng
export function sameOrigin(req) { return req.headers.get('x-khms') === '1'; }
export const json = (o, status = 200, extra = {}) => new Response(JSON.stringify(o), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra } });
export const deny = (msg = 'Cần đăng nhập để sửa dữ liệu.', status = 401) => json({ error: msg }, status);

// ---- thống kê truy cập / đăng nhập ----
export const vnDay = (ms = Date.now()) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
export const cleanVid = v => /^[\w-]{6,40}$/.test(String(v || '')) ? String(v) : '';
export function clientInfo(req) {
  const ua = req.headers.get('user-agent') || '';
  const dev = /iPad|Tablet/i.test(ua) ? 'Máy tính bảng' : /Mobi|Android|iPhone/i.test(ua) ? 'Điện thoại' : 'Máy tính';
  const br = /Zalo/i.test(ua) ? 'Zalo' : /Edg\//.test(ua) ? 'Edge' : /CocCoc|coc_coc/i.test(ua) ? 'Cốc Cốc' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Khác';
  const os = /Windows/.test(ua) ? 'Windows' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  let city = ''; try { city = decodeURIComponent(req.headers.get('x-vercel-ip-city') || ''); } catch { }
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim().replace(/\.\d+$/, '.x').replace(/(:[0-9a-f]*){3}$/i, ':…');
  return { dev, br, os, city, ip };
}
