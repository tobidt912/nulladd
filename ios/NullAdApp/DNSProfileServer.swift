// ios/NullAdApp/DNSProfileServer.swift
import Foundation
import Network

struct DNSProviderItem: Codable, Identifiable, Equatable {
    let id: String
    let name: String
    let subtitle: String
    let dohURL: String
    let serverAddresses: [String]
    let isNextDNS: Bool

    func resolvedDoHURL(nextDnsId: String) -> String {
        if isNextDNS {
            let clean = nextDnsId.trimmingCharacters(in: .whitespacesAndNewlines)
            let base = dohURL.hasSuffix("/") ? dohURL : "\(dohURL)/"
            return "\(base)\(clean.isEmpty ? "000000" : clean)"
        }
        return dohURL
    }

    static let defaults: [DNSProviderItem] = [
        DNSProviderItem(
            id: "adguard",
            name: "AdGuard DNS (Chặn QC + Tracker)",
            subtitle: "dns.adguard-dns.com • Miễn phí, nhanh, chặn Google Ads & banner app",
            dohURL: "https://dns.adguard-dns.com/dns-query",
            serverAddresses: ["94.140.14.14", "94.140.15.15"],
            isNextDNS: false
        ),
        DNSProviderItem(
            id: "mullvad",
            name: "Mullvad Adblock DNS (Siêu sạch)",
            subtitle: "adblock.dns.mullvad.net • Không log, nhẹ, chặn tracker mạnh",
            dohURL: "https://adblock.dns.mullvad.net/dns-query",
            serverAddresses: ["194.242.2.3"],
            isNextDNS: false
        ),
        DNSProviderItem(
            id: "controld",
            name: "ControlD Free Ads & Trackers",
            subtitle: "p2.freedns.controld.com • Chặn quảng cáo + tracking toàn máy",
            dohURL: "https://freedns.controld.com/p2",
            serverAddresses: ["76.76.2.2", "76.76.10.2"],
            isNextDNS: false
        ),
        DNSProviderItem(
            id: "nextdns",
            name: "NextDNS Riêng (Nhập Profile ID)",
            subtitle: "Dùng cấu hình NextDNS cá nhân của bạn (tùy biến blocklist)",
            dohURL: "https://dns.nextdns.io/",
            serverAddresses: ["45.90.28.0", "45.90.30.0"],
            isNextDNS: true
        ),
    ]
}

struct OTADNSManifest: Codable {
    let version: String
    let updatedAt: String?
    let providers: [DNSProviderItem]
}

/// Lightweight local HTTP server on 127.0.0.1 that serves a valid iOS `.mobileconfig`
/// Encrypted DNS (DoH) profile directly to Safari for 1-tap system-wide installation
/// without requiring a paid $99 Apple Developer NetworkExtension entitlement.
final class DNSProfileServer: ObservableObject {
    private var listener: NWListener?
    private let queue = DispatchQueue(label: "com.nullad.dns-profile-server")
    private var currentProfileData: Data = Data()
    private var activePort: UInt16 = 0

    func prepareAndGetInstallURL(provider: DNSProviderItem, nextDnsId: String) -> URL? {
        let xml = buildMobileConfigXML(provider: provider, nextDnsId: nextDnsId)
        guard let data = xml.data(using: .utf8) else { return nil }
        currentProfileData = data

        if activePort != 0, listener != nil {
            return URL(string: "http://127.0.0.1:\(activePort)/nullad-dns.mobileconfig")
        }

        do {
            let params = NWParameters.tcp
            params.requiredLocalEndpoint = NWEndpoint.hostPort(host: .ipv4(.loopback), port: .any)
            let newListener = try NWListener(using: params)

            let sem = DispatchSemaphore(value: 0)
            var boundPort: UInt16 = 0

            newListener.stateUpdateHandler = { state in
                switch state {
                case .ready:
                    boundPort = newListener.port?.rawValue ?? 0
                    sem.signal()
                case .failed, .cancelled:
                    sem.signal()
                default:
                    break
                }
            }

            newListener.newConnectionHandler = { [weak self] conn in
                self?.handle(connection: conn)
            }

            newListener.start(queue: queue)
            _ = sem.wait(timeout: .now() + 2.0)

            guard boundPort != 0 else {
                newListener.cancel()
                return nil
            }
            self.listener = newListener
            self.activePort = boundPort
            return URL(string: "http://127.0.0.1:\(boundPort)/nullad-dns.mobileconfig")
        } catch {
            return nil
        }
    }

    func stop() {
        listener?.cancel()
        listener = nil
        activePort = 0
    }

    private func handle(connection: NWConnection) {
        connection.start(queue: queue)
        connection.receive(minimumIncompleteLength: 1, maximumLength: 4096) { [weak self] _, _, _, _ in
            guard let self else {
                connection.cancel()
                return
            }
            let body = self.currentProfileData
            let header = [
                "HTTP/1.1 200 OK",
                "Content-Type: application/x-apple-aspen-config",
                "Content-Disposition: attachment; filename=\"NullAd-DNS.mobileconfig\"",
                "Content-Length: \(body.count)",
                "Connection: close",
                "",
                ""
            ].joined(separator: "\r\n")

            var payload = Data(header.utf8)
            payload.append(body)

            connection.send(content: payload, completion: .contentProcessed { _ in
                connection.cancel()
            })
        }
    }

    private func buildMobileConfigXML(provider: DNSProviderItem, nextDnsId: String) -> String {
        let doh = escapeXML(provider.resolvedDoHURL(nextDnsId: nextDnsId))
        let displayName = escapeXML("NullAd DNS — \(provider.name)")
        let ipsXML = provider.serverAddresses
            .map { "                <string>\(escapeXML($0))</string>" }
            .joined(separator: "\n")

        let profileUUID = UUID().uuidString
        let payloadUUID = UUID().uuidString

        return """
        <?xml version="1.0" encoding="UTF-8"?>
        <!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
        <plist version="1.0">
        <dict>
            <key>PayloadContent</key>
            <array>
                <dict>
                    <key>DNSSettings</key>
                    <dict>
                        <key>DNSProtocol</key>
                        <string>HTTPS</string>
                        <key>ServerAddresses</key>
                        <array>
        \(ipsXML)
                        </array>
                        <key>ServerURL</key>
                        <string>\(doh)</string>
                    </dict>
                    <key>OnDemandRules</key>
                    <array>
                        <dict>
                            <key>Action</key>
                            <string>Connect</string>
                        </dict>
                    </array>
                    <key>PayloadDescription</key>
                    <string>Chặn Google Ads, banner quảng cáo và tracker toàn hệ thống iOS qua DNS-over-HTTPS (chạy cả Wi-Fi và 4G/5G).</string>
                    <key>PayloadDisplayName</key>
                    <string>\(displayName)</string>
                    <key>PayloadIdentifier</key>
                    <string>com.nullad.ios.dns.\(payloadUUID)</string>
                    <key>PayloadType</key>
                    <string>com.apple.dnsSettings.managed</string>
                    <key>PayloadUUID</key>
                    <string>\(payloadUUID)</string>
                    <key>PayloadVersion</key>
                    <integer>1</integer>
                </dict>
            </array>
            <key>PayloadDescription</key>
            <string>Hồ sơ DNS mã hóa của NullAd giúp chặn quảng cáo Google Ads và tracker trên toàn bộ iPhone.</string>
            <key>PayloadDisplayName</key>
            <string>\(displayName)</string>
            <key>PayloadIdentifier</key>
            <string>com.nullad.ios.profile.dns</string>
            <key>PayloadOrganization</key>
            <string>NullAd — by Tran Thanh Dat</string>
            <key>PayloadRemovalDisallowed</key>
            <false/>
            <key>PayloadType</key>
            <string>Configuration</string>
            <key>PayloadUUID</key>
            <string>\(profileUUID)</string>
            <key>PayloadVersion</key>
            <integer>1</integer>
        </dict>
        </plist>
        """
    }

    private func escapeXML(_ value: String) -> String {
        value
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\"", with: "&quot;")
    }
}
