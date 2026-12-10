mod dependencies;
mod download;
mod download_auth;
mod download_desktop;
mod ffmpeg;
mod network;
mod tray_language;
mod window_size;

use network::{ConnectionError, ProxySettings};
use serde::{Deserialize, Serialize};
use std::{fs, sync::Mutex};
use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Manager, RunEvent, State, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt;
use tray_language::TrayLabels;
use window_size::SavedWindowSize;

const TRAY_ID: &str = "qt-hook-tray";
const DESKTOP_SETTINGS_FILE: &str = "desktop-settings.json";

#[derive(Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
struct DesktopSettings {
    remember_window_size: bool,
    show_tray_icon: bool,
    minimize_to_tray_on_startup: bool,
    minimize_to_tray_on_close: bool,
    disable_hardware_acceleration: bool,
    proxy: ProxySettings,
}

impl Default for DesktopSettings {
    fn default() -> Self {
        Self {
            remember_window_size: false,
            show_tray_icon: true,
            minimize_to_tray_on_startup: false,
            minimize_to_tray_on_close: true,
            disable_hardware_acceleration: false,
            proxy: ProxySettings::default(),
        }
    }
}

struct DesktopState {
    settings: Mutex<DesktopSettings>,
    tray_available: bool,
    graphics_recovery: bool,
    disable_hardware_acceleration_at_startup: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopSnapshot {
    settings: DesktopSettings,
    tray_available: bool,
    hardware_acceleration_supported: bool,
    launch_at_startup: Option<bool>,
    graphics_recovery: bool,
    disable_hardware_acceleration_at_startup: bool,
}

fn require_main(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err("Main window required".into())
    }
}

fn settings_path(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path()
        .app_config_dir()
        .map(|dir| dir.join(DESKTOP_SETTINGS_FILE))
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn desktop_settings(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, DesktopState>,
) -> Result<DesktopSnapshot, String> {
    require_main(&window)?;
    Ok(DesktopSnapshot {
        settings: state.settings.lock().map_err(|e| e.to_string())?.clone(),
        tray_available: state.tray_available,
        hardware_acceleration_supported: cfg!(target_os = "linux"),
        launch_at_startup: app.autolaunch().is_enabled().ok(),
        graphics_recovery: state.graphics_recovery,
        disable_hardware_acceleration_at_startup: state.disable_hardware_acceleration_at_startup,
    })
}

#[tauri::command]
fn save_desktop_settings(
    window: WebviewWindow,
    app: AppHandle,
    state: State<'_, DesktopState>,
    mut settings: DesktopSettings,
) -> Result<DesktopSettings, ConnectionError> {
    require_main(&window).map_err(|_| ConnectionError::Unavailable)?;
    settings.proxy.validate()?;
    commit_desktop_settings(&app, &state, &settings).map_err(|_| ConnectionError::Unavailable)?;
    if settings.remember_window_size {
        save_window_size(&app);
    }

    Ok(settings)
}

fn commit_desktop_settings(
    app: &AppHandle,
    state: &DesktopState,
    settings: &DesktopSettings,
) -> Result<(), String> {
    let mut current = state.settings.lock().map_err(|e| e.to_string())?;
    let path = settings_path(app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("tmp");
    fs::write(
        &tmp,
        serde_json::to_vec(settings).map_err(|e| e.to_string())?,
    )
    .map_err(|e| e.to_string())?;
    let tray = app.tray_by_id(TRAY_ID);
    let visibility_changed = current.show_tray_icon != settings.show_tray_icon;
    let result = apply_and_commit(
        || {
            if visibility_changed {
                match &tray {
                    Some(tray) => tray.set_visible(settings.show_tray_icon),
                    None if settings.show_tray_icon => {
                        build_tray(app, true, tray_language::load(app))
                    }
                    None => Ok(()),
                }
                .map_err(|e| e.to_string())?;
            }
            Ok(())
        },
        || fs::rename(&tmp, &path).map_err(|e| e.to_string()),
        || {
            if visibility_changed {
                if let Some(tray) = &tray {
                    tray.set_visible(current.show_tray_icon)
                        .map_err(|e| e.to_string())?;
                } else {
                    app.remove_tray_by_id(TRAY_ID);
                    *app.state::<TrayMenu>()
                        .0
                        .lock()
                        .map_err(|e| e.to_string())? = None;
                }
            }
            Ok(())
        },
    );
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result?;
    *current = settings.clone();
    Ok(())
}

fn apply_and_commit(
    apply: impl FnOnce() -> Result<(), String>,
    commit: impl FnOnce() -> Result<(), String>,
    restore: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if let Err(error) = apply().and_then(|()| commit()) {
        return match restore() {
            Ok(()) => Err(error),
            Err(restore_error) => {
                eprintln!("QT-Hook could not restore tray visibility: {restore_error}");
                Err(format!(
                    "{error}. Could not restore tray visibility: {restore_error}"
                ))
            }
        };
    }
    Ok(())
}

#[tauri::command]
fn set_launch_at_startup(
    window: WebviewWindow,
    app: AppHandle,
    enabled: bool,
) -> Result<bool, String> {
    require_main(&window)?;
    let manager = app.autolaunch();
    if enabled {
        manager.enable()
    } else {
        manager.disable()
    }
    .map_err(|e| e.to_string())?;
    manager.is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
async fn test_connection(
    window: WebviewWindow,
    state: State<'_, DesktopState>,
    allow_local_network: bool,
    keep_awake: bool,
) -> Result<u64, ConnectionError> {
    require_main(&window).map_err(|_| ConnectionError::Unavailable)?;
    let proxy = state
        .settings
        .lock()
        .map_err(|_| ConnectionError::Unavailable)?
        .proxy
        .clone();
    network::test_connection(proxy, allow_local_network, keep_awake).await
}

fn show_main_window(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
            let _ = window.hide();
        } else {
            show_main_window(&window);
        }
    }
}

fn save_window_size(app: &AppHandle) {
    if let Some(size) = app.try_state::<SavedWindowSize>()
        && let Err(error) = size.save(app)
    {
        eprintln!("QT-Hook could not save the window size: {error}");
    }
}

struct TrayMenu(Mutex<Option<(MenuItem<tauri::Wry>, MenuItem<tauri::Wry>)>>);

fn build_tray(app: &AppHandle, visible: bool, labels: TrayLabels) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "toggle", labels.toggle, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", labels.quit, true, None::<&str>)?;
    let menu = MenuBuilder::new(app).items(&[&toggle, &quit]).build()?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip("QT-Hook")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "quit" => app.exit(0),
            "toggle" => toggle_main_window(app),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                toggle_main_window(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    let tray = builder.build(app)?;
    if let Err(error) = tray.set_visible(visible) {
        app.remove_tray_by_id(TRAY_ID);
        return Err(error);
    }
    *app.state::<TrayMenu>()
        .0
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = Some((toggle, quit));
    Ok(())
}

#[cfg(target_os = "linux")]
fn configure_linux_graphics(config: &tauri::utils::config::Config, graphics_recovery: bool) {
    let disable_acceleration = dirs::config_dir()
        .map(|directory| {
            directory
                .join(&config.identifier)
                .join(DESKTOP_SETTINGS_FILE)
        })
        .and_then(|path| fs::read(path).ok())
        .and_then(|bytes| serde_json::from_slice::<DesktopSettings>(&bytes).ok())
        .is_some_and(|settings| settings.disable_hardware_acceleration);

    if disable_acceleration || graphics_recovery {
        // These variables must be set before GTK/WebKit creates the first WebView.
        // Disabling compositing avoids a GPU process being selected before the
        // WebKit settings object receives HardwareAccelerationPolicy::Never.
        // DMABUF remains disabled because it is a common source of blank pages
        // on Linux drivers while software rendering is active.
        // SAFETY: run() calls this before Tauri initializes its runtime.
        unsafe {
            std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
            std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let graphics_recovery = cfg!(target_os = "linux")
        && std::env::args_os().any(|arg| arg == "--disable-hardware-acceleration");
    let context = tauri::generate_context!();
    #[cfg(target_os = "linux")]
    configure_linux_graphics(context.config(), graphics_recovery);
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .app_name("QT-Hook")
                .build(),
        )
        .setup(move |app| {
            let settings: DesktopSettings = settings_path(app.handle())
                .ok()
                .and_then(|path| fs::read(path).ok())
                .and_then(|bytes| serde_json::from_slice(&bytes).ok())
                .unwrap_or_default();
            let disable_hardware_acceleration_at_startup = settings.disable_hardware_acceleration;
            let start_in_tray = settings.show_tray_icon && settings.minimize_to_tray_on_startup;
            app.manage(TrayMenu(Mutex::new(None)));
            let tray_labels = tray_language::load(app.handle());
            let tray_available =
                match build_tray(app.handle(), settings.show_tray_icon, tray_labels) {
                    Ok(()) => true,
                    Err(error) => {
                        eprintln!("QT-Hook tray unavailable: {error}");
                        false
                    }
                };
            let remember_window_size = settings.remember_window_size;
            let window_size = SavedWindowSize::load(app.handle());
            app.manage(DesktopState {
                settings: Mutex::new(settings),
                tray_available,
                graphics_recovery,
                disable_hardware_acceleration_at_startup,
            });
            let mut window_config = app
                .config()
                .app
                .windows
                .iter()
                .find(|config| config.label == "main")
                .cloned()
                .ok_or("Configured `main` webview is missing")?;
            if remember_window_size {
                window_size.restore(&mut window_config);
            }
            app.manage(window_size);
            let window = WebviewWindowBuilder::from_config(app, &window_config)?.build()?;
            #[cfg(target_os = "linux")]
            window.with_webview(|view| {
                use webkit2gtk::WebViewExt;
                view.inner().connect_load_failed(|_, _, uri, error| {
                    eprintln!("QT-Hook load failed {uri}: {error}");
                    false
                });
                view.inner().connect_web_process_terminated(|_, reason| {
                    eprintln!("QT-Hook WebKit terminated: {reason:?}")
                });
            })?;
            #[cfg(target_os = "linux")]
            if disable_hardware_acceleration_at_startup || graphics_recovery {
                use webkit2gtk::{HardwareAccelerationPolicy, SettingsExt, WebViewExt};
                window.with_webview(|view| {
                    if let Some(settings) = view.inner().settings() {
                        settings
                            .set_hardware_acceleration_policy(HardwareAccelerationPolicy::Never);
                        if settings.hardware_acceleration_policy()
                            != HardwareAccelerationPolicy::Never
                        {
                            eprintln!(
                                "QT-Hook: WebKitGTK did not apply the hardware acceleration policy"
                            );
                        }
                    }
                })?;
            }
            if graphics_recovery || !tray_available || !start_in_tray {
                window.show()?;
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() != "main" {
                return;
            }
            if matches!(
                event,
                WindowEvent::Resized(_)
                    | WindowEvent::ScaleFactorChanged { .. }
                    | WindowEvent::CloseRequested { .. }
            ) && let Some(size) = window.try_state::<SavedWindowSize>()
                && let Err(error) = size.capture(window)
            {
                eprintln!("QT-Hook could not read the window size: {error}");
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let Some(state) = window.try_state::<DesktopState>() else {
                    return;
                };
                if state
                    .settings
                    .lock()
                    .is_ok_and(|settings| settings.remember_window_size)
                {
                    save_window_size(window.app_handle());
                }
                let hide = !state.graphics_recovery
                    && state.tray_available
                    && state.settings.lock().is_ok_and(|settings| {
                        settings.show_tray_icon && settings.minimize_to_tray_on_close
                    });
                if hide && window.hide().is_ok() {
                    api.prevent_close();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            download::get_download_preview,
            download_auth::get_download_auth_settings,
            download_auth::detect_download_browsers,
            download_auth::pick_download_cookie_file,
            download_auth::pick_download_directory,
            download_auth::save_download_auth_settings,
            download_desktop::paste_download_link,
            download_desktop::get_youtube_cover,
            download_desktop::open_download_folder,
            download_desktop::open_download_directory,
            download::run_download_queue,
            download::cancel_download,
            dependencies::get_ytdlp_status,
            dependencies::check_ytdlp_stable_update,
            dependencies::get_dependency_source,
            dependencies::set_dependency_source,
            dependencies::install_ytdlp_stable,
            ffmpeg::install_ffmpeg,
            dependencies::set_ytdlp_channel,
            desktop_settings,
            save_desktop_settings,
            set_launch_at_startup,
            test_connection,
            tray_language::save_tray_language,
        ])
        .build(context);
    match result {
        Ok(app) => app.run(|app, event| {
            if let RunEvent::Exit = event {
                download::shutdown_downloads();
            }
            if let RunEvent::Exit = event
                && let Some(state) = app.try_state::<DesktopState>()
                && state
                    .settings
                    .lock()
                    .is_ok_and(|settings| settings.remember_window_size)
            {
                save_window_size(app);
            }
        }),
        Err(error) => eprintln!("QT-Hook failed to start: {error}"),
    }
}

#[cfg(test)]
mod tests {
    use super::{DesktopSettings, ProxySettings, apply_and_commit};
    use std::cell::Cell;

    #[test]
    fn existing_desktop_settings_default_to_automatic_proxy() {
        let settings: DesktopSettings =
            serde_json::from_str(r#"{"showTrayIcon":false,"disableHardwareAcceleration":true}"#)
                .unwrap();
        assert!(!settings.show_tray_icon);
        assert!(settings.disable_hardware_acceleration);
        assert!(matches!(settings.proxy, ProxySettings::Auto));
    }

    #[test]
    fn failed_config_commit_restores_tray_visibility() {
        let visible = Cell::new(true);
        let result = apply_and_commit(
            || {
                visible.set(false);
                Ok(())
            },
            || Err("config replacement failed".into()),
            || {
                visible.set(true);
                Ok(())
            },
        );
        assert_eq!(
            (result, visible.get()),
            (Err("config replacement failed".into()), true)
        );
    }

    #[test]
    fn failed_tray_update_leaves_config_uncommitted() {
        let committed = Cell::new(false);
        let result = apply_and_commit(
            || Err("tray update failed".into()),
            || {
                committed.set(true);
                Ok(())
            },
            || Ok(()),
        );
        assert_eq!(
            (result, committed.get()),
            (Err("tray update failed".into()), false)
        );
    }
}
