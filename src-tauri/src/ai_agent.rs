use crate::coding_agents::{
    AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE, AgyDeniedAction, CodingAgentId, PERMISSION_MODE_PLAN,
    augmented_path_env, format_antigravity_denied_actions, resolve_antigravity_binary,
    resolve_claude_binary,
};
use crate::text::{trim_non_empty, truncate_preview};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const PROGRESS_KIND_STATUS: &str = "status";
pub const PROGRESS_KIND_TOOL: &str = "tool";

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

/// Spawns a CLI subprocess with piped stdout/stderr, streams each stdout line to `on_stdout_line`,
/// polls `cancel_flag` every 100ms, and checks the final exit status.
fn run_streaming_cli_command(
    agent_label: &str,
    mut cmd: Command,
    cancel_flag: &AtomicBool,
    mut on_stdout_line: impl FnMut(&str),
) -> Result<(), String> {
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
            let reader = BufReader::new(err_stream);
            for line in reader.lines().map_while(Result::ok) {
                if !buf.is_empty() {
                    buf.push('\n');
                }
                buf.push_str(&line);
            }
        }
        buf
    });

    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let stdout_handle = thread::spawn(move || {
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            if tx.send(line).is_err() {
                break;
            }
        }
    });

    loop {
        if cancel_flag.load(Ordering::SeqCst) {
            let _ = child.kill();
            let _ = child.wait();
            return Err("AI agent run cancelled.".to_string());
        }

        match rx.recv_timeout(Duration::from_millis(100)) {
            Ok(line) => on_stdout_line(&line),
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
        }
    }

    let _ = stdout_handle.join();
    let status = child
        .wait()
        .map_err(|e| format!("Failed waiting for {agent_label} CLI: {e}"))?;
    let stderr_text = stderr_handle.join().unwrap_or_default();

    if cancel_flag.load(Ordering::SeqCst) {
        return Err("AI agent run cancelled.".to_string());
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

/// Parses one line of Claude CLI `stream-json` stdout, returning an optional `(kind, message)`
/// progress update and/or assistant/result text.
pub(crate) fn parse_claude_stream_line(line: &str) -> (Option<(String, String)>, Option<String>) {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return (None, None);
    }
    let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
        return (None, None);
    };
    let Some(obj) = val.as_object() else {
        return (None, None);
    };
    let event_type = obj.get("type").and_then(|v| v.as_str()).unwrap_or("");

    match event_type {
        "system" => {
            let subtype = obj.get("subtype").and_then(|v| v.as_str()).unwrap_or("");
            if subtype == "init" {
                return (
                    Some((
                        PROGRESS_KIND_STATUS.to_string(),
                        "Claude Code session started".to_string(),
                    )),
                    None,
                );
            }
            (None, None)
        }
        "assistant" => {
            if let Some(contents) = obj
                .get("message")
                .and_then(|m| m.get("content"))
                .and_then(|c| c.as_array())
            {
                let mut progress = None;
                let mut text_parts = Vec::new();
                for block in contents {
                    let btype = block.get("type").and_then(|v| v.as_str()).unwrap_or("");
                    if btype == "tool_use" {
                        let name = block
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or(PROGRESS_KIND_TOOL);
                        let detail = block
                            .get("input")
                            .and_then(|inp| {
                                inp.get("file_path")
                                    .or_else(|| inp.get("path"))
                                    .or_else(|| inp.get("pattern"))
                                    .and_then(|v| v.as_str())
                            })
                            .map(|d| format!(" ({})", truncate_preview(d, 80)))
                            .unwrap_or_default();
                        progress = Some((
                            PROGRESS_KIND_TOOL.to_string(),
                            format!("Using {name}{detail}"),
                        ));
                    } else if btype == "text"
                        && let Some(t) = block.get("text").and_then(|v| v.as_str())
                        && !t.trim().is_empty()
                    {
                        text_parts.push(t.trim().to_string());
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
                        "Generating response...".to_string(),
                    ));
                }
                return (progress, combined_text);
            }
            (None, None)
        }
        "result" => {
            let result_text = obj
                .get("result")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            (
                Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    "Finished generating response".to_string(),
                )),
                result_text,
            )
        }
        _ => (None, None),
    }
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
        let path_env = augmented_path_env(&binary);

        on_progress(AiAgentProgressEvent {
            request_id: req.request_id.clone(),
            message: format!("Starting Claude Code in {}...", req.working_label),
            kind: PROGRESS_KIND_STATUS.to_string(),
        });

        let mut cmd = Command::new(&binary);
        cmd.current_dir(&req.working_dir)
            .env("PATH", path_env)
            .arg("-p")
            .arg(&req.prompt)
            .arg("--output-format")
            .arg("stream-json")
            .arg("--verbose")
            .arg("--no-session-persistence");

        if req.read_only {
            cmd.arg("--permission-mode")
                .arg(PERMISSION_MODE_PLAN)
                .arg("--allowedTools")
                .arg("Read,Glob,Grep");
        }
        if let Some(model) = trim_non_empty(req.model.as_deref()) {
            cmd.arg("--model").arg(model);
        }
        if let Some(effort) = trim_non_empty(req.effort.as_deref()) {
            cmd.arg("--effort").arg(effort);
        }

        let mut final_result_text: Option<String> = None;
        let mut last_assistant_text: Option<String> = None;
        let mut raw_fallback = String::new();

        run_streaming_cli_command("Claude Code", cmd, cancel_flag, |line| {
            if !raw_fallback.is_empty() {
                raw_fallback.push('\n');
            }
            raw_fallback.push_str(line);

            let is_result_line = serde_json::from_str::<Value>(line.trim())
                .ok()
                .and_then(|v| {
                    v.get("type")
                        .and_then(|t| t.as_str())
                        .map(|s| s == "result")
                })
                .unwrap_or(false);

            let (progress, text) = parse_claude_stream_line(line);
            if let Some((kind, message)) = progress {
                on_progress(AiAgentProgressEvent {
                    request_id: req.request_id.clone(),
                    message,
                    kind,
                });
            }
            if let Some(t) = text {
                if is_result_line {
                    final_result_text = Some(t);
                } else {
                    last_assistant_text = Some(t);
                }
            }
        })?;

        Ok(final_result_text
            .or(last_assistant_text)
            .unwrap_or(raw_fallback))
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
                            "Generating response...".to_string(),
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
                    "Finished generating response".to_string(),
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
        "stream-json".to_string(),
    ];
    if req.read_only {
        args.push("--mode".to_string());
        args.push(PERMISSION_MODE_PLAN.to_string());
        args.push("--sandbox".to_string());
    }
    if let Some(model) = trim_non_empty(req.model.as_deref()) {
        args.push("--model".to_string());
        args.push(model);
    }
    args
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
        let path_env = augmented_path_env(&binary);

        on_progress(AiAgentProgressEvent {
            request_id: req.request_id.clone(),
            message: format!("Starting Antigravity in {}...", req.working_label),
            kind: PROGRESS_KIND_STATUS.to_string(),
        });

        let mut cmd = Command::new(&binary);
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
                let is_gen = kind == PROGRESS_KIND_STATUS && message == "Generating response...";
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
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_claude_stream_line_extracts_tool_progress_and_result() {
        let tool_line = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"src/App.svelte"}}]}}"#;
        let (progress, text) = parse_claude_stream_line(tool_line);
        assert_eq!(
            progress,
            Some((
                PROGRESS_KIND_TOOL.to_string(),
                "Using Read (src/App.svelte)".to_string()
            ))
        );
        assert!(text.is_none());

        let result_line =
            r#"{"type":"result","result":"{\"title\":\"Hi\",\"description\":\"Body\"}"}"#;
        let (progress2, text2) = parse_claude_stream_line(result_line);
        assert_eq!(
            progress2,
            Some((
                PROGRESS_KIND_STATUS.to_string(),
                "Finished generating response".to_string()
            ))
        );
        assert_eq!(
            text2.as_deref(),
            Some("{\"title\":\"Hi\",\"description\":\"Body\"}")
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
    fn build_antigravity_prompt_args_enables_plan_and_sandbox_for_read_only() {
        let req = AiAgentRunRequest {
            request_id: "req-1".to_string(),
            working_dir: "/tmp/repo".to_string(),
            working_label: "repo".to_string(),
            prompt: "Draft an issue".to_string(),
            model: Some("gemini-4-neon-medium".to_string()),
            effort: None,
            read_only: true,
        };
        assert_eq!(
            build_antigravity_prompt_args(&req),
            vec![
                "-p",
                "Draft an issue",
                "--output-format",
                "stream-json",
                "--mode",
                "plan",
                "--sandbox",
                "--model",
                "gemini-4-neon-medium",
            ]
        );
    }
}
