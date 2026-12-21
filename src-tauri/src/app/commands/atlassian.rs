use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::connectors::atlassian::{
    self as atlassian_mcp, AtlassianEndpoints, AtlassianOAuthExchangeParams, ConnectorStatus,
    CreateAtlassianIssueParams, CreateAtlassianIssueWithSubtasksParams, CreatedJiraIssue,
    CreatedJiraIssueWithSubtasks, JiraIssueDetail, JiraIssueSummary, JiraIssueType, JiraProject,
    UpdateAtlassianIssueContentParams, UpdatedJiraIssue,
};
use klingkrunk_core::http::HttpClientState;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

/// Returns the current Atlassian MCP v2 connector status from SQLite.
#[tauri::command]
pub fn get_atlassian_connector_status(
    state: State<'_, DbState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_atlassian_connector_status");
    let conn = state.lock("get_atlassian_connector_status")?;
    atlassian_mcp::get_atlassian_connector_status_from_conn(&conn)
}

/// Runs the browser PKCE OAuth flow to connect Atlassian MCP v2.
#[tauri::command]
pub async fn connect_atlassian_mcp(
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("connect_atlassian_mcp");
    let http = http_state.api.clone();
    let endpoints = AtlassianEndpoints::default();
    let prepared = atlassian_mcp::prepare_atlassian_oauth_with_endpoints(&http, &endpoints).await?;

    app.opener()
        .open_url(&prepared.auth_url, None::<&str>)
        .map_err(|e| format!("Failed to open browser for Atlassian login: {e}"))?;

    let listener = prepared.listener;
    let expected_state = prepared.oauth_state;
    let code = tauri::async_runtime::spawn_blocking(move || {
        atlassian_mcp::wait_for_atlassian_oauth_callback(listener, &expected_state)
    })
    .await
    .map_err(|e| e.to_string())??;

    atlassian_mcp::complete_atlassian_oauth_with_endpoints(
        &http,
        &state.0,
        AtlassianOAuthExchangeParams {
            client_id: &prepared.client_id,
            client_secret: prepared.client_secret.as_deref(),
            code: &code,
            redirect_uri: &prepared.redirect_uri,
            code_verifier: &prepared.code_verifier,
            resource: &prepared.resource,
            token_endpoint: &prepared.token_endpoint,
        },
        &endpoints,
    )
    .await
}

/// Switches the active Atlassian cloud tenant for the connected account.
#[tauri::command]
pub fn select_atlassian_tenant(
    tenant_id: String,
    state: State<'_, DbState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("select_atlassian_tenant");
    let conn = state.lock("select_atlassian_tenant")?;
    atlassian_mcp::select_atlassian_tenant_in_conn(&conn, &tenant_id)
}

/// Disconnects the Atlassian MCP v2 connector and removes stored credentials.
#[tauri::command]
pub fn disconnect_atlassian_mcp(state: State<'_, DbState>) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("disconnect_atlassian_mcp");
    let conn = state.lock("disconnect_atlassian_mcp")?;
    atlassian_mcp::disconnect_atlassian_mcp_in_conn(&conn)
}

/// Searches Jira issues through the connected Atlassian MCP session.
#[tauri::command]
pub async fn search_atlassian_issues(
    query: String,
    max_results: Option<u32>,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<JiraIssueSummary>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("search_atlassian_issues");
    atlassian_mcp::search_atlassian_issues_with_endpoints(
        &http_state.api,
        &state.0,
        &query,
        max_results,
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Fetches full Jira issue details for `issue_key` via Atlassian MCP.
#[tauri::command]
pub async fn get_atlassian_issue(
    issue_key: String,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<JiraIssueDetail, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_atlassian_issue");
    atlassian_mcp::get_atlassian_issue_with_endpoints(
        &http_state.api,
        &state.0,
        &issue_key,
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Lists Jira projects accessible to the connected Atlassian account.
#[tauri::command]
pub async fn list_atlassian_projects(
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<JiraProject>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_atlassian_projects");
    atlassian_mcp::list_atlassian_projects_with_endpoints(
        &http_state.api,
        &state.0,
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Lists issue types available in the given Jira project.
#[tauri::command]
pub async fn list_atlassian_issue_types(
    project_key: String,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<JiraIssueType>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_atlassian_issue_types");
    atlassian_mcp::list_atlassian_issue_types_with_endpoints(
        &http_state.api,
        &state.0,
        &project_key,
        &AtlassianEndpoints::default(),
    )
    .await
}

/// Creates a single Jira issue in `project_key`.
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
    atlassian_mcp::create_atlassian_issue_with_endpoints(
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

/// Creates a parent Jira issue and its child subtasks in `project_key`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_atlassian_issue_with_subtasks(
    project_key: String,
    issue_type_name: String,
    summary: String,
    description: String,
    labels: Vec<String>,
    subtasks: Vec<klingkrunk_core::domains::issues::SubtaskDraft>,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<CreatedJiraIssueWithSubtasks, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_atlassian_issue_with_subtasks");
    atlassian_mcp::create_atlassian_issue_with_subtasks_with_endpoints(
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

/// Updates the summary and description of an existing Jira issue.
#[tauri::command]
pub async fn update_atlassian_issue_content(
    issue_key: String,
    summary: String,
    description: String,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<UpdatedJiraIssue, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_atlassian_issue_content");
    atlassian_mcp::update_atlassian_issue_content_with_endpoints(
        &http_state.api,
        &state.0,
        UpdateAtlassianIssueContentParams {
            issue_key: &issue_key,
            summary: &summary,
            description: &description,
        },
        &AtlassianEndpoints::default(),
    )
    .await
}
