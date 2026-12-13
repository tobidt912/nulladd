// ios/NullAdSafariExtension/SafariWebExtensionHandler.swift
import Foundation
import SafariServices

class SafariWebExtensionHandler: NSObject, NSExtensionRequestHandling {
    func beginRequest(with context: NSExtensionContext) {
        let response = NSExtensionItem()
        response.userInfo = [SFExtensionMessageKey: ["status": "ok", "engine": "NullAd-iOS"]]
        context.completeRequest(returningItems: [response], completionHandler: nil)
    }
}
