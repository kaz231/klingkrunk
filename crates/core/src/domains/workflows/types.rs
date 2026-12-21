use serde::{Deserialize, Serialize};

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
pub const STEP_TYPE_PR_MANUAL: &str = "pr_manual";
pub const STEP_TYPE_PR_CONFLICT: &str = "pr_conflict";
pub const STEP_TYPE_PR_MERGED: &str = "pr_merged";
pub const STEP_TYPE_PR_ACTION_FAILURE: &str = "pr_action_failure";
pub const STEP_TYPE_MANUAL_SUB_WORKFLOW: &str = "manual_sub_workflow";
pub const STEP_TYPE_FAILURE_SUB_WORKFLOW: &str = "failure_sub_workflow";
pub const DEFAULT_SCRIPT_RETRY_LIMIT: u32 = 3;
pub const STEP_TYPE_CONFLICT_SUB_WORKFLOW: &str = "conflict_sub_workflow";
pub const STEP_TYPE_MERGED_SUB_WORKFLOW: &str = "merged_sub_workflow";
pub const STEP_TYPE_ACTION_FAILURE_SUB_WORKFLOW: &str = "action_failure_sub_workflow";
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
pub struct PrManualStepConfig {
    pub parent_step_key: String,
    pub manual_run_id: i64,
    #[serde(default)]
    pub sub_workflow_id: String,
    #[serde(default)]
    pub sub_workflow_name: String,
    pub prompt: String,
    #[serde(default)]
    pub triggered_at: Option<String>,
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

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ActionFailureSubWorkflowConfig {
    #[serde(default)]
    pub watched_workflows: Vec<String>,
    #[serde(default)]
    pub auto_retry: bool,
    #[serde(default)]
    pub steps: Vec<WorkflowStepInput>,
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
pub struct ManualSubWorkflowConfig {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub steps: Vec<WorkflowStepInput>,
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

fn default_step_type() -> String {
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
    #[serde(default)]
    pub review_sub_workflow: Vec<WorkflowStepInput>,
    #[serde(default)]
    pub manual_sub_workflows: Vec<ManualSubWorkflowConfig>,
    #[serde(default)]
    pub conflict_sub_workflow: Vec<WorkflowStepInput>,
    #[serde(default)]
    pub merged_sub_workflow: Vec<WorkflowStepInput>,
    #[serde(default)]
    pub action_failure_sub_workflow: Option<ActionFailureSubWorkflowConfig>,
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowStepInput {
    #[serde(default = "default_step_type")]
    pub step_type: String,
    pub label: Option<String>,
    #[serde(default)]
    pub command: String,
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
    #[serde(default)]
    pub failure_sub_workflow: Vec<WorkflowStepInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowStep {
    pub id: i64,
    pub workflow_id: i64,
    pub step_order: i32,
    pub step_type: String,
    pub label: Option<String>,
    pub command: String,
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
    pub failure_sub_workflow: Vec<WorkflowStepInput>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Workflow {
    pub id: i64,
    pub project_id: i64,
    pub name: String,
    pub is_default: bool,
    pub branch_template: String,
    pub base_branch: Option<String>,
    pub steps: Vec<WorkflowStep>,
    pub updated_at: String,
    pub created_at: String,
}

/// Infers a workflow step type from a serialized step configuration JSON payload.
pub fn infer_step_type_from_config(config_json: Option<&str>) -> String {
    let Some(raw) = config_json.map(str::trim).filter(|s| !s.is_empty()) else {
        return STEP_TYPE_SCRIPT.to_string();
    };
    if serde_json::from_str::<PrReviewStepConfig>(raw).is_ok() {
        return STEP_TYPE_PR_REVIEW.to_string();
    }
    if serde_json::from_str::<PrManualStepConfig>(raw).is_ok() {
        return STEP_TYPE_PR_MANUAL.to_string();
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
            infer_step_type_from_config(Some(r#"{"message_template":"{key}","agent":"local"}"#)),
            "commit_push"
        );
        assert_eq!(
            infer_step_type_from_config(Some(
                r#"{"agent":"claude","permission_mode":"default","interactive":false,"prompt":"hi"}"#
            )),
            "ai_agent"
        );
        assert_eq!(
            infer_step_type_from_config(Some(r#"{"agent":"local"}"#)),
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
    fn workflow_spec_serde_defaults_apply() {
        let step_input: WorkflowStepInput = serde_json::from_str(r#"{"label": null}"#).unwrap();
        assert_eq!(step_input.step_type, "script");
        assert_eq!(step_input.command, "");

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
