import { pipeline, key, json, sameOrigin, vnDay, cleanVid } from './_lib.js';
// Ghi nhận 1 lượt mở trang (mỗi tab 1 lần) + mã thiết bị ẩn danh để đếm số người truy cập theo ngày.
const TTL = 400 * 86400;
export async function POST(req) {
  if (!sameOrigin(req)) return json({ ok: false }, 403);
  let b = {}; try { b = await req.json(); } catch { }
  const vid = cleanVid(b.vid), d = vnDay(), cmds = [['INCR', key('visits:d:' + d)], ['EXPIRE', key('visits:d:' + d), TTL], ['INCR', key('visits:total')]];
  if (vid) cmds.push(['PFADD', key('uv:d:' + d), vid], ['EXPIRE', key('uv:d:' + d), TTL], ['PFADD', key('uv:all'), vid]);
  await pipeline(cmds);
  return json({ ok: true });
}
