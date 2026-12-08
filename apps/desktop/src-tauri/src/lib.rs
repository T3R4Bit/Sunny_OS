//! The desktop shell. The webview never sees the sign-in token: this side keeps it in the OS
//! keychain and owns the single connection to core. It also reports idle, lock and power changes.

mod connection;
mod credentials;
mod signals;
mod update;

use std::time::Instant;

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};

struct Started(Instant);

/// Cold-start measurement: with `SUNNY_OS_MEASURE=<file>`, write the time to first paint and quit.
#[tauri::command]
fn app_ready(app: AppHandle, started: tauri::State<'_, Started>) {
    if let Ok(path) = std::env::var("SUNNY_OS_MEASURE") {
        let _ = std::fs::write(path, started.0.elapsed().as_millis().to_string());
        app.exit(0);
    }
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

fn tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Sunny OS", true, None::<&str>)?;
    let bed = MenuItem::with_id(app, "sleeping", "Going to bed", true, None::<&str>)?;
    let awake = MenuItem::with_id(app, "awake", "I'm awake", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
    let line = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(app, &[&open, &bed, &awake, &line, &quit])?;
    let mut builder = TrayIconBuilder::new()
        .tooltip("Sunny OS")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => show_main(app),
            "quit" => app.exit(0),
            state @ ("sleeping" | "awake") => {
                let (app, body) = (app.clone(), format!(r#"{{"state":"{state}"}}"#));
                tauri::async_runtime::spawn(async move {
                    let core = app.state::<connection::Core>();
                    let _ = core.request("POST", "/api/sleep/toggle", Some(body)).await;
                });
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    Ok(())
}

pub fn run() {
    let started = Started(Instant::now());
    // One TLS provider for both HTTP and the socket.
    let _ = rustls::crypto::ring::default_provider().install_default();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            show_main(app)
        }))
        .plugin(tauri_plugin_opener::init())
        .manage(started)
        .manage(connection::Core::new())
        .invoke_handler(tauri::generate_handler![
            app_ready,
            credentials::credentials_status,
            credentials::clear_credentials,
            connection::sign_in,
            connection::core_request,
            connection::core_socket_open,
            connection::core_socket_send,
            connection::core_socket_close,
            update::update_check,
            update::update_install,
        ])
        .setup(|app| {
            tray(app.handle())?;
            signals::start(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing hides to the tray so idle and lock signals keep flowing.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("Sunny OS failed to start");
}
