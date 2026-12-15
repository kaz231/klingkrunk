mod antigravity;
mod claude;

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub use antigravity::{
    AgyDeniedAction, AntigravityAgent, antigravity_read_only_args,
    format_antigravity_denied_actions, list_antigravity_models, parse_antigravity_models_output,
    resolve_antigravity_binary,
};
pub use claude::{ClaudeCodeAgent, resolve_claude_binary};

pub const AGENT_ID_CLAUDE: &str = "claude";
pub const AGENT_ID_ANTIGRAVITY: &str = "antigravity";
pub const AGENT_ID_LOCAL: &str = "local";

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
}

impl CodingAgentId {
    pub const ALL: &'static [Self] = &[Self::Claude, Self::Antigravity];

    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            AGENT_ID_CLAUDE => Some(Self::Claude),
            AGENT_ID_ANTIGRAVITY => Some(Self::Antigravity),
            _ => None,
        }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Claude => AGENT_ID_CLAUDE,
            Self::Antigravity => AGENT_ID_ANTIGRAVITY,
        }
    }

    pub const fn display_name(self) -> &'static str {
        match self {
            Self::Claude => "Claude Code",
            Self::Antigravity => "Antigravity",
        }
    }

    pub const fn binary_name(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Antigravity => "agy",
        }
    }
}

pub fn format_agent_display_name(agent: &str) -> &str {
    match agent.trim() {
        AGENT_ID_LOCAL => "Local LLM",
        other => CodingAgentId::parse(other)
            .map(CodingAgentId::display_name)
            .unwrap_or(other),
    }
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
    vec![Box::new(ClaudeCodeAgent), Box::new(AntigravityAgent)]
}

pub fn resolve_coding_agent(agent_id: &str) -> Option<Box<dyn CodingAgent>> {
    match CodingAgentId::parse(agent_id)? {
        CodingAgentId::Claude => Some(Box::new(ClaudeCodeAgent)),
        CodingAgentId::Antigravity => Some(Box::new(AntigravityAgent)),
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

pub fn is_executable_file(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(path) {
            return meta.permissions().mode() & 0o111 != 0;
        }
    }
    true
}

/// Resolves a CLI binary from the given `PATH` value or fallback directories.
pub fn resolve_cli_binary_with(
    binary_name: &str,
    path_var: Option<&std::ffi::OsStr>,
    fallback_dirs: &[PathBuf],
) -> Option<PathBuf> {
    if let Some(path_var) = path_var {
        for dir in std::env::split_paths(path_var) {
            let candidate = dir.join(binary_name);
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }

    fallback_dirs
        .iter()
        .map(|dir| dir.join(binary_name))
        .find(|p| is_executable_file(p))
}

/// Resolves a coding agent CLI binary from PATH or standard macOS install directories.
pub fn resolve_cli_binary(binary_name: &str) -> Option<PathBuf> {
    let mut fallback_dirs = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        fallback_dirs.push(PathBuf::from(home).join(".local/bin"));
    }
    fallback_dirs.push(PathBuf::from("/opt/homebrew/bin"));
    fallback_dirs.push(PathBuf::from("/usr/local/bin"));

    let path_var = std::env::var_os("PATH");
    resolve_cli_binary_with(binary_name, path_var.as_deref(), &fallback_dirs)
}

pub fn augmented_path_env(binary_path: &Path) -> String {
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(parent) = binary_path.parent() {
        dirs.push(parent.to_path_buf());
    }
    if let Ok(existing) = std::env::var("PATH") {
        for d in std::env::split_paths(&existing) {
            if !dirs.contains(&d) {
                dirs.push(d);
            }
        }
    }
    for extra in ["/opt/homebrew/bin", "/usr/local/bin"] {
        let p = PathBuf::from(extra);
        if !dirs.contains(&p) {
            dirs.push(p);
        }
    }
    std::env::join_paths(dirs)
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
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
        assert_eq!(CodingAgentId::parse("unknown"), None);
        assert_eq!(format_agent_display_name(AGENT_ID_LOCAL), "Local LLM");
        assert_eq!(format_agent_display_name(AGENT_ID_CLAUDE), "Claude Code");
        assert_eq!(
            format_agent_display_name(AGENT_ID_ANTIGRAVITY),
            "Antigravity"
        );
        assert_eq!(format_agent_display_name("custom"), "custom");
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
        ]);
        assert_eq!(
            detector.detect_available(),
            vec![DetectedCodingAgent {
                id: AGENT_ID_CLAUDE.to_string(),
                name: "Claude Code".to_string(),
                path: "/usr/local/bin/claude".to_string(),
            }]
        );
    }
}
