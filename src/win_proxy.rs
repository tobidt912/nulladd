// src/win_proxy.rs
use crate::config::app_data_dir;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use windows::Win32::Networking::WinInet::{
    InternetSetOptionW, INTERNET_OPTION_REFRESH, INTERNET_OPTION_SETTINGS_CHANGED,
};
use winreg::enums::*;
use winreg::RegKey;

const INTERNET_SETTINGS_KEY: &str =
    r"Software\Microsoft\Windows\CurrentVersion\Internet Settings";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct ProxyBackup {
    proxy_enable: u32,
    proxy_server: Option<String>,
    proxy_override: Option<String>,
}

fn backup_path() -> PathBuf {
    app_data_dir().join("proxy_backup.json")
}

fn notify_wininet() {
    unsafe {
        let _ = InternetSetOptionW(None, INTERNET_OPTION_SETTINGS_CHANGED, None, 0);
        let _ = InternetSetOptionW(None, INTERNET_OPTION_REFRESH, None, 0);
    }
}

pub fn enable_system_proxy(port: u16) -> Result<(), String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey_with_flags(INTERNET_SETTINGS_KEY, KEY_READ | KEY_WRITE)
        .map_err(|e| format!("Mở Registry Internet Settings lỗi: {e}"))?;

    let target = format!("127.0.0.1:{port}");
    let current_enable: u32 = key.get_value("ProxyEnable").unwrap_or(0);
    let current_server: Option<String> = key.get_value("ProxyServer").ok();
    let current_override: Option<String> = key.get_value("ProxyOverride").ok();

    let bpath = backup_path();
    let is_already_ours = current_server
        .as_deref()
        .map(|s| s.eq_ignore_ascii_case(&target) || s.starts_with("127.0.0.1:"))
        .unwrap_or(false);

    if !bpath.exists() && !is_already_ours {
        let backup = ProxyBackup {
            proxy_enable: current_enable,
            proxy_server: current_server,
            proxy_override: current_override,
        };
        if let Ok(json) = serde_json::to_string_pretty(&backup) {
            let _ = fs::write(&bpath, json);
        }
    }

    key.set_value("ProxyEnable", &1u32)
        .map_err(|e| format!("Ghi ProxyEnable lỗi: {e}"))?;
    key.set_value("ProxyServer", &target)
        .map_err(|e| format!("Ghi ProxyServer lỗi: {e}"))?;
    key.set_value(
        "ProxyOverride",
        &"localhost;127.0.0.1;*.local;192.168.*;10.*;<local>",
    )
    .map_err(|e| format!("Ghi ProxyOverride lỗi: {e}"))?;

    notify_wininet();
    Ok(())
}

pub fn disable_system_proxy() -> Result<(), String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey_with_flags(INTERNET_SETTINGS_KEY, KEY_READ | KEY_WRITE)
        .map_err(|e| format!("Mở Registry Internet Settings lỗi: {e}"))?;

    let bpath = backup_path();
    if let Ok(raw) = fs::read_to_string(&bpath) {
        if let Ok(backup) = serde_json::from_str::<ProxyBackup>(&raw) {
            let _ = key.set_value("ProxyEnable", &backup.proxy_enable);
            match backup.proxy_server {
                Some(s) => {
                    let _ = key.set_value("ProxyServer", &s);
                }
                None => {
                    let _ = key.delete_value("ProxyServer");
                }
            }
            match backup.proxy_override {
                Some(o) => {
                    let _ = key.set_value("ProxyOverride", &o);
                }
                None => {
                    let _ = key.delete_value("ProxyOverride");
                }
            }
            let _ = fs::remove_file(&bpath);
            notify_wininet();
            return Ok(());
        }
    }

    key.set_value("ProxyEnable", &0u32)
        .map_err(|e| format!("Tắt ProxyEnable lỗi: {e}"))?;
    notify_wininet();
    Ok(())
}

pub fn force_reset_proxy() -> Result<(), String> {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey_with_flags(INTERNET_SETTINGS_KEY, KEY_READ | KEY_WRITE)
        .map_err(|e| format!("Mở Registry Internet Settings lỗi: {e}"))?;

    key.set_value("ProxyEnable", &0u32)
        .map_err(|e| format!("Reset ProxyEnable lỗi: {e}"))?;
    let _ = key.delete_value("ProxyServer");
    let _ = fs::remove_file(backup_path());
    notify_wininet();
    Ok(())
}

pub fn is_our_proxy_enabled(port: u16) -> bool {
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let Ok(key) = hkcu.open_subkey_with_flags(INTERNET_SETTINGS_KEY, KEY_READ) else {
        return false;
    };
    let enable: u32 = key.get_value("ProxyEnable").unwrap_or(0);
    if enable != 1 {
        return false;
    }
    let server: String = key.get_value("ProxyServer").unwrap_or_default();
    server.eq_ignore_ascii_case(&format!("127.0.0.1:{port}"))
}
