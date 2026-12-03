// Cấp quyền tải tệp thẳng từ trình duyệt lên Vercel Blob (không giới hạn 4,5 MB của hàm)
import { handleUpload } from '@vercel/blob/client';
import { json, canWrite } from './_lib.js';
export async function POST(req) {
  const body = await req.json();
  try {
    const r = await handleUpload({
      body, request: req,
      onBeforeGenerateToken: async () => {
        if (!canWrite(req)) throw new Error('Cần đăng nhập để tải tệp.');
        return { maximumSizeInBytes: 100 * 1024 * 1024, addRandomSuffix: true };
      },
      onUploadCompleted: async () => { }
    });
    return json(r);
  } catch (e) { return json({ error: String(e.message || e) }, 400); }
}
