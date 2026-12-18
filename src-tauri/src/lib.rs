pub mod ai_agent;
pub mod app;
pub mod approval;
pub mod atlassian_mcp;
pub mod backoff;
pub mod cli;
pub mod coding_agents;
pub mod db;
pub mod diagnostics;
pub mod exit_envelope;
pub mod git;
pub mod github_mcp;
pub mod http;
pub mod issue_draft;
pub mod issue_update;
mod llm;
pub mod mcp;
pub mod orchestrator;
pub mod os;
pub mod paths;
pub mod pr_poller;
pub mod process_registry;
pub mod slack_mcp;
pub mod techs;
pub mod telemetry;
pub mod terminal;
#[cfg(test)]
pub(crate) mod test_support;
pub mod text;
pub mod vscode;
pub mod workflow_runner;
pub mod workflow_spec;
pub mod worktree;

pub use app::notifications;
pub use db::DbState;
pub use http::HttpClientState;
pub use mcp::{client as mcp_client, oauth_callback};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    app::run();
}
