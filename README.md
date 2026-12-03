# KHMS X.ĐK trên Vercel

Trang "Kế hoạch mua sắm X.ĐK" chạy độc lập trên Vercel, không cần tài khoản Claude.
Ai có đường link đều **xem** được, chỉ người có **mật khẩu sửa** mới thêm, sửa, xóa và tải tệp lên.

## Thành phần

| Thư mục / tệp | Vai trò |
|---|---|
| `public/index.html` | Giao diện (giống trang trên Claude) |
| `public/shim.js` | Lớp nối giao diện với máy chủ Vercel |
| `api/*.js` | Các hàm máy chủ: đọc/ghi dữ liệu, đăng nhập, tệp đính kèm, khôi phục |
| `vercel.json` | Chuyển `/_blob/<id>` tới tệp đính kèm |

Dữ liệu lưu trong **Upstash Redis**, tệp đính kèm lưu trong **Vercel Blob**. Cả hai đều có gói miễn phí.

## Các bước triển khai (khoảng 10 phút)

### 1. Đưa mã lên GitHub
1. Tạo kho (repository) mới trên GitHub, ví dụ `khms-xdk` (để **Private** nếu muốn).
2. Giải nén tệp zip, tải toàn bộ nội dung thư mục lên kho đó (nút **Add file → Upload files** trên GitHub).

### 2. Tạo dự án trên Vercel
1. Vào https://vercel.com, đăng nhập bằng GitHub.
2. **Add New… → Project**, chọn kho `khms-xdk` → **Deploy** (không cần chỉnh gì thêm).

### 3. Gắn kho dữ liệu
Trong dự án vừa tạo, mở tab **Storage**:
1. **Create Database → Upstash for Redis** (trong Marketplace) → chọn gói Free → **Connect** vào dự án.
   Vercel tự thêm biến `KV_REST_API_URL` và `KV_REST_API_TOKEN`.
2. **Create Database → Blob** → **Connect** vào dự án.
   Vercel tự thêm biến `BLOB_READ_WRITE_TOKEN`.

### 4. Đặt mật khẩu
Tab **Settings → Environment Variables**, thêm:

| Tên | Giá trị |
|---|---|
| `EDIT_PASSWORD` | mật khẩu dùng để sửa dữ liệu (tự đặt) |
| `SESSION_SECRET` | một chuỗi ngẫu nhiên dài bất kỳ, ví dụ 40 ký tự gõ lung tung |

Sau đó vào tab **Deployments**, bấm **⋯ → Redeploy** ở bản mới nhất để áp dụng biến.

### 5. Chuyển dữ liệu từ Claude sang
1. Mở trang cũ trên Claude, kéo xuống cuối, bấm **⤓ Sao lưu toàn bộ dữ liệu (JSON)** → được tệp `KHMS_XDK_saoluu_dd-mm-yyyy.json` (gồm cả tệp đính kèm).
2. Mở trang Vercel (`https://<tên-dự-án>.vercel.app`), bấm **🔒 Đăng nhập để sửa** ở góc dưới bên trái, nhập `EDIT_PASSWORD`.
3. Kéo xuống cuối, bấm **⤒ Khôi phục từ tệp sao lưu**, chọn tệp JSON vừa tải. Chờ đến khi báo "Đã khôi phục…".

Xong. Từ đây cập nhật trên trang Vercel. Nút sao lưu vẫn còn trên trang Vercel để thỉnh thoảng lưu dự phòng.

## Lưu ý
- **Khôi phục sẽ thay thế toàn bộ dữ liệu** đang có trên trang Vercel.
- Tệp đính kèm nằm trên Vercel Blob dưới địa chỉ ngẫu nhiên khó đoán; người có trang và mở tệp mới thấy được địa chỉ đó.
- Dữ liệu tự cập nhật mỗi 5 giây, nhiều người cùng mở vẫn thấy thay đổi của nhau.
- Đổi mật khẩu: sửa `EDIT_PASSWORD` rồi Redeploy. Muốn đăng xuất mọi người cùng lúc thì đổi thêm `SESSION_SECRET`.
- Gói miễn phí: Upstash 256 MB dữ liệu, Vercel Blob 1 GB lưu trữ — dư cho nhu cầu này.
- Tên miền riêng: **Settings → Domains**.

## Chạy thử trên máy (không bắt buộc)
```
npm i -g vercel
npm install
vercel dev
```
Không có Redis thì dữ liệu được giữ tạm trong bộ nhớ (mất khi tắt). Tải tệp lên cần `BLOB_READ_WRITE_TOKEN`.
