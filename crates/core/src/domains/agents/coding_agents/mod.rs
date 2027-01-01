mod antigravity;
mod claude;
mod codex;

use serde::{Deserialize, Serialize};
use std::path::PathBuf;

pub use crate::cli::{
    augmented_path_env, is_executable_file, resolve_cli_binary, resolve_cli_binary_with,
};

pub use antigravity::{
    AgyDeniedAction, AntigravityAgent, antigravity_read_only_args,
    format_antigravity_denied_actions, list_antigravity_models, parse_antigravity_models_output,
    resolve_antigravity_binary,
};
pub use claude::{ClaudeCodeAgent, resolve_claude_binary};
pub use codex::{
    CodexAgent, CodexJsonlEvent, CodexReasoningEffort, CodexSandboxMode, CodexStreamToolKind,
    parse_codex_jsonl_line, resolve_codex_binary,
};

pub const AGENT_ID_CLAUDE: &str = "claude";
pub const AGENT_ID_ANTIGRAVITY: &str = "antigravity";
pub const AGENT_ID_CODEX: &str = "codex";

pub const PERMISSION_MODE_DEFAULT: &str = "default";
pub const PERMISSION_MODE_ACCEPT_EDITS: &str = "acceptEdits";
pub const PERMISSION_MODE_ACCEPT_EDITS_CLI: &str = "accept-edits";
pub const PERMISSION_MODE_PLAN: &str = "plan";
pub const PERMISSION_MODE_BYPASS: &str = "bypassPermissions";
pub const PERMISSION_MODE_SKIP_PERMISSIONS_CLI: &str = "dangerously-skip-permissions";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum CodingAgentId {
    Claude,
    Antigravity,
    Codex,
}

impl CodingAgentId {
    pub const ALL: &'static [Self] = &[Self::Claude, Self::Antigravity, Self::Codex];

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            AGENT_ID_CLAUDE => Some(Self::Claude),
            AGENT_ID_ANTIGRAVITY => Some(Self::Antigravity),
            AGENT_ID_CODEX => Some(Self::Codex),
            _ => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Claude => AGENT_ID_CLAUDE,
            Self::Antigravity => AGENT_ID_ANTIGRAVITY,
            Self::Codex => AGENT_ID_CODEX,
        }
    }

    pub const fn display_name(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Antigravity => "Antigravity",
            Self::Codex => "Codex",
        }
    }

    pub const fn binary_name(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Antigravity => "agy",
            Self::Codex => "codex",
        }
    }
}

pub fn format_agent_display_name(agent: &str) -> &str {
    let trimmed = agent.trim();
    CodingAgentId::parse(trimmed)
        .map(CodingAgentId::display_name)
        .unwrap_or(trimmed)
}

/// Strips a leading `<think>...</think>` reasoning block when `</think>` is present.
pub fn strip_think_blocks(raw: &str) -> &str {
    if let Some(end_idx) = raw.find("</think>") {
        &raw[end_idx + "</think>".len()..]
    } else {
        raw
    }
}

/// Normalizes an AI-generated commit summary into a single clean line.
pub fn sanitize_commit_summary(raw: &str) -> String {
    let without_think = strip_think_blocks(raw);
    let first_line = without_think
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty() && !line.starts_with("```"))
        .unwrap_or("");
    let trimmed_quotes = first_line
        .trim_matches(|c: char| c == '"' || c == '\'' || c == '`')
        .trim();
    trimmed_quotes
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct DetectedCodingAgent {
    pub id: String,
    pub name: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CodingAgentModel {
    pub id: String,
    pub label: String,
}

/// Core coding agent abstraction implemented by each supported CLI agent
/// (e.g., Claude Code, Antigravity).
pub trait CodingAgent: Send + Sync {
    fn id(&self) -> CodingAgentId;

    fn display_name(&self) -> &'static str {
        self.id().display_name()
    }

    fn binary_name(&self) -> &'static str {
        self.id().binary_name()
    }

    fn resolve_binary(&self) -> Option<PathBuf> {
        resolve_cli_binary(self.binary_name())
    }

    fn list_models(&self) -> Result<Vec<CodingAgentModel>, String> {
        Ok(Vec::new())
    }
}

pub fn supported_coding_agents() -> Vec<Box<dyn CodingAgent>> {
    vec![
        Box::new(ClaudeCodeAgent),
        Box::new(AntigravityAgent),
        Box::new(CodexAgent),
    ]
}

pub fn resolve_coding_agent(agent_id: &str) -> Option<Box<dyn CodingAgent>> {
    match CodingAgentId::parse(agent_id)? {
        CodingAgentId::Claude => Some(Box::new(ClaudeCodeAgent)),
        CodingAgentId::Antigravity => Some(Box::new(AntigravityAgent)),
        CodingAgentId::Codex => Some(Box::new(CodexAgent)),
    }
}

/// Detects which supported coding agents are installed locally.
pub struct CodingAgentsDetector {
    agents: Vec<Box<dyn CodingAgent>>,
}

impl Default for CodingAgentsDetector {
    fn default() -> Self {
        Self::new()
    }
}

impl CodingAgentsDetector {
    pub fn new() -> Self {
        Self {
            agents: supported_coding_agents(),
        }
    }

    #[cfg(test)]
    pub(crate) fn with_agents(agents: Vec<Box<dyn CodingAgent>>) -> Self {
        Self { agents }
    }

    pub fn detect_available(&self) -> Vec<DetectedCodingAgent> {
        self.agents
            .iter()
            .filter_map(|agent| {
                let path = agent.resolve_binary()?;
                Some(DetectedCodingAgent {
                    id: agent.id().as_str().to_string(),
                    name: agent.display_name().to_string(),
                    path: path.to_string_lossy().into_owned(),
                })
            })
            .collect()
    }
}

pub fn detect_coding_agents() -> Vec<DetectedCodingAgent> {
    CodingAgentsDetector::new().detect_available()
}

#[cfg(test)]
mod tests {
    use super::*;

    struct FakeAgent {
        id: CodingAgentId,
        path: Option<PathBuf>,
    }

    impl CodingAgent for FakeAgent {
        fn id(&self) -> CodingAgentId {
            self.id
        }

        fn resolve_binary(&self) -> Option<PathBuf> {
            self.path.clone()
        }
    }

    #[test]
    fn coding_agent_id_parses_and_formats_display_names() {
        assert_eq!(CodingAgentId::parse("claude"), Some(CodingAgentId::Claude));
        assert_eq!(
            CodingAgentId::parse("  ANTIGRAVITY "),
            Some(CodingAgentId::Antigravity)
        );
        assert_eq!(CodingAgentId::parse("  CODEX "), Some(CodingAgentId::Codex));
        assert_eq!(CodingAgentId::parse("unknown"), None);
        assert_eq!(format_agent_display_name(AGENT_ID_CLAUDE), "Claude Code");
        assert_eq!(
            format_agent_display_name(AGENT_ID_ANTIGRAVITY),
            "Antigravity"
        );
        assert_eq!(format_agent_display_name(AGENT_ID_CODEX), "Codex");
        assert_eq!(format_agent_display_name("custom"), "custom");
        assert_eq!(
            CodingAgentId::ALL,
            &[
                CodingAgentId::Claude,
                CodingAgentId::Antigravity,
                CodingAgentId::Codex
            ]
        );
        assert_eq!(CodingAgentId::Codex.binary_name(), "codex");
    }

    #[test]
    fn supported_and_resolved_coding_agents_include_codex() {
        let supported_ids: Vec<_> = supported_coding_agents()
            .into_iter()
            .map(|agent| agent.id())
            .collect();
        assert_eq!(
            supported_ids,
            vec![
                CodingAgentId::Claude,
                CodingAgentId::Antigravity,
                CodingAgentId::Codex,
            ]
        );
        let resolved = resolve_coding_agent("  CODEX ").unwrap();
        assert_eq!(resolved.id(), CodingAgentId::Codex);
        assert_eq!(resolved.display_name(), "Codex");
        assert_eq!(resolved.binary_name(), "codex");
        assert!(resolve_coding_agent("unknown").is_none());
    }

    #[test]
    fn coding_agents_detector_returns_only_available_agents() {
        let detector = CodingAgentsDetector::with_agents(vec![
            Box::new(FakeAgent {
                id: CodingAgentId::Claude,
                path: Some(PathBuf::from("/usr/local/bin/claude")),
            }),
            Box::new(FakeAgent {
                id: CodingAgentId::Antigravity,
                path: None,
            }),
            Box::new(FakeAgent {
                id: CodingAgentId::Codex,
                path: Some(PathBuf::from("/opt/homebrew/bin/codex")),
            }),
        ]);
        assert_eq!(
            detector.detect_available(),
            vec![
                DetectedCodingAgent {
                    id: AGENT_ID_CLAUDE.to_string(),
                    name: "Claude Code".to_string(),
                    path: "/usr/local/bin/claude".to_string(),
                },
                DetectedCodingAgent {
                    id: AGENT_ID_CODEX.to_string(),
                    name: "Codex".to_string(),
                    path: "/opt/homebrew/bin/codex".to_string(),
                },
            ]
        );
    }

    #[test]
    fn strip_think_blocks_removes_prefix_through_closing_tag() {
        assert_eq!(strip_think_blocks("plain text"), "plain text");
        assert_eq!(
            strip_think_blocks("<think>reasoning</think>\nactual output"),
            "\nactual output"
        );
    }

    #[test]
    fn sanitize_commit_summary_strips_think_fences_and_quotes() {
        assert_eq!(
            sanitize_commit_summary(
                "<think>thinking</think>\n```\n\"feat: add commit & push step\"\n```"
            ),
            "feat: add commit & push step"
        );
        assert_eq!(
            sanitize_commit_summary("  `fix: handle   empty diff`  \n\nextra line"),
            "fix: handle empty diff"
        );
        assert_eq!(sanitize_commit_summary("   "), "");
    }
}
