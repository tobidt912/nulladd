// ios/NullAdApp/ContentView.swift
import SwiftUI
import UIKit

struct ContentView: View {
    @StateObject private var dnsServer = DNSProfileServer()
    @StateObject private var updater = UpdateService()

    @State private var selectedProvider: DNSProvider = .adguard
    @State private var nextDnsId: String = UserDefaults.standard.string(forKey: "nullad_nextdns_id") ?? ""
    @State private var statusBanner: String = ""
    @State private var selectedTab: Int = 0

    @Environment(\.openURL) private var openURL

    var body: some View {
        TabView(selection: $selectedTab) {
            overviewTab
                .tabItem {
                    Label("Tổng quan", systemImage: "shield.lefthalf.filled")
                }
                .tag(0)

            dnsTab
                .tabItem {
                    Label("DNS Toàn Máy", systemImage: "network")
                }
                .tag(1)

            updateTab
                .tabItem {
                    Label("Cập nhật", systemImage: "arrow.triangle.2.circlepath")
                }
                .tag(2)
        }
        .tint(.white)
        .background(Color(red: 0.035, green: 0.035, blue: 0.043))
    }

    private var overviewTab: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    // Header Card
                    VStack(alignment: .leading, spacing: 10) {
                        HStack {
                            ZStack {
                                RoundedRectangle(cornerRadius: 10)
                                    .fill(.white)
                                    .frame(width: 38, height: 38)
                                Text("Ø")
                                    .font(.system(size: 22, weight: .black))
                                    .foregroundColor(.black)
                            }
                            VStack(alignment: .leading, spacing: 2) {
                                Text("NULLAD iOS")
                                    .font(.system(size: 18, weight: .heavy))
                                    .tracking(1.2)
                                Text("Safari Extension + DNS • v\(updater.currentVersion) • by Tran Thanh Dat")
                                    .font(.caption)
                                    .foregroundColor(.gray)
                            }
                            Spacer()
                        }

                        Text("Ứng dụng chặn sạch quảng cáo YouTube trên Safari (kèm phát nền khi tắt màn hình), Google Ads & Spotify Web — hoạt động độc lập cả Wi-Fi lẫn 4G/5G. Phát triển by Tran Thanh Dat.")
                            .font(.footnote)
                            .foregroundColor(Color(white: 0.72))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(16)
                    .background(cardBg)

                    // Safari Extension Setup Card
                    VStack(alignment: .leading, spacing: 12) {
                        Label("Bước 1: Bật NullAd trong Safari", systemImage: "safari")
                            .font(.headline)
                            .foregroundColor(.white)

                        stepRow("1", "Mở Cài đặt iPhone → Ứng dụng → Safari → Phần mở rộng (Extensions).")
                        stepRow("2", "Chọn NullAd → bật Cho phép phần mở rộng.")
                        stepRow("3", "Trong mục Quyền (Permissions), chọn Luôn cho phép (Allow) với mọi trang web.")
                        stepRow("4", "Mở youtube.com trên Safari — tự động chặn quảng cáo video, banner và cho phát nền.")

                        Button {
                            if let url = URL(string: UIApplication.openSettingsURLString) {
                                openURL(url)
                            }
                        } label: {
                            Text("Mở Cài đặt iPhone")
                                .font(.subheadline.bold())
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 12)
                                .background(.white)
                                .foregroundColor(.black)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                    }
                    .padding(16)
                    .background(cardBg)

                    // Quick jump to DNS
                    VStack(alignment: .leading, spacing: 10) {
                        Label("Bước 2: Chặn Google Ads toàn máy (4G/5G)", systemImage: "antenna.radiowaves.left.and.right")
                            .font(.headline)
                            .foregroundColor(.white)

                        Text("Cài Hồ sơ DNS mã hóa (DoH) 1 chạm để chặn quảng cáo trong các app và game khác kể cả khi không mở NullAd.")
                            .font(.footnote)
                            .foregroundColor(Color(white: 0.7))

                        Button {
                            selectedTab = 1
                        } label: {
                            Text("Cấu hình DNS Toàn Máy →")
                                .font(.subheadline.bold())
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 11)
                                .background(Color(white: 0.16))
                                .foregroundColor(.white)
                                .overlay(
                                    RoundedRectangle(cornerRadius: 10)
                                        .stroke(Color(white: 0.25), lineWidth: 1)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                    }
                    .padding(16)
                    .background(cardBg)
                }
                .padding(16)
            }
            .background(Color(red: 0.035, green: 0.035, blue: 0.043))
            .navigationTitle("NullAd")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var dnsTab: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 10) {
                        Text("CHỌN MÁY CHỦ DNS CHẶN QUẢNG CÁO")
                            .font(.caption.bold())
                            .foregroundColor(.gray)

                        ForEach(DNSProvider.allCases) { item in
                            Button {
                                selectedProvider = item
                            } label: {
                                HStack(alignment: .top, spacing: 12) {
                                    Image(systemName: selectedProvider == item ? "checkmark.circle.fill" : "circle")
                                        .foregroundColor(selectedProvider == item ? .white : .gray)
                                        .padding(.top, 2)
                                    VStack(alignment: .leading, spacing: 3) {
                                        Text(item.rawValue)
                                            .font(.subheadline.bold())
                                            .foregroundColor(.white)
                                            .multilineTextAlignment(.leading)
                                        Text(item.subtitle)
                                            .font(.caption)
                                            .foregroundColor(.gray)
                                            .multilineTextAlignment(.leading)
                                    }
                                    Spacer()
                                }
                                .padding(12)
                                .background(selectedProvider == item ? Color(white: 0.14) : Color(white: 0.08))
                                .overlay(
                                    RoundedRectangle(cornerRadius: 10)
                                        .stroke(selectedProvider == item ? Color.white.opacity(0.6) : Color(white: 0.18), lineWidth: 1)
                                )
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                            }
                        }

                        if selectedProvider == .nextdns {
                            VStack(alignment: .leading, spacing: 6) {
                                Text("NextDNS Configuration ID (vd: a1b2c3)")
                                    .font(.caption)
                                    .foregroundColor(.gray)
                                TextField("Nhập NextDNS ID...", text: $nextDnsId)
                                    .textInputAutocapitalization(.never)
                                    .autocorrectionDisabled()
                                    .padding(10)
                                    .background(Color(white: 0.1))
                                    .cornerRadius(8)
                                    .onChange(of: nextDnsId) { newVal in
                                        UserDefaults.standard.set(newVal, forKey: "nullad_nextdns_id")
                                    }
                            }
                            .padding(.top, 4)
                        }

                        Button {
                            if let url = dnsServer.prepareAndGetInstallURL(provider: selectedProvider, nextDnsId: nextDnsId) {
                                statusBanner = "Đã gửi hồ sơ DNS sang Safari. Bấm Cho phép → vào Cài đặt → Đã tải về hồ sơ → Cài đặt."
                                openURL(url)
                            } else {
                                statusBanner = "Không tạo được hồ sơ DNS cục bộ."
                            }
                        } label: {
                            Text("Tải & Cài Hồ sơ DNS Toàn Máy")
                                .font(.subheadline.bold())
                                .frame(maxWidth: .infinity)
                                .padding(.vertical, 13)
                                .background(.white)
                                .foregroundColor(.black)
                                .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                        .padding(.top, 6)

                        if !statusBanner.isEmpty {
                            Text(statusBanner)
                                .font(.caption)
                                .foregroundColor(Color(red: 0.53, green: 0.94, blue: 0.67))
                                .padding(10)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .background(Color(red: 0.02, green: 0.18, blue: 0.09))
                                .cornerRadius(8)
                        }
                    }
                    .padding(16)
                    .background(cardBg)

                    VStack(alignment: .leading, spacing: 8) {
                        Text("CÁCH BẬT SAU KHI TẢI HỒ SƠ")
                            .font(.caption.bold())
                            .foregroundColor(.gray)
                        stepRow("1", "Safari hiện thông báo tải hồ sơ cấu hình → bấm Cho phép (Allow).")
                        stepRow("2", "Vào Cài đặt iPhone → Đã tải về hồ sơ (hoặc Cài đặt chung → Quản lý VPN & Thiết bị).")
                        stepRow("3", "Chọn NullAd DNS → bấm Cài đặt → nhập mật mã máy. Từ lúc này cả Wi-Fi lẫn 4G/5G đều chặn quảng cáo ngầm.")
                    }
                    .padding(16)
                    .background(cardBg)
                }
                .padding(16)
            }
            .background(Color(red: 0.035, green: 0.035, blue: 0.043))
            .navigationTitle("DNS Toàn Máy")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private var updateTab: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 12) {
                        Text("CẬP NHẬT TỰ ĐỘNG QUA GITHUB + SIDESTORE")
                            .font(.caption.bold())
                            .foregroundColor(.gray)

                        Text("Phiên bản hiện tại: v\(updater.currentVersion)")
                            .font(.headline)
                            .foregroundColor(.white)

                        VStack(alignment: .leading, spacing: 6) {
                            Text("GitHub Repository (vd: ten-ban/nullad)")
                                .font(.caption)
                                .foregroundColor(.gray)
                            TextField("owner/repo", text: $updater.repoSlug)
                                .textInputAutocapitalization(.never)
                                .autocorrectionDisabled()
                                .padding(10)
                                .background(Color(white: 0.1))
                                .cornerRadius(8)
                        }

                        Button {
                            Task { await updater.checkForUpdates() }
                        } label: {
                            HStack {
                                if updater.isChecking {
                                    ProgressView().tint(.black)
                                }
                                Text(updater.isChecking ? "Đang kiểm tra..." : "Kiểm tra bản mới trên GitHub")
                                    .font(.subheadline.bold())
                            }
                            .frame(maxWidth: .infinity)
                            .padding(.vertical, 12)
                            .background(.white)
                            .foregroundColor(.black)
                            .clipShape(RoundedRectangle(cornerRadius: 10))
                        }
                        .disabled(updater.isChecking)

                        Text(updater.statusMessage)
                            .font(.caption)
                            .foregroundColor(updater.hasNewVersion ? Color(red: 0.99, green: 0.83, blue: 0.30) : Color(white: 0.7))

                        if updater.hasNewVersion, let url = updater.downloadURL {
                            Button {
                                openURL(url)
                            } label: {
                                Text("Tải bản mới (.ipa)")
                                    .font(.subheadline.bold())
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 11)
                                    .background(Color(white: 0.18))
                                    .foregroundColor(.white)
                                    .clipShape(RoundedRectangle(cornerRadius: 10))
                            }
                        }
                    }
                    .padding(16)
                    .background(cardBg)

                    VStack(alignment: .leading, spacing: 10) {
                        Text("SIDESTORE / ALTSTORE SOURCE URL")
                            .font(.caption.bold())
                            .foregroundColor(.gray)

                        Text("Thêm link dưới vào mục Sources trong SideStore/AltStore 1 lần duy nhất. Mỗi lần GitHub Actions build tag mới, app sẽ tự báo nút Update ngay trên iPhone qua Wi-Fi.")
                            .font(.caption)
                            .foregroundColor(Color(white: 0.7))

                        let src = updater.sideStoreSourceURL.isEmpty
                            ? "https://raw.githubusercontent.com/<owner>/<repo>/main/altstore-source.json"
                            : updater.sideStoreSourceURL

                        Text(src)
                            .font(.system(.caption2, design: .monospaced))
                            .foregroundColor(.white)
                            .padding(10)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(Color(white: 0.07))
                            .cornerRadius(8)

                        if !updater.sideStoreSourceURL.isEmpty {
                            Button {
                                UIPasteboard.general.string = updater.sideStoreSourceURL
                            } label: {
                                Text("Copy Source URL cho SideStore")
                                    .font(.caption.bold())
                                    .frame(maxWidth: .infinity)
                                    .padding(.vertical, 10)
                                    .background(Color(white: 0.16))
                                    .foregroundColor(.white)
                                    .clipShape(RoundedRectangle(cornerRadius: 8))
                            }
                        }
                    }
                    .padding(16)
                    .background(cardBg)
                }
                .padding(16)
            }
            .background(Color(red: 0.035, green: 0.035, blue: 0.043))
            .navigationTitle("Cập nhật")
            .navigationBarTitleDisplayMode(.inline)
        }
    }

    private func stepRow(_ num: String, _ text: String) -> some View {
        HStack(alignment: .top, spacing: 10) {
            Text(num)
                .font(.caption2.bold())
                .frame(width: 20, height: 20)
                .background(Color(white: 0.18))
                .foregroundColor(.white)
                .clipShape(Circle())
            Text(text)
                .font(.caption)
                .foregroundColor(Color(white: 0.78))
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
    }

    private var cardBg: some View {
        RoundedRectangle(cornerRadius: 14)
            .fill(Color(red: 0.067, green: 0.067, blue: 0.08))
            .overlay(
                RoundedRectangle(cornerRadius: 14)
                    .stroke(Color(white: 0.15), lineWidth: 1)
            )
    }
}
