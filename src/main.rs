// src/main.rs
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ca;
mod config;
mod filter;
mod proxy;
mod spotify_guard;
mod spotify_patcher;
mod stats;
mod tray;
mod win_proxy;
mod youtube;

use ca::CaManager;
use config::{app_data_dir, AppConfig};
use filter::{clean_host, FilterEngine};
use parking_lot::Mutex;
use proxy::{run_proxy_server, ProxyShared};
use slint::{CloseRequestResponse, ComponentHandle, ModelRc, SharedString, Timer, TimerMode, VecModel};
use spotify_guard::{spawn_spotify_guard, SpotifyGuardState};
use spotify_patcher::PatchStatus;
use stats::StatsStore;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::watch;
use tray::{TrayAction, TrayHandle};

slint::include_modules!();

struct ProxyRuntime {
    shutdown_tx: Option<watch::Sender<bool>>,
    active: bool,
}

struct AppController {
    rt: tokio::runtime::Runtime,
    cfg: Mutex<AppConfig>,
    filter: Arc<FilterEngine>,
    stats: Arc<StatsStore>,
    ca: Arc<CaManager>,
    proxy_shared: Arc<ProxyShared>,
    proxy_runtime: Mutex<ProxyRuntime>,
    spotify_guard: Arc<SpotifyGuardState>,
    quitting: AtomicBool,
}

impl AppController {
    fn start_protection(&self) -> Result<(), String> {
        let mut pr = self.proxy_runtime.lock();
        if pr.active {
            return Ok(());
        }

        let (port, auto_sys) = {
            let c = self.cfg.lock();
            (c.proxy_port, c.auto_system_proxy)
        };

        let (tx, rx) = watch::channel(false);
        let shared = Arc::clone(&self.proxy_shared);
        let stats = Arc::clone(&self.stats);

        // Verify port can bind synchronously before flipping Windows System Proxy
        let bind_check = std::net::TcpListener::bind(("127.0.0.1", port));
        match bind_check {
            Ok(listener) => drop(listener),
            Err(e) => {
                return Err(format!(
                    "Cổng 127.0.0.1:{port} đang bị chiếm ({e}). Đổi cổng trong Cài đặt."
                ));
            }
        }

        self.rt.spawn(async move {
            if let Err(err) = run_proxy_server(port, shared, rx).await {
                stats.record_info("PROXY", &err);
            }
        });

        if auto_sys {
            if let Err(e) = win_proxy::enable_system_proxy(port) {
                let _ = tx.send(true);
                return Err(e);
            }
        }

        pr.shutdown_tx = Some(tx);
        pr.active = true;
        Ok(())
    }

    fn stop_protection(&self) -> Result<(), String> {
        let mut pr = self.proxy_runtime.lock();
        if let Some(tx) = pr.shutdown_tx.take() {
            let _ = tx.send(true);
        }
        pr.active = false;
        drop(pr);

        let auto_sys = self.cfg.lock().auto_system_proxy;
        if auto_sys || win_proxy::is_our_proxy_enabled(self.cfg.lock().proxy_port) {
            win_proxy::disable_system_proxy()?;
        }
        Ok(())
    }

    fn is_protection_active(&self) -> bool {
        self.proxy_runtime.lock().active
    }

    fn cleanup_on_exit(&self) {
        self.quitting.store(true, Ordering::Relaxed);
        self.spotify_guard.running.store(false, Ordering::Relaxed);
        let _ = self.stop_protection();
    }
}

fn sync_bundled_extension() -> PathBuf {
    let dir = app_data_dir().join("extension");
    let icons_dir = dir.join("icons");
    let _ = std::fs::create_dir_all(&icons_dir);

    let text_files: &[(&str, &str)] = &[
        ("manifest.json", include_str!("../extension/manifest.json")),
        ("rules.json", include_str!("../extension/rules.json")),
        ("background.js", include_str!("../extension/background.js")),
        ("bridge.js", include_str!("../extension/bridge.js")),
        ("youtube_main.js", include_str!("../extension/youtube_main.js")),
        ("youtube_sub.js", include_str!("../extension/youtube_sub.js")),
        ("youtube_sub.css", include_str!("../extension/youtube_sub.css")),
        ("spotify_main.js", include_str!("../extension/spotify_main.js")),
        ("cosmetic.css", include_str!("../extension/cosmetic.css")),
        ("popup.html", include_str!("../extension/popup.html")),
        ("popup.js", include_str!("../extension/popup.js")),
        ("song_finder.js", include_str!("../extension/song_finder.js")),
    ];
    for (name, content) in text_files {
        let _ = std::fs::write(dir.join(name), content);
    }

    let bin_files: &[(&str, &[u8])] = &[
        ("icon16.png", include_bytes!("../extension/icons/icon16.png")),
        ("icon48.png", include_bytes!("../extension/icons/icon48.png")),
        ("icon128.png", include_bytes!("../extension/icons/icon128.png")),
    ];
    for (name, bytes) in bin_files {
        let _ = std::fs::write(icons_dir.join(name), bytes);
    }

    dir
}

fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let mut child = Command::new("clip")
        .stdin(Stdio::piped())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Không chạy được clip.exe: {e}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(text.as_bytes())
            .map_err(|e| format!("Ghi clipboard lỗi: {e}"))?;
    }
    let status = child
        .wait()
        .map_err(|e| format!("Chờ clip.exe lỗi: {e}"))?;
    if status.success() {
        Ok(())
    } else {
        Err("Copy clipboard thất bại.".to_string())
    }
}

fn format_num(n: u64) -> SharedString {
    let s = n.to_string();
    let mut out = String::with_capacity(s.len() + s.len() / 3);
    for (i, ch) in s.chars().rev().enumerate() {
        if i > 0 && i % 3 == 0 {
            out.push(',');
        }
        out.push(ch);
    }
    out.chars().rev().collect::<String>().into()
}

fn vec_to_model(items: &[String]) -> ModelRc<SharedString> {
    let v: Vec<SharedString> = items.iter().map(|s| SharedString::from(s.as_str())).collect();
    ModelRc::new(VecModel::from(v))
}

fn show_toast(ui: &MainWindow, msg: &str, is_error: bool) {
    ui.set_toast_text(SharedString::from(msg));
    ui.set_toast_is_error(is_error);
}

fn refresh_spotify_ui(ui: &MainWindow, custom_path: &str) {
    let status = spotify_patcher::inspect_status(custom_path);
    ui.set_spotify_is_patched(matches!(status, PatchStatus::Patched(_)));
    ui.set_spotify_patch_status(SharedString::from(status.label()));
}

fn main() {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();

    let cfg = AppConfig::load();
    let rt = tokio::runtime::Builder::new_multi_thread()
        .worker_threads(4)
        .enable_all()
        .build()
        .expect("Failed to initialize Tokio runtime");

    let filter = Arc::new(FilterEngine::new(&cfg));
    let stats = Arc::new(StatsStore::new());
    let ca = Arc::new(CaManager::load_or_create().expect("Failed to initialize Local Root CA"));
    let ca_trusted = ca.is_installed_in_windows();

    let proxy_shared = Arc::new(ProxyShared::new(
        Arc::clone(&filter),
        Arc::clone(&stats),
        Arc::clone(&ca),
        cfg.youtube_mitm,
        ca_trusted,
    ));

    let spotify_guard = Arc::new(SpotifyGuardState::new(cfg.spotify_auto_mute && cfg.block_spotify_ads));
    spawn_spotify_guard(Arc::clone(&spotify_guard), Arc::clone(&stats));

    let ctrl = Arc::new(AppController {
        rt,
        cfg: Mutex::new(cfg.clone()),
        filter,
        stats,
        ca,
        proxy_shared,
        proxy_runtime: Mutex::new(ProxyRuntime {
            shutdown_tx: None,
            active: false,
        }),
        spotify_guard,
        quitting: AtomicBool::new(false),
    });

    let ui = MainWindow::new().expect("Failed to build Slint UI");

    // Initialize UI properties
    ui.set_proxy_port(cfg.proxy_port as i32);
    ui.set_proxy_addr(SharedString::from(format!("127.0.0.1:{}", cfg.proxy_port)));
    ui.set_port_input(SharedString::from(cfg.proxy_port.to_string()));
    ui.set_block_google(cfg.block_google_ads);
    ui.set_block_youtube(cfg.block_youtube_ads);
    ui.set_youtube_mitm(cfg.youtube_mitm);
    ui.set_block_spotify(cfg.block_spotify_ads);
    ui.set_spotify_auto_mute(cfg.spotify_auto_mute);
    ui.set_block_trackers(cfg.block_trackers);
    ui.set_auto_system_proxy(cfg.auto_system_proxy);
    ui.set_minimize_to_tray(cfg.minimize_to_tray);
    let ext_dir = sync_bundled_extension();

    ui.set_ca_installed(ca_trusted);
    ui.set_ca_path(SharedString::from(ctrl.ca.cert_path().to_string_lossy().as_ref()));
    ui.set_extension_path(SharedString::from(ext_dir.to_string_lossy().as_ref()));
    ui.set_spotify_custom_path(SharedString::from(cfg.spotify_custom_path.as_str()));
    ui.set_blacklist_items(vec_to_model(&cfg.custom_blacklist));
    ui.set_whitelist_items(vec_to_model(&cfg.custom_whitelist));
    ui.set_total_rules(format_num(ctrl.filter.rule_count() as u64));
    ui.set_remote_rules(format_num(ctrl.filter.remote_rule_count() as u64));
    refresh_spotify_ui(&ui, &cfg.spotify_custom_path);

    // Spawn System Tray
    let (tray_tx, tray_rx) = mpsc::channel::<TrayAction>();
    let tray_handle = Rc::new(TrayHandle::spawn(tray_tx));

    // Toggle protection callback
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_toggle_protection(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            if ctrl.is_protection_active() {
                match ctrl.stop_protection() {
                    Ok(()) => {
                        ui.set_protection_on(false);
                        ui.set_system_proxy_on(false);
                        show_toast(&ui, "Đã tắt NullAd và khôi phục System Proxy.", false);
                    }
                    Err(e) => show_toast(&ui, &e, true),
                }
            } else {
                let trusted = ctrl.ca.is_installed_in_windows();
                ctrl.proxy_shared.ca_trusted.store(trusted, Ordering::Relaxed);
                ui.set_ca_installed(trusted);
                match ctrl.start_protection() {
                    Ok(()) => {
                        let port = ctrl.cfg.lock().proxy_port;
                        ui.set_protection_on(true);
                        ui.set_system_proxy_on(win_proxy::is_our_proxy_enabled(port));
                        show_toast(
                            &ui,
                            &format!("NullAd đang chạy tại 127.0.0.1:{port}."),
                            false,
                        );
                    }
                    Err(e) => show_toast(&ui, &e, true),
                }
            }
        });
    }

    // Settings changed callback
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_settings_changed(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let mut c = ctrl.cfg.lock();
            c.block_google_ads = ui.get_block_google();
            c.block_youtube_ads = ui.get_block_youtube();
            c.youtube_mitm = ui.get_youtube_mitm();
            c.block_spotify_ads = ui.get_block_spotify();
            c.spotify_auto_mute = ui.get_spotify_auto_mute();
            c.block_trackers = ui.get_block_trackers();
            c.auto_system_proxy = ui.get_auto_system_proxy();
            c.minimize_to_tray = ui.get_minimize_to_tray();
            c.spotify_custom_path = ui.get_spotify_custom_path().to_string();

            ctrl.filter.update_from_config(&c);
            ctrl.proxy_shared
                .youtube_mitm_enabled
                .store(c.youtube_mitm && c.block_youtube_ads, Ordering::Relaxed);
            ctrl.spotify_guard
                .enabled
                .store(c.spotify_auto_mute && c.block_spotify_ads, Ordering::Relaxed);
            let _ = c.save();
        });
    }

    // Install / Uninstall / Refresh CA
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_install_ca(move || {
            let ctrl = Arc::clone(&ctrl);
            let ui_weak = ui_weak.clone();
            std::thread::spawn(move || {
                let res = ctrl.ca.install_in_windows();
                let trusted = ctrl.ca.is_installed_in_windows();
                ctrl.proxy_shared.ca_trusted.store(trusted, Ordering::Relaxed);
                let _ = slint::invoke_from_event_loop(move || {
                    if let Some(ui) = ui_weak.upgrade() {
                        ui.set_ca_installed(trusted);
                        match res {
                            Ok(m) => show_toast(&ui, &m, false),
                            Err(e) => show_toast(&ui, &e, true),
                        }
                    }
                });
            });
        });
    }

    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_uninstall_ca(move || {
            let ctrl = Arc::clone(&ctrl);
            let ui_weak = ui_weak.clone();
            std::thread::spawn(move || {
                let res = ctrl.ca.uninstall_from_windows();
                let trusted = ctrl.ca.is_installed_in_windows();
                ctrl.proxy_shared.ca_trusted.store(trusted, Ordering::Relaxed);
                let _ = slint::invoke_from_event_loop(move || {
                    if let Some(ui) = ui_weak.upgrade() {
                        ui.set_ca_installed(trusted);
                        match res {
                            Ok(m) => show_toast(&ui, &m, false),
                            Err(e) => show_toast(&ui, &e, true),
                        }
                    }
                });
            });
        });
    }

    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_refresh_ca(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let trusted = ctrl.ca.is_installed_in_windows();
            ctrl.proxy_shared.ca_trusted.store(trusted, Ordering::Relaxed);
            ui.set_ca_installed(trusted);
            show_toast(
                &ui,
                if trusted {
                    "Root CA đã được Windows tin cậy."
                } else {
                    "Root CA chưa được cài vào Windows."
                },
                !trusted,
            );
        });
    }

    // Open / copy bundled ASCII extension folder
    {
        let ext_dir = ext_dir.clone();
        let ui_weak = ui.as_weak();
        ui.on_open_extension_folder(move || {
            if ext_dir.exists() {
                let _ = Command::new("explorer").arg(&ext_dir).spawn();
            } else if let Some(ui) = ui_weak.upgrade() {
                show_toast(
                    &ui,
                    &format!("Không tìm thấy thư mục extension tại {}", ext_dir.display()),
                    true,
                );
            }
        });
    }

    {
        let ext_dir = ext_dir.clone();
        let ui_weak = ui.as_weak();
        ui.on_copy_extension_path(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let path_str = ext_dir.to_string_lossy().to_string();
            match copy_text_to_clipboard(&path_str) {
                Ok(()) => show_toast(
                    &ui,
                    &format!("Đã copy: {path_str} — dán (Ctrl+V) vào Chrome Load unpacked."),
                    false,
                ),
                Err(e) => show_toast(&ui, &e, true),
            }
        });
    }

    // Spotify patch / restore / refresh
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_patch_spotify(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let custom = ui.get_spotify_custom_path().to_string();
            {
                let mut c = ctrl.cfg.lock();
                c.spotify_custom_path = custom.clone();
                let _ = c.save();
            }
            let ctrl = Arc::clone(&ctrl);
            let ui_weak = ui_weak.clone();
            std::thread::spawn(move || {
                let res = spotify_patcher::patch_spotify(&custom);
                let _ = slint::invoke_from_event_loop(move || {
                    if let Some(ui) = ui_weak.upgrade() {
                        refresh_spotify_ui(&ui, &custom);
                        match res {
                            Ok(msg) => {
                                ctrl.stats.record_info("SPOTIFY", "Đã patch xpui.spa thành công");
                                show_toast(&ui, &msg, false);
                            }
                            Err(err) => show_toast(&ui, &err, true),
                        }
                    }
                });
            });
        });
    }

    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_restore_spotify(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let custom = ui.get_spotify_custom_path().to_string();
            let ctrl = Arc::clone(&ctrl);
            let ui_weak = ui_weak.clone();
            std::thread::spawn(move || {
                let res = spotify_patcher::restore_spotify(&custom);
                let _ = slint::invoke_from_event_loop(move || {
                    if let Some(ui) = ui_weak.upgrade() {
                        refresh_spotify_ui(&ui, &custom);
                        match res {
                            Ok(msg) => {
                                ctrl.stats.record_info("SPOTIFY", "Đã khôi phục xpui.spa gốc");
                                show_toast(&ui, &msg, false);
                            }
                            Err(err) => show_toast(&ui, &err, true),
                        }
                    }
                });
            });
        });
    }

    {
        let ui_weak = ui.as_weak();
        ui.on_refresh_spotify_status(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let custom = ui.get_spotify_custom_path().to_string();
            refresh_spotify_ui(&ui, &custom);
            show_toast(&ui, "Đã kiểm tra lại trạng thái Spotify Desktop.", false);
        });
    }

    // Sync remote filter lists
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_sync_remote_lists(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            ui.set_syncing_lists(true);
            show_toast(&ui, "Đang tải filter lists từ cộng đồng...", false);

            let urls = ctrl.cfg.lock().remote_list_urls.clone();
            let filter = Arc::clone(&ctrl.filter);
            let stats = Arc::clone(&ctrl.stats);
            let ui_weak = ui_weak.clone();

            ctrl.rt.spawn(async move {
                let res = filter.sync_remote_lists(&urls).await;
                let total = filter.rule_count() as u64;
                let remote = filter.remote_rule_count() as u64;
                let _ = slint::invoke_from_event_loop(move || {
                    if let Some(ui) = ui_weak.upgrade() {
                        ui.set_syncing_lists(false);
                        ui.set_total_rules(format_num(total));
                        ui.set_remote_rules(format_num(remote));
                        match res {
                            Ok(n) => {
                                stats.record_info("FILTER", &format!("Đã đồng bộ {n} domain chặn"));
                                show_toast(
                                    &ui,
                                    &format!("Cập nhật thành công: {n} domain cộng đồng đã được nạp."),
                                    false,
                                );
                            }
                            Err(e) => show_toast(&ui, &e, true),
                        }
                    }
                });
            });
        });
    }

    // Blacklist / Whitelist editing
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_add_blacklist(move |raw| {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let domain = clean_host(raw.as_str());
            if domain.is_empty() || !domain.contains('.') {
                show_toast(&ui, "Domain không hợp lệ (vd: ads.example.com).", true);
                return;
            }
            let mut c = ctrl.cfg.lock();
            if !c.custom_blacklist.iter().any(|d| d == &domain) {
                c.custom_blacklist.push(domain.clone());
                let _ = c.save();
                ctrl.filter.update_from_config(&c);
                ui.set_blacklist_items(vec_to_model(&c.custom_blacklist));
                ui.set_total_rules(format_num(ctrl.filter.rule_count() as u64));
                show_toast(&ui, &format!("Đã thêm {domain} vào Blacklist."), false);
            }
        });
    }

    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_remove_blacklist(move |idx| {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let mut c = ctrl.cfg.lock();
            if idx >= 0 && (idx as usize) < c.custom_blacklist.len() {
                let removed = c.custom_blacklist.remove(idx as usize);
                let _ = c.save();
                ctrl.filter.update_from_config(&c);
                ui.set_blacklist_items(vec_to_model(&c.custom_blacklist));
                ui.set_total_rules(format_num(ctrl.filter.rule_count() as u64));
                show_toast(&ui, &format!("Đã gỡ {removed} khỏi Blacklist."), false);
            }
        });
    }

    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_add_whitelist(move |raw| {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let domain = clean_host(raw.as_str());
            if domain.is_empty() {
                show_toast(&ui, "Domain không hợp lệ.", true);
                return;
            }
            let mut c = ctrl.cfg.lock();
            if !c.custom_whitelist.iter().any(|d| d == &domain) {
                c.custom_whitelist.push(domain.clone());
                let _ = c.save();
                ctrl.filter.update_from_config(&c);
                ui.set_whitelist_items(vec_to_model(&c.custom_whitelist));
                show_toast(&ui, &format!("Đã thêm {domain} vào Whitelist."), false);
            }
        });
    }

    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_remove_whitelist(move |idx| {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let mut c = ctrl.cfg.lock();
            if idx >= 0 && (idx as usize) < c.custom_whitelist.len() {
                let removed = c.custom_whitelist.remove(idx as usize);
                let _ = c.save();
                ctrl.filter.update_from_config(&c);
                ui.set_whitelist_items(vec_to_model(&c.custom_whitelist));
                show_toast(&ui, &format!("Đã gỡ {removed} khỏi Whitelist."), false);
            }
        });
    }

    // Logs & Stats
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_clear_logs(move || {
            ctrl.stats.clear_logs();
            if let Some(ui) = ui_weak.upgrade() {
                ui.set_log_rows(ModelRc::new(VecModel::from(Vec::<LogRow>::new())));
            }
        });
    }

    {
        let ctrl = Arc::clone(&ctrl);
        ui.on_reset_stats(move || {
            ctrl.stats.reset_counters();
        });
    }

    // Settings actions
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_apply_port(move |raw| {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let Ok(new_port) = raw.trim().parse::<u16>() else {
                show_toast(&ui, "Cổng phải là số từ 1024 đến 65535.", true);
                return;
            };
            if new_port < 1024 {
                show_toast(&ui, "Nên chọn cổng >= 1024.", true);
                return;
            }
            let was_on = ctrl.is_protection_active();
            if was_on {
                let _ = ctrl.stop_protection();
            }
            {
                let mut c = ctrl.cfg.lock();
                c.proxy_port = new_port;
                let _ = c.save();
            }
            ui.set_proxy_port(new_port as i32);
            ui.set_proxy_addr(SharedString::from(format!("127.0.0.1:{new_port}")));
            if was_on {
                match ctrl.start_protection() {
                    Ok(()) => show_toast(&ui, &format!("Đã chuyển proxy sang cổng {new_port}."), false),
                    Err(e) => {
                        ui.set_protection_on(false);
                        show_toast(&ui, &e, true);
                    }
                }
            } else {
                show_toast(&ui, &format!("Đã lưu cổng mới: {new_port}."), false);
            }
        });
    }

    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        ui.on_force_reset_proxy(move || {
            let Some(ui) = ui_weak.upgrade() else { return; };
            let _ = ctrl.stop_protection();
            match win_proxy::force_reset_proxy() {
                Ok(()) => {
                    ui.set_protection_on(false);
                    ui.set_system_proxy_on(false);
                    show_toast(&ui, "Đã reset Windows System Proxy về mặc định.", false);
                }
                Err(e) => show_toast(&ui, &e, true),
            }
        });
    }

    {
        ui.on_open_config_folder(move || {
            let _ = Command::new("explorer").arg(app_data_dir()).spawn();
        });
    }

    // Window close: minimize to tray if enabled, otherwise clean shutdown
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        let has_tray = tray_handle.is_some();
        ui.window().on_close_requested(move || {
            if !ctrl.quitting.load(Ordering::Relaxed)
                && has_tray
                && ctrl.cfg.lock().minimize_to_tray
            {
                if let Some(ui) = ui_weak.upgrade() {
                    let _ = ui.hide();
                }
                return CloseRequestResponse::KeepWindowShown;
            }
            ctrl.cleanup_on_exit();
            CloseRequestResponse::HideWindow
        });
    }

    // Periodic UI refresh timer (250ms): stats, logs, spotify state, tray commands
    let last_log_ver = Rc::new(std::cell::Cell::new(0u64));
    let ui_timer = Timer::default();
    {
        let ctrl = Arc::clone(&ctrl);
        let ui_weak = ui.as_weak();
        let tray_handle_ref = Rc::clone(&tray_handle);
        let last_log_ver = Rc::clone(&last_log_ver);

        ui_timer.start(TimerMode::Repeated, Duration::from_millis(250), move || {
            let Some(ui) = ui_weak.upgrade() else { return; };

            // Handle tray actions
            while let Ok(act) = tray_rx.try_recv() {
                match act {
                    TrayAction::ShowWindow => {
                        let _ = ui.show();
                    }
                    TrayAction::ToggleProtection => {
                        ui.invoke_toggle_protection();
                    }
                    TrayAction::ExitApp => {
                        ctrl.cleanup_on_exit();
                        if let Some(ref th) = *tray_handle_ref {
                            th.shutdown();
                        }
                        let _ = slint::quit_event_loop();
                        return;
                    }
                }
            }

            // Update live counters
            ui.set_total_blocked(format_num(ctrl.stats.total_blocked.load(Ordering::Relaxed)));
            ui.set_google_blocked(format_num(ctrl.stats.google_blocked.load(Ordering::Relaxed)));
            ui.set_youtube_blocked(format_num(ctrl.stats.youtube_blocked.load(Ordering::Relaxed)));
            ui.set_spotify_blocked(format_num(ctrl.stats.spotify_blocked.load(Ordering::Relaxed)));
            ui.set_total_passed(format_num(ctrl.stats.total_passed.load(Ordering::Relaxed)));
            ui.set_spotify_running(ctrl.spotify_guard.spotify_detected.load(Ordering::Relaxed));
            ui.set_spotify_muted(ctrl.spotify_guard.currently_muted.load(Ordering::Relaxed));

            let ver = ctrl.stats.log_version();
            if ver != last_log_ver.get() {
                last_log_ver.set(ver);
                let rows: Vec<LogRow> = ctrl
                    .stats
                    .snapshot_logs()
                    .into_iter()
                    .map(|e| LogRow {
                        time: SharedString::from(e.time),
                        category: SharedString::from(e.category),
                        target: SharedString::from(e.target),
                        detail: SharedString::from(e.detail),
                        blocked: e.blocked,
                    })
                    .collect();
                ui.set_log_rows(ModelRc::new(VecModel::from(rows)));
            }
        });
    }

    let _ = ui.run();

    // Guaranteed cleanup on normal exit
    ctrl.cleanup_on_exit();
    if let Some(ref th) = *tray_handle {
        th.shutdown();
    }
}
