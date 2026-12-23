use klingkrunk_core::domains::git::{
    GitInfo, capture_worktree_diff, commit_with_message, create_worktree_with_branch,
    enable_hermetic_git_for_process, ensure_husky_worktree_support, get_commit_log_since_base,
    get_git_info, get_head_commit, get_staged_status_and_diff, git_command_hermetic,
    has_staged_changes, is_branch_pushed_to_origin, list_remote_branches, list_worktrees_in_dir,
    origin_uses_ssh, push_head_with_upstream, remove_worktree_in_dir, stage_all,
};
use std::fs;
use std::path::{Path, PathBuf};
use tempfile::{TempDir, tempdir};

fn git_hermetic(dir: &Path, args: &[&str]) -> String {
    let output = git_command_hermetic(Some(dir))
        .args(args)
        .output()
        .expect("spawn git");
    assert!(
        output.status.success(),
        "git {} failed in {}:\nstdout: {}\nstderr: {}",
        args.join(" "),
        dir.display(),
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn configure_local_identity(dir: &Path) {
    git_hermetic(dir, &["config", "user.name", "Integration Tester"]);
    git_hermetic(dir, &["config", "user.email", "tester@example.com"]);
}

struct BareAndCloneFixture {
    _temp: TempDir,
    bare_dir: PathBuf,
    clone_dir: PathBuf,
    wt_root: PathBuf,
}

fn setup_bare_and_clone() -> BareAndCloneFixture {
    enable_hermetic_git_for_process();

    let temp = tempdir().unwrap();
    let bare_dir = temp.path().join("origin.git");
    let seed_dir = temp.path().join("seed");
    let clone_dir = temp.path().join("project-repo");
    let wt_root = temp.path().join("worktrees");

    fs::create_dir_all(&bare_dir).unwrap();
    fs::create_dir_all(&seed_dir).unwrap();
    fs::create_dir_all(&wt_root).unwrap();

    git_hermetic(&bare_dir, &["init", "--bare", "-b", "main"]);

    git_hermetic(&seed_dir, &["init", "-b", "main"]);
    configure_local_identity(&seed_dir);
    fs::write(seed_dir.join("README.md"), "# KlingKrunk Test\n").unwrap();
    fs::write(seed_dir.join("app.txt"), "line1\nline2\n").unwrap();
    git_hermetic(&seed_dir, &["add", "-A"]);
    git_hermetic(&seed_dir, &["commit", "-m", "initial commit"]);

    let remote_url = format!("file://{}", bare_dir.display());
    git_hermetic(&seed_dir, &["remote", "add", "origin", &remote_url]);
    git_hermetic(&seed_dir, &["push", "-u", "origin", "main"]);

    // Also push a second branch (`develop`) so remote branch listing has multiple branches
    git_hermetic(&seed_dir, &["checkout", "-b", "develop"]);
    fs::write(seed_dir.join("DEVELOP.md"), "dev branch\n").unwrap();
    git_hermetic(&seed_dir, &["add", "-A"]);
    git_hermetic(&seed_dir, &["commit", "-m", "develop commit"]);
    git_hermetic(&seed_dir, &["push", "-u", "origin", "develop"]);

    let clone_out = git_command_hermetic(None)
        .args([
            "clone",
            "-b",
            "main",
            &remote_url,
            clone_dir.to_str().unwrap(),
        ])
        .output()
        .unwrap();
    assert!(
        clone_out.status.success(),
        "git clone failed: {}",
        String::from_utf8_lossy(&clone_out.stderr)
    );
    configure_local_identity(&clone_dir);

    BareAndCloneFixture {
        _temp: temp,
        bare_dir,
        clone_dir,
        wt_root,
    }
}

#[test]
fn bare_remote_clone_and_initial_branch_setup() {
    let fx = setup_bare_and_clone();
    let repo_str = fx.clone_dir.to_str().unwrap();

    assert_eq!(
        get_git_info(repo_str),
        GitInfo {
            is_repo: true,
            branch: Some("main".to_string()),
            is_detached: false,
        }
    );
    assert!(!origin_uses_ssh(repo_str));

    let branches = list_remote_branches(repo_str);
    assert_eq!(branches, vec!["main".to_string(), "develop".to_string()]);

    let head_sha = get_head_commit(repo_str).expect("expected HEAD sha");
    assert_eq!(head_sha.len(), 40);
    assert!(head_sha.chars().all(|c| c.is_ascii_hexdigit()));
}

#[test]
fn slash_branch_worktree_creation_listing_and_validation() {
    let fx = setup_bare_and_clone();
    let repo_str = fx.clone_dir.to_str().unwrap();

    let wt = create_worktree_with_branch(&fx.wt_root, repo_str, "feat/test-branch", Some("main"))
        .unwrap();
    assert_eq!(wt.name, "feat-test-branch");
    assert!(wt.path.ends_with("/project-repo/feat-test-branch"));
    assert_eq!(
        wt.git,
        GitInfo {
            is_repo: true,
            branch: Some("feat/test-branch".to_string()),
            is_detached: false,
        }
    );

    let listed = list_worktrees_in_dir(&fx.wt_root, repo_str).unwrap();
    assert_eq!(listed, vec![wt]);

    let dup_err =
        create_worktree_with_branch(&fx.wt_root, repo_str, "feat/test-branch", Some("main"))
            .unwrap_err();
    assert!(dup_err.contains("already exists"));

    for bad_branch in ["../escape", "feat//bad", "bad name", "foo.lock", ".hidden"] {
        assert!(
            create_worktree_with_branch(&fx.wt_root, repo_str, bad_branch, Some("main")).is_err(),
            "expected invalid branch '{bad_branch}' to fail"
        );
    }
}

#[test]
fn worktree_creation_from_origin_branch_uses_no_track_and_rejects_invalid_base() {
    let fx = setup_bare_and_clone();
    let repo_str = fx.clone_dir.to_str().unwrap();

    let origin_wt = create_worktree_with_branch(
        &fx.wt_root,
        repo_str,
        "feat/from-origin-dev",
        Some("origin/develop"),
    )
    .unwrap();
    assert!(Path::new(&origin_wt.path).join("DEVELOP.md").is_file());

    let merge_cfg = git_command_hermetic(Some(&fx.clone_dir))
        .args(["config", "--get", "branch.feat/from-origin-dev.merge"])
        .output()
        .unwrap();
    assert!(
        !merge_cfg.status.success(),
        "--no-track must not set branch tracking config"
    );

    assert!(
        create_worktree_with_branch(&fx.wt_root, repo_str, "feat/missing-local", Some("develop"))
            .unwrap_err()
            .contains("develop")
    );
    assert!(
        create_worktree_with_branch(
            &fx.wt_root,
            repo_str,
            "feat/missing-origin",
            Some("origin/missing"),
        )
        .unwrap_err()
        .contains("origin/missing")
    );
    for bad_base in ["origin/", "bad..ref", "-flag"] {
        assert!(
            create_worktree_with_branch(&fx.wt_root, repo_str, "feat/bad-base", Some(bad_base),)
                .is_err(),
            "expected invalid base branch '{bad_base}' to fail"
        );
    }
}

#[test]
fn husky_worktree_support_copies_helpers_and_runs_hook_on_commit() {
    let fx = setup_bare_and_clone();
    let repo_str = fx.clone_dir.to_str().unwrap();

    // When .husky/ is absent, ensure_husky_worktree_support returns None
    assert!(ensure_husky_worktree_support(repo_str).is_none());

    // Set up real .husky/pre-commit sourcing .husky/_/husky.sh in main clone
    let husky_dir = fx.clone_dir.join(".husky");
    let husky_underscore = husky_dir.join("_");
    fs::create_dir_all(&husky_underscore).unwrap();

    fs::write(fx.clone_dir.join(".gitignore"), ".husky/_/\n").unwrap();
    let helper_path = husky_underscore.join("husky.sh");
    fs::write(
        &helper_path,
        "#!/bin/sh\necho 'husky-executed' > .husky_ran\n",
    )
    .unwrap();
    let pre_commit_path = husky_dir.join("pre-commit");
    fs::write(
        &pre_commit_path,
        "#!/bin/sh\n. \"$(dirname -- \"$0\")/_/husky.sh\"\nexit 0\n",
    )
    .unwrap();

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&helper_path, fs::Permissions::from_mode(0o755)).unwrap();
        fs::set_permissions(&pre_commit_path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    git_hermetic(&fx.clone_dir, &["config", "core.hooksPath", ".husky"]);
    git_hermetic(&fx.clone_dir, &["add", "-A"]);
    git_hermetic(
        &fx.clone_dir,
        &["commit", "--no-verify", "-m", "add husky hook"],
    );

    let wt = create_worktree_with_branch(&fx.wt_root, repo_str, "feat/husky-check", Some("main"))
        .unwrap();
    let wt_path = Path::new(&wt.path);
    configure_local_identity(wt_path);
    assert!(wt_path.join(".husky/pre-commit").is_file());
    assert!(!wt_path.join(".husky/_/husky.sh").exists());

    let msg = ensure_husky_worktree_support(&wt.path).expect("expected husky helper copy");
    assert!(msg.contains("Copied 1 Husky helper file(s)"));
    let wt_helper = wt_path.join(".husky/_/husky.sh");
    assert!(wt_helper.is_file());

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = fs::metadata(&wt_helper).unwrap().permissions().mode();
        assert_ne!(mode & 0o111, 0, "expected executable bit on husky.sh");
    }

    // Idempotent second call returns None
    assert!(ensure_husky_worktree_support(&wt.path).is_none());

    // Actual commit_with_message executes the pre-commit hook which sources .husky/_/husky.sh
    fs::write(wt_path.join("feature.txt"), "hello husky\n").unwrap();
    stage_all(&wt.path).unwrap();
    commit_with_message(&wt.path, "feat: verify husky").unwrap();
    assert!(
        wt_path.join(".husky_ran").is_file(),
        "expected Husky pre-commit hook to run and create .husky_ran"
    );
}

#[test]
fn capture_worktree_diff_tracked_untracked_and_binary() {
    let fx = setup_bare_and_clone();
    let repo_str = fx.clone_dir.to_str().unwrap();

    let wt =
        create_worktree_with_branch(&fx.wt_root, repo_str, "feat/diff-test", Some("main")).unwrap();
    let wt_path = Path::new(&wt.path);
    configure_local_identity(wt_path);

    let base_sha = get_head_commit(&wt.path).unwrap();

    // Committed change + committed tracked binary after base_sha
    fs::write(wt_path.join("README.md"), "# KlingKrunk Test\nupdated\n").unwrap();
    fs::write(
        wt_path.join("logo.bin"),
        [0x89_u8, 0x50, 0x4E, 0x47, 0x00, 0x01, 0x02],
    )
    .unwrap();
    git_hermetic(wt_path, &["add", "README.md", "logo.bin"]);
    git_hermetic(wt_path, &["commit", "-m", "commit text and binary"]);

    // Unstaged modification on tracked text
    fs::write(wt_path.join("app.txt"), "line1\nline2\nunstaged-line3\n").unwrap();

    // Untracked text file
    fs::write(wt_path.join("notes.txt"), "note a\nnote b\n").unwrap();

    // Untracked binary with NUL byte -> should be skipped cleanly
    fs::write(wt_path.join("untracked.bin"), [0x00_u8, 0x01, 0xFF, 0xFE]).unwrap();

    let diff_from_base = capture_worktree_diff(&wt.path, Some(&base_sha));
    assert!(diff_from_base.contains("README.md"));
    assert!(diff_from_base.contains("+updated"));
    assert!(diff_from_base.contains("app.txt"));
    assert!(diff_from_base.contains("+unstaged-line3"));
    assert!(diff_from_base.contains("new file mode 100644"));
    assert!(diff_from_base.contains("+++ b/notes.txt"));
    assert!(diff_from_base.contains("+note a"));
    assert!(diff_from_base.contains("Binary files"));
    assert!(diff_from_base.contains("logo.bin"));
    assert!(
        !diff_from_base.contains("untracked.bin"),
        "untracked binary with NUL bytes should be skipped"
    );

    // None diffs against HEAD (uncommitted tracked + untracked text only)
    let diff_from_head = capture_worktree_diff(&wt.path, None);
    assert!(diff_from_head.contains("app.txt"));
    assert!(diff_from_head.contains("notes.txt"));
    assert!(!diff_from_head.contains("README.md"));
    assert!(!diff_from_head.contains("untracked.bin"));
}

#[test]
fn stage_commit_and_push_to_bare_remote() {
    let fx = setup_bare_and_clone();
    let repo_str = fx.clone_dir.to_str().unwrap();

    let wt =
        create_worktree_with_branch(&fx.wt_root, repo_str, "feat/push-flow", Some("main")).unwrap();
    let wt_path = Path::new(&wt.path);
    configure_local_identity(wt_path);

    assert!(!has_staged_changes(&wt.path).unwrap());
    assert!(!is_branch_pushed_to_origin(&wt.path, "feat/push-flow").unwrap());

    fs::write(
        wt_path.join("pushed.txt"),
        "payload line 1\npayload line 2\n",
    )
    .unwrap();
    stage_all(&wt.path).unwrap();
    assert!(has_staged_changes(&wt.path).unwrap());

    let (status, full_diff) = get_staged_status_and_diff(&wt.path, 5000).unwrap();
    assert!(status.contains("pushed.txt"));
    assert!(full_diff.contains("pushed.txt"));

    let (_, truncated_diff) = get_staged_status_and_diff(&wt.path, 10).unwrap();
    assert!(truncated_diff.ends_with("... [diff truncated]"));

    commit_with_message(&wt.path, "SF-42: integration commit").unwrap();
    assert!(!has_staged_changes(&wt.path).unwrap());

    push_head_with_upstream(&wt.path).unwrap();
    assert!(is_branch_pushed_to_origin(&wt.path, "feat/push-flow").unwrap());

    // Inspect bare origin.git directly
    let remote_ref = git_hermetic(
        &fx.bare_dir,
        &["show-ref", "--verify", "refs/heads/feat/push-flow"],
    );
    assert!(remote_ref.contains("refs/heads/feat/push-flow"));
    let remote_subject = git_hermetic(
        &fx.bare_dir,
        &["log", "-1", "--pretty=%s", "refs/heads/feat/push-flow"],
    );
    assert_eq!(remote_subject, "SF-42: integration commit");

    let (base, commit_log) = get_commit_log_since_base(&wt.path, "main", 4096).unwrap();
    assert_eq!(base, "main");
    assert!(commit_log.contains("SF-42: integration commit"));
}

#[test]
fn remove_worktree_clean_dirty_and_force() {
    let fx = setup_bare_and_clone();
    let repo_str = fx.clone_dir.to_str().unwrap();

    // 1. Clean removal (force = false)
    let clean_wt =
        create_worktree_with_branch(&fx.wt_root, repo_str, "feat/clean-rm", Some("main")).unwrap();
    assert_eq!(clean_wt.name, "feat-clean-rm");
    remove_worktree_in_dir(&fx.wt_root, repo_str, "feat-clean-rm", false).unwrap();
    assert!(!Path::new(&clean_wt.path).exists());

    let branch_check = git_command_hermetic(Some(&fx.clone_dir))
        .args(["show-ref", "--verify", "refs/heads/feat/clean-rm"])
        .output()
        .unwrap();
    assert!(!branch_check.status.success());

    let list_porcelain = git_hermetic(&fx.clone_dir, &["worktree", "list", "--porcelain"]);
    assert!(!list_porcelain.contains("feat-clean-rm"));

    // 2. Dirty removal rejected on force=false, succeeds on force=true
    let dirty_wt =
        create_worktree_with_branch(&fx.wt_root, repo_str, "feat/dirty-rm", Some("main")).unwrap();
    fs::write(Path::new(&dirty_wt.path).join("uncommitted.txt"), "dirty\n").unwrap();

    assert!(remove_worktree_in_dir(&fx.wt_root, repo_str, "feat-dirty-rm", false).is_err());
    assert!(Path::new(&dirty_wt.path).exists());
    let branch_still_there = git_command_hermetic(Some(&fx.clone_dir))
        .args(["show-ref", "--verify", "refs/heads/feat/dirty-rm"])
        .output()
        .unwrap();
    assert!(branch_still_there.status.success());

    remove_worktree_in_dir(&fx.wt_root, repo_str, "feat-dirty-rm", true).unwrap();
    assert!(!Path::new(&dirty_wt.path).exists());
    let branch_deleted = git_command_hermetic(Some(&fx.clone_dir))
        .args(["show-ref", "--verify", "refs/heads/feat/dirty-rm"])
        .output()
        .unwrap();
    assert!(!branch_deleted.status.success());

    // 3. Missing / traversal rejections
    assert!(remove_worktree_in_dir(&fx.wt_root, repo_str, "missing-wt", false).is_err());
    assert!(remove_worktree_in_dir(&fx.wt_root, repo_str, "../bad", false).is_err());
    assert!(remove_worktree_in_dir(&fx.wt_root, repo_str, "feat/slash", false).is_err());
}
