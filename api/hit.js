import { pipeline, key, json, sameOrigin, vnDay, cleanVid, clientInfo } from './_lib.js';
// 1) Ghi nhận 1 lượt mở trang (mỗi tab 1 lần): đếm theo ngày + lưu nhật ký (giờ vào, thiết bị…).
// 2) Cập nhật thời lượng xem của lượt đó (trang gửi định kỳ khi đang mở).
const TTL = 400 * 86400, DTTL = 60 * 86400;
const hidOk = h => /^[0-9a-z]{6,10}-[0-9a-z]{4,10}$/.test(String(h || ''));
const hidT = h => parseInt(String(h).split('-')[0], 36);
export async function POST(req) {
  if (!sameOrigin(req)) return json({ ok: false }, 403);
  let b = {}; try { b = await req.json(); } catch { }
  const vid = cleanVid(b.vid), hid = hidOk(b.hid) ? b.hid : '';
  if (b.dur !== undefined) {
    const dur = Math.round(+b.dur), t0 = hid ? hidT(hid) : 0;
    if (!hid || !(dur >= 0 && dur <= 86400) || !(t0 > Date.now() - 3 * 864e5 && t0 < Date.now() + 864e5)) return json({ ok: false }, 400);
    const k = key('vdur:d:' + vnDay(t0));
    await pipeline([['HSET', k, hid, String(dur)], ['EXPIRE', k, DTTL]]);
    return json({ ok: true });
  }
  const d = vnDay(), cmds = [['INCR', key('visits:d:' + d)], ['EXPIRE', key('visits:d:' + d), TTL], ['INCR', key('visits:total')]];
  if (vid) cmds.push(['PFADD', key('uv:d:' + d), vid], ['EXPIRE', key('uv:d:' + d), TTL], ['PFADD', key('uv:all'), vid]);
  if (hid) cmds.push(['LPUSH', key('visit:log'), JSON.stringify({ t: Date.now(), hid, vid: vid ? vid.slice(-6) : '', ...clientInfo(req) })], ['LTRIM', key('visit:log'), 0, 999]);
  await pipeline(cmds);
  return json({ ok: true });
}
