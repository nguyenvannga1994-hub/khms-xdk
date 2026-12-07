import { pipeline, key, json, deny, canWrite, vnDay } from './_lib.js';
// Thống kê truy cập & đăng nhập (chỉ người đã đăng nhập sửa mới xem được).
export async function GET(req) {
  if (!canWrite(req)) return deny('Cần đăng nhập để xem thống kê.');
  const N = 30, days = [];
  for (let i = N - 1; i >= 0; i--) days.push(vnDay(Date.now() - i * 864e5));
  const k = (p, d) => key(p + d);
  const cmds = [
    ['MGET', ...days.map(d => k('visits:d:', d))],
    ['MGET', ...days.map(d => k('login:d:', d))],
    ['MGET', ...days.map(d => k('loginfail:d:', d))],
    ...days.map(d => ['PFCOUNT', k('uv:d:', d)]),
    ...days.map(d => ['PFCOUNT', k('lu:d:', d)]),
    ['PFCOUNT', ...days.slice(-7).map(d => k('uv:d:', d))],
    ['PFCOUNT', ...days.slice(-7).map(d => k('lu:d:', d))],
    ['PFCOUNT', ...days.map(d => k('uv:d:', d))],
    ['PFCOUNT', ...days.map(d => k('lu:d:', d))],
    ['PFCOUNT', key('uv:all')],
    ['GET', key('visits:total')],
    ['LRANGE', key('auth:log'), 0, 149]
  ];
  cmds.push(['LRANGE', key('visit:log'), 0, 299]);
  const r = await pipeline(cmds);
  const n = x => +x || 0;
  const [vis, lin, lfail] = r.slice(0, 3).map(a => (a || []).map(n));
  const uv = r.slice(3, 3 + N).map(n), lu = r.slice(3 + N, 3 + 2 * N).map(n);
  const o = 3 + 2 * N;
  const log = (r[o + 6] || []).map(x => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
  const visits = (r[o + 7] || []).map(x => { try { return JSON.parse(x); } catch { return null; } }).filter(Boolean);
  const byDay = {}; visits.forEach(v => { const d = vnDay(v.t); (byDay[d] = byDay[d] || []).push(v.hid); });
  const dk = Object.keys(byDay);
  if (dk.length) {
    const dr = await pipeline(dk.map(d => ['HMGET', key('vdur:d:' + d), ...byDay[d]]));
    const dm = {}; dk.forEach((d, x) => byDay[d].forEach((h, y) => { const v = (dr[x] || [])[y]; if (v != null) dm[h] = +v; }));
    visits.forEach(v => { if (dm[v.hid] != null) v.dur = dm[v.hid]; });
  }
  return json({
    days: days.map((d, i) => ({ d, visits: vis[i], uv: uv[i], logins: lin[i], lu: lu[i], fails: lfail[i] })),
    week: { uv: n(r[o]), lu: n(r[o + 1]) }, month: { uv: n(r[o + 2]), lu: n(r[o + 3]) },
    all: { uv: n(r[o + 4]), visits: n(r[o + 5]) }, log, visits
  });
}
