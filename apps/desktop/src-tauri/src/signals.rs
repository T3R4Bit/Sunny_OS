//! Desktop signals for the sleep engine: idle, active, lock, unlock, sleep, resume.

use std::time::{Duration, Instant};

use tauri::AppHandle;

/// No input for this long counts as away.
pub const IDLE_AFTER: Duration = Duration::from_secs(10 * 60);
/// While in use, say so this often, so core can see sustained activity.
pub const HEARTBEAT: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct IdleTracker {
    idle: bool,
    last_sent: Option<Instant>,
}

impl IdleTracker {
    /// The signal to send, if any, given how long there has been no input.
    pub fn observe(&mut self, quiet: Duration, now: Instant) -> Option<&'static str> {
        if quiet >= IDLE_AFTER {
            let changed = !self.idle;
            self.idle = true;
            return changed.then_some("idle");
        }
        // Input within the last heartbeat window means someone is there.
        if quiet >= HEARTBEAT {
            return None;
        }
        let due = self.idle
            || self
                .last_sent
                .is_none_or(|at| now.duration_since(at) >= HEARTBEAT);
        if !due {
            return None;
        }
        self.idle = false;
        self.last_sent = Some(now);
        Some("active")
    }
}

#[cfg(windows)]
mod windows {
    use std::sync::OnceLock;
    use std::time::{Duration, Instant};

    use tauri::{AppHandle, Manager};
    use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::System::RemoteDesktop::{
        WTSRegisterSessionNotification, NOTIFY_FOR_THIS_SESSION,
    };
    use windows_sys::Win32::System::SystemInformation::GetTickCount;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetMessageW, RegisterClassW,
        TranslateMessage, MSG, PBT_APMRESUMEAUTOMATIC, PBT_APMSUSPEND, WM_POWERBROADCAST,
        WM_WTSSESSION_CHANGE, WNDCLASSW, WTS_SESSION_LOCK, WTS_SESSION_UNLOCK,
    };

    static SENDER: OnceLock<UnboundedSender<&'static str>> = OnceLock::new();

    pub fn signal_for(message: u32, wparam: usize) -> Option<&'static str> {
        match (message, wparam as u32) {
            (WM_WTSSESSION_CHANGE, WTS_SESSION_LOCK) => Some("lock"),
            (WM_WTSSESSION_CHANGE, WTS_SESSION_UNLOCK) => Some("unlock"),
            (WM_POWERBROADCAST, PBT_APMSUSPEND) => Some("sleep"),
            (WM_POWERBROADCAST, PBT_APMRESUMEAUTOMATIC) => Some("resume"),
            _ => None,
        }
    }

    unsafe extern "system" fn window_proc(
        window: HWND,
        message: u32,
        wparam: WPARAM,
        lparam: LPARAM,
    ) -> LRESULT {
        if let (Some(value), Some(sender)) = (signal_for(message, wparam), SENDER.get()) {
            let _ = sender.send(value);
        }
        // SAFETY: forwarding the arguments Windows gave us.
        unsafe { DefWindowProcW(window, message, wparam, lparam) }
    }

    /// A hidden top-level window: message-only windows do not receive power broadcasts.
    fn watch_session_and_power() {
        let class: Vec<u16> = "ParhelionSignals\0".encode_utf16().collect();
        // SAFETY: plain Win32 window creation and message loop on this thread; the class name
        // outlives the window, which lives as long as the process.
        unsafe {
            let instance = GetModuleHandleW(std::ptr::null());
            let mut definition: WNDCLASSW = std::mem::zeroed();
            definition.lpfnWndProc = Some(window_proc);
            definition.hInstance = instance;
            definition.lpszClassName = class.as_ptr();
            RegisterClassW(&definition);
            let window = CreateWindowExW(
                0,
                class.as_ptr(),
                class.as_ptr(),
                0,
                0,
                0,
                0,
                0,
                std::ptr::null_mut(),
                std::ptr::null_mut(),
                instance,
                std::ptr::null(),
            );
            if window.is_null() {
                return;
            }
            WTSRegisterSessionNotification(window, NOTIFY_FOR_THIS_SESSION);
            let mut message: MSG = std::mem::zeroed();
            while GetMessageW(&mut message, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }
    }

    fn quiet_for() -> Duration {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        // SAFETY: `info` is a correctly sized, writable LASTINPUTINFO.
        let ok = unsafe { GetLastInputInfo(&mut info) };
        if ok == 0 {
            return Duration::ZERO;
        }
        // SAFETY: no arguments. Wrapping keeps this right across the 49-day rollover.
        let now = unsafe { GetTickCount() };
        Duration::from_millis(u64::from(now.wrapping_sub(info.dwTime)))
    }

    async fn deliver(app: &AppHandle, value: &str) {
        let body = format!(r#"{{"kind":"desktop","value":"{value}"}}"#);
        // The network may not be back yet after a resume.
        for wait in [0, 3, 10, 30] {
            tokio::time::sleep(Duration::from_secs(wait)).await;
            let core = app.state::<crate::connection::Core>();
            if core
                .request("POST", "/api/signals", Some(body.clone()))
                .await
                .is_ok()
            {
                return;
            }
            if value == "active" {
                return;
            }
        }
    }

    pub fn start(app: AppHandle) {
        let (sender, mut events) = unbounded_channel();
        let _ = SENDER.set(sender.clone());
        std::thread::spawn(watch_session_and_power);
        std::thread::spawn(move || {
            let mut tracker = super::IdleTracker::default();
            loop {
                if let Some(value) = tracker.observe(quiet_for(), Instant::now()) {
                    let _ = sender.send(value);
                }
                std::thread::sleep(Duration::from_secs(15));
            }
        });
        tauri::async_runtime::spawn(async move {
            // In order, so "lock" cannot arrive after a later "unlock".
            while let Some(value) = events.recv().await {
                deliver(&app, value).await;
            }
        });
    }
}

/// Windows first: other platforms start without desktop signals.
pub fn start(app: AppHandle) {
    #[cfg(windows)]
    windows::start(app);
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_idle_once_and_active_as_a_heartbeat() {
        let start = Instant::now();
        let at = |s| start + Duration::from_secs(s);
        let secs = Duration::from_secs;
        let mut tracker = IdleTracker::default();
        assert_eq!(tracker.observe(secs(1), at(0)), Some("active"));
        assert_eq!(tracker.observe(secs(1), at(15)), None);
        assert_eq!(tracker.observe(secs(1), at(60)), Some("active"));
        assert_eq!(tracker.observe(secs(120), at(180)), None);
        assert_eq!(tracker.observe(secs(600), at(660)), Some("idle"));
        assert_eq!(tracker.observe(secs(900), at(960)), None);
        assert_eq!(tracker.observe(secs(2), at(975)), Some("active"));
    }

    #[cfg(windows)]
    #[test]
    fn maps_window_messages() {
        // WM_WTSSESSION_CHANGE lock and unlock, WM_POWERBROADCAST suspend and resume.
        assert_eq!(windows::signal_for(0x02B1, 7), Some("lock"));
        assert_eq!(windows::signal_for(0x02B1, 8), Some("unlock"));
        assert_eq!(windows::signal_for(0x0218, 4), Some("sleep"));
        assert_eq!(windows::signal_for(0x0218, 18), Some("resume"));
        assert_eq!(windows::signal_for(0x0218, 10), None);
    }
}
