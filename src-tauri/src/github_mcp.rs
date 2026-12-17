use crate::DbState;
use crate::db::{
    ConnectorRecord, Project, clear_github_connector_from_projects,
    count_projects_using_github_connector, delete_connector, get_connector, get_project,
    list_connectors_by_provider, list_github_connectors_with_project_counts,
    set_project_github_connector, upsert_connector,
};
use crate::mcp_client::{HttpFallbackTransport, McpClient, McpClientConfig, send_reqwest};
use crate::oauth_callback::{
    OAuthRefreshHttpRequest, RefreshCredentialsPolicy, RefreshedOAuthToken, now_epoch_secs,
    refresh_connector_token_if_needed,
};
use reqwest::header::{ACCEPT, AUTHORIZATION, HeaderName, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Mutex;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

pub const PROVIDER_ID: &str = "github";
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

fn notify_github_credentials_expired(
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

pub struct CreatePullRequestParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub head: &'a str,
    pub base: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub draft: bool,
}

pub struct GithubIssueSearchParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub query: &'a str,
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
    pub max_results: Option<u32>,
}

pub struct GithubIssueReadParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub issue_number: i64,
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
}

pub struct GithubIssueCreateParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub labels: &'a [String],
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
}

pub struct GithubIssueContentUpdateParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub issue_number: i64,
    pub title: &'a str,
    pub body: &'a str,
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
}

pub struct GithubIssueWithSubtasksCreateParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub labels: &'a [String],
    pub subtasks: &'a [crate::issue_draft::SubtaskDraft],
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedGithubIssue {
    #[serde(default)]
    pub id: Option<u64>,
    pub number: i64,
    pub key: String,
    pub repo: String,
    pub title: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedGithubIssueWithSubtasks {
    pub main_issue: CreatedGithubIssue,
    pub subtasks: Vec<CreatedGithubIssue>,
    pub failed_subtasks: Vec<crate::issue_draft::FailedSubtaskCreation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdatedGithubIssue {
    pub number: i64,
    pub key: String,
    pub repo: String,
    pub title: String,
    pub url: Option<String>,
}

/// Built-in GitHub OAuth App Client ID for KlingKrunk Device Flow.
pub const DEFAULT_CLIENT_ID: Option<&str> = Some("Ov23li87ffzRvdACZNKr");

/// Strict allowlist of the 9 GitHub MCP tools supported by KlingKrunk.
pub const ALLOWED_TOOLS: &[&str] = &[
    "create_pull_request",
    "pull_request_read",
    "add_issue_comment",
    "pull_request_review_write",
    "add_comment_to_pending_review",
    "actions_list",
    "actions_get",
    "get_job_logs",
    "actions_run_trigger",
];

const TOOL_LIST_ISSUES: &str = "list_issues";
const TOOL_SEARCH_ISSUES: &str = "search_issues";
const TOOL_ISSUE_READ: &str = "issue_read";
const ISSUE_READ_METHOD_GET: &str = "get";
const ISSUE_READ_METHOD_GET_COMMENTS: &str = "get_comments";
const TOOL_ISSUE_WRITE: &str = "issue_write";
const TOOL_CREATE_ISSUE: &str = "create_issue";
const TOOL_UPDATE_ISSUE_STATUS: &str = "update_issue_status";
const DEFAULT_OPEN_ISSUES_QUERY: &str = "is:open";
const GITHUB_ISSUE_STATE_OPEN: &str = "OPEN";

/// Internal GitHub MCP tools needed by KlingKrunk's own automation (not exposed in `ALLOWED_TOOLS`).
const INTERNAL_MCP_TOOLS: &[&str] = &[
    "list_pull_requests",
    TOOL_LIST_ISSUES,
    TOOL_SEARCH_ISSUES,
    TOOL_ISSUE_READ,
    TOOL_ISSUE_WRITE,
    TOOL_CREATE_ISSUE,
    TOOL_UPDATE_ISSUE_STATUS,
];

pub fn is_allowed_tool(name: &str) -> bool {
    ALLOWED_TOOLS.contains(&name)
}

#[derive(Debug, Clone, Serialize)]
pub struct GithubAccountStatus {
    pub id: String,
    pub provider: String,
    pub endpoint: String,
    pub status: String,
    pub account_name: Option<String>,
    pub account_email: Option<String>,
    pub account_id: Option<String>,
    pub scope: Option<String>,
    pub client_id: Option<String>,
    pub assigned_project_count: i64,
    pub last_error: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct GithubDeviceFlowStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub expires_in: i64,
    pub interval: i64,
    pub client_id: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct GithubDeviceFlowPollResult {
    /// One of: "pending", "slow_down", "connected", "expired", "denied", "error"
    pub status: String,
    pub interval: Option<i64>,
    pub account: Option<GithubAccountStatus>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DisconnectGithubResult {
    pub disconnected: bool,
    pub affected_projects: i64,
    pub connector_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubIssueSummary {
    pub key: String,
    pub number: i64,
    pub repo: String,
    pub summary: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub assignee: Option<String>,
    pub labels: Vec<String>,
    pub updated: Option<String>,
    pub url: Option<String>,
    #[serde(default)]
    pub parent_key: Option<String>,
    #[serde(default)]
    pub parent_number: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubComment {
    pub author: Option<String>,
    pub created: Option<String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubIssueDetail {
    pub key: String,
    pub number: i64,
    pub repo: String,
    pub summary: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub assignee: Option<String>,
    pub reporter: Option<String>,
    pub labels: Vec<String>,
    pub created: Option<String>,
    pub updated: Option<String>,
    pub description: String,
    pub comments: Vec<GithubComment>,
    pub url: Option<String>,
    #[serde(default)]
    pub parent_key: Option<String>,
    #[serde(default)]
    pub parent_number: Option<i64>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ProjectGithubRepo {
    pub project_id: i64,
    pub project_name: String,
    pub owner: String,
    pub repo: String,
    pub full_name: String,
    pub github_connector_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct DeviceCodeResponse {
    device_code: String,
    user_code: String,
    verification_uri: String,
    expires_in: i64,
    interval: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct OAuthTokenResponse {
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
    scope: Option<String>,
    error: Option<String>,
    error_description: Option<String>,
    interval: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct GithubUserResponse {
    id: i64,
    login: String,
    name: Option<String>,
    email: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubEmailEntry {
    email: String,
    primary: bool,
    verified: bool,
}

fn resolve_client_id(provided: Option<String>) -> Result<String, String> {
    if let Some(id) = provided {
        let trimmed = id.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    if let Some(default_id) = DEFAULT_CLIENT_ID {
        let trimmed = default_id.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    if let Ok(env_id) = std::env::var("KLINGKRUNK_GITHUB_CLIENT_ID") {
        let trimmed = env_id.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }
    Err("GitHub OAuth Client ID is not configured. Enter a GitHub App / OAuth App Client ID in Settings.".to_string())
}

fn record_to_status(record: ConnectorRecord, assigned_project_count: i64) -> GithubAccountStatus {
    GithubAccountStatus {
        id: record.id,
        provider: record.provider,
        endpoint: record.endpoint,
        status: record.status,
        account_name: record.account_name,
        account_email: record.account_email,
        account_id: record.account_id,
        scope: record.scope,
        client_id: record.client_id,
        assigned_project_count,
        last_error: record.last_error,
        updated_at: Some(record.updated_at),
    }
}

/// Parses `owner` and `repo` from a GitHub HTTPS or SSH remote URL.
pub fn parse_github_owner_repo(remote_url: &str) -> Option<(String, String)> {
    let trimmed = remote_url.trim().trim_end_matches('/');
    let path_part = if let Some(rest) = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
    {
        let (host_part, path) = rest.split_once('/')?;
        let host = host_part.rsplit('@').next().unwrap_or(host_part);
        if !host.eq_ignore_ascii_case("github.com") {
            return None;
        }
        path
    } else if let Some(rest) = trimmed.strip_prefix("ssh://") {
        let (host_part, path) = rest.split_once('/')?;
        let host_no_user = host_part.rsplit('@').next().unwrap_or(host_part);
        let host = host_no_user.split(':').next().unwrap_or(host_no_user);
        if !host.to_ascii_lowercase().contains("github") {
            return None;
        }
        path
    } else if !trimmed.contains("://") {
        // SCP-style SSH remote, including SSH config host aliases (e.g. `github-livechat:org/repo.git` or `git@github.com:org/repo.git`)
        let (host_part, path) = trimmed.split_once(':')?;
        let host = host_part.rsplit('@').next().unwrap_or(host_part);
        if !host.to_ascii_lowercase().contains("github") {
            return None;
        }
        path
    } else {
        return None;
    };

    let clean = path_part.strip_suffix(".git").unwrap_or(path_part);
    let mut parts = clean.split('/');
    let owner = parts.next()?.trim();
    let repo = parts.next()?.trim();
    if owner.is_empty() || repo.is_empty() || parts.next().is_some() {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

/// Detects `(owner, repo)` from `git remote get-url origin` in `repo_path`.
pub fn detect_github_owner_repo(repo_path: &str) -> Option<(String, String)> {
    let output = crate::git::git_command(Some(std::path::Path::new(repo_path)))
        .args(["remote", "get-url", "origin"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let url = String::from_utf8_lossy(&output.stdout);
    parse_github_owner_repo(&url)
}

/// Validates and strips a single leading `@` from a raw GitHub login candidate.
fn normalize_github_login(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    let candidate = trimmed.strip_prefix('@').unwrap_or(trimmed);
    if candidate.is_empty()
        || candidate.chars().any(char::is_whitespace)
        || candidate.contains(['@', '(', ')'])
    {
        return None;
    }
    Some(candidate.to_string())
}

/// Extracts a bare GitHub `login` username from stored `account_name` values
/// such as `"Name (@login)"`, `"@login"`, or `"login"`.
fn extract_github_login_from_account_name(account_name: Option<&str>) -> Option<String> {
    let trimmed = crate::text::trim_non_empty_str(account_name)?;
    if let Some(without_paren) = trimmed.strip_suffix(')') {
        let (_, login_part) = without_paren.rsplit_once("(@")?;
        return normalize_github_login(login_part);
    }
    normalize_github_login(trimmed)
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct GithubUserProfile {
    account_id: String,
    login: String,
    account_name: Option<String>,
    account_email: Option<String>,
}

async fn fetch_github_user(
    http: &reqwest::Client,
    access_token: &str,
    endpoints: &GithubEndpoints,
) -> Result<GithubUserProfile, String> {
    let api_base = endpoints.api_base_url.trim_end_matches('/');
    let user_url = format!("{api_base}/user");
    let emails_url = format!("{api_base}/user/emails");

    let resp = send_reqwest(
        http,
        http.get(&user_url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk"),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|e| format!("Failed to fetch GitHub user profile: {e}"))?;

    if !resp.status.is_success() {
        let status = resp.status;
        let body = resp.text();
        return Err(format!("GitHub /user returned {status}: {body}"));
    }

    let raw_body = resp.text();
    let user: GithubUserResponse = serde_json::from_str(&raw_body).map_err(|e| {
        eprintln!("[github_mcp] Unexpected GitHub /user response: {e}. Raw payload: {raw_body}");
        format!("Failed to parse GitHub user profile: {e}")
    })?;

    let login = normalize_github_login(&user.login).ok_or_else(|| {
        eprintln!(
            "[github_mcp] Unexpected GitHub /user response: missing or invalid login. Raw payload: {raw_body}"
        );
        "GitHub /user response did not include a valid non-empty login username.".to_string()
    })?;

    let display_name = match crate::text::trim_non_empty_str(user.name.as_deref()) {
        Some(n) => format!("{n} (@{login})"),
        None => format!("@{login}"),
    };

    let mut email = user.email.filter(|e| !e.trim().is_empty());
    if email.is_none()
        && let Ok(email_resp) = send_reqwest(
            http,
            http.get(&emails_url)
                .header(AUTHORIZATION, format!("Bearer {access_token}"))
                .header(ACCEPT, "application/vnd.github+json")
                .header(USER_AGENT, "KlingKrunk"),
            endpoints.http_fallback.as_ref(),
        )
        .await
        && email_resp.status.is_success()
        && let Ok(emails) = email_resp.json::<Vec<GithubEmailEntry>>()
    {
        email = emails
            .iter()
            .find(|e| e.primary && e.verified)
            .or_else(|| emails.iter().find(|e| e.verified))
            .or_else(|| emails.first())
            .map(|e| e.email.clone());
    }

    Ok(GithubUserProfile {
        account_id: user.id.to_string(),
        login,
        account_name: Some(display_name),
        account_email: email,
    })
}

async fn refresh_github_token_if_needed_with_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    record: ConnectorRecord,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<ConnectorRecord, String> {
    let Some(_access_token) = record
        .access_token
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    else {
        let err = "GitHub account has no access token. Please reconnect.".to_string();
        notify_github_credentials_expired(conn_mutex, &record, &err, sink);
        return Err(err);
    };

    let has_refresh_creds = record
        .refresh_token
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty())
        && record
            .client_id
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
    if crate::oauth_callback::token_needs_refresh(record.token_expires_at, 0) && !has_refresh_creds
    {
        let err = "GitHub access token expired and no refresh token is available. Please reconnect the GitHub account.".to_string();
        notify_github_credentials_expired(conn_mutex, &record, &err, sink);
        return Err(err);
    }

    let connector_id = record.id.clone();
    let account_name = record.account_name.clone();
    let res = refresh_connector_token_if_needed(
        http,
        conn_mutex,
        record,
        RefreshCredentialsPolicy::SkipIfMissing,
        true,
        |_client, connector, refresh_token, client_id| {
            let token_url = endpoints.oauth_token_url.clone();
            let mut form = vec![
                ("client_id".to_string(), client_id.to_string()),
                ("grant_type".to_string(), "refresh_token".to_string()),
                ("refresh_token".to_string(), refresh_token.to_string()),
            ];
            if let Some(secret) = connector
                .client_secret
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                form.push(("client_secret".to_string(), secret.to_string()));
            }
            let http_fallback = endpoints.http_fallback.clone();
            async move {
                Ok(OAuthRefreshHttpRequest {
                    url: token_url,
                    headers: vec![
                        ("accept", "application/json".to_string()),
                        ("user-agent", "KlingKrunk".to_string()),
                    ],
                    form,
                    http_fallback,
                })
            }
        },
        |status, body| {
            if status.is_server_error() {
                return Err(format!("GitHub token refresh returned HTTP {status}"));
            }

            let parsed: OAuthTokenResponse = match serde_json::from_str(body) {
                Ok(parsed) => parsed,
                Err(e) => {
                    if status == reqwest::StatusCode::UNAUTHORIZED
                        || status == reqwest::StatusCode::FORBIDDEN
                    {
                        return Err(format!(
                            "GitHub token refresh returned HTTP {status}: {body}. Please reconnect the GitHub account."
                        ));
                    }
                    return Err(format!("Failed to parse GitHub refresh response: {e}"));
                }
            };

            if let Some(new_access) = parsed
                .access_token
                .filter(|token| !token.trim().is_empty())
            {
                return Ok(RefreshedOAuthToken {
                    access_token: new_access,
                    refresh_token: parsed.refresh_token,
                    expires_in: parsed.expires_in,
                    scope: parsed.scope,
                });
            }

            let err_msg = parsed
                .error_description
                .or(parsed.error)
                .unwrap_or_else(|| {
                    if !status.is_success() {
                        format!("GitHub token refresh returned HTTP {status}")
                    } else {
                        "GitHub token refresh failed".to_string()
                    }
                });
            Err(format!("{err_msg}. Please reconnect the GitHub account."))
        },
    )
    .await;

    if let Err(ref err) = res
        && is_github_credentials_expired_error(err)
        && let Some(s) = sink
    {
        s.emit_credentials_expired(&GithubCredentialsExpiredPayload {
            connector_id: Some(connector_id),
            account_name,
            error: err.clone(),
        });
    }

    res
}

// ---------------------------------------------------------------------------
// MCP JSON-RPC Client (Streamable HTTP + SSE fallback via mcp_client)
// ---------------------------------------------------------------------------

pub(crate) fn allowed_tools_header() -> String {
    ALLOWED_TOOLS
        .iter()
        .chain(INTERNAL_MCP_TOOLS.iter())
        .copied()
        .collect::<Vec<_>>()
        .join(",")
}

async fn connect_github_mcp_session(
    http: reqwest::Client,
    access_token: String,
    endpoints: &GithubEndpoints,
) -> Result<McpClient, String> {
    let config = McpClientConfig::new(&endpoints.mcp_endpoint, "GitHub MCP")
        .with_header(USER_AGENT, "KlingKrunk")
        .with_header(
            HeaderName::from_static("x-mcp-tools"),
            allowed_tools_header(),
        )
        .with_http_fallback(endpoints.http_fallback.clone());
    McpClient::connect(config, http, access_token).await
}

async fn call_github_tool_checked(
    session: &mut McpClient,
    name: &str,
    arguments: Value,
) -> Result<Value, String> {
    if !is_allowed_tool(name) {
        return Err(format!(
            "GitHub MCP tool '{name}' is not in the allowed tool list"
        ));
    }
    session.call_tool(name, arguments).await
}

/// Resolves the assigned GitHub account for `project_id` (no fallback) and runs an MCP tool.
pub async fn call_project_github_tool(
    http: &reqwest::Client,
    state: &State<'_, DbState>,
    project_id: i64,
    tool_name: &str,
    arguments: Value,
) -> Result<Value, String> {
    call_project_github_tool_with_endpoints_and_sink(
        http,
        &state.0,
        project_id,
        tool_name,
        arguments,
        &GithubEndpoints::default(),
        None,
    )
    .await
}

/// Same as `call_project_github_tool` but takes `&rusqlite::Connection` directly for background workflow threads.
pub async fn call_project_github_tool_with_conn(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    tool_name: &str,
    arguments: Value,
) -> Result<Value, String> {
    call_project_github_tool_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        tool_name,
        arguments,
        &GithubEndpoints::default(),
        None,
    )
    .await
}

pub async fn call_project_github_tool_with_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    tool_name: &str,
    arguments: Value,
    sink: Option<&dyn GithubEventSink>,
) -> Result<Value, String> {
    call_project_github_tool_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        tool_name,
        arguments,
        &GithubEndpoints::default(),
        sink,
    )
    .await
}

pub async fn call_project_github_tool_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    tool_name: &str,
    arguments: Value,
    endpoints: &GithubEndpoints,
) -> Result<Value, String> {
    call_project_github_tool_with_endpoints_and_sink(
        http, conn_mutex, project_id, tool_name, arguments, endpoints, None,
    )
    .await
}

pub async fn call_project_github_tool_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    tool_name: &str,
    arguments: Value,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<Value, String> {
    if !is_allowed_tool(tool_name) {
        return Err(format!(
            "GitHub MCP tool '{tool_name}' is not in the allowed tool list"
        ));
    }

    let record = resolve_project_github_connector(conn_mutex, project_id)?;
    let tool_name = tool_name.to_string();
    run_with_github_mcp_session(http, conn_mutex, record, endpoints, sink, |mut session| {
        async move { call_github_tool_checked(&mut session, &tool_name, arguments).await }
    })
    .await
}

#[derive(Debug, Clone)]
pub struct CreatePrOutcome {
    pub url: String,
    pub created: bool,
    pub diff: Option<String>,
}

fn extract_first_pr_url(value: &Value) -> Option<String> {
    match value {
        Value::Object(map) => {
            if let Some(url) = map.get("html_url").and_then(|v| v.as_str())
                && !url.trim().is_empty()
            {
                return Some(url.trim().to_string());
            }
            if let Some(url) = map.get("url").and_then(|v| v.as_str()) {
                let trimmed = url.trim();
                if !trimmed.is_empty()
                    && !trimmed.contains("api.github.com/")
                    && !trimmed.contains("/repos/")
                {
                    return Some(trimmed.to_string());
                }
            }
            for v in map.values() {
                if let Some(found) = extract_first_pr_url(v) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(arr) => arr.iter().find_map(extract_first_pr_url),
        Value::String(s) => {
            let trimmed = s.trim();
            if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
                extract_first_pr_url(&parsed)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn is_pr_already_exists_error(err: &str) -> bool {
    err.to_ascii_lowercase()
        .contains("pull request already exists")
}

async fn find_existing_pr_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    head: &str,
    endpoints: &GithubEndpoints,
) -> Option<String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/pulls");
    let head_filter = format!("{owner}:{head}");
    let resp = send_reqwest(
        http,
        http.get(&url)
            .query(&[("head", head_filter.as_str()), ("state", "open")])
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .ok()?;
    if !resp.status.is_success() {
        return None;
    }
    let val: Value = resp.json().ok()?;
    extract_first_pr_url(&val)
}

fn extract_pr_number_from_url(url: &str) -> Option<u64> {
    let trimmed = url.trim().trim_end_matches('/');
    let (_, tail) = trimmed.rsplit_once("/pull/")?;
    let digits: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse::<u64>().ok()
    }
}

pub fn parse_pr_url(url: &str) -> Option<(String, String, u64)> {
    let trimmed = url.trim().trim_end_matches('/');
    let without_query = trimmed.split(['?', '#']).next().unwrap_or(trimmed);
    let after_host = without_query
        .strip_prefix("https://")
        .or_else(|| without_query.strip_prefix("http://"))?;
    let mut parts = after_host.split('/');
    let _host = parts.next()?;
    let owner = parts.next()?.trim();
    let repo = parts.next()?.trim();
    let pull_seg = parts.next()?.trim();
    let number_seg = parts.next()?.trim();
    if owner.is_empty() || repo.is_empty() || pull_seg != "pull" {
        return None;
    }
    let number = number_seg.parse::<u64>().ok()?;
    Some((owner.to_string(), repo.to_string(), number))
}

fn extract_diff_text(value: &Value) -> Option<String> {
    match value {
        Value::String(s) if !s.trim().is_empty() => Some(s.clone()),
        Value::Object(map) => {
            for key in ["diff", "patch", "body", "text"] {
                if let Some(s) = map.get(key).and_then(|v| v.as_str())
                    && !s.trim().is_empty()
                {
                    return Some(s.to_string());
                }
            }
            None
        }
        _ => None,
    }
}

async fn fetch_pr_diff_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    pull_number: u64,
    endpoints: &GithubEndpoints,
) -> Option<String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/pulls/{pull_number}");
    let resp = send_reqwest(
        http,
        http.get(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github.v3.diff")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .ok()?;
    if !resp.status.is_success() {
        return None;
    }
    let text = resp.text();
    if text.trim().is_empty() {
        None
    } else {
        Some(text)
    }
}

async fn fetch_existing_pr_diff(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    pr_url: &str,
    endpoints: &GithubEndpoints,
) -> Option<String> {
    let pull_number = extract_pr_number_from_url(pr_url)?;
    let read_args = json!({
        "method": "get_diff",
        "owner": owner,
        "repo": repo,
        "pullNumber": pull_number,
    });
    if let Ok(val) = call_github_tool_checked(session, "pull_request_read", read_args).await
        && let Some(diff) = extract_diff_text(&val)
    {
        return Some(diff);
    }
    fetch_pr_diff_via_rest(
        session.http(),
        session.access_token(),
        owner,
        repo,
        pull_number,
        endpoints,
    )
    .await
}

/// Checks if an open PR already exists for `owner:head` via GitHub MCP `list_pull_requests`;
/// if found, returns its URL and imports its diff without modifying the PR. Otherwise creates a new PR via `create_pull_request`.
/// If `create_pull_request` reports that a PR already exists, falls back to the GitHub REST API
/// to look up and link the existing PR (and import its diff).
#[allow(clippy::too_many_arguments)]
pub async fn find_or_create_pull_request(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    head: &str,
    base: &str,
    title: &str,
    body: &str,
    draft: bool,
) -> Result<CreatePrOutcome, String> {
    find_or_create_pull_request_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        CreatePullRequestParams {
            owner,
            repo,
            head,
            base,
            title,
            body,
            draft,
        },
        &GithubEndpoints::default(),
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn find_or_create_pull_request_with_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    head: &str,
    base: &str,
    title: &str,
    body: &str,
    draft: bool,
    sink: Option<&dyn GithubEventSink>,
) -> Result<CreatePrOutcome, String> {
    find_or_create_pull_request_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        CreatePullRequestParams {
            owner,
            repo,
            head,
            base,
            title,
            body,
            draft,
        },
        &GithubEndpoints::default(),
        sink,
    )
    .await
}

pub async fn find_or_create_pull_request_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    params: CreatePullRequestParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<CreatePrOutcome, String> {
    find_or_create_pull_request_with_endpoints_and_sink(
        http, conn_mutex, project_id, params, endpoints, None,
    )
    .await
}

pub async fn find_or_create_pull_request_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    params: CreatePullRequestParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<CreatePrOutcome, String> {
    let record = resolve_project_github_connector(conn_mutex, project_id)?;
    let CreatePullRequestParams {
        owner,
        repo,
        head,
        base,
        title,
        body,
        draft,
    } = params;

    run_with_github_mcp_session(http, conn_mutex, record, endpoints, sink, |mut session| {
        async move {
            let list_args = json!({
                "owner": owner,
                "repo": repo,
                "head": format!("{owner}:{head}"),
                "state": "open",
            });
            if let Ok(existing_val) = session.call_tool("list_pull_requests", list_args).await
                && let Some(existing_url) = extract_first_pr_url(&existing_val)
            {
                let diff =
                    fetch_existing_pr_diff(&mut session, owner, repo, &existing_url, endpoints)
                        .await;
                return Ok(CreatePrOutcome {
                    url: existing_url,
                    created: false,
                    diff,
                });
            }

            let create_args = json!({
                "owner": owner,
                "repo": repo,
                "head": head,
                "base": base,
                "title": title,
                "body": body,
                "draft": draft,
            });
            let created_val = match call_github_tool_checked(
                &mut session,
                "create_pull_request",
                create_args,
            )
            .await
            {
                Ok(val) => val,
                Err(err) => {
                    if is_pr_already_exists_error(&err)
                        && let Some(existing_url) = find_existing_pr_via_rest(
                            session.http(),
                            session.access_token(),
                            owner,
                            repo,
                            head,
                            endpoints,
                        )
                        .await
                    {
                        let diff = fetch_existing_pr_diff(
                            &mut session,
                            owner,
                            repo,
                            &existing_url,
                            endpoints,
                        )
                        .await;
                        return Ok(CreatePrOutcome {
                            url: existing_url,
                            created: false,
                            diff,
                        });
                    }
                    if err.contains("404 Not Found") {
                        return Err(format!(
                            "{err}\nHint: GitHub returned 404 for '{owner}/{repo}'. Check that:\n\
                                 1) The correct GitHub account (with access to '{owner}') is assigned to this project in Projects.\n\
                                 2) If '{owner}' is a GitHub organization, the OAuth/GitHub App is authorized for '{owner}' (and SAML SSO is authorized if enabled)."
                        ));
                    }
                    return Err(err);
                }
            };
            let url = extract_first_pr_url(&created_val).ok_or_else(|| {
                format!("GitHub MCP create_pull_request succeeded but did not return a PR html_url: {created_val}")
            })?;
            Ok(CreatePrOutcome {
                url,
                created: true,
                diff: None,
            })
        }
    })
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubPullRequestMetadata {
    pub html_url: String,
    pub title: String,
    pub body: String,
    pub base_ref: String,
    pub head_ref: String,
    pub state: String,
}

#[derive(Debug, Deserialize)]
struct GithubPrBranchRefDto {
    #[serde(rename = "ref")]
    ref_name: String,
}

#[derive(Debug, Deserialize)]
struct GithubPullRequestDto {
    html_url: String,
    title: String,
    #[serde(default)]
    body: Option<String>,
    state: String,
    base: GithubPrBranchRefDto,
    head: GithubPrBranchRefDto,
}

impl From<GithubPullRequestDto> for GithubPullRequestMetadata {
    fn from(dto: GithubPullRequestDto) -> Self {
        Self {
            html_url: dto.html_url,
            title: dto.title,
            body: dto.body.unwrap_or_default(),
            base_ref: dto.base.ref_name,
            head_ref: dto.head.ref_name,
            state: dto.state,
        }
    }
}

async fn resolve_project_github_token_strict(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<(ConnectorRecord, String), String> {
    let record = resolve_project_github_connector(conn_mutex, project_id)?;
    let updated =
        refresh_github_token_if_needed_with_sink(http, conn_mutex, record, endpoints, sink).await?;
    let access_token = match updated
        .access_token
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        Some(t) => t.to_string(),
        None => {
            let err = "GitHub account has no access token. Please reconnect.".to_string();
            notify_github_credentials_expired(conn_mutex, &updated, &err, sink);
            return Err(err);
        }
    };
    Ok((updated, access_token))
}

#[allow(clippy::too_many_arguments)]
async fn send_github_pr_rest_request(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    record: &ConnectorRecord,
    builder: reqwest::RequestBuilder,
    action: &str,
    owner: &str,
    repo: &str,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<GithubPullRequestMetadata, String> {
    let resp = send_reqwest(http, builder, endpoints.http_fallback.as_ref())
        .await
        .map_err(|err| format!("GitHub API {action} request failed: {err}"))?;

    if !resp.status.is_success() {
        let body_text = resp.text();
        let mut err = format!(
            "GitHub API {action} failed (HTTP {}): {}",
            resp.status,
            body_text.trim()
        );
        if resp.status == reqwest::StatusCode::NOT_FOUND {
            err.push_str(&format!(
                "\nHint: GitHub returned 404 for '{owner}/{repo}'. Check that the linked PR exists and the assigned GitHub account has access."
            ));
        }
        if resp.status == reqwest::StatusCode::UNAUTHORIZED
            || is_github_credentials_expired_error(&err)
        {
            notify_github_credentials_expired(conn_mutex, record, &err, sink);
        }
        return Err(err);
    }

    let raw = resp.text();
    let dto: GithubPullRequestDto = serde_json::from_str(&raw).map_err(|e| {
        eprintln!("[github_mcp] unexpected {action} response payload: {raw}");
        format!("GitHub API {action} returned unexpected JSON payload: {e}")
    })?;
    Ok(GithubPullRequestMetadata::from(dto))
}

pub async fn fetch_pull_request_metadata(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
) -> Result<GithubPullRequestMetadata, String> {
    fetch_pull_request_metadata_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        owner,
        repo,
        pull_number,
        &GithubEndpoints::default(),
        None,
    )
    .await
}

pub async fn fetch_pull_request_metadata_with_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    sink: Option<&dyn GithubEventSink>,
) -> Result<GithubPullRequestMetadata, String> {
    fetch_pull_request_metadata_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        owner,
        repo,
        pull_number,
        &GithubEndpoints::default(),
        sink,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn fetch_pull_request_metadata_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<GithubPullRequestMetadata, String> {
    let (record, access_token) =
        resolve_project_github_token_strict(http, conn_mutex, project_id, endpoints, sink).await?;
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/pulls/{pull_number}");
    let builder = http
        .get(&url)
        .header(AUTHORIZATION, format!("Bearer {access_token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, "KlingKrunk")
        .header("X-GitHub-Api-Version", "2022-11-28");

    send_github_pr_rest_request(
        http,
        conn_mutex,
        &record,
        builder,
        "fetch pull request",
        owner,
        repo,
        endpoints,
        sink,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_pull_request_body(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    body: &str,
) -> Result<String, String> {
    update_pull_request_body_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        owner,
        repo,
        pull_number,
        body,
        &GithubEndpoints::default(),
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_pull_request_body_with_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    body: &str,
    sink: Option<&dyn GithubEventSink>,
) -> Result<String, String> {
    update_pull_request_body_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        owner,
        repo,
        pull_number,
        body,
        &GithubEndpoints::default(),
        sink,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_pull_request_body_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    body: &str,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<String, String> {
    let (record, access_token) =
        resolve_project_github_token_strict(http, conn_mutex, project_id, endpoints, sink).await?;
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/pulls/{pull_number}");
    let builder = http
        .patch(&url)
        .header(AUTHORIZATION, format!("Bearer {access_token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, "KlingKrunk")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .json(&json!({ "body": body }));

    let updated = send_github_pr_rest_request(
        http,
        conn_mutex,
        &record,
        builder,
        "update pull request",
        owner,
        repo,
        endpoints,
        sink,
    )
    .await?;
    Ok(updated.html_url)
}

fn resolve_project_github_connector(
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
) -> Result<ConnectorRecord, String> {
    let conn = crate::diagnostics::lock_db_mutex(
        conn_mutex,
        "github_mcp::resolve_project_github_connector",
    )?;
    let project = get_project(&conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))?;
    let connector_id = project.github_connector_id.ok_or_else(|| {
        format!(
            "Project '{}' has no GitHub account assigned. Assign one in Projects.",
            project.name
        )
    })?;
    get_connector(&conn, &connector_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| {
            format!(
                "Assigned GitHub account '{connector_id}' was not found. Reassign it in Projects."
            )
        })
}

fn resolve_context_github_connector(
    conn_mutex: &Mutex<rusqlite::Connection>,
    connector_id: Option<&str>,
    project_id: Option<i64>,
) -> Result<ConnectorRecord, String> {
    let conn = crate::diagnostics::lock_db_mutex(
        conn_mutex,
        "github_mcp::resolve_context_github_connector",
    )?;
    if let Some(cid) = connector_id.map(str::trim).filter(|s| !s.is_empty()) {
        get_connector(&conn, cid)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("GitHub account '{cid}' not found."))
    } else if let Some(pid) = project_id {
        let project = get_project(&conn, pid)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Project {pid} not found"))?;
        if let Some(cid) = project.github_connector_id {
            get_connector(&conn, &cid)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| format!("Assigned GitHub account '{cid}' was not found."))
        } else {
            list_connectors_by_provider(&conn, PROVIDER_ID)
                .map_err(|e| e.to_string())?
                .into_iter()
                .find(|c| c.status == "connected")
                .ok_or_else(|| {
                    "No connected GitHub account found. Connect one in Settings.".to_string()
                })
        }
    } else {
        list_connectors_by_provider(&conn, PROVIDER_ID)
            .map_err(|e| e.to_string())?
            .into_iter()
            .find(|c| c.status == "connected")
            .ok_or_else(|| {
                "No connected GitHub account found. Connect one in Settings.".to_string()
            })
    }
}

/// Resolves a valid GitHub access token for `project_id`, returning `Ok(None)` when the project
/// has no `github_connector_id` assigned. Refreshes expiring OAuth tokens when possible.
pub async fn get_project_github_token(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
) -> Result<Option<String>, String> {
    get_project_github_token_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        &GithubEndpoints::default(),
        None,
    )
    .await
}

pub async fn get_project_github_token_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    endpoints: &GithubEndpoints,
) -> Result<Option<String>, String> {
    get_project_github_token_with_endpoints_and_sink(http, conn_mutex, project_id, endpoints, None)
        .await
}

pub async fn get_project_github_token_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<Option<String>, String> {
    let record = {
        let conn =
            crate::diagnostics::lock_db_mutex(conn_mutex, "github_mcp::get_project_github_token")?;
        let Some(project) = get_project(&conn, project_id).map_err(|e| e.to_string())? else {
            return Ok(None);
        };
        let Some(connector_id) = project.github_connector_id else {
            return Ok(None);
        };
        get_connector(&conn, &connector_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| {
                format!("Assigned GitHub account '{connector_id}' was not found. Reassign it in Projects.")
            })?
    };

    let updated =
        refresh_github_token_if_needed_with_sink(http, conn_mutex, record, endpoints, sink).await?;
    let token = match updated
        .access_token
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        Some(t) => t.to_string(),
        None => {
            let err = "GitHub account has no access token. Please reconnect.".to_string();
            notify_github_credentials_expired(conn_mutex, &updated, &err, sink);
            return Err(err);
        }
    };
    Ok(Some(token))
}

async fn run_with_github_mcp_session<T, F, Fut>(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    record: ConnectorRecord,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
    op: F,
) -> Result<T, String>
where
    F: FnOnce(McpClient) -> Fut,
    Fut: std::future::Future<Output = Result<T, String>>,
{
    let updated =
        refresh_github_token_if_needed_with_sink(http, conn_mutex, record, endpoints, sink).await?;
    let access_token = match updated
        .access_token
        .as_deref()
        .map(str::trim)
        .filter(|t| !t.is_empty())
    {
        Some(t) => t.to_string(),
        None => {
            let err = "GitHub account has no access token. Please reconnect.".to_string();
            notify_github_credentials_expired(conn_mutex, &updated, &err, sink);
            return Err(err);
        }
    };

    let session = match connect_github_mcp_session(http.clone(), access_token, endpoints).await {
        Ok(s) => s,
        Err(err) => {
            if is_github_credentials_expired_error(&err) {
                notify_github_credentials_expired(conn_mutex, &updated, &err, sink);
            }
            return Err(err);
        }
    };

    match op(session).await {
        Ok(val) => Ok(val),
        Err(err) => {
            if is_github_credentials_expired_error(&err) {
                notify_github_credentials_expired(conn_mutex, &updated, &err, sink);
            }
            Err(err)
        }
    }
}

// ---------------------------------------------------------------------------
// Tauri Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub fn get_github_default_client_id() -> Option<String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_github_default_client_id");
    DEFAULT_CLIENT_ID
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            std::env::var("KLINGKRUNK_GITHUB_CLIENT_ID")
                .ok()
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        })
}

pub(crate) fn list_github_accounts_from_conn(
    conn: &rusqlite::Connection,
) -> Result<Vec<GithubAccountStatus>, rusqlite::Error> {
    let rows = list_github_connectors_with_project_counts(conn)?;
    Ok(rows
        .into_iter()
        .map(|(rec, count)| record_to_status(rec, count))
        .collect())
}

#[tauri::command]
pub fn list_github_accounts(state: State<'_, DbState>) -> Result<Vec<GithubAccountStatus>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_github_accounts");
    let conn = state.lock("list_github_accounts")?;
    list_github_accounts_from_conn(&conn).map_err(|e| e.to_string())
}

pub async fn start_github_device_flow_with_endpoints(
    http: &reqwest::Client,
    client_id: Option<String>,
    endpoints: &GithubEndpoints,
) -> Result<GithubDeviceFlowStart, String> {
    let resolved_client_id = resolve_client_id(client_id)?;

    let resp = send_reqwest(
        http,
        http.post(&endpoints.device_code_url)
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "KlingKrunk")
            .form(&[
                ("client_id", resolved_client_id.as_str()),
                ("scope", REQUESTED_SCOPES),
            ]),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|e| format!("Failed to start GitHub Device Flow: {e}"))?;

    if !resp.status.is_success() {
        let status = resp.status;
        let text = resp.text();
        return Err(format!("GitHub Device Flow returned {status}: {text}"));
    }

    let dc: DeviceCodeResponse = resp
        .json()
        .map_err(|e| format!("Failed to parse GitHub device code response: {e}"))?;

    Ok(GithubDeviceFlowStart {
        device_code: dc.device_code,
        user_code: dc.user_code,
        verification_uri: dc.verification_uri,
        expires_in: dc.expires_in,
        interval: dc.interval.unwrap_or(5).max(1),
        client_id: resolved_client_id,
    })
}

#[tauri::command]
pub async fn start_github_device_flow(
    client_id: Option<String>,
    app: AppHandle,
    http_state: State<'_, crate::HttpClientState>,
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

pub async fn poll_github_device_flow_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    device_code: &str,
    client_id: &str,
    endpoints: &GithubEndpoints,
) -> Result<GithubDeviceFlowPollResult, String> {
    let resp = send_reqwest(
        http,
        http.post(&endpoints.oauth_token_url)
            .header(ACCEPT, "application/json")
            .header(USER_AGENT, "KlingKrunk")
            .form(&[
                ("client_id", client_id),
                ("device_code", device_code),
                ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
            ]),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|e| format!("Failed polling GitHub OAuth token: {e}"))?;

    let parsed: OAuthTokenResponse = resp
        .json()
        .map_err(|e| format!("Failed parsing GitHub OAuth token response: {e}"))?;

    if let Some(access_token) = parsed.access_token {
        let profile = fetch_github_user(http, &access_token, endpoints).await?;
        let connector_id = format!("github:{}", profile.account_id);
        let expires_at = parsed.expires_in.map(|secs| now_epoch_secs() + secs);

        let record = ConnectorRecord {
            id: connector_id.clone(),
            provider: PROVIDER_ID.to_string(),
            endpoint: endpoints.mcp_endpoint.clone(),
            client_id: Some(client_id.to_string()),
            client_secret: None,
            access_token: Some(access_token),
            refresh_token: parsed.refresh_token,
            token_expires_at: expires_at,
            scope: parsed.scope.or_else(|| Some(REQUESTED_SCOPES.to_string())),
            account_name: profile.account_name,
            account_email: profile.account_email,
            account_id: Some(profile.account_id),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };

        let status = {
            let conn = crate::diagnostics::lock_db_mutex(
                conn_mutex,
                "github_mcp::poll_github_device_flow",
            )?;
            upsert_connector(&conn, &record).map_err(|e| e.to_string())?;
            let saved = get_connector(&conn, &connector_id)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| "Failed to load saved GitHub account".to_string())?;
            let count = count_projects_using_github_connector(&conn, &connector_id)
                .map_err(|e| e.to_string())?;
            record_to_status(saved, count)
        };

        return Ok(GithubDeviceFlowPollResult {
            status: "connected".to_string(),
            interval: None,
            account: Some(status),
            error: None,
        });
    }

    let err_code = parsed.error.unwrap_or_else(|| "unknown_error".to_string());
    let result_status = match err_code.as_str() {
        "authorization_pending" => "pending",
        "slow_down" => "slow_down",
        "expired_token" => "expired",
        "access_denied" => "denied",
        _ => "error",
    };

    Ok(GithubDeviceFlowPollResult {
        status: result_status.to_string(),
        interval: parsed.interval,
        account: None,
        error: parsed.error_description.or(Some(err_code)),
    })
}

#[tauri::command]
pub async fn poll_github_device_flow(
    device_code: String,
    client_id: String,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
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

#[tauri::command]
pub fn disconnect_github_account(
    connector_id: String,
    force: Option<bool>,
    state: State<'_, DbState>,
) -> Result<DisconnectGithubResult, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("disconnect_github_account");
    let conn = state.lock("disconnect_github_account")?;
    let affected_projects =
        count_projects_using_github_connector(&conn, &connector_id).map_err(|e| e.to_string())?;

    if affected_projects > 0 && !force.unwrap_or(false) {
        return Ok(DisconnectGithubResult {
            disconnected: false,
            affected_projects,
            connector_id,
        });
    }

    if affected_projects > 0 {
        clear_github_connector_from_projects(&conn, &connector_id).map_err(|e| e.to_string())?;
    }
    delete_connector(&conn, &connector_id).map_err(|e| e.to_string())?;

    Ok(DisconnectGithubResult {
        disconnected: true,
        affected_projects,
        connector_id,
    })
}

#[tauri::command]
pub fn set_project_github_account(
    project_id: i64,
    connector_id: Option<String>,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_github_account");
    let conn = state.lock("set_project_github_account")?;
    set_project_github_connector(&conn, project_id, connector_id.as_deref())
}

#[tauri::command]
pub fn detect_project_github_repo(project_path: String) -> Option<(String, String)> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_project_github_repo");
    detect_github_owner_repo(&project_path)
}

#[tauri::command]
pub async fn call_github_mcp_tool(
    project_id: i64,
    tool_name: String,
    arguments: Value,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
) -> Result<Value, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("call_github_mcp_tool");
    let sink = crate::tauri_adapters::TauriGithubEventSink::new(app);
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

#[tauri::command]
pub async fn list_project_github_repos(
    state: State<'_, DbState>,
) -> Result<Vec<ProjectGithubRepo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_github_repos");
    let projects = {
        let conn = state.lock("list_project_github_repos")?;
        crate::db::list_projects(&conn).map_err(|e| e.to_string())?
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut repos = Vec::new();
        for project in projects {
            if let Some((owner, repo)) = detect_github_owner_repo(&project.path) {
                repos.push(ProjectGithubRepo {
                    project_id: project.id,
                    project_name: project.name,
                    full_name: format!("{owner}/{repo}"),
                    owner,
                    repo,
                    github_connector_id: project.github_connector_id,
                });
            }
        }
        repos
    })
    .await
    .map_err(|e| e.to_string())
}

fn is_default_open_issues_query(trimmed_query: &str) -> bool {
    trimmed_query.is_empty() || trimmed_query.eq_ignore_ascii_case(DEFAULT_OPEN_ISSUES_QUERY)
}

pub async fn search_github_issues_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueSearchParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<Vec<GithubIssueSummary>, String> {
    search_github_issues_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None).await
}

pub async fn search_github_issues_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueSearchParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<Vec<GithubIssueSummary>, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let trimmed = params.query.trim().to_string();
    let per_page = params.max_results.unwrap_or(25).clamp(1, 100);
    let repo_full = format!("{owner}/{repo}");

    run_with_github_mcp_session(http, conn_mutex, record, endpoints, sink, |mut session| {
        async move {
            // Direct issue number lookup (#123 or 123)
            let bare_num = trimmed.strip_prefix('#').unwrap_or(&trimmed);
            if !bare_num.is_empty()
                && bare_num.chars().all(|c| c.is_ascii_digit())
                && let Ok(issue_number) = bare_num.parse::<i64>()
            {
                let detail =
                    fetch_github_issue_detail(&mut session, &owner, &repo, issue_number, false)
                        .await?;
                return Ok(vec![GithubIssueSummary {
                    key: detail.key,
                    number: detail.number,
                    repo: detail.repo,
                    summary: detail.summary,
                    status: detail.status,
                    priority: detail.priority,
                    issue_type: detail.issue_type,
                    assignee: detail.assignee,
                    labels: detail.labels,
                    updated: detail.updated,
                    url: detail.url,
                    parent_key: detail.parent_key,
                    parent_number: detail.parent_number,
                }]);
            }

            if is_default_open_issues_query(&trimmed) {
                let list_args = json!({
                    "owner": owner,
                    "repo": repo,
                    "state": GITHUB_ISSUE_STATE_OPEN,
                    "perPage": per_page,
                });
                match session.call_tool(TOOL_LIST_ISSUES, list_args).await {
                    Ok(val) => {
                        return resolve_github_issue_parent_links(
                            &mut session,
                            &owner,
                            &repo,
                            &val,
                        )
                        .await;
                    }
                    Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                    Err(list_err) => {
                        // Fall back to search_issues if list_issues isn't supported or errors
                        let search_args = json!({
                            "query": format!("repo:{repo_full} is:issue {DEFAULT_OPEN_ISSUES_QUERY}"),
                            "perPage": per_page,
                            "page": 1,
                        });
                        match session.call_tool(TOOL_SEARCH_ISSUES, search_args).await {
                            Ok(val) => {
                                return resolve_github_issue_parent_links(
                                    &mut session,
                                    &owner,
                                    &repo,
                                    &val,
                                )
                                .await;
                            }
                            Err(search_err)
                                if is_github_credentials_expired_error(&search_err) =>
                            {
                                return Err(search_err);
                            }
                            Err(search_err) => {
                                return Err(format!(
                                    "Failed to load open GitHub issues via {TOOL_LIST_ISSUES} ({list_err}); fallback {TOOL_SEARCH_ISSUES} failed ({search_err})"
                                ));
                            }
                        }
                    }
                }
            }

            let search_query = if trimmed.contains("repo:") {
                if trimmed.contains("is:issue") || trimmed.contains("is:pr") {
                    trimmed
                } else {
                    format!("{trimmed} is:issue")
                }
            } else if trimmed.contains("is:issue") || trimmed.contains("is:pr") {
                format!("repo:{repo_full} {trimmed}")
            } else {
                format!("repo:{repo_full} is:issue {trimmed}")
            };

            let search_args = json!({
                "query": search_query,
                "perPage": per_page,
                "page": 1,
            });
            let val = session.call_tool(TOOL_SEARCH_ISSUES, search_args).await?;
            resolve_github_issue_parent_links(&mut session, &owner, &repo, &val).await
        }
    })
    .await
}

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
    http_state: State<'_, crate::HttpClientState>,
) -> Result<Vec<GithubIssueSummary>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("search_github_issues");
    let sink = crate::tauri_adapters::TauriGithubEventSink::new(app);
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

pub async fn get_github_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueReadParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<GithubIssueDetail, String> {
    get_github_issue_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None).await
}

pub async fn get_github_issue_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueReadParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<GithubIssueDetail, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let issue_number = params.issue_number;
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            fetch_github_issue_detail(&mut session, &owner, &repo, issue_number, true).await
        },
    )
    .await
}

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
    http_state: State<'_, crate::HttpClientState>,
) -> Result<GithubIssueDetail, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_github_issue");
    let sink = crate::tauri_adapters::TauriGithubEventSink::new(app);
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

#[derive(Debug, Deserialize)]
struct GithubMcpCreatedIssueResponse {
    #[serde(default)]
    id: Option<Value>,
    #[serde(default)]
    number: Option<i64>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

fn parse_optional_u64_id(val: Option<&Value>) -> Option<u64> {
    match val? {
        Value::Number(n) => n.as_u64().filter(|&id| id > 0),
        Value::String(s) => s.trim().parse::<u64>().ok().filter(|&id| id > 0),
        _ => None,
    }
}

#[derive(Debug, Deserialize)]
struct GithubRestIssueIdDto {
    id: u64,
}

fn parse_issue_ref_from_url(raw_url: &str) -> Option<(String, String, i64)> {
    let parsed = url::Url::parse(raw_url.trim()).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return None;
    }
    let segments: Vec<&str> = parsed
        .path_segments()?
        .filter(|segment| !segment.is_empty())
        .collect();
    let (owner, repo, number_seg) = match segments.as_slice() {
        [owner, repo, "issues", num]
        | ["repos", owner, repo, "issues", num]
        | ["api", "v3", "repos", owner, repo, "issues", num] => (*owner, *repo, *num),
        _ => return None,
    };
    let num = number_seg.parse::<i64>().ok().filter(|&n| n > 0)?;
    Some((owner.to_string(), repo.to_string(), num))
}

fn parse_issue_number_from_url(raw_url: &str) -> Option<i64> {
    parse_issue_ref_from_url(raw_url).map(|(_, _, num)| num)
}

pub(crate) fn resolve_github_issue_target(
    issue_key: &str,
    issue_url: Option<&str>,
    repo_path: Option<&str>,
) -> Result<(String, String, i64), String> {
    if let Some(url) = issue_url
        && let Some(parsed) = parse_issue_ref_from_url(url)
    {
        return Ok(parsed);
    }
    let trimmed_key = issue_key.trim().trim_start_matches('#');
    let issue_number = trimmed_key
        .parse::<i64>()
        .ok()
        .filter(|&n| n > 0)
        .ok_or_else(|| {
            format!(
                "Could not determine GitHub issue number from '{issue_key}'. Expected #<number> or a GitHub issue URL."
            )
        })?;
    let (owner, repo) = repo_path
        .and_then(detect_github_owner_repo)
        .ok_or_else(|| {
            format!(
                "Could not determine GitHub owner/repo for issue '{issue_key}'. Set a GitHub issue URL or configure the git 'origin' remote."
            )
        })?;
    Ok((owner, repo, issue_number))
}

fn decode_github_mcp_json<T: serde::de::DeserializeOwned>(
    val: &Value,
    context: &str,
) -> Result<T, String> {
    let res = match val {
        Value::String(s) => serde_json::from_str::<T>(s.trim()),
        other => serde_json::from_value::<T>(other.clone()),
    };
    res.map_err(|err| {
        eprintln!(
            "[github_mcp] Unexpected GitHub MCP {context} response: {err}. Raw payload: {val}"
        );
        format!("Unexpected GitHub MCP {context} response: {err}")
    })
}

pub(crate) fn parse_created_github_issue(
    val: &Value,
    owner: &str,
    repo: &str,
    fallback_title: &str,
) -> Result<CreatedGithubIssue, String> {
    let parsed: GithubMcpCreatedIssueResponse = decode_github_mcp_json(val, "create issue")?;
    let html_url = crate::text::trim_non_empty(parsed.html_url.as_deref());
    let raw_url = crate::text::trim_non_empty(parsed.url.as_deref());
    let number = parsed
        .number
        .filter(|&n| n > 0)
        .or_else(|| html_url.as_deref().and_then(parse_issue_number_from_url))
        .or_else(|| raw_url.as_deref().and_then(parse_issue_number_from_url))
        .ok_or_else(|| {
            eprintln!(
                "[github_mcp] Unexpected GitHub MCP create issue response: missing issue number. Raw payload: {val}"
            );
            "Unexpected GitHub MCP create issue response: missing field `number` and no valid issue URL"
                .to_string()
        })?;
    let title = crate::text::trim_non_empty(parsed.title.as_deref())
        .unwrap_or_else(|| fallback_title.to_string());
    let repo_full = format!("{owner}/{repo}");
    let url = html_url
        .or(raw_url)
        .or_else(|| Some(format!("https://github.com/{repo_full}/issues/{number}")));

    Ok(CreatedGithubIssue {
        id: parse_optional_u64_id(parsed.id.as_ref()),
        number,
        key: format!("#{number}"),
        repo: repo_full,
        title,
        url,
    })
}

pub async fn create_github_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueCreateParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<CreatedGithubIssue, String> {
    create_github_issue_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None).await
}

async fn call_create_github_issue_in_session(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    title: &str,
    body: &str,
    labels: &[String],
) -> Result<CreatedGithubIssue, String> {
    let mut write_args = json!({
        "method": "create",
        "owner": owner,
        "repo": repo,
        "title": title,
        "body": body,
    });
    if !labels.is_empty()
        && let Some(obj) = write_args.as_object_mut()
    {
        obj.insert("labels".to_string(), json!(labels));
    }

    let val = match session.call_tool(TOOL_ISSUE_WRITE, write_args).await {
        Ok(v) => v,
        Err(first_err) if is_github_credentials_expired_error(&first_err) => {
            return Err(first_err);
        }
        Err(first_err) => {
            let mut fallback_args = json!({
                "owner": owner,
                "repo": repo,
                "title": title,
                "body": body,
            });
            if !labels.is_empty()
                && let Some(obj) = fallback_args.as_object_mut()
            {
                obj.insert("labels".to_string(), json!(labels));
            }
            session
                .call_tool(TOOL_CREATE_ISSUE, fallback_args)
                .await
                .map_err(|_| first_err)?
        }
    };

    parse_created_github_issue(&val, owner, repo, title)
}

pub async fn create_github_issue_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueCreateParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<CreatedGithubIssue, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    let title = params.title.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }
    if title.is_empty() {
        return Err("Issue title is required.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let body = params.body.to_string();
    let labels = params.labels.to_vec();

    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            call_create_github_issue_in_session(&mut session, &owner, &repo, &title, &body, &labels)
                .await
        },
    )
    .await
}

enum SubIssueLinkOutcome {
    LinkedViaApi,
    ApiUnavailable,
}

async fn resolve_github_issue_id(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    issue_number: i64,
    known_id: Option<u64>,
    endpoints: &GithubEndpoints,
) -> Result<Option<u64>, String> {
    if let Some(id) = known_id.filter(|&id| id > 0) {
        return Ok(Some(id));
    }
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{issue_number}");
    let resp = send_reqwest(
        http,
        http.get(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|err| format!("GitHub API fetch issue ID failed: {err}"))?;

    if !resp.status.is_success() {
        return Ok(None);
    }
    let dto = resp.json::<GithubRestIssueIdDto>().map_err(|err| {
        eprintln!(
            "[github_mcp] unexpected GitHub issue payload while resolving ID for {owner}/{repo}#{issue_number}: {}",
            resp.text()
        );
        format!("Unexpected GitHub issue payload while resolving issue ID: {err}")
    })?;
    Ok(Some(dto.id))
}

fn is_sub_issues_api_unavailable_status(status: reqwest::StatusCode) -> bool {
    matches!(
        status,
        reqwest::StatusCode::NOT_FOUND
            | reqwest::StatusCode::FORBIDDEN
            | reqwest::StatusCode::GONE
            | reqwest::StatusCode::UNPROCESSABLE_ENTITY
            | reqwest::StatusCode::NOT_IMPLEMENTED
            | reqwest::StatusCode::BAD_REQUEST
    )
}

async fn try_link_github_sub_issue_via_api(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    main_number: i64,
    sub_issue: &CreatedGithubIssue,
    endpoints: &GithubEndpoints,
) -> Result<SubIssueLinkOutcome, String> {
    let sub_id = resolve_github_issue_id(
        http,
        access_token,
        owner,
        repo,
        sub_issue.number,
        sub_issue.id,
        endpoints,
    )
    .await?;

    let Some(sub_issue_id) = sub_id else {
        return Ok(SubIssueLinkOutcome::ApiUnavailable);
    };

    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{main_number}/sub_issues");
    let resp = send_reqwest(
        http,
        http.post(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .json(&json!({ "sub_issue_id": sub_issue_id })),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|err| format!("GitHub sub-issues API request failed: {err}"))?;

    if resp.status.is_success() {
        return Ok(SubIssueLinkOutcome::LinkedViaApi);
    }

    if is_sub_issues_api_unavailable_status(resp.status) {
        return Ok(SubIssueLinkOutcome::ApiUnavailable);
    }

    Err(format!(
        "GitHub sub-issues API failed (HTTP {}): {}",
        resp.status,
        resp.text().trim()
    ))
}

async fn post_github_issue_comment_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    issue_number: i64,
    comment_body: &str,
    endpoints: &GithubEndpoints,
) -> Result<(), String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{issue_number}/comments");
    let resp = send_reqwest(
        http,
        http.post(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .json(&json!({ "body": comment_body })),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|err| format!("GitHub API create comment request failed: {err}"))?;

    if !resp.status.is_success() {
        return Err(format!(
            "GitHub API create comment failed (HTTP {}): {}",
            resp.status,
            resp.text().trim()
        ));
    }
    Ok(())
}

struct GithubCrossRefTarget<'a> {
    owner: &'a str,
    repo: &'a str,
    main_number: i64,
    main_body: &'a str,
}

async fn add_github_subtask_cross_references(
    http: &reqwest::Client,
    access_token: &str,
    target: GithubCrossRefTarget<'_>,
    subtasks: &[(usize, CreatedGithubIssue)],
    endpoints: &GithubEndpoints,
) -> Vec<crate::issue_draft::FailedSubtaskCreation> {
    let mut failures = Vec::new();
    let mut checklist_lines = Vec::with_capacity(subtasks.len());

    for (idx, sub) in subtasks {
        let parent_ref = format!("Parent issue: #{}", target.main_number);
        if let Err(err) = post_github_issue_comment_via_rest(
            http,
            access_token,
            target.owner,
            target.repo,
            sub.number,
            &parent_ref,
            endpoints,
        )
        .await
        {
            failures.push(crate::issue_draft::FailedSubtaskCreation {
                index: *idx,
                title: sub.title.clone(),
                error: format!(
                    "Sub-task {} created, but cross-reference linking failed: {err}",
                    sub.key
                ),
            });
        }
        checklist_lines.push(format!("- [ ] {} {}", sub.key, sub.title));
    }

    if !checklist_lines.is_empty() {
        let section = format!("## Sub-tasks\n{}", checklist_lines.join("\n"));
        let updated_body = if target.main_body.trim().is_empty() {
            section.clone()
        } else {
            format!("{}\n\n{section}", target.main_body.trim_end())
        };
        if patch_github_issue_via_rest(
            http,
            access_token,
            target.owner,
            target.repo,
            target.main_number,
            &json!({ "body": updated_body }),
            endpoints,
        )
        .await
        .is_err()
        {
            let _ = post_github_issue_comment_via_rest(
                http,
                access_token,
                target.owner,
                target.repo,
                target.main_number,
                &section,
                endpoints,
            )
            .await;
        }
    }

    failures
}

pub async fn create_github_issue_with_subtasks_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueWithSubtasksCreateParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<CreatedGithubIssueWithSubtasks, String> {
    create_github_issue_with_subtasks_with_endpoints_and_sink(
        http, conn_mutex, params, endpoints, None,
    )
    .await
}

pub async fn create_github_issue_with_subtasks_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueWithSubtasksCreateParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<CreatedGithubIssueWithSubtasks, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    let title = params.title.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }
    if title.is_empty() {
        return Err("Issue title is required.".to_string());
    }
    for (idx, sub) in params.subtasks.iter().enumerate() {
        if sub.title.trim().is_empty() {
            return Err(format!("Sub-task {} title cannot be empty.", idx + 1));
        }
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let main_body = params.body.to_string();
    let labels = params.labels.to_vec();
    let subtask_inputs = params.subtasks.to_vec();

    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            let main_issue = call_create_github_issue_in_session(
                &mut session,
                &owner,
                &repo,
                &title,
                &main_body,
                &labels,
            )
            .await?;

            let mut created_subtasks = Vec::with_capacity(subtask_inputs.len());
            let mut failed_subtasks = Vec::new();
            let mut fallback_subtasks = Vec::new();

            for (index, sub) in subtask_inputs.iter().enumerate() {
                let sub_title = sub.title.trim();
                let created_sub = match call_create_github_issue_in_session(
                    &mut session,
                    &owner,
                    &repo,
                    sub_title,
                    &sub.description,
                    &labels,
                )
                .await
                {
                    Ok(issue) => issue,
                    Err(err) => {
                        failed_subtasks.push(crate::issue_draft::FailedSubtaskCreation {
                            index,
                            title: sub_title.to_string(),
                            error: err,
                        });
                        continue;
                    }
                };

                match try_link_github_sub_issue_via_api(
                    session.http(),
                    session.access_token(),
                    &owner,
                    &repo,
                    main_issue.number,
                    &created_sub,
                    endpoints,
                )
                .await
                {
                    Ok(SubIssueLinkOutcome::LinkedViaApi) => {}
                    Ok(SubIssueLinkOutcome::ApiUnavailable) => {
                        fallback_subtasks.push((index, created_sub.clone()));
                    }
                    Err(link_err) => {
                        failed_subtasks.push(crate::issue_draft::FailedSubtaskCreation {
                            index,
                            title: sub_title.to_string(),
                            error: format!(
                                "Created {}, but linking to {} failed: {link_err}",
                                created_sub.key, main_issue.key
                            ),
                        });
                    }
                }
                created_subtasks.push(created_sub);
            }

            if !fallback_subtasks.is_empty() {
                let fallback_failures = add_github_subtask_cross_references(
                    session.http(),
                    session.access_token(),
                    GithubCrossRefTarget {
                        owner: &owner,
                        repo: &repo,
                        main_number: main_issue.number,
                        main_body: &main_body,
                    },
                    &fallback_subtasks,
                    endpoints,
                )
                .await;
                failed_subtasks.extend(fallback_failures);
            }

            Ok(CreatedGithubIssueWithSubtasks {
                main_issue,
                subtasks: created_subtasks,
                failed_subtasks,
            })
        },
    )
    .await
}

async fn resolve_github_assignee_login(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    record: &mut ConnectorRecord,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<String, String> {
    if let Some(login) = extract_github_login_from_account_name(record.account_name.as_deref()) {
        return Ok(login);
    }

    let refreshed =
        refresh_github_token_if_needed_with_sink(http, conn_mutex, record.clone(), endpoints, sink)
            .await?;
    *record = refreshed;
    let token = record.access_token.as_deref().unwrap_or("");
    let profile = fetch_github_user(http, token, endpoints).await?;
    Ok(profile.login)
}

fn is_missing_mcp_tool_error(err: &str, tool_name: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    let tool_lower = tool_name.to_ascii_lowercase();
    lower.contains("error (-32601)")
        || lower.contains("unknown tool")
        || lower.contains("tool not found")
        || lower.contains("no such tool")
        || lower.contains("unsupported tool")
        || lower.contains("method not found")
        || (lower.contains(&tool_lower)
            && (lower.contains("not found")
                || lower.contains("not exposed")
                || lower.contains("not supported")
                || lower.contains("not enabled")
                || lower.contains("not available")
                || lower.contains("unknown")))
}

async fn patch_github_issue_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    issue_number: i64,
    body: &Value,
    endpoints: &GithubEndpoints,
) -> Result<(), String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{issue_number}");
    let resp = send_reqwest(
        http,
        http.patch(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .json(body),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|err| format!("GitHub API update issue request failed: {err}"))?;

    if !resp.status.is_success() {
        let body_text = resp.text();
        let mut err = format!(
            "GitHub API update issue failed (HTTP {}): {}",
            resp.status,
            body_text.trim()
        );
        if resp.status == reqwest::StatusCode::NOT_FOUND {
            err.push_str(&format!(
                "\nHint: GitHub returned 404 for '{owner}/{repo}#{issue_number}'. Check that the issue exists and the assigned GitHub account has access."
            ));
        } else if resp.status == reqwest::StatusCode::FORBIDDEN {
            err.push_str(&format!(
                "\nHint: GitHub returned 403 Forbidden for '{owner}/{repo}#{issue_number}'. Check that the assigned GitHub account has write access (repo scope)."
            ));
        }
        return Err(err);
    }

    Ok(())
}

fn has_github_repo_write_scope(scope: Option<&str>) -> bool {
    match scope.map(str::trim).filter(|s| !s.is_empty()) {
        None => true,
        Some(raw) => raw
            .split(|c: char| c.is_whitespace() || c == ',')
            .any(|token| matches!(token.trim(), "repo" | "public_repo")),
    }
}

fn map_github_write_error(err: String) -> String {
    let lower = err.to_ascii_lowercase();
    if lower.contains("forbidden")
        || lower.contains("http 403")
        || lower.contains("resource not accessible")
        || lower.contains("scope")
    {
        format!(
            "{err}. Check that your GitHub account has repository write access (repo scope) or reconnect in Settings → Connectors."
        )
    } else {
        err
    }
}

fn parse_updated_github_issue(
    val: &Value,
    owner: &str,
    repo: &str,
    issue_number: i64,
    fallback_title: &str,
) -> Result<UpdatedGithubIssue, String> {
    let parsed: GithubMcpCreatedIssueResponse = decode_github_mcp_json(val, "update issue")?;
    let html_url = crate::text::trim_non_empty(parsed.html_url.as_deref());
    let raw_url = crate::text::trim_non_empty(parsed.url.as_deref());
    let number = parsed
        .number
        .filter(|&n| n > 0)
        .or_else(|| html_url.as_deref().and_then(parse_issue_number_from_url))
        .or_else(|| raw_url.as_deref().and_then(parse_issue_number_from_url))
        .unwrap_or(issue_number);
    let title = crate::text::trim_non_empty(parsed.title.as_deref())
        .unwrap_or_else(|| fallback_title.to_string());
    let repo_full = format!("{owner}/{repo}");
    let url = html_url
        .or(raw_url)
        .or_else(|| Some(format!("https://github.com/{repo_full}/issues/{number}")));

    Ok(UpdatedGithubIssue {
        number,
        key: format!("#{number}"),
        repo: repo_full,
        title,
        url,
    })
}

#[allow(dead_code)]
pub async fn update_github_issue_content_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueContentUpdateParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<UpdatedGithubIssue, String> {
    update_github_issue_content_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None)
        .await
}

pub async fn update_github_issue_content_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueContentUpdateParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<UpdatedGithubIssue, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    let title = params.title.trim().to_string();
    let issue_number = params.issue_number;
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }
    if issue_number <= 0 {
        return Err("GitHub issue number must be a positive integer.".to_string());
    }
    if title.is_empty() {
        return Err("Issue title is required.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    if !has_github_repo_write_scope(record.scope.as_deref()) {
        return Err(
            "GitHub account does not have repository write permission (repo scope). Reconnect GitHub in Settings → Connectors to grant write access."
                .to_string(),
        );
    }

    let body = params.body.to_string();
    let owner_for_call = owner.clone();
    let repo_for_call = repo.clone();
    let title_for_call = title.clone();
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            let tools = match session.list_tools().await {
                Ok(t) => t,
                Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                Err(_) => std::collections::HashSet::new(),
            };
            if tools.is_empty() || tools.contains(TOOL_ISSUE_WRITE) {
                let write_args = json!({
                    "method": "update",
                    "owner": owner_for_call,
                    "repo": repo_for_call,
                    "issue_number": issue_number,
                    "title": title_for_call,
                    "body": body,
                });
                match session.call_tool(TOOL_ISSUE_WRITE, write_args).await {
                    Ok(val) => {
                        return parse_updated_github_issue(
                            &val,
                            &owner_for_call,
                            &repo_for_call,
                            issue_number,
                            &title_for_call,
                        );
                    }
                    Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                    Err(err) if is_missing_mcp_tool_error(&err, TOOL_ISSUE_WRITE) => {}
                    Err(err) => return Err(map_github_write_error(err)),
                }
            }

            let rest_body = json!({
                "title": title_for_call,
                "body": body,
            });
            patch_github_issue_via_rest(
                session.http(),
                session.access_token(),
                &owner_for_call,
                &repo_for_call,
                issue_number,
                &rest_body,
                endpoints,
            )
            .await
            .map_err(map_github_write_error)?;

            let repo_full = format!("{owner_for_call}/{repo_for_call}");
            Ok(UpdatedGithubIssue {
                number: issue_number,
                key: format!("#{issue_number}"),
                repo: repo_full.clone(),
                title: title_for_call,
                url: Some(format!(
                    "https://github.com/{repo_full}/issues/{issue_number}"
                )),
            })
        },
    )
    .await
}

async fn assign_github_issue_via_mcp_or_rest(
    session: &mut McpClient,
    tools: &std::collections::HashSet<String>,
    owner: &str,
    repo: &str,
    issue_number: i64,
    login: &str,
    endpoints: &GithubEndpoints,
) -> Result<(), String> {
    if tools.is_empty() || tools.contains(TOOL_ISSUE_WRITE) {
        let assign_args = json!({
            "method": "update",
            "owner": owner,
            "repo": repo,
            "issue_number": issue_number,
            "assignees": [login],
        });
        match session.call_tool(TOOL_ISSUE_WRITE, assign_args).await {
            Ok(_) => return Ok(()),
            Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
            Err(err) if is_missing_mcp_tool_error(&err, TOOL_ISSUE_WRITE) => {}
            Err(err) => return Err(err),
        }
    }

    let body = json!({ "assignees": [login] });
    patch_github_issue_via_rest(
        session.http(),
        session.access_token(),
        owner,
        repo,
        issue_number,
        &body,
        endpoints,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_github_issue_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    issue_key: &str,
    issue_url: Option<&str>,
    target_status: &str,
    assign_to_me: bool,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<crate::issue_update::IssueUpdateOutcome, String> {
    let normalized_status =
        crate::issue_update::resolve_github_issue_status(target_status)?.to_string();
    let repo_path = {
        let conn = crate::diagnostics::lock_db_mutex(
            conn_mutex,
            "github_mcp::update_github_issue_repo_path",
        )?;
        crate::db::get_project(&conn, project_id)
            .map_err(|e| e.to_string())?
            .map(|p| p.path)
    };
    let (owner, repo, issue_number) =
        resolve_github_issue_target(issue_key, issue_url, repo_path.as_deref())?;

    let mut record = resolve_context_github_connector(conn_mutex, None, Some(project_id))?;
    let assigned_user = if assign_to_me {
        Some(resolve_github_assignee_login(http, conn_mutex, &mut record, endpoints, sink).await?)
    } else {
        None
    };

    let assigned_for_call = assigned_user.clone();
    let owner_for_call = owner.clone();
    let repo_for_call = repo.clone();
    let status_for_call = normalized_status.clone();
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            let tools = match session.list_tools().await {
                Ok(t) => t,
                Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                Err(_) => std::collections::HashSet::new(),
            };
            let mcp_has_status_tool = tools.is_empty() || tools.contains(TOOL_UPDATE_ISSUE_STATUS);

            if mcp_has_status_tool {
                let status_args = json!({
                    "owner": owner_for_call,
                    "repo": repo_for_call,
                    "issue_number": issue_number,
                    "status": status_for_call,
                });
                match session
                    .call_tool(TOOL_UPDATE_ISSUE_STATUS, status_args)
                    .await
                {
                    Ok(_) => {
                        if let Some(ref login) = assigned_for_call {
                            assign_github_issue_via_mcp_or_rest(
                                &mut session,
                                &tools,
                                &owner_for_call,
                                &repo_for_call,
                                issue_number,
                                login,
                                endpoints,
                            )
                            .await?;
                        }
                        return Ok(());
                    }
                    Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                    Err(err) if is_missing_mcp_tool_error(&err, TOOL_UPDATE_ISSUE_STATUS) => {}
                    Err(err) => return Err(err),
                }
            }

            let mut rest_body = json!({
                "status": status_for_call,
            });
            if let Some(ref login) = assigned_for_call
                && let Some(obj) = rest_body.as_object_mut()
            {
                obj.insert("assignees".to_string(), json!([login]));
            }
            patch_github_issue_via_rest(
                session.http(),
                session.access_token(),
                &owner_for_call,
                &repo_for_call,
                issue_number,
                &rest_body,
                endpoints,
            )
            .await
        },
    )
    .await?;

    let formatted_key = format!("#{issue_number}");
    let details = match assigned_user.as_deref() {
        Some(login) => format!(
            "Updated GitHub issue {owner}/{repo}{formatted_key} to '{normalized_status}' and assigned to {login}"
        ),
        None => {
            format!("Updated GitHub issue {owner}/{repo}{formatted_key} to '{normalized_status}'")
        }
    };
    Ok(crate::issue_update::IssueUpdateOutcome {
        provider: crate::issue_update::ISSUE_SOURCE_GITHUB.to_string(),
        issue_key: formatted_key,
        status: normalized_status,
        assigned_user,
        details,
    })
}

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
    http_state: State<'_, crate::HttpClientState>,
) -> Result<CreatedGithubIssue, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_github_issue");
    let sink = crate::tauri_adapters::TauriGithubEventSink::new(app);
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
    http_state: State<'_, crate::HttpClientState>,
) -> Result<UpdatedGithubIssue, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_github_issue_content");
    let sink = crate::tauri_adapters::TauriGithubEventSink::new(app);
    update_github_issue_content_with_endpoints_and_sink(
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

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_github_issue_with_subtasks(
    owner: String,
    repo: String,
    title: String,
    body: String,
    labels: Vec<String>,
    subtasks: Vec<crate::issue_draft::SubtaskDraft>,
    connector_id: Option<String>,
    project_id: Option<i64>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
) -> Result<CreatedGithubIssueWithSubtasks, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_github_issue_with_subtasks");
    let sink = crate::tauri_adapters::TauriGithubEventSink::new(app);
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

async fn fetch_github_issue_detail(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    issue_number: i64,
    include_comments: bool,
) -> Result<GithubIssueDetail, String> {
    let read_args = json!({
        "method": ISSUE_READ_METHOD_GET,
        "owner": owner,
        "repo": repo,
        "issue_number": issue_number,
    });
    let val = session.call_tool(TOOL_ISSUE_READ, read_args).await?;
    let repo_full = format!("{owner}/{repo}");
    let mut detail =
        parse_github_issue_detail(&val, &repo_full, issue_number).ok_or_else(|| {
            format!("Unexpected GitHub MCP issue_read response for {repo_full}#{issue_number}")
        })?;

    if include_comments && detail.comments.is_empty() {
        let comments_args = json!({
            "method": ISSUE_READ_METHOD_GET_COMMENTS,
            "owner": owner,
            "repo": repo,
            "issue_number": issue_number,
        });
        if let Ok(comments_val) = session.call_tool(TOOL_ISSUE_READ, comments_args).await {
            detail.comments = parse_github_comments(&comments_val);
        }
    }

    Ok(detail)
}

fn non_empty_str(val: Option<&Value>) -> Option<String> {
    val.and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

fn extract_issue_array(val: &Value) -> Vec<Value> {
    if let Some(arr) = val.as_array() {
        return arr.clone();
    }
    for key in ["items", "issues", "nodes", "results", "data"] {
        if let Some(arr) = val.get(key).and_then(|v| v.as_array()) {
            return arr.clone();
        }
    }
    Vec::new()
}

fn extract_labels(item: &Value) -> Vec<String> {
    item.get("labels")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|label| {
                    label
                        .as_str()
                        .map(String::from)
                        .or_else(|| non_empty_str(label.get("name")))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn extract_assignee(item: &Value) -> Option<String> {
    if let Some(arr) = item.get("assignees").and_then(|v| v.as_array()) {
        let names: Vec<String> = arr
            .iter()
            .filter_map(|a| non_empty_str(a.get("login")).or_else(|| non_empty_str(a.get("name"))))
            .collect();
        if !names.is_empty() {
            return Some(names.join(", "));
        }
    }
    if let Some(login) = item
        .get("assignee")
        .and_then(|a| non_empty_str(a.get("login")).or_else(|| non_empty_str(a.get("name"))))
    {
        return Some(login);
    }
    None
}

#[derive(Debug, Deserialize)]
struct GithubMcpParentIssueDto {
    #[serde(default)]
    number: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct GithubMcpIssueParentFieldsDto {
    #[serde(default)]
    has_parent: Option<bool>,
    #[serde(default)]
    parent: Option<GithubMcpParentIssueDto>,
    #[serde(default)]
    parent_issue_url: Option<String>,
}

impl GithubMcpIssueParentFieldsDto {
    fn into_parent_link(self) -> (Option<i64>, Option<String>) {
        if self.has_parent == Some(false) {
            return (None, None);
        }
        let parent_number = self
            .parent
            .and_then(|parent| parent.number)
            .filter(|&num| num > 0)
            .or_else(|| {
                crate::text::trim_non_empty(self.parent_issue_url.as_deref())
                    .and_then(|parent_url| parse_issue_number_from_url(&parent_url))
            });
        let parent_key = parent_number.map(|num| format!("#{num}"));
        (parent_number, parent_key)
    }
}

#[derive(Debug, Deserialize)]
struct GithubMcpIssueReadParentEnvelopeDto {
    #[serde(default)]
    issue: Option<GithubMcpIssueParentFieldsDto>,
    #[serde(flatten)]
    direct: GithubMcpIssueParentFieldsDto,
}

fn parse_github_parent_link(item: &Value) -> (Option<i64>, Option<String>) {
    match serde_json::from_value::<GithubMcpIssueParentFieldsDto>(item.clone()) {
        Ok(fields) => fields.into_parent_link(),
        Err(err) => {
            eprintln!(
                "[github_mcp] Unexpected GitHub MCP parent link fields: {err}. Raw payload: {item}"
            );
            (None, None)
        }
    }
}

fn parse_github_issue_read_parent_link(
    val: &Value,
) -> Result<(Option<i64>, Option<String>), String> {
    let envelope: GithubMcpIssueReadParentEnvelopeDto = decode_github_mcp_json(val, "issue_read")?;
    let fields = envelope.issue.unwrap_or(envelope.direct);
    Ok(fields.into_parent_link())
}

fn parse_github_issue_summary(item: &Value, default_repo: &str) -> Option<GithubIssueSummary> {
    // Filter out pull requests returned by GitHub's search/list issues endpoints
    if item.get("pull_request").is_some_and(|v| !v.is_null()) {
        return None;
    }

    let number = item.get("number").and_then(|v| v.as_i64())?;
    let summary = non_empty_str(item.get("title"))
        .or_else(|| non_empty_str(item.get("summary")))
        .unwrap_or_else(|| format!("Issue #{number}"));
    let url = non_empty_str(item.get("html_url")).or_else(|| non_empty_str(item.get("url")));
    let labels = extract_labels(item);
    let issue_type = item
        .get("type")
        .and_then(|t| non_empty_str(t.get("name")).or_else(|| t.as_str().map(String::from)))
        .or_else(|| labels.first().cloned());
    let (parent_number, parent_key) = parse_github_parent_link(item);

    Some(GithubIssueSummary {
        key: format!("#{number}"),
        number,
        repo: default_repo.to_string(),
        summary,
        status: non_empty_str(item.get("state")),
        priority: None,
        issue_type,
        assignee: extract_assignee(item),
        labels,
        updated: non_empty_str(item.get("updated_at"))
            .or_else(|| non_empty_str(item.get("updatedAt"))),
        url,
        parent_key,
        parent_number,
    })
}

fn should_resolve_parent_via_issue_read(item: &Value, summary: &GithubIssueSummary) -> bool {
    if summary.number <= 0 || summary.parent_number.is_some() {
        return false;
    }
    item.get("has_parent").and_then(|v| v.as_bool()) != Some(false)
}

async fn resolve_github_issue_parent_links(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    val: &Value,
) -> Result<Vec<GithubIssueSummary>, String> {
    let repo_full = format!("{owner}/{repo}");
    let mut summaries = Vec::new();
    for item in extract_issue_array(val) {
        let Some(mut summary) = parse_github_issue_summary(&item, &repo_full) else {
            continue;
        };
        if should_resolve_parent_via_issue_read(&item, &summary) {
            let (target_owner, target_repo, target_number) = summary
                .url
                .as_deref()
                .and_then(parse_issue_ref_from_url)
                .unwrap_or_else(|| (owner.to_string(), repo.to_string(), summary.number));
            let read_args = json!({
                "method": ISSUE_READ_METHOD_GET,
                "owner": target_owner,
                "repo": target_repo,
                "issue_number": target_number,
            });
            match session.call_tool(TOOL_ISSUE_READ, read_args).await {
                Ok(detail_val) => match parse_github_issue_read_parent_link(&detail_val) {
                    Ok((parent_number, parent_key)) => {
                        summary.parent_number = parent_number;
                        summary.parent_key = parent_key;
                    }
                    Err(err) => {
                        eprintln!(
                            "[github_mcp] Failed to parse parent link from {TOOL_ISSUE_READ} for {repo_full}#{}: {err}",
                            summary.number
                        );
                    }
                },
                Err(err) if is_github_credentials_expired_error(&err) => {
                    return Err(err);
                }
                Err(err) => {
                    eprintln!(
                        "[github_mcp] Failed to resolve parent link via {TOOL_ISSUE_READ} for {repo_full}#{}: {err}",
                        summary.number
                    );
                }
            }
        }
        summaries.push(summary);
    }
    Ok(summaries)
}

#[cfg(test)]
fn parse_github_issue_list(val: &Value, default_repo: &str) -> Vec<GithubIssueSummary> {
    extract_issue_array(val)
        .iter()
        .filter_map(|item| parse_github_issue_summary(item, default_repo))
        .collect()
}

fn parse_github_issue_detail(
    val: &Value,
    default_repo: &str,
    fallback_number: i64,
) -> Option<GithubIssueDetail> {
    let item = val.get("issue").unwrap_or(val);
    let number = item
        .get("number")
        .and_then(|v| v.as_i64())
        .unwrap_or(fallback_number);
    let summary = non_empty_str(item.get("title"))
        .or_else(|| non_empty_str(item.get("summary")))
        .unwrap_or_else(|| format!("Issue #{number}"));
    let labels = extract_labels(item);
    let issue_type = item
        .get("type")
        .and_then(|t| non_empty_str(t.get("name")).or_else(|| t.as_str().map(String::from)))
        .or_else(|| labels.first().cloned());
    let (parent_number, parent_key) = parse_github_parent_link(item);

    Some(GithubIssueDetail {
        key: format!("#{number}"),
        number,
        repo: default_repo.to_string(),
        summary,
        status: non_empty_str(item.get("state")),
        priority: None,
        issue_type,
        assignee: extract_assignee(item),
        reporter: item
            .get("user")
            .or_else(|| item.get("author"))
            .and_then(|u| non_empty_str(u.get("login")).or_else(|| non_empty_str(u.get("name")))),
        labels,
        created: non_empty_str(item.get("created_at"))
            .or_else(|| non_empty_str(item.get("createdAt"))),
        updated: non_empty_str(item.get("updated_at"))
            .or_else(|| non_empty_str(item.get("updatedAt"))),
        description: item
            .get("body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        comments: Vec::new(),
        url: non_empty_str(item.get("html_url")).or_else(|| non_empty_str(item.get("url"))),
        parent_key,
        parent_number,
    })
}

fn parse_github_comments(val: &Value) -> Vec<GithubComment> {
    let arr = if let Some(a) = val.as_array() {
        a.clone()
    } else if let Some(a) = val.get("comments").and_then(|v| v.as_array()) {
        a.clone()
    } else if let Some(a) = val.get("items").and_then(|v| v.as_array()) {
        a.clone()
    } else {
        Vec::new()
    };

    arr.iter()
        .filter_map(|c| {
            let body = c.get("body").and_then(|v| v.as_str())?.trim().to_string();
            if body.is_empty() {
                return None;
            }
            let author = c.get("user").or_else(|| c.get("author")).and_then(|u| {
                non_empty_str(u.get("login")).or_else(|| non_empty_str(u.get("name")))
            });
            let created =
                non_empty_str(c.get("created_at")).or_else(|| non_empty_str(c.get("createdAt")));
            Some(GithubComment {
                author,
                created,
                body,
            })
        })
        .collect()
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrCheckItem {
    pub name: String,
    pub status: String,
    pub raw_status: String,
    pub conclusion: Option<String>,
    pub details_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrReviewItem {
    pub id: Option<i64>,
    pub author: String,
    pub state: String,
    pub body: Option<String>,
    pub submitted_at: Option<String>,
    pub html_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrCommentItem {
    pub id: Option<i64>,
    pub author: String,
    pub body: String,
    pub created_at: Option<String>,
    pub html_url: Option<String>,
    pub path: Option<String>,
    pub line: Option<i64>,
    pub kind: String,
    pub is_resolved: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PullRequestDetails {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: String,
    pub author: Option<String>,
    pub head_ref: Option<String>,
    pub base_ref: Option<String>,
    pub checks_status: String,
    pub checks: Vec<PrCheckItem>,
    pub review_status: String,
    pub approvals_count: usize,
    pub changes_requested_count: usize,
    pub reviews: Vec<PrReviewItem>,
    pub comments_count: usize,
    pub resolved_comments_count: Option<usize>,
    pub review_threads_count: Option<usize>,
    pub comments: Vec<PrCommentItem>,
}

fn unwrap_json_value(value: Value) -> Value {
    if let Value::String(ref s) = value
        && let Ok(parsed) = serde_json::from_str::<Value>(s.trim())
    {
        return parsed;
    }
    value
}

fn extract_json_array<'a>(value: &'a Value, candidate_keys: &[&str]) -> &'a [Value] {
    match value {
        Value::Array(arr) => arr.as_slice(),
        Value::Object(map) => {
            for key in candidate_keys {
                if let Some(Value::Array(arr)) = map.get(*key) {
                    return arr.as_slice();
                }
            }
            &[]
        }
        _ => &[],
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CheckOutcome {
    Passed,
    Neutral,
    Running,
    Failed,
}

impl CheckOutcome {
    pub(crate) fn as_pr_check_status(self) -> &'static str {
        match self {
            Self::Passed => "passed",
            Self::Neutral => "neutral",
            Self::Running => "running",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AggregateChecksOutcome {
    None,
    Failed,
    Running,
    Passed,
}

impl AggregateChecksOutcome {
    pub(crate) fn as_mcp_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Failed => "failed",
            Self::Running => "running",
            Self::Passed => "passed",
        }
    }

    pub(crate) fn as_poller_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Failed => "failure",
            Self::Running => "pending",
            Self::Passed => "success",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct CheckRunPolicy {
    pub missing_status_is_completed: bool,
    pub strict_known_failures_only: bool,
}

impl CheckRunPolicy {
    pub(crate) const MCP_DETAILS: Self = Self {
        missing_status_is_completed: true,
        strict_known_failures_only: false,
    };

    pub(crate) const POLLER_SUMMARY: Self = Self {
        missing_status_is_completed: false,
        strict_known_failures_only: true,
    };
}

pub(crate) fn classify_check_run(
    raw_status: Option<&str>,
    conclusion: Option<&str>,
    policy: CheckRunPolicy,
) -> CheckOutcome {
    let status_completed = match raw_status {
        Some(s) => s.trim().eq_ignore_ascii_case("completed"),
        None => policy.missing_status_is_completed,
    };
    if !status_completed {
        return CheckOutcome::Running;
    }

    match conclusion
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "success" => CheckOutcome::Passed,
        "neutral" | "skipped" => CheckOutcome::Neutral,
        "failure" | "timed_out" | "action_required" | "cancelled" | "startup_failure" => {
            CheckOutcome::Failed
        }
        _ => {
            if policy.strict_known_failures_only {
                CheckOutcome::Neutral
            } else {
                CheckOutcome::Failed
            }
        }
    }
}

pub(crate) fn classify_commit_status(state: &str) -> CheckOutcome {
    match state.trim().to_ascii_lowercase().as_str() {
        "success" => CheckOutcome::Passed,
        "pending" => CheckOutcome::Running,
        _ => CheckOutcome::Failed,
    }
}

pub(crate) fn aggregate_check_outcomes(
    outcomes: impl IntoIterator<Item = CheckOutcome>,
) -> AggregateChecksOutcome {
    let mut any = false;
    let mut any_running = false;
    for outcome in outcomes {
        any = true;
        match outcome {
            CheckOutcome::Failed => return AggregateChecksOutcome::Failed,
            CheckOutcome::Running => any_running = true,
            CheckOutcome::Passed | CheckOutcome::Neutral => {}
        }
    }
    if !any {
        AggregateChecksOutcome::None
    } else if any_running {
        AggregateChecksOutcome::Running
    } else {
        AggregateChecksOutcome::Passed
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ReviewAggregation {
    pub status: String,
    pub approvals_count: usize,
    pub changes_requested_count: usize,
}

pub(crate) fn aggregate_review_states<'a, I>(
    reviews: I,
    requested_reviewers: &[String],
) -> ReviewAggregation
where
    I: IntoIterator<Item = (&'a str, &'a str)>,
{
    let mut latest_decisive: HashMap<&'a str, &'static str> = HashMap::new();
    for (author, raw_state) in reviews {
        if raw_state.eq_ignore_ascii_case("APPROVED") {
            latest_decisive.insert(author, "APPROVED");
        } else if raw_state.eq_ignore_ascii_case("CHANGES_REQUESTED") {
            latest_decisive.insert(author, "CHANGES_REQUESTED");
        } else if raw_state.eq_ignore_ascii_case("DISMISSED") {
            latest_decisive.remove(author);
        }
    }

    let approvals_count = latest_decisive
        .values()
        .filter(|&&s| s == "APPROVED")
        .count();
    let changes_requested_count = latest_decisive
        .values()
        .filter(|&&s| s == "CHANGES_REQUESTED")
        .count();

    let status = if changes_requested_count > 0 {
        "changes_requested"
    } else if approvals_count > 0 {
        "approved"
    } else if !requested_reviewers.is_empty() {
        "review_required"
    } else {
        "none"
    }
    .to_string();

    ReviewAggregation {
        status,
        approvals_count,
        changes_requested_count,
    }
}

fn normalize_check_run_status(raw_status: &str, conclusion: Option<&str>) -> String {
    classify_check_run(Some(raw_status), conclusion, CheckRunPolicy::MCP_DETAILS)
        .as_pr_check_status()
        .to_string()
}

fn normalize_commit_status_state(state: &str) -> String {
    classify_commit_status(state)
        .as_pr_check_status()
        .to_string()
}

fn aggregate_checks_status(checks: &[PrCheckItem]) -> String {
    aggregate_check_outcomes(checks.iter().map(|c| match c.status.as_str() {
        "failed" => CheckOutcome::Failed,
        "running" => CheckOutcome::Running,
        "neutral" => CheckOutcome::Neutral,
        _ => CheckOutcome::Passed,
    }))
    .as_mcp_str()
    .to_string()
}

pub(crate) fn parse_checks_from_value(value: &Value) -> Vec<PrCheckItem> {
    let mut items = Vec::new();
    let check_runs = extract_json_array(value, &["check_runs", "items", "runs"]);
    for run in check_runs {
        let Some(name) = run.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let raw_status = run
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("completed")
            .to_string();
        let conclusion = run
            .get("conclusion")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let status = normalize_check_run_status(&raw_status, conclusion.as_deref());
        let details_url = run
            .get("html_url")
            .or_else(|| run.get("details_url"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        items.push(PrCheckItem {
            name: name.to_string(),
            status,
            raw_status,
            conclusion,
            details_url,
        });
    }

    let statuses = extract_json_array(value, &["statuses"]);
    for st in statuses {
        let Some(context) = st.get("context").and_then(|v| v.as_str()) else {
            continue;
        };
        if items.iter().any(|c| c.name == context) {
            continue;
        }
        let raw_state = st
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("pending")
            .to_string();
        let status = normalize_commit_status_state(&raw_state);
        let details_url = st
            .get("target_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        items.push(PrCheckItem {
            name: context.to_string(),
            status,
            raw_status: raw_state.clone(),
            conclusion: Some(raw_state),
            details_url,
        });
    }

    items
}

pub(crate) fn parse_reviews_from_value(value: &Value) -> Vec<PrReviewItem> {
    let arr = extract_json_array(value, &["reviews", "items"]);
    let mut reviews = Vec::new();
    for item in arr {
        let author = item
            .get("user")
            .and_then(|u| u.get("login"))
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        let state = item
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("COMMENTED")
            .to_ascii_uppercase();
        if state == "PENDING" {
            continue;
        }
        let body = item
            .get("body")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let submitted_at = item
            .get("submitted_at")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let html_url = item
            .get("html_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let id = item.get("id").and_then(|v| v.as_i64());
        reviews.push(PrReviewItem {
            id,
            author,
            state,
            body,
            submitted_at,
            html_url,
        });
    }
    reviews
}

/// Computes `(review_status, approvals_count, changes_requested_count)` using each reviewer's
/// latest decisive state (`APPROVED`, `CHANGES_REQUESTED`, `DISMISSED`). `COMMENTED` reviews do
/// not overwrite a reviewer's earlier decisive state.
fn aggregate_reviews(reviews: &[PrReviewItem]) -> (String, usize, usize) {
    let agg = aggregate_review_states(
        reviews
            .iter()
            .map(|r| (r.author.as_str(), r.state.as_str())),
        &[],
    );
    (agg.status, agg.approvals_count, agg.changes_requested_count)
}

#[derive(Debug, Deserialize)]
struct GithubMcpReviewThreadsResponseDto {
    review_threads: Vec<GithubMcpReviewThreadDto>,
}

#[derive(Debug, Deserialize)]
struct GithubMcpReviewThreadDto {
    #[serde(default, alias = "isResolved")]
    is_resolved: Option<bool>,
    #[serde(default)]
    comments: Vec<GithubMcpReviewCommentDto>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedMcpReviewComments {
    comments: Vec<PrCommentItem>,
    resolved_comments_count: Option<usize>,
    review_threads_count: Option<usize>,
}

#[derive(Debug, Deserialize)]
struct GithubMcpReviewCommentDto {
    #[serde(default)]
    id: Option<i64>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    line: Option<i64>,
    #[serde(default)]
    original_line: Option<i64>,
    #[serde(default)]
    author: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
}

/// Parses GitHub MCP `pull_request_read` (`method: "get_review_comments"`) responses,
/// which return `MinimalReviewThreadsResponse` (`{ review_threads: [{ is_resolved, comments: [...] }] }`).
fn parse_mcp_review_comments(value: &Value) -> Result<ParsedMcpReviewComments, String> {
    let parsed: GithubMcpReviewThreadsResponseDto =
        serde_json::from_value(value.clone()).map_err(|err| {
            let snippet: String = value.to_string().chars().take(240).collect();
            eprintln!(
                "[github_mcp] unexpected pull_request_read(get_review_comments) payload: {err}; raw={snippet}"
            );
            format!("Invalid GitHub MCP review comments payload: {err}")
        })?;

    let mut comments = Vec::new();
    let mut resolved_threads = 0usize;
    let mut total_threads = 0usize;
    let mut missing_resolution = false;

    for thread in parsed.review_threads {
        match thread.is_resolved {
            Some(true) => {
                total_threads += 1;
                resolved_threads += 1;
            }
            Some(false) => {
                total_threads += 1;
            }
            None => {
                missing_resolution = true;
            }
        }

        for item in thread.comments {
            let body = item.body.unwrap_or_default().trim().to_string();
            if body.is_empty() {
                continue;
            }
            let author = item
                .author
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("unknown")
                .to_string();
            comments.push(PrCommentItem {
                id: item.id,
                author,
                body,
                created_at: item.created_at,
                html_url: item.html_url,
                path: item.path,
                line: item.line.or(item.original_line),
                kind: "review".to_string(),
                is_resolved: thread.is_resolved,
            });
        }
    }

    let (resolved_comments_count, review_threads_count) = if missing_resolution {
        (None, None)
    } else {
        (Some(resolved_threads), Some(total_threads))
    };

    Ok(ParsedMcpReviewComments {
        comments,
        resolved_comments_count,
        review_threads_count,
    })
}

fn parse_comments_from_value(value: &Value, kind: &str) -> Vec<PrCommentItem> {
    let arr = extract_json_array(value, &["comments", "items"]);
    let mut comments = Vec::new();
    for item in arr {
        let body = item
            .get("body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if body.is_empty() {
            continue;
        }
        let author = item
            .get("user")
            .and_then(|u| u.get("login"))
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        let created_at = item
            .get("created_at")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let html_url = item
            .get("html_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let path = item
            .get("path")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let line = item
            .get("line")
            .or_else(|| item.get("original_line"))
            .and_then(|v| v.as_i64());
        let id = item.get("id").and_then(|v| v.as_i64());
        comments.push(PrCommentItem {
            id,
            author,
            body,
            created_at,
            html_url,
            path,
            line,
            kind: kind.to_string(),
            is_resolved: None,
        });
    }
    comments
}

async fn github_rest_get_json(
    http: &reqwest::Client,
    access_token: &str,
    url: &str,
    fallback: Option<&HttpFallbackTransport>,
) -> Option<Value> {
    let resp = send_reqwest(
        http,
        http.get(url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        fallback,
    )
    .await
    .ok()?;
    if !resp.status.is_success() {
        return None;
    }
    resp.json::<Value>().ok()
}

pub async fn get_task_pr_details_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    pr_url: &str,
    endpoints: &GithubEndpoints,
) -> Result<PullRequestDetails, String> {
    get_task_pr_details_with_endpoints_and_sink(
        http, conn_mutex, project_id, pr_url, endpoints, None,
    )
    .await
}

pub async fn get_task_pr_details_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    pr_url: &str,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<PullRequestDetails, String> {
    let (owner, repo, pull_number) =
        parse_pr_url(pr_url).ok_or_else(|| format!("Invalid GitHub pull request URL: {pr_url}"))?;

    let record = resolve_project_github_connector(conn_mutex, project_id)?;
    let pr_url_owned = pr_url.to_string();
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            fetch_task_pr_details_with_session(
                &mut session,
                &owner,
                &repo,
                pull_number,
                &pr_url_owned,
                endpoints,
            )
            .await
        },
    )
    .await
}

async fn fetch_task_pr_details_with_session(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    pull_number: u64,
    pr_url: &str,
    endpoints: &GithubEndpoints,
) -> Result<PullRequestDetails, String> {
    let pr_raw = call_github_tool_checked(
        session,
        "pull_request_read",
        json!({
            "method": "get",
            "owner": owner,
            "repo": repo,
            "pullNumber": pull_number,
        }),
    )
    .await?;
    let pr_val = unwrap_json_value(pr_raw);

    let title = pr_val
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Pull Request")
        .to_string();
    let html_url = pr_val
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or(pr_url)
        .to_string();
    let is_merged = pr_val
        .get("merged")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || pr_val
            .get("merged_at")
            .map(|v| !v.is_null())
            .unwrap_or(false);
    let is_draft = pr_val
        .get("draft")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let raw_state = pr_val
        .get("state")
        .and_then(|v| v.as_str())
        .unwrap_or("open")
        .to_ascii_lowercase();
    let pr_state = if is_merged {
        "merged".to_string()
    } else if raw_state == "closed" {
        "closed".to_string()
    } else if is_draft {
        "draft".to_string()
    } else {
        "open".to_string()
    };

    let author = pr_val
        .get("user")
        .and_then(|u| u.get("login"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let head = pr_val.get("head");
    let head_ref = head
        .and_then(|h| h.get("ref"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let head_sha = head
        .and_then(|h| h.get("sha"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let base_ref = pr_val
        .get("base")
        .and_then(|b| b.get("ref"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let api_base = endpoints.api_base_url.trim_end_matches('/');

    // Fetch checks via MCP get_status, and supplement with REST check-runs if needed.
    let mut checks = Vec::new();
    if let Ok(status_raw) = call_github_tool_checked(
        session,
        "pull_request_read",
        json!({
            "method": "get_status",
            "owner": owner,
            "repo": repo,
            "pullNumber": pull_number,
        }),
    )
    .await
    {
        let status_val = unwrap_json_value(status_raw);
        checks = parse_checks_from_value(&status_val);
    }

    if let Some(sha) = head_sha.as_deref() {
        let check_runs_url =
            format!("{api_base}/repos/{owner}/{repo}/commits/{sha}/check-runs?per_page=100");
        if let Some(runs_val) = github_rest_get_json(
            session.http(),
            session.access_token(),
            &check_runs_url,
            endpoints.http_fallback.as_ref(),
        )
        .await
        {
            for item in parse_checks_from_value(&runs_val) {
                if !checks.iter().any(|c| c.name == item.name) {
                    checks.push(item);
                }
            }
        }
    }
    let checks_status = aggregate_checks_status(&checks);

    // Fetch reviews via MCP get_reviews.
    let reviews = match call_github_tool_checked(
        session,
        "pull_request_read",
        json!({
            "method": "get_reviews",
            "owner": owner,
            "repo": repo,
            "pullNumber": pull_number,
        }),
    )
    .await
    {
        Ok(val) => parse_reviews_from_value(&unwrap_json_value(val)),
        Err(_) => Vec::new(),
    };
    let (review_status, approvals_count, changes_requested_count) = aggregate_reviews(&reviews);

    // Fetch general PR comments + inline review comments via MCP, with REST fallback.
    let issue_comments = match call_github_tool_checked(
        session,
        "pull_request_read",
        json!({
            "method": "get_comments",
            "owner": owner,
            "repo": repo,
            "pullNumber": pull_number,
        }),
    )
    .await
    {
        Ok(val) => parse_comments_from_value(&unwrap_json_value(val), "issue"),
        Err(_) => {
            let url = format!(
                "{api_base}/repos/{owner}/{repo}/issues/{pull_number}/comments?per_page=100"
            );
            github_rest_get_json(
                session.http(),
                session.access_token(),
                &url,
                endpoints.http_fallback.as_ref(),
            )
            .await
            .map(|v| parse_comments_from_value(&v, "issue"))
            .unwrap_or_default()
        }
    };

    let (review_comments, resolved_comments_count, review_threads_count) =
        match call_github_tool_checked(
            session,
            "pull_request_read",
            json!({
                "method": "get_review_comments",
                "owner": owner,
                "repo": repo,
                "pullNumber": pull_number,
                "perPage": 100,
            }),
        )
        .await
        .and_then(|val| parse_mcp_review_comments(&unwrap_json_value(val)))
        {
            Ok(parsed) => (
                parsed.comments,
                parsed.resolved_comments_count,
                parsed.review_threads_count,
            ),
            Err(_) => {
                let url = format!(
                    "{api_base}/repos/{owner}/{repo}/pulls/{pull_number}/comments?per_page=100"
                );
                let fallback_comments = github_rest_get_json(
                    session.http(),
                    session.access_token(),
                    &url,
                    endpoints.http_fallback.as_ref(),
                )
                .await
                .map(|v| parse_comments_from_value(&v, "review"))
                .unwrap_or_default();
                (fallback_comments, None, None)
            }
        };

    let mut comments = Vec::with_capacity(issue_comments.len() + review_comments.len());
    comments.extend(issue_comments);
    comments.extend(review_comments);
    comments.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    let comments_count = comments.len();

    Ok(PullRequestDetails {
        number: pull_number,
        title,
        url: html_url,
        state: pr_state,
        author,
        head_ref,
        base_ref,
        checks_status,
        checks,
        review_status,
        approvals_count,
        changes_requested_count,
        reviews,
        comments_count,
        resolved_comments_count,
        review_threads_count,
        comments,
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn get_or_fetch_task_pr_details_with_cache(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    poller: &crate::pr_poller::PrPollerState,
    project_id: i64,
    pr_url: &str,
    force_refresh: bool,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<PullRequestDetails, String> {
    if !force_refresh && let Some(cached) = poller.get_pr_details_by_url(project_id, pr_url) {
        return Ok(cached);
    }

    let details = get_task_pr_details_with_endpoints_and_sink(
        http, conn_mutex, project_id, pr_url, endpoints, sink,
    )
    .await?;

    if details.state == "merged" {
        poller.purge_pr_details_by_url(project_id, pr_url);
    } else {
        let matching_task_ids: Vec<i64> = conn_mutex
            .lock()
            .ok()
            .and_then(|conn| crate::db::list_tasks(&conn).ok())
            .map(|tasks| {
                tasks
                    .into_iter()
                    .filter(|task| {
                        task.project_id == project_id
                            && task.archived_at.is_none()
                            && task.pr_url.as_deref() == Some(pr_url)
                    })
                    .map(|task| task.id)
                    .collect()
            })
            .unwrap_or_default();
        for task_id in matching_task_ids {
            poller.set_pr_details(task_id, project_id, pr_url, details.clone());
        }
    }

    Ok(details)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActionRunFailureSummary {
    pub step: String,
    pub logs: String,
}

const MAX_ACTION_FAILURE_LOG_CHARS: usize = 16_000;

#[derive(Debug, Deserialize)]
struct GithubMcpWorkflowStepDto {
    #[serde(default)]
    name: String,
    #[serde(default)]
    conclusion: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubMcpWorkflowJobDto {
    #[serde(default)]
    id: Option<i64>,
    #[serde(default)]
    name: String,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    steps: Vec<GithubMcpWorkflowStepDto>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum GithubMcpWorkflowJobsPayload {
    Wrapped { jobs: Vec<GithubMcpWorkflowJobDto> },
    Array(Vec<GithubMcpWorkflowJobDto>),
}

#[derive(Debug, Deserialize)]
struct GithubMcpJobLogEntryDto {
    #[serde(default)]
    logs: Option<String>,
    #[serde(default)]
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum GithubMcpJobLogsPayload {
    Text(String),
    Object(GithubMcpJobLogEntryDto),
    Array(Vec<GithubMcpJobLogEntryDto>),
}

fn truncate_tail_chars(input: &str, max_chars: usize) -> String {
    let total = input.chars().count();
    if total <= max_chars {
        return input.to_string();
    }
    let skip = total - max_chars;
    let byte_idx = input
        .char_indices()
        .nth(skip)
        .map(|(idx, _)| idx)
        .unwrap_or(0);
    format!("...[truncated]\n{}", &input[byte_idx..])
}

fn parse_mcp_workflow_jobs(value: &Value) -> Result<Vec<GithubMcpWorkflowJobDto>, String> {
    let parsed: GithubMcpWorkflowJobsPayload =
        serde_json::from_value(value.clone()).map_err(|err| {
            let snippet: String = value.to_string().chars().take(240).collect();
            eprintln!(
                "[github_mcp] unexpected actions_list(list_workflow_jobs) payload: {err}; raw={snippet}"
            );
            format!("Invalid GitHub MCP workflow jobs payload: {err}")
        })?;
    Ok(match parsed {
        GithubMcpWorkflowJobsPayload::Wrapped { jobs } => jobs,
        GithubMcpWorkflowJobsPayload::Array(jobs) => jobs,
    })
}

fn parse_mcp_job_logs(value: &Value) -> Result<String, String> {
    let parsed: GithubMcpJobLogsPayload = serde_json::from_value(value.clone()).map_err(|err| {
        let snippet: String = value.to_string().chars().take(240).collect();
        eprintln!("[github_mcp] unexpected get_job_logs payload: {err}; raw={snippet}");
        format!("Invalid GitHub MCP job logs payload: {err}")
    })?;
    let raw_logs = match parsed {
        GithubMcpJobLogsPayload::Text(text) => text,
        GithubMcpJobLogsPayload::Object(obj) => obj.logs.or(obj.content).unwrap_or_default(),
        GithubMcpJobLogsPayload::Array(items) => items
            .into_iter()
            .filter_map(|item| item.logs.or(item.content))
            .map(|s| s.trim_end().to_string())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n"),
    };
    Ok(truncate_tail_chars(
        raw_logs.trim(),
        MAX_ACTION_FAILURE_LOG_CHARS,
    ))
}

fn select_failed_job_and_step(
    jobs: &[GithubMcpWorkflowJobDto],
    target_status: &str,
) -> (Option<i64>, String) {
    let preferred_conclusion = if target_status
        .eq_ignore_ascii_case(crate::workflow_spec::ACTION_FAILURE_STATUS_CANCELLED)
    {
        "cancelled"
    } else {
        "failure"
    };
    let is_failure_conclusion = |c: Option<&str>| {
        c.is_some_and(|val| {
            val.eq_ignore_ascii_case("failure") || val.eq_ignore_ascii_case("cancelled")
        })
    };

    let matched_job = jobs
        .iter()
        .find(|job| {
            job.conclusion
                .as_deref()
                .is_some_and(|c| c.eq_ignore_ascii_case(preferred_conclusion))
        })
        .or_else(|| {
            jobs.iter()
                .find(|job| is_failure_conclusion(job.conclusion.as_deref()))
        })
        .or_else(|| {
            jobs.iter().find(|job| {
                job.steps
                    .iter()
                    .any(|step| is_failure_conclusion(step.conclusion.as_deref()))
            })
        });

    let Some(job) = matched_job else {
        return (None, String::new());
    };

    let matched_step = job
        .steps
        .iter()
        .find(|step| {
            step.conclusion
                .as_deref()
                .is_some_and(|c| c.eq_ignore_ascii_case(preferred_conclusion))
        })
        .or_else(|| {
            job.steps
                .iter()
                .find(|step| is_failure_conclusion(step.conclusion.as_deref()))
        });

    let step_name = matched_step
        .map(|s| s.name.trim())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let job_name = job.name.trim();
            (!job_name.is_empty()).then_some(job_name)
        })
        .unwrap_or("")
        .to_string();

    (job.id, step_name)
}

#[derive(Debug, Clone, Copy)]
pub struct ActionRunSummaryRequest<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub run_id: i64,
    pub run_status: &'a str,
}

pub async fn fetch_action_run_failure_summary_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    request: ActionRunSummaryRequest<'_>,
    endpoints: &GithubEndpoints,
) -> Result<ActionRunFailureSummary, String> {
    let record = resolve_project_github_connector(conn_mutex, project_id)?;
    let owner = request.owner.to_string();
    let repo = request.repo.to_string();
    let run_id = request.run_id;
    let run_status = request.run_status.to_string();
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        None,
        |mut session| async move {
            fetch_action_run_failure_summary_with_session(
                &mut session,
                &owner,
                &repo,
                run_id,
                &run_status,
            )
            .await
        },
    )
    .await
}

async fn fetch_action_run_failure_summary_with_session(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    run_id: i64,
    run_status: &str,
) -> Result<ActionRunFailureSummary, String> {
    let jobs_raw = call_github_tool_checked(
        session,
        "actions_list",
        json!({
            "method": "list_workflow_jobs",
            "owner": owner,
            "repo": repo,
            "resource_id": run_id.to_string(),
        }),
    )
    .await?;
    let jobs_val = unwrap_json_value(jobs_raw);
    let jobs = parse_mcp_workflow_jobs(&jobs_val)?;
    let (failed_job_id, step) = select_failed_job_and_step(&jobs, run_status);

    let log_args =
        if run_status.eq_ignore_ascii_case(crate::workflow_spec::ACTION_FAILURE_STATUS_CANCELLED) {
            if let Some(job_id) = failed_job_id {
                json!({
                    "owner": owner,
                    "repo": repo,
                    "job_id": job_id,
                    "return_content": true,
                    "tail_lines": 200,
                })
            } else {
                json!({
                    "owner": owner,
                    "repo": repo,
                    "run_id": run_id,
                    "return_content": true,
                    "tail_lines": 200,
                })
            }
        } else {
            json!({
                "owner": owner,
                "repo": repo,
                "run_id": run_id,
                "failed_only": true,
                "return_content": true,
                "tail_lines": 200,
            })
        };

    let logs_raw = call_github_tool_checked(session, "get_job_logs", log_args).await?;
    let logs_val = unwrap_json_value(logs_raw);
    let logs = parse_mcp_job_logs(&logs_val)?;

    Ok(ActionRunFailureSummary { step, logs })
}

#[tauri::command]
pub async fn get_task_pr_details(
    project_id: i64,
    pr_url: String,
    force_refresh: Option<bool>,
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
    poller: State<'_, crate::pr_poller::PrPollerState>,
) -> Result<PullRequestDetails, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_task_pr_details");
    let sink = crate::tauri_adapters::TauriGithubEventSink::new(app);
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_remotes() {
        assert_eq!(
            parse_github_owner_repo("git@github.com:octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("https://github.com/octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("https://github.com/octocat/hello-world/"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("ssh://git@github.com/octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("github-livechat:livechat/bigcommerce.git"),
            Some(("livechat".to_string(), "bigcommerce".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("git@github-work:octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("https://gitlab.com/octocat/hello-world.git"),
            None
        );
    }

    #[test]
    fn enforces_strict_9_tool_allowlist() {
        assert_eq!(ALLOWED_TOOLS.len(), 9);
        assert!(is_allowed_tool("create_pull_request"));
        assert!(is_allowed_tool("pull_request_read"));
        assert!(is_allowed_tool("add_issue_comment"));
        assert!(is_allowed_tool("pull_request_review_write"));
        assert!(is_allowed_tool("add_comment_to_pending_review"));
        assert!(is_allowed_tool("actions_list"));
        assert!(is_allowed_tool("actions_get"));
        assert!(is_allowed_tool("get_job_logs"));
        assert!(is_allowed_tool("actions_run_trigger"));
        assert!(!is_allowed_tool("delete_file"));
        assert!(!is_allowed_tool("merge_pull_request"));
    }

    #[test]
    fn session_tools_header_includes_internal_list_pull_requests() {
        let header = allowed_tools_header();
        let tools: Vec<&str> = header.split(',').collect();
        assert!(tools.contains(&"list_pull_requests"));
        assert!(tools.contains(&"create_pull_request"));
        assert!(!is_allowed_tool("list_pull_requests"));
    }

    #[test]
    fn detects_pr_already_exists_error() {
        let err = "failed to create pull request: Validation Failed\nPullRequest (custom): A pull request already exists for livechat:SEL-2886-fix-store-not-found-logging.";
        assert!(is_pr_already_exists_error(err));
        assert!(!is_pr_already_exists_error("404 Not Found"));
    }

    #[test]
    fn extracts_pr_url_from_list_response() {
        let list_response = json!([
            {
                "number": 42,
                "url": "https://api.github.com/repos/livechat/bigcommerce/pulls/42",
                "html_url": "https://github.com/livechat/bigcommerce/pull/42"
            }
        ]);
        assert_eq!(
            extract_first_pr_url(&list_response),
            Some("https://github.com/livechat/bigcommerce/pull/42".to_string())
        );
    }

    #[test]
    fn extracts_pr_number_and_diff_text() {
        assert_eq!(
            extract_pr_number_from_url("https://github.com/livechat/bigcommerce/pull/42"),
            Some(42)
        );
        assert_eq!(
            extract_pr_number_from_url("https://github.com/livechat/bigcommerce/pull/123/files"),
            Some(123)
        );
        assert_eq!(
            extract_pr_number_from_url("https://github.com/livechat/bigcommerce"),
            None
        );

        let raw_diff =
            "diff --git a/foo.rs b/foo.rs\n--- a/foo.rs\n+++ b/foo.rs\n@@ -1 +1 @@\n-old\n+new\n";
        assert_eq!(
            extract_diff_text(&json!(raw_diff)),
            Some(raw_diff.to_string())
        );
        assert_eq!(extract_diff_text(&json!("   ")), None);
        assert_eq!(
            extract_diff_text(&json!({ "diff": raw_diff })),
            Some(raw_diff.to_string())
        );
    }

    #[test]
    fn parses_pr_url_owner_repo_and_number() {
        assert_eq!(
            parse_pr_url("https://github.com/livechat/bigcommerce/pull/42"),
            Some(("livechat".to_string(), "bigcommerce".to_string(), 42))
        );
        assert_eq!(
            parse_pr_url("https://github.com/octocat/hello-world/pull/123/files?w=1"),
            Some(("octocat".to_string(), "hello-world".to_string(), 123))
        );
        assert_eq!(parse_pr_url("https://github.com/octocat/hello-world"), None);
    }

    #[test]
    fn aggregates_checks_with_failed_over_running_over_passed() {
        assert_eq!(aggregate_checks_status(&[]), "none");

        let passed = PrCheckItem {
            name: "build".into(),
            status: "passed".into(),
            raw_status: "completed".into(),
            conclusion: Some("success".into()),
            details_url: None,
        };
        let running = PrCheckItem {
            name: "test".into(),
            status: "running".into(),
            raw_status: "in_progress".into(),
            conclusion: None,
            details_url: None,
        };
        let failed = PrCheckItem {
            name: "lint".into(),
            status: "failed".into(),
            raw_status: "completed".into(),
            conclusion: Some("failure".into()),
            details_url: None,
        };

        assert_eq!(
            aggregate_checks_status(std::slice::from_ref(&passed)),
            "passed"
        );
        assert_eq!(
            aggregate_checks_status(&[passed.clone(), running.clone()]),
            "running"
        );
        assert_eq!(
            aggregate_checks_status(&[passed, running, failed]),
            "failed"
        );
    }

    #[test]
    fn aggregates_reviews_using_latest_decisive_state_per_author() {
        let reviews = vec![
            PrReviewItem {
                id: Some(1),
                author: "alice".into(),
                state: "CHANGES_REQUESTED".into(),
                body: Some("Fix typo".into()),
                submitted_at: Some("2026-11-22T10:00:00Z".into()),
                html_url: None,
            },
            PrReviewItem {
                id: Some(2),
                author: "alice".into(),
                state: "APPROVED".into(),
                body: None,
                submitted_at: Some("2026-11-22T11:00:00Z".into()),
                html_url: None,
            },
            PrReviewItem {
                id: Some(3),
                author: "alice".into(),
                state: "COMMENTED".into(),
                body: Some("Nice!".into()),
                submitted_at: Some("2026-11-22T11:05:00Z".into()),
                html_url: None,
            },
            PrReviewItem {
                id: Some(4),
                author: "bob".into(),
                state: "APPROVED".into(),
                body: None,
                submitted_at: Some("2026-11-22T12:00:00Z".into()),
                html_url: None,
            },
        ];

        assert_eq!(aggregate_reviews(&reviews), ("approved".to_string(), 2, 0));

        let with_cr = vec![
            reviews[1].clone(),
            PrReviewItem {
                id: Some(5),
                author: "carol".into(),
                state: "CHANGES_REQUESTED".into(),
                body: Some("Needs tests".into()),
                submitted_at: Some("2026-11-22T13:00:00Z".into()),
                html_url: None,
            },
        ];
        assert_eq!(
            aggregate_reviews(&with_cr),
            ("changes_requested".to_string(), 1, 1)
        );

        assert_eq!(aggregate_reviews(&[]), ("none".to_string(), 0, 0));
    }

    #[test]
    fn parses_github_issue_list_and_filters_pull_requests() {
        let payload = json!({
            "items": [
                {
                    "number": 42,
                    "title": "Fix OAuth redirect",
                    "state": "open",
                    "html_url": "https://github.com/acme/app/issues/42",
                    "assignee": { "login": "alice" },
                    "labels": [{ "name": "bug" }, { "name": "auth" }],
                    "updated_at": "2026-11-23T10:00:00Z"
                },
                {
                    "number": 43,
                    "title": "PR disguised as issue",
                    "state": "open",
                    "pull_request": { "url": "https://api.github.com/repos/acme/app/pulls/43" }
                }
            ]
        });

        let parsed = parse_github_issue_list(&payload, "acme/app");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].key, "#42");
        assert_eq!(parsed[0].number, 42);
        assert_eq!(parsed[0].repo, "acme/app");
        assert_eq!(parsed[0].summary, "Fix OAuth redirect");
        assert_eq!(parsed[0].status.as_deref(), Some("open"));
        assert_eq!(parsed[0].assignee.as_deref(), Some("alice"));
        assert_eq!(parsed[0].labels, vec!["bug", "auth"]);
        assert_eq!(parsed[0].issue_type.as_deref(), Some("bug"));

        let multi_assignee_payload = json!({
            "items": [
                {
                    "number": 55,
                    "title": "Shared issue",
                    "state": "open",
                    "assignee": { "login": "alice" },
                    "assignees": [{ "login": "alice" }, { "login": "octocat" }],
                    "html_url": "https://github.com/acme/app/issues/55"
                }
            ]
        });
        let multi = parse_github_issue_list(&multi_assignee_payload, "acme/app");
        assert_eq!(multi.len(), 1);
        assert_eq!(multi[0].assignee.as_deref(), Some("alice, octocat"));
    }

    #[test]
    fn parses_github_issue_parent_subtask_and_backward_compat_deserialization() {
        let payload = json!({
            "items": [
                {
                    "number": 10,
                    "title": "Parent issue",
                    "state": "open"
                },
                {
                    "number": 11,
                    "title": "Sub-issue with parent object",
                    "state": "open",
                    "parent": { "number": 10, "title": "Parent issue" }
                },
                {
                    "number": 12,
                    "title": "Sub-issue with parent_issue_url only",
                    "state": "open",
                    "parent_issue_url": "https://api.github.com/repos/acme/app/issues/10"
                },
                {
                    "number": 13,
                    "title": "Sub-issue with web parent_issue_url and invalid parent number",
                    "state": "open",
                    "parent": { "number": 0 },
                    "parent_issue_url": "https://github.com/acme/app/issues/42"
                }
            ]
        });

        let parsed = parse_github_issue_list(&payload, "acme/app");
        assert_eq!(parsed.len(), 4);

        assert_eq!(parsed[0].parent_number, None);
        assert_eq!(parsed[0].parent_key, None);

        assert_eq!(parsed[1].parent_number, Some(10));
        assert_eq!(parsed[1].parent_key.as_deref(), Some("#10"));

        assert_eq!(parsed[2].parent_number, Some(10));
        assert_eq!(parsed[2].parent_key.as_deref(), Some("#10"));

        assert_eq!(parsed[3].parent_number, Some(42));
        assert_eq!(parsed[3].parent_key.as_deref(), Some("#42"));

        // Existing serialized payload without parent_key / parent_number deserializes with defaults
        let legacy_json = r##"{
            "key": "#99",
            "number": 99,
            "repo": "acme/app",
            "summary": "Legacy issue",
            "status": "open",
            "priority": null,
            "issue_type": null,
            "assignee": null,
            "labels": [],
            "updated": null,
            "url": null
        }"##;
        let deserialized: GithubIssueSummary = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(deserialized.number, 99);
        assert_eq!(deserialized.parent_key, None);
        assert_eq!(deserialized.parent_number, None);
    }

    #[test]
    fn parses_issue_read_parent_fields_with_has_parent_true_and_false() {
        let parent_payload = json!({
            "number": 187,
            "title": "Parent issue",
            "state": "OPEN",
            "has_parent": false,
            "has_children": true,
            "sub_issues_summary": {
                "total": 2,
                "completed": 0,
                "percent_completed": 0
            },
            "html_url": "https://github.com/kaz231/klingkrunk/issues/187"
        });
        let parent_detail =
            parse_github_issue_detail(&parent_payload, "kaz231/klingkrunk", 187).unwrap();
        assert_eq!(parent_detail.parent_number, None);
        assert_eq!(parent_detail.parent_key, None);

        let subtask_payload = json!({
            "number": 188,
            "title": "Sub-task issue",
            "state": "OPEN",
            "has_parent": true,
            "has_children": false,
            "parent": {
                "number": 187,
                "title": "Parent issue",
                "state": "OPEN",
                "url": "https://github.com/kaz231/klingkrunk/issues/187",
                "repository": "kaz231/klingkrunk"
            },
            "html_url": "https://github.com/kaz231/klingkrunk/issues/188"
        });
        let subtask_detail =
            parse_github_issue_detail(&subtask_payload, "kaz231/klingkrunk", 188).unwrap();
        assert_eq!(subtask_detail.parent_number, Some(187));
        assert_eq!(subtask_detail.parent_key.as_deref(), Some("#187"));

        let has_parent_without_parent = json!({
            "number": 189,
            "title": "Missing parent object",
            "state": "OPEN",
            "has_parent": true
        });
        assert_eq!(
            parse_github_parent_link(&has_parent_without_parent),
            (None, None)
        );

        let has_parent_false_ignores_parent = json!({
            "number": 190,
            "title": "Explicitly no parent",
            "state": "OPEN",
            "has_parent": false,
            "parent": { "number": 187 }
        });
        assert_eq!(
            parse_github_parent_link(&has_parent_false_ignores_parent),
            (None, None)
        );

        let wrapped_subtask = json!({
            "issue": {
                "number": 188,
                "has_parent": true,
                "parent": { "number": 187 }
            }
        });
        assert_eq!(
            parse_github_issue_read_parent_link(&wrapped_subtask).unwrap(),
            (Some(187), Some("#187".to_string()))
        );

        let unexpected_payload = json!(["not", "an", "object"]);
        assert!(parse_github_issue_read_parent_link(&unexpected_payload).is_err());
    }

    #[test]
    fn parses_github_issue_detail_and_comments() {
        let detail_payload = json!({
            "number": 17,
            "title": "Add GitHub Issues support",
            "state": "open",
            "body": "Detailed markdown body",
            "user": { "login": "kamil" },
            "assignees": [{ "login": "alice" }, { "login": "bob" }],
            "labels": ["enhancement"],
            "created_at": "2026-11-20T08:00:00Z",
            "updated_at": "2026-11-23T09:00:00Z",
            "html_url": "https://github.com/acme/app/issues/17"
        });

        let detail = parse_github_issue_detail(&detail_payload, "acme/app", 17).unwrap();
        assert_eq!(detail.key, "#17");
        assert_eq!(detail.reporter.as_deref(), Some("kamil"));
        assert_eq!(detail.assignee.as_deref(), Some("alice, bob"));
        assert_eq!(detail.description, "Detailed markdown body");

        let comments_payload = json!([
            {
                "user": { "login": "alice" },
                "created_at": "2026-11-21T12:00:00Z",
                "body": "Looks good!"
            },
            {
                "user": { "login": "bob" },
                "body": "   "
            }
        ]);
        let comments = parse_github_comments(&comments_payload);
        assert_eq!(comments.len(), 1);
        assert_eq!(comments[0].author.as_deref(), Some("alice"));
        assert_eq!(comments[0].body, "Looks good!");
    }

    #[test]
    fn session_tools_header_includes_internal_issue_tools() {
        let header = allowed_tools_header();
        let tools: Vec<&str> = header.split(',').collect();
        for tool in [
            "list_issues",
            "search_issues",
            "issue_read",
            TOOL_ISSUE_WRITE,
            TOOL_CREATE_ISSUE,
            TOOL_UPDATE_ISSUE_STATUS,
        ] {
            assert!(tools.contains(&tool), "missing internal tool {tool}");
            assert!(!is_allowed_tool(tool));
        }
    }

    #[test]
    fn canonical_check_and_review_aggregation_preserves_mcp_and_poller_policies() {
        assert_eq!(
            classify_check_run(None, Some("success"), CheckRunPolicy::MCP_DETAILS),
            CheckOutcome::Passed
        );
        assert_eq!(
            classify_check_run(None, Some("success"), CheckRunPolicy::POLLER_SUMMARY),
            CheckOutcome::Running
        );
        assert_eq!(
            classify_check_run(
                Some("completed"),
                Some("stale"),
                CheckRunPolicy::MCP_DETAILS
            ),
            CheckOutcome::Failed
        );
        assert_eq!(
            classify_check_run(
                Some("completed"),
                Some("stale"),
                CheckRunPolicy::POLLER_SUMMARY
            ),
            CheckOutcome::Neutral
        );
        assert_eq!(
            classify_commit_status("pending").as_pr_check_status(),
            "running"
        );
        assert_eq!(
            aggregate_check_outcomes([CheckOutcome::Neutral, CheckOutcome::Passed]).as_poller_str(),
            "success"
        );
        assert_eq!(
            aggregate_check_outcomes([CheckOutcome::Neutral, CheckOutcome::Running]).as_mcp_str(),
            "running"
        );

        let requested = vec!["alice".to_string()];
        let review_agg =
            aggregate_review_states([("alice", "APPROVED"), ("alice", "DISMISSED")], &requested);
        assert_eq!(review_agg.status, "review_required");
        assert_eq!(review_agg.approvals_count, 0);
        assert_eq!(review_agg.changes_requested_count, 0);
    }

    #[test]
    fn list_github_accounts_from_conn_aggregates_project_counts() {
        let dir = crate::test_support::tempdir().unwrap();
        let p1_dir = dir.path().join("p1");
        let p2_dir = dir.path().join("p2");
        std::fs::create_dir_all(&p1_dir).unwrap();
        std::fs::create_dir_all(&p2_dir).unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let p1 = crate::db::add_project(&conn, p1_dir.to_str().unwrap()).unwrap();
        let p2 = crate::db::add_project(&conn, p2_dir.to_str().unwrap()).unwrap();

        let make_conn_rec = |id: &str, provider: &str, login: Option<&str>| ConnectorRecord {
            id: id.to_string(),
            provider: provider.to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            client_id: None,
            client_secret: None,
            access_token: Some("gho_tok".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo".to_string()),
            account_name: login.map(ToString::to_string),
            account_email: None,
            account_id: Some(id.to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };

        upsert_connector(
            &conn,
            &make_conn_rec("github:1", PROVIDER_ID, Some("alice")),
        )
        .unwrap();
        upsert_connector(&conn, &make_conn_rec("github:2", PROVIDER_ID, Some("bob"))).unwrap();
        upsert_connector(&conn, &make_conn_rec("slack:1", "slack", Some("ws"))).unwrap();

        set_project_github_connector(&conn, p1.id, Some("github:1")).unwrap();
        set_project_github_connector(&conn, p2.id, Some("github:1")).unwrap();

        let accounts = list_github_accounts_from_conn(&conn).unwrap();
        assert_eq!(accounts.len(), 2);
        let a1 = accounts.iter().find(|a| a.id == "github:1").unwrap();
        let a2 = accounts.iter().find(|a| a.id == "github:2").unwrap();
        assert_eq!(a1.assigned_project_count, 2);
        assert_eq!(a1.account_name.as_deref(), Some("alice"));
        assert_eq!(a2.assigned_project_count, 0);
        assert_eq!(a2.account_name.as_deref(), Some("bob"));
    }

    #[test]
    fn test_parse_created_github_issue() {
        let payload = json!({
            "number": 128,
            "title": "Add dark mode toggle",
            "html_url": "https://github.com/acme/web/issues/128"
        });
        let created = parse_created_github_issue(&payload, "acme", "web", "Fallback").unwrap();
        assert_eq!(created.number, 128);
        assert_eq!(created.key, "#128");
        assert_eq!(created.repo, "acme/web");
        assert_eq!(created.title, "Add dark mode toggle");
        assert_eq!(
            created.url.as_deref(),
            Some("https://github.com/acme/web/issues/128")
        );

        let string_payload = json!(r#"{"number": 99}"#);
        let created2 =
            parse_created_github_issue(&string_payload, "acme", "web", "Fallback").unwrap();
        assert_eq!(created2.number, 99);
        assert_eq!(created2.title, "Fallback");
        assert_eq!(
            created2.url.as_deref(),
            Some("https://github.com/acme/web/issues/99")
        );

        // GitHub MCP `issue_write` returns MinimalResponse `{ id, url }` without `number`.
        let minimal_payload = json!({
            "id": "2841928374",
            "url": "https://github.com/acme/web/issues/42"
        });
        let created_minimal =
            parse_created_github_issue(&minimal_payload, "acme", "web", "Minimal Title").unwrap();
        assert_eq!(created_minimal.number, 42);
        assert_eq!(created_minimal.key, "#42");
        assert_eq!(created_minimal.repo, "acme/web");
        assert_eq!(created_minimal.title, "Minimal Title");
        assert_eq!(
            created_minimal.url.as_deref(),
            Some("https://github.com/acme/web/issues/42")
        );

        let minimal_string = json!(
            r#"{"id": "2841928374", "url": "https://ghe.example.com/acme/web/issues/7/?foo=1"}"#
        );
        let created_ghe =
            parse_created_github_issue(&minimal_string, "acme", "web", "GHE Title").unwrap();
        assert_eq!(created_ghe.number, 7);
        assert_eq!(created_ghe.key, "#7");
        assert_eq!(
            created_ghe.url.as_deref(),
            Some("https://ghe.example.com/acme/web/issues/7/?foo=1")
        );

        let api_url_payload = json!({
            "url": "https://api.github.com/repos/acme/web/issues/77"
        });
        let created_api =
            parse_created_github_issue(&api_url_payload, "acme", "web", "API Title").unwrap();
        assert_eq!(created_api.number, 77);
        assert_eq!(created_api.key, "#77");

        assert!(
            parse_created_github_issue(
                &json!({"url": "missing-number"}),
                "acme",
                "web",
                "Fallback"
            )
            .is_err()
        );
        assert!(
            parse_created_github_issue(
                &json!({"url": "https://github.com/acme/web/pull/42"}),
                "acme",
                "web",
                "Fallback"
            )
            .is_err()
        );
        assert!(
            parse_created_github_issue(&json!({"number": 0}), "acme", "web", "Fallback").is_err()
        );
    }

    #[test]
    fn parses_github_mcp_review_threads_comments() {
        let payload = json!({
            "review_threads": [
                {
                    "id": "PRRT_1",
                    "is_resolved": false,
                    "is_outdated": false,
                    "is_collapsed": false,
                    "comments": [
                        {
                            "body": "Consider retrying on 429.",
                            "path": "shopify/client.go",
                            "line": 70,
                            "original_line": 70,
                            "author": "Copilot",
                            "created_at": "2026-12-01T23:21:23Z",
                            "html_url": "https://github.com/livechat/api/pull/7694#discussion_r1"
                        },
                        {
                            "body": "   ",
                            "path": "shopify/client.go",
                            "line": 70,
                            "author": "alice"
                        }
                    ],
                    "total_count": 2
                },
                {
                    "id": "PRRT_2",
                    "is_resolved": false,
                    "is_outdated": true,
                    "is_collapsed": false,
                    "comments": [
                        {
                            "body": "Please rename this helper.",
                            "path": "shopify/client.go",
                            "original_line": 408,
                            "author": "kaz231",
                            "created_at": "2026-12-01T23:22:44Z",
                            "html_url": "https://github.com/livechat/api/pull/7694#discussion_r2"
                        },
                        {
                            "body": "Anonymous note.",
                            "path": "shopify/client.go"
                        }
                    ],
                    "total_count": 2
                }
            ],
            "totalCount": 2,
            "pageInfo": {
                "hasNextPage": false,
                "hasPreviousPage": false
            }
        });

        let parsed = parse_mcp_review_comments(&payload).unwrap();
        assert_eq!(parsed.resolved_comments_count, Some(0));
        assert_eq!(parsed.review_threads_count, Some(2));
        let comments = parsed.comments;
        assert_eq!(comments.len(), 3);

        assert_eq!(comments[0].author, "Copilot");
        assert_eq!(comments[0].body, "Consider retrying on 429.");
        assert_eq!(comments[0].path.as_deref(), Some("shopify/client.go"));
        assert_eq!(comments[0].line, Some(70));
        assert_eq!(comments[0].kind, "review");
        assert_eq!(comments[0].is_resolved, Some(false));
        assert_eq!(
            comments[0].html_url.as_deref(),
            Some("https://github.com/livechat/api/pull/7694#discussion_r1")
        );

        assert_eq!(comments[1].author, "kaz231");
        assert_eq!(comments[1].line, Some(408));
        assert_eq!(comments[1].is_resolved, Some(false));

        assert_eq!(comments[2].author, "unknown");
        assert_eq!(comments[2].line, None);
        assert_eq!(comments[2].is_resolved, Some(false));

        let empty = parse_mcp_review_comments(&json!({ "review_threads": [] })).unwrap();
        assert!(empty.comments.is_empty());
        assert_eq!(empty.resolved_comments_count, Some(0));
        assert_eq!(empty.review_threads_count, Some(0));

        assert!(parse_mcp_review_comments(&json!({ "comments": [] })).is_err());
        assert!(parse_mcp_review_comments(&json!([])).is_err());
    }

    #[test]
    fn parses_resolved_review_threads_counts_and_missing_metadata() {
        let mixed = json!({
            "review_threads": [
                {
                    "id": "PRRT_1",
                    "is_resolved": true,
                    "comments": [
                        { "id": 101, "body": "Fix typo", "author": "alice", "path": "a.rs", "line": 10 },
                        { "id": 102, "body": "Done", "author": "bob", "path": "a.rs", "line": 10 }
                    ]
                },
                {
                    "id": "PRRT_2",
                    "isResolved": false,
                    "comments": [
                        { "id": 103, "body": "Add test", "author": "alice", "path": "b.rs", "line": 20 }
                    ]
                },
                {
                    "id": "PRRT_3",
                    "is_resolved": true,
                    "comments": [
                        { "id": 104, "body": "Nit resolved", "author": "carol", "path": "c.rs", "line": 5 }
                    ]
                }
            ]
        });

        let parsed = parse_mcp_review_comments(&mixed).unwrap();
        // 2 of 3 review threads resolved (even though 4 total comments exist across threads)
        assert_eq!(parsed.resolved_comments_count, Some(2));
        assert_eq!(parsed.review_threads_count, Some(3));
        assert_eq!(parsed.comments.len(), 4);
        assert_eq!(parsed.comments[0].is_resolved, Some(true));
        assert_eq!(parsed.comments[1].is_resolved, Some(true));
        assert_eq!(parsed.comments[2].is_resolved, Some(false));
        assert_eq!(parsed.comments[3].is_resolved, Some(true));

        let all_resolved = json!({
            "review_threads": [
                {
                    "id": "PRRT_1",
                    "is_resolved": true,
                    "comments": [{ "body": "Fixed", "author": "bob" }]
                },
                {
                    "id": "PRRT_2",
                    "is_resolved": true,
                    "comments": [{ "body": "LGTM", "author": "alice" }]
                }
            ]
        });
        let parsed_all = parse_mcp_review_comments(&all_resolved).unwrap();
        assert_eq!(parsed_all.resolved_comments_count, Some(2));
        assert_eq!(parsed_all.review_threads_count, Some(2));
        assert!(
            parsed_all
                .comments
                .iter()
                .all(|c| c.is_resolved == Some(true))
        );

        // Missing is_resolved metadata degrades gracefully to None counts
        let missing_meta = json!({
            "review_threads": [
                {
                    "id": "PRRT_1",
                    "comments": [{ "body": "Legacy thread", "author": "alice" }]
                }
            ]
        });
        let parsed_missing = parse_mcp_review_comments(&missing_meta).unwrap();
        assert_eq!(parsed_missing.resolved_comments_count, None);
        assert_eq!(parsed_missing.review_threads_count, None);
        assert_eq!(parsed_missing.comments.len(), 1);
        assert_eq!(parsed_missing.comments[0].is_resolved, None);

        // REST fallback parser leaves is_resolved as None
        let rest_payload = json!([
            {
                "id": 500,
                "user": { "login": "alice" },
                "body": "REST comment",
                "path": "src/main.rs",
                "line": 12
            }
        ]);
        let rest_comments = parse_comments_from_value(&rest_payload, "review");
        assert_eq!(rest_comments.len(), 1);
        assert_eq!(rest_comments[0].is_resolved, None);
    }

    struct RecordingGithubSink {
        events: Mutex<Vec<GithubCredentialsExpiredPayload>>,
    }

    impl RecordingGithubSink {
        fn new() -> Self {
            Self {
                events: Mutex::new(Vec::new()),
            }
        }

        fn take(&self) -> Vec<GithubCredentialsExpiredPayload> {
            std::mem::take(&mut *self.events.lock().unwrap())
        }
    }

    impl GithubEventSink for RecordingGithubSink {
        fn emit_credentials_expired(&self, payload: &GithubCredentialsExpiredPayload) {
            self.events.lock().unwrap().push(payload.clone());
        }
    }

    #[test]
    fn detects_expired_or_invalid_github_credentials_errors() {
        assert!(is_github_credentials_expired_error(
            "GitHub MCP initialize HTTP 401 Unauthorized: Bad credentials"
        ));
        assert!(is_github_credentials_expired_error(
            "GitHub MCP tools/call HTTP 401 Unauthorized: token expired"
        ));
        assert!(is_github_credentials_expired_error(
            "GitHub MCP error (-32001): Unauthorized"
        ));
        assert!(is_github_credentials_expired_error(
            "GitHub API returned HTTP 401"
        ));
        assert!(is_github_credentials_expired_error(
            "The refresh token passed is incorrect or expired.. Please reconnect the GitHub account."
        ));
        assert!(is_github_credentials_expired_error(
            "bad_refresh_token. Please reconnect the GitHub account."
        ));
        assert!(is_github_credentials_expired_error(
            "GitHub account has no access token. Please reconnect."
        ));
        assert!(is_github_credentials_expired_error(
            "GitHub token refresh returned HTTP 403 Forbidden: Bad credentials"
        ));

        // Non-credential / transient errors must not trigger reconnect flow
        assert!(!is_github_credentials_expired_error(
            "GitHub MCP create_pull_request HTTP 404 Not Found: Not Found"
        ));
        assert!(!is_github_credentials_expired_error(
            "GitHub MCP tools/call HTTP 403 Forbidden: API rate limit exceeded"
        ));
        assert!(!is_github_credentials_expired_error(
            "GitHub MCP initialize HTTP 502 Bad Gateway"
        ));
        assert!(!is_github_credentials_expired_error(
            "Failed refreshing github token: connection refused"
        ));
        assert!(!is_github_credentials_expired_error(
            "Project 'demo' has no GitHub account assigned. Assign one in Projects."
        ));
    }

    #[test]
    fn refresh_github_token_emits_when_access_token_missing_or_expired_without_refresh() {
        let dir = crate::test_support::tempdir().unwrap();
        let repo_dir = dir.path().join("repo");
        std::fs::create_dir_all(&repo_dir).unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let project = crate::db::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();

        let missing_tok = ConnectorRecord {
            id: "github:missing".to_string(),
            provider: PROVIDER_ID.to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: None,
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo".to_string()),
            account_name: Some("@octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &missing_tok).unwrap();

        let expired_no_rt = ConnectorRecord {
            id: "github:expired".to_string(),
            access_token: Some("ghu_old".to_string()),
            token_expires_at: Some(1),
            account_name: Some("@hubot".to_string()),
            ..missing_tok.clone()
        };
        upsert_connector(&conn, &expired_no_rt).unwrap();
        set_project_github_connector(&conn, project.id, Some(&expired_no_rt.id)).unwrap();

        let conn_mutex = Mutex::new(conn);
        let http = reqwest::Client::new();
        let sink = RecordingGithubSink::new();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let err1 = rt
            .block_on(refresh_github_token_if_needed_with_sink(
                &http,
                &conn_mutex,
                missing_tok,
                &GithubEndpoints::default(),
                Some(&sink),
            ))
            .unwrap_err();
        assert!(err1.contains("no access token"));

        let err2 = rt
            .block_on(get_project_github_token_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                &GithubEndpoints::default(),
                Some(&sink),
            ))
            .unwrap_err();
        assert!(err2.contains("expired"));

        let events = sink.take();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0].connector_id.as_deref(), Some("github:missing"));
        assert_eq!(events[0].account_name.as_deref(), Some("@octocat"));
        assert_eq!(events[1].connector_id.as_deref(), Some("github:expired"));
        assert_eq!(events[1].account_name.as_deref(), Some("@hubot"));

        let guard = conn_mutex.lock().unwrap();
        let saved1 = get_connector(&guard, "github:missing").unwrap().unwrap();
        let saved2 = get_connector(&guard, "github:expired").unwrap().unwrap();
        assert_eq!(saved1.status, "error");
        assert_eq!(saved2.status, "error");
        assert!(saved2.last_error.as_deref().unwrap().contains("expired"));
    }

    #[test]
    fn test_resolve_github_issue_target_and_update_issue() {
        use crate::db::{add_project, init_schema, set_project_issue_source};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{Arc, Mutex as StdMutex};

        assert_eq!(
            resolve_github_issue_target(
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                None,
            )
            .unwrap(),
            ("acme".to_string(), "web".to_string(), 43)
        );
        assert!(resolve_github_issue_target("invalid", None, None).is_err());

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        set_project_issue_source(&conn, project.id, "github").unwrap();
        let conn_rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: "github".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &conn_rec).unwrap();
        set_project_github_connector(&conn, project.id, Some(&conn_rec.id)).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let mcp_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let rest_calls: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let advertised_tools: Arc<StdMutex<Vec<&'static str>>> = Arc::new(StdMutex::new(vec![
            TOOL_UPDATE_ISSUE_STATUS,
            TOOL_ISSUE_WRITE,
        ]));
        let mcp_status_error: Arc<StdMutex<Option<Value>>> = Arc::new(StdMutex::new(None));
        let rest_response_status: Arc<StdMutex<reqwest::StatusCode>> =
            Arc::new(StdMutex::new(reqwest::StatusCode::OK));

        let mcp_calls_ref = mcp_calls.clone();
        let rest_calls_ref = rest_calls.clone();
        let advertised_tools_ref = advertised_tools.clone();
        let mcp_status_error_ref = mcp_status_error.clone();
        let rest_response_status_ref = rest_response_status.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let mcp_calls_ref = mcp_calls_ref.clone();
            let rest_calls_ref = rest_calls_ref.clone();
            let advertised_tools_ref = advertised_tools_ref.clone();
            let mcp_status_error_ref = mcp_status_error_ref.clone();
            let rest_response_status_ref = rest_response_status_ref.clone();
            Box::pin(async move {
                if *req.method() == reqwest::Method::PATCH {
                    let body_val: Value = req
                        .body()
                        .and_then(|b| b.as_bytes())
                        .and_then(|bytes| serde_json::from_slice(bytes).ok())
                        .unwrap_or(Value::Null);
                    rest_calls_ref.lock().unwrap().push((
                        req.method().as_str().to_string(),
                        req.url().to_string(),
                        body_val,
                    ));
                    let status = *rest_response_status_ref.lock().unwrap();
                    let body = if status.is_success() {
                        json!({ "number": 43, "status": "In progress" })
                    } else {
                        json!({ "message": "REST update failed" })
                    };
                    return Ok(HttpResponseData {
                        status,
                        headers: Default::default(),
                        body: body.to_string().into_bytes(),
                    });
                }
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => {
                        let tools: Vec<Value> = advertised_tools_ref
                            .lock()
                            .unwrap()
                            .iter()
                            .map(|name| json!({ "name": name }))
                            .collect();
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "tools": tools }
                        })
                    }
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        mcp_calls_ref.lock().unwrap().push((tool.clone(), args));
                        if tool == TOOL_UPDATE_ISSUE_STATUS
                            && let Some(err_val) = mcp_status_error_ref.lock().unwrap().clone()
                        {
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "error": err_val
                            })
                        } else {
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{ "type": "text", "text": "{\"id\":1,\"url\":\"https://github.com/acme/web/issues/43\"}" }]
                                }
                            })
                        }
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. MCP priority: update_issue_status first, plus issue_write when assign_to_me = true
        let outcome = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "in review",
                true,
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(outcome.provider, "github");
        assert_eq!(outcome.status, "In review");
        assert_eq!(outcome.assigned_user.as_deref(), Some("octocat"));
        {
            let mut recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            assert_eq!(
                recorded[0].1,
                json!({
                    "owner": "acme",
                    "repo": "web",
                    "issue_number": 43,
                    "status": "In review",
                })
            );
            assert_eq!(recorded[1].0, TOOL_ISSUE_WRITE);
            assert_eq!(recorded[1].1["method"], "update");
            assert_eq!(recorded[1].1["assignees"], json!(["octocat"]));
            recorded.clear();
        }
        assert!(rest_calls.lock().unwrap().is_empty());

        // 2. assign_to_me = false calls only update_issue_status across all five statuses
        for (input_status, expected_status) in [
            (" BACKLOG ", "Backlog"),
            ("todo", "Todo"),
            ("In Progress", "In progress"),
            ("IN REVIEW", "In review"),
            ("done", "Done"),
        ] {
            let status_outcome = rt
                .block_on(update_github_issue_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "#43",
                    Some("https://github.com/acme/web/issues/43"),
                    input_status,
                    false,
                    &endpoints,
                    None,
                ))
                .unwrap();
            assert_eq!(status_outcome.status, expected_status);
            let mut recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            assert_eq!(recorded[0].1["status"], expected_status);
            recorded.clear();
            assert!(rest_calls.lock().unwrap().is_empty());
        }

        // 3. Fallback to REST PATCH when tools/list omits update_issue_status (preserving assign_to_me)
        *advertised_tools.lock().unwrap() = vec![TOOL_ISSUE_WRITE];
        let rest_outcome = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "in progress",
                true,
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(rest_outcome.status, "In progress");
        assert_eq!(rest_outcome.assigned_user.as_deref(), Some("octocat"));
        assert!(mcp_calls.lock().unwrap().is_empty());
        {
            let mut recorded_rest = rest_calls.lock().unwrap();
            assert_eq!(recorded_rest.len(), 1);
            assert_eq!(recorded_rest[0].0, "PATCH");
            assert!(recorded_rest[0].1.ends_with("/repos/acme/web/issues/43"));
            assert_eq!(
                recorded_rest[0].2,
                json!({
                    "status": "In progress",
                    "assignees": ["octocat"],
                })
            );
            recorded_rest.clear();
        }

        // 4. Fallback to REST PATCH when update_issue_status call returns unknown/missing tool (-32601)
        *advertised_tools.lock().unwrap() = vec![TOOL_UPDATE_ISSUE_STATUS, TOOL_ISSUE_WRITE];
        *mcp_status_error.lock().unwrap() = Some(json!({
            "code": -32601,
            "message": "Tool update_issue_status not found"
        }));
        let fallback_outcome = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "Done",
                false,
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(fallback_outcome.status, "Done");
        {
            let mut recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            recorded.clear();
        }
        {
            let mut recorded_rest = rest_calls.lock().unwrap();
            assert_eq!(recorded_rest.len(), 1);
            assert_eq!(recorded_rest[0].2, json!({ "status": "Done" }));
            recorded_rest.clear();
        }

        // 5. Non-missing MCP errors do NOT fall back to REST
        *mcp_status_error.lock().unwrap() = Some(json!({
            "code": -32602,
            "message": "422 Validation Failed: invalid status transition"
        }));
        let mcp_err = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "Todo",
                false,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(mcp_err.contains("422 Validation Failed"));
        mcp_calls.lock().unwrap().clear();
        assert!(rest_calls.lock().unwrap().is_empty());

        // 6. REST fallback errors propagate clearly and 401 marks connector expired
        *mcp_status_error.lock().unwrap() = None;
        *advertised_tools.lock().unwrap() = vec![TOOL_ISSUE_WRITE];
        *rest_response_status.lock().unwrap() = reqwest::StatusCode::INTERNAL_SERVER_ERROR;
        let rest_err = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "Backlog",
                false,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(rest_err.contains("GitHub API update issue failed"));
        assert!(rest_err.contains("500"));
        rest_calls.lock().unwrap().clear();

        *rest_response_status.lock().unwrap() = reqwest::StatusCode::UNAUTHORIZED;
        let unauth_err = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "Backlog",
                false,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(unauth_err.contains("401"));
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:1").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }
        rest_calls.lock().unwrap().clear();

        // 7. Invalid or removed GitHub statuses fail before any MCP or REST call
        for invalid in [
            "open",
            "closed",
            "reopened",
            "completed",
            "not_planned",
            "duplicate",
            "Unknown",
        ] {
            let err = rt
                .block_on(update_github_issue_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "#43",
                    Some("https://github.com/acme/web/issues/43"),
                    invalid,
                    false,
                    &endpoints,
                    None,
                ))
                .unwrap_err();
            assert!(err.contains("GitHub issue status must be one of"));
            assert!(err.contains("'Backlog'"));
            assert!(err.contains("'Done'"));
        }
        assert!(mcp_calls.lock().unwrap().is_empty());
        assert!(rest_calls.lock().unwrap().is_empty());
    }

    #[test]
    fn test_extract_github_login_from_account_name() {
        assert_eq!(
            extract_github_login_from_account_name(Some("The Octocat (@octocat)")),
            Some("octocat".to_string())
        );
        assert_eq!(
            extract_github_login_from_account_name(Some("Ada (Admin) (@ada-lovelace)")),
            Some("ada-lovelace".to_string())
        );
        assert_eq!(
            extract_github_login_from_account_name(Some("@octocat")),
            Some("octocat".to_string())
        );
        assert_eq!(
            extract_github_login_from_account_name(Some("  octocat  ")),
            Some("octocat".to_string())
        );
        assert_eq!(extract_github_login_from_account_name(None), None);
        assert_eq!(extract_github_login_from_account_name(Some("")), None);
        assert_eq!(extract_github_login_from_account_name(Some("   ")), None);
        assert_eq!(extract_github_login_from_account_name(Some("@")), None);
        assert_eq!(
            extract_github_login_from_account_name(Some("Name (@)")),
            None
        );
        assert_eq!(
            extract_github_login_from_account_name(Some("Name (team)")),
            None
        );
        assert_eq!(
            extract_github_login_from_account_name(Some("The Octocat")),
            None
        );
        assert_eq!(
            extract_github_login_from_account_name(Some("@@octocat")),
            None
        );
    }

    #[test]
    fn test_update_github_issue_assignee_login_resolution() {
        use crate::db::{add_project, init_schema, set_project_issue_source};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        set_project_issue_source(&conn, project.id, crate::issue_update::ISSUE_SOURCE_GITHUB)
            .unwrap();
        let conn_mutex = StdMutex::new(conn);

        let tool_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let user_response: Arc<StdMutex<Option<Value>>> = Arc::new(StdMutex::new(None));
        let user_hits: Arc<StdMutex<usize>> = Arc::new(StdMutex::new(0));

        let tool_calls_ref = tool_calls.clone();
        let user_response_ref = user_response.clone();
        let user_hits_ref = user_hits.clone();
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tool_calls_ref = tool_calls_ref.clone();
            let user_response_ref = user_response_ref.clone();
            let user_hits_ref = user_hits_ref.clone();
            Box::pin(async move {
                let path = req.url().path().to_string();
                if *req.method() == reqwest::Method::GET && path == "/user" {
                    *user_hits_ref.lock().unwrap() += 1;
                    let body = user_response_ref
                        .lock()
                        .unwrap()
                        .clone()
                        .unwrap_or_else(|| json!({ "id": 999999, "login": "" }));
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: body.to_string().into_bytes(),
                    });
                }
                if *req.method() == reqwest::Method::GET && path == "/user/emails" {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: b"[]".to_vec(),
                    });
                }
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        tool_calls_ref.lock().unwrap().push((tool, args));
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{ "type": "text", "text": "{\"id\":1,\"url\":\"https://github.com/acme/web/issues/43\"}" }]
                            }
                        })
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let set_account_name = |account_name: Option<&str>| {
            let conn = conn_mutex.lock().unwrap();
            let rec = ConnectorRecord {
                id: "github:1".to_string(),
                provider: PROVIDER_ID.to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: account_name.map(ToString::to_string),
                account_email: None,
                account_id: Some("1".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("ghu_valid".to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&conn, &rec).unwrap();
            set_project_github_connector(&conn, project.id, Some(&rec.id)).unwrap();
        };

        // Stored account_name formats should resolve bare login without hitting /user
        for (stored, expected_login) in [
            (Some("The Octocat (@octocat)"), "octocat"),
            (Some("@hubot"), "hubot"),
            (Some("monalisa"), "monalisa"),
        ] {
            set_account_name(stored);
            let outcome = rt
                .block_on(update_github_issue_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "#43",
                    Some("https://github.com/acme/web/issues/43"),
                    "In progress",
                    true,
                    &endpoints,
                    None,
                ))
                .unwrap();
            assert_eq!(outcome.assigned_user.as_deref(), Some(expected_login));
            let mut recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            assert_eq!(recorded[0].1["status"], "In progress");
            assert_eq!(recorded[1].0, TOOL_ISSUE_WRITE);
            assert_eq!(recorded[1].1["assignees"], json!([expected_login]));
            recorded.clear();
            assert_eq!(*user_hits.lock().unwrap(), 0);
        }

        // Empty account_name falls back to /user and uses login (not numeric user.id)
        *user_response.lock().unwrap() = Some(json!({
            "id": 999999,
            "login": "fallback-octocat",
            "name": "Fallback User"
        }));
        for empty_name in [Some(""), None] {
            set_account_name(empty_name);
            *user_hits.lock().unwrap() = 0;
            let outcome = rt
                .block_on(update_github_issue_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "#43",
                    Some("https://github.com/acme/web/issues/43"),
                    "In progress",
                    true,
                    &endpoints,
                    None,
                ))
                .unwrap();
            assert_eq!(outcome.assigned_user.as_deref(), Some("fallback-octocat"));
            assert_eq!(*user_hits.lock().unwrap(), 1);
            let mut recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            assert_eq!(recorded[1].0, TOOL_ISSUE_WRITE);
            assert_eq!(recorded[1].1["assignees"], json!(["fallback-octocat"]));
            recorded.clear();
        }

        // Unresolvable / empty login returns an explicit error before calling update_issue_status
        *user_response.lock().unwrap() = Some(json!({
            "id": 999999,
            "login": "   ",
            "name": "Blank Login"
        }));
        set_account_name(Some("Name (@)"));
        let err = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "In progress",
                true,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(err.contains("valid non-empty login username"));
        assert!(tool_calls.lock().unwrap().is_empty());
    }

    #[test]
    fn fetch_and_update_pull_request_body_via_rest_and_error_paths() {
        use crate::db::{add_project, init_schema};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-pr-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let http = reqwest::Client::new();

        // Missing connector assigned to project -> clear error
        let missing_conn_err = rt
            .block_on(fetch_pull_request_metadata(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
            ))
            .unwrap_err();
        assert!(missing_conn_err.contains("no GitHub account assigned"));

        // Assign connected GitHub account
        {
            let guard = conn_mutex.lock().unwrap();
            let conn_rec = ConnectorRecord {
                id: "github:99".to_string(),
                provider: "github".to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: Some("octocat".to_string()),
                account_email: None,
                account_id: Some("99".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("ghu_pr_token".to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&guard, &conn_rec).unwrap();
            set_project_github_connector(&guard, project.id, Some(&conn_rec.id)).unwrap();
        }

        let requests: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let next_status: Arc<StdMutex<reqwest::StatusCode>> =
            Arc::new(StdMutex::new(reqwest::StatusCode::OK));
        let requests_ref = requests.clone();
        let status_ref = next_status.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let requests_ref = requests_ref.clone();
            let status_ref = status_ref.clone();
            Box::pin(async move {
                let method = req.method().as_str().to_string();
                let url = req.url().to_string();
                let body_val: Value = req
                    .body()
                    .and_then(|b| b.as_bytes())
                    .and_then(|bytes| serde_json::from_slice(bytes).ok())
                    .unwrap_or(Value::Null);
                requests_ref.lock().unwrap().push((method, url, body_val));
                let status = *status_ref.lock().unwrap();
                if !status.is_success() {
                    return Ok(HttpResponseData {
                        status,
                        headers: Default::default(),
                        body: json!({ "message": "Boom" }).to_string().into_bytes(),
                    });
                }
                let payload = json!({
                    "html_url": "https://github.com/acme/web/pull/12",
                    "title": "feat: login",
                    "body": "## Old Summary",
                    "state": "open",
                    "base": { "ref": "main" },
                    "head": { "ref": "feat/login" }
                });
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: payload.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));

        let meta = rt
            .block_on(fetch_pull_request_metadata_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(meta.html_url, "https://github.com/acme/web/pull/12");
        assert_eq!(meta.body, "## Old Summary");
        assert_eq!(meta.base_ref, "main");
        assert_eq!(meta.head_ref, "feat/login");

        let updated_url = rt
            .block_on(update_pull_request_body_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
                "## Updated Summary\n- Added tests",
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(updated_url, "https://github.com/acme/web/pull/12");

        {
            let recorded = requests.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0].0, "GET");
            assert!(recorded[0].1.ends_with("/repos/acme/web/pulls/12"));
            assert_eq!(recorded[1].0, "PATCH");
            assert!(recorded[1].1.ends_with("/repos/acme/web/pulls/12"));
            assert_eq!(
                recorded[1].2,
                json!({ "body": "## Updated Summary\n- Added tests" })
            );
        }

        // HTTP 500 error returns clear error
        *next_status.lock().unwrap() = reqwest::StatusCode::INTERNAL_SERVER_ERROR;
        let api_err = rt
            .block_on(update_pull_request_body_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
                "body",
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(api_err.contains("GitHub API update pull request failed"));
        assert!(api_err.contains("500"));

        // HTTP 401 marks connector credentials expired
        *next_status.lock().unwrap() = reqwest::StatusCode::UNAUTHORIZED;
        let unauth_err = rt
            .block_on(fetch_pull_request_metadata_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(unauth_err.contains("401"));
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:99").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }
    }

    #[test]
    fn search_github_issues_routes_open_queries_to_list_issues_and_preserves_errors() {
        use crate::db::{add_project, init_schema};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-issues-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let seed_connected = || {
            let guard = conn_mutex.lock().unwrap();
            let rec = ConnectorRecord {
                id: "github:1".to_string(),
                provider: PROVIDER_ID.to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: Some("octocat".to_string()),
                account_email: None,
                account_id: Some("1".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("ghu_valid".to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&guard, &rec).unwrap();
            set_project_github_connector(&guard, project.id, Some(&rec.id)).unwrap();
        };
        seed_connected();

        type ToolOutcome = Result<Value, (reqwest::StatusCode, String)>;
        let tool_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let list_outcome: Arc<StdMutex<ToolOutcome>> = Arc::new(StdMutex::new(Ok(json!([
            {
                "number": 101,
                "title": "Listed open issue",
                "state": "open",
                "assignee": { "login": "octocat" },
                "labels": [{ "name": "bug" }],
                "html_url": "https://github.com/acme/app/issues/101"
            }
        ]))));
        let search_outcome: Arc<StdMutex<ToolOutcome>> =
            Arc::new(StdMutex::new(Ok(json!({ "items": [] }))));

        let tool_calls_ref = tool_calls.clone();
        let list_outcome_ref = list_outcome.clone();
        let search_outcome_ref = search_outcome.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tool_calls_ref = tool_calls_ref.clone();
            let list_outcome_ref = list_outcome_ref.clone();
            let search_outcome_ref = search_outcome_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        tool_calls_ref
                            .lock()
                            .unwrap()
                            .push((tool.clone(), args.clone()));

                        let outcome = if tool == "list_issues" {
                            list_outcome_ref.lock().unwrap().clone()
                        } else if tool == TOOL_ISSUE_READ {
                            let num = args
                                .get("issue_number")
                                .and_then(|v| v.as_i64())
                                .unwrap_or(0);
                            Ok(json!({
                                "number": num,
                                "has_parent": false,
                                "has_children": false
                            }))
                        } else {
                            search_outcome_ref.lock().unwrap().clone()
                        };

                        match outcome {
                            Ok(payload) => Ok(HttpResponseData {
                                status: reqwest::StatusCode::OK,
                                headers: Default::default(),
                                body: json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "content": [{ "type": "text", "text": payload.to_string() }]
                                    }
                                })
                                .to_string()
                                .into_bytes(),
                            }),
                            Err((status, message)) => {
                                if status == reqwest::StatusCode::OK {
                                    Ok(HttpResponseData {
                                        status,
                                        headers: Default::default(),
                                        body: json!({
                                            "jsonrpc": "2.0",
                                            "id": id,
                                            "result": {
                                                "isError": true,
                                                "content": [{ "type": "text", "text": message }]
                                            }
                                        })
                                        .to_string()
                                        .into_bytes(),
                                    })
                                } else {
                                    Ok(HttpResponseData {
                                        status,
                                        headers: Default::default(),
                                        body: message.into_bytes(),
                                    })
                                }
                            }
                        }
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. Both empty query and "is:open" route to list_issues and never call search_issues
        for query in ["", "is:open", "  IS:OPEN  "] {
            tool_calls.lock().unwrap().clear();
            let issues = rt
                .block_on(search_github_issues_with_endpoints(
                    &http,
                    &conn_mutex,
                    GithubIssueSearchParams {
                        owner: "acme",
                        repo: "app",
                        query,
                        connector_id: Some("github:1"),
                        project_id: Some(project.id),
                        max_results: Some(100),
                    },
                    &endpoints,
                ))
                .unwrap();
            assert_eq!(issues.len(), 1);
            assert_eq!(issues[0].key, "#101");
            assert_eq!(issues[0].summary, "Listed open issue");

            let recorded = tool_calls.lock().unwrap();
            assert_eq!(
                recorded.len(),
                2,
                "query {query:?} must call list_issues and resolve parent via issue_read without calling search_issues"
            );
            assert_eq!(recorded[0].0, "list_issues");
            assert_eq!(
                recorded[0].1,
                json!({
                    "owner": "acme",
                    "repo": "app",
                    "state": "OPEN",
                    "perPage": 100,
                })
            );
            assert_eq!(recorded[1].0, TOOL_ISSUE_READ);
            assert_eq!(
                recorded[1].1,
                json!({
                    "method": "get",
                    "owner": "acme",
                    "repo": "app",
                    "issue_number": 101,
                })
            );
        }

        // 2. When list_issues fails (non-auth) and fallback search_issues succeeds, returns fallback issues
        tool_calls.lock().unwrap().clear();
        *list_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::OK,
            "unknown tool list_issues".to_string(),
        ));
        *search_outcome.lock().unwrap() = Ok(json!({
            "items": [
                {
                    "number": 202,
                    "title": "Fallback search issue",
                    "state": "open",
                    "html_url": "https://github.com/acme/app/issues/202"
                }
            ]
        }));
        let fallback_issues = rt
            .block_on(search_github_issues_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "acme",
                    repo: "app",
                    query: "is:open",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(50),
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(fallback_issues.len(), 1);
        assert_eq!(fallback_issues[0].key, "#202");
        {
            let recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 3);
            assert_eq!(recorded[0].0, "list_issues");
            assert_eq!(recorded[1].0, "search_issues");
            assert_eq!(
                recorded[1].1,
                json!({
                    "query": "repo:acme/app is:issue is:open",
                    "perPage": 50,
                    "page": 1,
                })
            );
            assert_eq!(recorded[2].0, TOOL_ISSUE_READ);
            assert_eq!(
                recorded[2].1,
                json!({
                    "method": "get",
                    "owner": "acme",
                    "repo": "app",
                    "issue_number": 202,
                })
            );
        }

        // 3. When both list_issues and fallback search_issues fail, preserves primary list_issues error
        tool_calls.lock().unwrap().clear();
        *list_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::INTERNAL_SERVER_ERROR,
            "list_issues upstream 500".to_string(),
        ));
        *search_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::UNPROCESSABLE_ENTITY,
            "422 Validation Failed".to_string(),
        ));
        let both_err = rt
            .block_on(search_github_issues_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "acme",
                    repo: "app",
                    query: "is:open",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(both_err.contains("list_issues"));
        assert!(both_err.contains("list_issues upstream 500"));
        assert!(both_err.contains("search_issues"));
        assert!(both_err.contains("422 Validation Failed"));

        // 4. Non-default query routes directly to search_issues and surfaces its failure clearly
        tool_calls.lock().unwrap().clear();
        let search_only_err = rt
            .block_on(search_github_issues_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "acme",
                    repo: "app",
                    query: "oauth bug",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(search_only_err.contains("422 Validation Failed"));
        {
            let recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, "search_issues");
            assert_eq!(
                recorded[0].1,
                json!({
                    "query": "repo:acme/app is:issue oauth bug",
                    "perPage": 25,
                    "page": 1,
                })
            );
        }

        // 5. Fallback search_issues 401 after list_issues HTTP 500 still marks credentials expired
        tool_calls.lock().unwrap().clear();
        *search_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::UNAUTHORIZED,
            "401 Unauthorized".to_string(),
        ));
        let fallback_401 = rt
            .block_on(search_github_issues_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "acme",
                    repo: "app",
                    query: "is:open",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(fallback_401.contains("401 Unauthorized"));
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:1").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }

        // 6. Credentials expired on list_issues returns immediately without calling search_issues
        seed_connected();
        tool_calls.lock().unwrap().clear();
        *list_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::UNAUTHORIZED,
            "401 Unauthorized".to_string(),
        ));
        let list_401 = rt
            .block_on(search_github_issues_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "acme",
                    repo: "app",
                    query: "is:open",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(list_401.contains("401 Unauthorized"));
        {
            let recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, "list_issues");
        }
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:1").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }
    }

    #[test]
    fn search_github_issues_resolves_parent_links_via_issue_read_and_direct_lookup() {
        use crate::db::{add_project, init_schema};
        use crate::mcp_client::HttpResponseData;
        use std::collections::HashMap;
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-parent-links-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let seed_connected = || {
            let guard = conn_mutex.lock().unwrap();
            let rec = ConnectorRecord {
                id: "github:1".to_string(),
                provider: PROVIDER_ID.to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: Some("octocat".to_string()),
                account_email: None,
                account_id: Some("1".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("ghu_valid".to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&guard, &rec).unwrap();
            set_project_github_connector(&guard, project.id, Some(&rec.id)).unwrap();
        };
        seed_connected();

        type ToolOutcome = Result<Value, (reqwest::StatusCode, String)>;
        let tool_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let list_payload: Arc<StdMutex<Value>> = Arc::new(StdMutex::new(json!([
            {
                "number": 187,
                "title": "Parent issue",
                "state": "OPEN",
                "html_url": "https://github.com/kaz231/klingkrunk/issues/187"
            },
            {
                "number": 188,
                "title": "Sub-task issue",
                "state": "OPEN",
                "html_url": "https://github.com/kaz231/klingkrunk/issues/188"
            },
            {
                "number": 189,
                "title": "Already marked standalone",
                "state": "OPEN",
                "has_parent": false,
                "html_url": "https://github.com/kaz231/klingkrunk/issues/189"
            }
        ])));
        let search_payload: Arc<StdMutex<Value>> = Arc::new(StdMutex::new(json!({
            "items": [
                {
                    "number": 188,
                    "title": "Sub-task issue",
                    "state": "OPEN",
                    "html_url": "https://github.com/kaz231/klingkrunk/issues/188"
                }
            ]
        })));
        let issue_read_outcomes: Arc<StdMutex<HashMap<i64, ToolOutcome>>> =
            Arc::new(StdMutex::new(HashMap::from([
                (
                    187,
                    Ok(json!({
                        "number": 187,
                        "title": "Parent issue",
                        "state": "OPEN",
                        "has_parent": false,
                        "has_children": true,
                        "sub_issues_summary": {
                            "total": 1,
                            "completed": 0,
                            "percent_completed": 0
                        },
                        "html_url": "https://github.com/kaz231/klingkrunk/issues/187"
                    })),
                ),
                (
                    188,
                    Ok(json!({
                        "number": 188,
                        "title": "Sub-task issue",
                        "state": "OPEN",
                        "has_parent": true,
                        "has_children": false,
                        "parent": {
                            "number": 187,
                            "title": "Parent issue",
                            "state": "OPEN",
                            "url": "https://github.com/kaz231/klingkrunk/issues/187",
                            "repository": "kaz231/klingkrunk"
                        },
                        "html_url": "https://github.com/kaz231/klingkrunk/issues/188"
                    })),
                ),
            ])));

        let tool_calls_ref = tool_calls.clone();
        let list_payload_ref = list_payload.clone();
        let search_payload_ref = search_payload;
        let issue_read_outcomes_ref = issue_read_outcomes.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tool_calls_ref = tool_calls_ref.clone();
            let list_payload_ref = list_payload_ref.clone();
            let search_payload_ref = search_payload_ref.clone();
            let issue_read_outcomes_ref = issue_read_outcomes_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        tool_calls_ref
                            .lock()
                            .unwrap()
                            .push((tool.clone(), args.clone()));

                        let outcome: ToolOutcome = if tool == TOOL_LIST_ISSUES {
                            Ok(list_payload_ref.lock().unwrap().clone())
                        } else if tool == TOOL_SEARCH_ISSUES {
                            Ok(search_payload_ref.lock().unwrap().clone())
                        } else if tool == TOOL_ISSUE_READ {
                            let issue_num = args
                                .get("issue_number")
                                .and_then(|v| v.as_i64())
                                .unwrap_or(0);
                            issue_read_outcomes_ref
                                .lock()
                                .unwrap()
                                .get(&issue_num)
                                .cloned()
                                .unwrap_or_else(|| {
                                    Err((
                                        reqwest::StatusCode::NOT_FOUND,
                                        format!("Issue #{issue_num} not found"),
                                    ))
                                })
                        } else {
                            Ok(json!({}))
                        };

                        match outcome {
                            Ok(payload) => Ok(HttpResponseData {
                                status: reqwest::StatusCode::OK,
                                headers: Default::default(),
                                body: json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "content": [{ "type": "text", "text": payload.to_string() }]
                                    }
                                })
                                .to_string()
                                .into_bytes(),
                            }),
                            Err((status, message)) => Ok(HttpResponseData {
                                status,
                                headers: Default::default(),
                                body: message.into_bytes(),
                            }),
                        }
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. list_issues omitting parent fields resolves #187 (None) and #188 (#187) via issue_read,
        //    while skipping issue_read for #189 which already specifies has_parent: false
        let issues = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "is:open",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(100),
                },
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(issues.len(), 3);
        assert_eq!(issues[0].key, "#187");
        assert_eq!(issues[0].parent_number, None);
        assert_eq!(issues[0].parent_key, None);
        assert_eq!(issues[1].key, "#188");
        assert_eq!(issues[1].parent_number, Some(187));
        assert_eq!(issues[1].parent_key.as_deref(), Some("#187"));
        assert_eq!(issues[2].key, "#189");
        assert_eq!(issues[2].parent_number, None);
        assert_eq!(issues[2].parent_key, None);

        {
            let recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 3);
            assert_eq!(recorded[0].0, TOOL_LIST_ISSUES);
            assert_eq!(recorded[1].0, TOOL_ISSUE_READ);
            assert_eq!(
                recorded[1].1,
                json!({
                    "method": "get",
                    "owner": "kaz231",
                    "repo": "klingkrunk",
                    "issue_number": 187,
                })
            );
            assert_eq!(recorded[2].0, TOOL_ISSUE_READ);
            assert_eq!(
                recorded[2].1,
                json!({
                    "method": "get",
                    "owner": "kaz231",
                    "repo": "klingkrunk",
                    "issue_number": 188,
                })
            );
        }

        // 2. search_issues omitting parent fields also resolves parent links via issue_read
        tool_calls.lock().unwrap().clear();
        let searched = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "sub-task",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(searched.len(), 1);
        assert_eq!(searched[0].number, 188);
        assert_eq!(searched[0].parent_number, Some(187));
        assert_eq!(searched[0].parent_key.as_deref(), Some("#187"));

        // 3. Direct issue lookups (#188 and 187) populate parent_number and parent_key
        tool_calls.lock().unwrap().clear();
        let direct_sub = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "#188",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(direct_sub.len(), 1);
        assert_eq!(direct_sub[0].parent_number, Some(187));
        assert_eq!(direct_sub[0].parent_key.as_deref(), Some("#187"));

        let direct_parent = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "187",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(direct_parent.len(), 1);
        assert_eq!(direct_parent[0].parent_number, None);
        assert_eq!(direct_parent[0].parent_key, None);

        // 4. Non-auth issue_read error keeps summary without parent; 401 marks credentials expired
        *list_payload.lock().unwrap() = json!([
            {
                "number": 191,
                "title": "Issue whose detail lookup returns 404",
                "state": "OPEN",
                "html_url": "https://github.com/kaz231/klingkrunk/issues/191"
            }
        ]);
        let non_auth_issues = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "is:open",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(non_auth_issues.len(), 1);
        assert_eq!(non_auth_issues[0].key, "#191");
        assert_eq!(non_auth_issues[0].parent_number, None);
        assert_eq!(non_auth_issues[0].parent_key, None);

        issue_read_outcomes.lock().unwrap().insert(
            191,
            Err((
                reqwest::StatusCode::UNAUTHORIZED,
                "401 Unauthorized".to_string(),
            )),
        );
        let auth_err = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "is:open",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(auth_err.contains("401 Unauthorized"));
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:1").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }
    }

    #[test]
    fn fetch_action_run_failure_summary_queries_github_mcp_jobs_and_logs() {
        use crate::db::{add_project, init_schema};
        use crate::mcp_client::HttpResponseData;
        use rusqlite::Connection;
        use std::sync::{Arc, Mutex as StdMutex};

        let tmp = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, tmp.path().to_str().unwrap()).unwrap();
        let rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: "github".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        set_project_github_connector(&conn, proj.id, Some(&rec.id)).unwrap();
        let conn_mutex = Mutex::new(conn);

        let tool_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let tool_calls_ref = tool_calls.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tool_calls_ref = tool_calls_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        tool_calls_ref.lock().unwrap().push((tool.clone(), args));
                        let text = match tool.as_str() {
                            "actions_list" => json!({
                                "jobs": [{
                                    "id": 701,
                                    "name": "test",
                                    "conclusion": "failure",
                                    "steps": [
                                        { "name": "Checkout", "conclusion": "success" },
                                        { "name": "Run vitest", "conclusion": "failure" }
                                    ]
                                }]
                            })
                            .to_string(),
                            "get_job_logs" => {
                                "FAIL src/app.test.js\nAssertionError: expected true".to_string()
                            }
                            other => panic!("unexpected MCP tool: {other}"),
                        };
                        Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{ "type": "text", "text": text }]
                                }
                            })
                            .to_string()
                            .into_bytes(),
                        })
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let summary = rt
            .block_on(fetch_action_run_failure_summary_with_endpoints(
                &http,
                &conn_mutex,
                proj.id,
                ActionRunSummaryRequest {
                    owner: "acme",
                    repo: "web",
                    run_id: 555,
                    run_status: "failed",
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(summary.step, "Run vitest");
        assert_eq!(
            summary.logs,
            "FAIL src/app.test.js\nAssertionError: expected true"
        );

        let recorded = tool_calls.lock().unwrap();
        assert_eq!(recorded.len(), 2);
        assert_eq!(recorded[0].0, "actions_list");
        assert_eq!(recorded[0].1["method"], "list_workflow_jobs");
        assert_eq!(recorded[0].1["resource_id"], "555");
        assert_eq!(recorded[1].0, "get_job_logs");
        assert_eq!(recorded[1].1["run_id"], 555);
        assert_eq!(recorded[1].1["failed_only"], true);
    }

    #[test]
    fn test_create_github_issue_with_subtasks_links_via_sub_issues_api() {
        use crate::db::{add_project, init_schema};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{
            Arc, Mutex as StdMutex,
            atomic::{AtomicI64, Ordering},
        };

        let tmp = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, tmp.path().to_str().unwrap()).unwrap();
        let rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: "github".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        set_project_github_connector(&conn, proj.id, Some(&rec.id)).unwrap();
        let conn_mutex = Mutex::new(conn);

        let rest_calls: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let rest_calls_ref = rest_calls.clone();
        let next_num = Arc::new(AtomicI64::new(10));
        let next_num_ref = next_num;

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let rest_calls_ref = rest_calls_ref.clone();
            let next_num_ref = next_num_ref.clone();
            Box::pin(async move {
                let url = req.url().to_string();
                let method = req.method().as_str().to_string();
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let body_val: Value = serde_json::from_slice(body_bytes).unwrap_or(json!({}));

                if url.starts_with(GITHUB_API_BASE_URL) {
                    let path = req.url().path().to_string();
                    rest_calls_ref
                        .lock()
                        .unwrap()
                        .push((method, path, body_val));
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::CREATED,
                        headers: Default::default(),
                        body: b"{}".to_vec(),
                    });
                }

                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }

                let rpc_method = body_val
                    .get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let id = body_val.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let args = &body_val["params"]["arguments"];
                        let num = next_num_ref.fetch_add(1, Ordering::SeqCst);
                        let db_id = 1000 + num;
                        let issue_title = args["title"].as_str().unwrap_or("");
                        Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{
                                        "type": "text",
                                        "text": json!({
                                            "id": db_id,
                                            "number": num,
                                            "title": issue_title,
                                            "html_url": format!("https://github.com/acme/web/issues/{num}")
                                        }).to_string()
                                    }]
                                }
                            })
                            .to_string()
                            .into_bytes(),
                        })
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let labels = vec!["feature".to_string()];
        let subtasks = vec![
            crate::issue_draft::SubtaskDraft {
                title: "Sub A".to_string(),
                description: "Desc A".to_string(),
            },
            crate::issue_draft::SubtaskDraft {
                title: "Sub B".to_string(),
                description: "Desc B".to_string(),
            },
        ];

        let res = rt
            .block_on(create_github_issue_with_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueWithSubtasksCreateParams {
                    owner: "acme",
                    repo: "web",
                    title: "Main Feature",
                    body: "Main Body",
                    labels: &labels,
                    subtasks: &subtasks,
                    connector_id: None,
                    project_id: Some(proj.id),
                },
                &endpoints,
            ))
            .unwrap();

        assert_eq!(res.main_issue.number, 10);
        assert_eq!(res.main_issue.key, "#10");
        assert_eq!(res.subtasks.len(), 2);
        assert_eq!(res.subtasks[0].number, 11);
        assert_eq!(res.subtasks[1].number, 12);
        assert!(res.failed_subtasks.is_empty());

        let rest = rest_calls.lock().unwrap();
        assert_eq!(rest.len(), 2);
        assert_eq!(rest[0].0, "POST");
        assert_eq!(rest[0].1, "/repos/acme/web/issues/10/sub_issues");
        assert_eq!(rest[0].2, json!({ "sub_issue_id": 1011 }));
        assert_eq!(rest[1].1, "/repos/acme/web/issues/10/sub_issues");
        assert_eq!(rest[1].2, json!({ "sub_issue_id": 1012 }));
    }

    #[test]
    fn test_create_github_issue_with_subtasks_cross_ref_fallback_and_partial_failures() {
        use crate::db::{add_project, init_schema};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{
            Arc, Mutex as StdMutex,
            atomic::{AtomicI64, Ordering},
        };

        let tmp = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, tmp.path().to_str().unwrap()).unwrap();
        let rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: "github".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        set_project_github_connector(&conn, proj.id, Some(&rec.id)).unwrap();
        let conn_mutex = Mutex::new(conn);

        let rest_calls: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let rest_calls_ref = rest_calls.clone();
        let next_num = Arc::new(AtomicI64::new(50));
        let next_num_ref = next_num;

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let rest_calls_ref = rest_calls_ref.clone();
            let next_num_ref = next_num_ref.clone();
            Box::pin(async move {
                let url = req.url().to_string();
                let method = req.method().as_str().to_string();
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let body_val: Value = serde_json::from_slice(body_bytes).unwrap_or(json!({}));

                if url.starts_with(GITHUB_API_BASE_URL) {
                    let path = req.url().path().to_string();
                    rest_calls_ref
                        .lock()
                        .unwrap()
                        .push((method.clone(), path.clone(), body_val));
                    if path.ends_with("/sub_issues") {
                        return Ok(HttpResponseData {
                            status: reqwest::StatusCode::NOT_FOUND,
                            headers: Default::default(),
                            body: b"Not Found".to_vec(),
                        });
                    }
                    if method == "GET" && path == "/repos/acme/web/issues/51" {
                        return Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: json!({ "id": 5051 }).to_string().into_bytes(),
                        });
                    }
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: b"{}".to_vec(),
                    });
                }

                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }

                let rpc_method = body_val
                    .get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let id = body_val.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let args = &body_val["params"]["arguments"];
                        let issue_title = args["title"].as_str().unwrap_or("");
                        if issue_title == "Broken Subtask" {
                            return Ok(HttpResponseData {
                                status: reqwest::StatusCode::OK,
                                headers: Default::default(),
                                body: json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "isError": true,
                                        "content": [{ "type": "text", "text": "Validation failed" }]
                                    }
                                })
                                .to_string()
                                .into_bytes(),
                            });
                        }
                        let num = next_num_ref.fetch_add(1, Ordering::SeqCst);
                        Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{
                                        "type": "text",
                                        "text": json!({
                                            "number": num,
                                            "title": issue_title,
                                            "html_url": format!("https://github.com/acme/web/issues/{num}")
                                        }).to_string()
                                    }]
                                }
                            })
                            .to_string()
                            .into_bytes(),
                        })
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let labels = vec!["bug".to_string()];
        let subtasks = vec![
            crate::issue_draft::SubtaskDraft {
                title: "Working Subtask".to_string(),
                description: "Sub desc".to_string(),
            },
            crate::issue_draft::SubtaskDraft {
                title: "Broken Subtask".to_string(),
                description: "Broken desc".to_string(),
            },
        ];

        let res = rt
            .block_on(create_github_issue_with_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueWithSubtasksCreateParams {
                    owner: "acme",
                    repo: "web",
                    title: "Main Issue",
                    body: "Main body",
                    labels: &labels,
                    subtasks: &subtasks,
                    connector_id: None,
                    project_id: Some(proj.id),
                },
                &endpoints,
            ))
            .unwrap();

        assert_eq!(res.main_issue.key, "#50");
        assert_eq!(res.subtasks.len(), 1);
        assert_eq!(res.subtasks[0].key, "#51");
        assert_eq!(res.failed_subtasks.len(), 1);
        assert_eq!(res.failed_subtasks[0].title, "Broken Subtask");
        assert!(res.failed_subtasks[0].error.contains("Validation failed"));

        let rest = rest_calls.lock().unwrap();
        assert!(
            rest.iter()
                .any(|(m, p, _)| m == "GET" && p == "/repos/acme/web/issues/51")
        );
        assert!(
            rest.iter()
                .any(|(m, p, _)| m == "POST" && p == "/repos/acme/web/issues/50/sub_issues")
        );
        assert!(rest.iter().any(|(m, p, b)| {
            m == "POST"
                && p == "/repos/acme/web/issues/51/comments"
                && b["body"].as_str().is_some_and(|s| s.contains("#50"))
        }));
        assert!(rest.iter().any(|(m, p, b)| {
            m == "PATCH"
                && p == "/repos/acme/web/issues/50"
                && b["body"]
                    .as_str()
                    .is_some_and(|s| s.contains("- [ ] #51 Working Subtask"))
        }));
    }

    #[test]
    fn update_github_issue_content_via_mcp_rest_fallback_and_errors() {
        use crate::db::{ConnectorRecord, init_schema, upsert_connector};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let make_rec = |scope: &str| ConnectorRecord {
            id: "gh-upd-1".to_string(),
            provider: PROVIDER_ID.to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Octocat (@octocat)".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some(scope.to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("gho_upd".to_string()),
            refresh_token: None,
            token_expires_at: None,
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &make_rec("repo")).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let advertised_tools: Arc<StdMutex<Vec<&'static str>>> =
            Arc::new(StdMutex::new(vec![TOOL_ISSUE_WRITE]));
        let mcp_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let rest_calls: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let rest_status: Arc<StdMutex<reqwest::StatusCode>> =
            Arc::new(StdMutex::new(reqwest::StatusCode::OK));

        let tools_ref = advertised_tools.clone();
        let mcp_ref = mcp_calls.clone();
        let rest_ref = rest_calls.clone();
        let status_ref = rest_status.clone();
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tools_ref = tools_ref.clone();
            let mcp_ref = mcp_ref.clone();
            let rest_ref = rest_ref.clone();
            let status_ref = status_ref.clone();
            Box::pin(async move {
                let path = req.url().path().to_string();
                if path == "/mcp" {
                    let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                    let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                    let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                    let id = rpc.get("id").cloned().unwrap_or(json!(1));
                    let resp_body = match method {
                        "initialize" => json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        }),
                        "tools/list" => {
                            let list: Vec<Value> = tools_ref
                                .lock()
                                .unwrap()
                                .iter()
                                .map(|name| json!({ "name": name }))
                                .collect();
                            json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": list } })
                        }
                        "tools/call" => {
                            let params = rpc.get("params").cloned().unwrap_or(json!({}));
                            let tool = params["name"].as_str().unwrap_or("").to_string();
                            let args = params.get("arguments").cloned().unwrap_or(json!({}));
                            mcp_ref.lock().unwrap().push((tool, args.clone()));
                            let content = json!({
                                "number": args["issue_number"],
                                "title": args["title"],
                                "html_url": format!(
                                    "https://github.com/{}/{}/issues/{}",
                                    args["owner"].as_str().unwrap_or("acme"),
                                    args["repo"].as_str().unwrap_or("web"),
                                    args["issue_number"]
                                )
                            });
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": { "content": [{ "type": "text", "text": content.to_string() }] }
                            })
                        }
                        _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                    };
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: resp_body.to_string().into_bytes(),
                    });
                }

                let body_val: Value = req
                    .body()
                    .and_then(|b| b.as_bytes())
                    .and_then(|b| serde_json::from_slice(b).ok())
                    .unwrap_or(Value::Null);
                rest_ref
                    .lock()
                    .unwrap()
                    .push((req.method().to_string(), path, body_val));
                let status = *status_ref.lock().unwrap();
                Ok(HttpResponseData {
                    status,
                    headers: Default::default(),
                    body: if status.is_success() {
                        json!({ "ok": true }).to_string().into_bytes()
                    } else {
                        b"Forbidden".to_vec()
                    },
                })
            })
        }));

        let endpoints = GithubEndpoints {
            mcp_endpoint: "https://api.githubcopilot.com/mcp".to_string(),
            api_base_url: "https://api.github.com".to_string(),
            ..GithubEndpoints::default()
        }
        .with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. Updates via MCP issue_write tool
        let updated = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 42,
                    title: "Updated title",
                    body: "Updated body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(updated.key, "#42");
        assert_eq!(updated.title, "Updated title");
        assert_eq!(
            updated.url.as_deref(),
            Some("https://github.com/acme/web/issues/42")
        );
        {
            let recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_ISSUE_WRITE);
            assert_eq!(recorded[0].1["method"], "update");
            assert_eq!(recorded[0].1["issue_number"], 42);
            assert_eq!(recorded[0].1["title"], "Updated title");
            assert_eq!(recorded[0].1["body"], "Updated body");
        }

        // 2. Falls back to REST PATCH when issue_write is omitted from tools/list
        *advertised_tools.lock().unwrap() = vec![TOOL_ISSUE_READ];
        let updated_rest = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 43,
                    title: "REST title",
                    body: "REST body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(updated_rest.key, "#43");
        {
            let rest = rest_calls.lock().unwrap();
            assert_eq!(rest.len(), 1);
            assert_eq!(rest[0].0, "PATCH");
            assert_eq!(rest[0].1, "/repos/acme/web/issues/43");
            assert_eq!(rest[0].2["title"], "REST title");
            assert_eq!(rest[0].2["body"], "REST body");
        }

        // 3. HTTP 403 surfaces clear write access hint
        *rest_status.lock().unwrap() = reqwest::StatusCode::FORBIDDEN;
        let forbidden_err = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 43,
                    title: "REST title",
                    body: "REST body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(forbidden_err.contains("write access"));

        // 4. Read-only OAuth scope is rejected clearly before calling MCP
        {
            let conn = conn_mutex.lock().unwrap();
            upsert_connector(&conn, &make_rec("read:user")).unwrap();
        }
        let scope_err = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 43,
                    title: "Title",
                    body: "Body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(scope_err.contains("write permission"));

        // 5. Rejects empty title
        let empty_title_err = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 43,
                    title: "  ",
                    body: "Body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(empty_title_err.contains("Issue title is required"));
    }
}
