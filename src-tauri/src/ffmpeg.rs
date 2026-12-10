use super::dependencies::{self, Dependency, DependencySourceStatus, SystemBinary};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::{WebviewWindow, ipc::Channel};

const ACTIVE: &str = "ffmpeg-current";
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

fn version_dir(dir: &Path, digest: &str) -> PathBuf {
    dir.join("ffmpeg").join(digest)
}

fn probe_version(dir: &Path) -> Option<String> {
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
    match probe_version(dir) {
        Some(version) => SystemBinary::Ready { path, version },
        None => SystemBinary::Unavailable { path },
    }
}

pub(super) fn managed_status(dir: &Path) -> SystemBinary {
    let Ok(digest) = fs::read_to_string(dir.join(ACTIVE)) else {
        return SystemBinary::Missing;
    };
    if !crate::release::valid_digest(&digest) {
        return SystemBinary::Missing;
    }
    let installed = version_dir(dir, &digest);
    let path = installed.join(FFMPEG);
    match probe_version(&installed) {
        Some(version) => SystemBinary::Ready { path, version },
        None => SystemBinary::Unavailable { path },
    }
}

#[tauri::command]
pub(crate) async fn install_ffmpeg(
    window: WebviewWindow,
    progress: Channel<()>,
) -> Result<DependencySourceStatus, String> {
    super::require_main(&window)?;
    drop(progress);
    crate::release::reject_unsigned_online_operation()
}

#[tauri::command]
pub(crate) async fn check_ffmpeg_update(window: WebviewWindow) -> Result<bool, String> {
    super::require_main(&window)?;
    crate::release::reject_unsigned_online_operation()
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn previously_installed_ffmpeg_is_still_resolved() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path();
        let digest = "a".repeat(64);
        let installed = version_dir(dir, &digest);
        fs::create_dir_all(&installed).unwrap();
        fs::write(dir.join(ACTIVE), &digest).unwrap();

        for name in [FFMPEG, FFPROBE] {
            let path = installed.join(name);
            fs::write(
                &path,
                format!("#!/bin/sh\nprintf '%s\\n' '{name} version 8.0'\n"),
            )
            .unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).unwrap();
        }

        let ffmpeg = installed.join(FFMPEG);
        assert!(
            matches!(managed_status(dir), SystemBinary::Ready { path, version } if path == ffmpeg && version == "8.0")
        );
        assert_eq!(dependencies::download_ffmpeg(dir), Some(ffmpeg.clone()));

        fs::remove_file(installed.join(FFPROBE)).unwrap();
        assert!(
            matches!(managed_status(dir), SystemBinary::Unavailable { path } if path == ffmpeg)
        );
        assert_eq!(fs::read_to_string(dir.join(ACTIVE)).unwrap(), digest);
    }

    #[test]
    fn rejects_invalid_managed_version_directory() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join(ACTIVE), "../unexpected").unwrap();
        assert!(matches!(managed_status(root.path()), SystemBinary::Missing));
    }
}
