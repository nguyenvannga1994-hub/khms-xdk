import { pipeline, redis, key, COLS, json, deny, canWrite, sameOrigin } from './_lib.js';
import { sessionK } from './kho.js';
// Nhận danh sách thao tác {op:set|update|delete, path:'col/id', data}
export async function POST(req) {
  if (!sameOrigin(req)) return deny('Yêu cầu không hợp lệ.', 403);
  if (!canWrite(req)) return deny();
  let body; try { body = await req.json(); } catch { return json({ error: 'JSON lỗi' }, 400); }
  const ops = Array.isArray(body.ops) ? body.ops : [];
  if (!ops.length || ops.length > 500) return json({ error: 'Số thao tác không hợp lệ' }, 400);
  const now = new Date().toISOString(), out = [];
  for (const op of ops) {
    const [col, id, extra] = String(op.path || '').split('/');
    if (!COLS.includes(col) || !id || extra !== undefined || !/^[\w.-]{1,120}$/.test(id)) return json({ error: 'Đường dẫn không hợp lệ: ' + op.path }, 400);
    if (col === 'khms_settings' && id === 'kho2026') { const s = sessionK(req); if (!s || s.user !== 'admindieukhien') return json({ error: 'Chỉ tài khoản admindieukhien mới được Import Data tồn kho.' }, 403); }
    const k = key('col:' + col);
    if (op.op === 'delete') { out.push(['HDEL', k, id]); continue; }
    if (op.op !== 'set' && op.op !== 'update' && op.op !== 'merge') return json({ error: 'Thao tác lạ' }, 400);
    let data = op.data && typeof op.data === 'object' ? op.data : {};
    let version = 1;
    const curRaw = await redis('HGET', k, id);
    const cur = curRaw ? JSON.parse(curRaw) : null;
    if (op.op === 'update' && !cur) return json({ error: 'Không tìm thấy ' + op.path }, 404);
    if (cur) version = (cur.version || 0) + 1;
    if (op.op !== 'set' && cur) data = { ...cur.data, ...data };
    for (const f of Object.keys(data)) if (data[f] && typeof data[f] === 'object' && data[f].__delete__) delete data[f];
    const s = JSON.stringify({ data, version, updatedAt: now });
    if (s.length > 900000) return json({ error: 'Bản ghi quá lớn' }, 413);
    out.push(['HSET', k, id, s]);
  }
  out.push(['INCR', key('rev')]);
  const r = await pipeline(out);
  return json({ ok: true, rev: r[r.length - 1] });
}
