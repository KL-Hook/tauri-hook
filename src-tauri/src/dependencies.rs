use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::process::{Command, Stdio};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tauri::{Manager, WebviewWindow, ipc::Channel as IpcChannel};

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub(crate) enum BundledYtdlpStatus {
    Missing,
    Unavailable,
    Ready { version: String },
}

const NAME: &str = if cfg!(windows) {
    "qt-hook-yt-dlp.exe"
} else {
    "qt-hook-yt-dlp"
};

fn bundled_path() -> Option<PathBuf> {
    Some(
        tauri::utils::platform::current_exe()
            .ok()?
            .with_file_name(NAME),
    )
}

fn probe(path: &Path) -> BundledYtdlpStatus {
    if !path.exists() {
        return BundledYtdlpStatus::Missing;
    }
    match system_version(path, Dependency::Ytdlp) {
        Some(version) => BundledYtdlpStatus::Ready { version },
        None => BundledYtdlpStatus::Unavailable,
    }
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Channel {
    Bundled,
    Stable,
}

#[derive(Serialize)]
pub(crate) struct YtdlpStatus {
    bundled: BundledYtdlpStatus,
    stable: BundledYtdlpStatus,
    selected: Channel,
}

fn channel(dir: &Path) -> Channel {
    if fs::read_to_string(dir.join("channel")).is_ok_and(|value| value == "stable") {
        Channel::Stable
    } else {
        Channel::Bundled
    }
}

fn preferred_channels(preferred: Channel) -> [Channel; 2] {
    match preferred {
        Channel::Bundled => [Channel::Bundled, Channel::Stable],
        Channel::Stable => [Channel::Stable, Channel::Bundled],
    }
}

fn status(dir: &Path) -> YtdlpStatus {
    let bundled = bundled_path().map_or(BundledYtdlpStatus::Unavailable, |path| probe(&path));
    let stable = probe(&dir.join(NAME));
    let selected = preferred_channels(channel(dir))
        .into_iter()
        .find(|candidate| {
            let status = match candidate {
                Channel::Bundled => &bundled,
                Channel::Stable => &stable,
            };
            matches!(status, BundledYtdlpStatus::Ready { .. })
        })
        .unwrap_or(Channel::Stable);
    YtdlpStatus {
        bundled,
        stable,
        selected,
    }
}

pub(crate) fn directory(window: &WebviewWindow) -> Result<PathBuf, String> {
    super::require_main(window)?;
    window
        .path()
        .app_local_data_dir()
        .map(|path| path.join("dependencies/yt-dlp"))
        .map_err(|error| error.to_string())
}

static MUTATING: AtomicBool = AtomicBool::new(false);
pub(super) struct Mutation;
impl Mutation {
    pub(super) fn start() -> Result<Self, String> {
        MUTATING
            .compare_exchange(false, true, Ordering::Acquire, Ordering::Relaxed)
            .map(|_| Self)
            .map_err(|_| "A dependency operation is already running".into())
    }
}
impl Drop for Mutation {
    fn drop(&mut self) {
        MUTATING.store(false, Ordering::Release);
    }
}

fn disk_error(error: impl std::fmt::Display) -> String {
    error.to_string()
}

fn save_channel(dir: &Path, selected: Channel) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(disk_error)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(disk_error)?;
    let value = match selected {
        Channel::Bundled => "bundled",
        Channel::Stable => "stable",
    };
    file.write_all(value.as_bytes()).map_err(disk_error)?;
    file.persist(dir.join("channel")).map_err(disk_error)?;
    Ok(())
}

fn asset_name() -> Result<&'static str, String> {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") if cfg!(target_env = "gnu") => Ok("yt-dlp_linux"),
        ("linux", "aarch64") if cfg!(target_env = "gnu") => Ok("yt-dlp_linux_aarch64"),
        ("windows", "x86_64") => Ok("yt-dlp.exe"),
        ("macos", "x86_64" | "aarch64") => Ok("yt-dlp_macos"),
        _ => Err("Stable yt-dlp is unavailable for this platform".into()),
    }
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}
#[derive(Deserialize)]
struct Asset {
    name: String,
    digest: Option<String>,
    size: u64,
}

#[derive(Serialize)]
#[serde(tag = "phase", rename_all = "snake_case")]
pub(crate) enum InstallProgress {
    Downloading { percent: u8 },
    DownloadingUnknown,
    Verifying,
    Extracting,
}

const MAX_SIZE: u64 = 100 * 1024 * 1024;
const RELEASES: &str = "https://github.com/yt-dlp/yt-dlp/releases";

struct StableRelease {
    tag: String,
    digest: String,
    size: Option<u64>,
}

fn valid_tag(tag: &str) -> bool {
    !tag.is_empty()
        && tag.len() <= 32
        && tag
            .split('.')
            .all(|part| !part.is_empty() && part.bytes().all(|byte| byte.is_ascii_digit()))
}

fn valid_digest(digest: &str) -> bool {
    digest.len() == 64 && digest.bytes().all(|byte| byte.is_ascii_hexdigit())
}

async fn release_request(
    request: reqwest::RequestBuilder,
    stage: &str,
) -> Result<reqwest::Response, String> {
    request
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|error| format!("{stage}: {}", error.without_url()))
}

async fn api_release(client: &reqwest::Client, name: &str) -> Result<StableRelease, String> {
    let metadata = release_request(
        client.get("https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest"),
        "GitHub release API",
    )
    .await?;
    let release: Release =
        serde_json::from_slice(&metadata.bytes().await.map_err(disk_error)?).map_err(disk_error)?;
    if !valid_tag(&release.tag_name) {
        return Err("Invalid yt-dlp release tag".into());
    }
    let asset = release
        .assets
        .iter()
        .find(|asset| asset.name == name && (1..=MAX_SIZE).contains(&asset.size))
        .ok_or("Missing yt-dlp release asset")?;
    let digest = asset
        .digest
        .as_deref()
        .and_then(|digest| digest.strip_prefix("sha256:"))
        .filter(|digest| valid_digest(digest))
        .ok_or("Missing valid SHA-256 digest")?;
    Ok(StableRelease {
        tag: release.tag_name,
        digest: digest.to_owned(),
        size: Some(asset.size),
    })
}

async fn page_release(client: &reqwest::Client, name: &str) -> Result<StableRelease, String> {
    let latest = release_request(
        client.get(format!("{RELEASES}/latest")),
        "GitHub release page",
    )
    .await?;
    // Pin both the checksum and the binary to the resolved tag in case latest changes.
    let tag = latest
        .url()
        .as_str()
        .strip_prefix(&format!("{RELEASES}/tag/"))
        .filter(|tag| valid_tag(tag))
        .ok_or("Invalid GitHub release page redirect")?
        .to_owned();
    let mut response = release_request(
        client.get(format!("{RELEASES}/download/{tag}/SHA2-256SUMS")),
        "GitHub release checksums",
    )
    .await?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("GitHub release checksums: {}", error.without_url()))?
    {
        if bytes.len() + chunk.len() > 64 * 1024 {
            return Err("GitHub release checksum file is too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = std::str::from_utf8(&bytes).map_err(disk_error)?;
    let digest = text
        .lines()
        .find_map(|line| {
            let mut fields = line.split_whitespace();
            let digest = fields.next()?;
            let file = fields.next()?;
            let file = file.strip_prefix('*').unwrap_or(file);
            (file == name && fields.next().is_none() && valid_digest(digest)).then_some(digest)
        })
        .ok_or("GitHub release has no valid checksum for this yt-dlp asset")?;
    Ok(StableRelease {
        tag,
        digest: digest.to_owned(),
        size: None,
    })
}

fn release_client(proxy: crate::network::ProxySettings) -> Result<reqwest::Client, String> {
    let builder = reqwest::Client::builder()
        .user_agent("QT-Hook")
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(180))
        .https_only(true);
    super::network::apply_proxy(builder, proxy)
        .map_err(|_| "Invalid yt-dlp download proxy")?
        .build()
        .map_err(disk_error)
}

async fn latest_release(client: &reqwest::Client, name: &str) -> Result<StableRelease, String> {
    match api_release(client, name).await {
        Ok(release) => Ok(release),
        Err(api_error) => page_release(client, name)
            .await
            .map_err(|page_error| format!("{api_error} · {page_error}")),
    }
}

async fn install(
    dir: PathBuf,
    progress: IpcChannel<InstallProgress>,
    proxy: crate::network::ProxySettings,
) -> Result<YtdlpStatus, String> {
    let name = asset_name()?;
    let client = release_client(proxy)?;
    let release = latest_release(&client, name).await?;
    let _ = progress.send(InstallProgress::DownloadingUnknown);
    let tag = release.tag;
    let mut response = release_request(
        client.get(format!("{RELEASES}/download/{tag}/{name}")),
        "GitHub yt-dlp download",
    )
    .await?;
    let expected_size = release.size.or(response.content_length());
    if expected_size.is_some_and(|size| !(1..=MAX_SIZE).contains(&size)) {
        return Err("Unexpected yt-dlp download size".into());
    }
    let mut data = Vec::with_capacity(expected_size.unwrap_or_default() as usize);
    let mut hash = Sha256::new();
    let mut percent = 0;
    if expected_size.is_some() {
        let _ = progress.send(InstallProgress::Downloading { percent });
    }
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|error| format!("GitHub yt-dlp download: {}", error.without_url()))?
    {
        if (data.len() + chunk.len()) as u64 > expected_size.unwrap_or(MAX_SIZE) {
            return Err("Unexpected yt-dlp download size".into());
        }
        hash.update(&chunk);
        data.extend_from_slice(&chunk);
        if let Some(size) = expected_size {
            let next = (data.len() as u64 * 100 / size) as u8;
            if next != percent {
                percent = next;
                let _ = progress.send(InstallProgress::Downloading { percent });
            }
        }
    }
    let _ = progress.send(InstallProgress::Verifying);
    let actual: String = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if expected_size.is_some_and(|size| data.len() as u64 != size) {
        return Err("Unexpected yt-dlp download size".into());
    }
    if !actual.eq_ignore_ascii_case(&release.digest) {
        return Err("yt-dlp SHA-256 verification failed".into());
    }
    tauri::async_runtime::spawn_blocking(move || commit_stable(&dir, &data, &tag))
        .await
        .map_err(disk_error)?
}

fn commit_stable(dir: &Path, data: &[u8], tag: &str) -> Result<YtdlpStatus, String> {
    fs::create_dir_all(dir).map_err(disk_error)?;
    let mut file = tempfile::Builder::new()
        .suffix(if cfg!(windows) { ".exe" } else { "" })
        .tempfile_in(dir)
        .map_err(disk_error)?;
    file.write_all(data).map_err(disk_error)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.as_file()
            .set_permissions(fs::Permissions::from_mode(0o700))
            .map_err(disk_error)?;
    }
    // Close the writable handle before starting the executable.
    let path = file.into_temp_path();
    if !matches!(probe(&path), BundledYtdlpStatus::Ready { version } if version == tag) {
        return Err("Downloaded yt-dlp failed its version check".into());
    }
    path.persist(dir.join(NAME)).map_err(disk_error)?;
    save_channel(dir, Channel::Stable)?;
    Ok(status(dir))
}

#[tauri::command]
pub(crate) async fn get_ytdlp_status(window: WebviewWindow) -> Result<YtdlpStatus, String> {
    let dir = directory(&window)?;
    tauri::async_runtime::spawn_blocking(move || status(&dir))
        .await
        .map_err(disk_error)
}

#[tauri::command]
pub(crate) async fn check_ytdlp_stable_update(
    window: WebviewWindow,
    state: tauri::State<'_, crate::desktop::DesktopState>,
) -> Result<String, String> {
    super::require_main(&window)?;
    let proxy = state.settings.lock().map_err(disk_error)?.proxy.clone();
    let name = asset_name()?;
    let client = release_client(proxy)?;
    Ok(latest_release(&client, name).await?.tag)
}

#[tauri::command]
pub(crate) async fn install_ytdlp_stable(
    window: WebviewWindow,
    state: tauri::State<'_, crate::desktop::DesktopState>,
    progress: IpcChannel<InstallProgress>,
) -> Result<YtdlpStatus, String> {
    let dir = directory(&window)?;
    let _mutation = Mutation::start()?;
    let proxy = state.settings.lock().map_err(disk_error)?.proxy.clone();
    install(dir, progress, proxy).await
}

#[tauri::command]
pub(crate) async fn set_ytdlp_channel(
    window: WebviewWindow,
    selected: Channel,
) -> Result<YtdlpStatus, String> {
    let dir = directory(&window)?;
    let mutation = Mutation::start()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _mutation = mutation;
        let mut snapshot = status(&dir);
        let candidate = match selected {
            Channel::Bundled => &snapshot.bundled,
            Channel::Stable => &snapshot.stable,
        };
        if !matches!(candidate, BundledYtdlpStatus::Ready { .. }) {
            return Err("The selected yt-dlp channel is unavailable".into());
        }
        save_channel(&dir, selected)?;
        snapshot.selected = selected;
        Ok(snapshot)
    })
    .await
    .map_err(disk_error)?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[ignore = "downloads the official yt-dlp release from GitHub"]
    fn live_install_probe() {
        let dir = tempfile::tempdir().unwrap();
        let progress = IpcChannel::new(|_| Ok(()));
        let status = tauri::async_runtime::block_on(install(
            dir.path().to_owned(),
            progress,
            crate::network::ProxySettings::Auto,
        ))
        .unwrap();
        assert!(matches!(status.stable, BundledYtdlpStatus::Ready { .. }));
    }

    #[test]
    fn channel_defaults_to_bundled_and_persists_changes() {
        let dir = tempfile::tempdir().unwrap();
        assert!(matches!(channel(dir.path()), Channel::Bundled));
        save_channel(dir.path(), Channel::Stable).unwrap();
        assert!(matches!(channel(dir.path()), Channel::Stable));
        save_channel(dir.path(), Channel::Bundled).unwrap();
        assert!(matches!(channel(dir.path()), Channel::Bundled));
    }

    #[cfg(unix)]
    #[test]
    fn probes_system_versions_and_rejects_unusable_output() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let executable = dir.path().join("dependency");
        for (dependency, stdout, expected) in [
            (Dependency::Ytdlp, "2026.12.06", Some("2026.12.06")),
            (
                Dependency::Ffmpeg,
                "ffmpeg version 8.0 Copyright",
                Some("8.0"),
            ),
            (Dependency::Ffmpeg, "unexpected output", None),
        ] {
            fs::write(
                &executable,
                format!("#!/bin/sh\nprintf '%s\\n' '{stdout}'\n"),
            )
            .unwrap();
            fs::set_permissions(&executable, fs::Permissions::from_mode(0o700)).unwrap();
            assert_eq!(system_version(&executable, dependency).as_deref(), expected);
        }
    }

    #[cfg(unix)]
    #[test]
    fn ytdlp_falls_back_when_preferred_binary_cannot_run() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let broken = dir.path().join("broken");
        fs::write(&broken, b"unusable").unwrap();
        let ready = dir.path().join("ready");
        fs::write(&ready, b"#!/bin/sh\nprintf '2026.12.06\\n'\n").unwrap();
        fs::set_permissions(&ready, fs::Permissions::from_mode(0o700)).unwrap();

        assert_eq!(
            resolve_ytdlp(Channel::Stable, Some(ready.clone()), broken.clone()),
            Some(ready.clone())
        );
        assert_eq!(
            resolve_ytdlp(Channel::Bundled, Some(broken), ready.clone()),
            Some(ready)
        );
    }

    #[test]
    fn invalid_stable_binary_does_not_replace_existing_binary() {
        let dir = tempfile::tempdir().unwrap();
        let destination = dir.path().join(NAME);
        fs::write(&destination, b"previous").unwrap();
        assert!(commit_stable(dir.path(), b"invalid", "2026.12.06").is_err());
        assert_eq!(fs::read(destination).unwrap(), b"previous");
        assert!(matches!(channel(dir.path()), Channel::Bundled));
    }
}

#[derive(Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Dependency {
    Ytdlp,
    Ffmpeg,
}

impl Dependency {
    pub(super) fn program(self) -> &'static str {
        match (self, cfg!(windows)) {
            (Self::Ytdlp, false) => "yt-dlp",
            (Self::Ytdlp, true) => "yt-dlp.exe",
            (Self::Ffmpeg, false) => "ffmpeg",
            (Self::Ffmpeg, true) => "ffmpeg.exe",
        }
    }

    fn source_file(self) -> &'static str {
        match self {
            Self::Ytdlp => "yt-dlp-source",
            Self::Ffmpeg => "ffmpeg-source",
        }
    }
}

#[derive(Clone, Copy, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Source {
    Managed,
    Bundled,
    System,
}

#[derive(Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub(super) enum SystemBinary {
    Missing,
    Unavailable { path: PathBuf },
    Ready { path: PathBuf, version: String },
}

#[derive(Serialize)]
pub(crate) struct DependencySourceStatus {
    source: Source,
    system: SystemBinary,
    #[serde(skip_serializing_if = "Option::is_none")]
    managed: Option<SystemBinary>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bundled: Option<SystemBinary>,
}

pub(super) fn probe_output_line(
    path: &Path,
    args: impl IntoIterator<Item = impl AsRef<std::ffi::OsStr>>,
) -> Option<String> {
    use std::io::{Read, Seek};
    use std::time::Instant;

    let mut output = tempfile::tempfile().ok()?;
    let mut command = Command::new(path);
    command.stdin(Stdio::null()).stderr(Stdio::null());
    command.stdout(output.try_clone().ok()?);
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    let mut child = command.spawn().ok()?;
    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => return None,
            Ok(None) if start.elapsed() < Duration::from_secs(3) => {
                std::thread::sleep(Duration::from_millis(25));
            }
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    output.rewind().ok()?;
    let mut bytes = Vec::new();
    output.take(4096).read_to_end(&mut bytes).ok()?;
    Some(
        String::from_utf8_lossy(&bytes)
            .lines()
            .next()?
            .trim()
            .to_owned(),
    )
}

pub(super) fn probe_ffprobe(path: &Path) -> Option<()> {
    probe_output_line(path, ["-version"])?
        .starts_with("ffprobe version ")
        .then_some(())
}

pub(super) fn system_version(path: &Path, dependency: Dependency) -> Option<String> {
    let output = match dependency {
        Dependency::Ytdlp => probe_output_line(path, ["--ignore-config", "--version"]),
        Dependency::Ffmpeg => probe_output_line(path, ["-version"]),
    }?;
    let first = output.as_str();
    let version = match dependency {
        Dependency::Ytdlp if first.as_bytes().first()?.is_ascii_digit() => first,
        Dependency::Ytdlp => return None,
        Dependency::Ffmpeg => first
            .strip_prefix("ffmpeg version ")?
            .split_whitespace()
            .next()?,
    };
    (!version.is_empty() && version.len() <= 128 && !version.contains(char::is_whitespace))
        .then(|| version.to_owned())
}

fn resolve_system(dependency: Dependency) -> SystemBinary {
    let mut dirs: Vec<_> = std::env::var_os("PATH")
        .map(|path| std::env::split_paths(&path).collect())
        .unwrap_or_default();
    #[cfg(unix)]
    dirs.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/bin",
            "/opt/local/bin",
        ]
        .map(PathBuf::from),
    );
    #[cfg(windows)]
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(PathBuf::from(local).join("Microsoft/WinGet/Links"));
    }
    // Ignore relative PATH entries and probe each absolute candidate only once.
    let mut seen = std::collections::HashSet::new();
    let mut first_failure = None;
    for dir in dirs.into_iter().filter(|dir| dir.is_absolute()) {
        let path = dir.join(dependency.program());
        if !path.is_file() || !seen.insert(path.clone()) {
            continue;
        }
        if let Some(version) = system_version(&path, dependency) {
            return SystemBinary::Ready { path, version };
        }
        first_failure.get_or_insert(path);
    }
    first_failure.map_or(SystemBinary::Missing, |path| SystemBinary::Unavailable {
        path,
    })
}

fn source_choice(dir: &Path, dependency: Dependency) -> Source {
    match fs::read_to_string(dir.join(dependency.source_file())).as_deref() {
        Ok("system") => Source::System,
        Ok("managed") => Source::Managed,
        Ok("bundled") if dependency == Dependency::Ffmpeg => Source::Bundled,
        _ if dependency == Dependency::Ffmpeg => Source::Bundled,
        _ => Source::Managed,
    }
}

pub(super) fn source_status(dir: &Path, dependency: Dependency) -> DependencySourceStatus {
    let mut source = source_choice(dir, dependency);
    let system = resolve_system(dependency);
    let (managed, bundled) = if dependency == Dependency::Ffmpeg {
        let managed = super::ffmpeg::managed_status(dir);
        let bundled = super::ffmpeg::bundled_status();
        source = effective_ffmpeg_source(source, &managed, &bundled, &system);
        (Some(managed), Some(bundled))
    } else {
        (None, None)
    };
    DependencySourceStatus {
        source,
        system,
        managed,
        bundled,
    }
}

fn effective_ffmpeg_source(
    preferred: Source,
    managed: &SystemBinary,
    bundled: &SystemBinary,
    system: &SystemBinary,
) -> Source {
    let ready = |binary: &SystemBinary| matches!(binary, SystemBinary::Ready { .. });
    ffmpeg_sources(preferred)
        .iter()
        .copied()
        .find(|source| match source {
            Source::Managed => ready(managed),
            Source::Bundled => ready(bundled),
            Source::System => preferred == Source::System || ready(system),
        })
        .unwrap_or(Source::Managed)
}

fn ffmpeg_sources(preferred: Source) -> &'static [Source] {
    match preferred {
        Source::Managed => &[Source::Managed, Source::Bundled, Source::System],
        Source::Bundled => &[Source::Bundled, Source::Managed, Source::System],
        Source::System => &[Source::System],
    }
}

pub(super) fn select_managed_ffmpeg(dir: &Path) -> Result<(), String> {
    install_source_file(dir, Dependency::Ffmpeg.source_file(), "managed")
}

pub(super) fn install_source_file(dir: &Path, name: &str, value: &str) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(disk_error)?;
    let mut file = tempfile::NamedTempFile::new_in(dir).map_err(disk_error)?;
    file.write_all(value.as_bytes()).map_err(disk_error)?;
    file.persist(dir.join(name)).map_err(disk_error)?;
    Ok(())
}

#[tauri::command]
pub(crate) async fn get_dependency_source(
    window: WebviewWindow,
    dependency: Dependency,
) -> Result<DependencySourceStatus, String> {
    let dir = directory(&window)?;
    tauri::async_runtime::spawn_blocking(move || source_status(&dir, dependency))
        .await
        .map_err(disk_error)
}

#[tauri::command]
pub(crate) async fn set_dependency_source(
    window: WebviewWindow,
    dependency: Dependency,
    source: Source,
) -> Result<DependencySourceStatus, String> {
    let dir = directory(&window)?;
    let mutation = Mutation::start()?;
    tauri::async_runtime::spawn_blocking(move || {
        let _mutation = mutation;
        let mut status = source_status(&dir, dependency);
        if source == Source::System && !matches!(&status.system, SystemBinary::Ready { .. }) {
            return Err("The system executable is unavailable".into());
        }
        if source == Source::Bundled && !matches!(&status.bundled, Some(SystemBinary::Ready { .. }))
        {
            return Err("The bundled FFmpeg is unavailable".into());
        }
        let value = match source {
            Source::Bundled => "bundled",
            Source::Managed => "managed",
            Source::System => "system",
        };
        install_source_file(&dir, dependency.source_file(), value)?;
        status.source = source;
        Ok(status)
    })
    .await
    .map_err(disk_error)?
}

pub(crate) fn download_ytdlp(dir: &Path) -> Result<PathBuf, &'static str> {
    if fs::read_to_string(dir.join(Dependency::Ytdlp.source_file()))
        .is_ok_and(|value| value == "system")
    {
        return system_path(Dependency::Ytdlp).ok_or("yt_dlp_unavailable");
    }
    resolve_ytdlp(channel(dir), bundled_path(), dir.join(NAME)).ok_or("yt_dlp_unavailable")
}

fn resolve_ytdlp(preferred: Channel, bundled: Option<PathBuf>, stable: PathBuf) -> Option<PathBuf> {
    preferred_channels(preferred)
        .into_iter()
        .filter_map(|candidate| match candidate {
            Channel::Bundled => bundled.as_deref(),
            Channel::Stable => Some(stable.as_path()),
        })
        .find(|path| matches!(probe(path), BundledYtdlpStatus::Ready { .. }))
        .map(Path::to_path_buf)
}

fn system_path(dependency: Dependency) -> Option<PathBuf> {
    match resolve_system(dependency) {
        SystemBinary::Ready { path, .. } => Some(path),
        _ => None,
    }
}

pub(crate) fn download_ffmpeg(dir: &Path) -> Option<PathBuf> {
    ffmpeg_sources(source_choice(dir, Dependency::Ffmpeg))
        .iter()
        .find_map(|source| {
            let status = match source {
                Source::Managed => super::ffmpeg::managed_status(dir),
                Source::Bundled => super::ffmpeg::bundled_status(),
                Source::System => resolve_system(Dependency::Ffmpeg),
            };
            match status {
                SystemBinary::Ready { path, .. } => Some(path),
                _ => None,
            }
        })
}
