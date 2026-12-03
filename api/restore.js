import { pipeline, key, COLS, json, deny, canWrite, sameOrigin } from './_lib.js';
// Khôi phục toàn bộ từ tệp sao lưu (thay thế dữ liệu hiện có). Tệp đính kèm được tải lên riêng từ trình duyệt.
export async function POST(req) {
  if (!sameOrigin(req)) return deny('Yêu cầu không hợp lệ.', 403);
  if (!canWrite(req)) return deny();
  const b = await req.json();
  if (!b || b.app !== 'khms-xdk' || !b.cols) return json({ error: 'Không phải tệp sao lưu KHMS.' }, 400);
  const now = new Date().toISOString(), cmds = [];
  for (const c of COLS) {
    cmds.push(['DEL', key('col:' + c)]);
    const ent = Object.entries(b.cols[c] || {}).filter(([id]) => /^[\w.-]{1,120}$/.test(id));
    for (let i = 0; i < ent.length; i += 100) {
      const args = ['HSET', key('col:' + c)];
      for (const [id, data] of ent.slice(i, i + 100)) args.push(id, JSON.stringify({ data, version: 1, updatedAt: now }));
      cmds.push(args);
    }
  }
  cmds.push(['INCR', key('rev')]);
  await pipeline(cmds);
  return json({ ok: true });
}
