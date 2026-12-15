use std::ffi::OsStr;
use std::fmt;
use std::path::{Path, PathBuf};
use std::process::{Command, ExitStatus, Output, Stdio};

#[derive(Debug)]
pub enum BinError {
    NotFound {
        binary: String,
    },
    Spawn {
        binary: String,
        source: std::io::Error,
    },
    NonZeroExit {
        binary: String,
        status: ExitStatus,
        stdout: String,
        stderr: String,
    },
}

impl BinError {
    /// Returns a concise human-readable failure detail suitable for appending to domain errors.
    pub fn detail(&self) -> String {
        match self {
            Self::NotFound { binary } => {
                format!(
                    "CLI binary (`{binary}`) was not found in PATH or standard install directories."
                )
            }
            Self::Spawn { binary, source } => {
                format!("Failed to execute `{binary}`: {source}")
            }
            Self::NonZeroExit {
                status,
                stdout,
                stderr,
                ..
            } => {
                let stderr = stderr.trim();
                let stdout = stdout.trim();
                if !stderr.is_empty() {
                    stderr.to_string()
                } else if !stdout.is_empty() {
                    stdout.to_string()
                } else {
                    format!("exit code {:?}", status.code())
                }
            }
        }
    }
}

impl fmt::Display for BinError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotFound { .. } | Self::Spawn { .. } => f.write_str(&self.detail()),
            Self::NonZeroExit { binary, .. } => {
                write!(f, "`{binary}` failed: {}", self.detail())
            }
        }
    }
}

impl std::error::Error for BinError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Spawn { source, .. } => Some(source),
            _ => None,
        }
    }
}

/// Returns whether `path` points to an existing executable regular file.
pub fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(path) {
            return meta.permissions().mode() & 0o111 != 0;
        }
    }
    true
}

/// Returns OS-specific fallback directories for resolving CLI binaries outside `PATH`.
pub fn default_cli_fallback_dirs_for(target_os: &str, home: Option<&OsStr>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    match target_os {
        "macos" => {
            if let Some(home) = home.filter(|h| !h.is_empty()) {
                dirs.push(PathBuf::from(home).join(".local/bin"));
            }
            dirs.push(PathBuf::from("/opt/homebrew/bin"));
            dirs.push(PathBuf::from("/usr/local/bin"));
        }
        "linux" => {
            if let Some(home) = home.filter(|h| !h.is_empty()) {
                dirs.push(PathBuf::from(home).join(".local/bin"));
            }
            dirs.push(PathBuf::from("/usr/local/bin"));
        }
        _ => {}
    }
    dirs
}

/// Returns OS-specific fallback directories for the current host OS.
pub fn default_cli_fallback_dirs() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME");
    default_cli_fallback_dirs_for(std::env::consts::OS, home.as_deref())
}

/// Returns OS-specific extra directories appended to child `PATH` environments.
pub fn default_cli_extra_path_dirs_for(target_os: &str) -> &'static [&'static str] {
    match target_os {
        "macos" => &["/opt/homebrew/bin", "/usr/local/bin"],
        "linux" => &["/usr/local/bin"],
        _ => &[],
    }
}

/// Resolves a CLI binary from the given `PATH` value or fallback directories.
pub fn resolve_cli_binary_with(
    binary_name: &str,
    path_var: Option<&OsStr>,
    fallback_dirs: &[PathBuf],
) -> Option<PathBuf> {
    if let Some(path_var) = path_var {
        for dir in std::env::split_paths(path_var) {
            let candidate = dir.join(binary_name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }

    fallback_dirs
        .iter()
        .map(|dir| dir.join(binary_name))
        .find(|p| is_executable_file(p))
}

/// Resolves a CLI binary from `PATH` or OS-specific standard install directories.
pub fn resolve_cli_binary(binary_name: &str) -> Option<PathBuf> {
    Bin::new(binary_name).resolve()
}

/// Builds a `PATH` string prioritizing `binary_path`'s directory, existing `PATH`, and OS standard bin dirs.
pub fn augmented_path_env(binary_path: &Path) -> String {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(parent) = binary_path.parent() {
        dirs.push(parent.to_path_buf());
    }
    if let Ok(existing) = std::env::var("PATH") {
        for d in std::env::split_paths(&existing) {
            if !dirs.contains(&d) {
                dirs.push(d);
            }
        }
    }
    for extra in default_cli_extra_path_dirs_for(std::env::consts::OS) {
        let p = PathBuf::from(extra);
        if !dirs.contains(&p) {
            dirs.push(p);
        }
    }
    std::env::join_paths(dirs)
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Universal handle for resolving, checking existence of, and running a CLI binary.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Bin {
    name: String,
    fallback_dirs: Vec<PathBuf>,
}

impl Bin {
    /// Creates a `Bin` handle that resolves `name` from `PATH` and OS-specific fallback directories.
    pub fn new(name: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            fallback_dirs: default_cli_fallback_dirs(),
        }
    }

    /// Replaces the fallback search directories used when `name` is not found on `PATH`.
    pub fn with_fallback_dirs(mut self, dirs: impl IntoIterator<Item = PathBuf>) -> Self {
        self.fallback_dirs = dirs.into_iter().collect();
        self
    }

    /// Appends additional fallback search directories after the current fallback list.
    pub fn with_extra_fallback_dirs(mut self, dirs: impl IntoIterator<Item = PathBuf>) -> Self {
        for dir in dirs {
            if !self.fallback_dirs.contains(&dir) {
                self.fallback_dirs.push(dir);
            }
        }
        self
    }

    pub fn name(&self) -> &str {
        &self.name
    }

    /// Resolves this binary using the supplied `PATH` value and configured fallback directories.
    pub fn resolve_with(&self, path_var: Option<&OsStr>) -> Option<PathBuf> {
        resolve_cli_binary_with(&self.name, path_var, &self.fallback_dirs)
    }

    /// Resolves this binary from the host `PATH` and configured fallback directories.
    pub fn resolve(&self) -> Option<PathBuf> {
        let path_var = std::env::var_os("PATH");
        self.resolve_with(path_var.as_deref())
    }

    /// Returns `true` when this binary can be resolved on the host system.
    pub fn exists(&self) -> bool {
        self.resolve().is_some()
    }

    /// Resolves and runs this binary with `args`, returning `Output` on zero exit status.
    pub fn run<I, S>(&self, args: I) -> Result<Output, BinError>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        let binary = self.resolve().ok_or_else(|| BinError::NotFound {
            binary: self.name.clone(),
        })?;
        Self::run_binary(&self.name, &binary, args)
    }

    /// Runs an already-resolved `binary` path with `args`, returning `Output` on zero exit status.
    pub fn run_binary<I, S>(name: &str, binary: &Path, args: I) -> Result<Output, BinError>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        let output = Command::new(binary)
            .args(args)
            .env("PATH", augmented_path_env(binary))
            .stdin(Stdio::null())
            .output()
            .map_err(|source| BinError::Spawn {
                binary: name.to_string(),
                source,
            })?;

        if !output.status.success() {
            return Err(BinError::NonZeroExit {
                binary: name.to_string(),
                status: output.status,
                stdout: String::from_utf8_lossy(&output.stdout).into_owned(),
                stderr: String::from_utf8_lossy(&output.stderr).into_owned(),
            });
        }

        Ok(output)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use tempfile::TempDir;

    fn write_file(path: &Path, content: &str, executable: bool) {
        fs::write(path, content).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = if executable { 0o755 } else { 0o644 };
            fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
        }
    }

    #[test]
    fn fallback_dirs_are_os_based() {
        let home = OsStr::new("/Users/dev");
        assert_eq!(
            default_cli_fallback_dirs_for("macos", Some(home)),
            vec![
                PathBuf::from("/Users/dev/.local/bin"),
                PathBuf::from("/opt/homebrew/bin"),
                PathBuf::from("/usr/local/bin"),
            ]
        );
        assert_eq!(
            default_cli_fallback_dirs_for("linux", Some(home)),
            vec![
                PathBuf::from("/Users/dev/.local/bin"),
                PathBuf::from("/usr/local/bin"),
            ]
        );
        assert!(default_cli_fallback_dirs_for("windows", Some(home)).is_empty());
        assert_eq!(
            default_cli_fallback_dirs_for("macos", None),
            vec![
                PathBuf::from("/opt/homebrew/bin"),
                PathBuf::from("/usr/local/bin"),
            ]
        );
        assert_eq!(
            default_cli_extra_path_dirs_for("macos"),
            &["/opt/homebrew/bin", "/usr/local/bin"]
        );
        assert_eq!(
            default_cli_extra_path_dirs_for("linux"),
            &["/usr/local/bin"]
        );
        assert!(default_cli_extra_path_dirs_for("windows").is_empty());
    }

    #[test]
    fn bin_resolves_and_runs_with_expected_errors_and_output() {
        let temp = TempDir::new().unwrap();
        let path_dir = temp.path().join("path_bin");
        let extra_dir = temp.path().join("extra_bin");
        fs::create_dir_all(&path_dir).unwrap();
        fs::create_dir_all(&extra_dir).unwrap();

        let bin = Bin::new("my-tool")
            .with_fallback_dirs([])
            .with_extra_fallback_dirs([extra_dir.clone(), extra_dir.clone()]);
        assert_eq!(bin.resolve_with(Some(path_dir.as_os_str())), None);

        let extra_tool = extra_dir.join("my-tool");
        write_file(&extra_tool, "#!/bin/sh\necho ok:$1\n", true);
        assert_eq!(
            bin.resolve_with(Some(path_dir.as_os_str())),
            Some(extra_tool.clone())
        );

        let missing_bin = temp.path().join("missing-tool");
        let spawn_err = Bin::run_binary("my-tool", &missing_bin, ["arg1"]).unwrap_err();
        assert!(matches!(spawn_err, BinError::Spawn { .. }));

        #[cfg(unix)]
        {
            let output = Bin::run_binary("my-tool", &extra_tool, ["hello"]).unwrap();
            assert_eq!(String::from_utf8_lossy(&output.stdout).trim(), "ok:hello");

            let fail_stderr = temp.path().join("fail-stderr");
            write_file(
                &fail_stderr,
                "#!/bin/sh\necho 'bad flag' >&2\nexit 2\n",
                true,
            );
            let err_stderr = Bin::run_binary("my-tool", &fail_stderr, ["x"]).unwrap_err();
            assert_eq!(err_stderr.detail(), "bad flag");

            let fail_stdout = temp.path().join("fail-stdout");
            write_file(&fail_stdout, "#!/bin/sh\necho 'stdout err'\nexit 4\n", true);
            let err_stdout = Bin::run_binary("my-tool", &fail_stdout, ["x"]).unwrap_err();
            assert_eq!(err_stdout.detail(), "stdout err");

            let fail_silent = temp.path().join("fail-silent");
            write_file(&fail_silent, "#!/bin/sh\nexit 5\n", true);
            let err_silent = Bin::run_binary("my-tool", &fail_silent, ["x"]).unwrap_err();
            assert_eq!(err_silent.detail(), "exit code Some(5)");
        }
    }
}
