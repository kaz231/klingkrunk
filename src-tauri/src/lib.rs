pub use domains::agents::runner as ai_agent;
pub mod app;
pub use domains::agents::approval;
pub mod atlassian_mcp;
pub mod backoff;
pub mod cli;
pub use domains::agents::coding_agents;
pub mod db;
pub mod diagnostics;
pub mod domains;
pub mod exit_envelope;
pub mod git;
pub mod github_mcp;
pub mod http;
pub use domains::issues::draft as issue_draft;
pub use domains::issues::update as issue_update;
pub use domains::llm;
pub mod mcp;
pub mod orchestrator;
pub mod os;
pub mod paths;
pub mod pr_poller;
pub mod process_registry;
pub mod slack_mcp;
pub use domains::projects::techs;
pub use domains::projects::vscode;
pub use domains::telemetry;
pub use domains::terminal;
#[cfg(test)]
pub(crate) mod test_support;
pub mod text;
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
