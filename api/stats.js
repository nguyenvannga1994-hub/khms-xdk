import { json } from './_lib.js';
// Đã bỏ thống kê truy cập.
export async function GET() { return json({ error: 'Đã bỏ thống kê truy cập.' }, 404); }
