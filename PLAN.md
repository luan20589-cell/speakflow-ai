# Kế hoạch triển khai SpeakFlow AI (4 Mốc)

## Kiến trúc tổng quan
- **Stack**: Vite + React 19 + TypeScript + Tailwind CSS v4 + Lucide React + Recharts + `vite-plugin-pwa`.
- **Chi phí 0 đồng**: 100% client-side, BYOK Google Gemini REST API (`v1beta`), `LocalStorage` cho cấu hình & `IndexedDB` cho lịch sử + kịch bản tự tạo.
- **Mobile-First PWA**: Khung `100dvh`, `safe-area-inset-bottom`, cỡ chữ tối thiểu `16px` cho input/select (chống zoom iOS Safari), hỗ trợ Sáng/Tối.

## Mốc 1: Khung dự án, Bộ lọc đa Model động, Dual TTS & Lõi âm thanh chuẩn
- Khởi tạo dự án Vite + React + TS + Tailwind + PWA, cấu hình kiểu dữ liệu (`src/types.ts`).
- Xây dựng bộ lọc model (`src/lib/models.ts`) hỗ trợ phân trang `nextPageToken`, lọc `generateContent`, loại trừ các model không phù hợp và tách riêng model `tts`.
- Xây dựng lõi Gemini API (`src/lib/gemini.ts`) cho 3 vai trò model độc lập (Chat, Lite, Report mặc định dùng chung Chat), nút Test thử, cơ chế fallback 1 chạm khi gặp `HTTP 429`, và tự động bỏ `thinkingConfig` nếu gặp `HTTP 400`.
- Xây dựng lõi âm thanh (`src/lib/audio.ts`): MediaRecorder đa nền tảng (tách `;codecs=...`), giải mã PCM -> WAV 44-byte cho Gemini TTS, Dual TTS tự dự phòng sang Web Speech API (chia theo câu chống ngắt 15s trên Chrome), khóa thức màn hình `wakeLock`, mở khóa audio trên iOS Safari, và máy trạng thái 4 bước (`IDLE` -> `LISTENING` -> `PROCESSING` -> `SPEAKING`) kèm chống vọng (400ms cooldown) và VAD cho chế độ Rảnh tay.
- Xây dựng màn hình Cài đặt (`src/components/SettingsView.tsx`) & First-Run Onboarding không chặn giao diện.
- Kiểm tra `npx tsc --noEmit` và `npm run build`.

## Mốc 2: Sảnh chọn vai, Phòng hội thoại, Nút cứu nguy & Báo cáo 4 trụ cột
- Dữ liệu 5 nhóm kịch bản đầy đủ (`src/data/scenarios.ts`): Đời sống, Công việc/Phỏng vấn, Tranh biện, Luyện thi IELTS (Part 1->2->3 kèm Cue Card + đồng hồ 1 phút) / TOEIC, và Custom Scenario Builder (lưu/sửa/xóa trong IndexedDB).
- Sảnh chọn vai (`src/components/RoleplayHub.tsx`) với bộ chọn trình độ `A2-B1`, `B1-B2`, `C1+`.
- Phòng hội thoại (`src/components/ConversationRoom.tsx`): Sóng âm trực quan, Push-to-Talk & Hands-free, nút Ngắt lời, phụ đề, nhập chữ dự phòng, Popup cứu nguy (Gợi ý ý tưởng & Dịch nhanh dùng Lite model, tạm dừng micro khi mở), thu thập `hidden_note` ẩn và giữ URL audio trong RAM có dọn `URL.revokeObjectURL`.
- Báo cáo cuối buổi (`src/components/SessionReport.tsx`): Chấm điểm khắt khe 0.0–10.0 cho 4 trụ cột (xử lý `N/A` phát âm nếu chỉ gõ chữ), 4 tab phân tích chi tiết, nghe lại đoạn ghi âm trong phiên, nút thử chấm lại bằng model dự phòng nếu lỗi 429/403.
- Kiểm tra `npx tsc --noEmit` và `npm run build`.

## Mốc 3: Lưu trữ cục bộ, Biểu đồ tiến độ & Đóng gói PWA
- Lớp `IndexedDB` & Sao lưu/Khôi phục `.json` (`src/lib/storage.ts`): không xuất API Key, chống trùng lặp theo `session_id` và `scenario.id`, nhắc nhở nhẹ cho Safari iOS.
- Bảng tiến độ (`src/components/ProgressDashboard.tsx`): 4 thẻ KPI (số buổi, tổng phút, streak, điểm TB), `LineChart` 4 kỹ năng (lọc 7 buổi / 30 ngày / Tất cả), `RadarChart` cân bằng kỹ năng, danh sách lịch sử có tìm kiếm, lọc và xóa.
- Đóng gói PWA (`vite-plugin-pwa`, icon PNG `192x192` & `512x512` maskable, nút cài đặt `beforeinstallprompt` và hướng dẫn iOS Safari).
- Kiểm tra `npx tsc --noEmit` và `npm run build`.

## Mốc 4: Cấu hình Deploy miễn phí (HTTPS) & Kiểm thử toàn diện
- Thêm `vercel.json`, `public/_redirects`, `.gitignore`, và `DEPLOY_GUIDE_VI.md`.
- Viết bộ kiểm thử tự động cho logic cốt lõi (bộ lọc model, giải mã WAV, parse JSON phòng hộ, gộp backup).
- Kiểm thử build production + nghiệm thu trực tiếp trên trình duyệt ở Mobile (`390×844`) và Desktop (`1440×900`): 4 màn hình, Light/Dark mode, CRUD Custom Scenario, Export/Import JSON, 0 lỗi Console, 0 tràn ngang.
