use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::cell::{Cell, RefCell};
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

pub const LOGS_DIR_NAME: &str = "logs";
pub const LOG_FILENAME: &str = "klingkrunk.jsonl";
pub const MAX_LOG_FILE_BYTES: u64 = 10 * 1024 * 1024;
pub const MAX_ROTATED_LOG_FILES: usize = 5;
pub const LOG_RETENTION_DAYS: u64 = 14;
pub const LOG_RETENTION_MAX_AGE: Duration = Duration::from_secs(LOG_RETENTION_DAYS * 24 * 60 * 60);
pub const REDACTED_VALUE: &str = "[REDACTED]";
pub const MAX_LOG_PAYLOAD_CHARS: usize = 4_096;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

impl LogLevel {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Debug => "debug",
            Self::Info => "info",
            Self::Warn => "warn",
            Self::Error => "error",
        }
    }

    /// Parses a log severity string (`debug`, `info`, `warn`, or `error`).
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "debug" => Ok(Self::Debug),
            "info" => Ok(Self::Info),
            "warn" => Ok(Self::Warn),
            "error" => Ok(Self::Error),
            other => Err(format!("Unsupported log level: '{other}'")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LogSource {
    Backend,
    Frontend,
}

impl LogSource {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Backend => "backend",
            Self::Frontend => "frontend",
        }
    }

    /// Parses a log source string (`backend` or `frontend`).
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "backend" => Ok(Self::Backend),
            "frontend" => Ok(Self::Frontend),
            other => Err(format!("Unsupported log source: '{other}'")),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogTarget(String);

impl LogTarget {
    /// Validates a non-empty log target identifier without control characters.
    pub fn parse(raw: &str) -> Result<Self, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("Log target is required".to_string());
        }
        if trimmed.chars().any(|c| c.is_control()) {
            return Err("Log target cannot contain control characters".to_string());
        }
        Ok(Self(trimmed.to_string()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogMessage(String);

impl LogMessage {
    /// Validates a non-empty log message and normalizes surrounding whitespace.
    pub fn parse(raw: &str) -> Result<Self, String> {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Err("Log message is required".to_string());
        }
        Ok(Self(trimmed.to_string()))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct LogEntry {
    pub timestamp: String,
    pub level: LogLevel,
    pub source: LogSource,
    pub target: String,
    pub message: String,
    pub context: Map<String, Value>,
}

impl LogEntry {
    /// Constructs a canonical log entry with the current UTC timestamp and redacted context.
    pub fn new(
        level: LogLevel,
        source: LogSource,
        target: impl Into<String>,
        message: impl Into<String>,
        context: Value,
    ) -> Self {
        Self::with_timestamp(
            format_utc_iso8601_millis(SystemTime::now()),
            level,
            source,
            target,
            message,
            context,
        )
    }

    /// Constructs a canonical log entry with an explicit timestamp and redacted context.
    pub fn with_timestamp(
        timestamp: String,
        level: LogLevel,
        source: LogSource,
        target: impl Into<String>,
        message: impl Into<String>,
        context: Value,
    ) -> Self {
        Self {
            timestamp,
            level,
            source,
            target: target.into(),
            message: message.into(),
            context: normalize_and_redact_context(context),
        }
    }
}

/// Formats `time` as an ISO-8601 UTC timestamp with millisecond precision (`YYYY-MM-DDTHH:MM:SS.mmmZ`).
pub fn format_utc_iso8601_millis(time: SystemTime) -> String {
    let duration = time.duration_since(UNIX_EPOCH).unwrap_or(Duration::ZERO);
    let total_secs = duration.as_secs() as i64;
    let millis = duration.subsec_millis();
    let days = total_secs.div_euclid(86_400);
    let secs_of_day = total_secs.rem_euclid(86_400) as u32;
    let (year, month, day) = civil_from_days(days);
    let hour = secs_of_day / 3_600;
    let minute = (secs_of_day % 3_600) / 60;
    let second = secs_of_day % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{millis:03}Z")
}

/// Validates an ISO-8601 UTC millisecond timestamp or falls back to the current UTC time.
pub fn normalize_utc_timestamp(raw: Option<&str>) -> String {
    let Some(candidate) = raw.map(str::trim).filter(|s| is_iso8601_utc_millis(s)) else {
        return format_utc_iso8601_millis(SystemTime::now());
    };
    candidate.to_string()
}

fn is_iso8601_utc_millis(s: &str) -> bool {
    let b = s.as_bytes();
    if b.len() != 24 {
        return false;
    }
    b[4] == b'-'
        && b[7] == b'-'
        && b[10] == b'T'
        && b[13] == b':'
        && b[16] == b':'
        && b[19] == b'.'
        && b[23] == b'Z'
        && [0, 1, 2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18, 20, 21, 22]
            .into_iter()
            .all(|idx| b[idx].is_ascii_digit())
}

/// Converts days since Unix epoch (`1970-01-01`) to `(year, month, day)` in the proleptic Gregorian calendar.
fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1_460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + if m <= 2 { 1 } else { 0 };
    (year, m as u32, d as u32)
}

fn is_sensitive_key(key: &str) -> bool {
    let normalized: String = key
        .trim()
        .chars()
        .map(|c| {
            if c == '-' {
                '_'
            } else {
                c.to_ascii_lowercase()
            }
        })
        .collect();

    matches!(
        normalized.as_str(),
        "authorization"
            | "proxy_authorization"
            | "access_token"
            | "refresh_token"
            | "id_token"
            | "auth_token"
            | "bearer_token"
            | "oauth_token"
            | "token"
            | "client_secret"
            | "secret"
            | "api_key"
            | "apikey"
            | "private_key"
            | "secret_key"
            | "access_key"
            | "password"
            | "passwd"
            | "cookie"
            | "set_cookie"
            | "x_api_key"
            | "x_auth_token"
    ) || normalized.ends_with("_access_token")
        || normalized.ends_with("_refresh_token")
        || normalized.ends_with("_auth_token")
        || normalized.ends_with("_bearer_token")
        || normalized.ends_with("_client_secret")
        || normalized.ends_with("_api_key")
        || normalized.ends_with("_secret")
        || normalized.ends_with("_password")
}

/// Redacts credential patterns (`Bearer <token>`, `Basic <token>`, `access_token=<val>`, etc.) in arbitrary text.
pub fn redact_string(input: &str) -> String {
    let mut out = redact_scheme_tokens(input, "bearer ");
    out = redact_scheme_tokens(&out, "basic ");
    for param in [
        "access_token=",
        "refresh_token=",
        "client_secret=",
        "api_key=",
        "token=",
    ] {
        out = redact_kv_tokens(&out, param);
    }
    out
}

/// Replaces occurrences of `secret` in `input` with `[REDACTED]` when `secret` is non-empty.
pub fn redact_known_secret(input: &str, secret: &str) -> String {
    let trimmed = secret.trim();
    if trimmed.is_empty() || !input.contains(trimmed) {
        return input.to_string();
    }
    input.replace(trimmed, REDACTED_VALUE)
}

fn is_scheme_delimiter(ch: char) -> bool {
    ch.is_whitespace() || matches!(ch, '"' | '\'' | ',' | ';' | ')' | ']' | '}')
}

fn is_kv_delimiter(ch: char) -> bool {
    is_scheme_delimiter(ch) || ch == '&'
}

fn is_already_redacted_token(rest: &str, is_delimiter: fn(char) -> bool) -> bool {
    rest.strip_prefix(REDACTED_VALUE)
        .is_some_and(|after| after.chars().next().is_none_or(is_delimiter))
}

fn redact_scheme_tokens(input: &str, scheme_lower_prefix: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut result = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel_idx) = lower[cursor..].find(scheme_lower_prefix) {
        let match_start = cursor + rel_idx;
        let boundary_ok = match_start == 0
            || !input[..match_start]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
        if !boundary_ok {
            let next = match_start + scheme_lower_prefix.len();
            result.push_str(&input[cursor..next]);
            cursor = next;
            continue;
        }

        let token_start = match_start + scheme_lower_prefix.len();
        if is_already_redacted_token(&input[token_start..], is_scheme_delimiter) {
            let next = token_start + REDACTED_VALUE.len();
            result.push_str(&input[cursor..next]);
            cursor = next;
            continue;
        }

        let mut token_end = token_start;
        for (offset, ch) in input[token_start..].char_indices() {
            if is_scheme_delimiter(ch) {
                break;
            }
            token_end = token_start + offset + ch.len_utf8();
        }

        result.push_str(&input[cursor..token_start]);
        if token_end > token_start {
            result.push_str(REDACTED_VALUE);
            cursor = token_end;
        } else {
            cursor = token_start;
        }
    }

    result.push_str(&input[cursor..]);
    result
}

fn redact_kv_tokens(input: &str, key_eq_lower: &str) -> String {
    let lower = input.to_ascii_lowercase();
    let mut result = String::with_capacity(input.len());
    let mut cursor = 0;

    while let Some(rel_idx) = lower[cursor..].find(key_eq_lower) {
        let match_start = cursor + rel_idx;
        let boundary_ok = match_start == 0
            || !input[..match_start]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_');
        let val_start = match_start + key_eq_lower.len();
        if !boundary_ok {
            result.push_str(&input[cursor..val_start]);
            cursor = val_start;
            continue;
        }

        if is_already_redacted_token(&input[val_start..], is_kv_delimiter) {
            let next = val_start + REDACTED_VALUE.len();
            result.push_str(&input[cursor..next]);
            cursor = next;
            continue;
        }

        let mut val_end = val_start;
        for (offset, ch) in input[val_start..].char_indices() {
            if is_kv_delimiter(ch) {
                break;
            }
            val_end = val_start + offset + ch.len_utf8();
        }

        result.push_str(&input[cursor..val_start]);
        if val_end > val_start {
            result.push_str(REDACTED_VALUE);
            cursor = val_end;
        } else {
            cursor = val_start;
        }
    }

    result.push_str(&input[cursor..]);
    result
}

/// Redacts generic credential patterns and explicit secret strings inside arbitrary text.
pub fn redact_text_with_secrets(input: &str, secrets: &[&str]) -> String {
    let mut redacted = redact_string(input);
    for secret in secrets {
        redacted = redact_known_secret(&redacted, secret);
    }
    redacted
}

/// Recursively redacts sensitive keys and credential patterns inside a JSON value.
pub fn redact_json_value(value: Value) -> Value {
    redact_json_with_secrets(value, &[])
}

/// Recursively redacts sensitive keys, credential patterns, and explicit secret strings inside a JSON value.
pub fn redact_json_with_secrets(value: Value, secrets: &[&str]) -> Value {
    match value {
        Value::Object(map) => {
            let mut out = Map::with_capacity(map.len());
            for (k, v) in map {
                if is_sensitive_key(&k) {
                    out.insert(k, Value::String(REDACTED_VALUE.to_string()));
                } else {
                    out.insert(k, redact_json_with_secrets(v, secrets));
                }
            }
            Value::Object(out)
        }
        Value::Array(arr) => Value::Array(
            arr.into_iter()
                .map(|v| redact_json_with_secrets(v, secrets))
                .collect(),
        ),
        Value::String(s) => Value::String(redact_text_with_secrets(&s, secrets)),
        other => other,
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BoundedRedactedPayload {
    pub preview: String,
    pub body_bytes: usize,
    pub truncated: bool,
}

fn truncate_to_max_chars(input: &str, max_chars: usize) -> (String, bool) {
    match input.char_indices().nth(max_chars) {
        Some((byte_idx, _)) => (input[..byte_idx].to_string(), true),
        None => (input.to_string(), false),
    }
}

/// Redacts credentials/secrets in `raw` text (parsing JSON when possible) and truncates to `MAX_LOG_PAYLOAD_CHARS`.
pub fn redact_and_truncate_text(raw: &str, secrets: &[&str]) -> BoundedRedactedPayload {
    redact_and_truncate_text_with_limit(raw, secrets, MAX_LOG_PAYLOAD_CHARS)
}

pub(crate) fn redact_and_truncate_text_with_limit(
    raw: &str,
    secrets: &[&str],
    max_chars: usize,
) -> BoundedRedactedPayload {
    let body_bytes = raw.len();
    let redacted = if let Ok(val) = serde_json::from_str::<Value>(raw) {
        let redacted_val = redact_json_with_secrets(val, secrets);
        serde_json::to_string(&redacted_val)
            .unwrap_or_else(|_| redact_text_with_secrets(raw, secrets))
    } else {
        redact_text_with_secrets(raw, secrets)
    };
    let (preview, truncated) = truncate_to_max_chars(&redacted, max_chars);
    BoundedRedactedPayload {
        preview,
        body_bytes,
        truncated,
    }
}

/// Redacts credentials/secrets in raw HTTP response bytes and truncates to `MAX_LOG_PAYLOAD_CHARS`.
pub fn redact_and_truncate_bytes(raw: &[u8], secrets: &[&str]) -> BoundedRedactedPayload {
    let text = String::from_utf8_lossy(raw);
    let mut bounded = redact_and_truncate_text(&text, secrets);
    bounded.body_bytes = raw.len();
    bounded
}

/// Redacts credentials/secrets in a JSON value and truncates its serialized preview to `MAX_LOG_PAYLOAD_CHARS`.
pub fn redact_and_truncate_json(
    value: &Value,
    raw_bytes: Option<usize>,
    secrets: &[&str],
) -> BoundedRedactedPayload {
    let redacted_val = redact_json_with_secrets(value.clone(), secrets);
    let serialized =
        serde_json::to_string(&redacted_val).unwrap_or_else(|_| redacted_val.to_string());
    let body_bytes = raw_bytes.unwrap_or_else(|| {
        serde_json::to_string(value)
            .map(|s| s.len())
            .unwrap_or(serialized.len())
    });
    let (preview, truncated) = truncate_to_max_chars(&serialized, MAX_LOG_PAYLOAD_CHARS);
    BoundedRedactedPayload {
        preview,
        body_bytes,
        truncated,
    }
}

pub fn normalize_and_redact_context(value: Value) -> Map<String, Value> {
    match redact_json_value(value) {
        Value::Object(map) => map,
        Value::Null => Map::new(),
        other => {
            let mut map = Map::new();
            map.insert("value".to_string(), other);
            map
        }
    }
}

#[derive(Debug, Clone)]
pub struct LogSinkConfig {
    pub logs_dir: PathBuf,
    pub max_file_bytes: u64,
    pub max_rotated_files: usize,
    pub retention_max_age: Duration,
    pub mirror_stderr: bool,
}

impl LogSinkConfig {
    pub fn for_data_dir(data_dir: &Path) -> Self {
        Self {
            logs_dir: data_dir.join(LOGS_DIR_NAME),
            max_file_bytes: MAX_LOG_FILE_BYTES,
            max_rotated_files: MAX_ROTATED_LOG_FILES,
            retention_max_age: LOG_RETENTION_MAX_AGE,
            mirror_stderr: cfg!(debug_assertions),
        }
    }
}

pub fn rotated_log_path(logs_dir: &Path, index: usize) -> PathBuf {
    logs_dir.join(format!("klingkrunk.{index}.jsonl"))
}

fn parse_rotated_log_index(file_name: &str) -> Option<usize> {
    let rest = file_name.strip_prefix("klingkrunk.")?;
    let num_str = rest.strip_suffix(".jsonl")?;
    if num_str.is_empty() || !num_str.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let idx: usize = num_str.parse().ok()?;
    (idx >= 1).then_some(idx)
}

/// Deletes rotated log files (`klingkrunk.<n>.jsonl`) older than `max_age` relative to `now`.
pub fn cleanup_expired_rotated_logs(
    logs_dir: &Path,
    now: SystemTime,
    max_age: Duration,
) -> std::io::Result<usize> {
    if !logs_dir.exists() {
        return Ok(0);
    }

    let mut deleted = 0usize;
    for entry in fs::read_dir(logs_dir)? {
        let entry = entry?;
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if parse_rotated_log_index(name).is_none() {
            continue;
        }
        let metadata = entry.metadata()?;
        let Ok(modified) = metadata.modified() else {
            continue;
        };
        if let Ok(age) = now.duration_since(modified)
            && age > max_age
        {
            fs::remove_file(&path)?;
            deleted += 1;
        }
    }
    Ok(deleted)
}

fn rotate_log_files(logs_dir: &Path, max_rotated_files: usize) -> std::io::Result<()> {
    let active_path = logs_dir.join(LOG_FILENAME);
    if max_rotated_files == 0 {
        if active_path.exists() {
            fs::remove_file(&active_path)?;
        }
        return Ok(());
    }

    let oldest = rotated_log_path(logs_dir, max_rotated_files);
    if oldest.exists() {
        fs::remove_file(&oldest)?;
    }

    for idx in (1..max_rotated_files).rev() {
        let src = rotated_log_path(logs_dir, idx);
        if src.exists() {
            let dst = rotated_log_path(logs_dir, idx + 1);
            fs::rename(&src, &dst)?;
        }
    }

    if active_path.exists() {
        fs::rename(&active_path, rotated_log_path(logs_dir, 1))?;
    }

    Ok(())
}

struct FileSinkInner {
    file: File,
    current_size: u64,
}

pub struct FileLogSink {
    config: LogSinkConfig,
    inner: Mutex<FileSinkInner>,
}

impl FileLogSink {
    /// Creates the logs directory, runs startup retention cleanup, and opens the active JSONL sink.
    pub fn new(config: LogSinkConfig) -> std::io::Result<Self> {
        fs::create_dir_all(&config.logs_dir)?;
        let _ = cleanup_expired_rotated_logs(
            &config.logs_dir,
            SystemTime::now(),
            config.retention_max_age,
        );
        let active_path = config.logs_dir.join(LOG_FILENAME);
        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&active_path)?;
        let current_size = file.metadata()?.len();
        Ok(Self {
            config,
            inner: Mutex::new(FileSinkInner { file, current_size }),
        })
    }

    pub fn active_log_path(&self) -> PathBuf {
        self.config.logs_dir.join(LOG_FILENAME)
    }

    /// Writes a canonical JSON log entry as a single line, rotating when reaching `max_file_bytes`.
    pub fn write_entry(&self, entry: &LogEntry) -> std::io::Result<()> {
        let line = serde_json::to_string(entry).map_err(std::io::Error::other)?;
        let line_len = (line.len() + 1) as u64;

        {
            let mut guard = self
                .inner
                .lock()
                .map_err(|_| std::io::Error::other("FileLogSink mutex poisoned"))?;

            let needs_rotation = guard.current_size > 0
                && (guard.current_size >= self.config.max_file_bytes
                    || guard.current_size.saturating_add(line_len) > self.config.max_file_bytes);

            if needs_rotation {
                guard.file.flush()?;
                let active_path = self.active_log_path();
                // Close/replace handle after renaming active file to rotated .1.jsonl.
                rotate_log_files(&self.config.logs_dir, self.config.max_rotated_files)?;
                guard.file = OpenOptions::new()
                    .create(true)
                    .write(true)
                    .truncate(true)
                    .open(&active_path)?;
                guard.current_size = 0;
            }

            guard.file.write_all(line.as_bytes())?;
            guard.file.write_all(b"\n")?;
            guard.file.flush()?;
            guard.current_size = guard.current_size.saturating_add(line_len);
        }

        if self.config.mirror_stderr {
            eprintln!("{line}");
        }

        Ok(())
    }
}

pub trait LogSink: Send + Sync {
    fn record(&self, entry: &LogEntry);
}

impl LogSink for FileLogSink {
    fn record(&self, entry: &LogEntry) {
        let _ = self.write_entry(entry);
    }
}

#[derive(Default)]
pub struct RecordingLogSink {
    entries: Mutex<Vec<LogEntry>>,
}

impl RecordingLogSink {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn entries(&self) -> Vec<LogEntry> {
        self.entries.lock().map(|g| g.clone()).unwrap_or_default()
    }
}

impl LogSink for RecordingLogSink {
    fn record(&self, entry: &LogEntry) {
        if let Ok(mut guard) = self.entries.lock() {
            guard.push(entry.clone());
        }
    }
}

static GLOBAL_LOG_SINK: OnceLock<Arc<dyn LogSink>> = OnceLock::new();
static DEBUG_LOGS_ENABLED: AtomicBool = AtomicBool::new(false);

thread_local! {
    static SCOPED_LOG_SINK: RefCell<Option<Arc<dyn LogSink>>> = const { RefCell::new(None) };
    static SCOPED_DEBUG_LOGS_OVERRIDE: Cell<Option<bool>> = const { Cell::new(None) };
}

/// Returns whether `LogLevel::Debug` entries are currently enabled for emission.
pub fn is_debug_logs_enabled() -> bool {
    SCOPED_DEBUG_LOGS_OVERRIDE
        .with(|cell| cell.get())
        .unwrap_or_else(|| DEBUG_LOGS_ENABLED.load(Ordering::Relaxed))
}

/// Enables or disables `LogLevel::Debug` log emission at runtime.
pub fn set_debug_logs_enabled(enabled: bool) {
    DEBUG_LOGS_ENABLED.store(enabled, Ordering::Relaxed);
}

/// Runs `f` with a thread-local debug log toggle override (for deterministic unit tests).
pub fn with_scoped_debug_logs<R>(enabled: bool, f: impl FnOnce() -> R) -> R {
    let prev = SCOPED_DEBUG_LOGS_OVERRIDE.with(|cell| cell.replace(Some(enabled)));
    struct Reset(Option<bool>);
    impl Drop for Reset {
        fn drop(&mut self) {
            let prev = self.0.take();
            SCOPED_DEBUG_LOGS_OVERRIDE.with(|cell| cell.set(prev));
        }
    }
    let _reset = Reset(prev);
    f()
}

/// Runs an async future on the current thread with a thread-local debug log toggle override.
pub async fn with_scoped_debug_logs_async<F, R>(enabled: bool, fut: F) -> R
where
    F: std::future::Future<Output = R>,
{
    let prev = SCOPED_DEBUG_LOGS_OVERRIDE.with(|cell| cell.replace(Some(enabled)));
    struct Reset(Option<bool>);
    impl Drop for Reset {
        fn drop(&mut self) {
            let prev = self.0.take();
            SCOPED_DEBUG_LOGS_OVERRIDE.with(|cell| cell.set(prev));
        }
    }
    let _reset = Reset(prev);
    fut.await
}

/// Initializes the global combined JSONL file sink under `<data_dir>/logs/klingkrunk.jsonl`.
pub fn init_file_logger(data_dir: &Path) -> std::io::Result<Arc<FileLogSink>> {
    let sink = Arc::new(FileLogSink::new(LogSinkConfig::for_data_dir(data_dir))?);
    let dyn_sink: Arc<dyn LogSink> = Arc::clone(&sink) as Arc<dyn LogSink>;
    let _ = GLOBAL_LOG_SINK.set(dyn_sink);
    Ok(sink)
}

/// Captures structured logs emitted on the current thread (and synchronous futures on the same thread).
pub fn capture_logs<R>(f: impl FnOnce() -> R) -> (R, Vec<LogEntry>) {
    let recorder = Arc::new(RecordingLogSink::new());
    let sink: Arc<dyn LogSink> = recorder.clone();
    let prev = SCOPED_LOG_SINK.with(|cell| cell.borrow_mut().replace(sink));
    struct Reset(Option<Arc<dyn LogSink>>);
    impl Drop for Reset {
        fn drop(&mut self) {
            let prev = self.0.take();
            SCOPED_LOG_SINK.with(|cell| *cell.borrow_mut() = prev);
        }
    }
    let _reset = Reset(prev);
    let out = f();
    (out, recorder.entries())
}

/// Captures structured logs emitted during an async future on the current thread.
pub async fn capture_logs_async<F, R>(fut: F) -> (R, Vec<LogEntry>)
where
    F: std::future::Future<Output = R>,
{
    let recorder = Arc::new(RecordingLogSink::new());
    let sink: Arc<dyn LogSink> = recorder.clone();
    let prev = SCOPED_LOG_SINK.with(|cell| cell.borrow_mut().replace(sink));
    struct Reset(Option<Arc<dyn LogSink>>);
    impl Drop for Reset {
        fn drop(&mut self) {
            let prev = self.0.take();
            SCOPED_LOG_SINK.with(|cell| *cell.borrow_mut() = prev);
        }
    }
    let _reset = Reset(prev);
    let out = fut.await;
    (out, recorder.entries())
}

/// Emits a canonical log entry to any active scoped test sink and the global file sink.
pub fn emit_entry(entry: LogEntry) {
    if entry.level == LogLevel::Debug && !is_debug_logs_enabled() {
        return;
    }

    let mut recorded_scoped = false;
    SCOPED_LOG_SINK.with(|cell| {
        if let Some(sink) = cell.borrow().as_ref() {
            sink.record(&entry);
            recorded_scoped = true;
        }
    });

    if let Some(global) = GLOBAL_LOG_SINK.get() {
        global.record(&entry);
        return;
    }

    if !recorded_scoped
        && cfg!(debug_assertions)
        && !cfg!(test)
        && let Ok(line) = serde_json::to_string(&entry)
    {
        eprintln!("{line}");
    }
}

pub fn log_backend(level: LogLevel, target: &str, message: &str, context: Value) {
    if level == LogLevel::Debug && !is_debug_logs_enabled() {
        return;
    }
    emit_entry(LogEntry::new(
        level,
        LogSource::Backend,
        target,
        message,
        context,
    ));
}

pub fn debug(target: &str, message: &str, context: Value) {
    log_backend(LogLevel::Debug, target, message, context);
}

pub fn info(target: &str, message: &str, context: Value) {
    log_backend(LogLevel::Info, target, message, context);
}

pub fn warn(target: &str, message: &str, context: Value) {
    log_backend(LogLevel::Warn, target, message, context);
}

pub fn error(target: &str, message: &str, context: Value) {
    log_backend(LogLevel::Error, target, message, context);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support;
    use serde_json::json;

    #[test]
    fn format_utc_iso8601_millis_formats_known_dates() {
        assert_eq!(
            format_utc_iso8601_millis(UNIX_EPOCH),
            "1970-01-01T00:00:00.000Z"
        );
        // 2024-02-29T23:59:59.999Z (leap day)
        let leap = UNIX_EPOCH + Duration::from_secs(1_709_251_199) + Duration::from_millis(999);
        assert_eq!(format_utc_iso8601_millis(leap), "2024-02-29T23:59:59.999Z");
        // 2026-01-15T12:34:56.789Z
        let sample = UNIX_EPOCH + Duration::from_secs(1_768_480_496) + Duration::from_millis(789);
        assert_eq!(
            format_utc_iso8601_millis(sample),
            "2026-01-15T12:34:56.789Z"
        );
    }

    #[test]
    fn log_entry_matches_canonical_schema_and_redacts_secrets() {
        let entry = LogEntry::with_timestamp(
            "2026-01-15T12:34:56.789Z".to_string(),
            LogLevel::Debug,
            LogSource::Backend,
            "connectors.atlassian.jira",
            "Jira MCP tool call completed",
            json!({
                "project_id": 42,
                "projectKey": "PROJ",
                "issueKey": "PROJ-123",
                "access_token": "secret-access-token",
                "authorization": "Bearer super-secret-jwt",
                "nested": {
                    "refresh_token": "refresh-123",
                    "header": "Authorization: Bearer abc.def.ghi",
                    "query": "https://example.test/cb?access_token=xyz123&ok=1"
                },
                "duration_ms": 18
            }),
        );

        let serialized = serde_json::to_value(&entry).unwrap();
        assert_eq!(serialized["timestamp"], "2026-01-15T12:34:56.789Z");
        assert_eq!(serialized["level"], "debug");
        assert_eq!(serialized["source"], "backend");
        assert_eq!(serialized["target"], "connectors.atlassian.jira");
        assert_eq!(serialized["message"], "Jira MCP tool call completed");
        assert!(serialized["context"].is_object());
        assert_eq!(serialized["context"]["project_id"], 42);
        assert_eq!(serialized["context"]["projectKey"], "PROJ");
        assert_eq!(serialized["context"]["issueKey"], "PROJ-123");
        assert_eq!(serialized["context"]["access_token"], REDACTED_VALUE);
        assert_eq!(serialized["context"]["authorization"], REDACTED_VALUE);
        assert_eq!(
            serialized["context"]["nested"]["refresh_token"],
            REDACTED_VALUE
        );
        assert_eq!(
            serialized["context"]["nested"]["header"],
            "Authorization: Bearer [REDACTED]"
        );
        assert_eq!(
            serialized["context"]["nested"]["query"],
            "https://example.test/cb?access_token=[REDACTED]&ok=1"
        );
    }

    #[test]
    fn file_sink_rotates_at_limit_and_keeps_max_five_rotated_files() {
        let tmp = test_support::tempdir().unwrap();
        let logs_dir = tmp.path().join(LOGS_DIR_NAME);
        let sink = FileLogSink::new(LogSinkConfig {
            logs_dir: logs_dir.clone(),
            max_file_bytes: 220,
            max_rotated_files: MAX_ROTATED_LOG_FILES,
            retention_max_age: LOG_RETENTION_MAX_AGE,
            mirror_stderr: false,
        })
        .unwrap();

        for i in 0..15 {
            let entry = LogEntry::with_timestamp(
                "2026-01-15T12:34:56.789Z".to_string(),
                LogLevel::Info,
                LogSource::Backend,
                "logging.test",
                "Log rotation test entry",
                json!({ "seq": i, "payload": "padding-to-exceed-threshold-quickly" }),
            );
            sink.write_entry(&entry).unwrap();
        }

        assert!(logs_dir.join(LOG_FILENAME).is_file());
        for idx in 1..=MAX_ROTATED_LOG_FILES {
            assert!(
                rotated_log_path(&logs_dir, idx).is_file(),
                "expected rotated file klingkrunk.{idx}.jsonl to exist"
            );
        }
        assert!(
            !rotated_log_path(&logs_dir, MAX_ROTATED_LOG_FILES + 1).exists(),
            "must not keep more than 5 rotated log files"
        );

        let active_contents = fs::read_to_string(logs_dir.join(LOG_FILENAME)).unwrap();
        let last_line: Value =
            serde_json::from_str(active_contents.lines().last().unwrap()).unwrap();
        assert_eq!(last_line["context"]["seq"], 14);
    }

    #[test]
    fn startup_cleanup_deletes_rotated_files_older_than_14_days() {
        let tmp = test_support::tempdir().unwrap();
        let logs_dir = tmp.path().join(LOGS_DIR_NAME);
        fs::create_dir_all(&logs_dir).unwrap();

        let now = UNIX_EPOCH + Duration::from_secs(1_768_480_496);
        let expired_time = now - Duration::from_secs(15 * 24 * 60 * 60);
        let boundary_time = now - Duration::from_secs(13 * 24 * 60 * 60);

        let active_file = logs_dir.join(LOG_FILENAME);
        let old_rotated = rotated_log_path(&logs_dir, 2);
        let recent_rotated = rotated_log_path(&logs_dir, 1);

        for (path, mtime) in [
            (&active_file, expired_time),
            (&old_rotated, expired_time),
            (&recent_rotated, boundary_time),
        ] {
            let f = File::create(path).unwrap();
            f.set_modified(mtime).unwrap();
        }

        let deleted = cleanup_expired_rotated_logs(&logs_dir, now, LOG_RETENTION_MAX_AGE).unwrap();
        assert_eq!(deleted, 1);
        assert!(active_file.exists(), "active log file must not be deleted");
        assert!(
            !old_rotated.exists(),
            "rotated file older than 14 days must be deleted"
        );
        assert!(
            recent_rotated.exists(),
            "rotated file newer than 14 days must be kept"
        );
    }

    #[test]
    fn parsers_validate_level_source_target_and_message() {
        assert_eq!(LogLevel::parse("DEBUG").unwrap(), LogLevel::Debug);
        assert_eq!(LogLevel::parse("info").unwrap(), LogLevel::Info);
        assert_eq!(LogLevel::parse("Warn").unwrap(), LogLevel::Warn);
        assert_eq!(LogLevel::parse("error").unwrap(), LogLevel::Error);
        assert!(LogLevel::parse("trace").is_err());

        assert_eq!(LogSource::parse("frontend").unwrap(), LogSource::Frontend);
        assert_eq!(LogSource::parse("BACKEND").unwrap(), LogSource::Backend);
        assert!(LogSource::parse("worker").is_err());

        assert_eq!(
            LogTarget::parse(" features.issues ").unwrap().as_str(),
            "features.issues"
        );
        assert!(LogTarget::parse("   ").is_err());
        assert!(LogTarget::parse("bad\ntarget").is_err());

        assert_eq!(
            LogMessage::parse(" Issue list failed ").unwrap().as_str(),
            "Issue list failed"
        );
        assert!(LogMessage::parse("").is_err());
    }

    #[test]
    fn redact_and_truncate_helpers_enforce_4096_char_limit_and_redact_secrets() {
        let exact = "a".repeat(MAX_LOG_PAYLOAD_CHARS);
        let exact_res = redact_and_truncate_text(&exact, &[]);
        assert!(!exact_res.truncated);
        assert_eq!(exact_res.body_bytes, MAX_LOG_PAYLOAD_CHARS);
        assert_eq!(exact_res.preview.chars().count(), MAX_LOG_PAYLOAD_CHARS);

        let over = format!("{}🦀extra", "b".repeat(MAX_LOG_PAYLOAD_CHARS));
        let over_res = redact_and_truncate_text(&over, &[]);
        assert!(over_res.truncated);
        assert_eq!(over_res.body_bytes, over.len());
        assert_eq!(over_res.preview.chars().count(), MAX_LOG_PAYLOAD_CHARS);

        let secret = "ghp_super_secret_token_value";
        let json_payload = json!({
            "access_token": "another-secret",
            "note": format!("Authorization: Bearer {secret} and raw {secret}"),
            "large": "x".repeat(5_000),
        });
        let raw_json = json_payload.to_string();
        let bounded = redact_and_truncate_bytes(raw_json.as_bytes(), &[secret]);
        assert!(bounded.truncated);
        assert_eq!(bounded.body_bytes, raw_json.len());
        assert_eq!(bounded.preview.chars().count(), MAX_LOG_PAYLOAD_CHARS);
        assert!(!bounded.preview.contains(secret));
        assert!(!bounded.preview.contains("another-secret"));
        assert!(bounded.preview.contains(REDACTED_VALUE));

        let once = redact_string(
            "https://api.github.com/repos/a/b?access_token=abc&token=xyz Bearer tok123",
        );
        assert_eq!(
            once,
            "https://api.github.com/repos/a/b?access_token=[REDACTED]&token=[REDACTED] Bearer [REDACTED]"
        );
        assert_eq!(redact_string(&once), once);
    }

    #[test]
    fn debug_logs_default_to_false_and_emit_entry_filters_debug_when_disabled() {
        assert!(!is_debug_logs_enabled());

        let (_, disabled_entries) = with_scoped_debug_logs(false, || {
            capture_logs(|| {
                emit_entry(LogEntry::new(
                    LogLevel::Debug,
                    LogSource::Backend,
                    "logging.test",
                    "Should be dropped",
                    json!({ "k": "v" }),
                ));
                debug("logging.test", "Also dropped", json!({}));
                info("logging.test", "Info kept", json!({ "ok": true }));
                warn("logging.test", "Warn kept", json!({}));
                error("logging.test", "Error kept", json!({}));
            })
        });
        assert_eq!(disabled_entries.len(), 3);
        assert_eq!(
            disabled_entries.iter().map(|e| e.level).collect::<Vec<_>>(),
            vec![LogLevel::Info, LogLevel::Warn, LogLevel::Error]
        );

        let (_, enabled_entries) = with_scoped_debug_logs(true, || {
            capture_logs(|| {
                emit_entry(LogEntry::new(
                    LogLevel::Debug,
                    LogSource::Backend,
                    "logging.test",
                    "Debug kept",
                    json!({ "k": "v" }),
                ));
                info("logging.test", "Info kept", json!({}));
            })
        });
        assert_eq!(enabled_entries.len(), 2);
        assert_eq!(enabled_entries[0].level, LogLevel::Debug);
        assert_eq!(enabled_entries[1].level, LogLevel::Info);

        // Verify global atomic setter toggles and restores false.
        struct RestoreFalse;
        impl Drop for RestoreFalse {
            fn drop(&mut self) {
                set_debug_logs_enabled(false);
            }
        }
        let _restore = RestoreFalse;
        set_debug_logs_enabled(true);
        assert!(is_debug_logs_enabled());
        set_debug_logs_enabled(false);
        assert!(!is_debug_logs_enabled());
    }
}
