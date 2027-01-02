use super::auth::{refresh_github_token_if_needed_with_sink, resolve_project_github_connector};
use super::{
    GITHUB_REST_LOG_LABEL, GithubEndpoints, GithubEventSink, is_github_credentials_expired_error,
    notify_github_credentials_expired,
};
use crate::domains::connectors::mcp::{
    HttpFallbackTransport, McpClient, McpClientConfig, send_logged_reqwest,
};
use crate::domains::connectors::repository::ConnectorRecord;
use reqwest::header::{ACCEPT, AUTHORIZATION, HeaderName, USER_AGENT};
use serde_json::Value;
use std::sync::Mutex;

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

pub(super) const TOOL_LIST_ISSUES: &str = "list_issues";
pub(super) const TOOL_SEARCH_ISSUES: &str = "search_issues";
pub(super) const TOOL_ISSUE_READ: &str = "issue_read";
pub(super) const ISSUE_READ_METHOD_GET: &str = "get";
pub(super) const ISSUE_READ_METHOD_GET_COMMENTS: &str = "get_comments";
pub(super) const ISSUE_READ_METHOD_GET_SUB_ISSUES: &str = "get_sub_issues";
pub(super) const TOOL_ISSUE_WRITE: &str = "issue_write";
pub(super) const TOOL_CREATE_ISSUE: &str = "create_issue";
pub(super) const TOOL_UPDATE_ISSUE_STATUS: &str = "update_issue_status";
pub(super) const DEFAULT_OPEN_ISSUES_QUERY: &str = "is:open";
pub(super) const NO_PARENT_ISSUE_QUALIFIER: &str = "no:parent-issue";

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

// ---------------------------------------------------------------------------
// MCP JSON-RPC Client (Streamable HTTP + SSE fallback via mcp::client)
// ---------------------------------------------------------------------------

pub(crate) fn allowed_tools_header() -> String {
    ALLOWED_TOOLS
        .iter()
        .chain(INTERNAL_MCP_TOOLS.iter())
        .copied()
        .collect::<Vec<_>>()
        .join(",")
}

const GITHUB_MCP_LOG_TARGET: &str = "connectors.github.mcp";

async fn connect_github_mcp_session(
    http: reqwest::Client,
    access_token: String,
    endpoints: &GithubEndpoints,
) -> Result<McpClient, String> {
    let config = McpClientConfig::new(&endpoints.mcp_endpoint, "GitHub MCP")
        .with_log_target(GITHUB_MCP_LOG_TARGET)
        .with_header(USER_AGENT, "KlingKrunk")
        .with_header(
            HeaderName::from_static("x-mcp-tools"),
            allowed_tools_header(),
        )
        .with_http_fallback(endpoints.http_fallback.clone());
    McpClient::connect(config, http, access_token).await
}

pub(crate) async fn call_github_tool_checked(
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

pub(crate) async fn run_with_github_mcp_session<T, F, Fut>(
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

pub(crate) fn decode_github_mcp_json<T: serde::de::DeserializeOwned>(
    val: &Value,
    context: &str,
) -> Result<T, String> {
    let res = match val {
        Value::String(s) => serde_json::from_str::<T>(s.trim()),
        other => serde_json::from_value::<T>(other.clone()),
    };
    res.map_err(|err| {
        crate::logging::warn(
            "connectors.github.mcp",
            "Unexpected GitHub MCP response payload",
            serde_json::json!({
                "context": context,
                "origin_error": err.to_string(),
                "response": val,
            }),
        );
        format!("Unexpected GitHub MCP {context} response: {err}")
    })
}

pub(crate) async fn github_rest_get_json(
    http: &reqwest::Client,
    access_token: &str,
    url: &str,
    fallback: Option<&HttpFallbackTransport>,
) -> Option<Value> {
    let resp = send_logged_reqwest(
        http,
        http.get(url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        fallback,
        GITHUB_MCP_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .ok()?;
    if !resp.status.is_success() {
        return None;
    }
    resp.json::<Value>().ok()
}

/// Resolves the assigned GitHub account for `project_id` (no fallback) and runs an MCP tool.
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

#[cfg(test)]
mod tests {
    use super::*;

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
    fn github_mcp_and_rest_emit_redacted_bounded_debug_logs() {
        use crate::db::init_schema;
        use crate::domains::connectors::mcp::HttpResponseData;
        use crate::domains::connectors::upsert_connector;
        use crate::domains::projects::{add_project, set_project_github_connector};
        use serde_json::json;
        use std::sync::Arc;

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let tmp = crate::test_support::tempdir().unwrap();
        let proj = add_project(&conn, tmp.path().to_str().unwrap()).unwrap();

        let secret_token = "ghu_github_mcp_secret_token_123";
        upsert_connector(
            &conn,
            &ConnectorRecord {
                id: "gh-mcp-log-1".to_string(),
                provider: "github".to_string(),
                endpoint: super::super::MCP_ENDPOINT.to_string(),
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some(secret_token.to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                scope: Some("repo".to_string()),
                account_name: Some("octocat".to_string()),
                account_email: None,
                account_id: Some("42".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                status: "connected".to_string(),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            },
        )
        .unwrap();
        set_project_github_connector(&conn, proj.id, Some("gh-mcp-log-1")).unwrap();
        let conn_mutex = Mutex::new(conn);

        let large_text = "x".repeat(5_000);
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let large_text = large_text.clone();
            Box::pin(async move {
                if *req.method() == reqwest::Method::GET {
                    let body = json!({
                        "token": "ghs_rest_body_secret",
                        "echo": secret_token,
                        "data": large_text,
                    })
                    .to_string()
                    .into_bytes();
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body,
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let resp = match method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2025-03-26", "capabilities": {} }
                    }),
                    "tools/call" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{
                                "type": "text",
                                "text": json!({ "echo": secret_token, "blob": large_text }).to_string()
                            }]
                        }
                    }),
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport.clone()));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let (_, logs) = rt.block_on(crate::logging::with_scoped_debug_logs_async(
            true,
            crate::logging::capture_logs_async(async {
                call_project_github_tool_with_endpoints(
                    &http,
                    &conn_mutex,
                    proj.id,
                    "pull_request_read",
                    json!({ "owner": "acme", "repo": "web", "pullNumber": 1, "access_token": secret_token }),
                    &endpoints,
                )
                .await
                .unwrap();

                let rest_val = github_rest_get_json(
                    &http,
                    secret_token,
                    "https://api.github.com/repos/acme/web/pulls/1?access_token=query_secret",
                    Some(&transport),
                )
                .await
                .unwrap();
                assert!(rest_val.get("data").is_some());
            }),
        ));

        let mcp_call_logs: Vec<_> = logs
            .iter()
            .filter(|e| {
                e.target == "connectors.github.mcp"
                    && e.message == "MCP JSON-RPC request completed"
                    && e.context.get("tool_name").and_then(|v| v.as_str())
                        == Some("pull_request_read")
            })
            .collect();
        assert_eq!(mcp_call_logs.len(), 1);
        assert_eq!(mcp_call_logs[0].level, crate::logging::LogLevel::Debug);
        assert_eq!(mcp_call_logs[0].context["response"]["status"], 200);
        assert_eq!(mcp_call_logs[0].context["response"]["truncated"], true);
        assert!(
            mcp_call_logs[0].context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 5_000
        );
        assert_eq!(
            mcp_call_logs[0].context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );
        assert_eq!(
            mcp_call_logs[0].context["request"]["headers"]["authorization"],
            crate::logging::REDACTED_VALUE
        );
        assert_eq!(
            mcp_call_logs[0].context["request"]["params"]["arguments"]["access_token"],
            crate::logging::REDACTED_VALUE
        );

        let rest_logs: Vec<_> = logs
            .iter()
            .filter(|e| {
                e.target == "connectors.github.mcp"
                    && e.context.get("method").and_then(|v| v.as_str()) == Some("GET")
            })
            .collect();
        assert_eq!(rest_logs.len(), 1);
        assert_eq!(rest_logs[0].level, crate::logging::LogLevel::Debug);
        assert_eq!(rest_logs[0].context["status"], 200);
        assert!(rest_logs[0].context["duration_ms"].is_u64());
        assert_eq!(
            rest_logs[0].context["url"],
            "https://api.github.com/repos/acme/web/pulls/1?access_token=[REDACTED]"
        );
        assert_eq!(rest_logs[0].context["response"]["truncated"], true);
        assert!(
            rest_logs[0].context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 5_000
        );
        assert_eq!(
            rest_logs[0].context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );

        let serialized = serde_json::to_string(&logs).unwrap();
        assert!(!serialized.contains(secret_token));
        assert!(!serialized.contains("ghs_rest_body_secret"));
        assert!(!serialized.contains("query_secret"));
    }
}
