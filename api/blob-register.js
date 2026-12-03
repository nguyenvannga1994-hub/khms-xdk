import { del } from '@vercel/blob';
import { redis, key, json, deny, canWrite, sameOrigin } from './_lib.js';
// Ghi nhận id ↔ url sau khi tải lên, hoặc xóa tệp
export async function POST(req) {
  if (!sameOrigin(req)) return deny('Yêu cầu không hợp lệ.', 403);
  if (!canWrite(req)) return deny();
  const { id, url, remove } = await req.json();
  if (!/^[\w.-]{1,120}$/.test(String(id || ''))) return json({ error: 'id lỗi' }, 400);
  if (remove) {
    const u = await redis('HGET', key('blob'), id);
    if (u) { try { await del(u); } catch { } await redis('HDEL', key('blob'), id); }
    return json({ ok: true });
  }
  if (!/^https:\/\/[\w.-]+\.blob\.vercel-storage\.com\//.test(String(url || ''))) return json({ error: 'url lỗi' }, 400);
  await redis('HSET', key('blob'), id, url);
  return json({ ok: true });
}
