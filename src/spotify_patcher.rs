// src/spotify_patcher.rs
use regex::Regex;
use std::fs::{self, File};
use std::io::{Read, Write};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const PATCH_MARKER: &str = "/* NULLAD_SPOTIFY_PATCH_V1 */";
const CREATE_NO_WINDOW: u32 = 0x08000000;

/// Runtime fetch/XHR interceptor prepended to xpui.js inside Spotify's CEF bundle.
/// Blocks ad endpoints cleanly without violating CEF Content-Security-Policy.
const XPUI_GUARD_PRELUDE: &str = r#"/* NULLAD_SPOTIFY_PATCH_V1 */
(function(){if(window.__nulladSpotifyPatched)return;window.__nulladSpotifyPatched=true;const BLOCK=[/\/ads\//i,/\/ad-logic\//i,/\/gabo-receiver-service/i,/adeventtracker\.spotify\.com/i,/\/sponsored/i,/\/hpto/i,/\/leaderboard/i];const hit=(u)=>typeof u==="string"&&BLOCK.some((r)=>r.test(u));const _fetch=window.fetch;if(_fetch){window.fetch=function(input,init){const url=typeof input==="string"?input:(input&&input.url)||"";if(hit(url)){return Promise.resolve(new Response("{}",{status:200,headers:{"Content-Type":"application/json"}}));}return _fetch.apply(this,arguments);};}const _open=XMLHttpRequest.prototype.open;const _send=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.open=function(m,u){this.__nulladBlock=hit(u);return _open.apply(this,arguments);};XMLHttpRequest.prototype.send=function(){if(this.__nulladBlock){Object.defineProperty(this,"status",{value:200});Object.defineProperty(this,"readyState",{value:4});Object.defineProperty(this,"responseText",{value:"{}"});if(typeof this.onload==="function")this.onload();return;}return _send.apply(this,arguments);};})();
"#;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PatchStatus {
    NotFound,
    MicrosoftStoreUnsupported(PathBuf),
    Original(PathBuf),
    Patched(PathBuf),
}

impl PatchStatus {
    pub fn label(&self) -> String {
        match self {
            PatchStatus::NotFound => {
                "Không tìm thấy Spotify Desktop (%APPDATA%\\Spotify\\Apps\\xpui.spa)".to_string()
            }
            PatchStatus::MicrosoftStoreUnsupported(p) => format!(
                "Phát hiện bản Microsoft Store ({}) — không thể ghi đè WindowsApps, hãy cài bản Spotify Desktop từ spotify.com hoặc dùng Auto-Mute",
                p.display()
            ),
            PatchStatus::Original(p) => format!("Bản gốc (chưa patch) — {}", p.display()),
            PatchStatus::Patched(p) => format!("Đã patch NullAd — {}", p.display()),
        }
    }
}

pub fn detect_xpui_path(custom_path: &str) -> Option<PathBuf> {
    let trimmed = custom_path.trim();
    if !trimmed.is_empty() {
        let p = PathBuf::from(trimmed);
        if p.is_file() {
            return Some(p);
        }
        let nested = p.join("Apps").join("xpui.spa");
        if nested.is_file() {
            return Some(nested);
        }
    }

    if let Some(appdata) = std::env::var_os("APPDATA") {
        let std_path = PathBuf::from(appdata)
            .join("Spotify")
            .join("Apps")
            .join("xpui.spa");
        if std_path.is_file() {
            return Some(std_path);
        }
    }

    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        let alt = PathBuf::from(local)
            .join("Spotify")
            .join("Apps")
            .join("xpui.spa");
        if alt.is_file() {
            return Some(alt);
        }
    }

    None
}

pub fn backup_path_for(xpui: &Path) -> PathBuf {
    let mut name = xpui.file_name().unwrap_or_default().to_os_string();
    name.push(".nullad.bak");
    xpui.with_file_name(name)
}

pub fn inspect_status(custom_path: &str) -> PatchStatus {
    let Some(path) = detect_xpui_path(custom_path) else {
        // Check if Microsoft Store Spotify exists
        if let Some(local) = std::env::var_os("LOCALAPPDATA") {
            let pkgs = PathBuf::from(local).join("Packages");
            if let Ok(entries) = fs::read_dir(pkgs) {
                for e in entries.flatten() {
                    let name = e.file_name().to_string_lossy().to_ascii_lowercase();
                    if name.starts_with("spotifyab.spotifymusic") {
                        return PatchStatus::MicrosoftStoreUnsupported(e.path());
                    }
                }
            }
        }
        return PatchStatus::NotFound;
    };

    if is_archive_patched(&path) {
        PatchStatus::Patched(path)
    } else {
        PatchStatus::Original(path)
    }
}

fn is_archive_patched(xpui_path: &Path) -> bool {
    let Ok(file) = File::open(xpui_path) else {
        return false;
    };
    let Ok(mut zip) = ZipArchive::new(file) else {
        return false;
    };
    for name in ["xpui.js", "xpui-snapshot.js"] {
        if let Ok(mut entry) = zip.by_name(name) {
            let mut prefix = vec![0u8; 512];
            if let Ok(n) = entry.read(&mut prefix) {
                let s = String::from_utf8_lossy(&prefix[..n]);
                if s.contains(PATCH_MARKER) {
                    return true;
                }
            }
        }
    }
    false
}

fn stop_spotify_if_running() {
    let _ = Command::new("taskkill")
        .args(["/IM", "Spotify.exe", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
}

pub fn patch_spotify(custom_path: &str) -> Result<String, String> {
    let xpui_path = detect_xpui_path(custom_path).ok_or_else(|| {
        "Không tìm thấy xpui.spa. Cài Spotify bản Desktop (từ spotify.com) hoặc chỉ định đường dẫn xpui.spa.".to_string()
    })?;

    stop_spotify_if_running();
    std::thread::sleep(std::time::Duration::from_millis(350));

    let bak = backup_path_for(&xpui_path);
    // Keep original unpatched backup intact; always patch from clean original if backup exists
    if !bak.exists() {
        fs::copy(&xpui_path, &bak).map_err(|e| format!("Tạo bản sao lưu thất bại: {e}"))?;
    }

    let source_path = if bak.exists() { &bak } else { &xpui_path };
    let tmp_path = xpui_path.with_extension("spa.nullad.tmp");

    let count = rewrite_spa_archive(source_path, &tmp_path)?;

    // Verify generated ZIP integrity before replacing
    {
        let verify_file = File::open(&tmp_path)
            .map_err(|e| format!("Kiểm tra archive sau patch lỗi: {e}"))?;
        let verify_zip = ZipArchive::new(verify_file)
            .map_err(|e| format!("File sau patch không hợp lệ: {e}"))?;
        if verify_zip.is_empty() {
            let _ = fs::remove_file(&tmp_path);
            return Err("Archive sau patch rỗng — đã hủy để bảo vệ Spotify.".to_string());
        }
    }

    fs::rename(&tmp_path, &xpui_path).or_else(|_| {
        fs::copy(&tmp_path, &xpui_path)?;
        let _ = fs::remove_file(&tmp_path);
        Ok::<(), std::io::Error>(())
    }).map_err(|e| {
        let _ = fs::remove_file(&tmp_path);
        format!("Ghi đè xpui.spa lỗi (hãy đóng Spotify trước): {e}")
    })?;

    Ok(format!(
        "Patch Spotify thành công ({count} điểm quảng cáo đã vô hiệu hóa). Backup gốc tại {}. Mở lại Spotify để áp dụng.",
        bak.display()
    ))
}

pub fn restore_spotify(custom_path: &str) -> Result<String, String> {
    let xpui_path = detect_xpui_path(custom_path)
        .ok_or_else(|| "Không tìm thấy xpui.spa để khôi phục.".to_string())?;
    let bak = backup_path_for(&xpui_path);
    if !bak.exists() {
        return Err("Chưa có file backup gốc (xpui.spa.nullad.bak).".to_string());
    }

    stop_spotify_if_running();
    std::thread::sleep(std::time::Duration::from_millis(300));

    fs::copy(&bak, &xpui_path).map_err(|e| format!("Khôi phục xpui.spa lỗi: {e}"))?;
    Ok("Đã khôi phục Spotify về bản gốc từ backup.".to_string())
}

fn rewrite_spa_archive(src: &Path, dst: &Path) -> Result<usize, String> {
    let src_file = File::open(src).map_err(|e| format!("Mở {} lỗi: {e}", src.display()))?;
    let mut archive =
        ZipArchive::new(src_file).map_err(|e| format!("Đọc ZIP xpui.spa lỗi: {e}"))?;

    let dst_file = File::create(dst).map_err(|e| format!("Tạo file tạm lỗi: {e}"))?;
    let mut writer = ZipWriter::new(dst_file);

    let re_rules: Vec<(Regex, &str)> = vec![
        (Regex::new(r"adsEnabled\s*:\s*(!0|true)").unwrap(), "adsEnabled:!1"),
        (Regex::new(r"videoAdsEnabled\s*:\s*(!0|true)").unwrap(), "videoAdsEnabled:!1"),
        (Regex::new(r"audioAdsEnabled\s*:\s*(!0|true)").unwrap(), "audioAdsEnabled:!1"),
        (Regex::new(r"sponsorshipEnabled\s*:\s*(!0|true)").unwrap(), "sponsorshipEnabled:!1"),
        (Regex::new(r"leaderboardEnabled\s*:\s*(!0|true)").unwrap(), "leaderboardEnabled:!1"),
        (Regex::new(r"hptoEnabled\s*:\s*(!0|true)").unwrap(), "hptoEnabled:!1"),
        (Regex::new(r"enableAudioAds\s*:\s*(!0|true)").unwrap(), "enableAudioAds:!1"),
        (Regex::new(r"enableUpgradeButton\s*:\s*(!0|true)").unwrap(), "enableUpgradeButton:!1"),
    ];

    let mut total_patches = 0usize;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Đọc entry ZIP #{i} lỗi: {e}"))?;
        let name = entry.name().to_string();
        let options = SimpleFileOptions::default().compression_method(
            if entry.compression() == CompressionMethod::Stored {
                CompressionMethod::Stored
            } else {
                CompressionMethod::Deflated
            },
        );

        if entry.is_dir() {
            writer
                .add_directory(&name, options)
                .map_err(|e| format!("Ghi dir ZIP lỗi: {e}"))?;
            continue;
        }

        let mut data = Vec::with_capacity(entry.size() as usize);
        entry
            .read_to_end(&mut data)
            .map_err(|e| format!("Đọc nội dung {name} lỗi: {e}"))?;

        let is_target_js = name == "xpui.js"
            || name == "xpui-snapshot.js"
            || name.ends_with("/xpui.js")
            || name.ends_with("vendor~xpui.js");

        if is_target_js {
            if let Ok(mut text) = String::from_utf8(data.clone()) {
                for (re, rep) in &re_rules {
                    let matches = re.find_iter(&text).count();
                    if matches > 0 {
                        text = re.replace_all(&text, *rep).into_owned();
                        total_patches += matches;
                    }
                }
                if (name == "xpui.js" || name == "xpui-snapshot.js") && !text.contains(PATCH_MARKER) {
                    let mut patched = String::with_capacity(XPUI_GUARD_PRELUDE.len() + text.len());
                    patched.push_str(XPUI_GUARD_PRELUDE);
                    patched.push_str(&text);
                    text = patched;
                    total_patches += 1;
                }
                data = text.into_bytes();
            }
        }

        writer
            .start_file(&name, options)
            .map_err(|e| format!("Ghi file {name} vào ZIP lỗi: {e}"))?;
        writer
            .write_all(&data)
            .map_err(|e| format!("Write {name} lỗi: {e}"))?;
    }

    writer
        .finish()
        .map_err(|e| format!("Hoàn tất ZIP lỗi: {e}"))?;
    Ok(total_patches)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn patches_mock_xpui_archive_and_preserves_zip() {
        let dir = std::env::temp_dir().join("nullad_test_xpui");
        let _ = fs::create_dir_all(&dir);
        let src = dir.join("mock_xpui.spa");
        let dst = dir.join("patched_xpui.spa");

        {
            let f = File::create(&src).unwrap();
            let mut zw = ZipWriter::new(f);
            zw.start_file("xpui.js", SimpleFileOptions::default()).unwrap();
            zw.write_all(b"const cfg={adsEnabled:!0,hptoEnabled:true,leaderboardEnabled:!0};").unwrap();
            zw.finish().unwrap();
        }

        let count = rewrite_spa_archive(&src, &dst).unwrap();
        assert_eq!(count, 4); // 3 flags + prelude
        assert!(is_archive_patched(&dst));

        let f = File::open(&dst).unwrap();
        let mut zr = ZipArchive::new(f).unwrap();
        let mut s = String::new();
        zr.by_name("xpui.js").unwrap().read_to_string(&mut s).unwrap();
        assert!(s.contains("adsEnabled:!1"));
        assert!(s.contains("hptoEnabled:!1"));
        assert!(s.contains("leaderboardEnabled:!1"));
        assert!(s.contains(PATCH_MARKER));

        let _ = fs::remove_dir_all(&dir);
    }
}
