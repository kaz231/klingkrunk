use std::ffi::OsStr;
use std::path::{Path, PathBuf};

pub const APP_DIR_NAME: &str = ".sfapp";
pub const HOME_DIR_ENV: &str = "KLINGKRUNK_HOME_DIR";

/// Resolves an optional environment directory override, falling back to `default_fn`
/// when `override_dir` is `None` or blank/whitespace-only.
pub fn resolve_dir_with<E, F>(override_dir: Option<&OsStr>, default_fn: F) -> Result<PathBuf, E>
where
    F: FnOnce() -> Result<PathBuf, E>,
{
    if let Some(raw) = override_dir {
        match raw.to_str() {
            Some(s) => {
                let trimmed = s.trim();
                if !trimmed.is_empty() {
                    return Ok(PathBuf::from(trimmed));
                }
            }
            None if !raw.is_empty() => return Ok(PathBuf::from(raw)),
            None => {}
        }
    }
    default_fn()
}

/// Resolves the base home directory, preferring a non-empty `KLINGKRUNK_HOME_DIR` override.
pub fn resolve_home_dir_with<E, F>(
    override_dir: Option<&OsStr>,
    default_fn: F,
) -> Result<PathBuf, E>
where
    F: FnOnce() -> Result<PathBuf, E>,
{
    resolve_dir_with(override_dir, default_fn)
}

/// Resolves a path inside `<home>/.sfapp` from a given home directory.
pub fn app_dir_from_home(home: &Path, subpath: &str) -> PathBuf {
    subpath
        .split(['/', '\\'])
        .filter(|segment| !segment.is_empty())
        .fold(home.join(APP_DIR_NAME), |acc, segment| acc.join(segment))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_app_dir_from_home() {
        let home = Path::new("/Users/test");
        assert_eq!(
            app_dir_from_home(home, ""),
            PathBuf::from("/Users/test/.sfapp")
        );
        assert_eq!(
            app_dir_from_home(home, "worktrees"),
            PathBuf::from("/Users/test/.sfapp/worktrees")
        );
        assert_eq!(
            app_dir_from_home(home, "/worktrees/my-project/"),
            PathBuf::from("/Users/test/.sfapp/worktrees/my-project")
        );
    }

    #[test]
    fn test_resolve_home_dir_with_override_and_fallback() {
        let custom = resolve_home_dir_with(Some(OsStr::new("/tmp/custom-home")), || {
            Err::<PathBuf, _>("default should not be called")
        })
        .unwrap();
        assert_eq!(custom, PathBuf::from("/tmp/custom-home"));

        let trimmed = resolve_home_dir_with(Some(OsStr::new("  /tmp/trimmed-home\t")), || {
            Ok::<PathBuf, String>(PathBuf::from("/Users/fallback"))
        })
        .unwrap();
        assert_eq!(trimmed, PathBuf::from("/tmp/trimmed-home"));

        let none_fallback = resolve_home_dir_with(None, || {
            Ok::<PathBuf, String>(PathBuf::from("/Users/fallback"))
        })
        .unwrap();
        assert_eq!(none_fallback, PathBuf::from("/Users/fallback"));

        let empty_fallback = resolve_home_dir_with(Some(OsStr::new("")), || {
            Ok::<PathBuf, String>(PathBuf::from("/Users/fallback"))
        })
        .unwrap();
        assert_eq!(empty_fallback, PathBuf::from("/Users/fallback"));

        let whitespace_fallback = resolve_home_dir_with(Some(OsStr::new("   \n\t")), || {
            Ok::<PathBuf, String>(PathBuf::from("/Users/fallback"))
        })
        .unwrap();
        assert_eq!(whitespace_fallback, PathBuf::from("/Users/fallback"));

        let err = resolve_home_dir_with(None, || Err::<PathBuf, _>("home missing")).unwrap_err();
        assert_eq!(err, "home missing");
    }
}
