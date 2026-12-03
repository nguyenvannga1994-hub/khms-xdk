import { json, makeCookie, checkPassword, sameOrigin } from './_lib.js';
const tries = globalThis.__khmsTries || (globalThis.__khmsTries = new Map());
export async function POST(req) {
  if (!sameOrigin(req)) return json({ error: 'Yêu cầu không hợp lệ.' }, 403);
  if (!process.env.EDIT_PASSWORD) return json({ error: 'Chưa cài EDIT_PASSWORD trên Vercel.' }, 500);
  const ip = req.headers.get('x-forwarded-for') || 'x', t = tries.get(ip) || { n: 0, at: 0 };
  if (t.n >= 8 && Date.now() - t.at < 10 * 60e3) return json({ error: 'Sai quá nhiều lần, thử lại sau 10 phút.' }, 429);
  let pw = ''; try { pw = (await req.json()).password; } catch { }
  if (!checkPassword(pw)) { tries.set(ip, { n: t.n + 1, at: Date.now() }); await new Promise(r => setTimeout(r, 600)); return json({ error: 'Mật khẩu không đúng.' }, 401); }
  tries.delete(ip);
  return json({ ok: true }, 200, { 'Set-Cookie': makeCookie() });
}
