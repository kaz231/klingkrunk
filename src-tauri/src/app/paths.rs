use klingkrunk_core::paths::{
    HOME_DIR_ENV, app_dir_from_home, resolve_dir_with, resolve_home_dir_with,
};
use std::ffi::OsStr;
use std::path::PathBuf;
use tauri::Manager;

pub const DATA_DIR_ENV: &str = "KLINGKRUNK_DATA_DIR";

/// Resolves the user's home directory, preferring `KLINGKRUNK_HOME_DIR` when set,
/// or falling back to Tauri's home directory resolver.
pub fn home_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    let env_override = std::env::var_os(HOME_DIR_ENV);
    resolve_home_dir_with(env_override.as_deref(), || {
        app.path()
            .home_dir()
            .map_err(|e| format!("Failed to resolve home directory: {e}"))
    })
}

/// Resolves a path inside `~/.sfapp` using `KLINGKRUNK_HOME_DIR` when set,
/// or Tauri's home directory resolver otherwise.
pub fn app_dir(app: &tauri::AppHandle, subpath: &str) -> Result<PathBuf, String> {
    Ok(app_dir_from_home(&home_dir(app)?, subpath))
}

/// Resolves an optional data directory override, falling back to `default_fn`
/// when `override_dir` is `None` or blank.
pub(crate) fn resolve_data_dir_with<E, F>(
    override_dir: Option<&OsStr>,
    default_fn: F,
) -> Result<PathBuf, E>
where
    F: FnOnce() -> Result<PathBuf, E>,
{
    resolve_dir_with(override_dir, default_fn)
}

/// Resolves the application data directory, preferring `KLINGKRUNK_DATA_DIR`
/// when set, or falling back to Tauri's `app_data_dir()`.
pub fn resolve_data_dir(app: &tauri::App) -> Result<PathBuf, tauri::Error> {
    let env_override = std::env::var_os(DATA_DIR_ENV);
    resolve_data_dir_with(env_override.as_deref(), || app.path().app_data_dir())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_data_dir_with_override_and_fallback() {
        let custom = resolve_data_dir_with(Some(OsStr::new("/tmp/custom-data")), || {
            Err::<PathBuf, _>("default should not be called")
        })
        .unwrap();
        assert_eq!(custom, PathBuf::from("/tmp/custom-data"));

        let trimmed = resolve_data_dir_with(Some(OsStr::new("  /tmp/trimmed-data\t")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(trimmed, PathBuf::from("/tmp/trimmed-data"));

        let none_fallback = resolve_data_dir_with(None, || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(none_fallback, PathBuf::from("/tmp/default-data"));

        let empty_fallback = resolve_data_dir_with(Some(OsStr::new("")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(empty_fallback, PathBuf::from("/tmp/default-data"));

        let whitespace_fallback = resolve_data_dir_with(Some(OsStr::new("   \t")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(whitespace_fallback, PathBuf::from("/tmp/default-data"));

        let err =
            resolve_data_dir_with(None, || Err::<PathBuf, _>("data dir missing")).unwrap_err();
        assert_eq!(err, "data dir missing");
    }
}
