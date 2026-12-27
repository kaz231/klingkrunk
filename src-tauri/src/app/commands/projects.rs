use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::connectors::atlassian as atlassian_mcp;
use klingkrunk_core::domains::git;
use klingkrunk_core::domains::issues::{IssueProvider, native_github_statuses};
use klingkrunk_core::domains::projects::{self, Project, ProjectNote};
use klingkrunk_core::domains::tasks;
use klingkrunk_core::domains::workflows::{
    self, Workflow, WorkflowEdgeInput, WorkflowGraphInput, WorkflowLoopGroupInput,
    WorkflowMutationError, WorkflowNodeInput,
};
use klingkrunk_core::http::HttpClientState;
use serde::Serialize;
use tauri::State;

const COMMAND_ERROR_CODE_INVALID_INPUT: &str = "invalid_input";
const COMMAND_ERROR_CODE_NOT_FOUND: &str = "not_found";
const COMMAND_ERROR_CODE_COMMAND_FAILED: &str = "command_failed";
const RAW_CODE_WORKFLOW_NOT_FOUND: &str = "workflow_not_found";

/// Structured command error matching `StructuredTransportErrorSchema` on the frontend.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(transparent)]
pub struct WorkflowCommandError(Box<WorkflowCommandErrorInner>);

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowCommandErrorInner {
    pub code: &'static str,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub raw_code: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
}

impl std::ops::Deref for WorkflowCommandError {
    type Target = WorkflowCommandErrorInner;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl WorkflowCommandError {
    fn command_failed(message: impl Into<String>) -> Self {
        Self(Box::new(WorkflowCommandErrorInner {
            code: COMMAND_ERROR_CODE_COMMAND_FAILED,
            message: message.into(),
            raw_code: None,
            details: None,
        }))
    }
}

impl From<WorkflowMutationError> for WorkflowCommandError {
    fn from(err: WorkflowMutationError) -> Self {
        let inner = match err {
            WorkflowMutationError::Validation(validation) => WorkflowCommandErrorInner {
                code: COMMAND_ERROR_CODE_INVALID_INPUT,
                raw_code: Some(validation.raw_code().to_string()),
                details: Some(validation.to_details_value()),
                message: validation.message,
            },
            WorkflowMutationError::NotFound(message) => WorkflowCommandErrorInner {
                code: COMMAND_ERROR_CODE_NOT_FOUND,
                raw_code: Some(RAW_CODE_WORKFLOW_NOT_FOUND.to_string()),
                details: None,
                message,
            },
            WorkflowMutationError::Internal(message) => WorkflowCommandErrorInner {
                code: COMMAND_ERROR_CODE_COMMAND_FAILED,
                raw_code: None,
                details: None,
                message,
            },
        };
        Self(Box::new(inner))
    }
}

pub(crate) fn list_project_workflows_core(
    conn: &rusqlite::Connection,
    project_id: i64,
) -> Result<Vec<Workflow>, String> {
    workflows::list_workflows_for_project(conn, project_id).map_err(|e| e.to_string())
}

pub(crate) fn create_project_workflow_core(
    conn: &rusqlite::Connection,
    project_id: i64,
    name: &str,
    is_default: bool,
    branch_template: &str,
    base_branch: Option<&str>,
    graph: &WorkflowGraphInput,
) -> Result<Workflow, WorkflowCommandError> {
    workflows::create_workflow_structured(
        conn,
        project_id,
        name,
        is_default,
        branch_template,
        base_branch,
        graph,
    )
    .map_err(WorkflowCommandError::from)
}

pub(crate) fn update_project_workflow_core(
    conn: &rusqlite::Connection,
    workflow_id: i64,
    name: &str,
    is_default: bool,
    branch_template: &str,
    base_branch: Option<&str>,
    graph: &WorkflowGraphInput,
) -> Result<Workflow, WorkflowCommandError> {
    workflows::update_workflow_structured(
        conn,
        workflow_id,
        name,
        is_default,
        branch_template,
        base_branch,
        graph,
    )
    .map_err(WorkflowCommandError::from)
}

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
    list_project_workflows_core(&conn, project_id)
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
) -> Result<Workflow, WorkflowCommandError> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_project_workflow");
    let conn = state
        .lock("create_project_workflow")
        .map_err(WorkflowCommandError::command_failed)?;
    let graph = WorkflowGraphInput {
        nodes,
        edges,
        loop_groups,
    };
    create_project_workflow_core(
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
) -> Result<Workflow, WorkflowCommandError> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_project_workflow");
    let conn = state
        .lock("update_project_workflow")
        .map_err(WorkflowCommandError::command_failed)?;
    let graph = WorkflowGraphInput {
        nodes,
        edges,
        loop_groups,
    };
    update_project_workflow_core(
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

#[cfg(test)]
mod tests {
    use super::*;
    use klingkrunk_core::db;
    use klingkrunk_core::domains::workflows::{
        AiAgentConfig, STEP_TYPE_AI_AGENT, WorkflowNodeEvent, WorkflowNodeType,
    };
    use klingkrunk_core::test_support;

    fn setup_project_db() -> (test_support::TempDir, rusqlite::Connection, Project) {
        let dir = test_support::tempdir().unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir_all(&repo).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let project = projects::add_project(&conn, repo.to_str().unwrap()).unwrap();
        (dir, conn, project)
    }

    fn loop_graph(iteration_limit: i64) -> WorkflowGraphInput {
        let mut test_node = WorkflowNodeInput::script("test", Some("Run tests"), "pnpm test");
        test_node.loop_group_key = Some("retry_loop".to_string());
        let mut fix_node = WorkflowNodeInput {
            node_key: "fix".to_string(),
            node_type: STEP_TYPE_AI_AGENT.to_string(),
            label: Some("Fix tests".to_string()),
            loop_group_key: Some("retry_loop".to_string()),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: Some("sonnet".to_string()),
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: true,
                interactive: false,
                prompt: "Fix test failure".to_string(),
            }),
            ..WorkflowNodeInput::default()
        };
        fix_node.slack_notification = None;

        WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                test_node,
                fix_node,
                WorkflowNodeInput::end("end_ok", Some("Done")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "end_ok"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
            ],
            loop_groups: vec![WorkflowLoopGroupInput {
                group_key: "retry_loop".to_string(),
                label: Some("Retry Loop".to_string()),
                iteration_limit,
                entry_node_key: "test".to_string(),
            }],
        }
    }

    #[test]
    fn workflow_command_core_round_trips_graph_and_loop_groups() {
        let (_dir, conn, project) = setup_project_db();
        let created = create_project_workflow_core(
            &conn,
            project.id,
            "Graph CI",
            true,
            "feat/{key}",
            Some("main"),
            &loop_graph(3),
        )
        .unwrap();

        assert_eq!(created.nodes.len(), 4);
        assert_eq!(created.nodes[0].node_type, WorkflowNodeType::Start);
        assert_eq!(created.edges.len(), 4);
        assert_eq!(created.loop_groups.len(), 1);
        assert_eq!(created.loop_groups[0].group_key, "retry_loop");
        assert_eq!(created.loop_groups[0].iteration_limit, 3);

        let listed = list_project_workflows_core(&conn, project.id).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].nodes.len(), 4);
        assert_eq!(listed[0].loop_groups.len(), 1);

        let updated = update_project_workflow_core(
            &conn,
            created.id,
            "Updated Graph",
            false,
            "fix/{key}",
            None,
            &WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput::script(
                "lint",
                Some("Lint"),
                "pnpm lint",
            )]),
        )
        .unwrap();
        assert_eq!(updated.name, "Updated Graph");
        assert!(!updated.is_default);
        assert_eq!(updated.nodes.len(), 3);
        assert_eq!(updated.edges.len(), 2);
        assert!(updated.loop_groups.is_empty());
    }

    #[test]
    fn workflow_command_core_returns_structured_validation_and_not_found_errors() {
        let (_dir, conn, project) = setup_project_db();

        let bad_loop_err = create_project_workflow_core(
            &conn,
            project.id,
            "Invalid Loop",
            false,
            "feat/{key}",
            None,
            &loop_graph(-2),
        )
        .unwrap_err();

        let serialized = serde_json::to_value(&bad_loop_err).unwrap();
        assert_eq!(serialized["code"], COMMAND_ERROR_CODE_INVALID_INPUT);
        assert_eq!(serialized["rawCode"], "invalid_loop_group");
        assert_eq!(serialized["details"]["kind"], "loop_group");
        assert_eq!(serialized["details"]["group_key"], "retry_loop");
        assert!(
            serialized["message"]
                .as_str()
                .unwrap()
                .contains("iteration limit cannot be negative")
        );

        let disconnected_err = create_project_workflow_core(
            &conn,
            project.id,
            "Disconnected",
            false,
            "feat/{key}",
            None,
            &WorkflowGraphInput {
                nodes: vec![
                    WorkflowNodeInput::start("start"),
                    WorkflowNodeInput::script("orphan", None, "echo hi"),
                    WorkflowNodeInput::end("end", None),
                ],
                edges: vec![WorkflowEdgeInput::new(
                    "start",
                    WorkflowNodeEvent::Completed,
                    "end",
                )],
                loop_groups: Vec::new(),
            },
        )
        .unwrap_err();
        let serialized_graph = serde_json::to_value(&disconnected_err).unwrap();
        assert_eq!(serialized_graph["code"], COMMAND_ERROR_CODE_INVALID_INPUT);
        assert_eq!(serialized_graph["rawCode"], "invalid_workflow_graph");
        assert_eq!(serialized_graph["details"]["kind"], "graph");
        assert_eq!(serialized_graph["details"]["node_key"], "orphan");

        let not_found_err = update_project_workflow_core(
            &conn,
            999_999,
            "Missing",
            false,
            "feat/{key}",
            None,
            &WorkflowGraphInput::minimal(),
        )
        .unwrap_err();
        assert_eq!(not_found_err.code, COMMAND_ERROR_CODE_NOT_FOUND);
        assert_eq!(
            not_found_err.raw_code.as_deref(),
            Some(RAW_CODE_WORKFLOW_NOT_FOUND)
        );
    }
}
