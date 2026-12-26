// src/filter.rs
use crate::config::{cached_lists_path, AppConfig};
use crate::stats::EventKind;
use parking_lot::RwLock;
use std::collections::HashSet;
use std::fs;

const BUILTIN_GOOGLE_ADS: &[&str] = &[
    "doubleclick.net",
    "googlesyndication.com",
    "googleadservices.com",
    "adservice.google.com",
    "adservice.google.com.vn",
    "pagead2.googlesyndication.com",
    "tpc.googlesyndication.com",
    "fundingchoicesmessages.google.com",
    "partner.googleadservices.com",
    "ads.google.com",
    "adclick.g.doubleclick.net",
    "googleads.g.doubleclick.net",
    "cm.g.doubleclick.net",
    "stats.g.doubleclick.net",
    "pubads.g.doubleclick.net",
    "securepubads.g.doubleclick.net",
    "static.doubleclick.net",
    "m.doubleclick.net",
    "mediavisor.doubleclick.net",
    "imasdk.googleapis.com",
    "s0.2mdn.net",
    "2mdn.net",
    "adsense.google.com",
    "adsensecustomsearchads.com",
    "admob.com",
    "app-measurement.com",
];

const BUILTIN_YOUTUBE_ADS: &[&str] = &[
    "ads.youtube.com",
    "ad.youtube.com",
    "youtube-ad.com",
];

const BUILTIN_SPOTIFY_ADS: &[&str] = &[
    "adeventtracker.spotify.com",
    "ads-fa.spotify.com",
    "analytics.spotify.com",
    "crashdump.spotify.com",
    "log.spotify.com",
    "log2.spotify.com",
    "pixel.spotify.com",
    "weblb-wg.gslb.spotify.com",
    "audio-sp-ad.spotifycdn.com",
];

const BUILTIN_TRACKERS: &[&str] = &[
    "google-analytics.com",
    "analytics.google.com",
    "googletagmanager.com",
    "googletagservices.com",
    "pixel.facebook.com",
    "an.facebook.com",
    "ads.tiktok.com",
    "analytics.tiktok.com",
    "bat.bing.com",
    "ads.linkedin.com",
    "ads-api.twitter.com",
    "static.ads-twitter.com",
    "amazon-adsystem.com",
    "adnxs.com",
    "taboola.com",
    "outbrain.com",
    "criteo.com",
    "criteo.net",
    "pubmatic.com",
    "rubiconproject.com",
    "openx.net",
    "casalemedia.com",
    "adsrvr.org",
    "moatads.com",
    "scorecardresearch.com",
    "quantserve.com",
    "hotjar.com",
    "mixpanel.com",
    "segment.io",
    "amplitude.com",
    "admicro.vn",
    "eclick.vn",
    "ants.vn",
    "adtima.vn",
    "ambientdsp.com",
    "mgid.com",
    "propellerads.com",
    "popads.net",
    "popcash.net",
    "exoclick.com",
    "adform.net",
    "smartadserver.com",
    "zedo.com",
    "revcontent.com",
    "sharethrough.com",
    "yieldmo.com",
    "33across.com",
    "indexww.com",
    "lijit.com",
    "bidswitch.net",
    "bluekai.com",
    "demdex.net",
    "krxd.net",
    "omtrdc.net",
];

/// Exact hosts that must never be blocked by remote community lists so playback/login never break.
const PROTECTED_EXACT_HOSTS: &[&str] = &[
    "localhost",
    "127.0.0.1",
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtubei.googleapis.com",
    "googlevideo.com",
    "ytimg.com",
    "i.ytimg.com",
    "s.ytimg.com",
    "ggpht.com",
    "accounts.google.com",
    "google.com",
    "www.google.com",
    "spotify.com",
    "open.spotify.com",
    "spclient.wg.spotify.com",
    "apresolve.spotify.com",
    "login5.spotify.com",
    "accounts.spotify.com",
    "scdn.co",
    "i.scdn.co",
    "spotifycdn.com",
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FilterDecision {
    Allow,
    Block(EventKind),
}

struct FilterSets {
    google: HashSet<String>,
    youtube: HashSet<String>,
    spotify: HashSet<String>,
    trackers: HashSet<String>,
    remote: HashSet<String>,
    custom_block: HashSet<String>,
    custom_allow: HashSet<String>,
    protected_exact: HashSet<String>,
    block_google: bool,
    block_youtube: bool,
    block_spotify: bool,
    block_trackers: bool,
}

pub struct FilterEngine {
    sets: RwLock<FilterSets>,
}

impl FilterEngine {
    pub fn new(cfg: &AppConfig) -> Self {
        let mut remote = HashSet::new();
        let cache_file = cached_lists_path();
        if let Ok(content) = fs::read_to_string(&cache_file) {
            for line in content.lines() {
                let d = line.trim().to_ascii_lowercase();
                if !d.is_empty() && !d.starts_with('#') {
                    remote.insert(d);
                }
            }
        }

        let protected_exact: HashSet<String> = PROTECTED_EXACT_HOSTS
            .iter()
            .map(|s| s.to_string())
            .collect();

        let sets = FilterSets {
            google: BUILTIN_GOOGLE_ADS.iter().map(|s| s.to_string()).collect(),
            youtube: BUILTIN_YOUTUBE_ADS.iter().map(|s| s.to_string()).collect(),
            spotify: BUILTIN_SPOTIFY_ADS.iter().map(|s| s.to_string()).collect(),
            trackers: BUILTIN_TRACKERS.iter().map(|s| s.to_string()).collect(),
            remote,
            custom_block: normalize_list(&cfg.custom_blacklist),
            custom_allow: normalize_list(&cfg.custom_whitelist),
            protected_exact,
            block_google: cfg.block_google_ads,
            block_youtube: cfg.block_youtube_ads,
            block_spotify: cfg.block_spotify_ads,
            block_trackers: cfg.block_trackers,
        };

        Self {
            sets: RwLock::new(sets),
        }
    }

    pub fn update_from_config(&self, cfg: &AppConfig) {
        let mut sets = self.sets.write();
        sets.block_google = cfg.block_google_ads;
        sets.block_youtube = cfg.block_youtube_ads;
        sets.block_spotify = cfg.block_spotify_ads;
        sets.block_trackers = cfg.block_trackers;
        sets.custom_block = normalize_list(&cfg.custom_blacklist);
        sets.custom_allow = normalize_list(&cfg.custom_whitelist);
    }

    pub fn rule_count(&self) -> usize {
        let s = self.sets.read();
        s.google.len() + s.youtube.len() + s.spotify.len() + s.trackers.len() + s.remote.len() + s.custom_block.len()
    }

    pub fn remote_rule_count(&self) -> usize {
        self.sets.read().remote.len()
    }

    pub fn classify_host(&self, raw_host: &str) -> FilterDecision {
        let host = clean_host(raw_host);
        if host.is_empty() {
            return FilterDecision::Allow;
        }

        let sets = self.sets.read();

        if matches_suffix(&host, &sets.custom_allow) {
            return FilterDecision::Allow;
        }

        if matches_suffix(&host, &sets.custom_block) {
            return FilterDecision::Block(EventKind::Custom);
        }

        // CONNECT has no page initiator. Keep the exact playback probe hosts reachable
        // when YouTube filtering is enabled; explicit user blacklist rules still win above.
        if sets.block_youtube && matches!(host.as_str(),
            "static.doubleclick.net" | "googleadservices.com" | "www.googleadservices.com") {
            return FilterDecision::Allow;
        }

        if sets.protected_exact.contains(&host) {
            return FilterDecision::Allow;
        }

        if sets.block_spotify && matches_suffix(&host, &sets.spotify) {
            return FilterDecision::Block(EventKind::Spotify);
        }

        if sets.block_youtube && matches_suffix(&host, &sets.youtube) {
            return FilterDecision::Block(EventKind::YouTube);
        }

        if sets.block_google && matches_suffix(&host, &sets.google) {
            return FilterDecision::Block(EventKind::Google);
        }

        if sets.block_trackers {
            if matches_suffix(&host, &sets.trackers) || matches_suffix(&host, &sets.remote) {
                return FilterDecision::Block(EventKind::Tracker);
            }
        }

        FilterDecision::Allow
    }

    pub fn is_youtube_ad_path(&self, host: &str, path: &str) -> bool {
        let sets = self.sets.read();
        if !sets.block_youtube {
            return false;
        }
        let h = clean_host(host);
        if !(h.ends_with("youtube.com") || h == "youtubei.googleapis.com") {
            return false;
        }
        let p = path.to_ascii_lowercase();
        // Do not hard-block YouTube network bait probes (/pagead/, /ptracking, /api/stats/ads, /pcs/activeview);
        // YouTube JSON responses are already scrubbed cleanly in youtube.rs.
        p.contains("adformat=")
            || p.contains("&ad_type=")
            || p.contains("?ad_type=")
    }

    pub fn is_spotify_ad_path(&self, host: &str, path: &str) -> bool {
        let sets = self.sets.read();
        if !sets.block_spotify {
            return false;
        }
        let h = clean_host(host);
        if !h.ends_with("spotify.com") {
            return false;
        }
        let p = path.to_ascii_lowercase();
        p.starts_with("/ads/")
            || p.contains("/ads/v")
            || p.contains("/ad-logic/")
            || p.contains("/gabo-receiver-service")
            || p.contains("/sponsored")
    }

    pub async fn sync_remote_lists(&self, urls: &[String]) -> Result<usize, String> {
        let client = reqwest::Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(25))
            .user_agent("NullAd/1.0")
            .build()
            .map_err(|e| format!("HTTP client lỗi: {e}"))?;

        let mut merged = HashSet::new();
        let mut ok_sources = 0usize;

        for url in urls {
            let trimmed = url.trim();
            if trimmed.is_empty() {
                continue;
            }
            match client.get(trimmed).send().await {
                Ok(resp) if resp.status().is_success() => {
                    if let Ok(text) = resp.text().await {
                        parse_filter_list(&text, &mut merged);
                        ok_sources += 1;
                    }
                }
                _ => continue,
            }
        }

        if ok_sources == 0 {
            return Err("Không tải được filter list từ nguồn nào (kiểm tra mạng).".to_string());
        }

        // Remove protected hosts from downloaded lists
        for safe in PROTECTED_EXACT_HOSTS {
            merged.remove(*safe);
        }

        let mut sorted: Vec<String> = merged.iter().cloned().collect();
        sorted.sort_unstable();
        let cache_file = cached_lists_path();
        let _ = fs::write(&cache_file, sorted.join("\n"));

        let count = merged.len();
        self.sets.write().remote = merged;
        Ok(count)
    }
}

pub fn clean_host(raw: &str) -> String {
    let trimmed = raw.trim().to_ascii_lowercase();
    let without_port = trimmed.split(':').next().unwrap_or(&trimmed);
    without_port.trim_end_matches('.').to_string()
}

fn normalize_list(items: &[String]) -> HashSet<String> {
    items
        .iter()
        .map(|s| clean_host(s))
        .filter(|s| !s.is_empty())
        .collect()
}

fn matches_suffix(host: &str, set: &HashSet<String>) -> bool {
    if set.is_empty() {
        return false;
    }
    if set.contains(host) {
        return true;
    }
    let mut rest = host;
    while let Some(idx) = rest.find('.') {
        rest = &rest[idx + 1..];
        if set.contains(rest) {
            return true;
        }
    }
    false
}

pub fn parse_filter_list(text: &str, out: &mut HashSet<String>) {
    for raw_line in text.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with('!') || line.starts_with('[') {
            continue;
        }
        // Adblock Plus style: ||example.com^
        if let Some(rest) = line.strip_prefix("||") {
            if let Some(domain) = rest.strip_suffix('^') {
                let d = domain.trim().to_ascii_lowercase();
                if is_valid_domain(&d) {
                    out.insert(d);
                }
            }
            continue;
        }
        // Hosts file style: 0.0.0.0 example.com  or  127.0.0.1 example.com
        let stripped = line.split('#').next().unwrap_or(line).trim();
        let mut parts = stripped.split_whitespace();
        let first = match parts.next() {
            Some(v) => v,
            None => continue,
        };
        if first == "0.0.0.0" || first == "127.0.0.1" || first == "::1" {
            if let Some(domain) = parts.next() {
                let d = domain.trim().to_ascii_lowercase();
                if is_valid_domain(&d) && d != "localhost" && d != "localhost.localdomain" {
                    out.insert(d);
                }
            }
        } else if parts.next().is_none() {
            let d = first.to_ascii_lowercase();
            if is_valid_domain(&d) {
                out.insert(d);
            }
        }
    }
}

fn is_valid_domain(s: &str) -> bool {
    if s.len() < 4 || s.len() > 253 || !s.contains('.') {
        return false;
    }
    s.bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'.' || b == b'-')
        && !s.starts_with('.')
        && !s.ends_with('.')
        && !s.starts_with('-')
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_youtube_probe_hosts_without_allowing_all_ad_hosts() {
        let engine = FilterEngine::new(&AppConfig::default());
        for host in ["static.doubleclick.net", "googleadservices.com", "www.googleadservices.com"] {
            assert_eq!(engine.classify_host(host), FilterDecision::Allow, "{host}");
        }
        assert_eq!(engine.classify_host("googleads.g.doubleclick.net"), FilterDecision::Block(EventKind::Google));
        let mut cfg = AppConfig::default();
        cfg.custom_blacklist.push("static.doubleclick.net".into());
        engine.update_from_config(&cfg);
        assert_eq!(engine.classify_host("static.doubleclick.net"), FilterDecision::Block(EventKind::Custom));
    }

    #[test]
    fn blocks_google_and_allows_youtube_video() {
        let cfg = AppConfig::default();
        let engine = FilterEngine::new(&cfg);
        assert_eq!(
            engine.classify_host("pagead2.googlesyndication.com"),
            FilterDecision::Block(EventKind::Google)
        );
        assert_eq!(
            engine.classify_host("googleads.g.doubleclick.net"),
            FilterDecision::Block(EventKind::Google)
        );
        assert_eq!(
            engine.classify_host("adeventtracker.spotify.com"),
            FilterDecision::Block(EventKind::Spotify)
        );
        assert_eq!(
            engine.classify_host("rr1---sn-abc.googlevideo.com"),
            FilterDecision::Allow
        );
        assert_eq!(
            engine.classify_host("www.youtube.com"),
            FilterDecision::Allow
        );
        assert_eq!(
            engine.classify_host("spclient.wg.spotify.com"),
            FilterDecision::Allow
        );
    }

    #[test]
    fn parses_hosts_and_abp_rules() {
        let sample = "\
# comment
0.0.0.0 ads.example.com
127.0.0.1 tracker.test.net # inline
||banner.site.org^
0.0.0.0 localhost
";
        let mut set = HashSet::new();
        parse_filter_list(sample, &mut set);
        assert!(set.contains("ads.example.com"));
        assert!(set.contains("tracker.test.net"));
        assert!(set.contains("banner.site.org"));
        assert!(!set.contains("localhost"));
    }
}
