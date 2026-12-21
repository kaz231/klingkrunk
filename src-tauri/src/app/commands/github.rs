use crate::app::adapters::TauriGithubEventSink;
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::connectors::github::{
    self as github_mcp, CreatedGithubIssue, CreatedGithubIssueWithSubtasks, DisconnectGithubResult,
    GithubAccountStatus, GithubDeviceFlowPollResult, GithubDeviceFlowStart, GithubEndpoints,
    GithubIssueContentUpdateParams, GithubIssueCreateParams, GithubIssueDetail,
    GithubIssueReadParams, GithubIssueSearchParams, GithubIssueSummary,
    GithubIssueWithSubtasksCreateParams, ProjectGithubRepo, UpdatedGithubIssue,
};
use klingkrunk_core::domains::projects::{self, Project};
use klingkrunk_core::domains::pull_requests::{self as pr_poller, PullRequestDetails};
use klingkrunk_core::http::HttpClientState;
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

/// Returns the configured default GitHub OAuth client ID, if any.
#[tauri::command]
pub fn get_github_default_client_id() -> Option<String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_github_default_client_id");
    github_mcp::default_client_id()
}

/// Lists all persisted GitHub accounts with their assigned project counts.
#[tauri::command]
pub fn list_github_accounts(state: State<'_, DbState>) -> Result<Vec<GithubAccountStatus>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_github_accounts");
    let conn = state.lock("list_github_accounts")?;
    github_mcp::list_github_accounts_from_conn(&conn).map_err(|e| e.to_string())
}

/// Starts GitHub OAuth Device Flow and opens the verification URL in the user's browser.
#[tauri::command]
pub async fn start_github_device_flow(
    client_id: Option<String>,
    app: AppHandle,
    http_state: State<'_, HttpClientState>,
) -> Result<GithubDeviceFlowStart, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("start_github_device_flow");
    let started = github_mcp::start_github_device_flow_with_endpoints(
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

/// Polls GitHub's OAuth device flow endpoint and persists the account once authorized.
#[tauri::command]
pub async fn poll_github_device_flow(
    device_code: String,
    client_id: String,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<GithubDeviceFlowPollResult, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("poll_github_device_flow");
    github_mcp::poll_github_device_flow_with_endpoints(
        &http_state.api,
        &state.0,
        &device_code,
        &client_id,
        &GithubEndpoints::default(),
    )
    .await
}

/// Disconnects a GitHub account, optionally unassigning projects when `force` is true.
#[tauri::command]
pub fn disconnect_github_account(
    connector_id: String,
    force: Option<bool>,
    state: State<'_, DbState>,
) -> Result<DisconnectGithubResult, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("disconnect_github_account");
    let conn = state.lock("disconnect_github_account")?;
    github_mcp::disconnect_github_account_in_conn(&conn, &connector_id, force.unwrap_or(false))
}

/// Assigns or clears the GitHub connector account for a project.
#[tauri::command]
pub fn set_project_github_account(
    project_id: i64,
    connector_id: Option<String>,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_github_account");
    let conn = state.lock("set_project_github_account")?;
    github_mcp::set_project_github_account_in_conn(&conn, project_id, connector_id.as_deref())
}

/// Detects the `(owner, repo)` GitHub remote for a local project directory.
#[tauri::command]
pub fn detect_project_github_repo(project_path: String) -> Option<(String, String)> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_project_github_repo");
    github_mcp::detect_github_owner_repo(&project_path)
}

/// Calls an arbitrary GitHub MCP tool for a project's configured account.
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
    github_mcp::call_project_github_tool_with_sink(
        &http_state.api,
        &state.0,
        project_id,
        &tool_name,
        arguments,
        Some(&sink),
    )
    .await
}

/// Lists registered projects that have a detectable GitHub repository remote.
#[tauri::command]
pub async fn list_project_github_repos(
    state: State<'_, DbState>,
) -> Result<Vec<ProjectGithubRepo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_github_repos");
    let projects = {
        let conn = state.lock("list_project_github_repos")?;
        projects::list_projects(&conn).map_err(|e| e.to_string())?
    };
    tauri::async_runtime::spawn_blocking(move || github_mcp::build_project_github_repos(projects))
        .await
        .map_err(|e| e.to_string())
}

/// Searches GitHub issues for `owner/repo` using the project or connector credentials.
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
    github_mcp::search_github_issues_with_endpoints_and_sink(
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

/// Fetches a single GitHub issue and its comments from `owner/repo`.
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
    github_mcp::get_github_issue_with_endpoints_and_sink(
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

/// Fetches child sub-issues for a given parent GitHub issue in `owner/repo`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn get_github_issue_subtasks(
    owner: String,
    repo: String,
    issue_number: i64,
    connector_id: Option<String>,
    project_id: Option<i64>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<GithubIssueSummary>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_github_issue_subtasks");
    let sink = TauriGithubEventSink::new(app);
    github_mcp::get_github_issue_subtasks_with_endpoints_and_sink(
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

/// Creates a GitHub issue in `owner/repo`.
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
    github_mcp::create_github_issue_with_endpoints_and_sink(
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

/// Updates the title and body of an existing GitHub issue in `owner/repo`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn update_github_issue_content(
    owner: String,
    repo: String,
    issue_number: i64,
    title: String,
    body: String,
    connector_id: Option<String>,
    project_id: Option<i64>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<UpdatedGithubIssue, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_github_issue_content");
    let sink = TauriGithubEventSink::new(app);
    github_mcp::update_github_issue_content_with_endpoints_and_sink(
        &http_state.api,
        &state.0,
        GithubIssueContentUpdateParams {
            owner: &owner,
            repo: &repo,
            issue_number,
            title: &title,
            body: &body,
            connector_id: connector_id.as_deref(),
            project_id,
        },
        &GithubEndpoints::default(),
        Some(&sink),
    )
    .await
}

/// Creates a parent GitHub issue and links child sub-issues in `owner/repo`.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_github_issue_with_subtasks(
    owner: String,
    repo: String,
    title: String,
    body: String,
    labels: Vec<String>,
    subtasks: Vec<klingkrunk_core::domains::issues::SubtaskDraft>,
    connector_id: Option<String>,
    project_id: Option<i64>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<CreatedGithubIssueWithSubtasks, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_github_issue_with_subtasks");
    let sink = TauriGithubEventSink::new(app);
    github_mcp::create_github_issue_with_subtasks_with_endpoints_and_sink(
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

/// Returns full PR details for a task PR URL, using the poller cache unless `force_refresh` is set.
#[tauri::command]
pub async fn get_task_pr_details(
    project_id: i64,
    pr_url: String,
    force_refresh: Option<bool>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
    poller: State<'_, pr_poller::PrPollerState>,
) -> Result<PullRequestDetails, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_task_pr_details");
    let sink = TauriGithubEventSink::new(app);
    pr_poller::get_or_fetch_task_pr_details_with_cache(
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
