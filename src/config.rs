// src/config.rs
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AppConfig {
    pub proxy_port: u16,
    pub auto_system_proxy: bool,
    pub block_google_ads: bool,
    pub block_youtube_ads: bool,
    pub youtube_mitm: bool,
    pub block_spotify_ads: bool,
    pub spotify_auto_mute: bool,
    pub block_trackers: bool,
    pub minimize_to_tray: bool,
    pub custom_blacklist: Vec<String>,
    pub custom_whitelist: Vec<String>,
    pub spotify_custom_path: String,
    pub remote_list_urls: Vec<String>,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            proxy_port: 8888,
            auto_system_proxy: true,
            block_google_ads: true,
            block_youtube_ads: true,
            youtube_mitm: true,
            block_spotify_ads: true,
            spotify_auto_mute: true,
            block_trackers: true,
            minimize_to_tray: true,
            custom_blacklist: Vec::new(),
            custom_whitelist: vec![
                "localhost".to_string(),
                "127.0.0.1".to_string(),
            ],
            spotify_custom_path: String::new(),
            remote_list_urls: vec![
                "https://pgl.yoyo.org/adservers/serverlist.php?hostformat=hosts&showintro=0&mimetype=plaintext".to_string(),
                "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts".to_string(),
            ],
        }
    }
}

pub fn app_data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("NullAd");
    let _ = fs::create_dir_all(&dir);
    dir
}

pub fn config_path() -> PathBuf {
    app_data_dir().join("config.json")
}

pub fn cached_lists_path() -> PathBuf {
    app_data_dir().join("cached_domains.txt")
}

impl AppConfig {
    pub fn load() -> Self {
        let path = config_path();
        if let Ok(raw) = fs::read_to_string(&path) {
            if let Ok(cfg) = serde_json::from_str::<AppConfig>(&raw) {
                return cfg;
            }
        }
        let cfg = Self::default();
        let _ = cfg.save();
        cfg
    }

    pub fn save(&self) -> Result<(), String> {
        let path = config_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("Tạo thư mục config lỗi: {e}"))?;
        }
        let json = serde_json::to_string_pretty(self)
            .map_err(|e| format!("Serialize config lỗi: {e}"))?;
        fs::write(&path, json).map_err(|e| format!("Ghi config lỗi: {e}"))
    }
}
