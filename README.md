# NullAd — by Tran Thanh Dat

App chặn quảng cáo **Google Ads, YouTube & Spotify** cho **Windows** (Rust + Slint) kèm **Chrome / Edge Companion Extension** (tích hợp **YouTube MV Subtitles** — phụ đề kiểu video nhạc tùy chỉnh live & cập nhật luật chặn OTA ngầm từ GitHub).

## Cập nhật v1.7.6

- Gỡ các selector mồi (`#player-ads`, `#masthead-ad`) khỏi `cosmetic.css`, `ota/config.json`, `src/youtube.rs` và lọc sạch ngay cả khi còn lưu trong cache OTA (`bridge.js`) để tránh YouTube phát hiện chặn cosmetic.
- Bổ sung chống vượt hook qua `<iframe>` (`Node.prototype.appendChild` / `insertBefore` đồng bộ `contentWindow.fetch`), tránh việc script YouTube lấy `fetch` gốc chưa qua lọc.
- Nhận diện thêm tín hiệu treo buffer `0.00 s` / `0x0` (`Map.prototype.has("onSnackbarMessage")` và gói `Uint8Array` 104/105 byte) để phục hồi player tự động qua đủ các chế độ (`channel` → `oaeb` → `eafg`) kèm `#reloadxhr`, bỏ qua màn CAPTCHA.
- Tự tua qua quảng cáo chèn phía máy chủ (`SSAP, AD`) khi `getStatsForNerds().debug_info` báo `SSAP, AD`.
- Rút ngắn timer làm chậm 17 giây (`setTimeout(..., 17000)`) và lọc phản hồi `multipart/mixed` của `/youtubei/v1/get_watch` + `/youtubei/v1/navigation/resolve_url` ngay trong extension.

## Cập nhật v1.7.5

- Giữ nguyên yêu cầu chặn quảng cáo YouTube; không tự chuyển sang cho phép quảng cáo.
- Khi player trả `ERROR`/`UNPLAYABLE` có dấu hiệu khóa do adblock, thử lại các ngữ cảnh phát có giới hạn. Chỉ sử dụng phản hồi thật từ máy chủ; không tạo URL video hoặc sửa lỗi thành `OK`.
- Nếu màn khóa có ngay trong HTML đầu tiên, nạp lại riêng player một lần; giữ vị trí và danh sách phát nếu API player cung cấp chúng.
- Tiếp tục loại bỏ `adPlacements`/`adSlots`, đồng thời giữ metadata heartbeat và theo dõi phát thay vì xóa toàn bộ.
- Sửa thêm nhánh XHR JSON để callback nhận đúng object đã làm sạch trên Chrome.
- Chặn callback đăng ký sự kiện `onAbnormalityDetected` theo cách xử lý hẹp trong [uAssets YouTube quick fixes](https://github.com/uBlockOrigin/uAssets/blob/master/filters/quick-fixes.txt); các Promise khác vẫn hoạt động bình thường.

Đã kiểm tra các luồng phục hồi bằng máy chủ HTTP cục bộ trên Chrome. Các kiểm tra này chưa xác nhận hiệu quả trên mọi tài khoản hoặc mọi biến thể thử nghiệm của YouTube. Phiên bản OTA và phiên bản extension là hai phiên bản riêng; nguồn OTA từ GitHub hiện vẫn có thể trả `1.0.0`.

## Cập nhật v1.7.4

- Sửa luật OTA dùng `fetch` sai loại tài nguyên DNR; tự chuyển luật cũ sang `xmlhttprequest` và báo lỗi khi đồng bộ thất bại.
- Cho các endpoint kiểm tra phát video nhận phản hồi thật; bỏ chuyển hướng sang script giả. Proxy Windows giữ các hostname kiểm tra chính xác có thể truy cập được khi bật lọc YouTube.
- Sửa XHR: dữ liệu sạch có sẵn trước `readyState=4`, callback chỉ chạy một lần, hỗ trợ JSON, hủy yêu cầu và tái sử dụng đối tượng.
- Bỏ gỡ service worker, tự reload và sửa trạng thái `ERROR` thành `OK`. Giữ thông báo lỗi thật nếu phản hồi không có video phát được.
- App Windows và extension dùng chung runtime YouTube để tránh hai bộ hook/watchdog chạy cùng lúc.
- Tắt chặn sẽ gỡ cả luật OTA và CSS; bật lại khôi phục luật đã lưu.

Nạp lại extension ở `chrome://extensions` hoặc `edge://extensions`, kiểm tra phiên bản **1.7.6**, rồi tải lại trang YouTube. Nếu dùng app Windows, thoát bản cũ từ khay hệ thống trước khi mở EXE mới. Cập nhật OTA chỉ thay luật/cấu hình; mã JavaScript mới cần nạp lại extension.

Thông báo “Ad blockers violate YouTube's Terms of Service” có thể là phản hồi khóa phát từ máy chủ. Bản sửa xử lý các lỗi cục bộ đã tái hiện; khi máy chủ vẫn trả lỗi và không cấp luồng video, ứng dụng giữ thông báo đó thay vì giấu lỗi thành màn hình đen. Trường hợp này có thể tắt riêng mục YouTube để kiểm tra phát lại.

Kiểm tra bằng `node --test tests/*.test.cjs`, `cargo test --locked --offline`; kiểm tra Chrome với dữ liệu cục bộ bằng `node tests/browser-smoke.cjs` (Windows có Chrome, hoặc đặt `CHROME_PATH`). Bài kiểm tra Chrome dùng profile tách biệt, không mở video thật.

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
