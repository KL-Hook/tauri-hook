//! Download orchestration patterned after Youwee: separate option validation,
//! process execution, and task-scoped progress reporting.
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::{Child, ChildStdout, Command, Stdio},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewWindow, ipc::Channel};

const PROGRESS_PREFIX: &str = "QT_PROGRESS:";
const HEIGHT_PREFIX: &str = "QT_HEIGHT:";
const FILE_PREFIX: &str = "QT_FILE:";
const DESTINATION_PREFIX: &str = "[download] Destination: ";
const MAX_TASKS: usize = 1_000;
static DOWNLOADS: Mutex<Downloads> = Mutex::new(Downloads {
    exiting: false,
    batch: None,
});

struct Downloads {
    exiting: bool,
    batch: Option<Arc<Mutex<TaskControl>>>,
}

#[derive(Default)]
struct TaskControl {
    exiting: bool,
    pending: HashSet<String>,
    cancelled: HashSet<String>,
    child: Option<(String, Child)>,
}

impl TaskControl {
    fn is_cancelled(&self, id: &str) -> bool {
        self.exiting || self.cancelled.contains(id)
    }

    fn cancel(&mut self, id: &str) -> bool {
        if !self.pending.contains(id) {
            return false;
        }
        self.cancelled.insert(id.to_owned());
        if self.child.as_ref().is_some_and(|(active, _)| active == id) {
            self.stop();
        }
        true
    }

    fn spawn(
        &mut self,
        id: &str,
        mut command: Command,
    ) -> Result<Option<ChildStdout>, &'static str> {
        if self.is_cancelled(id) {
            return Err("download_cancelled");
        }
        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            command.process_group(0);
        }
        let mut child = command.spawn().map_err(|_| "yt_dlp_unavailable")?;
        let stdout = child.stdout.take();
        self.child = Some((id.to_owned(), child));
        Ok(stdout)
    }

    fn stop(&mut self) {
        if let Some((_, mut child)) = self.child.take() {
            terminate_child(&mut child);
        }
    }
}

fn terminate_child(child: &mut Child) {
    #[cfg(unix)]
    {
        // SAFETY: spawn places the owned, unreaped child in its own process group.
        unsafe { libc::kill(-(child.id() as i32), libc::SIGKILL) };
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        if let Some(root) = std::env::var_os("SystemRoot") {
            let _ = Command::new(PathBuf::from(root).join("System32/taskkill.exe"))
                .args(["/PID", &child.id().to_string(), "/T", "/F"])
                .creation_flags(0x08000000) // CREATE_NO_WINDOW
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
    }
    let _ = child.kill();
    let _ = child.wait();
}

struct RunGuard(Arc<Mutex<TaskControl>>);
impl RunGuard {
    fn acquire(pending: HashSet<String>) -> Result<Self, &'static str> {
        let mut downloads = DOWNLOADS.lock().map_err(|_| "download_failed")?;
        if downloads.exiting || downloads.batch.is_some() {
            return Err("download_busy");
        }
        let control = Arc::new(Mutex::new(TaskControl {
            pending,
            ..Default::default()
        }));
        downloads.batch = Some(control.clone());
        Ok(Self(control))
    }
}
impl Drop for RunGuard {
    fn drop(&mut self) {
        if let Ok(mut control) = self.0.lock() {
            control.stop();
        }
        if let Ok(mut downloads) = DOWNLOADS.lock() {
            downloads.batch = None;
        }
    }
}

pub(crate) fn shutdown_downloads() {
    let batch = DOWNLOADS.lock().ok().and_then(|mut downloads| {
        downloads.exiting = true;
        downloads.batch.clone()
    });
    if let Some(batch) = batch
        && let Ok(mut control) = batch.lock()
    {
        control.exiting = true;
        control.stop();
    }
}

#[tauri::command]
pub(crate) async fn cancel_download(window: WebviewWindow, id: String) -> Result<bool, String> {
    super::require_main(&window)?;
    if id.is_empty() || id.len() > 128 {
        return Err("invalid_request".into());
    }
    let batch = DOWNLOADS
        .lock()
        .map_err(|_| "download_failed")?
        .batch
        .clone();
    tauri::async_runtime::spawn_blocking(move || {
        batch.map_or(Ok(false), |batch| {
            Ok(batch.lock().map_err(|_| "download_failed")?.cancel(&id))
        })
    })
    .await
    .map_err(|_| "download_failed")?
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DownloadRequest {
    id: String,
    url: String,
    quality: Option<String>,
    #[serde(default)]
    exact_height: bool,
    format: String,
}

struct MediaOptions {
    url: tauri::Url,
    height: String,
    video: bool,
    format: String,
}

fn media_url(value: &str) -> Result<tauri::Url, &'static str> {
    let url = tauri::Url::parse(value).map_err(|_| "invalid_request")?;
    if !matches!(url.scheme(), "https" | "http")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("invalid_request");
    }
    Ok(url)
}

fn validate(request: &DownloadRequest) -> Result<MediaOptions, &'static str> {
    let url = media_url(&request.url)?;
    let height = match request.quality.as_deref() {
        None | Some("best") if request.exact_height => return Err("invalid_request"),
        None | Some("best") => String::new(),
        Some(quality) => {
            let height = quality
                .strip_suffix('p')
                .and_then(|value| value.parse::<u32>().ok())
                .filter(|value| (1..=16384).contains(value))
                .ok_or("invalid_request")?;
            let operator = if request.exact_height { "=" } else { "<=" };
            format!("[height{operator}{height}]")
        }
    };
    let format = request.format.to_ascii_lowercase();
    let video = request.quality.is_some();
    if !(video && matches!(format.as_str(), "mp4" | "webm" | "mkv")
        || !video && matches!(format.as_str(), "mp3" | "m4a" | "opus"))
    {
        return Err("invalid_request");
    }
    Ok(MediaOptions {
        url,
        height,
        video,
        format,
    })
}

fn ytdlp_command(ytdlp: &Path, url: &tauri::Url) -> Command {
    let mut command = Command::new(ytdlp);
    command.args([
        "--ignore-config",
        "--no-plugin-dirs",
        "--no-playlist",
        "--playlist-items",
        "1",
    ]);
    if matches!(url.host_str(), Some("youtu.be"))
        || url.domain().is_some_and(|host| {
            host == "youtube.com"
                || host.ends_with(".youtube.com")
                || host == "youtube-nocookie.com"
                || host.ends_with(".youtube-nocookie.com")
        })
    {
        // yt-dlp enables Deno by default. Also allow an installed Node.js runtime.
        command.args(["--js-runtimes", "node"]);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

#[derive(Deserialize, Serialize)]
pub(crate) struct VideoPreview {
    title: Option<String>,
    thumbnail: Option<String>,
    duration: Option<f64>,
    #[serde(default)]
    heights: Vec<u32>,
}

fn read_video_preview(
    ytdlp: &Path,
    url: &tauri::Url,
    proxy: &crate::network::ProxySettings,
    auth: &super::download_auth::DownloadAuthSettings,
) -> Result<VideoPreview, &'static str> {
    let mut output = tempfile::tempfile().map_err(|_| "preview_unavailable")?;
    let mut stderr = tempfile::tempfile().map_err(|_| "preview_unavailable")?;
    let mut command = ytdlp_command(ytdlp, url);
    super::network::apply_download_proxy(&mut command, proxy);
    let _cookies = super::download_auth::apply_cookie_args(&mut command, auth, url)?;
    let mut child = command
        .args([
            "--skip-download",
            "--ignore-no-formats-error",
            "--socket-timeout",
            "12",
            "--retries",
            "0",
            "--extractor-retries",
            "0",
            "--print",
            "%(.{title,thumbnail,duration})j",
            "--print",
            "%(formats.:.{height,vcodec})j",
            "--",
        ])
        .arg(url.as_str())
        .stdin(Stdio::null())
        .stderr(stderr.try_clone().map_err(|_| "preview_unavailable")?)
        .stdout(output.try_clone().map_err(|_| "preview_unavailable")?)
        .spawn()
        .map_err(|_| "yt_dlp_unavailable")?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => {
                let mut tail = String::new();
                if let Ok(len) = stderr.metadata().map(|meta| meta.len())
                    && stderr
                        .seek(SeekFrom::Start(len.saturating_sub(8192)))
                        .is_ok()
                {
                    let _ = stderr.take(8192).read_to_string(&mut tail);
                }
                return Err(
                    if tail.contains("confirm you’re not a bot")
                        || tail.contains("confirm you're not a bot")
                    {
                        "preview_youtube_auth_required"
                    } else {
                        "preview_unavailable"
                    },
                );
            }
            Ok(None) if start.elapsed() < Duration::from_secs(35) => {
                std::thread::sleep(Duration::from_millis(50));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err("preview_unavailable");
            }
        }
    }
    output.rewind().map_err(|_| "preview_unavailable")?;
    #[derive(Deserialize)]
    struct Format {
        height: Option<u32>,
        vcodec: Option<String>,
    }
    let mut text = String::new();
    output
        .take(512 * 1024)
        .read_to_string(&mut text)
        .map_err(|_| "preview_unavailable")?;
    let mut lines = text.lines();
    let mut preview: VideoPreview =
        serde_json::from_str(lines.next().ok_or("preview_unavailable")?)
            .map_err(|_| "preview_unavailable")?;
    if let Some(formats) = lines
        .next()
        .and_then(|line| serde_json::from_str::<Vec<Format>>(line).ok())
    {
        preview.heights = formats
            .into_iter()
            .filter(|format| format.vcodec.as_deref() != Some("none"))
            .filter_map(|format| format.height.filter(|height| (1..=16384).contains(height)))
            .collect();
        preview.heights.sort_unstable_by(|a, b| b.cmp(a));
        preview.heights.dedup();
    }
    preview.thumbnail = preview.thumbnail.as_deref().and_then(|value| {
        let mut thumbnail = media_url(value).ok()?;
        if thumbnail.scheme() == "http"
            && thumbnail
                .host_str()
                .is_some_and(|host| host.ends_with(".hdslb.com"))
        {
            thumbnail.set_scheme("https").ok()?;
        }
        Some(thumbnail.into())
    });
    Ok(preview)
}

#[tauri::command]
pub(crate) async fn get_download_preview(
    window: WebviewWindow,
    state: tauri::State<'_, crate::desktop::DesktopState>,
    url: String,
) -> Result<VideoPreview, String> {
    let dependencies = super::dependencies::directory(&window)?;
    let url = media_url(&url)?;
    let auth = super::download_auth::load(window.app_handle())?;
    let proxy = super::network::effective_proxy(
        state
            .settings
            .lock()
            .map_err(|_| "preview_unavailable")?
            .proxy
            .clone(),
    );
    tauri::async_runtime::spawn_blocking(move || {
        let ytdlp = super::dependencies::download_ytdlp(&dependencies)?;
        read_video_preview(&ytdlp, &url, &proxy, &auth)
    })
    .await
    .map_err(|_| "preview_unavailable")?
    .map_err(String::from)
}

fn build_command(
    ytdlp: &Path,
    ffmpeg: Option<&Path>,
    destination: &Path,
    options: &MediaOptions,
    proxy: &crate::network::ProxySettings,
    auth_path: &Path,
) -> Result<(Command, Option<tempfile::NamedTempFile>), &'static str> {
    let MediaOptions {
        url,
        height,
        video,
        format,
    } = options;
    if ffmpeg.is_none() && (!video || format == "mkv") {
        return Err("ffmpeg_required");
    }
    let mut cmd = ytdlp_command(ytdlp, url);
    super::network::apply_download_proxy(&mut cmd, proxy);
    cmd.args([
        "--max-downloads",
        "1",
        "--no-overwrites",
        "--socket-timeout",
        "20",
        "--retries",
        "3",
        "--fragment-retries",
        "3",
        "--no-simulate",
        "--newline",
        "--progress",
        "--progress-delta",
        "0.5",
        "--color",
        "never",
        "--progress-template",
        "download:QT_PROGRESS:%(progress._percent_str)s",
        "--print",
        "after_move:QT_FILE:%(filepath)j",
        "--print",
        "after_move:QT_HEIGHT:%(height)j",
        "--trim-filenames",
        "160",
        "-o",
        "%(title)s [%(id)s].%(ext)s",
    ])
    .arg("-P")
    .arg(destination);
    if let Some(ffmpeg) = ffmpeg {
        cmd.arg("--ffmpeg-location")
            .arg(ffmpeg.parent().unwrap_or(ffmpeg));
        if *video {
            let selector = match format.as_str() {
                "mp4" => format!(
                    "bv{height}[ext=mp4]+ba[ext=m4a]/b{height}[ext=mp4]/bv{height}+ba/b{height}"
                ),
                "webm" => format!("bv{height}[ext=webm]+ba[ext=webm]/b{height}[ext=webm]"),
                _ => format!("bv{height}+ba/b{height}"),
            };
            cmd.args([
                "-f",
                &selector,
                "--merge-output-format",
                format,
                "--remux-video",
                format,
            ]);
        } else {
            cmd.args(["-f", "ba/b", "-x", "--audio-format", format]);
        }
    } else {
        cmd.args([
            "-f",
            &format!("b{height}[ext={format}]"),
            "--fixup",
            "never",
        ]);
    }
    // A queued task must respect authentication changes made since submission.
    let auth = super::download_auth::read_settings(auth_path)?;
    let cookies = super::download_auth::apply_cookie_args(&mut cmd, &auth, url)?;
    cmd.arg("--").arg(url.as_str());
    Ok((cmd, cookies))
}

#[derive(Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub(crate) enum TaskEvent {
    Cancelled {
        id: String,
    },
    Running {
        id: String,
        percent: u8,
    },
    Completed {
        id: String,
        path: PathBuf,
        height: Option<u32>,
    },
    Failed {
        id: String,
        error: &'static str,
    },
}

fn progress_percent(line: &str) -> Option<u8> {
    let number: f32 = line
        .strip_prefix(PROGRESS_PREFIX)?
        .trim()
        .strip_suffix('%')?
        .parse()
        .ok()?;
    (0.0..=100.0).contains(&number).then_some(number as u8)
}

/// The number of tracks yt-dlp will download, taken from its "Downloading 1 format(s): 137+140" line.
fn selected_format_count(line: &str) -> Option<usize> {
    if !line.contains("Downloading ") {
        return None;
    }
    let (_, formats) = line.split_once("format(s): ")?;
    let count = formats.trim().split('+').count();
    (1..=16).contains(&count).then_some(count)
}

/// Map one track's percentage onto the whole task so a second track does not restart from zero.
fn overall_percent(track: usize, total: usize, percent: u8) -> u8 {
    let total = total.max(1);
    if total == 1 {
        return percent.min(99);
    }
    let track = track.clamp(1, total);
    ((((track - 1) as f32 + percent as f32 / 100.0) / total as f32) * 99.0) as u8
}

fn confirmed_output(line: &str, destination: &Path, format: &str) -> Option<PathBuf> {
    let file: String = serde_json::from_str(line.strip_prefix(FILE_PREFIX)?).ok()?;
    let full_path = fs::canonicalize(file).ok()?;
    if full_path.parent()? != destination
        || !full_path.is_file()
        || !full_path
            .extension()?
            .to_str()?
            .eq_ignore_ascii_case(format)
    {
        return None;
    }
    Some(full_path)
}

fn downloaded_video_height(ffmpeg: &Path, path: &Path) -> Option<u32> {
    use std::ffi::OsStr;

    let ffprobe = ffmpeg.with_file_name(if cfg!(windows) {
        "ffprobe.exe"
    } else {
        "ffprobe"
    });
    let options = [
        "-v",
        "error",
        "-protocol_whitelist",
        "file",
        "-format_whitelist",
        "mov,matroska,webm",
        "-select_streams",
        "V:0",
        "-show_entries",
        "stream=height",
        "-of",
        "csv=p=0",
        "-i",
    ];
    super::dependencies::probe_output_line(
        &ffprobe,
        options
            .into_iter()
            .map(OsStr::new)
            .chain([path.as_os_str()]),
    )?
    .parse::<u32>()
    .ok()
    .filter(|height| (1..=16384).contains(height))
}

fn classify_failure(stderr: &str) -> &'static str {
    let stderr = stderr.to_ascii_lowercase();
    if stderr.contains("requested format is not available") {
        "format_unavailable"
    } else if stderr.contains("ffmpeg not found") || stderr.contains("ffmpeg and ffprobe not found")
    {
        "ffmpeg_required"
    } else {
        "download_failed"
    }
}

fn run_process(
    mut cmd: Command,
    destination: &Path,
    format: &str,
    task_id: &str,
    control: &Mutex<TaskControl>,
    mut progress: impl FnMut(u8),
) -> Result<(PathBuf, Option<u32>), &'static str> {
    // A separate file drains stderr without blocking stdout. Only read its tail for classification.
    let mut stderr = tempfile::tempfile().map_err(|_| "output_unavailable")?;
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(stderr.try_clone().map_err(|_| "output_unavailable")?);
    let stdout = control
        .lock()
        .map_err(|_| "download_failed")?
        .spawn(task_id, cmd)?;
    let mut output = None;
    let mut height = None;
    let mut previous = 0;
    let mut total_tracks = 1;
    let mut current_track = 0;
    let mut last_destination = String::new();
    if let Some(stdout) = stdout {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = Vec::new();
            let read = reader.by_ref().take(16 * 1024).read_until(b'\n', &mut line);
            match read {
                Ok(0) => break,
                Err(_) => {
                    control.lock().map_err(|_| "download_failed")?.stop();
                    return Err("download_failed");
                }
                _ => {}
            }
            if !line.ends_with(b"\n") && line.len() == 16 * 1024 {
                let _ = reader.skip_until(b'\n');
                continue;
            }
            let line = String::from_utf8_lossy(&line);
            let line = line.trim_end();
            if let Some(count) = selected_format_count(line) {
                total_tracks = count;
            } else if let Some(path) = line.strip_prefix(DESTINATION_PREFIX) {
                // A separate destination marks the next merged track, e.g. video then audio.
                if path != last_destination {
                    last_destination = path.to_owned();
                    current_track += 1;
                    total_tracks = total_tracks.max(current_track);
                }
            } else if let Some(percent) = progress_percent(line) {
                let percent = overall_percent(current_track, total_tracks, percent);
                if percent > previous {
                    previous = percent;
                    progress(percent);
                }
            } else if let Some(path) = confirmed_output(line, destination, format) {
                output = Some(path);
            } else if let Some(value) = line.strip_prefix(HEIGHT_PREFIX) {
                height = serde_json::from_str::<u32>(value)
                    .ok()
                    .filter(|value| (1..=16384).contains(value));
            }
        }
    }
    loop {
        {
            let mut state = control.lock().map_err(|_| "download_failed")?;
            if state.is_cancelled(task_id) {
                return Err("download_cancelled");
            }
            let (_, child) = state.child.as_mut().ok_or("download_failed")?;
            match child.try_wait() {
                Ok(Some(status)) => {
                    state.child = None;
                    if (status.success() || status.code() == Some(101))
                        && let Some(path) = output
                    {
                        // Commit success under the cancellation lock, before probing metadata.
                        state.pending.remove(task_id);
                        return Ok((path, height));
                    }
                    break;
                }
                Ok(None) => {}
                Err(_) => {
                    state.stop();
                    return Err("download_failed");
                }
            }
        }
        std::thread::sleep(Duration::from_millis(25));
    }
    let mut tail = Vec::new();
    if let Ok(len) = stderr.metadata().map(|meta| meta.len())
        && stderr
            .seek(SeekFrom::Start(len.saturating_sub(8192)))
            .is_ok()
    {
        let _ = stderr.take(8192).read_to_end(&mut tail);
    }
    Err(classify_failure(&String::from_utf8_lossy(&tail)))
}

#[tauri::command]
pub(crate) async fn run_download_queue(
    window: WebviewWindow,
    state: tauri::State<'_, crate::desktop::DesktopState>,
    requests: Vec<DownloadRequest>,
    events: Channel<TaskEvent>,
) -> Result<Vec<TaskEvent>, String> {
    let dependencies = super::dependencies::directory(&window)?;
    if requests.is_empty() || requests.len() > MAX_TASKS {
        return Err("invalid_request".into());
    }
    let mut ids = HashSet::new();
    if requests
        .iter()
        .any(|task| task.id.is_empty() || task.id.len() > 128 || !ids.insert(task.id.clone()))
    {
        return Err("invalid_request".into());
    }
    let proxy = super::network::effective_proxy(
        state
            .settings
            .lock()
            .map_err(|_| "download_failed")?
            .proxy
            .clone(),
    );
    let auth_path = super::download_auth::settings_path(window.app_handle())?;
    let guard = RunGuard::acquire(ids)?;
    tauri::async_runtime::spawn_blocking(move || {
        let control = &guard.0;
        let destination = super::download_desktop::download_directory(&window, true)?;
        let ytdlp = super::dependencies::download_ytdlp(&dependencies)?;
        let ffmpeg = super::dependencies::download_ffmpeg(&dependencies);
        let mut results = Vec::with_capacity(requests.len());
        for request in requests {
            let id = request.id.clone();
            let send = |event| {
                let _ = events.send(event);
            };
            let cancelled = control
                .lock()
                .map_err(|_| "download_failed")?
                .is_cancelled(&id);
            let result = if cancelled {
                Err("download_cancelled")
            } else {
                send(TaskEvent::Running {
                    id: id.clone(),
                    percent: 0,
                });
                validate(&request).and_then(|options| {
                    let (cmd, _cookies) = build_command(
                        &ytdlp,
                        ffmpeg.as_deref(),
                        &destination,
                        &options,
                        &proxy,
                        &auth_path,
                    )?;
                    let result = run_process(
                        cmd,
                        &destination,
                        &options.format,
                        &id,
                        control,
                        |percent| {
                            send(TaskEvent::Running {
                                id: id.clone(),
                                percent,
                            })
                        },
                    );
                    if ffmpeg.is_none() && result == Err("format_unavailable") {
                        return Err("ffmpeg_or_format_unavailable");
                    }
                    result.map(|(path, height)| {
                        let height = if options.video {
                            ffmpeg
                                .as_deref()
                                .and_then(|exe| downloaded_video_height(exe, &path))
                                .or(height)
                        } else {
                            None
                        };
                        (path, height)
                    })
                })
            };
            let mut state = control.lock().map_err(|_| "download_failed")?;
            let cancelled = state.pending.remove(&id) && state.is_cancelled(&id);
            state.cancelled.remove(&id);
            drop(state);
            let event = match if cancelled {
                Err("download_cancelled")
            } else {
                result
            } {
                Ok((path, height)) => {
                    super::download_desktop::record_completed_output(&path);
                    TaskEvent::Completed { id, path, height }
                }
                Err("download_cancelled") => TaskEvent::Cancelled { id },
                Err(error) => TaskEvent::Failed { id, error },
            };
            // Progress is streamed; terminal states are returned once, after the batch.
            // Send terminal states as well so an early task updates before later tasks finish.
            send(event.clone());
            results.push(event);
        }
        Ok(results)
    })
    .await
    .map_err(|_| "download_failed")?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn progress_is_bounded_and_requires_a_machine_readable_marker() {
        assert_eq!(progress_percent("QT_PROGRESS: 42.7%"), Some(42));
        assert_eq!(progress_percent("QT_PROGRESS:101%"), None);
        assert_eq!(progress_percent("QT_PROGRESS:NaN%"), None);
        assert_eq!(progress_percent("[download] 42.7%"), None);
    }

    #[test]
    fn merged_tracks_share_the_progress_bar() {
        assert_eq!(
            selected_format_count("[info] abc: Downloading 1 format(s): 137+140"),
            Some(2)
        );
        assert_eq!(
            selected_format_count("[info] abc: Downloading 1 format(s): 18"),
            Some(1)
        );
        assert_eq!(selected_format_count("QT_PROGRESS: 42.7%"), None);
        assert_eq!(overall_percent(1, 1, 100), 99);
        assert_eq!(overall_percent(1, 1, 40), 40);
        assert_eq!(overall_percent(1, 2, 100), 49);
        assert_eq!(overall_percent(2, 2, 0), 49);
        assert_eq!(overall_percent(2, 2, 100), 99);
        assert_eq!(overall_percent(3, 2, 100), 99);
    }

    #[test]
    fn cancelled_and_exiting_tasks_never_spawn() {
        let mut cancelled = TaskControl {
            pending: ["cancelled".to_owned()].into(),
            ..Default::default()
        };
        assert!(cancelled.cancel("cancelled"));
        assert_eq!(
            cancelled
                .spawn("cancelled", Command::new("qt-hook-missing-binary"))
                .unwrap_err(),
            "download_cancelled"
        );

        let mut exiting = TaskControl {
            exiting: true,
            pending: ["pending".to_owned()].into(),
            ..Default::default()
        };
        assert!(exiting.is_cancelled("pending"));
        assert_eq!(
            exiting
                .spawn("pending", Command::new("qt-hook-missing-binary"))
                .unwrap_err(),
            "download_cancelled"
        );
    }

    #[test]
    fn cancelling_finished_or_unknown_tasks_reports_noop() {
        let mut control = TaskControl::default();
        assert!(!control.cancel("finished"));
        assert!(!control.is_cancelled("finished"));

        let mut control = TaskControl {
            pending: ["queued".to_owned()].into(),
            ..Default::default()
        };
        assert!(!control.cancel("other"));
        assert!(!control.is_cancelled("other"));
        assert!(control.cancel("queued"));
        assert!(control.is_cancelled("queued"));
    }

    #[test]
    fn youtube_preview_and_download_command_enable_node() {
        for (url, youtube) in [
            ("https://www.youtube.com/watch?v=Gw0RhBzuNi0", true),
            ("https://youtu.be/Gw0RhBzuNi0", true),
            ("https://www.bilibili.com/video/BV1tnkZzAEas/", false),
            ("https://youtube.com.example.org/watch?v=Gw0RhBzuNi0", false),
        ] {
            let command = ytdlp_command(Path::new("yt-dlp"), &media_url(url).unwrap());
            let args: Vec<_> = command.get_args().collect();
            assert_eq!(
                args.windows(2)
                    .any(|pair| pair == ["--js-runtimes", "node"]),
                youtube
            );
        }
    }

    #[test]
    fn validation_rejects_credentials_and_invalid_format_pairs() {
        let mut request = DownloadRequest {
            id: "test".into(),
            url: "https://user@example.com/media".into(),
            quality: Some("720p".into()),
            exact_height: false,
            format: "MP4".into(),
        };
        assert!(validate(&request).is_err());
        request.url = "https://example.com/media".into();
        let options = validate(&request).unwrap();
        let dir = tempfile::tempdir().unwrap();
        let auth_path = dir.path().join("auth.json");
        let command = build_command(
            Path::new("yt-dlp"),
            None,
            Path::new("output"),
            &options,
            &crate::network::ProxySettings::Auto,
            &auth_path,
        )
        .unwrap();
        let args: Vec<_> = command.0.get_args().collect();
        assert!(args.contains(&std::ffi::OsStr::new("b[height<=720][ext=mp4]")));
        assert_eq!(
            &args[args.len() - 2..],
            &["--", "https://example.com/media"]
        );
        request.exact_height = true;
        assert_eq!(validate(&request).unwrap().height, "[height=720]");
        request.quality = Some("best".into());
        assert!(validate(&request).is_err());
        request.exact_height = false;
        request.format = "MP3".into();
        assert!(validate(&request).is_err());
        request.quality = None;
        let audio = validate(&request).unwrap();
        assert_eq!(
            build_command(
                Path::new("yt-dlp"),
                None,
                Path::new("output"),
                &audio,
                &crate::network::ProxySettings::Auto,
                &auth_path,
            )
            .unwrap_err(),
            "ffmpeg_required"
        );
    }

    #[test]
    fn queued_commands_use_current_authentication_settings() {
        let dir = tempfile::tempdir().unwrap();
        let auth_path = dir.path().join("auth.json");
        let cookie_path = dir.path().join("fixture.txt");
        fs::write(
            &cookie_path,
            b"# Netscape HTTP Cookie File\n# Test fixture\n",
        )
        .unwrap();
        fs::write(
            &auth_path,
            serde_json::to_vec(&serde_json::json!({
                "mode": "file",
                "cookieFile": cookie_path,
            }))
            .unwrap(),
        )
        .unwrap();
        let options = validate(&DownloadRequest {
            id: "fixture".into(),
            url: "https://example.com/media".into(),
            quality: Some("best".into()),
            exact_height: false,
            format: "mp4".into(),
        })
        .unwrap();
        let command = || {
            build_command(
                Path::new("yt-dlp"),
                None,
                dir.path(),
                &options,
                &crate::network::ProxySettings::Auto,
                &auth_path,
            )
            .unwrap()
        };
        let (first, first_cookies) = command();
        assert!(first_cookies.is_some());
        assert!(first.get_args().any(|arg| arg == "--cookies"));

        fs::write(&auth_path, br#"{"mode":"off"}"#).unwrap();
        let (next, next_cookies) = command();
        assert!(next_cookies.is_none());
        assert!(!next.get_args().any(|arg| arg == "--cookies"));
    }

    #[cfg(unix)]
    #[test]
    fn preview_reads_json_and_upgrades_bilibili_cover() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().unwrap();
        let extractor = dir.path().join("fixture");
        fs::write(
            &extractor,
            r#"#!/bin/sh
printf '%s\n' '{"title":"标题 | 视频","thumbnail":"http://i0.hdslb.com/cover.jpg","duration":126.315}'
printf '%s\n' '[{"height":720,"vcodec":"h264"},{"height":1080,"vcodec":"av1"},{"height":1080,"vcodec":"h264"},{"height":2000,"vcodec":"none"}]'
"#,
        )
        .unwrap();
        fs::set_permissions(&extractor, fs::Permissions::from_mode(0o700)).unwrap();
        let url = media_url("https://www.bilibili.com/video/BV1o34y177CD/").unwrap();
        let preview = read_video_preview(
            &extractor,
            &url,
            &crate::network::ProxySettings::Auto,
            &Default::default(),
        )
        .unwrap();
        assert_eq!(preview.title.as_deref(), Some("标题 | 视频"));
        assert_eq!(
            preview.thumbnail.as_deref(),
            Some("https://i0.hdslb.com/cover.jpg")
        );
        assert_eq!(preview.duration, Some(126.315));
        assert_eq!(preview.heights, [1080, 720]);
    }

    #[cfg(unix)]
    #[test]
    fn cancelling_silent_process_leaves_other_tasks_pending() {
        let control = Mutex::new(TaskControl {
            pending: ["first".to_owned(), "next".to_owned()].into(),
            ..Default::default()
        });
        let dir = tempfile::tempdir().unwrap();
        let (ready, started) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            let worker = scope.spawn(|| {
                let mut command = Command::new("/bin/sh");
                command.args(["-c", "echo QT_PROGRESS:1%; sleep 5 & wait"]);
                run_process(command, dir.path(), "mp4", "first", &control, |_| {
                    let _ = ready.send(());
                })
            });
            started.recv_timeout(Duration::from_secs(2)).unwrap();
            let start = Instant::now();
            {
                let mut state = control.lock().unwrap();
                assert!(!state.cancel("unknown"));
                assert!(state.cancel("first"));
                assert!(!state.is_cancelled("next"));
                assert!(state.child.is_none());
            }
            assert_eq!(worker.join().unwrap(), Err("download_cancelled"));
            assert!(start.elapsed() < Duration::from_secs(3));
        });
    }

    #[cfg(unix)]
    #[test]
    fn runner_distinguishes_progress_from_confirmed_output() {
        let dir = tempfile::tempdir().unwrap();
        let destination = dir.path().canonicalize().unwrap();
        let file = destination.join("finished media.mp4");
        let marker = format!("QT_FILE:{}", serde_json::to_string(&file).unwrap());
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "printf '%s\\n' 'QT_PROGRESS:40%' 'QT_PROGRESS:20%' 'QT_PROGRESS:100%'; touch \"$1\"; printf '%s\\n' \"$2\" 'QT_HEIGHT:360'; exit 101", "fixture"])
            .arg(&file).arg(&marker);
        let mut progress = Vec::new();
        let control = Mutex::new(TaskControl {
            pending: ["fixture".to_owned()].into(),
            ..Default::default()
        });
        assert_eq!(
            run_process(command, &destination, "mp4", "fixture", &control, |value| {
                progress.push(value)
            }),
            Ok((file.clone(), Some(360)))
        );
        assert_eq!(progress, [40, 99]);
        assert!(!control.lock().unwrap().cancel("fixture"));

        let mut command = Command::new("/bin/sh");
        command
            .args(["-c", "printf '%s\\n' \"$1\" 'QT_HEIGHT:NA'", "fixture"])
            .arg(&marker);
        assert_eq!(
            run_process(
                command,
                &destination,
                "mp4",
                "fixture",
                &Mutex::default(),
                |_| {}
            ),
            Ok((file, None))
        );

        let mut command = Command::new("/bin/sh");
        command.args([
            "-c",
            "printf '%s\\n' 'ERROR: Requested format is not available' >&2; exit 1",
        ]);
        assert_eq!(
            run_process(
                command,
                &destination,
                "mp4",
                "fixture",
                &Mutex::default(),
                |_| {}
            ),
            Err("format_unavailable")
        );

        let mut command = Command::new("/bin/sh");
        command.args(["-c", "exit 0"]);
        assert_eq!(
            run_process(
                command,
                &destination,
                "mp4",
                "fixture",
                &Mutex::default(),
                |_| {}
            ),
            Err("download_failed")
        );
    }
}
