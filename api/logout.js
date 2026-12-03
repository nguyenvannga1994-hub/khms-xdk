import { json } from './_lib.js';
export async function POST() { return json({ ok: true }, 200, { 'Set-Cookie': 'khms_s=; Path=/; HttpOnly; SameSite=Lax; Secure; Max-Age=0' }); }
