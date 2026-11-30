use super::{CodingAgent, CodingAgentId, resolve_cli_binary};
use std::path::PathBuf;

pub struct ClaudeCodeAgent;

impl CodingAgent for ClaudeCodeAgent {
    fn id(&self) -> CodingAgentId {
        CodingAgentId::Claude
    }
}

/// Resolves the `claude` CLI binary from PATH or common macOS install directories.
pub fn resolve_claude_binary() -> Option<PathBuf> {
    resolve_cli_binary(CodingAgentId::Claude.binary_name())
}
