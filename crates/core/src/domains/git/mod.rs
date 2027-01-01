mod branches;
mod command;
mod diff;
mod templates;
mod worktree;

pub use branches::{
    GitInfo, MergeabilityCheckOutcome, PullStatus, PullSyncErrorKind, check_mergeability,
    commit_with_message, ensure_branch_pushed_without_unpushed_commits,
    ensure_husky_worktree_support, fetch_origin, fetch_origin_branch, get_git_info,
    get_head_commit, get_pull_status, has_staged_changes, has_unpushed_commits,
    is_branch_pushed_to_origin, list_local_branches, list_remote_branches, pull_current_branch,
    push_head_with_upstream, stage_all, switch_local_branch,
};
pub use command::{
    HERMETIC_GIT_ENV, check_ssh_agent_ready, enable_hermetic_git_for_process, git_command,
    git_command_hermetic, origin_uses_ssh, resolve_ssh_auth_sock,
};
pub use diff::{
    capture_worktree_diff, get_commit_log_since_base, get_diff_since_base, get_pr_diff,
    get_staged_status_and_diff,
};
pub use templates::{
    GithubWorkflowInfo, PrTemplateInfo, list_github_workflows, list_pr_templates, read_pr_template,
};
pub use worktree::{
    WorktreeInfo, create_worktree_in_dir, create_worktree_with_branch,
    ensure_worktree_clean_in_dir, list_worktrees_in_dir, project_dir_name, remove_worktree_in_dir,
};
