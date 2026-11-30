use crate::db::AGENT_ID_CLAUDE;
use crate::text::{trim_non_empty, truncate_preview};
use crate::workflow_runner::{augmented_path_env, resolve_claude_binary};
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
/// New coding agents (e.g., Codex, Antigravity) implement this trait and register in
/// [`resolve_ai_agent`].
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
    match agent_id.trim().to_ascii_lowercase().as_str() {
        AGENT_ID_CLAUDE => Ok(Box::new(ClaudeAgentService)),
        other => Err(format!(
            "Unsupported AI agent '{other}'. Currently supported: {AGENT_ID_CLAUDE}."
        )),
    }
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
            .arg("--no-session-persistence")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if req.read_only {
            cmd.arg("--permission-mode")
                .arg("plan")
                .arg("--allowedTools")
                .arg("Read,Glob,Grep");
        }
        if let Some(model) = trim_non_empty(req.model.as_deref()) {
            cmd.arg("--model").arg(model);
        }
        if let Some(effort) = trim_non_empty(req.effort.as_deref()) {
            cmd.arg("--effort").arg(effort);
        }

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to start Claude Code CLI: {e}"))?;

        let stdout = child
            .stdout
            .take()
            .ok_or_else(|| "Failed to capture Claude Code stdout".to_string())?;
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

        let mut final_result_text: Option<String> = None;
        let mut last_assistant_text: Option<String> = None;
        let mut raw_fallback = String::new();

        loop {
            if cancel_flag.load(Ordering::SeqCst) {
                let _ = child.kill();
                let _ = child.wait();
                return Err("AI agent run cancelled.".to_string());
            }

            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(line) => {
                    if !raw_fallback.is_empty() {
                        raw_fallback.push('\n');
                    }
                    raw_fallback.push_str(&line);

                    let is_result_line = serde_json::from_str::<Value>(line.trim())
                        .ok()
                        .and_then(|v| {
                            v.get("type")
                                .and_then(|t| t.as_str())
                                .map(|s| s == "result")
                        })
                        .unwrap_or(false);

                    let (progress, text) = parse_claude_stream_line(&line);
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
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }

        let _ = stdout_handle.join();
        let status = child
            .wait()
            .map_err(|e| format!("Failed waiting for Claude Code CLI: {e}"))?;
        let stderr_text = stderr_handle.join().unwrap_or_default();

        if cancel_flag.load(Ordering::SeqCst) {
            return Err("AI agent run cancelled.".to_string());
        }

        if !status.success() {
            let detail = stderr_text.trim();
            if detail.is_empty() {
                return Err(format!("Claude Code exited with status {status}"));
            }
            return Err(format!(
                "Claude Code failed: {}",
                truncate_preview(detail, 400)
            ));
        }

        Ok(final_result_text
            .or(last_assistant_text)
            .unwrap_or(raw_fallback))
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
    fn resolve_ai_agent_supports_claude_and_rejects_unknown() {
        assert_eq!(
            resolve_ai_agent(AGENT_ID_CLAUDE).unwrap().id(),
            AGENT_ID_CLAUDE
        );
        assert!(resolve_ai_agent("unknown-agent").is_err());
    }
}
