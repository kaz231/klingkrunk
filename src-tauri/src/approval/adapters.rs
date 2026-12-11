use super::protocol::{
    APPROVAL_AGENT_AGY, APPROVAL_AGENT_CLAUDE, ApprovalDecision, MAX_PREVIEW_CHARS,
};
use serde::Deserialize;
use serde_json::{Map, Value, json};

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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NormalizedToolCall {
    pub agent: HookAgent,
    pub tool_name: String,
    pub target: String,
    pub preview: String,
    pub file_path: Option<String>,
    pub command: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HookOutput {
    pub stdout_json: String,
    pub exit_code: i32,
}

#[derive(Debug, Deserialize)]
struct ClaudePreToolUseStdin {
    #[serde(default)]
    tool_name: String,
    #[serde(default)]
    tool_input: Value,
}

#[derive(Debug, Deserialize)]
struct AgyPreToolUseStdin {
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
}

fn first_non_empty_string(obj: &Map<String, Value>, keys: &[&str]) -> Option<String> {
    keys.iter()
        .find_map(|key| obj.get(*key).and_then(Value::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
}

fn truncate_preview(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.chars().count() <= MAX_PREVIEW_CHARS {
        return trimmed.to_string();
    }
    let prefix: String = trimmed.chars().take(MAX_PREVIEW_CHARS).collect();
    format!("{prefix}…")
}

fn extract_fields(tool_name: &str, tool_input: &Value) -> (Option<String>, Option<String>, String) {
    let Some(obj) = tool_input.as_object() else {
        let preview = match tool_input {
            Value::Null => String::new(),
            Value::String(s) => truncate_preview(s),
            other => truncate_preview(&other.to_string()),
        };
        return (None, None, preview);
    };

    let file_path = first_non_empty_string(
        obj,
        &[
            "file_path",
            "path",
            "Path",
            "TargetFile",
            "target_file",
            "AbsolutePath",
            "notebook_path",
        ],
    );

    let command = first_non_empty_string(obj, &["command", "CommandLine", "command_line", "cmd"]);

    let preview_candidate = command
        .clone()
        .or_else(|| {
            first_non_empty_string(
                obj,
                &[
                    "new_string",
                    "ReplacementContent",
                    "Replacement",
                    "content",
                    "Content",
                    "CodeContent",
                    "patch",
                ],
            )
        })
        .or_else(|| {
            if obj.is_empty() {
                None
            } else {
                serde_json::to_string(obj).ok()
            }
        })
        .unwrap_or_else(|| tool_name.to_string());

    (file_path, command, truncate_preview(&preview_candidate))
}

/// Normalizes a `PreToolUse` JSON payload from `claude` or `agy` stdin.
pub fn normalize_pre_tool_use(
    agent: HookAgent,
    raw_stdin: &str,
) -> Result<NormalizedToolCall, String> {
    let trimmed = raw_stdin.trim();
    if trimmed.is_empty() {
        return Err("Empty PreToolUse payload on stdin".to_string());
    }

    let (tool_name, tool_input) = match agent {
        HookAgent::Claude => {
            let payload: ClaudePreToolUseStdin = serde_json::from_str(trimmed)
                .map_err(|e| format!("Invalid Claude PreToolUse JSON payload: {e}"))?;
            let tool_name = payload.tool_name.trim().to_string();
            if tool_name.is_empty() {
                return Err("Claude PreToolUse payload is missing `tool_name`".to_string());
            }
            (tool_name, payload.tool_input)
        }
        HookAgent::Agy => {
            let payload: AgyPreToolUseStdin = serde_json::from_str(trimmed)
                .map_err(|e| format!("Invalid Agy PreToolUse JSON payload: {e}"))?;
            let tool_name = payload
                .tool_name
                .or(payload.tool)
                .or(payload.name)
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .ok_or_else(|| "Agy PreToolUse payload is missing `tool_name`".to_string())?;
            let tool_input = payload
                .tool_input
                .or(payload.input)
                .or(payload.arguments)
                .unwrap_or(Value::Null);
            (tool_name, tool_input)
        }
    };

    let (file_path, command, preview) = extract_fields(&tool_name, &tool_input);
    let target = file_path
        .clone()
        .or_else(|| command.clone())
        .unwrap_or_else(|| tool_name.clone());

    Ok(NormalizedToolCall {
        agent,
        tool_name,
        target,
        preview,
        file_path,
        command,
    })
}

/// Formats the required stdout JSON schema and exit code for the given agent and verdict.
///
/// Both Claude Code and Antigravity (`agy`) exit with code `0` for allow and deny decisions
/// so that structured deny verdicts with feedback are not treated as hook crashes.
pub fn format_hook_output(
    agent: HookAgent,
    decision: ApprovalDecision,
    feedback: Option<&str>,
    default_reason: &str,
) -> HookOutput {
    let reason_text = feedback
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_reason);

    let value = match (agent, decision) {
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
    };

    HookOutput {
        stdout_json: value.to_string(),
        exit_code: 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_claude_edit_and_bash_payloads() {
        let edit_json = r#"{
            "session_id": "s1",
            "hook_event_name": "PreToolUse",
            "tool_name": "Edit",
            "tool_input": {
                "file_path": "/repo/db/migrations/001_init.sql",
                "old_string": "id INT",
                "new_string": "id BIGINT"
            }
        }"#;
        let normalized = normalize_pre_tool_use(HookAgent::Claude, edit_json).unwrap();
        assert_eq!(normalized.agent, HookAgent::Claude);
        assert_eq!(normalized.tool_name, "Edit");
        assert_eq!(
            normalized.file_path.as_deref(),
            Some("/repo/db/migrations/001_init.sql")
        );
        assert_eq!(normalized.target, "/repo/db/migrations/001_init.sql");
        assert_eq!(normalized.preview, "id BIGINT");

        let bash_json = r#"{
            "tool_name": "Bash",
            "tool_input": {
                "command": "psql -c 'DROP TABLE users'"
            }
        }"#;
        let bash = normalize_pre_tool_use(HookAgent::Claude, bash_json).unwrap();
        assert_eq!(bash.tool_name, "Bash");
        assert_eq!(bash.command.as_deref(), Some("psql -c 'DROP TABLE users'"));
        assert_eq!(bash.target, "psql -c 'DROP TABLE users'");
    }

    #[test]
    fn normalize_agy_payload_variants() {
        let write_json = r#"{
            "tool_name": "write_file",
            "tool_input": {
                "Path": "/repo/prisma/schema.prisma",
                "Content": "model User { id Int @id }"
            }
        }"#;
        let normalized = normalize_pre_tool_use(HookAgent::Agy, write_json).unwrap();
        assert_eq!(normalized.agent, HookAgent::Agy);
        assert_eq!(normalized.tool_name, "write_file");
        assert_eq!(
            normalized.file_path.as_deref(),
            Some("/repo/prisma/schema.prisma")
        );
        assert_eq!(normalized.preview, "model User { id Int @id }");

        let cmd_json = r#"{
            "tool": "run_command",
            "arguments": {
                "CommandLine": "prisma migrate reset --force"
            }
        }"#;
        let cmd = normalize_pre_tool_use(HookAgent::Agy, cmd_json).unwrap();
        assert_eq!(cmd.tool_name, "run_command");
        assert_eq!(cmd.command.as_deref(), Some("prisma migrate reset --force"));
    }

    #[test]
    fn format_claude_and_agy_outputs_and_exit_codes() {
        let claude_allow = format_hook_output(
            HookAgent::Claude,
            ApprovalDecision::Allow,
            None,
            "Denied by guardrail",
        );
        assert_eq!(claude_allow.exit_code, 0);
        let parsed: Value = serde_json::from_str(&claude_allow.stdout_json).unwrap();
        assert_eq!(parsed["hookSpecificOutput"]["hookEventName"], "PreToolUse");
        assert_eq!(parsed["hookSpecificOutput"]["permissionDecision"], "allow");

        let claude_deny = format_hook_output(
            HookAgent::Claude,
            ApprovalDecision::Deny,
            Some("Use a non-destructive migration instead"),
            "Denied by guardrail",
        );
        assert_eq!(claude_deny.exit_code, 0);
        let parsed: Value = serde_json::from_str(&claude_deny.stdout_json).unwrap();
        assert_eq!(parsed["hookSpecificOutput"]["permissionDecision"], "deny");
        assert_eq!(
            parsed["hookSpecificOutput"]["permissionDecisionReason"],
            "Use a non-destructive migration instead"
        );

        let agy_allow = format_hook_output(
            HookAgent::Agy,
            ApprovalDecision::Allow,
            None,
            "Denied by guardrail",
        );
        assert_eq!(agy_allow.exit_code, 0);
        let parsed: Value = serde_json::from_str(&agy_allow.stdout_json).unwrap();
        assert_eq!(parsed["decision"], "allow");

        let agy_deny = format_hook_output(
            HookAgent::Agy,
            ApprovalDecision::Deny,
            Some("Add a new nullable column instead of dropping"),
            "Denied by guardrail",
        );
        // Critical: agy deny MUST exit 0 so agy does not treat denial as a hook crash.
        assert_eq!(agy_deny.exit_code, 0);
        let parsed: Value = serde_json::from_str(&agy_deny.stdout_json).unwrap();
        assert_eq!(parsed["decision"], "deny");
        assert_eq!(
            parsed["reason"],
            "Add a new nullable column instead of dropping"
        );
        assert_eq!(
            parsed["systemMessage"],
            "Add a new nullable column instead of dropping"
        );
    }
}
