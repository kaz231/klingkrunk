use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};

pub const HERMETIC_GIT_ENV: &str = "KLINGKRUNK_HERMETIC_GIT";

static HERMETIC_GIT_PROCESS_OVERRIDE: AtomicBool = AtomicBool::new(false);

/// Enables hermetic git isolation (`GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_SYSTEM=/dev/null`)
/// for the current process without mutating environment variables.
pub fn enable_hermetic_git_for_process() {
    HERMETIC_GIT_PROCESS_OVERRIDE.store(true, Ordering::SeqCst);
}

pub(crate) fn parse_hermetic_git_env(raw: Option<&str>) -> bool {
    raw.map(|v| {
        let trimmed = v.trim();
        !trimmed.is_empty()
            && trimmed != "0"
            && !trimmed.eq_ignore_ascii_case("false")
            && !trimmed.eq_ignore_ascii_case("no")
    })
    .unwrap_or(false)
}

pub(crate) fn is_hermetic_git_enabled() -> bool {
    cfg!(any(test, feature = "test-support"))
        || HERMETIC_GIT_PROCESS_OVERRIDE.load(Ordering::SeqCst)
        || parse_hermetic_git_env(std::env::var(HERMETIC_GIT_ENV).ok().as_deref())
}

fn augmented_git_path_env() -> String {
    let mut dirs: Vec<std::path::PathBuf> = Vec::new();
    if let Ok(existing) = std::env::var("PATH") {
        for d in std::env::split_paths(&existing) {
            if !dirs.contains(&d) {
                dirs.push(d);
            }
        }
    }
    for extra in ["/opt/homebrew/bin", "/usr/local/bin"] {
        let p = std::path::PathBuf::from(extra);
        if !dirs.contains(&p) {
            dirs.push(p);
        }
    }
    std::env::join_paths(dirs)
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

fn apply_hermetic_git_env(cmd: &mut Command) {
    cmd.env("GIT_CONFIG_GLOBAL", "/dev/null")
        .env("GIT_CONFIG_SYSTEM", "/dev/null")
        .env_remove("GIT_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_CONFIG")
        .env_remove("GIT_CONFIG_COUNT")
        .env_remove("GIT_CONFIG_PARAMETERS");
}

fn build_git_command(cwd: Option<&Path>, hermetic: bool) -> Command {
    let mut cmd = Command::new("git");
    cmd.env("PATH", augmented_git_path_env());
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    if hermetic {
        apply_hermetic_git_env(&mut cmd);
    }
    cmd
}

/// Builds a hermetic `git` Command isolated from host user/system git configuration.
pub fn git_command_hermetic(cwd: Option<&Path>) -> Command {
    build_git_command(cwd, true)
}

/// Builds a `git` Command with augmented `PATH` and hermetic test config isolation.
pub fn git_command(cwd: Option<&Path>) -> Command {
    build_git_command(cwd, is_hermetic_git_enabled())
}

/// Returns true if the `origin` remote URL uses SSH rather than HTTP(S).
pub fn origin_uses_ssh(folder_path: &str) -> bool {
    let Some(url) = run_git(Path::new(folder_path), &["remote", "get-url", "origin"]) else {
        return false;
    };
    let lower = url.trim().to_lowercase();
    !lower.starts_with("http://") && !lower.starts_with("https://") && !lower.starts_with("file://")
}

pub(crate) fn run_git(path: &Path, args: &[&str]) -> Option<String> {
    let output = git_command(Some(path)).args(args).output().ok()?;

    if !output.status.success() {
        return None;
    }

    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() { None } else { Some(text) }
}

pub(crate) fn run_git_raw(path: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let output = git_command(Some(path)).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(output.stdout)
}

pub(crate) fn git_error_detail(output: &std::process::Output, fallback_cmd: &str) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if !stderr.is_empty() {
        stderr
    } else if !stdout.is_empty() {
        stdout
    } else {
        format!("{fallback_cmd} exited with status {}", output.status)
    }
}

fn format_git_command_output(
    args: &[&str],
    path: &Path,
    output: &std::process::Output,
) -> Result<String, String> {
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.success() {
        match (stdout.is_empty(), stderr.is_empty()) {
            (false, false) => Ok(format!("{stdout}\n{stderr}")),
            (false, true) => Ok(stdout),
            (true, false) => Ok(stderr),
            (true, true) => Ok(String::new()),
        }
    } else {
        let code = output
            .status
            .code()
            .map(|c| c.to_string())
            .unwrap_or_else(|| "signal".to_string());
        let mut parts = vec![format!(
            "`git {}` failed (exit code {code}, cwd: {})",
            args.join(" "),
            path.display()
        )];
        if !stderr.is_empty() {
            parts.push(format!("stderr:\n{stderr}"));
        }
        if !stdout.is_empty() {
            parts.push(format!("stdout:\n{stdout}"));
        }
        Err(parts.join("\n"))
    }
}

fn build_git_command_with_env(
    path: &Path,
    args: &[&str],
    extra_env: &[(&str, &str)],
    hermetic: bool,
) -> Command {
    let mut cmd = build_git_command(Some(path), hermetic);
    cmd.args(args);
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    cmd
}

pub(crate) fn run_git_checked_with_env(
    path: &Path,
    args: &[&str],
    extra_env: &[(&str, &str)],
) -> Result<String, String> {
    let mut cmd = build_git_command_with_env(path, args, extra_env, is_hermetic_git_enabled());

    let output = cmd.output().map_err(|e| {
        format!(
            "Failed to execute `git {}` in `{}`: {e}",
            args.join(" "),
            path.display()
        )
    })?;
    format_git_command_output(args, path, &output)
}

pub(crate) fn run_git_checked(path: &Path, args: &[&str]) -> Result<String, String> {
    run_git_checked_with_env(path, args, &[])
}

pub(crate) fn ensure_git_work_tree(repo_path: &str) -> Result<&Path, String> {
    let path = Path::new(repo_path);
    if !path.is_dir() {
        return Err(format!(
            "Repository directory does not exist: {}",
            path.display()
        ));
    }
    let inside = run_git(path, &["rev-parse", "--is-inside-work-tree"])
        .map(|s| s == "true")
        .unwrap_or(false);
    if !inside {
        return Err(format!(
            "Directory is not a git repository: {}",
            path.display()
        ));
    }
    Ok(path)
}

pub(crate) fn validate_git_ref_input(raw: &str, label: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(format!("{label} cannot be empty"));
    }
    if trimmed.starts_with('-')
        || trimmed.contains("..")
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(format!("Invalid {label}: {trimmed}"));
    }
    Ok(trimmed.to_string())
}

pub(crate) fn resolve_git_commit(path: &Path, candidate: &str) -> Option<String> {
    let target = format!("{candidate}^{{commit}}");
    run_git(path, &["rev-parse", "--verify", "--quiet", &target])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_git_command_isolates_config_in_tests() {
        let dir = crate::test_support::tempdir().unwrap();
        let cmd = git_command(Some(dir.path()));
        assert_eq!(cmd.get_current_dir(), Some(dir.path()));
        let envs: std::collections::HashMap<_, _> = cmd
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.map(|s| s.to_string_lossy().into_owned()),
                )
            })
            .collect();
        assert_eq!(
            envs.get("GIT_CONFIG_GLOBAL").and_then(|v| v.as_deref()),
            Some("/dev/null")
        );
        assert_eq!(
            envs.get("GIT_CONFIG_SYSTEM").and_then(|v| v.as_deref()),
            Some("/dev/null")
        );
        assert!(
            envs.get("PATH")
                .and_then(|v| v.as_deref())
                .is_some_and(|p| !p.is_empty())
        );
        assert_eq!(envs.get("GIT_DIR"), Some(&None));
        assert_eq!(envs.get("GIT_WORK_TREE"), Some(&None));
        assert_eq!(envs.get("GIT_CONFIG"), Some(&None));
        assert_eq!(envs.get("GIT_CONFIG_COUNT"), Some(&None));
        assert_eq!(envs.get("GIT_CONFIG_PARAMETERS"), Some(&None));
    }

    #[test]
    fn test_git_command_hermetic_and_env_toggle() {
        assert!(!parse_hermetic_git_env(None));
        assert!(!parse_hermetic_git_env(Some("")));
        assert!(!parse_hermetic_git_env(Some("  ")));
        assert!(!parse_hermetic_git_env(Some("0")));
        assert!(!parse_hermetic_git_env(Some("false")));
        assert!(!parse_hermetic_git_env(Some("NO")));
        assert!(parse_hermetic_git_env(Some("1")));
        assert!(parse_hermetic_git_env(Some(" true ")));
        assert!(parse_hermetic_git_env(Some("yes")));

        let dir = crate::test_support::tempdir().unwrap();
        let cmd = git_command_hermetic(Some(dir.path()));
        assert_eq!(cmd.get_current_dir(), Some(dir.path()));
        let envs: std::collections::HashMap<_, _> = cmd
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.map(|s| s.to_string_lossy().into_owned()),
                )
            })
            .collect();
        assert_eq!(
            envs.get("GIT_CONFIG_GLOBAL").and_then(|v| v.as_deref()),
            Some("/dev/null")
        );
        assert_eq!(
            envs.get("GIT_CONFIG_SYSTEM").and_then(|v| v.as_deref()),
            Some("/dev/null")
        );
        assert_eq!(envs.get("GIT_DIR"), Some(&None));
        assert_eq!(envs.get("GIT_WORK_TREE"), Some(&None));
        assert_eq!(envs.get("GIT_CONFIG"), Some(&None));
        assert_eq!(envs.get("GIT_CONFIG_COUNT"), Some(&None));
        assert_eq!(envs.get("GIT_CONFIG_PARAMETERS"), Some(&None));

        let non_hermetic = build_git_command(None, false);
        let non_hermetic_envs: std::collections::HashMap<_, _> = non_hermetic
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.map(|s| s.to_string_lossy().into_owned()),
                )
            })
            .collect();
        assert!(!non_hermetic_envs.contains_key("GIT_CONFIG_GLOBAL"));
        assert!(!non_hermetic_envs.contains_key("GIT_CONFIG_SYSTEM"));
        assert!(!non_hermetic_envs.contains_key("SSH_AUTH_SOCK"));
    }

    #[test]
    fn test_build_git_command_with_env_does_not_override_ssh_auth_sock() {
        let dir = crate::test_support::tempdir().unwrap();
        let cmd = build_git_command_with_env(
            dir.path(),
            &["push", "-u", "origin", "HEAD"],
            &[("GIT_TERMINAL_PROMPT", "0")],
            false,
        );
        let envs: std::collections::HashMap<_, _> = cmd
            .get_envs()
            .map(|(k, v)| {
                (
                    k.to_string_lossy().into_owned(),
                    v.map(|s| s.to_string_lossy().into_owned()),
                )
            })
            .collect();
        assert!(!envs.contains_key("SSH_AUTH_SOCK"));
        assert_eq!(
            envs.get("GIT_TERMINAL_PROMPT").and_then(|v| v.as_deref()),
            Some("0")
        );
    }

    #[cfg(unix)]
    #[test]
    fn test_run_git_checked_with_env_preserves_ssh_stderr_on_failure() {
        use std::os::unix::fs::PermissionsExt;

        let dir = crate::test_support::tempdir().unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir_all(&repo).unwrap();

        assert!(
            git_command(Some(&repo))
                .args(["init", "-b", "main"])
                .output()
                .unwrap()
                .status
                .success()
        );
        assert!(
            git_command(Some(&repo))
                .args([
                    "remote",
                    "add",
                    "origin",
                    "ssh://git@example.com/acme/repo.git"
                ])
                .output()
                .unwrap()
                .status
                .success()
        );

        let ssh_stub = dir.path().join("ssh-fail.sh");
        std::fs::write(
            &ssh_stub,
            "#!/bin/sh\necho 'git@example.com: Permission denied (publickey).' >&2\nexit 255\n",
        )
        .unwrap();
        let mut perms = std::fs::metadata(&ssh_stub).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&ssh_stub, perms).unwrap();

        let err = run_git_checked_with_env(
            &repo,
            &["ls-remote", "--heads", "origin", "refs/heads/main"],
            &[("GIT_SSH_COMMAND", ssh_stub.to_str().unwrap())],
        )
        .unwrap_err();
        assert!(err.contains("Permission denied (publickey)."));
        assert!(err.contains("Could not read from remote repository."));
    }
}
