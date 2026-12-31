mod auth;
mod issues;
mod mcp;
mod repos;

pub use auth::{
    DisconnectGithubResult, GithubAccountStatus, GithubDeviceFlowPollResult, GithubDeviceFlowStart,
    default_client_id, disconnect_github_account_in_conn, get_project_github_token,
    get_project_github_token_with_endpoints, get_project_github_token_with_endpoints_and_sink,
    list_github_accounts_from_conn, poll_github_device_flow_with_endpoints,
    set_project_github_account_in_conn, start_github_device_flow_with_endpoints,
};
pub(crate) use auth::{resolve_project_github_connector, resolve_project_github_token_strict};
pub use issues::{
    CreatedGithubIssue, CreatedGithubIssueWithSubtasks, GithubComment,
    GithubIssueContentUpdateParams, GithubIssueCreateParams, GithubIssueDetail,
    GithubIssueReadParams, GithubIssueSearchParams, GithubIssueSummary,
    GithubIssueWithSubtasksCreateParams, GithubSubIssuesSummary, UpdatedGithubIssue,
    create_github_issue_with_endpoints, create_github_issue_with_endpoints_and_sink,
    create_github_issue_with_subtasks_with_endpoints,
    create_github_issue_with_subtasks_with_endpoints_and_sink,
    get_github_issue_subtasks_with_endpoints, get_github_issue_subtasks_with_endpoints_and_sink,
    get_github_issue_with_endpoints, get_github_issue_with_endpoints_and_sink,
    search_github_issues_with_endpoints, search_github_issues_with_endpoints_and_sink,
    update_github_issue_content_with_endpoints,
    update_github_issue_content_with_endpoints_and_sink,
    update_github_issue_with_endpoints_and_sink,
};
pub use mcp::{
    ALLOWED_TOOLS, call_project_github_tool_with_conn, call_project_github_tool_with_endpoints,
    call_project_github_tool_with_endpoints_and_sink, call_project_github_tool_with_sink,
    is_allowed_tool,
};
pub(crate) use mcp::{call_github_tool_checked, github_rest_get_json, run_with_github_mcp_session};
pub use repos::{
    ProjectGithubRepo, build_project_github_repos, detect_github_owner_repo,
    parse_github_owner_repo,
};

use crate::domains::connectors::mcp::HttpFallbackTransport;
use crate::domains::connectors::repository::{ConnectorRecord, get_connector, upsert_connector};
use crate::domains::projects::get_project;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

pub const PROVIDER_ID: &str = "github";
pub(crate) const GITHUB_REST_LOG_LABEL: &str = "GitHub REST";
pub const GITHUB_CREDENTIALS_EXPIRED_EVENT: &str = "github-mcp-credentials-expired";
const CONNECTOR_STATUS_ERROR: &str = "error";
pub const MCP_ENDPOINT: &str = "https://api.githubcopilot.com/mcp/";
pub const DEVICE_CODE_URL: &str = "https://github.com/login/device/code";
pub const OAUTH_TOKEN_URL: &str = "https://github.com/login/oauth/access_token";
pub const GITHUB_API_BASE_URL: &str = "https://api.github.com";
#[allow(dead_code)]
pub const GITHUB_USER_API_URL: &str = "https://api.github.com/user";
#[allow(dead_code)]
pub const GITHUB_USER_EMAILS_API_URL: &str = "https://api.github.com/user/emails";
pub const REQUESTED_SCOPES: &str = "repo workflow read:user user:email";

/// Built-in GitHub OAuth App Client ID for KlingKrunk Device Flow.
pub const DEFAULT_CLIENT_ID: Option<&str> = Some("Ov23li87ffzRvdACZNKr");

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct GithubCredentialsExpiredPayload {
    pub connector_id: Option<String>,
    pub account_name: Option<String>,
    pub error: String,
}

pub trait GithubEventSink: Send + Sync {
    fn emit_credentials_expired(&self, payload: &GithubCredentialsExpiredPayload);
}

/// Returns `true` if `err` indicates expired, revoked, or invalid GitHub OAuth/MCP credentials.
pub fn is_github_credentials_expired_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    if lower.contains("http 500")
        || lower.contains("http 502")
        || lower.contains("http 503")
        || lower.contains("http 504")
    {
        return false;
    }

    const EXPIRY_PATTERNS: &[&str] = &[
        "http 401",
        "401 unauthorized",
        "returned 401",
        "bad credentials",
        "token expired",
        "expired token",
        "expired_token",
        "token has expired",
        "invalid_token",
        "invalid token",
        "bad_refresh_token",
        "refresh token passed is incorrect or expired",
        "invalid_grant",
        "incorrect_client_credentials",
        "unauthorized_client",
        "github account has no access token",
        "please reconnect the github account",
        "error (-32001)",
    ];
    if EXPIRY_PATTERNS
        .iter()
        .any(|pattern| lower.contains(pattern))
    {
        return true;
    }
    lower.contains("github mcp") && lower.contains("unauthorized")
}

pub fn mark_connector_credentials_expired(
    conn_mutex: &Mutex<rusqlite::Connection>,
    connector_id: &str,
    err: &str,
) {
    let Ok(conn) = crate::diagnostics::lock_db_mutex(
        conn_mutex,
        "github_mcp::mark_connector_credentials_expired",
    ) else {
        return;
    };
    if let Ok(Some(mut record)) = get_connector(&conn, connector_id) {
        record.status = CONNECTOR_STATUS_ERROR.to_string();
        record.last_error = Some(err.to_string());
        let _ = upsert_connector(&conn, &record);
    }
}

pub fn mark_project_github_credentials_expired(
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    err: &str,
) -> Option<GithubCredentialsExpiredPayload> {
    let conn = crate::diagnostics::lock_db_mutex(
        conn_mutex,
        "github_mcp::mark_project_github_credentials_expired",
    )
    .ok()?;
    let project = get_project(&conn, project_id).ok().flatten()?;
    let connector_id = project.github_connector_id?;
    let mut record = get_connector(&conn, &connector_id).ok().flatten()?;
    record.status = CONNECTOR_STATUS_ERROR.to_string();
    record.last_error = Some(err.to_string());
    let _ = upsert_connector(&conn, &record);
    Some(GithubCredentialsExpiredPayload {
        connector_id: Some(record.id),
        account_name: record.account_name,
        error: err.to_string(),
    })
}

pub(crate) fn notify_github_credentials_expired(
    conn_mutex: &Mutex<rusqlite::Connection>,
    record: &ConnectorRecord,
    err: &str,
    sink: Option<&dyn GithubEventSink>,
) {
    mark_connector_credentials_expired(conn_mutex, &record.id, err);
    if let Some(s) = sink {
        s.emit_credentials_expired(&GithubCredentialsExpiredPayload {
            connector_id: Some(record.id.clone()),
            account_name: record.account_name.clone(),
            error: err.to_string(),
        });
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct GithubEndpoints {
    pub mcp_endpoint: String,
    pub device_code_url: String,
    pub oauth_token_url: String,
    pub api_base_url: String,
    #[doc(hidden)]
    pub http_fallback: Option<HttpFallbackTransport>,
}

impl Default for GithubEndpoints {
    fn default() -> Self {
        Self {
            mcp_endpoint: MCP_ENDPOINT.to_string(),
            device_code_url: DEVICE_CODE_URL.to_string(),
            oauth_token_url: OAUTH_TOKEN_URL.to_string(),
            api_base_url: GITHUB_API_BASE_URL.to_string(),
            http_fallback: None,
        }
    }
}

impl GithubEndpoints {
    pub fn with_http_fallback(mut self, fallback: Option<HttpFallbackTransport>) -> Self {
        self.http_fallback = fallback;
        self
    }
}
