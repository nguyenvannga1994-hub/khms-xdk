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
  const h = mem.get(k) instanceof Map ? mem.get(k) : new Map();
  if (c === 'HGETALL') { const o = []; for (const [f, v] of h) o.push(f, v); return o; }
  if (c === 'HGET') return h.has(a[0]) ? h.get(a[0]) : null;
  if (c === 'HSET') { for (let i = 0; i < a.length; i += 2) h.set(a[i], a[i + 1]); mem.set(k, h); return 1; }
  if (c === 'HDEL') { h.delete(a[0]); mem.set(k, h); return 1; }
  throw new Error('mem: ' + c);
}
export const key = s => PREFIX + s;
export const usingMemory = () => !URL_ || !TOKEN;

// ---- xác thực ----
const SECRET = process.env.SESSION_SECRET || process.env.EDIT_PASSWORD || 'dev-secret';
const sign = v => crypto.createHmac('sha256', SECRET).update(v).digest('base64url');
export function makeCookie(days = 30) {
  const exp = Date.now() + days * 864e5, v = 'editor.' + exp;
  return `khms_s=${v}.${sign(v)}; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=${days * 86400}`;
}
export function canWrite(req) {
  if (!process.env.EDIT_PASSWORD) return false;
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
