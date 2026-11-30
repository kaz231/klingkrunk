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
const TOOL_GET_VISIBLE_JIRA_PROJECTS: &str = "getVisibleJiraProjects";
const TOOL_GET_JIRA_ISSUE_TYPES_METADATA: &str = "getJiraProjectIssueTypesMetadata";
const TOOL_CREATE_JIRA_ISSUE: &str = "createJiraIssue";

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
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedJiraIssue {
    pub key: String,
    pub id: Option<String>,
    pub summary: String,
    pub url: Option<String>,
}

pub struct CreateAtlassianIssueParams<'a> {
    pub project_key: &'a str,
    pub issue_type_name: &'a str,
    pub summary: &'a str,
    pub description: &'a str,
    pub labels: &'a [String],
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

fn parse_sites(val: &Value) -> Vec<AtlassianSite> {
    let arr = val
        .as_array()
        .or_else(|| val.get("resources").and_then(|v| v.as_array()))
        .or_else(|| val.get("sites").and_then(|v| v.as_array()));

    let Some(items) = arr else {
        return Vec::new();
    };

    items
        .iter()
        .filter_map(|item| {
            let id = item
                .get("id")
                .or_else(|| item.get("cloudId"))
                .and_then(|v| v.as_str())?
                .to_string();
            let url = item
                .get("url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim_end_matches('/')
                .to_string();
            let name = item
                .get("name")
                .and_then(|v| v.as_str())
                .filter(|s| !s.is_empty())
                .unwrap_or(&url)
                .to_string();
            Some(AtlassianSite { id, name, url })
        })
        .collect()
}

fn parse_user_info(val: &Value) -> (Option<String>, Option<String>, Option<String>) {
    let name = val
        .get("name")
        .or_else(|| val.get("displayName"))
        .or_else(|| val.get("display_name"))
        .and_then(|v| v.as_str())
        .map(String::from);
    let email = val
        .get("email")
        .or_else(|| val.get("emailAddress"))
        .and_then(|v| v.as_str())
        .map(String::from);
    let account_id = val
        .get("account_id")
        .or_else(|| val.get("accountId"))
        .or_else(|| val.get("sub"))
        .and_then(|v| v.as_str())
        .map(String::from);
    (name, email, account_id)
}

/// Converts plain text or a Jira issue key into JQL, passing existing JQL through untouched.
pub fn build_jql(query: &str) -> String {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return "ORDER BY updated DESC".to_string();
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

            Some(JiraIssueSummary {
                key,
                summary,
                status,
                priority,
                issue_type,
                assignee,
                updated,
                url,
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
    if let Ok(val) = mcp
        .call_tool("getAccessibleAtlassianResources", json!({}))
        .await
    {
        let sites = parse_sites(&val);
        if !sites.is_empty() {
            return sites;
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
    {
        let sites = parse_sites(&val);
        if !sites.is_empty() {
            return sites;
        }
    }

    Vec::new()
}

async fn resolve_cloud_id(
    http: &reqwest::Client,
    mcp: &mut McpClient,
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

    let (account_name, account_email, account_id) = if tools.contains("atlassianUserInfo") {
        match mcp.call_tool("atlassianUserInfo", json!({})).await {
            Ok(val) => parse_user_info(&val),
            Err(_) => (None, None, None),
        }
    } else {
        (None, None, None)
    };

    let sites = fetch_accessible_sites(http, &tokens.access_token, &mut mcp, endpoints).await;

    let active_site = sites.first().cloned();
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
        account_name,
        account_email,
        account_id,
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

    if tools.contains("searchJiraIssuesUsingJql") || tools.is_empty() {
        let cloud_id = resolve_cloud_id(http, &mut mcp, &mut record, conn_mutex, endpoints).await?;
        let payload = mcp
            .call_tool(
                "searchJiraIssuesUsingJql",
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
                    "searchJiraIssuesUsingJql",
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

    let payload = if tools.contains("getJiraIssue") || tools.is_empty() {
        let cloud_id = resolve_cloud_id(http, &mut mcp, &mut record, conn_mutex, endpoints).await?;
        mcp.call_tool(
            "getJiraIssue",
            json!({
                "cloudId": cloud_id,
                "issueIdOrKey": trimmed_key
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

    let detail = parse_issue_detail(&payload, trimmed_key, record.tenant_url.as_deref());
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

fn unwrap_atlassian_json_value(val: &Value) -> Value {
    if let Value::String(s) = val {
        let trimmed = s.trim();
        if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
            return parsed;
        }
        if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}'))
            && start < end
            && let Ok(parsed) = serde_json::from_str::<Value>(&trimmed[start..=end])
        {
            return parsed;
        }
        if let (Some(start), Some(end)) = (trimmed.find('['), trimmed.rfind(']'))
            && start < end
            && let Ok(parsed) = serde_json::from_str::<Value>(&trimmed[start..=end])
        {
            return parsed;
        }
    }
    val.clone()
}

pub(crate) fn parse_jira_projects(val: &Value) -> Vec<JiraProject> {
    let unwrapped = unwrap_atlassian_json_value(val);
    let arr = unwrapped
        .as_array()
        .or_else(|| unwrapped.get("values").and_then(|v| v.as_array()))
        .or_else(|| unwrapped.get("projects").and_then(|v| v.as_array()))
        .or_else(|| unwrapped.get("items").and_then(|v| v.as_array()))
        .or_else(|| {
            unwrapped
                .get("data")
                .and_then(|d| d.get("values").or_else(|| d.get("projects")).or(Some(d)))
                .and_then(|v| v.as_array())
        });

    let Some(items) = arr else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let key = str_field(item, &["key", "projectKey"]).unwrap_or_default();
        if key.is_empty() || !seen.insert(key.clone()) {
            continue;
        }
        let id = str_field(item, &["id", "projectId"]).unwrap_or_else(|| key.clone());
        let name = str_field(item, &["name", "projectName"]).unwrap_or_else(|| key.clone());
        out.push(JiraProject { id, key, name });
    }
    out.sort_by_key(|a| a.name.to_lowercase());
    out
}

pub(crate) fn parse_jira_issue_types(val: &Value) -> Vec<JiraIssueType> {
    let unwrapped = unwrap_atlassian_json_value(val);
    let arr = unwrapped
        .as_array()
        .or_else(|| unwrapped.get("issueTypes").and_then(|v| v.as_array()))
        .or_else(|| unwrapped.get("values").and_then(|v| v.as_array()))
        .or_else(|| unwrapped.get("issuetypes").and_then(|v| v.as_array()))
        .or_else(|| {
            unwrapped
                .get("projects")
                .and_then(|v| v.as_array())
                .and_then(|a| a.first())
                .and_then(|p| p.get("issuetypes").or_else(|| p.get("issueTypes")))
                .and_then(|v| v.as_array())
        });

    let Some(items) = arr else {
        return Vec::new();
    };

    let mut seen = HashSet::new();
    let mut out = Vec::new();
    for item in items {
        // Skip subtask types unless explicitly named, or keep all non-empty named types
        let name = str_field(item, &["name", "untranslatedName"]).unwrap_or_default();
        if name.is_empty() || !seen.insert(name.clone()) {
            continue;
        }
        let id = str_field(item, &["id"]).unwrap_or_else(|| name.clone());
        let description = str_field(item, &["description"]);
        out.push(JiraIssueType {
            id,
            name,
            description,
        });
    }
    out
}

pub(crate) fn parse_created_jira_issue(
    val: &Value,
    fallback_summary: &str,
    tenant_url: Option<&str>,
) -> Result<CreatedJiraIssue, String> {
    let unwrapped = unwrap_atlassian_json_value(val);
    let root = unwrapped
        .get("issue")
        .or_else(|| unwrapped.get("result"))
        .or_else(|| unwrapped.get("data"))
        .unwrap_or(&unwrapped);

    let key = str_field(root, &["key", "issueKey"])
        .or_else(|| {
            root.get("fields")
                .and_then(|f| str_field(f, &["key", "issueKey"]))
        })
        .ok_or_else(|| {
            format!("Jira issue was created but response did not include an issue key: {unwrapped}")
        })?;
    let id = str_field(root, &["id", "issueId"]);
    let explicit_url = str_field(root, &["url", "webUrl", "browseUrl"]);
    let url = issue_browse_url(tenant_url, &key, explicit_url);

    Ok(CreatedJiraIssue {
        key,
        id,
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
    let cloud_id = resolve_cloud_id(http, &mut mcp, &mut record, conn_mutex, endpoints).await?;

    if !tools.is_empty() && !tools.contains(TOOL_GET_VISIBLE_JIRA_PROJECTS) {
        return Err(format!(
            "The connected Atlassian MCP session does not expose {TOOL_GET_VISIBLE_JIRA_PROJECTS}. You can still type the Jira project key manually."
        ));
    }

    let payload = mcp
        .call_tool(
            TOOL_GET_VISIBLE_JIRA_PROJECTS,
            json!({
                "cloudId": cloud_id,
                "action": "create",
                "maxResults": 50
            }),
        )
        .await?;

    Ok(parse_jira_projects(&payload))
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
    let cloud_id = resolve_cloud_id(http, &mut mcp, &mut record, conn_mutex, endpoints).await?;

    if !tools.is_empty() && !tools.contains(TOOL_GET_JIRA_ISSUE_TYPES_METADATA) {
        return Err(format!(
            "The connected Atlassian MCP session does not expose {TOOL_GET_JIRA_ISSUE_TYPES_METADATA}. You can still type the issue type manually."
        ));
    }

    let payload = mcp
        .call_tool(
            TOOL_GET_JIRA_ISSUE_TYPES_METADATA,
            json!({
                "cloudId": cloud_id,
                "projectIdOrKey": trimmed_key
            }),
        )
        .await?;

    Ok(parse_jira_issue_types(&payload))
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

    let cloud_id = resolve_cloud_id(http, &mut mcp, &mut record, conn_mutex, endpoints).await?;
    let mut args = json!({
        "cloudId": cloud_id,
        "projectKey": project_key,
        "issueTypeName": issue_type_name,
        "summary": summary,
        "description": params.description,
        "contentFormat": "markdown",
    });
    if !params.labels.is_empty()
        && let Some(obj) = args.as_object_mut()
    {
        obj.insert(
            "additional_fields".to_string(),
            json!({ "labels": params.labels }),
        );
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

    parse_created_jira_issue(&payload, summary, record.tenant_url.as_deref())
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::mcp_client::parse_mcp_response;

    #[test]
    fn test_build_jql_variants() {
        assert_eq!(build_jql(""), "ORDER BY updated DESC");
        assert_eq!(build_jql("   "), "ORDER BY updated DESC");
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
        let projects = parse_jira_projects(&projects_val);
        assert_eq!(projects.len(), 2);
        assert_eq!(projects[0].key, "API");
        assert_eq!(projects[1].key, "WEB");

        let types_val = json!({
            "issueTypes": [
                { "id": "10010", "name": "Story", "description": "User story" },
                { "id": "10011", "name": "Bug" }
            ]
        });
        let types = parse_jira_issue_types(&types_val);
        assert_eq!(types.len(), 2);
        assert_eq!(types[0].name, "Story");
        assert_eq!(types[1].name, "Bug");

        let created_val = json!({
            "id": "55555",
            "key": "WEB-42",
            "self": "https://api.atlassian.com/ex/jira/abc/rest/api/3/issue/55555"
        });
        let created = parse_created_jira_issue(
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
    }
}
