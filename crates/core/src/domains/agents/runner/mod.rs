mod antigravity;
mod claude;
mod codex;

use self::antigravity::AntigravityRunner;
use self::claude::ClaudeRunner;
use self::codex::CodexRunner;
use super::coding_agents::{
    AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE, AGENT_ID_CODEX, CodingAgentId, augmented_path_env,
};
use crate::text::{trim_non_empty, truncate_preview};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const PROGRESS_KIND_STATUS: &str = "status";
pub const PROGRESS_KIND_TOOL: &str = "tool";
pub(crate) const CANCELLED_ERROR: &str = "AI agent run cancelled.";
pub(super) const OUTPUT_FORMAT_STREAM_JSON: &str = "stream-json";
pub(super) const PROGRESS_GENERATING_RESPONSE: &str = "Generating response...";
pub(super) const PROGRESS_FINISHED_RESPONSE: &str = "Finished generating response";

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
/// New coding agents implement [`CliPromptRunner`] and register in [`resolve_ai_agent`].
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

/// How a parsed stream line updates the fallback response buffer when no explicit
/// final result event is emitted.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum FallbackTextUpdate {
    /// Replaces any previously recorded message candidate.
    Replace(String),
    /// Appends an incremental text delta to the accumulated candidate.
    AppendDelta(String),
}

#[derive(Debug, PartialEq, Eq)]
pub(super) struct ParsedStreamLine {
    pub(super) progress: Option<(String, String)>,
    pub(super) fallback_text: Option<FallbackTextUpdate>,
    pub(super) final_result: Option<Result<String, String>>,
}

impl ParsedStreamLine {
    pub(super) const fn empty() -> Self {
        Self {
            progress: None,
            fallback_text: None,
            final_result: None,
        }
    }
}

/// Common abstraction for CLI-based streaming coding agent prompt runners.
pub(crate) trait CliPromptRunner: Send + Sync {
    fn agent_id(&self) -> CodingAgentId;
    fn resolve_binary(&self) -> Option<PathBuf>;
    fn build_prompt_args(&self, req: &AiAgentRunRequest) -> Vec<String>;
    fn parse_stream_line(&self, line: &str) -> ParsedStreamLine;
}

#[derive(Default)]
struct FallbackTextAccumulator {
    buffer: Option<String>,
}

impl FallbackTextAccumulator {
    fn apply(&mut self, update: FallbackTextUpdate) {
        match update {
            FallbackTextUpdate::Replace(text) => {
                self.buffer = Some(text);
            }
            FallbackTextUpdate::AppendDelta(delta) => {
                self.buffer.get_or_insert_with(String::new).push_str(&delta);
            }
        }
    }

    fn finish(self) -> Option<String> {
        self.buffer.and_then(|s| trim_non_empty(Some(s.as_str())))
    }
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
        Some(CodingAgentId::Codex) => Ok(Box::new(CodexAgentService)),
        None => Err(format!(
            "Unsupported AI agent '{}'. Currently supported: {AGENT_ID_CLAUDE}, {AGENT_ID_ANTIGRAVITY}, {AGENT_ID_CODEX}.",
            agent_id.trim()
        )),
    }
}

pub(super) fn parse_json_stream_envelope<T: DeserializeOwned>(tag: &str, line: &str) -> Option<T> {
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('{') {
        return None;
    }
    match serde_json::from_str::<T>(trimmed) {
        Ok(env) => Some(env),
        Err(err) => {
            crate::logging::warn(
                "agents.runner",
                "Malformed agent stream-json line",
                serde_json::json!({
                    "agent_tag": tag,
                    "origin_error": err.to_string(),
                    "line": trimmed,
                }),
            );
            None
        }
    }
}

fn start_agent_cli_command(
    binary: &Path,
    agent_label: &str,
    args: Vec<String>,
    req: &AiAgentRunRequest,
    on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
) -> Command {
    let path_env = augmented_path_env(binary);
    on_progress(AiAgentProgressEvent {
        request_id: req.request_id.clone(),
        message: format!("Starting {agent_label} in {}...", req.working_label),
        kind: PROGRESS_KIND_STATUS.to_string(),
    });
    let mut cmd = Command::new(binary);
    cmd.current_dir(&req.working_dir)
        .env("PATH", path_env)
        .args(args);
    cmd
}

fn finish_agent_stream(
    agent_tag: &str,
    agent_label: &str,
    cancel_flag: &AtomicBool,
    run_res: Result<(), String>,
    final_result: Option<Result<String, String>>,
    fallback_text: Option<String>,
    raw_stdout: &str,
) -> Result<String, String> {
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
    if let Some(text) = fallback_text {
        return Ok(text);
    }

    crate::logging::warn(
        "agents.runner",
        "Unexpected stream-json stdout without result",
        serde_json::json!({
            "agent_tag": agent_tag,
            "response": raw_stdout,
        }),
    );
    Err(format!(
        "{agent_label} CLI returned an unexpected or empty stream response."
    ))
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

pub(crate) fn run_prompt_with_runner<R: CliPromptRunner>(
    runner: &R,
    req: &AiAgentRunRequest,
    cancel_flag: &AtomicBool,
    on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
) -> Result<String, String> {
    let agent_id = runner.agent_id();
    let binary = runner.resolve_binary().ok_or_else(|| {
        format!(
            "{} CLI (`{}`) was not found in PATH or standard install directories.",
            agent_id.display_name(),
            agent_id.binary_name()
        )
    })?;
    run_prompt_with_binary(runner, &binary, req, cancel_flag, on_progress)
}

pub(crate) fn run_prompt_with_binary<R: CliPromptRunner>(
    runner: &R,
    binary: &Path,
    req: &AiAgentRunRequest,
    cancel_flag: &AtomicBool,
    on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
) -> Result<String, String> {
    let agent_id = runner.agent_id();
    let agent_label = agent_id.display_name();
    let cmd = start_agent_cli_command(
        binary,
        agent_label,
        runner.build_prompt_args(req),
        req,
        on_progress,
    );

    let mut final_result: Option<Result<String, String>> = None;
    let mut fallback = FallbackTextAccumulator::default();
    let mut raw_stdout = String::new();
    let mut emitted_generating = false;

    let run_res = run_streaming_cli_command(agent_label, cmd, cancel_flag, |line| {
        if !raw_stdout.is_empty() {
            raw_stdout.push('\n');
        }
        raw_stdout.push_str(line);

        let parsed = runner.parse_stream_line(line);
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
        if let Some(update) = parsed.fallback_text {
            fallback.apply(update);
        }
        if let Some(res) = parsed.final_result {
            final_result = Some(res);
        }
    });

    finish_agent_stream(
        agent_id.as_str(),
        agent_label,
        cancel_flag,
        run_res,
        final_result,
        fallback.finish(),
        &raw_stdout,
    )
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
        run_prompt_with_runner(&ClaudeRunner, req, cancel_flag, on_progress)
    }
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
        run_prompt_with_runner(&AntigravityRunner, req, cancel_flag, on_progress)
    }
}

pub struct CodexAgentService;

impl AiAgentService for CodexAgentService {
    fn id(&self) -> &'static str {
        AGENT_ID_CODEX
    }

    fn run_prompt(
        &self,
        req: &AiAgentRunRequest,
        cancel_flag: &AtomicBool,
        on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
    ) -> Result<String, String> {
        run_prompt_with_runner(&CodexRunner, req, cancel_flag, on_progress)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    pub(super) fn write_mock_cli_script(dir: &Path, name: &str, body: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let script_path = dir.join(name);
        std::fs::write(&script_path, format!("#!/bin/sh\n{body}\n")).unwrap();
        let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script_path, perms).unwrap();
        script_path
    }

    #[cfg(unix)]
    pub(super) fn sample_run_request(working_dir: &Path) -> AiAgentRunRequest {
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
    fn resolve_ai_agent_supports_claude_antigravity_and_codex_and_rejects_unknown() {
        assert_eq!(
            resolve_ai_agent(AGENT_ID_CLAUDE).unwrap().id(),
            AGENT_ID_CLAUDE
        );
        assert_eq!(
            resolve_ai_agent(AGENT_ID_ANTIGRAVITY).unwrap().id(),
            AGENT_ID_ANTIGRAVITY
        );
        assert_eq!(
            resolve_ai_agent(AGENT_ID_CODEX).unwrap().id(),
            AGENT_ID_CODEX
        );
        assert_eq!(resolve_ai_agent("  CODEX ").unwrap().id(), AGENT_ID_CODEX);
        assert!(resolve_ai_agent("unknown-agent").is_err());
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
                run_prompt_with_binary(&ClaudeRunner, &script, &req, &cancel_flag, &|_| {})
            } else {
                run_prompt_with_binary(&AntigravityRunner, &script, &req, &cancel_flag, &|_| {})
            };
            canceller.join().unwrap();
            registry.unregister("req-cancel");
            assert_eq!(res.unwrap_err(), CANCELLED_ERROR);
        }
    }
}
