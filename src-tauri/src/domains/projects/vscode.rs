use crate::cli::{Bin, BinError};
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

pub const VSCODE_CLI_BINARY: &str = "code";

fn vscode_extra_fallback_dirs_for(target_os: &str, home: Option<&OsStr>) -> Vec<PathBuf> {
    if target_os != "macos" {
        return Vec::new();
    }
    let mut dirs = Vec::new();
    if let Some(home) = home.filter(|h| !h.is_empty()) {
        dirs.push(
            PathBuf::from(home)
                .join("Applications/Visual Studio Code.app/Contents/Resources/app/bin"),
        );
    }
    dirs.push(PathBuf::from(
        "/Applications/Visual Studio Code.app/Contents/Resources/app/bin",
    ));
    dirs
}

/// Returns the [`Bin`] handle configured to resolve and run the VS Code `code` CLI.
pub fn vscode_bin() -> Bin {
    let home = std::env::var_os("HOME");
    Bin::new(VSCODE_CLI_BINARY).with_extra_fallback_dirs(vscode_extra_fallback_dirs_for(
        std::env::consts::OS,
        home.as_deref(),
    ))
}

/// Resolves the VS Code `code` CLI binary from the provided `PATH` and fallback directories.
pub fn resolve_vscode_binary_with(
    path_var: Option<&OsStr>,
    fallback_dirs: &[PathBuf],
) -> Option<PathBuf> {
    Bin::new(VSCODE_CLI_BINARY)
        .with_fallback_dirs(fallback_dirs.iter().cloned())
        .resolve_with(path_var)
}

/// Resolves the VS Code `code` CLI binary on the host system.
pub fn resolve_vscode_binary() -> Option<PathBuf> {
    vscode_bin().resolve()
}

/// Returns `true` when the VS Code `code` CLI binary is available on the host system.
pub fn is_vscode_available() -> bool {
    vscode_bin().exists()
}

fn format_vscode_error(err: BinError, target_kind: &str) -> String {
    match err {
        BinError::NotFound { .. } => {
            "VS Code CLI (`code`) was not found on PATH or standard install directories."
                .to_string()
        }
        BinError::Spawn { source, .. } => format!("Failed to launch VS Code: {source}"),
        other @ BinError::NonZeroExit { .. } => {
            format!(
                "Failed to open {target_kind} in VS Code: {}",
                other.detail()
            )
        }
    }
}

fn run_vscode_on_path(
    target: &Path,
    binary: Option<&Path>,
    target_kind: &str,
) -> Result<(), String> {
    let binary = binary.ok_or_else(|| {
        format_vscode_error(
            BinError::NotFound {
                binary: VSCODE_CLI_BINARY.to_string(),
            },
            target_kind,
        )
    })?;

    Bin::run_binary(VSCODE_CLI_BINARY, binary, [target])
        .map(|_| ())
        .map_err(|err| format_vscode_error(err, target_kind))
}

/// Validates that `path` points to an existing directory and opens it using `binary`.
pub fn open_project_in_vscode_with(path: &str, binary: Option<&Path>) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Project directory path is empty".to_string());
    }

    let dir = Path::new(trimmed);
    if !dir.is_dir() {
        return Err(format!("Folder does not exist: {trimmed}"));
    }

    run_vscode_on_path(dir, binary, "directory")
}

/// Validates that `path` points to an existing directory and runs `code <dir>`.
pub fn open_project_in_vscode(path: &str) -> Result<(), String> {
    let binary = resolve_vscode_binary();
    open_project_in_vscode_with(path, binary.as_deref())
}

/// Validates that `relative_path` points to a file inside `project_path` and opens it using `binary`.
pub fn open_project_file_in_vscode_with(
    project_path: &str,
    relative_path: &str,
    binary: Option<&Path>,
) -> Result<(), String> {
    let resolved = super::files::ProjectFilePath::resolve(project_path, relative_path)?;
    run_vscode_on_path(resolved.as_path(), binary, "file")
}

/// Validates that `relative_path` points to a file inside `project_path` and runs `code <file>`.
pub fn open_project_file_in_vscode(project_path: &str, relative_path: &str) -> Result<(), String> {
    let binary = resolve_vscode_binary();
    open_project_file_in_vscode_with(project_path, relative_path, binary.as_deref())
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
    fn detects_code_cli_in_path_and_fallback_dirs() {
        let temp = TempDir::new().unwrap();
        let path_dir = temp.path().join("path_bin");
        let fallback_dir = temp.path().join("fallback_bin");
        let empty_dir = temp.path().join("empty_bin");
        fs::create_dir_all(&path_dir).unwrap();
        fs::create_dir_all(&fallback_dir).unwrap();
        fs::create_dir_all(&empty_dir).unwrap();

        // Missing everywhere -> None
        assert_eq!(
            resolve_vscode_binary_with(
                Some(empty_dir.as_os_str()),
                std::slice::from_ref(&empty_dir)
            ),
            None
        );

        // Directory named `code` -> ignored
        let code_as_dir = empty_dir.join(VSCODE_CLI_BINARY);
        fs::create_dir_all(&code_as_dir).unwrap();
        assert_eq!(
            resolve_vscode_binary_with(Some(empty_dir.as_os_str()), &[]),
            None
        );

        // Non-executable file named `code` -> ignored on unix
        #[cfg(unix)]
        {
            let non_exec_dir = temp.path().join("non_exec");
            fs::create_dir_all(&non_exec_dir).unwrap();
            let non_exec_code = non_exec_dir.join(VSCODE_CLI_BINARY);
            write_file(&non_exec_code, "#!/bin/sh\nexit 0\n", false);
            assert_eq!(
                resolve_vscode_binary_with(Some(non_exec_dir.as_os_str()), &[]),
                None
            );
        }

        // Executable in fallback dir -> resolved when PATH misses
        let fallback_code = fallback_dir.join(VSCODE_CLI_BINARY);
        write_file(&fallback_code, "#!/bin/sh\nexit 0\n", true);
        assert_eq!(
            resolve_vscode_binary_with(
                Some(empty_dir.as_os_str()),
                std::slice::from_ref(&fallback_dir),
            ),
            Some(fallback_code)
        );

        // Executable in PATH takes precedence over fallback
        let path_code = path_dir.join(VSCODE_CLI_BINARY);
        write_file(&path_code, "#!/bin/sh\nexit 0\n", true);
        let joined_path = std::env::join_paths([&empty_dir, &path_dir]).unwrap();
        assert_eq!(
            resolve_vscode_binary_with(Some(&joined_path), &[fallback_dir]),
            Some(path_code)
        );
    }

    #[test]
    fn open_project_in_vscode_rejects_empty_missing_and_non_directory_paths() {
        let temp = TempDir::new().unwrap();
        let fake_code = temp.path().join("code");
        write_file(&fake_code, "#!/bin/sh\nexit 0\n", true);

        let err_empty = open_project_in_vscode_with("   ", Some(&fake_code)).unwrap_err();
        assert!(err_empty.contains("empty"));

        let missing_dir = temp.path().join("does-not-exist");
        let err_missing =
            open_project_in_vscode_with(missing_dir.to_str().unwrap(), Some(&fake_code))
                .unwrap_err();
        assert!(err_missing.contains("Folder does not exist:"));

        let regular_file = temp.path().join("not-a-dir.txt");
        fs::write(&regular_file, "hello").unwrap();
        let err_file =
            open_project_in_vscode_with(regular_file.to_str().unwrap(), Some(&fake_code))
                .unwrap_err();
        assert!(err_file.contains("Folder does not exist:"));
    }

    #[test]
    fn open_project_in_vscode_handles_missing_cli_launch_failures_and_success() {
        let temp = TempDir::new().unwrap();
        let project_dir = temp.path().join("my-project");
        fs::create_dir_all(&project_dir).unwrap();
        let project_str = project_dir.to_str().unwrap();

        // Missing CLI
        let err_no_cli = open_project_in_vscode_with(project_str, None).unwrap_err();
        assert!(err_no_cli.contains("VS Code CLI (`code`) was not found"));

        // Binary does not exist on disk -> spawn error
        let missing_bin = temp.path().join("missing-code");
        let err_spawn = open_project_in_vscode_with(project_str, Some(&missing_bin)).unwrap_err();
        assert!(err_spawn.contains("Failed to launch VS Code:"));

        #[cfg(unix)]
        {
            // Non-zero exit code with stderr
            let failing_code = temp.path().join("code-fail");
            write_file(
                &failing_code,
                "#!/bin/sh\necho 'unable to connect to VS Code' >&2\nexit 2\n",
                true,
            );
            let err_exit =
                open_project_in_vscode_with(project_str, Some(&failing_code)).unwrap_err();
            assert!(err_exit.contains("Failed to open directory in VS Code:"));
            assert!(err_exit.contains("unable to connect to VS Code"));

            // Non-zero exit code without stderr/stdout falls back to exit code
            let silent_fail_code = temp.path().join("code-silent-fail");
            write_file(&silent_fail_code, "#!/bin/sh\nexit 3\n", true);
            let err_silent =
                open_project_in_vscode_with(project_str, Some(&silent_fail_code)).unwrap_err();
            assert!(err_silent.contains("exit code Some(3)"));

            // Successful invocation receives target directory path
            let recorded_arg = temp.path().join("opened-arg.txt");
            let ok_code = temp.path().join("code-ok");
            write_file(
                &ok_code,
                &format!(
                    "#!/bin/sh\nprintf '%s' \"$1\" > \"{}\"\n",
                    recorded_arg.display()
                ),
                true,
            );
            open_project_in_vscode_with(project_str, Some(&ok_code)).unwrap();
            assert_eq!(fs::read_to_string(&recorded_arg).unwrap(), project_str);
        }
    }

    #[test]
    fn open_project_file_in_vscode_validates_file_path_and_invokes_cli() {
        let temp = TempDir::new().unwrap();
        let project_dir = temp.path().join("my-project");
        fs::create_dir_all(project_dir.join("src")).unwrap();
        let file_path = project_dir.join("src/main.rs");
        fs::write(&file_path, "fn main() {}\n").unwrap();
        let project_str = project_dir.to_str().unwrap();

        let fake_code = temp.path().join("code-unused");
        write_file(&fake_code, "#!/bin/sh\nexit 0\n", true);

        assert!(
            open_project_file_in_vscode_with(project_str, "../secret.txt", Some(&fake_code))
                .unwrap_err()
                .contains("Path traversal")
        );
        assert!(
            open_project_file_in_vscode_with(project_str, "src", Some(&fake_code))
                .unwrap_err()
                .contains("not a file")
        );
        assert!(
            open_project_file_in_vscode_with(project_str, "src/main.rs", None)
                .unwrap_err()
                .contains("VS Code CLI (`code`) was not found")
        );

        #[cfg(unix)]
        {
            let recorded_arg = temp.path().join("opened-file-arg.txt");
            let ok_code = temp.path().join("code-file-ok");
            write_file(
                &ok_code,
                &format!(
                    "#!/bin/sh\nprintf '%s' \"$1\" > \"{}\"\n",
                    recorded_arg.display()
                ),
                true,
            );
            open_project_file_in_vscode_with(project_str, "./src/main.rs", Some(&ok_code)).unwrap();
            assert_eq!(
                fs::read_to_string(&recorded_arg).unwrap(),
                file_path.canonicalize().unwrap().to_string_lossy()
            );
        }
    }
}
