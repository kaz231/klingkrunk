use super::coding_agents::{
    AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE, AgyDeniedAction, CodingAgentId, PERMISSION_MODE_PLAN,
    antigravity_read_only_args, augmented_path_env, format_antigravity_denied_actions,
    resolve_antigravity_binary, resolve_claude_binary,
};
use crate::text::{trim_non_empty, truncate_preview};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const PROGRESS_KIND_STATUS: &str = "status";
pub const PROGRESS_KIND_TOOL: &str = "tool";
pub(crate) const CANCELLED_ERROR: &str = "AI agent run cancelled.";
const OUTPUT_FORMAT_STREAM_JSON: &str = "stream-json";
const PROGRESS_GENERATING_RESPONSE: &str = "Generating response...";
const PROGRESS_FINISHED_RESPONSE: &str = "Finished generating response";
const CLAUDE_READ_ONLY_ALLOWED_TOOLS: &str = "Read,Glob,Grep,Bash";
const CLAUDE_READ_ONLY_DISALLOWED_TOOLS: &str = "Edit,Write,NotebookEdit";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AiAgentProgressEvent {
    pub request_id: String,
    pub message: String,
    pub kind: String,
}

#[derive(Debug, Clone)]
pub struct AiAgentRunRequest {
    pub request_id: String,
    pub working_dir: String,
    pub working_label: String,
    pub prompt: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub read_only: bool,
}

/// Agent-agnostic service interface for executing a prompt via a local coding agent CLI.
///
/// New coding agents implement this trait and register in [`resolve_ai_agent`].
pub trait AiAgentService: Send + Sync {
    #[allow(dead_code)]
    fn id(&self) -> &'static str;

    fn run_prompt(
        &self,
        req: &AiAgentRunRequest,
        cancel_flag: &AtomicBool,
        on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
    ) -> Result<String, String>;
}

/// Tracks active in-flight AI agent runs so callers can cancel them by `request_id`.
#[derive(Default)]
pub struct AiAgentJobRegistry {
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl AiAgentJobRegistry {
    pub fn register(&self, request_id: &str) -> Arc<AtomicBool> {
        let flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.jobs.lock() {
            guard.insert(request_id.to_string(), Arc::clone(&flag));
        }
        flag
    }

    pub fn cancel(&self, request_id: &str) -> bool {
        if let Ok(guard) = self.jobs.lock()
            && let Some(flag) = guard.get(request_id)
        {
            flag.store(true, Ordering::SeqCst);
            return true;
        }
        false
    }

    pub fn unregister(&self, request_id: &str) {
        if let Ok(mut guard) = self.jobs.lock() {
            guard.remove(request_id);
        }
    }
}

/// Resolves a coding agent service implementation by ID.
pub fn resolve_ai_agent(agent_id: &str) -> Result<Box<dyn AiAgentService>, String> {
    match CodingAgentId::parse(agent_id) {
        Some(CodingAgentId::Claude) => Ok(Box::new(ClaudeAgentService)),
        Some(CodingAgentId::Antigravity) => Ok(Box::new(AntigravityAgentService)),
        None => Err(format!(
            "Unsupported AI agent '{}'. Currently supported: {AGENT_ID_CLAUDE}, {AGENT_ID_ANTIGRAVITY}.",
            agent_id.trim()
        )),
    }
}

fn read_lossy_lines(stream: impl std::io::Read, mut on_line: impl FnMut(String) -> bool) {
    let mut reader = BufReader::new(stream);
    let mut buf = Vec::new();
    loop {
        buf.clear();
        match reader.read_until(b'\n', &mut buf) {
            Ok(0) | Err(_) => break,
            Ok(_) => {
                while matches!(buf.last(), Some(b'\n' | b'\r')) {
                    buf.pop();
                }
                let line = String::from_utf8_lossy(&buf).into_owned();
                if !on_line(line) {
                    break;
                }
            }
        }
    }
}

/// Spawns a CLI subprocess with piped stdout/stderr, streams each stdout line to `on_stdout_line`,
/// polls `cancel_flag` every 100ms, and checks the final exit status.
fn run_streaming_cli_command(
    agent_label: &str,
    mut cmd: Command,
    cancel_flag: &AtomicBool,
    mut on_stdout_line: impl FnMut(&str),
) -> Result<(), String> {
    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }

    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Failed to start {agent_label} CLI: {e}"))?;

    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| format!("Failed to capture {agent_label} stdout"))?;
    let stderr = child.stderr.take();

    let stderr_handle = thread::spawn(move || {
        let mut buf = String::new();
        if let Some(err_stream) = stderr {
            read_lossy_lines(err_stream, |line| {
                if !buf.is_empty() {
                    buf.push('\n');
                }
                buf.push_str(&line);
                true
            });
        }
        buf
    });

    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let stdout_handle = thread::spawn(move || {
        read_lossy_lines(stdout, |line| tx.send(line).is_ok());
    });

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CANCELLED_ERROR.to_string());
        }

        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => on_stdout_line(&line),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    let _ = stdout_handle.join();
    let status = loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err(CANCELLED_ERROR.to_string());
        }
        match child
            .try_wait()
            .map_err(|e| format!("Failed waiting for {agent_label} CLI: {e}"))?
        {
            Some(status) => break status,
            None => thread::sleep(Duration::from_millis(50)),
        }
    };
    let stderr_text = stderr_handle.join().unwrap_or_default();

    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }

    if !status.success() {
        let detail = stderr_text.trim();
        if detail.is_empty() {
            return Err(format!("{agent_label} exited with status {status}"));
        }
        return Err(format!(
            "{agent_label} failed: {}",
            truncate_preview(detail, 400)
        ));
    }

    Ok(())
}

#[derive(Debug, Deserialize)]
struct ClaudeStreamEnvelope {
    #[serde(rename = "type", default)]
    event_type: String,
    #[serde(default)]
    subtype: Option<String>,
    #[serde(default)]
    message: Option<ClaudeAssistantMessage>,
    #[serde(default)]
    is_error: bool,
    #[serde(default)]
    result: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ClaudeAssistantMessage {
    #[serde(default)]
    content: Vec<ClaudeContentBlock>,
}

#[derive(Debug, Deserialize)]
struct ClaudeContentBlock {
    #[serde(rename = "type", default)]
    block_type: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    input: Option<ClaudeToolInput>,
    #[serde(default)]
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ClaudeToolInput {
    #[serde(default)]
    file_path: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    pattern: Option<String>,
}

impl ClaudeToolInput {
    fn detail_target(&self) -> Option<&str> {
        self.file_path
            .as_deref()
            .or(self.path.as_deref())
            .or(self.pattern.as_deref())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct ParsedClaudeStreamLine {
    pub(crate) progress: Option<(String, String)>,
    pub(crate) assistant_text: Option<String>,
    pub(crate) final_result: Option<Result<String, String>>,
}

/// Parses one line of Claude CLI (`claude --output-format stream-json`) stdout.
pub(crate) fn parse_claude_stream_line(line: &str) -> ParsedClaudeStreamLine {
    let empty = ParsedClaudeStreamLine {
        progress: None,
        assistant_text: None,
        final_result: None,
    };
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('{') {
        return empty;
    }
    let envelope = match serde_json::from_str::<ClaudeStreamEnvelope>(trimmed) {
        Ok(env) => env,
        Err(err) => {
            eprintln!("[claude] Malformed stream-json line ({err}): {trimmed}");
            return empty;
        }
    };

    match envelope.event_type.as_str() {
        "system" => {
            if envelope.subtype.as_deref() == Some("init") {
                return ParsedClaudeStreamLine {
                    progress: Some((
                        PROGRESS_KIND_STATUS.to_string(),
                        "Claude Code session started".to_string(),
                    )),
                    assistant_text: None,
                    final_result: None,
                };
            }
            empty
        }
        "assistant" => {
            let Some(message) = envelope.message else {
                return empty;
            };
            let mut progress = None;
            let mut text_parts = Vec::new();
            for block in &message.content {
                match block.block_type.as_str() {
                    "tool_use" => {
                        let name = block.name.as_deref().unwrap_or(PROGRESS_KIND_TOOL);
                        let detail = block
                            .input
                            .as_ref()
                            .and_then(ClaudeToolInput::detail_target)
                            .map(|d| format!(" ({})", truncate_preview(d, 80)))
                            .unwrap_or_default();
                        progress = Some((
                            PROGRESS_KIND_TOOL.to_string(),
                            format!("Using {name}{detail}"),
                        ));
                    }
                    "text" => {
                        if let Some(t) = trim_non_empty(block.text.as_deref()) {
                            text_parts.push(t);
                        }
                    }
                    _ => {}
                }
            }
            let combined_text = if text_parts.is_empty() {
                None
            } else {
                Some(text_parts.join("\n"))
            };
            if progress.is_none() && combined_text.is_some() {
                progress = Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_GENERATING_RESPONSE.to_string(),
                ));
            }
            ParsedClaudeStreamLine {
                progress,
                assistant_text: combined_text,
                final_result: None,
            }
        }
        "result" => {
            let result_text = trim_non_empty(envelope.result.as_deref());
            let final_result = if envelope.is_error {
                let detail = result_text
                    .or_else(|| trim_non_empty(envelope.error.as_deref()))
                    .unwrap_or_else(|| "unknown error".to_string());
                Some(Err(format!("Claude Code returned an error: {detail}")))
            } else {
                result_text.map(Ok)
            };
            ParsedClaudeStreamLine {
                progress: Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_FINISHED_RESPONSE.to_string(),
                )),
                assistant_text: None,
                final_result,
            }
        }
        _ => empty,
    }
}

pub(crate) fn build_claude_prompt_args(req: &AiAgentRunRequest) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        req.prompt.clone(),
        "--output-format".to_string(),
        OUTPUT_FORMAT_STREAM_JSON.to_string(),
        "--verbose".to_string(),
        "--no-session-persistence".to_string(),
    ];
    if req.read_only {
        args.push("--permission-mode".to_string());
        args.push(PERMISSION_MODE_PLAN.to_string());
        args.push("--allowedTools".to_string());
        args.push(CLAUDE_READ_ONLY_ALLOWED_TOOLS.to_string());
        args.push("--disallowedTools".to_string());
        args.push(CLAUDE_READ_ONLY_DISALLOWED_TOOLS.to_string());
    }
    if let Some(model) = trim_non_empty(req.model.as_deref()) {
        args.push("--model".to_string());
        args.push(model);
    }
    if let Some(effort) = trim_non_empty(req.effort.as_deref()) {
        args.push("--effort".to_string());
        args.push(effort);
    }
    args
}

pub(crate) fn run_claude_prompt_with_binary(
    binary: &std::path::Path,
    req: &AiAgentRunRequest,
    cancel_flag: &AtomicBool,
    on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
) -> Result<String, String> {
    let path_env = augmented_path_env(binary);

    on_progress(AiAgentProgressEvent {
        request_id: req.request_id.clone(),
        message: format!("Starting Claude Code in {}...", req.working_label),
        kind: PROGRESS_KIND_STATUS.to_string(),
    });

    let mut cmd = Command::new(binary);
    cmd.current_dir(&req.working_dir)
        .env("PATH", path_env)
        .args(build_claude_prompt_args(req));

    let mut final_result: Option<Result<String, String>> = None;
    let mut last_assistant_text: Option<String> = None;
    let mut raw_stdout = String::new();

    let run_res = run_streaming_cli_command("Claude Code", cmd, cancel_flag, |line| {
        if !raw_stdout.is_empty() {
            raw_stdout.push('\n');
        }
        raw_stdout.push_str(line);

        let parsed = parse_claude_stream_line(line);
        if let Some((kind, message)) = parsed.progress {
            on_progress(AiAgentProgressEvent {
                request_id: req.request_id.clone(),
                message,
                kind,
            });
        }
        if let Some(text) = parsed.assistant_text {
            last_assistant_text = Some(text);
        }
        if let Some(res) = parsed.final_result {
            final_result = Some(res);
        }
    });

    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }
    if let Some(Err(err)) = final_result {
        return Err(err);
    }
    run_res?;

    if let Some(Ok(text)) = final_result {
        return Ok(text);
    }
    if let Some(text) = last_assistant_text {
        return Ok(text);
    }

    eprintln!("[claude] Unexpected stream-json stdout without result: {raw_stdout}");
    Err("Claude Code CLI returned an unexpected or empty stream response.".to_string())
}

pub struct ClaudeAgentService;

impl AiAgentService for ClaudeAgentService {
    fn id(&self) -> &'static str {
        AGENT_ID_CLAUDE
    }

    fn run_prompt(
        &self,
        req: &AiAgentRunRequest,
        cancel_flag: &AtomicBool,
        on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
    ) -> Result<String, String> {
        let binary = resolve_claude_binary().ok_or_else(|| {
            "Claude Code CLI (`claude`) was not found in PATH or standard install directories."
                .to_string()
        })?;
        run_claude_prompt_with_binary(&binary, req, cancel_flag, on_progress)
    }
}

#[derive(Debug, Deserialize)]
struct AgyStreamEnvelope {
    #[serde(default)]
    event: String,
    #[serde(default)]
    step_update: Option<AgyStreamStepUpdate>,
    #[serde(default)]
    result: Option<AgyStreamResult>,
}

#[derive(Debug, Deserialize)]
struct AgyStreamStepUpdate {
    #[serde(default)]
    step_type: String,
    #[serde(default)]
    text_delta: Option<String>,
    #[serde(default)]
    tool_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AgyStreamResult {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    response: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    denied_actions: Vec<AgyDeniedAction>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct ParsedAntigravityStreamLine {
    pub(crate) progress: Option<(String, String)>,
    pub(crate) text_delta: Option<String>,
    pub(crate) final_result: Option<Result<String, String>>,
}

/// Parses one line of Antigravity CLI (`agy --output-format stream-json`) stdout.
pub(crate) fn parse_antigravity_stream_line(line: &str) -> ParsedAntigravityStreamLine {
    let empty = ParsedAntigravityStreamLine {
        progress: None,
        text_delta: None,
        final_result: None,
    };
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('{') {
        return empty;
    }
    let envelope = match serde_json::from_str::<AgyStreamEnvelope>(trimmed) {
        Ok(env) => env,
        Err(err) => {
            eprintln!("[antigravity] Malformed stream-json line ({err}): {trimmed}");
            return empty;
        }
    };

    match envelope.event.as_str() {
        "init" => ParsedAntigravityStreamLine {
            progress: Some((
                PROGRESS_KIND_STATUS.to_string(),
                "Antigravity session started".to_string(),
            )),
            text_delta: None,
            final_result: None,
        },
        "step_update" => {
            let Some(update) = envelope.step_update else {
                return empty;
            };
            match update.step_type.as_str() {
                "agent_response" => {
                    let delta = update.text_delta.filter(|d| !d.is_empty());
                    let progress = delta.as_ref().map(|_| {
                        (
                            PROGRESS_KIND_STATUS.to_string(),
                            PROGRESS_GENERATING_RESPONSE.to_string(),
                        )
                    });
                    ParsedAntigravityStreamLine {
                        progress,
                        text_delta: delta,
                        final_result: None,
                    }
                }
                "" | "user_input" => empty,
                other => {
                    let label = update
                        .tool_name
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or(other);
                    ParsedAntigravityStreamLine {
                        progress: Some((PROGRESS_KIND_TOOL.to_string(), format!("Using {label}"))),
                        text_delta: None,
                        final_result: None,
                    }
                }
            }
        }
        "result" => {
            let Some(res) = envelope.result else {
                return empty;
            };
            let is_error = res
                .status
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .is_some_and(|s| !s.eq_ignore_ascii_case("SUCCESS"));
            let response_text = res
                .response
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            let final_result = if is_error {
                let detail = res
                    .error
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string)
                    .or(response_text)
                    .unwrap_or_else(|| "unknown error".to_string());
                Some(Err(format!("Antigravity returned an error: {detail}")))
            } else if let Some(text) = response_text {
                Some(Ok(text))
            } else {
                format_antigravity_denied_actions(&res.denied_actions).map(|denied| {
                    Err(format!(
                        "Antigravity stopped because required actions were denied in non-interactive mode: {denied}"
                    ))
                })
            };
            ParsedAntigravityStreamLine {
                progress: Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_FINISHED_RESPONSE.to_string(),
                )),
                text_delta: None,
                final_result,
            }
        }
        _ => empty,
    }
}

pub(crate) fn build_antigravity_prompt_args(req: &AiAgentRunRequest) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        req.prompt.clone(),
        "--output-format".to_string(),
        OUTPUT_FORMAT_STREAM_JSON.to_string(),
    ];
    if req.read_only {
        args.extend(
            antigravity_read_only_args(true)
                .into_iter()
                .map(str::to_string),
        );
    }
    if let Some(model) = trim_non_empty(req.model.as_deref()) {
        args.push("--model".to_string());
        args.push(model);
    }
    args
}

pub(crate) fn run_antigravity_prompt_with_binary(
    binary: &std::path::Path,
    req: &AiAgentRunRequest,
    cancel_flag: &AtomicBool,
    on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
) -> Result<String, String> {
    let path_env = augmented_path_env(binary);

    on_progress(AiAgentProgressEvent {
        request_id: req.request_id.clone(),
        message: format!("Starting Antigravity in {}...", req.working_label),
        kind: PROGRESS_KIND_STATUS.to_string(),
    });

    let mut cmd = Command::new(binary);
    cmd.current_dir(&req.working_dir)
        .env("PATH", path_env)
        .args(build_antigravity_prompt_args(req));

    let mut final_result: Option<Result<String, String>> = None;
    let mut accumulated_delta = String::new();
    let mut raw_stdout = String::new();
    let mut emitted_generating = false;

    let run_res = run_streaming_cli_command("Antigravity", cmd, cancel_flag, |line| {
        if !raw_stdout.is_empty() {
            raw_stdout.push('\n');
        }
        raw_stdout.push_str(line);

        let parsed = parse_antigravity_stream_line(line);
        if let Some((kind, message)) = parsed.progress {
            let is_gen = kind == PROGRESS_KIND_STATUS && message == PROGRESS_GENERATING_RESPONSE;
            if !is_gen || !emitted_generating {
                if is_gen {
                    emitted_generating = true;
                }
                on_progress(AiAgentProgressEvent {
                    request_id: req.request_id.clone(),
                    message,
                    kind,
                });
            }
        }
        if let Some(delta) = parsed.text_delta {
            accumulated_delta.push_str(&delta);
        }
        if let Some(res) = parsed.final_result {
            final_result = Some(res);
        }
    });

    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }
    if let Some(Err(err)) = final_result {
        return Err(err);
    }
    run_res?;

    if let Some(Ok(text)) = final_result {
        return Ok(text);
    }
    let delta_trimmed = accumulated_delta.trim();
    if !delta_trimmed.is_empty() {
        return Ok(delta_trimmed.to_string());
    }

    eprintln!("[antigravity] Unexpected stream-json stdout without result: {raw_stdout}");
    Err("Antigravity CLI returned an unexpected or empty stream response.".to_string())
}

pub struct AntigravityAgentService;

impl AiAgentService for AntigravityAgentService {
    fn id(&self) -> &'static str {
        AGENT_ID_ANTIGRAVITY
    }

    fn run_prompt(
        &self,
        req: &AiAgentRunRequest,
        cancel_flag: &AtomicBool,
        on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
    ) -> Result<String, String> {
        let binary = resolve_antigravity_binary().ok_or_else(|| {
            "Antigravity CLI (`agy`) was not found in PATH or standard install directories."
                .to_string()
        })?;
        run_antigravity_prompt_with_binary(&binary, req, cancel_flag, on_progress)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_claude_stream_line_extracts_tool_progress_and_result() {
        let tool_line = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"src/App.svelte"}}]}}"#;
        let parsed = parse_claude_stream_line(tool_line);
        assert_eq!(
            parsed.progress,
            Some((
                PROGRESS_KIND_TOOL.to_string(),
                "Using Read (src/App.svelte)".to_string()
            ))
        );
        assert!(parsed.assistant_text.is_none());
        assert!(parsed.final_result.is_none());

        let result_line =
            r#"{"type":"result","result":"{\"title\":\"Hi\",\"description\":\"Body\"}"}"#;
        let parsed2 = parse_claude_stream_line(result_line);
        assert_eq!(
            parsed2.progress,
            Some((
                PROGRESS_KIND_STATUS.to_string(),
                PROGRESS_FINISHED_RESPONSE.to_string()
            ))
        );
        assert_eq!(
            parsed2.final_result,
            Some(Ok("{\"title\":\"Hi\",\"description\":\"Body\"}".to_string()))
        );
    }

    #[test]
    fn job_registry_registers_cancels_and_unregisters() {
        let reg = AiAgentJobRegistry::default();
        let flag = reg.register("req-42");
        assert!(!flag.load(Ordering::SeqCst));
        assert!(reg.cancel("req-42"));
        assert!(flag.load(Ordering::SeqCst));
        reg.unregister("req-42");
        assert!(!reg.cancel("req-42"));
    }

    #[test]
    fn resolve_ai_agent_supports_claude_and_antigravity_and_rejects_unknown() {
        assert_eq!(
            resolve_ai_agent(AGENT_ID_CLAUDE).unwrap().id(),
            AGENT_ID_CLAUDE
        );
        assert_eq!(
            resolve_ai_agent(AGENT_ID_ANTIGRAVITY).unwrap().id(),
            AGENT_ID_ANTIGRAVITY
        );
        assert!(resolve_ai_agent("unknown-agent").is_err());
    }

    #[test]
    fn parse_antigravity_stream_line_extracts_init_delta_tool_and_result() {
        let init = r#"{"event":"init","conversation_id":"c1","init":{"cwd":"/tmp"}}"#;
        let parsed_init = parse_antigravity_stream_line(init);
        assert_eq!(
            parsed_init.progress,
            Some((
                PROGRESS_KIND_STATUS.to_string(),
                "Antigravity session started".to_string()
            ))
        );

        let delta = r#"{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"{\"title\":\"A\"}"}}"#;
        let parsed_delta = parse_antigravity_stream_line(delta);
        assert_eq!(
            parsed_delta.text_delta.as_deref(),
            Some("{\"title\":\"A\"}")
        );

        let tool = r#"{"event":"step_update","step_update":{"step_type":"tool_call","tool_name":"view_file"}}"#;
        let parsed_tool = parse_antigravity_stream_line(tool);
        assert_eq!(
            parsed_tool.progress,
            Some((
                PROGRESS_KIND_TOOL.to_string(),
                "Using view_file".to_string()
            ))
        );

        let result = r#"{"event":"result","result":{"status":"SUCCESS","response":"{\"title\":\"Hi\",\"description\":\"Body\"}"}}"#;
        let parsed_result = parse_antigravity_stream_line(result);
        assert_eq!(
            parsed_result.final_result,
            Some(Ok("{\"title\":\"Hi\",\"description\":\"Body\"}".to_string()))
        );
    }

    #[test]
    fn parse_antigravity_stream_line_handles_error_paths_and_malformed_lines() {
        let err_line = r#"{"event":"result","result":{"status":"ERROR","error":"quota exceeded"}}"#;
        let parsed_err = parse_antigravity_stream_line(err_line);
        assert_eq!(
            parsed_err.final_result,
            Some(Err(
                "Antigravity returned an error: quota exceeded".to_string()
            ))
        );

        let missing_response = r#"{"event":"result","result":{"status":"SUCCESS"}}"#;
        let parsed_missing = parse_antigravity_stream_line(missing_response);
        assert_eq!(parsed_missing.final_result, None);

        let malformed = r#"{"event":"result", broken json"#;
        let parsed_malformed = parse_antigravity_stream_line(malformed);
        assert_eq!(parsed_malformed.progress, None);
        assert_eq!(parsed_malformed.text_delta, None);
        assert_eq!(parsed_malformed.final_result, None);

        let unknown_step = r#"{"event":"step_update","step_update":{"step_type":"custom_check"}}"#;
        let parsed_unknown = parse_antigravity_stream_line(unknown_step);
        assert_eq!(
            parsed_unknown.progress,
            Some((
                PROGRESS_KIND_TOOL.to_string(),
                "Using custom_check".to_string()
            ))
        );

        let denied_empty = r#"{"event":"result","result":{"status":"SUCCESS","response":"","denied_actions":[{"action":"command","display_name":"Bash"}]}}"#;
        let parsed_denied = parse_antigravity_stream_line(denied_empty);
        assert_eq!(
            parsed_denied.final_result,
            Some(Err(
                "Antigravity stopped because required actions were denied in non-interactive mode: Bash"
                    .to_string()
            ))
        );

        let denied_with_response = r#"{"event":"result","result":{"status":"SUCCESS","response":"{\"title\":\"Recovered\",\"description\":\"Body\"}","denied_actions":[{"action":"command","display_name":"Bash"}]}}"#;
        let parsed_recovered = parse_antigravity_stream_line(denied_with_response);
        assert_eq!(
            parsed_recovered.final_result,
            Some(Ok(
                "{\"title\":\"Recovered\",\"description\":\"Body\"}".to_string()
            ))
        );
    }

    #[test]
    fn build_antigravity_prompt_args_enables_sandbox_and_read_only_settings() {
        let req = AiAgentRunRequest {
            request_id: "req-1".to_string(),
            working_dir: "/tmp/repo".to_string(),
            working_label: "repo".to_string(),
            prompt: "Draft an issue".to_string(),
            model: Some("gemini-4-neon-medium".to_string()),
            effort: None,
            read_only: true,
        };
        let args = build_antigravity_prompt_args(&req);
        let expected_ro = antigravity_read_only_args(true);
        assert_eq!(
            args,
            vec![
                "-p",
                "Draft an issue",
                "--output-format",
                "stream-json",
                expected_ro[0],
                expected_ro[1],
                expected_ro[2],
                "--model",
                "gemini-4-neon-medium",
            ]
        );
        assert!(!args.iter().any(|arg| arg == "--mode" || arg == "plan"));

        let rw_req = AiAgentRunRequest {
            read_only: false,
            model: None,
            ..req
        };
        assert_eq!(
            build_antigravity_prompt_args(&rw_req),
            vec!["-p", "Draft an issue", "--output-format", "stream-json"]
        );
    }

    #[test]
    fn build_claude_prompt_args_permits_bash_and_blocks_edits_in_read_only() {
        let req = AiAgentRunRequest {
            request_id: "req-2".to_string(),
            working_dir: "/tmp/repo".to_string(),
            working_label: "repo".to_string(),
            prompt: "Draft an issue".to_string(),
            model: Some("sonnet".to_string()),
            effort: Some("medium".to_string()),
            read_only: true,
        };
        assert_eq!(
            build_claude_prompt_args(&req),
            vec![
                "-p",
                "Draft an issue",
                "--output-format",
                "stream-json",
                "--verbose",
                "--no-session-persistence",
                "--permission-mode",
                "plan",
                "--allowedTools",
                "Read,Glob,Grep,Bash",
                "--disallowedTools",
                "Edit,Write,NotebookEdit",
                "--model",
                "sonnet",
                "--effort",
                "medium",
            ]
        );

        let rw_req = AiAgentRunRequest {
            read_only: false,
            model: None,
            effort: None,
            ..req
        };
        assert_eq!(
            build_claude_prompt_args(&rw_req),
            vec![
                "-p",
                "Draft an issue",
                "--output-format",
                "stream-json",
                "--verbose",
                "--no-session-persistence",
            ]
        );
    }

    #[test]
    fn parse_claude_stream_line_reports_is_error_results() {
        let err_line = r#"{"type":"result","is_error":true,"result":"API rate limit reached"}"#;
        let parsed = parse_claude_stream_line(err_line);
        assert_eq!(
            parsed.final_result,
            Some(Err(
                "Claude Code returned an error: API rate limit reached".to_string()
            ))
        );
    }

    #[cfg(unix)]
    fn write_mock_cli_script(dir: &std::path::Path, name: &str, body: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let script_path = dir.join(name);
        std::fs::write(&script_path, format!("#!/bin/sh\n{body}\n")).unwrap();
        let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script_path, perms).unwrap();
        script_path
    }

    #[cfg(unix)]
    fn sample_run_request(working_dir: &std::path::Path) -> AiAgentRunRequest {
        AiAgentRunRequest {
            request_id: "req-test".to_string(),
            working_dir: working_dir.to_string_lossy().into_owned(),
            working_label: "repo".to_string(),
            prompt: "Draft an issue".to_string(),
            model: None,
            effort: None,
            read_only: true,
        }
    }

    #[cfg(unix)]
    #[test]
    fn claude_waits_for_delayed_completion_and_rejects_empty_stream_output() {
        let dir = tempfile::tempdir().unwrap();
        let done_marker = dir.path().join("claude-exited");
        let script = write_mock_cli_script(
            dir.path(),
            "mock-claude.sh",
            &format!(
                r#"
printf '%s\n' '{{"type":"system","subtype":"init"}}'
printf '%s\n' '{{"type":"assistant","message":{{"content":[{{"type":"text","text":"Checking repo..."}}]}}}}'
sleep 0.2
printf '%s\n' '{{"type":"result","result":"{{\"title\":\"Final title\",\"description\":\"Final body\"}}"}}'
sleep 0.1
touch '{}'
"#,
                done_marker.display()
            ),
        );
        let req = sample_run_request(dir.path());
        let cancel = AtomicBool::new(false);
        let events = Mutex::new(Vec::new());

        let output = run_claude_prompt_with_binary(&script, &req, &cancel, &|ev| {
            events.lock().unwrap().push(ev);
        })
        .unwrap();

        assert!(done_marker.exists());
        assert_eq!(
            output,
            r#"{"title":"Final title","description":"Final body"}"#
        );
        let recorded = events.lock().unwrap();
        assert!(
            recorded
                .iter()
                .any(|e| e.message == PROGRESS_FINISHED_RESPONSE)
        );

        let empty_script = write_mock_cli_script(
            dir.path(),
            "mock-claude-empty.sh",
            r#"
printf '%s\n' '{"type":"system","subtype":"init"}'
printf '%s\n' '{"type":"result","result":""}'
"#,
        );
        let err = run_claude_prompt_with_binary(&empty_script, &req, &cancel, &|_| {}).unwrap_err();
        assert!(err.contains("unexpected or empty stream response"));
    }

    #[cfg(unix)]
    #[test]
    fn antigravity_waits_for_delayed_completion_and_rejects_invalid_stream_output() {
        let dir = tempfile::tempdir().unwrap();
        let delayed_script = write_mock_cli_script(
            dir.path(),
            "mock-agy-ok.sh",
            r#"
printf '%s\n' '{"event":"init"}'
printf '%s\n' '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"Working..."}}'
sleep 0.25
printf '%s\n' '{"event":"result","result":{"status":"SUCCESS","response":"{\"title\":\"Delayed AGY\",\"description\":\"Full body\"}"}}'
"#,
        );
        let req = sample_run_request(dir.path());
        let cancel = AtomicBool::new(false);
        let output =
            run_antigravity_prompt_with_binary(&delayed_script, &req, &cancel, &|_| {}).unwrap();
        assert_eq!(
            output,
            r#"{"title":"Delayed AGY","description":"Full body"}"#
        );

        let empty_script = write_mock_cli_script(
            dir.path(),
            "mock-agy-empty.sh",
            r#"
printf '%s\n' '{"event":"init"}'
printf '%s\n' '{"event":"result","result":{"status":"SUCCESS","response":""}}'
"#,
        );
        let err =
            run_antigravity_prompt_with_binary(&empty_script, &req, &cancel, &|_| {}).unwrap_err();
        assert!(err.contains("unexpected or empty stream response"));
    }

    #[cfg(unix)]
    #[test]
    fn claude_and_antigravity_cancel_while_waiting_on_delayed_process() {
        let dir = tempfile::tempdir().unwrap();
        let claude_script = write_mock_cli_script(
            dir.path(),
            "mock-claude-slow.sh",
            r#"
printf '%s\n' '{"type":"system","subtype":"init"}'
exec sleep 5
"#,
        );
        let agy_script = write_mock_cli_script(
            dir.path(),
            "mock-agy-slow.sh",
            r#"
printf '%s\n' '{"event":"init"}'
exec sleep 5
"#,
        );

        for (is_claude, script) in [(true, claude_script), (false, agy_script)] {
            let registry = Arc::new(AiAgentJobRegistry::default());
            let cancel_flag = registry.register("req-cancel");
            let reg_for_thread = Arc::clone(&registry);
            let canceller = thread::spawn(move || {
                thread::sleep(Duration::from_millis(80));
                assert!(reg_for_thread.cancel("req-cancel"));
            });

            let req = AiAgentRunRequest {
                request_id: "req-cancel".to_string(),
                ..sample_run_request(dir.path())
            };
            let res = if is_claude {
                run_claude_prompt_with_binary(&script, &req, &cancel_flag, &|_| {})
            } else {
                run_antigravity_prompt_with_binary(&script, &req, &cancel_flag, &|_| {})
            };
            canceller.join().unwrap();
            registry.unregister("req-cancel");
            assert_eq!(res.unwrap_err(), CANCELLED_ERROR);
        }
    }
}
