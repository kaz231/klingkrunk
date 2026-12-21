use std::ffi::OsStr;
use std::path::{Component, Path, PathBuf};

pub const APP_DIR_NAME: &str = ".sfapp";
pub const HOME_DIR_ENV: &str = "KLINGKRUNK_HOME_DIR";
pub const DATA_DIR_ENV: &str = "KLINGKRUNK_DATA_DIR";

/// Rejection reasons for relative path validation in [`relative_path_segments`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RelativePathError {
    Empty,
    NulByte,
    NotRelative,
    ParentTraversal,
}

/// Validates that `raw_path` is a non-empty relative path without `..` traversal
/// and returns its normalized [`Component::Normal`] segments.
pub fn relative_path_segments(raw_path: &str) -> Result<Vec<String>, RelativePathError> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty() {
        return Err(RelativePathError::Empty);
    }
    if trimmed.contains('\0') {
        return Err(RelativePathError::NulByte);
    }

    let path = Path::new(trimmed);
    if path.is_absolute() {
        return Err(RelativePathError::NotRelative);
    }

    let mut segments = Vec::new();
    for component in path.components() {
        match component {
            Component::Normal(seg) => segments.push(seg.to_string_lossy().into_owned()),
            Component::CurDir => {}
            Component::ParentDir => return Err(RelativePathError::ParentTraversal),
            Component::RootDir | Component::Prefix(_) => {
                return Err(RelativePathError::NotRelative);
            }
        }
    }

    if segments.is_empty() {
        return Err(RelativePathError::Empty);
    }

    Ok(segments)
}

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

    #[test]
    fn test_relative_path_segments() {
        assert_eq!(
            relative_path_segments("./src/./lib//app.rs/").unwrap(),
            vec!["src", "lib", "app.rs"]
        );
        assert_eq!(relative_path_segments(""), Err(RelativePathError::Empty));
        assert_eq!(relative_path_segments("."), Err(RelativePathError::Empty));
        assert_eq!(relative_path_segments("./"), Err(RelativePathError::Empty));
        assert_eq!(
            relative_path_segments("src/a\0b.rs"),
            Err(RelativePathError::NulByte)
        );
        assert_eq!(
            relative_path_segments("/etc/passwd"),
            Err(RelativePathError::NotRelative)
        );
        assert_eq!(
            relative_path_segments("../secret.txt"),
            Err(RelativePathError::ParentTraversal)
        );
        assert_eq!(
            relative_path_segments("a/../b.rs"),
            Err(RelativePathError::ParentTraversal)
        );
    }
}
