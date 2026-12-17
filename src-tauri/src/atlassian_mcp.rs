use crate::DbState;
use crate::db::{
    ConnectorRecord, delete_connector, get_connector, update_connector_tenant, upsert_connector,
};
use crate::mcp_client::{HttpFallbackTransport, McpClient, McpClientConfig, send_reqwest};
use crate::oauth_callback::{
    OAuthCallbackCopy, OAuthRefreshHttpRequest, RefreshCredentialsPolicy, RefreshedOAuthToken,
    bind_loopback_listener, build_authorize_url, now_epoch_secs, refresh_connector_token_if_needed,
    wait_for_oauth_callback,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::header::AUTHORIZATION;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

pub const CONNECTOR_ID: &str = "atlassian-mcp-v2";
pub const MCP_ENDPOINT: &str = "https://mcp.atlassian.com/v2/mcp";
pub const MCP_ENDPOINT_ALL_TOOLS: &str = "https://mcp.atlassian.com/v2/mcp?tools=all";
pub const PROTECTED_RESOURCE_METADATA_URL: &str =
    "https://mcp.atlassian.com/.well-known/oauth-protected-resource/v2/mcp";
pub const OAUTH_AS_METADATA_URL: &str =
    "https://mcp.atlassian.com/.well-known/oauth-authorization-server";
pub const ACCESSIBLE_RESOURCES_URL: &str =
    "https://api.atlassian.com/oauth/token/accessible-resources";
pub const JIRA_WRITE_SCOPE_AGENT: &str = "write:jira:agent-interface";
pub const JIRA_WRITE_SCOPE_WORK: &str = "write:jira-work";
const TOOL_GET_ACCESSIBLE_RESOURCES: &str = "getAccessibleAtlassianResources";
const TOOL_ATLASSIAN_USER_INFO: &str = "atlassianUserInfo";
const TOOL_GET_JIRA_CURRENT_USER: &str = "getJiraCurrentUser";
const TOOL_LIST_JIRA_PROJECTS: &str = "listJiraProjects";
const TOOL_GET_VISIBLE_JIRA_PROJECTS: &str = "getVisibleJiraProjects";
const TOOL_LIST_JIRA_ISSUE_TYPES_METADATA: &str = "listJiraProjectIssueTypesMetadata";
const TOOL_GET_JIRA_ISSUE_TYPES_METADATA: &str = "getJiraProjectIssueTypesMetadata";
const TOOL_SEARCH_JIRA_ISSUES_USING_JQL: &str = "searchJiraIssuesUsingJql";
const TOOL_GET_JIRA_ISSUE: &str = "getJiraIssue";
const TOOL_LIST_JIRA_ISSUE_COMMENTS: &str = "listJiraIssueComments";
const TOOL_CREATE_JIRA_ISSUE: &str = "createJiraIssue";
const TOOL_GET_TRANSITIONS_FOR_JIRA_ISSUE: &str = "getTransitionsForJiraIssue";
const TOOL_TRANSITION_JIRA_ISSUE: &str = "transitionJiraIssue";
const TOOL_EDIT_JIRA_ISSUE: &str = "editJiraIssue";
const TOOL_GET_JIRA_STATUSES: &str = "getJiraStatuses";
const TOOL_LIST_JIRA_STATUSES: &str = "listJiraStatuses";

pub const REQUESTED_SCOPES: &str = "read:me read:account offline_access email read:jira:agent-interface write:jira:agent-interface search:jira:agent-interface search:rovo:agent-interface";

pub fn has_jira_write_scope(scope: Option<&str>) -> bool {
    scope.is_some_and(|raw| {
        raw.split_whitespace()
            .any(|s| s == JIRA_WRITE_SCOPE_AGENT || s == JIRA_WRITE_SCOPE_WORK)
    })
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AtlassianEndpoints {
    pub mcp_endpoint: String,
    pub mcp_endpoint_all_tools: String,
    pub protected_resource_metadata_url: String,
    pub oauth_as_metadata_url: String,
    pub accessible_resources_url: String,
    #[doc(hidden)]
    pub http_fallback: Option<HttpFallbackTransport>,
}

impl Default for AtlassianEndpoints {
    fn default() -> Self {
        Self {
            mcp_endpoint: MCP_ENDPOINT.to_string(),
            mcp_endpoint_all_tools: MCP_ENDPOINT_ALL_TOOLS.to_string(),
            protected_resource_metadata_url: PROTECTED_RESOURCE_METADATA_URL.to_string(),
            oauth_as_metadata_url: OAUTH_AS_METADATA_URL.to_string(),
            accessible_resources_url: ACCESSIBLE_RESOURCES_URL.to_string(),
            http_fallback: None,
        }
    }
}

impl AtlassianEndpoints {
    pub fn with_http_fallback(mut self, fallback: Option<HttpFallbackTransport>) -> Self {
        self.http_fallback = fallback;
        self
    }
}

const ATLASSIAN_CALLBACK_COPY: OAuthCallbackCopy<'static> = OAuthCallbackCopy {
    provider_name: "Atlassian",
    success_heading: "Connected to Atlassian MCP v2",
    success_body: "Authorization complete. You can close this tab and return to KlingKrunk.",
    failure_heading: "Atlassian Connection Failed",
    timeout_message: "Timed out waiting for Atlassian OAuth browser authorization",
    state_mismatch_message: "OAuth state mismatch",
    missing_code_message: "Missing authorization code",
};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AtlassianSite {
    pub id: String,
    pub name: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConnectorStatus {
    pub id: String,
    pub provider: String,
    pub endpoint: String,
    pub status: String,
    pub account_name: Option<String>,
    pub account_email: Option<String>,
    pub tenant_id: Option<String>,
    pub tenant_name: Option<String>,
    pub tenant_url: Option<String>,
    pub sites: Vec<AtlassianSite>,
    pub has_jira_write_scope: bool,
    pub last_error: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraProject {
    pub id: String,
    pub key: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraIssueType {
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    #[serde(default)]
    pub subtask: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedJiraIssue {
    pub key: String,
    pub id: Option<String>,
    pub summary: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdatedJiraIssue {
    pub key: String,
    pub summary: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedJiraIssueWithSubtasks {
    pub main_issue: CreatedJiraIssue,
    pub subtasks: Vec<CreatedJiraIssue>,
    pub failed_subtasks: Vec<crate::issue_draft::FailedSubtaskCreation>,
}

pub struct CreateAtlassianIssueParams<'a> {
    pub project_key: &'a str,
    pub issue_type_name: &'a str,
    pub summary: &'a str,
    pub description: &'a str,
    pub labels: &'a [String],
}

pub struct CreateAtlassianIssueWithSubtasksParams<'a> {
    pub project_key: &'a str,
    pub issue_type_name: &'a str,
    pub summary: &'a str,
    pub description: &'a str,
    pub labels: &'a [String],
    pub subtasks: &'a [crate::issue_draft::SubtaskDraft],
}

pub struct UpdateAtlassianIssueContentParams<'a> {
    pub issue_key: &'a str,
    pub summary: &'a str,
    pub description: &'a str,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraIssueSummary {
    pub key: String,
    pub summary: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub assignee: Option<String>,
    pub updated: Option<String>,
    pub url: Option<String>,
    #[serde(default)]
    pub parent_key: Option<String>,
    #[serde(default)]
    pub is_subtask: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraComment {
    pub author: Option<String>,
    pub created: Option<String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JiraIssueDetail {
    pub key: String,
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
    pub comments: Vec<JiraComment>,
    pub url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ProtectedResourceMetadata {
    resource: Option<String>,
    authorization_servers: Option<Vec<String>>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct AuthServerMetadata {
    pub authorization_endpoint: String,
    pub token_endpoint: String,
    pub registration_endpoint: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct DynamicClientResponse {
    pub client_id: String,
    pub client_secret: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
    scope: Option<String>,
}

pub struct AtlassianOAuthExchangeParams<'a> {
    pub client_id: &'a str,
    pub client_secret: Option<&'a str>,
    pub code: &'a str,
    pub redirect_uri: &'a str,
    pub code_verifier: &'a str,
    pub resource: &'a str,
    pub token_endpoint: &'a str,
}

fn disconnected_status(last_error: Option<String>) -> ConnectorStatus {
    ConnectorStatus {
        id: CONNECTOR_ID.to_string(),
        provider: "atlassian".to_string(),
        endpoint: MCP_ENDPOINT.to_string(),
        status: "disconnected".to_string(),
        account_name: None,
        account_email: None,
        tenant_id: None,
        tenant_name: None,
        tenant_url: None,
        sites: Vec::new(),
        has_jira_write_scope: false,
        last_error,
        updated_at: None,
    }
}

fn status_from_record(rec: &ConnectorRecord) -> ConnectorStatus {
    let sites: Vec<AtlassianSite> = rec
        .sites_json
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_default();

    ConnectorStatus {
        id: rec.id.clone(),
        provider: rec.provider.clone(),
        endpoint: rec.endpoint.clone(),
        status: rec.status.clone(),
        account_name: rec.account_name.clone(),
        account_email: rec.account_email.clone(),
        tenant_id: rec.tenant_id.clone(),
        tenant_name: rec.tenant_name.clone(),
        tenant_url: rec.tenant_url.clone(),
        sites,
        has_jira_write_scope: has_jira_write_scope(rec.scope.as_deref()),
        last_error: rec.last_error.clone(),
        updated_at: Some(rec.updated_at.clone()),
    }
}

fn random_b64_token(num_bytes: usize) -> Result<String, String> {
    let mut buf = vec![0u8; num_bytes];
    getrandom::fill(&mut buf).map_err(|e| format!("Failed to generate random bytes: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

fn pkce_challenge_s256(verifier: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let digest = hasher.finalize();
    URL_SAFE_NO_PAD.encode(digest)
}

pub async fn discover_oauth_metadata_with_endpoints(
    http: &reqwest::Client,
    endpoints: &AtlassianEndpoints,
) -> Result<(String, AuthServerMetadata), String> {
    let resource_meta: Option<ProtectedResourceMetadata> = match send_reqwest(
        http,
        http.get(&endpoints.protected_resource_metadata_url),
        endpoints.http_fallback.as_ref(),
    )
    .await
    {
        Ok(resp) if resp.status.is_success() => resp.json().ok(),
        _ => None,
    };

    let resource = resource_meta
        .as_ref()
        .and_then(|m| m.resource.clone())
        .unwrap_or_else(|| endpoints.mcp_endpoint.clone());

    // Prefer the authorization server(s) advertised by the v2 protected resource metadata,
    // falling back to the MCP host's .well-known/oauth-authorization-server only if needed.
    let mut candidate_urls = Vec::new();
    if let Some(servers) = resource_meta.and_then(|m| m.authorization_servers) {
        for srv in servers {
            let trimmed = srv.trim_end_matches('/');
            candidate_urls.push(format!("{trimmed}/.well-known/oauth-authorization-server"));
            if let Ok(parsed) = url::Url::parse(trimmed) {
                let path = parsed.path().trim_matches('/');
                if !path.is_empty()
                    && let Some(host) = parsed.host_str()
                {
                    let port_part = parsed.port().map(|p| format!(":{p}")).unwrap_or_default();
                    candidate_urls.push(format!(
                        "{}://{}{}/.well-known/oauth-authorization-server/{}",
                        parsed.scheme(),
                        host,
                        port_part,
                        path
                    ));
                }
            }
        }
    }
    candidate_urls.push(endpoints.oauth_as_metadata_url.clone());

    for url in candidate_urls {
        if let Ok(resp) = send_reqwest(http, http.get(&url), endpoints.http_fallback.as_ref()).await
            && resp.status.is_success()
            && let Ok(meta) = resp.json::<AuthServerMetadata>()
        {
            return Ok((resource, meta));
        }
    }

    Err("Failed to discover Atlassian MCP OAuth authorization server metadata".to_string())
}

async fn connect_atlassian_mcp_session(
    http: reqwest::Client,
    access_token: String,
    endpoints: &AtlassianEndpoints,
) -> Result<(McpClient, HashSet<String>), String> {
    let config = McpClientConfig::new(&endpoints.mcp_endpoint_all_tools, "MCP")
        .with_http_fallback(endpoints.http_fallback.clone());
    let mut client = McpClient::connect(config, http, access_token).await?;
    let tool_names = client.list_tools().await?;
    Ok((client, tool_names))
}

async fn ensure_valid_access_token(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    endpoints: &AtlassianEndpoints,
) -> Result<ConnectorRecord, String> {
    let record = {
        let conn = crate::diagnostics::lock_db_mutex(
            conn_mutex,
            "atlassian_mcp::ensure_valid_access_token",
        )?;
        get_connector(&conn, CONNECTOR_ID)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Atlassian MCP v2 is not connected".to_string())?
    };

    if record.status != "connected" {
        return Err("Atlassian MCP v2 is not connected".to_string());
    }

    if record.access_token.is_none() {
        return Err("Missing Atlassian access token; please reconnect".to_string());
    }

    refresh_connector_token_if_needed(
        http,
        conn_mutex,
        record,
        RefreshCredentialsPolicy::SkipIfMissing,
        false,
        |client, rec, refresh_token, client_id| {
            let client = client.clone();
            let endpoints = endpoints.clone();
            let refresh_token = refresh_token.to_string();
            let client_id = client_id.to_string();
            let client_secret = rec.client_secret.clone();
            async move {
                let (resource, oauth_meta) =
                    discover_oauth_metadata_with_endpoints(&client, &endpoints).await?;
                let mut form = vec![
                    ("grant_type".to_string(), "refresh_token".to_string()),
                    ("refresh_token".to_string(), refresh_token),
                    ("client_id".to_string(), client_id),
                    ("resource".to_string(), resource),
                ];
                if let Some(secret) = client_secret {
                    form.push(("client_secret".to_string(), secret));
                }
                let http_fallback = endpoints.http_fallback.clone();
                Ok(OAuthRefreshHttpRequest {
                    url: oauth_meta.token_endpoint,
                    headers: Vec::new(),
                    form,
                    http_fallback,
                })
            }
        },
        |status, body| {
            if !status.is_success() {
                return Err(format!("Token refresh failed ({status}): {body}"));
            }
            let tok: TokenResponse = serde_json::from_str(body)
                .map_err(|e| format!("Invalid token refresh response: {e}"))?;
            Ok(RefreshedOAuthToken {
                access_token: tok.access_token,
                refresh_token: tok.refresh_token,
                expires_in: tok.expires_in,
                scope: tok.scope,
            })
        },
    )
    .await
}

#[derive(Debug, Deserialize)]
struct AtlassianSiteDto {
    #[serde(default)]
    id: Option<String>,
    #[serde(rename = "cloudId", default)]
    cloud_id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum AtlassianSitesPayload {
    List(Vec<AtlassianSiteDto>),
    Resources { resources: Vec<AtlassianSiteDto> },
    Sites { sites: Vec<AtlassianSiteDto> },
}

#[derive(Debug, Deserialize)]
struct AtlassianUserInfoDto {
    #[serde(default)]
    name: Option<String>,
    #[serde(rename = "displayName", default)]
    display_name: Option<String>,
    #[serde(rename = "display_name", default)]
    display_name_snake: Option<String>,
    #[serde(default)]
    email: Option<String>,
    #[serde(rename = "emailAddress", default)]
    email_address: Option<String>,
    #[serde(default)]
    account_id: Option<String>,
    #[serde(rename = "accountId", default)]
    account_id_camel: Option<String>,
    #[serde(default)]
    sub: Option<String>,
}

pub(crate) fn parse_sites_v2(val: &Value) -> Result<Vec<AtlassianSite>, String> {
    let parsed: AtlassianSitesPayload = decode_mcp_v2_json(val, "accessible resources")?;
    let items = match parsed {
        AtlassianSitesPayload::List(items)
        | AtlassianSitesPayload::Resources { resources: items }
        | AtlassianSitesPayload::Sites { sites: items } => items,
    };

    let raw_len = items.len();
    let sites: Vec<AtlassianSite> = items
        .into_iter()
        .filter_map(|item| {
            let id = crate::text::trim_non_empty(item.id.as_deref())
                .or_else(|| crate::text::trim_non_empty(item.cloud_id.as_deref()))?;
            let url = item
                .url
                .unwrap_or_default()
                .trim()
                .trim_end_matches('/')
                .to_string();
            let name = crate::text::trim_non_empty(item.name.as_deref())
                .or_else(|| (!url.is_empty()).then(|| url.clone()))
                .unwrap_or_else(|| id.clone());
            Some(AtlassianSite { id, name, url })
        })
        .collect();

    if raw_len > 0 && sites.is_empty() {
        eprintln!(
            "[atlassian_mcp] Unexpected Atlassian MCP v2 accessible resources response (missing id/cloudId). Raw payload: {val}"
        );
        return Err(
            "Unexpected Atlassian MCP v2 accessible resources response: missing site id/cloudId"
                .to_string(),
        );
    }

    Ok(sites)
}

#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct AtlassianUserProfile {
    pub name: Option<String>,
    pub email: Option<String>,
    pub account_id: Option<String>,
}

pub(crate) fn parse_user_info_v2(val: &Value) -> Result<AtlassianUserProfile, String> {
    let dto: AtlassianUserInfoDto = decode_mcp_v2_json(val, "user info")?;
    let name = crate::text::trim_non_empty(dto.name.as_deref())
        .or_else(|| crate::text::trim_non_empty(dto.display_name.as_deref()))
        .or_else(|| crate::text::trim_non_empty(dto.display_name_snake.as_deref()));
    let email = crate::text::trim_non_empty(dto.email.as_deref())
        .or_else(|| crate::text::trim_non_empty(dto.email_address.as_deref()));
    let account_id = crate::text::trim_non_empty(dto.account_id.as_deref())
        .or_else(|| crate::text::trim_non_empty(dto.account_id_camel.as_deref()))
        .or_else(|| crate::text::trim_non_empty(dto.sub.as_deref()));

    if name.is_none() && email.is_none() && account_id.is_none() {
        eprintln!(
            "[atlassian_mcp] Unexpected Atlassian MCP v2 user info response (missing name/email/accountId). Raw payload: {val}"
        );
        return Err(
            "Unexpected Atlassian MCP v2 user info response: missing user identity fields"
                .to_string(),
        );
    }

    Ok(AtlassianUserProfile {
        name,
        email,
        account_id,
    })
}

/// Converts plain text or a Jira issue key into JQL, passing existing JQL through untouched.
pub fn build_jql(query: &str) -> String {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return "updated >= -30d ORDER BY updated DESC".to_string();
    }

    let upper = format!(" {} ", trimmed.to_ascii_uppercase());
    let looks_like_jql = trimmed.contains('=')
        || trimmed.contains('~')
        || trimmed.contains("!=")
        || trimmed.contains(">=")
        || trimmed.contains("<=")
        || upper.contains(" AND ")
        || upper.contains(" OR ")
        || upper.contains(" ORDER BY ")
        || upper.contains(" IN ");

    if looks_like_jql {
        return trimmed.to_string();
    }

    let is_issue_key = trimmed
        .split_once('-')
        .map(|(proj, num)| {
            !proj.is_empty()
                && proj
                    .chars()
                    .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_')
                && !num.is_empty()
                && num.chars().all(|c| c.is_ascii_digit())
        })
        .unwrap_or(false);

    if is_issue_key {
        return format!("key = \"{trimmed}\"");
    }

    let escaped = trimmed.replace('\\', "\\\\").replace('"', "\\\"");
    format!("text ~ \"{escaped}\" ORDER BY updated DESC")
}

fn apply_adf_marks(text: &str, marks: Option<&Vec<Value>>) -> String {
    let Some(marks) = marks else {
        return text.to_string();
    };
    if text.trim().is_empty() {
        return text.to_string();
    }
    let mut out = text.to_string();
    for mark in marks {
        let mark_type = mark.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match mark_type {
            "code" => {
                if out.contains('`') {
                    out = format!("`` {out} ``");
                } else {
                    out = format!("`{out}`");
                }
            }
            "strong" => out = format!("**{out}**"),
            "em" => out = format!("*{out}*"),
            "strike" => out = format!("~~{out}~~"),
            "link" => {
                if let Some(href) = mark
                    .get("attrs")
                    .and_then(|a| a.get("href"))
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                {
                    out = format!("[{out}]({href})");
                }
            }
            _ => {}
        }
    }
    out
}

fn extract_adf_list_item_body(item: &Value) -> String {
    if let Some(map) = item.as_object()
        && map.get("type").and_then(|v| v.as_str()) == Some("listItem")
    {
        return map
            .get("content")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .map(extract_adf_text)
                    .collect::<Vec<_>>()
                    .join("\n")
            })
            .unwrap_or_default();
    }
    extract_adf_text(item)
}

/// Extracts readable Markdown text from either a plain string or an Atlassian Document Format (ADF) JSON object.
pub fn extract_adf_text(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr
            .iter()
            .map(extract_adf_text)
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n"),
        Value::Object(map) => {
            if let Some(text) = map.get("text").and_then(|v| v.as_str()) {
                let marks = map.get("marks").and_then(|v| v.as_array());
                return apply_adf_marks(text, marks);
            }
            let node_type = map.get("type").and_then(|v| v.as_str()).unwrap_or("");
            if node_type == "hardBreak" {
                return "\n".to_string();
            }
            if node_type == "rule" {
                return "---".to_string();
            }
            if node_type == "mention"
                && let Some(txt) = map
                    .get("attrs")
                    .and_then(|a| a.get("text"))
                    .and_then(|v| v.as_str())
            {
                return txt.to_string();
            }
            if node_type == "inlineCard"
                && let Some(url) = map
                    .get("attrs")
                    .and_then(|a| a.get("url"))
                    .and_then(|v| v.as_str())
            {
                return url.to_string();
            }
            if node_type == "orderedList" {
                return map
                    .get("content")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .enumerate()
                            .filter_map(|(idx, item)| {
                                let body = extract_adf_list_item_body(item);
                                if body.is_empty() {
                                    None
                                } else {
                                    Some(format!("{}. {body}", idx + 1))
                                }
                            })
                            .collect::<Vec<_>>()
                            .join("\n")
                    })
                    .unwrap_or_default();
            }
            map.get("content")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    let sep = match node_type {
                        "doc" | "bulletList" | "blockquote" | "codeBlock" => "\n",
                        "paragraph" | "heading" | "listItem" => "",
                        _ => "",
                    };
                    let joined = arr
                        .iter()
                        .map(extract_adf_text)
                        .collect::<Vec<_>>()
                        .join(sep);
                    match node_type {
                        "listItem" if !joined.is_empty() => format!("- {joined}"),
                        "heading" if !joined.is_empty() => {
                            let level = map
                                .get("attrs")
                                .and_then(|a| a.get("level"))
                                .and_then(|v| v.as_u64())
                                .unwrap_or(1)
                                .clamp(1, 6) as usize;
                            format!("{} {joined}", "#".repeat(level))
                        }
                        "codeBlock" => {
                            let lang = map
                                .get("attrs")
                                .and_then(|a| a.get("language"))
                                .and_then(|v| v.as_str())
                                .unwrap_or("");
                            format!("```{lang}\n{joined}\n```")
                        }
                        "blockquote" if !joined.is_empty() => joined
                            .lines()
                            .map(|line| {
                                if line.is_empty() {
                                    ">".to_string()
                                } else {
                                    format!("> {line}")
                                }
                            })
                            .collect::<Vec<_>>()
                            .join("\n"),
                        _ => joined,
                    }
                })
                .unwrap_or_default()
        }
        _ => String::new(),
    }
}

fn str_field(obj: &Value, keys: &[&str]) -> Option<String> {
    for k in keys {
        if let Some(v) = obj.get(*k) {
            if let Some(s) = v.as_str() {
                if !s.is_empty() {
                    return Some(s.to_string());
                }
            } else if let Some(name) = v
                .get("displayName")
                .or_else(|| v.get("name"))
                .and_then(|n| n.as_str())
                && !name.is_empty()
            {
                return Some(name.to_string());
            }
        }
    }
    None
}

fn issue_browse_url(
    tenant_url: Option<&str>,
    key: &str,
    existing: Option<String>,
) -> Option<String> {
    if existing.is_some() {
        return existing;
    }
    tenant_url.map(|base| format!("{}/browse/{key}", base.trim_end_matches('/')))
}

pub fn parse_issue_summary_list(val: &Value, tenant_url: Option<&str>) -> Vec<JiraIssueSummary> {
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
            return parse_issue_summary_list(&parsed, tenant_url);
        }
        if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}'))
            && start < end
            && let Ok(parsed) = serde_json::from_str::<Value>(&trimmed[start..=end])
        {
            return parse_issue_summary_list(&parsed, tenant_url);
        }
        if let (Some(start), Some(end)) = (trimmed.find('['), trimmed.rfind(']'))
            && start < end
            && let Ok(parsed) = serde_json::from_str::<Value>(&trimmed[start..=end])
        {
            return parse_issue_summary_list(&parsed, tenant_url);
        }
        return Vec::new();
    }

    let arr = val
        .as_array()
        .or_else(|| val.get("issues").and_then(|v| v.as_array()))
        .or_else(|| {
            val.get("issues")
                .and_then(|v| v.get("nodes"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| val.get("results").and_then(|v| v.as_array()))
        .or_else(|| val.get("nodes").and_then(|v| v.as_array()))
        .or_else(|| val.get("items").and_then(|v| v.as_array()))
        .or_else(|| val.get("searchResults").and_then(|v| v.as_array()))
        .or_else(|| {
            val.get("data")
                .and_then(|d| d.get("issues"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| {
            val.get("data")
                .and_then(|d| d.get("results"))
                .and_then(|v| v.as_array())
        })
        .or_else(|| {
            val.get("data")
                .and_then(|d| d.get("nodes"))
                .and_then(|v| v.as_array())
        });

    let Some(items) = arr else {
        return Vec::new();
    };

    items
        .iter()
        .filter_map(|item| {
            let fields = item.get("fields").unwrap_or(item);
            let key =
                str_field(item, &["key", "issueKey"]).or_else(|| str_field(fields, &["key"]))?;
            let summary = str_field(fields, &["summary", "title"])
                .or_else(|| str_field(item, &["summary", "title"]))
                .unwrap_or_else(|| "(No summary)".to_string());
            let status = str_field(fields, &["status", "statusName"]);
            let priority = str_field(fields, &["priority", "priorityName"]);
            let issue_type = str_field(fields, &["issuetype", "issueType", "type"]);
            let assignee = str_field(fields, &["assignee", "assigneeName"]);
            let updated = str_field(fields, &["updated", "updatedAt"]);
            let url = issue_browse_url(tenant_url, &key, str_field(item, &["url", "webUrl"]));
            let parent_key = fields
                .get("parent")
                .and_then(|parent| parent.get("key"))
                .and_then(|value| value.as_str())
                .map(str::trim)
                .filter(|value| !value.is_empty())
                .map(String::from);
            let is_subtask = fields
                .get("issuetype")
                .or_else(|| fields.get("issueType"))
                .and_then(|issue_type_val| issue_type_val.get("subtask"))
                .and_then(|value| value.as_bool())
                .unwrap_or(false);

            Some(JiraIssueSummary {
                key,
                summary,
                status,
                priority,
                issue_type,
                assignee,
                updated,
                url,
                parent_key,
                is_subtask,
            })
        })
        .collect()
}

pub fn parse_issue_detail(
    val: &Value,
    fallback_key: &str,
    tenant_url: Option<&str>,
) -> JiraIssueDetail {
    if let Some(s) = val.as_str() {
        let trimmed = s.trim();
        if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
            return parse_issue_detail(&parsed, fallback_key, tenant_url);
        }
        if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}'))
            && start < end
            && let Ok(parsed) = serde_json::from_str::<Value>(&trimmed[start..=end])
        {
            return parse_issue_detail(&parsed, fallback_key, tenant_url);
        }
        let key = fallback_key.trim().to_uppercase();
        let first_line = trimmed
            .lines()
            .map(str::trim)
            .find(|l| !l.is_empty())
            .map(|l| l.trim_start_matches('#').trim().to_string())
            .filter(|l| !l.is_empty())
            .unwrap_or_else(|| "(No summary)".to_string());
        return JiraIssueDetail {
            key: key.clone(),
            summary: first_line,
            status: None,
            priority: None,
            issue_type: None,
            assignee: None,
            reporter: None,
            labels: Vec::new(),
            created: None,
            updated: None,
            description: trimmed.to_string(),
            comments: Vec::new(),
            url: issue_browse_url(tenant_url, &key, None),
        };
    }

    let root = val
        .get("issue")
        .or_else(|| val.get("result"))
        .or_else(|| val.get("data").map(|d| d.get("issue").unwrap_or(d)))
        .or_else(|| {
            val.get("issues")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
        })
        .unwrap_or(val);
    let fields = root.get("fields").unwrap_or(root);

    let key = str_field(root, &["key", "issueKey"])
        .or_else(|| str_field(fields, &["key", "issueKey"]))
        .unwrap_or_else(|| fallback_key.trim().to_uppercase());
    let summary = str_field(fields, &["summary", "title", "name"])
        .or_else(|| str_field(root, &["summary", "title", "name"]))
        .unwrap_or_else(|| "(No summary)".to_string());
    let status = str_field(fields, &["status", "statusName"]);
    let priority = str_field(fields, &["priority", "priorityName"]);
    let issue_type = str_field(fields, &["issuetype", "issueType", "type"]);
    let assignee = str_field(fields, &["assignee", "assigneeName"]);
    let reporter = str_field(fields, &["reporter", "creator"]);
    let created = str_field(fields, &["created", "createdAt"]);
    let updated = str_field(fields, &["updated", "updatedAt"]);
    let labels = fields
        .get("labels")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|l| l.as_str().map(String::from))
                .collect()
        })
        .unwrap_or_default();

    let description = fields
        .get("description")
        .or_else(|| root.get("description"))
        .or_else(|| {
            root.get("renderedFields")
                .and_then(|r| r.get("description"))
        })
        .map(extract_adf_text)
        .unwrap_or_default()
        .trim()
        .to_string();

    let comments_arr = fields
        .get("comment")
        .and_then(|c| c.get("comments"))
        .or_else(|| fields.get("comments"))
        .or_else(|| root.get("comments"))
        .and_then(|v| v.as_array());

    let comments = comments_arr
        .map(|arr| {
            arr.iter()
                .filter_map(|c| {
                    let body = c
                        .get("body")
                        .map(extract_adf_text)
                        .unwrap_or_default()
                        .trim()
                        .to_string();
                    if body.is_empty() {
                        return None;
                    }
                    Some(JiraComment {
                        author: str_field(c, &["author", "displayName"]),
                        created: str_field(c, &["created", "createdAt"]),
                        body,
                    })
                })
                .collect()
        })
        .unwrap_or_default();

    let url = issue_browse_url(tenant_url, &key, str_field(root, &["url", "webUrl"]));

    JiraIssueDetail {
        key,
        summary,
        status,
        priority,
        issue_type,
        assignee,
        reporter,
        labels,
        created,
        updated,
        description,
        comments,
        url,
    }
}

async fn fetch_accessible_sites(
    http: &reqwest::Client,
    access_token: &str,
    mcp: &mut McpClient,
    endpoints: &AtlassianEndpoints,
) -> Vec<AtlassianSite> {
    match mcp
        .call_tool(TOOL_GET_ACCESSIBLE_RESOURCES, json!({}))
        .await
    {
        Ok(val) => match parse_sites_v2(&val) {
            Ok(sites) if !sites.is_empty() => return sites,
            Ok(_) => {}
            Err(err) => {
                eprintln!("[atlassian_mcp] {TOOL_GET_ACCESSIBLE_RESOURCES} parse error: {err}");
            }
        },
        Err(err) => {
            eprintln!("[atlassian_mcp] {TOOL_GET_ACCESSIBLE_RESOURCES} failed: {err}");
        }
    }

    if let Ok(resp) = send_reqwest(
        http,
        http.get(&endpoints.accessible_resources_url)
            .header(AUTHORIZATION, format!("Bearer {access_token}")),
        endpoints.http_fallback.as_ref(),
    )
    .await
        && resp.status.is_success()
        && let Ok(val) = resp.json::<Value>()
        && let Ok(sites) = parse_sites_v2(&val)
        && !sites.is_empty()
    {
        return sites;
    }

    Vec::new()
}

async fn fetch_user_profile(
    mcp: &mut McpClient,
    tools: &HashSet<String>,
    cloud_id: Option<&str>,
) -> AtlassianUserProfile {
    let mut profile = if tools.contains(TOOL_ATLASSIAN_USER_INFO) {
        match mcp.call_tool(TOOL_ATLASSIAN_USER_INFO, json!({})).await {
            Ok(val) => parse_user_info_v2(&val).unwrap_or_default(),
            Err(_) => AtlassianUserProfile::default(),
        }
    } else {
        AtlassianUserProfile::default()
    };

    if (profile.name.is_none() || profile.email.is_none())
        && tools.contains(TOOL_GET_JIRA_CURRENT_USER)
        && let Some(cid) = cloud_id
        && let Ok(val) = mcp
            .call_tool(TOOL_GET_JIRA_CURRENT_USER, json!({ "cloudId": cid }))
            .await
        && let Ok(jira_profile) = parse_user_info_v2(&val)
    {
        profile.name = profile.name.or(jira_profile.name);
        profile.email = profile.email.or(jira_profile.email);
        profile.account_id = profile.account_id.or(jira_profile.account_id);
    }

    profile
}

async fn resolve_cloud_id(
    http: &reqwest::Client,
    mcp: &mut McpClient,
    tools: &HashSet<String>,
    record: &mut ConnectorRecord,
    conn_mutex: &Mutex<rusqlite::Connection>,
    endpoints: &AtlassianEndpoints,
) -> Result<String, String> {
    if let Some(id) = record.tenant_id.as_deref().filter(|s| !s.is_empty()) {
        return Ok(id.to_string());
    }

    let access_token = record.access_token.as_deref().unwrap_or("");
    let sites = fetch_accessible_sites(http, access_token, mcp, endpoints).await;
    let first = sites.first().cloned().ok_or_else(|| {
        "Could not determine Atlassian cloudId for the connected account. Try disconnecting and reconnecting Atlassian MCP v2 in Settings → Connectors.".to_string()
    })?;

    record.tenant_id = Some(first.id.clone());
    record.tenant_name = Some(first.name.clone());
    record.tenant_url = Some(first.url.clone());
    record.sites_json = serde_json::to_string(&sites).ok();

    if record.account_name.is_none()
        || record.account_email.is_none()
        || record.account_id.is_none()
    {
        let profile = fetch_user_profile(mcp, tools, Some(&first.id)).await;
        record.account_name = record.account_name.take().or(profile.name);
        record.account_email = record.account_email.take().or(profile.email);
        record.account_id = record.account_id.take().or(profile.account_id);
    }

    if let Ok(conn) =
        crate::diagnostics::lock_db_mutex(conn_mutex, "atlassian_mcp::resolve_cloud_id")
    {
        let _ = upsert_connector(&conn, record);
    }

    Ok(first.id)
}

#[tauri::command]
pub fn get_atlassian_connector_status(
    state: State<'_, DbState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_atlassian_connector_status");
    let conn = state.lock("get_atlassian_connector_status")?;
    let rec = get_connector(&conn, CONNECTOR_ID).map_err(|e| e.to_string())?;
    Ok(rec
        .as_ref()
        .map(status_from_record)
        .unwrap_or_else(|| disconnected_status(None)))
}

pub async fn complete_atlassian_oauth_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: AtlassianOAuthExchangeParams<'_>,
    endpoints: &AtlassianEndpoints,
) -> Result<ConnectorStatus, String> {
    let mut token_form = vec![
        ("grant_type".to_string(), "authorization_code".to_string()),
        ("code".to_string(), params.code.to_string()),
        ("redirect_uri".to_string(), params.redirect_uri.to_string()),
        ("client_id".to_string(), params.client_id.to_string()),
        (
            "code_verifier".to_string(),
            params.code_verifier.to_string(),
        ),
        ("resource".to_string(), params.resource.to_string()),
    ];
    if let Some(secret) = params.client_secret {
        token_form.push(("client_secret".to_string(), secret.to_string()));
    }

    let tok_resp = send_reqwest(
        http,
        http.post(params.token_endpoint).form(&token_form),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|e| format!("Token exchange request failed: {e}"))?;

    if !tok_resp.status.is_success() {
        let status = tok_resp.status;
        let body = tok_resp.text();
        return Err(format!(
            "Atlassian token exchange failed ({status}): {body}"
        ));
    }

    let tokens: TokenResponse = tok_resp
        .json()
        .map_err(|e| format!("Invalid token response: {e}"))?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), tokens.access_token.clone(), endpoints).await?;

    let sites = fetch_accessible_sites(http, &tokens.access_token, &mut mcp, endpoints).await;
    let active_site = sites.first().cloned();
    let profile = fetch_user_profile(
        &mut mcp,
        &tools,
        active_site.as_ref().map(|s| s.id.as_str()),
    )
    .await;
    let sites_json = serde_json::to_string(&sites).ok();

    let record = ConnectorRecord {
        id: CONNECTOR_ID.to_string(),
        provider: "atlassian".to_string(),
        endpoint: endpoints.mcp_endpoint.clone(),
        client_id: Some(params.client_id.to_string()),
        client_secret: params.client_secret.map(str::to_string),
        access_token: Some(tokens.access_token),
        refresh_token: tokens.refresh_token,
        token_expires_at: tokens.expires_in.map(|secs| now_epoch_secs() + secs),
        scope: tokens.scope,
        account_name: profile.name,
        account_email: profile.email,
        account_id: profile.account_id,
        tenant_id: active_site.as_ref().map(|s| s.id.clone()),
        tenant_name: active_site.as_ref().map(|s| s.name.clone()),
        tenant_url: active_site.as_ref().map(|s| s.url.clone()),
        sites_json,
        status: "connected".to_string(),
        last_error: None,
        updated_at: String::new(),
        created_at: String::new(),
    };

    {
        let conn = crate::diagnostics::lock_db_mutex(
            conn_mutex,
            "atlassian_mcp::complete_atlassian_oauth",
        )?;
        upsert_connector(&conn, &record).map_err(|e| e.to_string())?;
        let saved = get_connector(&conn, CONNECTOR_ID)
            .map_err(|e| e.to_string())?
            .unwrap_or(record);
        Ok(status_from_record(&saved))
    }
}

pub async fn register_atlassian_client_with_endpoints(
    http: &reqwest::Client,
    registration_endpoint: &str,
    redirect_uri: &str,
    endpoints: &AtlassianEndpoints,
) -> Result<DynamicClientResponse, String> {
    let reg_resp = send_reqwest(
        http,
        http.post(registration_endpoint).json(&json!({
            "client_name": "KlingKrunk",
            "redirect_uris": [redirect_uri],
            "grant_types": ["authorization_code", "refresh_token"],
            "response_types": ["code"],
            "token_endpoint_auth_method": "none"
        })),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|e| format!("Dynamic client registration failed: {e}"))?;

    if !reg_resp.status.is_success() {
        let status = reg_resp.status;
        let body = reg_resp.text();
        return Err(format!(
            "Atlassian Dynamic Client Registration returned {status}: {body}"
        ));
    }

    reg_resp
        .json()
        .map_err(|e| format!("Invalid client registration response: {e}"))
}

#[tauri::command]
pub async fn connect_atlassian_mcp(
    app: AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("connect_atlassian_mcp");
    let http = http_state.api.clone();
    let endpoints = AtlassianEndpoints::default();

    let (resource, oauth_meta) = discover_oauth_metadata_with_endpoints(&http, &endpoints).await?;
    let registration_endpoint = oauth_meta.registration_endpoint.ok_or_else(|| {
        "Atlassian MCP OAuth server did not advertise a Dynamic Client Registration endpoint"
            .to_string()
    })?;

    let (listener, port) = bind_loopback_listener(0)?;
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let client_reg = register_atlassian_client_with_endpoints(
        &http,
        &registration_endpoint,
        &redirect_uri,
        &endpoints,
    )
    .await?;

    let code_verifier = random_b64_token(32)?;
    let code_challenge = pkce_challenge_s256(&code_verifier);
    let oauth_state = random_b64_token(24)?;

    let auth_url = build_authorize_url(
        &oauth_meta.authorization_endpoint,
        &[
            ("response_type", "code"),
            ("client_id", &client_reg.client_id),
            ("redirect_uri", &redirect_uri),
            ("code_challenge", &code_challenge),
            ("code_challenge_method", "S256"),
            ("state", &oauth_state),
            ("scope", REQUESTED_SCOPES),
            ("resource", &resource),
        ],
    )?;

    app.opener()
        .open_url(&auth_url, None::<&str>)
        .map_err(|e| format!("Failed to open browser for Atlassian login: {e}"))?;

    let expected_state = oauth_state.clone();
    let code = tauri::async_runtime::spawn_blocking(move || {
        wait_for_oauth_callback(
            listener,
            &expected_state,
            Duration::from_secs(180),
            &ATLASSIAN_CALLBACK_COPY,
        )
    })
    .await
    .map_err(|e| e.to_string())??;

    complete_atlassian_oauth_with_endpoints(
        &http,
        &state.0,
        AtlassianOAuthExchangeParams {
            client_id: &client_reg.client_id,
            client_secret: client_reg.client_secret.as_deref(),
            code: &code,
            redirect_uri: &redirect_uri,
            code_verifier: &code_verifier,
            resource: &resource,
            token_endpoint: &oauth_meta.token_endpoint,
        },
        &endpoints,
    )
    .await
}

#[tauri::command]
pub fn select_atlassian_tenant(
    tenant_id: String,
    state: State<'_, DbState>,
) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("select_atlassian_tenant");
    let conn = state.lock("select_atlassian_tenant")?;
    let rec = get_connector(&conn, CONNECTOR_ID)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Atlassian MCP v2 is not connected".to_string())?;

    let sites: Vec<AtlassianSite> = rec
        .sites_json
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_default();

    let site = sites.iter().find(|s| s.id == tenant_id).ok_or_else(|| {
        format!("Tenant {tenant_id} is not in the connected account's accessible sites")
    })?;

    update_connector_tenant(
        &conn,
        CONNECTOR_ID,
        &site.id,
        Some(&site.name),
        Some(&site.url),
    )
    .map_err(|e| e.to_string())?;

    let updated = get_connector(&conn, CONNECTOR_ID)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Connector disappeared after update".to_string())?;
    Ok(status_from_record(&updated))
}

#[tauri::command]
pub fn disconnect_atlassian_mcp(state: State<'_, DbState>) -> Result<ConnectorStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("disconnect_atlassian_mcp");
    let conn = state.lock("disconnect_atlassian_mcp")?;
    delete_connector(&conn, CONNECTOR_ID).map_err(|e| e.to_string())?;
    Ok(disconnected_status(None))
}

pub async fn search_atlassian_issues_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    query: &str,
    max_results: Option<u32>,
    endpoints: &AtlassianEndpoints,
) -> Result<Vec<JiraIssueSummary>, String> {
    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    let jql = build_jql(query);
    let limit = max_results.unwrap_or(25).clamp(1, 50);

    if tools.contains(TOOL_SEARCH_JIRA_ISSUES_USING_JQL) || tools.is_empty() {
        let cloud_id =
            resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;
        let payload = mcp
            .call_tool(
                TOOL_SEARCH_JIRA_ISSUES_USING_JQL,
                json!({
                    "cloudId": cloud_id,
                    "jql": jql,
                    "maxResults": limit
                }),
            )
            .await?;

        let mut parsed = parse_issue_summary_list(&payload, record.tenant_url.as_deref());
        if !parsed.is_empty() {
            return Ok(parsed);
        }

        // If the account has multiple accessible sites, try the other sites in case
        // the queried project lives on a different Atlassian site.
        let mut sites: Vec<AtlassianSite> = record
            .sites_json
            .as_deref()
            .and_then(|raw| serde_json::from_str(raw).ok())
            .unwrap_or_default();
        if sites.is_empty() {
            sites =
                fetch_accessible_sites(http, &record_token_or_empty(&record), &mut mcp, endpoints)
                    .await;
            if !sites.is_empty() {
                record.sites_json = serde_json::to_string(&sites).ok();
                if let Ok(conn) = crate::diagnostics::lock_db_mutex(
                    conn_mutex,
                    "atlassian_mcp::cache_accessible_sites",
                ) {
                    let _ = upsert_connector(&conn, &record);
                }
            }
        }

        for site in sites.into_iter().filter(|s| s.id != cloud_id).take(5) {
            if let Ok(alt_payload) = mcp
                .call_tool(
                    TOOL_SEARCH_JIRA_ISSUES_USING_JQL,
                    json!({
                        "cloudId": site.id,
                        "jql": jql,
                        "maxResults": limit
                    }),
                )
                .await
            {
                let alt_parsed = parse_issue_summary_list(&alt_payload, Some(&site.url));
                if !alt_parsed.is_empty() {
                    record.tenant_id = Some(site.id);
                    record.tenant_name = Some(site.name);
                    record.tenant_url = Some(site.url);
                    if let Ok(conn) = crate::diagnostics::lock_db_mutex(
                        conn_mutex,
                        "atlassian_mcp::switch_tenant_on_search",
                    ) {
                        let _ = upsert_connector(&conn, &record);
                    }
                    return Ok(alt_parsed);
                }
            }
        }

        eprintln!(
            "[atlassian_mcp] searchJiraIssuesUsingJql returned 0 parsed issues for jql={jql:?}. Raw payload: {payload}"
        );
        parsed.clear();
        return Ok(parsed);
    }

    let payload = if tools.contains("searchAtlassian") {
        mcp.call_tool("searchAtlassian", json!({ "query": query }))
            .await?
    } else if tools.contains("search") {
        mcp.call_tool("search", json!({ "query": query })).await?
    } else {
        return Err(
            "No Jira issue search tool is available on this Atlassian MCP connection".to_string(),
        );
    };

    Ok(parse_issue_summary_list(
        &payload,
        record.tenant_url.as_deref(),
    ))
}

#[tauri::command]
pub async fn search_atlassian_issues(
    query: String,
    max_results: Option<u32>,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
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

fn record_token_or_empty(record: &ConnectorRecord) -> String {
    record.access_token.clone().unwrap_or_default()
}

pub async fn get_atlassian_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    issue_key: &str,
    endpoints: &AtlassianEndpoints,
) -> Result<JiraIssueDetail, String> {
    let trimmed_key = issue_key.trim();
    if trimmed_key.is_empty() {
        return Err("Issue key is required".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;

    let mut resolved_cloud_id: Option<String> = None;
    let payload = if tools.contains(TOOL_GET_JIRA_ISSUE) || tools.is_empty() {
        let cloud_id =
            resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;
        resolved_cloud_id = Some(cloud_id.clone());
        mcp.call_tool(
            TOOL_GET_JIRA_ISSUE,
            json!({
                "cloudId": cloud_id,
                "issueIdOrKey": trimmed_key,
                "view": "evidence"
            }),
        )
        .await?
    } else if tools.contains("fetchAtlassian") {
        mcp.call_tool("fetchAtlassian", json!({ "id": trimmed_key }))
            .await?
    } else if tools.contains("fetch") {
        mcp.call_tool("fetch", json!({ "id": trimmed_key })).await?
    } else {
        return Err(
            "No Jira issue read tool is available on this Atlassian MCP connection".to_string(),
        );
    };

    let mut detail = parse_issue_detail(&payload, trimmed_key, record.tenant_url.as_deref());
    if detail.comments.is_empty()
        && tools.contains(TOOL_LIST_JIRA_ISSUE_COMMENTS)
        && let Some(cloud_id) = resolved_cloud_id
        && parse_issue_comment_total_v2(&payload) > 0
        && let Ok(comments_payload) = mcp
            .call_tool(
                TOOL_LIST_JIRA_ISSUE_COMMENTS,
                json!({
                    "cloudId": cloud_id,
                    "issueIdOrKey": trimmed_key,
                    "maxResults": 50
                }),
            )
            .await
        && let Ok(comments) = parse_jira_issue_comments_v2(&comments_payload)
    {
        detail.comments = comments;
    }
    if detail.summary == "(No summary)" {
        eprintln!(
            "[atlassian_mcp] getJiraIssue returned no summary for {trimmed_key}. Raw payload: {payload}"
        );
    }
    Ok(detail)
}

#[tauri::command]
pub async fn get_atlassian_issue(
    issue_key: String,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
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

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2Project {
    id: String,
    key: String,
    name: String,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2ProjectsResponse {
    values: Vec<AtlassianMcpV2Project>,
    #[serde(rename = "isLast", default)]
    is_last: Option<bool>,
    #[serde(default)]
    total: Option<usize>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2IssueType {
    id: String,
    name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    subtask: Option<bool>,
    #[serde(rename = "hierarchyLevel", default)]
    hierarchy_level: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2IssueTypesResponse {
    #[serde(rename = "issueTypes")]
    issue_types: Vec<AtlassianMcpV2IssueType>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2CreatedIssueResponse {
    key: String,
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2CommentAuthor {
    #[serde(rename = "displayName", default)]
    display_name: Option<String>,
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2Comment {
    #[serde(default)]
    author: Option<AtlassianMcpV2CommentAuthor>,
    #[serde(default)]
    created: Option<String>,
    #[serde(default)]
    body: Value,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2CommentsResponse {
    comments: Vec<AtlassianMcpV2Comment>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2CommentMeta {
    #[serde(default)]
    total: u64,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2IssueCommentCountFields {
    #[serde(default)]
    comment: Option<AtlassianMcpV2CommentMeta>,
}

#[derive(Debug, Deserialize)]
struct AtlassianMcpV2IssueCommentCount {
    #[serde(default)]
    fields: Option<AtlassianMcpV2IssueCommentCountFields>,
}

pub(crate) fn parse_issue_comment_total_v2(val: &Value) -> u64 {
    decode_mcp_v2_json::<AtlassianMcpV2IssueCommentCount>(val, "issue comment count")
        .ok()
        .and_then(|dto| dto.fields)
        .and_then(|fields| fields.comment)
        .map(|c| c.total)
        .unwrap_or(0)
}

fn decode_mcp_v2_json<T: serde::de::DeserializeOwned>(
    val: &Value,
    context: &str,
) -> Result<T, String> {
    let parsed_string;
    let root = match val {
        Value::String(s) => {
            parsed_string = serde_json::from_str::<Value>(s.trim()).map_err(|err| {
                eprintln!(
                    "[atlassian_mcp] Unexpected Atlassian MCP v2 {context} response: {err}. Raw payload: {val}"
                );
                format!("Unexpected Atlassian MCP v2 {context} response: {err}")
            })?;
            &parsed_string
        }
        other => other,
    };
    let target = root
        .get("data")
        .filter(|d| d.is_object() || d.is_array())
        .unwrap_or(root);
    serde_json::from_value::<T>(target.clone()).map_err(|err| {
        eprintln!("[atlassian_mcp] Unexpected Atlassian MCP v2 {context} response: {err}. Raw payload: {val}");
        format!("Unexpected Atlassian MCP v2 {context} response: {err}")
    })
}

pub(crate) fn parse_jira_issue_comments_v2(val: &Value) -> Result<Vec<JiraComment>, String> {
    let parsed: AtlassianMcpV2CommentsResponse = decode_mcp_v2_json(val, "issue comments")?;
    Ok(parsed
        .comments
        .into_iter()
        .filter_map(|c| {
            let body = extract_adf_text(&c.body).trim().to_string();
            if body.is_empty() {
                return None;
            }
            let author = c.author.and_then(|a| {
                crate::text::trim_non_empty(a.display_name.as_deref())
                    .or_else(|| crate::text::trim_non_empty(a.name.as_deref()))
            });
            Some(JiraComment {
                author,
                created: crate::text::trim_non_empty(c.created.as_deref()),
                body,
            })
        })
        .collect())
}

fn select_mcp_tool<'a>(
    tools: &HashSet<String>,
    preferred: &'a str,
    fallback: &'a str,
) -> Option<&'a str> {
    if tools.is_empty() || tools.contains(preferred) {
        Some(preferred)
    } else if tools.contains(fallback) {
        Some(fallback)
    } else {
        None
    }
}

const JIRA_PROJECTS_PAGE_SIZE: usize = 50;
const MAX_JIRA_PROJECT_PAGES: usize = 40;

#[derive(Debug)]
pub(crate) struct JiraProjectsPage {
    pub projects: Vec<JiraProject>,
    pub raw_count: usize,
    pub is_last: Option<bool>,
    pub total: Option<usize>,
}

pub(crate) fn parse_jira_projects_page_v2(val: &Value) -> Result<JiraProjectsPage, String> {
    let parsed: AtlassianMcpV2ProjectsResponse = decode_mcp_v2_json(val, "projects")?;
    let raw_count = parsed.values.len();
    let projects = parsed
        .values
        .into_iter()
        .filter(|p| !p.key.trim().is_empty())
        .map(|p| JiraProject {
            id: p.id,
            key: p.key,
            name: p.name,
        })
        .collect();
    Ok(JiraProjectsPage {
        projects,
        raw_count,
        is_last: parsed.is_last,
        total: parsed.total,
    })
}

pub(crate) fn finalize_jira_projects(projects: Vec<JiraProject>) -> Vec<JiraProject> {
    let mut seen = HashSet::new();
    let mut out: Vec<JiraProject> = projects
        .into_iter()
        .filter(|p| !p.key.trim().is_empty() && seen.insert(p.key.clone()))
        .collect();
    out.sort_by_key(|a| a.name.to_lowercase());
    out
}

fn should_stop_jira_projects_pagination(
    page: &JiraProjectsPage,
    next_start_at: usize,
    added_new: bool,
    page_size: usize,
) -> bool {
    if page.is_last == Some(true) || page.raw_count == 0 || !added_new {
        return true;
    }
    if let Some(total) = page.total {
        return next_start_at >= total;
    }
    if page.is_last == Some(false) {
        return false;
    }
    page.raw_count < page_size
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn parse_jira_projects_v2(val: &Value) -> Result<Vec<JiraProject>, String> {
    let page = parse_jira_projects_page_v2(val)?;
    Ok(finalize_jira_projects(page.projects))
}

pub(crate) fn parse_jira_issue_types_v2(val: &Value) -> Result<Vec<JiraIssueType>, String> {
    let parsed: AtlassianMcpV2IssueTypesResponse = decode_mcp_v2_json(val, "issue types")?;
    let mut seen = HashSet::new();
    Ok(parsed
        .issue_types
        .into_iter()
        .filter(|t| !t.name.trim().is_empty() && seen.insert(t.name.clone()))
        .map(|t| JiraIssueType {
            id: t.id,
            name: t.name,
            description: t.description,
            subtask: t.subtask.unwrap_or_else(|| t.hierarchy_level == Some(-1)),
        })
        .collect())
}

fn is_subtask_issue_type_name(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    lower == "sub-task"
        || lower == "subtask"
        || lower == "sub task"
        || lower.contains("sub-task")
        || lower.contains("subtask")
}

pub(crate) fn select_jira_subtask_issue_type(types: &[JiraIssueType]) -> Option<&str> {
    types
        .iter()
        .find(|t| t.subtask && is_subtask_issue_type_name(&t.name))
        .or_else(|| types.iter().find(|t| t.subtask))
        .or_else(|| types.iter().find(|t| is_subtask_issue_type_name(&t.name)))
        .map(|t| t.name.as_str())
}

pub(crate) fn parse_created_jira_issue_v2(
    val: &Value,
    fallback_summary: &str,
    tenant_url: Option<&str>,
) -> Result<CreatedJiraIssue, String> {
    let parsed: AtlassianMcpV2CreatedIssueResponse = decode_mcp_v2_json(val, "create issue")?;
    if parsed.key.trim().is_empty() {
        eprintln!("[atlassian_mcp] Empty issue key in createJiraIssue v2 response: {val}");
        return Err("Atlassian MCP v2 createJiraIssue response contained an empty key".to_string());
    }
    let url = issue_browse_url(tenant_url, &parsed.key, parsed.url);

    Ok(CreatedJiraIssue {
        key: parsed.key,
        id: parsed.id,
        summary: fallback_summary.to_string(),
        url,
    })
}

pub async fn list_atlassian_projects_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    endpoints: &AtlassianEndpoints,
) -> Result<Vec<JiraProject>, String> {
    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    let tool_name = select_mcp_tool(
        &tools,
        TOOL_LIST_JIRA_PROJECTS,
        TOOL_GET_VISIBLE_JIRA_PROJECTS,
    )
    .ok_or_else(|| {
        format!(
            "The connected Atlassian MCP session does not expose {TOOL_LIST_JIRA_PROJECTS}. You can still type the Jira project key manually."
        )
    })?;

    let mut all_projects = Vec::new();
    let mut seen_keys = HashSet::new();
    let mut start_at: usize = 0;

    for _ in 0..MAX_JIRA_PROJECT_PAGES {
        let payload = mcp
            .call_tool(
                tool_name,
                json!({
                    "cloudId": cloud_id,
                    "action": "create",
                    "startAt": start_at,
                    "maxResults": JIRA_PROJECTS_PAGE_SIZE
                }),
            )
            .await?;

        let page = parse_jira_projects_page_v2(&payload)?;
        let mut added_new = false;
        for project in &page.projects {
            if seen_keys.insert(project.key.clone()) {
                added_new = true;
            }
        }
        let next_start_at = start_at + page.raw_count;
        let stop = should_stop_jira_projects_pagination(
            &page,
            next_start_at,
            added_new,
            JIRA_PROJECTS_PAGE_SIZE,
        );
        all_projects.extend(page.projects);

        if stop {
            break;
        }
        start_at = next_start_at;
    }

    Ok(finalize_jira_projects(all_projects))
}

#[tauri::command]
pub async fn list_atlassian_projects(
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
) -> Result<Vec<JiraProject>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_atlassian_projects");
    list_atlassian_projects_with_endpoints(
        &http_state.api,
        &state.0,
        &AtlassianEndpoints::default(),
    )
    .await
}

pub async fn list_atlassian_issue_types_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_key: &str,
    endpoints: &AtlassianEndpoints,
) -> Result<Vec<JiraIssueType>, String> {
    let trimmed_key = project_key.trim();
    if trimmed_key.is_empty() {
        return Err("Jira project key is required".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    let tool_name = select_mcp_tool(
        &tools,
        TOOL_LIST_JIRA_ISSUE_TYPES_METADATA,
        TOOL_GET_JIRA_ISSUE_TYPES_METADATA,
    )
    .ok_or_else(|| {
        format!(
            "The connected Atlassian MCP session does not expose {TOOL_LIST_JIRA_ISSUE_TYPES_METADATA}. You can still type the issue type manually."
        )
    })?;

    let payload = mcp
        .call_tool(
            tool_name,
            json!({
                "cloudId": cloud_id,
                "projectIdOrKey": trimmed_key
            }),
        )
        .await?;

    parse_jira_issue_types_v2(&payload)
}

#[tauri::command]
pub async fn list_atlassian_issue_types(
    project_key: String,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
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

async fn call_create_jira_issue_v2(
    mcp: &mut McpClient,
    cloud_id: &str,
    params: CreateAtlassianIssueParams<'_>,
    parent_key: Option<&str>,
    tenant_url: Option<&str>,
) -> Result<CreatedJiraIssue, String> {
    let mut args = json!({
        "cloudId": cloud_id,
        "projectKey": params.project_key.trim(),
        "issueType": params.issue_type_name.trim(),
        "summary": params.summary.trim(),
        "description": params.description,
        "contentFormat": "markdown",
    });
    if let Some(obj) = args.as_object_mut() {
        if !params.labels.is_empty() {
            obj.insert("labels".to_string(), json!(params.labels));
        }
        if let Some(parent) = parent_key
            && !parent.trim().is_empty()
        {
            obj.insert("parent".to_string(), json!(parent.trim()));
        }
    }

    let payload = mcp
        .call_tool(TOOL_CREATE_JIRA_ISSUE, args)
        .await
        .map_err(|err| {
        if err.to_lowercase().contains("forbidden") || err.to_lowercase().contains("scope") {
            format!(
                "{err}. Try disconnecting and reconnecting Atlassian MCP v2 in Settings → Connectors to grant Jira write access."
            )
        } else {
            err
        }
    })?;

    parse_created_jira_issue_v2(&payload, params.summary.trim(), tenant_url)
}

async fn resolve_jira_subtask_type_for_project(
    mcp: &mut McpClient,
    tools: &HashSet<String>,
    cloud_id: &str,
    project_key: &str,
) -> Result<String, String> {
    let tool_name = select_mcp_tool(
        tools,
        TOOL_LIST_JIRA_ISSUE_TYPES_METADATA,
        TOOL_GET_JIRA_ISSUE_TYPES_METADATA,
    );
    let Some(tool_name) = tool_name else {
        return Ok("Sub-task".to_string());
    };
    let payload = mcp
        .call_tool(
            tool_name,
            json!({
                "cloudId": cloud_id,
                "projectIdOrKey": project_key
            }),
        )
        .await?;
    let types = parse_jira_issue_types_v2(&payload)?;
    select_jira_subtask_issue_type(&types)
        .map(str::to_string)
        .ok_or_else(|| {
            format!("Jira project {project_key} does not have a sub-task issue type configured.")
        })
}

pub async fn create_atlassian_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: CreateAtlassianIssueParams<'_>,
    endpoints: &AtlassianEndpoints,
) -> Result<CreatedJiraIssue, String> {
    let project_key = params.project_key.trim();
    let issue_type_name = params.issue_type_name.trim();
    let summary = params.summary.trim();
    if project_key.is_empty() {
        return Err("Jira project key is required".to_string());
    }
    if issue_type_name.is_empty() {
        return Err("Jira issue type is required".to_string());
    }
    if summary.is_empty() {
        return Err("Issue title is required".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    if !tools.is_empty() && !tools.contains(TOOL_CREATE_JIRA_ISSUE) {
        return Err(
            "Atlassian MCP does not have permission to create Jira issues. Please disconnect and reconnect Atlassian MCP v2 in Settings → Connectors to grant write access."
                .to_string(),
        );
    }

    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;
    call_create_jira_issue_v2(
        &mut mcp,
        &cloud_id,
        CreateAtlassianIssueParams {
            project_key,
            issue_type_name,
            summary,
            description: params.description,
            labels: params.labels,
        },
        None,
        record.tenant_url.as_deref(),
    )
    .await
}

pub async fn create_atlassian_issue_with_subtasks_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: CreateAtlassianIssueWithSubtasksParams<'_>,
    endpoints: &AtlassianEndpoints,
) -> Result<CreatedJiraIssueWithSubtasks, String> {
    let project_key = params.project_key.trim();
    let issue_type_name = params.issue_type_name.trim();
    let summary = params.summary.trim();
    if project_key.is_empty() {
        return Err("Jira project key is required".to_string());
    }
    if issue_type_name.is_empty() {
        return Err("Jira issue type is required".to_string());
    }
    if summary.is_empty() {
        return Err("Issue title is required".to_string());
    }
    for (idx, sub) in params.subtasks.iter().enumerate() {
        if sub.title.trim().is_empty() {
            return Err(format!("Sub-task {} title cannot be empty", idx + 1));
        }
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    if !tools.is_empty() && !tools.contains(TOOL_CREATE_JIRA_ISSUE) {
        return Err(
            "Atlassian MCP does not have permission to create Jira issues. Please disconnect and reconnect Atlassian MCP v2 in Settings → Connectors to grant write access."
                .to_string(),
        );
    }

    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;
    let subtask_type_name = if params.subtasks.is_empty() {
        String::new()
    } else {
        resolve_jira_subtask_type_for_project(&mut mcp, &tools, &cloud_id, project_key).await?
    };

    let main_issue = call_create_jira_issue_v2(
        &mut mcp,
        &cloud_id,
        CreateAtlassianIssueParams {
            project_key,
            issue_type_name,
            summary,
            description: params.description,
            labels: params.labels,
        },
        None,
        record.tenant_url.as_deref(),
    )
    .await?;

    let mut subtasks = Vec::with_capacity(params.subtasks.len());
    let mut failed_subtasks = Vec::new();
    for (index, sub) in params.subtasks.iter().enumerate() {
        let sub_title = sub.title.trim();
        match call_create_jira_issue_v2(
            &mut mcp,
            &cloud_id,
            CreateAtlassianIssueParams {
                project_key,
                issue_type_name: &subtask_type_name,
                summary: sub_title,
                description: &sub.description,
                labels: params.labels,
            },
            Some(&main_issue.key),
            record.tenant_url.as_deref(),
        )
        .await
        {
            Ok(created_sub) => subtasks.push(created_sub),
            Err(error) => failed_subtasks.push(crate::issue_draft::FailedSubtaskCreation {
                index,
                title: sub_title.to_string(),
                error,
            }),
        }
    }

    Ok(CreatedJiraIssueWithSubtasks {
        main_issue,
        subtasks,
        failed_subtasks,
    })
}

#[derive(Debug, Deserialize)]
struct JiraTransitionToDto {
    name: String,
}

#[derive(Debug, Deserialize)]
struct JiraTransitionDto {
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    to: Option<JiraTransitionToDto>,
}

#[derive(Debug, Deserialize)]
struct JiraTransitionsResponseDto {
    #[serde(default)]
    transitions: Vec<JiraTransitionDto>,
}

#[derive(Debug, Deserialize)]
struct JiraStatusDto {
    name: String,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum JiraStatusesResponseDto {
    List(Vec<JiraStatusDto>),
    Wrapped {
        #[serde(default)]
        statuses: Vec<JiraStatusDto>,
        #[serde(default)]
        values: Vec<JiraStatusDto>,
    },
}

#[derive(Debug, Deserialize)]
struct JiraSearchStatusFieldsDto {
    #[serde(default)]
    status: Option<JiraStatusDto>,
}

#[derive(Debug, Deserialize)]
struct JiraSearchStatusIssueDto {
    #[serde(default)]
    fields: Option<JiraSearchStatusFieldsDto>,
}

#[derive(Debug, Deserialize)]
struct JiraSearchStatusResponseDto {
    #[serde(default)]
    issues: Vec<JiraSearchStatusIssueDto>,
}

pub(crate) fn parse_jira_transitions_v2(val: &Value) -> Result<Vec<(String, String)>, String> {
    let parsed: JiraTransitionsResponseDto = decode_mcp_v2_json(val, "issue transitions")?;
    Ok(parsed
        .transitions
        .into_iter()
        .filter_map(|t| {
            let id = t.id.trim().to_string();
            if id.is_empty() {
                return None;
            }
            let status_name = t.to.map(|to| to.name).unwrap_or(t.name).trim().to_string();
            if status_name.is_empty() {
                return None;
            }
            Some((id, status_name))
        })
        .collect())
}

pub(crate) fn parse_jira_statuses_v2(val: &Value) -> Result<Vec<String>, String> {
    let parsed: JiraStatusesResponseDto = decode_mcp_v2_json(val, "jira statuses")?;
    let raw = match parsed {
        JiraStatusesResponseDto::List(items) => items,
        JiraStatusesResponseDto::Wrapped { statuses, values } => {
            if !statuses.is_empty() {
                statuses
            } else {
                values
            }
        }
    };
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in raw {
        let name = item.name.trim().to_string();
        if !name.is_empty() && seen.insert(name.to_ascii_lowercase()) {
            out.push(name);
        }
    }
    Ok(out)
}

pub(crate) fn parse_jira_statuses_from_search_v2(val: &Value) -> Result<Vec<String>, String> {
    let parsed: JiraSearchStatusResponseDto = decode_mcp_v2_json(val, "jira status search")?;
    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for issue in parsed.issues {
        if let Some(name) = issue
            .fields
            .and_then(|f| f.status)
            .map(|s| s.name.trim().to_string())
            .filter(|s| !s.is_empty())
            && seen.insert(name.to_ascii_lowercase())
        {
            out.push(name);
        }
    }
    out.sort_by_key(|a| a.to_ascii_lowercase());
    Ok(out)
}

fn map_jira_write_error(err: String) -> String {
    let lower = err.to_ascii_lowercase();
    if lower.contains("forbidden") || lower.contains("scope") {
        format!(
            "{err}. Try disconnecting and reconnecting Atlassian MCP v2 in Settings → Connectors to grant Jira write access."
        )
    } else {
        err
    }
}

pub async fn list_atlassian_statuses_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    endpoints: &AtlassianEndpoints,
) -> Result<Vec<String>, String> {
    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    if let Some(status_tool) =
        select_mcp_tool(&tools, TOOL_LIST_JIRA_STATUSES, TOOL_GET_JIRA_STATUSES)
        && tools.contains(status_tool)
    {
        let payload = mcp
            .call_tool(status_tool, json!({ "cloudId": cloud_id }))
            .await?;
        return parse_jira_statuses_v2(&payload);
    }

    if tools.is_empty() || tools.contains(TOOL_SEARCH_JIRA_ISSUES_USING_JQL) {
        let payload = mcp
            .call_tool(
                TOOL_SEARCH_JIRA_ISSUES_USING_JQL,
                json!({
                    "cloudId": cloud_id,
                    "jql": "ORDER BY updated DESC",
                    "maxResults": 50,
                    "fields": ["status"]
                }),
            )
            .await?;
        return parse_jira_statuses_from_search_v2(&payload);
    }

    Err("The connected Atlassian MCP session does not expose Jira status listing or JQL search tools.".to_string())
}

pub async fn update_atlassian_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    issue_key: &str,
    target_status: &str,
    assign_to_me: bool,
    endpoints: &AtlassianEndpoints,
) -> Result<crate::issue_update::IssueUpdateOutcome, String> {
    let trimmed_key = issue_key.trim();
    if trimmed_key.is_empty() {
        return Err("Jira issue key is required for issue update".to_string());
    }
    let trimmed_status = target_status.trim();
    if trimmed_status.is_empty() {
        return Err("Target Jira status cannot be empty".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    if !tools.is_empty() && !tools.contains(TOOL_TRANSITION_JIRA_ISSUE) {
        return Err(
            "Atlassian MCP does not have permission to transition Jira issues. Please disconnect and reconnect Atlassian MCP v2 in Settings → Connectors to grant write access."
                .to_string(),
        );
    }

    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    let transitions_payload = mcp
        .call_tool(
            TOOL_GET_TRANSITIONS_FOR_JIRA_ISSUE,
            json!({
                "cloudId": cloud_id,
                "issueIdOrKey": trimmed_key,
            }),
        )
        .await?;
    let transitions = parse_jira_transitions_v2(&transitions_payload)?;
    let (transition_id, matched_status) = transitions
        .iter()
        .find(|(_, name)| name.eq_ignore_ascii_case(trimmed_status))
        .cloned()
        .ok_or_else(|| {
            let available: Vec<&str> = transitions.iter().map(|(_, n)| n.as_str()).collect();
            format!(
                "No Jira transition to status '{trimmed_status}' found for {trimmed_key}. Available transitions: [{}]",
                available.join(", ")
            )
        })?;

    mcp.call_tool(
        TOOL_TRANSITION_JIRA_ISSUE,
        json!({
            "cloudId": cloud_id,
            "issueIdOrKey": trimmed_key,
            "transition": { "id": transition_id }
        }),
    )
    .await
    .map_err(map_jira_write_error)?;

    let mut assigned_user: Option<String> = None;
    if assign_to_me {
        if !tools.is_empty() && !tools.contains(TOOL_EDIT_JIRA_ISSUE) {
            return Err(
                "Atlassian MCP does not expose editJiraIssue to assign the Jira issue.".to_string(),
            );
        }
        let account_id = if let Some(id) = record
            .account_id
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            id.to_string()
        } else {
            let profile = fetch_user_profile(&mut mcp, &tools, Some(&cloud_id)).await;
            profile
                .account_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string)
                .ok_or_else(|| {
                    "Could not determine current Atlassian user account ID for assignment."
                        .to_string()
                })?
        };
        mcp.call_tool(
            TOOL_EDIT_JIRA_ISSUE,
            json!({
                "cloudId": cloud_id,
                "issueIdOrKey": trimmed_key,
                "fields": {
                    "assignee": { "accountId": account_id }
                }
            }),
        )
        .await
        .map_err(map_jira_write_error)?;
        assigned_user = record
            .account_name
            .clone()
            .or_else(|| record.account_email.clone())
            .or(Some(account_id));
    }

    let details = match assigned_user.as_deref() {
        Some(user) => {
            format!("Updated Jira issue {trimmed_key} to '{matched_status}' and assigned to {user}")
        }
        None => format!("Updated Jira issue {trimmed_key} to '{matched_status}'"),
    };
    Ok(crate::issue_update::IssueUpdateOutcome {
        provider: crate::issue_update::ISSUE_SOURCE_JIRA.to_string(),
        issue_key: trimmed_key.to_string(),
        status: matched_status,
        assigned_user,
        details,
    })
}

const JIRA_EDIT_PERMISSION_ERROR: &str = "Atlassian MCP does not have permission to edit Jira issues. Please disconnect and reconnect Atlassian MCP v2 in Settings → Connectors to grant write access.";

pub async fn update_atlassian_issue_content_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: UpdateAtlassianIssueContentParams<'_>,
    endpoints: &AtlassianEndpoints,
) -> Result<UpdatedJiraIssue, String> {
    let trimmed_key = params.issue_key.trim();
    if trimmed_key.is_empty() {
        return Err("Jira issue key is required for issue update".to_string());
    }
    let summary = params.summary.trim();
    if summary.is_empty() {
        return Err("Issue title is required".to_string());
    }

    let mut record = ensure_valid_access_token(http, conn_mutex, endpoints).await?;
    if record.scope.is_some() && !has_jira_write_scope(record.scope.as_deref()) {
        return Err(JIRA_EDIT_PERMISSION_ERROR.to_string());
    }
    let access_token = record
        .access_token
        .clone()
        .ok_or_else(|| "Missing Atlassian access token".to_string())?;

    let (mut mcp, tools) =
        connect_atlassian_mcp_session(http.clone(), access_token, endpoints).await?;
    if !tools.is_empty() && !tools.contains(TOOL_EDIT_JIRA_ISSUE) {
        return Err(JIRA_EDIT_PERMISSION_ERROR.to_string());
    }

    let cloud_id =
        resolve_cloud_id(http, &mut mcp, &tools, &mut record, conn_mutex, endpoints).await?;

    mcp.call_tool(
        TOOL_EDIT_JIRA_ISSUE,
        json!({
            "cloudId": cloud_id,
            "issueIdOrKey": trimmed_key,
            "fields": {
                "summary": summary,
                "description": params.description,
            }
        }),
    )
    .await
    .map_err(map_jira_write_error)?;

    let url = crate::text::trim_non_empty(record.tenant_url.as_deref())
        .map(|base| format!("{}/browse/{trimmed_key}", base.trim_end_matches('/')));

    Ok(UpdatedJiraIssue {
        key: trimmed_key.to_string(),
        summary: summary.to_string(),
        url,
    })
}

#[tauri::command]
pub async fn update_atlassian_issue_content(
    issue_key: String,
    summary: String,
    description: String,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
) -> Result<UpdatedJiraIssue, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_atlassian_issue_content");
    update_atlassian_issue_content_with_endpoints(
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

#[tauri::command]
pub async fn create_atlassian_issue(
    project_key: String,
    issue_type_name: String,
    summary: String,
    description: String,
    labels: Vec<String>,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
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

#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_atlassian_issue_with_subtasks(
    project_key: String,
    issue_type_name: String,
    summary: String,
    description: String,
    labels: Vec<String>,
    subtasks: Vec<crate::issue_draft::SubtaskDraft>,
    state: State<'_, DbState>,
    http_state: State<'_, crate::HttpClientState>,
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp_client::parse_mcp_response;

    #[test]
    fn test_build_jql_variants() {
        assert_eq!(build_jql(""), "updated >= -30d ORDER BY updated DESC");
        assert_eq!(build_jql("   "), "updated >= -30d ORDER BY updated DESC");
        assert_eq!(build_jql("SF-42"), "key = \"SF-42\"");
        assert_eq!(
            build_jql("project = SF AND status != Done"),
            "project = SF AND status != Done"
        );
        assert_eq!(
            build_jql("login \"error\""),
            "text ~ \"login \\\"error\\\"\" ORDER BY updated DESC"
        );
    }

    #[test]
    fn test_parse_mcp_response_json_and_sse() {
        let json_body = r#"{"jsonrpc":"2.0","id":2,"result":{"tools":[{"name":"getJiraIssue"}]}}"#;
        let parsed = parse_mcp_response("application/json", json_body, Some(2)).unwrap();
        assert_eq!(parsed["tools"][0]["name"], "getJiraIssue");

        let sse_body =
            "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"ok\":true}}\n\n";
        let parsed_sse = parse_mcp_response("text/event-stream", sse_body, Some(3)).unwrap();
        assert_eq!(parsed_sse["ok"], true);

        let err_body =
            r#"{"jsonrpc":"2.0","id":4,"error":{"code":-32001,"message":"Unauthorized"}}"#;
        let err = parse_mcp_response("application/json", err_body, Some(4)).unwrap_err();
        assert!(err.contains("Unauthorized"));
    }

    #[test]
    fn test_extract_adf_text() {
        let adf = json!({
            "type": "doc",
            "content": [
                {
                    "type": "paragraph",
                    "content": [
                        { "type": "text", "text": "Hello " },
                        { "type": "text", "text": "world" }
                    ]
                },
                {
                    "type": "bulletList",
                    "content": [
                        {
                            "type": "listItem",
                            "content": [{ "type": "text", "text": "First item" }]
                        }
                    ]
                }
            ]
        });
        assert_eq!(extract_adf_text(&adf), "Hello world\n- First item");
    }

    #[test]
    fn test_extract_adf_markdown_formatting() {
        let adf = json!({
            "type": "doc",
            "content": [
                {
                    "type": "heading",
                    "attrs": { "level": 2 },
                    "content": [{ "type": "text", "text": "Acceptance Criteria" }]
                },
                {
                    "type": "paragraph",
                    "content": [
                        { "type": "text", "text": "Must support " },
                        { "type": "text", "text": "bold", "marks": [{ "type": "strong" }] },
                        { "type": "text", "text": ", " },
                        { "type": "text", "text": "italic", "marks": [{ "type": "em" }] },
                        { "type": "text", "text": ", " },
                        { "type": "text", "text": "code", "marks": [{ "type": "code" }] },
                        { "type": "text", "text": ", and " },
                        {
                            "type": "text",
                            "text": "links",
                            "marks": [{ "type": "link", "attrs": { "href": "https://example.com" } }]
                        }
                    ]
                },
                {
                    "type": "orderedList",
                    "content": [
                        { "type": "listItem", "content": [{ "type": "text", "text": "Step one" }] },
                        { "type": "listItem", "content": [{ "type": "text", "text": "Step two" }] }
                    ]
                },
                {
                    "type": "blockquote",
                    "content": [
                        { "type": "paragraph", "content": [{ "type": "text", "text": "Quoted note" }] }
                    ]
                },
                {
                    "type": "codeBlock",
                    "attrs": { "language": "rust" },
                    "content": [{ "type": "text", "text": "fn main() {}" }]
                },
                { "type": "rule" }
            ]
        });
        assert_eq!(
            extract_adf_text(&adf),
            "## Acceptance Criteria\nMust support **bold**, *italic*, `code`, and [links](https://example.com)\n1. Step one\n2. Step two\n> Quoted note\n```rust\nfn main() {}\n```\n---"
        );
    }

    #[test]
    fn test_parse_issue_summary_and_detail() {
        let search_payload = json!({
            "issues": [
                {
                    "key": "SF-101",
                    "fields": {
                        "summary": "Add Atlassian MCP v2 connector",
                        "status": { "name": "In Progress" },
                        "priority": { "name": "High" },
                        "issuetype": { "name": "Task" },
                        "assignee": { "displayName": "Kamil" },
                        "updated": "2026-11-21T10:00:00Z"
                    }
                }
            ]
        });

        let list = parse_issue_summary_list(&search_payload, Some("https://acme.atlassian.net"));
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].key, "SF-101");
        assert_eq!(list[0].status.as_deref(), Some("In Progress"));
        assert_eq!(
            list[0].url.as_deref(),
            Some("https://acme.atlassian.net/browse/SF-101")
        );

        let detail_payload = json!({
            "key": "SF-101",
            "fields": {
                "summary": "Add Atlassian MCP v2 connector",
                "status": { "name": "In Progress" },
                "reporter": { "displayName": "Ada" },
                "labels": ["mcp", "jira"],
                "description": {
                    "type": "doc",
                    "content": [{ "type": "paragraph", "content": [{ "type": "text", "text": "Implement OAuth 2.1 + DCR." }] }]
                },
                "comment": {
                    "comments": [
                        {
                            "author": { "displayName": "Ada" },
                            "created": "2026-11-21T11:00:00Z",
                            "body": "Looks good!"
                        }
                    ]
                }
            }
        });

        let detail = parse_issue_detail(
            &detail_payload,
            "SF-101",
            Some("https://acme.atlassian.net"),
        );
        assert_eq!(detail.key, "SF-101");
        assert_eq!(detail.description, "Implement OAuth 2.1 + DCR.");
        assert_eq!(detail.labels, vec!["mcp", "jira"]);
        assert_eq!(detail.comments.len(), 1);
        assert_eq!(detail.comments[0].body, "Looks good!");
    }

    #[test]
    fn test_parse_issue_summary_parent_subtask_and_backward_compat_deserialization() {
        let payload = json!({
            "issues": [
                {
                    "key": "SF-101",
                    "fields": {
                        "summary": "Parent story",
                        "status": { "name": "In Progress" },
                        "issuetype": { "name": "Story", "subtask": false },
                        "parent": { "key": "SF-1" }
                    }
                },
                {
                    "key": "SF-102",
                    "fields": {
                        "summary": "Child sub-task",
                        "status": { "name": "To Do" },
                        "issuetype": { "name": "Sub-task", "subtask": true },
                        "parent": { "key": " SF-101 " }
                    }
                },
                {
                    "key": "SF-103",
                    "fields": {
                        "summary": "Sub-task with blank parent",
                        "issuetype": { "name": "Sub-task", "subtask": true },
                        "parent": { "key": "   " }
                    }
                }
            ]
        });

        let list = parse_issue_summary_list(&payload, Some("https://acme.atlassian.net"));
        assert_eq!(list.len(), 3);

        assert_eq!(list[0].key, "SF-101");
        assert_eq!(list[0].parent_key.as_deref(), Some("SF-1"));
        assert!(!list[0].is_subtask);

        assert_eq!(list[1].key, "SF-102");
        assert_eq!(list[1].parent_key.as_deref(), Some("SF-101"));
        assert!(list[1].is_subtask);

        assert_eq!(list[2].key, "SF-103");
        assert_eq!(list[2].parent_key, None);
        assert!(list[2].is_subtask);

        // Existing serialized payload without parent_key / is_subtask deserializes with defaults
        let legacy_json = r#"{
            "key": "SF-99",
            "summary": "Legacy issue",
            "status": "Open",
            "priority": null,
            "issue_type": "Task",
            "assignee": null,
            "updated": null,
            "url": null
        }"#;
        let deserialized: JiraIssueSummary = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(deserialized.key, "SF-99");
        assert_eq!(deserialized.parent_key, None);
        assert!(!deserialized.is_subtask);
    }

    #[test]
    fn test_has_jira_write_scope() {
        assert!(!has_jira_write_scope(None));
        assert!(!has_jira_write_scope(Some(
            "read:me read:jira:agent-interface"
        )));
        assert!(has_jira_write_scope(Some(REQUESTED_SCOPES)));
        assert!(has_jira_write_scope(Some("read:me write:jira-work")));
    }

    #[test]
    fn test_parse_jira_projects_issue_types_and_created_issue() {
        let projects_val = json!({
            "values": [
                { "id": "10002", "key": "WEB", "name": "Web App" },
                { "id": "10001", "key": "API", "name": "API Core" },
                { "id": "10001", "key": "API", "name": "API Core Duplicate" }
            ]
        });
        let projects = parse_jira_projects_v2(&projects_val).unwrap();
        assert_eq!(projects.len(), 2);
        assert_eq!(projects[0].key, "API");
        assert_eq!(projects[1].key, "WEB");
        assert!(parse_jira_projects_v2(&json!("not valid json")).is_err());

        let types_val = json!({
            "issueTypes": [
                { "id": "10010", "name": "Story", "description": "User story" },
                { "id": "10011", "name": "Bug" }
            ]
        });
        let types = parse_jira_issue_types_v2(&types_val).unwrap();
        assert_eq!(types.len(), 2);
        assert_eq!(types[0].name, "Story");
        assert_eq!(types[1].name, "Bug");
        assert!(parse_jira_issue_types_v2(&json!({"unexpected": []})).is_err());

        let created_val = json!({
            "id": "55555",
            "key": "WEB-42",
            "self": "https://api.atlassian.com/ex/jira/abc/rest/api/3/issue/55555"
        });
        let created = parse_created_jira_issue_v2(
            &created_val,
            "Fix login redirect",
            Some("https://acme.atlassian.net"),
        )
        .unwrap();
        assert_eq!(created.key, "WEB-42");
        assert_eq!(created.id.as_deref(), Some("55555"));
        assert_eq!(created.summary, "Fix login redirect");
        assert_eq!(
            created.url.as_deref(),
            Some("https://acme.atlassian.net/browse/WEB-42")
        );
        assert!(parse_created_jira_issue_v2(&json!({"id": "55555"}), "Missing key", None).is_err());

        // Wrapped {"data": ...} responses from live Atlassian MCP v2
        let wrapped_projects = json!({ "data": projects_val });
        assert_eq!(parse_jira_projects_v2(&wrapped_projects).unwrap().len(), 2);

        let wrapped_types = json!({ "data": types_val });
        assert_eq!(parse_jira_issue_types_v2(&wrapped_types).unwrap().len(), 2);

        let wrapped_created = json!({ "data": created_val });
        assert_eq!(
            parse_created_jira_issue_v2(&wrapped_created, "Fix login redirect", None)
                .unwrap()
                .key,
            "WEB-42"
        );

        let wrapped_comments = json!({
            "data": {
                "comments": [
                    {
                        "author": { "displayName": "Ada" },
                        "created": "2026-11-30T10:00:00Z",
                        "body": "Looks ready"
                    }
                ]
            }
        });
        let comments = parse_jira_issue_comments_v2(&wrapped_comments).unwrap();
        assert_eq!(comments.len(), 1);
        assert_eq!(comments[0].author.as_deref(), Some("Ada"));
        assert_eq!(comments[0].body, "Looks ready");
    }

    #[test]
    fn test_parse_sites_and_user_info_v2() {
        let mcp_v2_sites = json!({
            "data": {
                "resources": [
                    {
                        "cloudId": "0535719f-9e88-424d-8b09-fafa17f84d60",
                        "url": "https://livechatinc.atlassian.net/",
                        "products": [{ "id": "jira", "access": "read-write" }]
                    }
                ]
            }
        });
        let sites = parse_sites_v2(&mcp_v2_sites).unwrap();
        assert_eq!(sites.len(), 1);
        assert_eq!(sites[0].id, "0535719f-9e88-424d-8b09-fafa17f84d60");
        assert_eq!(sites[0].url, "https://livechatinc.atlassian.net");
        assert_eq!(sites[0].name, "https://livechatinc.atlassian.net");

        let rest_sites = json!([
            { "id": "cloud-1", "name": "Acme", "url": "https://acme.atlassian.net" }
        ]);
        let rest_parsed = parse_sites_v2(&rest_sites).unwrap();
        assert_eq!(rest_parsed[0].name, "Acme");

        assert!(parse_sites_v2(&json!([])).unwrap().is_empty());
        assert!(parse_sites_v2(&json!({ "unexpected": true })).is_err());
        assert!(parse_sites_v2(&json!([{ "name": "missing-id" }])).is_err());

        let user_info = json!({ "data": { "accountId": "5bb1da939ba2930990f8081e" } });
        let profile = parse_user_info_v2(&user_info).unwrap();
        assert_eq!(profile.name, None);
        assert_eq!(profile.email, None);
        assert_eq!(
            profile.account_id.as_deref(),
            Some("5bb1da939ba2930990f8081e")
        );

        let current_user = json!({
            "data": {
                "accountId": "5bb1da939ba2930990f8081e",
                "displayName": "Ada Lovelace",
                "emailAddress": "ada@acme.test"
            }
        });
        let profile = parse_user_info_v2(&current_user).unwrap();
        assert_eq!(profile.name.as_deref(), Some("Ada Lovelace"));
        assert_eq!(profile.email.as_deref(), Some("ada@acme.test"));
        assert_eq!(
            profile.account_id.as_deref(),
            Some("5bb1da939ba2930990f8081e")
        );

        assert!(parse_user_info_v2(&json!({ "unexpected": true })).is_err());
        assert!(parse_user_info_v2(&json!({ "data": {} })).is_err());
    }

    #[test]
    fn test_parse_issue_comment_total_v2() {
        let wrapped = json!({ "data": { "fields": { "comment": { "total": 3 } } } });
        assert_eq!(parse_issue_comment_total_v2(&wrapped), 3);

        let stringified = json!(r#"{"data":{"fields":{"comment":{"total":2}}}}"#);
        assert_eq!(parse_issue_comment_total_v2(&stringified), 2);

        let without_comment = json!({ "data": { "fields": {} } });
        assert_eq!(parse_issue_comment_total_v2(&without_comment), 0);
    }

    #[test]
    fn test_jira_projects_pagination_metadata_and_stopping() {
        let first_page_val = json!({
            "data": {
                "isLast": false,
                "startAt": 0,
                "maxResults": 50,
                "total": 52,
                "values": [
                    { "id": "10002", "key": "WEB", "name": "Web App" },
                    { "id": "10001", "key": "API", "name": "API Core" }
                ]
            }
        });
        let first_page = parse_jira_projects_page_v2(&first_page_val).unwrap();
        assert_eq!(first_page.raw_count, 2);
        assert_eq!(first_page.is_last, Some(false));
        assert_eq!(first_page.total, Some(52));
        assert!(!should_stop_jira_projects_pagination(
            &first_page,
            2,
            true,
            50
        ));
        // Stops if no new keys were added (e.g. server ignored startAt)
        assert!(should_stop_jira_projects_pagination(
            &first_page,
            2,
            false,
            50
        ));
        // Stops when next_start_at reaches total
        assert!(should_stop_jira_projects_pagination(
            &first_page,
            52,
            true,
            50
        ));

        let last_page_val = json!({
            "data": {
                "isLast": true,
                "values": [
                    { "id": "10003", "key": "OPS", "name": "Operations" }
                ]
            }
        });
        let last_page = parse_jira_projects_page_v2(&last_page_val).unwrap();
        assert!(should_stop_jira_projects_pagination(
            &last_page, 53, true, 50
        ));

        // Omitted pagination fields: stops when raw_count < page_size, continues when == page_size
        let minimal_page = parse_jira_projects_page_v2(&json!({
            "values": [{ "id": "10004", "key": "DOC", "name": "Docs" }]
        }))
        .unwrap();
        assert!(should_stop_jira_projects_pagination(
            &minimal_page,
            1,
            true,
            50
        ));
        assert!(!should_stop_jira_projects_pagination(
            &minimal_page,
            1,
            true,
            1
        ));
    }

    #[test]
    fn test_finalize_jira_projects_dedupes_and_sorts_across_pages() {
        let finalized = finalize_jira_projects(vec![
            JiraProject {
                id: "1".into(),
                key: "ZEB".into(),
                name: "Zebra".into(),
            },
            JiraProject {
                id: "2".into(),
                key: "alp".into(),
                name: "alpha".into(),
            },
            JiraProject {
                id: "1".into(),
                key: "ZEB".into(),
                name: "Zebra Duplicate".into(),
            },
            JiraProject {
                id: "3".into(),
                key: "   ".into(),
                name: "Blank Key".into(),
            },
        ]);
        assert_eq!(finalized.len(), 2);
        assert_eq!(finalized[0].key, "alp");
        assert_eq!(finalized[1].key, "ZEB");
    }

    #[test]
    fn test_parse_jira_transitions_and_statuses_v2() {
        let transitions_val = json!({
            "transitions": [
                { "id": "11", "name": "Start Progress", "to": { "name": "In Progress" } },
                { "id": "21", "name": "Done", "to": { "name": "Done" } }
            ]
        });
        let transitions = parse_jira_transitions_v2(&transitions_val).unwrap();
        assert_eq!(
            transitions,
            vec![
                ("11".to_string(), "In Progress".to_string()),
                ("21".to_string(), "Done".to_string()),
            ]
        );

        let statuses_val = json!([
            { "name": "To Do" },
            { "name": "In Progress" },
            { "name": "in progress" },
            { "name": "Done" }
        ]);
        assert_eq!(
            parse_jira_statuses_v2(&statuses_val).unwrap(),
            vec!["To Do", "In Progress", "Done"]
        );

        let search_val = json!({
            "issues": [
                { "fields": { "status": { "name": "In Review" } } },
                { "fields": { "status": { "name": "Done" } } },
                { "fields": { "status": { "name": "in review" } } }
            ]
        });
        assert_eq!(
            parse_jira_statuses_from_search_v2(&search_val).unwrap(),
            vec!["Done", "In Review"]
        );

        assert!(parse_jira_transitions_v2(&json!("not-json")).is_err());
    }

    #[test]
    fn test_update_atlassian_issue_and_list_statuses_with_endpoints() {
        use crate::db::{ConnectorRecord, init_schema, upsert_connector};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let rec = ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(REQUESTED_SCOPES.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok-1".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let calls_ref = calls.clone();
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let calls_ref = calls_ref.clone();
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
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "tools": [
                                { "name": TOOL_GET_TRANSITIONS_FOR_JIRA_ISSUE },
                                { "name": TOOL_TRANSITION_JIRA_ISSUE },
                                { "name": TOOL_EDIT_JIRA_ISSUE },
                                { "name": TOOL_SEARCH_JIRA_ISSUES_USING_JQL }
                            ]
                        }
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        calls_ref.lock().unwrap().push((tool.clone(), args));
                        let content_json = match tool.as_str() {
                            t if t == TOOL_GET_TRANSITIONS_FOR_JIRA_ISSUE => json!({
                                "transitions": [
                                    { "id": "31", "name": "In Progress", "to": { "name": "In Progress" } }
                                ]
                            }),
                            t if t == TOOL_SEARCH_JIRA_ISSUES_USING_JQL => json!({
                                "issues": [
                                    { "fields": { "status": { "name": "To Do" } } },
                                    { "fields": { "status": { "name": "In Progress" } } }
                                ]
                            }),
                            _ => json!({ "ok": true }),
                        };
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{ "type": "text", "text": content_json.to_string() }]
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

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let statuses = rt
            .block_on(list_atlassian_statuses_with_endpoints(
                &http,
                &conn_mutex,
                &endpoints,
            ))
            .unwrap();
        assert_eq!(statuses, vec!["In Progress", "To Do"]);

        let outcome = rt
            .block_on(update_atlassian_issue_with_endpoints(
                &http,
                &conn_mutex,
                "SF-43",
                "in progress",
                true,
                &endpoints,
            ))
            .unwrap();
        assert_eq!(outcome.provider, "jira");
        assert_eq!(outcome.status, "In Progress");
        assert_eq!(outcome.assigned_user.as_deref(), Some("Alice"));

        {
            let mut recorded = calls.lock().unwrap();
            assert!(
                recorded
                    .iter()
                    .any(|(t, _)| t == TOOL_TRANSITION_JIRA_ISSUE)
            );
            assert!(recorded.iter().any(|(t, a)| {
                t == TOOL_EDIT_JIRA_ISSUE && a["fields"]["assignee"]["accountId"] == "acct-123"
            }));
            recorded.clear();
        }

        // assign_to_me = false skips editJiraIssue
        rt.block_on(update_atlassian_issue_with_endpoints(
            &http,
            &conn_mutex,
            "SF-43",
            "In Progress",
            false,
            &endpoints,
        ))
        .unwrap();
        {
            let recorded = calls.lock().unwrap();
            assert!(!recorded.iter().any(|(t, _)| t == TOOL_EDIT_JIRA_ISSUE));
        }

        // Unknown transition returns clear error
        let err = rt
            .block_on(update_atlassian_issue_with_endpoints(
                &http,
                &conn_mutex,
                "SF-43",
                "NonExistent",
                false,
                &endpoints,
            ))
            .unwrap_err();
        assert!(err.contains("No Jira transition to status 'NonExistent'"));
    }

    #[test]
    fn test_update_atlassian_issue_content_and_permission_errors() {
        use crate::db::{ConnectorRecord, init_schema, upsert_connector};
        use crate::mcp_client::HttpResponseData;
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let make_rec = |scope: &str| ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(scope.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok-1".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &make_rec(REQUESTED_SCOPES)).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let advertised_tools: Arc<StdMutex<Vec<&'static str>>> =
            Arc::new(StdMutex::new(vec![TOOL_EDIT_JIRA_ISSUE]));
        let calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let tools_ref = advertised_tools.clone();
        let calls_ref = calls.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tools_ref = tools_ref.clone();
            let calls_ref = calls_ref.clone();
            Box::pin(async move {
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
                        calls_ref.lock().unwrap().push((tool, args));
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "content": [{ "type": "text", "text": "{\"ok\":true}" }] }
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

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. Updates summary and description via editJiraIssue
        let updated = rt
            .block_on(update_atlassian_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                UpdateAtlassianIssueContentParams {
                    issue_key: "ENG-42",
                    summary: "Refined Jira summary",
                    description: "Refined Jira description",
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(updated.key, "ENG-42");
        assert_eq!(updated.summary, "Refined Jira summary");
        assert_eq!(
            updated.url.as_deref(),
            Some("https://acme.atlassian.net/browse/ENG-42")
        );
        {
            let recorded = calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_EDIT_JIRA_ISSUE);
            assert_eq!(recorded[0].1["issueIdOrKey"], "ENG-42");
            assert_eq!(recorded[0].1["fields"]["summary"], "Refined Jira summary");
            assert_eq!(
                recorded[0].1["fields"]["description"],
                "Refined Jira description"
            );
        }

        // 2. Rejects empty title or empty key
        let empty_title = rt
            .block_on(update_atlassian_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                UpdateAtlassianIssueContentParams {
                    issue_key: "ENG-42",
                    summary: "   ",
                    description: "Desc",
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(empty_title.contains("Issue title is required"));

        // 3. Missing editJiraIssue tool permission returns clear error
        *advertised_tools.lock().unwrap() = vec![TOOL_GET_JIRA_ISSUE];
        let missing_tool = rt
            .block_on(update_atlassian_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                UpdateAtlassianIssueContentParams {
                    issue_key: "ENG-42",
                    summary: "Summary",
                    description: "Desc",
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(missing_tool.contains("permission to edit Jira issues"));

        // 4. Missing write OAuth scope returns clear error before connecting MCP
        {
            let conn = conn_mutex.lock().unwrap();
            upsert_connector(&conn, &make_rec("read:jira:agent-interface")).unwrap();
        }
        let missing_scope = rt
            .block_on(update_atlassian_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                UpdateAtlassianIssueContentParams {
                    issue_key: "ENG-42",
                    summary: "Summary",
                    description: "Desc",
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(missing_scope.contains("grant write access"));
    }

    #[test]
    fn test_select_jira_subtask_issue_type_prefers_subtask_flag_and_name_fallback() {
        let with_flag = vec![
            JiraIssueType {
                id: "1".into(),
                name: "Story".into(),
                description: None,
                subtask: false,
            },
            JiraIssueType {
                id: "2".into(),
                name: "Child Work".into(),
                description: None,
                subtask: true,
            },
        ];
        assert_eq!(
            select_jira_subtask_issue_type(&with_flag),
            Some("Child Work")
        );

        let parsed = parse_jira_issue_types_v2(&json!({
            "issueTypes": [
                { "id": "10", "name": "Story", "hierarchyLevel": 0 },
                { "id": "11", "name": "Sub-task", "hierarchyLevel": -1 }
            ]
        }))
        .unwrap();
        assert!(!parsed[0].subtask);
        assert!(parsed[1].subtask);
        assert_eq!(select_jira_subtask_issue_type(&parsed), Some("Sub-task"));

        let name_fallback = vec![JiraIssueType {
            id: "3".into(),
            name: "Subtask".into(),
            description: None,
            subtask: false,
        }];
        assert_eq!(
            select_jira_subtask_issue_type(&name_fallback),
            Some("Subtask")
        );

        let none = vec![JiraIssueType {
            id: "4".into(),
            name: "Bug".into(),
            description: None,
            subtask: false,
        }];
        assert_eq!(select_jira_subtask_issue_type(&none), None);
    }

    #[test]
    fn test_create_atlassian_issue_with_subtasks_creates_main_first_and_reports_partial_failures() {
        use crate::mcp_client::HttpResponseData;
        use std::sync::{
            Arc, Mutex as StdMutex,
            atomic::{AtomicUsize, Ordering},
        };

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let rec = ConnectorRecord {
            id: CONNECTOR_ID.to_string(),
            provider: "atlassian".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some(REQUESTED_SCOPES.to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok-valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let create_calls: Arc<StdMutex<Vec<Value>>> = Arc::new(StdMutex::new(Vec::new()));
        let create_calls_ref = create_calls.clone();
        let seq = Arc::new(AtomicUsize::new(100));
        let seq_ref = seq;

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let create_calls_ref = create_calls_ref.clone();
            let seq_ref = seq_ref.clone();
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
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "tools": [
                                { "name": TOOL_LIST_JIRA_ISSUE_TYPES_METADATA },
                                { "name": TOOL_CREATE_JIRA_ISSUE }
                            ]
                        }
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params.get("name").and_then(|v| v.as_str()).unwrap_or("");
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        match tool {
                            t if t == TOOL_LIST_JIRA_ISSUE_TYPES_METADATA => json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{
                                        "type": "text",
                                        "text": json!({
                                            "issueTypes": [
                                                { "id": "1", "name": "Story", "subtask": false },
                                                { "id": "2", "name": "Sub-task", "subtask": true }
                                            ]
                                        }).to_string()
                                    }]
                                }
                            }),
                            t if t == TOOL_CREATE_JIRA_ISSUE => {
                                create_calls_ref.lock().unwrap().push(args.clone());
                                if args["summary"] == "Fail Subtask" {
                                    json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "result": {
                                            "isError": true,
                                            "content": [{ "type": "text", "text": "Sub-task quota exceeded" }]
                                        }
                                    })
                                } else {
                                    let num = seq_ref.fetch_add(1, Ordering::SeqCst);
                                    let key = format!("ENG-{num}");
                                    json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "result": {
                                            "content": [{
                                                "type": "text",
                                                "text": json!({ "id": num.to_string(), "key": key }).to_string()
                                            }]
                                        }
                                    })
                                }
                            }
                            other => panic!("unexpected tool {other}"),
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

        let endpoints = AtlassianEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let labels = vec!["backend".to_string(), "api".to_string()];
        let subtasks = vec![
            crate::issue_draft::SubtaskDraft {
                title: "Subtask 1".to_string(),
                description: "Body 1".to_string(),
            },
            crate::issue_draft::SubtaskDraft {
                title: "Fail Subtask".to_string(),
                description: "Body 2".to_string(),
            },
        ];

        let res = rt
            .block_on(create_atlassian_issue_with_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                CreateAtlassianIssueWithSubtasksParams {
                    project_key: "ENG",
                    issue_type_name: "Story",
                    summary: "Main Story",
                    description: "Main body",
                    labels: &labels,
                    subtasks: &subtasks,
                },
                &endpoints,
            ))
            .unwrap();

        assert_eq!(res.main_issue.key, "ENG-100");
        assert_eq!(res.subtasks.len(), 1);
        assert_eq!(res.subtasks[0].key, "ENG-101");
        assert_eq!(res.failed_subtasks.len(), 1);
        assert_eq!(res.failed_subtasks[0].title, "Fail Subtask");
        assert!(
            res.failed_subtasks[0]
                .error
                .contains("Sub-task quota exceeded")
        );

        let recorded = create_calls.lock().unwrap();
        assert_eq!(recorded.len(), 3);
        assert_eq!(recorded[0]["issueType"], "Story");
        assert!(recorded[0].get("parent").is_none());
        assert_eq!(recorded[0]["labels"], json!(["backend", "api"]));

        assert_eq!(recorded[1]["projectKey"], "ENG");
        assert_eq!(recorded[1]["issueType"], "Sub-task");
        assert_eq!(recorded[1]["parent"], "ENG-100");
        assert_eq!(recorded[1]["labels"], json!(["backend", "api"]));

        assert_eq!(recorded[2]["parent"], "ENG-100");
    }
}
