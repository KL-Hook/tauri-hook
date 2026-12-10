use super::dependencies::{
    self, Dependency, DependencySourceStatus, InstallProgress, Mutation, SystemBinary,
};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{WebviewWindow, ipc::Channel};

const ACTIVE: &str = "ffmpeg-current";
const MAX_ARCHIVE: u64 = 350 * 1024 * 1024;
const MAX_PROGRAM: u64 = 256 * 1024 * 1024;
const FFMPEG: &str = if cfg!(windows) {
    "ffmpeg.exe"
} else {
    "ffmpeg"
};
const FFPROBE: &str = if cfg!(windows) {
    "ffprobe.exe"
} else {
    "ffprobe"
};

fn asset() -> Result<(&'static str, &'static str), String> {
    let (repo, name) = match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => (
            "FFmpeg-Builds/FFmpeg-Builds",
            "ffmpeg-master-latest-linux64-gpl.tar.xz",
        ),
        ("linux", "aarch64") => (
            "FFmpeg-Builds/FFmpeg-Builds",
            "ffmpeg-master-latest-linuxarm64-gpl.tar.xz",
        ),
        ("windows", "x86_64") => (
            "FFmpeg-Builds/FFmpeg-Builds",
            "ffmpeg-master-latest-win64-gpl.zip",
        ),
        ("macos", "x86_64") => ("vanloctech/ffmpeg-macos", "ffmpeg-macos-x64.tar.gz"),
        ("macos", "aarch64") => ("vanloctech/ffmpeg-macos", "ffmpeg-macos-arm64.tar.gz"),
        _ => return Err("FFmpeg download is unavailable for this platform".into()),
    };
    Ok((repo, name))
}

#[derive(Deserialize)]
struct Release {
    tag_name: String,
    assets: Vec<Asset>,
}

#[derive(Deserialize)]
struct Asset {
    id: u64,
    name: String,
    size: u64,
    digest: Option<String>,
}

fn error(err: impl std::fmt::Display) -> String {
    err.to_string()
}

fn valid_digest(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn valid_tag(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 96
        && !value.starts_with('.')
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
}

fn version_dir(dir: &Path, digest: &str) -> PathBuf {
    dir.join("ffmpeg").join(digest)
}

fn verified_version(dir: &Path) -> Option<String> {
    // Verify both executables before publishing this directory for future downloads.
    let version = dependencies::system_version(&dir.join(FFMPEG), Dependency::Ffmpeg)?;
    dependencies::probe_ffprobe(&dir.join(FFPROBE))?;
    Some(version)
}

pub(super) fn bundled_status() -> SystemBinary {
    if !cfg!(target_os = "linux")
        || !tauri::utils::platform::current_exe()
            .is_ok_and(|path| path == Path::new("/usr/bin/tauri-hook"))
    {
        return SystemBinary::Missing;
    }
    let dir = Path::new("/usr/lib/tauri-hook/ffmpeg");
    let path = dir.join(FFMPEG);
    if !path.is_file() {
        return SystemBinary::Missing;
    }
    match verified_version(dir) {
        Some(version) => SystemBinary::Ready { path, version },
        None => SystemBinary::Unavailable { path },
    }
}

pub(super) fn managed_status(dir: &Path) -> SystemBinary {
    let Ok(digest) = fs::read_to_string(dir.join(ACTIVE)) else {
        return SystemBinary::Missing;
    };
    if !valid_digest(&digest) {
        return SystemBinary::Missing;
    }
    let installed = version_dir(dir, &digest);
    let path = installed.join(FFMPEG);
    match verified_version(&installed) {
        Some(version) => SystemBinary::Ready { path, version },
        None => SystemBinary::Unavailable { path },
    }
}

fn write_program(input: impl Read, dir: &Path, name: &str, size: u64) -> io::Result<()> {
    if !(1..=MAX_PROGRAM).contains(&size) {
        return Err(io::Error::other("Invalid FFmpeg executable size"));
    }
    let mut file = File::create_new(dir.join(name))?;
    if io::copy(&mut input.take(size + 1), &mut file)? != size {
        return Err(io::Error::other("FFmpeg executable size mismatch"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(fs::Permissions::from_mode(0o700))?;
    }
    Ok(())
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
fn extract_tar(input: impl Read, dir: &Path) -> io::Result<()> {
    let mut archive = tar::Archive::new(input);
    for entry in archive.entries()? {
        let entry = entry?;
        if !entry.header().entry_type().is_file() {
            continue;
        }
        let name = match entry.path()?.file_name().and_then(|name| name.to_str()) {
            Some(FFMPEG) => FFMPEG,
            Some(FFPROBE) => FFPROBE,
            _ => continue,
        };
        let size = entry.size();
        write_program(entry, dir, name, size)?;
    }
    Ok(())
}

#[cfg(windows)]
fn extract_zip(input: File, dir: &Path) -> io::Result<()> {
    let mut archive = zip::ZipArchive::new(input)?;
    for index in 0..archive.len() {
        let entry = archive.by_index(index)?;
        if !entry.is_file() || entry.is_symlink() {
            continue;
        }
        let name = match entry.name().rsplit('/').next() {
            Some(FFMPEG) => FFMPEG,
            Some(FFPROBE) => FFPROBE,
            _ => continue,
        };
        let size = entry.size();
        write_program(entry, dir, name, size)?;
    }
    Ok(())
}

fn extract(input: File, dir: &Path) -> io::Result<()> {
    #[cfg(target_os = "linux")]
    return extract_tar(lzma_rust2::XzReader::new(input, false), dir);
    #[cfg(target_os = "macos")]
    return extract_tar(flate2::read::GzDecoder::new(input), dir);
    #[cfg(windows)]
    return extract_zip(input, dir);
    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
    {
        let _ = (input, dir);
        Err(io::Error::other("Unsupported FFmpeg archive"))
    }
}

fn publish(dir: &Path, digest: &str, archive: &tempfile::NamedTempFile) -> Result<(), String> {
    let destination = version_dir(dir, digest);
    let staging = tempfile::tempdir_in(dir.join("ffmpeg")).map_err(error)?;
    extract(File::open(archive.path()).map_err(error)?, staging.path()).map_err(error)?;
    verified_version(staging.path()).ok_or("FFmpeg or ffprobe failed its version check")?;
    // A previously installed digest can be reused. Keep active paths valid for running jobs.
    if destination.exists() {
        fs::remove_dir_all(&destination).map_err(error)?;
    }
    fs::rename(staging.path(), &destination).map_err(error)?;
    dependencies::install_source_file(dir, ACTIVE, digest)
}

fn request_error(stage: &str, err: &reqwest::Error) -> String {
    let reason = if let Some(status) = err.status() {
        format!("HTTP {status}")
    } else if err.is_timeout() {
        "timed out".into()
    } else if err.is_connect() {
        "connection failed".into()
    } else {
        "transfer interrupted".into()
    };
    format!("{stage}: {reason}")
}

async fn download_archive(
    request: reqwest::RequestBuilder,
    dir: &Path,
    expected_size: Option<u64>,
    digest: &str,
    progress: &Channel<InstallProgress>,
) -> Result<tempfile::NamedTempFile, String> {
    let _ = progress.send(InstallProgress::Downloading { percent: 0 });
    let mut response = request
        .timeout(Duration::from_secs(2 * 60 * 60))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|err| request_error("archive request", &err))?;
    if response.status() != reqwest::StatusCode::OK
        || response
            .headers()
            .get(reqwest::header::CONTENT_TYPE)
            .is_some_and(|value| {
                value.as_bytes().starts_with(b"application/json")
                    || value.as_bytes().starts_with(b"text/")
            })
    {
        return Err("unexpected archive response".into());
    }
    let size = expected_size.or(response.content_length());
    if size.is_some_and(|size| !(1..=MAX_ARCHIVE).contains(&size)) {
        return Err("Unexpected FFmpeg download size".into());
    }
    let mut archive = tempfile::NamedTempFile::new_in(dir).map_err(error)?;
    let mut received = 0;
    let mut percent = 0;
    let mut hash = Sha256::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| request_error("archive transfer", &err))?
    {
        received += chunk.len() as u64;
        if received > size.unwrap_or(MAX_ARCHIVE) {
            return Err("Unexpected FFmpeg download size".into());
        }
        archive.write_all(&chunk).map_err(error)?;
        hash.update(&chunk);
        let next = size.map_or(0, |size| (received * 100 / size) as u8);
        if next != percent {
            percent = next;
            let _ = progress.send(InstallProgress::Downloading { percent });
        }
    }
    archive.flush().map_err(error)?;
    let _ = progress.send(InstallProgress::Verifying);
    let actual: String = hash
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    if size.is_some_and(|size| received != size) || actual != digest {
        return Err("FFmpeg SHA-256 verification failed".into());
    }
    Ok(archive)
}

async fn download_with_fallback(
    api: reqwest::RequestBuilder,
    release: reqwest::RequestBuilder,
    dir: &Path,
    expected_size: Option<u64>,
    digest: &str,
    progress: &Channel<InstallProgress>,
) -> Result<tempfile::NamedTempFile, String> {
    match download_archive(api, dir, expected_size, digest, progress).await {
        Ok(archive) => Ok(archive),
        Err(api_error) => download_archive(release, dir, expected_size, digest, progress)
            .await
            .map_err(|release_error| {
                format!("GitHub API ({api_error}) · GitHub Releases ({release_error})")
            }),
    }
}

async fn release_metadata(
    client: &reqwest::Client,
    repo: &str,
    name: &str,
) -> Result<(String, Asset, String), String> {
    let response = client
        .get(format!(
            "https://api.github.com/repos/{repo}/releases/latest"
        ))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|err| request_error("GitHub release metadata", &err))?;
    let release: Release =
        serde_json::from_slice(&response.bytes().await.map_err(error)?).map_err(error)?;
    let tag = release.tag_name;
    if !valid_tag(&tag) {
        return Err("Invalid FFmpeg release tag".into());
    }
    let asset = release
        .assets
        .into_iter()
        .find(|asset| asset.name == name && (1..=MAX_ARCHIVE).contains(&asset.size))
        .ok_or("FFmpeg release asset not found")?;
    let digest = asset
        .digest
        .as_deref()
        .and_then(|value| value.strip_prefix("sha256:"))
        .filter(|value| valid_digest(value))
        .ok_or("FFmpeg release has no valid SHA-256 digest")?
        .to_ascii_lowercase();
    Ok((tag, asset, digest))
}

fn parse_checksum(text: &str, name: &str) -> Option<String> {
    text.lines().find_map(|line| {
        let mut fields = line.split_whitespace();
        let digest = fields.next()?;
        let file = fields.next()?.trim_start_matches('*');
        (file == name && valid_digest(digest)).then(|| digest.to_ascii_lowercase())
    })
}

async fn release_checksum(
    client: &reqwest::Client,
    releases: &str,
    checksum_file: &str,
    name: &str,
) -> Result<(String, String), String> {
    let latest = client
        .get(format!("{releases}/latest"))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|err| request_error("GitHub release page", &err))?;
    // Pin both requests to one release, even if latest changes during installation.
    let tag = latest
        .url()
        .as_str()
        .strip_prefix(&format!("{releases}/tag/"))
        .filter(|tag| valid_tag(tag))
        .ok_or("Invalid GitHub release page redirect")?
        .to_owned();
    let mut response = client
        .get(format!("{releases}/download/{tag}/{checksum_file}"))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|err| request_error("GitHub release checksums", &err))?;
    let mut bytes = Vec::new();
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|err| request_error("GitHub release checksums", &err))?
    {
        if bytes.len() + chunk.len() > 64 * 1024 {
            return Err("GitHub release checksum file is too large".into());
        }
        bytes.extend_from_slice(&chunk);
    }
    let text = std::str::from_utf8(&bytes).map_err(error)?;
    parse_checksum(text, name)
        .map(|digest| (tag, digest))
        .ok_or_else(|| "GitHub release has no checksum for this FFmpeg asset".into())
}

async fn install(
    dir: PathBuf,
    progress: Channel<InstallProgress>,
    proxy: crate::network::ProxySettings,
) -> Result<DependencySourceStatus, String> {
    let (repo, name) = asset()?;
    let builder = reqwest::Client::builder()
        .user_agent("QT-Hook")
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .read_timeout(Duration::from_secs(45))
        .timeout(Duration::from_secs(60));
    let client = super::network::apply_proxy(builder, proxy)
        .map_err(|_| "Invalid FFmpeg download proxy")?
        .build()
        .map_err(|_| "Could not configure FFmpeg download")?;
    let releases = format!("https://github.com/{repo}/releases");
    let metadata = release_metadata(&client, repo, name).await;
    let (tag, asset, digest) = match metadata {
        Ok((tag, asset, digest)) => (tag, Some(asset), digest),
        Err(metadata_error) => {
            let checksum_file = if repo == "vanloctech/ffmpeg-macos" {
                format!("{name}.sha256")
            } else {
                "checksums.sha256".to_owned()
            };
            let (tag, checksum) = release_checksum(&client, &releases, &checksum_file, name)
                .await
                .map_err(|checksum_error| format!("{metadata_error} · {checksum_error}"))?;
            (tag, None, checksum)
        }
    };
    let cached = version_dir(&dir, &digest);
    if tauri::async_runtime::spawn_blocking(move || verified_version(&cached).is_some())
        .await
        .map_err(error)?
    {
        dependencies::install_source_file(&dir, ACTIVE, &digest)?;
    } else {
        fs::create_dir_all(dir.join("ffmpeg")).map_err(error)?;
        let release = client.get(format!("{releases}/download/{tag}/{name}"));
        let download_dir = dir.join("ffmpeg");
        let archive = if let Some(asset) = asset {
            let api = client
                .get(format!(
                    "https://api.github.com/repos/{repo}/releases/assets/{}",
                    asset.id
                ))
                .header(reqwest::header::ACCEPT, "application/octet-stream");
            download_with_fallback(
                api,
                release,
                &download_dir,
                Some(asset.size),
                &digest,
                &progress,
            )
            .await?
        } else {
            download_archive(release, &download_dir, None, &digest, &progress)
                .await
                .map_err(|err| format!("GitHub Releases ({err})"))?
        };
        let _ = progress.send(InstallProgress::Extracting);
        let installed_dir = dir.clone();
        tauri::async_runtime::spawn_blocking(move || publish(&installed_dir, &digest, &archive))
            .await
            .map_err(error)??;
    }
    tauri::async_runtime::spawn_blocking(move || {
        dependencies::select_managed_ffmpeg(&dir)?;
        Ok(dependencies::source_status(&dir, Dependency::Ffmpeg))
    })
    .await
    .map_err(error)?
}

#[tauri::command]
pub(crate) async fn install_ffmpeg(
    window: WebviewWindow,
    state: tauri::State<'_, crate::desktop::DesktopState>,
    progress: Channel<InstallProgress>,
) -> Result<DependencySourceStatus, String> {
    let dir = dependencies::directory(&window)?;
    let _mutation = Mutation::start()?;
    let proxy = state.settings.lock().map_err(error)?.proxy.clone();
    install(dir, progress, proxy).await
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn accepts_only_the_expected_asset_checksum() {
        let hash = "A".repeat(64);
        let text = format!("{hash}  wrong.tar.xz\ninvalid  ffmpeg.tar.xz\n{hash} *ffmpeg.tar.xz\n");
        assert_eq!(
            parse_checksum(&text, "ffmpeg.tar.xz"),
            Some(hash.to_ascii_lowercase())
        );
        assert_eq!(parse_checksum(&text, "missing.tar.xz"), None);
    }

    #[test]
    fn checksum_fallback_resolves_and_pins_the_release_tag() {
        use std::io::{BufRead, BufReader};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}/releases", listener.local_addr().unwrap());
        let digest = "a".repeat(64);
        let checksum = format!("{digest}  ffmpeg.tar.xz\n");
        let server = std::thread::spawn(move || {
            for (route, response) in [
                ("/releases/latest", "HTTP/1.1 302 Found\r\nLocation: /releases/tag/v8.0\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_owned()),
                ("/releases/tag/v8.0", "HTTP/1.1 200 OK\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_owned()),
                ("/releases/download/v8.0/checksums.sha256", format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{checksum}", checksum.len())),
            ] {
                let (stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
                let mut connection = BufReader::new(stream);
                let mut line = String::new();
                connection.read_line(&mut line).unwrap();
                assert!(line.starts_with(&format!("GET {route} ")));
                loop {
                    line.clear();
                    if connection.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                }
                connection.get_mut().write_all(response.as_bytes()).unwrap();
            }
        });
        let release = tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder()
                .no_proxy()
                .timeout(Duration::from_secs(2))
                .build()
                .unwrap();
            release_checksum(&client, &base, "checksums.sha256", "ffmpeg.tar.xz")
                .await
                .unwrap()
        });
        assert_eq!(release, ("v8.0".to_owned(), digest));
        server.join().unwrap();
    }

    #[test]
    fn falls_back_when_asset_api_returns_metadata() {
        use std::io::{BufRead, BufReader};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let server = std::thread::spawn(move || {
            for (route, mime, body) in [
                ("/api", "application/json", "{}"),
                ("/release", "application/octet-stream", "archive"),
            ] {
                let (stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(2)))
                    .unwrap();
                let mut connection = BufReader::new(stream);
                let mut line = String::new();
                connection.read_line(&mut line).unwrap();
                assert!(line.starts_with(&format!("GET {route} ")));
                loop {
                    line.clear();
                    if connection.read_line(&mut line).unwrap() == 0 || line == "\r\n" {
                        break;
                    }
                }
                write!(connection.get_mut(), "HTTP/1.1 200 OK\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).unwrap();
            }
        });
        let dir = tempfile::tempdir().unwrap();
        let digest: String = Sha256::digest(b"archive")
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        let archive = tauri::async_runtime::block_on(async {
            let client = reqwest::Client::builder()
                .no_proxy()
                .read_timeout(Duration::from_secs(2))
                .build()
                .unwrap();
            download_with_fallback(
                client.get(format!("{base}/api")),
                client.get(format!("{base}/release")),
                dir.path(),
                Some(7),
                &digest,
                &Channel::new(|_| Ok(())),
            )
            .await
            .unwrap()
        });
        assert_eq!(fs::read(archive.path()).unwrap(), b"archive");
        server.join().unwrap();
    }

    #[test]
    fn staged_install_requires_both_tools_before_replacing_active_version() {
        // Small XZ archives with executable fixtures, produced by the test itself.
        fn fixture(root: &Path, with_probe: bool) -> tempfile::NamedTempFile {
            let mut tar = tar::Builder::new(Vec::new());
            for name in [FFMPEG, FFPROBE]
                .into_iter()
                .take(if with_probe { 2 } else { 1 })
            {
                let program = format!("#!/bin/sh\nprintf '%s\\n' '{name} version 8.0'\n");
                let mut header = tar::Header::new_gnu();
                header.set_mode(0o755);
                header.set_size(program.len() as u64);
                header.set_cksum();
                tar.append_data(
                    &mut header,
                    format!("release/bin/{name}"),
                    program.as_bytes(),
                )
                .unwrap();
            }
            let mut archive = tempfile::NamedTempFile::new_in(root).unwrap();
            let mut xz =
                lzma_rust2::XzWriter::new(archive.as_file_mut(), lzma_rust2::XzOptions::default())
                    .unwrap();
            xz.write_all(&tar.into_inner().unwrap()).unwrap();
            xz.finish().unwrap();
            archive
        }
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        fs::create_dir(dir.join("ffmpeg")).unwrap();
        let current = "a".repeat(64);
        publish(dir, &current, &fixture(dir, true)).unwrap();
        assert_eq!(
            dependencies::download_ffmpeg(dir),
            Some(version_dir(dir, &current).join(FFMPEG))
        );
        assert!(publish(dir, &"b".repeat(64), &fixture(dir, false)).is_err());
        assert_eq!(fs::read_to_string(dir.join(ACTIVE)).unwrap(), current);
    }
}
