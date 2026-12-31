use super::{
    DEFAULT_CLIENT_ID, GithubCredentialsExpiredPayload, GithubEndpoints, GithubEventSink,
    PROVIDER_ID, REQUESTED_SCOPES, is_github_credentials_expired_error,
    notify_github_credentials_expired,
};
use crate::domains::connectors::mcp::send_reqwest;
use crate::domains::connectors::mcp::{
    OAuthRefreshHttpRequest, RefreshCredentialsPolicy, RefreshedOAuthToken, now_epoch_secs,
    refresh_connector_token_if_needed, token_needs_refresh,
};
use crate::domains::connectors::repository::{
    ConnectorRecord, delete_connector, get_connector, list_connectors_by_provider,
    list_github_connectors_with_project_counts, upsert_connector,
};
use crate::domains::projects::{
    Project, clear_github_connector_from_projects, count_projects_using_github_connector,
    get_project, set_project_github_connector,
};
use reqwest::header::{ACCEPT, AUTHORIZATION, USER_AGENT};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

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
pub(crate) fn extract_github_login_from_account_name(account_name: Option<&str>) -> Option<String> {
    let trimmed = crate::text::trim_non_empty_str(account_name)?;
    if let Some(without_paren) = trimmed.strip_suffix(')') {
        let (_, login_part) = without_paren.rsplit_once("(@")?;
        return normalize_github_login(login_part);
    }
    normalize_github_login(trimmed)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct GithubUserProfile {
    pub account_id: String,
    pub login: String,
    pub account_name: Option<String>,
    pub account_email: Option<String>,
}

pub(crate) async fn fetch_github_user(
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
        crate::logging::warn(
            "connectors.github.auth",
            "Unexpected GitHub user response JSON",
            serde_json::json!({
                "origin_error": e.to_string(),
                "response": raw_body,
            }),
        );
        format!("Failed to parse GitHub user profile: {e}")
    })?;

    let login = normalize_github_login(&user.login).ok_or_else(|| {
        crate::logging::warn(
            "connectors.github.auth",
            "GitHub user response missing valid login",
            serde_json::json!({ "response": raw_body }),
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

pub(crate) async fn refresh_github_token_if_needed_with_sink(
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
    if token_needs_refresh(record.token_expires_at, 0) && !has_refresh_creds {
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

pub(crate) fn resolve_project_github_connector(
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

pub(crate) fn resolve_context_github_connector(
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

pub(crate) async fn resolve_project_github_token_strict(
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

/// Returns the configured default GitHub OAuth client ID from build config or environment.
pub fn default_client_id() -> Option<String> {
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

pub fn list_github_accounts_from_conn(
    conn: &rusqlite::Connection,
) -> Result<Vec<GithubAccountStatus>, rusqlite::Error> {
    let rows = list_github_connectors_with_project_counts(conn)?;
    Ok(rows
        .into_iter()
        .map(|(rec, count)| record_to_status(rec, count))
        .collect())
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

/// Disconnects a GitHub connector in `conn`, returning affected project count if unforced.
pub fn disconnect_github_account_in_conn(
    conn: &rusqlite::Connection,
    connector_id: &str,
    force: bool,
) -> Result<DisconnectGithubResult, String> {
    let affected_projects =
        count_projects_using_github_connector(conn, connector_id).map_err(|e| e.to_string())?;

    if affected_projects > 0 && !force {
        return Ok(DisconnectGithubResult {
            disconnected: false,
            affected_projects,
            connector_id: connector_id.to_string(),
        });
    }

    if affected_projects > 0 {
        clear_github_connector_from_projects(conn, connector_id).map_err(|e| e.to_string())?;
    }
    delete_connector(conn, connector_id).map_err(|e| e.to_string())?;

    Ok(DisconnectGithubResult {
        disconnected: true,
        affected_projects,
        connector_id: connector_id.to_string(),
    })
}

/// Assigns or clears the GitHub connector ID for a project in `conn`.
pub fn set_project_github_account_in_conn(
    conn: &rusqlite::Connection,
    project_id: i64,
    connector_id: Option<&str>,
) -> Result<Project, String> {
    set_project_github_connector(conn, project_id, connector_id)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::connectors::github::MCP_ENDPOINT;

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
    fn list_github_accounts_from_conn_aggregates_project_counts() {
        let dir = crate::test_support::tempdir().unwrap();
        let p1_dir = dir.path().join("p1");
        let p2_dir = dir.path().join("p2");
        std::fs::create_dir_all(&p1_dir).unwrap();
        std::fs::create_dir_all(&p2_dir).unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let p1 = crate::domains::projects::add_project(&conn, p1_dir.to_str().unwrap()).unwrap();
        let p2 = crate::domains::projects::add_project(&conn, p2_dir.to_str().unwrap()).unwrap();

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
        let project =
            crate::domains::projects::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();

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
}
