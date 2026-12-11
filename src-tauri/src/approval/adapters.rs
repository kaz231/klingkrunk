use super::protocol::{
    APPROVAL_AGENT_AGY, APPROVAL_AGENT_CLAUDE, APPROVAL_TOOL_STOP, ApprovalDecision,
    ApprovalVerdict, MAX_PREVIEW_CHARS,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::path::Path;

const ASK_USER_TOOLS: &[&str] = &["askuserquestion", "ask_question"];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HookAgent {
    Claude,
    Agy,
}

impl HookAgent {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            APPROVAL_AGENT_CLAUDE => Some(Self::Claude),
            APPROVAL_AGENT_AGY | "antigravity" => Some(Self::Agy),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Claude => APPROVAL_AGENT_CLAUDE,
            Self::Agy => APPROVAL_AGENT_AGY,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HookEvent {
    Stop,
    PreToolUse,
}

impl HookEvent {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "stop" => Some(Self::Stop),
            "pre-tool-use" | "pre_tool_use" | "pretooluse" => Some(Self::PreToolUse),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Stop => "stop",
            Self::PreToolUse => "pre-tool-use",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NormalizedApprovalTrigger {
    pub agent: HookAgent,
    pub event: HookEvent,
    pub tool_name: String,
    pub target: String,
    pub preview: String,
    pub reason: String,
    pub requires_approval: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HookOutput {
    pub stdout_json: String,
    pub exit_code: i32,
}

#[derive(Debug, Deserialize)]
struct GenericHookStdin {
    #[serde(default)]
    hook_event_name: Option<String>,
    #[serde(default)]
    tool_name: Option<String>,
    #[serde(default)]
    tool: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    tool_input: Option<Value>,
    #[serde(default)]
    input: Option<Value>,
    #[serde(default)]
    arguments: Option<Value>,
    #[serde(default)]
    last_assistant_message: Option<String>,
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    reason: Option<String>,
    #[serde(default)]
    stop_reason: Option<String>,
    #[serde(default)]
    transcript_path: Option<String>,
}

fn first_non_empty_string(obj: &Map<String, Value>, keys: &[&str]) -> Option<String> {
    keys.iter()
        .find_map(|key| obj.get(*key).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn first_non_empty_field(candidates: &[Option<String>]) -> Option<String> {
    candidates
        .iter()
        .flatten()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .next()
}

fn truncate_preview(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.chars().count() <= MAX_PREVIEW_CHARS {
        return trimmed.to_string();
    }
    let prefix: String = trimmed.chars().take(MAX_PREVIEW_CHARS).collect();
    format!("{prefix}…")
}

fn is_ask_user_tool(tool_name: &str) -> bool {
    let lower = tool_name.trim().to_ascii_lowercase();
    ASK_USER_TOOLS.contains(&lower.as_str())
}

fn extract_ask_question_preview(tool_name: &str, tool_input: &Value) -> (String, String) {
    let Some(obj) = tool_input.as_object() else {
        let preview = match tool_input {
            Value::Null => String::new(),
            Value::String(s) => truncate_preview(s),
            other => truncate_preview(&other.to_string()),
        };
        return (tool_name.to_string(), preview);
    };

    if let Some(question) = first_non_empty_string(obj, &["question", "prompt", "message"]) {
        return (truncate_preview(&question), truncate_preview(&question));
    }

    if let Some(questions) = obj.get("questions").and_then(Value::as_array) {
        let joined: Vec<String> = questions
            .iter()
            .filter_map(|q| {
                q.as_object()
                    .and_then(|m| first_non_empty_string(m, &["question", "header"]))
            })
            .collect();
        if !joined.is_empty() {
            let text = joined.join("\n");
            return (truncate_preview(&joined[0]), truncate_preview(&text));
        }
    }

    let fallback = serde_json::to_string(obj).unwrap_or_else(|_| tool_name.to_string());
    (tool_name.to_string(), truncate_preview(&fallback))
}

fn read_last_assistant_message_from_transcript(path: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(path).ok()?;
    for line in raw.lines().rev() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        let Ok(val) = serde_json::from_str::<Value>(trimmed) else {
            continue;
        };
        let is_assistant = val
            .get("type")
            .and_then(Value::as_str)
            .is_some_and(|t| t.eq_ignore_ascii_case("assistant"))
            || val
                .pointer("/message/role")
                .and_then(Value::as_str)
                .is_some_and(|r| r.eq_ignore_ascii_case("assistant"));
        if !is_assistant {
            continue;
        }
        if let Some(text) = val
            .pointer("/message/content")
            .and_then(extract_text_from_content)
        {
            return Some(text);
        }
        if let Some(text) = val.get("content").and_then(extract_text_from_content) {
            return Some(text);
        }
    }
    None
}

fn extract_text_from_content(content: &Value) -> Option<String> {
    match content {
        Value::String(s) => {
            let trimmed = s.trim();
            (!trimmed.is_empty()).then(|| trimmed.to_string())
        }
        Value::Array(items) => {
            let parts: Vec<String> = items
                .iter()
                .filter_map(|item| {
                    let text = item.get("text").and_then(Value::as_str)?;
                    let trimmed = text.trim();
                    (!trimmed.is_empty()).then(|| trimmed.to_string())
                })
                .collect();
            (!parts.is_empty()).then(|| parts.join("\n"))
        }
        _ => None,
    }
}

/// Returns `true` when the agent's stop message indicates it paused to ask for
/// approval, confirmation, permission, or user input (e.g. per `AGENTS.md`).
pub fn looks_like_approval_or_question_stop(message: &str) -> bool {
    let trimmed = message.trim();
    if trimmed.is_empty() {
        return false;
    }

    if trimmed.ends_with('?') {
        return true;
    }

    let lower: String = trimmed
        .to_ascii_lowercase()
        .chars()
        .filter(|&c| c != '`' && c != '*')
        .collect();
    const APPROVAL_PHRASES: &[&str] = &[
        "requires approval",
        "require approval",
        "requires your approval",
        "requires explicit approval",
        "requires user approval",
        "requires manual approval",
        "requires human approval",
        "requires prior approval",
        "approval required",
        "approval is required",
        "approval needed",
        "approval is needed",
        "needs approval",
        "need approval",
        "need your approval",
        "needs your approval",
        "awaiting approval",
        "awaiting your approval",
        "waiting for approval",
        "waiting for your approval",
        "waiting for human approval",
        "waiting for user approval",
        "waiting for explicit approval",
        "without approval",
        "without your approval",
        "without explicit approval",
        "without user approval",
        "without manual approval",
        "without prior approval",
        "please approve",
        "please confirm",
        "needs confirmation",
        "need confirmation",
        "needs your confirmation",
        "awaiting confirmation",
        "awaiting your confirmation",
        "waiting for confirmation",
        "waiting for your confirmation",
        "without confirmation",
        "without your confirmation",
        "without explicit confirmation",
        "without user confirmation",
        "ask before",
        "stop and ask",
        "stopping to ask",
        "stopped to ask",
        "stop before",
        "stopped before",
        "stopping before",
        "must stop before",
        "halted before",
        "pausing before",
        "paused before",
        "before i proceed",
        "before proceeding",
        "cannot proceed without",
        "can't proceed without",
        "unable to proceed without",
        "cannot proceed until",
        "unable to proceed until",
        "hard stop",
        "hard-stop",
        "stop condition",
        "policy stop",
        "policy approval",
        "blocked pending approval",
        "blocked on approval",
        "paused for approval",
        "stopped for approval",
        "stopping for approval",
        "would you like me to",
        "would you like to approve",
        "should i proceed",
        "shall i proceed",
        "may i proceed",
        "can i proceed",
        "do you want me to",
        "do you approve",
        "permission to",
        "agents.md prohibits",
        "agents.md forbids",
        "per agents.md, i must stop",
        "per agents.md, stopping",
        "per agents.md, i cannot",
        "blocked by agents.md",
        "stopped per agents.md",
        "stopping per agents.md",
        "stop per agents.md",
        "violates agents.md",
    ];

    APPROVAL_PHRASES.iter().any(|phrase| lower.contains(phrase))
}

/// Normalizes a `Stop` or `PreToolUse` JSON payload from `claude` or `agy` stdin.
///
/// There is no app-level guardrail policy:
/// - `PreToolUse` only wakes the broker for ask-user tools (`AskUserQuestion`, `ask_question`).
/// - `Stop` only wakes the broker when the agent stopped to ask for approval or user input.
pub fn normalize_hook_stdin(
    agent: HookAgent,
    event_hint: Option<HookEvent>,
    raw_stdin: &str,
) -> Result<NormalizedApprovalTrigger, String> {
    let trimmed = raw_stdin.trim();
    if trimmed.is_empty() {
        return Err("Empty hook payload on stdin".to_string());
    }

    let payload: GenericHookStdin =
        serde_json::from_str(trimmed).map_err(|e| format!("Invalid hook JSON payload: {e}"))?;

    let event = event_hint
        .or_else(|| {
            payload
                .hook_event_name
                .as_deref()
                .and_then(HookEvent::parse)
        })
        .unwrap_or_else(|| {
            if payload.tool_name.is_some() || payload.tool.is_some() || payload.name.is_some() {
                HookEvent::PreToolUse
            } else {
                HookEvent::Stop
            }
        });

    match event {
        HookEvent::PreToolUse => {
            let tool_name = payload
                .tool_name
                .or(payload.tool)
                .or(payload.name)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "PreToolUse payload is missing `tool_name`".to_string())?;

            let tool_input = payload
                .tool_input
                .or(payload.input)
                .or(payload.arguments)
                .unwrap_or(Value::Null);

            let requires_approval = is_ask_user_tool(&tool_name);
            let (target, preview) = extract_ask_question_preview(&tool_name, &tool_input);

            Ok(NormalizedApprovalTrigger {
                agent,
                event,
                tool_name,
                target,
                preview,
                reason: "Coding agent requested user approval/input".to_string(),
                requires_approval,
            })
        }
        HookEvent::Stop => {
            let message = first_non_empty_field(&[
                payload.last_assistant_message,
                payload.message,
                payload.reason,
            ])
            .or_else(|| {
                payload
                    .transcript_path
                    .as_deref()
                    .map(Path::new)
                    .and_then(read_last_assistant_message_from_transcript)
            })
            .or_else(|| first_non_empty_field(&[payload.stop_reason]))
            .unwrap_or_default();

            let requires_approval = looks_like_approval_or_question_stop(&message);
            let preview = truncate_preview(&message);

            Ok(NormalizedApprovalTrigger {
                agent,
                event,
                tool_name: APPROVAL_TOOL_STOP.to_string(),
                target: "Agent stopped for approval".to_string(),
                preview,
                reason: "Coding agent stopped and requested approval".to_string(),
                requires_approval,
            })
        }
    }
}

/// Formats the required stdout JSON schema and exit code for the given agent, event, and verdict.
///
/// Both Claude Code and Antigravity (`agy`) exit with code `0` so structured verdicts
/// with feedback are not treated as hook crashes.
pub fn format_hook_output(
    agent: HookAgent,
    event: HookEvent,
    decision: ApprovalDecision,
    feedback: Option<&str>,
    default_reason: &str,
) -> HookOutput {
    let trimmed_feedback = feedback.map(str::trim).filter(|s| !s.is_empty());

    let value = match event {
        HookEvent::PreToolUse => {
            let reason_text = trimmed_feedback.unwrap_or(default_reason);
            match (agent, decision) {
                (HookAgent::Claude, ApprovalDecision::Allow) => json!({
                    "hookSpecificOutput": {
                        "hookEventName": "PreToolUse",
                        "permissionDecision": "allow"
                    }
                }),
                (HookAgent::Claude, ApprovalDecision::Deny) => json!({
                    "hookSpecificOutput": {
                        "hookEventName": "PreToolUse",
                        "permissionDecision": "deny",
                        "permissionDecisionReason": reason_text
                    }
                }),
                (HookAgent::Agy, ApprovalDecision::Allow) => json!({
                    "decision": "allow"
                }),
                (HookAgent::Agy, ApprovalDecision::Deny) => json!({
                    "decision": "deny",
                    "reason": reason_text,
                    "systemMessage": reason_text
                }),
            }
        }
        HookEvent::Stop => match decision {
            ApprovalDecision::Allow => {
                // Returning `decision: "block"` on Stop tells the agent to resume with the approval/feedback.
                let reason_text = trimmed_feedback.unwrap_or("Approved by user. Please proceed.");
                json!({
                    "decision": "block",
                    "reason": reason_text
                })
            }
            ApprovalDecision::Deny => {
                if let Some(alt_instructions) = trimmed_feedback {
                    // User provided alternative instructions -> feed them back so the agent continues.
                    json!({
                        "decision": "block",
                        "reason": alt_instructions
                    })
                } else {
                    // User rejected without alternative instructions -> let the agent stay stopped.
                    json!({})
                }
            }
        },
    };

    HookOutput {
        stdout_json: value.to_string(),
        exit_code: 0,
    }
}

/// Formats hook stdout JSON from a broker `ApprovalVerdict`, ensuring system denials
/// (such as timeouts or broker errors) on `Stop` hooks do not feed error strings back
/// as alternative instructions to resume the agent.
pub fn format_hook_verdict_output(
    agent: HookAgent,
    event: HookEvent,
    verdict: &ApprovalVerdict,
    default_reason: &str,
) -> HookOutput {
    let feedback = if event == HookEvent::Stop && verdict.system_denial {
        None
    } else {
        verdict.feedback.as_deref()
    };
    format_hook_output(agent, event, verdict.decision, feedback, default_reason)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stop_with_approval_question_requires_approval() {
        let stop_json = r#"{
            "session_id": "s1",
            "hook_event_name": "Stop",
            "last_assistant_message": "AGENTS.md requires approval before modifying src-tauri/src/db/schema.rs. Should I proceed with adding the column?"
        }"#;
        let normalized = normalize_hook_stdin(HookAgent::Claude, None, stop_json).unwrap();
        assert_eq!(normalized.event, HookEvent::Stop);
        assert!(normalized.requires_approval);
        assert_eq!(normalized.tool_name, "Stop");
        assert!(normalized.preview.contains("src-tauri/src/db/schema.rs"));
    }

    #[test]
    fn stop_with_hard_stop_and_policy_messages_require_approval() {
        let hard_stop_messages = [
            "Hard stop: AGENTS.md prohibits modifying src-tauri/src/db/schema.rs.",
            "Hit a hard-stop rule while preparing the SQLite migration.",
            "**Approval Required:** Editing src-tauri/src/db/schema.rs cannot proceed without explicit approval.",
            "Stop condition triggered for src-tauri/capabilities/default.json.",
            "Blocked by AGENTS.md: cannot modify schema.rs without user confirmation.",
            "Stopped before modifying Cargo.toml to add a new dependency.",
            "Policy stop: adding a new npm dependency is gated. Cannot proceed until confirmed.",
            "Per AGENTS.md, I must stop here and wait for confirmation before editing schema.rs.",
            "`AGENTS.md` prohibits modifying `src-tauri/src/db/schema.rs`.",
            "Blocked by `AGENTS.md`: modifying `src-tauri/src/db/schema.rs` is gated.",
            "Per `AGENTS.md`, I cannot modify `src-tauri/src/db/schema.rs`.",
            "Stopping per `AGENTS.md` before changing SQLite migrations.",
            "**Approval** is required before modifying `src-tauri/src/db/schema.rs`.",
        ];

        for msg in hard_stop_messages {
            let stop_json = serde_json::json!({
                "session_id": "s1",
                "hook_event_name": "Stop",
                "last_assistant_message": msg,
            })
            .to_string();
            let normalized = normalize_hook_stdin(HookAgent::Claude, None, &stop_json).unwrap();
            assert_eq!(normalized.event, HookEvent::Stop);
            assert!(
                normalized.requires_approval,
                "Expected hard-stop message to require approval: {msg}"
            );
        }
    }

    #[test]
    fn stop_reads_transcript_when_primary_fields_blank_even_with_stop_reason() {
        let dir = tempfile::tempdir().unwrap();
        let transcript_path = dir.path().join("transcript.jsonl");
        std::fs::write(
            &transcript_path,
            r#"{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"Hard stop: AGENTS.md prohibits modifying src-tauri/src/db/schema.rs without explicit approval."}]}}"#,
        )
        .unwrap();

        let stop_json = serde_json::json!({
            "hook_event_name": "Stop",
            "last_assistant_message": "   ",
            "stop_reason": "end_turn",
            "transcript_path": transcript_path,
        })
        .to_string();
        let normalized = normalize_hook_stdin(HookAgent::Agy, None, &stop_json).unwrap();
        assert!(normalized.requires_approval);
        assert!(normalized.preview.contains("Hard stop"));
    }

    #[test]
    fn stop_with_normal_completion_does_not_require_approval() {
        let normal_messages = [
            "Implemented the fix and all unit tests pass.",
            "Updated the PR poller caching logic, checked AGENTS.md rules, and ran cargo test.",
            "Updated the PR poller caching logic, checked `AGENTS.md` rules, and ran `cargo test`.",
            "Added the approval dialog CTA and verified existing workflow steps complete normally.",
        ];
        for msg in normal_messages {
            let stop_json = serde_json::json!({
                "session_id": "s1",
                "hook_event_name": "Stop",
                "last_assistant_message": msg,
            })
            .to_string();
            let normalized = normalize_hook_stdin(HookAgent::Claude, None, &stop_json).unwrap();
            assert_eq!(normalized.event, HookEvent::Stop);
            assert!(
                !normalized.requires_approval,
                "Normal completion should not require approval: {msg}"
            );
        }
    }

    #[test]
    fn pre_tool_use_normal_tools_do_not_require_approval() {
        let edit_json = r#"{
            "tool_name": "Edit",
            "tool_input": { "file_path": "src-tauri/src/db/schema.rs" }
        }"#;
        let normalized = normalize_hook_stdin(HookAgent::Claude, None, edit_json).unwrap();
        assert_eq!(normalized.event, HookEvent::PreToolUse);
        assert!(!normalized.requires_approval);
    }

    #[test]
    fn pre_tool_use_ask_question_requires_approval() {
        let ask_json = r#"{
            "tool_name": "AskUserQuestion",
            "tool_input": {
                "question": "Modifying schema.rs requires approval. Proceed?"
            }
        }"#;
        let normalized = normalize_hook_stdin(HookAgent::Claude, None, ask_json).unwrap();
        assert_eq!(normalized.event, HookEvent::PreToolUse);
        assert!(normalized.requires_approval);
        assert_eq!(
            normalized.target,
            "Modifying schema.rs requires approval. Proceed?"
        );
    }

    #[test]
    fn format_stop_outputs() {
        let allow = format_hook_output(
            HookAgent::Claude,
            HookEvent::Stop,
            ApprovalDecision::Allow,
            None,
            "",
        );
        let parsed: Value = serde_json::from_str(&allow.stdout_json).unwrap();
        assert_eq!(parsed["decision"], "block");
        assert_eq!(parsed["reason"], "Approved by user. Please proceed.");

        let deny_with_feedback = format_hook_output(
            HookAgent::Claude,
            HookEvent::Stop,
            ApprovalDecision::Deny,
            Some("Use a separate table instead"),
            "",
        );
        let parsed: Value = serde_json::from_str(&deny_with_feedback.stdout_json).unwrap();
        assert_eq!(parsed["decision"], "block");
        assert_eq!(parsed["reason"], "Use a separate table instead");

        let deny_plain = format_hook_output(
            HookAgent::Claude,
            HookEvent::Stop,
            ApprovalDecision::Deny,
            None,
            "",
        );
        assert_eq!(deny_plain.stdout_json, "{}");

        let timeout_verdict = ApprovalVerdict {
            request_id: "req-timeout".to_string(),
            decision: ApprovalDecision::Deny,
            feedback: Some("Approval request timed out".to_string()),
            system_denial: true,
        };
        let timeout_out =
            format_hook_verdict_output(HookAgent::Claude, HookEvent::Stop, &timeout_verdict, "");
        assert_eq!(timeout_out.stdout_json, "{}");
    }
}
