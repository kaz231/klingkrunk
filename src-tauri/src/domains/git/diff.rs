use super::branches::{
    resolve_base_branch_candidates, resolve_pr_base_commit, resolve_pr_head_commit,
};
use super::command::{git_command, run_git, run_git_checked, run_git_raw};
use std::path::Path;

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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::git::branches::{
        commit_with_message, ensure_branch_pushed_without_unpushed_commits, get_head_commit,
        has_staged_changes, stage_all,
    };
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
}
