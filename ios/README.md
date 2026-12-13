# NullAd iOS (Safari Web Extension + Encrypted DNS Profile)

Dự án iOS viết bằng **SwiftUI + Safari Web Extension**, build tự động ra file `.ipa` trên **GitHub Actions (`macos-latest`)** mà không cần máy Mac và **không cần tài khoản Apple Developer trả phí ($99/năm)**.

## Cách build `.ipa` từ Windows (5 phút)

1. Tạo 1 repository trên GitHub (ví dụ `ten-ban/nullad`) và push thư mục project này lên nhánh `main`:
   ```powershell
   git init
   git branch -M main
   git add .
   git commit -m "init: NullAd Windows + iOS"
   git remote add origin https://github.com/<owner>/<repo>.git
   git push -u origin main
   ```
2. Vào tab **Actions** trên GitHub → chọn workflow **Build iOS IPA (NullAd)** → bấm **Run workflow** (nhập version vd `1.0.0`, tích sẵn *Tự tạo GitHub Release*) — hoặc push tag `git tag v1.0.0 && git push origin v1.0.0`.
3. Chờ ~2–3 phút, GitHub Actions tự xuất file **`NullAd-iOS.ipa`** trong mục **Releases** (và **Artifacts**), đồng thời tự cập nhật `altstore-source.json`.

## Cách cài lên iPhone & tự động Update (không cần cắm máy tính về sau)

- **Cách ngon nhất (SideStore / AltStore)**:
  1. Cài SideStore/AltStore lên iPhone.
  2. Vào mục **Sources** → thêm URL:
     `https://raw.githubusercontent.com/<owner>/<repo>/main/altstore-source.json`
  3. Cài **NullAd** trực tiếp từ Source. Về sau mỗi khi push bản mới / chạy workflow, SideStore tự hiện nút **Update** ngay trên iPhone qua Wi-Fi!
- **Hoặc Sideloadly (Windows)**: tải `NullAd-iOS.ipa` từ GitHub Releases và kéo vào Sideloadly để cài sang iPhone.

## Bật bảo vệ trên iPhone sau khi cài

1. **Chặn YouTube (kèm phát nền tắt màn hình) + Spotify Web trên Safari**:
   - `Cài đặt iPhone → Ứng dụng → Safari → Phần mở rộng → NullAd → Bật + Cho phép tất cả trang web`.
2. **Chặn Google Ads toàn máy (4G/5G + app/game khác)**:
   - Mở app **NullAd** → tab **DNS Toàn Máy** → chọn AdGuard DNS / Mullvad / NextDNS → bấm **Tải & Cài Hồ sơ DNS Toàn Máy** → *Cho phép* → `Cài đặt iPhone → Đã tải về hồ sơ → Cài đặt`.
