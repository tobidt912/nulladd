// src/youtube.rs
use flate2::read::{DeflateDecoder, GzDecoder};
use serde_json::Value;
use std::io::Read;

const AD_RENDERER_KEYS: &[&str] = &[
    "adPlacementRenderer",
    "adSlotRenderer",
    "adInfoRenderer",
    "adMessageRenderer",
    "adVideoEndRenderer",
    "adHoverTextButtonRenderer",
    "adBreakServiceRenderer",
    "aboutThisAdRenderer",
    "playerOverlayAdRenderer",
    "instreamAdPlayerOverlayRenderer",
    "adsEngagementPanelContentRenderer",
    "promotedSparklesWebRenderer",
    "promotedSparklesTextSearchRenderer",
    "promotedVideoRenderer",
    "compactPromotedVideoRenderer",
    "bannerPromoRenderer",
    "statementBannerRenderer",
    "mealbarPromoRenderer",
    "inFeedAdLayoutRenderer",
    "actionCompanionAdRenderer",
    "displayAdRenderer",
    "brandVideoSingletonRenderer",
    "videoMastheadAdRenderer",
    "primetimePromoRenderer",
    "linearAdSequenceRenderer",
    "instreamVideoAdRenderer",
    "playerLegacyDesktopWatchAdsRenderer",
];

const AD_PROP_KEYS: &[&str] = &[
    "adPlacements",
    "playerAds",
    "adSlots",
    "adBreakHeartbeatParams",
    "adBreakParams",
    "adNextParams",
    "adThrottlingParams",
    "adLoggingData",
];

const COSMETIC_CSS: &str = "ytd-ad-slot-renderer,ytd-in-feed-ad-layout-renderer,ytd-promoted-sparkles-web-renderer,ytd-promoted-sparkles-text-search-renderer,ytd-promoted-video-renderer,ytd-compact-promoted-video-renderer,ytd-banner-promo-renderer,ytd-statement-banner-renderer,ytd-companion-slot-renderer,ytd-action-companion-ad-renderer,ytd-display-ad-renderer,ytd-video-masthead-ad-v3-renderer,ytd-player-legacy-desktop-watch-ads-renderer,ytd-ads-engagement-panel-content-renderer,ytd-engagement-panel-section-list-renderer[target-id='engagement-panel-ads'],#player-ads,#masthead-ad,#offer-module,.ytp-ad-overlay-container,.ytp-ad-text-overlay,.ytp-ad-module,.ytp-ad-player-overlay-layout,.ytp-ad-action-interstitial{display:none!important;visibility:hidden!important;height:0!important;min-height:0!important;overflow:hidden!important;}";

pub fn decompress_body(body: &[u8], content_encoding: Option<&str>) -> Option<Vec<u8>> {
    let enc = content_encoding
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();

    if enc.is_empty() || enc == "identity" {
        return Some(body.to_vec());
    }
    if enc.contains("gzip") {
        let mut decoder = GzDecoder::new(body);
        let mut out = Vec::with_capacity(body.len() * 2);
        decoder.read_to_end(&mut out).ok()?;
        return Some(out);
    }
    if enc.contains("deflate") {
        let mut decoder = DeflateDecoder::new(body);
        let mut out = Vec::with_capacity(body.len() * 2);
        decoder.read_to_end(&mut out).ok()?;
        return Some(out);
    }
    if enc.contains("br") {
        let mut decoder = brotli::Decompressor::new(body, 4096);
        let mut out = Vec::with_capacity(body.len() * 2);
        decoder.read_to_end(&mut out).ok()?;
        return Some(out);
    }
    None
}

pub fn scrub_json(raw: &[u8]) -> Option<(Vec<u8>, usize)> {
    let mut val: Value = serde_json::from_slice(raw).ok()?;
    let removed = strip_ad_nodes(&mut val);
    if removed == 0 {
        return None;
    }
    let out = serde_json::to_vec(&val).ok()?;
    Some((out, removed))
}

/// Scrubs JSON payloads inside YouTube's `multipart/mixed` `/youtubei/v1/get_watch` stream.
pub fn scrub_multipart_json(raw: &[u8]) -> Option<(Vec<u8>, usize)> {
    let Ok(text) = std::str::from_utf8(raw) else {
        return None;
    };
    let mut out = String::with_capacity(text.len());
    let mut total_removed = 0usize;
    let mut pos = 0usize;

    while pos < text.len() {
        let Some(rel_start) = text[pos..].find("\r\n\r\n{") else {
            out.push_str(&text[pos..]);
            break;
        };
        let json_start = pos + rel_start + 4;
        out.push_str(&text[pos..json_start]);

        if let Some(json_end) = find_balanced_json_end(text, json_start) {
            let slice = &text[json_start..json_end];
            if let Some((cleaned, count)) = scrub_json(slice.as_bytes()) {
                if let Ok(clean_str) = std::str::from_utf8(&cleaned) {
                    out.push_str(clean_str);
                    total_removed += count;
                    pos = json_end;
                    continue;
                }
            }
            out.push_str(slice);
            pos = json_end;
        } else {
            out.push_str(&text[json_start..]);
            break;
        }
    }

    if total_removed > 0 {
        Some((out.into_bytes(), total_removed))
    } else {
        None
    }
}

fn is_ad_renderer_key(k: &str) -> bool {
    AD_RENDERER_KEYS.iter().any(|&ad| ad == k)
}

fn is_ad_key(k: &str) -> bool {
    is_ad_renderer_key(k) || AD_PROP_KEYS.iter().any(|&ad| ad == k)
}

fn array_item_is_ad(item: &Value) -> bool {
    let Some(map) = item.as_object() else {
        return false;
    };
    if map.contains_key("playerResponse")
        || map.contains_key("watchNextResponse")
        || map.contains_key("videoDetails")
        || map.contains_key("streamingData")
    {
        return false;
    }
    if map.keys().any(|k| is_ad_renderer_key(k)) {
        return true;
    }
    if let Some(panel) = map
        .get("engagementPanelSectionListRenderer")
        .and_then(Value::as_object)
    {
        if panel
            .get("targetId")
            .and_then(Value::as_str)
            .map(|id| id == "engagement-panel-ads" || id.contains("ads"))
            .unwrap_or(false)
        {
            return true;
        }
        if let Some(content) = panel.get("content").and_then(Value::as_object) {
            if content.contains_key("adsEngagementPanelContentRenderer") {
                return true;
            }
        }
    }
    if let Some(rich) = map.get("richItemRenderer").and_then(Value::as_object) {
        if let Some(content) = rich.get("content").and_then(Value::as_object) {
            if content.keys().any(|k| is_ad_renderer_key(k)) {
                return true;
            }
        }
    }
    if let Some(item_sec) = map.get("itemSectionRenderer").and_then(Value::as_object) {
        if let Some(contents) = item_sec.get("contents").and_then(Value::as_array) {
            if !contents.is_empty() && contents.iter().all(array_item_is_ad) {
                return true;
            }
        }
    }
    false
}

fn strip_ad_nodes(val: &mut Value) -> usize {
    let mut removed = 0usize;
    match val {
        Value::Object(map) => {
            let keys_to_remove: Vec<String> = map
                .keys()
                .filter(|k| is_ad_key(k))
                .cloned()
                .collect();
            for k in keys_to_remove {
                if let Some(old) = map.remove(&k) {
                    let count = match old {
                        Value::Array(ref a) => a.len().max(1),
                        _ => 1,
                    };
                    removed += count;
                }
            }
            for child in map.values_mut() {
                removed += strip_ad_nodes(child);
            }
        }
        Value::Array(arr) => {
            let before = arr.len();
            arr.retain(|item| !array_item_is_ad(item));
            removed += before - arr.len();
            for child in arr.iter_mut() {
                removed += strip_ad_nodes(child);
            }
        }
        _ => {}
    }
    removed
}

/// Scrubs inline `ytInitialPlayerResponse` and `ytInitialData` JSON directly inside YouTube HTML
/// AND injects a CSP-nonce-matched `<style>` + runtime `<script>` guard.
pub fn scrub_html(raw: &[u8]) -> Option<(Vec<u8>, usize)> {
    let Ok(html_in) = std::str::from_utf8(raw) else {
        return None;
    };
    if !html_in.contains("<head") {
        return None;
    }

    let mut html = html_in.to_string();
    let mut scrubbed_count = 0usize;

    for marker in [
        "var ytInitialPlayerResponse = ",
        "window[\"ytInitialPlayerResponse\"] = ",
        "var ytInitialData = ",
        "window[\"ytInitialData\"] = ",
    ] {
        let (next_html, c) = scrub_embedded_json_assignment(&html, marker);
        if c > 0 {
            html = next_html;
            scrubbed_count += c;
        }
    }

    let nonce_attr = extract_script_nonce(&html)
        .map(|n| format!(r#" nonce="{n}""#))
        .unwrap_or_default();

    let guard_block = format!(
        r#"<style{nonce_attr}>{COSMETIC_CSS}</style><script{nonce_attr}>(function(){{if(window.__nulladYt)return;window.__nulladYt=1;const K=new Set(["adPlacements","playerAds","adSlots","adBreakHeartbeatParams","adBreakParams","adNextParams","adPlacementRenderer","adSlotRenderer","adInfoRenderer","adsEngagementPanelContentRenderer","promotedSparklesWebRenderer","promotedSparklesTextSearchRenderer","promotedVideoRenderer","compactPromotedVideoRenderer","bannerPromoRenderer","inFeedAdLayoutRenderer","actionCompanionAdRenderer","displayAdRenderer","playerLegacyDesktopWatchAdsRenderer"]);function isAdObj(x){{if(!x||typeof x!=="object")return false;for(const k of Object.keys(x)){{if(K.has(k))return true;}}if(x.engagementPanelSectionListRenderer&&x.engagementPanelSectionListRenderer.targetId==="engagement-panel-ads")return true;if(x.richItemRenderer&&x.richItemRenderer.content&&Object.keys(x.richItemRenderer.content).some(k=>K.has(k)))return true;return false;}}function clean(o){{if(!o||typeof o!=="object")return o;if(Array.isArray(o))return o.filter(x=>!isAdObj(x)).map(clean);for(const k of Object.keys(o)){{if(K.has(k))delete o[k];else o[k]=clean(o[k]);}}return o;}}for(const prop of ["ytInitialPlayerResponse","ytInitialData"]){{let v=window[prop];if(v)clean(v);try{{Object.defineProperty(window,prop,{{configurable:true,get(){{return v;}},set(nv){{v=clean(nv);}}}});}}catch{{}}}}const _jp=JSON.parse;JSON.parse=function(){{const r=_jp.apply(this,arguments);if(r&&typeof r==="object"&&(r.adPlacements||r.playerAds||r.adSlots||r.engagementPanels))clean(r);return r;}};const _f=window.fetch;window.fetch=async function(i,init){{const u=typeof i==="string"?i:(i&&i.url)||"";if(u.includes("/pagead/")||u.includes("/api/stats/ads")||u.includes("/ptracking")||u.includes("/get_midroll_info"))return new Response("",{{status:204}});const r=await _f.apply(this,arguments);if(u.includes("/youtubei/v1/player")||u.includes("/youtubei/v1/next")||u.includes("/youtubei/v1/browse")||u.includes("/youtubei/v1/search")||u.includes("/youtubei/v1/get_watch")){{try{{const ct=(r.headers.get("content-type")||"").toLowerCase();if(ct.includes("json")){{const d=clean(await r.clone().json());const h=new Headers(r.headers);h.delete("content-length");return new Response(JSON.stringify(d),{{status:r.status,statusText:r.statusText,headers:h}});}}}}catch{{}}}}return r;}};let _muted=null;setInterval(()=>{{const mp=document.getElementById("movie_player");const v=document.querySelector("video.html5-main-video");const isAd=mp&&(mp.classList.contains("ad-showing")||mp.classList.contains("ad-interrupting"));if(isAd&&v){{if(_muted===null)_muted=v.muted;v.muted=true;try{{v.playbackRate=16;}}catch{{}}if(isFinite(v.duration)&&v.duration>0)v.currentTime=Math.max(0,v.duration-0.05);document.querySelectorAll(".ytp-skip-ad-button,.ytp-ad-skip-button,.ytp-ad-skip-button-modern,.ytp-skip-ad-button__text,button[id^='skip-button']").forEach(b=>b.click());}}else if(_muted!==null&&v){{v.muted=_muted;try{{if(v.playbackRate>2)v.playbackRate=1;}}catch{{}}_muted=null;}}document.querySelectorAll("ytd-ad-slot-renderer,#player-ads,ytd-companion-slot-renderer,ytd-ads-engagement-panel-content-renderer,ytd-engagement-panel-section-list-renderer[target-id='engagement-panel-ads'],ytd-enforcement-message-view-model").forEach(e=>{{const d=e.closest("tp-yt-paper-dialog");if(d)d.remove();else e.remove();}});}},250);}})();</script>"#
    );

    if let Some(pos) = html.find("<head>") {
        let insert_at = pos + 6;
        let mut out = String::with_capacity(html.len() + guard_block.len());
        out.push_str(&html[..insert_at]);
        out.push_str(&guard_block);
        out.push_str(&html[insert_at..]);
        return Some((out.into_bytes(), scrubbed_count));
    }

    if let Some(pos) = html.find("<head ") {
        if let Some(rel_end) = html[pos..].find('>') {
            let insert_at = pos + rel_end + 1;
            let mut out = String::with_capacity(html.len() + guard_block.len());
            out.push_str(&html[..insert_at]);
            out.push_str(&guard_block);
            out.push_str(&html[insert_at..]);
            return Some((out.into_bytes(), scrubbed_count));
        }
    }

    None
}

fn scrub_embedded_json_assignment(html: &str, marker: &str) -> (String, usize) {
    let Some(start_marker) = html.find(marker) else {
        return (html.to_string(), 0);
    };
    let json_start = start_marker + marker.len();
    if html.as_bytes().get(json_start) != Some(&b'{') {
        return (html.to_string(), 0);
    }
    let Some(json_end) = find_balanced_json_end(html, json_start) else {
        return (html.to_string(), 0);
    };
    let raw_json = &html[json_start..json_end];
    if let Some((cleaned, count)) = scrub_json(raw_json.as_bytes()) {
        if let Ok(clean_str) = std::str::from_utf8(&cleaned) {
            let mut out = String::with_capacity(html.len());
            out.push_str(&html[..json_start]);
            out.push_str(clean_str);
            out.push_str(&html[json_end..]);
            return (out, count);
        }
    }
    (html.to_string(), 0)
}

fn find_balanced_json_end(s: &str, start: usize) -> Option<usize> {
    let bytes = s.as_bytes();
    if bytes.get(start) != Some(&b'{') {
        return None;
    }
    let mut depth = 0usize;
    let mut in_str = false;
    let mut escaped = false;

    for (offset, &b) in bytes[start..].iter().enumerate() {
        if in_str {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_str = false;
            }
            continue;
        }
        match b {
            b'"' => in_str = true,
            b'{' => depth += 1,
            b'}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(start + offset + 1);
                }
            }
            _ => {}
        }
    }
    None
}

fn extract_script_nonce(html: &str) -> Option<&str> {
    let marker = r#"<script nonce=""#;
    let start = html.find(marker)? + marker.len();
    let end = html[start..].find('"')?;
    let nonce = &html[start..start + end];
    if !nonce.is_empty() && nonce.len() < 128 && nonce.bytes().all(|b| b.is_ascii_graphic()) {
        Some(nonce)
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scrubs_youtube_player_and_engagement_panel_ads() {
        let payload = br#"{
            "videoDetails": {"videoId": "abc123"},
            "adPlacements": [{"adPlacementRenderer": {}}, {"adPlacementRenderer": {}}],
            "playerAds": [{"playerLegacyDesktopWatchAdsRenderer": {}}],
            "adSlots": [{"adSlotRenderer": {}}],
            "engagementPanels": [
                {"engagementPanelSectionListRenderer": {"targetId": "engagement-panel-ads", "content": {"adsEngagementPanelContentRenderer": {}}}},
                {"engagementPanelSectionListRenderer": {"targetId": "engagement-panel-comments-section"}}
            ]
        }"#;
        let (cleaned, count) = scrub_json(payload).expect("should scrub");
        assert!(count >= 5);
        let parsed: Value = serde_json::from_slice(&cleaned).unwrap();
        assert!(parsed.get("adPlacements").is_none());
        assert!(parsed.get("playerAds").is_none());
        assert!(parsed.get("adSlots").is_none());
        assert_eq!(parsed["engagementPanels"].as_array().unwrap().len(), 1);
        assert_eq!(parsed["videoDetails"]["videoId"], "abc123");
    }

    #[test]
    fn scrubs_inline_html_json_and_injects_nonce_style_script() {
        let html = br#"<html><head><script nonce="XYZ_123">var ytInitialPlayerResponse = {"videoDetails":{"id":"1"},"adPlacements":[{"x":1}]};</script></head><body></body></html>"#;
        let (out, count) = scrub_html(html).expect("should scrub and inject");
        assert_eq!(count, 1);
        let s = String::from_utf8(out).unwrap();
        assert!(s.contains(r#"<style nonce="XYZ_123">"#));
        assert!(s.contains(r#"<script nonce="XYZ_123">(function()"#));
        assert!(!s.contains(r#""adPlacements":[{"x":1}]"#));
    }
}
