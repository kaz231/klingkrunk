use serde::{Deserialize, Serialize};

pub const ENV_APP_RUN_ID: &str = "APP_RUN_ID";
pub const ENV_APP_SOCK_PATH: &str = "APP_SOCK_PATH";
pub const ENV_HOOK_SHIM_PATH: &str = "KLINGKRUNK_HOOK_SHIM_PATH";

pub const EVENT_APPROVAL_REQUIRED: &str = "agent://approval-required";
pub const EVENT_APPROVAL_RESOLVED: &str = "agent://approval-resolved";

pub const APPROVAL_AGENT_CLAUDE: &str = "claude";
pub const APPROVAL_AGENT_AGY: &str = "agy";
pub const APPROVAL_TOOL_STOP: &str = "Stop";

pub const DEFAULT_SOCKET_APP_NAME: &str = "klingkrunk";
pub const DEFAULT_APPROVAL_TIMEOUT_SECS: u64 = 300;
pub const MAX_PREVIEW_CHARS: usize = 500;

/// Formats the canonical run identifier injected into `APP_RUN_ID` for a workflow step.
pub fn format_run_id(task_id: i64, step_key: &str) -> String {
    format!("{task_id}:{step_key}")
}

/// Parses a canonical `APP_RUN_ID` (`<task_id>:<step_key>`) back into its components.
pub fn parse_run_id(run_id: &str) -> Option<(i64, &str)> {
    let (task_part, step_key) = run_id.split_once(':')?;
    let task_id = task_part.parse::<i64>().ok()?;
    if step_key.is_empty() {
        return None;
    }
    Some((task_id, step_key))
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ApprovalDecision {
    Allow,
    Deny,
}

impl ApprovalDecision {
    pub fn parse(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "allow" | "approve" | "approved" => Some(Self::Allow),
            "deny" | "reject" | "rejected" => Some(Self::Deny),
            _ => None,
        }
    }
}

/// Wire request sent from `hook-shim` to the Rust UDS broker.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalRequest {
    pub request_id: String,
    pub run_id: String,
    pub agent: String,
    pub tool_name: String,
    pub target: String,
    pub preview: String,
    pub reason: String,
}

/// Wire verdict returned from the Rust UDS broker to `hook-shim`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalVerdict {
    pub request_id: String,
    pub decision: ApprovalDecision,
    #[serde(default)]
    pub feedback: Option<String>,
    #[serde(default)]
    pub system_denial: bool,
}

/// Event payload emitted for `agent://approval-required` and `agent://approval-resolved`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ApprovalEventPayload {
    pub request_id: String,
    pub run_id: String,
    pub agent: String,
    pub tool_name: String,
    pub target: String,
    pub preview: String,
    pub reason: String,
}

impl From<&ApprovalRequest> for ApprovalEventPayload {
    fn from(req: &ApprovalRequest) -> Self {
        Self {
            request_id: req.request_id.clone(),
            run_id: req.run_id.clone(),
            agent: req.agent.clone(),
            tool_name: req.tool_name.clone(),
            target: req.target.clone(),
            preview: req.preview.clone(),
            reason: req.reason.clone(),
        }
    }
}

/// Generates a random hex request ID using `getrandom`.
pub fn generate_request_id() -> String {
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        return format!("req-{nanos:x}-{}", std::process::id());
    }
    let mut out = String::with_capacity(36);
    out.push_str("req-");
    for b in bytes {
        use std::fmt::Write as _;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn format_and_parse_run_id_round_trip() {
        let run_id = format_run_id(42, "workflow_step_1");
        assert_eq!(run_id, "42:workflow_step_1");
        assert_eq!(parse_run_id(&run_id), Some((42, "workflow_step_1")));
        assert_eq!(parse_run_id("42:"), None);
        assert_eq!(parse_run_id("not-a-num:step"), None);
    }

    #[test]
    fn approval_decision_parses_aliases() {
        assert_eq!(
            ApprovalDecision::parse("allow"),
            Some(ApprovalDecision::Allow)
        );
        assert_eq!(
            ApprovalDecision::parse("Approve"),
            Some(ApprovalDecision::Allow)
        );
        assert_eq!(
            ApprovalDecision::parse("deny"),
            Some(ApprovalDecision::Deny)
        );
        assert_eq!(
            ApprovalDecision::parse("reject"),
            Some(ApprovalDecision::Deny)
        );
        assert_eq!(ApprovalDecision::parse("maybe"), None);
    }
}
