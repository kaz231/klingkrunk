use crate::domains::connectors::mcp::{HttpFallbackTransport, send_reqwest};
use crate::domains::connectors::mcp::{
    OAuthCallbackCopy, OAuthRefreshHttpRequest, RefreshCredentialsPolicy, RefreshedOAuthToken,
    bind_loopback_listener, build_authorize_url, now_epoch_secs, refresh_connector_token_if_needed,
    wait_for_oauth_callback,
};
use crate::domains::connectors::repository::{
    ConnectorRecord, delete_connector, get_connector, list_slack_connectors_with_project_counts,
    upsert_connector,
};
use crate::domains::projects::{
    Project, clear_slack_connector_from_projects, count_projects_using_slack_connector,
    set_project_slack_connector,
};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use reqwest::header::AUTHORIZATION;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const PROVIDER_ID: &str = "slack";
pub const MCP_ENDPOINT: &str = "https://mcp.slack.com/mcp";
pub const AUTHORIZE_URL: &str = "https://slack.com/oauth/v2/authorize";
pub const TOKEN_URL: &str = "https://slack.com/api/oauth.v2.access";
pub const AUTH_TEST_URL: &str = "https://slack.com/api/auth.test";
pub const REQUESTED_USER_SCOPES: &str = "chat:write";
pub const DEFAULT_CLIENT_ID: &str = "12692588905076.12690818640593";
pub const DEFAULT_CALLBACK_PORT: u16 = 48921;
pub const SLACK_PORT_ENV: &str = "KLINGKRUNK_SLACK_PORT";
pub const DEFAULT_REDIRECT_URI: &str = "https://klingkrunk.kaz2313.workers.dev/slack-callback";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SlackEndpoints {
    pub mcp_endpoint: String,
    pub authorize_url: String,
    pub token_url: String,
    pub auth_test_url: String,
    pub default_redirect_uri: String,
    #[doc(hidden)]
    pub http_fallback: Option<HttpFallbackTransport>,
}

impl Default for SlackEndpoints {
    fn default() -> Self {
        Self {
            mcp_endpoint: MCP_ENDPOINT.to_string(),
            authorize_url: AUTHORIZE_URL.to_string(),
            token_url: TOKEN_URL.to_string(),
            auth_test_url: AUTH_TEST_URL.to_string(),
            default_redirect_uri: DEFAULT_REDIRECT_URI.to_string(),
            http_fallback: None,
        }
    }
}

impl SlackEndpoints {
    pub fn with_http_fallback(mut self, fallback: Option<HttpFallbackTransport>) -> Self {
        self.http_fallback = fallback;
        self
    }
}

const SLACK_CALLBACK_COPY: OAuthCallbackCopy<'static> = OAuthCallbackCopy {
    provider_name: "Slack",
    success_heading: "Slack workspace connected",
    success_body: "You can close this tab and return to KlingKrunk.",
    failure_heading: "Slack authorization failed",
    timeout_message: "Timed out waiting for Slack OAuth authorization in browser.",
    state_mismatch_message: "Slack OAuth state mismatch.",
    missing_code_message: "Slack OAuth callback did not include an authorization code.",
};

/// Parses an optional Slack OAuth callback port override, falling back to `DEFAULT_CALLBACK_PORT`.
pub fn resolve_callback_port_from(raw: Option<&str>) -> u16 {
    raw.and_then(|s| s.trim().parse::<u16>().ok())
        .filter(|&port| port > 0)
        .unwrap_or(DEFAULT_CALLBACK_PORT)
}

/// Resolves the Slack OAuth callback port from `KLINGKRUNK_SLACK_PORT` or `DEFAULT_CALLBACK_PORT`.
pub fn resolve_callback_port() -> u16 {
    let raw = std::env::var(SLACK_PORT_ENV).ok();
    resolve_callback_port_from(raw.as_deref())
}

#[derive(Debug, Clone, Serialize)]
pub struct SlackAccountStatus {
    pub id: String,
    pub provider: String,
    pub endpoint: String,
    pub status: String,
    pub account_name: Option<String>,
    pub account_id: Option<String>,
    pub workspace_id: Option<String>,
    pub workspace_name: Option<String>,
    pub workspace_url: Option<String>,
    pub scope: Option<String>,
    pub client_id: Option<String>,
    pub assigned_project_count: i64,
    pub last_error: Option<String>,
    pub updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SlackOAuthAuthedUser {
    id: Option<String>,
    scope: Option<String>,
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct SlackOAuthTeam {
    id: Option<String>,
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SlackOAuthAccessResponse {
    ok: bool,
    error: Option<String>,
    authed_user: Option<SlackOAuthAuthedUser>,
    team: Option<SlackOAuthTeam>,
    // Refresh token responses may return top-level access_token/refresh_token
    access_token: Option<String>,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
    scope: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SlackAuthTestResponse {
    ok: bool,
    user: Option<String>,
    user_id: Option<String>,
    team: Option<String>,
    team_id: Option<String>,
    url: Option<String>,
}

pub struct SlackOAuthExchangeParams<'a> {
    pub client_id: &'a str,
    pub client_secret: Option<&'a str>,
    pub code: &'a str,
    pub redirect_uri: &'a str,
    pub code_verifier: &'a str,
}

fn random_urlsafe(byte_len: usize) -> String {
    let mut bytes = vec![0u8; byte_len];
    getrandom::fill(&mut bytes).unwrap_or_else(|_| {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(1);
        for (idx, b) in bytes.iter_mut().enumerate() {
            *b = ((nanos >> ((idx % 16) * 4)) & 0xff) as u8;
        }
    });
    URL_SAFE_NO_PAD.encode(&bytes)
}

fn pkce_challenge(verifier: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(verifier.as_bytes());
    let digest = hasher.finalize();
    URL_SAFE_NO_PAD.encode(digest)
}

fn build_account_status(rec: ConnectorRecord, assigned_project_count: i64) -> SlackAccountStatus {
    SlackAccountStatus {
        id: rec.id,
        provider: rec.provider,
        endpoint: rec.endpoint,
        status: rec.status,
        account_name: rec.account_name,
        account_id: rec.account_id,
        workspace_id: rec.tenant_id,
        workspace_name: rec.tenant_name,
        workspace_url: rec.tenant_url,
        scope: rec.scope,
        client_id: rec.client_id,
        assigned_project_count,
        last_error: rec.last_error,
        updated_at: Some(rec.updated_at),
    }
}

pub fn build_slack_authorize_url(
    client_id: &str,
    redirect_uri: &str,
    state: &str,
    code_challenge: &str,
    endpoints: &SlackEndpoints,
) -> Result<String, String> {
    build_authorize_url(
        &endpoints.authorize_url,
        &[
            ("client_id", client_id),
            ("user_scope", REQUESTED_USER_SCOPES),
            ("redirect_uri", redirect_uri),
            ("state", state),
            ("code_challenge", code_challenge),
            ("code_challenge_method", "S256"),
        ],
    )
}

async fn exchange_slack_pkce_code(
    http: &reqwest::Client,
    params: &SlackOAuthExchangeParams<'_>,
    endpoints: &SlackEndpoints,
) -> Result<SlackOAuthAccessResponse, String> {
    let mut form: Vec<(&str, &str)> = vec![
        ("client_id", params.client_id),
        ("code", params.code),
        ("redirect_uri", params.redirect_uri),
        ("code_verifier", params.code_verifier),
    ];
    if let Some(secret) = params.client_secret.filter(|s| !s.trim().is_empty()) {
        form.push(("client_secret", secret.trim()));
    }

    let resp = send_reqwest(
        http,
        http.post(&endpoints.token_url).form(&form),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .map_err(|e| format!("Failed exchanging Slack OAuth code: {e}"))?;

    let status = resp.status;
    let payload: SlackOAuthAccessResponse = resp
        .json()
        .map_err(|e| format!("Invalid JSON from Slack oauth.v2.access (HTTP {status}): {e}"))?;

    if !payload.ok {
        return Err(format!(
            "Slack oauth.v2.access failed: {}",
            payload.error.unwrap_or_else(|| "unknown_error".to_string())
        ));
    }

    Ok(payload)
}

async fn fetch_auth_test(
    http: &reqwest::Client,
    access_token: &str,
    endpoints: &SlackEndpoints,
) -> Option<SlackAuthTestResponse> {
    let resp = send_reqwest(
        http,
        http.post(&endpoints.auth_test_url)
            .header(AUTHORIZATION, format!("Bearer {access_token}")),
        endpoints.http_fallback.as_ref(),
    )
    .await
    .ok()?;
    let data: SlackAuthTestResponse = resp.json().ok()?;
    if data.ok { Some(data) } else { None }
}

pub(crate) async fn refresh_slack_token_if_needed(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    rec: ConnectorRecord,
    endpoints: &SlackEndpoints,
) -> Result<ConnectorRecord, String> {
    refresh_connector_token_if_needed(
        http,
        conn_mutex,
        rec,
        RefreshCredentialsPolicy::RequireRefreshToken {
            missing_refresh_error:
                "Slack access token expired and no refresh token is available. Reconnect Slack in Settings.",
            default_client_id: Some(DEFAULT_CLIENT_ID),
        },
        false,
        |_client, connector, refresh_token, client_id| {
            let token_url = endpoints.token_url.clone();
            let mut form = vec![
                ("grant_type".to_string(), "refresh_token".to_string()),
                ("client_id".to_string(), client_id.to_string()),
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
                    headers: Vec::new(),
                    form,
                    http_fallback,
                })
            }
        },
        |_status, body| {
            let payload: SlackOAuthAccessResponse = serde_json::from_str(body)
                .map_err(|e| format!("Invalid JSON refreshing Slack token: {e}"))?;

            if !payload.ok {
                return Err(format!(
                    "Slack token refresh failed: {}",
                    payload.error.unwrap_or_else(|| "unknown_error".to_string())
                ));
            }

            let new_access = payload
                .access_token
                .or_else(|| {
                    payload
                        .authed_user
                        .as_ref()
                        .and_then(|u| u.access_token.clone())
                })
                .ok_or_else(|| "Slack token refresh did not return an access_token".to_string())?;
            let new_refresh = payload.refresh_token.or_else(|| {
                payload
                    .authed_user
                    .as_ref()
                    .and_then(|u| u.refresh_token.clone())
            });
            let new_expires = payload
                .expires_in
                .or_else(|| payload.authed_user.as_ref().and_then(|u| u.expires_in));
            let new_scope = payload
                .scope
                .or_else(|| payload.authed_user.as_ref().and_then(|u| u.scope.clone()));

            Ok(RefreshedOAuthToken {
                access_token: new_access,
                refresh_token: new_refresh,
                expires_in: new_expires,
                scope: new_scope,
            })
        },
    )
    .await
}

pub fn list_slack_accounts_from_conn(
    conn: &rusqlite::Connection,
) -> Result<Vec<SlackAccountStatus>, rusqlite::Error> {
    let rows = list_slack_connectors_with_project_counts(conn)?;
    Ok(rows
        .into_iter()
        .map(|(rec, count)| build_account_status(rec, count))
        .collect())
}

/// Prepared PKCE OAuth state and loopback listener for Slack authorization.
pub struct PreparedSlackOAuth {
    pub auth_url: String,
    pub client_id: String,
    pub client_secret: Option<String>,
    pub redirect_uri: String,
    pub code_verifier: String,
    pub oauth_state: String,
    pub listener: std::net::TcpListener,
}

/// Binds the Slack OAuth loopback callback port and constructs the PKCE authorization URL.
pub fn prepare_slack_oauth_with_endpoints(
    client_id: Option<&str>,
    client_secret: Option<&str>,
    redirect_uri: Option<&str>,
    endpoints: &SlackEndpoints,
) -> Result<PreparedSlackOAuth, String> {
    let resolved_client_id = client_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| DEFAULT_CLIENT_ID.to_string());
    let resolved_client_secret = client_secret
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    let resolved_redirect_uri = redirect_uri
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| endpoints.default_redirect_uri.clone());

    let callback_port = resolve_callback_port();
    let (listener, _) = bind_loopback_listener(callback_port)
        .map_err(|e| format!("Could not bind local OAuth callback port {callback_port}: {e}"))?;

    let oauth_state = random_urlsafe(16);
    let code_verifier = random_urlsafe(32);
    let code_challenge = pkce_challenge(&code_verifier);

    let auth_url = build_slack_authorize_url(
        &resolved_client_id,
        &resolved_redirect_uri,
        &oauth_state,
        &code_challenge,
        endpoints,
    )?;

    Ok(PreparedSlackOAuth {
        auth_url,
        client_id: resolved_client_id,
        client_secret: resolved_client_secret,
        redirect_uri: resolved_redirect_uri,
        code_verifier,
        oauth_state,
        listener,
    })
}

/// Blocks on the loopback listener until the Slack OAuth callback arrives or times out.
pub fn wait_for_slack_oauth_callback(
    listener: std::net::TcpListener,
    expected_state: &str,
) -> Result<String, String> {
    wait_for_oauth_callback(
        listener,
        expected_state,
        Duration::from_secs(180),
        &SLACK_CALLBACK_COPY,
    )
}

pub async fn complete_slack_oauth_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: SlackOAuthExchangeParams<'_>,
    endpoints: &SlackEndpoints,
) -> Result<SlackAccountStatus, String> {
    let token_resp = exchange_slack_pkce_code(http, &params, endpoints).await?;

    let authed_user = token_resp
        .authed_user
        .as_ref()
        .ok_or_else(|| "Slack OAuth response missing authed_user".to_string())?;

    let access_token = authed_user
        .access_token
        .clone()
        .or(token_resp.access_token.clone())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Slack OAuth response missing user access_token".to_string())?;

    let auth_test = fetch_auth_test(http, &access_token, endpoints).await;

    let team_id = token_resp
        .team
        .as_ref()
        .and_then(|t| t.id.clone())
        .or_else(|| auth_test.as_ref().and_then(|a| a.team_id.clone()))
        .unwrap_or_else(|| random_urlsafe(8));
    let team_name = token_resp
        .team
        .as_ref()
        .and_then(|t| t.name.clone())
        .or_else(|| auth_test.as_ref().and_then(|a| a.team.clone()));
    let team_url = auth_test.as_ref().and_then(|a| a.url.clone());

    let user_id = authed_user
        .id
        .clone()
        .or_else(|| auth_test.as_ref().and_then(|a| a.user_id.clone()));
    let user_name = auth_test.as_ref().and_then(|a| a.user.clone());

    let refresh_token = authed_user
        .refresh_token
        .clone()
        .or(token_resp.refresh_token.clone());
    let expires_at = authed_user
        .expires_in
        .or(token_resp.expires_in)
        .map(|secs| now_epoch_secs() + secs);
    let scope = authed_user
        .scope
        .clone()
        .or(token_resp.scope.clone())
        .or_else(|| Some(REQUESTED_USER_SCOPES.to_string()));

    let connector_id = format!("slack:{team_id}");
    let rec = ConnectorRecord {
        id: connector_id.clone(),
        provider: PROVIDER_ID.to_string(),
        endpoint: endpoints.mcp_endpoint.clone(),
        client_id: Some(params.client_id.to_string()),
        client_secret: None,
        access_token: Some(access_token),
        refresh_token,
        token_expires_at: expires_at,
        scope,
        account_name: user_name,
        account_email: None,
        account_id: user_id,
        tenant_id: Some(team_id),
        tenant_name: team_name,
        tenant_url: team_url,
        sites_json: None,
        status: "connected".to_string(),
        last_error: None,
        updated_at: String::new(),
        created_at: String::new(),
    };

    let saved = {
        let conn =
            crate::diagnostics::lock_db_mutex(conn_mutex, "slack_mcp::complete_slack_oauth")?;
        upsert_connector(&conn, &rec).map_err(|e| e.to_string())?;
        let count = count_projects_using_slack_connector(&conn, &connector_id)
            .map_err(|e| e.to_string())?;
        let stored = get_connector(&conn, &connector_id)
            .map_err(|e| e.to_string())?
            .unwrap_or(rec);
        build_account_status(stored, count)
    };

    Ok(saved)
}

/// Disconnects a Slack connector in `conn`, returning confirmation metadata if projects use it.
pub fn disconnect_slack_account_in_conn(
    conn: &rusqlite::Connection,
    connector_id: &str,
    force: bool,
) -> Result<Value, String> {
    let assigned =
        count_projects_using_slack_connector(conn, connector_id).map_err(|e| e.to_string())?;

    if assigned > 0 && !force {
        return Ok(json!({
            "disconnected": false,
            "requires_confirmation": true,
            "assigned_project_count": assigned,
        }));
    }

    clear_slack_connector_from_projects(conn, connector_id).map_err(|e| e.to_string())?;
    delete_connector(conn, connector_id).map_err(|e| e.to_string())?;

    Ok(json!({
        "disconnected": true,
        "requires_confirmation": false,
        "assigned_project_count": assigned,
    }))
}

/// Assigns or clears the Slack connector ID for a project in `conn`.
pub fn set_project_slack_account_in_conn(
    conn: &rusqlite::Connection,
    project_id: i64,
    connector_id: Option<&str>,
) -> Result<Project, String> {
    set_project_slack_connector(conn, project_id, connector_id)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_resolve_callback_port_from_overrides_and_fallbacks() {
        assert_eq!(resolve_callback_port_from(None), DEFAULT_CALLBACK_PORT);
        assert_eq!(resolve_callback_port_from(Some("")), DEFAULT_CALLBACK_PORT);
        assert_eq!(
            resolve_callback_port_from(Some("   ")),
            DEFAULT_CALLBACK_PORT
        );
        assert_eq!(resolve_callback_port_from(Some("0")), DEFAULT_CALLBACK_PORT);
        assert_eq!(
            resolve_callback_port_from(Some("-1")),
            DEFAULT_CALLBACK_PORT
        );
        assert_eq!(
            resolve_callback_port_from(Some("65536")),
            DEFAULT_CALLBACK_PORT
        );
        assert_eq!(
            resolve_callback_port_from(Some("abc")),
            DEFAULT_CALLBACK_PORT
        );
        assert_eq!(resolve_callback_port_from(Some("1")), 1);
        assert_eq!(resolve_callback_port_from(Some("65535")), 65535);
        assert_eq!(resolve_callback_port_from(Some("49000")), 49000);
        assert_eq!(resolve_callback_port_from(Some("  49001\n")), 49001);
    }

    #[test]
    fn test_build_slack_authorize_url_uses_configured_endpoints() {
        let endpoints = SlackEndpoints {
            authorize_url: "http://127.0.0.1:9999/oauth/authorize".to_string(),
            ..Default::default()
        };
        let url = build_slack_authorize_url(
            "cid-1",
            "https://example.com/cb?a=1",
            "st&1",
            "ch-1",
            &endpoints,
        )
        .unwrap();
        let parsed = url::Url::parse(&url).unwrap();
        assert_eq!(parsed.host_str(), Some("127.0.0.1"));
        assert_eq!(parsed.port(), Some(9999));
        let pairs: std::collections::HashMap<String, String> = parsed
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        assert_eq!(pairs.get("client_id").map(String::as_str), Some("cid-1"));
        assert_eq!(
            pairs.get("user_scope").map(String::as_str),
            Some(REQUESTED_USER_SCOPES)
        );
        assert_eq!(pairs.get("state").map(String::as_str), Some("st&1"));
        assert_eq!(
            pairs.get("redirect_uri").map(String::as_str),
            Some("https://example.com/cb?a=1")
        );
    }

    #[test]
    fn test_pkce_challenge_rfc7636_vector_and_empty_input() {
        // RFC 7636 Appendix B test vector
        let challenge = pkce_challenge("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk");
        assert_eq!(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
        assert!(!challenge.contains(['=', '+', '/']));

        let empty_challenge = pkce_challenge("");
        assert_eq!(
            empty_challenge,
            "47DEQpj8HBSa-_TImW-5JCeuQeRkm5NMpJWZG3hSuFU"
        );
        assert!(!empty_challenge.contains(['=', '+', '/']));
    }

    #[test]
    fn test_random_urlsafe_lengths_alphabet_and_uniqueness() {
        assert_eq!(random_urlsafe(0), "");
        let a = random_urlsafe(16);
        let b = random_urlsafe(16);
        let c = random_urlsafe(32);
        assert_eq!(a.len(), 22);
        assert_eq!(c.len(), 43);
        assert_ne!(a, b);
        assert!(
            a.bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-' || ch == b'_')
        );
        assert!(
            c.bytes()
                .all(|ch| ch.is_ascii_alphanumeric() || ch == b'-' || ch == b'_')
        );
    }

    #[test]
    fn test_build_account_status_maps_fields_and_redacts_secrets() {
        let rec = ConnectorRecord {
            id: "slack:T123".to_string(),
            provider: PROVIDER_ID.to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            client_id: Some("client-1".to_string()),
            client_secret: Some("super-secret-client".to_string()),
            access_token: Some("xoxp-secret-access".to_string()),
            refresh_token: Some("xoxr-secret-refresh".to_string()),
            token_expires_at: Some(1_800_000_000),
            scope: Some("chat:write".to_string()),
            account_name: Some("kamil".to_string()),
            account_email: Some("kamil@example.com".to_string()),
            account_id: Some("U999".to_string()),
            tenant_id: Some("T123".to_string()),
            tenant_name: Some("Acme Corp".to_string()),
            tenant_url: Some("https://acme.slack.com".to_string()),
            sites_json: None,
            status: "connected".to_string(),
            last_error: Some("none".to_string()),
            updated_at: "2026-11-28T00:00:00Z".to_string(),
            created_at: "2026-11-27T00:00:00Z".to_string(),
        };

        let status = build_account_status(rec, 3);
        assert_eq!(status.id, "slack:T123");
        assert_eq!(status.provider, "slack");
        assert_eq!(status.workspace_id.as_deref(), Some("T123"));
        assert_eq!(status.workspace_name.as_deref(), Some("Acme Corp"));
        assert_eq!(
            status.workspace_url.as_deref(),
            Some("https://acme.slack.com")
        );
        assert_eq!(status.assigned_project_count, 3);
        assert_eq!(status.updated_at.as_deref(), Some("2026-11-28T00:00:00Z"));

        let json_val = serde_json::to_value(&status).unwrap();
        let obj = json_val.as_object().unwrap();
        assert!(!obj.contains_key("access_token"));
        assert!(!obj.contains_key("refresh_token"));
        assert!(!obj.contains_key("client_secret"));
        let serialized = json_val.to_string();
        assert!(!serialized.contains("xoxp-secret-access"));
        assert!(!serialized.contains("xoxr-secret-refresh"));
        assert!(!serialized.contains("super-secret-client"));
    }

    #[test]
    fn test_slack_oauth_and_auth_test_response_deserialization() {
        let v2: SlackOAuthAccessResponse = serde_json::from_value(json!({
            "ok": true,
            "authed_user": {
                "id": "U1",
                "scope": "chat:write",
                "access_token": "xoxp-1",
                "refresh_token": "xoxr-1",
                "expires_in": 43200
            },
            "team": { "id": "T1", "name": "Workspace" }
        }))
        .unwrap();
        assert!(v2.ok);
        assert_eq!(
            v2.authed_user
                .as_ref()
                .and_then(|u| u.access_token.as_deref()),
            Some("xoxp-1")
        );
        assert_eq!(v2.team.as_ref().and_then(|t| t.id.as_deref()), Some("T1"));

        let refresh: SlackOAuthAccessResponse = serde_json::from_value(json!({
            "ok": true,
            "access_token": "xoxp-2",
            "refresh_token": "xoxr-2",
            "expires_in": 3600,
            "scope": "chat:write"
        }))
        .unwrap();
        assert!(refresh.authed_user.is_none());
        assert_eq!(refresh.access_token.as_deref(), Some("xoxp-2"));
        assert_eq!(refresh.refresh_token.as_deref(), Some("xoxr-2"));
        assert_eq!(refresh.expires_in, Some(3600));

        let err_resp: SlackOAuthAccessResponse = serde_json::from_value(json!({
            "ok": false,
            "error": "invalid_code"
        }))
        .unwrap();
        assert!(!err_resp.ok);
        assert_eq!(err_resp.error.as_deref(), Some("invalid_code"));

        let auth_ok: SlackAuthTestResponse = serde_json::from_value(json!({
            "ok": true,
            "user": "kamil",
            "user_id": "U1",
            "team": "Acme",
            "team_id": "T1",
            "url": "https://acme.slack.com/"
        }))
        .unwrap();
        assert!(auth_ok.ok);
        assert_eq!(auth_ok.team_id.as_deref(), Some("T1"));

        let auth_fail: SlackAuthTestResponse =
            serde_json::from_value(json!({ "ok": false })).unwrap();
        assert!(!auth_fail.ok);
        assert!(auth_fail.user.is_none());
    }

    #[test]
    fn test_get_slack_default_client_id_and_port_constants() {
        assert!(!DEFAULT_CLIENT_ID.trim().is_empty());
        assert_eq!(SLACK_PORT_ENV, "KLINGKRUNK_SLACK_PORT");
        assert_eq!(DEFAULT_CALLBACK_PORT, 48921);
        assert_eq!(PROVIDER_ID, "slack");
    }

    #[test]
    fn list_slack_accounts_from_conn_aggregates_project_counts() {
        let dir = crate::test_support::tempdir().unwrap();
        let p1_dir = dir.path().join("p1");
        let p2_dir = dir.path().join("p2");
        std::fs::create_dir_all(&p1_dir).unwrap();
        std::fs::create_dir_all(&p2_dir).unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let p1 = crate::domains::projects::add_project(&conn, p1_dir.to_str().unwrap()).unwrap();
        let _p2 = crate::domains::projects::add_project(&conn, p2_dir.to_str().unwrap()).unwrap();

        let make_rec = |id: &str, provider: &str, team: Option<&str>| ConnectorRecord {
            id: id.to_string(),
            provider: provider.to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            client_id: None,
            client_secret: None,
            access_token: Some("xoxp-ok".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("chat:write".to_string()),
            account_name: Some("Tester".to_string()),
            account_email: None,
            account_id: Some("U1".to_string()),
            tenant_id: Some(id.to_string()),
            tenant_name: team.map(ToString::to_string),
            tenant_url: None,
            sites_json: None,
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };

        upsert_connector(&conn, &make_rec("slack:T1", PROVIDER_ID, Some("Acme"))).unwrap();
        upsert_connector(&conn, &make_rec("slack:T2", PROVIDER_ID, Some("Beta"))).unwrap();
        upsert_connector(&conn, &make_rec("github:1", "github", None)).unwrap();

        set_project_slack_connector(&conn, p1.id, Some("slack:T1")).unwrap();

        let accounts = list_slack_accounts_from_conn(&conn).unwrap();
        assert_eq!(accounts.len(), 2);
        let t1 = accounts.iter().find(|a| a.id == "slack:T1").unwrap();
        let t2 = accounts.iter().find(|a| a.id == "slack:T2").unwrap();
        assert_eq!(t1.assigned_project_count, 1);
        assert_eq!(t1.workspace_name.as_deref(), Some("Acme"));
        assert_eq!(t2.assigned_project_count, 0);
        assert_eq!(t2.workspace_name.as_deref(), Some("Beta"));

        // Non-Slack connector IDs must be rejected by set_project_slack_connector
        let err = set_project_slack_connector(&conn, p1.id, Some("github:1")).unwrap_err();
        assert!(err.contains("not a Slack workspace"));
    }
}
