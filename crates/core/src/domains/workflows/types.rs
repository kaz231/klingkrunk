use serde::{Deserialize, Serialize};
use std::fmt;
use std::str::FromStr;

pub const NODE_TYPE_START: &str = "start";
pub const NODE_TYPE_END: &str = "end";
pub const STEP_TYPE_SCRIPT: &str = "script";
pub const STEP_TYPE_AI_AGENT: &str = "ai_agent";
pub const STEP_TYPE_GITHUB_MCP: &str = "github_mcp";
pub const STEP_TYPE_COMMIT_PUSH: &str = "commit_push";
pub const STEP_TYPE_CREATE_PULL_REQUEST: &str = "create_pull_request";
pub const STEP_TYPE_JS_SCRIPT: &str = "js_script";
pub const STEP_TYPE_JS_INSTALL: &str = "js_install";
pub const STEP_TYPE_MAKEFILE: &str = "makefile";
pub const STEP_TYPE_ISSUE_UPDATE: &str = "issue_update";
pub const STEP_TYPE_SLACK_NOTIFICATION: &str = "slack_notification";
pub const STEP_TYPE_UPDATE_PR_DESCRIPTION: &str = "update_pr_description";
pub const STEP_TYPE_PR_REVIEW: &str = "pr_review";
pub const STEP_TYPE_PR_CONFLICT: &str = "pr_conflict";
pub const STEP_TYPE_PR_MERGED: &str = "pr_merged";
pub const STEP_TYPE_PR_READY_FOR_REVIEW: &str = "pr_ready_for_review";
pub const STEP_TYPE_PR_ACTION_FAILURE: &str = "pr_action_failure";
pub const STEP_TYPE_FAILURE_SUB_WORKFLOW: &str = "failure_sub_workflow";
pub const DEFAULT_SCRIPT_RETRY_LIMIT: u32 = 3;
pub const STEP_TYPE_MERGEABILITY_CHECK: &str = "mergeability_check";
pub const REVIEW_TYPE_COMMENTS: &str = "comments";
pub const REVIEW_TYPE_REQUEST_CHANGES: &str = "request_changes";
pub const ACTION_FAILURE_STATUS_FAILED: &str = "failed";
pub const ACTION_FAILURE_STATUS_CANCELLED: &str = "cancelled";
pub const VALID_ISSUE_UPDATE_CONDITIONS: &[&str] = &["", "completed", "failed"];

pub fn default_script_retry_limit() -> u32 {
    DEFAULT_SCRIPT_RETRY_LIMIT
}

pub fn is_script_step_type(step_type: &str) -> bool {
    matches!(
        step_type,
        STEP_TYPE_SCRIPT | STEP_TYPE_JS_SCRIPT | STEP_TYPE_MAKEFILE
    )
}

pub fn format_review_type_label(review_type: &str) -> &'static str {
    if review_type == REVIEW_TYPE_REQUEST_CHANGES {
        "request changes"
    } else {
        "comments"
    }
}

/// Typed transition event emitted by a workflow graph node on completion or outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowNodeEvent {
    Completed,
    Failed,
    CodeModified,
    NotModified,
    CodeReviewAssigned,
    Merged,
    PrReadyForReview,
    PrConflict,
    PrActionFailed,
}

impl WorkflowNodeEvent {
    pub const ALL: &'static [Self] = &[
        Self::Completed,
        Self::Failed,
        Self::CodeModified,
        Self::NotModified,
        Self::CodeReviewAssigned,
        Self::Merged,
        Self::PrReadyForReview,
        Self::PrConflict,
        Self::PrActionFailed,
    ];

    /// Returns the canonical snake_case event identifier.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::CodeModified => "code_modified",
            Self::NotModified => "not_modified",
            Self::CodeReviewAssigned => "code_review_assigned",
            Self::Merged => "merged",
            Self::PrReadyForReview => "pr_ready_for_review",
            Self::PrConflict => "pr_conflict",
            Self::PrActionFailed => "pr_action_failed",
        }
    }

    /// Parses a snake_case event string into a [`WorkflowNodeEvent`].
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim() {
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "code_modified" => Ok(Self::CodeModified),
            "not_modified" => Ok(Self::NotModified),
            "code_review_assigned" => Ok(Self::CodeReviewAssigned),
            "merged" => Ok(Self::Merged),
            "pr_ready_for_review" => Ok(Self::PrReadyForReview),
            "pr_conflict" => Ok(Self::PrConflict),
            "pr_action_failed" => Ok(Self::PrActionFailed),
            other => Err(format!("Unsupported workflow node event: {other}")),
        }
    }
}

impl fmt::Display for WorkflowNodeEvent {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for WorkflowNodeEvent {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        Self::parse(value)
    }
}

/// Supported node kinds in a unified workflow graph.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowNodeType {
    Start,
    End,
    Script,
    AiAgent,
    GithubMcp,
    CommitPush,
    CreatePullRequest,
    UpdatePrDescription,
    JsScript,
    JsInstall,
    Makefile,
    IssueUpdate,
    SlackNotification,
}

const START_ALLOWED_EVENTS: &[WorkflowNodeEvent] = &[WorkflowNodeEvent::Completed];
const END_ALLOWED_EVENTS: &[WorkflowNodeEvent] = &[];
const STANDARD_STEP_ALLOWED_EVENTS: &[WorkflowNodeEvent] =
    &[WorkflowNodeEvent::Completed, WorkflowNodeEvent::Failed];
const AI_AGENT_ALLOWED_EVENTS: &[WorkflowNodeEvent] = &[
    WorkflowNodeEvent::Completed,
    WorkflowNodeEvent::Failed,
    WorkflowNodeEvent::CodeModified,
    WorkflowNodeEvent::NotModified,
];
const CREATE_PR_ALLOWED_EVENTS: &[WorkflowNodeEvent] = &[
    WorkflowNodeEvent::Completed,
    WorkflowNodeEvent::Failed,
    WorkflowNodeEvent::CodeReviewAssigned,
    WorkflowNodeEvent::Merged,
    WorkflowNodeEvent::PrReadyForReview,
    WorkflowNodeEvent::PrConflict,
    WorkflowNodeEvent::PrActionFailed,
];

impl WorkflowNodeType {
    pub const ALL: &'static [Self] = &[
        Self::Start,
        Self::End,
        Self::Script,
        Self::AiAgent,
        Self::GithubMcp,
        Self::CommitPush,
        Self::CreatePullRequest,
        Self::UpdatePrDescription,
        Self::JsScript,
        Self::JsInstall,
        Self::Makefile,
        Self::IssueUpdate,
        Self::SlackNotification,
    ];

    /// Returns the canonical snake_case node type identifier.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Start => NODE_TYPE_START,
            Self::End => NODE_TYPE_END,
            Self::Script => STEP_TYPE_SCRIPT,
            Self::AiAgent => STEP_TYPE_AI_AGENT,
            Self::GithubMcp => STEP_TYPE_GITHUB_MCP,
            Self::CommitPush => STEP_TYPE_COMMIT_PUSH,
            Self::CreatePullRequest => STEP_TYPE_CREATE_PULL_REQUEST,
            Self::UpdatePrDescription => STEP_TYPE_UPDATE_PR_DESCRIPTION,
            Self::JsScript => STEP_TYPE_JS_SCRIPT,
            Self::JsInstall => STEP_TYPE_JS_INSTALL,
            Self::Makefile => STEP_TYPE_MAKEFILE,
            Self::IssueUpdate => STEP_TYPE_ISSUE_UPDATE,
            Self::SlackNotification => STEP_TYPE_SLACK_NOTIFICATION,
        }
    }

    /// Parses a snake_case node type string into a [`WorkflowNodeType`].
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim() {
            NODE_TYPE_START => Ok(Self::Start),
            NODE_TYPE_END => Ok(Self::End),
            STEP_TYPE_SCRIPT => Ok(Self::Script),
            STEP_TYPE_AI_AGENT => Ok(Self::AiAgent),
            STEP_TYPE_GITHUB_MCP => Ok(Self::GithubMcp),
            STEP_TYPE_COMMIT_PUSH => Ok(Self::CommitPush),
            STEP_TYPE_CREATE_PULL_REQUEST => Ok(Self::CreatePullRequest),
            STEP_TYPE_UPDATE_PR_DESCRIPTION => Ok(Self::UpdatePrDescription),
            STEP_TYPE_JS_SCRIPT => Ok(Self::JsScript),
            STEP_TYPE_JS_INSTALL => Ok(Self::JsInstall),
            STEP_TYPE_MAKEFILE => Ok(Self::Makefile),
            STEP_TYPE_ISSUE_UPDATE => Ok(Self::IssueUpdate),
            STEP_TYPE_SLACK_NOTIFICATION => Ok(Self::SlackNotification),
            other => Err(format!("Unsupported workflow node type: {other}")),
        }
    }

    pub const fn is_start(self) -> bool {
        matches!(self, Self::Start)
    }

    pub const fn is_end(self) -> bool {
        matches!(self, Self::End)
    }

    pub const fn is_script(self) -> bool {
        matches!(self, Self::Script | Self::JsScript | Self::Makefile)
    }

    /// Returns the outgoing edge events permitted for this node type.
    pub const fn allowed_outgoing_events(self) -> &'static [WorkflowNodeEvent] {
        match self {
            Self::Start => START_ALLOWED_EVENTS,
            Self::End => END_ALLOWED_EVENTS,
            Self::AiAgent => AI_AGENT_ALLOWED_EVENTS,
            Self::CreatePullRequest => CREATE_PR_ALLOWED_EVENTS,
            Self::Script
            | Self::GithubMcp
            | Self::CommitPush
            | Self::UpdatePrDescription
            | Self::JsScript
            | Self::JsInstall
            | Self::Makefile
            | Self::IssueUpdate
            | Self::SlackNotification => STANDARD_STEP_ALLOWED_EVENTS,
        }
    }

    /// Returns whether `event` is a valid outgoing transition event from this node type.
    pub fn supports_event(self, event: WorkflowNodeEvent) -> bool {
        self.allowed_outgoing_events().contains(&event)
    }
}

impl fmt::Display for WorkflowNodeType {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

impl FromStr for WorkflowNodeType {
    type Err = String;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        Self::parse(value)
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct StartNodeConfig {}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct EndNodeConfig {}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PrReviewComment {
    pub id: i64,
    pub author: String,
    pub body: String,
    #[serde(default)]
    pub path: Option<String>,
    #[serde(default)]
    pub line: Option<i64>,
    #[serde(default)]
    pub diff_hunk: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub html_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PrReviewStepConfig {
    pub parent_step_key: String,
    pub github_review_id: i64,
    pub review_type: String,
    pub reviewer_login: String,
    #[serde(default)]
    pub review_body: String,
    #[serde(default)]
    pub comments: Vec<PrReviewComment>,
    #[serde(default)]
    pub comment_count: usize,
    #[serde(default)]
    pub submitted_at: Option<String>,
    #[serde(default)]
    pub html_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FailureSubWorkflowStepConfig {
    pub parent_step_key: String,
    pub try_count: u32,
    pub retry_limit: u32,
    #[serde(default)]
    pub script_output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PrConflictStepConfig {
    pub parent_step_key: String,
    pub conflict_run_id: i64,
    pub head_sha: String,
    #[serde(default)]
    pub base_branch: String,
    #[serde(default)]
    pub head_branch: String,
    #[serde(default)]
    pub pr_url: String,
    #[serde(default)]
    pub pr_number: u64,
    #[serde(default)]
    pub pr_title: String,
    #[serde(default)]
    pub pr_body: String,
    #[serde(default)]
    pub detected_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PrMergedStepConfig {
    pub parent_step_key: String,
    pub merged_run_id: i64,
    #[serde(default)]
    pub pr_url: String,
    #[serde(default)]
    pub pr_number: u64,
    #[serde(default)]
    pub pr_title: String,
    #[serde(default)]
    pub pr_body: String,
    #[serde(default)]
    pub base_branch: String,
    #[serde(default)]
    pub head_branch: String,
    #[serde(default)]
    pub merged_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PrReadyForReviewStepConfig {
    pub parent_step_key: String,
    pub ready_for_review_run_id: i64,
    #[serde(default)]
    pub pr_url: String,
    #[serde(default)]
    pub pr_number: u64,
    #[serde(default)]
    pub pr_title: String,
    #[serde(default)]
    pub pr_body: String,
    #[serde(default)]
    pub base_branch: String,
    #[serde(default)]
    pub head_branch: String,
    #[serde(default)]
    pub ready_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PrActionFailureStepConfig {
    pub parent_step_key: String,
    pub action_failure_run_id: i64,
    pub github_run_id: i64,
    #[serde(default)]
    pub run_attempt: u64,
    #[serde(default)]
    pub workflow: String,
    #[serde(default)]
    pub workflow_path: String,
    #[serde(default)]
    pub status: String,
    #[serde(default)]
    pub step: String,
    #[serde(default)]
    pub logs: String,
    #[serde(default)]
    pub html_url: Option<String>,
    #[serde(default)]
    pub completed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MergeabilityCheckStepConfig {
    #[serde(default)]
    pub base_branch: String,
    #[serde(default)]
    pub head_branch: String,
    #[serde(default)]
    pub pr_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AiAgentConfig {
    pub agent: String,
    pub model: Option<String>,
    pub effort: Option<String>,
    pub permission_mode: String,
    #[serde(default)]
    pub sandbox: bool,
    pub interactive: bool,
    pub prompt: String,
}

fn default_node_type() -> String {
    STEP_TYPE_SCRIPT.to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubMcpStepConfig {
    pub tool: String,
    #[serde(default)]
    pub owner: Option<String>,
    #[serde(default)]
    pub repo: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub body: Option<String>,
    #[serde(default)]
    pub head: Option<String>,
    #[serde(default)]
    pub base: Option<String>,
    #[serde(default)]
    pub draft: Option<bool>,
    #[serde(default)]
    pub pull_number: Option<i64>,
    #[serde(default)]
    pub issue_number: Option<i64>,
    #[serde(default)]
    pub event: Option<String>,
    #[serde(default)]
    pub workflow_id: Option<String>,
    #[serde(default)]
    pub ref_name: Option<String>,
    #[serde(default)]
    pub run_id: Option<i64>,
    #[serde(default)]
    pub job_id: Option<i64>,
    #[serde(default)]
    pub extra_args_json: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CommitPushStepConfig {
    pub message_template: String,
    #[serde(default)]
    pub summary_prompt: Option<String>,
    pub agent: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatePullRequestStepConfig {
    #[serde(default)]
    pub template_path: Option<String>,
    #[serde(default)]
    pub custom_template: String,
    #[serde(default)]
    pub prompt: String,
    pub agent: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub base_branch: Option<String>,
    #[serde(default)]
    pub draft: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdatePrDescriptionStepConfig {
    #[serde(default)]
    pub prompt: String,
    pub agent: String,
    #[serde(default)]
    pub model: Option<String>,
    #[serde(default)]
    pub effort: Option<String>,
    #[serde(default)]
    pub base_branch: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SlackNotificationConfig {
    pub channel_id: String,
    pub message_template: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IssueUpdateConfig {
    pub status: String,
    #[serde(default)]
    pub assign_to_me: bool,
    #[serde(default)]
    pub skip_if_failed: bool,
    #[serde(default)]
    pub status_condition: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IssueUpdateTaskConfig {
    pub status: String,
    #[serde(default)]
    pub assign_to_me: bool,
    #[serde(default)]
    pub skip_if_failed: bool,
    #[serde(default)]
    pub status_condition: String,
    #[serde(default)]
    pub parent_step_key: String,
    #[serde(default)]
    pub provider: Option<String>,
    #[serde(default)]
    pub issue_key: Option<String>,
    #[serde(default)]
    pub assigned_user: Option<String>,
    #[serde(default)]
    pub error: Option<String>,
}

fn default_js_cwd() -> String {
    ".".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JsScriptStepConfig {
    pub package_manager: String,
    pub script: String,
    #[serde(default = "default_js_cwd")]
    pub cwd: String,
    #[serde(default)]
    pub args: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct JsInstallStepConfig {
    pub package_manager: String,
    #[serde(default = "default_js_cwd")]
    pub cwd: String,
    #[serde(default)]
    pub args: String,
}

fn default_makefile_path() -> String {
    "Makefile".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct MakefileStepConfig {
    #[serde(default = "default_makefile_path")]
    pub makefile_path: String,
    pub target: String,
    #[serde(default)]
    pub args: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SlackNotificationTaskConfig {
    pub channel_id: String,
    pub message_template: String,
    pub parent_step_key: String,
    #[serde(default)]
    pub sent_message: Option<String>,
    #[serde(default)]
    pub workspace_name: Option<String>,
}

/// Input representation of a node in a workflow graph.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowNodeInput {
    pub node_key: String,
    #[serde(default = "default_node_type")]
    pub node_type: String,
    #[serde(default)]
    pub label: Option<String>,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub loop_group_key: Option<String>,
    #[serde(default)]
    pub start_config: Option<StartNodeConfig>,
    #[serde(default)]
    pub end_config: Option<EndNodeConfig>,
    #[serde(default)]
    pub config: Option<AiAgentConfig>,
    #[serde(default)]
    pub github_config: Option<GithubMcpStepConfig>,
    #[serde(default)]
    pub commit_push_config: Option<CommitPushStepConfig>,
    #[serde(default)]
    pub create_pr_config: Option<CreatePullRequestStepConfig>,
    #[serde(default)]
    pub update_pr_description_config: Option<UpdatePrDescriptionStepConfig>,
    #[serde(default)]
    pub js_script_config: Option<JsScriptStepConfig>,
    #[serde(default)]
    pub js_install_config: Option<JsInstallStepConfig>,
    #[serde(default)]
    pub makefile_config: Option<MakefileStepConfig>,
    #[serde(default)]
    pub slack_notification: Option<SlackNotificationConfig>,
    #[serde(default)]
    pub issue_update: Option<IssueUpdateConfig>,
    #[serde(default)]
    pub retry_limit: Option<serde_json::Value>,
}

impl Default for WorkflowNodeInput {
    fn default() -> Self {
        Self {
            node_key: String::new(),
            node_type: default_node_type(),
            label: None,
            command: String::new(),
            loop_group_key: None,
            start_config: None,
            end_config: None,
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
        }
    }
}

impl WorkflowNodeInput {
    /// Builds a `start` node input with the given `node_key`.
    pub fn start(node_key: impl Into<String>) -> Self {
        Self {
            node_key: node_key.into(),
            node_type: NODE_TYPE_START.to_string(),
            start_config: Some(StartNodeConfig {}),
            ..Self::default()
        }
    }

    /// Builds an `end` node input with the given `node_key` and optional `label`.
    pub fn end(node_key: impl Into<String>, label: Option<&str>) -> Self {
        Self {
            node_key: node_key.into(),
            node_type: NODE_TYPE_END.to_string(),
            label: label.map(ToString::to_string),
            end_config: Some(EndNodeConfig {}),
            ..Self::default()
        }
    }

    /// Builds a `script` node input with the given key, optional label, and shell command.
    pub fn script(
        node_key: impl Into<String>,
        label: Option<&str>,
        command: impl Into<String>,
    ) -> Self {
        Self {
            node_key: node_key.into(),
            node_type: STEP_TYPE_SCRIPT.to_string(),
            label: label.map(ToString::to_string),
            command: command.into(),
            ..Self::default()
        }
    }
}

/// Persisted node in a workflow graph.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowNode {
    pub id: i64,
    pub workflow_id: i64,
    pub node_key: String,
    pub node_type: WorkflowNodeType,
    pub label: Option<String>,
    pub command: String,
    pub loop_group_key: Option<String>,
    pub start_config: Option<StartNodeConfig>,
    pub end_config: Option<EndNodeConfig>,
    pub config: Option<AiAgentConfig>,
    pub github_config: Option<GithubMcpStepConfig>,
    pub commit_push_config: Option<CommitPushStepConfig>,
    pub create_pr_config: Option<CreatePullRequestStepConfig>,
    pub update_pr_description_config: Option<UpdatePrDescriptionStepConfig>,
    pub js_script_config: Option<JsScriptStepConfig>,
    pub js_install_config: Option<JsInstallStepConfig>,
    pub makefile_config: Option<MakefileStepConfig>,
    pub slack_notification: Option<SlackNotificationConfig>,
    pub issue_update: Option<IssueUpdateConfig>,
    pub retry_limit: Option<u32>,
}

/// Input representation of a directed event-labeled edge in a workflow graph.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowEdgeInput {
    pub source_node_key: String,
    pub event: WorkflowNodeEvent,
    pub target_node_key: String,
}

impl WorkflowEdgeInput {
    pub fn new(
        source_node_key: impl Into<String>,
        event: WorkflowNodeEvent,
        target_node_key: impl Into<String>,
    ) -> Self {
        Self {
            source_node_key: source_node_key.into(),
            event,
            target_node_key: target_node_key.into(),
        }
    }
}

/// Persisted directed event-labeled edge in a workflow graph.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowEdge {
    pub id: i64,
    pub workflow_id: i64,
    pub source_node_key: String,
    pub event: WorkflowNodeEvent,
    pub target_node_key: String,
    pub edge_order: i32,
}

/// Input representation of a bounded loop group in a workflow graph.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowLoopGroupInput {
    pub group_key: String,
    #[serde(default)]
    pub label: Option<String>,
    pub iteration_limit: i64,
    pub entry_node_key: String,
}

/// Persisted bounded loop group in a workflow graph.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowLoopGroup {
    pub id: i64,
    pub workflow_id: i64,
    pub group_key: String,
    pub label: Option<String>,
    pub iteration_limit: u32,
    pub entry_node_key: String,
}

/// Input representation of a complete workflow graph.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowGraphInput {
    #[serde(default)]
    pub nodes: Vec<WorkflowNodeInput>,
    #[serde(default)]
    pub edges: Vec<WorkflowEdgeInput>,
    #[serde(default)]
    pub loop_groups: Vec<WorkflowLoopGroupInput>,
}

impl WorkflowGraphInput {
    /// Builds a minimal valid graph (`start --completed--> end`).
    pub fn minimal() -> Self {
        Self {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![WorkflowEdgeInput::new(
                "start",
                WorkflowNodeEvent::Completed,
                "end",
            )],
            loop_groups: Vec::new(),
        }
    }

    /// Builds a linear graph connecting `start` -> `steps...` -> `end` via `completed` edges.
    pub fn from_linear_nodes(steps: Vec<WorkflowNodeInput>) -> Self {
        let mut nodes = Vec::with_capacity(steps.len() + 2);
        nodes.push(WorkflowNodeInput::start("start"));
        let mut edges = Vec::with_capacity(steps.len() + 1);
        let mut prev_key = "start".to_string();
        for step in steps {
            let key = step.node_key.clone();
            edges.push(WorkflowEdgeInput::new(
                prev_key,
                WorkflowNodeEvent::Completed,
                key.clone(),
            ));
            prev_key = key;
            nodes.push(step);
        }
        edges.push(WorkflowEdgeInput::new(
            prev_key,
            WorkflowNodeEvent::Completed,
            "end",
        ));
        nodes.push(WorkflowNodeInput::end("end", None));
        Self {
            nodes,
            edges,
            loop_groups: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Workflow {
    pub id: i64,
    pub project_id: i64,
    pub name: String,
    pub is_default: bool,
    pub branch_template: String,
    pub base_branch: Option<String>,
    pub nodes: Vec<WorkflowNode>,
    pub edges: Vec<WorkflowEdge>,
    pub loop_groups: Vec<WorkflowLoopGroup>,
    pub updated_at: String,
    pub created_at: String,
}

impl Workflow {
    /// Converts this persisted workflow into a [`WorkflowGraphInput`] preserving node, edge, and loop group definitions.
    pub fn to_graph_input(&self) -> WorkflowGraphInput {
        WorkflowGraphInput {
            nodes: self
                .nodes
                .iter()
                .map(|node| WorkflowNodeInput {
                    node_key: node.node_key.clone(),
                    node_type: node.node_type.as_str().to_string(),
                    label: node.label.clone(),
                    command: node.command.clone(),
                    loop_group_key: node.loop_group_key.clone(),
                    start_config: node.start_config.clone(),
                    end_config: node.end_config.clone(),
                    config: node.config.clone(),
                    github_config: node.github_config.clone(),
                    commit_push_config: node.commit_push_config.clone(),
                    create_pr_config: node.create_pr_config.clone(),
                    update_pr_description_config: node.update_pr_description_config.clone(),
                    js_script_config: node.js_script_config.clone(),
                    js_install_config: node.js_install_config.clone(),
                    makefile_config: node.makefile_config.clone(),
                    slack_notification: node.slack_notification.clone(),
                    issue_update: node.issue_update.clone(),
                    retry_limit: node
                        .retry_limit
                        .map(|limit| serde_json::Value::Number(limit.into())),
                })
                .collect(),
            edges: self
                .edges
                .iter()
                .map(|edge| WorkflowEdgeInput {
                    source_node_key: edge.source_node_key.clone(),
                    event: edge.event,
                    target_node_key: edge.target_node_key.clone(),
                })
                .collect(),
            loop_groups: self
                .loop_groups
                .iter()
                .map(|group| WorkflowLoopGroupInput {
                    group_key: group.group_key.clone(),
                    label: group.label.clone(),
                    iteration_limit: i64::from(group.iteration_limit),
                    entry_node_key: group.entry_node_key.clone(),
                })
                .collect(),
        }
    }
}

/// Infers a workflow step type from a serialized step configuration JSON payload.
pub fn infer_step_type_from_config(config_json: Option<&str>) -> String {
    let Some(raw) = config_json.map(str::trim).filter(|s| !s.is_empty()) else {
        return STEP_TYPE_SCRIPT.to_string();
    };
    if serde_json::from_str::<PrReviewStepConfig>(raw).is_ok() {
        return STEP_TYPE_PR_REVIEW.to_string();
    }
    if serde_json::from_str::<FailureSubWorkflowStepConfig>(raw).is_ok() {
        return STEP_TYPE_FAILURE_SUB_WORKFLOW.to_string();
    }
    if serde_json::from_str::<PrConflictStepConfig>(raw).is_ok() {
        return STEP_TYPE_PR_CONFLICT.to_string();
    }
    if serde_json::from_str::<PrMergedStepConfig>(raw).is_ok() {
        return STEP_TYPE_PR_MERGED.to_string();
    }
    if serde_json::from_str::<PrReadyForReviewStepConfig>(raw).is_ok() {
        return STEP_TYPE_PR_READY_FOR_REVIEW.to_string();
    }
    if serde_json::from_str::<PrActionFailureStepConfig>(raw).is_ok() {
        return STEP_TYPE_PR_ACTION_FAILURE.to_string();
    }
    if serde_json::from_str::<GithubMcpStepConfig>(raw).is_ok() {
        return STEP_TYPE_GITHUB_MCP.to_string();
    }
    if serde_json::from_str::<CommitPushStepConfig>(raw).is_ok() {
        return STEP_TYPE_COMMIT_PUSH.to_string();
    }
    if serde_json::from_str::<AiAgentConfig>(raw).is_ok() {
        return STEP_TYPE_AI_AGENT.to_string();
    }
    if serde_json::from_str::<CreatePullRequestStepConfig>(raw).is_ok() {
        return STEP_TYPE_CREATE_PULL_REQUEST.to_string();
    }
    if serde_json::from_str::<JsScriptStepConfig>(raw).is_ok() {
        return STEP_TYPE_JS_SCRIPT.to_string();
    }
    if serde_json::from_str::<JsInstallStepConfig>(raw).is_ok() {
        return STEP_TYPE_JS_INSTALL.to_string();
    }
    if serde_json::from_str::<MakefileStepConfig>(raw).is_ok() {
        return STEP_TYPE_MAKEFILE.to_string();
    }
    if serde_json::from_str::<IssueUpdateTaskConfig>(raw).is_ok()
        || serde_json::from_str::<IssueUpdateConfig>(raw).is_ok()
    {
        return STEP_TYPE_ISSUE_UPDATE.to_string();
    }
    if serde_json::from_str::<SlackNotificationTaskConfig>(raw).is_ok()
        || serde_json::from_str::<SlackNotificationConfig>(raw).is_ok()
    {
        return STEP_TYPE_SLACK_NOTIFICATION.to_string();
    }
    STEP_TYPE_SCRIPT.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_event_serde_and_parse_cover_all_variants() {
        let expected = [
            (WorkflowNodeEvent::Completed, "completed"),
            (WorkflowNodeEvent::Failed, "failed"),
            (WorkflowNodeEvent::CodeModified, "code_modified"),
            (WorkflowNodeEvent::NotModified, "not_modified"),
            (
                WorkflowNodeEvent::CodeReviewAssigned,
                "code_review_assigned",
            ),
            (WorkflowNodeEvent::Merged, "merged"),
            (WorkflowNodeEvent::PrReadyForReview, "pr_ready_for_review"),
            (WorkflowNodeEvent::PrConflict, "pr_conflict"),
            (WorkflowNodeEvent::PrActionFailed, "pr_action_failed"),
        ];
        assert_eq!(WorkflowNodeEvent::ALL.len(), expected.len());
        for (variant, wire) in expected {
            assert_eq!(variant.as_str(), wire);
            assert_eq!(WorkflowNodeEvent::parse(wire).unwrap(), variant);
            let encoded = serde_json::to_string(&variant).unwrap();
            assert_eq!(encoded, format!("\"{wire}\""));
            let decoded: WorkflowNodeEvent = serde_json::from_str(&encoded).unwrap();
            assert_eq!(decoded, variant);
        }
        assert!(WorkflowNodeEvent::parse("manual").is_err());
    }

    #[test]
    fn node_type_allowed_events_match_semantics() {
        assert_eq!(
            WorkflowNodeType::Start.allowed_outgoing_events(),
            &[WorkflowNodeEvent::Completed]
        );
        assert!(WorkflowNodeType::End.allowed_outgoing_events().is_empty());
        assert!(WorkflowNodeType::AiAgent.supports_event(WorkflowNodeEvent::CodeModified));
        assert!(WorkflowNodeType::AiAgent.supports_event(WorkflowNodeEvent::NotModified));
        assert!(!WorkflowNodeType::AiAgent.supports_event(WorkflowNodeEvent::Merged));
        assert!(!WorkflowNodeType::AiAgent.supports_event(WorkflowNodeEvent::PrReadyForReview));
        assert!(
            WorkflowNodeType::CreatePullRequest
                .supports_event(WorkflowNodeEvent::CodeReviewAssigned)
        );
        assert!(WorkflowNodeType::CreatePullRequest.supports_event(WorkflowNodeEvent::Merged));
        assert!(
            WorkflowNodeType::CreatePullRequest.supports_event(WorkflowNodeEvent::PrReadyForReview)
        );
        assert!(WorkflowNodeType::CreatePullRequest.supports_event(WorkflowNodeEvent::PrConflict));
        assert!(
            WorkflowNodeType::CreatePullRequest.supports_event(WorkflowNodeEvent::PrActionFailed)
        );
        assert!(!WorkflowNodeType::Script.supports_event(WorkflowNodeEvent::CodeModified));
        assert!(!WorkflowNodeType::Script.supports_event(WorkflowNodeEvent::PrReadyForReview));
        assert!(WorkflowNodeType::parse("manual_sub_workflow").is_err());
        assert!(WorkflowNodeType::parse("pr_manual").is_err());
    }

    #[test]
    fn infer_step_type_from_config_precedence() {
        assert_eq!(infer_step_type_from_config(None), "script");
        assert_eq!(infer_step_type_from_config(Some("")), "script");
        assert_eq!(infer_step_type_from_config(Some("  ")), "script");
        assert_eq!(infer_step_type_from_config(Some("{bad")), "script");
        assert_eq!(infer_step_type_from_config(Some("{}")), "script");

        assert_eq!(
            infer_step_type_from_config(Some(r#"{"tool":"pull_request_read"}"#)),
            "github_mcp"
        );
        assert_eq!(
            infer_step_type_from_config(Some(r#"{"message_template":"{key}","agent":"claude"}"#)),
            "commit_push"
        );
        assert_eq!(
            infer_step_type_from_config(Some(
                r#"{"agent":"claude","permission_mode":"default","interactive":false,"prompt":"hi"}"#
            )),
            "ai_agent"
        );
        assert_eq!(
            infer_step_type_from_config(Some(r#"{"agent":"claude"}"#)),
            "create_pull_request"
        );
        assert_eq!(
            infer_step_type_from_config(Some(r#"{"package_manager":"pnpm","script":"test"}"#)),
            "js_script"
        );
        assert_eq!(
            infer_step_type_from_config(Some(r#"{"package_manager":"npm"}"#)),
            "js_install"
        );

        // Precedence: github_mcp beats ai_agent when both shapes match.
        assert_eq!(
            infer_step_type_from_config(Some(
                r#"{"tool":"actions_get","agent":"claude","permission_mode":"default","interactive":false,"prompt":"hi"}"#
            )),
            "github_mcp"
        );
    }

    #[test]
    fn workflow_graph_serde_defaults_apply() {
        let node_input: WorkflowNodeInput =
            serde_json::from_str(r#"{"node_key":"n1","label":null}"#).unwrap();
        assert_eq!(node_input.node_type, "script");
        assert_eq!(node_input.command, "");
        assert_eq!(node_input.loop_group_key, None);

        let graph_input: WorkflowGraphInput = serde_json::from_str("{}").unwrap();
        assert!(graph_input.nodes.is_empty());
        assert!(graph_input.edges.is_empty());
        assert!(graph_input.loop_groups.is_empty());

        let js_script: JsScriptStepConfig =
            serde_json::from_str(r#"{"package_manager":"pnpm","script":"test"}"#).unwrap();
        assert_eq!(js_script.cwd, ".");
        assert_eq!(js_script.args, "");

        let js_install: JsInstallStepConfig =
            serde_json::from_str(r#"{"package_manager":"npm"}"#).unwrap();
        assert_eq!(js_install.cwd, ".");
        assert_eq!(js_install.args, "");

        let makefile: MakefileStepConfig = serde_json::from_str(r#"{"target":"lint"}"#).unwrap();
        assert_eq!(makefile.makefile_path, "Makefile");
        assert_eq!(makefile.target, "lint");
        assert_eq!(makefile.args, "");

        assert_eq!(
            infer_step_type_from_config(Some(r#"{"makefile_path":"Makefile","target":"test"}"#)),
            "makefile"
        );
    }
}
