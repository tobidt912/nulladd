# NullAd — by Tran Thanh Dat

App chặn quảng cáo **Google Ads, YouTube & Spotify** cho **Windows** (Rust + Slint) kèm **Chrome / Edge Companion Extension** (tích hợp **YouTube MV Subtitles** — phụ đề kiểu video nhạc tùy chỉnh live & cập nhật luật chặn OTA ngầm từ GitHub).

## Tính năng chính

- **Chặn quảng cáo toàn diện**: Google Ads, DoubleClick, YouTube (pre-roll, mid-roll, banner, sidebar, anti-adblock), Spotify Web & Spotify Desktop (Auto-Mute Core Audio + Patch `xpui.spa`).
- **YouTube MV Subtitles (v1.3)**: Thay thế phụ đề mặc định của YouTube bằng phụ đề kiểu MV/Lyric mượt mà (5 preset: *Lyric Glow, Điện Ảnh, Apple Glass, Lyric Đậm, Tối Giản*) cùng bảng chỉnh live ngay trên nút **`[MV]`** cạnh nút CC (font, cỡ chữ, vị trí, màu sắc, nền kính blur, glow, 2 dòng lyric mờ/rõ, hiệu ứng chuyển dòng).
- **GitHub Silent OTA**: Extension tự đồng bộ luật chặn mới nhất từ thư mục `ota/` trên GitHub.

## Cách dùng

1. Tải bản dựng sẵn **`NullAd-Windows-x64.exe`** & **`NullAd-Chrome-Extension.zip`** từ mục **Releases**, hoặc tự build:
   ```powershell
   cargo build --release
   .\target\release\nullad.exe
   ```
2. Nạp Extension (`extension/`) vào `chrome://extensions` hoặc `edge://extensions` (bật **Developer mode** → **Load unpacked**).
