use super::repository as db;
use crate::paths;
use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::time::Duration;

const MAX_TELEMETRY_BODY_BYTES: usize = 16 * 1024 * 1024;
const MAX_TELEMETRY_HEADER_LINE_BYTES: usize = 64 * 1024;
const MAX_TELEMETRY_HEADERS_BYTES: usize = 256 * 1024;
const TELEMETRY_READ_TIMEOUT: Duration = Duration::from_secs(5);
const TELEMETRY_WORKER_COUNT: usize = 4;
const TELEMETRY_QUEUE_CAPACITY: usize = 64;
const MAX_TAIL_CACHE_ENTRIES: usize = 512;
pub const TASK_TELEMETRY_UPDATED_EVENT: &str = "task-telemetry-updated";

pub trait TelemetryEventSink: Send + Sync {
    fn emit_telemetry_updated(&self, telemetry: db::StepTelemetry);
}

pub trait TelemetryStore: Send + Sync {
    fn with_connection(&self, f: &mut dyn FnMut(&rusqlite::Connection));
}

#[cfg_attr(not(test), allow(dead_code))]
pub struct SqliteTelemetryStore(pub Arc<Mutex<rusqlite::Connection>>);

impl TelemetryStore for SqliteTelemetryStore {
    fn with_connection(&self, f: &mut dyn FnMut(&rusqlite::Connection)) {
        if let Ok(conn) = self.0.lock() {
            f(&conn);
        }
    }
}

pub struct TelemetryServerState {
    pub port: u16,
}

#[derive(Debug)]
struct HttpRequest {
    method: String,
    target: String,
    body: Vec<u8>,
}

enum ReadRequestOutcome {
    Ok(HttpRequest),
    PayloadTooLarge,
    Incomplete,
}

#[derive(Debug, PartialEq, Eq)]
enum ChunkedBodyOutcome {
    Ok(Vec<u8>),
    PayloadTooLarge,
    Incomplete,
}

enum BoundedLineOutcome {
    Line(String),
    Eof,
    TooLong,
    Error,
}

fn read_bounded_line<R: BufRead>(reader: &mut R, max_bytes: usize) -> BoundedLineOutcome {
    let mut buf = Vec::new();
    loop {
        let available = match reader.fill_buf() {
            Ok(b) => b,
            Err(_) => return BoundedLineOutcome::Error,
        };
        if available.is_empty() {
            if buf.is_empty() {
                return BoundedLineOutcome::Eof;
            }
            return match String::from_utf8(buf) {
                Ok(s) => BoundedLineOutcome::Line(s),
                Err(_) => BoundedLineOutcome::Error,
            };
        }
        if let Some(nl_pos) = available.iter().position(|&b| b == b'\n') {
            let take = nl_pos + 1;
            if buf.len() + take > max_bytes {
                return BoundedLineOutcome::TooLong;
            }
            buf.extend_from_slice(&available[..take]);
            reader.consume(take);
            return match String::from_utf8(buf) {
                Ok(s) => BoundedLineOutcome::Line(s),
                Err(_) => BoundedLineOutcome::Error,
            };
        }
        if buf.len() + available.len() > max_bytes {
            return BoundedLineOutcome::TooLong;
        }
        let len = available.len();
        buf.extend_from_slice(available);
        reader.consume(len);
    }
}

pub trait TelemetryStream: Read + Write + Send + 'static {
    fn set_io_timeouts(&self, timeout: Option<Duration>);
}

impl TelemetryStream for TcpStream {
    fn set_io_timeouts(&self, timeout: Option<Duration>) {
        let _ = self.set_read_timeout(timeout);
        let _ = self.set_write_timeout(timeout);
    }
}

#[cfg(unix)]
impl TelemetryStream for std::os::unix::net::UnixStream {
    fn set_io_timeouts(&self, timeout: Option<Duration>) {
        let _ = self.set_read_timeout(timeout);
        let _ = self.set_write_timeout(timeout);
    }
}

/// Serves a single telemetry HTTP/1.1 stream through the production request pipeline.
#[cfg_attr(not(test), allow(dead_code))]
pub fn serve_telemetry_stream_with<S>(
    stream: S,
    store: Arc<dyn TelemetryStore>,
    sink: Arc<dyn TelemetryEventSink>,
) where
    S: TelemetryStream,
{
    serve_connection(stream, TELEMETRY_READ_TIMEOUT, &move |req| {
        dispatch_telemetry_request_with(&*store, &*sink, req);
    });
}

/// Starts a lightweight localhost HTTP server for Claude Code hooks and OTLP telemetry.
pub fn start_telemetry_server_with(
    store: Arc<dyn TelemetryStore>,
    sink: Arc<dyn TelemetryEventSink>,
) -> Result<TelemetryServerState, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind telemetry listener: {e}"))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read telemetry listener port: {e}"))?
        .port();

    spawn_telemetry_server_loop(
        listener,
        TELEMETRY_READ_TIMEOUT,
        TELEMETRY_WORKER_COUNT,
        TELEMETRY_QUEUE_CAPACITY,
        move |req| {
            dispatch_telemetry_request_with(&*store, &*sink, req);
        },
    );

    Ok(TelemetryServerState { port })
}

fn spawn_telemetry_worker_pool<S, F>(
    read_timeout: Duration,
    worker_count: usize,
    queue_capacity: usize,
    handler: F,
) -> mpsc::SyncSender<S>
where
    S: TelemetryStream,
    F: Fn(HttpRequest) + Send + Sync + 'static,
{
    let handler = Arc::new(handler);
    let (tx, rx) = mpsc::sync_channel::<S>(queue_capacity.max(1));
    let rx = Arc::new(Mutex::new(rx));

    for _ in 0..worker_count.max(1) {
        let rx_worker = Arc::clone(&rx);
        let handler_worker = Arc::clone(&handler);
        std::thread::spawn(move || {
            loop {
                let stream = {
                    let Ok(guard) = rx_worker.lock() else {
                        break;
                    };
                    guard.recv()
                };
                match stream {
                    Ok(stream) => serve_connection(stream, read_timeout, &*handler_worker),
                    Err(_) => break,
                }
            }
        });
    }

    tx
}

fn dispatch_stream_or_503<S: TelemetryStream>(tx: &mpsc::SyncSender<S>, stream: S) -> bool {
    match tx.try_send(stream) {
        Ok(()) => true,
        Err(mpsc::TrySendError::Full(mut rejected)) => {
            rejected.set_io_timeouts(Some(Duration::from_millis(250)));
            let _ = rejected.write_all(
                b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
            );
            let _ = rejected.flush();
            true
        }
        Err(mpsc::TrySendError::Disconnected(_)) => false,
    }
}

fn spawn_telemetry_server_loop<F>(
    listener: TcpListener,
    read_timeout: Duration,
    worker_count: usize,
    queue_capacity: usize,
    handler: F,
) where
    F: Fn(HttpRequest) + Send + Sync + 'static,
{
    let tx = spawn_telemetry_worker_pool::<TcpStream, F>(
        read_timeout,
        worker_count,
        queue_capacity,
        handler,
    );

    std::thread::spawn(move || {
        for stream in listener.incoming() {
            let Ok(stream) = stream else {
                continue;
            };
            if !dispatch_stream_or_503(&tx, stream) {
                break;
            }
        }
    });
}

fn dispatch_telemetry_request_with(
    store: &dyn TelemetryStore,
    sink: &dyn TelemetryEventSink,
    req: HttpRequest,
) {
    let (path, query) = req.target.split_once('?').unwrap_or((&req.target, ""));
    let params = parse_query(query);

    if req.method.eq_ignore_ascii_case("POST") {
        match path {
            "/hooks" => {
                handle_hook_payload_with(store, sink, &params, &req.body);
            }
            "/v1/metrics" => {
                handle_otlp_metrics_with(store, sink, &req.body);
            }
            "/v1/logs" => {
                handle_otlp_logs_with(store, sink, &req.body);
            }
            _ => {}
        }
    }
}

/// Writes a temporary Claude Code `--settings` JSON file with telemetry hooks pointing to our local server.
pub fn write_claude_hooks_settings(
    home_dir: &Path,
    port: u16,
    task_id: i64,
    step_key: &str,
) -> Result<PathBuf, String> {
    write_claude_hooks_settings_with_approval(home_dir, port, task_id, step_key, None)
}

/// Writes a temporary Claude Code `--settings` JSON file with telemetry hooks and an optional
/// static `PreToolUse` approval hook pointing to `hook-shim --agent claude`.
pub fn write_claude_hooks_settings_with_approval(
    home_dir: &Path,
    port: u16,
    task_id: i64,
    step_key: &str,
    hook_shim_path: Option<&Path>,
) -> Result<PathBuf, String> {
    let dir = paths::app_dir_from_home(home_dir, "claude-hooks");
    let safe_key: String = step_key
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let file_path = dir.join(format!("task-{task_id}-{safe_key}.json"));

    let hook_url = format!(
        "http://127.0.0.1:{port}/hooks?task_id={task_id}&step_key={}",
        url::form_urlencoded::byte_serialize(step_key.as_bytes()).collect::<String>()
    );
    let curl_cmd = format!(
        "curl -sS -m 2 -X POST -H 'Content-Type: application/json' --data-binary @- '{hook_url}' >/dev/null 2>&1 || true"
    );

    let hook_entry = serde_json::json!([{
        "hooks": [{
            "type": "command",
            "command": curl_cmd
        }]
    }]);

    let tool_hook_entry = serde_json::json!([{
        "matcher": "Skill|Read|mcp__.*",
        "hooks": [{
            "type": "command",
            "command": curl_cmd
        }]
    }]);

    let mut pre_tool_entries = vec![serde_json::json!({
        "matcher": "Skill|Read|mcp__.*",
        "hooks": [{
            "type": "command",
            "command": curl_cmd
        }]
    })];
    let mut stop_entries = vec![serde_json::json!({
        "hooks": [{
            "type": "command",
            "command": curl_cmd
        }]
    })];
    if let Some(shim) = hook_shim_path {
        pre_tool_entries.push(crate::domains::agents::claude_ask_user_hook_entry(shim));
        stop_entries.push(crate::domains::agents::claude_stop_hook_entry(shim));
    }

    let settings = serde_json::json!({
        "hooks": {
            "SessionStart": hook_entry,
            "UserPromptSubmit": hook_entry,
            "PreToolUse": pre_tool_entries,
            "PostToolUse": tool_hook_entry,
            "PostToolUseFailure": tool_hook_entry,
            "SubagentStart": hook_entry,
            "Stop": stop_entries,
            "SessionEnd": hook_entry
        }
    });

    let serialized = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create Claude hooks directory: {e}"))?;
    std::fs::write(&file_path, serialized)
        .map_err(|e| format!("Failed to write Claude hooks settings: {e}"))?;
    Ok(file_path)
}

fn serve_connection<S, F>(mut stream: S, read_timeout: Duration, handler: &F)
where
    S: TelemetryStream,
    F: Fn(HttpRequest),
{
    stream.set_io_timeouts(Some(read_timeout));

    match read_http_request(&mut stream) {
        ReadRequestOutcome::Ok(req) => {
            handler(req);
            let resp = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.flush();
        }
        ReadRequestOutcome::PayloadTooLarge => {
            let resp =
                "HTTP/1.1 413 Payload Too Large\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
            let _ = stream.write_all(resp.as_bytes());
            let _ = stream.flush();
        }
        ReadRequestOutcome::Incomplete => {}
    }
}

fn read_http_request<S: Read + Write>(stream: &mut S) -> ReadRequestOutcome {
    let mut reader = BufReader::new(stream);
    let request_line = match read_bounded_line(&mut reader, MAX_TELEMETRY_HEADER_LINE_BYTES) {
        BoundedLineOutcome::Line(line) if line.ends_with('\n') => line,
        BoundedLineOutcome::TooLong => return ReadRequestOutcome::PayloadTooLarge,
        _ => return ReadRequestOutcome::Incomplete,
    };

    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let target = parts.next().unwrap_or("/").to_string();
    if method.is_empty() {
        return ReadRequestOutcome::Incomplete;
    }

    let mut total_header_bytes = request_line.len();
    let mut content_length: usize = 0;
    let mut content_length_overflow = false;
    let mut is_chunked = false;
    let mut expect_continue = false;
    let mut headers_complete = false;
    loop {
        let line = match read_bounded_line(&mut reader, MAX_TELEMETRY_HEADER_LINE_BYTES) {
            BoundedLineOutcome::Line(line) if line.ends_with('\n') => line,
            BoundedLineOutcome::TooLong => return ReadRequestOutcome::PayloadTooLarge,
            _ => break,
        };
        total_header_bytes = total_header_bytes.saturating_add(line.len());
        if total_header_bytes > MAX_TELEMETRY_HEADERS_BYTES {
            return ReadRequestOutcome::PayloadTooLarge;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            headers_complete = true;
            break;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            if k.eq_ignore_ascii_case("content-length") {
                let raw_len = v.trim();
                match raw_len.parse::<usize>() {
                    Ok(len) => content_length = len,
                    Err(_)
                        if !raw_len.is_empty() && raw_len.chars().all(|c| c.is_ascii_digit()) =>
                    {
                        content_length_overflow = true;
                    }
                    Err(_) => {}
                }
            } else if k.eq_ignore_ascii_case("transfer-encoding")
                && v.to_ascii_lowercase().contains("chunked")
            {
                is_chunked = true;
            } else if k.eq_ignore_ascii_case("expect")
                && v.to_ascii_lowercase().contains("100-continue")
            {
                expect_continue = true;
            }
        }
    }

    if !headers_complete {
        return ReadRequestOutcome::Incomplete;
    }

    if !is_chunked && (content_length_overflow || content_length > MAX_TELEMETRY_BODY_BYTES) {
        return ReadRequestOutcome::PayloadTooLarge;
    }

    if expect_continue {
        let _ = reader.get_mut().write_all(b"HTTP/1.1 100 Continue\r\n\r\n");
        let _ = reader.get_mut().flush();
    }

    let body = if is_chunked {
        match read_chunked_body_with_limit(&mut reader, MAX_TELEMETRY_BODY_BYTES) {
            ChunkedBodyOutcome::Ok(chunked) => chunked,
            ChunkedBodyOutcome::PayloadTooLarge => return ReadRequestOutcome::PayloadTooLarge,
            ChunkedBodyOutcome::Incomplete => return ReadRequestOutcome::Incomplete,
        }
    } else if content_length > 0 {
        let mut buf = vec![0u8; content_length];
        if reader.read_exact(&mut buf).is_ok() {
            buf
        } else {
            return ReadRequestOutcome::Incomplete;
        }
    } else {
        Vec::new()
    };

    ReadRequestOutcome::Ok(HttpRequest {
        method,
        target,
        body,
    })
}

fn read_chunked_body_with_limit<R: BufRead>(
    reader: &mut R,
    max_bytes: usize,
) -> ChunkedBodyOutcome {
    let mut out = Vec::new();
    loop {
        let size_line = match read_bounded_line(reader, MAX_TELEMETRY_HEADER_LINE_BYTES) {
            BoundedLineOutcome::Line(line) if line.ends_with('\n') => line,
            BoundedLineOutcome::TooLong => return ChunkedBodyOutcome::PayloadTooLarge,
            BoundedLineOutcome::Line(_) | BoundedLineOutcome::Eof | BoundedLineOutcome::Error => {
                return ChunkedBodyOutcome::Incomplete;
            }
        };
        let hex = size_line
            .trim_end_matches(['\r', '\n'])
            .split(';')
            .next()
            .unwrap_or("")
            .trim();
        if hex.is_empty() || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return ChunkedBodyOutcome::Incomplete;
        }
        let Ok(size) = usize::from_str_radix(hex, 16) else {
            return ChunkedBodyOutcome::PayloadTooLarge;
        };
        if size == 0 {
            loop {
                match read_bounded_line(reader, MAX_TELEMETRY_HEADER_LINE_BYTES) {
                    BoundedLineOutcome::Line(trailer) if trailer.ends_with('\n') => {
                        if trailer.trim_end_matches(['\r', '\n']).is_empty() {
                            return ChunkedBodyOutcome::Ok(out);
                        }
                    }
                    BoundedLineOutcome::TooLong => return ChunkedBodyOutcome::PayloadTooLarge,
                    BoundedLineOutcome::Line(_)
                    | BoundedLineOutcome::Eof
                    | BoundedLineOutcome::Error => return ChunkedBodyOutcome::Incomplete,
                }
            }
        }
        if size > max_bytes.saturating_sub(out.len()) {
            return ChunkedBodyOutcome::PayloadTooLarge;
        }
        let mut chunk = vec![0u8; size];
        if reader.read_exact(&mut chunk).is_err() {
            return ChunkedBodyOutcome::Incomplete;
        }
        out.extend_from_slice(&chunk);
        match read_bounded_line(reader, 8) {
            BoundedLineOutcome::Line(crlf)
                if crlf.ends_with('\n') && crlf.trim_end_matches(['\r', '\n']).is_empty() => {}
            _ => return ChunkedBodyOutcome::Incomplete,
        }
    }
}

#[cfg_attr(not(test), allow(dead_code))]
fn read_chunked_body<R: BufRead>(reader: &mut R) -> Vec<u8> {
    match read_chunked_body_with_limit(reader, MAX_TELEMETRY_BODY_BYTES) {
        ChunkedBodyOutcome::Ok(bytes) => bytes,
        ChunkedBodyOutcome::PayloadTooLarge | ChunkedBodyOutcome::Incomplete => Vec::new(),
    }
}

fn parse_query(query: &str) -> HashMap<String, String> {
    url::form_urlencoded::parse(query.as_bytes())
        .into_owned()
        .collect()
}

fn is_builtin_slash_command(cmd: &str) -> bool {
    matches!(
        cmd,
        "help"
            | "clear"
            | "exit"
            | "quit"
            | "cost"
            | "status"
            | "model"
            | "login"
            | "logout"
            | "config"
            | "permissions"
            | "resume"
            | "fork"
            | "doctor"
            | "bug"
            | "init"
            | "memory"
            | "vim"
            | "terminal-setup"
            | "add-dir"
            | "agents"
            | "hooks"
            | "mcp"
            | "context"
            | "usage"
            | "stats"
            | "fast"
            | "effort"
            | "compact"
            | "rewind"
            | "tasks"
            | "todos"
            | "export"
    )
}

fn extract_skill_from_path(file_path: &str) -> Option<String> {
    let normalized = file_path.replace('\\', "/");
    let parts: Vec<&str> = normalized.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() >= 2 && parts.last() == Some(&"SKILL.md") {
        return Some(parts[parts.len() - 2].to_string());
    }
    if let Some(pos) = parts.iter().position(|&p| p == "skills")
        && pos + 1 < parts.len()
    {
        let candidate = parts[pos + 1];
        if candidate.ends_with(".md") {
            return Some(candidate.trim_end_matches(".md").to_string());
        }
        return Some(candidate.to_string());
    }
    None
}

fn handle_hook_payload_with(
    store: &dyn TelemetryStore,
    sink: &dyn TelemetryEventSink,
    params: &HashMap<String, String>,
    body: &[u8],
) {
    let Some(task_id) = params.get("task_id").and_then(|s| s.parse::<i64>().ok()) else {
        return;
    };
    let Some(step_key) = params.get("step_key").filter(|s| !s.is_empty()) else {
        return;
    };
    let Ok(payload) = serde_json::from_slice::<Value>(body) else {
        return;
    };

    let event = payload
        .get("hook_event_name")
        .and_then(Value::as_str)
        .unwrap_or("");
    let transcript_events = if matches!(event, "Stop" | "SessionEnd" | "PostToolUse")
        && let Some(tp) = payload.get("transcript_path").and_then(Value::as_str)
    {
        collect_transcript_with_subagents(task_id, step_key, Path::new(tp))
    } else {
        Vec::new()
    };

    let mut updated_telemetry: Option<db::StepTelemetry> = None;
    store.with_connection(&mut |conn| {
        let mut changed = apply_hook_payload_parsed(conn, task_id, step_key, &payload);
        if apply_transcript_events(conn, task_id, step_key, &transcript_events) {
            changed = true;
        }
        if changed {
            updated_telemetry = db::get_step_telemetry(conn, task_id, step_key)
                .ok()
                .flatten();
        }
    });

    if let Some(telemetry) = updated_telemetry {
        sink.emit_telemetry_updated(telemetry);
    }
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn process_hook_payload_with_sink(
    conn: &rusqlite::Connection,
    params: &HashMap<String, String>,
    body: &[u8],
    sink: &dyn TelemetryEventSink,
) -> Option<(i64, String)> {
    let result = process_hook_payload(conn, params, body);
    if let Some((task_id, ref step_key)) = result
        && let Ok(Some(telemetry)) = db::get_step_telemetry(conn, task_id, step_key)
    {
        sink.emit_telemetry_updated(telemetry);
    }
    result
}

#[cfg_attr(not(test), allow(dead_code))]
fn process_hook_payload(
    conn: &rusqlite::Connection,
    params: &HashMap<String, String>,
    body: &[u8],
) -> Option<(i64, String)> {
    let task_id = params.get("task_id").and_then(|s| s.parse::<i64>().ok())?;
    let step_key = params.get("step_key").filter(|s| !s.is_empty())?;
    let payload = serde_json::from_slice::<Value>(body).ok()?;

    let event = payload
        .get("hook_event_name")
        .and_then(Value::as_str)
        .unwrap_or("");

    let mut changed = apply_hook_payload_parsed(conn, task_id, step_key, &payload);

    if matches!(event, "Stop" | "SessionEnd" | "PostToolUse")
        && let Some(tp) = payload.get("transcript_path").and_then(Value::as_str)
        && ingest_transcript_with_subagents(conn, task_id, step_key, Path::new(tp))
    {
        changed = true;
    }

    if changed {
        Some((task_id, step_key.to_string()))
    } else {
        None
    }
}

fn apply_hook_payload_parsed(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    payload: &Value,
) -> bool {
    let event = payload
        .get("hook_event_name")
        .and_then(Value::as_str)
        .unwrap_or("");
    let session_id = payload.get("session_id").and_then(Value::as_str);

    let mut changed = false;

    if let Some(sid) = session_id
        && !sid.is_empty()
        && db::upsert_step_session(conn, task_id, step_key, sid).is_ok()
    {
        changed = true;
    }

    match event {
        "UserPromptSubmit" => {
            if let Some(prompt) = payload.get("prompt").and_then(Value::as_str) {
                let trimmed = prompt.trim();
                if let Some(rest) = trimmed.strip_prefix('/') {
                    let cmd = rest
                        .split_whitespace()
                        .next()
                        .unwrap_or("")
                        .trim_end_matches(':');
                    if !cmd.is_empty()
                        && !cmd.contains('/')
                        && !is_builtin_slash_command(cmd)
                        && db::record_step_skill(conn, task_id, step_key, cmd, "invoked", false)
                            .is_ok()
                    {
                        changed = true;
                    }
                } else {
                    for token in trimmed.split_whitespace() {
                        if let Some(cmd) = token.strip_prefix('/') {
                            let clean = cmd.trim_end_matches([',', '.', ':', ';', ')', ']']);
                            if !clean.is_empty()
                                && !clean.contains('/')
                                && !is_builtin_slash_command(clean)
                                && db::record_step_skill(
                                    conn, task_id, step_key, clean, "invoked", false,
                                )
                                .is_ok()
                            {
                                changed = true;
                            }
                        }
                    }
                }
            }
        }
        "PreToolUse" | "PostToolUse" | "PostToolUseFailure" => {
            let failed = event == "PostToolUseFailure";
            let tool_name = payload
                .get("tool_name")
                .and_then(Value::as_str)
                .unwrap_or("");
            let tool_input = payload.get("tool_input");

            if tool_name == "Skill" {
                let skill_name = tool_input
                    .and_then(|i| {
                        i.get("skill")
                            .or_else(|| i.get("name"))
                            .or_else(|| i.get("skill_name"))
                            .or_else(|| i.get("command"))
                    })
                    .and_then(Value::as_str)
                    .map(|s| s.trim_start_matches('/'));
                if let Some(name) = skill_name
                    && db::record_step_skill(conn, task_id, step_key, name, "invoked", failed)
                        .is_ok()
                {
                    changed = true;
                }
            } else if tool_name == "Read" {
                if let Some(file_path) = tool_input
                    .and_then(|i| i.get("file_path"))
                    .and_then(Value::as_str)
                    && let Some(skill_name) = extract_skill_from_path(file_path)
                    && db::record_step_skill(conn, task_id, step_key, &skill_name, "auto", failed)
                        .is_ok()
                {
                    changed = true;
                }
            } else if tool_name.starts_with("mcp__")
                && db::mark_step_mcp_used(conn, task_id, step_key).is_ok()
            {
                changed = true;
            }
        }
        _ => {}
    }

    changed
}

fn otlp_attr_str(attrs: &[Value], key: &str) -> Option<String> {
    for attr in attrs {
        if attr.get("key").and_then(Value::as_str) == Some(key)
            && let Some(val) = attr.get("value")
        {
            if let Some(s) = val.get("stringValue").and_then(Value::as_str) {
                return Some(s.to_string());
            }
            if let Some(i) = val.get("intValue") {
                if let Some(s) = i.as_str() {
                    return Some(s.to_string());
                }
                if let Some(n) = i.as_i64() {
                    return Some(n.to_string());
                }
            }
            if let Some(b) = val.get("boolValue").and_then(Value::as_bool) {
                return Some(b.to_string());
            }
            if let Some(f) = val.get("doubleValue").and_then(Value::as_f64) {
                return Some(f.to_string());
            }
        }
    }
    None
}

fn handle_otlp_metrics_with(
    store: &dyn TelemetryStore,
    sink: &dyn TelemetryEventSink,
    body: &[u8],
) {
    let Ok(root) = serde_json::from_slice::<Value>(body) else {
        return;
    };
    let mut updated_telemetries: Vec<db::StepTelemetry> = Vec::new();
    store.with_connection(&mut |conn| {
        let updated_targets = process_otlp_metrics_value(conn, &root);
        for (task_id, step_key) in updated_targets {
            if let Ok(Some(telemetry)) = db::get_step_telemetry(conn, task_id, &step_key) {
                updated_telemetries.push(telemetry);
            }
        }
    });

    for telemetry in updated_telemetries {
        sink.emit_telemetry_updated(telemetry);
    }
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn process_otlp_metrics_with_sink(
    conn: &rusqlite::Connection,
    body: &[u8],
    sink: &dyn TelemetryEventSink,
) -> Vec<(i64, String)> {
    let targets = process_otlp_metrics(conn, body);
    for (task_id, step_key) in &targets {
        if let Ok(Some(telemetry)) = db::get_step_telemetry(conn, *task_id, step_key) {
            sink.emit_telemetry_updated(telemetry);
        }
    }
    targets
}

#[cfg_attr(not(test), allow(dead_code))]
fn process_otlp_metrics(conn: &rusqlite::Connection, body: &[u8]) -> Vec<(i64, String)> {
    let Ok(root) = serde_json::from_slice::<Value>(body) else {
        return Vec::new();
    };
    process_otlp_metrics_value(conn, &root)
}

fn process_otlp_metrics_value(conn: &rusqlite::Connection, root: &Value) -> Vec<(i64, String)> {
    let Some(resource_metrics) = root.get("resourceMetrics").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut updated_targets: Vec<(i64, String)> = Vec::new();

    for rm in resource_metrics {
        let attrs = rm
            .get("resource")
            .and_then(|r| r.get("attributes"))
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]);

        let Some(task_id) = otlp_attr_str(attrs, "sf.task_id").and_then(|s| s.parse::<i64>().ok())
        else {
            continue;
        };
        let Some(step_key) = otlp_attr_str(attrs, "sf.step_key").filter(|s| !s.is_empty()) else {
            continue;
        };

        let Some(scope_metrics) = rm.get("scopeMetrics").and_then(Value::as_array) else {
            continue;
        };

        for sm in scope_metrics {
            let Some(metrics) = sm.get("metrics").and_then(Value::as_array) else {
                continue;
            };
            for metric in metrics {
                let name = metric.get("name").and_then(Value::as_str).unwrap_or("");
                if name != "claude_code.cost.usage" {
                    continue;
                }
                let Some(sum) = metric.get("sum") else {
                    continue;
                };
                let temporality = sum
                    .get("aggregationTemporality")
                    .and_then(Value::as_i64)
                    .unwrap_or(2);
                let is_delta = temporality == 1;

                let Some(data_points) = sum.get("dataPoints").and_then(Value::as_array) else {
                    continue;
                };

                let mut total_for_metric = 0.0_f64;
                for dp in data_points {
                    if let Some(dp_attrs) = dp.get("attributes").and_then(Value::as_array)
                        && let Some(sid) =
                            otlp_attr_str(dp_attrs, "session.id").filter(|s| !s.is_empty())
                    {
                        let _ = db::upsert_step_session(conn, task_id, &step_key, &sid);
                    }
                    let val = dp
                        .get("asDouble")
                        .and_then(Value::as_f64)
                        .or_else(|| {
                            dp.get("asInt").and_then(|v| {
                                v.as_i64()
                                    .map(|n| n as f64)
                                    .or_else(|| v.as_str()?.parse::<f64>().ok())
                            })
                        })
                        .unwrap_or(0.0);
                    total_for_metric += val;
                }

                if total_for_metric > 0.0
                    && db::update_step_cost(conn, task_id, &step_key, total_for_metric, is_delta)
                        .is_ok()
                {
                    updated_targets.push((task_id, step_key.clone()));
                }
            }
        }
    }

    updated_targets
}

fn handle_otlp_logs_with(store: &dyn TelemetryStore, sink: &dyn TelemetryEventSink, body: &[u8]) {
    let Ok(root) = serde_json::from_slice::<Value>(body) else {
        return;
    };
    let mut updated_telemetries: Vec<db::StepTelemetry> = Vec::new();
    store.with_connection(&mut |conn| {
        let updated_targets = process_otlp_logs_value(conn, &root);
        for (task_id, step_key) in updated_targets {
            if let Ok(Some(telemetry)) = db::get_step_telemetry(conn, task_id, &step_key) {
                updated_telemetries.push(telemetry);
            }
        }
    });

    for telemetry in updated_telemetries {
        sink.emit_telemetry_updated(telemetry);
    }
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn process_otlp_logs_with_sink(
    conn: &rusqlite::Connection,
    body: &[u8],
    sink: &dyn TelemetryEventSink,
) -> Vec<(i64, String)> {
    let targets = process_otlp_logs(conn, body);
    for (task_id, step_key) in &targets {
        if let Ok(Some(telemetry)) = db::get_step_telemetry(conn, *task_id, step_key) {
            sink.emit_telemetry_updated(telemetry);
        }
    }
    targets
}

#[cfg_attr(not(test), allow(dead_code))]
fn process_otlp_logs(conn: &rusqlite::Connection, body: &[u8]) -> Vec<(i64, String)> {
    let Ok(root) = serde_json::from_slice::<Value>(body) else {
        return Vec::new();
    };
    process_otlp_logs_value(conn, &root)
}

fn process_otlp_logs_value(conn: &rusqlite::Connection, root: &Value) -> Vec<(i64, String)> {
    let Some(resource_logs) = root.get("resourceLogs").and_then(Value::as_array) else {
        return Vec::new();
    };

    let mut updated_targets: Vec<(i64, String)> = Vec::new();

    for rl in resource_logs {
        let attrs = rl
            .get("resource")
            .and_then(|r| r.get("attributes"))
            .and_then(Value::as_array)
            .map(Vec::as_slice)
            .unwrap_or(&[]);

        let Some(task_id) = otlp_attr_str(attrs, "sf.task_id").and_then(|s| s.parse::<i64>().ok())
        else {
            continue;
        };
        let Some(step_key) = otlp_attr_str(attrs, "sf.step_key").filter(|s| !s.is_empty()) else {
            continue;
        };

        let Some(scope_logs) = rl.get("scopeLogs").and_then(Value::as_array) else {
            continue;
        };
        for sl in scope_logs {
            let Some(records) = sl.get("logRecords").and_then(Value::as_array) else {
                continue;
            };
            for rec in records {
                let rec_attrs = rec
                    .get("attributes")
                    .and_then(Value::as_array)
                    .map(Vec::as_slice)
                    .unwrap_or(&[]);
                if let Some(sid) = otlp_attr_str(rec_attrs, "session.id").filter(|s| !s.is_empty())
                {
                    let _ = db::upsert_step_session(conn, task_id, &step_key, &sid);
                }
                let tool_name = otlp_attr_str(rec_attrs, "tool_name").unwrap_or_default();
                if tool_name.starts_with("mcp__")
                    && db::mark_step_mcp_used(conn, task_id, &step_key).is_ok()
                {
                    updated_targets.push((task_id, step_key.clone()));
                } else if tool_name == "Skill"
                    && let Some(skill) = otlp_attr_str(rec_attrs, "skill_name")
                        .or_else(|| otlp_attr_str(rec_attrs, "skill"))
                {
                    let failed = otlp_attr_str(rec_attrs, "success")
                        .map(|v| v == "false")
                        .unwrap_or(false);
                    if db::record_step_skill(
                        conn,
                        task_id,
                        &step_key,
                        skill.trim_start_matches('/'),
                        "invoked",
                        failed,
                    )
                    .is_ok()
                    {
                        updated_targets.push((task_id, step_key.clone()));
                    }
                }
            }
        }
    }

    updated_targets
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TranscriptEvent {
    RecordSkill {
        name: String,
        trigger: &'static str,
        failed: bool,
    },
    MarkMcpUsed,
}

#[derive(Debug, Clone, PartialEq, Eq, Hash)]
struct TranscriptKey {
    task_id: i64,
    step_key: String,
    path: PathBuf,
}

#[derive(Debug, Default)]
struct TranscriptTailState {
    offset: u64,
    inode: Option<u64>,
    skill_tool_uses: HashMap<String, (String, &'static str)>,
}

pub struct TranscriptTailer {
    entries: HashMap<TranscriptKey, TranscriptTailState>,
    order: VecDeque<TranscriptKey>,
    max_entries: usize,
}

impl TranscriptTailer {
    pub fn new(max_entries: usize) -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            max_entries: max_entries.max(1),
        }
    }

    fn state_for_mut(&mut self, key: TranscriptKey) -> &mut TranscriptTailState {
        if !self.entries.contains_key(&key) {
            while self.entries.len() >= self.max_entries {
                let Some(oldest) = self.order.pop_front() else {
                    break;
                };
                self.entries.remove(&oldest);
            }
            self.order.push_back(key.clone());
            self.entries
                .insert(key.clone(), TranscriptTailState::default());
        }
        self.entries.get_mut(&key).expect("inserted above")
    }

    pub fn read_delta(
        &mut self,
        task_id: i64,
        step_key: &str,
        path: &Path,
    ) -> Vec<TranscriptEvent> {
        let Ok(mut file) = std::fs::File::open(path) else {
            return Vec::new();
        };
        let Ok(meta) = file.metadata() else {
            return Vec::new();
        };
        let file_len = meta.len();
        #[cfg(unix)]
        let inode = {
            use std::os::unix::fs::MetadataExt;
            Some(meta.ino())
        };
        #[cfg(not(unix))]
        let inode: Option<u64> = None;

        let key = TranscriptKey {
            task_id,
            step_key: step_key.to_string(),
            path: path.to_path_buf(),
        };
        let state = self.state_for_mut(key);

        if file_len < state.offset
            || (inode.is_some() && state.inode.is_some() && state.inode != inode)
        {
            state.offset = 0;
            state.skill_tool_uses.clear();
        }
        state.inode = inode;

        if file_len == state.offset {
            return Vec::new();
        }

        if file.seek(SeekFrom::Start(state.offset)).is_err() {
            return Vec::new();
        }

        let mut buf = Vec::new();
        if file.read_to_end(&mut buf).is_err() || buf.is_empty() {
            return Vec::new();
        }

        let mut events = Vec::new();
        let mut pos = 0usize;
        while pos < buf.len() {
            if let Some(nl_rel) = buf[pos..].iter().position(|&b| b == b'\n') {
                let line_bytes = &buf[pos..pos + nl_rel];
                pos += nl_rel + 1;
                state.offset += (nl_rel + 1) as u64;
                if let Ok(line_str) = std::str::from_utf8(line_bytes) {
                    parse_transcript_line(line_str, &mut state.skill_tool_uses, &mut events);
                }
            } else {
                let tail_bytes = &buf[pos..];
                if let Ok(tail_str) = std::str::from_utf8(tail_bytes) {
                    let trimmed = tail_str.trim();
                    if !trimmed.is_empty()
                        && let Ok(entry) = serde_json::from_str::<Value>(trimmed)
                    {
                        parse_transcript_entry(&entry, &mut state.skill_tool_uses, &mut events);
                        state.offset += tail_bytes.len() as u64;
                    }
                }
                break;
            }
        }

        events
    }
}

static TRANSCRIPT_TAILER: OnceLock<Mutex<TranscriptTailer>> = OnceLock::new();

fn global_tailer() -> &'static Mutex<TranscriptTailer> {
    TRANSCRIPT_TAILER.get_or_init(|| Mutex::new(TranscriptTailer::new(MAX_TAIL_CACHE_ENTRIES)))
}

fn parse_transcript_line(
    line: &str,
    skill_tool_uses: &mut HashMap<String, (String, &'static str)>,
    events: &mut Vec<TranscriptEvent>,
) {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return;
    }
    let Ok(entry) = serde_json::from_str::<Value>(trimmed) else {
        return;
    };
    parse_transcript_entry(&entry, skill_tool_uses, events);
}

fn parse_transcript_entry(
    entry: &Value,
    skill_tool_uses: &mut HashMap<String, (String, &'static str)>,
    events: &mut Vec<TranscriptEvent>,
) {
    let Some(message) = entry.get("message") else {
        return;
    };
    let Some(content_val) = message.get("content") else {
        return;
    };

    if let Some(text) = content_val.as_str() {
        if let Some(cmd) = extract_command_name_tag(text)
            && !is_builtin_slash_command(&cmd)
        {
            events.push(TranscriptEvent::RecordSkill {
                name: cmd,
                trigger: "invoked",
                failed: false,
            });
        }
        return;
    }

    let Some(blocks) = content_val.as_array() else {
        return;
    };

    for block in blocks {
        let block_type = block.get("type").and_then(Value::as_str).unwrap_or("");
        if block_type == "text" {
            if let Some(text) = block.get("text").and_then(Value::as_str)
                && let Some(cmd) = extract_command_name_tag(text)
                && !is_builtin_slash_command(&cmd)
            {
                events.push(TranscriptEvent::RecordSkill {
                    name: cmd,
                    trigger: "invoked",
                    failed: false,
                });
            }
        } else if block_type == "tool_use" {
            let tool_id = block.get("id").and_then(Value::as_str).unwrap_or("");
            let tool_name = block.get("name").and_then(Value::as_str).unwrap_or("");
            let input = block.get("input");

            if tool_name == "Skill" {
                let skill_name = input
                    .and_then(|i| {
                        i.get("skill")
                            .or_else(|| i.get("name"))
                            .or_else(|| i.get("skill_name"))
                            .or_else(|| i.get("command"))
                    })
                    .and_then(Value::as_str)
                    .map(|s| s.trim_start_matches('/'));
                if let Some(name) = skill_name {
                    if !tool_id.is_empty() {
                        skill_tool_uses.insert(tool_id.to_string(), (name.to_string(), "invoked"));
                    }
                    events.push(TranscriptEvent::RecordSkill {
                        name: name.to_string(),
                        trigger: "invoked",
                        failed: false,
                    });
                }
            } else if tool_name == "Read" {
                if let Some(file_path) = input
                    .and_then(|i| i.get("file_path"))
                    .and_then(Value::as_str)
                    && let Some(skill_name) = extract_skill_from_path(file_path)
                {
                    if !tool_id.is_empty() {
                        skill_tool_uses.insert(tool_id.to_string(), (skill_name.clone(), "auto"));
                    }
                    events.push(TranscriptEvent::RecordSkill {
                        name: skill_name,
                        trigger: "auto",
                        failed: false,
                    });
                }
            } else if tool_name.starts_with("mcp__") {
                events.push(TranscriptEvent::MarkMcpUsed);
            }
        } else if block_type == "tool_result" {
            let is_err = block
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or(false);
            if is_err
                && let Some(tool_use_id) = block.get("tool_use_id").and_then(Value::as_str)
                && let Some((name, trigger)) = skill_tool_uses.get(tool_use_id)
            {
                events.push(TranscriptEvent::RecordSkill {
                    name: name.clone(),
                    trigger,
                    failed: true,
                });
            }
        }
    }
}

fn collect_transcript_file(
    task_id: i64,
    step_key: &str,
    transcript_path: &Path,
) -> Vec<TranscriptEvent> {
    let Ok(mut tailer) = global_tailer().lock() else {
        return Vec::new();
    };
    tailer.read_delta(task_id, step_key, transcript_path)
}

fn collect_transcript_with_subagents(
    task_id: i64,
    step_key: &str,
    transcript_path: &Path,
) -> Vec<TranscriptEvent> {
    let mut events = collect_transcript_file(task_id, step_key, transcript_path);

    if let (Some(parent), Some(stem)) = (transcript_path.parent(), transcript_path.file_stem()) {
        let subagents_dir = parent.join(stem).join("subagents");
        if let Ok(entries) = std::fs::read_dir(&subagents_dir) {
            for entry in entries.flatten() {
                let p = entry.path();
                if p.extension().and_then(|e| e.to_str()) == Some("jsonl") {
                    events.extend(collect_transcript_file(task_id, step_key, &p));
                }
            }
        }
    }

    events
}

pub fn apply_transcript_events(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    events: &[TranscriptEvent],
) -> bool {
    let mut changed = false;
    for ev in events {
        match ev {
            TranscriptEvent::RecordSkill {
                name,
                trigger,
                failed,
            } => {
                if db::record_step_skill(conn, task_id, step_key, name, trigger, *failed).is_ok() {
                    changed = true;
                }
            }
            TranscriptEvent::MarkMcpUsed => {
                if db::mark_step_mcp_used(conn, task_id, step_key).is_ok() {
                    changed = true;
                }
            }
        }
    }
    changed
}

#[cfg_attr(not(test), allow(dead_code))]
fn ingest_transcript_with_subagents(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    transcript_path: &Path,
) -> bool {
    let events = collect_transcript_with_subagents(task_id, step_key, transcript_path);
    apply_transcript_events(conn, task_id, step_key, &events)
}

pub fn ingest_transcript_file(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    transcript_path: &Path,
) -> bool {
    let events = collect_transcript_file(task_id, step_key, transcript_path);
    apply_transcript_events(conn, task_id, step_key, &events)
}

pub struct CollectedWorktreeTranscript {
    pub session_id: Option<String>,
    pub events: Vec<TranscriptEvent>,
}

/// Scans `<home_dir>/.claude/projects` for matching transcripts outside `DbState` lock.
pub fn collect_worktree_transcripts_since(
    task_id: i64,
    step_key: &str,
    home_dir: &Path,
    worktree_path: &str,
    since: std::time::SystemTime,
) -> Vec<CollectedWorktreeTranscript> {
    let projects_dir = home_dir.join(".claude").join("projects");
    collect_worktree_transcripts_in_dir(task_id, step_key, &projects_dir, worktree_path, since)
}

fn collect_worktree_transcripts_in_dir(
    task_id: i64,
    step_key: &str,
    projects_dir: &Path,
    worktree_path: &str,
    since: std::time::SystemTime,
) -> Vec<CollectedWorktreeTranscript> {
    let Ok(proj_entries) = std::fs::read_dir(projects_dir) else {
        return Vec::new();
    };

    let cutoff = since.checked_sub(Duration::from_secs(2)).unwrap_or(since);
    let normalized_wt =
        std::fs::canonicalize(worktree_path).unwrap_or_else(|_| PathBuf::from(worktree_path));
    let wt_str = normalized_wt.to_string_lossy();
    let encoded_wt = worktree_path.replace('/', "-");

    let mut collected = Vec::new();
    for proj_entry in proj_entries.flatten() {
        let dir_path = proj_entry.path();
        if !dir_path.is_dir() {
            continue;
        }
        let dir_name = dir_path.file_name().and_then(|n| n.to_str()).unwrap_or("");
        let name_matches = dir_name == encoded_wt || dir_name.ends_with(&encoded_wt);

        let Ok(files) = std::fs::read_dir(&dir_path) else {
            continue;
        };
        for file_entry in files.flatten() {
            let fpath = file_entry.path();
            if fpath.extension().and_then(|e| e.to_str()) != Some("jsonl") {
                continue;
            }
            let Ok(meta) = std::fs::metadata(&fpath) else {
                continue;
            };
            let Ok(modified) = meta.modified() else {
                continue;
            };
            if modified < cutoff {
                continue;
            }

            if !name_matches && !transcript_matches_cwd(&fpath, worktree_path, &wt_str) {
                continue;
            }

            let session_id = fpath
                .file_stem()
                .and_then(|s| s.to_str())
                .map(ToString::to_string);
            let events = collect_transcript_with_subagents(task_id, step_key, &fpath);
            collected.push(CollectedWorktreeTranscript { session_id, events });
        }
    }

    collected
}

/// Applies pre-parsed worktree transcript events to SQLite under `DbState`.
pub fn apply_worktree_transcripts(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    collected: &[CollectedWorktreeTranscript],
) -> bool {
    let mut changed = false;
    for item in collected {
        if let Some(ref sid) = item.session_id {
            let _ = db::upsert_step_session(conn, task_id, step_key, sid);
        }
        if apply_transcript_events(conn, task_id, step_key, &item.events) {
            changed = true;
        }
    }
    changed
}

/// Scans `<home_dir>/.claude/projects` for any session transcripts matching `worktree_path` modified since `since`.
#[allow(dead_code)]
pub fn ingest_worktree_transcripts_since(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    home_dir: &Path,
    worktree_path: &str,
    since: std::time::SystemTime,
) -> bool {
    let collected =
        collect_worktree_transcripts_since(task_id, step_key, home_dir, worktree_path, since);
    apply_worktree_transcripts(conn, task_id, step_key, &collected)
}

#[cfg_attr(not(test), allow(dead_code))]
fn ingest_worktree_transcripts_in_dir(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    projects_dir: &Path,
    worktree_path: &str,
    since: std::time::SystemTime,
) -> bool {
    let collected =
        collect_worktree_transcripts_in_dir(task_id, step_key, projects_dir, worktree_path, since);
    apply_worktree_transcripts(conn, task_id, step_key, &collected)
}

fn transcript_matches_cwd(path: &Path, raw_wt: &str, canonical_wt: &str) -> bool {
    let Ok(file) = std::fs::File::open(path) else {
        return false;
    };
    let reader = BufReader::new(file);
    for line in reader.lines().take(15).flatten() {
        if let Ok(v) = serde_json::from_str::<Value>(&line)
            && let Some(cwd) = v.get("cwd").and_then(Value::as_str)
            && (cwd == raw_wt || cwd == canonical_wt)
        {
            return true;
        }
    }
    false
}

fn extract_command_name_tag(text: &str) -> Option<String> {
    let start_tag = "<command-name>";
    let end_tag = "</command-name>";
    let start = text.find(start_tag)? + start_tag.len();
    let end = text[start..].find(end_tag)?;
    let raw = text[start..start + end].trim().trim_start_matches('/');
    if raw.is_empty() {
        None
    } else {
        Some(raw.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::super::repository as db;
    use super::*;
    use crate::db::init_schema;
    use crate::domains::projects::add_project;
    use crate::domains::tasks::{NewTask, create_task};

    #[test]
    fn test_extract_skill_from_path() {
        assert_eq!(
            extract_skill_from_path("/Users/dev/.claude/skills/grill-me/SKILL.md").as_deref(),
            Some("grill-me")
        );
        assert_eq!(
            extract_skill_from_path("project/.claude/skills/my-skill/references/guide.md")
                .as_deref(),
            Some("my-skill")
        );
        assert_eq!(extract_skill_from_path("/Users/dev/src/App.svelte"), None);
    }

    #[test]
    fn test_ingest_transcript_file_extracts_skills_and_mcp() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();
        let transcript = dir.join("sess.jsonl");
        let lines = [
            serde_json::json!({
                "type": "user",
                "message": { "role": "user", "content": "<command-name>/grill-me</command-name>" }
            })
            .to_string(),
            serde_json::json!({
                "type": "assistant",
                "message": {
                    "role": "assistant",
                    "content": [
                        { "type": "tool_use", "id": "tu1", "name": "Skill", "input": { "skill": "commit" } },
                        { "type": "tool_use", "id": "tu2", "name": "Read", "input": { "file_path": "/Users/dev/.claude/skills/modern-web/SKILL.md" } },
                        { "type": "tool_use", "id": "tu3", "name": "mcp__jira__get_issue", "input": {} }
                    ]
                }
            })
            .to_string(),
            serde_json::json!({
                "type": "user",
                "message": {
                    "role": "user",
                    "content": [
                        { "type": "tool_result", "tool_use_id": "tu1", "is_error": true, "content": "failed" }
                    ]
                }
            })
            .to_string(),
        ]
        .join("\n");
        std::fs::write(&transcript, lines).unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj_dir = dir.join("proj");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-1",
                issue_summary: "Test",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "sf-1",
                worktree_path: "/tmp/sf-1",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        assert!(ingest_transcript_file(
            &conn,
            task.id,
            "workflow_step_0",
            &transcript
        ));
        let tel = db::get_step_telemetry(&conn, task.id, "workflow_step_0")
            .unwrap()
            .unwrap();
        assert!(tel.mcp_used);
        assert_eq!(tel.skills.len(), 3);
        assert!(
            tel.skills
                .iter()
                .any(|s| s.name == "grill-me" && s.trigger == "invoked")
        );
        assert!(
            tel.skills
                .iter()
                .any(|s| s.name == "commit" && s.trigger == "invoked" && s.failed)
        );
        assert!(
            tel.skills
                .iter()
                .any(|s| s.name == "modern-web" && s.trigger == "auto")
        );
    }

    fn setup_test_db(dir: &std::path::Path) -> (rusqlite::Connection, i64) {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj_dir = dir.join("proj");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-2",
                issue_summary: "Telemetry test",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "sf-2",
                worktree_path: "/tmp/sf-2",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        (conn, task.id)
    }

    #[test]
    fn test_read_chunked_body_multi_chunk_hex_case_extensions_and_lf_vs_crlf() {
        let raw = b"5;ext=1\r\nhello\r\n1;foo=bar;baz\n \nA\r\n0123456789\r\n0\r\nX-Trailer: ignored\r\n\r\n";
        let mut reader = BufReader::new(std::io::Cursor::new(raw));
        assert_eq!(read_chunked_body(&mut reader), b"hello 0123456789");
    }

    #[test]
    fn test_read_chunked_body_malformed_truncated_and_empty_inputs() {
        let mut r_empty = BufReader::new(std::io::Cursor::new(b""));
        assert_eq!(
            read_chunked_body_with_limit(&mut r_empty, MAX_TELEMETRY_BODY_BYTES),
            ChunkedBodyOutcome::Incomplete
        );

        let mut r_zero = BufReader::new(std::io::Cursor::new(b"0\r\n\r\n"));
        assert_eq!(
            read_chunked_body_with_limit(&mut r_zero, MAX_TELEMETRY_BODY_BYTES),
            ChunkedBodyOutcome::Ok(Vec::new())
        );
        let mut r_zero2 = BufReader::new(std::io::Cursor::new(b"0\r\n\r\n"));
        assert_eq!(read_chunked_body(&mut r_zero2), b"");

        let mut r_bad_hex = BufReader::new(std::io::Cursor::new(b"3\r\nabc\r\nxyz\r\n"));
        assert_eq!(
            read_chunked_body_with_limit(&mut r_bad_hex, MAX_TELEMETRY_BODY_BYTES),
            ChunkedBodyOutcome::Incomplete
        );
        let mut r_bad_hex2 = BufReader::new(std::io::Cursor::new(b"3\r\nabc\r\nxyz\r\n"));
        assert_eq!(read_chunked_body(&mut r_bad_hex2), b"");

        let mut r_trunc = BufReader::new(std::io::Cursor::new(b"3\r\nabc\r\n5\r\nhi"));
        assert_eq!(
            read_chunked_body_with_limit(&mut r_trunc, MAX_TELEMETRY_BODY_BYTES),
            ChunkedBodyOutcome::Incomplete
        );
        let mut r_trunc2 = BufReader::new(std::io::Cursor::new(b"3\r\nabc\r\n5\r\nhi"));
        assert_eq!(read_chunked_body(&mut r_trunc2), b"");

        let mut r_bad_utf8 = BufReader::new(std::io::Cursor::new(&[0xff, b'\n'][..]));
        assert_eq!(
            read_chunked_body_with_limit(&mut r_bad_utf8, MAX_TELEMETRY_BODY_BYTES),
            ChunkedBodyOutcome::Incomplete
        );
    }

    #[test]
    fn test_parse_query_decodes_params_spaces_and_edge_cases() {
        assert!(parse_query("").is_empty());

        let basic = parse_query("task_id=42&step_key=workflow_step_1");
        assert_eq!(basic.get("task_id").map(String::as_str), Some("42"));
        assert_eq!(
            basic.get("step_key").map(String::as_str),
            Some("workflow_step_1")
        );

        let encoded = parse_query("q=hello+world%2Ftest&flag");
        assert_eq!(
            encoded.get("q").map(String::as_str),
            Some("hello world/test")
        );
        assert_eq!(encoded.get("flag").map(String::as_str), Some(""));

        let dup = parse_query("k=first&k=second");
        assert_eq!(dup.get("k").map(String::as_str), Some("second"));
    }

    #[test]
    fn test_is_builtin_slash_command_exact_and_case_sensitive() {
        for cmd in ["help", "clear", "terminal-setup", "compact", "export"] {
            assert!(is_builtin_slash_command(cmd), "expected builtin for {cmd}");
        }
        for cmd in ["/help", "HELP", "grill-me", "commit", ""] {
            assert!(
                !is_builtin_slash_command(cmd),
                "expected non-builtin for {cmd}"
            );
        }
    }

    #[test]
    fn test_extract_skill_from_path_variants_and_boundaries() {
        assert_eq!(
            extract_skill_from_path(r"C:\Users\u\.claude\skills\grill-me\SKILL.md").as_deref(),
            Some("grill-me")
        );
        assert_eq!(
            extract_skill_from_path("/home/u/.claude/skills/review.md").as_deref(),
            Some("review")
        );
        assert_eq!(extract_skill_from_path("/SKILL.md"), None);
        assert_eq!(extract_skill_from_path("/home/u/.claude/skills"), None);
        assert_eq!(extract_skill_from_path("/home/u/.claude/skills/"), None);
        assert_eq!(extract_skill_from_path(""), None);
    }

    #[test]
    fn test_extract_command_name_tag_utf8_and_malformed() {
        assert_eq!(
            extract_command_name_tag("🚀 <command-name> /grill-me </command-name> 日本語")
                .as_deref(),
            Some("grill-me")
        );
        assert_eq!(
            extract_command_name_tag(
                "<command-name>first</command-name><command-name>second</command-name>"
            )
            .as_deref(),
            Some("first")
        );
        assert_eq!(extract_command_name_tag("<command-name>unclosed"), None);
        assert_eq!(
            extract_command_name_tag("<command-name>  /  </command-name>"),
            None
        );
        assert_eq!(extract_command_name_tag("no tags"), None);
    }

    #[test]
    fn test_otlp_attr_str_handles_string_int_bool_and_missing() {
        let attrs = vec![
            serde_json::json!({ "key": "s", "value": { "stringValue": "abc" } }),
            serde_json::json!({ "key": "i_str", "value": { "intValue": "42" } }),
            serde_json::json!({ "key": "i_num", "value": { "intValue": 42 } }),
            serde_json::json!({ "key": "b_false", "value": { "boolValue": false } }),
            serde_json::json!({ "key": "b_true", "value": { "boolValue": true } }),
            serde_json::json!({ "key": "d_num", "value": { "doubleValue": 1.5 } }),
            serde_json::json!({ "key": "null_val", "value": { "stringValue": null } }),
        ];

        assert_eq!(otlp_attr_str(&attrs, "s").as_deref(), Some("abc"));
        assert_eq!(otlp_attr_str(&attrs, "i_str").as_deref(), Some("42"));
        assert_eq!(otlp_attr_str(&attrs, "i_num").as_deref(), Some("42"));
        assert_eq!(otlp_attr_str(&attrs, "b_false").as_deref(), Some("false"));
        assert_eq!(otlp_attr_str(&attrs, "b_true").as_deref(), Some("true"));
        assert_eq!(otlp_attr_str(&attrs, "d_num").as_deref(), Some("1.5"));
        assert_eq!(otlp_attr_str(&attrs, "null_val"), None);
        assert_eq!(otlp_attr_str(&attrs, "missing"), None);
    }

    #[test]
    fn test_process_otlp_metrics_cumulative_delta_and_guards() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());

        assert!(process_otlp_metrics(&conn, b"not-json").is_empty());

        // Missing/non-numeric task_id, empty step_key, non-matching metric, zero/negative cost are ignored
        let ignored_payload = serde_json::json!({
            "resourceMetrics": [
                {
                    "resource": { "attributes": [
                        { "key": "sf.task_id", "value": { "stringValue": "not-a-number" } },
                        { "key": "sf.step_key", "value": { "stringValue": "s0" } }
                    ]},
                    "scopeMetrics": []
                },
                {
                    "resource": { "attributes": [
                        { "key": "sf.task_id", "value": { "intValue": task_id } },
                        { "key": "sf.step_key", "value": { "stringValue": "" } }
                    ]},
                    "scopeMetrics": [{ "metrics": [{
                        "name": "claude_code.cost.usage",
                        "sum": { "aggregationTemporality": 1, "dataPoints": [{ "asDouble": 1.0 }] }
                    }]}]
                },
                {
                    "resource": { "attributes": [
                        { "key": "sf.task_id", "value": { "intValue": task_id } },
                        { "key": "sf.step_key", "value": { "stringValue": "s0" } }
                    ]},
                    "scopeMetrics": [{ "metrics": [
                        {
                            "name": "claude_code.token.usage",
                            "sum": { "aggregationTemporality": 2, "dataPoints": [{ "asDouble": 9.0 }] }
                        },
                        {
                            "name": "claude_code.cost.usage",
                            "sum": { "aggregationTemporality": 2, "dataPoints": [{ "asDouble": -0.5 }] }
                        }
                    ]}]
                }
            ]
        });
        assert!(
            process_otlp_metrics(&conn, &serde_json::to_vec(&ignored_payload).unwrap()).is_empty()
        );

        // Cumulative (temporality=2): sums asDouble + numeric asInt + string asInt, ignores empty session.id
        let cumulative_1 = serde_json::json!({
            "resourceMetrics": [{
                "resource": { "attributes": [
                    { "key": "sf.task_id", "value": { "intValue": task_id } },
                    { "key": "sf.step_key", "value": { "stringValue": "s0" } }
                ]},
                "scopeMetrics": [{ "metrics": [{
                    "name": "claude_code.cost.usage",
                    "sum": {
                        "aggregationTemporality": 2,
                        "dataPoints": [
                            { "attributes": [{ "key": "session.id", "value": { "stringValue": "" } }], "asDouble": 0.25 },
                            { "attributes": [{ "key": "session.id", "value": { "stringValue": "sess-1" } }], "asInt": 0 },
                            { "asDouble": 0.25 }
                        ]
                    }
                }]}]
            }]
        });
        let updated = process_otlp_metrics(&conn, &serde_json::to_vec(&cumulative_1).unwrap());
        assert_eq!(updated, vec![(task_id, "s0".to_string())]);
        let tel = db::get_step_telemetry(&conn, task_id, "s0")
            .unwrap()
            .unwrap();
        assert!((tel.cost_usd - 0.50).abs() < 1e-9);
        assert_eq!(tel.claude_session_id.as_deref(), Some("sess-1"));

        // Lower cumulative keeps MAX(0.50, 0.30) == 0.50
        let cumulative_lower = serde_json::json!({
            "resourceMetrics": [{
                "resource": { "attributes": [
                    { "key": "sf.task_id", "value": { "stringValue": task_id.to_string() } },
                    { "key": "sf.step_key", "value": { "stringValue": "s0" } }
                ]},
                "scopeMetrics": [{ "metrics": [{
                    "name": "claude_code.cost.usage",
                    "sum": { "aggregationTemporality": 2, "dataPoints": [{ "asDouble": 0.30 }] }
                }]}]
            }]
        });
        assert_eq!(
            process_otlp_metrics(&conn, &serde_json::to_vec(&cumulative_lower).unwrap()),
            vec![(task_id, "s0".to_string())]
        );
        let tel = db::get_step_telemetry(&conn, task_id, "s0")
            .unwrap()
            .unwrap();
        assert!((tel.cost_usd - 0.50).abs() < 1e-9);

        // Delta (temporality=1) adds 0.25 -> 0.75 (testing string asInt + asDouble)
        let delta = serde_json::json!({
            "resourceMetrics": [{
                "resource": { "attributes": [
                    { "key": "sf.task_id", "value": { "intValue": task_id } },
                    { "key": "sf.step_key", "value": { "stringValue": "s0" } }
                ]},
                "scopeMetrics": [{ "metrics": [{
                    "name": "claude_code.cost.usage",
                    "sum": {
                        "aggregationTemporality": 1,
                        "dataPoints": [
                            { "asDouble": 0.25 },
                            { "asInt": "0" }
                        ]
                    }
                }]}]
            }]
        });
        process_otlp_metrics(&conn, &serde_json::to_vec(&delta).unwrap());
        let tel = db::get_step_telemetry(&conn, task_id, "s0")
            .unwrap()
            .unwrap();
        assert!((tel.cost_usd - 0.75).abs() < 1e-9);
    }

    #[test]
    fn test_process_otlp_logs_mcp_skill_and_bool_success() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());

        let payload = serde_json::json!({
            "resourceLogs": [
                {
                    "resource": { "attributes": [
                        { "key": "sf.task_id", "value": { "intValue": task_id } },
                        { "key": "sf.step_key", "value": { "stringValue": "" } }
                    ]},
                    "scopeLogs": [{ "logRecords": [{
                        "attributes": [{ "key": "tool_name", "value": { "stringValue": "mcp__ignored" } }]
                    }]}]
                },
                {
                    "resource": { "attributes": [
                        { "key": "sf.task_id", "value": { "intValue": task_id } },
                        { "key": "sf.step_key", "value": { "stringValue": "s1" } }
                    ]},
                    "scopeLogs": [{ "logRecords": [
                        {
                            "attributes": [
                                { "key": "session.id", "value": { "stringValue": "" } },
                                { "key": "tool_name", "value": { "stringValue": "mcp__github__list_prs" } }
                            ]
                        },
                        {
                            "attributes": [
                                { "key": "session.id", "value": { "stringValue": "sess-real" } },
                                { "key": "tool_name", "value": { "stringValue": "Skill" } },
                                { "key": "skill", "value": { "stringValue": "/review" } },
                                { "key": "success", "value": { "boolValue": false } }
                            ]
                        },
                        {
                            "attributes": [
                                { "key": "tool_name", "value": { "stringValue": "Skill" } },
                                { "key": "skill_name", "value": { "stringValue": "deploy" } },
                                { "key": "success", "value": { "stringValue": "false" } }
                            ]
                        }
                    ]}]
                }
            ]
        });

        let updated = process_otlp_logs(&conn, &serde_json::to_vec(&payload).unwrap());
        assert_eq!(updated.len(), 3);

        let tel = db::get_step_telemetry(&conn, task_id, "s1")
            .unwrap()
            .unwrap();
        assert!(tel.mcp_used);
        assert_eq!(tel.claude_session_id.as_deref(), Some("sess-real"));
        assert!(
            tel.skills
                .iter()
                .any(|s| s.name == "review" && s.trigger == "invoked" && s.failed)
        );
        assert!(
            tel.skills
                .iter()
                .any(|s| s.name == "deploy" && s.trigger == "invoked" && s.failed)
        );
    }

    #[test]
    fn test_process_hook_payload_prompts_tools_and_transcript() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());

        let mut bad_params = HashMap::new();
        bad_params.insert("task_id".to_string(), "abc".to_string());
        bad_params.insert("step_key".to_string(), "s2".to_string());
        assert_eq!(process_hook_payload(&conn, &bad_params, b"{}"), None);

        let mut empty_step_params = HashMap::new();
        empty_step_params.insert("task_id".to_string(), task_id.to_string());
        empty_step_params.insert("step_key".to_string(), String::new());
        assert_eq!(process_hook_payload(&conn, &empty_step_params, b"{}"), None);

        let mut params = HashMap::new();
        params.insert("task_id".to_string(), task_id.to_string());
        params.insert("step_key".to_string(), "s2".to_string());

        // Leading slash command
        assert_eq!(
            process_hook_payload(
                &conn,
                &params,
                serde_json::to_vec(&serde_json::json!({
                    "hook_event_name": "UserPromptSubmit",
                    "session_id": "",
                    "prompt": "/grill-me: check this"
                }))
                .unwrap()
                .as_slice()
            ),
            Some((task_id, "s2".to_string()))
        );

        // Inline slash command (records commit, ignores /help and /path/to/file)
        assert_eq!(
            process_hook_payload(
                &conn,
                &params,
                serde_json::to_vec(&serde_json::json!({
                    "hook_event_name": "UserPromptSubmit",
                    "session_id": "hook-sess",
                    "prompt": "please run /commit, and /help or /path/to/file"
                }))
                .unwrap()
                .as_slice()
            ),
            Some((task_id, "s2".to_string()))
        );

        // PreToolUse Skill via command field
        process_hook_payload(
            &conn,
            &params,
            serde_json::to_vec(&serde_json::json!({
                "hook_event_name": "PreToolUse",
                "tool_name": "Skill",
                "tool_input": { "command": "/tdd" }
            }))
            .unwrap()
            .as_slice(),
        );

        // PostToolUseFailure Read on SKILL.md -> auto + failed
        process_hook_payload(
            &conn,
            &params,
            serde_json::to_vec(&serde_json::json!({
                "hook_event_name": "PostToolUseFailure",
                "tool_name": "Read",
                "tool_input": { "file_path": "/repo/.claude/skills/rust-check/SKILL.md" }
            }))
            .unwrap()
            .as_slice(),
        );

        // PostToolUse mcp__slack__post
        process_hook_payload(
            &conn,
            &params,
            serde_json::to_vec(&serde_json::json!({
                "hook_event_name": "PostToolUse",
                "tool_name": "mcp__slack__post"
            }))
            .unwrap()
            .as_slice(),
        );

        // Stop with transcript_path
        let transcript = tmp.path().join("stop.jsonl");
        std::fs::write(
            &transcript,
            serde_json::json!({
                "type": "user",
                "message": { "role": "user", "content": "<command-name>finish</command-name>" }
            })
            .to_string(),
        )
        .unwrap();
        assert_eq!(
            process_hook_payload(
                &conn,
                &params,
                serde_json::to_vec(&serde_json::json!({
                    "hook_event_name": "Stop",
                    "transcript_path": transcript.to_str().unwrap()
                }))
                .unwrap()
                .as_slice()
            ),
            Some((task_id, "s2".to_string()))
        );

        let tel = db::get_step_telemetry(&conn, task_id, "s2")
            .unwrap()
            .unwrap();
        assert_eq!(tel.claude_session_id.as_deref(), Some("hook-sess"));
        assert!(tel.mcp_used);
        assert!(tel.skills.iter().any(|s| s.name == "grill-me"));
        assert!(tel.skills.iter().any(|s| s.name == "commit"));
        assert!(tel.skills.iter().any(|s| s.name == "tdd"));
        assert!(tel.skills.iter().any(|s| s.name == "finish"));
        assert!(!tel.skills.iter().any(|s| s.name == "help"));
        assert!(
            tel.skills
                .iter()
                .any(|s| s.name == "rust-check" && s.trigger == "auto" && s.failed)
        );
    }

    #[test]
    fn test_transcript_matches_cwd_exact_line_limit_and_missing() {
        let tmp = crate::test_support::tempdir().unwrap();
        let dir = tmp.path();

        assert!(!transcript_matches_cwd(
            &dir.join("missing.jsonl"),
            "/tmp/wt-1",
            "/tmp/wt-1"
        ));

        let exact = dir.join("exact.jsonl");
        std::fs::write(&exact, "{\"cwd\":\"/tmp/wt-1\"}\n").unwrap();
        assert!(transcript_matches_cwd(&exact, "/tmp/wt-1", "/canon/wt-1"));
        assert!(transcript_matches_cwd(&exact, "/other", "/tmp/wt-1"));

        let prefix_and_subdir = dir.join("other.jsonl");
        std::fs::write(
            &prefix_and_subdir,
            "{\"cwd\":\"/tmp/wt-10\"}\n{\"cwd\":\"/tmp/wt-1/packages/a\"}\n",
        )
        .unwrap();
        assert!(!transcript_matches_cwd(
            &prefix_and_subdir,
            "/tmp/wt-1",
            "/tmp/wt-1"
        ));

        // Line 15 match (after 14 malformed/non-cwd lines) succeeds; line 16 fails
        let mut lines_15: Vec<String> = (0..14).map(|_| "not-json".to_string()).collect();
        lines_15.push("{\"cwd\":\"/tmp/wt-1\"}".to_string());
        let p15 = dir.join("line15.jsonl");
        std::fs::write(&p15, lines_15.join("\n")).unwrap();
        assert!(transcript_matches_cwd(&p15, "/tmp/wt-1", "/tmp/wt-1"));

        let mut lines_16: Vec<String> =
            (0..15).map(|_| "{\"type\":\"ping\"}".to_string()).collect();
        lines_16.push("{\"cwd\":\"/tmp/wt-1\"}".to_string());
        let p16 = dir.join("line16.jsonl");
        std::fs::write(&p16, lines_16.join("\n")).unwrap();
        assert!(!transcript_matches_cwd(&p16, "/tmp/wt-1", "/tmp/wt-1"));
    }

    #[test]
    fn test_ingest_transcript_file_malformed_utf8_missing_and_duplicates() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());

        assert!(!ingest_transcript_file(
            &conn,
            task_id,
            "s3",
            &tmp.path().join("nope.jsonl")
        ));

        let bad_utf8 = tmp.path().join("bad_utf8.jsonl");
        std::fs::write(&bad_utf8, [0xff, 0xfe, b'\n']).unwrap();
        assert!(!ingest_transcript_file(&conn, task_id, "s3", &bad_utf8));

        let transcript = tmp.path().join("mixed.jsonl");
        let content = [
            "".to_string(),
            "not-valid-json".to_string(),
            serde_json::json!({
                "type": "assistant",
                "message": {
                    "content": [
                        { "type": "text", "text": "💡 <command-name>plan</command-name>" },
                        { "type": "tool_use", "id": "r1", "name": "Read", "input": { "file_path": "/u/.claude/skills/plan/SKILL.md" } },
                        { "type": "tool_result", "tool_use_id": "r1", "is_error": true },
                        { "type": "tool_result", "tool_use_id": "unknown-id", "is_error": true }
                    ]
                }
            })
            .to_string(),
        ]
        .join("\n");
        std::fs::write(&transcript, content).unwrap();

        assert!(ingest_transcript_file(&conn, task_id, "s3", &transcript));
        // Re-ingesting an unchanged file via incremental tailing sees no new bytes
        assert!(!ingest_transcript_file(&conn, task_id, "s3", &transcript));
        // Fresh tailer re-ingesting must not duplicate or downgrade invoked/failed
        let mut fresh_tailer = TranscriptTailer::new(8);
        let events = fresh_tailer.read_delta(task_id, "s3", &transcript);
        assert!(apply_transcript_events(&conn, task_id, "s3", &events));

        let tel = db::get_step_telemetry(&conn, task_id, "s3")
            .unwrap()
            .unwrap();
        assert_eq!(tel.skills.len(), 1);
        assert_eq!(tel.skills[0].name, "plan");
        assert_eq!(tel.skills[0].trigger, "invoked");
        assert!(tel.skills[0].failed);
    }

    #[test]
    fn test_ingest_transcript_with_subagents_aggregates_jsonl_only() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());

        let main_transcript = tmp.path().join("sess.jsonl");
        std::fs::write(
            &main_transcript,
            serde_json::json!({ "type": "user", "message": { "content": "hello" } }).to_string(),
        )
        .unwrap();

        let subagents_dir = tmp.path().join("sess").join("subagents");
        std::fs::create_dir_all(&subagents_dir).unwrap();
        std::fs::write(
            subagents_dir.join("agent-1.jsonl"),
            serde_json::json!({
                "type": "assistant",
                "message": {
                    "content": [
                        { "type": "tool_use", "id": "s1", "name": "Skill", "input": { "skill": "verify" } },
                        { "type": "tool_use", "id": "m1", "name": "mcp__github__get_pr", "input": {} }
                    ]
                }
            })
            .to_string(),
        )
        .unwrap();
        std::fs::write(
            subagents_dir.join("readme.txt"),
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "x", "name": "Skill", "input": { "skill": "ignored" } }] }
            })
            .to_string(),
        )
        .unwrap();

        assert!(ingest_transcript_with_subagents(
            &conn,
            task_id,
            "s4",
            &main_transcript
        ));

        let tel = db::get_step_telemetry(&conn, task_id, "s4")
            .unwrap()
            .unwrap();
        assert!(tel.mcp_used);
        assert_eq!(tel.skills.len(), 1);
        assert_eq!(tel.skills[0].name, "verify");
    }

    #[test]
    fn test_ingest_worktree_transcripts_in_dir_hermetic_since_filter() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());

        let wt_dir = tmp.path().join("worktree-alpha");
        std::fs::create_dir_all(&wt_dir).unwrap();
        let wt_str = wt_dir.to_str().unwrap();
        let encoded_wt = wt_str.replace('/', "-");

        let projects_dir = tmp.path().join("claude_projects");
        let encoded_proj_dir = projects_dir.join(&encoded_wt);
        let other_proj_dir = projects_dir.join("other");
        std::fs::create_dir_all(&encoded_proj_dir).unwrap();
        std::fs::create_dir_all(&other_proj_dir).unwrap();

        // Recent transcript in matching directory
        std::fs::write(
            encoded_proj_dir.join("sess-recent.jsonl"),
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "1", "name": "Skill", "input": { "skill": "recent-skill" } }] }
            })
            .to_string(),
        )
        .unwrap();

        // Old transcript in matching directory (mtime backdated 120s -> excluded by since cutoff)
        let old_file = encoded_proj_dir.join("sess-old.jsonl");
        {
            let f = std::fs::File::create(&old_file).unwrap();
            use std::io::Write as _;
            writeln!(
                &f,
                "{}",
                serde_json::json!({
                    "type": "assistant",
                    "message": { "content": [{ "type": "tool_use", "id": "2", "name": "Skill", "input": { "skill": "old-skill" } }] }
                })
            )
            .unwrap();
            f.set_modified(std::time::SystemTime::now() - std::time::Duration::from_secs(120))
                .unwrap();
        }

        // Non-jsonl file ignored
        std::fs::write(
            encoded_proj_dir.join("notes.txt"),
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "3", "name": "Skill", "input": { "skill": "txt-skill" } }] }
            })
            .to_string(),
        )
        .unwrap();

        // Other directory with matching cwd -> included
        std::fs::write(
            other_proj_dir.join("cwd-match.jsonl"),
            [
                serde_json::json!({ "cwd": wt_str }).to_string(),
                serde_json::json!({
                    "type": "assistant",
                    "message": { "content": [{ "type": "tool_use", "id": "4", "name": "mcp__slack__send", "input": {} }] }
                })
                .to_string(),
            ]
            .join("\n"),
        )
        .unwrap();

        // Other directory with non-matching cwd -> excluded
        std::fs::write(
            other_proj_dir.join("wrong-cwd.jsonl"),
            [
                serde_json::json!({ "cwd": "/tmp/somewhere-else" }).to_string(),
                serde_json::json!({
                    "type": "assistant",
                    "message": { "content": [{ "type": "tool_use", "id": "5", "name": "Skill", "input": { "skill": "wrong-cwd-skill" } }] }
                })
                .to_string(),
            ]
            .join("\n"),
        )
        .unwrap();

        let changed = ingest_worktree_transcripts_in_dir(
            &conn,
            task_id,
            "workflow_step_0",
            &projects_dir,
            wt_str,
            std::time::SystemTime::now(),
        );
        assert!(changed);

        let tel = db::get_step_telemetry(&conn, task_id, "workflow_step_0")
            .unwrap()
            .unwrap();
        assert!(tel.mcp_used);
        assert!(tel.claude_session_id.is_some());
        assert!(tel.skills.iter().any(|s| s.name == "recent-skill"));
        assert!(!tel.skills.iter().any(|s| s.name == "old-skill"));
        assert!(!tel.skills.iter().any(|s| s.name == "txt-skill"));
        assert!(!tel.skills.iter().any(|s| s.name == "wrong-cwd-skill"));
    }

    #[test]
    fn test_transcript_tailer_incremental_append_and_cross_chunk_tool_result() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());
        let path = tmp.path().join("inc.jsonl");

        let line1 = format!(
            "{}\n",
            serde_json::json!({
                "type": "assistant",
                "message": {
                    "content": [
                        { "type": "tool_use", "id": "tu1", "name": "Skill", "input": { "skill": "commit" } }
                    ]
                }
            })
        );
        std::fs::write(&path, &line1).unwrap();

        let mut tailer = TranscriptTailer::new(16);
        let ev1 = tailer.read_delta(task_id, "s_inc", &path);
        assert!(apply_transcript_events(&conn, task_id, "s_inc", &ev1));

        // Overwrite prefix bytes 0..line1.len() with equal-length padding and append line2
        let decoy = format!("{}\n", " ".repeat(line1.len() - 1));
        assert_eq!(decoy.len(), line1.len());
        let line2 = format!(
            "{}\n",
            serde_json::json!({
                "type": "user",
                "message": {
                    "content": [
                        { "type": "tool_result", "tool_use_id": "tu1", "is_error": true }
                    ]
                }
            })
        );
        std::fs::write(&path, format!("{decoy}{line2}")).unwrap();

        let ev2 = tailer.read_delta(task_id, "s_inc", &path);
        assert_eq!(ev2.len(), 1);
        assert!(apply_transcript_events(&conn, task_id, "s_inc", &ev2));

        let tel = db::get_step_telemetry(&conn, task_id, "s_inc")
            .unwrap()
            .unwrap();
        assert_eq!(tel.skills.len(), 1);
        assert_eq!(tel.skills[0].name, "commit");
        assert!(tel.skills[0].failed);
    }

    #[test]
    fn test_transcript_tailer_partial_line_deferred_until_newline() {
        let tmp = crate::test_support::tempdir().unwrap();
        let path = tmp.path().join("partial.jsonl");

        let full_line = format!(
            "{}\n",
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "p1", "name": "Skill", "input": { "skill": "tdd" } }] }
            })
        );
        let split_at = full_line.len() / 2;
        std::fs::write(&path, &full_line[..split_at]).unwrap();

        let mut tailer = TranscriptTailer::new(16);
        let ev1 = tailer.read_delta(1, "s_part", &path);
        assert!(ev1.is_empty());

        std::fs::write(&path, &full_line).unwrap();
        let ev2 = tailer.read_delta(1, "s_part", &path);
        assert_eq!(
            ev2,
            vec![TranscriptEvent::RecordSkill {
                name: "tdd".to_string(),
                trigger: "invoked",
                failed: false,
            }]
        );
    }

    #[test]
    fn test_transcript_tailer_shrink_and_rotation_resets_offset() {
        let tmp = crate::test_support::tempdir().unwrap();
        let path = tmp.path().join("rotate.jsonl");
        let mut tailer = TranscriptTailer::new(16);

        let initial = format!(
            "{}\n{}\n",
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "tu_old", "name": "Skill", "input": { "skill": "old" } }] }
            }),
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "tu_pad", "name": "mcp__x", "input": {} }] }
            }),
        );
        std::fs::write(&path, &initial).unwrap();
        let ev1 = tailer.read_delta(1, "s_rot", &path);
        assert_eq!(ev1.len(), 2);

        // Shrink file (shorter than prior offset) -> must reset offset=0 and clear skill_tool_uses
        let shrunk = format!(
            "{}\n",
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [
                    { "type": "tool_result", "tool_use_id": "tu_old", "is_error": true },
                    { "type": "tool_use", "id": "tu_new", "name": "Skill", "input": { "skill": "new-skill" } }
                ] }
            })
        );
        assert!(shrunk.len() < initial.len());
        std::fs::write(&path, &shrunk).unwrap();
        let ev2 = tailer.read_delta(1, "s_rot", &path);
        assert_eq!(
            ev2,
            vec![TranscriptEvent::RecordSkill {
                name: "new-skill".to_string(),
                trigger: "invoked",
                failed: false,
            }]
        );

        // Inode rotation (same or larger file via atomic rename) -> must also reset offset=0
        let rotated_tmp = tmp.path().join("rotate.tmp");
        let rotated_content = format!(
            "{}\n{}\n",
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "tu_r", "name": "Skill", "input": { "skill": "rotated" } }] }
            }),
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "tu_r2", "name": "mcp__y", "input": {} }] }
            }),
        );
        std::fs::write(&rotated_tmp, &rotated_content).unwrap();
        std::fs::rename(&rotated_tmp, &path).unwrap();
        let ev3 = tailer.read_delta(1, "s_rot", &path);
        assert_eq!(ev3.len(), 2);
    }

    #[test]
    fn test_read_chunked_body_enforces_16mib_cap_without_oom() {
        let mut exact_reader =
            BufReader::new(std::io::Cursor::new(b"4\r\nabcd\r\n4\r\nefgh\r\n0\r\n\r\n"));
        assert_eq!(
            read_chunked_body_with_limit(&mut exact_reader, 8),
            ChunkedBodyOutcome::Ok(b"abcdefgh".to_vec())
        );

        let mut overflow_reader = BufReader::new(std::io::Cursor::new(
            b"5\r\nabcde\r\n4\r\nfghi\r\n0\r\n\r\n",
        ));
        assert_eq!(
            read_chunked_body_with_limit(&mut overflow_reader, 8),
            ChunkedBodyOutcome::PayloadTooLarge
        );

        // Single huge chunk header (> 16 MiB) must immediately reject without allocating 16 MiB+
        let mut huge_reader = BufReader::new(std::io::Cursor::new(b"1000001\r\n"));
        assert_eq!(
            read_chunked_body_with_limit(&mut huge_reader, MAX_TELEMETRY_BODY_BYTES),
            ChunkedBodyOutcome::PayloadTooLarge
        );
        let mut huge_reader2 = BufReader::new(std::io::Cursor::new(b"ffffffff\r\n"));
        assert!(read_chunked_body(&mut huge_reader2).is_empty());

        // Truncated / missing terminator / invalid hex -> Incomplete
        let mut truncated_chunk =
            BufReader::new(std::io::Cursor::new(b"4\r\nabcd\r\n64\r\npartial"));
        assert_eq!(
            read_chunked_body_with_limit(&mut truncated_chunk, 1024),
            ChunkedBodyOutcome::Incomplete
        );
        let mut missing_end_crlf = BufReader::new(std::io::Cursor::new(b"4\r\nabcd\r\n0\r\n"));
        assert_eq!(
            read_chunked_body_with_limit(&mut missing_end_crlf, 1024),
            ChunkedBodyOutcome::Incomplete
        );
        let mut bad_hex = BufReader::new(std::io::Cursor::new(b"zz\r\n"));
        assert_eq!(
            read_chunked_body_with_limit(&mut bad_hex, 1024),
            ChunkedBodyOutcome::Incomplete
        );
    }

    #[cfg(unix)]
    #[test]
    fn test_telemetry_server_read_timeout_drops_stalled_client() {
        use std::os::unix::net::UnixStream;

        let (tx, rx) = mpsc::channel::<HttpRequest>();
        let pool_tx = spawn_telemetry_worker_pool::<UnixStream, _>(
            Duration::from_millis(80),
            1,
            4,
            move |req| {
                let _ = tx.send(req);
            },
        );

        let (mut stalled_client, stalled_server) = UnixStream::pair().unwrap();
        stalled_client
            .write_all(b"POST /hooks HTTP/1.1\r\n")
            .unwrap();
        stalled_client.flush().unwrap();
        assert!(dispatch_stream_or_503(&pool_tx, stalled_server));

        let mut buf = [0u8; 64];
        let _ = stalled_client.set_read_timeout(Some(Duration::from_secs(2)));
        // Server should time out and close connection without dispatching or sending 200 OK
        let read_res = stalled_client.read(&mut buf);
        assert!(matches!(read_res, Ok(0) | Err(_)));
        assert!(rx.try_recv().is_err());

        // Subsequent normal request succeeds on the same worker
        let (mut ok_client, ok_server) = UnixStream::pair().unwrap();
        ok_client
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        ok_client
            .write_all(b"POST /hooks HTTP/1.1\r\nContent-Length: 2\r\n\r\n{}")
            .unwrap();
        ok_client.flush().unwrap();
        assert!(dispatch_stream_or_503(&pool_tx, ok_server));
        let mut resp = String::new();
        ok_client.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        assert!(rx.recv_timeout(Duration::from_secs(1)).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn test_telemetry_server_bounded_worker_pool_and_queue_overflow() {
        use std::os::unix::net::UnixStream;

        let active = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let max_seen = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let (release_tx, release_rx) = mpsc::channel::<()>();
        let release_rx = Arc::new(Mutex::new(release_rx));

        let active_clone = Arc::clone(&active);
        let max_clone = Arc::clone(&max_seen);
        let (entered_tx, entered_rx) = mpsc::channel::<()>();

        let pool_tx = spawn_telemetry_worker_pool::<UnixStream, _>(
            Duration::from_secs(2),
            2,
            1,
            move |_req| {
                let cur = active_clone.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                max_clone.fetch_max(cur, std::sync::atomic::Ordering::SeqCst);
                let _ = entered_tx.send(());
                if let Ok(guard) = release_rx.lock() {
                    let _ = guard.recv();
                }
                active_clone.fetch_sub(1, std::sync::atomic::Ordering::SeqCst);
            },
        );

        // Hold both worker threads busy
        let mut active_clients = Vec::new();
        for _ in 0..2 {
            let (mut c, s) = UnixStream::pair().unwrap();
            c.write_all(b"POST /hooks HTTP/1.1\r\nContent-Length: 2\r\n\r\n{}")
                .unwrap();
            c.flush().unwrap();
            assert!(dispatch_stream_or_503(&pool_tx, s));
            active_clients.push(c);
            entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();
        }

        // Fill queue (capacity 1) and burst extra connections while workers remain blocked
        let mut burst_clients = Vec::new();
        for _ in 0..6 {
            let (mut c, s) = UnixStream::pair().unwrap();
            c.write_all(b"POST /hooks HTTP/1.1\r\nContent-Length: 2\r\n\r\n{}")
                .unwrap();
            c.flush().unwrap();
            assert!(dispatch_stream_or_503(&pool_tx, s));
            burst_clients.push(c);
        }

        // Verify at least one burst connection receives 503 immediately while workers are held
        let mut saw_503 = 0;
        let mut saw_200 = 0;
        let mut remaining_burst = Vec::new();
        for mut c in burst_clients {
            let _ = c.set_read_timeout(Some(Duration::from_millis(250)));
            let mut resp = String::new();
            // On Linux, closing a peer UnixStream with unread request bytes can surface ECONNRESET
            // after the 503 response bytes have already been appended to `resp`.
            let _ = c.read_to_string(&mut resp);
            if resp.starts_with("HTTP/1.1 503 Service Unavailable") {
                saw_503 += 1;
            } else if resp.starts_with("HTTP/1.1 200 OK") {
                saw_200 += 1;
            } else {
                remaining_burst.push(c);
            }
        }

        // Release held workers + any queued connections
        for _ in 0..8 {
            let _ = release_tx.send(());
        }

        for mut c in active_clients.into_iter().chain(remaining_burst) {
            let _ = c.set_read_timeout(Some(Duration::from_secs(2)));
            let mut resp = String::new();
            let _ = c.read_to_string(&mut resp);
            if resp.starts_with("HTTP/1.1 200 OK") {
                saw_200 += 1;
            } else if resp.starts_with("HTTP/1.1 503 Service Unavailable") {
                saw_503 += 1;
            }
        }

        assert!(max_seen.load(std::sync::atomic::Ordering::SeqCst) <= 2);
        assert!(saw_200 >= 2);
        assert!(saw_503 >= 1);
    }

    struct RecordingTelemetrySink {
        emitted: Mutex<Vec<db::StepTelemetry>>,
        conn_check: Option<Arc<Mutex<rusqlite::Connection>>>,
    }

    impl RecordingTelemetrySink {
        fn new() -> Self {
            Self {
                emitted: Mutex::new(Vec::new()),
                conn_check: None,
            }
        }

        fn asserting_lock_released(conn: Arc<Mutex<rusqlite::Connection>>) -> Self {
            Self {
                emitted: Mutex::new(Vec::new()),
                conn_check: Some(conn),
            }
        }
    }

    impl TelemetryEventSink for RecordingTelemetrySink {
        fn emit_telemetry_updated(&self, telemetry: db::StepTelemetry) {
            if let Some(ref conn) = self.conn_check {
                assert!(
                    conn.try_lock().is_ok(),
                    "TelemetryStore DB lock must be released before emit_telemetry_updated"
                );
            }
            self.emitted.lock().unwrap().push(telemetry);
        }
    }

    #[test]
    fn test_dispatch_telemetry_request_emits_via_sink_and_releases_lock_before_emit() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());
        let conn_arc = Arc::new(Mutex::new(conn));
        let store = SqliteTelemetryStore(Arc::clone(&conn_arc));
        let sink = RecordingTelemetrySink::asserting_lock_released(Arc::clone(&conn_arc));

        let transcript = tmp.path().join("hook-stop.jsonl");
        std::fs::write(
            &transcript,
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "m1", "name": "mcp__github__list_prs", "input": {} }] }
            })
            .to_string(),
        )
        .unwrap();

        // 1. POST /hooks (UserPromptSubmit)
        dispatch_telemetry_request_with(
            &store,
            &sink,
            HttpRequest {
                method: "POST".to_string(),
                target: format!("/hooks?task_id={task_id}&step_key=s0"),
                body: serde_json::to_vec(&serde_json::json!({
                    "hook_event_name": "UserPromptSubmit",
                    "session_id": "sess-dispatch",
                    "prompt": "/grill-me"
                }))
                .unwrap(),
            },
        );
        // 2. POST /hooks (Stop with transcript_path)
        dispatch_telemetry_request_with(
            &store,
            &sink,
            HttpRequest {
                method: "POST".to_string(),
                target: format!("/hooks?task_id={task_id}&step_key=s0"),
                body: serde_json::to_vec(&serde_json::json!({
                    "hook_event_name": "Stop",
                    "transcript_path": transcript.to_str().unwrap()
                }))
                .unwrap(),
            },
        );
        // 3. POST /v1/metrics
        dispatch_telemetry_request_with(
            &store,
            &sink,
            HttpRequest {
                method: "POST".to_string(),
                target: "/v1/metrics".to_string(),
                body: serde_json::to_vec(&serde_json::json!({
                    "resourceMetrics": [{
                        "resource": { "attributes": [
                            { "key": "sf.task_id", "value": { "intValue": task_id } },
                            { "key": "sf.step_key", "value": { "stringValue": "s0" } }
                        ]},
                        "scopeMetrics": [{ "metrics": [{
                            "name": "claude_code.cost.usage",
                            "sum": { "aggregationTemporality": 1, "dataPoints": [{ "asDouble": 0.42 }] }
                        }]}]
                    }]
                }))
                .unwrap(),
            },
        );
        // 4. POST /v1/logs
        dispatch_telemetry_request_with(
            &store,
            &sink,
            HttpRequest {
                method: "POST".to_string(),
                target: "/v1/logs".to_string(),
                body: serde_json::to_vec(&serde_json::json!({
                    "resourceLogs": [{
                        "resource": { "attributes": [
                            { "key": "sf.task_id", "value": { "intValue": task_id } },
                            { "key": "sf.step_key", "value": { "stringValue": "s0" } }
                        ]},
                        "scopeLogs": [{ "logRecords": [{
                            "attributes": [
                                { "key": "tool_name", "value": { "stringValue": "Skill" } },
                                { "key": "skill", "value": { "stringValue": "verify" } }
                            ]
                        }]}]
                    }]
                }))
                .unwrap(),
            },
        );
        // 5. Unknown route & GET method -> no emit
        dispatch_telemetry_request_with(
            &store,
            &sink,
            HttpRequest {
                method: "GET".to_string(),
                target: "/hooks?task_id=1&step_key=s0".to_string(),
                body: Vec::new(),
            },
        );
        dispatch_telemetry_request_with(
            &store,
            &sink,
            HttpRequest {
                method: "POST".to_string(),
                target: "/unknown".to_string(),
                body: b"{}".to_vec(),
            },
        );

        let emitted = sink.emitted.lock().unwrap();
        assert_eq!(emitted.len(), 4);
        let last = emitted.last().unwrap();
        assert_eq!(last.task_id, task_id);
        assert_eq!(last.step_key, "s0");
        assert_eq!(last.claude_session_id.as_deref(), Some("sess-dispatch"));
        assert!(last.mcp_used);
        assert!((last.cost_usd - 0.42).abs() < 1e-9);
        assert!(last.skills.iter().any(|s| s.name == "grill-me"));
        assert!(last.skills.iter().any(|s| s.name == "verify"));
    }

    #[test]
    fn test_process_with_sink_helpers_emit_updated_telemetry() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());
        let sink = RecordingTelemetrySink::new();

        let mut params = HashMap::new();
        params.insert("task_id".to_string(), task_id.to_string());
        params.insert("step_key".to_string(), "s_direct".to_string());
        assert_eq!(
            process_hook_payload_with_sink(
                &conn,
                &params,
                serde_json::to_vec(&serde_json::json!({
                    "hook_event_name": "UserPromptSubmit",
                    "prompt": "/tdd"
                }))
                .unwrap()
                .as_slice(),
                &sink,
            ),
            Some((task_id, "s_direct".to_string()))
        );
        assert_eq!(
            process_otlp_metrics_with_sink(
                &conn,
                serde_json::to_vec(&serde_json::json!({
                    "resourceMetrics": [{
                        "resource": { "attributes": [
                            { "key": "sf.task_id", "value": { "intValue": task_id } },
                            { "key": "sf.step_key", "value": { "stringValue": "s_direct" } }
                        ]},
                        "scopeMetrics": [{ "metrics": [{
                            "name": "claude_code.cost.usage",
                            "sum": { "aggregationTemporality": 1, "dataPoints": [{ "asDouble": 0.1 }] }
                        }]}]
                    }]
                }))
                .unwrap()
                .as_slice(),
                &sink,
            ),
            vec![(task_id, "s_direct".to_string())]
        );
        assert_eq!(
            process_otlp_logs_with_sink(
                &conn,
                serde_json::to_vec(&serde_json::json!({
                    "resourceLogs": [{
                        "resource": { "attributes": [
                            { "key": "sf.task_id", "value": { "intValue": task_id } },
                            { "key": "sf.step_key", "value": { "stringValue": "s_direct" } }
                        ]},
                        "scopeLogs": [{ "logRecords": [{
                            "attributes": [{ "key": "tool_name", "value": { "stringValue": "mcp__slack__send" } }]
                        }]}]
                    }]
                }))
                .unwrap()
                .as_slice(),
                &sink,
            ),
            vec![(task_id, "s_direct".to_string())]
        );
        assert_eq!(sink.emitted.lock().unwrap().len(), 3);
    }

    #[test]
    fn test_write_claude_hooks_settings_uses_home_dir_and_url_encodes_step_key() {
        let tmp = crate::test_support::tempdir().unwrap();
        let path = write_claude_hooks_settings(tmp.path(), 45678, 99, "workflow/step:1").unwrap();
        assert_eq!(
            path,
            tmp.path()
                .join(".sfapp")
                .join("claude-hooks")
                .join("task-99-workflow_step_1.json")
        );
        let raw = std::fs::read_to_string(&path).unwrap();
        let parsed: Value = serde_json::from_str(&raw).unwrap();
        let hooks = parsed.get("hooks").and_then(Value::as_object).unwrap();
        for key in [
            "SessionStart",
            "UserPromptSubmit",
            "PreToolUse",
            "PostToolUse",
            "PostToolUseFailure",
            "SubagentStart",
            "Stop",
            "SessionEnd",
        ] {
            assert!(hooks.contains_key(key), "missing hook {key}");
        }
        assert!(
            raw.contains("http://127.0.0.1:45678/hooks?task_id=99&step_key=workflow%2Fstep%3A1")
        );
    }

    #[test]
    fn test_collect_worktree_transcripts_since_uses_explicit_home_dir() {
        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());
        let wt_dir = tmp.path().join("my-wt");
        std::fs::create_dir_all(&wt_dir).unwrap();
        let wt_str = wt_dir.to_str().unwrap();
        let encoded_wt = wt_str.replace('/', "-");

        let proj_dir = tmp.path().join(".claude").join("projects").join(encoded_wt);
        std::fs::create_dir_all(&proj_dir).unwrap();
        std::fs::write(
            proj_dir.join("sess-home.jsonl"),
            serde_json::json!({
                "type": "assistant",
                "message": { "content": [{ "type": "tool_use", "id": "s1", "name": "Skill", "input": { "skill": "explicit-home" } }] }
            })
            .to_string(),
        )
        .unwrap();

        let collected = collect_worktree_transcripts_since(
            task_id,
            "s0",
            tmp.path(),
            wt_str,
            std::time::SystemTime::now(),
        );
        assert_eq!(collected.len(), 1);
        assert!(apply_worktree_transcripts(&conn, task_id, "s0", &collected));
        assert!(!ingest_worktree_transcripts_since(
            &conn,
            task_id,
            "s0",
            tmp.path(),
            wt_str,
            std::time::SystemTime::now(),
        ));
        let tel = db::get_step_telemetry(&conn, task_id, "s0")
            .unwrap()
            .unwrap();
        assert!(tel.skills.iter().any(|s| s.name == "explicit-home"));
    }

    #[cfg(unix)]
    #[test]
    fn test_serve_connection_413_content_length_and_100_continue() {
        use std::os::unix::net::UnixStream;

        // Oversized Content-Length -> 413 Payload Too Large without calling handler
        let (mut c_413, s_413) = UnixStream::pair().unwrap();
        let _ = c_413.set_read_timeout(Some(Duration::from_secs(2)));
        let handler_called = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let hc_c = Arc::clone(&handler_called);
        c_413
            .write_all(b"POST /hooks HTTP/1.1\r\nContent-Length: 16777217\r\n\r\n")
            .unwrap();
        c_413.flush().unwrap();
        serve_connection(s_413, Duration::from_millis(200), &move |_| {
            hc_c.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        let mut resp_413 = String::new();
        c_413.read_to_string(&mut resp_413).unwrap();
        assert!(resp_413.starts_with("HTTP/1.1 413 Payload Too Large"));
        assert!(!handler_called.load(std::sync::atomic::Ordering::SeqCst));

        // Expect: 100-continue -> 100 Continue followed by 200 OK {}
        let (mut c_100, s_100) = UnixStream::pair().unwrap();
        let _ = c_100.set_read_timeout(Some(Duration::from_secs(2)));
        c_100
            .write_all(
                b"POST /hooks HTTP/1.1\r\nExpect: 100-continue\r\nContent-Length: 2\r\n\r\n{}",
            )
            .unwrap();
        c_100.flush().unwrap();
        let seen_body = Arc::new(Mutex::new(Vec::new()));
        let sb_c = Arc::clone(&seen_body);
        serve_connection(s_100, Duration::from_millis(200), &move |req| {
            *sb_c.lock().unwrap() = req.body;
        });
        let mut resp_100 = String::new();
        c_100.read_to_string(&mut resp_100).unwrap();
        assert!(resp_100.starts_with("HTTP/1.1 100 Continue\r\n\r\nHTTP/1.1 200 OK"));
        assert!(resp_100.ends_with("{}"));
        assert_eq!(*seen_body.lock().unwrap(), b"{}");
    }

    #[test]
    fn test_transcript_tailer_evicts_oldest_entry_at_capacity() {
        let tmp = crate::test_support::tempdir().unwrap();
        let p1 = tmp.path().join("t1.jsonl");
        let p2 = tmp.path().join("t2.jsonl");
        let p3 = tmp.path().join("t3.jsonl");

        let make_line = |name: &str| {
            format!(
                "{}\n",
                serde_json::json!({
                    "type": "assistant",
                    "message": { "content": [{ "type": "tool_use", "id": name, "name": "Skill", "input": { "skill": name } }] }
                })
            )
        };
        std::fs::write(&p1, make_line("s1")).unwrap();
        std::fs::write(&p2, make_line("s2")).unwrap();
        std::fs::write(&p3, make_line("s3")).unwrap();

        let mut tailer = TranscriptTailer::new(2);
        assert_eq!(tailer.read_delta(1, "k", &p1).len(), 1);
        assert_eq!(tailer.read_delta(1, "k", &p2).len(), 1);
        assert_eq!(tailer.entries.len(), 2);

        // Adding p3 evicts p1
        assert_eq!(tailer.read_delta(1, "k", &p3).len(), 1);
        assert_eq!(tailer.entries.len(), 2);

        // Re-reading p1 starts from offset 0 again because p1 was evicted
        assert_eq!(tailer.read_delta(1, "k", &p1).len(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn test_serve_telemetry_stream_rejects_truncated_chunked_body_without_persisting() {
        use std::os::unix::net::UnixStream;

        let tmp = crate::test_support::tempdir().unwrap();
        let (conn, task_id) = setup_test_db(tmp.path());
        let conn_arc = Arc::new(Mutex::new(conn));
        let store: Arc<dyn TelemetryStore> = Arc::new(SqliteTelemetryStore(Arc::clone(&conn_arc)));
        let sink_concrete = Arc::new(RecordingTelemetrySink::new());
        let sink: Arc<dyn TelemetryEventSink> =
            Arc::clone(&sink_concrete) as Arc<dyn TelemetryEventSink>;

        let chunk1 = r#"{"hook_event_name":"UserPromptSubmit","prompt":"/grill-me"}"#;
        let raw = format!(
            "POST /hooks?task_id={task_id}&step_key=workflow_step_1 HTTP/1.1\r\n\
             Host: 127.0.0.1\r\n\
             Transfer-Encoding: chunked\r\n\r\n\
             {:X}\r\n{chunk1}\r\n\
             64\r\ntruncated",
            chunk1.len()
        );

        let (mut client, server) = UnixStream::pair().unwrap();
        let _ = client.set_read_timeout(Some(Duration::from_secs(2)));
        client.write_all(raw.as_bytes()).unwrap();
        client.shutdown(std::net::Shutdown::Write).unwrap();

        serve_telemetry_stream_with(server, store, sink);

        let mut resp = String::new();
        let _ = client.read_to_string(&mut resp);
        assert!(
            !resp.contains("200 OK"),
            "truncated chunked body must NOT receive 200 OK, got: {resp:?}"
        );
        assert!(sink_concrete.emitted.lock().unwrap().is_empty());
        let guard = conn_arc.lock().unwrap();
        assert!(
            db::list_task_telemetry(&guard, task_id).unwrap().is_empty(),
            "truncated chunked body must NOT persist telemetry rows"
        );
    }

    #[cfg(unix)]
    #[test]
    fn test_serve_connection_chunked_413_timeout_and_header_line_cap() {
        use std::os::unix::net::UnixStream;

        // 1. Chunked 413 Payload Too Large
        let (mut c_413, s_413) = UnixStream::pair().unwrap();
        let _ = c_413.set_read_timeout(Some(Duration::from_secs(2)));
        c_413
            .write_all(b"POST /hooks HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n1000001\r\n")
            .unwrap();
        c_413.flush().unwrap();
        let called_413 = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let called_413_c = Arc::clone(&called_413);
        serve_connection(s_413, Duration::from_millis(200), &move |_| {
            called_413_c.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        let mut resp_413 = String::new();
        c_413.read_to_string(&mut resp_413).unwrap();
        assert!(resp_413.starts_with("HTTP/1.1 413 Payload Too Large"));
        assert!(!called_413.load(std::sync::atomic::Ordering::SeqCst));

        // 2. Unterminated header line exceeding MAX_TELEMETRY_HEADER_LINE_BYTES -> 413 without unbounded OOM
        let (mut c_hdr, s_hdr) = UnixStream::pair().unwrap();
        let _ = c_hdr.set_read_timeout(Some(Duration::from_secs(2)));
        let oversized_hdr = format!(
            "POST /hooks HTTP/1.1\r\nX-Huge: {}\r\n\r\n",
            "a".repeat(MAX_TELEMETRY_HEADER_LINE_BYTES + 128)
        );
        let writer_handle = std::thread::spawn(move || {
            let _ = c_hdr.write_all(oversized_hdr.as_bytes());
            let _ = c_hdr.flush();
            let mut resp = String::new();
            let _ = c_hdr.read_to_string(&mut resp);
            resp
        });
        let called_hdr = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let called_hdr_c = Arc::clone(&called_hdr);
        serve_connection(s_hdr, Duration::from_millis(200), &move |_| {
            called_hdr_c.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        let resp_hdr = writer_handle.join().unwrap();
        assert!(resp_hdr.starts_with("HTTP/1.1 413 Payload Too Large"));
        assert!(!called_hdr.load(std::sync::atomic::Ordering::SeqCst));

        // 3. Socket read timeout mid-chunked-body -> Incomplete (no 200 OK, handler not called)
        let (mut c_to, s_to) = UnixStream::pair().unwrap();
        let _ = c_to.set_read_timeout(Some(Duration::from_secs(2)));
        c_to.write_all(b"POST /hooks HTTP/1.1\r\nTransfer-Encoding: chunked\r\n\r\n4\r\n{}\r\n")
            .unwrap();
        c_to.flush().unwrap();
        let called_to = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let called_to_c = Arc::clone(&called_to);
        serve_connection(s_to, Duration::from_millis(60), &move |_| {
            called_to_c.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        let mut resp_to = String::new();
        let _ = c_to.read_to_string(&mut resp_to);
        assert!(
            resp_to.is_empty(),
            "timed-out chunked body must drop without response, got: {resp_to:?}"
        );
        assert!(!called_to.load(std::sync::atomic::Ordering::SeqCst));
    }

    #[test]
    fn test_transcript_tailer_handles_split_utf8_and_partial_lines_across_reads() {
        let tmp = crate::test_support::tempdir().unwrap();
        let path = tmp.path().join("utf8_partial.jsonl");
        let full_line = format!(
            "{}\n",
            serde_json::json!({
                "type": "assistant",
                "message": {
                    "content": [{
                        "type": "tool_use",
                        "id": "u1",
                        "name": "Read",
                        "input": { "file_path": "/repo/.claude/skills/café-guide/SKILL.md" }
                    }]
                }
            })
        );
        let bytes = full_line.as_bytes();
        // Split right in the middle of the 2-byte UTF-8 sequence for 'é' (0xC3 0xA9).
        let e_pos = bytes
            .windows(2)
            .position(|w| w == [0xC3, 0xA9])
            .expect("expected UTF-8 'é' in serialized JSON");
        std::fs::write(&path, &bytes[..e_pos + 1]).unwrap();

        let mut tailer = TranscriptTailer::new(8);
        assert!(
            tailer.read_delta(1, "s_utf8", &path).is_empty(),
            "split UTF-8 partial line must defer without advancing offset"
        );

        std::fs::write(&path, bytes).unwrap();
        let events = tailer.read_delta(1, "s_utf8", &path);
        assert_eq!(
            events,
            vec![TranscriptEvent::RecordSkill {
                name: "café-guide".to_string(),
                trigger: "auto",
                failed: false,
            }]
        );
    }
}
