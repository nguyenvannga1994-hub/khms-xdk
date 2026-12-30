import { json } from './_lib.js';
export async function POST() {
  const h = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  h.append('Set-Cookie', 'khms_s=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0');
  h.append('Set-Cookie', 'khms_k=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0');
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: h });
}
