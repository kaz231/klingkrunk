use crate::ipc_client::IpcClientError;
use crate::protocol::CallToolResult;
use crate::tool_views::{DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT};
use crate::tools::{
    TOOL_PROJECTS_GET, TOOL_PROJECTS_LIST, TOOL_WORKFLOWS_CREATE, TOOL_WORKFLOWS_GET,
    TOOL_WORKFLOWS_LIST, TOOL_WORKFLOWS_UPDATE,
};
use klingkrunk_core::domains::issues::{ISSUE_HOSTING_GITHUB, ISSUE_HOSTING_JIRA};
use klingkrunk_core::local_ipc::{IpcError, IpcErrorCode};

/// Returns a concise valid JSON arguments example for `tool_name`.
pub fn example_arguments_for_tool(tool_name: &str) -> &'static str {
    match tool_name {
        TOOL_PROJECTS_LIST => r#"{"limit": 20, "issue_source": "github"}"#,
        TOOL_PROJECTS_GET => r#"{"project_id": 1}"#,
        TOOL_WORKFLOWS_LIST => r#"{"project_id": 1, "limit": 20}"#,
        TOOL_WORKFLOWS_GET => r#"{"workflow_id": 1}"#,
        TOOL_WORKFLOWS_CREATE => {
            r#"{"project_id": 1, "name": "Plan Flow", "branch_template": "feat/{key}", "nodes": [{"node_key": "start", "node_type": "start"}, {"node_key": "end", "node_type": "end"}], "edges": [{"source_node_key": "start", "event": "completed", "target_node_key": "end"}]}"#
        }
        TOOL_WORKFLOWS_UPDATE => {
            r#"{"workflow_id": 1, "name": "Updated Flow", "branch_template": "feat/{key}", "nodes": [{"node_key": "start", "node_type": "start"}, {"node_key": "end", "node_type": "end"}], "edges": [{"source_node_key": "start", "event": "completed", "target_node_key": "end"}]}"#
        }
        _ => r#"{}"#,
    }
}

/// Formats an argument validation failure into an actionable `isError: true` MCP tool result.
pub fn invalid_arguments_result(tool_name: &str, detail: &str) -> CallToolResult {
    let example = example_arguments_for_tool(tool_name);
    let hint = match tool_name {
        TOOL_PROJECTS_LIST => format!(
            "Allowed optional fields: `limit` (1..={MAX_LIST_LIMIT}, default {DEFAULT_LIST_LIMIT}), `query` (string), `issue_source` (\"{ISSUE_HOSTING_GITHUB}\" or \"{ISSUE_HOSTING_JIRA}\")."
        ),
        TOOL_PROJECTS_GET => format!(
            "Pass a positive integer `project_id` >= 1. Call `{TOOL_PROJECTS_LIST}` first if you need to discover project IDs."
        ),
        TOOL_WORKFLOWS_LIST => format!(
            "Required: `project_id` >= 1. Optional: `limit` (1..={MAX_LIST_LIMIT}, default {DEFAULT_LIST_LIMIT}), `query` (string), `is_default` (boolean)."
        ),
        TOOL_WORKFLOWS_GET => format!(
            "Pass a positive integer `workflow_id` >= 1. Call `{TOOL_WORKFLOWS_LIST}` with a `project_id` first to discover workflow IDs."
        ),
        TOOL_WORKFLOWS_CREATE => {
            "Required: `project_id` >= 1, `name` (non-empty string), `branch_template` (non-empty string). Optional: `is_default`, `base_branch`, `nodes`, `edges`, `loop_groups`."
                .to_string()
        }
        TOOL_WORKFLOWS_UPDATE => {
            "Required: `workflow_id` >= 1, `name` (non-empty string), `branch_template` (non-empty string). Optional: `is_default`, `base_branch`, `nodes`, `edges`, `loop_groups`."
                .to_string()
        }
        _ => "Pass arguments matching the tool input schema.".to_string(),
    };

    CallToolResult::error_text(format!(
        "Invalid arguments for `{tool_name}`: {}. {hint} Example: {example}",
        detail.trim_end_matches('.')
    ))
}

/// Formats a missing project or workflow lookup as an actionable `isError: true` MCP tool result.
pub fn not_found_result(tool_name: &str, id: i64) -> CallToolResult {
    match tool_name {
        TOOL_PROJECTS_GET => CallToolResult::error_text(format!(
            "Project {id} was not found. Call `{TOOL_PROJECTS_LIST}` (for example: {{}}) to list available project IDs, then retry `{TOOL_PROJECTS_GET}` (for example: {{\"project_id\": 1}})."
        )),
        TOOL_WORKFLOWS_GET => CallToolResult::error_text(format!(
            "Workflow {id} was not found. Call `{TOOL_PROJECTS_LIST}` to find a `project_id`, then call `{TOOL_WORKFLOWS_LIST}` (for example: {{\"project_id\": 1}}) to discover available workflow IDs."
        )),
        _ => CallToolResult::error_text(format!(
            "Target resource {id} was not found. Call `{TOOL_PROJECTS_LIST}` or `{TOOL_WORKFLOWS_LIST}` to discover valid IDs."
        )),
    }
}

/// Maps a local IPC client error to an actionable `isError: true` MCP tool result.
pub fn map_ipc_error(tool_name: &str, err: IpcClientError) -> CallToolResult {
    let message = match err {
        IpcClientError::HostUnavailable(msg) => format!(
            "HostUnavailable: {msg}. Start the KlingKrunk desktop app and ensure `--data-dir` / `KLINGKRUNK_DATA_DIR` points to the running instance's data directory, then retry `{tool_name}`."
        ),
        IpcClientError::SessionInvalid(msg) => format!(
            "SessionInvalid: {msg}. Restart the KlingKrunk desktop app to regenerate `<data_dir>/ipc/mcp-session.json` with valid permissions, verify `--data-dir` / `KLINGKRUNK_DATA_DIR`, and retry `{tool_name}`."
        ),
        IpcClientError::Transport(msg) => format!(
            "TransportError: {msg}. Ensure the KlingKrunk desktop app is running and responsive, reduce payload size if applicable (for example, pass a smaller `limit` on list tools), and retry `{tool_name}`."
        ),
        IpcClientError::HostError(host_err) => format_host_error(tool_name, host_err),
    };
    CallToolResult::error_text(message)
}

fn format_host_error(tool_name: &str, err: IpcError) -> String {
    let details_suffix = err
        .details
        .as_ref()
        .map(|details| format!(" Details: {details}."))
        .unwrap_or_default();

    let recovery = match err.code {
        IpcErrorCode::NotFound => match tool_name {
            TOOL_WORKFLOWS_GET | TOOL_WORKFLOWS_UPDATE => format!(
                "Call `{TOOL_PROJECTS_LIST}` to get a `project_id`, then call `{TOOL_WORKFLOWS_LIST}` (for example: {{\"project_id\": 1}}) to discover valid `workflow_id` values."
            ),
            _ => format!(
                "Call `{TOOL_PROJECTS_LIST}` (for example: {{}}) to discover valid `project_id` values, then retry `{tool_name}`."
            ),
        },
        IpcErrorCode::ApprovalRequired => format!(
            "Secondary host approval denied or is unavailable for `{tool_name}`. To avoid privileged approval gates on `{TOOL_WORKFLOWS_CREATE}`, set `is_default: false` and avoid shell/build nodes (`script`, `js_script`, `js_install`, `makefile`), external git/provider nodes (`commit_push`, `create_pull_request`, `update_pr_description`, `github_mcp`, `issue_update`, `slack_notification`), or non-readonly `ai_agent` permissions (`permission_mode` other than `\"plan\"` or `sandbox: false`). For `{TOOL_WORKFLOWS_UPDATE}` or privileged workflows, approve the prompt in the KlingKrunk desktop UI or edit the workflow there."
        ),
        IpcErrorCode::Forbidden => format!(
            "This operation or target project is outside the host's permitted scope or filesystem root allowlist. Call `{TOOL_PROJECTS_LIST}` to inspect accessible projects, or verify the host IPC scope settings in KlingKrunk."
        ),
        IpcErrorCode::InvalidInput => {
            let example = example_arguments_for_tool(tool_name);
            format!(
                "Fix the invalid field or workflow graph rule (workflows require one `start` node, at least one `end` node, valid `edges`, and non-negative loop `iteration_limit`) and retry `{tool_name}`. Example: {example}"
            )
        }
        IpcErrorCode::RateLimited => {
            "Wait briefly before retrying and prefer filtered list calls to lower request rate."
                .to_string()
        }
        IpcErrorCode::Unauthorized => format!(
            "The host rejected the IPC session token (the app may have restarted). Retry `{tool_name}` so the MCP server reconnects and re-authenticates."
        ),
        IpcErrorCode::ProtocolVersionMismatch => {
            "Ensure `klingkrunk-mcp` and the KlingKrunk desktop app are from matching builds and restart both."
                .to_string()
        }
        IpcErrorCode::InvalidFrame | IpcErrorCode::FrameTooLarge => {
            "Reduce the request payload size (for example, use a smaller `limit` or fewer workflow nodes) and retry."
                .to_string()
        }
        IpcErrorCode::InternalError => format!(
            "Check the KlingKrunk desktop app state/logs and retry `{tool_name}`."
        ),
    };

    format!(
        "{:?}: {}.{details_suffix} {recovery}",
        err.code,
        err.message.trim_end_matches('.')
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::ToolContent;
    use serde_json::json;

    #[test]
    fn invalid_arguments_and_not_found_always_set_is_error_with_guidance() {
        let invalid = invalid_arguments_result(TOOL_PROJECTS_LIST, "limit must be >= 1.");
        assert!(invalid.is_error);
        let ToolContent::Text { text } = &invalid.content[0];
        assert!(!text.contains("limit must be >= 1.."));
        assert!(text.contains("Example:"));
        assert!(text.contains(ISSUE_HOSTING_GITHUB));

        let missing = not_found_result(TOOL_PROJECTS_GET, 42);
        assert!(missing.is_error);
        let ToolContent::Text { text } = &missing.content[0];
        assert!(text.contains("42"));
        assert!(text.contains(TOOL_PROJECTS_LIST));
    }

    #[test]
    fn format_host_error_includes_details_without_double_periods() {
        let res = map_ipc_error(
            TOOL_WORKFLOWS_CREATE,
            IpcClientError::HostError(IpcError::with_details(
                IpcErrorCode::InvalidInput,
                "Missing end node.",
                json!({ "field": "nodes" }),
            )),
        );
        assert!(res.is_error);
        let ToolContent::Text { text } = &res.content[0];
        assert!(!text.contains("Missing end node.."));
        assert!(text.contains("Details:"));
        assert!(text.contains("Example:"));
    }
}
