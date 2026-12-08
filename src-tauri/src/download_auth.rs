//! Explicit yt-dlp authentication preferences shared by preview and download.
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
};
use tauri::{AppHandle, Manager, Url, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tempfile::NamedTempFile;

const SETTINGS_FILE: &str = "download-auth.json";
const MAX_RULES: usize = 100;
const MAX_RULE_LENGTH: usize = 512;
const MAX_FILE_SIZE: u64 = 16 * 1024 * 1024;

// The frontend may save the currently configured path or one returned by the native picker.
static PICKED_COOKIE_FILE: Mutex<Option<PathBuf>> = Mutex::new(None);

#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum CookieMode {
    #[default]
    Off,
    Browser,
    File,
}

#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Browser {
    Brave,
    Chrome,
    Chromium,
    Edge,
    Firefox,
    Opera,
    Safari,
    Vivaldi,
    Whale,
}

impl Browser {
    fn as_str(self) -> &'static str {
        match self {
            Self::Brave => "brave",
            Self::Chrome => "chrome",
            Self::Chromium => "chromium",
            Self::Edge => "edge",
            Self::Firefox => "firefox",
            Self::Opera => "opera",
            Self::Safari => "safari",
            Self::Vivaldi => "vivaldi",
            Self::Whale => "whale",
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub(crate) struct DownloadAuthSettings {
    mode: CookieMode,
    browser: Option<Browser>,
    profile: Option<String>,
    cookie_file: Option<PathBuf>,
    skip_sites: Vec<String>,
}

impl DownloadAuthSettings {
    fn validate(mut self) -> Result<Self, &'static str> {
        match self.mode {
            CookieMode::Off => {
                self.browser = None;
                self.profile = None;
                self.cookie_file = None;
            }
            CookieMode::Browser => {
                let browser = self.browser.ok_or("download_auth_browser_required")?;
                self.profile = self
                    .profile
                    .as_deref()
                    .map(str::trim)
                    .filter(|profile| !profile.is_empty() && browser != Browser::Safari)
                    .map(validate_profile)
                    .transpose()?;
                self.cookie_file = None;
            }
            CookieMode::File => {
                let path = self
                    .cookie_file
                    .as_ref()
                    .ok_or("download_auth_file_required")?;
                if !path.is_absolute() {
                    return Err("download_auth_invalid_file");
                }
                self.browser = None;
                self.profile = None;
            }
        }

        if self.skip_sites.len() > MAX_RULES {
            return Err("download_auth_too_many_sites");
        }
        let mut canonical_rules = Vec::with_capacity(self.skip_sites.len());
        for rule in &self.skip_sites {
            let rule = SiteRule::parse(rule)?;
            let pattern = format!("{}{}", rule.host, rule.path);
            if !canonical_rules.contains(&pattern) {
                canonical_rules.push(pattern);
            }
        }
        self.skip_sites = canonical_rules;
        Ok(self)
    }
}

fn validate_profile(profile: &str) -> Result<String, &'static str> {
    // A profile name must not become a filesystem path or another yt-dlp selector.
    if profile.len() > 128
        || matches!(profile, "." | "..")
        || !profile.chars().all(|character| {
            character.is_alphanumeric() || matches!(character, ' ' | '-' | '_' | '.')
        })
    {
        return Err("download_auth_invalid_profile");
    }
    Ok(profile.to_owned())
}

struct SiteRule {
    host: String,
    path: String,
    domain: bool,
}

impl SiteRule {
    fn parse(value: &str) -> Result<Self, &'static str> {
        const INVALID: &str = "download_auth_invalid_site";
        let value = value.trim();
        if value.is_empty()
            || value.len() > MAX_RULE_LENGTH
            || value.contains(['@', '?', '#', '\\', '*'])
            || value.chars().any(char::is_whitespace)
            || value.chars().any(char::is_control)
        {
            return Err(INVALID);
        }
        let (raw_host, raw_path) = value.split_once('/').unwrap_or((value, ""));
        if raw_host.is_empty()
            || raw_host.contains('%')
            || (raw_host.contains(':') && !raw_host.ends_with(']'))
        {
            return Err(INVALID);
        }
        let url = Url::parse(&format!("https://{value}")).map_err(|_| INVALID)?;
        let host = url.host_str().ok_or(INVALID)?.trim_end_matches('.');
        let domain = url.domain().is_some();
        if domain
            && (host.len() > 253
                || host.split('.').any(|label| {
                    label.is_empty()
                        || label.len() > 63
                        || label.starts_with('-')
                        || label.ends_with('-')
                        || !label
                            .bytes()
                            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-')
                }))
        {
            return Err(INVALID);
        }
        // A URL parser removes dot segments, including their percent-encoded spellings.
        // Reject those inputs so a path rule cannot silently broaden into a domain rule.
        if raw_path.split('/').any(|segment| {
            let decoded = segment.to_ascii_lowercase().replace("%2e", ".");
            matches!(decoded.as_str(), "." | "..")
        }) {
            return Err(INVALID);
        }
        let path = if url.path() == "/" {
            String::new()
        } else {
            normalize_path(url.path())
        };
        if host.len() + path.len() > MAX_RULE_LENGTH {
            return Err(INVALID);
        }
        Ok(Self {
            host: host.to_owned(),
            path,
            domain,
        })
    }

    fn matches(&self, url: &Url) -> bool {
        let Some(host) = url.host_str().map(|host| host.trim_end_matches('.')) else {
            return false;
        };
        let host_matches = host == self.host
            || (self.domain
                && host
                    .strip_suffix(self.host.as_str())
                    .is_some_and(|suffix| suffix.ends_with('.')));
        if !host_matches || self.path.is_empty() {
            return host_matches;
        }
        normalize_path(url.path())
            .strip_prefix(&self.path)
            .is_some_and(|suffix| {
                suffix.is_empty() || self.path.ends_with('/') || suffix.starts_with('/')
            })
    }
}

fn normalize_path(path: &str) -> String {
    // URL paths are ASCII. Decode unreserved characters while preserving escaped separators.
    let mut normalized = String::with_capacity(path.len());
    let mut remaining = path.as_bytes();
    while let Some((&byte, rest)) = remaining.split_first() {
        remaining = rest;
        if let (b'%', [high, low, tail @ ..]) = (byte, rest)
            && let (Some(high_digit), Some(low_digit)) = (
                char::from(*high).to_digit(16),
                char::from(*low).to_digit(16),
            )
        {
            let decoded = (high_digit * 16 + low_digit) as u8;
            if decoded.is_ascii_alphanumeric() || matches!(decoded, b'-' | b'.' | b'_' | b'~') {
                normalized.push(char::from(decoded));
            } else {
                normalized.push('%');
                normalized.push(char::from(high.to_ascii_uppercase()));
                normalized.push(char::from(low.to_ascii_uppercase()));
            }
            remaining = tail;
        } else {
            normalized.push(char::from(byte));
        }
    }
    normalized
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, &'static str> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join(SETTINGS_FILE))
        .map_err(|_| "download_auth_storage")
}

fn read_settings(path: &Path) -> Result<DownloadAuthSettings, &'static str> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(DownloadAuthSettings::default());
        }
        Err(_) => return Err("download_auth_storage"),
    };
    let settings: DownloadAuthSettings =
        serde_json::from_reader(file.take(1024 * 1024)).map_err(|_| "download_auth_storage")?;
    settings.validate()
}

pub(crate) fn load(app: &AppHandle) -> Result<DownloadAuthSettings, &'static str> {
    read_settings(&settings_path(app)?)
}

fn check_main_window(window: &WebviewWindow) -> Result<(), &'static str> {
    if window.label() != "main" {
        return Err("download_auth_unavailable");
    }
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DetectedBrowser {
    browser: Browser,
    profiles: Vec<BrowserProfile>,
}

#[derive(Serialize)]
struct BrowserProfile {
    value: String,
    label: String,
}

fn browser_profiles(browser: Browser, root: &Path) -> Vec<BrowserProfile> {
    let mut profiles = Vec::new();
    let mut add = |value: &str, label: &str| {
        if !value.is_empty() && validate_profile(value).is_ok() {
            profiles.push(BrowserProfile {
                value: value.into(),
                label: label.into(),
            });
        }
    };
    if browser == Browser::Firefox {
        if let Ok(file) = File::open(root.join("profiles.ini")) {
            let mut text = String::new();
            if file.take(256 * 1024).read_to_string(&mut text).is_ok() {
                for section in text
                    .split('[')
                    .filter(|section| section.starts_with("Profile"))
                {
                    let lines = || section.lines().map(str::trim);
                    if let Some(path) = lines().find_map(|line| line.strip_prefix("Path="))
                        && let Some(folder) =
                            Path::new(path).file_name().and_then(|name| name.to_str())
                    {
                        let label = lines()
                            .find_map(|line| line.strip_prefix("Name="))
                            .unwrap_or(folder);
                        add(folder, label);
                    }
                }
            }
        }
    } else if browser != Browser::Safari
        && let Ok(entries) = fs::read_dir(root)
    {
        for entry in entries.flatten().take(512) {
            if let Some(folder) = entry.file_name().to_str()
                && let Ok(file) = File::open(entry.path().join("Preferences"))
            {
                let prefs: serde_json::Value =
                    serde_json::from_reader(file.take(4 * 1024 * 1024)).unwrap_or_default();
                add(
                    folder,
                    prefs["profile"]["name"]
                        .as_str()
                        .filter(|name| !name.is_empty())
                        .unwrap_or(folder),
                );
            }
        }
    }
    profiles
        .sort_by(|a, b| (a.value != "Default", &a.value).cmp(&(b.value != "Default", &b.value)));
    profiles.dedup_by(|a, b| a.value == b.value);
    profiles
}

fn detect_browsers() -> Vec<DetectedBrowser> {
    use Browser::*;
    let env_path = |key| {
        std::env::var_os(key)
            .map(PathBuf::from)
            .filter(|path| path.is_absolute())
    };
    if cfg!(target_os = "linux") {
        let Some(home) = env_path("HOME") else {
            return Vec::new();
        };
        let config = env_path("XDG_CONFIG_HOME").unwrap_or_else(|| home.join(".config"));
        let path = std::env::var_os("PATH").unwrap_or_default();
        return [
            (
                Brave,
                config.join("BraveSoftware/Brave-Browser"),
                &["brave-browser", "brave"][..],
            ),
            (
                Chrome,
                config.join("google-chrome"),
                &["google-chrome", "google-chrome-stable"],
            ),
            (
                Chromium,
                config.join("chromium"),
                &["chromium", "chromium-browser"],
            ),
            (
                Edge,
                config.join("microsoft-edge"),
                &["microsoft-edge", "microsoft-edge-stable"],
            ),
            (Firefox, home.join(".mozilla/firefox"), &["firefox"]),
            (Opera, config.join("opera"), &["opera"]),
            (
                Vivaldi,
                config.join("vivaldi"),
                &["vivaldi", "vivaldi-stable"],
            ),
            (Whale, config.join("naver-whale"), &["naver-whale"]),
        ]
        .into_iter()
        .filter_map(|(browser, root, commands)| {
            let profiles = browser_profiles(browser, &root);
            let installed = std::env::split_paths(&path)
                .filter(|dir| dir.is_absolute())
                .any(|dir| commands.iter().any(|name| dir.join(name).is_file()));
            (installed || !profiles.is_empty()).then_some(DetectedBrowser { browser, profiles })
        })
        .collect();
    }
    let rows = if cfg!(target_os = "macos") {
        let Some(home) = env_path("HOME") else {
            return Vec::new();
        };
        let support = home.join("Library/Application Support");
        [
            (Brave, "BraveSoftware/Brave-Browser", "Brave Browser"),
            (Chrome, "Google/Chrome", "Google Chrome"),
            (Chromium, "Chromium", "Chromium"),
            (Edge, "Microsoft Edge", "Microsoft Edge"),
            (Firefox, "Firefox", "Firefox"),
            (Opera, "com.operasoftware.Opera", "Opera"),
            (Safari, "Safari", "Safari"),
            (Vivaldi, "Vivaldi", "Vivaldi"),
            (Whale, "Naver/Whale", "Whale"),
        ]
        .into_iter()
        .map(|(browser, root, app)| {
            let bundle = format!("{app}.app");
            let installed = [
                PathBuf::from("/Applications"),
                home.join("Applications"),
                PathBuf::from("/System/Applications"),
            ]
            .iter()
            .any(|dir| dir.join(&bundle).is_dir());
            (browser, support.join(root), installed)
        })
        .collect::<Vec<_>>()
    } else if cfg!(windows) {
        let (Some(local), Some(roaming)) = (env_path("LOCALAPPDATA"), env_path("APPDATA")) else {
            return Vec::new();
        };
        [
            (
                Brave,
                "BraveSoftware/Brave-Browser/User Data",
                "BraveSoftware/Brave-Browser/Application/brave.exe",
            ),
            (
                Chrome,
                "Google/Chrome/User Data",
                "Google/Chrome/Application/chrome.exe",
            ),
            (
                Chromium,
                "Chromium/User Data",
                "Chromium/Application/chrome.exe",
            ),
            (
                Edge,
                "Microsoft/Edge/User Data",
                "Microsoft/Edge/Application/msedge.exe",
            ),
            (Firefox, "Mozilla/Firefox", "Mozilla Firefox/firefox.exe"),
            (
                Opera,
                "Opera Software/Opera Stable",
                "Programs/Opera/launcher.exe",
            ),
            (
                Vivaldi,
                "Vivaldi/User Data",
                "Vivaldi/Application/vivaldi.exe",
            ),
            (
                Whale,
                "Naver/Naver Whale/User Data",
                "Naver/Naver Whale/Application/whale.exe",
            ),
        ]
        .into_iter()
        .map(|(browser, root, executable)| {
            let installed = [
                env_path("ProgramFiles"),
                env_path("ProgramFiles(x86)"),
                Some(local.clone()),
            ]
            .into_iter()
            .flatten()
            .any(|dir| dir.join(executable).is_file());
            let base = if matches!(browser, Firefox | Opera) {
                &roaming
            } else {
                &local
            };
            (browser, base.join(root), installed)
        })
        .collect()
    } else {
        Vec::new()
    };
    rows.into_iter()
        .filter_map(|(browser, root, installed)| {
            let profiles = browser_profiles(browser, &root);
            (installed || !profiles.is_empty()).then_some(DetectedBrowser { browser, profiles })
        })
        .collect()
}

#[tauri::command]
pub(crate) async fn detect_download_browsers(
    window: WebviewWindow,
) -> Result<Vec<DetectedBrowser>, &'static str> {
    check_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(detect_browsers)
        .await
        .map_err(|_| "download_auth_unavailable")
}

#[tauri::command]
pub(crate) fn get_download_auth_settings(
    window: WebviewWindow,
) -> Result<DownloadAuthSettings, &'static str> {
    check_main_window(&window)?;
    load(window.app_handle())
}

#[tauri::command]
pub(crate) async fn pick_download_cookie_file(
    window: WebviewWindow,
) -> Result<Option<String>, &'static str> {
    check_main_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let dialog = window
            .dialog()
            .file()
            .add_filter("Netscape cookies", &["txt", "cookies"])
            .add_filter("All files", &["*"]);
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        let dialog = dialog.set_parent(&window);
        let Some(file) = dialog.blocking_pick_file() else {
            return Ok(None);
        };
        let path = file
            .into_path()
            .map_err(|_| "download_auth_invalid_file")?
            .canonicalize()
            .map_err(|_| "download_auth_invalid_file")?;
        let display_path = path
            .to_str()
            .ok_or("download_auth_invalid_file")?
            .to_owned();
        open_cookie_file(&path)?;
        *PICKED_COOKIE_FILE
            .lock()
            .map_err(|_| "download_auth_unavailable")? = Some(path);
        Ok(Some(display_path))
    })
    .await
    .map_err(|_| "download_auth_unavailable")?
}

#[tauri::command]
pub(crate) fn save_download_auth_settings(
    window: WebviewWindow,
    settings: DownloadAuthSettings,
) -> Result<DownloadAuthSettings, &'static str> {
    check_main_window(&window)?;
    let settings = settings.validate()?;
    let path = settings_path(window.app_handle())?;
    let mut picked = PICKED_COOKIE_FILE
        .lock()
        .map_err(|_| "download_auth_unavailable")?;
    if let Some(cookie_file) = &settings.cookie_file {
        let stored = read_settings(&path)
            .ok()
            .and_then(|stored| stored.cookie_file);
        if picked.as_ref() != Some(cookie_file) && stored.as_ref() != Some(cookie_file) {
            return Err("download_auth_file_not_selected");
        }
        open_cookie_file(cookie_file)?;
    }
    let storage_error = |_| "download_auth_storage";
    let directory = path.parent().ok_or("download_auth_storage")?;
    fs::create_dir_all(directory).map_err(storage_error)?;
    let mut file = NamedTempFile::new_in(directory).map_err(storage_error)?;
    serde_json::to_writer_pretty(&mut file, &settings).map_err(|_| "download_auth_storage")?;
    file.as_file().sync_all().map_err(storage_error)?;
    file.persist(path).map_err(|_| "download_auth_storage")?;
    *picked = None;
    Ok(settings)
}

fn open_cookie_file(path: &Path) -> Result<BufReader<File>, &'static str> {
    const INVALID: &str = "download_auth_invalid_file";
    let metadata = fs::symlink_metadata(path).map_err(|_| INVALID)?;
    if !metadata.is_file() || metadata.len() > MAX_FILE_SIZE {
        return Err(INVALID);
    }
    let mut file = BufReader::new(File::open(path).map_err(|_| INVALID)?);
    let mut header = Vec::new();
    file.by_ref()
        .take(256)
        .read_until(b'\n', &mut header)
        .map_err(|_| INVALID)?;
    if !header.ends_with(b"\n")
        || ![
            b"# Netscape HTTP Cookie File".as_slice(),
            b"# HTTP Cookie File".as_slice(),
        ]
        .iter()
        .any(|prefix| header.starts_with(prefix))
    {
        return Err(INVALID);
    }
    // The caller can copy the file after validation without reopening the original path.
    file.seek_relative(-(header.len() as i64))
        .map_err(|_| INVALID)?;
    Ok(file)
}

/// Call before appending `--` and the media URL. Keep the returned file alive until the child exits.
/// The skip decision uses the original fetch URL and happens before any cookie file access.
pub(crate) fn apply_cookie_args(
    command: &mut Command,
    settings: &DownloadAuthSettings,
    url: &Url,
) -> Result<Option<NamedTempFile>, &'static str> {
    if settings.mode == CookieMode::Off
        || !matches!(url.scheme(), "http" | "https")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Ok(None);
    }
    for pattern in &settings.skip_sites {
        if SiteRule::parse(pattern)?.matches(url) {
            return Ok(None);
        }
    }
    match settings.mode {
        CookieMode::Off => Ok(None),
        CookieMode::Browser => {
            let browser = settings.browser.ok_or("download_auth_browser_required")?;
            let mut selector = browser.as_str().to_owned();
            if let Some(profile) = &settings.profile {
                selector.push(':');
                selector.push_str(profile);
            }
            command.args(["--cookies-from-browser", &selector]);
            Ok(None)
        }
        CookieMode::File => {
            let path = settings
                .cookie_file
                .as_ref()
                .ok_or("download_auth_file_required")?;
            let file = open_cookie_file(path)?;
            // yt-dlp writes the session cookie jar back to --cookies on exit.
            let mut copy = NamedTempFile::new().map_err(|_| "download_auth_storage")?;
            let bytes = io::copy(&mut file.take(MAX_FILE_SIZE + 1), &mut copy)
                .map_err(|_| "download_auth_invalid_file")?;
            if bytes > MAX_FILE_SIZE {
                return Err("download_auth_invalid_file");
            }
            copy.flush().map_err(|_| "download_auth_storage")?;
            command.arg("--cookies").arg(copy.path());
            Ok(Some(copy))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsStr;

    #[test]
    fn skip_rules_use_hostname_and_path_segment_boundaries() {
        let rule = SiteRule::parse("Example.com./videos").unwrap();
        for url in [
            "https://example.com/videos?sort=recent",
            "https://media.example.com./videos/private",
            "https://example.com/%76ideos/private",
        ] {
            assert!(rule.matches(&Url::parse(url).unwrap()), "{url}");
        }
        for url in [
            "https://notexample.com/videos",
            "https://example.com.evil.test/videos",
            "https://example.com/videos-extra",
            "https://example.com/videos%2fprivate",
            "https://example.com/?from=/videos",
        ] {
            assert!(!rule.matches(&Url::parse(url).unwrap()), "{url}");
        }
        for pattern in [
            "https://example.com",
            "example.com:443",
            "example.com/video/..",
            "example.com/%2e%2e",
            "/example.com",
        ] {
            assert!(SiteRule::parse(pattern).is_err(), "{pattern}");
        }
    }

    #[test]
    fn off_and_skipped_jobs_add_no_arguments() {
        let mut command = Command::new("yt-dlp");
        let url = Url::parse("https://cdn.example.com/video").unwrap();
        let off = DownloadAuthSettings::default();
        assert!(
            apply_cookie_args(&mut command, &off, &url)
                .unwrap()
                .is_none()
        );
        let skipped = DownloadAuthSettings {
            mode: CookieMode::File,
            cookie_file: Some(std::env::temp_dir().join("unopened-cookie-file.txt")),
            skip_sites: vec!["example.com".into()],
            ..Default::default()
        }
        .validate()
        .unwrap();
        assert!(
            apply_cookie_args(&mut command, &skipped, &url)
                .unwrap()
                .is_none()
        );
        assert_eq!(command.get_args().len(), 0);
    }

    #[test]
    fn browser_mode_requires_explicit_browser_and_valid_profile_name() {
        let mut settings = DownloadAuthSettings {
            mode: CookieMode::Browser,
            ..Default::default()
        };
        assert_eq!(
            settings.clone().validate().unwrap_err(),
            "download_auth_browser_required"
        );
        settings.browser = Some(Browser::Chrome);
        for profile in ["../Default", "Default+kwallet", "Default::none"] {
            settings.profile = Some(profile.into());
            assert_eq!(
                settings.clone().validate().unwrap_err(),
                "download_auth_invalid_profile"
            );
        }
        settings.profile = Some(" Profile 1 ".into());
        let mut command = Command::new("yt-dlp");
        let url = Url::parse("https://example.com/video").unwrap();
        assert!(
            apply_cookie_args(&mut command, &settings.validate().unwrap(), &url)
                .unwrap()
                .is_none()
        );
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            ["--cookies-from-browser", "chrome:Profile 1"]
        );
    }

    #[test]
    fn file_mode_passes_a_private_copy_of_the_selected_file() {
        let mut source = NamedTempFile::new().unwrap();
        assert!(open_cookie_file(source.path()).is_err());
        let sample = b"# Netscape HTTP Cookie File\r\n# Synthetic fixture\r\n";
        source.write_all(sample).unwrap();
        let settings = DownloadAuthSettings {
            mode: CookieMode::File,
            cookie_file: Some(source.path().to_owned()),
            ..Default::default()
        }
        .validate()
        .unwrap();
        let mut command = Command::new("yt-dlp");
        let url = Url::parse("https://example.com/video").unwrap();
        let copy = apply_cookie_args(&mut command, &settings, &url)
            .unwrap()
            .unwrap();
        assert_ne!(copy.path(), source.path());
        assert_eq!(fs::read(copy.path()).unwrap(), sample);
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            [OsStr::new("--cookies"), copy.path().as_os_str()]
        );
    }
}
