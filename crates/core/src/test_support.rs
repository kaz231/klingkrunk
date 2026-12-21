use std::ops::Deref;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

static TEMP_DIR_SEQ: AtomicU64 = AtomicU64::new(0);

/// RAII temporary directory that deletes itself on drop.
#[derive(Debug)]
pub struct TempDir {
    path: PathBuf,
}

impl TempDir {
    /// Create a unique temporary directory under `std::env::temp_dir()`.
    pub fn new() -> std::io::Result<Self> {
        let base = std::env::temp_dir();
        std::fs::create_dir_all(&base)?;
        let pid = std::process::id();
        loop {
            let seq = TEMP_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
            let candidate = base.join(format!("sf_test_{pid}_{seq}"));
            match std::fs::create_dir(&candidate) {
                Ok(()) => return Ok(Self { path: candidate }),
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(e) => return Err(e),
            }
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }
}

impl Deref for TempDir {
    type Target = Path;

    fn deref(&self) -> &Self::Target {
        &self.path
    }
}

impl AsRef<Path> for TempDir {
    fn as_ref(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

/// Create an isolated temporary directory for unit tests.
pub fn tempdir() -> std::io::Result<TempDir> {
    TempDir::new()
}

/// Initializes a real git repository on branch `main` with an initial commit.
pub fn init_real_git_repo(dir: &Path) {
    crate::domains::git::enable_hermetic_git_for_process();
    let run = |args: &[&str]| {
        let out = crate::domains::git::git_command(Some(dir))
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    };
    run(&["init", "-b", "main"]);
    run(&["config", "user.email", "test@example.com"]);
    run(&["config", "user.name", "Test User"]);
    std::fs::write(dir.join("README.md"), "# Test\n").unwrap();
    run(&["add", "README.md"]);
    run(&["commit", "-m", "initial"]);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tempdir_uniqueness_traits_and_drop_cleanup() {
        let d1 = tempdir().expect("first tempdir should be created");
        let d2 = tempdir().expect("second tempdir should be created");
        assert_ne!(d1.path(), d2.path());
        assert!(d1.path().is_dir());
        assert!(d2.path().is_dir());

        let as_deref: &Path = &d1;
        let as_ref: &Path = d1.as_ref();
        assert_eq!(as_deref, d1.path());
        assert_eq!(as_ref, d1.path());

        let p1 = d1.path().to_path_buf();
        std::fs::write(p1.join("nested.txt"), "hello").unwrap();
        drop(d1);
        assert!(
            !p1.exists(),
            "dropped TempDir should remove directory and contents"
        );
        assert!(d2.path().exists(), "other TempDir should remain intact");
    }
}
