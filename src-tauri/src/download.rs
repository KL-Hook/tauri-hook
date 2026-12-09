//! Download orchestration patterned after Youwee: separate option validation,
//! process execution, and task-scoped progress reporting.
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs,
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use tauri::{Manager, WebviewWindow, ipc::Channel};

const PROGRESS_PREFIX: &str = "QT_PROGRESS:";
const HEIGHT_PREFIX: &str = "QT_HEIGHT:";
const FILE_PREFIX: &str = "QT_FILE:";
const MAX_TASKS: usize = 1_000;
static DOWNLOADING: AtomicBool = AtomicBool::new(false);

struct RunGuard;
impl RunGuard {
    fn acquire() -> Result<Self, &'static str> {
        DOWNLOADING
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .map(|_| Self)
            .map_err(|_| "download_busy")
    }
}
impl Drop for RunGuard {
    fn drop(&mut self) {
        DOWNLOADING.store(false, Ordering::Release);
    }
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
    proxy: &super::ProxySettings,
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
    state: tauri::State<'_, super::DesktopState>,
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
    proxy: &super::ProxySettings,
    auth: &super::download_auth::DownloadAuthSettings,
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
    let cookies = super::download_auth::apply_cookie_args(&mut cmd, auth, url)?;
    cmd.arg("--").arg(url.as_str());
    Ok((cmd, cookies))
}

#[derive(Clone, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub(crate) enum TaskEvent {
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
    mut progress: impl FnMut(u8),
) -> Result<(PathBuf, Option<u32>), &'static str> {
    // A separate file drains stderr without blocking stdout. Only read its tail for classification.
    let mut stderr = tempfile::tempfile().map_err(|_| "output_unavailable")?;
    cmd.stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(stderr.try_clone().map_err(|_| "output_unavailable")?);
    let mut child = cmd.spawn().map_err(|_| "yt_dlp_unavailable")?;
    let mut output = None;
    let mut height = None;
    let mut previous = 0;
    if let Some(stdout) = child.stdout.take() {
        let mut reader = BufReader::new(stdout);
        loop {
            let mut line = Vec::new();
            let read = reader.by_ref().take(16 * 1024).read_until(b'\n', &mut line);
            match read {
                Ok(0) => break,
                Err(_) => {
                    let _ = child.kill();
                    let _ = child.wait();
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
            if let Some(percent) = progress_percent(line) {
                let percent = percent.min(99);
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
    let status = child.wait().map_err(|_| "download_failed")?;
    if (status.success() || status.code() == Some(101))
        && let Some(path) = output
    {
        return Ok((path, height));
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
    state: tauri::State<'_, super::DesktopState>,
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
        .any(|task| task.id.is_empty() || task.id.len() > 128 || !ids.insert(&task.id))
    {
        return Err("invalid_request".into());
    }
    let destination = window
        .path()
        .download_dir()
        .map_err(|_| "output_unavailable")?
        .join("QT-Hook");
    let proxy = super::network::effective_proxy(
        state
            .settings
            .lock()
            .map_err(|_| "download_failed")?
            .proxy
            .clone(),
    );
    let auth = super::download_auth::load(window.app_handle())?;
    let guard = RunGuard::acquire()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = guard;
        fs::create_dir_all(&destination).map_err(|_| "output_unavailable")?;
        let destination = fs::canonicalize(destination).map_err(|_| "output_unavailable")?;
        let ytdlp = super::dependencies::download_ytdlp(&dependencies)?;
        let ffmpeg = super::dependencies::download_ffmpeg(&dependencies);
        let mut results = Vec::with_capacity(requests.len());
        for request in requests {
            let id = request.id.clone();
            let send = |event| {
                let _ = events.send(event);
            };
            send(TaskEvent::Running {
                id: id.clone(),
                percent: 0,
            });
            let result = validate(&request).and_then(|options| {
                let (cmd, _cookies) = build_command(
                    &ytdlp,
                    ffmpeg.as_deref(),
                    &destination,
                    &options,
                    &proxy,
                    &auth,
                )?;
                let result = run_process(cmd, &destination, &options.format, |percent| {
                    send(TaskEvent::Running {
                        id: id.clone(),
                        percent,
                    })
                });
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
            });
            let event = match result {
                Ok((path, height)) => TaskEvent::Completed { id, path, height },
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
        let command = build_command(
            Path::new("yt-dlp"),
            None,
            Path::new("output"),
            &options,
            &super::super::ProxySettings::Auto,
            &Default::default(),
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
                &super::super::ProxySettings::Auto,
                &Default::default(),
            )
            .unwrap_err(),
            "ffmpeg_required"
        );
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
            &super::super::ProxySettings::Auto,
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
    fn runner_distinguishes_progress_from_confirmed_output() {
        let dir = tempfile::tempdir().unwrap();
        let destination = dir.path().canonicalize().unwrap();
        let file = destination.join("finished media.mp4");
        let marker = format!("QT_FILE:{}", serde_json::to_string(&file).unwrap());
        let mut command = Command::new("/bin/sh");
        command.args(["-c", "printf '%s\\n' 'QT_PROGRESS:40%' 'QT_PROGRESS:20%' 'QT_PROGRESS:100%'; touch \"$1\"; printf '%s\\n' \"$2\" 'QT_HEIGHT:360'; exit 101", "fixture"])
            .arg(&file).arg(&marker);
        let mut progress = Vec::new();
        assert_eq!(
            run_process(command, &destination, "mp4", |value| progress.push(value)),
            Ok((file.clone(), Some(360)))
        );
        assert_eq!(progress, [40, 99]);

        let mut command = Command::new("/bin/sh");
        command
            .args(["-c", "printf '%s\\n' \"$1\" 'QT_HEIGHT:NA'", "fixture"])
            .arg(&marker);
        assert_eq!(
            run_process(command, &destination, "mp4", |_| {}),
            Ok((file, None))
        );

        let mut command = Command::new("/bin/sh");
        command.args([
            "-c",
            "printf '%s\\n' 'ERROR: Requested format is not available' >&2; exit 1",
        ]);
        assert_eq!(
            run_process(command, &destination, "mp4", |_| {}),
            Err("format_unavailable")
        );

        let mut command = Command::new("/bin/sh");
        command.args(["-c", "exit 0"]);
        assert_eq!(
            run_process(command, &destination, "mp4", |_| {}),
            Err("download_failed")
        );
    }
}
