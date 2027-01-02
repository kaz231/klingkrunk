use super::command::{
    ensure_git_work_tree, git_command, resolve_git_commit, run_git, run_git_checked,
    run_git_checked_with_env, validate_git_ref_input,
};
use serde::Serialize;
use std::path::Path;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct GitInfo {
    pub is_repo: bool,
    pub branch: Option<String>,
    pub is_detached: bool,
}

impl GitInfo {
    pub(crate) fn not_a_repo() -> Self {
        Self {
            is_repo: false,
            branch: None,
            is_detached: false,
        }
    }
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

/// Creates a commit with the provided message.
pub fn commit_with_message(folder_path: &str, message: &str) -> Result<String, String> {
    run_git_checked(Path::new(folder_path), &["commit", "-m", message])
}

/// Pushes current HEAD to `origin` and sets upstream tracking if needed.
pub fn push_head_with_upstream(folder_path: &str) -> Result<String, String> {
    run_git_checked(Path::new(folder_path), &["push", "-u", "origin", "HEAD"])
}

fn count_commits_in_range(path: &Path, range: &str) -> Result<usize, String> {
    let raw = run_git_checked(path, &["rev-list", "--count", range])?;
    raw.trim()
        .parse::<usize>()
        .map_err(|e| format!("Failed to parse commit count for '{range}': {e}"))
}

/// Returns `true` when the current local branch has commits that have not yet been pushed
/// to `origin` or its configured upstream tracking branch.
///
/// When no remote-tracking branch exists for the current branch (for example, a newly created
/// branch before its first push), `base_commit` is checked so an unchanged base branch is not
/// mistaken for newly created unpushed commits.
pub fn has_unpushed_commits(folder_path: &str, base_commit: Option<&str>) -> Result<bool, String> {
    let path = ensure_git_work_tree(folder_path)?;

    if resolve_git_commit(path, "HEAD").is_none() {
        return Ok(false);
    }

    let Some(branch) = run_git(path, &["symbolic-ref", "--short", "HEAD"]) else {
        return Err(
            "HEAD is detached. Switch to a local branch before checking for unpushed commits."
                .to_string(),
        );
    };

    let origin_tracking_ref = format!("refs/remotes/origin/{branch}");
    if resolve_git_commit(path, &origin_tracking_ref).is_some() {
        let range = format!("{origin_tracking_ref}..HEAD");
        return Ok(count_commits_in_range(path, &range)? > 0);
    }

    if let Some(upstream) = run_git(
        path,
        &[
            "rev-parse",
            "--abbrev-ref",
            "--symbolic-full-name",
            "@{upstream}",
        ],
    ) {
        let range = format!("{upstream}..HEAD");
        return Ok(count_commits_in_range(path, &range)? > 0);
    }

    if let Some(raw_base) = base_commit.map(str::trim).filter(|s| !s.is_empty())
        && validate_git_ref_input(raw_base, "base commit").is_ok()
        && resolve_git_commit(path, raw_base).is_some()
    {
        let range = format!("{raw_base}..HEAD");
        return Ok(count_commits_in_range(path, &range)? > 0);
    }

    let has_origin_refs =
        run_git(path, &["for-each-ref", "--count=1", "refs/remotes/origin"]).is_some();
    if has_origin_refs {
        let raw = run_git_checked(
            path,
            &["rev-list", "--count", "HEAD", "--not", "--remotes=origin"],
        )?;
        let count = raw
            .trim()
            .parse::<usize>()
            .map_err(|e| format!("Failed to parse unpushed commit count: {e}"))?;
        return Ok(count > 0);
    }

    Ok(run_git(path, &["remote", "get-url", "origin"]).is_some())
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

pub(crate) fn resolve_base_branch_candidates(path: &Path, base_branch: &str) -> Vec<String> {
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

fn build_branch_sync_fetch_command(path: &Path, fetch_args: &[&str]) -> std::process::Command {
    let mut cmd = git_command(Some(path));
    cmd.args(fetch_args).env("GIT_TERMINAL_PROMPT", "0");
    cmd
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
        let mut cmd = build_branch_sync_fetch_command(path, &fetch_args);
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

pub(crate) fn resolve_pr_base_commit(
    path: &Path,
    base_ref: Option<&str>,
) -> Result<String, String> {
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

pub(crate) fn resolve_pr_head_commit(
    path: &Path,
    head_ref: Option<&str>,
) -> Result<String, String> {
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

    fn init_repo_with_commit(dir: &Path, branch: &str) {
        git(dir, &["init", "-b", branch]);
        git(dir, &["config", "user.email", "test@example.com"]);
        git(dir, &["config", "user.name", "Test User"]);
        fs::write(dir.join("README.md"), "# Test\n").unwrap();
        git(dir, &["add", "README.md"]);
        git(dir, &["commit", "-m", "initial commit"]);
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

    #[test]
    fn test_has_unpushed_commits_across_tracking_and_base_commit_states() {
        let tmp = crate::test_support::tempdir().unwrap();
        let base = tmp.path();

        // Missing or non-git directory returns error.
        assert!(has_unpushed_commits(base.join("missing").to_str().unwrap(), None).is_err());
        assert!(has_unpushed_commits(base.to_str().unwrap(), None).is_err());

        // Local-only repo without remote or commits (unborn HEAD) returns false.
        let unborn = base.join("unborn");
        fs::create_dir_all(&unborn).unwrap();
        git(&unborn, &["init", "-b", "main"]);
        assert!(!has_unpushed_commits(unborn.to_str().unwrap(), None).unwrap());

        // Local-only repo without origin remote returns false when unchanged from base_commit or no base_commit.
        let local_only = base.join("local-only");
        fs::create_dir_all(&local_only).unwrap();
        init_repo_with_commit(&local_only, "main");
        let local_init = get_head_commit(local_only.to_str().unwrap()).unwrap();
        assert!(!has_unpushed_commits(local_only.to_str().unwrap(), None).unwrap());
        assert!(!has_unpushed_commits(local_only.to_str().unwrap(), Some(&local_init)).unwrap());

        // Repo with bare origin remote.
        let bare = base.join("origin.git");
        let work = base.join("work");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&work).unwrap();
        git(&bare, &["init", "--bare", "-b", "main"]);
        init_repo_with_commit(&work, "main");
        let remote_url = format!("file://{}", bare.display());
        git(&work, &["remote", "add", "origin", &remote_url]);
        let work_str = work.to_str().unwrap();
        let init_sha = get_head_commit(work_str).unwrap();

        // Before initial push: unchanged relative to base_commit => false; with None => true.
        assert!(!has_unpushed_commits(work_str, Some(&init_sha)).unwrap());
        assert!(has_unpushed_commits(work_str, None).unwrap());

        // Push main to origin => now up to date (even when base_commit is None).
        git(&work, &["push", "-u", "origin", "main"]);
        assert!(!has_unpushed_commits(work_str, None).unwrap());
        assert!(!has_unpushed_commits(work_str, Some(&init_sha)).unwrap());

        // Local commit ahead of origin/main => true.
        fs::write(work.join("one.txt"), "one\n").unwrap();
        git(&work, &["add", "one.txt"]);
        git(&work, &["commit", "-m", "local one"]);
        let one_sha = get_head_commit(work_str).unwrap();
        assert!(has_unpushed_commits(work_str, None).unwrap());
        assert!(has_unpushed_commits(work_str, Some(&one_sha)).unwrap());

        // Pushing brings main back in sync => false even when base_commit is earlier init_sha.
        git(&work, &["push", "origin", "main"]);
        assert!(!has_unpushed_commits(work_str, None).unwrap());
        assert!(!has_unpushed_commits(work_str, Some(&init_sha)).unwrap());

        // New feature branch branched off origin/main (no upstream, no origin/feat) => false while unchanged.
        git(&work, &["checkout", "-b", "feat/new"]);
        let feat_base = get_head_commit(work_str).unwrap();
        assert!(!has_unpushed_commits(work_str, Some(&feat_base)).unwrap());
        assert!(!has_unpushed_commits(work_str, None).unwrap());

        // New commit on feat/new before first push => true (with or without base_commit).
        fs::write(work.join("feat.txt"), "feat\n").unwrap();
        git(&work, &["add", "feat.txt"]);
        git(&work, &["commit", "-m", "feat commit"]);
        assert!(has_unpushed_commits(work_str, Some(&feat_base)).unwrap());
        assert!(has_unpushed_commits(work_str, None).unwrap());

        // Detached HEAD returns an error.
        git(&work, &["checkout", "--detach", "HEAD"]);
        assert!(has_unpushed_commits(work_str, Some(&feat_base)).is_err());

        // Custom upstream remote (not named origin) is detected via @{upstream}.
        let alt_bare = base.join("alt.git");
        fs::create_dir_all(&alt_bare).unwrap();
        git(&alt_bare, &["init", "--bare", "-b", "alt-branch"]);
        let alt_work = base.join("alt-work");
        fs::create_dir_all(&alt_work).unwrap();
        init_repo_with_commit(&alt_work, "alt-branch");
        let alt_url = format!("file://{}", alt_bare.display());
        git(&alt_work, &["remote", "add", "upstream", &alt_url]);
        git(&alt_work, &["push", "-u", "upstream", "alt-branch"]);
        let alt_str = alt_work.to_str().unwrap();
        assert!(!has_unpushed_commits(alt_str, None).unwrap());
        fs::write(alt_work.join("alt.txt"), "alt\n").unwrap();
        git(&alt_work, &["add", "alt.txt"]);
        git(&alt_work, &["commit", "-m", "alt commit"]);
        assert!(has_unpushed_commits(alt_str, None).unwrap());
    }

    #[test]
    fn test_branch_sync_fetch_command_does_not_override_ssh_auth_sock() {
        let tmp = crate::test_support::tempdir().unwrap();
        let cmd = build_branch_sync_fetch_command(tmp.path(), &["fetch", "--no-tags", "origin"]);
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
}
