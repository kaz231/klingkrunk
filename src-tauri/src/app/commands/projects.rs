use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::connectors::atlassian as atlassian_mcp;
use klingkrunk_core::domains::git;
use klingkrunk_core::domains::issues::{IssueProvider, native_github_statuses};
use klingkrunk_core::domains::projects::{self, Project, ProjectNote};
use klingkrunk_core::domains::tasks;
use klingkrunk_core::domains::workflows::{
    self, Workflow, WorkflowEdgeInput, WorkflowGraphInput, WorkflowLoopGroupInput,
    WorkflowNodeInput,
};
use klingkrunk_core::http::HttpClientState;
use tauri::State;

fn resolve_project_path(
    state: &State<'_, DbState>,
    project_id: i64,
    context: &'static str,
) -> Result<String, String> {
    let conn = state.lock(context)?;
    let project = projects::get_project(&conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))?;
    Ok(project.path)
}

/// Lists all registered projects.
#[tauri::command]
pub fn list_projects(state: State<'_, DbState>) -> Result<Vec<Project>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_projects");
    let conn = state.lock("list_projects")?;
    projects::list_projects(&conn).map_err(|e| e.to_string())
}

/// Validates a project folder path and inserts or updates the project record.
#[tauri::command]
pub async fn add_project(path: String, state: State<'_, DbState>) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("add_project");
    let path_for_check = path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        projects::validate_project_folder(&path_for_check)
    })
    .await
    .map_err(|e| e.to_string())??;
    let conn = state.lock("add_project")?;
    projects::insert_or_update_project(&conn, &path)
}

/// Removes a project by ID.
#[tauri::command]
pub fn remove_project(id: i64, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("remove_project");
    let conn = state.lock("remove_project")?;
    projects::remove_project(&conn, id)
}

/// Renames an existing project.
#[tauri::command]
pub fn rename_project(
    project_id: i64,
    name: String,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("rename_project");
    let conn = state.lock("rename_project")?;
    projects::rename_project(&conn, project_id, &name)
}

/// Updates a project's configured issue source provider (`jira` or `github`).
#[tauri::command]
pub fn set_project_issue_source(
    project_id: i64,
    issue_source: String,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_issue_source");
    let conn = state.lock("set_project_issue_source")?;
    projects::set_project_issue_source(&conn, project_id, &issue_source)
}

/// Updates a project's default Jira JQL filter.
#[tauri::command]
pub fn set_project_jira_jql(
    project_id: i64,
    jira_jql: Option<String>,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_jira_jql");
    let conn = state.lock("set_project_jira_jql")?;
    projects::set_project_jira_jql(&conn, project_id, jira_jql.as_deref())
}

/// Updates a project's default orchestrator agent, model, and workflow.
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
    projects::set_project_orchestrator_settings(&conn, project_id, &agent_id, &model, workflow_id)
}

/// Lists all workflows configured for `project_id`.
#[tauri::command]
pub fn list_project_workflows(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<Workflow>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_workflows");
    let conn = state.lock("list_project_workflows")?;
    workflows::list_workflows_for_project(&conn, project_id).map_err(|e| e.to_string())
}

/// Lists recent blackboard examples stored for `project_id`.
#[tauri::command]
pub fn list_project_blackboard_examples(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<std::collections::BTreeMap<String, Vec<String>>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_blackboard_examples");
    let conn = state.lock("list_project_blackboard_examples")?;
    tasks::list_project_blackboard_examples(&conn, project_id).map_err(|e| e.to_string())
}

/// Lists pull request templates present in a project's repository.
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

/// Lists GitHub Actions workflow files present in a project's repository.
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

/// Fetches the `origin` remote for a project's repository.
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

/// Lists remote branch names for a project's repository.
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

/// Lists local branch names for a project's repository.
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

/// Returns git pull ahead/behind status for the project's current branch.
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

/// Checks out an existing local branch in a project's repository.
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

/// Pulls updates for the current branch in a project's repository.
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

/// Creates a workflow definition under `project_id`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn create_project_workflow(
    project_id: i64,
    name: String,
    is_default: bool,
    branch_template: String,
    base_branch: Option<String>,
    nodes: Vec<WorkflowNodeInput>,
    edges: Vec<WorkflowEdgeInput>,
    loop_groups: Vec<WorkflowLoopGroupInput>,
    state: State<'_, DbState>,
) -> Result<Workflow, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_project_workflow");
    let conn = state.lock("create_project_workflow")?;
    let graph = WorkflowGraphInput {
        nodes,
        edges,
        loop_groups,
    };
    workflows::create_workflow(
        &conn,
        project_id,
        &name,
        is_default,
        &branch_template,
        base_branch.as_deref(),
        &graph,
    )
}

/// Updates an existing workflow definition by `workflow_id`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub fn update_project_workflow(
    workflow_id: i64,
    name: String,
    is_default: bool,
    branch_template: String,
    base_branch: Option<String>,
    nodes: Vec<WorkflowNodeInput>,
    edges: Vec<WorkflowEdgeInput>,
    loop_groups: Vec<WorkflowLoopGroupInput>,
    state: State<'_, DbState>,
) -> Result<Workflow, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_project_workflow");
    let conn = state.lock("update_project_workflow")?;
    let graph = WorkflowGraphInput {
        nodes,
        edges,
        loop_groups,
    };
    workflows::update_workflow(
        &conn,
        workflow_id,
        &name,
        is_default,
        &branch_template,
        base_branch.as_deref(),
        &graph,
    )
}

/// Deletes a workflow definition by `workflow_id`.
#[tauri::command]
pub fn delete_project_workflow(workflow_id: i64, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_project_workflow");
    let conn = state.lock("delete_project_workflow")?;
    workflows::delete_workflow(&conn, workflow_id)
}

/// Lists all notes for a project ordered by `updated_at` descending.
#[tauri::command]
pub fn list_project_notes(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<ProjectNote>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_notes");
    let conn = state.lock("list_project_notes")?;
    projects::list_project_notes(&conn, project_id).map_err(|e| e.to_string())
}

/// Creates a note for a project (empty content is allowed).
#[tauri::command]
pub fn create_project_note(
    project_id: i64,
    content: String,
    state: State<'_, DbState>,
) -> Result<ProjectNote, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_project_note");
    let conn = state.lock("create_project_note")?;
    projects::create_project_note(&conn, project_id, &content)
}

/// Updates an existing project note's content and `updated_at` timestamp.
#[tauri::command]
pub fn update_project_note(
    note_id: i64,
    content: String,
    state: State<'_, DbState>,
) -> Result<ProjectNote, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_project_note");
    let conn = state.lock("update_project_note")?;
    projects::update_project_note(&conn, note_id, &content)
}

/// Deletes a project note by ID.
#[tauri::command]
pub fn delete_project_note(note_id: i64, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_project_note");
    let conn = state.lock("delete_project_note")?;
    projects::delete_project_note(&conn, note_id)
}

/// Lists available issue statuses for a project's configured issue provider.
#[tauri::command]
pub async fn list_project_issue_statuses(
    project_id: i64,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<String>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_issue_statuses");
    let issue_source = {
        let conn = state.lock("list_project_issue_statuses")?;
        let project = projects::get_project(&conn, project_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Project {project_id} not found"))?;
        project.issue_source
    };
    match IssueProvider::from_issue_source(&issue_source)? {
        IssueProvider::GitHub => Ok(native_github_statuses()),
        IssueProvider::Jira => {
            atlassian_mcp::list_atlassian_statuses_with_endpoints(
                &http_state.api,
                &state.0,
                &atlassian_mcp::AtlassianEndpoints::default(),
            )
            .await
        }
    }
}
