use super::{CodingAgent, CodingAgentId, resolve_cli_binary};
use crate::text::trim_non_empty;
use serde::Deserialize;
use std::path::PathBuf;

/// Supported `model_reasoning_effort` values for Codex CLI `-c model_reasoning_effort=...`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CodexReasoningEffort {
    Low,
    Medium,
    High,
    XHigh,
    Max,
    Ultra,
}

impl CodexReasoningEffort {
    pub const ALL: &'static [Self] = &[
        Self::Low,
        Self::Medium,
        Self::High,
        Self::XHigh,
        Self::Max,
        Self::Ultra,
    ];

    /// Parses a reasoning effort string (case-insensitive, trimmed).
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "low" => Some(Self::Low),
            "medium" => Some(Self::Medium),
            "high" => Some(Self::High),
            "xhigh" => Some(Self::XHigh),
            "max" => Some(Self::Max),
            "ultra" => Some(Self::Ultra),
            _ => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Medium => "medium",
            Self::High => "high",
            Self::XHigh => "xhigh",
            Self::Max => "max",
            Self::Ultra => "ultra",
        }
    }

    /// Formats the Codex `-c` override argument value (`model_reasoning_effort="<effort>"`).
    pub fn to_config_override(self) -> String {
        format!("model_reasoning_effort=\"{}\"", self.as_str())
    }
}

/// Supported Codex CLI sandbox modes (`-s <SANDBOX_MODE>` / `-c sandbox_mode="..."`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CodexSandboxMode {
    ReadOnly,
    WorkspaceWrite,
    DangerFullAccess,
}

impl CodexSandboxMode {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::ReadOnly => "read-only",
            Self::WorkspaceWrite => "workspace-write",
            Self::DangerFullAccess => "danger-full-access",
        }
    }

    pub fn to_config_override(self) -> String {
        format!("sandbox_mode=\"{}\"", self.as_str())
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodexStreamToolKind {
    Shell(Option<String>),
    McpTool(String),
    FileChange,
    WebSearch(Option<String>),
}

/// Parsed event from one JSONL stdout line of `codex exec --json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CodexJsonlEvent {
    NonJson,
    Ignored,
    ThreadStarted {
        thread_id: Option<String>,
    },
    ItemStarted {
        tool: Option<CodexStreamToolKind>,
    },
    AgentMessage {
        text: String,
    },
    ItemError {
        message: String,
    },
    TurnCompleted,
    Error {
        message: String,
        is_turn_failed: bool,
    },
}

#[derive(Debug, Deserialize)]
struct CodexStreamEnvelope {
    #[serde(rename = "type", default)]
    event_type: String,
    #[serde(default)]
    thread_id: Option<String>,
    #[serde(default)]
    item: Option<CodexThreadItem>,
    #[serde(default)]
    error: Option<CodexErrorPayload>,
    #[serde(default)]
    message: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum CodexErrorPayload {
    Object {
        #[serde(default)]
        message: Option<String>,
    },
    Text(String),
}

impl CodexErrorPayload {
    fn message(&self) -> Option<String> {
        match self {
            Self::Object { message } => trim_non_empty(message.as_deref()),
            Self::Text(text) => trim_non_empty(Some(text)),
        }
    }
}

#[derive(Debug, Deserialize)]
struct CodexThreadItem {
    #[serde(rename = "type", default)]
    item_type: String,
    #[serde(default)]
    text: Option<String>,
    #[serde(default)]
    command: Option<String>,
    #[serde(default, alias = "tool_name")]
    tool: Option<String>,
    #[serde(default, alias = "server_name")]
    server: Option<String>,
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    message: Option<String>,
}

fn parse_item_started_tool(item: &CodexThreadItem) -> Option<CodexStreamToolKind> {
    match item.item_type.as_str() {
        "command_execution" => Some(CodexStreamToolKind::Shell(trim_non_empty(
            item.command.as_deref(),
        ))),
        "mcp_tool_call" => {
            let label = match (
                trim_non_empty(item.server.as_deref()),
                trim_non_empty(item.tool.as_deref()),
            ) {
                (Some(server), Some(tool)) => format!("{server}/{tool}"),
                (None, Some(tool)) => tool,
                (Some(server), None) => server,
                (None, None) => "mcp_tool".to_string(),
            };
            Some(CodexStreamToolKind::McpTool(label))
        }
        "file_change" => Some(CodexStreamToolKind::FileChange),
        "web_search" => Some(CodexStreamToolKind::WebSearch(trim_non_empty(
            item.query.as_deref(),
        ))),
        _ => None,
    }
}

/// Parses one line of `codex exec --json` / `codex exec resume --json` stdout into a typed event.
pub fn parse_codex_jsonl_line(line: &str) -> CodexJsonlEvent {
    let trimmed = line.trim();
    if trimmed.is_empty() || !trimmed.starts_with('{') {
        return CodexJsonlEvent::NonJson;
    }
    let envelope = match serde_json::from_str::<CodexStreamEnvelope>(trimmed) {
        Ok(env) => env,
        Err(err) => {
            crate::logging::warn(
                "agents.codex",
                "Malformed Codex JSONL line",
                serde_json::json!({
                    "origin_error": err.to_string(),
                    "line": trimmed,
                }),
            );
            return CodexJsonlEvent::Ignored;
        }
    };

    match envelope.event_type.as_str() {
        "thread.started" => CodexJsonlEvent::ThreadStarted {
            thread_id: trim_non_empty(envelope.thread_id.as_deref()),
        },
        "item.started" => CodexJsonlEvent::ItemStarted {
            tool: envelope.item.as_ref().and_then(parse_item_started_tool),
        },
        "item.completed" => {
            let Some(item) = envelope.item else {
                return CodexJsonlEvent::Ignored;
            };
            match item.item_type.as_str() {
                "agent_message" => trim_non_empty(item.text.as_deref())
                    .map(|text| CodexJsonlEvent::AgentMessage { text })
                    .unwrap_or(CodexJsonlEvent::Ignored),
                "error" => trim_non_empty(item.message.as_deref())
                    .map(|message| CodexJsonlEvent::ItemError { message })
                    .unwrap_or(CodexJsonlEvent::Ignored),
                _ => CodexJsonlEvent::Ignored,
            }
        }
        "turn.completed" => CodexJsonlEvent::TurnCompleted,
        "turn.failed" => {
            let detail = envelope
                .error
                .as_ref()
                .and_then(CodexErrorPayload::message)
                .or_else(|| trim_non_empty(envelope.message.as_deref()))
                .unwrap_or_else(|| "unknown error".to_string());
            CodexJsonlEvent::Error {
                message: detail,
                is_turn_failed: true,
            }
        }
        "error" => {
            let detail = trim_non_empty(envelope.message.as_deref())
                .or_else(|| envelope.error.as_ref().and_then(CodexErrorPayload::message))
                .unwrap_or_else(|| "unknown error".to_string());
            CodexJsonlEvent::Error {
                message: detail,
                is_turn_failed: false,
            }
        }
        _ => CodexJsonlEvent::Ignored,
    }
}

pub struct CodexAgent;

impl CodingAgent for CodexAgent {
    fn id(&self) -> CodingAgentId {
        CodingAgentId::Codex
    }
}

/// Resolves the `codex` CLI binary from PATH or common macOS install directories.
pub fn resolve_codex_binary() -> Option<PathBuf> {
    resolve_cli_binary(CodingAgentId::Codex.binary_name())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::agents::coding_agents::{AGENT_ID_CODEX, resolve_cli_binary_with};

    #[test]
    fn codex_agent_exposes_expected_metadata_and_static_models() {
        let agent = CodexAgent;
        assert_eq!(agent.id(), CodingAgentId::Codex);
        assert_eq!(agent.id().as_str(), AGENT_ID_CODEX);
        assert_eq!(agent.display_name(), "Codex");
        assert_eq!(agent.binary_name(), "codex");
        assert_eq!(agent.list_models().unwrap(), Vec::new());
    }

    #[test]
    fn codex_reasoning_effort_parses_all_supported_levels() {
        let expected = [
            ("low", CodexReasoningEffort::Low),
            ("MEDIUM", CodexReasoningEffort::Medium),
            ("  high  ", CodexReasoningEffort::High),
            ("xhigh", CodexReasoningEffort::XHigh),
            ("max", CodexReasoningEffort::Max),
            ("Ultra", CodexReasoningEffort::Ultra),
        ];
        for (raw, effort) in expected {
            let parsed = CodexReasoningEffort::parse(raw).unwrap();
            assert_eq!(parsed, effort);
            assert_eq!(
                parsed.to_config_override(),
                format!("model_reasoning_effort=\"{}\"", effort.as_str())
            );
        }
        assert_eq!(CodexReasoningEffort::parse(""), None);
        assert_eq!(CodexReasoningEffort::parse("   "), None);
        assert_eq!(CodexReasoningEffort::parse("extreme"), None);
    }

    #[test]
    fn parse_codex_jsonl_line_captures_thread_id_tools_messages_and_errors() {
        assert_eq!(
            parse_codex_jsonl_line(r#"{"type":"thread.started","thread_id":"  thr-123  "}"#),
            CodexJsonlEvent::ThreadStarted {
                thread_id: Some("thr-123".to_string())
            }
        );
        assert_eq!(
            parse_codex_jsonl_line(r#"{"type":"item.started","item":{"type":"file_change"}}"#),
            CodexJsonlEvent::ItemStarted {
                tool: Some(CodexStreamToolKind::FileChange)
            }
        );
        assert_eq!(
            parse_codex_jsonl_line(
                r#"{"type":"item.completed","item":{"type":"agent_message","text":"hello"}}"#
            ),
            CodexJsonlEvent::AgentMessage {
                text: "hello".to_string()
            }
        );
        assert_eq!(
            parse_codex_jsonl_line(r#"{"type":"turn.failed","error":"bad model"}"#),
            CodexJsonlEvent::Error {
                message: "bad model".to_string(),
                is_turn_failed: true
            }
        );
        assert_eq!(
            parse_codex_jsonl_line("plain text"),
            CodexJsonlEvent::NonJson
        );
        assert_eq!(
            parse_codex_jsonl_line(r#"{"type":"broken""#),
            CodexJsonlEvent::Ignored
        );
    }

    #[test]
    fn resolve_codex_binary_finds_executable_in_path_or_fallback() {
        let dir = tempfile::tempdir().unwrap();
        let bin_dir = dir.path().join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();
        let bin_path = bin_dir.join(CodingAgentId::Codex.binary_name());
        std::fs::write(&bin_path, "#!/bin/sh\necho codex\n").unwrap();

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(&bin_path).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&bin_path, perms).unwrap();
        }

        let resolved_from_path =
            resolve_cli_binary_with(CodexAgent.binary_name(), Some(bin_dir.as_os_str()), &[]);
        assert_eq!(resolved_from_path.as_deref(), Some(bin_path.as_path()));

        let resolved_from_fallback =
            resolve_cli_binary_with(CodexAgent.binary_name(), None, &[bin_dir]);
        assert_eq!(resolved_from_fallback.as_deref(), Some(bin_path.as_path()));
    }
}
