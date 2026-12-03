import { pipeline, redis, key, COLS, json, canWrite } from './_lib.js';
// Trả về toàn bộ dữ liệu; nếu client gửi ?rev= trùng thì chỉ trả {same:true} cho nhẹ.
export async function GET(req) {
  const u = new URL(req.url);
  const rev = +(await redis('GET', key('rev'))) || 0;
  if (u.searchParams.get('rev') !== null && +u.searchParams.get('rev') === rev) return json({ rev, same: true, canWrite: canWrite(req) });
  const res = await pipeline(COLS.map(c => ['HGETALL', key('col:' + c)]));
  const cols = {};
  COLS.forEach((c, k) => { const arr = res[k] || [], o = {}; for (let i = 0; i < arr.length; i += 2) { try { o[arr[i]] = JSON.parse(arr[i + 1]); } catch { } } cols[c] = o; });
  return json({ rev, cols, canWrite: canWrite(req) });
}
