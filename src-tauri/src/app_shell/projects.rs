use crate::db::Project;
use crate::git::GitInfo;
use crate::worktree::WorktreeInfo;
use crate::{
    DbState, HttpClientState, atlassian_mcp, db, git, issue_update, paths, techs, worktree,
};
use tauri::State;

fn resolve_project_path(
    state: &State<'_, DbState>,
    project_id: i64,
    context: &'static str,
) -> Result<String, String> {
    let conn = state.lock(context)?;
    let project = db::get_project(&conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))?;
    Ok(project.path)
}

/// Lists all registered projects.
#[tauri::command]
pub fn list_projects(state: State<'_, DbState>) -> Result<Vec<Project>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_projects");
    let conn = state.lock("list_projects")?;
    db::list_projects(&conn).map_err(|e| e.to_string())
}

/// Validates a project folder path and inserts or updates the project record.
#[tauri::command]
pub async fn add_project(path: String, state: State<'_, DbState>) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("add_project");
    let path_for_check = path.clone();
    tauri::async_runtime::spawn_blocking(move || db::validate_project_folder(&path_for_check))
        .await
        .map_err(|e| e.to_string())??;
    let conn = state.lock("add_project")?;
    db::insert_or_update_project(&conn, &path)
}

/// Removes a project by ID.
#[tauri::command]
pub fn remove_project(id: i64, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("remove_project");
    let conn = state.lock("remove_project")?;
    db::remove_project(&conn, id)
}

/// Renames a project.
#[tauri::command]
pub fn rename_project(
    project_id: i64,
    name: String,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("rename_project");
    let conn = state.lock("rename_project")?;
    db::rename_project(&conn, project_id, &name)
}

/// Sets the issue tracking source (`jira` or `github`) for a project.
#[tauri::command]
pub fn set_project_issue_source(
    project_id: i64,
    issue_source: String,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_issue_source");
    let conn = state.lock("set_project_issue_source")?;
    db::set_project_issue_source(&conn, project_id, &issue_source)
}

/// Sets or clears the custom Jira JQL filter for a project.
#[tauri::command]
pub fn set_project_jira_jql(
    project_id: i64,
    jira_jql: Option<String>,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_jira_jql");
    let conn = state.lock("set_project_jira_jql")?;
    db::set_project_jira_jql(&conn, project_id, jira_jql.as_deref())
}

/// Configures the orchestrator agent, model, and default workflow for a project.
#[tauri::command]
pub fn set_project_orchestrator_settings(
    project_id: i64,
    agent_id: String,
    model: String,
    workflow_id: Option<i64>,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_orchestrator_settings");
    let conn = state.lock("set_project_orchestrator_settings")?;
    db::set_project_orchestrator_settings(&conn, project_id, &agent_id, &model, workflow_id)
}

/// Lists available issue statuses for a project's configured issue source.
#[tauri::command]
pub async fn list_project_issue_statuses(
    project_id: i64,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<String>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_issue_statuses");
    let issue_source = {
        let conn = state.lock("list_project_issue_statuses")?;
        let project = db::get_project(&conn, project_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Project {project_id} not found"))?;
        project.issue_source
    };
    match issue_update::IssueProvider::from_issue_source(&issue_source)? {
        issue_update::IssueProvider::GitHub => Ok(issue_update::native_github_statuses()),
        issue_update::IssueProvider::Jira => {
            atlassian_mcp::list_atlassian_statuses_with_endpoints(
                &http_state.api,
                &state.0,
                &atlassian_mcp::AtlassianEndpoints::default(),
            )
            .await
        }
    }
}

/// Lists pull request templates discovered in a project repository.
#[tauri::command]
pub async fn list_project_pr_templates(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<git::PrTemplateInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_pr_templates");
    let project_path = resolve_project_path(&state, project_id, "list_project_pr_templates")?;
    tauri::async_runtime::spawn_blocking(move || git::list_pr_templates(&project_path))
        .await
        .map_err(|e| e.to_string())
}

/// Lists GitHub Actions workflow files discovered in a project repository.
#[tauri::command]
pub async fn list_project_github_workflows(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<git::GithubWorkflowInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_github_workflows");
    let project_path = resolve_project_path(&state, project_id, "list_project_github_workflows")?;
    tauri::async_runtime::spawn_blocking(move || git::list_github_workflows(&project_path))
        .await
        .map_err(|e| e.to_string())
}

/// Runs `git fetch origin` in the project repository.
#[tauri::command]
pub async fn fetch_project_origin(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("fetch_project_origin");
    let project_path = resolve_project_path(&state, project_id, "fetch_project_origin")?;
    tauri::async_runtime::spawn_blocking(move || git::fetch_origin(&project_path))
        .await
        .map_err(|e| e.to_string())?
}

/// Lists remote branch names for a project repository.
#[tauri::command]
pub async fn list_project_remote_branches(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<String>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_remote_branches");
    let project_path = resolve_project_path(&state, project_id, "list_project_remote_branches")?;
    tauri::async_runtime::spawn_blocking(move || git::list_remote_branches(&project_path))
        .await
        .map_err(|e| e.to_string())
}

/// Lists local branch names for a project repository.
#[tauri::command]
pub async fn list_project_local_branches(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<String>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_local_branches");
    let project_path = resolve_project_path(&state, project_id, "list_project_local_branches")?;
    tauri::async_runtime::spawn_blocking(move || git::list_local_branches(&project_path))
        .await
        .map_err(|e| e.to_string())?
}

/// Computes ahead/behind pull status for the current branch in a project repository.
#[tauri::command]
pub async fn get_project_pull_status(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<git::PullStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_project_pull_status");
    let project_path = resolve_project_path(&state, project_id, "get_project_pull_status")?;
    tauri::async_runtime::spawn_blocking(move || git::get_pull_status(&project_path))
        .await
        .map_err(|e| e.to_string())?
}

/// Switches the active local git branch in a project repository.
#[tauri::command]
pub async fn switch_project_branch(
    project_id: i64,
    branch: String,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("switch_project_branch");
    let project_path = resolve_project_path(&state, project_id, "switch_project_branch")?;
    tauri::async_runtime::spawn_blocking(move || git::switch_local_branch(&project_path, &branch))
        .await
        .map_err(|e| e.to_string())?
}

/// Pulls the current branch in a project repository.
#[tauri::command]
pub async fn pull_project_branch(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<String, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("pull_project_branch");
    let project_path = resolve_project_path(&state, project_id, "pull_project_branch")?;
    tauri::async_runtime::spawn_blocking(move || git::pull_current_branch(&project_path))
        .await
        .map_err(|e| e.to_string())?
}

/// Detects languages, frameworks, and tools in a project directory.
#[tauri::command]
pub async fn detect_project_technologies(
    path: String,
) -> Result<techs::ProjectTechnologies, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_project_technologies");
    tauri::async_runtime::spawn_blocking(move || techs::detect_project_technologies(&path))
        .await
        .map_err(|e| e.to_string())?
}

/// Reads git repository metadata for a filesystem path.
#[tauri::command]
pub async fn get_git_info(path: String) -> Result<GitInfo, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_git_info");
    tauri::async_runtime::spawn_blocking(move || git::get_git_info(&path))
        .await
        .map_err(|e| e.to_string())
}

/// Lists worktrees managed for the repository at `path`.
#[tauri::command]
pub async fn list_worktrees(
    path: String,
    app: tauri::AppHandle,
) -> Result<Vec<WorktreeInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_worktrees");
    let worktrees_root = paths::app_dir(&app, super::WORKTREES_SUBDIR)?;

    tauri::async_runtime::spawn_blocking(move || {
        worktree::list_worktrees_in_dir(&worktrees_root, &path)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Creates a new worktree under the app's worktrees directory.
#[tauri::command]
pub async fn create_worktree(
    path: String,
    name: String,
    app: tauri::AppHandle,
) -> Result<WorktreeInfo, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_worktree");
    let worktrees_root = paths::app_dir(&app, super::WORKTREES_SUBDIR)?;

    tauri::async_runtime::spawn_blocking(move || {
        worktree::create_worktree_in_dir(&worktrees_root, &path, &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Removes a worktree from disk and git metadata.
#[tauri::command]
pub async fn remove_worktree(
    path: String,
    name: String,
    force: Option<bool>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("remove_worktree");
    let worktrees_root = paths::app_dir(&app, super::WORKTREES_SUBDIR)?;

    tauri::async_runtime::spawn_blocking(move || {
        worktree::remove_worktree_in_dir(&worktrees_root, &path, &name, force.unwrap_or(false))
    })
    .await
    .map_err(|e| e.to_string())?
}
