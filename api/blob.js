// /_blob/<id>  → chuyển hướng tới địa chỉ tệp trên Vercel Blob
import { redis, key } from './_lib.js';
export async function GET(req) {
  const id = new URL(req.url).searchParams.get('id') || '';
  if (!/^[\w.-]{1,120}$/.test(id)) return new Response('bad id', { status: 400 });
  const url = await redis('HGET', key('blob'), id);
  if (!url) return new Response('not found', { status: 404 });
  return new Response(null, { status: 302, headers: { Location: url, 'Cache-Control': 'private, max-age=300' } });
}
