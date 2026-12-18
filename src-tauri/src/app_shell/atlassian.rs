use crate::atlassian_mcp::{
    AtlassianEndpoints, ConnectorStatus, CreateAtlassianIssueParams,
    CreateAtlassianIssueWithSubtasksParams, CreatedJiraIssue, CreatedJiraIssueWithSubtasks,
    JiraIssueDetail, JiraIssueSummary, JiraIssueType, JiraProject,
    connect_atlassian_mcp_with_endpoints, create_atlassian_issue_with_endpoints,
    create_atlassian_issue_with_subtasks_with_endpoints, disconnect_atlassian_mcp_from_conn,
    get_atlassian_connector_status_from_conn, get_atlassian_issue_with_endpoints,
    list_atlassian_issue_types_with_endpoints, list_atlassian_projects_with_endpoints,
    search_atlassian_issues_with_endpoints, select_atlassian_tenant_from_conn,
};
use crate::issue_draft::SubtaskDraft;
use crate::{DbState, HttpClientState};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

/// Returns the current connection status for the Atlassian MCP v2 connector.
#[tauri::command]
pub fn get_atlassian_connector_status(
    state: State<'_, DbState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_atlassian_connector_status");
    let conn = state.lock("get_atlassian_connector_status")?;
    get_atlassian_connector_status_from_conn(&conn)
}

/// Runs the Atlassian OAuth PKCE flow in the system browser and persists the connected session.
#[tauri::command]
pub async fn connect_atlassian_mcp(
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("connect_atlassian_mcp");
    let endpoints = AtlassianEndpoints::default();
    connect_atlassian_mcp_with_endpoints(&http_state.api, &state.0, &endpoints, |auth_url| {
        app.opener()
            .open_url(auth_url, None::<&str>)
            .map_err(|e| format!("Failed to open browser for Atlassian login: {e}"))
    })
    .await
}

/// Switches the active Atlassian cloud site/tenant for the connected account.
#[tauri::command]
pub fn select_atlassian_tenant(
    tenant_id: String,
    state: State<'_, DbState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("select_atlassian_tenant");
    let conn = state.lock("select_atlassian_tenant")?;
    select_atlassian_tenant_from_conn(&conn, &tenant_id)
}

/// Removes the saved Atlassian MCP v2 connector credentials.
#[tauri::command]
pub fn disconnect_atlassian_mcp(state: State<'_, DbState>) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("disconnect_atlassian_mcp");
    let conn = state.lock("disconnect_atlassian_mcp")?;
    disconnect_atlassian_mcp_from_conn(&conn)
}

/// Searches Jira issues via the connected Atlassian MCP v2 session.
#[tauri::command]
pub async fn search_atlassian_issues(
    query: String,
    max_results: Option<u32>,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<JiraIssueSummary>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("search_atlassian_issues");
    search_atlassian_issues_with_endpoints(
        &http_state.api,
        &state.0,
        &query,
        max_results,
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Fetches detailed Jira issue metadata and comments via Atlassian MCP v2.
#[tauri::command]
pub async fn get_atlassian_issue(
    issue_key: String,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<JiraIssueDetail, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_atlassian_issue");
    get_atlassian_issue_with_endpoints(
        &http_state.api,
        &state.0,
        &issue_key,
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Lists accessible Jira projects for the active Atlassian site.
#[tauri::command]
pub async fn list_atlassian_projects(
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<JiraProject>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_atlassian_projects");
    list_atlassian_projects_with_endpoints(
        &http_state.api,
        &state.0,
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Lists available Jira issue types for a project.
#[tauri::command]
pub async fn list_atlassian_issue_types(
    project_key: String,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<JiraIssueType>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_atlassian_issue_types");
    list_atlassian_issue_types_with_endpoints(
        &http_state.api,
        &state.0,
        &project_key,
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Creates a single Jira issue via Atlassian MCP v2.
#[tauri::command]
pub async fn create_atlassian_issue(
    project_key: String,
    issue_type_name: String,
    summary: String,
    description: String,
    labels: Vec<String>,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<CreatedJiraIssue, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_atlassian_issue");
    create_atlassian_issue_with_endpoints(
        &http_state.api,
        &state.0,
        CreateAtlassianIssueParams {
            project_key: &project_key,
            issue_type_name: &issue_type_name,
            summary: &summary,
            description: &description,
            labels: &labels,
        },
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Creates a parent Jira issue and associated sub-tasks via Atlassian MCP v2.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_atlassian_issue_with_subtasks(
    project_key: String,
    issue_type_name: String,
    summary: String,
    description: String,
    labels: Vec<String>,
    subtasks: Vec<SubtaskDraft>,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<CreatedJiraIssueWithSubtasks, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_atlassian_issue_with_subtasks");
    create_atlassian_issue_with_subtasks_with_endpoints(
        &http_state.api,
        &state.0,
        CreateAtlassianIssueWithSubtasksParams {
            project_key: &project_key,
            issue_type_name: &issue_type_name,
            summary: &summary,
            description: &description,
            labels: &labels,
            subtasks: &subtasks,
        },
        &AtlassianEndpoints::default(),
    )
    .await
}
