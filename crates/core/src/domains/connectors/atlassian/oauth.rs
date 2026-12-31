use super::parsers::decode_mcp_v2_json;
use crate::domains::connectors::mcp::{
    HttpFallbackTransport, McpClient, McpClientConfig, send_reqwest,
};
use crate::domains::connectors::mcp::{
    OAuthCallbackCopy, OAuthRefreshHttpRequest, RefreshCredentialsPolicy, RefreshedOAuthToken,
    bind_loopback_listener, build_authorize_url, now_epoch_secs, refresh_connector_token_if_needed,
    wait_for_oauth_callback,
};
use crate::domains::connectors::repository::{
    ConnectorRecord, delete_connector, get_connector, update_connector_tenant, upsert_connector,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::header::AUTHORIZATION;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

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

pub(crate) async fn connect_atlassian_mcp_session(
    http: reqwest::Client,
    access_token: String,
    endpoints: &AtlassianEndpoints,
) -> Result<(McpClient, HashSet<String>), String> {
    let config = McpClientConfig::new(&endpoints.mcp_endpoint_all_tools, "MCP")
        .with_log_target("connectors.atlassian.mcp")
        .with_http_fallback(endpoints.http_fallback.clone());
    let mut client = McpClient::connect(config, http, access_token).await?;
    let tool_names = client.list_tools().await?;
    Ok((client, tool_names))
}

pub(crate) async fn ensure_valid_access_token(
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
        crate::logging::warn(
            "connectors.atlassian.oauth",
            "Unexpected Atlassian MCP v2 accessible resources response",
            serde_json::json!({ "response": val }),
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
        crate::logging::warn(
            "connectors.atlassian.oauth",
            "Unexpected Atlassian MCP v2 user info response",
            serde_json::json!({ "response": val }),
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

pub(crate) async fn fetch_accessible_sites(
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
                crate::logging::warn(
                    "connectors.atlassian.oauth",
                    "Failed to parse Atlassian accessible resources response",
                    serde_json::json!({
                        "tool_name": TOOL_GET_ACCESSIBLE_RESOURCES,
                        "origin_error": err,
                    }),
                );
            }
        },
        Err(err) => {
            crate::logging::warn(
                "connectors.atlassian.oauth",
                "Atlassian accessible resources MCP call failed",
                serde_json::json!({
                    "tool_name": TOOL_GET_ACCESSIBLE_RESOURCES,
                    "origin_error": err,
                }),
            );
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

pub(crate) async fn fetch_user_profile(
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

pub(crate) async fn resolve_cloud_id(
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

/// Reads the persisted Atlassian connector status from `conn`.
pub fn get_atlassian_connector_status_from_conn(
    conn: &rusqlite::Connection,
) -> Result<ConnectorStatus, String> {
    let rec = get_connector(conn, CONNECTOR_ID).map_err(|e| e.to_string())?;
    Ok(rec
        .as_ref()
        .map(status_from_record)
        .unwrap_or_else(|| disconnected_status(None)))
}

/// Prepared PKCE OAuth state and loopback listener for Atlassian MCP authorization.
pub struct PreparedAtlassianOAuth {
    pub auth_url: String,
    pub redirect_uri: String,
    pub client_id: String,
    pub client_secret: Option<String>,
    pub code_verifier: String,
    pub resource: String,
    pub token_endpoint: String,
    pub oauth_state: String,
    pub listener: std::net::TcpListener,
}

/// Discovers Atlassian OAuth metadata, registers a dynamic client, binds a loopback listener,
/// and constructs the PKCE authorization URL.
pub async fn prepare_atlassian_oauth_with_endpoints(
    http: &reqwest::Client,
    endpoints: &AtlassianEndpoints,
) -> Result<PreparedAtlassianOAuth, String> {
    let (resource, oauth_meta) = discover_oauth_metadata_with_endpoints(http, endpoints).await?;
    let registration_endpoint = oauth_meta.registration_endpoint.ok_or_else(|| {
        "Atlassian MCP OAuth server did not advertise a Dynamic Client Registration endpoint"
            .to_string()
    })?;

    let (listener, port) = bind_loopback_listener(0)?;
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let client_reg = register_atlassian_client_with_endpoints(
        http,
        &registration_endpoint,
        &redirect_uri,
        endpoints,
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

    Ok(PreparedAtlassianOAuth {
        auth_url,
        redirect_uri,
        client_id: client_reg.client_id,
        client_secret: client_reg.client_secret,
        code_verifier,
        resource,
        token_endpoint: oauth_meta.token_endpoint,
        oauth_state,
        listener,
    })
}

/// Blocks on the loopback listener until the Atlassian OAuth callback arrives or times out.
pub fn wait_for_atlassian_oauth_callback(
    listener: std::net::TcpListener,
    expected_state: &str,
) -> Result<String, String> {
    wait_for_oauth_callback(
        listener,
        expected_state,
        Duration::from_secs(180),
        &ATLASSIAN_CALLBACK_COPY,
    )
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

/// Updates the active Atlassian tenant on the persisted connector in `conn`.
pub fn select_atlassian_tenant_in_conn(
    conn: &rusqlite::Connection,
    tenant_id: &str,
) -> Result<ConnectorStatus, String> {
    let rec = get_connector(conn, CONNECTOR_ID)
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
        conn,
        CONNECTOR_ID,
        &site.id,
        Some(&site.name),
        Some(&site.url),
    )
    .map_err(|e| e.to_string())?;

    let updated = get_connector(conn, CONNECTOR_ID)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Connector disappeared after update".to_string())?;
    Ok(status_from_record(&updated))
}

/// Removes the persisted Atlassian connector from `conn` and returns disconnected status.
pub fn disconnect_atlassian_mcp_in_conn(
    conn: &rusqlite::Connection,
) -> Result<ConnectorStatus, String> {
    delete_connector(conn, CONNECTOR_ID).map_err(|e| e.to_string())?;
    Ok(disconnected_status(None))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::connectors::mcp::parse_mcp_response;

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
    fn test_has_jira_write_scope() {
        assert!(!has_jira_write_scope(None));
        assert!(!has_jira_write_scope(Some(
            "read:me read:jira:agent-interface"
        )));
        assert!(has_jira_write_scope(Some(REQUESTED_SCOPES)));
        assert!(has_jira_write_scope(Some("read:me write:jira-work")));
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
}
