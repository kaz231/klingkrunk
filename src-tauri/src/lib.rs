pub use domains::agents::runner as ai_agent;
pub mod app;
pub use domains::agents::approval;
pub use domains::connectors::atlassian as atlassian_mcp;
pub mod backoff;
pub mod cli;
pub use domains::agents::coding_agents;
pub mod db;
pub mod diagnostics;
pub mod domains;
pub mod exit_envelope;
pub use domains::git;
pub mod github_mcp {
    pub use crate::domains::connectors::github::*;
    pub use crate::domains::pull_requests::github::*;
}
pub mod http;
pub use domains::connectors::mcp;
pub use domains::issues::draft as issue_draft;
pub use domains::issues::update as issue_update;
pub use domains::llm;
pub mod orchestrator;
pub mod os;
pub mod paths;
pub use domains::pull_requests as pr_poller;
pub mod process_registry;
pub use domains::connectors::slack as slack_mcp;
pub use domains::projects::techs;
pub use domains::projects::vscode;
pub use domains::telemetry;
pub use domains::terminal;
#[cfg(test)]
pub(crate) mod test_support;
pub mod text;
pub mod workflow_runner;
pub use domains::git::worktree;
pub use domains::workflows as workflow_spec;

pub use app::notifications;
pub use db::DbState;
pub use domains::connectors::mcp::{client as mcp_client, oauth_callback};
pub use http::HttpClientState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    app::run();
}
