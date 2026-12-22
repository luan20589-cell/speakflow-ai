# SpeakFlow AI — Luyện Nói Tiếng Anh Đa Vai Trò (0 đồng, PWA)

Ứng dụng web luyện nói tiếng Anh đa vai trò với AI chạy **100% phía trình duyệt (client-side)**, hỗ trợ tốt cả máy tính và điện thoại (Mobile-First PWA), chi phí vận hành **0 đồng**.

- **Dùng trực tiếp (HTTPS)**: https://luan20589-cell.github.io/speakflow-ai/
- **Mỗi người tự nhập Gemini API Key miễn phí riêng** (lưu cục bộ trong `LocalStorage`, tuyệt đối không gửi lên server nào khác và không có khóa nào trong mã nguồn).

## Tính năng nổi bật
- **Đa vai trò & 3 trình độ (`A2-B1`, `B1-B2`, `C1+`)**: Đời sống & Du lịch, Công việc/Phỏng vấn/Đàm phán, Tranh biện phản biện, Luyện thi IELTS (Part 1 → 2 → 3 kèm Cue Card & đồng hồ chuẩn bị 1 phút) / TOEIC, và Trình tạo kịch bản tự do (lưu/sửa/xóa trong `IndexedDB`).
- **Tối ưu gói Free Tier & tốc độ cao**:
  - Tự kiểm tra thực tế toàn bộ model trên API Key của người dùng, loại bỏ model `404`/`429 limit: 0`, ưu tiên model ổn định phản hồi nhanh nhất.
  - Tự động chuyển model trong `0ms` đối với model đang cooldown `429` (`Smart Circuit Breaker`) và tách riêng hạn mức RPM giữa Hội thoại & Cứu nguy "Bí từ".
  - Phát trực tuyến **SSE** (`streamGenerateContent?alt=sse`) đặt `ai_reply` lên đầu JSON + `thinkingLevel: "MINIMAL"` (Gemini 3+) / `thinkingBudget: 0` (2.5) giúp AI cất tiếng nhanh hơn gấp nhiều lần.
- **Lõi âm thanh chuẩn**: `Push-to-Talk` (nhấn giữ / chạm bật-tắt), `Hands-free` (VAD đo RMS + 400ms cooldown chống vọng), Dual TTS (Web Speech API miễn phí 0đ & tùy chọn Gemini TTS tự nhiên), mở khóa audio trên Safari iOS.
- **Báo cáo 4 trụ cột & Tiến độ**: Chấm điểm khắt khe 0.0–10.0 (*Phát âm, Ngữ pháp, Độ tự nhiên, Tư duy phản biện*), nghe lại giọng nói tạm trong RAM, biểu đồ `LineChart`/`RadarChart` và Xuất/Nhập sao lưu `.json` (không kèm API Key).

## Bắt đầu nhanh cho người mới
1. Truy cập https://luan20589-cell.github.io/speakflow-ai/
2. Lấy Gemini API Key miễn phí tại [aistudio.google.com/apikey](https://aistudio.google.com/apikey).
3. Vào mục **Cài đặt**, dán API Key và nhấn **Kiểm tra kết nối & Tải Model**.
4. Trên điện thoại: mở bằng **Safari (iPhone)** chọn *Chia sẻ → Thêm vào Màn hình chính*, hoặc **Chrome (Android)** nhấn *Cài đặt ứng dụng*.

## Chạy cục bộ (Development)
```bash
npm install
npm run dev
```

## Build production
```bash
npm run build
# Hoặc build cho đường dẫn phụ GitHub Pages:
# VITE_BASE_PATH=/speakflow-ai/ npm run build
```
