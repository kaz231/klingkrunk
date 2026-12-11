pub mod adapters;
pub mod broker;
pub mod hooks;
pub mod protocol;

pub use adapters::{
    HookAgent, HookEvent, HookOutput, NormalizedApprovalTrigger, format_hook_output,
    format_hook_verdict_output, normalize_hook_stdin,
};
pub use broker::{ApprovalBroker, ApprovalEventSink, default_socket_path};
pub use hooks::{
    AGY_SAFE_READ_ONLY_TOOLS, ApprovalHookEnv, build_approval_env_vars, claude_ask_user_hook_entry,
    claude_stop_hook_entry, format_hook_shim_command, resolve_hook_shim_binary,
    write_agy_workspace_configs,
};
pub use protocol::{
    APPROVAL_AGENT_AGY, APPROVAL_AGENT_CLAUDE, APPROVAL_TOOL_STOP, ApprovalDecision,
    ApprovalEventPayload, ApprovalRequest, ApprovalVerdict, DEFAULT_APPROVAL_TIMEOUT_SECS,
    DEFAULT_SOCKET_APP_NAME, ENV_APP_RUN_ID, ENV_APP_SOCK_PATH, ENV_HOOK_SHIM_PATH,
    EVENT_APPROVAL_REQUIRED, EVENT_APPROVAL_RESOLVED, format_run_id, generate_request_id,
    parse_run_id,
};
