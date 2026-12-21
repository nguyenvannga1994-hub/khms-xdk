import { pipeline, redis, key, COLS, json, deny, canWrite, sameOrigin } from './_lib.js';
import { sessionK } from './kho.js';
// Nhận danh sách thao tác {op:set|update|delete, path:'col/id', data}
export async function POST(req) {
  if (!sameOrigin(req)) return deny('Yêu cầu không hợp lệ.', 403);
  // Tài khoản dieukhien / admindieukhien (đăng nhập trang tồn kho) được tick "Chuyển tiếp 2027" mà không cần mật khẩu sửa KHMS:
  // chỉ cho phép khi thao tác KHÔNG đổi gì ngoài trường c27 (và dấu thời gian/người sửa).
  const full = canWrite(req), sk = full ? null : sessionK(req), c27Only = !full && sk && ['dieukhien', 'admindieukhien'].includes(sk.user);
  if (!full && !c27Only) return deny();
  let body; try { body = await req.json(); } catch { return json({ error: 'JSON lỗi' }, 400); }
  const ops = Array.isArray(body.ops) ? body.ops : [];
  if (!ops.length || ops.length > 500) return json({ error: 'Số thao tác không hợp lệ' }, 400);
  const now = new Date().toISOString(), out = [];
  for (const op of ops) {
    const [col, id, extra] = String(op.path || '').split('/');
    if (!COLS.includes(col) || !id || extra !== undefined || !/^[\w.-]{1,120}$/.test(id)) return json({ error: 'Đường dẫn không hợp lệ: ' + op.path }, 400);
    if (col === 'khms_settings' && id === 'kho2026') { const s = sessionK(req); if (!s || s.user !== 'admindieukhien') return json({ error: 'Chỉ tài khoản admindieukhien mới được Import Data tồn kho.' }, 403); }
    const k = key('col:' + col);
    if (op.op === 'delete') { if (c27Only) return deny('Chỉ được tick Chuyển tiếp 2027.', 403); out.push(['HDEL', k, id]); continue; }
    if (op.op !== 'set' && op.op !== 'update' && op.op !== 'merge') return json({ error: 'Thao tác lạ' }, 400);
    let data = op.data && typeof op.data === 'object' ? op.data : {};
    let version = 1;
    const curRaw = await redis('HGET', k, id);
    const cur = curRaw ? JSON.parse(curRaw) : null;
    if (c27Only) {
      if (!['khms_orders', 'khms_items'].includes(col) || !cur || op.op === 'delete') return deny('Chỉ được tick Chuyển tiếp 2027.', 403);
      const IGN = new Set(['c27', 'updatedAt', 'updatedBy', ...(sk.user === 'admindieukhien' ? ['dmOk'] : [])]), base = cur.data || {}, next = op.op === 'set' ? data : { ...base, ...data };
      const keys = new Set([...Object.keys(base), ...Object.keys(next)]);
      for (const f of keys) if (!IGN.has(f) && JSON.stringify(base[f] ?? null) !== JSON.stringify(next[f] ?? null)) return deny('Tài khoản ' + sk.user + ' chỉ được tick Chuyển tiếp 2027.', 403);
      data = { ...base, c27: !!next.c27, ...(col === 'khms_items' && sk.user === 'admindieukhien' ? { dmOk: !!next.dmOk } : {}), updatedAt: Date.now(), updatedBy: 'kho:' + sk.user };
    }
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
