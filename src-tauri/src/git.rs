use serde::Serialize;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GitInfo {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub is_detached: bool,
}

impl GitInfo {
    fn not_a_repo() -> Self {
        Self {
            is_repo: false,
            branch: None,
            is_detached: false,
        }
    }
}

fn run_git(path: &Path, args: &[&str]) -> Option<String> {
    let output = git_command(Some(path)).args(args).output().ok()?;

    if !output.status.success() {
        return None;
    }

    let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if text.is_empty() { None } else { Some(text) }
}

/// Detects whether `folder_path` is inside a Git working tree and returns the current branch name.
pub fn get_git_info(folder_path: &str) -> GitInfo {
    let path = Path::new(folder_path);
    if !path.is_dir() {
        return GitInfo::not_a_repo();
    }

    let is_inside_work_tree = run_git(path, &["rev-parse", "--is-inside-work-tree"])
        .map(|s| s == "true")
        .unwrap_or(false);

    if !is_inside_work_tree {
        return GitInfo::not_a_repo();
    }

    if let Some(branch) = run_git(path, &["symbolic-ref", "--short", "HEAD"]) {
        return GitInfo {
            is_repo: true,
            branch: Some(branch),
            is_detached: false,
        };
    }

    let detached_commit = run_git(path, &["rev-parse", "--short", "HEAD"]);
    GitInfo {
        is_repo: true,
        branch: detached_commit,
        is_detached: true,
    }
}

/// Returns the full HEAD commit SHA for a git worktree, if available.
pub fn get_head_commit(folder_path: &str) -> Option<String> {
    let path = Path::new(folder_path);
    if !path.is_dir() {
        return None;
    }
    run_git(path, &["rev-parse", "HEAD"])
}

fn run_git_raw(path: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let output = git_command(Some(path)).args(args).output().ok()?;
    if !output.status.success() {
        return None;
    }
    Some(output.stdout)
}

/// Captures the combined git diff (tracked changes since `base_commit` or `HEAD`, plus untracked files).
pub fn capture_worktree_diff(folder_path: &str, base_commit: Option<&str>) -> String {
    let path = Path::new(folder_path);
    if !path.is_dir() {
        return String::new();
    }

    let mut out = String::new();
    let diff_target = base_commit
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("HEAD");

    let tracked = run_git_raw(path, &["diff", "--no-color", diff_target])
        .or_else(|| run_git_raw(path, &["diff", "--no-color"]));
    if let Some(bytes) = tracked {
        let text = String::from_utf8_lossy(&bytes);
        if !text.trim().is_empty() {
            out.push_str(&text);
            if !out.ends_with('\n') {
                out.push('\n');
            }
        }
    }

    if let Some(untracked_raw) = run_git_raw(
        path,
        &[
            "-c",
            "core.quotePath=false",
            "ls-files",
            "-z",
            "--others",
            "--exclude-standard",
        ],
    ) {
        for raw_rel in untracked_raw.split(|&b| b == 0).filter(|s| !s.is_empty()) {
            #[cfg(unix)]
            let full = {
                use std::os::unix::ffi::OsStrExt;
                path.join(std::ffi::OsStr::from_bytes(raw_rel))
            };
            #[cfg(not(unix))]
            let full = {
                let Ok(s) = std::str::from_utf8(raw_rel) else {
                    continue;
                };
                path.join(s)
            };
            let rel = String::from_utf8_lossy(raw_rel);
            let Ok(meta) = std::fs::metadata(&full) else {
                continue;
            };
            if !meta.is_file() || meta.len() > 256 * 1024 {
                continue;
            }
            let Ok(bytes) = std::fs::read(&full) else {
                continue;
            };
            if bytes.contains(&0) {
                continue;
            }
            let content = String::from_utf8_lossy(&bytes);
            let lines: Vec<&str> = content.lines().collect();
            let line_count = lines.len();
            out.push_str(&format!(
                "diff --git a/{rel} b/{rel}\nnew file mode 100644\n--- /dev/null\n+++ b/{rel}\n@@ -0,0 +1,{line_count} @@\n"
            ));
            for line in lines {
                out.push('+');
                out.push_str(line);
                out.push('\n');
            }
        }
    }

    out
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

fn is_hermetic_git_enabled() -> bool {
    cfg!(test)
        || HERMETIC_GIT_PROCESS_OVERRIDE.load(Ordering::SeqCst)
        || parse_hermetic_git_env(std::env::var(HERMETIC_GIT_ENV).ok().as_deref())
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
pub(crate) fn git_command(cwd: Option<&Path>) -> Command {
    build_git_command(cwd, is_hermetic_git_enabled())
}

/// Resolves an active SSH_AUTH_SOCK, falling back to standard 1Password SSH agent sockets on macOS/Linux.
pub fn resolve_ssh_auth_sock() -> Option<String> {
    if let Ok(sock) = std::env::var("SSH_AUTH_SOCK") {
        let trimmed = sock.trim();
        if !trimmed.is_empty() && Path::new(trimmed).exists() {
            return Some(trimmed.to_string());
        }
    }
    if let Some(home) = std::env::var_os("HOME").map(std::path::PathBuf::from) {
        let candidates = [
            home.join("Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock"),
            home.join(".1password/agent.sock"),
        ];
        for c in candidates {
            if c.exists() {
                return Some(c.to_string_lossy().into_owned());
            }
        }
    }
    None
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

fn run_git_checked_with_env(
    path: &Path,
    args: &[&str],
    extra_env: &[(&str, &str)],
) -> Result<String, String> {
    let mut cmd = git_command(Some(path));
    cmd.args(args);
    for (k, v) in extra_env {
        cmd.env(k, v);
    }
    if !is_hermetic_git_enabled()
        && let Some(sock) = resolve_ssh_auth_sock()
    {
        cmd.env("SSH_AUTH_SOCK", sock);
    }

    let output = cmd.output().map_err(|e| {
        format!(
            "Failed to execute `git {}` in `{}`: {e}",
            args.join(" "),
            path.display()
        )
    })?;
    format_git_command_output(args, path, &output)
}

fn run_git_checked(path: &Path, args: &[&str]) -> Result<String, String> {
    run_git_checked_with_env(path, args, &[])
}

/// Stages all changes (tracked and untracked) in the worktree.
pub fn stage_all(folder_path: &str) -> Result<(), String> {
    run_git_checked(Path::new(folder_path), &["add", "-A"]).map(|_| ())
}

/// Returns true if there are staged changes ready to commit.
pub fn has_staged_changes(folder_path: &str) -> Result<bool, String> {
    let output = git_command(Some(Path::new(folder_path)))
        .args(["diff", "--cached", "--quiet"])
        .output()
        .map_err(|e| format!("Failed to execute git diff --cached --quiet: {e}"))?;
    match output.status.code() {
        Some(0) => Ok(false),
        Some(1) => Ok(true),
        other => {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            Err(format!(
                "git diff --cached --quiet failed (exit {:?}): {stderr}",
                other
            ))
        }
    }
}

/// Returns `(git status --short, truncated git diff --cached)` for commit summarization.
pub fn get_staged_status_and_diff(
    folder_path: &str,
    max_diff_chars: usize,
) -> Result<(String, String), String> {
    let path = Path::new(folder_path);
    let status = run_git_checked(path, &["status", "--short"])?;
    let raw_diff = run_git_raw(path, &["diff", "--cached"])
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
        .unwrap_or_default();
    let diff =
        crate::text::truncate_with_notice(&raw_diff, max_diff_chars, "\n... [diff truncated]");
    Ok((status, diff))
}

/// Creates a commit with the provided message.
pub fn commit_with_message(folder_path: &str, message: &str) -> Result<String, String> {
    run_git_checked(Path::new(folder_path), &["commit", "-m", message])
}

/// Pushes current HEAD to `origin` and sets upstream tracking if needed.
pub fn push_head_with_upstream(folder_path: &str) -> Result<String, String> {
    run_git_checked(Path::new(folder_path), &["push", "-u", "origin", "HEAD"])
}

/// Returns true if the `origin` remote URL uses SSH rather than HTTP(S).
pub fn origin_uses_ssh(folder_path: &str) -> bool {
    let Some(url) = run_git(Path::new(folder_path), &["remote", "get-url", "origin"]) else {
        return false;
    };
    let lower = url.trim().to_lowercase();
    !lower.starts_with("http://") && !lower.starts_with("https://") && !lower.starts_with("file://")
}

/// Checks whether the SSH agent (`ssh-add -l`) currently has unlocked identities available.
/// Returns `Ok(true)` if keys are listed, `Ok(false)` if locked/no identities, or `Err` on spawn failure.
pub fn check_ssh_agent_ready() -> Result<(bool, String), String> {
    let mut cmd = Command::new("ssh-add");
    cmd.arg("-l").env("PATH", augmented_git_path_env());
    if let Some(sock) = resolve_ssh_auth_sock() {
        cmd.env("SSH_AUTH_SOCK", sock);
    }
    let output = cmd
        .output()
        .map_err(|e| format!("Failed to run `ssh-add -l`: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let detail = match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("{stdout}\n{stderr}"),
        (false, true) => stdout,
        (true, false) => stderr,
        (true, true) => String::new(),
    };
    Ok((output.status.success(), detail))
}

/// If the worktree has `.husky/` hooks that reference `.husky/_/husky.sh` (which is gitignored)
/// and `.husky/_/` is missing in the worktree, copies `.husky/_/` from the main repository if present.
/// Returns `Some(message)` if copied so the caller can log it.
pub fn ensure_husky_worktree_support(folder_path: &str) -> Option<String> {
    let wt = Path::new(folder_path);
    let wt_husky = wt.join(".husky");
    let wt_helper = wt_husky.join("_/husky.sh");
    if !wt_husky.is_dir() || wt_helper.is_file() {
        return None;
    }

    let common_dir = run_git(wt, &["rev-parse", "--git-common-dir"])?;
    let common_path = {
        let p = Path::new(&common_dir);
        if p.is_absolute() {
            p.to_path_buf()
        } else {
            wt.join(p)
        }
    };
    let main_repo_root = common_path.parent()?;
    let main_underscore = main_repo_root.join(".husky/_");
    if !main_underscore.is_dir() {
        return None;
    }

    let wt_underscore = wt_husky.join("_");
    if std::fs::create_dir_all(&wt_underscore).is_err() {
        return None;
    }
    let entries = std::fs::read_dir(&main_underscore).ok()?;
    let mut copied = 0usize;
    for entry in entries.flatten() {
        let src = entry.path();
        if src.is_file() {
            let dst = wt_underscore.join(entry.file_name());
            if std::fs::copy(&src, &dst).is_ok() {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    if let Ok(meta) = std::fs::metadata(&src) {
                        let _ = std::fs::set_permissions(&dst, meta.permissions());
                    } else {
                        let _ =
                            std::fs::set_permissions(&dst, std::fs::Permissions::from_mode(0o755));
                    }
                }
                copied += 1;
            }
        }
    }
    if copied > 0 {
        Some(format!(
            "Copied {copied} Husky helper file(s) from `{}` into worktree `.husky/_/`.\n",
            main_underscore.display()
        ))
    } else {
        None
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrTemplateInfo {
    pub name: String,
    pub relative_path: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GithubWorkflowInfo {
    pub name: String,
    pub relative_path: String,
    pub filename: String,
}

fn parse_github_workflow_name(yaml_content: &str) -> Option<String> {
    for raw_line in yaml_content.lines() {
        let trimmed_end = raw_line.trim_end();
        if trimmed_end.is_empty()
            || trimmed_end == "---"
            || trimmed_end.starts_with('#')
            || trimmed_end.starts_with(char::is_whitespace)
        {
            continue;
        }
        let Some(rest) = trimmed_end.strip_prefix("name:") else {
            continue;
        };
        let mut value = rest.trim();
        if value.is_empty() || value.starts_with('#') {
            return None;
        }
        if let Some(quoted) = value.strip_prefix('"') {
            if let Some(end_idx) = quoted.find('"') {
                value = &quoted[..end_idx];
            } else {
                value = quoted;
            }
        } else if let Some(quoted) = value.strip_prefix('\'') {
            if let Some(end_idx) = quoted.find('\'') {
                value = &quoted[..end_idx];
            } else {
                value = quoted;
            }
        } else if let Some((before_comment, _)) = value.split_once(" #") {
            value = before_comment.trim();
        }
        let cleaned = value.trim();
        if !cleaned.is_empty() {
            return Some(cleaned.to_string());
        }
    }
    None
}

/// Scans `.github/workflows` in `repo_path` and returns selectable GitHub Actions workflow files.
pub fn list_github_workflows(repo_path: &str) -> Vec<GithubWorkflowInfo> {
    let workflows_dir = Path::new(repo_path).join(".github/workflows");
    let Ok(entries) = std::fs::read_dir(&workflows_dir) else {
        return Vec::new();
    };
    let mut files: Vec<String> = entries
        .filter_map(|e| e.ok())
        .filter(|e| e.path().is_file())
        .filter_map(|e| {
            let fname = e.file_name().to_string_lossy().into_owned();
            let lower = fname.to_lowercase();
            if lower.ends_with(".yml") || lower.ends_with(".yaml") {
                Some(fname)
            } else {
                None
            }
        })
        .collect();
    files.sort_by_key(|f| f.to_lowercase());

    files
        .into_iter()
        .map(|filename| {
            let relative_path = format!(".github/workflows/{filename}");
            let parsed_name = std::fs::read_to_string(workflows_dir.join(&filename))
                .ok()
                .and_then(|content| parse_github_workflow_name(&content));
            GithubWorkflowInfo {
                name: parsed_name.unwrap_or_else(|| filename.clone()),
                relative_path,
                filename,
            }
        })
        .collect()
}

/// Scans standard GitHub PR template locations in `repo_path` and returns found templates.
pub fn list_pr_templates(repo_path: &str) -> Vec<PrTemplateInfo> {
    let root = Path::new(repo_path);
    if !root.is_dir() {
        return Vec::new();
    }

    let mut results = Vec::new();
    let mut seen = std::collections::HashSet::new();

    let single_candidates = [
        ".github/pull_request_template.md",
        ".github/PULL_REQUEST_TEMPLATE.md",
        "docs/pull_request_template.md",
        "docs/PULL_REQUEST_TEMPLATE.md",
        "pull_request_template.md",
        "PULL_REQUEST_TEMPLATE.md",
    ];
    for rel in single_candidates {
        let full = root.join(rel);
        if full.is_file() {
            let key = rel.to_lowercase();
            if seen.insert(key) {
                results.push(PrTemplateInfo {
                    name: rel.to_string(),
                    relative_path: rel.to_string(),
                });
            }
        }
    }

    let dir_candidates = [
        ".github/PULL_REQUEST_TEMPLATE",
        "docs/PULL_REQUEST_TEMPLATE",
    ];
    for dir_rel in dir_candidates {
        let dir_path = root.join(dir_rel);
        if let Ok(entries) = std::fs::read_dir(&dir_path) {
            let mut files: Vec<String> = entries
                .filter_map(|e| e.ok())
                .filter(|e| e.path().is_file())
                .filter_map(|e| {
                    let fname = e.file_name().to_string_lossy().into_owned();
                    if fname.to_lowercase().ends_with(".md") {
                        Some(format!("{dir_rel}/{fname}"))
                    } else {
                        None
                    }
                })
                .collect();
            files.sort();
            for rel in files {
                let key = rel.to_lowercase();
                if seen.insert(key) {
                    let display = rel.rsplit('/').next().unwrap_or(&rel).to_string();
                    results.push(PrTemplateInfo {
                        name: format!("{display} ({dir_rel})"),
                        relative_path: rel,
                    });
                }
            }
        }
    }

    results
}

/// Reads a PR template file relative to `repo_path`, guarding against path traversal.
pub fn read_pr_template(repo_path: &str, relative_path: &str) -> Result<String, String> {
    let root = Path::new(repo_path)
        .canonicalize()
        .map_err(|e| format!("Invalid repository path: {e}"))?;
    let target = root
        .join(relative_path)
        .canonicalize()
        .map_err(|e| format!("PR template '{relative_path}' not found: {e}"))?;
    if !target.starts_with(&root) {
        return Err("PR template path must be inside the repository".to_string());
    }
    std::fs::read_to_string(&target)
        .map_err(|e| format!("Failed to read PR template '{relative_path}': {e}"))
}

/// Returns true if `branch` exists on `origin` remote.
pub fn is_branch_pushed_to_origin(folder_path: &str, branch: &str) -> Result<bool, String> {
    let ref_name = format!("refs/heads/{branch}");
    let out = run_git_checked(
        Path::new(folder_path),
        &["ls-remote", "--heads", "origin", &ref_name],
    )?;
    Ok(!out.trim().is_empty())
}

/// Ensures `branch` exists on `origin` and has no unpushed local commits ahead of `origin/{branch}`.
pub fn ensure_branch_pushed_without_unpushed_commits(
    folder_path: &str,
    branch: &str,
) -> Result<(), String> {
    let path = Path::new(folder_path);
    let ref_name = format!("refs/heads/{branch}");
    let ls_out = run_git_checked(path, &["ls-remote", "--heads", "origin", &ref_name])?;
    let remote_sha = ls_out
        .lines()
        .find_map(|line| line.split_whitespace().next())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            format!(
                "Branch '{branch}' is not pushed to origin yet. Add or run a Commit & Push step before Update PR Description."
            )
        })?;

    let local_sha = run_git_checked(path, &["rev-parse", "HEAD"])?;
    let local_sha = local_sha.trim();
    if local_sha == remote_sha {
        return Ok(());
    }

    let remote_commit_arg = format!("{remote_sha}^{{commit}}");
    let remote_known_locally = git_command(Some(path))
        .args(["cat-file", "-e", &remote_commit_arg])
        .output()
        .is_ok_and(|o| o.status.success());

    if remote_known_locally {
        let is_behind = git_command(Some(path))
            .args(["merge-base", "--is-ancestor", "HEAD", remote_sha])
            .output()
            .is_ok_and(|o| o.status.success());
        if is_behind {
            return Ok(());
        }

        let ahead_range = format!("{remote_sha}..HEAD");
        if let Ok(count_raw) = run_git_checked(path, &["rev-list", "--count", &ahead_range])
            && let Ok(count) = count_raw.trim().parse::<usize>()
            && count > 0
        {
            return Err(format!(
                "Branch '{branch}' has {count} unpushed commit(s). Push your changes before updating the PR description."
            ));
        }

        return Err(format!(
            "Branch '{branch}' has unpushed commits that differ from origin/{branch}. Push your changes before updating the PR description."
        ));
    }

    let tracking_ref = format!("refs/remotes/origin/{branch}");
    let has_tracking_ref = git_command(Some(path))
        .args(["show-ref", "--verify", "--quiet", &tracking_ref])
        .output()
        .is_ok_and(|o| o.status.success());

    if has_tracking_ref {
        let ahead_range = format!("{tracking_ref}..HEAD");
        let count_raw = run_git_checked(path, &["rev-list", "--count", &ahead_range])?;
        let count = count_raw.trim().parse::<usize>().unwrap_or(0);
        if count == 0 {
            return Ok(());
        }
        return Err(format!(
            "Branch '{branch}' has {count} unpushed commit(s). Push your changes before updating the PR description."
        ));
    }

    Err(format!(
        "Branch '{branch}' has unpushed commits relative to origin/{branch}. Push your changes before updating the PR description."
    ))
}

fn resolve_base_branch_candidates(path: &Path, base_branch: &str) -> Vec<String> {
    let mut candidates = vec![base_branch.to_string()];

    if base_branch == "main" || base_branch == "master" {
        if let Some(origin_head) = run_git(
            path,
            &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
        ) {
            let trimmed = origin_head
                .strip_prefix("origin/")
                .unwrap_or(&origin_head)
                .trim();
            if !trimmed.is_empty() && !candidates.iter().any(|c| c == trimmed) {
                candidates.push(trimmed.to_string());
            }
        }
        let alt = if base_branch == "main" {
            "master"
        } else {
            "main"
        };
        if !candidates.iter().any(|c| c == alt) {
            candidates.push(alt.to_string());
        }
    }

    candidates
}

/// Resolves the effective base branch (falling back from `main` <-> `master` or `origin/HEAD` when using default)
/// and returns `(resolved_base_branch, commit_log_since_base)`.
pub fn get_commit_log_since_base(
    folder_path: &str,
    base_branch: &str,
    max_chars: usize,
) -> Result<(String, String), String> {
    let path = Path::new(folder_path);
    let candidates = resolve_base_branch_candidates(path, base_branch);

    let mut last_err = String::new();
    for cand in &candidates {
        for rev in [cand.clone(), format!("origin/{cand}")] {
            let range = format!("{rev}..HEAD");
            match run_git_checked(path, &["log", &range, "--pretty=format:%h %s%n%b"]) {
                Ok(raw) => {
                    let log = crate::text::truncate_with_notice(
                        raw.trim(),
                        max_chars,
                        "\n... [commit log truncated]",
                    );
                    return Ok((cand.clone(), log));
                }
                Err(err) => {
                    last_err = err;
                }
            }
        }
    }

    Err(format!(
        "Failed to read git log against candidate base branches ({}): {last_err}",
        candidates.join(", ")
    ))
}

/// Resolves the effective base branch and returns `(resolved_base_branch, branch_diff_since_base)`.
/// Includes `git diff --stat` followed by the unified diff (truncated to `max_chars`).
pub fn get_diff_since_base(
    folder_path: &str,
    base_branch: &str,
    max_chars: usize,
) -> Result<(String, String), String> {
    let path = Path::new(folder_path);
    let candidates = resolve_base_branch_candidates(path, base_branch);

    let mut last_err = String::new();
    for cand in &candidates {
        for rev in [cand.clone(), format!("origin/{cand}")] {
            let triple_dot = format!("{rev}...HEAD");
            let double_dot = format!("{rev}..HEAD");
            let range = if git_command(Some(path))
                .args(["rev-parse", "--verify", "--quiet", &rev])
                .output()
                .is_ok_and(|o| o.status.success())
            {
                if git_command(Some(path))
                    .args(["merge-base", &rev, "HEAD"])
                    .output()
                    .is_ok_and(|o| o.status.success())
                {
                    triple_dot
                } else {
                    double_dot
                }
            } else {
                continue;
            };

            match (
                run_git_checked(path, &["diff", "--stat", &range]),
                run_git_checked(path, &["diff", &range]),
            ) {
                (Ok(stat), Ok(diff)) => {
                    let stat_trimmed = stat.trim();
                    let diff_trimmed = diff.trim();
                    let combined = match (stat_trimmed.is_empty(), diff_trimmed.is_empty()) {
                        (true, true) => String::new(),
                        (false, true) => stat_trimmed.to_string(),
                        (true, false) => diff_trimmed.to_string(),
                        (false, false) => format!("{stat_trimmed}\n\n{diff_trimmed}"),
                    };
                    let out = crate::text::truncate_with_notice(
                        &combined,
                        max_chars,
                        "\n... [diff truncated]",
                    );
                    return Ok((cand.clone(), out));
                }
                (Err(err), _) | (_, Err(err)) => {
                    last_err = err;
                }
            }
        }
    }

    Err(format!(
        "Failed to read git diff against candidate base branches ({}): {last_err}",
        candidates.join(", ")
    ))
}

fn sort_branch_names(branches: &mut [String]) {
    branches.sort_by(|a, b| {
        let rank = |s: &str| match s {
            "main" => 0,
            "master" => 1,
            _ => 2,
        };
        rank(a).cmp(&rank(b)).then_with(|| a.cmp(b))
    });
}

fn ensure_git_work_tree(repo_path: &str) -> Result<&Path, String> {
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

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PullSyncErrorKind {
    DetachedHead,
    MissingUpstream,
    FetchError,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PullStatus {
    pub has_uncommitted_changes: bool,
    pub uncommitted_files: Vec<String>,
    pub behind_count: usize,
    pub sync_error_kind: Option<PullSyncErrorKind>,
    pub sync_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct BranchSyncStatus {
    behind_count: usize,
    sync_error_kind: Option<PullSyncErrorKind>,
    sync_error: Option<String>,
}

impl BranchSyncStatus {
    fn synced(behind_count: usize) -> Self {
        Self {
            behind_count,
            sync_error_kind: None,
            sync_error: None,
        }
    }

    fn error(kind: PullSyncErrorKind, message: impl Into<String>) -> Self {
        Self {
            behind_count: 0,
            sync_error_kind: Some(kind),
            sync_error: Some(message.into()),
        }
    }
}

fn parse_porcelain_z_paths(raw: &[u8]) -> Vec<String> {
    let mut files = Vec::new();
    let mut parts = raw.split(|&b| b == 0).filter(|s| !s.is_empty());
    while let Some(entry) = parts.next() {
        if entry.len() <= 3 {
            continue;
        }
        let x = entry[0];
        let y = entry[1];
        let path = String::from_utf8_lossy(&entry[3..]).trim().to_string();
        if !path.is_empty() {
            files.push(path);
        }
        // Renames/copies emit an extra NUL-terminated source path immediately after the target path.
        if matches!(x, b'R' | b'C') || matches!(y, b'R' | b'C') {
            let _ = parts.next();
        }
    }
    files
}

/// Lists local branch names (`refs/heads/*`), sorted with `main` first, then `master`, then alphabetically.
pub fn list_local_branches(repo_path: &str) -> Result<Vec<String>, String> {
    let path = ensure_git_work_tree(repo_path)?;
    let raw = run_git_checked(
        path,
        &["for-each-ref", "--format=%(refname:short)", "refs/heads"],
    )?;

    let mut seen = std::collections::HashSet::new();
    let mut branches: Vec<String> = raw
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
                return None;
            }
            Some(trimmed.to_string())
        })
        .collect();

    sort_branch_names(&mut branches);
    Ok(branches)
}

fn get_uncommitted_files(path: &Path) -> Result<Vec<String>, String> {
    let output = git_command(Some(path))
        .args(["status", "--porcelain=v1", "-z", "--untracked-files=no"])
        .output()
        .map_err(|e| format!("Failed to execute `git status`: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("`git status` failed: {stderr}"));
    }

    Ok(parse_porcelain_z_paths(&output.stdout))
}

fn format_git_fetch_error(remote: &str, output: &std::process::Output) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let detail = if !stderr.is_empty() {
        stderr
    } else if !stdout.is_empty() {
        stdout
    } else {
        let code = output
            .status
            .code()
            .map(|c| c.to_string())
            .unwrap_or_else(|| "signal".to_string());
        format!("git fetch exited with {code}")
    };
    let compact = detail
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let summary = crate::text::truncate_with_notice(&compact, 220, "...");
    format!("Failed to fetch from '{remote}': {summary}")
}

fn check_branch_sync_status(path: &Path) -> BranchSyncStatus {
    let Some(branch) = run_git(path, &["symbolic-ref", "--short", "HEAD"]) else {
        return BranchSyncStatus::error(
            PullSyncErrorKind::DetachedHead,
            "HEAD is detached. Switch to a local branch to sync with origin.",
        );
    };

    let remote = run_git(
        path,
        &["config", "--get", &format!("branch.{branch}.remote")],
    );
    let merge_ref = run_git(
        path,
        &["config", "--get", &format!("branch.{branch}.merge")],
    );
    let (Some(remote), Some(merge_ref)) = (remote, merge_ref) else {
        return BranchSyncStatus::error(
            PullSyncErrorKind::MissingUpstream,
            format!("Branch '{branch}' has no upstream tracking branch."),
        );
    };

    if remote != "." {
        let mut fetch_args = vec!["fetch", "--no-tags", &remote];
        if let Some(remote_branch) = merge_ref.strip_prefix("refs/heads/") {
            fetch_args.push(remote_branch);
        }
        let mut cmd = git_command(Some(path));
        cmd.args(&fetch_args).env("GIT_TERMINAL_PROMPT", "0");
        if !is_hermetic_git_enabled()
            && let Some(sock) = resolve_ssh_auth_sock()
        {
            cmd.env("SSH_AUTH_SOCK", sock);
        }
        match cmd.output() {
            Ok(output) if output.status.success() => {}
            Ok(output) => {
                return BranchSyncStatus::error(
                    PullSyncErrorKind::FetchError,
                    format_git_fetch_error(&remote, &output),
                );
            }
            Err(e) => {
                return BranchSyncStatus::error(
                    PullSyncErrorKind::FetchError,
                    format!("Failed to fetch from '{remote}': {e}"),
                );
            }
        }
    }

    let Some(upstream) = run_git(
        path,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    ) else {
        return BranchSyncStatus::error(
            PullSyncErrorKind::MissingUpstream,
            format!("Branch '{branch}' has no upstream tracking branch."),
        );
    };

    let range = if resolve_git_commit(path, "HEAD").is_some() {
        format!("HEAD..{upstream}")
    } else {
        upstream.clone()
    };

    match run_git_checked(path, &["rev-list", "--count", &range]) {
        Ok(raw) => match raw.trim().parse::<usize>() {
            Ok(count) => BranchSyncStatus::synced(count),
            Err(e) => BranchSyncStatus::error(
                PullSyncErrorKind::FetchError,
                format!("Failed to parse behind commit count for '{branch}': {e}"),
            ),
        },
        Err(err) => BranchSyncStatus::error(
            PullSyncErrorKind::FetchError,
            format!("Failed to compare '{branch}' with '{upstream}': {err}"),
        ),
    }
}

/// Detects uncommitted tracked, staged, or unmerged changes that can interrupt `git pull`,
/// and compares the current branch with its upstream remote to report behind count and sync errors.
pub fn get_pull_status(repo_path: &str) -> Result<PullStatus, String> {
    let path = ensure_git_work_tree(repo_path)?;
    let uncommitted_files = get_uncommitted_files(path)?;
    let sync_status = check_branch_sync_status(path);

    Ok(PullStatus {
        has_uncommitted_changes: !uncommitted_files.is_empty(),
        uncommitted_files,
        behind_count: sync_status.behind_count,
        sync_error_kind: sync_status.sync_error_kind,
        sync_error: sync_status.sync_error,
    })
}

/// Switches the working tree to an existing local branch (`refs/heads/<branch>`).
pub fn switch_local_branch(repo_path: &str, branch: &str) -> Result<(), String> {
    let path = ensure_git_work_tree(repo_path)?;
    let trimmed = branch.trim();
    if trimmed.is_empty() {
        return Err("Branch name cannot be empty".to_string());
    }
    if trimmed.starts_with('-') {
        return Err(format!("Invalid branch name: '{trimmed}'"));
    }

    let ref_name = format!("refs/heads/{trimmed}");
    let status = git_command(Some(path))
        .args(["show-ref", "--verify", "--quiet", &ref_name])
        .status()
        .map_err(|e| format!("Failed to verify local branch '{trimmed}': {e}"))?;
    if !status.success() {
        return Err(format!("Local branch '{trimmed}' does not exist"));
    }

    run_git_checked(path, &["switch", "--", trimmed]).map(|_| ())
}

/// Runs `git pull` in `repo_path` after verifying no uncommitted changes block pulling.
pub fn pull_current_branch(repo_path: &str) -> Result<String, String> {
    let path = ensure_git_work_tree(repo_path)?;
    let uncommitted_files = get_uncommitted_files(path)?;
    if !uncommitted_files.is_empty() {
        return Err(format!(
            "Cannot pull while there are uncommitted changes ({}). Commit or stash your changes first.",
            uncommitted_files.join(", ")
        ));
    }

    run_git_checked_with_env(path, &["pull"], &[("GIT_TERMINAL_PROMPT", "0")])
}

/// Fetches updates from `origin` non-interactively (`GIT_TERMINAL_PROMPT=0`), pruning deleted remote refs.
pub fn fetch_origin(repo_path: &str) -> Result<(), String> {
    let path = ensure_git_work_tree(repo_path)?;
    run_git_checked_with_env(
        path,
        &["fetch", "--prune", "origin"],
        &[("GIT_TERMINAL_PROMPT", "0")],
    )
    .map(|_| ())
}

/// Fetches `branch` from `origin` non-interactively (`GIT_TERMINAL_PROMPT=0`), updates
/// `refs/remotes/origin/<branch>`, and returns the resolved commit SHA.
pub fn fetch_origin_branch(repo_path: &str, branch: &str) -> Result<String, String> {
    let path = ensure_git_work_tree(repo_path)?;
    let valid_branch = validate_git_ref_input(branch, "remote branch")?;
    let remote_branch = valid_branch
        .strip_prefix("origin/")
        .unwrap_or(valid_branch.as_str());
    if remote_branch.is_empty() {
        return Err("remote branch cannot be empty".to_string());
    }
    let refspec = format!("+refs/heads/{remote_branch}:refs/remotes/origin/{remote_branch}");
    run_git_checked_with_env(
        path,
        &["fetch", "origin", &refspec],
        &[("GIT_TERMINAL_PROMPT", "0")],
    )?;
    let full_ref = format!("refs/remotes/origin/{remote_branch}");
    resolve_git_commit(path, &full_ref)
        .ok_or_else(|| format!("Remote ref '{full_ref}' could not be resolved after fetch"))
}

/// Lists cached remote `origin/*` branch names (stripped of `origin/`), sorted with
/// `main` first, then `master`, then alphabetically. Does not hit the network.
pub fn list_remote_branches(repo_path: &str) -> Vec<String> {
    let path = Path::new(repo_path);
    if !path.is_dir() {
        return Vec::new();
    }
    let Some(raw) = run_git(
        path,
        &[
            "for-each-ref",
            "--format=%(refname:short)",
            "refs/remotes/origin",
        ],
    ) else {
        return Vec::new();
    };

    let mut seen = std::collections::HashSet::new();
    let mut branches: Vec<String> = raw
        .lines()
        .filter_map(|line| {
            let trimmed = line.trim();
            let name = trimmed.strip_prefix("origin/")?;
            if name.is_empty() || name == "HEAD" {
                return None;
            }
            if seen.insert(name.to_string()) {
                Some(name.to_string())
            } else {
                None
            }
        })
        .collect();

    sort_branch_names(&mut branches);
    branches
}

fn validate_git_ref_input(raw: &str, label: &str) -> Result<String, String> {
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

fn resolve_git_commit(path: &Path, candidate: &str) -> Option<String> {
    let target = format!("{candidate}^{{commit}}");
    run_git(path, &["rev-parse", "--verify", "--quiet", &target])
}

fn resolve_pr_base_commit(path: &Path, base_ref: Option<&str>) -> Result<String, String> {
    if let Some(raw) = base_ref.map(str::trim).filter(|s| !s.is_empty()) {
        let valid = validate_git_ref_input(raw, "base branch")?;
        let mut candidates = Vec::new();
        if let Some(stripped) = valid.strip_prefix("origin/") {
            candidates.push(valid.clone());
            if !stripped.is_empty() {
                candidates.push(stripped.to_string());
            }
        } else {
            candidates.push(format!("origin/{valid}"));
            candidates.push(valid.clone());
        }
        return candidates
            .iter()
            .find_map(|cand| resolve_git_commit(path, cand))
            .ok_or_else(|| format!("Base branch '{valid}' not found in repository"));
    }

    let mut candidates = Vec::new();
    if let Some(origin_head) = run_git(
        path,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    ) {
        let trimmed = origin_head.trim();
        if !trimmed.is_empty() {
            candidates.push(trimmed.to_string());
            if let Some(stripped) = trimmed.strip_prefix("origin/")
                && !stripped.is_empty()
                && !candidates.iter().any(|c| c == stripped)
            {
                candidates.push(stripped.to_string());
            }
        }
    }
    for fallback in ["origin/main", "main", "origin/master", "master"] {
        if !candidates.iter().any(|c| c == fallback) {
            candidates.push(fallback.to_string());
        }
    }

    candidates
        .iter()
        .find_map(|cand| resolve_git_commit(path, cand))
        .ok_or_else(|| {
            "Could not resolve a base branch (tried origin/HEAD, main, master)".to_string()
        })
}

fn resolve_pr_head_commit(path: &Path, head_ref: Option<&str>) -> Result<String, String> {
    if let Some(raw) = head_ref.map(str::trim).filter(|s| !s.is_empty()) {
        let valid = validate_git_ref_input(raw, "head branch")?;
        let mut candidates = vec![valid.clone()];
        if !valid.starts_with("origin/") {
            candidates.push(format!("origin/{valid}"));
        }
        return candidates
            .iter()
            .find_map(|cand| resolve_git_commit(path, cand))
            .ok_or_else(|| format!("Head branch '{valid}' not found in repository"));
    }

    resolve_git_commit(path, "HEAD")
        .ok_or_else(|| "Could not resolve HEAD commit in repository".to_string())
}

/// Returns the unified `git diff` for a pull request (`base...head`) inside `folder_path`.
pub fn get_pr_diff(
    folder_path: &str,
    base_ref: Option<&str>,
    head_ref: Option<&str>,
) -> Result<String, String> {
    let path = Path::new(folder_path);
    if !path.is_dir() {
        return Err(format!(
            "Repository directory does not exist: {folder_path}"
        ));
    }

    let is_inside_work_tree = run_git(path, &["rev-parse", "--is-inside-work-tree"])
        .map(|s| s == "true")
        .unwrap_or(false);
    if !is_inside_work_tree {
        return Err(format!("Path is not a git repository: {folder_path}"));
    }

    let base_sha = resolve_pr_base_commit(path, base_ref)?;
    let head_sha = resolve_pr_head_commit(path, head_ref)?;
    let range = format!("{base_sha}...{head_sha}");

    let output = git_command(Some(path))
        .args([
            "-c",
            "core.quotePath=false",
            "diff",
            "--no-color",
            "--no-ext-diff",
            &range,
        ])
        .output()
        .map_err(|e| format!("Failed to execute `git diff` in `{folder_path}`: {e}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("`git diff` failed for range {range}")
        } else {
            format!("`git diff` failed: {stderr}")
        });
    }

    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeabilityCheckOutcome {
    pub mergeable: bool,
    pub target_ref: String,
    pub detail: String,
    pub conflicting_files: Vec<String>,
}

/// Extracts unique conflicted file paths from `git ls-files --unmerged` or `git merge-tree --write-tree`
/// lines formatted as `<mode> <oid> <stage>\t<path>`.
fn parse_conflicting_files(output: &str) -> Vec<String> {
    let mut files = Vec::new();
    for line in output.lines() {
        if let Some((_, path)) = line.split_once('\t') {
            let trimmed = path.trim();
            if !trimmed.is_empty() && !files.iter().any(|existing| existing == trimmed) {
                files.push(trimmed.to_string());
            }
        }
    }
    files
}

/// Checks whether `HEAD` in `folder_path` merges cleanly into `base_branch` without conflicts.
/// Fetches the latest `base_branch` from `origin` when an `origin` remote is configured,
/// verifies no unmerged index entries or in-progress merge/rebase remain, and runs `git merge-tree`.
pub fn check_mergeability(
    folder_path: &str,
    base_branch: Option<&str>,
) -> Result<MergeabilityCheckOutcome, String> {
    let path = ensure_git_work_tree(folder_path)?;
    let requested_branch = base_branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|raw| validate_git_ref_input(raw, "base branch"))
        .transpose()?;
    let target_label = requested_branch.as_deref().unwrap_or("main").to_string();

    for state_ref in ["MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD"] {
        let in_progress = git_command(Some(path))
            .args(["rev-parse", "--verify", "--quiet", state_ref])
            .output()
            .is_ok_and(|o| o.status.success());
        if in_progress {
            let unmerged = run_git_checked(
                path,
                &["-c", "core.quotePath=false", "ls-files", "--unmerged"],
            )
            .unwrap_or_default();
            return Ok(MergeabilityCheckOutcome {
                mergeable: false,
                target_ref: target_label,
                detail: format!("Worktree still has an unfinished {state_ref} operation."),
                conflicting_files: parse_conflicting_files(&unmerged),
            });
        }
    }

    let unmerged = run_git_checked(
        path,
        &["-c", "core.quotePath=false", "ls-files", "--unmerged"],
    )?;
    if !unmerged.trim().is_empty() {
        return Ok(MergeabilityCheckOutcome {
            mergeable: false,
            target_ref: target_label,
            detail: format!("Unmerged files remain in worktree:\n{}", unmerged.trim()),
            conflicting_files: parse_conflicting_files(&unmerged),
        });
    }

    if run_git(path, &["remote", "get-url", "origin"]).is_some() {
        if let Some(ref branch) = requested_branch {
            let remote_branch = branch.strip_prefix("origin/").unwrap_or(branch.as_str());
            run_git_checked_with_env(
                path,
                &["fetch", "origin", remote_branch],
                &[("GIT_TERMINAL_PROMPT", "0")],
            )?;
        } else {
            run_git_checked_with_env(path, &["fetch", "origin"], &[("GIT_TERMINAL_PROMPT", "0")])?;
        }
    }

    let target_commit = resolve_pr_base_commit(path, requested_branch.as_deref())?;
    let target_ref = requested_branch
        .as_deref()
        .map(|b| {
            if b.starts_with("origin/") {
                b.to_string()
            } else if resolve_git_commit(path, &format!("origin/{b}")).is_some() {
                format!("origin/{b}")
            } else {
                b.to_string()
            }
        })
        .unwrap_or_else(|| target_label.clone());

    let output = git_command(Some(path))
        .args([
            "-c",
            "core.quotePath=false",
            "merge-tree",
            "--write-tree",
            "HEAD",
            &target_commit,
        ])
        .output()
        .map_err(|e| format!("Failed to execute `git merge-tree` in `{folder_path}`: {e}"))?;

    if output.status.success() {
        return Ok(MergeabilityCheckOutcome {
            mergeable: true,
            target_ref: target_ref.clone(),
            detail: format!("Clean merge verified against '{target_ref}' with no conflicts."),
            conflicting_files: Vec::new(),
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if output.status.code() == Some(1) {
        let conflicting_files = parse_conflicting_files(&stdout);
        let conflict_lines: Vec<&str> = stdout
            .lines()
            .filter(|l| l.contains("CONFLICT") || l.contains('\t'))
            .collect();
        let summary = if !conflict_lines.is_empty() {
            conflict_lines.join("\n")
        } else if !stdout.is_empty() {
            stdout
        } else if !stderr.is_empty() {
            stderr
        } else {
            "Merge conflicts remain.".to_string()
        };
        return Ok(MergeabilityCheckOutcome {
            mergeable: false,
            target_ref: target_ref.clone(),
            detail: format!("Merge conflicts persist against '{target_ref}':\n{summary}"),
            conflicting_files,
        });
    }

    let err_detail = if !stderr.is_empty() { stderr } else { stdout };
    Err(format!(
        "`git merge-tree --write-tree` failed against '{target_ref}': {err_detail}"
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn git(dir: &Path, args: &[&str]) {
        let output = git_command(Some(dir))
            .args(args)
            .output()
            .expect("git command should run");
        assert!(
            output.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&output.stderr)
        );
    }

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
    fn test_non_existent_and_non_git_dir() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();
        let missing = base.join("missing");
        assert_eq!(
            get_git_info(missing.to_str().unwrap()),
            GitInfo::not_a_repo()
        );
        assert_eq!(get_git_info(base.to_str().unwrap()), GitInfo::not_a_repo());
    }

    #[test]
    fn test_git_repo_unborn_branch_and_commits_and_detached() {
        let tmp = crate::test_support::tempdir().unwrap();
        let repo = tmp.path();
        git(repo, &["init", "-b", "main"]);

        let info = get_git_info(repo.to_str().unwrap());
        assert_eq!(
            info,
            GitInfo {
                is_repo: true,
                branch: Some("main".to_string()),
                is_detached: false,
            }
        );

        git(repo, &["config", "user.email", "test@example.com"]);
        git(repo, &["config", "user.name", "Test User"]);
        fs::write(repo.join("README.md"), "# Test\n").unwrap();
        git(repo, &["add", "README.md"]);
        git(repo, &["commit", "-m", "initial"]);

        git(repo, &["checkout", "-b", "feature/git-badge"]);
        let branch_info = get_git_info(repo.to_str().unwrap());
        assert_eq!(
            branch_info,
            GitInfo {
                is_repo: true,
                branch: Some("feature/git-badge".to_string()),
                is_detached: false,
            }
        );

        git(repo, &["checkout", "--detach", "HEAD"]);
        let detached_info = get_git_info(repo.to_str().unwrap());
        assert!(detached_info.is_repo);
        assert!(detached_info.is_detached);
        assert!(detached_info.branch.is_some());
    }

    #[test]
    fn test_capture_worktree_diff_tracked_and_untracked() {
        let tmp = crate::test_support::tempdir().unwrap();
        let repo = tmp.path();
        git(repo, &["init", "-b", "main"]);
        git(repo, &["config", "user.email", "test@example.com"]);
        git(repo, &["config", "user.name", "Test User"]);

        fs::write(repo.join("README.md"), "# Initial\n").unwrap();
        git(repo, &["add", "README.md"]);
        git(repo, &["commit", "-m", "initial"]);

        let base_sha = get_head_commit(repo.to_str().unwrap()).unwrap();

        // Modify tracked file and commit, plus add an untracked file
        fs::write(repo.join("README.md"), "# Updated\n").unwrap();
        git(repo, &["add", "README.md"]);
        git(repo, &["commit", "-m", "update readme"]);
        fs::write(repo.join("new_file.txt"), "hello\nworld\n").unwrap();

        let diff = capture_worktree_diff(repo.to_str().unwrap(), Some(&base_sha));
        assert!(diff.contains("diff --git a/README.md b/README.md"));
        assert!(diff.contains("-# Initial"));
        assert!(diff.contains("+# Updated"));
        assert!(diff.contains("diff --git a/new_file.txt b/new_file.txt"));
        assert!(diff.contains("new file mode 100644"));
        assert!(diff.contains("+hello"));
    }

    #[test]
    fn test_capture_worktree_diff_includes_untracked_non_ascii_with_quotepath_true() {
        let tmp = crate::test_support::tempdir().unwrap();
        let repo = tmp.path();
        git(repo, &["init", "-b", "main"]);
        git(repo, &["config", "user.email", "test@example.com"]);
        git(repo, &["config", "user.name", "Test User"]);
        git(repo, &["config", "core.quotePath", "true"]);

        fs::write(repo.join("README.md"), "# Initial\n").unwrap();
        git(repo, &["add", "README.md"]);
        git(repo, &["commit", "-m", "initial"]);

        fs::write(repo.join("café.txt"), "secret-non-ascii-content\n").unwrap();

        let diff = capture_worktree_diff(repo.to_str().unwrap(), None);
        assert!(
            diff.contains("café.txt"),
            "diff should contain unquoted non-ASCII filename, got:\n{diff}"
        );
        assert!(
            diff.contains("+secret-non-ascii-content"),
            "diff should contain content of untracked non-ASCII file, got:\n{diff}"
        );
    }

    #[test]
    fn test_stage_and_commit_helpers() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "-b", "main"]);
        git(dir, &["config", "user.email", "test@example.com"]);
        git(dir, &["config", "user.name", "Test User"]);

        let path_str = dir.to_str().unwrap();
        stage_all(path_str).unwrap();
        assert!(!has_staged_changes(path_str).unwrap());

        fs::write(dir.join("hello.txt"), "hello world\n").unwrap();
        stage_all(path_str).unwrap();
        assert!(has_staged_changes(path_str).unwrap());

        let (status, diff) = get_staged_status_and_diff(path_str, 500).unwrap();
        assert!(status.contains("hello.txt"));
        assert!(diff.contains("hello world"));

        commit_with_message(path_str, "PROJ-1: add hello.txt").unwrap();
        assert!(!has_staged_changes(path_str).unwrap());
    }

    #[test]
    fn test_list_and_read_pr_templates() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        let path_str = dir.to_str().unwrap();

        assert!(list_pr_templates(path_str).is_empty());

        fs::create_dir_all(dir.join(".github/PULL_REQUEST_TEMPLATE")).unwrap();
        fs::write(
            dir.join(".github/pull_request_template.md"),
            "## Default PR\n",
        )
        .unwrap();
        fs::write(
            dir.join(".github/PULL_REQUEST_TEMPLATE/bugfix.md"),
            "## Bugfix\n",
        )
        .unwrap();
        fs::write(
            dir.join(".github/PULL_REQUEST_TEMPLATE/feature.md"),
            "## Feature\n",
        )
        .unwrap();

        let templates = list_pr_templates(path_str);
        let paths: Vec<&str> = templates.iter().map(|t| t.relative_path.as_str()).collect();
        assert_eq!(
            paths,
            vec![
                ".github/pull_request_template.md",
                ".github/PULL_REQUEST_TEMPLATE/bugfix.md",
                ".github/PULL_REQUEST_TEMPLATE/feature.md",
            ]
        );

        let content =
            read_pr_template(path_str, ".github/PULL_REQUEST_TEMPLATE/bugfix.md").unwrap();
        assert_eq!(content, "## Bugfix\n");

        assert!(read_pr_template(path_str, "../etc/passwd").is_err());
    }

    #[test]
    fn test_list_github_workflows_scans_yml_and_yaml_with_name_fallback() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        let path_str = dir.to_str().unwrap();

        assert!(list_github_workflows(path_str).is_empty());

        fs::create_dir_all(dir.join(".github/workflows")).unwrap();
        fs::write(
            dir.join(".github/workflows/ci.yml"),
            "---\n# CI pipeline\nname: \"CI Tests\" # inline comment\non: [push, pull_request]\njobs:\n  test:\n    name: Unit Tests\n",
        )
        .unwrap();
        fs::write(
            dir.join(".github/workflows/deploy.yaml"),
            "on: [workflow_dispatch]\nname: 'Deploy Preview'\njobs: {}\n",
        )
        .unwrap();
        fs::write(
            dir.join(".github/workflows/lint.yml"),
            "on: [pull_request]\njobs:\n  lint:\n    name: ESLint\n",
        )
        .unwrap();
        fs::write(dir.join(".github/workflows/README.md"), "ignore me").unwrap();

        let workflows = list_github_workflows(path_str);
        assert_eq!(
            workflows,
            vec![
                GithubWorkflowInfo {
                    name: "CI Tests".to_string(),
                    relative_path: ".github/workflows/ci.yml".to_string(),
                    filename: "ci.yml".to_string(),
                },
                GithubWorkflowInfo {
                    name: "Deploy Preview".to_string(),
                    relative_path: ".github/workflows/deploy.yaml".to_string(),
                    filename: "deploy.yaml".to_string(),
                },
                GithubWorkflowInfo {
                    name: "lint.yml".to_string(),
                    relative_path: ".github/workflows/lint.yml".to_string(),
                    filename: "lint.yml".to_string(),
                },
            ]
        );
    }

    #[test]
    fn test_list_remote_branches_sorts_main_then_master() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        git(dir, &["init", "-b", "main"]);
        git(dir, &["config", "user.email", "test@example.com"]);
        git(dir, &["config", "user.name", "Test User"]);
        fs::write(dir.join("README.md"), "# Hi\n").unwrap();
        git(dir, &["add", "README.md"]);
        git(dir, &["commit", "-m", "init"]);

        let head = get_head_commit(dir.to_str().unwrap()).unwrap();
        git(dir, &["update-ref", "refs/remotes/origin/develop", &head]);
        git(dir, &["update-ref", "refs/remotes/origin/master", &head]);
        git(dir, &["update-ref", "refs/remotes/origin/main", &head]);
        git(dir, &["update-ref", "refs/remotes/origin/alpha", &head]);
        git(
            dir,
            &[
                "symbolic-ref",
                "refs/remotes/origin/HEAD",
                "refs/remotes/origin/master",
            ],
        );

        let branches = list_remote_branches(dir.to_str().unwrap());
        assert_eq!(branches, vec!["main", "master", "alpha", "develop"]);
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
    }

    fn init_repo_with_commit(dir: &Path, branch: &str) {
        git(dir, &["init", "-b", branch]);
        git(dir, &["config", "user.email", "test@example.com"]);
        git(dir, &["config", "user.name", "Test User"]);
        fs::write(dir.join("README.md"), "# Test\n").unwrap();
        git(dir, &["add", "README.md"]);
        git(dir, &["commit", "-m", "initial commit"]);
    }

    #[test]
    fn test_list_local_branches_excludes_remotes_and_handles_errors() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();

        assert!(list_local_branches(dir.join("missing").to_str().unwrap()).is_err());
        assert!(list_local_branches(dir.to_str().unwrap()).is_err());

        let repo = dir.join("repo");
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-b", "main"]);
        let repo_str = repo.to_str().unwrap();
        // Unborn repo has no refs/heads yet
        assert_eq!(list_local_branches(repo_str).unwrap(), Vec::<String>::new());

        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "user.name", "Test User"]);
        fs::write(repo.join("README.md"), "# Test\n").unwrap();
        git(&repo, &["add", "README.md"]);
        git(&repo, &["commit", "-m", "initial commit"]);

        let head = get_head_commit(repo_str).unwrap();
        git(&repo, &["branch", "develop"]);
        git(&repo, &["branch", "master"]);
        git(&repo, &["branch", "alpha"]);
        // Remote-only branch must not appear in list_local_branches
        git(
            &repo,
            &["update-ref", "refs/remotes/origin/remote-only", &head],
        );

        assert_eq!(
            list_local_branches(repo_str).unwrap(),
            vec!["main", "master", "alpha", "develop"]
        );
    }

    #[test]
    fn test_get_pull_status_detects_dirty_worktree_and_ignores_untracked() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();
        assert!(get_pull_status(base.join("missing").to_str().unwrap()).is_err());
        assert!(get_pull_status(base.to_str().unwrap()).is_err());

        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        init_repo_with_commit(&repo, "main");
        let repo_str = repo.to_str().unwrap();

        // Clean worktree (local repo without upstream reports missing_upstream)
        let clean = get_pull_status(repo_str).unwrap();
        assert!(!clean.has_uncommitted_changes);
        assert!(clean.uncommitted_files.is_empty());
        assert_eq!(clean.behind_count, 0);
        assert_eq!(
            clean.sync_error_kind,
            Some(PullSyncErrorKind::MissingUpstream)
        );
        assert!(
            clean
                .sync_error
                .as_deref()
                .is_some_and(|msg| msg.contains("no upstream"))
        );

        // Untracked file alone should not block pull
        fs::write(repo.join("scratch.txt"), "untracked\n").unwrap();
        let untracked = get_pull_status(repo_str).unwrap();
        assert!(!untracked.has_uncommitted_changes);
        assert!(untracked.uncommitted_files.is_empty());

        // Staged file blocks pull
        git(&repo, &["add", "scratch.txt"]);
        let staged = get_pull_status(repo_str).unwrap();
        assert!(staged.has_uncommitted_changes);
        assert_eq!(staged.uncommitted_files, vec!["scratch.txt"]);

        git(&repo, &["commit", "-m", "add scratch"]);
        assert!(!get_pull_status(repo_str).unwrap().has_uncommitted_changes);

        // Modified tracked file blocks pull
        fs::write(repo.join("README.md"), "# Modified\n").unwrap();
        let modified = get_pull_status(repo_str).unwrap();
        assert!(modified.has_uncommitted_changes);
        assert_eq!(modified.uncommitted_files, vec!["README.md"]);

        // Renamed staged file blocks pull and captures destination path
        git(&repo, &["checkout", "--", "README.md"]);
        git(&repo, &["mv", "scratch.txt", "renamed.txt"]);
        let renamed = get_pull_status(repo_str).unwrap();
        assert!(renamed.has_uncommitted_changes);
        assert_eq!(renamed.uncommitted_files, vec!["renamed.txt"]);
    }

    #[test]
    fn test_get_pull_status_remote_sync_states() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();

        let bare = base.join("origin.git");
        let seed = base.join("seed");
        let clone = base.join("clone");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&seed).unwrap();

        git(&bare, &["init", "--bare", "-b", "main"]);
        init_repo_with_commit(&seed, "main");
        let remote_url = format!("file://{}", bare.display());
        git(&seed, &["remote", "add", "origin", &remote_url]);
        git(&seed, &["push", "-u", "origin", "main"]);

        let clone_out = git_command(None)
            .args(["clone", "-b", "main", &remote_url, clone.to_str().unwrap()])
            .output()
            .unwrap();
        assert!(clone_out.status.success());
        git(&clone, &["config", "user.email", "test@example.com"]);
        git(&clone, &["config", "user.name", "Test User"]);
        let clone_str = clone.to_str().unwrap();

        // 1. Up-to-date with origin (0 commits behind, no errors)
        let up_to_date = get_pull_status(clone_str).unwrap();
        assert_eq!(
            up_to_date,
            PullStatus {
                has_uncommitted_changes: false,
                uncommitted_files: Vec::new(),
                behind_count: 0,
                sync_error_kind: None,
                sync_error: None,
            }
        );

        // 2. Behind origin by 2 commits
        for idx in 1..=2 {
            fs::write(seed.join("README.md"), format!("# Remote update {idx}\n")).unwrap();
            git(&seed, &["add", "README.md"]);
            git(&seed, &["commit", "-m", &format!("remote update {idx}")]);
        }
        git(&seed, &["push", "origin", "main"]);

        let behind = get_pull_status(clone_str).unwrap();
        assert_eq!(
            behind,
            PullStatus {
                has_uncommitted_changes: false,
                uncommitted_files: Vec::new(),
                behind_count: 2,
                sync_error_kind: None,
                sync_error: None,
            }
        );

        // Pulling brings local back up to date
        pull_current_branch(clone_str).unwrap();
        let after_pull = get_pull_status(clone_str).unwrap();
        assert_eq!(after_pull.behind_count, 0);
        assert_eq!(after_pull.sync_error_kind, None);
        assert_eq!(after_pull.sync_error, None);

        // 3. Missing upstream on local-only branch
        git(&clone, &["checkout", "-b", "local-no-upstream"]);
        let no_upstream = get_pull_status(clone_str).unwrap();
        assert_eq!(no_upstream.behind_count, 0);
        assert_eq!(
            no_upstream.sync_error_kind,
            Some(PullSyncErrorKind::MissingUpstream)
        );
        assert!(
            no_upstream
                .sync_error
                .as_deref()
                .is_some_and(|msg| msg.contains("local-no-upstream") && msg.contains("upstream"))
        );

        // 4. Detached HEAD
        git(&clone, &["checkout", "--detach", "HEAD"]);
        let detached = get_pull_status(clone_str).unwrap();
        assert_eq!(detached.behind_count, 0);
        assert_eq!(
            detached.sync_error_kind,
            Some(PullSyncErrorKind::DetachedHead)
        );
        assert!(
            detached
                .sync_error
                .as_deref()
                .is_some_and(|msg| msg.to_lowercase().contains("detached"))
        );

        // 5. Fetch error when origin remote is broken/unreachable
        git(&clone, &["checkout", "main"]);
        let missing_remote = base.join("missing-origin.git");
        let missing_url = format!("file://{}", missing_remote.display());
        git(&clone, &["remote", "set-url", "origin", &missing_url]);
        let fetch_err = get_pull_status(clone_str).unwrap();
        assert_eq!(fetch_err.behind_count, 0);
        assert_eq!(
            fetch_err.sync_error_kind,
            Some(PullSyncErrorKind::FetchError)
        );
        assert!(
            fetch_err
                .sync_error
                .as_deref()
                .is_some_and(|msg| msg.contains("Failed to fetch from 'origin'"))
        );
    }

    #[test]
    fn test_switch_local_branch_and_error_cases() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();
        assert!(switch_local_branch(base.join("missing").to_str().unwrap(), "main").is_err());
        assert!(switch_local_branch(base.to_str().unwrap(), "main").is_err());

        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        init_repo_with_commit(&repo, "main");
        let repo_str = repo.to_str().unwrap();

        git(&repo, &["checkout", "-b", "feature/ui"]);
        fs::write(repo.join("feature.txt"), "feature content\n").unwrap();
        git(&repo, &["add", "feature.txt"]);
        git(&repo, &["commit", "-m", "feature commit"]);

        let head = get_head_commit(repo_str).unwrap();
        git(
            &repo,
            &["update-ref", "refs/remotes/origin/remote-only", &head],
        );

        // Switch to main
        switch_local_branch(repo_str, "main").unwrap();
        assert_eq!(get_git_info(repo_str).branch.as_deref(), Some("main"));
        assert!(!get_git_info(repo_str).is_detached);

        // Switch from detached HEAD to local branch
        git(&repo, &["checkout", "--detach", "HEAD"]);
        assert!(get_git_info(repo_str).is_detached);
        switch_local_branch(repo_str, "feature/ui").unwrap();
        assert_eq!(get_git_info(repo_str).branch.as_deref(), Some("feature/ui"));
        assert!(!get_git_info(repo_str).is_detached);

        // Error cases: empty, flag-like, missing, remote-only
        assert!(switch_local_branch(repo_str, "").is_err());
        assert!(switch_local_branch(repo_str, "--orphan").is_err());
        assert!(switch_local_branch(repo_str, "does-not-exist").is_err());
        assert!(switch_local_branch(repo_str, "remote-only").is_err());

        // Error case: conflicting local changes when switching
        switch_local_branch(repo_str, "main").unwrap();
        fs::write(repo.join("feature.txt"), "conflicting untracked\n").unwrap();
        assert!(switch_local_branch(repo_str, "feature/ui").is_err());
    }

    #[test]
    fn test_pull_current_branch_success_dirty_block_and_errors() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();

        let bare = base.join("origin.git");
        let seed = base.join("seed");
        let clone = base.join("clone");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&seed).unwrap();

        git(&bare, &["init", "--bare", "-b", "main"]);
        init_repo_with_commit(&seed, "main");
        let remote_url = format!("file://{}", bare.display());
        git(&seed, &["remote", "add", "origin", &remote_url]);
        git(&seed, &["push", "-u", "origin", "main"]);

        let clone_out = git_command(None)
            .args(["clone", "-b", "main", &remote_url, clone.to_str().unwrap()])
            .output()
            .unwrap();
        assert!(clone_out.status.success());
        git(&clone, &["config", "user.email", "test@example.com"]);
        git(&clone, &["config", "user.name", "Test User"]);
        let clone_str = clone.to_str().unwrap();

        // Push a new commit from seed
        fs::write(seed.join("README.md"), "# Updated from remote\n").unwrap();
        git(&seed, &["add", "README.md"]);
        git(&seed, &["commit", "-m", "remote update"]);
        git(&seed, &["push", "origin", "main"]);

        // Dirty worktree blocks pull
        fs::write(clone.join("README.md"), "# Local dirty edit\n").unwrap();
        let dirty_err = pull_current_branch(clone_str).unwrap_err();
        assert!(dirty_err.contains("uncommitted changes"));
        assert!(dirty_err.contains("README.md"));

        // Clean worktree pulls successfully
        git(&clone, &["checkout", "--", "README.md"]);
        pull_current_branch(clone_str).unwrap();
        assert_eq!(
            fs::read_to_string(clone.join("README.md")).unwrap(),
            "# Updated from remote\n"
        );

        // Error case: branch without upstream
        git(&clone, &["checkout", "-b", "local-no-upstream"]);
        assert!(pull_current_branch(clone_str).is_err());

        // Error case: detached HEAD
        git(&clone, &["checkout", "--detach", "HEAD"]);
        assert!(pull_current_branch(clone_str).is_err());

        // Error case: non-repo / missing dir
        assert!(pull_current_branch(base.to_str().unwrap()).is_err());
        assert!(pull_current_branch(base.join("missing").to_str().unwrap()).is_err());
    }

    #[test]
    fn test_ensure_branch_pushed_without_unpushed_commits_and_diff_since_base() {
        let tmp = crate::test_support::tempdir().unwrap();
        let bare = tmp.path().join("origin.git");
        let work = tmp.path().join("work");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&work).unwrap();

        git(&bare, &["init", "--bare", "-b", "main"]);
        git(&work, &["init", "-b", "main"]);
        git(&work, &["config", "user.email", "test@example.com"]);
        git(&work, &["config", "user.name", "Test User"]);
        let remote_url = format!("file://{}", bare.display());
        git(&work, &["remote", "add", "origin", &remote_url]);

        fs::write(work.join("README.md"), "# Init\n").unwrap();
        git(&work, &["add", "README.md"]);
        git(&work, &["commit", "-m", "init"]);
        git(&work, &["push", "-u", "origin", "main"]);

        git(&work, &["checkout", "-b", "feat/pr-update"]);
        fs::write(work.join("feature.rs"), "pub fn run() {}\n").unwrap();
        git(&work, &["add", "feature.rs"]);
        git(&work, &["commit", "-m", "feat: initial feature"]);

        let work_str = work.to_str().unwrap();

        // Not pushed to origin yet -> fails clearly
        let not_pushed_err =
            ensure_branch_pushed_without_unpushed_commits(work_str, "feat/pr-update").unwrap_err();
        assert!(not_pushed_err.contains("not pushed to origin yet"));

        // Push branch -> succeeds
        git(&work, &["push", "-u", "origin", "feat/pr-update"]);
        ensure_branch_pushed_without_unpushed_commits(work_str, "feat/pr-update").unwrap();

        // Create local unpushed commit -> fails clearly with count
        fs::write(work.join("feature.rs"), "pub fn run() -> i32 { 42 }\n").unwrap();
        git(&work, &["add", "feature.rs"]);
        git(&work, &["commit", "-m", "fix: return 42"]);
        let unpushed_err =
            ensure_branch_pushed_without_unpushed_commits(work_str, "feat/pr-update").unwrap_err();
        assert!(unpushed_err.contains("1 unpushed commit(s)"));

        // Push again -> succeeds
        git(&work, &["push", "origin", "feat/pr-update"]);
        ensure_branch_pushed_without_unpushed_commits(work_str, "feat/pr-update").unwrap();

        // Verify commit log and diff since base
        let (resolved_base, log) = get_commit_log_since_base(work_str, "main", 4000).unwrap();
        assert_eq!(resolved_base, "main");
        assert!(log.contains("feat: initial feature"));
        assert!(log.contains("fix: return 42"));

        let (diff_base, diff) = get_diff_since_base(work_str, "main", 4000).unwrap();
        assert_eq!(diff_base, "main");
        assert!(diff.contains("feature.rs"));
        assert!(diff.contains("+pub fn run() -> i32 { 42 }"));
    }

    #[test]
    fn test_get_pr_diff_returns_unified_diff_and_resolves_remote_and_default_base() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        let path_str = dir.to_str().unwrap();
        git(dir, &["init", "-b", "main"]);
        git(dir, &["config", "user.email", "test@example.com"]);
        git(dir, &["config", "user.name", "Test User"]);

        fs::write(
            dir.join("app.rs"),
            "fn main() {\n    println!(\"v1\");\n}\n",
        )
        .unwrap();
        git(dir, &["add", "app.rs"]);
        git(dir, &["commit", "-m", "init"]);
        let base_sha = get_head_commit(path_str).unwrap();

        // Create remote ref origin/main so origin/<base> resolution is also covered
        git(dir, &["update-ref", "refs/remotes/origin/main", &base_sha]);

        git(dir, &["checkout", "-b", "feat/pr-diff"]);
        fs::write(
            dir.join("app.rs"),
            "fn main() {\n    println!(\"v2\");\n}\n",
        )
        .unwrap();
        fs::write(dir.join("extra.txt"), "added line\n").unwrap();
        git(dir, &["add", "app.rs", "extra.txt"]);
        git(dir, &["commit", "-m", "feature commit"]);

        // Explicit base and head
        let diff = get_pr_diff(path_str, Some("main"), Some("feat/pr-diff")).unwrap();
        assert!(diff.contains("diff --git a/app.rs b/app.rs"));
        assert!(diff.contains("-    println!(\"v1\");"));
        assert!(diff.contains("+    println!(\"v2\");"));
        assert!(diff.contains("diff --git a/extra.txt b/extra.txt"));
        assert!(diff.contains("+added line"));

        // Default base (None) and HEAD (None)
        let default_diff = get_pr_diff(path_str, None, None).unwrap();
        assert_eq!(default_diff, diff);

        // Origin-prefixed base_ref
        let origin_diff = get_pr_diff(path_str, Some("origin/main"), None).unwrap();
        assert_eq!(origin_diff, diff);

        // Three-dot merge-base ignores unrelated commits added directly to main after branch point
        git(dir, &["checkout", "main"]);
        fs::write(dir.join("main_only.txt"), "main only\n").unwrap();
        git(dir, &["add", "main_only.txt"]);
        git(dir, &["commit", "-m", "main advance"]);
        let advanced_main = get_head_commit(path_str).unwrap();
        git(
            dir,
            &["update-ref", "refs/remotes/origin/main", &advanced_main],
        );

        let three_dot_diff = get_pr_diff(path_str, Some("main"), Some("feat/pr-diff")).unwrap();
        assert!(!three_dot_diff.contains("main_only.txt"));
        assert!(three_dot_diff.contains("extra.txt"));
    }

    #[test]
    fn test_get_pr_diff_reflects_new_commits_in_real_time_and_resolves_origin_head() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        let path_str = dir.to_str().unwrap();
        git(dir, &["init", "-b", "develop"]);
        git(dir, &["config", "user.email", "test@example.com"]);
        git(dir, &["config", "user.name", "Test User"]);

        fs::write(dir.join("base.txt"), "base v1\n").unwrap();
        git(dir, &["add", "base.txt"]);
        git(dir, &["commit", "-m", "base init"]);
        let base_sha = get_head_commit(path_str).unwrap();
        git(
            dir,
            &["update-ref", "refs/remotes/origin/develop", &base_sha],
        );
        git(
            dir,
            &[
                "symbolic-ref",
                "refs/remotes/origin/HEAD",
                "refs/remotes/origin/develop",
            ],
        );

        git(dir, &["checkout", "-b", "feat/realtime"]);
        fs::write(dir.join("part1.txt"), "one\n").unwrap();
        git(dir, &["add", "part1.txt"]);
        git(dir, &["commit", "-m", "part 1"]);

        let first_diff = get_pr_diff(path_str, None, None).unwrap();
        assert!(first_diff.contains("part1.txt"));
        assert!(!first_diff.contains("part2.txt"));

        // Additional commit on feature branch appears immediately on next get_pr_diff call.
        fs::write(dir.join("part2.txt"), "two\n").unwrap();
        git(dir, &["add", "part2.txt"]);
        git(dir, &["commit", "-m", "part 2"]);

        let second_diff = get_pr_diff(path_str, None, Some("feat/realtime")).unwrap();
        assert!(second_diff.contains("part1.txt"));
        assert!(second_diff.contains("part2.txt"));
        assert!(second_diff.contains("+two"));
    }

    #[test]
    fn test_get_pr_diff_empty_when_no_changes() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        let path_str = dir.to_str().unwrap();
        git(dir, &["init", "-b", "main"]);
        git(dir, &["config", "user.email", "test@example.com"]);
        git(dir, &["config", "user.name", "Test User"]);

        fs::write(dir.join("README.md"), "# Same\n").unwrap();
        git(dir, &["add", "README.md"]);
        git(dir, &["commit", "-m", "init"]);

        git(dir, &["checkout", "-b", "feat/no-changes"]);
        let diff = get_pr_diff(path_str, Some("main"), Some("feat/no-changes")).unwrap();
        assert!(diff.is_empty());
    }

    #[test]
    fn test_get_pr_diff_error_paths() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();

        // Non-existent directory
        let missing = base.join("missing");
        let missing_err = get_pr_diff(missing.to_str().unwrap(), None, None).unwrap_err();
        assert!(missing_err.contains("does not exist"));

        // Non-git directory
        let non_git_err = get_pr_diff(base.to_str().unwrap(), None, None).unwrap_err();
        assert!(non_git_err.contains("not a git repository"));

        // Git repo with unborn HEAD / missing branches
        let repo = base.join("repo");
        fs::create_dir_all(&repo).unwrap();
        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "user.name", "Test User"]);
        fs::write(repo.join("README.md"), "# Test\n").unwrap();
        git(&repo, &["add", "README.md"]);
        git(&repo, &["commit", "-m", "init"]);

        let repo_str = repo.to_str().unwrap();

        let bad_base = get_pr_diff(repo_str, Some("nonexistent-base"), None).unwrap_err();
        assert!(bad_base.contains("Base branch 'nonexistent-base' not found"));

        let bad_head = get_pr_diff(repo_str, Some("main"), Some("nonexistent-head")).unwrap_err();
        assert!(bad_head.contains("Head branch 'nonexistent-head' not found"));

        let injection_base = get_pr_diff(repo_str, Some("--output=/tmp/x"), None).unwrap_err();
        assert!(injection_base.contains("Invalid base branch"));

        let range_head = get_pr_diff(repo_str, Some("main"), Some("a..b")).unwrap_err();
        assert!(range_head.contains("Invalid head branch"));

        // Orphan branch with no merge base
        git(&repo, &["checkout", "--orphan", "orphan"]);
        fs::write(repo.join("orphan.txt"), "orphan\n").unwrap();
        git(&repo, &["add", "orphan.txt"]);
        git(&repo, &["commit", "-m", "orphan init"]);
        let orphan_err = get_pr_diff(repo_str, Some("main"), Some("orphan")).unwrap_err();
        assert!(orphan_err.contains("git diff"));
    }

    #[test]
    fn test_check_mergeability_detects_conflicts_unmerged_and_clean_resolution() {
        let tmp = crate::test_support::tempdir().unwrap();
        let bare = tmp.path().join("origin.git");
        let maint = tmp.path().join("maint");
        let work = tmp.path().join("work");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&maint).unwrap();
        fs::create_dir_all(&work).unwrap();

        git(&bare, &["init", "--bare", "-b", "main"]);

        // Seed initial main commit via maint clone.
        git(&maint, &["init", "-b", "main"]);
        git(&maint, &["config", "user.email", "test@example.com"]);
        git(&maint, &["config", "user.name", "Test User"]);
        let remote_url = format!("file://{}", bare.display());
        git(&maint, &["remote", "add", "origin", &remote_url]);
        fs::write(maint.join("shared.txt"), "base line\n").unwrap();
        git(&maint, &["add", "shared.txt"]);
        git(&maint, &["commit", "-m", "base"]);
        git(&maint, &["push", "-u", "origin", "main"]);

        // Feature branch in work modifies shared.txt differently.
        git(&work, &["clone", &remote_url, "."]);
        git(&work, &["config", "user.email", "test@example.com"]);
        git(&work, &["config", "user.name", "Test User"]);
        git(&work, &["checkout", "-b", "feat/conflict"]);
        fs::write(work.join("shared.txt"), "feature line\n").unwrap();
        git(&work, &["add", "shared.txt"]);
        git(&work, &["commit", "-m", "feature edit"]);

        // Advance origin/main with a conflicting edit on shared.txt.
        fs::write(maint.join("shared.txt"), "main line\n").unwrap();
        git(&maint, &["add", "shared.txt"]);
        git(&maint, &["commit", "-m", "main edit"]);
        git(&maint, &["push", "origin", "main"]);

        let work_str = work.to_str().unwrap();

        // 1. Before resolution: check_mergeability fetches origin/main and reports conflict.
        let conflicted = check_mergeability(work_str, Some("main")).unwrap();
        assert!(!conflicted.mergeable);
        assert_eq!(conflicted.target_ref, "origin/main");
        assert!(conflicted.detail.contains("CONFLICT") || conflicted.detail.contains("shared.txt"));
        assert_eq!(conflicted.conflicting_files, vec!["shared.txt".to_string()]);

        // 2. Unfinished merge in progress fails mergeability check.
        let merge_out = git_command(Some(&work))
            .args(["merge", "origin/main"])
            .output()
            .unwrap();
        assert!(!merge_out.status.success());
        let in_progress = check_mergeability(work_str, Some("main")).unwrap();
        assert!(!in_progress.mergeable);
        assert!(in_progress.detail.contains("MERGE_HEAD"));
        assert_eq!(
            in_progress.conflicting_files,
            vec!["shared.txt".to_string()]
        );

        // 3. Resolve conflict and commit -> mergeability check succeeds.
        fs::write(work.join("shared.txt"), "main line + feature line\n").unwrap();
        git(&work, &["add", "shared.txt"]);
        git(&work, &["commit", "-m", "resolve conflict"]);

        let resolved = check_mergeability(work_str, Some("main")).unwrap();
        assert!(
            resolved.mergeable,
            "expected mergeable, got: {:?}",
            resolved
        );
        assert_eq!(resolved.target_ref, "origin/main");
        assert!(resolved.conflicting_files.is_empty());
    }

    #[test]
    fn test_fetch_origin_updates_and_prunes_remote_refs_and_errors_when_invalid() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();

        assert!(fetch_origin(base.join("missing").to_str().unwrap()).is_err());
        assert!(fetch_origin(base.to_str().unwrap()).is_err());

        let bare = base.join("origin.git");
        let seed = base.join("seed");
        let clone = base.join("clone");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&seed).unwrap();

        git(&bare, &["init", "--bare", "-b", "main"]);
        init_repo_with_commit(&seed, "main");
        let remote_url = format!("file://{}", bare.display());
        git(&seed, &["remote", "add", "origin", &remote_url]);
        git(&seed, &["push", "-u", "origin", "main"]);

        let clone_out = git_command(None)
            .args(["clone", "-b", "main", &remote_url, clone.to_str().unwrap()])
            .output()
            .unwrap();
        assert!(clone_out.status.success());
        let clone_str = clone.to_str().unwrap();

        // Repo without origin remote fails cleanly
        assert!(fetch_origin(base.join("seed-no-origin").to_str().unwrap()).is_err());
        let no_remote = base.join("no-remote");
        fs::create_dir_all(&no_remote).unwrap();
        init_repo_with_commit(&no_remote, "main");
        assert!(fetch_origin(no_remote.to_str().unwrap()).is_err());

        // Seed pushes a new branch and advances main; clone initially does not have it.
        assert_eq!(list_remote_branches(clone_str), vec!["main"]);
        git(&seed, &["checkout", "-b", "feature/remote-only"]);
        fs::write(seed.join("feature.txt"), "remote\n").unwrap();
        git(&seed, &["add", "feature.txt"]);
        git(&seed, &["commit", "-m", "remote feature"]);
        git(&seed, &["push", "origin", "feature/remote-only"]);

        fetch_origin(clone_str).unwrap();
        assert_eq!(
            list_remote_branches(clone_str),
            vec!["main", "feature/remote-only"]
        );

        // Deleting remote branch prunes it on next fetch_origin.
        git(
            &seed,
            &["push", "origin", "--delete", "feature/remote-only"],
        );
        fetch_origin(clone_str).unwrap();
        assert_eq!(list_remote_branches(clone_str), vec!["main"]);

        // Unreachable origin fails cleanly.
        let broken_url = format!("file://{}", base.join("missing-origin.git").display());
        git(&clone, &["remote", "set-url", "origin", &broken_url]);
        assert!(fetch_origin(clone_str).is_err());
    }

    #[test]
    fn test_fetch_origin_branch_updates_remote_ref_and_fails_on_missing_remote_or_branch() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();

        let bare = base.join("origin.git");
        let seed = base.join("seed");
        let clone = base.join("clone");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&seed).unwrap();

        git(&bare, &["init", "--bare", "-b", "main"]);
        init_repo_with_commit(&seed, "main");
        let remote_url = format!("file://{}", bare.display());
        git(&seed, &["remote", "add", "origin", &remote_url]);
        git(&seed, &["push", "-u", "origin", "main"]);

        let clone_out = git_command(None)
            .args(["clone", "-b", "main", &remote_url, clone.to_str().unwrap()])
            .output()
            .unwrap();
        assert!(clone_out.status.success());
        let clone_str = clone.to_str().unwrap();

        // Advance main on origin from seed without updating local main in clone.
        fs::write(seed.join("subtask1.txt"), "merged\n").unwrap();
        git(&seed, &["add", "subtask1.txt"]);
        git(&seed, &["commit", "-m", "subtask 1 merged"]);
        git(&seed, &["push", "origin", "main"]);

        let expected_sha = run_git(&seed, &["rev-parse", "HEAD"]).unwrap();
        let local_main_before = run_git(&clone, &["rev-parse", "refs/heads/main"]).unwrap();
        assert_ne!(local_main_before, expected_sha);

        let fetched_sha = fetch_origin_branch(clone_str, "main").unwrap();
        assert_eq!(fetched_sha, expected_sha);
        assert_eq!(
            run_git(&clone, &["rev-parse", "refs/remotes/origin/main"]).unwrap(),
            expected_sha
        );
        assert_eq!(
            run_git(&clone, &["rev-parse", "refs/heads/main"]).unwrap(),
            local_main_before
        );

        // Missing branch on origin returns an error.
        assert!(fetch_origin_branch(clone_str, "does-not-exist").is_err());

        // Repo without origin remote returns an error.
        let no_remote = base.join("no-remote");
        fs::create_dir_all(&no_remote).unwrap();
        init_repo_with_commit(&no_remote, "main");
        assert!(fetch_origin_branch(no_remote.to_str().unwrap(), "main").is_err());
    }
}
