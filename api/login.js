import { json, makeCookie, checkPassword, sameOrigin, pipeline, key, vnDay, cleanVid, clientInfo } from './_lib.js';
import { checkUser, makeCookie as makeKhoCookie } from './kho.js';
const TTL = 400 * 86400;
async function logAuth(req, ok, vid) {
  try {
    const d = vnDay(), e = JSON.stringify({ t: Date.now(), ok, vid: vid ? vid.slice(-6) : '', ...clientInfo(req) });
    const c = [['LPUSH', key('auth:log'), e], ['LTRIM', key('auth:log'), 0, 499], ['INCR', key((ok ? 'login:d:' : 'loginfail:d:') + d)], ['EXPIRE', key((ok ? 'login:d:' : 'loginfail:d:') + d), TTL]];
    if (ok && vid) c.push(['PFADD', key('lu:d:' + d), vid], ['EXPIRE', key('lu:d:' + d), TTL]);
    await pipeline(c);
  } catch { }
}
const tries = globalThis.__khmsTries || (globalThis.__khmsTries = new Map());
export async function POST(req) {
  if (!sameOrigin(req)) return json({ error: 'Yêu cầu không hợp lệ.' }, 403);
  const ip = req.headers.get('x-forwarded-for') || 'x', t = tries.get(ip) || { n: 0, at: 0 };
  if (t.n >= 8 && Date.now() - t.at < 10 * 60e3) return json({ error: 'Sai quá nhiều lần, thử lại sau 10 phút.' }, 429);
  let pw = '', vid = ''; try { const b = await req.json(); pw = b.password; vid = cleanVid(b.vid); } catch { }
  const au = checkUser('admindieukhien', pw);   // chỉ mật khẩu của admindieukhien (đã bỏ mật khẩu sửa chung)
  if (!(au && au.role === 'editor')) { await logAuth(req, false, vid); tries.set(ip, { n: t.n + 1, at: Date.now() }); await new Promise(r => setTimeout(r, 600)); return json({ error: 'Mật khẩu không đúng.' }, 401); }
  tries.delete(ip);
  await logAuth(req, true, vid);
  const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  h.append('Set-Cookie', makeCookie()); h.append('Set-Cookie', makeKhoCookie('admindieukhien'));   // một lần đăng nhập dùng cho cả 4 trang
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
}
