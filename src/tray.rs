// src/tray.rs
use crate::win_proxy;
use std::sync::mpsc::Sender;
use std::sync::OnceLock;
use std::thread;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, WPARAM};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Shell::{
    Shell_NotifyIconW, NIF_ICON, NIF_MESSAGE, NIF_TIP, NIM_ADD, NIM_DELETE, NOTIFYICONDATAW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    AppendMenuW, CreatePopupMenu, CreateWindowExW, DefWindowProcW, DestroyMenu, DestroyWindow,
    DispatchMessageW, GetCursorPos, GetMessageW, LoadIconW, PostMessageW, PostQuitMessage,
    RegisterClassW, SetForegroundWindow, TrackPopupMenu, TranslateMessage, CW_USEDEFAULT,
    IDI_SHIELD, MF_SEPARATOR, MF_STRING, MSG, TPM_BOTTOMALIGN, TPM_LEFTALIGN, WINDOW_EX_STYLE,
    WM_APP, WM_CLOSE, WM_COMMAND, WM_DESTROY, WM_ENDSESSION, WM_LBUTTONDBLCLK, WM_LBUTTONUP,
    WM_QUERYENDSESSION, WM_RBUTTONUP, WNDCLASSW, WS_OVERLAPPEDWINDOW,
};

const WM_TRAY_CALLBACK: u32 = WM_APP + 1;
const TRAY_UID: u32 = 1001;
const CMD_OPEN: usize = 2001;
const CMD_TOGGLE: usize = 2002;
const CMD_EXIT: usize = 2003;

#[derive(Debug, Clone, Copy)]
pub enum TrayAction {
    ShowWindow,
    ToggleProtection,
    ExitApp,
}

static TRAY_SENDER: OnceLock<Sender<TrayAction>> = OnceLock::new();

pub struct TrayHandle {
    hwnd_raw: isize,
}

impl TrayHandle {
    pub fn spawn(tx: Sender<TrayAction>) -> Option<Self> {
        let _ = TRAY_SENDER.set(tx);
        let (ready_tx, ready_rx) = std::sync::mpsc::channel::<isize>();

        thread::Builder::new()
            .name("nullad-tray".to_string())
            .spawn(move || unsafe {
                let hinstance = match GetModuleHandleW(None) {
                    Ok(h) => h,
                    Err(_) => {
                        let _ = ready_tx.send(0);
                        return;
                    }
                };

                let class_name = w!("NullAdTrayWindowClass");
                let wc = WNDCLASSW {
                    lpfnWndProc: Some(tray_wnd_proc),
                    hInstance: hinstance.into(),
                    lpszClassName: class_name,
                    ..Default::default()
                };
                RegisterClassW(&wc);

                let hwnd = match CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    class_name,
                    w!("NullAdTrayHidden"),
                    WS_OVERLAPPEDWINDOW,
                    CW_USEDEFAULT,
                    CW_USEDEFAULT,
                    100,
                    100,
                    None,
                    None,
                    hinstance,
                    None,
                ) {
                    Ok(h) => h,
                    Err(_) => {
                        let _ = ready_tx.send(0);
                        return;
                    }
                };

                let mut nid = NOTIFYICONDATAW {
                    cbSize: std::mem::size_of::<NOTIFYICONDATAW>() as u32,
                    hWnd: hwnd,
                    uID: TRAY_UID,
                    uFlags: NIF_MESSAGE | NIF_ICON | NIF_TIP,
                    uCallbackMessage: WM_TRAY_CALLBACK,
                    hIcon: LoadIconW(None, IDI_SHIELD).unwrap_or_default(),
                    ..Default::default()
                };
                let tip: Vec<u16> = "NullAd — Chặn quảng cáo Windows"
                    .encode_utf16()
                    .chain(std::iter::once(0))
                    .collect();
                let copy_len = tip.len().min(nid.szTip.len());
                nid.szTip[..copy_len].copy_from_slice(&tip[..copy_len]);
                let _ = Shell_NotifyIconW(NIM_ADD, &nid);

                let _ = ready_tx.send(hwnd.0 as isize);

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }

                let _ = Shell_NotifyIconW(NIM_DELETE, &nid);
            })
            .ok()?;

        let hwnd_raw = ready_rx.recv().ok()?;
        if hwnd_raw == 0 {
            None
        } else {
            Some(Self { hwnd_raw })
        }
    }

    pub fn shutdown(&self) {
        if self.hwnd_raw != 0 {
            unsafe {
                let _ = PostMessageW(
                    HWND(self.hwnd_raw as *mut core::ffi::c_void),
                    WM_CLOSE,
                    WPARAM(0),
                    LPARAM(0),
                );
            }
        }
    }
}

unsafe extern "system" fn tray_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    match msg {
        WM_TRAY_CALLBACK => {
            let ev = (lparam.0 & 0xFFFF) as u32;
            if ev == WM_LBUTTONUP || ev == WM_LBUTTONDBLCLK {
                if let Some(tx) = TRAY_SENDER.get() {
                    let _ = tx.send(TrayAction::ShowWindow);
                }
            } else if ev == WM_RBUTTONUP {
                show_context_menu(hwnd);
            }
            LRESULT(0)
        }
        WM_COMMAND => {
            let cmd = wparam.0 & 0xFFFF;
            if let Some(tx) = TRAY_SENDER.get() {
                match cmd {
                    CMD_OPEN => {
                        let _ = tx.send(TrayAction::ShowWindow);
                    }
                    CMD_TOGGLE => {
                        let _ = tx.send(TrayAction::ToggleProtection);
                    }
                    CMD_EXIT => {
                        let _ = tx.send(TrayAction::ExitApp);
                    }
                    _ => {}
                }
            }
            LRESULT(0)
        }
        WM_QUERYENDSESSION => {
            let _ = win_proxy::disable_system_proxy();
            LRESULT(1)
        }
        WM_ENDSESSION => {
            let _ = win_proxy::disable_system_proxy();
            LRESULT(0)
        }
        WM_CLOSE => {
            let _ = DestroyWindow(hwnd);
            LRESULT(0)
        }
        WM_DESTROY => {
            PostQuitMessage(0);
            LRESULT(0)
        }
        _ => DefWindowProcW(hwnd, msg, wparam, lparam),
    }
}

unsafe fn show_context_menu(hwnd: HWND) {
    let Ok(menu) = CreatePopupMenu() else {
        return;
    };
    let _ = AppendMenuW(menu, MF_STRING, CMD_OPEN, w!("Mở NullAd"));
    let _ = AppendMenuW(menu, MF_STRING, CMD_TOGGLE, w!("Bật / Tắt Chặn Quảng Cáo"));
    let _ = AppendMenuW(menu, MF_SEPARATOR, 0, PCWSTR::null());
    let _ = AppendMenuW(menu, MF_STRING, CMD_EXIT, w!("Thoát & Khôi phục Proxy"));

    let mut pt = POINT::default();
    let _ = GetCursorPos(&mut pt);
    let _ = SetForegroundWindow(hwnd);
    let _ = TrackPopupMenu(
        menu,
        TPM_LEFTALIGN | TPM_BOTTOMALIGN,
        pt.x,
        pt.y,
        0,
        hwnd,
        None,
    );
    let _ = DestroyMenu(menu);
}
