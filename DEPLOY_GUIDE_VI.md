# Hướng dẫn triển khai SpeakFlow AI miễn phí (0 đồng, có HTTPS)

Ứng dụng **SpeakFlow AI** chạy hoàn toàn phía trình duyệt (100% client-side, không cần máy chủ backend). Để sử dụng Micro mượt mà trên điện thoại (iPhone / Android), trình duyệt bắt buộc trang web phải chạy qua **HTTPS**. Dưới đây là hướng dẫn trọn gói đưa ứng dụng lên mạng miễn phí trong 5 phút.

---

## Bước 1: Lấy Gemini API Key miễn phí & kiểm tra hạn mức (Rate Limit)

1. Mở [Google AI Studio — API Keys](https://aistudio.google.com/apikey) và đăng nhập bằng tài khoản Google.
2. Nhấn **Create API key** → chọn tạo trên một Project miễn phí (không cần nhập thẻ tín dụng).
3. Sao chép khóa bắt đầu bằng `AIza...` (tuyệt đối **không** chia sẻ công khai hay đẩy lên GitHub).
4. **Kiểm tra hạn mức gói miễn phí (quan trọng)**:
   - Ở thanh menu bên trái Google AI Studio, chọn **Rate Limit** (hoặc **API usage & limits**), sau đó nhấn **View all models**.
   - Xem các model dòng **Flash** (ví dụ `gemini-2.5-flash`, `gemini-2.5-flash-lite`, `gemini-flash-latest`...) đang có hạn mức > 0 cho gói Free Tier.
   - Nếu một model dòng **Pro** hiển thị `limit: 0`, hãy giữ nguyên tùy chọn mặc định **"Dùng chung với Model hội thoại chính"** trong phần Cài đặt của SpeakFlow AI để không gặp lỗi `HTTP 429`.

---

## Bước 2: Đẩy mã nguồn lên GitHub

1. Tạo một repository mới trên [GitHub](https://github.com/new) (chế độ Public hoặc Private đều được).
2. Mở terminal trong thư mục `speakflow-ai` và chạy lần lượt:

```bash
git init
git add .
git commit -m "Initial SpeakFlow AI PWA"
git branch -M main
git remote add origin https://github.com/<ten-tai-khoan>/speakflow-ai.git
git push -u origin main
```

> File `.gitignore` đã tự động loại trừ `node_modules`, `dist` và `.env*`.

---

## Bước 3: Deploy miễn phí lấy link HTTPS

Bạn có thể chọn **Vercel** hoặc **Cloudflare Pages** (cả hai đều miễn phí 0đ, tự động cấp chứng chỉ HTTPS và hỗ trợ SPA nhờ `vercel.json` & `public/_redirects` đã cấu hình sẵn).

### Cách A: Deploy bằng Vercel (Nhanh nhất)
1. Truy cập [vercel.com](https://vercel.com) và đăng nhập bằng GitHub.
2. Nhấn **Add New → Project** → chọn repository `speakflow-ai`.
3. Kiểm tra cấu hình tự nhận diện:
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
4. Nhấn **Deploy**. Sau ~1 phút bạn sẽ nhận được đường link `https://speakflow-ai-xxx.vercel.app`.

### Cách B: Deploy bằng Cloudflare Pages
1. Truy cập [dash.cloudflare.com](https://dash.cloudflare.com) → chọn **Workers & Pages → Create → Pages → Connect to Git**.
2. Chọn repository `speakflow-ai`.
3. Thiết lập:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. Nhấn **Save and Deploy** để nhận link `https://speakflow-ai.pages.dev`.

---

## Bước 4: Cài SpeakFlow AI ra màn hình chính điện thoại (PWA)

### Trên iPhone (Safari iOS)
1. Mở đường link `https://...` vừa deploy bằng **Safari**.
2. Nhấn biểu tượng **Chia sẻ (Share)** ở thanh dưới cùng.
3. Chọn **Thêm vào Màn hình chính (Add to Home Screen)** → nhấn **Thêm**.
4. Mở ứng dụng từ icon **SpeakFlow AI** ngoài màn hình chính, vào **Cài đặt** dán Gemini API Key và bấm **Kiểm tra kết nối & Tải Model**.

> **Mẹo bảo vệ dữ liệu trên iPhone**: Thỉnh thoảng vào **Cài đặt → Xuất file sao lưu (.json)** để lưu lịch sử học và kịch bản tự tạo phòng trường hợp Safari dọn bộ nhớ sau nhiều ngày không mở.

### Trên Android (Google Chrome)
1. Mở đường link `https://...` bằng **Chrome**.
2. Nhấn nút **Cài đặt ứng dụng** ngay trên thanh tiêu đề của SpeakFlow AI (hoặc menu `⋮` → **Cài đặt ứng dụng / Thêm vào màn hình chính**).
3. Mở icon ứng dụng, nhập Gemini API Key trong **Cài đặt** và bắt đầu luyện nói!
