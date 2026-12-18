use crate::git::{GitInfo, get_git_info, git_command};
use regex::Regex;
use serde::Serialize;
use std::fs;
use std::path::Path;
use std::sync::OnceLock;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct WorktreeInfo {
    pub name: String,
    pub path: String,
    pub git: GitInfo,
}

/// Extracts the directory name from a project path.
pub fn project_dir_name(project_path: &str) -> Option<&str> {
    Path::new(project_path)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
}

/// Lists worktree directories under `<worktrees_root>/<project_dir_name>`.
pub fn list_worktrees_in_dir(
    worktrees_root: &Path,
    project_path: &str,
) -> Result<Vec<WorktreeInfo>, String> {
    let Some(dir_name) = project_dir_name(project_path) else {
        return Ok(Vec::new());
    };

    let project_worktrees_dir = worktrees_root.join(dir_name);
    if !project_worktrees_dir.is_dir() {
        return Ok(Vec::new());
    }

    let entries = fs::read_dir(&project_worktrees_dir).map_err(|e| e.to_string())?;
    let mut worktrees = Vec::new();

    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }

        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') {
            continue;
        }

        let path_str = path.to_string_lossy().to_string();
        let git = get_git_info(&path_str);
        worktrees.push(WorktreeInfo {
            name: name.to_string(),
            path: path_str,
            git,
        });
    }

    worktrees.sort_by_key(|a| a.name.to_lowercase());
    Ok(worktrees)
}

fn validate_worktree_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Worktree name cannot be empty".to_string());
    }
    if trimmed.starts_with('.') {
        return Err("Worktree name cannot start with '.'".to_string());
    }
    if trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
        || trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err(
            "Worktree name cannot contain spaces, slashes, '..', or control characters".to_string(),
        );
    }
    Ok(trimmed)
}

fn git_error_detail(output: &std::process::Output, fallback_cmd: &str) -> String {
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

static INVALID_BRANCH_NAME_RE: OnceLock<Regex> = OnceLock::new();

fn invalid_branch_name_regex() -> &'static Regex {
    INVALID_BRANCH_NAME_RE.get_or_init(|| {
        Regex::new(r"(?:^[.\-/]|[./]$|\.lock(?:/|$)|\.\.|//|/\.|@\{|[\\~^:?*\[\s\p{Cc}])")
            .expect("branch name validation regex must compile")
    })
}

/// Validated, trimmed git branch name.
#[derive(Debug, Clone, PartialEq, Eq)]
struct BranchName(String);

impl BranchName {
    /// Parses and validates a git branch name against ref formatting rules.
    fn parse(raw: &str) -> Result<Self, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("Branch name cannot be empty".to_string());
        }
        if trimmed == "@" || invalid_branch_name_regex().is_match(trimmed) {
            return Err("Invalid git branch name".to_string());
        }
        Ok(Self(trimmed.to_string()))
    }

    /// Parses a base branch that may optionally carry an `origin/` prefix.
    fn from_origin_source(raw: &str) -> Result<Self, String> {
        let trimmed = raw.trim();
        if let Some(stripped) = trimmed.strip_prefix("origin/") {
            if stripped.trim().is_empty() {
                return Err("Base branch 'origin/' is missing a branch name".to_string());
            }
            return Self::parse(stripped);
        }
        Self::parse(trimmed)
    }

    /// Returns the validated branch name value.
    fn value(&self) -> &str {
        &self.0
    }

    /// Derives the sanitized worktree directory name for this branch.
    fn worktree_dir_name(&self) -> String {
        let sanitized = self.0.replace('/', "-");
        sanitized.trim_matches('-').to_string()
    }
}

fn remote_origin_branch_exists(project_path: &Path, branch: &BranchName) -> Result<bool, String> {
    let branch_name = branch.value();
    let full_ref = format!("refs/remotes/origin/{branch_name}");
    let output = git_command(Some(project_path))
        .args(["show-ref", "--verify", "--quiet", &full_ref])
        .output()
        .map_err(|e| format!("Failed to verify remote ref 'origin/{branch_name}': {e}"))?;
    Ok(output.status.success())
}

fn resolve_worktree_start_point(
    project_path: &str,
    base_branch: Option<&str>,
    use_origin: bool,
) -> Result<Option<String>, String> {
    let normalized_base = base_branch.map(str::trim).filter(|s| !s.is_empty());
    if !use_origin {
        if let Some(base) = normalized_base
            && base.starts_with('-')
        {
            return Err("Invalid base branch name".to_string());
        }
        return Ok(normalized_base.map(str::to_string));
    }

    let raw_source = match normalized_base {
        Some(base) => base.to_string(),
        None => {
            let info = get_git_info(project_path);
            if !info.is_repo {
                return Err("Project directory is not a git repository".to_string());
            }
            if info.is_detached {
                return Err(
                    "Cannot base worktree on origin when HEAD is detached and no base branch is configured"
                        .to_string(),
                );
            }
            info.branch
                .map(|b| b.trim().to_string())
                .filter(|b| !b.is_empty())
                .ok_or_else(|| {
                    "Could not determine current local branch for origin worktree creation"
                        .to_string()
                })?
        }
    };

    let source_branch = BranchName::from_origin_source(&raw_source)?;
    let origin_ref = format!("origin/{}", source_branch.value());
    if !remote_origin_branch_exists(Path::new(project_path), &source_branch)? {
        return Err(format!("Remote branch '{origin_ref}' does not exist"));
    }

    Ok(Some(format!("refs/remotes/{origin_ref}")))
}

/// Creates a git worktree under `<worktrees_root>/<project_dir_name>/<sanitized_name>`
/// on branch `branch_name`, optionally starting from `base_branch` or `origin/<source_branch>`.
pub fn create_worktree_with_branch(
    worktrees_root: &Path,
    project_path: &str,
    branch_name: &str,
    base_branch: Option<&str>,
    use_origin: bool,
) -> Result<WorktreeInfo, String> {
    let branch = BranchName::parse(branch_name)?;
    let wt_dir_name = branch.worktree_dir_name();
    if wt_dir_name.is_empty() {
        return Err("Worktree directory name cannot be empty".to_string());
    }

    let start_point = resolve_worktree_start_point(project_path, base_branch, use_origin)?;

    let dir_name = project_dir_name(project_path)
        .ok_or_else(|| "Could not determine project directory name".to_string())?;

    let wt_dir = worktrees_root.join(dir_name).join(&wt_dir_name);
    if wt_dir.exists() {
        return Err(format!("Worktree '{wt_dir_name}' already exists"));
    }

    if let Some(parent) = wt_dir.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let mut cmd = git_command(Some(Path::new(project_path)));
    cmd.arg("worktree").arg("add");
    if use_origin {
        cmd.arg("--no-track");
    }
    cmd.args(["-b", branch.value()]).arg(&wt_dir);

    if let Some(ref base) = start_point {
        cmd.arg(base);
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to run git worktree add: {e}"))?;

    if !output.status.success() {
        return Err(git_error_detail(&output, "git worktree add"));
    }

    let path_str = wt_dir.to_string_lossy().to_string();
    let git = get_git_info(&path_str);
    Ok(WorktreeInfo {
        name: wt_dir_name,
        path: path_str,
        git,
    })
}

/// Creates a git worktree and branch under `<worktrees_root>/<project_dir_name>/<name>`.
pub fn create_worktree_in_dir(
    worktrees_root: &Path,
    project_path: &str,
    name: &str,
) -> Result<WorktreeInfo, String> {
    let wt_name = validate_worktree_name(name)?;
    let dir_name = project_dir_name(project_path)
        .ok_or_else(|| "Could not determine project directory name".to_string())?;

    let wt_dir = worktrees_root.join(dir_name).join(wt_name);
    if wt_dir.exists() {
        return Err(format!("Worktree '{wt_name}' already exists"));
    }

    if let Some(parent) = wt_dir.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    let output = git_command(Some(Path::new(project_path)))
        .args(["worktree", "add", "-b", wt_name])
        .arg(&wt_dir)
        .output()
        .map_err(|e| format!("Failed to run git worktree add: {e}"))?;

    if !output.status.success() {
        return Err(git_error_detail(&output, "git worktree add"));
    }

    let path_str = wt_dir.to_string_lossy().to_string();
    let git = get_git_info(&path_str);
    Ok(WorktreeInfo {
        name: wt_name.to_string(),
        path: path_str,
        git,
    })
}

/// Checks whether a git worktree directory under `<worktrees_root>/<project_dir_name>/<name>`
/// has uncommitted modifications or untracked files. Missing worktrees are treated as clean.
pub fn ensure_worktree_clean_in_dir(
    worktrees_root: &Path,
    project_path: &str,
    name: &str,
) -> Result<(), String> {
    let wt_name = validate_worktree_name(name)?;
    let dir_name = project_dir_name(project_path)
        .ok_or_else(|| "Could not determine project directory name".to_string())?;

    let wt_dir = worktrees_root.join(dir_name).join(wt_name);
    if !wt_dir.exists() {
        return Ok(());
    }

    let output = git_command(Some(&wt_dir))
        .args(["status", "--porcelain"])
        .output()
        .map_err(|e| format!("Failed to check worktree '{wt_name}' status: {e}"))?;

    if !output.status.success() {
        return Err(git_error_detail(&output, "git status"));
    }

    if !output.stdout.is_empty() {
        return Err(format!(
            "Worktree '{wt_name}' contains modified or untracked files"
        ));
    }

    Ok(())
}

/// Removes a git worktree under `<worktrees_root>/<project_dir_name>/<name>` and deletes its local branch.
pub fn remove_worktree_in_dir(
    worktrees_root: &Path,
    project_path: &str,
    name: &str,
    force: bool,
) -> Result<(), String> {
    let wt_name = validate_worktree_name(name)?;
    let dir_name = project_dir_name(project_path)
        .ok_or_else(|| "Could not determine project directory name".to_string())?;

    let wt_dir = worktrees_root.join(dir_name).join(wt_name);
    if !wt_dir.exists() {
        return Err(format!("Worktree '{wt_name}' does not exist"));
    }

    let branch_to_delete = {
        let info = get_git_info(&wt_dir.to_string_lossy());
        if info.is_repo && !info.is_detached {
            info.branch
        } else {
            None
        }
    };

    let mut cmd = git_command(Some(Path::new(project_path)));
    cmd.args(["worktree", "remove"]);
    if force {
        cmd.arg("--force");
    }
    cmd.arg(&wt_dir);

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to run git worktree remove: {e}"))?;

    if !output.status.success() {
        return Err(git_error_detail(&output, "git worktree remove"));
    }

    if let Some(branch) = branch_to_delete {
        let branch_output = git_command(Some(Path::new(project_path)))
            .args(["branch", "-D", &branch])
            .output()
            .map_err(|e| format!("Failed to run git branch -D: {e}"))?;

        if !branch_output.status.success() {
            return Err(git_error_detail(&branch_output, "git branch -D"));
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn test_missing_worktrees_dir_returns_empty() {
        let root = crate::test_support::tempdir().unwrap();
        let list = list_worktrees_in_dir(root.path(), "/Users/test/Projects/KlingKrunk").unwrap();
        assert!(list.is_empty());
    }

    #[test]
    fn test_lists_worktree_directories_and_ignores_files_and_hidden() {
        let root = crate::test_support::tempdir().unwrap();
        let project_wt_dir = root.path().join("KlingKrunk");
        fs::create_dir_all(project_wt_dir.join("zeta")).unwrap();
        fs::create_dir_all(project_wt_dir.join("alpha")).unwrap();
        fs::create_dir_all(project_wt_dir.join(".hidden")).unwrap();
        fs::write(project_wt_dir.join(".DS_Store"), "").unwrap();
        fs::write(project_wt_dir.join("notes.txt"), "hi").unwrap();

        let list = list_worktrees_in_dir(root.path(), "/Users/test/Projects/KlingKrunk").unwrap();
        let names: Vec<&str> = list.iter().map(|w| w.name.as_str()).collect();
        assert_eq!(names, vec!["alpha", "zeta"]);
    }

    #[test]
    fn test_reads_git_branch_for_real_worktree() {
        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("my-repo");
        let worktrees_root = base.path().join("worktrees");
        let wt_dir = worktrees_root.join("my-repo").join("feat-one");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(wt_dir.parent().unwrap()).unwrap();

        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "user.name", "Test User"]);
        fs::write(repo.join("README.md"), "# Repo\n").unwrap();
        git(&repo, &["add", "README.md"]);
        git(&repo, &["commit", "-m", "initial"]);
        git(
            &repo,
            &[
                "worktree",
                "add",
                "-b",
                "feat/one",
                wt_dir.to_str().unwrap(),
            ],
        );

        let list = list_worktrees_in_dir(&worktrees_root, repo.to_str().unwrap()).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "feat-one");
        assert!(list[0].git.is_repo);
        assert_eq!(list[0].git.branch.as_deref(), Some("feat/one"));
        assert!(!list[0].git.is_detached);
    }

    #[test]
    fn test_create_worktree_in_dir_creates_branch_and_directory() {
        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("my-repo");
        let worktrees_root = base.path().join("worktrees");
        fs::create_dir_all(&repo).unwrap();

        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "user.name", "Test User"]);
        fs::write(repo.join("README.md"), "# Repo\n").unwrap();
        git(&repo, &["add", "README.md"]);
        git(&repo, &["commit", "-m", "initial"]);

        let created =
            create_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "sf-42--fix-bug")
                .unwrap();
        assert_eq!(created.name, "sf-42--fix-bug");
        assert!(created.git.is_repo);
        assert_eq!(created.git.branch.as_deref(), Some("sf-42--fix-bug"));

        let list = list_worktrees_in_dir(&worktrees_root, repo.to_str().unwrap()).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].name, "sf-42--fix-bug");

        let dup = create_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "sf-42--fix-bug");
        assert!(dup.is_err());

        let invalid = create_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "bad name");
        assert!(invalid.is_err());
    }

    fn branch_exists(repo: &Path, branch: &str) -> bool {
        git_command(Some(repo))
            .args([
                "show-ref",
                "--verify",
                "--quiet",
                &format!("refs/heads/{branch}"),
            ])
            .output()
            .expect("git show-ref should run")
            .status
            .success()
    }

    #[test]
    fn test_remove_worktree_in_dir_removes_clean_and_respects_force() {
        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("my-repo");
        let worktrees_root = base.path().join("worktrees");
        fs::create_dir_all(&repo).unwrap();

        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "user.name", "Test User"]);
        fs::write(repo.join("README.md"), "# Repo\n").unwrap();
        git(&repo, &["add", "README.md"]);
        git(&repo, &["commit", "-m", "initial"]);

        // Clean worktree removal also deletes branch
        let clean =
            create_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "clean-wt").unwrap();
        assert!(Path::new(&clean.path).is_dir());
        assert!(branch_exists(&repo, "clean-wt"));
        remove_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "clean-wt", false).unwrap();
        assert!(!Path::new(&clean.path).exists());
        assert!(!branch_exists(&repo, "clean-wt"));

        // Dirty worktree requires force; branch remains if removal fails
        let dirty =
            create_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "dirty-wt").unwrap();
        fs::write(Path::new(&dirty.path).join("untracked.txt"), "changes\n").unwrap();

        let err =
            remove_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "dirty-wt", false);
        assert!(err.is_err());
        assert!(Path::new(&dirty.path).is_dir());
        assert!(branch_exists(&repo, "dirty-wt"));

        remove_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "dirty-wt", true).unwrap();
        assert!(!Path::new(&dirty.path).exists());
        assert!(!branch_exists(&repo, "dirty-wt"));

        // Missing and invalid names fail
        assert!(
            remove_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "missing", false)
                .is_err()
        );
        assert!(
            remove_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "../escape", false)
                .is_err()
        );
    }

    #[test]
    fn test_ensure_worktree_clean_in_dir_detects_modified_and_untracked_files() {
        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("my-repo");
        let worktrees_root = base.path().join("worktrees");
        fs::create_dir_all(&repo).unwrap();

        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "user.name", "Test User"]);
        fs::write(repo.join("README.md"), "# Repo\n").unwrap();
        git(&repo, &["add", "README.md"]);
        git(&repo, &["commit", "-m", "initial"]);

        // Missing worktree is treated as clean
        ensure_worktree_clean_in_dir(&worktrees_root, repo.to_str().unwrap(), "missing").unwrap();

        let wt =
            create_worktree_in_dir(&worktrees_root, repo.to_str().unwrap(), "check-wt").unwrap();
        ensure_worktree_clean_in_dir(&worktrees_root, repo.to_str().unwrap(), "check-wt").unwrap();

        // Untracked file makes it dirty
        fs::write(Path::new(&wt.path).join("untracked.txt"), "hi\n").unwrap();
        let err = ensure_worktree_clean_in_dir(&worktrees_root, repo.to_str().unwrap(), "check-wt")
            .unwrap_err();
        assert!(err.contains("modified or untracked files"));

        // Clean up untracked, then modify tracked file
        fs::remove_file(Path::new(&wt.path).join("untracked.txt")).unwrap();
        fs::write(Path::new(&wt.path).join("README.md"), "# Edited\n").unwrap();
        let err2 =
            ensure_worktree_clean_in_dir(&worktrees_root, repo.to_str().unwrap(), "check-wt")
                .unwrap_err();
        assert!(err2.contains("modified or untracked files"));
    }

    #[test]
    fn test_create_worktree_with_slash_branch() {
        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("my-repo");
        let worktrees_root = base.path().join("worktrees");
        fs::create_dir_all(&repo).unwrap();

        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "user.name", "Test User"]);
        fs::write(repo.join("README.md"), "# Repo\n").unwrap();
        git(&repo, &["add", "README.md"]);
        git(&repo, &["commit", "-m", "initial"]);

        let created = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/SF-99-add-workflows",
            Some("main"),
            false,
        )
        .unwrap();

        assert_eq!(created.name, "feat-SF-99-add-workflows");
        assert_eq!(
            created.git.branch.as_deref(),
            Some("feat/SF-99-add-workflows")
        );
        assert!(Path::new(&created.path).is_dir());
        assert!(branch_exists(&repo, "feat/SF-99-add-workflows"));

        // Removing the worktree also deletes the slash branch
        remove_worktree_in_dir(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat-SF-99-add-workflows",
            false,
        )
        .unwrap();
        assert!(!Path::new(&created.path).exists());
        assert!(!branch_exists(&repo, "feat/SF-99-add-workflows"));
    }

    fn head_commit(dir: &Path) -> String {
        let out = git_command(Some(dir))
            .args(["rev-parse", "HEAD"])
            .output()
            .expect("rev-parse HEAD should run");
        assert!(out.status.success());
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    #[test]
    fn test_create_worktree_with_branch_uses_local_or_origin_refs_and_rejects_missing_refs() {
        let base = crate::test_support::tempdir().unwrap();
        let bare = base.path().join("origin.git");
        let seed = base.path().join("seed");
        let repo = base.path().join("my-repo");
        let worktrees_root = base.path().join("worktrees");
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&seed).unwrap();

        git(&bare, &["init", "--bare", "-b", "main"]);
        git(&seed, &["init", "-b", "main"]);
        git(&seed, &["config", "user.email", "test@example.com"]);
        git(&seed, &["config", "user.name", "Test User"]);
        let remote_url = format!("file://{}", bare.display());
        git(&seed, &["remote", "add", "origin", &remote_url]);
        fs::write(seed.join("README.md"), "# Base\n").unwrap();
        git(&seed, &["add", "README.md"]);
        git(&seed, &["commit", "-m", "initial"]);
        git(&seed, &["push", "-u", "origin", "main"]);

        // Clone repo at initial commit.
        git(
            base.path(),
            &["clone", "-b", "main", &remote_url, repo.to_str().unwrap()],
        );
        git(&repo, &["config", "user.email", "test@example.com"]);
        git(&repo, &["config", "user.name", "Test User"]);
        let local_main_sha = head_commit(&repo);

        // Advance origin/main and add origin/develop in seed without pulling local main.
        fs::write(seed.join("README.md"), "# Origin Main Ahead\n").unwrap();
        git(&seed, &["add", "README.md"]);
        git(&seed, &["commit", "-m", "origin main ahead"]);
        let origin_main_sha = head_commit(&seed);
        git(&seed, &["push", "origin", "main"]);

        git(&seed, &["checkout", "-b", "develop"]);
        fs::write(seed.join("develop.txt"), "dev\n").unwrap();
        git(&seed, &["add", "develop.txt"]);
        git(&seed, &["commit", "-m", "origin develop"]);
        let origin_develop_sha = head_commit(&seed);
        git(&seed, &["push", "origin", "develop"]);

        crate::git::fetch_origin(repo.to_str().unwrap()).unwrap();
        assert_ne!(local_main_sha, origin_main_sha);

        // 1. use_origin = false uses local HEAD (when base_branch is None) or local base_branch.
        let from_local_head = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/from-local-head",
            None,
            false,
        )
        .unwrap();
        assert_eq!(
            head_commit(Path::new(&from_local_head.path)),
            local_main_sha
        );

        let from_local_base = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/from-local-base",
            Some("main"),
            false,
        )
        .unwrap();
        assert_eq!(
            head_commit(Path::new(&from_local_base.path)),
            local_main_sha
        );

        // 2. use_origin = true with no base_branch resolves current local branch (main) -> origin/main.
        let from_origin_current = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/from-origin-current",
            None,
            true,
        )
        .unwrap();
        assert_eq!(
            head_commit(Path::new(&from_origin_current.path)),
            origin_main_sha
        );

        // 3. use_origin = true with workflow base_branch (including origin/ prefix without duplication).
        let from_origin_base = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/from-origin-develop",
            Some("develop"),
            true,
        )
        .unwrap();
        assert_eq!(
            head_commit(Path::new(&from_origin_base.path)),
            origin_develop_sha
        );

        let from_origin_prefixed = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/from-origin-prefixed",
            Some("origin/develop"),
            true,
        )
        .unwrap();
        assert_eq!(
            head_commit(Path::new(&from_origin_prefixed.path)),
            origin_develop_sha
        );

        // 4. Missing remote ref fails cleanly.
        let missing_ref = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/missing-origin",
            Some("nonexistent"),
            true,
        )
        .unwrap_err();
        assert!(missing_ref.contains("origin/nonexistent"), "{missing_ref}");

        // 5. Detached HEAD without base_branch fails when use_origin = true, but succeeds when base_branch exists on origin.
        git(&repo, &["checkout", "--detach", "HEAD"]);
        let detached_err = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/detached-fail",
            None,
            true,
        )
        .unwrap_err();
        assert!(
            detached_err.to_lowercase().contains("detached"),
            "{detached_err}"
        );

        let detached_with_base = create_worktree_with_branch(
            &worktrees_root,
            repo.to_str().unwrap(),
            "feat/detached-ok",
            Some("develop"),
            true,
        )
        .unwrap();
        assert_eq!(
            head_commit(Path::new(&detached_with_base.path)),
            origin_develop_sha
        );
    }

    #[test]
    fn test_branch_name_parse_and_origin_source() {
        let valid = BranchName::parse("  feat/SF-196-origin  ").unwrap();
        assert_eq!(valid.value(), "feat/SF-196-origin");
        assert_eq!(valid.worktree_dir_name(), "feat-SF-196-origin");

        assert_eq!(
            BranchName::from_origin_source("  origin/release/v1.0  ")
                .unwrap()
                .value(),
            "release/v1.0"
        );
        assert_eq!(
            BranchName::from_origin_source("main").unwrap().value(),
            "main"
        );

        assert!(BranchName::parse("").is_err());
        assert!(BranchName::parse("   ").is_err());
        assert!(BranchName::from_origin_source("origin/").is_err());
        assert!(BranchName::from_origin_source("origin/   ").is_err());

        for invalid in [
            ".hidden",
            "-flag",
            "/leading",
            "trailing/",
            "trailing.",
            "foo.lock",
            "foo.lock/bar",
            "feat/.hidden",
            "a..b",
            "feat//bad",
            "feat\\bad",
            "a~1",
            "a^2",
            "a:b",
            "a?b",
            "a*b",
            "a[b",
            "a@{1}",
            "@",
            "bad name",
            "bad\tname",
            "bad\x00name",
        ] {
            assert!(
                BranchName::parse(invalid).is_err(),
                "expected '{invalid}' to be rejected"
            );
        }
    }
}
