use crate::db::Project;
use crate::github_mcp::{
    CreatedGithubIssue, CreatedGithubIssueWithSubtasks, DisconnectGithubResult,
    GithubAccountStatus, GithubDeviceFlowPollResult, GithubDeviceFlowStart, GithubEndpoints,
    GithubIssueCreateParams, GithubIssueDetail, GithubIssueReadParams, GithubIssueSearchParams,
    GithubIssueSummary, GithubIssueWithSubtasksCreateParams, ProjectGithubRepo, PullRequestDetails,
    call_project_github_tool_with_sink, collect_project_github_repos,
    create_github_issue_with_endpoints_and_sink,
    create_github_issue_with_subtasks_with_endpoints_and_sink, default_github_client_id,
    detect_github_owner_repo, disconnect_github_account_from_conn,
    get_github_issue_with_endpoints_and_sink, get_or_fetch_task_pr_details_with_cache,
    list_github_accounts_from_conn, poll_github_device_flow_with_endpoints,
    search_github_issues_with_endpoints_and_sink, start_github_device_flow_with_endpoints,
};
use crate::issue_draft::SubtaskDraft;
use crate::pr_poller::PrPollerState;
use crate::tauri_adapters::TauriGithubEventSink;
use crate::{DbState, HttpClientState, db};
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

/// Returns the default GitHub OAuth client ID from build configuration or environment override.
#[tauri::command]
pub fn get_github_default_client_id() -> Option<String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_github_default_client_id");
    default_github_client_id()
}

/// Lists all connected GitHub accounts along with the count of projects using each.
#[tauri::command]
pub fn list_github_accounts(state: State<'_, DbState>) -> Result<Vec<GithubAccountStatus>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_github_accounts");
    let conn = state.lock("list_github_accounts")?;
    list_github_accounts_from_conn(&conn).map_err(|e| e.to_string())
}

/// Initiates the GitHub OAuth Device Flow and opens the verification URL in the browser.
#[tauri::command]
pub async fn start_github_device_flow(
    client_id: Option<String>,
    app: AppHandle,
    http_state: State<'_, HttpClientState>,
) -> Result<GithubDeviceFlowStart, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("start_github_device_flow");
    let started = start_github_device_flow_with_endpoints(
        &http_state.api,
        client_id,
        &GithubEndpoints::default(),
    )
    .await?;

    let _ = app
        .opener()
        .open_url(&started.verification_uri, None::<&str>);

    Ok(started)
}

/// Polls GitHub for Device Flow completion and persists the connected account when authorized.
#[tauri::command]
pub async fn poll_github_device_flow(
    device_code: String,
    client_id: String,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<GithubDeviceFlowPollResult, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("poll_github_device_flow");
    poll_github_device_flow_with_endpoints(
        &http_state.api,
        &state.0,
        &device_code,
        &client_id,
        &GithubEndpoints::default(),
    )
    .await
}

/// Disconnects a GitHub account connector, requiring `force = true` when projects still reference it.
#[tauri::command]
pub fn disconnect_github_account(
    connector_id: String,
    force: Option<bool>,
    state: State<'_, DbState>,
) -> Result<DisconnectGithubResult, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("disconnect_github_account");
    let mut conn = state.lock("disconnect_github_account")?;
    disconnect_github_account_from_conn(&mut conn, &connector_id, force.unwrap_or(false))
}

/// Associates (or clears) the GitHub account connector for a project.
#[tauri::command]
pub fn set_project_github_account(
    project_id: i64,
    connector_id: Option<String>,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_github_account");
    let conn = state.lock("set_project_github_account")?;
    db::set_project_github_connector(&conn, project_id, connector_id.as_deref())
}

/// Detects the `(owner, repo)` tuple from a local project's git remote.
#[tauri::command]
pub fn detect_project_github_repo(project_path: String) -> Option<(String, String)> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_project_github_repo");
    detect_github_owner_repo(&project_path)
}

/// Invokes an allow-listed GitHub MCP tool in the context of a project's assigned account.
#[tauri::command]
pub async fn call_github_mcp_tool(
    project_id: i64,
    tool_name: String,
    arguments: Value,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Value, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("call_github_mcp_tool");
    let sink = TauriGithubEventSink::new(app);
    call_project_github_tool_with_sink(
        &http_state.api,
        &state.0,
        project_id,
        &tool_name,
        arguments,
        Some(&sink),
    )
    .await
}

/// Scans registered projects on a background thread and returns those with detected GitHub remotes.
#[tauri::command]
pub async fn list_project_github_repos(
    state: State<'_, DbState>,
) -> Result<Vec<ProjectGithubRepo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_github_repos");
    let projects = {
        let conn = state.lock("list_project_github_repos")?;
        db::list_projects(&conn).map_err(|e| e.to_string())?
    };
    tokio::task::spawn_blocking(move || collect_project_github_repos(projects))
        .await
        .map_err(|e| e.to_string())
}

/// Searches GitHub issues for a repository via GitHub MCP.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn search_github_issues(
    owner: String,
    repo: String,
    query: String,
    connector_id: Option<String>,
    project_id: Option<i64>,
    max_results: Option<u32>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<GithubIssueSummary>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("search_github_issues");
    let sink = TauriGithubEventSink::new(app);
    search_github_issues_with_endpoints_and_sink(
        &http_state.api,
        &state.0,
        GithubIssueSearchParams {
            owner: &owner,
            repo: &repo,
            query: &query,
            connector_id: connector_id.as_deref(),
            project_id,
            max_results,
        },
        &GithubEndpoints::default(),
        Some(&sink),
    )
    .await
}

/// Fetches detailed metadata and comments for a GitHub issue via GitHub MCP.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn get_github_issue(
    owner: String,
    repo: String,
    issue_number: i64,
    connector_id: Option<String>,
    project_id: Option<i64>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<GithubIssueDetail, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_github_issue");
    let sink = TauriGithubEventSink::new(app);
    get_github_issue_with_endpoints_and_sink(
        &http_state.api,
        &state.0,
        GithubIssueReadParams {
            owner: &owner,
            repo: &repo,
            issue_number,
            connector_id: connector_id.as_deref(),
            project_id,
        },
        &GithubEndpoints::default(),
        Some(&sink),
    )
    .await
}

/// Creates a GitHub issue via GitHub MCP.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_github_issue(
    owner: String,
    repo: String,
    title: String,
    body: String,
    labels: Vec<String>,
    connector_id: Option<String>,
    project_id: Option<i64>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<CreatedGithubIssue, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_github_issue");
    let sink = TauriGithubEventSink::new(app);
    create_github_issue_with_endpoints_and_sink(
        &http_state.api,
        &state.0,
        GithubIssueCreateParams {
            owner: &owner,
            repo: &repo,
            title: &title,
            body: &body,
            labels: &labels,
            connector_id: connector_id.as_deref(),
            project_id,
        },
        &GithubEndpoints::default(),
        Some(&sink),
    )
    .await
}

/// Creates a parent GitHub issue and linked sub-issues via GitHub MCP.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_github_issue_with_subtasks(
    owner: String,
    repo: String,
    title: String,
    body: String,
    labels: Vec<String>,
    subtasks: Vec<SubtaskDraft>,
    connector_id: Option<String>,
    project_id: Option<i64>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<CreatedGithubIssueWithSubtasks, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_github_issue_with_subtasks");
    let sink = TauriGithubEventSink::new(app);
    create_github_issue_with_subtasks_with_endpoints_and_sink(
        &http_state.api,
        &state.0,
        GithubIssueWithSubtasksCreateParams {
            owner: &owner,
            repo: &repo,
            title: &title,
            body: &body,
            labels: &labels,
            subtasks: &subtasks,
            connector_id: connector_id.as_deref(),
            project_id,
        },
        &GithubEndpoints::default(),
        Some(&sink),
    )
    .await
}

/// Returns cached or freshly fetched pull request details for a task.
#[tauri::command]
pub async fn get_task_pr_details(
    project_id: i64,
    pr_url: String,
    force_refresh: Option<bool>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
    poller: State<'_, PrPollerState>,
) -> Result<PullRequestDetails, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_task_pr_details");
    let sink = TauriGithubEventSink::new(app);
    get_or_fetch_task_pr_details_with_cache(
        &http_state.api,
        &state.0,
        &poller,
        project_id,
        &pr_url,
        force_refresh.unwrap_or(false),
        &GithubEndpoints::default(),
        Some(&sink),
    )
    .await
}
