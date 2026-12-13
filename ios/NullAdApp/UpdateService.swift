// ios/NullAdApp/UpdateService.swift
import Foundation

struct GitHubReleaseInfo: Decodable {
    let tagName: String
    let htmlUrl: String
    let body: String?
    let assets: [GitHubAsset]

    enum CodingKeys: String, CodingKey {
        case tagName = "tag_name"
        case htmlUrl = "html_url"
        case body
        case assets
    }
}

struct GitHubAsset: Decodable {
    let name: String
    let browserDownloadUrl: String

    enum CodingKeys: String, CodingKey {
        case name
        case browserDownloadUrl = "browser_download_url"
    }
}

struct OTAConfigMeta: Decodable {
    let version: String
    let updatedAt: String?
}

@MainActor
final class UpdateService: ObservableObject {
    @Published var repoSlug: String {
        didSet { UserDefaults.standard.set(repoSlug, forKey: "nullad_github_repo") }
    }
    @Published var statusMessage: String = "Chưa kiểm tra"
    @Published var latestVersion: String?
    @Published var downloadURL: URL?
    @Published var isChecking: Bool = false
    @Published var hasNewVersion: Bool = false

    // Silent OTA state (no IPA reinstall required)
    @Published var dnsProviders: [DNSProviderItem] = DNSProviderItem.defaults
    @Published var otaVersion: String = "builtin"
    @Published var otaStatus: String = "Sẵn sàng đồng bộ ngầm từ GitHub"
    @Published var isSyncingOTA: Bool = false

    var currentVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "1.0.1"
    }

    init() {
        self.repoSlug = UserDefaults.standard.string(forKey: "nullad_github_repo") ?? "tobidt912/nulladd"
        if let savedVer = UserDefaults.standard.string(forKey: "nullad_ota_ver") {
            self.otaVersion = savedVer
        }
        if let cachedData = UserDefaults.standard.data(forKey: "nullad_ota_dns_json"),
           let manifest = try? JSONDecoder().decode(OTADNSManifest.self, from: cachedData),
           !manifest.providers.isEmpty {
            self.dnsProviders = manifest.providers
        }
    }

    var sideStoreSourceURL: String {
        let clean = repoSlug.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !clean.isEmpty else { return "" }
        return "https://raw.githubusercontent.com/\(clean)/main/altstore-source.json"
    }

    func syncOTA(silent: Bool = false) async {
        let clean = repoSlug.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.contains("/") else { return }

        isSyncingOTA = true
        defer { isSyncingOTA = false }

        let stamp = Int(Date().timeIntervalSince1970 / 60)
        var syncedVer = otaVersion

        // 1. Sync OTA DNS providers list
        if let dnsURL = URL(string: "https://raw.githubusercontent.com/\(clean)/main/ota/dns.json?t=\(stamp)") {
            var req = URLRequest(url: dnsURL)
            req.cachePolicy = .reloadIgnoringLocalCacheData
            req.timeoutInterval = 12
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, http.statusCode == 200,
               let manifest = try? JSONDecoder().decode(OTADNSManifest.self, from: data),
               !manifest.providers.isEmpty {
                dnsProviders = manifest.providers
                UserDefaults.standard.set(data, forKey: "nullad_ota_dns_json")
                syncedVer = manifest.version
            }
        }

        // 2. Sync OTA rules metadata
        if let cfgURL = URL(string: "https://raw.githubusercontent.com/\(clean)/main/ota/config.json?t=\(stamp)") {
            var req = URLRequest(url: cfgURL)
            req.cachePolicy = .reloadIgnoringLocalCacheData
            req.timeoutInterval = 12
            if let (data, resp) = try? await URLSession.shared.data(for: req),
               let http = resp as? HTTPURLResponse, http.statusCode == 200,
               let meta = try? JSONDecoder().decode(OTAConfigMeta.self, from: data) {
                syncedVer = meta.version
                UserDefaults.standard.set(syncedVer, forKey: "nullad_ota_ver")
                otaVersion = syncedVer
                otaStatus = "Đã đồng bộ OTA v\(syncedVer) ngầm từ GitHub (\(dnsProviders.count) máy chủ DNS)."
                return
            }
        }

        if !silent {
            otaStatus = "Không kết nối được GitHub OTA — đang dùng bộ lọc lưu sẵn (v\(otaVersion))."
        }
    }

    func checkForUpdates() async {
        let clean = repoSlug.trimmingCharacters(in: .whitespacesAndNewlines)
        guard clean.contains("/") else {
            statusMessage = "Nhập đúng định dạng GitHub repo: owner/ten-repo"
            return
        }
        guard let url = URL(string: "https://api.github.com/repos/\(clean)/releases/latest") else {
            statusMessage = "URL repo không hợp lệ."
            return
        }

        isChecking = true
        defer { isChecking = false }

        var req = URLRequest(url: url)
        req.setValue("NullAd-iOS/\(currentVersion)", forHTTPHeaderField: "User-Agent")
        req.setValue("application/vnd.github+json", forHTTPHeaderField: "Accept")
        req.timeoutInterval = 15

        do {
            let (data, resp) = try await URLSession.shared.data(for: req)
            if let http = resp as? HTTPURLResponse, http.statusCode != 200 {
                statusMessage = "Chưa có Release trên GitHub (HTTP \(http.statusCode))."
                return
            }
            let release = try JSONDecoder().decode(GitHubReleaseInfo.self, from: data)
            let normalizedTag = release.tagName.trimmingCharacters(in: CharacterSet(charactersIn: "vV "))
            latestVersion = normalizedTag

            if let ipa = release.assets.first(where: { $0.name.lowercased().hasSuffix(".ipa") }),
               let assetURL = URL(string: ipa.browserDownloadUrl) {
                downloadURL = assetURL
            } else {
                downloadURL = URL(string: release.htmlUrl)
            }

            if normalizedTag.compare(currentVersion, options: .numeric) == .orderedDescending {
                hasNewVersion = true
                statusMessage = "Có bản mới v\(normalizedTag) (hiện tại v\(currentVersion)). Tải IPA hoặc bấm Update trên SideStore."
            } else {
                hasNewVersion = false
                statusMessage = "Đang ở bản mới nhất (v\(currentVersion))."
            }
        } catch {
            statusMessage = "Kiểm tra cập nhật lỗi: \(error.localizedDescription)"
        }
    }
}
