use super::{CodingAgent, CodingAgentId, resolve_cli_binary};
use std::path::PathBuf;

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
