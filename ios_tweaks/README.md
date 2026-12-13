# NullAd iOS Tweaks (`.dylib`) — by Tran Thanh Dat

Bộ tweak tự viết 100% bằng **Objective-C Runtime Swizzling** (không phụ thuộc Jailbreak/Substrate), dùng tiêm trực tiếp vào app **YouTube** và **Spotify** gốc bằng **Sideloadly** trên Windows.

## Thành phần
- **`NullAdYouTube.dylib`**:
  - Vô hiệu hóa `adPlacementsArray`, `playerAdsArray`, `adSlotsArray`, `adBreakHeartbeatParams` trong `YTIPlayerResponse` và chặn luồng lên lịch quảng cáo `YTAdsControlFlowManager`.
  - Lọc sạch thẻ quảng cáo feed / trang xem (`YTIItemSectionRenderer`, `YTIRichGridRenderer`, `YTISectionListRenderer`, `engagement-panel-ads`).
  - Mở **Phát nền tắt màn hình (Background Play)** và **Picture-in-Picture (PiP)**.
  - Tự kéo thêm hook mới ngầm từ `ota/ios_tweak_hooks.json` trên GitHub mà không cần build lại `.dylib`.
- **`NullAdSpotify.dylib`**:
  - Chặn toàn bộ request quảng cáo `/ads/`, `/ad-logic/`, `/gabo-receiver-service`, `adeventtracker.spotify.com` ở tầng `NSURLSession`.
  - Ghi đè cờ quảng cáo trong `SPTProductState` và tắt `SPTAdsFeatureProperties` / `SPTAdsManagerImplementation`.
  - Tự kéo thêm hook mới ngầm từ `ota/ios_tweak_hooks.json`.

## Cách build & cài bằng Sideloadly
1. Push repo lên GitHub → vào tab **Actions** → chọn **Build iOS Tweaks (.dylib — NullAd)** → bấm **Run workflow**.
2. Tải `NullAdYouTube.dylib` và `NullAdSpotify.dylib` trong mục **Releases**.
3. Mở **Sideloadly** trên Windows:
   - Kéo file `.ipa` gốc đã giải mã (*decrypted IPA*) của YouTube (hoặc Spotify) vào.
   - Bấm **Advanced options** → mục **Inject dylibs/frameworks** → chọn file `NullAdYouTube.dylib` (hoặc `NullAdSpotify.dylib`).
   - Bấm **Start**.
4. Mở app trên iPhone: thấy thông báo nhỏ ở mép trên **`Ø NullAd YouTube (... hooks) • by Tran Thanh Dat`** là tweak đã nạp thành công.
