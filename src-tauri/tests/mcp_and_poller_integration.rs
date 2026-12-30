use http::{Request, Response, StatusCode};
use http_body_util::{BodyExt, Full};
use hyper::body::Bytes;
use hyper_util::rt::TokioIo;
use klingkrunk_core::db::init_schema;
use klingkrunk_core::domains::connectors::atlassian::{
    AtlassianEndpoints, AtlassianOAuthExchangeParams, CreateAtlassianIssueParams,
    complete_atlassian_oauth_with_endpoints, create_atlassian_issue_with_endpoints,
    discover_oauth_metadata_with_endpoints, get_atlassian_issue_with_endpoints,
    list_atlassian_issue_types_with_endpoints, list_atlassian_projects_with_endpoints,
    register_atlassian_client_with_endpoints, search_atlassian_issues_with_endpoints,
};
use klingkrunk_core::domains::connectors::github::{
    GITHUB_CREDENTIALS_EXPIRED_EVENT, GithubCredentialsExpiredPayload, GithubEndpoints,
    GithubEventSink, GithubIssueSearchParams, call_project_github_tool_with_endpoints_and_sink,
    is_github_credentials_expired_error, poll_github_device_flow_with_endpoints,
    search_github_issues_with_endpoints_and_sink, start_github_device_flow_with_endpoints,
};
use klingkrunk_core::domains::connectors::mcp::{
    DEFAULT_STREAM_READ_TIMEOUT, HttpFallbackTransport, HttpResponseData, OAuthCallbackCopy,
    bind_loopback_listener, wait_for_oauth_callback_with_accept,
    wait_for_oauth_callback_with_read_timeout,
};
use klingkrunk_core::domains::connectors::slack::{
    DEFAULT_CALLBACK_PORT, SlackEndpoints, SlackOAuthExchangeParams, build_slack_authorize_url,
    complete_slack_oauth_with_endpoints, resolve_callback_port_from,
    send_slack_message_with_endpoints,
};
use klingkrunk_core::domains::connectors::{ConnectorRecord, get_connector, upsert_connector};
use klingkrunk_core::domains::projects::{
    add_project, set_project_github_connector, set_project_slack_connector,
};
use klingkrunk_core::domains::pull_requests::{
    CreatePullRequestParams, GithubApiConfig, PrNotificationSink, PrPollStatusPayload,
    PrPollerState, PrUpdatedPayload, SqlitePrPollerRepo,
    find_or_create_pull_request_with_endpoints, get_pr_status, poll_cycle_with_stagger,
    squash_merge_task_pr,
};
use klingkrunk_core::domains::tasks::{NewTask, create_task, update_task_pr_url};
use rusqlite::Connection;
use serde_json::{Value, json};
use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::io::{ErrorKind, Read, Write};
use std::net::TcpStream;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tempfile::tempdir;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tower::{Service, ServiceExt};

type RouterFn = Arc<dyn Fn(Request<Vec<u8>>) -> Response<Vec<u8>> + Send + Sync>;

#[derive(Clone)]
struct CapturedRequest {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

impl CapturedRequest {
    fn from_http(req: &Request<Vec<u8>>) -> Self {
        let method = req.method().as_str().to_string();
        let path = req.uri().path().to_string();
        let mut query = HashMap::new();
        if let Some(q) = req.uri().query() {
            for (k, v) in url::form_urlencoded::parse(q.as_bytes()) {
                query.insert(k.into_owned(), v.into_owned());
            }
        }
        let mut headers = HashMap::new();
        for (name, val) in req.headers() {
            if let Ok(s) = val.to_str() {
                headers.insert(name.as_str().to_ascii_lowercase(), s.to_string());
            }
        }
        Self {
            method,
            path,
            query,
            headers,
            body: req.body().clone(),
        }
    }

    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .get(&name.to_ascii_lowercase())
            .map(String::as_str)
    }

    fn form_params(&self) -> HashMap<String, String> {
        let mut map = HashMap::new();
        for (k, v) in url::form_urlencoded::parse(&self.body) {
            map.insert(k.into_owned(), v.into_owned());
        }
        map
    }

    fn json_body(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap_or(Value::Null)
    }
}

fn json_resp(status: StatusCode, headers: &[(&str, &str)], body: &Value) -> Response<Vec<u8>> {
    let mut builder = Response::builder()
        .status(status)
        .header("content-type", "application/json");
    for (k, v) in headers {
        builder = builder.header(*k, *v);
    }
    builder
        .body(serde_json::to_vec(body).unwrap())
        .expect("valid json response")
}

fn text_resp(
    status: StatusCode,
    content_type: &str,
    headers: &[(&str, &str)],
    body: &str,
) -> Response<Vec<u8>> {
    let mut builder = Response::builder()
        .status(status)
        .header("content-type", content_type);
    for (k, v) in headers {
        builder = builder.header(*k, *v);
    }
    builder
        .body(body.as_bytes().to_vec())
        .expect("valid text response")
}

fn empty_resp(status: StatusCode, headers: &[(&str, &str)]) -> Response<Vec<u8>> {
    let mut builder = Response::builder().status(status);
    for (k, v) in headers {
        builder = builder.header(*k, *v);
    }
    builder.body(Vec::new()).expect("valid empty response")
}

fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn decode_chunked_body(buf: &[u8]) -> Option<(Vec<u8>, usize)> {
    let mut pos = 0usize;
    let mut out = Vec::new();
    loop {
        let rest = buf.get(pos..)?;
        let line_end = rest.windows(2).position(|w| w == b"\r\n")?;
        let size_line = std::str::from_utf8(&rest[..line_end]).ok()?.trim();
        let size_hex = size_line.split(';').next().unwrap_or(size_line).trim();
        let chunk_len = usize::from_str_radix(size_hex, 16).ok()?;
        pos += line_end + 2;
        if chunk_len == 0 {
            if buf.get(pos..pos + 2)? == b"\r\n" {
                pos += 2;
                return Some((out, pos));
            }
            return None;
        }
        let chunk = buf.get(pos..pos + chunk_len)?;
        out.extend_from_slice(chunk);
        pos += chunk_len;
        if buf.get(pos..pos + 2)? != b"\r\n" {
            return None;
        }
        pos += 2;
    }
}

async fn serve_http1_stream<IO>(mut io: IO, router: RouterFn)
where
    IO: AsyncRead + AsyncWrite + Unpin + Send + 'static,
{
    let mut svc = tower::service_fn(move |req: Request<Vec<u8>>| {
        let router = Arc::clone(&router);
        async move { Ok::<_, std::convert::Infallible>((router)(req)) }
    });

    let mut buf = Vec::<u8>::new();
    let mut tmp = [0u8; 4096];

    loop {
        let header_end = loop {
            if let Some(idx) = find_header_end(&buf) {
                break idx;
            }
            match io.read(&mut tmp).await {
                Ok(0) => return,
                Ok(n) => buf.extend_from_slice(&tmp[..n]),
                Err(_) => return,
            }
        };

        let head_end = header_end + 4;
        let mut parsed_headers = [httparse::EMPTY_HEADER; 64];
        let mut req_parsed = httparse::Request::new(&mut parsed_headers);
        let status = match req_parsed.parse(&buf[..head_end]) {
            Ok(s) => s,
            Err(_) => return,
        };
        if status.is_partial() {
            return;
        }

        let method = req_parsed.method.unwrap_or("GET").to_string();
        let target = req_parsed.path.unwrap_or("/").to_string();

        let mut content_length: Option<usize> = None;
        let mut is_chunked = false;
        let mut close_conn = false;

        let mut builder = Request::builder().method(method.as_str()).uri(&target);
        for h in req_parsed.headers.iter() {
            let name = h.name;
            let val = String::from_utf8_lossy(h.value).trim().to_string();
            if name.eq_ignore_ascii_case("content-length") {
                content_length = val.parse::<usize>().ok();
            } else if name.eq_ignore_ascii_case("transfer-encoding")
                && val.to_ascii_lowercase().contains("chunked")
            {
                is_chunked = true;
            } else if name.eq_ignore_ascii_case("connection") && val.eq_ignore_ascii_case("close") {
                close_conn = true;
            }
            builder = builder.header(name, val);
        }

        buf.drain(..head_end);

        let body = if is_chunked {
            loop {
                if let Some((decoded, consumed)) = decode_chunked_body(&buf) {
                    buf.drain(..consumed);
                    break decoded;
                }
                match io.read(&mut tmp).await {
                    Ok(0) => return,
                    Ok(n) => buf.extend_from_slice(&tmp[..n]),
                    Err(_) => return,
                }
            }
        } else if let Some(len) = content_length {
            while buf.len() < len {
                match io.read(&mut tmp).await {
                    Ok(0) => return,
                    Ok(n) => buf.extend_from_slice(&tmp[..n]),
                    Err(_) => return,
                }
            }
            buf.drain(..len).collect::<Vec<u8>>()
        } else {
            Vec::new()
        };

        let http_req = match builder.body(body) {
            Ok(r) => r,
            Err(_) => return,
        };

        if svc.ready().await.is_err() {
            return;
        }
        let resp = match svc.call(http_req).await {
            Ok(r) => r,
            Err(_) => return,
        };

        let reason = resp.status().canonical_reason().unwrap_or("OK");
        let mut raw = format!(
            "HTTP/1.1 {} {}\r\nContent-Length: {}\r\n",
            resp.status().as_u16(),
            reason,
            resp.body().len()
        );
        for (name, val) in resp.headers() {
            if name.as_str().eq_ignore_ascii_case("content-length")
                || name.as_str().eq_ignore_ascii_case("transfer-encoding")
            {
                continue;
            }
            if let Ok(v) = val.to_str() {
                raw.push_str(&format!("{}: {}\r\n", name.as_str(), v));
            }
        }
        if close_conn {
            raw.push_str("Connection: close\r\n");
        }
        raw.push_str("\r\n");

        if io.write_all(raw.as_bytes()).await.is_err() {
            return;
        }
        if !resp.body().is_empty() && io.write_all(resp.body()).await.is_err() {
            return;
        }
        if io.flush().await.is_err() {
            return;
        }
        if close_conn {
            return;
        }
    }
}

struct MockHttpServer {
    port: u16,
    router: RouterFn,
    accept_task: JoinHandle<()>,
}

impl MockHttpServer {
    async fn start<F>(handler: F) -> Self
    where
        F: Fn(Request<Vec<u8>>) -> Response<Vec<u8>> + Send + Sync + 'static,
    {
        let router: RouterFn = Arc::new(handler);
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind local mock TCP listener");
        let port = listener.local_addr().unwrap().port();
        let router_clone = Arc::clone(&router);
        let accept_task = tokio::spawn(async move {
            loop {
                let Ok((stream, _)) = listener.accept().await else {
                    break;
                };
                let r = Arc::clone(&router_clone);
                tokio::spawn(serve_http1_stream(stream, r));
            }
        });
        Self {
            port,
            router,
            accept_task,
        }
    }

    fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.port)
    }

    fn fallback_transport(&self) -> Option<HttpFallbackTransport> {
        let require_tcp = std::env::var("KLINGKRUNK_REQUIRE_TCP")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);
        if require_tcp {
            return None;
        }

        let router = Arc::clone(&self.router);
        Some(
            HttpFallbackTransport(
                Arc::new(
                    move |req: reqwest::Request| -> Pin<
                        Box<dyn Future<Output = Result<HttpResponseData, String>> + Send>,
                    > {
                        let router = Arc::clone(&router);
                        Box::pin(async move {
                            let (client_io, server_io) =
                                tokio::net::UnixStream::pair().map_err(|e| e.to_string())?;
                            tokio::spawn(serve_http1_stream(server_io, router));

                            let mut path_and_query = req.url().path().to_string();
                            if let Some(q) = req.url().query() {
                                path_and_query.push('?');
                                path_and_query.push_str(q);
                            }
                            let host = req.url().host_str().unwrap_or("127.0.0.1");
                            let host_header = match req.url().port() {
                                Some(p) => format!("{host}:{p}"),
                                None => host.to_string(),
                            };

                            let mut builder = Request::builder()
                                .method(req.method().as_str())
                                .uri(path_and_query)
                                .header("host", host_header);
                            for (name, val) in req.headers() {
                                if let Ok(s) = val.to_str() {
                                    builder = builder.header(name.as_str(), s);
                                }
                            }
                            let body_bytes = req
                                .body()
                                .and_then(|b| b.as_bytes())
                                .unwrap_or_default()
                                .to_vec();
                            let http_req = builder
                                .body(Full::new(Bytes::from(body_bytes)))
                                .map_err(|e| e.to_string())?;

                            let (mut sender, conn) =
                                hyper::client::conn::http1::handshake(TokioIo::new(client_io))
                                    .await
                                    .map_err(|e| e.to_string())?;
                            tokio::spawn(async move {
                                let _ = conn.await;
                            });

                            let resp = sender
                                .send_request(http_req)
                                .await
                                .map_err(|e| e.to_string())?;
                            let status = reqwest::StatusCode::from_u16(resp.status().as_u16())
                                .map_err(|e| e.to_string())?;
                            let mut headers = reqwest::header::HeaderMap::new();
                            for (name, val) in resp.headers() {
                                if let (Ok(hn), Ok(hv)) = (
                                    reqwest::header::HeaderName::from_bytes(
                                        name.as_str().as_bytes(),
                                    ),
                                    reqwest::header::HeaderValue::from_bytes(val.as_bytes()),
                                ) {
                                    headers.append(hn, hv);
                                }
                            }
                            let collected = resp
                                .into_body()
                                .collect()
                                .await
                                .map_err(|e| e.to_string())?
                                .to_bytes()
                                .to_vec();
                            Ok(HttpResponseData {
                                status,
                                headers,
                                body: collected,
                            })
                        })
                    },
                ),
            ),
        )
    }
}

impl Drop for MockHttpServer {
    fn drop(&mut self) {
        self.accept_task.abort();
    }
}

fn require_tcp_env() -> bool {
    std::env::var("KLINGKRUNK_REQUIRE_TCP")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn github_device_flow_mcp_pr_creation_and_422_rest_fallback() {
    let poll_attempt = Arc::new(Mutex::new(0usize));
    let pr_exists_mode = Arc::new(Mutex::new(false));
    let seen = Arc::new(Mutex::new(Vec::<String>::new()));

    let poll_attempt_c = Arc::clone(&poll_attempt);
    let pr_exists_c = Arc::clone(&pr_exists_mode);
    let seen_c = Arc::clone(&seen);

    let server = MockHttpServer::start(move |req| {
        let cap = CapturedRequest::from_http(&req);
        seen_c
            .lock()
            .unwrap()
            .push(format!("{} {}", cap.method, cap.path));

        match (cap.method.as_str(), cap.path.as_str()) {
            ("POST", "/login/device/code") => {
                assert_eq!(cap.header("accept"), Some("application/json"));
                assert_eq!(cap.header("user-agent"), Some("KlingKrunk"));
                let form = cap.form_params();
                assert_eq!(form.get("client_id").map(String::as_str), Some("gh-cid-1"));
                assert!(form.get("scope").is_some_and(|s| s.contains("repo")));
                json_resp(
                    StatusCode::OK,
                    &[],
                    &json!({
                        "device_code": "dc-1",
                        "user_code": "ABCD-1234",
                        "verification_uri": "http://127.0.0.1/login/device",
                        "expires_in": 900,
                        "interval": 5
                    }),
                )
            }
            ("POST", "/login/oauth/access_token") => {
                let form = cap.form_params();
                match form.get("grant_type").map(String::as_str) {
                    Some("urn:ietf:params:oauth:grant-type:device_code") => {
                        let mut attempt = poll_attempt_c.lock().unwrap();
                        *attempt += 1;
                        match *attempt {
                            1 => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({ "error": "authorization_pending" }),
                            ),
                            2 => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({ "error": "slow_down", "interval": 10 }),
                            ),
                            _ => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({
                                    "access_token": "gho_initial",
                                    "refresh_token": "ghr_1",
                                    "expires_in": 10,
                                    "scope": "repo"
                                }),
                            ),
                        }
                    }
                    Some("refresh_token") => {
                        assert_eq!(
                            form.get("refresh_token").map(String::as_str),
                            Some("ghr_1")
                        );
                        json_resp(
                            StatusCode::OK,
                            &[],
                            &json!({
                                "access_token": "gho_refreshed",
                                "refresh_token": "ghr_2",
                                "expires_in": 3600,
                                "scope": "repo"
                            }),
                        )
                    }
                    other => panic!("unexpected grant_type: {other:?}"),
                }
            }
            ("GET", "/user") => {
                assert_eq!(cap.header("authorization"), Some("Bearer gho_initial"));
                assert_eq!(cap.header("accept"), Some("application/vnd.github+json"));
                json_resp(
                    StatusCode::OK,
                    &[],
                    &json!({
                        "id": 101,
                        "login": "octocat",
                        "name": "The Octocat",
                        "email": null
                    }),
                )
            }
            ("GET", "/user/emails") => {
                assert_eq!(cap.header("authorization"), Some("Bearer gho_initial"));
                json_resp(
                    StatusCode::OK,
                    &[],
                    &json!([{ "email": "octo@example.com", "primary": true, "verified": true }]),
                )
            }
            ("POST", "/mcp/") => {
                assert_eq!(cap.header("authorization"), Some("Bearer gho_refreshed"));
                assert_eq!(cap.header("mcp-protocol-version"), Some("2025-03-26"));
                assert_eq!(cap.header("user-agent"), Some("KlingKrunk"));
                assert!(cap.header("x-mcp-tools").is_some_and(|v| !v.is_empty()));

                let body = cap.json_body();
                let rpc_method = body["method"].as_str().unwrap_or("");
                let id = body.get("id").cloned();

                match rpc_method {
                    "initialize" => json_resp(
                        StatusCode::OK,
                        &[("mcp-session-id", "gh-sess-1")],
                        &json!({ "jsonrpc": "2.0", "id": id, "result": { "capabilities": {} } }),
                    ),
                    "notifications/initialized" => {
                        assert_eq!(cap.header("mcp-session-id"), Some("gh-sess-1"));
                        empty_resp(StatusCode::ACCEPTED, &[])
                    }
                    "tools/call" => {
                        assert_eq!(cap.header("mcp-session-id"), Some("gh-sess-1"));
                        let tool_name = body["params"]["name"].as_str().unwrap_or("");
                        match tool_name {
                            "list_pull_requests" => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": { "content": [{ "type": "text", "text": "[]" }] }
                                }),
                            ),
                            "create_pull_request" => {
                                if *pr_exists_c.lock().unwrap() {
                                    json_resp(
                                        StatusCode::UNPROCESSABLE_ENTITY,
                                        &[],
                                        &json!({
                                            "jsonrpc": "2.0",
                                            "id": id,
                                            "error": {
                                                "code": -32000,
                                                "message": "Pull request already exists for org:feat-1"
                                            }
                                        }),
                                    )
                                } else {
                                    json_resp(
                                        StatusCode::OK,
                                        &[],
                                        &json!({
                                            "jsonrpc": "2.0",
                                            "id": id,
                                            "result": {
                                                "content": [{
                                                    "type": "text",
                                                    "text": "{\"html_url\":\"https://github.com/org/repo/pull/42\"}"
                                                }]
                                            }
                                        }),
                                    )
                                }
                            }
                            "pull_request_read" => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "isError": true,
                                        "content": [{ "type": "text", "text": "diff unavailable via MCP" }]
                                    }
                                }),
                            ),
                            other => panic!("unexpected GitHub MCP tool: {other}"),
                        }
                    }
                    other => panic!("unexpected GitHub MCP method: {other}"),
                }
            }
            ("GET", "/repos/org/repo/pulls") => {
                assert_eq!(cap.header("authorization"), Some("Bearer gho_refreshed"));
                assert_eq!(cap.query.get("head").map(String::as_str), Some("org:feat-1"));
                assert_eq!(cap.query.get("state").map(String::as_str), Some("open"));
                json_resp(
                    StatusCode::OK,
                    &[],
                    &json!([{ "html_url": "https://github.com/org/repo/pull/42" }]),
                )
            }
            ("GET", "/repos/org/repo/pulls/42") => {
                assert_eq!(cap.header("authorization"), Some("Bearer gho_refreshed"));
                assert_eq!(
                    cap.header("accept"),
                    Some("application/vnd.github.v3.diff")
                );
                text_resp(
                    StatusCode::OK,
                    "text/plain",
                    &[],
                    "diff --git a/src/lib.rs b/src/lib.rs\n+ok\n",
                )
            }
            other => panic!("unexpected GitHub HTTP request: {other:?}"),
        }
    })
    .await;

    let base = server.base_url();
    let endpoints = GithubEndpoints {
        mcp_endpoint: format!("{base}/mcp/"),
        device_code_url: format!("{base}/login/device/code"),
        oauth_token_url: format!("{base}/login/oauth/access_token"),
        api_base_url: base,
        http_fallback: server.fallback_transport(),
    };

    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("repo");
    std::fs::create_dir_all(&repo_dir).unwrap();
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
    let conn_mutex = Mutex::new(conn);
    let http = reqwest::Client::builder().no_proxy().build().unwrap();

    // 1. Device Flow start + pending + slow_down + connected (/user + /user/emails fallback)
    let started =
        start_github_device_flow_with_endpoints(&http, Some("gh-cid-1".to_string()), &endpoints)
            .await
            .unwrap();
    assert_eq!(started.device_code, "dc-1");
    assert_eq!(started.user_code, "ABCD-1234");

    let p1 = poll_github_device_flow_with_endpoints(
        &http,
        &conn_mutex,
        &started.device_code,
        &started.client_id,
        &endpoints,
    )
    .await
    .unwrap();
    assert_eq!(p1.status, "pending");

    let p2 = poll_github_device_flow_with_endpoints(
        &http,
        &conn_mutex,
        &started.device_code,
        &started.client_id,
        &endpoints,
    )
    .await
    .unwrap();
    assert_eq!(p2.status, "slow_down");
    assert_eq!(p2.interval, Some(10));

    let p3 = poll_github_device_flow_with_endpoints(
        &http,
        &conn_mutex,
        &started.device_code,
        &started.client_id,
        &endpoints,
    )
    .await
    .unwrap();
    assert_eq!(p3.status, "connected");
    let account = p3.account.unwrap();
    assert_eq!(account.id, "github:101");
    assert_eq!(account.account_email.as_deref(), Some("octo@example.com"));

    {
        let guard = conn_mutex.lock().unwrap();
        set_project_github_connector(&guard, project.id, Some(&account.id)).unwrap();
    }

    // 2. First PR creation triggers token refresh (expires_in=10 <= 60s leeway) + MCP create_pull_request
    let created = find_or_create_pull_request_with_endpoints(
        &http,
        &conn_mutex,
        project.id,
        CreatePullRequestParams {
            owner: "org",
            repo: "repo",
            head: "feat-1",
            base: "main",
            title: "Add feature",
            body: "Body",
            draft: false,
        },
        &endpoints,
    )
    .await
    .unwrap();
    assert!(created.created);
    assert_eq!(created.url, "https://github.com/org/repo/pull/42");
    assert!(created.diff.is_none());

    // Verify refreshed token was persisted in SQLite
    {
        let guard = conn_mutex.lock().unwrap();
        let rec = get_connector(&guard, "github:101").unwrap().unwrap();
        assert_eq!(rec.access_token.as_deref(), Some("gho_refreshed"));
        assert_eq!(rec.refresh_token.as_deref(), Some("ghr_2"));
    }

    // 3. 422 / "Pull request already exists" -> REST lookup + REST diff fallback
    *pr_exists_mode.lock().unwrap() = true;
    let fallback_outcome = find_or_create_pull_request_with_endpoints(
        &http,
        &conn_mutex,
        project.id,
        CreatePullRequestParams {
            owner: "org",
            repo: "repo",
            head: "feat-1",
            base: "main",
            title: "Add feature",
            body: "Body",
            draft: false,
        },
        &endpoints,
    )
    .await
    .unwrap();
    assert!(!fallback_outcome.created);
    assert_eq!(fallback_outcome.url, "https://github.com/org/repo/pull/42");
    assert_eq!(
        fallback_outcome.diff.as_deref(),
        Some("diff --git a/src/lib.rs b/src/lib.rs\n+ok\n")
    );

    let recorded = seen.lock().unwrap();
    assert!(recorded.contains(&"GET /user/emails".to_string()));
    assert!(recorded.contains(&"GET /repos/org/repo/pulls".to_string()));
    assert!(recorded.contains(&"GET /repos/org/repo/pulls/42".to_string()));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn atlassian_oauth_discovery_dcr_refresh_mcp_and_fallbacks() {
    #[derive(Clone, Copy)]
    enum SearchToolsMode {
        Full,
        SearchAtlassianOnly,
        SearchOnly,
    }

    let tools_mode = Arc::new(Mutex::new(SearchToolsMode::Full));
    let tools_mode_c = Arc::clone(&tools_mode);
    let base_holder = Arc::new(Mutex::new(String::new()));
    let base_holder_c = Arc::clone(&base_holder);

    let server = MockHttpServer::start(move |req| {
        let cap = CapturedRequest::from_http(&req);
        let base = base_holder_c.lock().unwrap().clone();

        match (cap.method.as_str(), cap.path.as_str()) {
            ("GET", "/.well-known/oauth-protected-resource/v2/mcp") => json_resp(
                StatusCode::OK,
                &[],
                &json!({
                    "resource": format!("{base}/v2/mcp"),
                    "authorization_servers": [format!("{base}/as")]
                }),
            ),
            ("GET", "/as/.well-known/oauth-authorization-server") => json_resp(
                StatusCode::OK,
                &[],
                &json!({
                    "authorization_endpoint": format!("{base}/authorize"),
                    "token_endpoint": format!("{base}/oauth/token"),
                    "registration_endpoint": format!("{base}/oauth/register")
                }),
            ),
            ("POST", "/oauth/register") => {
                let body = cap.json_body();
                assert_eq!(body["client_name"], "KlingKrunk");
                assert_eq!(body["token_endpoint_auth_method"], "none");
                json_resp(
                    StatusCode::OK,
                    &[],
                    &json!({ "client_id": "dcr-cid-1", "client_secret": null }),
                )
            }
            ("POST", "/oauth/token") => {
                let form = cap.form_params();
                match form.get("grant_type").map(String::as_str) {
                    Some("authorization_code") => {
                        assert_eq!(form.get("client_id").map(String::as_str), Some("dcr-cid-1"));
                        assert_eq!(form.get("code").map(String::as_str), Some("atl-code-1"));
                        json_resp(
                            StatusCode::OK,
                            &[],
                            &json!({
                                "access_token": "atl-tok-1",
                                "refresh_token": "atl-rt-1",
                                "expires_in": 10,
                                "scope": "read:jira:agent-interface"
                            }),
                        )
                    }
                    Some("refresh_token") => {
                        assert_eq!(form.get("refresh_token").map(String::as_str), Some("atl-rt-1"));
                        assert_eq!(form.get("client_id").map(String::as_str), Some("dcr-cid-1"));
                        json_resp(
                            StatusCode::OK,
                            &[],
                            &json!({
                                "access_token": "atl-tok-2",
                                "refresh_token": "atl-rt-2",
                                "expires_in": 3600,
                                "scope": "read:jira:agent-interface"
                            }),
                        )
                    }
                    other => panic!("unexpected Atlassian grant_type: {other:?}"),
                }
            }
            ("GET", "/oauth/token/accessible-resources") => {
                assert!(
                    cap.header("authorization")
                        .is_some_and(|a| a.starts_with("Bearer atl-tok-"))
                );
                json_resp(
                    StatusCode::OK,
                    &[],
                    &json!([
                        { "id": "cloud-1", "name": "Acme", "url": "https://acme.atlassian.net" },
                        { "id": "cloud-2", "name": "Beta", "url": "https://beta.atlassian.net" }
                    ]),
                )
            }
            ("POST", "/v2/mcp") => {
                assert_eq!(cap.query.get("tools").map(String::as_str), Some("all"));
                assert_eq!(cap.header("mcp-protocol-version"), Some("2025-03-26"));
                let body = cap.json_body();
                let rpc_method = body["method"].as_str().unwrap_or("");
                let id = body.get("id").cloned();

                match rpc_method {
                    "initialize" => json_resp(
                        StatusCode::OK,
                        &[("mcp-session-id", "atl-sess-1")],
                        &json!({ "jsonrpc": "2.0", "id": id, "result": { "capabilities": {} } }),
                    ),
                    "notifications/initialized" => {
                        assert_eq!(cap.header("mcp-session-id"), Some("atl-sess-1"));
                        empty_resp(StatusCode::ACCEPTED, &[])
                    }
                    "tools/list" => {
                        let tools = match *tools_mode_c.lock().unwrap() {
                            SearchToolsMode::Full => json!([
                                { "name": "atlassianUserInfo" },
                                { "name": "getAccessibleAtlassianResources" },
                                { "name": "searchJiraIssuesUsingJql" },
                                { "name": "getJiraIssue" }
                            ]),
                            SearchToolsMode::SearchAtlassianOnly => {
                                json!([{ "name": "searchAtlassian" }])
                            }
                            SearchToolsMode::SearchOnly => json!([{ "name": "search" }]),
                        };
                        let sse = format!(
                            "event: message\ndata: {}\n\n",
                            json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": tools } })
                        );
                        text_resp(StatusCode::OK, "text/event-stream", &[], &sse)
                    }
                    "tools/call" => {
                        assert_eq!(cap.header("mcp-session-id"), Some("atl-sess-1"));
                        let name = body["params"]["name"].as_str().unwrap_or("");
                        let args = &body["params"]["arguments"];
                        match name {
                            "atlassianUserInfo" => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "structuredContent": {
                                            "name": "Ada Lovelace",
                                            "email": "ada@acme.test",
                                            "account_id": "acc-1"
                                        }
                                    }
                                }),
                            ),
                            "getAccessibleAtlassianResources" => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "isError": true,
                                        "content": [{ "type": "text", "text": "use REST fallback" }]
                                    }
                                }),
                            ),
                            "searchJiraIssuesUsingJql" => {
                                assert_eq!(cap.header("authorization"), Some("Bearer atl-tok-2"));
                                let cloud_id = args["cloudId"].as_str().unwrap_or("");
                                let issues = if cloud_id == "cloud-2" {
                                    json!([{
                                        "key": "SF-101",
                                        "fields": {
                                            "summary": "Fix OAuth",
                                            "status": { "name": "In Progress" }
                                        }
                                    }])
                                } else {
                                    json!([])
                                };
                                json_resp(
                                    StatusCode::OK,
                                    &[],
                                    &json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "result": { "structuredContent": { "issues": issues } }
                                    }),
                                )
                            }
                            "searchAtlassian" => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "structuredContent": {
                                            "results": [{ "key": "SF-202", "summary": "Atlassian fallback" }]
                                        }
                                    }
                                }),
                            ),
                            "search" => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "structuredContent": {
                                            "results": [{ "key": "SF-303", "summary": "Generic search fallback" }]
                                        }
                                    }
                                }),
                            ),
                            "getJiraIssue" => json_resp(
                                StatusCode::OK,
                                &[],
                                &json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "structuredContent": {
                                            "key": "SF-101",
                                            "fields": {
                                                "summary": "Fix OAuth",
                                                "description": {
                                                    "type": "doc",
                                                    "content": [{
                                                        "type": "paragraph",
                                                        "content": [{ "type": "text", "text": "ADF body" }]
                                                    }]
                                                }
                                            }
                                        }
                                    }
                                }),
                            ),
                            other => panic!("unexpected Atlassian MCP tool: {other}"),
                        }
                    }
                    other => panic!("unexpected Atlassian MCP method: {other}"),
                }
            }
            other => panic!("unexpected Atlassian request: {other:?}"),
        }
    })
    .await;

    let base = server.base_url();
    *base_holder.lock().unwrap() = base.clone();

    let endpoints = AtlassianEndpoints {
        mcp_endpoint: format!("{base}/v2/mcp"),
        mcp_endpoint_all_tools: format!("{base}/v2/mcp?tools=all"),
        protected_resource_metadata_url: format!(
            "{base}/.well-known/oauth-protected-resource/v2/mcp"
        ),
        oauth_as_metadata_url: format!("{base}/as/.well-known/oauth-authorization-server"),
        accessible_resources_url: format!("{base}/oauth/token/accessible-resources"),
        http_fallback: server.fallback_transport(),
    };

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let conn_mutex = Mutex::new(conn);
    let http = reqwest::Client::builder().no_proxy().build().unwrap();

    // 1. OAuth discovery + Dynamic Client Registration
    let (resource, oauth_meta) = discover_oauth_metadata_with_endpoints(&http, &endpoints)
        .await
        .unwrap();
    assert_eq!(resource, format!("{base}/v2/mcp"));
    let reg_ep = oauth_meta.registration_endpoint.as_deref().unwrap();
    let dcr = register_atlassian_client_with_endpoints(
        &http,
        reg_ep,
        "http://127.0.0.1:49999/callback",
        &endpoints,
    )
    .await
    .unwrap();
    assert_eq!(dcr.client_id, "dcr-cid-1");

    // 2. Token exchange + SSE tools/list + userInfo + REST accessible-resources fallback
    let status = complete_atlassian_oauth_with_endpoints(
        &http,
        &conn_mutex,
        AtlassianOAuthExchangeParams {
            client_id: &dcr.client_id,
            client_secret: dcr.client_secret.as_deref(),
            code: "atl-code-1",
            redirect_uri: "http://127.0.0.1:49999/callback",
            code_verifier: "verifier-1",
            resource: &resource,
            token_endpoint: &oauth_meta.token_endpoint,
        },
        &endpoints,
    )
    .await
    .unwrap();
    assert_eq!(status.status, "connected");
    assert_eq!(status.account_name.as_deref(), Some("Ada Lovelace"));
    assert_eq!(status.tenant_id.as_deref(), Some("cloud-1"));
    assert_eq!(status.sites.len(), 2);

    // 3. Token refresh + multi-site JQL fallback (cloud-1 empty -> cloud-2 succeeds and updates tenant)
    let issues =
        search_atlassian_issues_with_endpoints(&http, &conn_mutex, "SF-101", None, &endpoints)
            .await
            .unwrap();
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].key, "SF-101");
    {
        let guard = conn_mutex.lock().unwrap();
        let rec = get_connector(&guard, "atlassian-mcp-v2").unwrap().unwrap();
        assert_eq!(rec.access_token.as_deref(), Some("atl-tok-2"));
        assert_eq!(rec.tenant_id.as_deref(), Some("cloud-2"));
    }

    // 4. searchAtlassian & search tool fallbacks
    *tools_mode.lock().unwrap() = SearchToolsMode::SearchAtlassianOnly;
    let alt1 =
        search_atlassian_issues_with_endpoints(&http, &conn_mutex, "OAuth", None, &endpoints)
            .await
            .unwrap();
    assert_eq!(alt1[0].key, "SF-202");

    *tools_mode.lock().unwrap() = SearchToolsMode::SearchOnly;
    let alt2 =
        search_atlassian_issues_with_endpoints(&http, &conn_mutex, "OAuth", None, &endpoints)
            .await
            .unwrap();
    assert_eq!(alt2[0].key, "SF-303");

    // 5. getJiraIssue + ADF extraction
    *tools_mode.lock().unwrap() = SearchToolsMode::Full;
    let detail = get_atlassian_issue_with_endpoints(&http, &conn_mutex, "SF-101", &endpoints)
        .await
        .unwrap();
    assert_eq!(detail.key, "SF-101");
    assert_eq!(detail.description, "ADF body");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn atlassian_mcp_v2_data_envelope_and_jira_lifecycle() {
    let mcp_text_resp = |id: Option<Value>, payload: Value| {
        let sse = format!(
            "event: message\ndata: {}\n\n",
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "content": [{ "type": "text", "text": payload.to_string() }],
                    "isError": false
                }
            })
        );
        text_resp(StatusCode::OK, "text/event-stream", &[], &sse)
    };

    let server = MockHttpServer::start(move |req| {
        let cap = CapturedRequest::from_http(&req);

        match (cap.method.as_str(), cap.path.as_str()) {
            // Live MCP v2 tokens return [] from REST accessible-resources.
            ("GET", "/oauth/token/accessible-resources") => {
                json_resp(StatusCode::OK, &[], &json!([]))
            }
            ("POST", "/v2/mcp") => {
                assert_eq!(cap.query.get("tools").map(String::as_str), Some("all"));
                let body = cap.json_body();
                let rpc_method = body["method"].as_str().unwrap_or("");
                let id = body.get("id").cloned();

                match rpc_method {
                    "initialize" => json_resp(
                        StatusCode::OK,
                        &[("mcp-session-id", "atl-v2-sess")],
                        &json!({ "jsonrpc": "2.0", "id": id, "result": { "capabilities": {} } }),
                    ),
                    "notifications/initialized" => empty_resp(StatusCode::ACCEPTED, &[]),
                    "tools/list" => {
                        let sse = format!(
                            "event: message\ndata: {}\n\n",
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "tools": [
                                        { "name": "getAccessibleAtlassianResources" },
                                        { "name": "atlassianUserInfo" },
                                        { "name": "getJiraCurrentUser" },
                                        { "name": "listJiraProjects" },
                                        { "name": "listJiraProjectIssueTypesMetadata" },
                                        { "name": "createJiraIssue" },
                                        { "name": "searchJiraIssuesUsingJql" },
                                        { "name": "getJiraIssue" },
                                        { "name": "listJiraIssueComments" }
                                    ]
                                }
                            })
                        );
                        text_resp(StatusCode::OK, "text/event-stream", &[], &sse)
                    }
                    "tools/call" => {
                        let name = body["params"]["name"].as_str().unwrap_or("");
                        let args = &body["params"]["arguments"];
                        match name {
                            "getAccessibleAtlassianResources" => mcp_text_resp(
                                id,
                                json!({
                                    "data": {
                                        "resources": [{
                                            "cloudId": "cloud-v2-1",
                                            "url": "https://live.atlassian.net",
                                            "products": [{ "id": "jira", "access": "read-write" }]
                                        }]
                                    }
                                }),
                            ),
                            "atlassianUserInfo" => mcp_text_resp(
                                id,
                                json!({ "data": { "accountId": "acc-v2" } }),
                            ),
                            "getJiraCurrentUser" => {
                                assert_eq!(args["cloudId"], "cloud-v2-1");
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "accountId": "acc-v2",
                                            "displayName": "Ada Lovelace",
                                            "emailAddress": "ada@live.test"
                                        }
                                    }),
                                )
                            }
                            "listJiraProjects" => {
                                assert_eq!(args["cloudId"], "cloud-v2-1");
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "values": [
                                                { "id": "10001", "key": "AC", "name": "App Core" }
                                            ]
                                        }
                                    }),
                                )
                            }
                            "listJiraProjectIssueTypesMetadata" => {
                                assert_eq!(args["cloudId"], "cloud-v2-1");
                                assert_eq!(args["projectIdOrKey"], "AC");
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "issueTypes": [
                                                { "id": "10000", "name": "Task", "description": "Task work" }
                                            ]
                                        }
                                    }),
                                )
                            }
                            "createJiraIssue" => {
                                assert_eq!(args["cloudId"], "cloud-v2-1");
                                assert_eq!(args["projectKey"], "AC");
                                assert_eq!(args["issueType"], "Task");
                                assert!(args.get("issueTypeName").is_none());
                                assert_eq!(args["labels"], json!(["backend", "mcp"]));
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "id": "20001",
                                            "key": "AC-99"
                                        }
                                    }),
                                )
                            }
                            "searchJiraIssuesUsingJql" => {
                                assert_eq!(args["cloudId"], "cloud-v2-1");
                                assert_eq!(args["jql"], "updated >= -30d ORDER BY updated DESC");
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "issues": [{
                                                "key": "AC-99",
                                                "fields": {
                                                    "summary": "Fix MCP v2 envelope",
                                                    "status": { "name": "To Do" }
                                                }
                                            }]
                                        }
                                    }),
                                )
                            }
                            "getJiraIssue" => {
                                assert_eq!(args["cloudId"], "cloud-v2-1");
                                assert_eq!(args["issueIdOrKey"], "AC-99");
                                assert_eq!(args["view"], "evidence");
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "key": "AC-99",
                                            "fields": {
                                                "summary": "Fix MCP v2 envelope",
                                                "description": "Markdown body",
                                                "issuetype": { "name": "Task" },
                                                "reporter": { "displayName": "Ada Lovelace" },
                                                "comment": { "total": 1 }
                                            }
                                        }
                                    }),
                                )
                            }
                            "listJiraIssueComments" => {
                                assert_eq!(args["cloudId"], "cloud-v2-1");
                                assert_eq!(args["issueIdOrKey"], "AC-99");
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "comments": [{
                                                "author": { "displayName": "Ada Lovelace" },
                                                "created": "2026-11-30T12:00:00Z",
                                                "body": "Verified in staging"
                                            }]
                                        }
                                    }),
                                )
                            }
                            other => panic!("unexpected MCP v2 tool: {other}"),
                        }
                    }
                    other => panic!("unexpected MCP v2 method: {other}"),
                }
            }
            _ => panic!("unexpected request: {} {}", cap.method, cap.path),
        }
    })
    .await;

    let base = server.base_url();
    let endpoints = AtlassianEndpoints {
        mcp_endpoint: format!("{base}/v2/mcp"),
        mcp_endpoint_all_tools: format!("{base}/v2/mcp?tools=all"),
        protected_resource_metadata_url: format!(
            "{base}/.well-known/oauth-protected-resource/v2/mcp"
        ),
        oauth_as_metadata_url: format!("{base}/as/.well-known/oauth-authorization-server"),
        accessible_resources_url: format!("{base}/oauth/token/accessible-resources"),
        http_fallback: server.fallback_transport(),
    };

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    // Seed an existing connected record missing tenant_id/sites_json/account profile
    upsert_connector(
        &conn,
        &ConnectorRecord {
            id: "atlassian-mcp-v2".to_string(),
            provider: "atlassian".to_string(),
            endpoint: endpoints.mcp_endpoint.clone(),
            client_id: Some("cid-v2".to_string()),
            client_secret: None,
            access_token: Some("tok-v2".to_string()),
            refresh_token: Some("rt-v2".to_string()),
            token_expires_at: Some(i64::MAX / 2),
            scope: Some("read:jira:agent-interface write:jira:agent-interface".to_string()),
            account_name: None,
            account_email: None,
            account_id: None,
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: Some("[]".to_string()),
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        },
    )
    .unwrap();
    let conn_mutex = Mutex::new(conn);
    let http = reqwest::Client::builder().no_proxy().build().unwrap();

    // 1. Self-heals cloudId + user profile and lists projects via listJiraProjects
    let projects = list_atlassian_projects_with_endpoints(&http, &conn_mutex, &endpoints)
        .await
        .unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0].key, "AC");

    {
        let guard = conn_mutex.lock().unwrap();
        let rec = get_connector(&guard, "atlassian-mcp-v2").unwrap().unwrap();
        assert_eq!(rec.tenant_id.as_deref(), Some("cloud-v2-1"));
        assert_eq!(
            rec.tenant_url.as_deref(),
            Some("https://live.atlassian.net")
        );
        assert_eq!(rec.account_name.as_deref(), Some("Ada Lovelace"));
        assert_eq!(rec.account_email.as_deref(), Some("ada@live.test"));
        assert_eq!(rec.account_id.as_deref(), Some("acc-v2"));
    }

    // 2. Lists issue types via listJiraProjectIssueTypesMetadata
    let types = list_atlassian_issue_types_with_endpoints(&http, &conn_mutex, "AC", &endpoints)
        .await
        .unwrap();
    assert_eq!(types.len(), 1);
    assert_eq!(types[0].name, "Task");

    // 3. Creates issue with "issueType" and top-level "labels"
    let created = create_atlassian_issue_with_endpoints(
        &http,
        &conn_mutex,
        CreateAtlassianIssueParams {
            project_key: "AC",
            issue_type_name: "Task",
            summary: "Fix MCP v2 envelope",
            description: "Markdown body",
            labels: &["backend".to_string(), "mcp".to_string()],
        },
        &endpoints,
    )
    .await
    .unwrap();
    assert_eq!(created.key, "AC-99");
    assert_eq!(
        created.url.as_deref(),
        Some("https://live.atlassian.net/browse/AC-99")
    );

    // 4. Empty search uses bounded JQL and parses wrapped issues
    let issues = search_atlassian_issues_with_endpoints(&http, &conn_mutex, "", None, &endpoints)
        .await
        .unwrap();
    assert_eq!(issues.len(), 1);
    assert_eq!(issues[0].key, "AC-99");

    // 5. getJiraIssue (evidence view) + listJiraIssueComments
    let detail = get_atlassian_issue_with_endpoints(&http, &conn_mutex, "AC-99", &endpoints)
        .await
        .unwrap();
    assert_eq!(detail.issue_type.as_deref(), Some("Task"));
    assert_eq!(detail.reporter.as_deref(), Some("Ada Lovelace"));
    assert_eq!(detail.comments.len(), 1);
    assert_eq!(detail.comments[0].body, "Verified in staging");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn atlassian_list_projects_paginates_all_pages() {
    let seen_start_ats: Arc<Mutex<Vec<u64>>> = Arc::new(Mutex::new(Vec::new()));
    let seen_start_ats_srv = Arc::clone(&seen_start_ats);

    let mcp_text_resp = |id: Option<Value>, payload: Value| {
        let sse = format!(
            "event: message\ndata: {}\n\n",
            json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "content": [{ "type": "text", "text": payload.to_string() }],
                    "isError": false
                }
            })
        );
        text_resp(StatusCode::OK, "text/event-stream", &[], &sse)
    };

    let server = MockHttpServer::start(move |req| {
        let cap = CapturedRequest::from_http(&req);
        if (cap.method.as_str(), cap.path.as_str()) == ("POST", "/v2/mcp") {
            let body = cap.json_body();
            let id = body.get("id").cloned();
            let rpc_method = body["method"].as_str().unwrap_or("");
            return match rpc_method {
                "initialize" => json_resp(
                    StatusCode::OK,
                    &[("mcp-session-id", "atl-v2-paginated")],
                    &json!({ "jsonrpc": "2.0", "id": id, "result": { "capabilities": {} } }),
                ),
                "notifications/initialized" => empty_resp(StatusCode::ACCEPTED, &[]),
                "tools/list" => {
                    let sse = format!(
                        "event: message\ndata: {}\n\n",
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "tools": [
                                    { "name": "listJiraProjects" }
                                ]
                            }
                        })
                    );
                    text_resp(StatusCode::OK, "text/event-stream", &[], &sse)
                }
                "tools/call" => {
                    let name = body["params"]["name"].as_str().unwrap_or("");
                    let args = &body["params"]["arguments"];
                    match name {
                        "listJiraProjects" => {
                            assert_eq!(args["cloudId"], "cloud-v2-paginated");
                            assert_eq!(args["action"], "create");
                            assert_eq!(args["maxResults"], 50);
                            let start_at = args["startAt"].as_u64().unwrap_or(0);
                            seen_start_ats_srv.lock().unwrap().push(start_at);
                            if start_at == 0 {
                                let values: Vec<Value> = (0..50)
                                    .map(|i| {
                                        json!({
                                            "id": format!("{}", 10000 + i),
                                            "key": format!("PRJ{:02}", 49 - i),
                                            "name": format!("Project {:02}", 49 - i)
                                        })
                                    })
                                    .collect();
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "startAt": 0,
                                            "maxResults": 50,
                                            "total": 52,
                                            "isLast": false,
                                            "values": values
                                        }
                                    }),
                                )
                            } else {
                                assert_eq!(start_at, 50);
                                mcp_text_resp(
                                    id,
                                    json!({
                                        "data": {
                                            "startAt": 50,
                                            "maxResults": 50,
                                            "total": 52,
                                            "isLast": true,
                                            "values": [
                                                { "id": "10049", "key": "PRJ49", "name": "Project 49 Dup" },
                                                { "id": "10050", "key": "ALPHA", "name": "Alpha First" },
                                                { "id": "10051", "key": "ZULU", "name": "Zulu Last" }
                                            ]
                                        }
                                    }),
                                )
                            }
                        }
                        other => panic!("unexpected MCP tool call: {other}"),
                    }
                }
                other => panic!("unexpected MCP method: {other}"),
            };
        }
        json_resp(StatusCode::NOT_FOUND, &[], &json!({ "error": "not found" }))
    })
    .await;

    let base = server.base_url();
    let endpoints = AtlassianEndpoints {
        mcp_endpoint: format!("{base}/v2/mcp"),
        mcp_endpoint_all_tools: format!("{base}/v2/mcp?tools=all"),
        protected_resource_metadata_url: format!("{base}/prm"),
        oauth_as_metadata_url: format!("{base}/as"),
        accessible_resources_url: format!("{base}/resources"),
        http_fallback: server.fallback_transport(),
    };

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    upsert_connector(
        &conn,
        &ConnectorRecord {
            id: "atlassian-mcp-v2".to_string(),
            provider: "atlassian".to_string(),
            endpoint: endpoints.mcp_endpoint.clone(),
            client_id: Some("cid".to_string()),
            client_secret: Some("csec".to_string()),
            access_token: Some("tok-v2-paginated".to_string()),
            refresh_token: Some("ref-v2".to_string()),
            token_expires_at: Some(i64::MAX / 2),
            scope: Some("read:me write:jira:agent-interface".to_string()),
            tenant_id: Some("cloud-v2-paginated".to_string()),
            tenant_name: Some("Live".to_string()),
            tenant_url: Some("https://live.atlassian.net".to_string()),
            sites_json: None,
            account_name: Some("Ada".to_string()),
            account_email: Some("ada@live.test".to_string()),
            account_id: Some("acc-v2".to_string()),
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        },
    )
    .unwrap();
    let conn_mutex = Mutex::new(conn);
    let http = reqwest::Client::builder().no_proxy().build().unwrap();

    let projects = list_atlassian_projects_with_endpoints(&http, &conn_mutex, &endpoints)
        .await
        .unwrap();

    assert_eq!(*seen_start_ats.lock().unwrap(), vec![0, 50]);
    assert_eq!(projects.len(), 52);
    assert_eq!(projects[0].key, "ALPHA");
    assert_eq!(projects[1].key, "PRJ00");
    assert_eq!(projects[50].key, "PRJ49");
    assert_eq!(projects[51].key, "ZULU");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn slack_oauth_callback_token_refresh_mcp_and_port_resolution() {
    assert_eq!(resolve_callback_port_from(None), DEFAULT_CALLBACK_PORT);
    assert_eq!(resolve_callback_port_from(Some("0")), DEFAULT_CALLBACK_PORT);
    assert_eq!(resolve_callback_port_from(Some("49555")), 49555);

    const SLACK_COPY: OAuthCallbackCopy<'static> = OAuthCallbackCopy {
        provider_name: "Slack",
        success_heading: "Slack workspace connected",
        success_body: "Done.",
        failure_heading: "Slack authorization failed",
        timeout_message: "Timed out",
        state_mismatch_message: "Slack OAuth state mismatch.",
        missing_code_message: "Missing code.",
    };

    // Dual-mode oauth_callback test: probe TcpStream::connect first, fail loudly if REQUIRE_TCP=1,
    // fall back ONLY on PermissionDenied via UnixStream::pair() + wait_for_oauth_callback_with_accept.
    let (listener, cb_port) = bind_loopback_listener(0).unwrap();
    assert!(cb_port > 0);
    let require_tcp = require_tcp_env();

    match TcpStream::connect(("127.0.0.1", cb_port)) {
        Ok(mut s1) => {
            s1.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            s1.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                .unwrap();
            s1.flush().unwrap();

            let handle = std::thread::spawn(move || {
                wait_for_oauth_callback_with_read_timeout(
                    listener,
                    "sl-state-1",
                    Duration::from_secs(3),
                    DEFAULT_STREAM_READ_TIMEOUT,
                    &SLACK_COPY,
                )
            });

            let mut s2 = TcpStream::connect(("127.0.0.1", cb_port)).unwrap();
            s2.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            s2.write_all(
                b"GET /callback?code=sl-code-1&state=sl-state-1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
            )
            .unwrap();
            s2.flush().unwrap();

            let mut r1 = String::new();
            s1.read_to_string(&mut r1).unwrap();
            assert!(r1.starts_with("HTTP/1.1 404 Not Found"));

            let mut r2 = String::new();
            s2.read_to_string(&mut r2).unwrap();
            assert!(r2.starts_with("HTTP/1.1 200 OK"));

            let code = handle.join().unwrap().unwrap();
            assert_eq!(code, "sl-code-1");
        }
        Err(err) => {
            assert!(
                !require_tcp,
                "KLINGKRUNK_REQUIRE_TCP=1 set, but TcpStream::connect to oauth_callback failed: {err}"
            );
            assert_eq!(
                err.kind(),
                ErrorKind::PermissionDenied,
                "unexpected TcpStream::connect failure: {err}"
            );
            drop(listener);

            #[cfg(unix)]
            {
                use std::os::unix::net::UnixStream;

                let (mut c1, s1) = UnixStream::pair().unwrap();
                c1.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
                    .unwrap();
                let (mut c2, s2) = UnixStream::pair().unwrap();
                c2.write_all(
                    b"GET /callback?code=sl-code-1&state=sl-state-1 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
                )
                .unwrap();

                let mut queue = VecDeque::from([s1, s2]);
                let code = wait_for_oauth_callback_with_accept(
                    || {
                        queue
                            .pop_front()
                            .ok_or_else(|| std::io::Error::from(ErrorKind::WouldBlock))
                    },
                    "sl-state-1",
                    Duration::from_secs(2),
                    DEFAULT_STREAM_READ_TIMEOUT,
                    &SLACK_COPY,
                )
                .unwrap();
                assert_eq!(code, "sl-code-1");

                let mut r1 = String::new();
                c1.read_to_string(&mut r1).unwrap();
                let mut r2 = String::new();
                c2.read_to_string(&mut r2).unwrap();
                assert!(r1.starts_with("HTTP/1.1 404 Not Found"));
                assert!(r2.starts_with("HTTP/1.1 200 OK"));

                // State mismatch responds 400 and continues listening until valid callback arrives
                let (mut c_bad_state, s_bad_state) = UnixStream::pair().unwrap();
                c_bad_state
                    .write_all(b"GET /callback?code=abc&state=wrong HTTP/1.1\r\n\r\n")
                    .unwrap();
                let (mut c_good_state, s_good_state) = UnixStream::pair().unwrap();
                c_good_state
                    .write_all(b"GET /callback?code=sl-ok&state=sl-state-1 HTTP/1.1\r\n\r\n")
                    .unwrap();
                let mut q_bad_state = VecDeque::from([s_bad_state, s_good_state]);
                let ok_code = wait_for_oauth_callback_with_accept(
                    || {
                        q_bad_state
                            .pop_front()
                            .ok_or_else(|| std::io::Error::from(ErrorKind::WouldBlock))
                    },
                    "sl-state-1",
                    Duration::from_secs(2),
                    DEFAULT_STREAM_READ_TIMEOUT,
                    &SLACK_COPY,
                )
                .unwrap();
                assert_eq!(ok_code, "sl-ok");
                let mut r_bad_state = String::new();
                c_bad_state.read_to_string(&mut r_bad_state).unwrap();
                assert!(r_bad_state.starts_with("HTTP/1.1 400 Bad Request"));
                let mut r_good_state = String::new();
                c_good_state.read_to_string(&mut r_good_state).unwrap();
                assert!(r_good_state.starts_with("HTTP/1.1 200 OK"));

                // Forged OAuth error with wrong or missing state returns 400 and keeps listening
                let (mut c_err_bad_state, s_err_bad_state) = UnixStream::pair().unwrap();
                c_err_bad_state
                    .write_all(b"GET /callback?error=access_denied&state=wrong HTTP/1.1\r\n\r\n")
                    .unwrap();
                let (mut c_err_no_state, s_err_no_state) = UnixStream::pair().unwrap();
                c_err_no_state
                    .write_all(b"GET /callback?error=access_denied HTTP/1.1\r\n\r\n")
                    .unwrap();
                let (mut c_err_good, s_err_good) = UnixStream::pair().unwrap();
                c_err_good
                    .write_all(b"GET /callback?code=sl-after-err&state=sl-state-1 HTTP/1.1\r\n\r\n")
                    .unwrap();
                let mut q_forged_err =
                    VecDeque::from([s_err_bad_state, s_err_no_state, s_err_good]);
                let ok_after_forged_err = wait_for_oauth_callback_with_accept(
                    || {
                        q_forged_err
                            .pop_front()
                            .ok_or_else(|| std::io::Error::from(ErrorKind::WouldBlock))
                    },
                    "sl-state-1",
                    Duration::from_secs(2),
                    DEFAULT_STREAM_READ_TIMEOUT,
                    &SLACK_COPY,
                )
                .unwrap();
                assert_eq!(ok_after_forged_err, "sl-after-err");
                let mut r_err_bad_state = String::new();
                c_err_bad_state
                    .read_to_string(&mut r_err_bad_state)
                    .unwrap();
                assert!(r_err_bad_state.starts_with("HTTP/1.1 400 Bad Request"));
                let mut r_err_no_state = String::new();
                c_err_no_state.read_to_string(&mut r_err_no_state).unwrap();
                assert!(r_err_no_state.starts_with("HTTP/1.1 400 Bad Request"));
                let mut r_err_good = String::new();
                c_err_good.read_to_string(&mut r_err_good).unwrap();
                assert!(r_err_good.starts_with("HTTP/1.1 200 OK"));

                // HTML-escaped OAuth error (with valid state)
                let (mut c_err, s_err) = UnixStream::pair().unwrap();
                c_err
                    .write_all(
                        b"GET /callback?error=access_denied&error_description=%3Cscript%3Ealert(1)%3C%2Fscript%3E&state=sl-state-1 HTTP/1.1\r\n\r\n",
                    )
                    .unwrap();
                let mut q_err = VecDeque::from([s_err]);
                let err_html = wait_for_oauth_callback_with_accept(
                    || {
                        q_err
                            .pop_front()
                            .ok_or_else(|| std::io::Error::from(ErrorKind::WouldBlock))
                    },
                    "sl-state-1",
                    Duration::from_secs(2),
                    DEFAULT_STREAM_READ_TIMEOUT,
                    &SLACK_COPY,
                )
                .unwrap_err();
                assert!(err_html.contains("Slack OAuth denied"));
                let mut r_err = String::new();
                c_err.read_to_string(&mut r_err).unwrap();
                assert!(r_err.starts_with("HTTP/1.1 400 Bad Request"));
                assert!(!r_err.contains("<script>"));
                assert!(r_err.contains("&lt;script&gt;alert(1)&lt;/script&gt;"));

                // Missing code
                let (mut c_missing, s_missing) = UnixStream::pair().unwrap();
                c_missing
                    .write_all(b"GET /callback?code=%20&state=sl-state-1 HTTP/1.1\r\n\r\n")
                    .unwrap();
                let mut q_missing = VecDeque::from([s_missing]);
                let err_missing = wait_for_oauth_callback_with_accept(
                    || {
                        q_missing
                            .pop_front()
                            .ok_or_else(|| std::io::Error::from(ErrorKind::WouldBlock))
                    },
                    "sl-state-1",
                    Duration::from_secs(2),
                    DEFAULT_STREAM_READ_TIMEOUT,
                    &SLACK_COPY,
                )
                .unwrap_err();
                assert_eq!(err_missing, "Missing code.");
                let mut r_missing = String::new();
                c_missing.read_to_string(&mut r_missing).unwrap();
                assert!(r_missing.starts_with("HTTP/1.1 400 Bad Request"));
            }
        }
    }

    let seen_mcp_methods = Arc::new(Mutex::new(Vec::<String>::new()));
    let seen_mcp_c = Arc::clone(&seen_mcp_methods);

    let server = MockHttpServer::start(move |req| {
        let cap = CapturedRequest::from_http(&req);
        match (cap.method.as_str(), cap.path.as_str()) {
            ("POST", "/api/oauth.v2.access") => {
                let form = cap.form_params();
                if form.get("grant_type").map(String::as_str) == Some("refresh_token") {
                    assert_eq!(form.get("refresh_token").map(String::as_str), Some("xoxr-1"));
                    json_resp(
                        StatusCode::OK,
                        &[],
                        &json!({
                            "ok": true,
                            "access_token": "xoxp-2",
                            "refresh_token": "xoxr-2",
                            "expires_in": 43200,
                            "scope": "chat:write"
                        }),
                    )
                } else {
                    assert_eq!(form.get("code").map(String::as_str), Some("sl-code-1"));
                    json_resp(
                        StatusCode::OK,
                        &[],
                        &json!({
                            "ok": true,
                            "authed_user": {
                                "id": "U1",
                                "scope": "chat:write",
                                "access_token": "xoxp-1",
                                "refresh_token": "xoxr-1",
                                "expires_in": 10
                            },
                            "team": { "id": "T1", "name": "Acme Slack" }
                        }),
                    )
                }
            }
            ("POST", "/api/auth.test") => {
                assert_eq!(cap.header("authorization"), Some("Bearer xoxp-1"));
                json_resp(
                    StatusCode::OK,
                    &[],
                    &json!({
                        "ok": true,
                        "user": "kamil",
                        "user_id": "U1",
                        "team": "Acme Slack",
                        "team_id": "T1",
                        "url": "https://acme.slack.com/"
                    }),
                )
            }
            ("POST", "/mcp") => {
                assert_eq!(cap.header("authorization"), Some("Bearer xoxp-2"));
                assert!(
                    cap.header("mcp-protocol-version").is_none(),
                    "Slack MCP omits Mcp-Protocol-Version"
                );
                let body = cap.json_body();
                let rpc_method = body["method"].as_str().unwrap_or("").to_string();
                seen_mcp_c.lock().unwrap().push(rpc_method.clone());
                let id = body.get("id").cloned();

                match rpc_method.as_str() {
                    "initialize" => json_resp(
                        StatusCode::OK,
                        &[("mcp-session-id", "sl-sess-1")],
                        &json!({ "jsonrpc": "2.0", "id": id, "result": { "capabilities": {} } }),
                    ),
                    "notifications/initialized" => {
                        assert!(body.get("params").is_none());
                        assert_eq!(cap.header("mcp-session-id"), Some("sl-sess-1"));
                        empty_resp(StatusCode::ACCEPTED, &[])
                    }
                    "tools/call" => {
                        assert_eq!(cap.header("mcp-session-id"), Some("sl-sess-1"));
                        assert_eq!(body["params"]["name"], "slack_send_message");
                        assert_eq!(body["params"]["arguments"]["channel_id"], "C123");
                        assert_eq!(body["params"]["arguments"]["message"], "Deploy ready");
                        json_resp(
                            StatusCode::OK,
                            &[],
                            &json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": { "content": [{ "type": "text", "text": "ts:1700000000.1" }] }
                            }),
                        )
                    }
                    other => panic!("unexpected Slack MCP method: {other}"),
                }
            }
            other => panic!("unexpected Slack HTTP request: {other:?}"),
        }
    })
    .await;

    let base = server.base_url();
    let endpoints = SlackEndpoints {
        mcp_endpoint: format!("{base}/mcp"),
        authorize_url: format!("{base}/oauth/v2/authorize"),
        token_url: format!("{base}/api/oauth.v2.access"),
        auth_test_url: format!("{base}/api/auth.test"),
        default_redirect_uri: format!("http://127.0.0.1:{cb_port}/callback"),
        http_fallback: server.fallback_transport(),
    };

    let auth_url = build_slack_authorize_url(
        "sl-cid-1",
        &endpoints.default_redirect_uri,
        "sl-state-1",
        "challenge-1",
        &endpoints,
    )
    .unwrap();
    assert!(auth_url.starts_with(&format!("{base}/oauth/v2/authorize?")));

    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("slack-repo");
    std::fs::create_dir_all(&repo_dir).unwrap();
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
    let conn_mutex = Mutex::new(conn);
    let http = reqwest::Client::builder().no_proxy().build().unwrap();

    let status = complete_slack_oauth_with_endpoints(
        &http,
        &conn_mutex,
        SlackOAuthExchangeParams {
            client_id: "sl-cid-1",
            client_secret: None,
            code: "sl-code-1",
            redirect_uri: &endpoints.default_redirect_uri,
            code_verifier: "verifier-1",
        },
        &endpoints,
    )
    .await
    .unwrap();
    assert_eq!(status.id, "slack:T1");
    assert_eq!(status.workspace_name.as_deref(), Some("Acme Slack"));
    assert_eq!(status.account_name.as_deref(), Some("kamil"));

    {
        let guard = conn_mutex.lock().unwrap();
        set_project_slack_connector(&guard, project.id, Some("slack:T1")).unwrap();
    }

    let (ws_name, msg_out) = send_slack_message_with_endpoints(
        &http,
        &conn_mutex,
        project.id,
        "C123",
        "Deploy ready",
        &endpoints,
    )
    .await
    .unwrap();
    assert_eq!(ws_name, "Acme Slack");
    assert_eq!(msg_out, "ts:1700000000.1");
    assert_eq!(
        *seen_mcp_methods.lock().unwrap(),
        vec!["initialize", "notifications/initialized", "tools/call"]
    );
}

type RecordedNotification = (i64, String, String, String, String);

#[derive(Default)]
struct RecordingPrSink {
    poll_statuses: Mutex<Vec<PrPollStatusPayload>>,
    pr_updates: Mutex<Vec<PrUpdatedPayload>>,
    ready_notifications: Mutex<Vec<RecordedNotification>>,
    merged_notifications: Mutex<Vec<RecordedNotification>>,
}

impl PrNotificationSink for RecordingPrSink {
    fn emit_poll_status(&self, payload: &PrPollStatusPayload) {
        self.poll_statuses.lock().unwrap().push(payload.clone());
    }

    fn emit_pr_updated(&self, payload: &PrUpdatedPayload) {
        self.pr_updates.lock().unwrap().push(payload.clone());
    }

    fn notify_pr_ready(&self, task_id: i64, title: &str, subtitle: &str, body: &str, pr_url: &str) {
        self.ready_notifications.lock().unwrap().push((
            task_id,
            title.to_string(),
            subtitle.to_string(),
            body.to_string(),
            pr_url.to_string(),
        ));
    }

    fn notify_pr_merged(
        &self,
        task_id: i64,
        title: &str,
        subtitle: &str,
        body: &str,
        pr_url: &str,
    ) {
        self.merged_notifications.lock().unwrap().push((
            task_id,
            title.to_string(),
            subtitle.to_string(),
            body.to_string(),
            pr_url.to_string(),
        ));
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pr_poller_full_state_machine_rate_limits_and_squash_merge() {
    #[derive(Debug, Clone, Copy)]
    enum PollerPhase {
        Cycle1Pending,
        Cycle2NotModified,
        Cycle3ChecksReady,
        RateLimit429,
        RateLimit403Reset,
        Permission403,
        SquashMergeFail405,
        SquashMergeOk,
        Cycle4Merged,
        Cycle5NoRequests,
    }

    let phase = Arc::new(Mutex::new(PollerPhase::Cycle1Pending));
    let seen_requests = Arc::new(Mutex::new(Vec::<(String, String, Option<String>)>::new()));
    let future_reset = (SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
        + 300)
        .to_string();

    let phase_c = Arc::clone(&phase);
    let seen_c = Arc::clone(&seen_requests);
    let future_reset_c = future_reset.clone();

    let server = MockHttpServer::start(move |req| {
        let cap = CapturedRequest::from_http(&req);
        assert_eq!(cap.header("authorization"), Some("Bearer gho_poller"));
        seen_c.lock().unwrap().push((
            cap.method.clone(),
            cap.path.clone(),
            cap.header("if-none-match").map(str::to_string),
        ));

        let p = *phase_c.lock().unwrap();
        match (p, cap.method.as_str(), cap.path.as_str()) {
            (PollerPhase::Cycle1Pending, "GET", "/repos/org/repo/pulls/42") => json_resp(
                StatusCode::OK,
                &[
                    ("etag", "\"pr-v1\""),
                    ("last-modified", "Sat, 28 Nov 2026 10:00:00 GMT"),
                ],
                &json!({
                    "state": "open",
                    "merged": false,
                    "title": "Fix PR poller",
                    "draft": false,
                    "mergeable": true,
                    "mergeable_state": "clean",
                    "head": { "sha": "sha-1" },
                    "updated_at": "2026-11-28T10:00:00Z",
                    "requested_reviewers": []
                }),
            ),
            (PollerPhase::Cycle1Pending, "GET", "/repos/org/repo/pulls/42/reviews") => json_resp(
                StatusCode::OK,
                &[],
                &json!([{ "user": { "login": "alice" }, "state": "APPROVED" }]),
            ),
            (PollerPhase::Cycle1Pending, "GET", "/repos/org/repo/commits/sha-1/check-runs") => {
                json_resp(
                    StatusCode::OK,
                    &[("etag", "\"chk-v1\"")],
                    &json!({ "check_runs": [{ "status": "in_progress", "conclusion": null }] }),
                )
            }
            (PollerPhase::Cycle2NotModified, "GET", "/repos/org/repo/pulls/42") => {
                assert_eq!(cap.header("if-none-match"), Some("\"pr-v1\""));
                assert_eq!(
                    cap.header("if-modified-since"),
                    Some("Sat, 28 Nov 2026 10:00:00 GMT")
                );
                empty_resp(StatusCode::NOT_MODIFIED, &[])
            }
            (PollerPhase::Cycle2NotModified, "GET", "/repos/org/repo/commits/sha-1/check-runs") => {
                assert_eq!(cap.header("if-none-match"), Some("\"chk-v1\""));
                empty_resp(StatusCode::NOT_MODIFIED, &[])
            }
            (PollerPhase::Cycle3ChecksReady, "GET", "/repos/org/repo/pulls/42") => {
                assert_eq!(cap.header("if-none-match"), Some("\"pr-v1\""));
                empty_resp(StatusCode::NOT_MODIFIED, &[])
            }
            (PollerPhase::Cycle3ChecksReady, "GET", "/repos/org/repo/commits/sha-1/check-runs") => {
                assert_eq!(cap.header("if-none-match"), Some("\"chk-v1\""));
                json_resp(
                    StatusCode::OK,
                    &[("etag", "\"chk-v2\"")],
                    &json!({ "check_runs": [{ "status": "completed", "conclusion": "success" }] }),
                )
            }
            (PollerPhase::RateLimit429, "GET", "/repos/org/repo/pulls/42") => {
                empty_resp(StatusCode::TOO_MANY_REQUESTS, &[("retry-after", "12")])
            }
            (PollerPhase::RateLimit403Reset, "GET", "/repos/org/repo/pulls/42") => empty_resp(
                StatusCode::FORBIDDEN,
                &[
                    ("x-ratelimit-remaining", "0"),
                    ("x-ratelimit-reset", &future_reset_c),
                ],
            ),
            (PollerPhase::Permission403, "GET", "/repos/org/repo/pulls/42") => {
                empty_resp(StatusCode::FORBIDDEN, &[("x-ratelimit-remaining", "4999")])
            }
            (PollerPhase::SquashMergeFail405, "PUT", "/repos/org/repo/pulls/42/merge") => {
                assert_eq!(cap.json_body(), json!({ "merge_method": "squash" }));
                json_resp(
                    StatusCode::METHOD_NOT_ALLOWED,
                    &[],
                    &json!({ "message": "Pull Request is not mergeable" }),
                )
            }
            (PollerPhase::SquashMergeOk, "PUT", "/repos/org/repo/pulls/42/merge") => {
                assert_eq!(cap.json_body(), json!({ "merge_method": "squash" }));
                json_resp(StatusCode::OK, &[], &json!({ "merged": true }))
            }
            (PollerPhase::Cycle4Merged, "GET", "/repos/org/repo/pulls/42") => json_resp(
                StatusCode::OK,
                &[("etag", "\"pr-v3\"")],
                &json!({
                    "state": "closed",
                    "merged": true,
                    "title": "Fix PR poller",
                    "draft": false,
                    "mergeable": null,
                    "head": { "sha": "sha-1" },
                    "updated_at": "2026-11-28T10:05:00Z",
                    "requested_reviewers": []
                }),
            ),
            (PollerPhase::Cycle4Merged, "GET", "/repos/org/repo/pulls/42/reviews") => json_resp(
                StatusCode::OK,
                &[],
                &json!([{ "user": { "login": "alice" }, "state": "APPROVED" }]),
            ),
            (PollerPhase::Cycle4Merged, "GET", "/repos/org/repo/commits/sha-1/check-runs") => {
                empty_resp(StatusCode::NOT_MODIFIED, &[])
            }
            other => panic!("unexpected PR poller request: {other:?}"),
        }
    })
    .await;

    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("poller-repo");
    std::fs::create_dir_all(&repo_dir).unwrap();
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let proj = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
    klingkrunk_core::domains::connectors::upsert_connector(
        &conn,
        &klingkrunk_core::domains::connectors::ConnectorRecord {
            id: "gh-poller-1".to_string(),
            provider: "github".to_string(),
            endpoint: "https://api.githubcopilot.com/mcp/".to_string(),
            client_id: Some("gh-cid".to_string()),
            client_secret: None,
            access_token: Some("gho_poller".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo".to_string()),
            account_name: Some("Tester".to_string()),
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
        },
    )
    .unwrap();
    set_project_github_connector(&conn, proj.id, Some("gh-poller-1")).unwrap();
    let task = create_task(
        &conn,
        &NewTask {
            project_id: proj.id,
            issue_provider: "github",
            issue_repo: Some("org/repo"),
            issue_key: "GH-42",
            issue_summary: "Fix polling",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "gh-42",
            worktree_path: repo_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    update_task_pr_url(&conn, task.id, "https://github.com/org/repo/pull/42").unwrap();

    let conn_arc = Arc::new(Mutex::new(conn));
    let repo = SqlitePrPollerRepo(Arc::clone(&conn_arc));
    let sink = RecordingPrSink::default();
    let poller = PrPollerState::new();
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let config = GithubApiConfig {
        api_base_url: server.base_url(),
        ..Default::default()
    }
    .with_http_fallback(server.fallback_transport());
    let mut last_polled_at_ms = None;

    // Cycle 1: 200 OK open + pending CI
    assert!(
        poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller,
            &sink,
            &mut last_polled_at_ms,
            Duration::ZERO,
        )
        .await
        .is_none()
    );
    assert_eq!(sink.pr_updates.lock().unwrap().len(), 1);
    assert_eq!(
        sink.pr_updates.lock().unwrap()[0].ci_status.as_deref(),
        Some("pending")
    );
    assert!(sink.ready_notifications.lock().unwrap().is_empty());

    // Cycle 2: 304 PR + 304 checks -> 0 new emits
    *phase.lock().unwrap() = PollerPhase::Cycle2NotModified;
    assert!(
        poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller,
            &sink,
            &mut last_polled_at_ms,
            Duration::ZERO,
        )
        .await
        .is_none()
    );
    assert_eq!(sink.pr_updates.lock().unwrap().len(), 1);

    // Cycle 3: 304 PR + 200 checks ready -> emits pr-updated + 1 notify_pr_ready
    *phase.lock().unwrap() = PollerPhase::Cycle3ChecksReady;
    assert!(
        poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller,
            &sink,
            &mut last_polled_at_ms,
            Duration::ZERO,
        )
        .await
        .is_none()
    );
    assert_eq!(sink.pr_updates.lock().unwrap().len(), 2);
    assert_eq!(
        sink.pr_updates.lock().unwrap()[1].ci_status.as_deref(),
        Some("success")
    );
    assert_eq!(sink.ready_notifications.lock().unwrap().len(), 1);

    // Rate-limit 429 Retry-After
    *phase.lock().unwrap() = PollerPhase::RateLimit429;
    let backoff_429 = poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled_at_ms,
        Duration::ZERO,
    )
    .await
    .expect("expected 429 backoff");
    assert!(backoff_429 > SystemTime::now());

    // Rate-limit 403 X-RateLimit-Reset
    *phase.lock().unwrap() = PollerPhase::RateLimit403Reset;
    let backoff_403 = poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled_at_ms,
        Duration::ZERO,
    )
    .await
    .expect("expected 403 reset backoff");
    assert!(backoff_403 > SystemTime::now());

    // Non-rate-limit 403 -> None + last_error persisted
    *phase.lock().unwrap() = PollerPhase::Permission403;
    assert!(
        poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller,
            &sink,
            &mut last_polled_at_ms,
            Duration::ZERO,
        )
        .await
        .is_none()
    );
    {
        let guard = conn_arc.lock().unwrap();
        let cached = get_pr_status(&guard, task.id).unwrap().unwrap();
        assert_eq!(
            cached.last_error.as_deref(),
            Some("GitHub API returned HTTP 403")
        );
    }

    // Squash merge: 405 error then 200 + poller.notified()
    *phase.lock().unwrap() = PollerPhase::SquashMergeFail405;
    let err = squash_merge_task_pr(&repo, &http, &config, &poller, task.id)
        .await
        .unwrap_err();
    assert_eq!(err, "PR #42: Pull Request is not mergeable");

    *phase.lock().unwrap() = PollerPhase::SquashMergeOk;
    let notified = poller.notified();
    squash_merge_task_pr(&repo, &http, &config, &poller, task.id)
        .await
        .unwrap();
    notified.await;

    // Cycle 4: 200 closed + merged -> emits pr-updated + 1 notify_pr_merged
    *phase.lock().unwrap() = PollerPhase::Cycle4Merged;
    assert!(
        poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller,
            &sink,
            &mut last_polled_at_ms,
            Duration::ZERO,
        )
        .await
        .is_none()
    );
    assert!(sink.pr_updates.lock().unwrap().last().unwrap().merged);
    assert_eq!(sink.merged_notifications.lock().unwrap().len(), 1);

    // Cycle 5: subsequent poll issues 0 HTTP requests
    *phase.lock().unwrap() = PollerPhase::Cycle5NoRequests;
    seen_requests.lock().unwrap().clear();
    assert!(
        poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller,
            &sink,
            &mut last_polled_at_ms,
            Duration::ZERO,
        )
        .await
        .is_none()
    );
    assert!(seen_requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn pr_poller_review_sub_workflow_detection_304_and_deduplication() {
    use klingkrunk_core::domains::tasks::{
        try_insert_pr_review_step, upsert_task_step_with_config,
    };
    use klingkrunk_core::domains::workflows::{
        CreatePullRequestStepConfig, PrReviewStepConfig, REVIEW_TYPE_COMMENTS,
        REVIEW_TYPE_REQUEST_CHANGES,
    };
    use klingkrunk_core::workflow_runner::{
        LegacyExecutionStepInput, LegacyTaskPrStepConfig, review_step_key,
    };

    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    enum Phase {
        Initial200,
        NotModified304NewReview,
    }

    struct ReviewCapturingSink {
        conn: Arc<Mutex<Connection>>,
        triggered: Mutex<Vec<(i64, PrReviewStepConfig)>>,
    }

    impl PrNotificationSink for ReviewCapturingSink {
        fn emit_poll_status(&self, _payload: &PrPollStatusPayload) {}
        fn emit_pr_updated(&self, _payload: &PrUpdatedPayload) {}
        fn notify_pr_ready(
            &self,
            _task_id: i64,
            _title: &str,
            _subtitle: &str,
            _body: &str,
            _pr_url: &str,
        ) {
        }
        fn notify_pr_merged(
            &self,
            _task_id: i64,
            _title: &str,
            _subtitle: &str,
            _body: &str,
            _pr_url: &str,
        ) {
        }
        fn trigger_pr_review_sub_workflow(
            &self,
            task_id: i64,
            review: PrReviewStepConfig,
        ) -> Result<bool, String> {
            let guard = self.conn.lock().unwrap();
            let key = review_step_key(review.github_review_id, 0);
            let inserted = try_insert_pr_review_step(
                &guard,
                task_id,
                &key,
                &format!("PR Review · @{}", review.reviewer_login),
                None,
                "",
                &serde_json::to_string(&review).unwrap(),
                review.submitted_at.as_deref(),
            )?;
            if inserted.is_some() {
                self.triggered.lock().unwrap().push((task_id, review));
                return Ok(true);
            }
            Ok(false)
        }
    }

    let phase = Arc::new(Mutex::new(Phase::Initial200));
    let phase_c = Arc::clone(&phase);

    let server = MockHttpServer::start(move |cap| {
        let cur = *phase_c.lock().unwrap();
        let path_only = cap.uri().path();
        match (cur, cap.method().as_str(), path_only) {
            (Phase::Initial200, "GET", "/repos/org/repo/pulls/77") => json_resp(
                StatusCode::OK,
                &[("etag", "\"pr-rev-v1\"")],
                &json!({
                    "state": "open",
                    "merged": false,
                    "title": "Review sub-workflow PR",
                    "draft": false,
                    "mergeable": true,
                    "head": { "sha": "sha-rev-1" },
                    "updated_at": "2026-12-01T10:00:00Z",
                    "requested_reviewers": []
                }),
            ),
            (Phase::Initial200, "GET", "/repos/org/repo/pulls/77/reviews") => json_resp(
                StatusCode::OK,
                &[],
                &json!([
                    {
                        "id": 701,
                        "state": "CHANGES_REQUESTED",
                        "body": "Fix edge case",
                        "submitted_at": "2026-12-01T10:05:00Z",
                        "html_url": "https://github.com/org/repo/pull/77#pullrequestreview-701",
                        "user": { "login": "alice" }
                    },
                    {
                        "id": 702,
                        "state": "COMMENTED",
                        "body": "",
                        "submitted_at": "2026-12-01T10:02:00Z",
                        "html_url": "https://github.com/org/repo/pull/77#pullrequestreview-702",
                        "user": { "login": "bob" }
                    }
                ]),
            ),
            (_, "GET", "/repos/org/repo/pulls/77/reviews/701/comments") => json_resp(
                StatusCode::OK,
                &[],
                &json!([{
                    "id": 7011,
                    "body": "Guard null input",
                    "path": "src/lib.rs",
                    "line": 18,
                    "user": { "login": "alice" }
                }]),
            ),
            (_, "GET", "/repos/org/repo/pulls/77/reviews/702/comments") => json_resp(
                StatusCode::OK,
                &[],
                &json!([{
                    "id": 7021,
                    "body": "Nit: rename helper",
                    "path": "src/main.rs",
                    "line": 9,
                    "user": { "login": "bob" }
                }]),
            ),
            (Phase::Initial200, "GET", "/repos/org/repo/commits/sha-rev-1/check-runs") => {
                json_resp(
                    StatusCode::OK,
                    &[("etag", "\"chk-rev-v1\"")],
                    &json!({ "check_runs": [{ "status": "completed", "conclusion": "success" }] }),
                )
            }
            (Phase::NotModified304NewReview, "GET", "/repos/org/repo/pulls/77") => {
                assert_eq!(
                    cap.headers()
                        .get("if-none-match")
                        .and_then(|v| v.to_str().ok()),
                    Some("\"pr-rev-v1\"")
                );
                empty_resp(StatusCode::NOT_MODIFIED, &[])
            }
            (Phase::NotModified304NewReview, "GET", "/repos/org/repo/pulls/77/reviews") => {
                json_resp(
                    StatusCode::OK,
                    &[],
                    &json!([
                        {
                            "id": 701,
                            "state": "CHANGES_REQUESTED",
                            "body": "Fix edge case",
                            "submitted_at": "2026-12-01T10:05:00Z",
                            "user": { "login": "alice" }
                        },
                        {
                            "id": 702,
                            "state": "COMMENTED",
                            "body": "",
                            "submitted_at": "2026-12-01T10:02:00Z",
                            "user": { "login": "bob" }
                        },
                        {
                            "id": 703,
                            "state": "CHANGES_REQUESTED",
                            "body": "Follow-up review",
                            "submitted_at": "2026-12-01T10:10:00Z",
                            "user": { "login": "carol" }
                        }
                    ]),
                )
            }
            (
                Phase::NotModified304NewReview,
                "GET",
                "/repos/org/repo/pulls/77/reviews/703/comments",
            ) => json_resp(StatusCode::OK, &[], &json!([])),
            other => panic!("unexpected review poller request: {other:?}"),
        }
    })
    .await;

    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("poller-review-repo");
    std::fs::create_dir_all(&repo_dir).unwrap();
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let proj = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
    klingkrunk_core::domains::connectors::upsert_connector(
        &conn,
        &klingkrunk_core::domains::connectors::ConnectorRecord {
            id: "gh-poller-rev".to_string(),
            provider: "github".to_string(),
            endpoint: "https://api.githubcopilot.com/mcp/".to_string(),
            client_id: Some("gh-cid".to_string()),
            client_secret: None,
            access_token: Some("ghp_rev_test".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo".to_string()),
            account_name: Some("Tester".to_string()),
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
        },
    )
    .unwrap();
    set_project_github_connector(&conn, proj.id, Some("gh-poller-rev")).unwrap();
    let task = create_task(
        &conn,
        &NewTask {
            project_id: proj.id,
            issue_provider: "github",
            issue_repo: Some("org/repo"),
            issue_key: "REV-77",
            issue_summary: "Review Poller Test",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "rev-77",
            worktree_path: repo_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    update_task_pr_url(&conn, task.id, "https://github.com/org/repo/pull/77").unwrap();

    let pr_cfg = LegacyTaskPrStepConfig {
        base: CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "## Summary".to_string(),
            prompt: "Write PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        },
        review_sub_workflow: vec![LegacyExecutionStepInput {
            step_type: "script".to_string(),
            label: Some("Run tests".to_string()),
            command: "echo ok".to_string(),
            ..Default::default()
        }],
        ..Default::default()
    };
    upsert_task_step_with_config(
        &conn,
        task.id,
        "workflow_step_1",
        "create_pull_request",
        "Create PR",
        "completed",
        None,
        "",
        Some(&serde_json::to_string(&pr_cfg).unwrap()),
        true,
        true,
    )
    .unwrap();

    let conn_arc = Arc::new(Mutex::new(conn));
    let repo = SqlitePrPollerRepo(Arc::clone(&conn_arc));
    let sink = ReviewCapturingSink {
        conn: Arc::clone(&conn_arc),
        triggered: Mutex::new(Vec::new()),
    };
    let poller = PrPollerState::new();
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let config = GithubApiConfig {
        api_base_url: server.base_url(),
        ..Default::default()
    }
    .with_http_fallback(server.fallback_transport());
    let mut last_polled_at_ms = None;

    // Cycle 1 (200 OK): detects 702 then 701 in chronological order.
    assert!(
        poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller,
            &sink,
            &mut last_polled_at_ms,
            Duration::ZERO,
        )
        .await
        .is_none()
    );
    {
        let triggered = sink.triggered.lock().unwrap();
        assert_eq!(triggered.len(), 2);
        assert_eq!(triggered[0].1.github_review_id, 702);
        assert_eq!(triggered[0].1.review_type, REVIEW_TYPE_COMMENTS);
        assert_eq!(triggered[0].1.comment_count, 1);
        assert_eq!(triggered[1].1.github_review_id, 701);
        assert_eq!(triggered[1].1.review_type, REVIEW_TYPE_REQUEST_CHANGES);
        assert_eq!(triggered[1].1.comment_count, 2);
    }

    // Cycle 2 (304 Not Modified): skips 701/702 and detects new review 703.
    *phase.lock().unwrap() = Phase::NotModified304NewReview;
    assert!(
        poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller,
            &sink,
            &mut last_polled_at_ms,
            Duration::ZERO,
        )
        .await
        .is_none()
    );
    {
        let triggered = sink.triggered.lock().unwrap();
        assert_eq!(triggered.len(), 3);
        assert_eq!(triggered[2].1.github_review_id, 703);
        assert_eq!(triggered[2].1.reviewer_login, "carol");
        assert_eq!(triggered[2].1.review_type, REVIEW_TYPE_REQUEST_CHANGES);
        assert_eq!(triggered[2].1.comment_count, 1);
    }
}

#[tokio::test]
async fn github_mcp_and_poller_emit_credentials_expired_on_refresh_and_401_without_false_positives()
{
    #[derive(Clone, Copy)]
    enum Mode {
        RefreshFail,
        McpInit401,
        McpTool401,
        McpTool404,
        PollerRest401,
    }

    struct SinkRecorder {
        mcp_events: Mutex<Vec<GithubCredentialsExpiredPayload>>,
        poller_events: Mutex<Vec<GithubCredentialsExpiredPayload>>,
    }

    impl GithubEventSink for SinkRecorder {
        fn emit_credentials_expired(&self, payload: &GithubCredentialsExpiredPayload) {
            self.mcp_events.lock().unwrap().push(payload.clone());
        }
    }

    impl PrNotificationSink for SinkRecorder {
        fn emit_poll_status(&self, _payload: &PrPollStatusPayload) {}
        fn emit_pr_updated(&self, _payload: &PrUpdatedPayload) {}
        fn notify_pr_ready(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
        fn notify_pr_merged(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
        fn emit_github_credentials_expired(&self, payload: &GithubCredentialsExpiredPayload) {
            self.poller_events.lock().unwrap().push(payload.clone());
        }
    }

    let mode = Arc::new(Mutex::new(Mode::RefreshFail));
    let mode_ref = Arc::clone(&mode);
    let server = MockHttpServer::start(move |req| {
        let cap = CapturedRequest::from_http(&req);
        let cur = *mode_ref.lock().unwrap();
        match (cap.method.as_str(), cap.path.as_str(), cur) {
            ("POST", "/login/oauth/access_token", Mode::RefreshFail) => json_resp(
                StatusCode::OK,
                &[],
                &json!({
                    "error": "bad_refresh_token",
                    "error_description": "The refresh token passed is incorrect or expired."
                }),
            ),
            ("POST", "/mcp", Mode::McpInit401) => json_resp(
                StatusCode::UNAUTHORIZED,
                &[],
                &json!({ "message": "Bad credentials" }),
            ),
            ("POST", "/mcp", Mode::McpTool401 | Mode::McpTool404) => {
                let body = cap.json_body();
                let method = body.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = body.get("id").cloned().unwrap_or(json!(1));
                if method == "initialize" {
                    json_resp(
                        StatusCode::OK,
                        &[],
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2025-03-26", "capabilities": {} }
                        }),
                    )
                } else if method == "notifications/initialized" {
                    empty_resp(StatusCode::NO_CONTENT, &[])
                } else if matches!(cur, Mode::McpTool401) {
                    json_resp(
                        StatusCode::UNAUTHORIZED,
                        &[],
                        &json!({ "message": "token expired" }),
                    )
                } else {
                    json_resp(
                        StatusCode::NOT_FOUND,
                        &[],
                        &json!({ "message": "Not Found" }),
                    )
                }
            }
            ("GET", "/api/repos/acme/app/pulls/12", Mode::PollerRest401) => json_resp(
                StatusCode::UNAUTHORIZED,
                &[],
                &json!({ "message": "Bad credentials" }),
            ),
            ("PUT", "/api/repos/acme/app/pulls/12/merge", Mode::PollerRest401) => json_resp(
                StatusCode::UNAUTHORIZED,
                &[],
                &json!({ "message": "Requires authentication" }),
            ),
            _ => empty_resp(StatusCode::NOT_FOUND, &[]),
        }
    })
    .await;

    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("app");
    std::fs::create_dir_all(&repo_dir).unwrap();

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
    let task = create_task(
        &conn,
        &NewTask {
            project_id: project.id,
            issue_provider: "github",
            issue_repo: Some("acme/app"),
            issue_key: "#1",
            issue_summary: "Track PR",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "wt-1",
            worktree_path: repo_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    update_task_pr_url(&conn, task.id, "https://github.com/acme/app/pull/12").unwrap();

    let base = server.base_url();
    let endpoints = GithubEndpoints {
        mcp_endpoint: format!("{base}/mcp"),
        device_code_url: format!("{base}/login/device/code"),
        oauth_token_url: format!("{base}/login/oauth/access_token"),
        api_base_url: format!("{base}/api"),
        http_fallback: server.fallback_transport(),
    };

    let seed_connector = |c: &Connection, expires_at: Option<i64>, rt: Option<&str>| {
        upsert_connector(
            c,
            &ConnectorRecord {
                id: "github:1".to_string(),
                provider: "github".to_string(),
                endpoint: endpoints.mcp_endpoint.clone(),
                client_id: Some("cid-gh".to_string()),
                client_secret: None,
                access_token: Some("gho_stale".to_string()),
                refresh_token: rt.map(ToString::to_string),
                token_expires_at: expires_at,
                scope: Some("repo".to_string()),
                account_name: Some("@octocat".to_string()),
                account_email: Some("octocat@example.com".to_string()),
                account_id: Some("1".to_string()),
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
        set_project_github_connector(c, project.id, Some("github:1")).unwrap();
    };

    seed_connector(&conn, Some(1), Some("ghr_bad"));
    let conn_mutex = Arc::new(Mutex::new(conn));
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let sink = SinkRecorder {
        mcp_events: Mutex::new(Vec::new()),
        poller_events: Mutex::new(Vec::new()),
    };

    assert_eq!(
        GITHUB_CREDENTIALS_EXPIRED_EVENT,
        "github-mcp-credentials-expired"
    );

    // 1. Refresh failure emits event once and sets DB status = error
    let err1 = call_project_github_tool_with_endpoints_and_sink(
        &http,
        &conn_mutex,
        project.id,
        "actions_list",
        json!({ "owner": "acme", "repo": "app" }),
        &endpoints,
        Some(&sink),
    )
    .await
    .unwrap_err();
    assert!(err1.contains("incorrect or expired"));
    assert_eq!(sink.mcp_events.lock().unwrap().len(), 1);
    assert_eq!(
        get_connector(&conn_mutex.lock().unwrap(), "github:1")
            .unwrap()
            .unwrap()
            .status,
        "error"
    );

    // 2. MCP initialize 401 emits event
    {
        let guard = conn_mutex.lock().unwrap();
        seed_connector(&guard, None, None);
    }
    *mode.lock().unwrap() = Mode::McpInit401;
    let err2 = search_github_issues_with_endpoints_and_sink(
        &http,
        &conn_mutex,
        GithubIssueSearchParams {
            owner: "acme",
            repo: "app",
            query: "bug",
            connector_id: Some("github:1"),
            project_id: Some(project.id),
            max_results: Some(10),
        },
        &endpoints,
        Some(&sink),
    )
    .await
    .unwrap_err();
    assert!(err2.contains("401 Unauthorized"));
    assert_eq!(sink.mcp_events.lock().unwrap().len(), 2);

    // 3. MCP tools/call 401 emits event
    {
        let guard = conn_mutex.lock().unwrap();
        seed_connector(&guard, None, None);
    }
    *mode.lock().unwrap() = Mode::McpTool401;
    let err3 = call_project_github_tool_with_endpoints_and_sink(
        &http,
        &conn_mutex,
        project.id,
        "actions_list",
        json!({ "owner": "acme", "repo": "app" }),
        &endpoints,
        Some(&sink),
    )
    .await
    .unwrap_err();
    assert!(err3.contains("401 Unauthorized"));
    assert_eq!(sink.mcp_events.lock().unwrap().len(), 3);

    // 4. MCP tools/call 404 does NOT emit credentials-expired event
    {
        let guard = conn_mutex.lock().unwrap();
        seed_connector(&guard, None, None);
    }
    *mode.lock().unwrap() = Mode::McpTool404;
    let err4 = call_project_github_tool_with_endpoints_and_sink(
        &http,
        &conn_mutex,
        project.id,
        "actions_list",
        json!({ "owner": "acme", "repo": "app" }),
        &endpoints,
        Some(&sink),
    )
    .await
    .unwrap_err();
    assert!(err4.contains("404 Not Found"));
    assert_eq!(sink.mcp_events.lock().unwrap().len(), 3);
    assert_eq!(
        get_connector(&conn_mutex.lock().unwrap(), "github:1")
            .unwrap()
            .unwrap()
            .status,
        "connected"
    );

    // 5. PR poller HTTP 401 emits once on first error, not repeatedly on second cycle
    *mode.lock().unwrap() = Mode::PollerRest401;
    let repo = SqlitePrPollerRepo(Arc::clone(&conn_mutex));
    let poller = PrPollerState::new();
    let config = GithubApiConfig {
        api_base_url: format!("{base}/api"),
        ..Default::default()
    }
    .with_http_fallback(server.fallback_transport());
    let mut last_polled_at_ms = None;

    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled_at_ms,
        Duration::ZERO,
    )
    .await;
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled_at_ms,
        Duration::ZERO,
    )
    .await;

    {
        let poller_events = sink.poller_events.lock().unwrap();
        assert_eq!(poller_events.len(), 1);
        assert_eq!(poller_events[0].connector_id.as_deref(), Some("github:1"));
        assert_eq!(poller_events[0].account_name.as_deref(), Some("@octocat"));
    }
    assert_eq!(
        get_connector(&conn_mutex.lock().unwrap(), "github:1")
            .unwrap()
            .unwrap()
            .status,
        "error"
    );

    // 6. Squash merge HTTP 401 preserves HTTP 401 even for generic JSON messages
    let merge_err = klingkrunk_core::domains::pull_requests::squash_merge_task_pr(
        &repo, &http, &config, &poller, task.id,
    )
    .await
    .unwrap_err();
    assert!(merge_err.contains("HTTP 401"));
    assert!(is_github_credentials_expired_error(&merge_err));
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn pr_poller_memory_cache_serves_get_task_pr_details_falls_back_on_refresh_and_purges_on_merge()
 {
    let mcp_calls = Arc::new(Mutex::new(0usize));
    let mcp_calls_c = Arc::clone(&mcp_calls);
    let pr_merged = Arc::new(Mutex::new(false));
    let pr_merged_c = Arc::clone(&pr_merged);

    let server = MockHttpServer::start(move |req| {
        let cap = CapturedRequest::from_http(&req);
        match (cap.method.as_str(), cap.path.as_str()) {
            ("GET", "/api/repos/org/repo/pulls/88") => {
                let merged = *pr_merged_c.lock().unwrap();
                json_resp(
                    StatusCode::OK,
                    &[("etag", if merged { "\"v2\"" } else { "\"v1\"" })],
                    &json!({
                        "state": if merged { "closed" } else { "open" },
                        "merged": merged,
                        "title": "Polled PR 88",
                        "draft": false,
                        "mergeable": true,
                        "user": { "login": "octocat" },
                        "head": { "sha": "sha-88", "ref": "feat/88" },
                        "base": { "ref": "main" },
                        "comments": 2,
                        "review_comments": 1,
                        "updated_at": if merged { "2026-12-02T10:05:00Z" } else { "2026-12-02T10:00:00Z" },
                        "requested_reviewers": []
                    }),
                )
            }
            ("GET", "/api/repos/org/repo/pulls/88/reviews") => json_resp(
                StatusCode::OK,
                &[],
                &json!([{ "id": 10, "user": { "login": "alice" }, "state": "APPROVED" }]),
            ),
            ("GET", "/api/repos/org/repo/commits/sha-88/check-runs") => json_resp(
                StatusCode::OK,
                &[],
                &json!({ "check_runs": [{ "name": "CI", "status": "completed", "conclusion": "success" }] }),
            ),
            ("POST", "/mcp") => {
                *mcp_calls_c.lock().unwrap() += 1;
                let req_json = cap.json_body();
                let id = req_json.get("id").cloned().unwrap_or(json!(1));
                let method = req_json
                    .get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                match method {
                    "initialize" => json_resp(
                        StatusCode::OK,
                        &[],
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2025-03-26", "capabilities": {} }
                        }),
                    ),
                    "notifications/initialized" => empty_resp(StatusCode::ACCEPTED, &[]),
                    "tools/list" => json_resp(
                        StatusCode::OK,
                        &[],
                        &json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "tools": [{ "name": "pull_request_read" }] }
                        }),
                    ),
                    "tools/call" => {
                        let sub = req_json["params"]["arguments"]["method"]
                            .as_str()
                            .unwrap_or("");
                        let tool_payload = match sub {
                            "get" => json!({
                                "title": "Refreshed MCP PR 88",
                                "html_url": "https://github.com/org/repo/pull/88",
                                "state": "open",
                                "merged": false,
                                "draft": false,
                                "user": { "login": "octocat" },
                                "head": { "ref": "feat/88", "sha": "sha-88" },
                                "base": { "ref": "main" }
                            }),
                            "get_status" => json!({
                                "check_runs": [{ "name": "CI", "status": "completed", "conclusion": "success" }]
                            }),
                            "get_reviews" => json!([
                                { "id": 10, "user": { "login": "alice" }, "state": "APPROVED" }
                            ]),
                            "get_comments" => json!([
                                { "id": 1, "body": "LGTM", "user": { "login": "alice" }, "created_at": "2026-12-02T10:01:00Z" }
                            ]),
                            "get_review_comments" => json!({
                                "review_threads": [
                                    {
                                        "is_resolved": true,
                                        "comments": [{ "id": 2, "body": "Fixed", "author": "bob", "created_at": "2026-12-02T10:02:00Z" }]
                                    }
                                ]
                            }),
                            other => panic!("unexpected MCP pull_request_read method: {other}"),
                        };
                        json_resp(
                            StatusCode::OK,
                            &[],
                            &json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": { "content": [{ "type": "text", "text": tool_payload.to_string() }] }
                            }),
                        )
                    }
                    other => panic!("unexpected MCP method: {other}"),
                }
            }
            other => panic!("unexpected request: {other:?}"),
        }
    })
    .await;

    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("poller-cache-repo");
    std::fs::create_dir_all(&repo_dir).unwrap();
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let proj = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
    let base = server.base_url();
    klingkrunk_core::domains::connectors::upsert_connector(
        &conn,
        &klingkrunk_core::domains::connectors::ConnectorRecord {
            id: "gh-cache-1".to_string(),
            provider: "github".to_string(),
            endpoint: format!("{base}/mcp"),
            client_id: Some("gh-cid".to_string()),
            client_secret: None,
            access_token: Some("gho_cache".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo".to_string()),
            account_name: Some("Tester".to_string()),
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
        },
    )
    .unwrap();
    set_project_github_connector(&conn, proj.id, Some("gh-cache-1")).unwrap();
    let task = create_task(
        &conn,
        &NewTask {
            project_id: proj.id,
            issue_provider: "github",
            issue_repo: Some("org/repo"),
            issue_key: "GH-88",
            issue_summary: "Cache test",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "gh-88",
            worktree_path: repo_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    let pr_url = "https://github.com/org/repo/pull/88";
    update_task_pr_url(&conn, task.id, pr_url).unwrap();

    let conn_mutex = Arc::new(Mutex::new(conn));
    let repo = SqlitePrPollerRepo(Arc::clone(&conn_mutex));
    let sink = RecordingPrSink::default();
    let poller = PrPollerState::new();
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let config = GithubApiConfig {
        api_base_url: format!("{base}/api"),
        ..Default::default()
    }
    .with_http_fallback(server.fallback_transport());
    let endpoints = GithubEndpoints {
        mcp_endpoint: format!("{base}/mcp"),
        api_base_url: format!("{base}/api"),
        http_fallback: server.fallback_transport(),
        ..Default::default()
    };
    let mut last_polled_at_ms = None;

    // 1. Poll populates in-memory cache without hitting MCP
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled_at_ms,
        Duration::ZERO,
    )
    .await;
    assert_eq!(*mcp_calls.lock().unwrap(), 0);

    // 2. get_or_fetch_task_pr_details_with_cache (force_refresh=false) serves from memory with 0 MCP calls
    let cached = klingkrunk_core::domains::pull_requests::get_or_fetch_task_pr_details_with_cache(
        &http,
        &conn_mutex,
        &poller,
        proj.id,
        pr_url,
        false,
        &endpoints,
        None,
    )
    .await
    .unwrap();
    assert_eq!(cached.title, "Polled PR 88");
    assert_eq!(cached.comments_count, 3);
    assert_eq!(*mcp_calls.lock().unwrap(), 0);

    // 3. Manual force_refresh=true fetches fresh MCP details and updates memory cache
    let refreshed =
        klingkrunk_core::domains::pull_requests::get_or_fetch_task_pr_details_with_cache(
            &http,
            &conn_mutex,
            &poller,
            proj.id,
            pr_url,
            true,
            &endpoints,
            None,
        )
        .await
        .unwrap();
    assert_eq!(refreshed.title, "Refreshed MCP PR 88");
    assert_eq!(refreshed.resolved_comments_count, Some(1));
    assert_eq!(refreshed.review_threads_count, Some(1));
    assert!(*mcp_calls.lock().unwrap() > 0);
    assert_eq!(
        poller.get_pr_details(task.id, pr_url).unwrap().title,
        "Refreshed MCP PR 88"
    );

    // 4. Merging the PR purges it from memory immediately
    *pr_merged.lock().unwrap() = true;
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled_at_ms,
        Duration::ZERO,
    )
    .await;
    assert!(poller.get_pr_details(task.id, pr_url).is_none());
    assert!(poller.get_pr_details_by_url(proj.id, pr_url).is_none());
}

#[tokio::test]
async fn poller_triggers_conflict_sub_workflow_once_per_head_sha_with_mergeability_check() {
    use klingkrunk_core::domains::git;
    use klingkrunk_core::domains::tasks::{get_task_step, upsert_task_step_with_config};
    use klingkrunk_core::domains::workflows::{
        CreatePullRequestStepConfig, PrConflictStepConfig, STEP_TYPE_MERGEABILITY_CHECK,
        STEP_TYPE_PR_CONFLICT,
    };
    use klingkrunk_core::workflow_runner::{
        LegacyExecutionStepInput, LegacyTaskPrStepConfig, ReviewExecutionQueue, SqliteWorkflowRepo,
        StepLogFlusher, WorkflowRunner,
    };

    let tmp = tempdir().unwrap();
    git::enable_hermetic_git_for_process();
    let bare = tmp.path().join("origin.git");
    let maint = tmp.path().join("maint");
    let work = tmp.path().join("work");
    std::fs::create_dir_all(&bare).unwrap();
    std::fs::create_dir_all(&maint).unwrap();
    std::fs::create_dir_all(&work).unwrap();

    let git_ok = |cwd: &std::path::Path, args: &[&str]| {
        let out = git::git_command_hermetic(Some(cwd))
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    };
    git_ok(&bare, &["init", "--bare", "-b", "main"]);
    git_ok(&maint, &["init", "-b", "main"]);
    git_ok(&maint, &["config", "user.email", "test@example.com"]);
    git_ok(&maint, &["config", "user.name", "Test User"]);
    let remote_url = format!("file://{}", bare.display());
    git_ok(&maint, &["remote", "add", "origin", &remote_url]);
    std::fs::write(maint.join("file.txt"), "base\n").unwrap();
    git_ok(&maint, &["add", "file.txt"]);
    git_ok(&maint, &["commit", "-m", "base"]);
    git_ok(&maint, &["push", "-u", "origin", "main"]);

    git_ok(&work, &["clone", &remote_url, "."]);
    git_ok(&work, &["config", "user.email", "test@example.com"]);
    git_ok(&work, &["config", "user.name", "Test User"]);
    git_ok(&work, &["checkout", "-b", "feat/conflict-int"]);
    std::fs::write(work.join("file.txt"), "feature\n").unwrap();
    git_ok(&work, &["add", "file.txt"]);
    git_ok(&work, &["commit", "-m", "feature"]);

    std::fs::write(maint.join("file.txt"), "main\n").unwrap();
    git_ok(&maint, &["add", "file.txt"]);
    git_ok(&maint, &["commit", "-m", "main"]);
    git_ok(&maint, &["push", "origin", "main"]);

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let proj = add_project(&conn, work.to_str().unwrap()).unwrap();
    upsert_connector(
        &conn,
        &ConnectorRecord {
            id: "gh-conflict-int".to_string(),
            provider: "github".to_string(),
            endpoint: "https://api.github.com".to_string(),
            client_id: None,
            client_secret: None,
            access_token: Some("tok-conflict".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo".to_string()),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: None,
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
    set_project_github_connector(&conn, proj.id, Some("gh-conflict-int")).unwrap();
    let task = create_task(
        &conn,
        &NewTask {
            project_id: proj.id,
            issue_provider: "github",
            issue_repo: Some("org/repo"),
            issue_key: "#135",
            issue_summary: "Resolve conflict integration",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "feat/conflict-int",
            worktree_path: work.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    update_task_pr_url(&conn, task.id, "https://github.com/org/repo/pull/135").unwrap();

    // Configure conflict sub-workflow that checks conflict_context and resolves on sha-2 only.
    let pr_cfg = LegacyTaskPrStepConfig {
        base: CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "## Summary".to_string(),
            prompt: "Write PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        },
        conflict_sub_workflow: vec![LegacyExecutionStepInput {
            step_type: "script".to_string(),
            label: Some("Handle Conflict".to_string()),
            command: "printf '%s' '{conflict_context}' > last_conflict.txt; if grep -q 'sha-2' last_conflict.txt; then GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null git fetch origin main && GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null git merge -X theirs origin/main -m 'resolve'; fi".to_string(),
            ..Default::default()
        }],
        ..Default::default()
    };
    upsert_task_step_with_config(
        &conn,
        task.id,
        "workflow_step_1",
        "create_pull_request",
        "Create PR",
        "completed",
        None,
        "",
        Some(&serde_json::to_string(&pr_cfg).unwrap()),
        true,
        true,
    )
    .unwrap();

    let conn_mutex = Arc::new(Mutex::new(conn));
    let wf_repo = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn_mutex)));
    let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&wf_repo) as _));

    // Reuse existing test harness stub implementations for non-shell traits via minimal local stubs.
    struct NoopEvents;
    impl klingkrunk_core::workflow_runner::WorkflowEventSink for NoopEvents {
        fn emit_step_updated(&self, _e: klingkrunk_core::workflow_runner::TaskStepUpdatedEvent) {}
        fn emit_step_log(&self, _e: klingkrunk_core::workflow_runner::TaskStepLogEvent) {}
        fn emit_telemetry_updated(&self, _t: klingkrunk_core::domains::telemetry::StepTelemetry) {}
        fn emit_task_pr_updated(&self, _e: klingkrunk_core::workflow_runner::TaskPrUpdatedEvent) {}
        fn emit_agent_terminal(
            &self,
            _e: klingkrunk_core::workflow_runner::TaskAgentTerminalEvent,
        ) {
        }
    }
    struct NoopTerminal;
    impl klingkrunk_core::workflow_runner::TerminalSpawner for NoopTerminal {
        fn spawn_pty(
            &self,
            _id: String,
            _cwd: Option<String>,
            _p: &str,
            _a: &[String],
            _e: &[(&str, String)],
            _c: u16,
            _r: u16,
            _tx: Option<std::sync::mpsc::Sender<bool>>,
        ) -> Result<(), String> {
            Ok(())
        }
    }
    struct NoopLlm;
    impl klingkrunk_core::workflow_runner::LlmCompleter for NoopLlm {
        fn generate_commit_summary(
            &self,
            _m: Option<&str>,
            _s: &str,
            _u: &str,
        ) -> Result<String, String> {
            Ok(String::new())
        }
        fn generate_raw_completion(
            &self,
            _m: Option<&str>,
            _t: &str,
            _s: &str,
            _u: &str,
        ) -> Result<String, String> {
            Ok(String::new())
        }
    }
    struct NoopPrRefresh;
    impl klingkrunk_core::workflow_runner::PrRefreshTrigger for NoopPrRefresh {
        fn trigger_refresh(&self) {}
    }
    struct NoopMcp;
    impl klingkrunk_core::workflow_runner::WorkflowMcpBridge for NoopMcp {
        fn call_github_tool(&self, _p: i64, _t: &str, _a: Value) -> Result<Value, String> {
            Ok(Value::Null)
        }
        fn find_or_create_pull_request(
            &self,
            _p: i64,
            _o: &str,
            _r: &str,
            _h: &str,
            _b: &str,
            _t: &str,
            _body: &str,
            _d: bool,
        ) -> Result<klingkrunk_core::domains::pull_requests::CreatePrOutcome, String> {
            Err("unused".into())
        }
        fn get_pull_request_metadata(
            &self,
            _p: i64,
            _o: &str,
            _r: &str,
            _n: u64,
        ) -> Result<klingkrunk_core::domains::pull_requests::GithubPullRequestMetadata, String>
        {
            Err("unused".into())
        }
        fn update_pull_request_body(
            &self,
            _p: i64,
            _o: &str,
            _r: &str,
            _n: u64,
            _b: &str,
        ) -> Result<String, String> {
            Err("unused".into())
        }
        fn send_slack_message(
            &self,
            _p: i64,
            _c: &str,
            _m: &str,
        ) -> Result<(String, String), String> {
            Err("unused".into())
        }
        fn update_issue(
            &self,
            _p: i64,
            _s: &str,
            _k: &str,
            _u: Option<&str>,
            _t: &str,
            _a: bool,
        ) -> Result<klingkrunk_core::domains::issues::IssueUpdateOutcome, String> {
            Err("unused".into())
        }
    }
    struct NoopHooks;
    impl klingkrunk_core::workflow_runner::ClaudeHooksPreparer for NoopHooks {
        fn prepare_claude_hooks(&self, _t: i64, _s: &str) -> (u16, Option<std::path::PathBuf>) {
            (0, None)
        }
        fn collect_worktree_transcripts(
            &self,
            _t: i64,
            _s: &str,
            _w: &str,
            _since: SystemTime,
        ) -> Vec<klingkrunk_core::domains::telemetry::CollectedWorktreeTranscript> {
            Vec::new()
        }
    }

    let runner = WorkflowRunner {
        repo: wf_repo,
        events: Arc::new(NoopEvents),
        log_flusher: Some(Arc::clone(&flusher)),
        terminal: Arc::new(NoopTerminal),
        llm: Arc::new(NoopLlm),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(NoopMcp),
        hooks: Arc::new(NoopHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    struct PollerConflictSink {
        runner: WorkflowRunner,
    }
    impl PrNotificationSink for PollerConflictSink {
        fn emit_poll_status(&self, _payload: &PrPollStatusPayload) {}
        fn emit_pr_updated(&self, _payload: &PrUpdatedPayload) {}
        fn notify_pr_ready(&self, _t: i64, _ti: &str, _su: &str, _b: &str, _u: &str) {}
        fn notify_pr_merged(&self, _t: i64, _ti: &str, _su: &str, _b: &str, _u: &str) {}
        fn trigger_pr_conflict_sub_workflow(
            &self,
            task_id: i64,
            conflict: PrConflictStepConfig,
        ) -> Result<bool, String> {
            self.runner
                .start_pr_conflict_sub_workflow(task_id, conflict)
        }
    }

    let head_sha_state = Arc::new(Mutex::new("sha-1".to_string()));
    let head_sha_c = Arc::clone(&head_sha_state);
    let server = MockHttpServer::start(move |cap| {
        let sha = head_sha_c.lock().unwrap().clone();
        match (cap.method().as_str(), cap.uri().path()) {
            ("GET", "/repos/org/repo/pulls/135") => json_resp(
                StatusCode::OK,
                &[],
                &json!({
                    "state": "open",
                    "merged": false,
                    "title": "PR 135",
                    "draft": false,
                    "mergeable": false,
                    "base": { "ref": "main" },
                    "head": { "sha": sha, "ref": "feat/conflict-int" },
                    "updated_at": format!("2026-12-01T10:00:00Z-{sha}"),
                    "requested_reviewers": []
                }),
            ),
            ("GET", "/repos/org/repo/pulls/135/reviews") => {
                json_resp(StatusCode::OK, &[], &json!([]))
            }
            _ => json_resp(StatusCode::OK, &[], &json!({ "check_runs": [] })),
        }
    })
    .await;

    let repo = SqlitePrPollerRepo(Arc::clone(&conn_mutex));
    let poller = PrPollerState::new();
    let sink = PollerConflictSink { runner };
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let config = GithubApiConfig {
        api_base_url: server.base_url(),
        ..Default::default()
    }
    .with_http_fallback(server.fallback_transport());
    let mut last_polled = None;

    // Poll 1: sha-1 -> triggers conflict_1, leaves conflict unresolved -> mergeability check fails.
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled,
        Duration::ZERO,
    )
    .await;
    let deadline1 = std::time::Instant::now() + Duration::from_secs(5);
    while std::time::Instant::now() < deadline1 {
        let done = {
            let g = conn_mutex.lock().unwrap();
            get_task_step(&g, task.id, "conflict_1_step_2")
                .unwrap()
                .is_some_and(|s| s.status == "failed")
        };
        if done {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // Poll 2: still sha-1 -> deduplicated, no conflict_2 created.
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled,
        Duration::ZERO,
    )
    .await;
    {
        let g = conn_mutex.lock().unwrap();
        assert!(
            get_task_step(&g, task.id, "conflict_2_step_0")
                .unwrap()
                .is_none()
        );
    }

    // Poll 3: new head_sha sha-2 -> triggers conflict_2, script resolves conflict -> mergeability check completes.
    *head_sha_state.lock().unwrap() = "sha-2".to_string();
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled,
        Duration::ZERO,
    )
    .await;
    let deadline2 = std::time::Instant::now() + Duration::from_secs(5);
    while std::time::Instant::now() < deadline2 {
        let done = {
            let g = conn_mutex.lock().unwrap();
            get_task_step(&g, task.id, "conflict_2_step_2")
                .unwrap()
                .is_some_and(|s| s.status == "completed")
        };
        if done {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    flusher.shutdown();
    let g = conn_mutex.lock().unwrap();
    let c1_0 = get_task_step(&g, task.id, "conflict_1_step_0")
        .unwrap()
        .unwrap();
    assert_eq!(c1_0.step_type, STEP_TYPE_PR_CONFLICT);
    let c1_2 = get_task_step(&g, task.id, "conflict_1_step_2")
        .unwrap()
        .unwrap();
    assert_eq!(c1_2.step_type, STEP_TYPE_MERGEABILITY_CHECK);
    assert_eq!(c1_2.status, "failed");

    let c2_2 = get_task_step(&g, task.id, "conflict_2_step_2")
        .unwrap()
        .unwrap();
    assert_eq!(c2_2.step_type, STEP_TYPE_MERGEABILITY_CHECK);
    assert_eq!(c2_2.status, "completed");
}

#[tokio::test]
async fn poller_triggers_merged_sub_workflow_once_and_executes_steps() {
    use klingkrunk_core::db::init_schema;
    use klingkrunk_core::domains::connectors::{ConnectorRecord, upsert_connector};
    use klingkrunk_core::domains::projects::{add_project, set_project_github_connector};
    use klingkrunk_core::domains::pull_requests::{
        GithubApiConfig, PrNotificationSink, PrPollStatusPayload, PrPollerState, PrUpdatedPayload,
        SqlitePrPollerRepo, poll_cycle_with_stagger,
    };
    use klingkrunk_core::domains::tasks::{
        NewTask, create_task, get_task_step, list_task_steps, update_task_pr_url,
        upsert_task_step_with_config,
    };
    use klingkrunk_core::domains::workflows::{
        CreatePullRequestStepConfig, IssueUpdateConfig, PrMergedStepConfig, STEP_TYPE_ISSUE_UPDATE,
        STEP_TYPE_PR_MERGED, STEP_TYPE_SLACK_NOTIFICATION, SlackNotificationConfig,
    };
    use klingkrunk_core::workflow_runner::{
        ClaudeHooksPreparer, LegacyExecutionStepInput, LegacyTaskPrStepConfig, LlmCompleter,
        PrRefreshTrigger, ReviewExecutionQueue, SqliteWorkflowRepo, StepLogFlusher,
        TaskAgentTerminalEvent, TaskPrUpdatedEvent, TaskStepLogEvent, TaskStepUpdatedEvent,
        TerminalSpawner, WorkflowEventSink, WorkflowMcpBridge, WorkflowRunner,
    };
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    let tmp = tempfile::tempdir().unwrap();
    let work = tmp.path().join("work");
    std::fs::create_dir_all(&work).unwrap();

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, work.to_str().unwrap()).unwrap();
    upsert_connector(
        &conn,
        &ConnectorRecord {
            id: "gh-merged-test".to_string(),
            provider: "github".to_string(),
            endpoint: "https://api.github.com".to_string(),
            client_id: None,
            client_secret: None,
            access_token: Some("tok-merged".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo".to_string()),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: None,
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
    set_project_github_connector(&conn, project.id, Some("gh-merged-test")).unwrap();

    let task = create_task(
        &conn,
        &NewTask {
            project_id: project.id,
            issue_provider: "github",
            issue_repo: Some("org/repo"),
            issue_key: "#149",
            issue_summary: "Merged sub-workflow integration",
            issue_status: Some("In Review"),
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: Some("https://github.com/org/repo/issues/149"),
            worktree_name: "feat/merged-int",
            worktree_path: work.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    update_task_pr_url(&conn, task.id, "https://github.com/org/repo/pull/149").unwrap();

    let pr_cfg = LegacyTaskPrStepConfig {
        base: CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "Body".to_string(),
            prompt: "Create PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        },
        merged_sub_workflow: vec![
            LegacyExecutionStepInput {
                step_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
                label: Some("Move Issue Done".to_string()),
                issue_update: Some(IssueUpdateConfig {
                    status: "Done".to_string(),
                    assign_to_me: false,
                    skip_if_failed: false,
                    status_condition: String::new(),
                }),
                ..Default::default()
            },
            LegacyExecutionStepInput {
                step_type: STEP_TYPE_SLACK_NOTIFICATION.to_string(),
                label: Some("Notify Slack".to_string()),
                slack_notification: Some(SlackNotificationConfig {
                    channel_id: "C-MERGED".to_string(),
                    message_template: "PR #{pr_number} merged: {pr_title}".to_string(),
                }),
                ..Default::default()
            },
            LegacyExecutionStepInput {
                step_type: "script".to_string(),
                label: Some("Post-merge script".to_string()),
                command: "printf '%s' '{pr_url}' > merged_marker.txt".to_string(),
                ..Default::default()
            },
        ],
        ..Default::default()
    };
    upsert_task_step_with_config(
        &conn,
        task.id,
        "workflow_step_1",
        "create_pull_request",
        "Create PR",
        "completed",
        None,
        "",
        Some(&serde_json::to_string(&pr_cfg).unwrap()),
        true,
        true,
    )
    .unwrap();

    let conn_mutex = Arc::new(Mutex::new(conn));
    let wf_repo = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn_mutex)));
    let flusher = Arc::new(StepLogFlusher::new(
        Arc::clone(&wf_repo) as Arc<dyn klingkrunk_core::workflow_runner::WorkflowRepo>
    ));

    struct NoopEvents;
    impl WorkflowEventSink for NoopEvents {
        fn emit_step_updated(&self, _e: TaskStepUpdatedEvent) {}
        fn emit_step_log(&self, _e: TaskStepLogEvent) {}
        fn emit_agent_terminal(&self, _e: TaskAgentTerminalEvent) {}
        fn emit_task_pr_updated(&self, _e: TaskPrUpdatedEvent) {}
        fn emit_telemetry_updated(&self, _t: klingkrunk_core::domains::telemetry::StepTelemetry) {}
    }
    struct NoopTerm;
    impl TerminalSpawner for NoopTerm {
        fn spawn_pty(
            &self,
            _id: String,
            _cwd: Option<String>,
            _p: &str,
            _a: &[String],
            _e: &[(&str, String)],
            _c: u16,
            _r: u16,
            _tx: Option<std::sync::mpsc::Sender<bool>>,
        ) -> Result<(), String> {
            Ok(())
        }
    }
    struct NoopLlm;
    impl LlmCompleter for NoopLlm {
        fn generate_commit_summary(
            &self,
            _m: Option<&str>,
            _s: &str,
            _u: &str,
        ) -> Result<String, String> {
            Ok(String::new())
        }
        fn generate_raw_completion(
            &self,
            _m: Option<&str>,
            _t: &str,
            _s: &str,
            _u: &str,
        ) -> Result<String, String> {
            Ok(String::new())
        }
    }
    struct NoopRefresh;
    impl PrRefreshTrigger for NoopRefresh {
        fn trigger_refresh(&self) {}
    }
    struct RecordingMcp {
        slack_messages: Mutex<Vec<(String, String)>>,
        issue_updates: Mutex<Vec<String>>,
    }
    impl WorkflowMcpBridge for RecordingMcp {
        fn call_github_tool(
            &self,
            _p: i64,
            _t: &str,
            _a: serde_json::Value,
        ) -> Result<serde_json::Value, String> {
            Err("unused".to_string())
        }
        fn find_or_create_pull_request(
            &self,
            _p: i64,
            _o: &str,
            _r: &str,
            _h: &str,
            _b: &str,
            _ti: &str,
            _bo: &str,
            _d: bool,
        ) -> Result<klingkrunk_core::workflow_runner::CreatePrOutcome, String> {
            Err("unused".to_string())
        }
        fn get_pull_request_metadata(
            &self,
            _p: i64,
            _o: &str,
            _r: &str,
            _n: u64,
        ) -> Result<klingkrunk_core::domains::pull_requests::GithubPullRequestMetadata, String>
        {
            Err("unused".to_string())
        }
        fn update_pull_request_body(
            &self,
            _p: i64,
            _o: &str,
            _r: &str,
            _n: u64,
            _bo: &str,
        ) -> Result<String, String> {
            Err("unused".to_string())
        }
        fn send_slack_message(
            &self,
            _p: i64,
            channel_id: &str,
            message: &str,
        ) -> Result<(String, String), String> {
            self.slack_messages
                .lock()
                .unwrap()
                .push((channel_id.to_string(), message.to_string()));
            Ok(("TestWS".to_string(), "ok".to_string()))
        }
        fn update_issue(
            &self,
            _p: i64,
            _is: &str,
            issue_key: &str,
            _iu: Option<&str>,
            target_status: &str,
            _a: bool,
        ) -> Result<klingkrunk_core::domains::issues::IssueUpdateOutcome, String> {
            self.issue_updates
                .lock()
                .unwrap()
                .push(format!("{issue_key}:{target_status}"));
            Ok(klingkrunk_core::domains::issues::IssueUpdateOutcome {
                provider: "github".to_string(),
                issue_key: issue_key.to_string(),
                status: target_status.to_string(),
                assigned_user: None,
                details: format!("Updated {issue_key} to {target_status}"),
            })
        }
    }
    struct NoopHooks;
    impl ClaudeHooksPreparer for NoopHooks {
        fn prepare_claude_hooks(&self, _t: i64, _s: &str) -> (u16, Option<PathBuf>) {
            (0, None)
        }
        fn collect_worktree_transcripts(
            &self,
            _t: i64,
            _s: &str,
            _w: &str,
            _si: std::time::SystemTime,
        ) -> Vec<klingkrunk_core::domains::telemetry::CollectedWorktreeTranscript> {
            Vec::new()
        }
    }

    let mcp = Arc::new(RecordingMcp {
        slack_messages: Mutex::new(Vec::new()),
        issue_updates: Mutex::new(Vec::new()),
    });
    let runner = WorkflowRunner {
        repo: wf_repo,
        events: Arc::new(NoopEvents),
        log_flusher: Some(Arc::clone(&flusher)),
        terminal: Arc::new(NoopTerm),
        llm: Arc::new(NoopLlm),
        pr_refresh: Arc::new(NoopRefresh),
        mcp: Arc::clone(&mcp) as Arc<dyn WorkflowMcpBridge>,
        hooks: Arc::new(NoopHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    let trigger_calls = Arc::new(AtomicUsize::new(0));
    struct PollerMergedSink {
        runner: WorkflowRunner,
        trigger_calls: Arc<AtomicUsize>,
    }
    impl PrNotificationSink for PollerMergedSink {
        fn emit_poll_status(&self, _payload: &PrPollStatusPayload) {}
        fn emit_pr_updated(&self, _payload: &PrUpdatedPayload) {}
        fn notify_pr_ready(&self, _t: i64, _ti: &str, _su: &str, _b: &str, _u: &str) {}
        fn notify_pr_merged(&self, _t: i64, _ti: &str, _su: &str, _b: &str, _u: &str) {}
        fn trigger_pr_merged_sub_workflow(
            &self,
            task_id: i64,
            merged: PrMergedStepConfig,
        ) -> Result<bool, String> {
            self.trigger_calls.fetch_add(1, Ordering::SeqCst);
            self.runner.start_pr_merged_sub_workflow(task_id, merged)
        }
    }

    let is_merged_flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let is_merged_c = Arc::clone(&is_merged_flag);
    let server = MockHttpServer::start(move |cap| {
        let merged = is_merged_c.load(Ordering::SeqCst);
        match (cap.method().as_str(), cap.uri().path()) {
            ("GET", "/repos/org/repo/pulls/149") => json_resp(
                StatusCode::OK,
                &[],
                &json!({
                    "state": if merged { "closed" } else { "open" },
                    "merged": merged,
                    "merged_at": if merged { json!("2026-12-13T12:00:00Z") } else { json!(null) },
                    "title": "Add merged sub-workflow",
                    "draft": false,
                    "mergeable": !merged,
                    "base": { "ref": "main" },
                    "head": { "sha": "abc123", "ref": "feat/merged-int" },
                    "updated_at": if merged { "2026-12-13T12:00:00Z" } else { "2026-12-13T11:00:00Z" },
                    "requested_reviewers": []
                }),
            ),
            ("GET", "/repos/org/repo/pulls/149/reviews") => {
                json_resp(StatusCode::OK, &[], &json!([]))
            }
            _ => json_resp(StatusCode::OK, &[], &json!({ "check_runs": [] })),
        }
    })
    .await;

    let repo = SqlitePrPollerRepo(Arc::clone(&conn_mutex));
    let poller = PrPollerState::new();
    let sink = PollerMergedSink {
        runner: runner.clone(),
        trigger_calls: Arc::clone(&trigger_calls),
    };
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let config = GithubApiConfig {
        api_base_url: server.base_url(),
        ..Default::default()
    }
    .with_http_fallback(server.fallback_transport());
    let mut last_polled = None;

    // Poll 1: PR is open -> merged sub-workflow must NOT trigger.
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled,
        Duration::ZERO,
    )
    .await;
    assert_eq!(trigger_calls.load(Ordering::SeqCst), 0);

    // Poll 2: PR transitions to merged -> merged sub-workflow triggers once and runs all 3 steps.
    is_merged_flag.store(true, Ordering::SeqCst);
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled,
        Duration::ZERO,
    )
    .await;
    assert_eq!(trigger_calls.load(Ordering::SeqCst), 1);

    let deadline = std::time::Instant::now() + Duration::from_secs(5);
    while std::time::Instant::now() < deadline {
        let done = {
            let g = conn_mutex.lock().unwrap();
            get_task_step(&g, task.id, "merged_1_step_3")
                .unwrap()
                .is_some_and(|s| s.status == "completed")
        };
        if done {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }

    // Poll 3: Subsequent poll cycle (even with fresh poller state simulating restart) does NOT re-trigger.
    let fresh_poller = PrPollerState::new();
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &fresh_poller,
        &sink,
        &mut last_polled,
        Duration::ZERO,
    )
    .await;
    assert_eq!(trigger_calls.load(Ordering::SeqCst), 1);

    flusher.shutdown();
    let g = conn_mutex.lock().unwrap();
    let all_steps = list_task_steps(&g, task.id).unwrap();
    assert_eq!(
        all_steps
            .iter()
            .filter(|s| s.step_type == STEP_TYPE_PR_MERGED)
            .count(),
        1
    );
    assert_eq!(
        get_task_step(&g, task.id, "merged_1_step_1")
            .unwrap()
            .unwrap()
            .status,
        "completed"
    );
    assert_eq!(
        get_task_step(&g, task.id, "merged_1_step_2")
            .unwrap()
            .unwrap()
            .status,
        "completed"
    );
    assert_eq!(
        get_task_step(&g, task.id, "merged_1_step_3")
            .unwrap()
            .unwrap()
            .status,
        "completed"
    );
    assert_eq!(
        mcp.issue_updates.lock().unwrap().as_slice(),
        &["#149:Done".to_string()]
    );
    assert_eq!(
        mcp.slack_messages.lock().unwrap().as_slice(),
        &[(
            "C-MERGED".to_string(),
            "PR #149 merged: Add merged sub-workflow".to_string()
        )]
    );
    assert_eq!(
        std::fs::read_to_string(work.join("merged_marker.txt")).unwrap(),
        "https://github.com/org/repo/pull/149"
    );
}

#[tokio::test]
async fn poller_routes_pr_lifecycle_events_into_workflow_graph_edges() {
    use klingkrunk_core::db::init_schema;
    use klingkrunk_core::domains::connectors::{ConnectorRecord, upsert_connector};
    use klingkrunk_core::domains::projects::{add_project, set_project_github_connector};
    use klingkrunk_core::domains::pull_requests::{
        GithubApiConfig, PrNotificationSink, PrPollStatusPayload, PrPollerState, PrUpdatedPayload,
        SqlitePrPollerRepo, poll_cycle_with_stagger,
    };
    use klingkrunk_core::domains::tasks::{
        NewTask, create_task, get_task_step, list_task_steps, update_task_pr_url,
    };
    use klingkrunk_core::domains::workflows::{
        CreatePullRequestStepConfig, PrActionFailureStepConfig, PrConflictStepConfig,
        PrMergedStepConfig, PrReviewStepConfig, STEP_TYPE_CREATE_PULL_REQUEST,
        STEP_TYPE_PR_ACTION_FAILURE, STEP_TYPE_PR_CONFLICT, STEP_TYPE_PR_MERGED,
        STEP_TYPE_PR_REVIEW, WorkflowEdgeInput, WorkflowGraphInput, WorkflowNodeEvent,
        WorkflowNodeInput, create_workflow, get_workflow,
    };
    use klingkrunk_core::workflow_runner::{
        ClaudeHooksPreparer, LlmCompleter, PrRefreshTrigger, ReviewExecutionQueue,
        SqliteWorkflowRepo, StepLogFlusher, TaskAgentTerminalEvent, TaskPrUpdatedEvent,
        TaskStepLogEvent, TaskStepUpdatedEvent, TerminalSpawner, WorkflowEventSink,
        WorkflowMcpBridge, WorkflowRunner,
    };
    use std::path::PathBuf;

    let tmp = tempfile::tempdir().unwrap();
    let bare = tmp.path().join("origin.git");
    let work = tmp.path().join("work");
    std::fs::create_dir_all(&bare).unwrap();
    std::fs::create_dir_all(&work).unwrap();
    let run_git = |dir: &std::path::Path, args: &[&str]| {
        let out = klingkrunk_core::domains::git::git_command_hermetic(Some(dir))
            .args(args)
            .output()
            .unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    };
    run_git(&bare, &["init", "--bare"]);
    run_git(&work, &["init", "-b", "main"]);
    run_git(&work, &["config", "user.email", "test@example.com"]);
    run_git(&work, &["config", "user.name", "Tester"]);
    let bare_url = format!("file://{}", bare.display());
    run_git(
        &work,
        &["remote", "add", "origin", "https://github.com/org/repo.git"],
    );
    run_git(
        &work,
        &[
            "config",
            "--local",
            &format!("url.{bare_url}.insteadOf"),
            "https://github.com/org/repo.git",
        ],
    );
    std::fs::write(work.join("README.md"), "# Init\n").unwrap();
    run_git(&work, &["add", "README.md"]);
    run_git(&work, &["commit", "-m", "init"]);
    run_git(&work, &["push", "-u", "origin", "main"]);
    run_git(&work, &["checkout", "-b", "feat/gh-304-pr"]);
    std::fs::write(work.join("feat.txt"), "feature\n").unwrap();
    run_git(&work, &["add", "feat.txt"]);
    run_git(&work, &["commit", "-m", "feat"]);
    run_git(&work, &["push", "-u", "origin", "feat/gh-304-pr"]);

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, work.to_str().unwrap()).unwrap();
    upsert_connector(
        &conn,
        &ConnectorRecord {
            id: "gh-graph-poller".to_string(),
            provider: "github".to_string(),
            endpoint: "https://api.github.com".to_string(),
            client_id: None,
            client_secret: None,
            access_token: Some("tok-graph".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo".to_string()),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: None,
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
    set_project_github_connector(&conn, project.id, Some("gh-graph-poller")).unwrap();

    let review_file = work.join("poller_review.txt");
    let conflict_file = work.join("poller_conflict.txt");
    let action_file = work.join("poller_action.txt");
    let merged_file = work.join("poller_merged.txt");

    let graph = WorkflowGraphInput {
        nodes: vec![
            WorkflowNodeInput::start("start"),
            WorkflowNodeInput {
                node_key: "open_pr".to_string(),
                node_type: STEP_TYPE_CREATE_PULL_REQUEST.to_string(),
                label: Some("Open PR".to_string()),
                create_pr_config: Some(CreatePullRequestStepConfig {
                    template_path: None,
                    custom_template: "{summary}".to_string(),
                    prompt: "Create PR".to_string(),
                    agent: "local".to_string(),
                    model: None,
                    effort: None,
                    base_branch: Some("main".to_string()),
                    draft: false,
                }),
                ..WorkflowNodeInput::default()
            },
            WorkflowNodeInput::script(
                "on_review",
                Some("On Review"),
                format!(
                    "printf '%s' '{{review_author}}' > '{}'",
                    review_file.display()
                ),
            ),
            WorkflowNodeInput::script(
                "on_conflict",
                Some("On Conflict"),
                format!(
                    "printf '%s' '{{conflict_context}}' > '{}'",
                    conflict_file.display()
                ),
            ),
            WorkflowNodeInput::script(
                "on_action",
                Some("On Action Fail"),
                format!(
                    "printf '%s' '{{workflow}}:{{status}}' > '{}'",
                    action_file.display()
                ),
            ),
            WorkflowNodeInput::script(
                "on_merged",
                Some("On Merged"),
                format!("printf '%s' '{{pr_url}}' > '{}'", merged_file.display()),
            ),
            WorkflowNodeInput::end("end_main", Some("Main End")),
            WorkflowNodeInput::end("end_events", Some("Events End")),
        ],
        edges: vec![
            WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "open_pr"),
            WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Completed, "end_main"),
            WorkflowEdgeInput::new(
                "open_pr",
                WorkflowNodeEvent::CodeReviewAssigned,
                "on_review",
            ),
            WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::PrConflict, "on_conflict"),
            WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::PrActionFailed, "on_action"),
            WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Merged, "on_merged"),
            WorkflowEdgeInput::new("on_review", WorkflowNodeEvent::Completed, "end_events"),
            WorkflowEdgeInput::new("on_conflict", WorkflowNodeEvent::Completed, "end_events"),
            WorkflowEdgeInput::new("on_action", WorkflowNodeEvent::Completed, "end_events"),
            WorkflowEdgeInput::new("on_merged", WorkflowNodeEvent::Completed, "end_events"),
        ],
        loop_groups: Vec::new(),
    };
    let created_wf = create_workflow(
        &conn,
        project.id,
        "PR Graph",
        true,
        "feat/{key}",
        Some("main"),
        &graph,
    )
    .unwrap();
    let wf = get_workflow(&conn, created_wf.id).unwrap().unwrap();
    let task = create_task(
        &conn,
        &NewTask {
            project_id: project.id,
            issue_provider: "github",
            issue_repo: Some("org/repo"),
            issue_key: "#304",
            issue_summary: "Poller graph integration",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "feat/gh-304-pr",
            worktree_path: work.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();

    let conn_mutex = Arc::new(Mutex::new(conn));
    let wf_repo = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn_mutex)));
    let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&wf_repo) as _));

    struct NoopEvents;
    impl WorkflowEventSink for NoopEvents {
        fn emit_step_updated(&self, _e: TaskStepUpdatedEvent) {}
        fn emit_step_log(&self, _e: TaskStepLogEvent) {}
        fn emit_telemetry_updated(&self, _t: klingkrunk_core::domains::telemetry::StepTelemetry) {}
        fn emit_task_pr_updated(&self, _e: TaskPrUpdatedEvent) {}
        fn emit_agent_terminal(&self, _e: TaskAgentTerminalEvent) {}
    }
    struct NoopTerminal;
    impl TerminalSpawner for NoopTerminal {
        fn spawn_pty(
            &self,
            _id: String,
            _cwd: Option<String>,
            _p: &str,
            _a: &[String],
            _e: &[(&str, String)],
            _c: u16,
            _r: u16,
            _tx: Option<std::sync::mpsc::Sender<bool>>,
        ) -> Result<(), String> {
            Ok(())
        }
    }
    struct GraphPrLlm;
    impl LlmCompleter for GraphPrLlm {
        fn generate_commit_summary(
            &self,
            _: Option<&str>,
            _: &str,
            _: &str,
        ) -> Result<String, String> {
            Ok("feat: pr".to_string())
        }
        fn generate_raw_completion(
            &self,
            _: Option<&str>,
            _: &str,
            _: &str,
            _: &str,
        ) -> Result<String, String> {
            Ok(r#"{"title":"feat: PR 304","summary":"Summary"}"#.to_string())
        }
    }
    struct NoopPrRefresh;
    impl PrRefreshTrigger for NoopPrRefresh {
        fn trigger_refresh(&self) {}
    }
    struct GraphPrMcp;
    impl WorkflowMcpBridge for GraphPrMcp {
        fn call_github_tool(&self, _: i64, _: &str, _: Value) -> Result<Value, String> {
            Ok(json!({ "step": "test", "logs": "failed" }))
        }
        fn find_or_create_pull_request(
            &self,
            _: i64,
            _: &str,
            _: &str,
            _: &str,
            _: &str,
            _: &str,
            _: &str,
            _: bool,
        ) -> Result<klingkrunk_core::domains::pull_requests::CreatePrOutcome, String> {
            Ok(klingkrunk_core::domains::pull_requests::CreatePrOutcome {
                url: "https://github.com/org/repo/pull/304".to_string(),
                created: true,
                diff: None,
            })
        }
        fn get_pull_request_metadata(
            &self,
            _: i64,
            _: &str,
            _: &str,
            _: u64,
        ) -> Result<klingkrunk_core::domains::pull_requests::GithubPullRequestMetadata, String>
        {
            Err("unused".into())
        }
        fn update_pull_request_body(
            &self,
            _: i64,
            _: &str,
            _: &str,
            _: u64,
            _: &str,
        ) -> Result<String, String> {
            Err("unused".into())
        }
        fn send_slack_message(&self, _: i64, _: &str, _: &str) -> Result<(String, String), String> {
            Err("unused".into())
        }
        fn update_issue(
            &self,
            _: i64,
            _: &str,
            _: &str,
            _: Option<&str>,
            _: &str,
            _: bool,
        ) -> Result<klingkrunk_core::domains::issues::IssueUpdateOutcome, String> {
            Err("unused".into())
        }
    }
    struct NoopHooks;
    impl ClaudeHooksPreparer for NoopHooks {
        fn prepare_claude_hooks(&self, _: i64, _: &str) -> (u16, Option<PathBuf>) {
            (0, None)
        }
        fn collect_worktree_transcripts(
            &self,
            _: i64,
            _: &str,
            _: &str,
            _: SystemTime,
        ) -> Vec<klingkrunk_core::domains::telemetry::CollectedWorktreeTranscript> {
            Vec::new()
        }
    }

    let runner = WorkflowRunner {
        repo: wf_repo,
        events: Arc::new(NoopEvents),
        log_flusher: Some(Arc::clone(&flusher)),
        terminal: Arc::new(NoopTerminal),
        llm: Arc::new(GraphPrLlm),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(GraphPrMcp),
        hooks: Arc::new(NoopHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    // Execute initial workflow graph (start -> open_pr -> end_main).
    let summary = runner
        .execute_workflow_graph(task.id, work.to_str().unwrap(), &wf.to_graph_input())
        .unwrap();
    assert!(summary.succeeded);
    {
        let g = conn_mutex.lock().unwrap();
        update_task_pr_url(&g, task.id, "https://github.com/org/repo/pull/304").unwrap();
    }

    struct GraphPollerSink {
        runner: WorkflowRunner,
    }
    impl PrNotificationSink for GraphPollerSink {
        fn emit_poll_status(&self, _: &PrPollStatusPayload) {}
        fn emit_pr_updated(&self, _: &PrUpdatedPayload) {}
        fn notify_pr_ready(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
        fn notify_pr_merged(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
        fn trigger_pr_review_sub_workflow(
            &self,
            task_id: i64,
            review: PrReviewStepConfig,
        ) -> Result<bool, String> {
            self.runner.start_pr_review_sub_workflow(task_id, review)
        }
        fn trigger_pr_conflict_sub_workflow(
            &self,
            task_id: i64,
            conflict: PrConflictStepConfig,
        ) -> Result<bool, String> {
            self.runner
                .start_pr_conflict_sub_workflow(task_id, conflict)
        }
        fn trigger_pr_merged_sub_workflow(
            &self,
            task_id: i64,
            merged: PrMergedStepConfig,
        ) -> Result<bool, String> {
            self.runner.start_pr_merged_sub_workflow(task_id, merged)
        }
        fn trigger_pr_action_failure_sub_workflow(
            &self,
            task_id: i64,
            action_failure: PrActionFailureStepConfig,
        ) -> Result<bool, String> {
            self.runner
                .start_pr_action_failure_sub_workflow(task_id, action_failure)
        }
    }

    let merged_flag = Arc::new(std::sync::atomic::AtomicBool::new(false));
    let merged_flag_c = Arc::clone(&merged_flag);
    let server = MockHttpServer::start(move |cap| {
        let is_merged = merged_flag_c.load(std::sync::atomic::Ordering::SeqCst);
        match (cap.method().as_str(), cap.uri().path()) {
            ("GET", "/repos/org/repo/pulls/304") => {
                if is_merged {
                    json_resp(
                        StatusCode::OK,
                        &[],
                        &json!({
                            "state": "closed",
                            "merged": true,
                            "merged_at": "2026-12-01T12:00:00Z",
                            "title": "PR 304",
                            "draft": false,
                            "mergeable": null,
                            "base": { "ref": "main" },
                            "head": { "sha": "sha-304", "ref": "feat/gh-304-pr" },
                            "updated_at": "2026-12-01T12:00:00Z",
                            "requested_reviewers": []
                        }),
                    )
                } else {
                    json_resp(
                        StatusCode::OK,
                        &[],
                        &json!({
                            "state": "open",
                            "merged": false,
                            "title": "PR 304",
                            "draft": false,
                            "mergeable": false,
                            "base": { "ref": "main" },
                            "head": { "sha": "sha-304", "ref": "feat/gh-304-pr" },
                            "updated_at": "2026-12-01T10:00:00Z",
                            "requested_reviewers": []
                        }),
                    )
                }
            }
            ("GET", "/repos/org/repo/pulls/304/reviews") => json_resp(
                StatusCode::OK,
                &[],
                &json!([{
                    "id": 777,
                    "state": "COMMENTED",
                    "body": "Please fix",
                    "submitted_at": "2026-12-01T10:05:00Z",
                    "user": { "login": "reviewer1" }
                }]),
            ),
            ("GET", "/repos/org/repo/pulls/304/reviews/777/comments") => {
                json_resp(StatusCode::OK, &[], &json!([]))
            }
            ("GET", "/repos/org/repo/actions/runs") => json_resp(
                StatusCode::OK,
                &[],
                &json!({
                    "workflow_runs": [{
                        "id": 555,
                        "name": "CI",
                        "path": ".github/workflows/ci.yml",
                        "status": "completed",
                        "conclusion": "failure",
                        "run_attempt": 1
                    }]
                }),
            ),
            _ => json_resp(StatusCode::OK, &[], &json!({ "check_runs": [] })),
        }
    })
    .await;

    let repo = SqlitePrPollerRepo(Arc::clone(&conn_mutex));
    let poller = PrPollerState::new();
    let sink = GraphPollerSink { runner };
    let http = reqwest::Client::builder().no_proxy().build().unwrap();
    let config = GithubApiConfig {
        api_base_url: server.base_url(),
        ..Default::default()
    }
    .with_http_fallback(server.fallback_transport());
    let mut last_polled = None;

    // Poll 1 (open): triggers pr_conflict, code_review_assigned, pr_action_failed edges.
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled,
        Duration::ZERO,
    )
    .await;

    let deadline1 = std::time::Instant::now() + Duration::from_secs(5);
    while std::time::Instant::now() < deadline1 {
        if review_file.exists() && conflict_file.exists() && action_file.exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(std::fs::read_to_string(&review_file).unwrap(), "reviewer1");
    assert!(
        std::fs::read_to_string(&conflict_file)
            .unwrap()
            .contains("Target branch: main")
    );
    assert_eq!(std::fs::read_to_string(&action_file).unwrap(), "CI:failed");

    // Poll 2 (merged): triggers merged edge.
    merged_flag.store(true, std::sync::atomic::Ordering::SeqCst);
    poll_cycle_with_stagger(
        &repo,
        &http,
        &config,
        &poller,
        &sink,
        &mut last_polled,
        Duration::ZERO,
    )
    .await;

    let deadline2 = std::time::Instant::now() + Duration::from_secs(5);
    while std::time::Instant::now() < deadline2 {
        if merged_file.exists() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    assert_eq!(
        std::fs::read_to_string(&merged_file).unwrap(),
        "https://github.com/org/repo/pull/304"
    );

    flusher.shutdown();
    let g = conn_mutex.lock().unwrap();
    let all_steps = list_task_steps(&g, task.id).unwrap();
    for expected_type in [
        STEP_TYPE_PR_REVIEW,
        STEP_TYPE_PR_CONFLICT,
        STEP_TYPE_PR_ACTION_FAILURE,
        STEP_TYPE_PR_MERGED,
    ] {
        assert!(
            all_steps.iter().any(|s| s.step_type == expected_type),
            "expected step_type {expected_type} to be persisted"
        );
    }
    assert_eq!(
        get_task_step(&g, task.id, "review_777_step_1")
            .unwrap()
            .unwrap()
            .status,
        "completed"
    );
}
