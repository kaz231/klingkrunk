use crate::domains::connectors::repository::{ConnectorRecord, upsert_connector};
use rusqlite::Connection;
use std::collections::HashMap;
use std::future::Future;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const DEFAULT_STREAM_READ_TIMEOUT: Duration = Duration::from_secs(5);
pub const DEFAULT_TOKEN_REFRESH_LEEWAY_SECS: i64 = 60;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallbackQuery {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

pub struct OAuthCallbackCopy<'a> {
    pub provider_name: &'a str,
    pub success_heading: &'a str,
    pub success_body: &'a str,
    pub failure_heading: &'a str,
    pub timeout_message: &'a str,
    pub state_mismatch_message: &'a str,
    pub missing_code_message: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RefreshedOAuthToken {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub expires_in: Option<i64>,
    pub scope: Option<String>,
}

#[derive(Debug, Clone, Copy)]
pub enum RefreshCredentialsPolicy {
    /// If `refresh_token` or `client_id` is absent/empty, keep using existing `access_token`.
    SkipIfMissing,
    /// Require a non-empty `refresh_token` (and non-empty `client_id`, with optional fallback).
    RequireRefreshToken {
        missing_refresh_error: &'static str,
        default_client_id: Option<&'static str>,
    },
}

#[derive(Debug, Clone, Default)]
pub struct OAuthRefreshHttpRequest {
    pub url: String,
    pub headers: Vec<(&'static str, String)>,
    pub form: Vec<(String, String)>,
    #[doc(hidden)]
    pub http_fallback: Option<super::client::HttpFallbackTransport>,
}

pub fn now_epoch_secs() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs() as i64
}

pub fn token_needs_refresh(token_expires_at: Option<i64>, leeway_secs: i64) -> bool {
    token_expires_at
        .map(|exp| now_epoch_secs().saturating_add(leeway_secs) >= exp)
        .unwrap_or(false)
}

pub fn bind_loopback_listener(port: u16) -> Result<(TcpListener, u16), String> {
    let listener = TcpListener::bind(("127.0.0.1", port))
        .map_err(|e| format!("Failed to bind local OAuth callback port {port}: {e}"))?;
    let bound_port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read local OAuth callback port: {e}"))?
        .port();
    Ok((listener, bound_port))
}

pub fn build_authorize_url(base_url: &str, params: &[(&str, &str)]) -> Result<String, String> {
    let mut url =
        url::Url::parse(base_url).map_err(|e| format!("Invalid authorization URL: {e}"))?;
    {
        let mut pairs = url.query_pairs_mut();
        for (k, v) in params {
            pairs.append_pair(k, v);
        }
    }
    Ok(url.into())
}

fn parse_target_url(target: &str) -> Result<url::Url, String> {
    let trimmed = target.trim();
    if trimmed.starts_with('/') {
        url::Url::parse(&format!("http://127.0.0.1{trimmed}"))
            .map_err(|e| format!("Invalid OAuth callback URL: {e}"))
    } else if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        url::Url::parse(trimmed).map_err(|e| format!("Invalid OAuth callback URL: {e}"))
    } else {
        Err(format!("Invalid OAuth callback target: {trimmed}"))
    }
}

#[allow(dead_code)]
pub fn parse_query_map(target: &str) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let Ok(parsed) = parse_target_url(target) else {
        return map;
    };
    for (k, v) in parsed.query_pairs() {
        map.insert(k.into_owned(), v.into_owned());
    }
    map
}

pub fn parse_callback_target(target: &str) -> Result<Option<CallbackQuery>, String> {
    let parsed = parse_target_url(target)?;
    if parsed.path() != "/callback" {
        return Ok(None);
    }

    let mut code: Option<String> = None;
    let mut state: Option<String> = None;
    let mut error: Option<String> = None;
    let mut error_description: Option<String> = None;

    for (k, v) in parsed.query_pairs() {
        match k.as_ref() {
            "code" => code = Some(v.into_owned()),
            "state" => state = Some(v.into_owned()),
            "error" => error = Some(v.into_owned()),
            "error_description" => error_description = Some(v.into_owned()),
            _ => {}
        }
    }

    Ok(Some(CallbackQuery {
        code,
        state,
        error,
        error_description,
    }))
}

fn escape_html(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

pub trait CallbackStream: Read + Write {
    fn configure_for_callback(&self, read_timeout: Duration);
}

impl CallbackStream for TcpStream {
    fn configure_for_callback(&self, read_timeout: Duration) {
        let _ = self.set_nonblocking(false);
        let _ = self.set_read_timeout(Some(read_timeout));
    }
}

#[cfg(unix)]
impl CallbackStream for std::os::unix::net::UnixStream {
    fn configure_for_callback(&self, read_timeout: Duration) {
        let _ = self.set_nonblocking(false);
        let _ = self.set_read_timeout(Some(read_timeout));
    }
}

fn write_http_response<S: Write>(
    stream: &mut S,
    status_line: &str,
    content_type: &str,
    body: &str,
) {
    let resp = format!(
        "{status_line}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        body.len(),
        body
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

fn render_html_page(heading: &str, message: &str) -> String {
    format!(
        "<!doctype html><html><body style=\"font-family:system-ui;background:#0f172a;color:#f8fafc;padding:40px;\"><h2>{}</h2><p>{}</p></body></html>",
        escape_html(heading),
        escape_html(message)
    )
}

pub fn wait_for_oauth_callback(
    listener: TcpListener,
    expected_state: &str,
    timeout: Duration,
    copy: &OAuthCallbackCopy<'_>,
) -> Result<String, String> {
    wait_for_oauth_callback_with_read_timeout(
        listener,
        expected_state,
        timeout,
        DEFAULT_STREAM_READ_TIMEOUT,
        copy,
    )
}

pub fn wait_for_oauth_callback_with_read_timeout(
    listener: TcpListener,
    expected_state: &str,
    timeout: Duration,
    stream_read_timeout: Duration,
    copy: &OAuthCallbackCopy<'_>,
) -> Result<String, String> {
    listener
        .set_nonblocking(true)
        .map_err(|e| format!("Failed to configure OAuth callback listener: {e}"))?;

    wait_for_oauth_callback_loop(
        || listener.accept().map(|(s, _)| s),
        expected_state,
        timeout,
        stream_read_timeout,
        copy,
    )
}

pub fn wait_for_oauth_callback_with_accept<S, A>(
    accept_next: A,
    expected_state: &str,
    timeout: Duration,
    stream_read_timeout: Duration,
    copy: &OAuthCallbackCopy<'_>,
) -> Result<String, String>
where
    S: CallbackStream,
    A: FnMut() -> std::io::Result<S>,
{
    wait_for_oauth_callback_loop(
        accept_next,
        expected_state,
        timeout,
        stream_read_timeout,
        copy,
    )
}

fn wait_for_oauth_callback_loop<S, A>(
    mut accept_next: A,
    expected_state: &str,
    timeout: Duration,
    stream_read_timeout: Duration,
    copy: &OAuthCallbackCopy<'_>,
) -> Result<String, String>
where
    S: CallbackStream,
    A: FnMut() -> std::io::Result<S>,
{
    let deadline = Instant::now() + timeout;
    loop {
        if Instant::now() >= deadline {
            return Err(copy.timeout_message.to_string());
        }

        match accept_next() {
            Ok(mut stream) => {
                stream.configure_for_callback(stream_read_timeout);

                let mut request_line = String::new();
                {
                    let mut reader = BufReader::new(&mut stream);
                    if reader.read_line(&mut request_line).is_err()
                        || request_line.trim().is_empty()
                    {
                        continue;
                    }
                }

                let target = request_line.split_whitespace().nth(1).unwrap_or("/");
                let parsed = match parse_callback_target(target) {
                    Ok(Some(cb)) => cb,
                    Ok(None) | Err(_) => {
                        write_http_response(
                            &mut stream,
                            "HTTP/1.1 404 Not Found",
                            "text/plain; charset=utf-8",
                            "Not Found",
                        );
                        continue;
                    }
                };

                if parsed.state.as_deref() != Some(expected_state) {
                    let body = render_html_page(
                        "Invalid OAuth State",
                        "State mismatch. Please retry from KlingKrunk.",
                    );
                    write_http_response(
                        &mut stream,
                        "HTTP/1.1 400 Bad Request",
                        "text/html; charset=utf-8",
                        &body,
                    );
                    continue;
                }

                if let Some(err) = parsed.error {
                    let msg = parsed.error_description.unwrap_or(err);
                    let body = render_html_page(
                        copy.failure_heading,
                        &format!("{msg} You can close this tab and return to KlingKrunk."),
                    );
                    write_http_response(
                        &mut stream,
                        "HTTP/1.1 400 Bad Request",
                        "text/html; charset=utf-8",
                        &body,
                    );
                    return Err(format!("{} OAuth denied: {msg}", copy.provider_name));
                }

                let Some(auth_code) = parsed
                    .code
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
                else {
                    let body = render_html_page(copy.failure_heading, copy.missing_code_message);
                    write_http_response(
                        &mut stream,
                        "HTTP/1.1 400 Bad Request",
                        "text/html; charset=utf-8",
                        &body,
                    );
                    return Err(copy.missing_code_message.to_string());
                };

                let body = render_html_page(copy.success_heading, copy.success_body);
                write_http_response(
                    &mut stream,
                    "HTTP/1.1 200 OK",
                    "text/html; charset=utf-8",
                    &body,
                );
                return Ok(auth_code);
            }
            Err(ref e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                let now = Instant::now();
                if now >= deadline {
                    return Err(copy.timeout_message.to_string());
                }
                let sleep_for =
                    Duration::from_millis(50).min(deadline.saturating_duration_since(now));
                if !sleep_for.is_zero() {
                    std::thread::sleep(sleep_for);
                }
            }
            Err(e) => return Err(format!("OAuth callback listener error: {e}")),
        }
    }
}

pub fn apply_refreshed_token(record: &mut ConnectorRecord, refreshed: RefreshedOAuthToken) {
    record.access_token = Some(refreshed.access_token);
    if let Some(rt) = refreshed.refresh_token.filter(|s| !s.trim().is_empty()) {
        record.refresh_token = Some(rt);
    }
    record.token_expires_at = refreshed
        .expires_in
        .map(|secs| now_epoch_secs().saturating_add(secs));
    if let Some(scope) = refreshed.scope.filter(|s| !s.trim().is_empty()) {
        record.scope = Some(scope);
    }
    record.status = "connected".to_string();
    record.last_error = None;
}

pub fn persist_connector_record(
    conn_mutex: &Mutex<Connection>,
    record: &ConnectorRecord,
) -> Result<(), String> {
    let conn =
        crate::diagnostics::lock_db_mutex(conn_mutex, "oauth_callback::persist_connector_record")?;
    upsert_connector(&conn, record).map_err(|e| e.to_string())
}

pub async fn refresh_connector_token_if_needed<Prepare, PrepareFut, Parse>(
    http: &reqwest::Client,
    conn_mutex: &Mutex<Connection>,
    mut record: ConnectorRecord,
    policy: RefreshCredentialsPolicy,
    mark_error_on_failure: bool,
    prepare_request: Prepare,
    parse_response: Parse,
) -> Result<ConnectorRecord, String>
where
    Prepare: FnOnce(&reqwest::Client, &ConnectorRecord, &str, &str) -> PrepareFut,
    PrepareFut: Future<Output = Result<OAuthRefreshHttpRequest, String>>,
    Parse: FnOnce(reqwest::StatusCode, &str) -> Result<RefreshedOAuthToken, String>,
{
    if !token_needs_refresh(record.token_expires_at, DEFAULT_TOKEN_REFRESH_LEEWAY_SECS) {
        return Ok(record);
    }

    let (refresh_token, client_id) = match policy {
        RefreshCredentialsPolicy::SkipIfMissing => {
            let Some(rt) = record
                .refresh_token
                .clone()
                .filter(|s| !s.trim().is_empty())
            else {
                return Ok(record);
            };
            let Some(cid) = record.client_id.clone().filter(|s| !s.trim().is_empty()) else {
                return Ok(record);
            };
            (rt, cid)
        }
        RefreshCredentialsPolicy::RequireRefreshToken {
            missing_refresh_error,
            default_client_id,
        } => {
            let rt = record
                .refresh_token
                .clone()
                .filter(|s| !s.trim().is_empty())
                .ok_or_else(|| missing_refresh_error.to_string())?;
            let cid = record
                .client_id
                .clone()
                .filter(|s| !s.trim().is_empty())
                .or_else(|| default_client_id.map(str::to_string))
                .ok_or_else(|| "OAuth client_id is missing for token refresh.".to_string())?;
            (rt, cid)
        }
    };

    let req_spec = prepare_request(http, &record, &refresh_token, &client_id).await?;
    let mut req = http.post(&req_spec.url);
    for (name, val) in &req_spec.headers {
        req = req.header(*name, val.as_str());
    }

    let provider_label = record.provider.clone();
    let resp = super::client::send_reqwest(
        http,
        req.form(&req_spec.form),
        req_spec.http_fallback.as_ref(),
    )
    .await
    .map_err(|e| format!("Failed refreshing {provider_label} token: {e}"))?;

    let status = resp.status;
    let body = resp.text();

    match parse_response(status, &body) {
        Ok(refreshed) => {
            apply_refreshed_token(&mut record, refreshed);
            persist_connector_record(conn_mutex, &record)?;
            Ok(record)
        }
        Err(err_msg) => {
            if mark_error_on_failure {
                record.status = "error".to_string();
                record.last_error = Some(err_msg.clone());
                let _ = persist_connector_record(conn_mutex, &record);
            }
            Err(err_msg)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_copy() -> OAuthCallbackCopy<'static> {
        OAuthCallbackCopy {
            provider_name: "TestProvider",
            success_heading: "Connected",
            success_body: "Authorization complete.",
            failure_heading: "Connection Failed",
            timeout_message: "Timed out waiting for OAuth callback",
            state_mismatch_message: "OAuth state mismatch",
            missing_code_message: "Missing authorization code",
        }
    }

    #[test]
    fn test_build_authorize_url_encodes_params_and_rejects_invalid_base() {
        let built = build_authorize_url(
            "https://example.com/oauth/authorize",
            &[
                ("client_id", "cid 1+2"),
                ("redirect_uri", "http://127.0.0.1:48921/callback"),
                ("state", "a&b=c 🚀"),
            ],
        )
        .unwrap();

        let parsed = url::Url::parse(&built).unwrap();
        assert_eq!(parsed.scheme(), "https");
        assert_eq!(parsed.host_str(), Some("example.com"));
        assert_eq!(parsed.path(), "/oauth/authorize");
        let query: HashMap<String, String> = parsed
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        assert_eq!(query.get("client_id").map(String::as_str), Some("cid 1+2"));
        assert_eq!(
            query.get("redirect_uri").map(String::as_str),
            Some("http://127.0.0.1:48921/callback")
        );
        assert_eq!(query.get("state").map(String::as_str), Some("a&b=c 🚀"));

        let err = build_authorize_url("://not-a-url", &[("a", "b")]).unwrap_err();
        assert!(err.contains("Invalid authorization URL"));
    }

    #[test]
    fn test_parse_callback_target_via_url_crate_paths_and_edge_cases() {
        assert_eq!(parse_callback_target("/favicon.ico").unwrap(), None);
        assert_eq!(
            parse_callback_target("/callback-evil?code=123").unwrap(),
            None
        );
        assert!(parse_callback_target("code=123").is_err());

        let empty = parse_callback_target("/callback").unwrap().unwrap();
        assert_eq!(
            empty,
            CallbackQuery {
                code: None,
                state: None,
                error: None,
                error_description: None,
            }
        );

        let cb = parse_callback_target(
            "/callback?code=abc%3D%3D&state=s%201&error=access_denied&error_description=a%26b+c+%F0%9F%9A%80",
        )
        .unwrap()
        .unwrap();
        assert_eq!(cb.code.as_deref(), Some("abc=="));
        assert_eq!(cb.state.as_deref(), Some("s 1"));
        assert_eq!(cb.error.as_deref(), Some("access_denied"));
        assert_eq!(cb.error_description.as_deref(), Some("a&b c 🚀"));

        assert!(parse_query_map("/callback").is_empty());
        assert!(parse_query_map("code=123").is_empty());
        let qmap = parse_query_map(
            "/callback?code=abc%3D%3D&state=s1&&flag&empty=&k%201=a%26b+c&dup=1&dup=2",
        );
        assert_eq!(qmap.get("code").map(String::as_str), Some("abc=="));
        assert_eq!(qmap.get("state").map(String::as_str), Some("s1"));
        assert_eq!(qmap.get("flag").map(String::as_str), Some(""));
        assert_eq!(qmap.get("empty").map(String::as_str), Some(""));
        assert_eq!(qmap.get("k 1").map(String::as_str), Some("a&b c"));
        assert_eq!(qmap.get("dup").map(String::as_str), Some("2"));
        assert_eq!(qmap.len(), 6);
    }

    #[cfg(unix)]
    #[test]
    fn test_wait_for_oauth_callback_loopback_success_and_ignores_404() {
        use std::os::unix::net::UnixStream;

        let (listener, port) = bind_loopback_listener(0).unwrap();
        assert!(port > 0);
        drop(listener);

        let (mut c1, s1) = UnixStream::pair().unwrap();
        c1.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();
        let (mut c2, s2) = UnixStream::pair().unwrap();
        c2.write_all(b"GET /callback?code=abc123&state=xyz HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n")
            .unwrap();

        let mut queue = std::collections::VecDeque::from([s1, s2]);
        let code = wait_for_oauth_callback_loop(
            || {
                queue
                    .pop_front()
                    .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::WouldBlock))
            },
            "xyz",
            Duration::from_secs(2),
            DEFAULT_STREAM_READ_TIMEOUT,
            &sample_copy(),
        )
        .unwrap();
        assert_eq!(code, "abc123");

        let mut r1 = String::new();
        c1.read_to_string(&mut r1).unwrap();
        let mut r2 = String::new();
        c2.read_to_string(&mut r2).unwrap();
        assert!(r1.starts_with("HTTP/1.1 404 Not Found"));
        assert!(r2.starts_with("HTTP/1.1 200 OK"));
        assert!(r2.contains("Connected"));
    }

    #[cfg(unix)]
    #[test]
    fn test_wait_for_oauth_callback_state_mismatch_error_and_missing_code() {
        use std::os::unix::net::UnixStream;

        // 1. State mismatch sends 400 and continues listening until valid callback arrives
        let (mut c1_bad, s1_bad) = UnixStream::pair().unwrap();
        c1_bad
            .write_all(b"GET /callback?code=evil&state=wrong HTTP/1.1\r\n\r\n")
            .unwrap();
        let (mut c1_good, s1_good) = UnixStream::pair().unwrap();
        c1_good
            .write_all(b"GET /callback?code=good&state=expected HTTP/1.1\r\n\r\n")
            .unwrap();
        let mut q1 = std::collections::VecDeque::from([s1_bad, s1_good]);
        let code1 = wait_for_oauth_callback_loop(
            || {
                q1.pop_front()
                    .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::WouldBlock))
            },
            "expected",
            Duration::from_secs(2),
            DEFAULT_STREAM_READ_TIMEOUT,
            &sample_copy(),
        )
        .unwrap();
        assert_eq!(code1, "good");
        let mut r1_bad = String::new();
        c1_bad.read_to_string(&mut r1_bad).unwrap();
        assert!(r1_bad.starts_with("HTTP/1.1 400 Bad Request"));
        let mut r1_good = String::new();
        c1_good.read_to_string(&mut r1_good).unwrap();
        assert!(r1_good.starts_with("HTTP/1.1 200 OK"));

        // 1b. State mismatch with no subsequent valid callback eventually times out
        let (mut c1_only_bad, s1_only_bad) = UnixStream::pair().unwrap();
        c1_only_bad
            .write_all(b"GET /callback?code=evil&state=wrong HTTP/1.1\r\n\r\n")
            .unwrap();
        let mut q1_timeout = std::collections::VecDeque::from([s1_only_bad]);
        let err1_timeout = wait_for_oauth_callback_loop(
            || {
                q1_timeout
                    .pop_front()
                    .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::WouldBlock))
            },
            "expected",
            Duration::from_millis(60),
            DEFAULT_STREAM_READ_TIMEOUT,
            &sample_copy(),
        )
        .unwrap_err();
        assert_eq!(err1_timeout, "Timed out waiting for OAuth callback");
        let mut r1_only_bad = String::new();
        c1_only_bad.read_to_string(&mut r1_only_bad).unwrap();
        assert!(r1_only_bad.starts_with("HTTP/1.1 400 Bad Request"));

        // 1c. Error callbacks with wrong or missing state respond 400 and keep listening until valid callback arrives
        let (mut c1_err_wrong_state, s1_err_wrong_state) = UnixStream::pair().unwrap();
        c1_err_wrong_state
            .write_all(b"GET /callback?error=access_denied&state=wrong HTTP/1.1\r\n\r\n")
            .unwrap();
        let (mut c1_err_no_state, s1_err_no_state) = UnixStream::pair().unwrap();
        c1_err_no_state
            .write_all(b"GET /callback?error=access_denied HTTP/1.1\r\n\r\n")
            .unwrap();
        let (mut c1_err_recovered, s1_err_recovered) = UnixStream::pair().unwrap();
        c1_err_recovered
            .write_all(b"GET /callback?code=good&state=expected HTTP/1.1\r\n\r\n")
            .unwrap();
        let mut q1_err = std::collections::VecDeque::from([
            s1_err_wrong_state,
            s1_err_no_state,
            s1_err_recovered,
        ]);
        let code_after_forged_errors = wait_for_oauth_callback_loop(
            || {
                q1_err
                    .pop_front()
                    .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::WouldBlock))
            },
            "expected",
            Duration::from_secs(2),
            DEFAULT_STREAM_READ_TIMEOUT,
            &sample_copy(),
        )
        .unwrap();
        assert_eq!(code_after_forged_errors, "good");
        let mut r1_err_wrong_state = String::new();
        c1_err_wrong_state
            .read_to_string(&mut r1_err_wrong_state)
            .unwrap();
        assert!(r1_err_wrong_state.starts_with("HTTP/1.1 400 Bad Request"));
        let mut r1_err_no_state = String::new();
        c1_err_no_state
            .read_to_string(&mut r1_err_no_state)
            .unwrap();
        assert!(r1_err_no_state.starts_with("HTTP/1.1 400 Bad Request"));
        let mut r1_err_recovered = String::new();
        c1_err_recovered
            .read_to_string(&mut r1_err_recovered)
            .unwrap();
        assert!(r1_err_recovered.starts_with("HTTP/1.1 200 OK"));

        // 2. Legitimate OAuth error (matching state) with HTML characters escaped in HTTP body
        let (mut c2, s2) = UnixStream::pair().unwrap();
        c2.write_all(
            b"GET /callback?error=access_denied&error_description=%3Cscript%3Ebad%3C%2Fscript%3E&state=expected HTTP/1.1\r\n\r\n",
        )
        .unwrap();
        let mut q2 = std::collections::VecDeque::from([s2]);
        let err2 = wait_for_oauth_callback_loop(
            || {
                q2.pop_front()
                    .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::WouldBlock))
            },
            "expected",
            Duration::from_secs(2),
            DEFAULT_STREAM_READ_TIMEOUT,
            &sample_copy(),
        )
        .unwrap_err();
        assert!(err2.contains("TestProvider OAuth denied: <script>bad</script>"));
        let mut r2 = String::new();
        c2.read_to_string(&mut r2).unwrap();
        assert!(r2.starts_with("HTTP/1.1 400 Bad Request"));
        assert!(!r2.contains("<script>"));
        assert!(r2.contains("&lt;script&gt;bad&lt;/script&gt;"));

        // 3. Missing/blank code
        let (mut c3, s3) = UnixStream::pair().unwrap();
        c3.write_all(b"GET /callback?code=%20%20&state=expected HTTP/1.1\r\n\r\n")
            .unwrap();
        let mut q3 = std::collections::VecDeque::from([s3]);
        let err3 = wait_for_oauth_callback_loop(
            || {
                q3.pop_front()
                    .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::WouldBlock))
            },
            "expected",
            Duration::from_secs(2),
            DEFAULT_STREAM_READ_TIMEOUT,
            &sample_copy(),
        )
        .unwrap_err();
        assert_eq!(err3, "Missing authorization code");
        let mut r3 = String::new();
        c3.read_to_string(&mut r3).unwrap();
        assert!(r3.starts_with("HTTP/1.1 400 Bad Request"));
    }

    #[cfg(unix)]
    #[test]
    fn test_wait_for_oauth_callback_read_timeout_drops_stalled_client_and_overall_timeout() {
        use std::os::unix::net::UnixStream;

        // Stalled client drops on read_timeout and subsequent valid request succeeds
        let (mut stalled_client, stalled_server) = UnixStream::pair().unwrap();
        stalled_client.write_all(b"GET /callback").unwrap();

        let (mut valid_client, valid_server) = UnixStream::pair().unwrap();
        valid_client
            .write_all(b"GET /callback?code=recovered&state=ok HTTP/1.1\r\n\r\n")
            .unwrap();

        let mut queue = std::collections::VecDeque::from([stalled_server, valid_server]);
        let code = wait_for_oauth_callback_loop(
            || {
                queue
                    .pop_front()
                    .ok_or_else(|| std::io::Error::from(std::io::ErrorKind::WouldBlock))
            },
            "ok",
            Duration::from_secs(2),
            Duration::from_millis(50),
            &sample_copy(),
        )
        .unwrap();
        assert_eq!(code, "recovered");

        let mut resp = String::new();
        valid_client.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        drop(stalled_client);

        // Overall timeout test via real bind_loopback_listener(0)
        let (timeout_listener, _port) = bind_loopback_listener(0).unwrap();
        let timeout_err = wait_for_oauth_callback_with_read_timeout(
            timeout_listener,
            "ok",
            Duration::from_millis(80),
            Duration::from_millis(30),
            &sample_copy(),
        )
        .unwrap_err();
        assert_eq!(timeout_err, "Timed out waiting for OAuth callback");
    }

    #[test]
    fn test_token_needs_refresh_and_apply_refreshed_token() {
        assert!(!token_needs_refresh(None, 60));
        let now = now_epoch_secs();
        assert!(token_needs_refresh(Some(now - 10), 60));
        assert!(token_needs_refresh(Some(now + 30), 60));
        assert!(!token_needs_refresh(Some(now + 300), 60));

        let mut rec = ConnectorRecord {
            id: "test:1".to_string(),
            provider: "github".to_string(),
            endpoint: "https://example.com".to_string(),
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("old-tok".to_string()),
            refresh_token: Some("old-rt".to_string()),
            token_expires_at: Some(100),
            scope: Some("repo".to_string()),
            account_name: None,
            account_email: None,
            account_id: None,
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            status: "error".to_string(),
            last_error: Some("expired".to_string()),
            updated_at: String::new(),
            created_at: String::new(),
        };

        apply_refreshed_token(
            &mut rec,
            RefreshedOAuthToken {
                access_token: "new-tok".to_string(),
                refresh_token: None,
                expires_in: Some(3600),
                scope: None,
            },
        );
        assert_eq!(rec.access_token.as_deref(), Some("new-tok"));
        assert_eq!(rec.refresh_token.as_deref(), Some("old-rt"));
        assert_eq!(rec.scope.as_deref(), Some("repo"));
        assert_eq!(rec.status, "connected");
        assert_eq!(rec.last_error, None);
        assert!(rec.token_expires_at.unwrap() > now + 3500);
    }
}
