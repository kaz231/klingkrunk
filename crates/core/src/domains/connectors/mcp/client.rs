use reqwest::header::{ACCEPT, AUTHORIZATION, CONTENT_TYPE, HeaderName};
use serde_json::{Value, json};
use std::collections::HashSet;

pub const MCP_PROTOCOL_VERSION: &str = "2025-03-26";
pub const MAX_MCP_RESPONSE_BYTES: usize = 32 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct HttpResponseData {
    pub status: reqwest::StatusCode,
    pub headers: reqwest::header::HeaderMap,
    pub body: Vec<u8>,
}

impl HttpResponseData {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    pub fn json<T: serde::de::DeserializeOwned>(&self) -> Result<T, serde_json::Error> {
        serde_json::from_slice(&self.body)
    }
}

pub type HttpFallbackFn = std::sync::Arc<
    dyn Fn(
            reqwest::Request,
        ) -> std::pin::Pin<
            Box<dyn std::future::Future<Output = Result<HttpResponseData, String>> + Send>,
        > + Send
        + Sync,
>;

#[derive(Clone)]
pub struct HttpFallbackTransport(pub HttpFallbackFn);

impl std::fmt::Debug for HttpFallbackTransport {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_tuple("HttpFallbackTransport")
            .field(&"<fn>")
            .finish()
    }
}

impl PartialEq for HttpFallbackTransport {
    fn eq(&self, other: &Self) -> bool {
        std::sync::Arc::ptr_eq(&self.0, &other.0)
    }
}

impl Eq for HttpFallbackTransport {}

pub fn is_permission_denied_reqwest_error(err: &reqwest::Error) -> bool {
    let mut cur: Option<&(dyn std::error::Error + 'static)> = Some(err);
    while let Some(e) = cur {
        if let Some(io_err) = e.downcast_ref::<std::io::Error>()
            && io_err.kind() == std::io::ErrorKind::PermissionDenied
        {
            return true;
        }
        cur = e.source();
    }
    false
}

pub async fn send_built_reqwest(
    http: &reqwest::Client,
    req: reqwest::Request,
    fallback: Option<&HttpFallbackTransport>,
) -> Result<HttpResponseData, String> {
    let backup = if fallback.is_some() {
        req.try_clone()
    } else {
        None
    };
    if cfg!(test)
        && let Some(hook) = fallback
        && let Some(backup_req) = backup
    {
        return (hook.0)(backup_req).await;
    }
    match http.execute(req).await {
        Ok(resp) => {
            let status = resp.status();
            let headers = resp.headers().clone();
            if let Some(len) = resp.content_length()
                && len > MAX_MCP_RESPONSE_BYTES as u64
            {
                return Err(format!(
                    "HTTP response exceeded maximum size ({len} > {MAX_MCP_RESPONSE_BYTES} bytes)"
                ));
            }
            let body = resp.bytes().await.map_err(|e| e.to_string())?.to_vec();
            if body.len() > MAX_MCP_RESPONSE_BYTES {
                return Err(format!(
                    "HTTP response exceeded maximum size ({} > {MAX_MCP_RESPONSE_BYTES} bytes)",
                    body.len()
                ));
            }
            Ok(HttpResponseData {
                status,
                headers,
                body,
            })
        }
        Err(err) => {
            if is_permission_denied_reqwest_error(&err)
                && let Some(hook) = fallback
            {
                let backup_req = backup.ok_or_else(|| {
                    format!(
                        "Permission denied ({err}) and request could not be cloned for fallback"
                    )
                })?;
                return (hook.0)(backup_req).await;
            }
            Err(err.to_string())
        }
    }
}

pub async fn send_reqwest(
    http: &reqwest::Client,
    req_builder: reqwest::RequestBuilder,
    fallback: Option<&HttpFallbackTransport>,
) -> Result<HttpResponseData, String> {
    let req = req_builder.build().map_err(|e| e.to_string())?;
    send_built_reqwest(http, req, fallback).await
}

#[derive(Debug, Clone)]
pub struct HttpRequestLogSnapshot {
    pub method: String,
    pub redacted_url: String,
    pub secrets: Vec<String>,
    pub request_meta: Value,
}

impl HttpRequestLogSnapshot {
    /// Captures redacted HTTP request metadata and extracts any Authorization token for response redaction.
    pub fn from_request(req: &reqwest::Request) -> Self {
        let method = req.method().as_str().to_string();
        let mut secrets = Vec::new();
        if let Some(auth_val) = req
            .headers()
            .get(AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
        {
            let trimmed = auth_val.trim();
            if !trimmed.is_empty() {
                if let Some(token) = trimmed
                    .split_once(' ')
                    .map(|(_, tok)| tok.trim())
                    .filter(|tok| !tok.is_empty())
                {
                    secrets.push(token.to_string());
                } else {
                    secrets.push(trimmed.to_string());
                }
            }
        }
        let secret_refs: Vec<&str> = secrets.iter().map(String::as_str).collect();
        let redacted_url =
            crate::logging::redact_text_with_secrets(req.url().as_str(), &secret_refs);

        let mut header_map = serde_json::Map::new();
        for (name, val) in req.headers() {
            let key = name.as_str().to_string();
            let raw_val = val.to_str().unwrap_or("<non-utf8>");
            header_map.insert(key, Value::String(raw_val.to_string()));
        }
        let redacted_headers =
            crate::logging::redact_json_with_secrets(Value::Object(header_map), &secret_refs);

        let body_meta = req
            .body()
            .and_then(|b| b.as_bytes())
            .filter(|b| !b.is_empty())
            .map(|bytes| {
                let bounded = crate::logging::redact_and_truncate_bytes(bytes, &secret_refs);
                json!({
                    "body_bytes": bounded.body_bytes,
                    "truncated": bounded.truncated,
                    "body_preview": bounded.preview,
                })
            });

        let request_meta = json!({
            "method": method,
            "url": redacted_url,
            "headers": redacted_headers,
            "body": body_meta,
        });

        Self {
            method,
            redacted_url,
            secrets,
            request_meta,
        }
    }
}

/// Logs an HTTP request/response exchange at debug level with redacted credentials and 4,096-char response bounds.
pub fn log_http_exchange(
    log_target: &str,
    label: &str,
    snapshot: &HttpRequestLogSnapshot,
    duration_ms: u64,
    result: &Result<HttpResponseData, String>,
) {
    let secret_refs: Vec<&str> = snapshot.secrets.iter().map(String::as_str).collect();
    match result {
        Ok(resp) => {
            let bounded = crate::logging::redact_and_truncate_bytes(&resp.body, &secret_refs);
            crate::logging::debug(
                log_target,
                &format!("{label} request completed"),
                json!({
                    "method": snapshot.method,
                    "url": snapshot.redacted_url,
                    "status": resp.status.as_u16(),
                    "duration_ms": duration_ms,
                    "request": snapshot.request_meta,
                    "response": {
                        "status": resp.status.as_u16(),
                        "body_bytes": bounded.body_bytes,
                        "truncated": bounded.truncated,
                        "body_preview": bounded.preview,
                    },
                }),
            );
        }
        Err(err) => {
            let bounded_err = crate::logging::redact_and_truncate_text(err, &secret_refs);
            crate::logging::debug(
                log_target,
                &format!("{label} request failed"),
                json!({
                    "method": snapshot.method,
                    "url": snapshot.redacted_url,
                    "status": Value::Null,
                    "duration_ms": duration_ms,
                    "request": snapshot.request_meta,
                    "response": { "status": Value::Null },
                    "origin_error": bounded_err.preview,
                    "truncated": bounded_err.truncated,
                }),
            );
        }
    }
}

/// Builds, executes, and logs an HTTP request at debug level with redaction and bounded payloads.
pub async fn send_logged_reqwest(
    http: &reqwest::Client,
    req_builder: reqwest::RequestBuilder,
    fallback: Option<&HttpFallbackTransport>,
    log_target: &str,
    label: &str,
) -> Result<HttpResponseData, String> {
    let req = match req_builder.build() {
        Ok(req) => req,
        Err(e) => {
            let err = e.to_string();
            crate::logging::debug(
                log_target,
                &format!("{label} request build failed"),
                json!({
                    "origin_error": crate::logging::redact_string(&err),
                }),
            );
            return Err(err);
        }
    };
    let snapshot = HttpRequestLogSnapshot::from_request(&req);
    let started_at = std::time::Instant::now();
    let result = send_built_reqwest(http, req, fallback).await;
    let duration_ms = started_at.elapsed().as_millis() as u64;
    log_http_exchange(log_target, label, &snapshot, duration_ms, &result);
    result
}

#[derive(Debug, Clone)]
pub struct McpClientConfig {
    pub endpoint: String,
    pub label: String,
    pub log_target: Option<String>,
    pub protocol_version: Option<String>,
    pub extra_headers: Vec<(HeaderName, String)>,
    pub initialized_params: Option<Value>,
    pub ignore_initialized_notify_error: bool,
    #[doc(hidden)]
    pub http_fallback: Option<HttpFallbackTransport>,
}

impl McpClientConfig {
    pub fn new(endpoint: impl Into<String>, label: impl Into<String>) -> Self {
        Self {
            endpoint: endpoint.into(),
            label: label.into(),
            log_target: None,
            protocol_version: Some(MCP_PROTOCOL_VERSION.to_string()),
            extra_headers: Vec::new(),
            initialized_params: Some(json!({})),
            ignore_initialized_notify_error: false,
            http_fallback: None,
        }
    }

    pub fn with_log_target(mut self, target: impl Into<String>) -> Self {
        self.log_target = Some(target.into());
        self
    }

    pub fn with_header(mut self, name: HeaderName, value: impl Into<String>) -> Self {
        self.extra_headers.push((name, value.into()));
        self
    }

    pub fn with_protocol_version(mut self, version: Option<String>) -> Self {
        self.protocol_version = version;
        self
    }

    pub fn with_initialized_params(mut self, params: Option<Value>) -> Self {
        self.initialized_params = params;
        self
    }

    pub fn with_ignore_initialized_notify_error(mut self, ignore: bool) -> Self {
        self.ignore_initialized_notify_error = ignore;
        self
    }

    pub fn with_http_fallback(mut self, fallback: Option<HttpFallbackTransport>) -> Self {
        self.http_fallback = fallback;
        self
    }
}

struct McpHttpResponse {
    status: reqwest::StatusCode,
    session_id: Option<String>,
    content_type: String,
    body: String,
}

#[cfg(test)]
type LocalHttpSender =
    std::sync::Arc<dyn Fn(reqwest::Request) -> Result<McpHttpResponse, String> + Send + Sync>;

pub struct McpClient {
    config: McpClientConfig,
    http: reqwest::Client,
    access_token: String,
    session_id: Option<String>,
    next_id: u64,
    #[cfg(test)]
    local_sender: Option<LocalHttpSender>,
}

impl McpClient {
    pub async fn connect(
        config: McpClientConfig,
        http: reqwest::Client,
        access_token: String,
    ) -> Result<Self, String> {
        let client = Self {
            config,
            http,
            access_token,
            session_id: None,
            next_id: 1,
            #[cfg(test)]
            local_sender: None,
        };
        client.finish_connect().await
    }

    #[cfg(test)]
    async fn connect_with_local_sender(
        config: McpClientConfig,
        http: reqwest::Client,
        access_token: String,
        local_sender: LocalHttpSender,
    ) -> Result<Self, String> {
        let client = Self {
            config,
            http,
            access_token,
            session_id: None,
            next_id: 1,
            local_sender: Some(local_sender),
        };
        client.finish_connect().await
    }

    async fn finish_connect(mut self) -> Result<Self, String> {
        self.request(
            "initialize",
            Some(json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {
                    "name": "KlingKrunk",
                    "version": env!("CARGO_PKG_VERSION")
                }
            })),
        )
        .await?;

        let init_params = self.config.initialized_params.clone();
        let notify_res = self.notify("notifications/initialized", init_params).await;
        if !self.config.ignore_initialized_notify_error {
            notify_res?;
        }

        Ok(self)
    }

    pub fn http(&self) -> &reqwest::Client {
        &self.http
    }

    pub fn access_token(&self) -> &str {
        &self.access_token
    }

    #[allow(dead_code)]
    pub fn session_id(&self) -> Option<&str> {
        self.session_id.as_deref()
    }

    fn apply_headers(&self, mut req: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        req = req
            .header(AUTHORIZATION, format!("Bearer {}", self.access_token))
            .header(CONTENT_TYPE, "application/json")
            .header(ACCEPT, "application/json, text/event-stream");

        if let Some(ref version) = self.config.protocol_version {
            req = req.header("Mcp-Protocol-Version", version.as_str());
        }

        for (name, value) in &self.config.extra_headers {
            req = req.header(name, value.as_str());
        }

        if let Some(ref sid) = self.session_id {
            req = req.header("Mcp-Session-Id", sid.as_str());
        }

        req
    }

    async fn send_json_post(&self, op_desc: &str, body: &Value) -> Result<McpHttpResponse, String> {
        let label = &self.config.label;
        let req_builder = self
            .apply_headers(self.http.post(&self.config.endpoint))
            .json(body);

        #[cfg(test)]
        if let Some(ref sender) = self.local_sender {
            let built = req_builder
                .build()
                .map_err(|e| format!("{label} {op_desc} failed: {e}"))?;
            return sender(built);
        }

        let resp = send_reqwest(&self.http, req_builder, self.config.http_fallback.as_ref())
            .await
            .map_err(|e| format!("{label} {op_desc} failed: {e}"))?;

        let session_id = resp
            .headers
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
            .map(String::from);
        let status = resp.status;
        let content_type = resp
            .headers
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        let body_text = resp.text();

        Ok(McpHttpResponse {
            status,
            session_id,
            content_type,
            body: body_text,
        })
    }

    pub async fn notify(&mut self, method: &str, params: Option<Value>) -> Result<(), String> {
        let body = match params {
            Some(p) => json!({ "jsonrpc": "2.0", "method": method, "params": p }),
            None => json!({ "jsonrpc": "2.0", "method": method }),
        };

        let resp = self
            .send_json_post(&format!("notification {method}"), &body)
            .await?;

        if !resp.status.is_success() {
            let label = &self.config.label;
            return Err(format!(
                "{label} notification {method} returned {}: {}",
                resp.status, resp.body
            ));
        }
        Ok(())
    }

    fn log_target(&self) -> &str {
        self.config
            .log_target
            .as_deref()
            .unwrap_or("connectors.mcp.client")
    }

    fn redact_text(&self, text: &str) -> String {
        crate::logging::redact_text_with_secrets(text, &[self.access_token.as_str()])
    }

    fn redact_mcp_value(&self, value: &Value) -> Value {
        let secrets = [self.access_token.as_str()];
        let mut redacted = crate::logging::redact_json_with_secrets(value.clone(), &secrets);
        if let Some(content) = redacted.get_mut("content").and_then(|c| c.as_array_mut()) {
            for item in content {
                if let Some(text_val) = item.get_mut("text")
                    && let Some(raw_text) = text_val.as_str()
                    && let Ok(inner_json) = serde_json::from_str::<Value>(raw_text)
                {
                    let redacted_inner =
                        crate::logging::redact_json_with_secrets(inner_json, &secrets);
                    if let Ok(serialized) = serde_json::to_string(&redacted_inner) {
                        *text_val = Value::String(serialized);
                    }
                }
            }
        }
        redacted
    }

    fn build_request_log_metadata(
        &self,
        id: u64,
        method: &str,
        tool_name: Option<&str>,
        params: Option<&Value>,
    ) -> Value {
        let redacted_params = params.map(|p| {
            crate::logging::redact_json_with_secrets(p.clone(), &[self.access_token.as_str()])
        });
        let redacted_endpoint = self.redact_text(&self.config.endpoint);
        let extra_header_names: Vec<&str> = self
            .config
            .extra_headers
            .iter()
            .map(|(name, _)| name.as_str())
            .collect();
        json!({
            "id": id,
            "label": self.config.label,
            "endpoint": redacted_endpoint,
            "method": method,
            "tool_name": tool_name,
            "has_session_id": self.session_id.is_some(),
            "headers": {
                "authorization": crate::logging::REDACTED_VALUE,
                "content_type": "application/json",
                "protocol_version": self.config.protocol_version,
                "extra_header_names": extra_header_names,
            },
            "params": redacted_params,
        })
    }

    pub async fn request(&mut self, method: &str, params: Option<Value>) -> Result<Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        let started_at = std::time::Instant::now();
        let debug_enabled = crate::logging::is_debug_logs_enabled();
        let tool_name = if method == "tools/call" {
            params
                .as_ref()
                .and_then(|p| p.get("name"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
        } else {
            None
        };
        let request_meta = debug_enabled.then(|| {
            self.build_request_log_metadata(id, method, tool_name.as_deref(), params.as_ref())
        });

        let body = match params {
            Some(p) => json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": p }),
            None => json!({ "jsonrpc": "2.0", "id": id, "method": method }),
        };

        let resp = match self
            .send_json_post(&format!("{method} request"), &body)
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                if debug_enabled {
                    let duration_ms = started_at.elapsed().as_millis() as u64;
                    let bounded_err = crate::logging::redact_and_truncate_text(
                        &err,
                        &[self.access_token.as_str()],
                    );
                    crate::logging::debug(
                        self.log_target(),
                        "MCP JSON-RPC transport request failed",
                        json!({
                            "tool_name": tool_name,
                            "duration_ms": duration_ms,
                            "request": request_meta,
                            "response": { "status": Value::Null },
                            "origin_error": bounded_err.preview,
                            "body_bytes": bounded_err.body_bytes,
                            "truncated": bounded_err.truncated,
                        }),
                    );
                }
                return Err(err);
            }
        };

        if let Some(ref sid) = resp.session_id {
            self.session_id = Some(sid.clone());
        }

        let duration_ms = started_at.elapsed().as_millis() as u64;
        let status_code = resp.status.as_u16();
        let label = &self.config.label;
        if !resp.status.is_success() {
            if debug_enabled {
                let bounded = crate::logging::redact_and_truncate_text(
                    &resp.body,
                    &[self.access_token.as_str()],
                );
                crate::logging::debug(
                    self.log_target(),
                    "MCP JSON-RPC HTTP response returned error status",
                    json!({
                        "tool_name": tool_name,
                        "duration_ms": duration_ms,
                        "request": request_meta,
                        "response": {
                            "status": status_code,
                            "content_type": resp.content_type,
                            "has_session_id": resp.session_id.is_some(),
                            "body_bytes": bounded.body_bytes,
                            "truncated": bounded.truncated,
                            "body_preview": bounded.preview,
                        },
                    }),
                );
            }
            return Err(format!(
                "{label} {method} HTTP {}: {}",
                resp.status, resp.body
            ));
        }

        match parse_mcp_response_with_label(label, &resp.content_type, &resp.body, Some(id)) {
            Ok(parsed) => {
                if debug_enabled {
                    let redacted_parsed = self.redact_mcp_value(&parsed);
                    let bounded = crate::logging::redact_and_truncate_json(
                        &redacted_parsed,
                        Some(resp.body.len()),
                        &[self.access_token.as_str()],
                    );
                    crate::logging::debug(
                        self.log_target(),
                        "MCP JSON-RPC request completed",
                        json!({
                            "tool_name": tool_name,
                            "duration_ms": duration_ms,
                            "request": request_meta,
                            "response": {
                                "status": status_code,
                                "content_type": resp.content_type,
                                "has_session_id": resp.session_id.is_some(),
                                "body_bytes": bounded.body_bytes,
                                "truncated": bounded.truncated,
                                "body_preview": bounded.preview,
                            },
                        }),
                    );
                }
                Ok(parsed)
            }
            Err(err) => {
                if debug_enabled {
                    let bounded = crate::logging::redact_and_truncate_text(
                        &resp.body,
                        &[self.access_token.as_str()],
                    );
                    let bounded_err = crate::logging::redact_and_truncate_text(
                        &err,
                        &[self.access_token.as_str()],
                    );
                    crate::logging::debug(
                        self.log_target(),
                        "MCP JSON-RPC response parsing failed",
                        json!({
                            "tool_name": tool_name,
                            "duration_ms": duration_ms,
                            "request": request_meta,
                            "response": {
                                "status": status_code,
                                "content_type": resp.content_type,
                                "has_session_id": resp.session_id.is_some(),
                                "body_bytes": bounded.body_bytes,
                                "truncated": bounded.truncated,
                                "body_preview": bounded.preview,
                            },
                            "origin_error": bounded_err.preview,
                        }),
                    );
                }
                Err(err)
            }
        }
    }

    pub async fn list_tools(&mut self) -> Result<HashSet<String>, String> {
        let tools_res = self.request("tools/list", Some(json!({}))).await?;
        let tool_names = tools_res
            .get("tools")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .filter_map(|t| t.get("name").and_then(|n| n.as_str()).map(String::from))
                    .collect()
            })
            .unwrap_or_default();
        Ok(tool_names)
    }

    fn log_tool_response_payload(
        &self,
        message: &str,
        tool_name: &str,
        duration_ms: u64,
        bounded: crate::logging::BoundedRedactedPayload,
    ) {
        crate::logging::debug(
            self.log_target(),
            message,
            json!({
                "tool_name": tool_name,
                "duration_ms": duration_ms,
                "response": {
                    "body_bytes": bounded.body_bytes,
                    "truncated": bounded.truncated,
                    "body_preview": bounded.preview,
                },
            }),
        );
    }

    fn log_tool_error_payload(&self, message: &str, tool_name: &str, duration_ms: u64, err: &str) {
        let bounded = crate::logging::redact_and_truncate_text(err, &[self.access_token.as_str()]);
        crate::logging::debug(
            self.log_target(),
            message,
            json!({
                "tool_name": tool_name,
                "duration_ms": duration_ms,
                "origin_error": bounded.preview,
                "body_bytes": bounded.body_bytes,
                "truncated": bounded.truncated,
            }),
        );
    }

    pub async fn call_tool(&mut self, name: &str, arguments: Value) -> Result<Value, String> {
        let started_at = std::time::Instant::now();
        let res = self
            .request(
                "tools/call",
                Some(json!({
                    "name": name,
                    "arguments": arguments,
                })),
            )
            .await?;
        let extracted = extract_tool_payload_with_label(&self.config.label, &res);
        if crate::logging::is_debug_logs_enabled() {
            let duration_ms = started_at.elapsed().as_millis() as u64;
            match &extracted {
                Ok(payload) => {
                    let bounded = crate::logging::redact_and_truncate_json(
                        payload,
                        None,
                        &[self.access_token.as_str()],
                    );
                    self.log_tool_response_payload(
                        "MCP tool call returned response payload",
                        name,
                        duration_ms,
                        bounded,
                    );
                }
                Err(err) => {
                    self.log_tool_error_payload(
                        "MCP tool call returned error payload",
                        name,
                        duration_ms,
                        err,
                    );
                }
            }
        }
        extracted
    }

    pub async fn call_tool_text(&mut self, name: &str, arguments: Value) -> Result<String, String> {
        let started_at = std::time::Instant::now();
        let res = self
            .request(
                "tools/call",
                Some(json!({
                    "name": name,
                    "arguments": arguments,
                })),
            )
            .await?;
        let extracted = extract_tool_text_output_with_label(&self.config.label, &res);
        if crate::logging::is_debug_logs_enabled() {
            let duration_ms = started_at.elapsed().as_millis() as u64;
            match &extracted {
                Ok(text) => {
                    let bounded = crate::logging::redact_and_truncate_text(
                        text,
                        &[self.access_token.as_str()],
                    );
                    self.log_tool_response_payload(
                        "MCP tool text call returned response payload",
                        name,
                        duration_ms,
                        bounded,
                    );
                }
                Err(err) => {
                    self.log_tool_error_payload(
                        "MCP tool text call returned error payload",
                        name,
                        duration_ms,
                        err,
                    );
                }
            }
        }
        extracted
    }
}

fn flush_sse_buffer(data_buf: &mut Vec<String>, parsed: &mut Vec<Value>) {
    if data_buf.is_empty() {
        return;
    }
    let joined = data_buf.join("\n");
    let payload = joined.trim();
    if !payload.is_empty()
        && payload != "[DONE]"
        && let Ok(val) = serde_json::from_str::<Value>(payload)
    {
        parsed.push(val);
    }
    data_buf.clear();
}

fn format_rpc_error(label: &str, err: &Value) -> String {
    if let Some(message) = err.get("message").and_then(|m| m.as_str()) {
        let code = err.get("code").and_then(|c| c.as_i64()).unwrap_or(-1);
        format!("{label} error ({code}): {message}")
    } else {
        format!("{label} error: {err}")
    }
}

/// Parses either a direct JSON-RPC response or an SSE `text/event-stream` payload
/// from an MCP Streamable HTTP endpoint using the default `"MCP"` label.
#[allow(dead_code)]
pub fn parse_mcp_response(
    content_type: &str,
    body_text: &str,
    expected_id: Option<u64>,
) -> Result<Value, String> {
    parse_mcp_response_with_label("MCP", content_type, body_text, expected_id)
}

/// Parses either a direct JSON-RPC response or an SSE `text/event-stream` payload
/// from an MCP Streamable HTTP endpoint with a custom connector error label.
pub fn parse_mcp_response_with_label(
    label: &str,
    content_type: &str,
    body_text: &str,
    expected_id: Option<u64>,
) -> Result<Value, String> {
    parse_mcp_response_with_limit(
        label,
        content_type,
        body_text,
        expected_id,
        MAX_MCP_RESPONSE_BYTES,
    )
}

fn parse_mcp_response_with_limit(
    label: &str,
    content_type: &str,
    body_text: &str,
    expected_id: Option<u64>,
    max_bytes: usize,
) -> Result<Value, String> {
    if body_text.len() > max_bytes {
        return Err(format!(
            "{label} response exceeded maximum size ({} > {max_bytes} bytes)",
            body_text.len()
        ));
    }
    let trimmed = body_text.trim();
    if trimmed.is_empty() {
        return Err(format!("Empty response from {label} server"));
    }

    let is_sse = content_type
        .to_ascii_lowercase()
        .contains("text/event-stream")
        || trimmed.starts_with("event:")
        || trimmed.starts_with("data:");

    let messages: Vec<Value> = if is_sse {
        let mut parsed = Vec::new();
        let mut data_buf: Vec<String> = Vec::new();

        for line in body_text.lines() {
            let line = line.trim_end_matches('\r');
            if line.is_empty() {
                flush_sse_buffer(&mut data_buf, &mut parsed);
            } else if let Some(rest) = line.strip_prefix("data:") {
                let piece = rest.strip_prefix(' ').unwrap_or(rest);
                if !data_buf.is_empty() {
                    let joined = data_buf.join("\n");
                    let buf_trimmed = joined.trim();
                    if buf_trimmed.is_empty()
                        || buf_trimmed == "[DONE]"
                        || serde_json::from_str::<Value>(buf_trimmed).is_ok()
                        || (!buf_trimmed.starts_with('{') && !buf_trimmed.starts_with('['))
                    {
                        flush_sse_buffer(&mut data_buf, &mut parsed);
                    }
                }
                data_buf.push(piece.to_string());
            }
        }
        flush_sse_buffer(&mut data_buf, &mut parsed);
        parsed
    } else {
        let val: Value = serde_json::from_str(trimmed)
            .map_err(|e| format!("Invalid JSON from {label} server: {e}"))?;
        if let Some(arr) = val.as_array() {
            arr.clone()
        } else {
            vec![val]
        }
    };

    let matched = if let Some(id) = expected_id {
        if let Some(exact) = messages
            .iter()
            .rfind(|m| m.get("id").and_then(|v| v.as_u64()) == Some(id))
            .cloned()
        {
            Some(exact)
        } else if !is_sse && messages.len() == 1 && messages[0].get("id").is_none() {
            Some(messages[0].clone())
        } else {
            messages
                .iter()
                .rfind(|m| {
                    (m.get("id").is_none() || m.get("id").is_some_and(Value::is_null))
                        && m.get("error").is_some_and(|e| !e.is_null())
                })
                .cloned()
        }
    } else {
        messages.last().cloned()
    };

    let msg = matched.ok_or_else(|| {
        if is_sse {
            format!("{label} SSE stream yielded no result")
        } else if let Some(id) = expected_id {
            format!("{label} response did not match request id {id}")
        } else {
            format!("Empty response from {label} server")
        }
    })?;

    if let Some(err) = msg.get("error").filter(|v| !v.is_null()) {
        return Err(format_rpc_error(label, err));
    }

    Ok(msg.get("result").cloned().unwrap_or(msg))
}

#[allow(dead_code)]
pub fn extract_tool_payload(result: &Value) -> Result<Value, String> {
    extract_tool_payload_with_label("MCP", result)
}

pub fn extract_tool_payload_with_label(label: &str, result: &Value) -> Result<Value, String> {
    let is_error = result
        .get("isError")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let text_parts: Vec<String> = result
        .get("content")
        .and_then(|c| c.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|item| item.get("text").and_then(|t| t.as_str()).map(String::from))
                .collect()
        })
        .unwrap_or_default();

    let combined_text = text_parts.join("\n");

    if is_error {
        return Err(if combined_text.is_empty() {
            format!("{label} tool returned an error: {result}")
        } else {
            combined_text
        });
    }

    if let Some(structured) = result.get("structuredContent")
        && !structured.is_null()
    {
        return Ok(structured.clone());
    }

    if !combined_text.is_empty() {
        if let Ok(parsed) = serde_json::from_str::<Value>(&combined_text) {
            return Ok(parsed);
        }
        return Ok(Value::String(combined_text));
    }

    Ok(result.clone())
}

#[allow(dead_code)]
pub fn extract_tool_text_output(result: &Value) -> Result<String, String> {
    extract_tool_text_output_with_label("MCP", result)
}

pub fn extract_tool_text_output_with_label(label: &str, result: &Value) -> Result<String, String> {
    let is_error = result
        .get("isError")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);

    let mut texts = Vec::new();
    if let Some(content) = result.get("content").and_then(|v| v.as_array()) {
        for item in content {
            if let Some(t) = item.get("text").and_then(|v| v.as_str()) {
                texts.push(t.to_string());
            }
        }
    }

    let combined = if texts.is_empty() {
        serde_json::to_string_pretty(result).unwrap_or_else(|_| result.to_string())
    } else {
        texts.join("\n")
    };

    if is_error {
        Err(format!("{label} tool returned error: {combined}"))
    } else {
        Ok(combined)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use reqwest::header::USER_AGENT;
    use std::io::{BufRead, BufReader, Read, Write};

    #[test]
    fn test_parse_mcp_response_json_success_null_and_errors() {
        let empty_err = parse_mcp_response("application/json", "", Some(1)).unwrap_err();
        assert!(empty_err.contains("Empty response"));
        let ws_err = parse_mcp_response("application/json", "  \n\t ", Some(1)).unwrap_err();
        assert!(ws_err.contains("Empty response"));

        let bad_json = parse_mcp_response("application/json", "{not-json", Some(1)).unwrap_err();
        assert!(bad_json.contains("Invalid JSON"));

        let ok = parse_mcp_response(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#,
            Some(1),
        )
        .unwrap();
        assert_eq!(ok, json!({ "ok": true }));

        let null_result = parse_mcp_response(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"result":null}"#,
            Some(1),
        )
        .unwrap();
        assert_eq!(null_result, Value::Null);

        let null_err = parse_mcp_response(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"error":null,"result":{"ok":true}}"#,
            Some(1),
        )
        .unwrap();
        assert_eq!(null_err, json!({ "ok": true }));

        let rpc_err = parse_mcp_response(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"bad"}}"#,
            Some(1),
        )
        .unwrap_err();
        assert_eq!(rpc_err, "MCP error (-32000): bad");

        let str_err = parse_mcp_response(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"error":"boom"}"#,
            Some(1),
        )
        .unwrap_err();
        assert!(str_err.contains("MCP error: \"boom\""));

        let raw_obj = parse_mcp_response("application/json", r#"{"plain":"value"}"#, None).unwrap();
        assert_eq!(raw_obj, json!({ "plain": "value" }));

        let batch = parse_mcp_response(
            "application/json",
            r#"[{"jsonrpc":"2.0","id":1,"result":"first"},{"jsonrpc":"2.0","id":2,"result":"second"}]"#,
            Some(2),
        )
        .unwrap();
        assert_eq!(batch, json!("second"));

        let mismatched = parse_mcp_response(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#,
            Some(99),
        )
        .unwrap_err();
        assert!(mismatched.contains("did not match request id 99"));
    }

    #[test]
    fn test_parse_mcp_response_sse_multiline_data_and_eof_flush() {
        let sse_lf = "event: message\ndata: {\"jsonrpc\":\"2.0\",\ndata: \"id\":5,\ndata: \"result\":{\"multi\":true}}\n\n";
        let parsed = parse_mcp_response("text/event-stream", sse_lf, Some(5)).unwrap();
        assert_eq!(parsed, json!({ "multi": true }));

        let sse_crlf_eof = "event: message\r\ndata: {\"jsonrpc\":\"2.0\",\r\ndata: \"id\":6,\r\ndata: \"result\":{\"eof\":42}}";
        let parsed_eof = parse_mcp_response("text/event-stream", sse_crlf_eof, Some(6)).unwrap();
        assert_eq!(parsed_eof, json!({ "eof": 42 }));
    }

    #[test]
    fn test_parse_mcp_response_sse_case_insensitive_keepalive_done_and_id_matching() {
        let sse = "\
: ping
event: message
data:

data: keepalive
data: {\"jsonrpc\":\"2.0\",\"id\":1,\"error\":{\"code\":500,\"message\":\"unrelated\"}}
data: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"step\":\"first\"}}
data: {\"jsonrpc\":\"2.0\",\"id\":2,\"error\":null,\"result\":{\"step\":\"second\"}}
data: [DONE]
";
        let matched = parse_mcp_response("Text/Event-Stream; charset=utf-8", sse, Some(2)).unwrap();
        assert_eq!(matched, json!({ "step": "second" }));

        let missing =
            parse_mcp_response_with_label("Slack MCP", "TEXT/EVENT-STREAM", sse, Some(99))
                .unwrap_err();
        assert_eq!(missing, "Slack MCP SSE stream yielded no result");

        let un_idd_err_sse = "data: {\"jsonrpc\":\"2.0\",\"id\":null,\"error\":{\"code\":-32600,\"message\":\"invalid req\"}}\n";
        let err = parse_mcp_response("text/event-stream", un_idd_err_sse, Some(99)).unwrap_err();
        assert_eq!(err, "MCP error (-32600): invalid req");
    }

    #[test]
    fn test_extract_tool_payload_structured_content_json_and_errors() {
        let structured = json!({
            "structuredContent": { "pr": 42 },
            "content": [{ "type": "text", "text": "ignored" }]
        });
        assert_eq!(
            extract_tool_payload(&structured).unwrap(),
            json!({ "pr": 42 })
        );

        // "structuredContent": null must fall through to content[].text
        let null_structured = json!({
            "structuredContent": null,
            "content": [{ "type": "text", "text": "{\"key\":\"SF-1\"}" }]
        });
        assert_eq!(
            extract_tool_payload(&null_structured).unwrap(),
            json!({ "key": "SF-1" })
        );

        let plain_text = json!({
            "content": [{ "type": "text", "text": "plain output" }]
        });
        assert_eq!(
            extract_tool_payload(&plain_text).unwrap(),
            Value::String("plain output".to_string())
        );

        let err_with_text = json!({
            "isError": true,
            "content": [{ "type": "text", "text": "tool failed" }]
        });
        assert_eq!(
            extract_tool_payload(&err_with_text).unwrap_err(),
            "tool failed"
        );

        let err_empty = json!({ "isError": true, "code": 404 });
        assert!(
            extract_tool_payload_with_label("GitHub MCP", &err_empty)
                .unwrap_err()
                .contains("GitHub MCP tool returned an error")
        );
    }

    #[test]
    fn test_extract_tool_text_output_blocks_empty_text_and_errors() {
        let multi = json!({
            "content": [
                { "type": "text", "text": "line 1" },
                { "type": "image", "data": "ignored" },
                { "type": "text", "text": "line 2" }
            ]
        });
        assert_eq!(extract_tool_text_output(&multi).unwrap(), "line 1\nline 2");

        let empty_text = json!({
            "content": [{ "type": "text", "text": "" }]
        });
        assert_eq!(extract_tool_text_output(&empty_text).unwrap(), "");

        let fallback = json!({ "ok": true });
        assert_eq!(
            extract_tool_text_output(&fallback).unwrap(),
            serde_json::to_string_pretty(&fallback).unwrap()
        );

        let err_val = json!({
            "isError": true,
            "content": [{ "type": "text", "text": "channel_not_found" }]
        });
        assert_eq!(
            extract_tool_text_output_with_label("Slack MCP", &err_val).unwrap_err(),
            "Slack MCP tool returned error: channel_not_found"
        );
    }

    #[cfg(unix)]
    #[test]
    fn test_mcp_client_loopback_session_id_headers_and_sse() {
        use std::os::unix::net::UnixStream;
        use std::sync::mpsc;

        let (conn_tx, conn_rx) = mpsc::channel::<UnixStream>();
        let endpoint = "http://127.0.0.1:48080/mcp".to_string();

        let server_handle = std::thread::spawn(move || {
            let mut seen_sessions = Vec::new();
            let mut seen_methods = Vec::new();
            let mut seen_extra_headers = Vec::new();

            for idx in 0..6 {
                let mut stream = conn_rx.recv().unwrap();
                let mut reader = BufReader::new(&stream);

                let mut request_line = String::new();
                reader.read_line(&mut request_line).unwrap();

                let mut content_len = 0usize;
                let mut session_header = None;
                let mut x_mcp_tools = None;
                let mut user_agent = None;
                let mut proto_ver = None;

                loop {
                    let mut line = String::new();
                    reader.read_line(&mut line).unwrap();
                    let trimmed = line.trim_end_matches(['\r', '\n']);
                    if trimmed.is_empty() {
                        break;
                    }
                    if let Some((k, v)) = trimmed.split_once(':') {
                        let k_lower = k.trim().to_ascii_lowercase();
                        let v_trim = v.trim().to_string();
                        match k_lower.as_str() {
                            "content-length" => content_len = v_trim.parse().unwrap_or(0),
                            "mcp-session-id" => session_header = Some(v_trim),
                            "x-mcp-tools" => x_mcp_tools = Some(v_trim),
                            "user-agent" => user_agent = Some(v_trim),
                            "mcp-protocol-version" => proto_ver = Some(v_trim),
                            _ => {}
                        }
                    }
                }

                let mut body_buf = vec![0u8; content_len];
                reader.read_exact(&mut body_buf).unwrap();
                let req_json: Value = serde_json::from_slice(&body_buf).unwrap();
                let method = req_json["method"].as_str().unwrap().to_string();
                let req_id = req_json.get("id").and_then(|v| v.as_u64());

                seen_sessions.push(session_header);
                seen_methods.push(method);
                seen_extra_headers.push((x_mcp_tools, user_agent, proto_ver));

                let (status_line, content_type, resp_body) = match idx {
                    0 => (
                        "HTTP/1.1 200 OK",
                        "application/json",
                        json!({"jsonrpc":"2.0","id":req_id,"result":{"capabilities":{}}})
                            .to_string(),
                    ),
                    1 => ("HTTP/1.1 202 Accepted", "application/json", String::new()),
                    2 => (
                        "HTTP/1.1 200 OK",
                        "application/json",
                        json!({
                            "jsonrpc":"2.0",
                            "id":req_id,
                            "result":{"tools":[{"name":"alpha"},{"name":"beta"}]}
                        })
                        .to_string(),
                    ),
                    3 => {
                        let part1 =
                            format!("data: {{\"jsonrpc\":\"2.0\",\"id\":{},", req_id.unwrap());
                        let part2 = "data: \"result\":{\"structuredContent\":{\"ok\":true}}}\n\n";
                        (
                            "HTTP/1.1 200 OK",
                            "text/event-stream",
                            format!("{part1}\n{part2}"),
                        )
                    }
                    4 => (
                        "HTTP/1.1 200 OK",
                        "application/json",
                        json!({
                            "jsonrpc":"2.0",
                            "id":req_id,
                            "result":{"content":[{"type":"text","text":"sent"}]}
                        })
                        .to_string(),
                    ),
                    _ => (
                        "HTTP/1.1 404 Not Found",
                        "text/plain",
                        "repo missing".to_string(),
                    ),
                };

                let sid_header = if idx == 0 {
                    "Mcp-Session-Id: sess-xyz\r\n"
                } else {
                    ""
                };
                let resp = format!(
                    "{status_line}\r\nContent-Type: {content_type}\r\n{sid_header}Content-Length: {}\r\nConnection: close\r\n\r\n{}",
                    resp_body.len(),
                    resp_body
                );
                stream.write_all(resp.as_bytes()).unwrap();
                stream.flush().unwrap();
            }

            (seen_sessions, seen_methods, seen_extra_headers)
        });

        let local_sender: LocalHttpSender = std::sync::Arc::new(move |req: reqwest::Request| {
            let (mut client_stream, server_stream) =
                UnixStream::pair().map_err(|e| e.to_string())?;
            conn_tx.send(server_stream).map_err(|e| e.to_string())?;

            let body_bytes = req
                .body()
                .and_then(|b| b.as_bytes())
                .unwrap_or_default()
                .to_vec();
            let path = req.url().path();
            let mut raw = format!(
                "{} {} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: {}\r\n",
                req.method(),
                path,
                body_bytes.len()
            );
            for (name, value) in req.headers() {
                if let Ok(v) = value.to_str() {
                    raw.push_str(&format!("{name}: {v}\r\n"));
                }
            }
            raw.push_str("\r\n");
            client_stream
                .write_all(raw.as_bytes())
                .map_err(|e| e.to_string())?;
            client_stream
                .write_all(&body_bytes)
                .map_err(|e| e.to_string())?;
            client_stream.flush().map_err(|e| e.to_string())?;

            let mut resp_text = String::new();
            client_stream
                .read_to_string(&mut resp_text)
                .map_err(|e| e.to_string())?;

            let (head, body) = resp_text
                .split_once("\r\n\r\n")
                .ok_or_else(|| "Malformed HTTP response".to_string())?;
            let mut lines = head.lines();
            let status_line = lines.next().unwrap_or("");
            let code: u16 = status_line
                .split_whitespace()
                .nth(1)
                .and_then(|s| s.parse().ok())
                .ok_or_else(|| "Missing HTTP status".to_string())?;
            let status = reqwest::StatusCode::from_u16(code).map_err(|e| e.to_string())?;
            let mut session_id = None;
            let mut content_type = String::new();
            for line in lines {
                if let Some((k, v)) = line.split_once(':') {
                    match k.trim().to_ascii_lowercase().as_str() {
                        "mcp-session-id" => session_id = Some(v.trim().to_string()),
                        "content-type" => content_type = v.trim().to_string(),
                        _ => {}
                    }
                }
            }
            Ok(McpHttpResponse {
                status,
                session_id,
                content_type,
                body: body.to_string(),
            })
        });

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let http = reqwest::Client::new();
        let config = McpClientConfig::new(&endpoint, "GitHub MCP")
            .with_header(USER_AGENT, "KlingKrunk")
            .with_header(HeaderName::from_static("x-mcp-tools"), "alpha,beta");

        rt.block_on(async {
            let mut client = McpClient::connect_with_local_sender(
                config,
                http,
                "tok-123".to_string(),
                local_sender,
            )
            .await
            .unwrap();
            assert_eq!(client.session_id(), Some("sess-xyz"));
            assert_eq!(client.access_token(), "tok-123");

            let tools = client.list_tools().await.unwrap();
            assert!(tools.contains("alpha"));
            assert!(tools.contains("beta"));

            let payload = client.call_tool("alpha", json!({"x":1})).await.unwrap();
            assert_eq!(payload, json!({"ok": true}));

            let text = client
                .call_tool_text("beta", json!({"msg":"hi"}))
                .await
                .unwrap();
            assert_eq!(text, "sent");

            let http_err = client.call_tool("alpha", json!({})).await.unwrap_err();
            assert!(http_err.contains("404 Not Found"));
            assert!(http_err.contains("GitHub MCP"));
        });

        let (seen_sessions, seen_methods, seen_extra_headers) = server_handle.join().unwrap();
        assert_eq!(
            seen_methods,
            vec![
                "initialize",
                "notifications/initialized",
                "tools/list",
                "tools/call",
                "tools/call",
                "tools/call",
            ]
        );
        assert_eq!(seen_sessions[0], None);
        for sid in &seen_sessions[1..] {
            assert_eq!(sid.as_deref(), Some("sess-xyz"));
        }
        for (tools, ua, proto) in &seen_extra_headers {
            assert_eq!(tools.as_deref(), Some("alpha,beta"));
            assert_eq!(ua.as_deref(), Some("KlingKrunk"));
            assert_eq!(proto.as_deref(), Some(MCP_PROTOCOL_VERSION));
        }
    }

    #[test]
    fn test_parse_mcp_response_oversized_and_malformed_sse_framing() {
        // 1. Oversized JSON-RPC and SSE responses are rejected cleanly
        let huge_json = format!(
            r#"{{"jsonrpc":"2.0","id":1,"result":"{}"}}"#,
            "x".repeat(256)
        );
        let err_json_size = parse_mcp_response_with_limit(
            "GitHub MCP",
            "application/json",
            &huge_json,
            Some(1),
            128,
        )
        .unwrap_err();
        assert!(err_json_size.contains("exceeded maximum size"));

        let huge_sse = format!(
            "data: {{\"jsonrpc\":\"2.0\",\"id\":1,\"result\":\"{}\"}}\n\n",
            "y".repeat(256)
        );
        let err_sse_size = parse_mcp_response_with_limit(
            "Slack MCP",
            "text/event-stream",
            &huge_sse,
            Some(1),
            128,
        )
        .unwrap_err();
        assert!(err_sse_size.contains("exceeded maximum size"));

        // 2. Malformed SSE without blank-line terminator: truncated JSON at EOF
        let truncated_sse = "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":";
        let err_trunc = parse_mcp_response_with_label(
            "Atlassian MCP",
            "text/event-stream",
            truncated_sse,
            Some(1),
        )
        .unwrap_err();
        assert_eq!(err_trunc, "Atlassian MCP SSE stream yielded no result");

        // 3. Corrupted SSE data line without blank-line separator before next JSON event
        let unseparated_corrupt =
            "data: {not-valid-json\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}";
        let err_unsep =
            parse_mcp_response_with_label("MCP", "text/event-stream", unseparated_corrupt, Some(1))
                .unwrap_err();
        assert_eq!(err_unsep, "MCP SSE stream yielded no result");

        // 4. Separate SSE events with blank line: corrupted first event does not poison second event
        let separated = "data: {not-valid-json\n\ndata: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"ok\":true}}\n\n";
        let ok =
            parse_mcp_response_with_label("MCP", "text/event-stream", separated, Some(1)).unwrap();
        assert_eq!(ok, json!({ "ok": true }));
    }

    #[test]
    fn test_mcp_client_emits_debug_logs_with_redacted_access_token() {
        let secret_token = "super-secret-atlassian-oauth-token-999";
        let local_sender: LocalHttpSender = std::sync::Arc::new(move |req| {
            let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
            let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
            let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
            let id = rpc.get("id").cloned().unwrap_or(json!(1));

            match method {
                "initialize" => Ok(McpHttpResponse {
                    status: reqwest::StatusCode::OK,
                    session_id: Some("sess-1".to_string()),
                    content_type: "application/json".to_string(),
                    body: json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": MCP_PROTOCOL_VERSION, "capabilities": {} }
                    })
                    .to_string(),
                }),
                "notifications/initialized" => Ok(McpHttpResponse {
                    status: reqwest::StatusCode::OK,
                    session_id: None,
                    content_type: "application/json".to_string(),
                    body: String::new(),
                }),
                "tools/call" => {
                    let tool_name = rpc["params"]["name"].as_str().unwrap_or("");
                    if tool_name == "getJiraIssue" {
                        Ok(McpHttpResponse {
                            status: reqwest::StatusCode::OK,
                            session_id: None,
                            content_type: "application/json".to_string(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": { "content": [{ "type": "text", "text": "{\"key\":\"PROJ-1\"}" }] }
                            })
                            .to_string(),
                        })
                    } else {
                        Ok(McpHttpResponse {
                            status: reqwest::StatusCode::UNAUTHORIZED,
                            session_id: None,
                            content_type: "application/json".to_string(),
                            body: format!("Unauthorized for token {secret_token}"),
                        })
                    }
                }
                _ => Ok(McpHttpResponse {
                    status: reqwest::StatusCode::OK,
                    session_id: None,
                    content_type: "application/json".to_string(),
                    body: json!({ "jsonrpc": "2.0", "id": id, "result": {} }).to_string(),
                }),
            }
        });

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let http = reqwest::Client::new();
        let config = McpClientConfig::new("https://mcp.example.test/v2/mcp", "MCP")
            .with_log_target("connectors.atlassian.mcp");

        let (_, logs) = rt.block_on(crate::logging::with_scoped_debug_logs_async(
            true,
            crate::logging::capture_logs_async(async {
                let mut client = McpClient::connect_with_local_sender(
                    config,
                    http,
                    secret_token.to_string(),
                    local_sender,
                )
                .await
                .unwrap();

                let ok = client
                    .call_tool(
                        "getJiraIssue",
                        json!({ "issueIdOrKey": "PROJ-1", "access_token": secret_token }),
                    )
                    .await
                    .unwrap();
                assert_eq!(ok["key"], "PROJ-1");

                let err = client
                    .call_tool(
                        "searchJiraIssuesUsingJql",
                        json!({ "jql": "ORDER BY updated DESC" }),
                    )
                    .await
                    .unwrap_err();
                assert!(err.contains("401"));
            }),
        ));

        let call_logs: Vec<_> = logs
            .iter()
            .filter(|entry| {
                entry.target == "connectors.atlassian.mcp"
                    && entry.message.starts_with("MCP JSON-RPC")
                    && entry
                        .context
                        .get("tool_name")
                        .and_then(|v| v.as_str())
                        .is_some()
            })
            .collect();
        assert_eq!(call_logs.len(), 2);

        let tool_payload_logs: Vec<_> = logs
            .iter()
            .filter(|entry| {
                entry.target == "connectors.atlassian.mcp"
                    && entry.message == "MCP tool call returned response payload"
            })
            .collect();
        assert_eq!(tool_payload_logs.len(), 1);
        assert_eq!(tool_payload_logs[0].context["tool_name"], "getJiraIssue");
        assert_eq!(tool_payload_logs[0].context["response"]["truncated"], false);
        assert!(
            tool_payload_logs[0].context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 0
        );

        assert_eq!(call_logs[0].level, crate::logging::LogLevel::Debug);
        assert_eq!(call_logs[0].context["tool_name"], "getJiraIssue");
        assert_eq!(call_logs[0].context["response"]["status"], 200);
        assert!(call_logs[0].context["duration_ms"].is_u64());
        assert_eq!(
            call_logs[0].context["request"]["headers"]["authorization"],
            crate::logging::REDACTED_VALUE
        );
        assert_eq!(
            call_logs[0].context["request"]["params"]["arguments"]["access_token"],
            crate::logging::REDACTED_VALUE
        );

        assert_eq!(call_logs[1].level, crate::logging::LogLevel::Debug);
        assert_eq!(
            call_logs[1].context["tool_name"],
            "searchJiraIssuesUsingJql"
        );
        assert_eq!(call_logs[1].context["response"]["status"], 401);

        let serialized_all = serde_json::to_string(&logs).unwrap();
        assert!(
            !serialized_all.contains(secret_token),
            "access token must never appear in emitted logs"
        );
    }

    #[test]
    fn test_mcp_client_bounds_response_output_at_4096_chars_and_redacts_nested_json() {
        use std::sync::Arc;
        let secret_token = "ghp_mcp_nested_secret_987";
        let nested_secret = "ghs_inner_json_token_456";
        let large_body = "z".repeat(5_000);
        let local_sender: LocalHttpSender = Arc::new(move |req: reqwest::Request| {
            let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
            let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
            let id = rpc.get("id").cloned().unwrap_or(json!(1));
            let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
            match method {
                "initialize" => Ok(McpHttpResponse {
                    status: reqwest::StatusCode::OK,
                    session_id: Some("sess-mcp-log".to_string()),
                    content_type: "application/json".to_string(),
                    body: json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": MCP_PROTOCOL_VERSION, "capabilities": {} }
                    })
                    .to_string(),
                }),
                "tools/call" => {
                    let tool_name = rpc
                        .get("params")
                        .and_then(|p| p.get("name"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    if tool_name == "error_tool" {
                        return Ok(McpHttpResponse {
                            status: reqwest::StatusCode::INTERNAL_SERVER_ERROR,
                            session_id: None,
                            content_type: "text/plain".to_string(),
                            body: format!("Bearer {secret_token} {}", "e".repeat(5_000)),
                        });
                    }
                    let inner_text = if tool_name == "large_tool" {
                        json!({
                            "token": nested_secret,
                            "echo": secret_token,
                            "payload": large_body,
                        })
                        .to_string()
                    } else {
                        json!({ "ok": true }).to_string()
                    };
                    Ok(McpHttpResponse {
                        status: reqwest::StatusCode::OK,
                        session_id: None,
                        content_type: "application/json".to_string(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{ "type": "text", "text": inner_text }]
                            }
                        })
                        .to_string(),
                    })
                }
                _ => Ok(McpHttpResponse {
                    status: reqwest::StatusCode::OK,
                    session_id: None,
                    content_type: "application/json".to_string(),
                    body: json!({ "jsonrpc": "2.0", "id": id, "result": {} }).to_string(),
                }),
            }
        });

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let http = reqwest::Client::new();
        let config = McpClientConfig::new("https://mcp.example.test/mcp", "GitHub MCP")
            .with_log_target("connectors.github.mcp");

        let (_, logs) = rt.block_on(crate::logging::with_scoped_debug_logs_async(
            true,
            crate::logging::capture_logs_async(async {
                let mut client = McpClient::connect_with_local_sender(
                    config,
                    http,
                    secret_token.to_string(),
                    local_sender,
                )
                .await
                .unwrap();
                client.call_tool("small_tool", json!({})).await.unwrap();
                client
                    .call_tool("large_tool", json!({ "access_token": secret_token }))
                    .await
                    .unwrap();
                assert!(client.call_tool("error_tool", json!({})).await.is_err());
            }),
        ));

        let call_logs: Vec<_> = logs
            .iter()
            .filter(|e| {
                e.target == "connectors.github.mcp"
                    && e.message.starts_with("MCP JSON-RPC")
                    && e.context
                        .get("tool_name")
                        .and_then(|v| v.as_str())
                        .is_some()
            })
            .collect();
        assert_eq!(call_logs.len(), 3);

        let tool_payload_logs: Vec<_> = logs
            .iter()
            .filter(|e| {
                e.target == "connectors.github.mcp"
                    && e.message == "MCP tool call returned response payload"
            })
            .collect();
        assert_eq!(tool_payload_logs.len(), 2);
        assert_eq!(tool_payload_logs[0].context["tool_name"], "small_tool");
        assert_eq!(tool_payload_logs[0].context["response"]["truncated"], false);
        assert_eq!(tool_payload_logs[1].context["tool_name"], "large_tool");
        assert_eq!(tool_payload_logs[1].context["response"]["truncated"], true);
        assert!(
            tool_payload_logs[1].context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 5_000
        );
        assert_eq!(
            tool_payload_logs[1].context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );
        assert!(
            tool_payload_logs[1].context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .contains(crate::logging::REDACTED_VALUE)
        );

        // Small response is not truncated
        assert_eq!(call_logs[0].context["tool_name"], "small_tool");
        assert_eq!(call_logs[0].context["response"]["truncated"], false);
        assert!(
            call_logs[0].context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 0
        );
        assert!(
            call_logs[0].context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .contains("ok")
        );

        // Large response is truncated at 4,096 chars with full body_bytes and redaction
        assert_eq!(call_logs[1].context["tool_name"], "large_tool");
        assert_eq!(call_logs[1].context["response"]["truncated"], true);
        let full_bytes = call_logs[1].context["response"]["body_bytes"]
            .as_u64()
            .unwrap();
        assert!(full_bytes > 5_000);
        let preview = call_logs[1].context["response"]["body_preview"]
            .as_str()
            .unwrap();
        assert_eq!(
            preview.chars().count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );
        assert!(preview.contains(crate::logging::REDACTED_VALUE));

        // HTTP 500 error response is bounded at 4,096 chars and redacted
        assert_eq!(call_logs[2].context["tool_name"], "error_tool");
        assert_eq!(call_logs[2].context["response"]["status"], 500);
        assert_eq!(call_logs[2].context["response"]["truncated"], true);
        assert!(
            call_logs[2].context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 5_000
        );
        assert_eq!(
            call_logs[2].context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );

        let serialized_all = serde_json::to_string(&logs).unwrap();
        assert!(!serialized_all.contains(secret_token));
        assert!(!serialized_all.contains(nested_secret));
    }

    #[test]
    fn test_mcp_client_call_tool_and_call_tool_text_emit_bounded_redacted_debug_logs_only_when_enabled()
     {
        use std::sync::Arc;
        let secret_token = "xoxb-slack-secret-token-123";
        let payload_secret = "xoxp-user-secret-456";
        let large_text = format!("Bearer {payload_secret} {}", "m".repeat(5_000));
        let local_sender: LocalHttpSender = Arc::new(move |req: reqwest::Request| {
            let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
            let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
            let id = rpc.get("id").cloned().unwrap_or(json!(1));
            let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
            match method {
                "initialize" => Ok(McpHttpResponse {
                    status: reqwest::StatusCode::OK,
                    session_id: None,
                    content_type: "application/json".to_string(),
                    body: json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": MCP_PROTOCOL_VERSION, "capabilities": {} }
                    })
                    .to_string(),
                }),
                "tools/call" => {
                    let tool_name = rpc["params"]["name"].as_str().unwrap_or("");
                    match tool_name {
                        "json_tool" => Ok(McpHttpResponse {
                            status: reqwest::StatusCode::OK,
                            session_id: None,
                            content_type: "application/json".to_string(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "structuredContent": {
                                        "api_key": "inline-api-key-val",
                                        "echo": secret_token,
                                        "blob": "r".repeat(5_000),
                                    }
                                }
                            })
                            .to_string(),
                        }),
                        "text_tool" => Ok(McpHttpResponse {
                            status: reqwest::StatusCode::OK,
                            session_id: None,
                            content_type: "application/json".to_string(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{ "type": "text", "text": large_text }]
                                }
                            })
                            .to_string(),
                        }),
                        _ => Ok(McpHttpResponse {
                            status: reqwest::StatusCode::OK,
                            session_id: None,
                            content_type: "application/json".to_string(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "isError": true,
                                    "content": [{ "type": "text", "text": format!("failed with token={payload_secret}") }]
                                }
                            })
                            .to_string(),
                        }),
                    }
                }
                _ => Ok(McpHttpResponse {
                    status: reqwest::StatusCode::OK,
                    session_id: None,
                    content_type: "application/json".to_string(),
                    body: json!({ "jsonrpc": "2.0", "id": id, "result": {} }).to_string(),
                }),
            }
        });

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let http = reqwest::Client::new();

        // 1. When debug logs are disabled, no debug entries are emitted.
        let config_disabled = McpClientConfig::new("https://mcp.example.test/mcp", "Slack MCP")
            .with_log_target("connectors.slack.mcp");
        let (_, disabled_logs) = rt.block_on(crate::logging::with_scoped_debug_logs_async(
            false,
            crate::logging::capture_logs_async(async {
                let mut client = McpClient::connect_with_local_sender(
                    config_disabled,
                    http.clone(),
                    secret_token.to_string(),
                    Arc::clone(&local_sender),
                )
                .await
                .unwrap();
                client.call_tool("json_tool", json!({})).await.unwrap();
                client.call_tool_text("text_tool", json!({})).await.unwrap();
            }),
        ));
        assert!(disabled_logs.is_empty());

        // 2. When debug logs are enabled, both call_tool and call_tool_text emit bounded, redacted responses.
        let config_enabled = McpClientConfig::new("https://mcp.example.test/mcp", "Slack MCP")
            .with_log_target("connectors.slack.mcp");
        let (_, enabled_logs) = rt.block_on(crate::logging::with_scoped_debug_logs_async(
            true,
            crate::logging::capture_logs_async(async {
                let mut client = McpClient::connect_with_local_sender(
                    config_enabled,
                    http,
                    secret_token.to_string(),
                    local_sender,
                )
                .await
                .unwrap();
                client.call_tool("json_tool", json!({})).await.unwrap();
                client.call_tool_text("text_tool", json!({})).await.unwrap();
                assert!(client.call_tool_text("err_tool", json!({})).await.is_err());
            }),
        ));

        let call_tool_log = enabled_logs
            .iter()
            .find(|e| e.message == "MCP tool call returned response payload")
            .expect("call_tool response debug log");
        assert_eq!(call_tool_log.level, crate::logging::LogLevel::Debug);
        assert_eq!(call_tool_log.context["tool_name"], "json_tool");
        assert_eq!(call_tool_log.context["response"]["truncated"], true);
        assert!(
            call_tool_log.context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 5_000
        );
        assert_eq!(
            call_tool_log.context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );

        let call_tool_text_log = enabled_logs
            .iter()
            .find(|e| e.message == "MCP tool text call returned response payload")
            .expect("call_tool_text response debug log");
        assert_eq!(call_tool_text_log.level, crate::logging::LogLevel::Debug);
        assert_eq!(call_tool_text_log.context["tool_name"], "text_tool");
        assert_eq!(call_tool_text_log.context["response"]["truncated"], true);
        assert!(
            call_tool_text_log.context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 5_000
        );
        let text_preview = call_tool_text_log.context["response"]["body_preview"]
            .as_str()
            .unwrap();
        assert_eq!(
            text_preview.chars().count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );
        assert!(text_preview.contains(crate::logging::REDACTED_VALUE));

        let err_log = enabled_logs
            .iter()
            .find(|e| e.message == "MCP tool text call returned error payload")
            .expect("call_tool_text error debug log");
        assert!(err_log.context["body_bytes"].as_u64().unwrap() > 0);
        assert_eq!(err_log.context["truncated"], false);

        let serialized_all = serde_json::to_string(&enabled_logs).unwrap();
        assert!(!serialized_all.contains(secret_token));
        assert!(!serialized_all.contains(payload_secret));
        assert!(!serialized_all.contains("inline-api-key-val"));
    }
}
