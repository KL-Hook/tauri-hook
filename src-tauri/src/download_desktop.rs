use std::{fs, path::PathBuf};
use tauri::{Manager, WebviewWindow};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_opener::OpenerExt;

#[tauri::command]
pub(crate) async fn paste_download_link(window: WebviewWindow) -> Result<String, String> {
    super::require_main(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Ok(text) = window.clipboard().read_text()
            && !text.trim().is_empty()
        {
            return Ok(text);
        }
        #[cfg(target_os = "linux")]
        {
            let (send, receive) = std::sync::mpsc::sync_channel(1);
            window
                .run_on_main_thread(move || {
                    if let Some(display) = gtk::gdk::Display::default() {
                        gtk::Clipboard::for_display(&display, &gtk::gdk::SELECTION_CLIPBOARD)
                            .request_text(move |_, text| {
                                let _ = send.send(text.map(str::to_owned));
                            });
                    }
                })
                .map_err(|_| "clipboard_unavailable")?;
            if let Ok(Some(text)) = receive.recv_timeout(std::time::Duration::from_secs(2)) {
                return Ok(text);
            }
        }
        Err("clipboard_unavailable".into())
    })
    .await
    .map_err(|_| "clipboard_unavailable")?
}

#[tauri::command]
pub(crate) async fn open_download_folder(
    window: WebviewWindow,
    path: PathBuf,
) -> Result<(), String> {
    super::require_main(&window)?;
    let destination = window
        .path()
        .download_dir()
        .map_err(|_| "output_unavailable")?
        .join("QT-Hook");
    tauri::async_runtime::spawn_blocking(move || {
        let destination = fs::canonicalize(destination).map_err(|_| "output_unavailable")?;
        let file = fs::canonicalize(path).map_err(|_| "output_unavailable")?;
        if !file.is_file() || file.parent() != Some(destination.as_path()) {
            return Err("output_unavailable".into());
        }
        window
            .opener()
            .open_path(
                destination.to_str().ok_or("output_unavailable")?,
                None::<&str>,
            )
            .map_err(|_| "output_unavailable".into())
    })
    .await
    .map_err(|_| "output_unavailable")?
}

#[tauri::command]
pub(crate) async fn get_youtube_cover(
    window: WebviewWindow,
    state: tauri::State<'_, super::DesktopState>,
    video_id: String,
) -> Result<tauri::ipc::Response, String> {
    super::require_main(&window)?;
    if video_id.len() != 11
        || !video_id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
    {
        return Err("invalid_video_id".into());
    }
    let proxy = state
        .settings
        .lock()
        .map_err(|_| "preview_unavailable")?
        .proxy
        .clone();
    let builder = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(8));
    let client = super::network::apply_proxy(builder, proxy)
        .map_err(|_| "preview_unavailable")?
        .build()
        .map_err(|_| "preview_unavailable")?;
    for size in ["hqdefault", "mqdefault", "default"] {
        let url = format!("https://i.ytimg.com/vi/{video_id}/{size}.jpg");
        let Ok(mut response) = client
            .get(url)
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
        else {
            continue;
        };
        if !response.status().is_success()
            || !response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .is_some_and(|value| value.as_bytes().starts_with(b"image/jpeg"))
        {
            continue;
        }
        let mut bytes = Vec::new();
        loop {
            match response.chunk().await {
                Ok(Some(chunk)) if bytes.len() + chunk.len() <= 1024 * 1024 => {
                    bytes.extend_from_slice(&chunk)
                }
                Ok(None) if bytes.starts_with(&[0xff, 0xd8, 0xff]) => {
                    return Ok(tauri::ipc::Response::new(bytes));
                }
                _ => break,
            }
        }
    }
    Err("preview_unavailable".into())
}
