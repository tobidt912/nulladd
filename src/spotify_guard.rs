// src/spotify_guard.rs
use crate::stats::{EventKind, StatsStore};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;
use windows::core::{Interface, PWSTR};
use windows::Win32::Foundation::{CloseHandle, BOOL, HWND, LPARAM};
use windows::Win32::Media::Audio::Endpoints::IAudioMeterInformation;
use windows::Win32::Media::Audio::{
    eMultimedia, eRender, IAudioSessionControl2, IAudioSessionManager2, IMMDeviceEnumerator,
    ISimpleAudioVolume, MMDeviceEnumerator,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible,
};

pub struct SpotifyGuardState {
    pub enabled: AtomicBool,
    pub running: AtomicBool,
    pub currently_muted: AtomicBool,
    pub spotify_detected: AtomicBool,
}

impl SpotifyGuardState {
    pub fn new(enabled: bool) -> Self {
        Self {
            enabled: AtomicBool::new(enabled),
            running: AtomicBool::new(true),
            currently_muted: AtomicBool::new(false),
            spotify_detected: AtomicBool::new(false),
        }
    }
}

pub fn spawn_spotify_guard(state: Arc<SpotifyGuardState>, stats: Arc<StatsStore>) {
    thread::Builder::new()
        .name("nullad-spotify-guard".to_string())
        .spawn(move || {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            }

            let mut we_muted = false;

            while state.running.load(Ordering::Relaxed) {
                if !state.enabled.load(Ordering::Relaxed) {
                    if we_muted {
                        let _ = set_spotify_audio_mute(false);
                        we_muted = false;
                        state.currently_muted.store(false, Ordering::Relaxed);
                    }
                    thread::sleep(Duration::from_millis(500));
                    continue;
                }

                let info = inspect_spotify_window();
                match info {
                    Some((pid, title)) => {
                        state.spotify_detected.store(true, Ordering::Relaxed);
                        let trimmed = title.trim();
                        let lower = trimmed.to_ascii_lowercase();

                        let explicit_ad = lower == "advertisement"
                            || lower == "quảng cáo"
                            || lower.contains("advertisement")
                            || lower.starts_with("spotify — ad")
                            || lower.starts_with("spotify - ad");

                        let generic_spotify_title =
                            lower == "spotify" || lower == "spotify free";

                        let is_ad = if explicit_ad {
                            true
                        } else if generic_spotify_title {
                            // Only treat "Spotify" / "Spotify Free" as an audio ad when audio is actively outputting
                            // (when paused, peak is 0.0; during audio ads without metadata, peak > 0.001).
                            get_pid_audio_peak(pid) > 0.001
                        } else {
                            false
                        };

                        if is_ad && !we_muted {
                            if set_spotify_audio_mute(true).is_ok() {
                                we_muted = true;
                                state.currently_muted.store(true, Ordering::Relaxed);
                                stats.record_blocked(
                                    EventKind::Spotify,
                                    "Spotify.exe",
                                    &format!("Auto-Mute quảng cáo ({trimmed})"),
                                );
                            }
                        } else if !is_ad && we_muted && trimmed.contains(" - ") {
                            let _ = set_spotify_audio_mute(false);
                            we_muted = false;
                            state.currently_muted.store(false, Ordering::Relaxed);
                            stats.record_info("Spotify.exe", "Hết quảng cáo — đã mở lại âm thanh");
                        }
                    }
                    None => {
                        state.spotify_detected.store(false, Ordering::Relaxed);
                        if we_muted {
                            we_muted = false;
                            state.currently_muted.store(false, Ordering::Relaxed);
                        }
                    }
                }

                thread::sleep(Duration::from_millis(350));
            }

            if we_muted {
                let _ = set_spotify_audio_mute(false);
                state.currently_muted.store(false, Ordering::Relaxed);
            }

            unsafe {
                CoUninitialize();
            }
        })
        .ok();
}

struct EnumCtx {
    found: Option<(u32, String)>,
}

fn inspect_spotify_window() -> Option<(u32, String)> {
    let mut ctx = EnumCtx { found: None };
    unsafe {
        let _ = EnumWindows(
            Some(enum_window_cb),
            LPARAM(&mut ctx as *mut EnumCtx as isize),
        );
    }
    ctx.found
}

unsafe extern "system" fn enum_window_cb(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if !IsWindowVisible(hwnd).as_bool() {
        return BOOL(1);
    }
    let len = GetWindowTextLengthW(hwnd);
    if len <= 0 {
        return BOOL(1);
    }

    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 || !is_spotify_pid(pid) {
        return BOOL(1);
    }

    let mut buf = vec![0u16; (len + 1) as usize];
    let copied = GetWindowTextW(hwnd, &mut buf);
    if copied > 0 {
        let title = String::from_utf16_lossy(&buf[..copied as usize]);
        let ctx = &mut *(lparam.0 as *mut EnumCtx);
        ctx.found = Some((pid, title));
        return BOOL(0);
    }
    BOOL(1)
}

fn is_spotify_pid(pid: u32) -> bool {
    unsafe {
        let Ok(handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else {
            return false;
        };
        let mut buf = [0u16; 512];
        let mut size = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            handle,
            PROCESS_NAME_WIN32,
            PWSTR(buf.as_mut_ptr()),
            &mut size,
        )
        .is_ok();
        let _ = CloseHandle(handle);
        if !ok || size == 0 {
            return false;
        }
        let path = String::from_utf16_lossy(&buf[..size as usize]);
        path.to_ascii_lowercase().ends_with("\\spotify.exe")
    }
}

fn get_pid_audio_peak(target_pid: u32) -> f32 {
    unsafe {
        let Ok(enumerator): Result<IMMDeviceEnumerator, _> =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
        else {
            return 0.0;
        };
        let Ok(device) = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia) else {
            return 0.0;
        };
        let Ok(mgr): Result<IAudioSessionManager2, _> = device.Activate(CLSCTX_ALL, None) else {
            return 0.0;
        };
        let Ok(sessions) = mgr.GetSessionEnumerator() else {
            return 0.0;
        };
        let count = sessions.GetCount().unwrap_or(0);
        let mut max_peak = 0.0f32;
        for i in 0..count {
            let Ok(ctrl) = sessions.GetSession(i) else {
                continue;
            };
            let Ok(ctrl2): Result<IAudioSessionControl2, _> = ctrl.cast() else {
                continue;
            };
            let pid = ctrl2.GetProcessId().unwrap_or(0);
            if pid == target_pid || is_spotify_pid(pid) {
                if let Ok(meter) = ctrl.cast::<IAudioMeterInformation>() {
                    if let Ok(p) = meter.GetPeakValue() {
                        if p > max_peak {
                            max_peak = p;
                        }
                    }
                }
            }
        }
        max_peak
    }
}

pub fn set_spotify_audio_mute(mute: bool) -> Result<(), String> {
    unsafe {
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|e| format!("MMDeviceEnumerator lỗi: {e}"))?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eMultimedia)
            .map_err(|e| format!("Audio endpoint lỗi: {e}"))?;
        let mgr: IAudioSessionManager2 = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|e| format!("IAudioSessionManager2 lỗi: {e}"))?;
        let sessions = mgr
            .GetSessionEnumerator()
            .map_err(|e| format!("SessionEnumerator lỗi: {e}"))?;
        let count = sessions.GetCount().unwrap_or(0);

        let mut touched = false;
        for i in 0..count {
            let Ok(ctrl) = sessions.GetSession(i) else {
                continue;
            };
            let Ok(ctrl2): Result<IAudioSessionControl2, _> = ctrl.cast() else {
                continue;
            };
            let pid = ctrl2.GetProcessId().unwrap_or(0);
            if pid != 0 && is_spotify_pid(pid) {
                if let Ok(vol) = ctrl.cast::<ISimpleAudioVolume>() {
                    let _ = vol.SetMute(BOOL::from(mute), std::ptr::null());
                    touched = true;
                }
            }
        }

        if touched {
            Ok(())
        } else {
            Err("Không tìm thấy phiên âm thanh của Spotify.exe".to_string())
        }
    }
}
