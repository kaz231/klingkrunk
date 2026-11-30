use crate::db::{AGENT_ID_CLAUDE, IssueHosting, IssueSpec};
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

pub const ISSUE_DRAFT_PROGRESS_EVENT: &str = "issue-draft-progress";
const PROGRESS_KIND_STATUS: &str = "status";
const PROGRESS_KIND_TOOL: &str = "tool";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GeneratedIssueDraft {
    pub title: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IssueDraftProgressEvent {
    pub request_id: String,
    pub message: String,
    pub kind: String,
}

#[derive(Debug, Clone)]
pub struct IssueDraftRequest {
    pub request_id: String,
    pub spec: IssueSpec,
    pub user_description: String,
    pub previous_draft: Option<GeneratedIssueDraft>,
    pub feedback: Option<String>,
}

/// Agent-agnostic interface for generating a structured issue draft (`title` + `description`).
///
/// New coding agents (e.g., Codex, Antigravity) implement this trait and register in
/// [`resolve_draft_agent`].
pub trait IssueDraftAgent: Send + Sync {
    #[allow(dead_code)]
    fn id(&self) -> &'static str;

    fn generate_draft(
        &self,
        req: &IssueDraftRequest,
        cancel_flag: &AtomicBool,
        on_progress: &(dyn Fn(IssueDraftProgressEvent) + Send + Sync),
    ) -> Result<GeneratedIssueDraft, String>;
}

/// Tracks active in-flight issue draft generations so the UI can cancel them.
#[derive(Default)]
pub struct IssueDraftJobRegistry {
    jobs: Mutex<HashMap<String, Arc<AtomicBool>>>,
}

impl IssueDraftJobRegistry {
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

/// Resolves an agent adapter by ID.
pub fn resolve_draft_agent(agent_id: &str) -> Result<Box<dyn IssueDraftAgent>, String> {
    match agent_id.trim().to_ascii_lowercase().as_str() {
        AGENT_ID_CLAUDE => Ok(Box::new(ClaudeIssueDraftAgent)),
        other => Err(format!(
            "Unsupported AI agent '{other}' for issue draft generation. Currently supported: {AGENT_ID_CLAUDE}."
        )),
    }
}

/// Builds the agent-agnostic prompt combining spec instructions, target metadata,
/// user task description, and optional regeneration feedback.
pub fn build_issue_draft_prompt(req: &IssueDraftRequest) -> String {
    let spec = &req.spec;
    let hosting_label = spec.hosting().map_or(
        IssueHosting::Github.display_name(),
        IssueHosting::display_name,
    );

    let mut lines = Vec::new();
    lines.push(format!(
        "You are drafting a {hosting_label} issue for the project \"{}\".",
        spec.project_name
    ));
    lines.push(
        "You have read-only access to the project repository in the current working directory. Inspect relevant files if helpful to make the issue accurate and concrete, but DO NOT modify any files or run write commands."
            .to_string(),
    );
    lines.push(String::new());

    lines.push("## Target Issue Metadata".to_string());
    lines.push(format!("- Issue Hosting: {hosting_label}"));
    if spec.is_jira_issue() {
        if let Some(proj) = spec.jira_project_key.as_deref() {
            lines.push(format!("- Jira Project: {proj}"));
        }
        if let Some(issue_type) = spec.jira_issue_type.as_deref() {
            lines.push(format!("- Jira Issue Type: {issue_type}"));
        }
    } else if let Some(repo) = spec.github_repo.as_deref() {
        lines.push(format!("- GitHub Repository: {repo}"));
    }
    if !spec.labels.is_empty() {
        lines.push(format!("- Labels: {}", spec.labels.join(", ")));
    }
    lines.push(String::new());

    if !spec.title_spec.trim().is_empty() {
        lines.push("## Title Specification".to_string());
        lines.push(spec.title_spec.trim().to_string());
        lines.push(String::new());
    }

    if !spec.description_spec.trim().is_empty() {
        lines.push("## Description Specification".to_string());
        lines.push(spec.description_spec.trim().to_string());
        lines.push(String::new());
    }

    lines.push("## User Task Description".to_string());
    lines.push(req.user_description.trim().to_string());
    lines.push(String::new());

    if let Some(prev) = &req.previous_draft {
        lines.push("## Previous Draft".to_string());
        lines.push(format!("Title: {}", prev.title));
        lines.push("Description:".to_string());
        lines.push(prev.description.clone());
        lines.push(String::new());
    }

    if let Some(feedback) = trim_non_empty(req.feedback.as_deref()) {
        lines.push("## Requested Revisions / Feedback".to_string());
        lines.push(feedback);
        lines.push(String::new());
    }

    lines.push("## Output Format".to_string());
    lines.push(
        "Respond with ONLY a valid JSON object (no surrounding prose) with exactly two string fields:"
            .to_string(),
    );
    lines.push(
        "{\"title\": \"<concise issue title>\", \"description\": \"<markdown issue description>\"}"
            .to_string(),
    );

    lines.join("\n")
}

/// Extracts `{ "title", "description" }` from raw model text (handles fenced JSON or embedded JSON).
pub fn parse_issue_draft_json(raw: &str) -> Result<GeneratedIssueDraft, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AI agent returned an empty response.".to_string());
    }

    // 1. Direct JSON parse
    if let Some(draft) = try_parse_draft_value(trimmed) {
        return Ok(draft);
    }

    // 2. Fenced code block ```json ... ``` or ``` ... ```
    for fence in ["```json", "```JSON", "```"] {
        if let Some(start_idx) = trimmed.find(fence) {
            let after_fence = &trimmed[start_idx + fence.len()..];
            if let Some(end_idx) = after_fence.find("```") {
                let candidate = after_fence[..end_idx].trim();
                if let Some(draft) = try_parse_draft_value(candidate) {
                    return Ok(draft);
                }
            }
        }
    }

    // 3. Outermost `{ ... }` slice
    if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}'))
        && start < end
        && let Some(draft) = try_parse_draft_value(&trimmed[start..=end])
    {
        return Ok(draft);
    }

    Err(format!(
        "Could not parse JSON draft with \"title\" and \"description\" from agent output: {}",
        truncate_preview(trimmed, 240)
    ))
}

fn try_parse_draft_value(candidate: &str) -> Option<GeneratedIssueDraft> {
    let val = serde_json::from_str::<Value>(candidate).ok()?;
    let obj = val.as_object()?;
    let title = obj
        .get("title")
        .or_else(|| obj.get("summary"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let description = obj
        .get("description")
        .or_else(|| obj.get("body"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    Some(GeneratedIssueDraft { title, description })
}

/// Parses one line of Claude CLI `stream-json` stdout, returning an optional progress message
/// and/or final result text.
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
                        "Drafting issue content...".to_string(),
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
                    "Finished generating draft".to_string(),
                )),
                result_text,
            )
        }
        _ => (None, None),
    }
}

pub struct ClaudeIssueDraftAgent;

impl IssueDraftAgent for ClaudeIssueDraftAgent {
    fn id(&self) -> &'static str {
        AGENT_ID_CLAUDE
    }

    fn generate_draft(
        &self,
        req: &IssueDraftRequest,
        cancel_flag: &AtomicBool,
        on_progress: &(dyn Fn(IssueDraftProgressEvent) + Send + Sync),
    ) -> Result<GeneratedIssueDraft, String> {
        let binary = resolve_claude_binary().ok_or_else(|| {
            "Claude Code CLI (`claude`) was not found in PATH or standard install directories."
                .to_string()
        })?;
        let path_env = augmented_path_env(&binary);
        let prompt = build_issue_draft_prompt(req);

        on_progress(IssueDraftProgressEvent {
            request_id: req.request_id.clone(),
            message: format!("Starting Claude Code in {}...", req.spec.project_name),
            kind: PROGRESS_KIND_STATUS.to_string(),
        });

        let mut cmd = Command::new(&binary);
        cmd.current_dir(&req.spec.project_path)
            .env("PATH", path_env)
            .arg("-p")
            .arg(&prompt)
            .arg("--output-format")
            .arg("stream-json")
            .arg("--verbose")
            .arg("--no-session-persistence")
            .arg("--permission-mode")
            .arg("plan")
            .arg("--allowedTools")
            .arg("Read,Glob,Grep")
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        if let Some(model) = trim_non_empty(req.spec.agent_model.as_deref()) {
            cmd.arg("--model").arg(model);
        }
        if let Some(effort) = trim_non_empty(req.spec.agent_effort.as_deref()) {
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
                return Err("Draft generation cancelled.".to_string());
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
                        on_progress(IssueDraftProgressEvent {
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
            return Err("Draft generation cancelled.".to_string());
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

        let candidate = final_result_text
            .or(last_assistant_text)
            .unwrap_or(raw_fallback);

        parse_issue_draft_json(&candidate)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_spec() -> IssueSpec {
        IssueSpec {
            id: 1,
            title: "Backend Story".to_string(),
            project_id: 10,
            project_name: "klingkrunk".to_string(),
            project_path: "/tmp/klingkrunk".to_string(),
            issue_hosting: "jira".to_string(),
            jira_project_key: Some("ENG".to_string()),
            jira_issue_type: Some("Story".to_string()),
            github_repo: None,
            labels: vec!["backend".to_string(), "api".to_string()],
            title_spec: "Use imperative mood, max 70 chars".to_string(),
            description_spec: "Include Context, Approach, and Acceptance Criteria".to_string(),
            agent_id: "claude".to_string(),
            agent_model: Some("sonnet".to_string()),
            agent_effort: Some("medium".to_string()),
            updated_at: String::new(),
            created_at: String::new(),
        }
    }

    #[test]
    fn build_prompt_includes_spec_metadata_and_feedback() {
        let req = IssueDraftRequest {
            request_id: "req-1".to_string(),
            spec: sample_spec(),
            user_description: "Add rate limiting to login endpoint".to_string(),
            previous_draft: Some(GeneratedIssueDraft {
                title: "Old title".to_string(),
                description: "Old body".to_string(),
            }),
            feedback: Some("Add Redis fallback note".to_string()),
        };

        let prompt = build_issue_draft_prompt(&req);
        assert!(prompt.contains("Jira Project: ENG"));
        assert!(prompt.contains("Jira Issue Type: Story"));
        assert!(prompt.contains("Labels: backend, api"));
        assert!(prompt.contains("Use imperative mood, max 70 chars"));
        assert!(prompt.contains("Include Context, Approach, and Acceptance Criteria"));
        assert!(prompt.contains("Add rate limiting to login endpoint"));
        assert!(prompt.contains("Old title"));
        assert!(prompt.contains("Add Redis fallback note"));
    }

    #[test]
    fn parse_issue_draft_json_handles_raw_fenced_and_embedded() {
        let raw = r###"{"title":"Add rate limiting","description":"## Context\nProtect login."}"###;
        let parsed = parse_issue_draft_json(raw).unwrap();
        assert_eq!(parsed.title, "Add rate limiting");
        assert_eq!(parsed.description, "## Context\nProtect login.");

        let fenced = "Here is the draft:\n```json\n{\"title\":\"Fix crash\",\"description\":\"Steps to reproduce\"}\n```";
        let parsed2 = parse_issue_draft_json(fenced).unwrap();
        assert_eq!(parsed2.title, "Fix crash");
        assert_eq!(parsed2.description, "Steps to reproduce");

        let embedded = "Sure! {\"title\":\"Refactor auth\",\"description\":\"Details\"} Done.";
        let parsed3 = parse_issue_draft_json(embedded).unwrap();
        assert_eq!(parsed3.title, "Refactor auth");

        assert!(parse_issue_draft_json("not json at all").is_err());
    }

    #[test]
    fn parse_claude_stream_line_extracts_tool_progress_and_result() {
        let tool_line = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"src/App.svelte"}}]}}"#;
        let (progress, text) = parse_claude_stream_line(tool_line);
        assert_eq!(
            progress,
            Some((
                "tool".to_string(),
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
                "status".to_string(),
                "Finished generating draft".to_string()
            ))
        );
        assert_eq!(
            text2.as_deref(),
            Some("{\"title\":\"Hi\",\"description\":\"Body\"}")
        );
    }

    #[test]
    fn job_registry_registers_cancels_and_unregisters() {
        let reg = IssueDraftJobRegistry::default();
        let flag = reg.register("req-42");
        assert!(!flag.load(Ordering::SeqCst));
        assert!(reg.cancel("req-42"));
        assert!(flag.load(Ordering::SeqCst));
        reg.unregister("req-42");
        assert!(!reg.cancel("req-42"));
    }

    #[test]
    fn resolve_draft_agent_supports_claude_and_rejects_unknown() {
        assert_eq!(resolve_draft_agent("claude").unwrap().id(), "claude");
        assert!(resolve_draft_agent("unknown-agent").is_err());
    }
}
