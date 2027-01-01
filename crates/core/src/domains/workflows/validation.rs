use super::formatting::{
    format_ai_agent_summary, format_commit_push_summary, format_create_pr_summary,
    format_github_mcp_summary, format_issue_update_summary, format_js_install_summary,
    format_js_script_summary, format_makefile_summary, format_slack_notification_summary,
    format_update_pr_description_summary,
};
use super::types::{
    AiAgentConfig, CommitPushStepConfig, CreatePullRequestStepConfig, DEFAULT_SCRIPT_RETRY_LIMIT,
    EndNodeConfig, GithubMcpStepConfig, IssueUpdateConfig, JsInstallStepConfig, JsScriptStepConfig,
    MakefileStepConfig, SlackNotificationConfig, StartNodeConfig, UpdatePrDescriptionStepConfig,
    VALID_ISSUE_UPDATE_CONDITIONS, WorkflowEdgeInput, WorkflowGraphInput, WorkflowLoopGroupInput,
    WorkflowNodeInput, WorkflowNodeType,
};
use crate::domains::agents::CodingAgentId;
use crate::text::trim_non_empty;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::fmt;
use std::path::Path;

/// Category of a workflow metadata or graph validation failure.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowValidationErrorKind {
    Metadata,
    Node,
    Edge,
    LoopGroup,
    Graph,
}

/// Structured validation error returned when workflow metadata, graph topology, or loop groups fail validation.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkflowValidationError {
    pub kind: WorkflowValidationErrorKind,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub field: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node_key: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_key: Option<String>,
}

impl WorkflowValidationError {
    pub fn new(kind: WorkflowValidationErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
            field: None,
            node_key: None,
            group_key: None,
        }
    }

    pub fn with_field(mut self, field: impl Into<String>) -> Self {
        self.field = Some(field.into());
        self
    }

    pub fn with_node_key(mut self, node_key: impl Into<String>) -> Self {
        self.node_key = Some(node_key.into());
        self
    }

    pub fn with_group_key(mut self, group_key: impl Into<String>) -> Self {
        self.group_key = Some(group_key.into());
        self
    }

    /// Returns a stable machine-readable error code for transport envelopes.
    pub const fn raw_code(&self) -> &'static str {
        match self.kind {
            WorkflowValidationErrorKind::Metadata => "invalid_workflow_metadata",
            WorkflowValidationErrorKind::Node => "invalid_workflow_node",
            WorkflowValidationErrorKind::Edge => "invalid_workflow_edge",
            WorkflowValidationErrorKind::LoopGroup => "invalid_loop_group",
            WorkflowValidationErrorKind::Graph => "invalid_workflow_graph",
        }
    }

    /// Serializes structured validation metadata for IPC/Tauri error `details`.
    pub fn to_details_value(&self) -> serde_json::Value {
        let mut map = serde_json::Map::new();
        map.insert(
            "kind".to_string(),
            serde_json::to_value(self.kind).unwrap_or(serde_json::Value::Null),
        );
        if let Some(ref field) = self.field {
            map.insert(
                "field".to_string(),
                serde_json::Value::String(field.clone()),
            );
        }
        if let Some(ref node_key) = self.node_key {
            map.insert(
                "node_key".to_string(),
                serde_json::Value::String(node_key.clone()),
            );
        }
        if let Some(ref group_key) = self.group_key {
            map.insert(
                "group_key".to_string(),
                serde_json::Value::String(group_key.clone()),
            );
        }
        serde_json::Value::Object(map)
    }
}

impl fmt::Display for WorkflowValidationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for WorkflowValidationError {}

/// Validated retry loop limit for a script step (default: `DEFAULT_SCRIPT_RETRY_LIMIT`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct ScriptRetryLimit(u32);

impl ScriptRetryLimit {
    /// Parses a JSON value into a validated non-negative retry limit.
    pub fn parse(raw: Option<&serde_json::Value>, step_prefix: &str) -> Result<Self, String> {
        let Some(val) = raw else {
            return Ok(Self(DEFAULT_SCRIPT_RETRY_LIMIT));
        };
        if val.is_null() {
            return Ok(Self(DEFAULT_SCRIPT_RETRY_LIMIT));
        }
        if let Some(num) = val.as_number() {
            if let Some(i) = num.as_i64() {
                if i < 0 {
                    return Err(format!(
                        "{step_prefix} retry limit cannot be negative (got {i})"
                    ));
                }
                return u32::try_from(i)
                    .map(Self)
                    .map_err(|_| format!("{step_prefix} retry limit is too large"));
            }
            if let Some(u) = num.as_u64() {
                return u32::try_from(u)
                    .map(Self)
                    .map_err(|_| format!("{step_prefix} retry limit is too large"));
            }
        }
        Err(format!(
            "{step_prefix} retry limit must be a non-negative integer"
        ))
    }

    /// Returns the underlying retry count.
    pub fn value(self) -> u32 {
        self.0
    }
}

/// Validated non-negative iteration limit for a workflow loop group.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct LoopIterationLimit(u32);

impl LoopIterationLimit {
    /// Parses a signed integer into a non-negative loop iteration limit.
    pub fn parse(raw: i64, group_key: &str) -> Result<Self, String> {
        if raw < 0 {
            return Err(format!(
                "Loop group '{group_key}' iteration limit cannot be negative (got {raw})"
            ));
        }
        u32::try_from(raw)
            .map(Self)
            .map_err(|_| format!("Loop group '{group_key}' iteration limit is too large"))
    }

    /// Returns the underlying iteration limit.
    pub fn value(self) -> u32 {
        self.0
    }
}

/// Parses and validates a script step's retry loop limit, defaulting to `DEFAULT_SCRIPT_RETRY_LIMIT` (3).
/// Rejects negative or non-integer values with a clear validation error.
pub fn parse_script_retry_limit(
    raw: Option<&serde_json::Value>,
    step_prefix: &str,
) -> Result<u32, String> {
    ScriptRetryLimit::parse(raw, step_prefix).map(ScriptRetryLimit::value)
}

/// Validates and normalizes an issue-update step/sidekick configuration.
pub fn validate_issue_update_config(
    cfg: &IssueUpdateConfig,
    step_prefix: &str,
) -> Result<IssueUpdateConfig, String> {
    let status = cfg.status.trim();
    if status.is_empty() {
        return Err(format!(
            "{step_prefix} issue update target status cannot be empty"
        ));
    }
    let condition = cfg.status_condition.trim().to_ascii_lowercase();
    if !VALID_ISSUE_UPDATE_CONDITIONS.contains(&condition.as_str()) {
        return Err(format!(
            "{step_prefix} issue update status condition must be empty, 'completed', or 'failed' (got '{}')",
            cfg.status_condition.trim()
        ));
    }
    Ok(IssueUpdateConfig {
        status: status.to_string(),
        assign_to_me: cfg.assign_to_me,
        skip_if_failed: cfg.skip_if_failed,
        status_condition: condition,
    })
}

/// Validates and normalizes a relative Makefile path inside the project root.
pub fn normalize_relative_makefile_path(
    raw_path: &str,
    label: &str,
    idx: usize,
) -> Result<String, String> {
    let mut normalized = raw_path.trim().replace('\\', "/");
    while let Some(stripped) = normalized.strip_prefix("./") {
        normalized = stripped.to_string();
    }
    if normalized.is_empty() || normalized == "." || normalized.ends_with('/') {
        return Err(format!("{label} {} Makefile path cannot be empty", idx + 1));
    }
    let has_windows_drive = normalized.as_bytes().get(1) == Some(&b':')
        && normalized.as_bytes()[0].is_ascii_alphabetic();
    if has_windows_drive
        || Path::new(&normalized).is_absolute()
        || normalized
            .split('/')
            .any(|seg| seg.is_empty() || seg == "." || seg == "..")
    {
        return Err(format!(
            "{label} {} Makefile path must be a relative path inside the project",
            idx + 1
        ));
    }
    Ok(normalized)
}

/// Validates and normalizes a relative working directory inside the project root.
pub fn normalize_relative_cwd(raw_cwd: &str, label: &str, idx: usize) -> Result<String, String> {
    let normalized = raw_cwd.trim().replace('\\', "/");
    let trimmed = normalized.trim_end_matches('/');
    let cwd = if trimmed.is_empty() {
        if normalized.is_empty() {
            ".".to_string()
        } else {
            normalized
        }
    } else {
        trimmed.to_string()
    };
    if cwd.split('/').any(|seg| seg == "..") || Path::new(&cwd).is_absolute() {
        return Err(format!(
            "{label} {} cwd must be a relative path inside the project",
            idx + 1
        ));
    }
    Ok(cwd)
}

/// Validates and normalizes workflow metadata and its directed workflow graph,
/// returning a structured [`WorkflowValidationError`] on failure.
pub fn validate_workflow_inputs_structured(
    name: &str,
    branch_template: &str,
    graph: &WorkflowGraphInput,
) -> Result<(String, String, WorkflowGraphInput), WorkflowValidationError> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err(WorkflowValidationError::new(
            WorkflowValidationErrorKind::Metadata,
            "Workflow name cannot be empty",
        )
        .with_field("name"));
    }
    let trimmed_template = branch_template.trim();
    if trimmed_template.is_empty() {
        return Err(WorkflowValidationError::new(
            WorkflowValidationErrorKind::Metadata,
            "Branch naming template cannot be empty",
        )
        .with_field("branch_template"));
    }
    let normalized_graph = validate_workflow_graph_structured(graph)?;
    Ok((
        trimmed_name.to_string(),
        trimmed_template.to_string(),
        normalized_graph,
    ))
}

/// Validates and normalizes workflow metadata and its directed workflow graph.
pub fn validate_workflow_inputs(
    name: &str,
    branch_template: &str,
    graph: &WorkflowGraphInput,
) -> Result<(String, String, WorkflowGraphInput), String> {
    validate_workflow_inputs_structured(name, branch_template, graph).map_err(|err| err.message)
}

struct NodeBase {
    node_key: String,
    label: Option<String>,
    loop_group_key: Option<String>,
    slack_notification: Option<SlackNotificationConfig>,
    issue_update: Option<IssueUpdateConfig>,
}

fn normalized_node(
    node_type: WorkflowNodeType,
    base: NodeBase,
    command: String,
) -> WorkflowNodeInput {
    WorkflowNodeInput {
        node_key: base.node_key,
        node_type: node_type.as_str().to_string(),
        label: base.label,
        command,
        loop_group_key: base.loop_group_key,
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
        slack_notification: base.slack_notification,
        issue_update: base.issue_update,
        retry_limit: None,
    }
}

fn reject_retry_limit_on_non_script(
    node: &WorkflowNodeInput,
    node_prefix: &str,
    node_type: &str,
) -> Result<(), String> {
    if node.retry_limit.as_ref().is_some_and(|v| !v.is_null()) {
        return Err(format!(
            "{node_prefix} ({node_type}) does not support retry limits"
        ));
    }
    Ok(())
}

fn validate_slack_attachment(
    notif: Option<&SlackNotificationConfig>,
    node_num: usize,
) -> Result<Option<SlackNotificationConfig>, String> {
    let Some(notif) = notif else {
        return Ok(None);
    };
    let channel_id = notif.channel_id.trim();
    if channel_id.is_empty() {
        return Err(format!(
            "Node {node_num} Slack notification channel ID cannot be empty"
        ));
    }
    let message_template = notif.message_template.trim();
    if message_template.is_empty() {
        return Err(format!(
            "Node {node_num} Slack notification message cannot be empty"
        ));
    }
    Ok(Some(SlackNotificationConfig {
        channel_id: channel_id.to_string(),
        message_template: message_template.to_string(),
    }))
}

fn validate_start_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
) -> Result<WorkflowNodeInput, String> {
    if base.loop_group_key.is_some() {
        return Err(format!(
            "Start node '{}' cannot belong to a loop group",
            base.node_key
        ));
    }
    if base.slack_notification.is_some() || base.issue_update.is_some() {
        return Err(format!(
            "Start node '{}' cannot have sidekick notifications or issue updates",
            base.node_key
        ));
    }
    reject_retry_limit_on_non_script(
        node,
        &format!("Start node '{}'", base.node_key),
        WorkflowNodeType::Start.as_str(),
    )?;
    let mut out = normalized_node(WorkflowNodeType::Start, base, String::new());
    out.start_config = Some(StartNodeConfig {});
    Ok(out)
}

fn validate_end_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
) -> Result<WorkflowNodeInput, String> {
    if base.loop_group_key.is_some() {
        return Err(format!(
            "End node '{}' cannot belong to a loop group",
            base.node_key
        ));
    }
    if base.slack_notification.is_some() || base.issue_update.is_some() {
        return Err(format!(
            "End node '{}' cannot have sidekick notifications or issue updates",
            base.node_key
        ));
    }
    reject_retry_limit_on_non_script(
        node,
        &format!("End node '{}'", base.node_key),
        WorkflowNodeType::End.as_str(),
    )?;
    let mut out = normalized_node(WorkflowNodeType::End, base, String::new());
    out.end_config = Some(EndNodeConfig {});
    Ok(out)
}

fn validate_script_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    let cmd = node.command.trim();
    if cmd.is_empty() {
        return Err(format!("Script node {} command cannot be empty", idx + 1));
    }
    let retry_limit = ScriptRetryLimit::parse(
        node.retry_limit.as_ref(),
        &format!("Script node {}", idx + 1),
    )?
    .value();
    let mut out = normalized_node(WorkflowNodeType::Script, base, cmd.to_string());
    out.retry_limit = Some(serde_json::Value::Number(retry_limit.into()));
    Ok(out)
}

fn validate_supported_agent(agent: &str, node_desc: &str) -> Result<String, String> {
    let parsed = CodingAgentId::parse(agent).ok_or_else(|| {
        format!(
            "{node_desc} uses unsupported agent '{}'. Select a supported coding agent (claude, antigravity, codex).",
            agent.trim()
        )
    })?;
    Ok(parsed.as_str().to_string())
}

fn validate_ai_agent_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    reject_retry_limit_on_non_script(
        node,
        &format!("AI Agent node {}", idx + 1),
        WorkflowNodeType::AiAgent.as_str(),
    )?;
    let cfg = node
        .config
        .as_ref()
        .ok_or_else(|| format!("AI Agent node {} configuration is missing", idx + 1))?;
    let raw_agent = cfg.agent.trim();
    if raw_agent.is_empty() {
        return Err(format!("AI Agent node {} must select an agent", idx + 1));
    }
    let agent = validate_supported_agent(raw_agent, &format!("AI Agent node {}", idx + 1))?;
    if cfg.prompt.trim().is_empty() {
        return Err(format!("AI Agent node {} prompt cannot be empty", idx + 1));
    }
    let normalized_cfg = AiAgentConfig {
        agent,
        model: trim_non_empty(cfg.model.as_deref()),
        effort: trim_non_empty(cfg.effort.as_deref()),
        permission_mode: if cfg.permission_mode.trim().is_empty() {
            "default".to_string()
        } else {
            cfg.permission_mode.trim().to_string()
        },
        sandbox: cfg.sandbox,
        interactive: cfg.interactive,
        prompt: cfg.prompt.trim().to_string(),
    };
    let summary = format_ai_agent_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::AiAgent, base, summary);
    out.config = Some(normalized_cfg);
    Ok(out)
}

fn validate_github_mcp_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    reject_retry_limit_on_non_script(
        node,
        &format!("GitHub MCP node {}", idx + 1),
        WorkflowNodeType::GithubMcp.as_str(),
    )?;
    let cfg = node
        .github_config
        .as_ref()
        .ok_or_else(|| format!("GitHub MCP node {} configuration is missing", idx + 1))?;
    let tool = cfg.tool.trim();
    if !crate::domains::connectors::github::is_allowed_tool(tool) {
        return Err(format!(
            "GitHub MCP node {} tool '{tool}' is not in the allowed tool list",
            idx + 1
        ));
    }
    if let Some(ref extra) = cfg.extra_args_json {
        let trimmed = extra.trim();
        if !trimmed.is_empty() {
            let parsed: serde_json::Value = serde_json::from_str(trimmed)
                .map_err(|e| format!("GitHub MCP node {} extra JSON args invalid: {e}", idx + 1))?;
            if !parsed.is_object() {
                return Err(format!(
                    "GitHub MCP node {} extra JSON args must be a JSON object",
                    idx + 1
                ));
            }
        }
    }
    let normalized_cfg = GithubMcpStepConfig {
        tool: tool.to_string(),
        owner: trim_non_empty(cfg.owner.as_deref()),
        repo: trim_non_empty(cfg.repo.as_deref()),
        title: trim_non_empty(cfg.title.as_deref()),
        body: trim_non_empty(cfg.body.as_deref()),
        head: trim_non_empty(cfg.head.as_deref()),
        base: trim_non_empty(cfg.base.as_deref()),
        draft: cfg.draft,
        pull_number: cfg.pull_number,
        issue_number: cfg.issue_number,
        event: trim_non_empty(cfg.event.as_deref()),
        workflow_id: trim_non_empty(cfg.workflow_id.as_deref()),
        ref_name: trim_non_empty(cfg.ref_name.as_deref()),
        run_id: cfg.run_id,
        job_id: cfg.job_id,
        extra_args_json: trim_non_empty(cfg.extra_args_json.as_deref()),
    };
    let summary = format_github_mcp_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::GithubMcp, base, summary);
    out.github_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_commit_push_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    reject_retry_limit_on_non_script(
        node,
        &format!("Commit & Push node {}", idx + 1),
        WorkflowNodeType::CommitPush.as_str(),
    )?;
    let cfg = node
        .commit_push_config
        .as_ref()
        .ok_or_else(|| format!("Commit & Push node {} configuration is missing", idx + 1))?;
    let message_template = cfg.message_template.trim();
    if message_template.is_empty() {
        return Err(format!(
            "Commit & Push node {} commit message format cannot be empty",
            idx + 1
        ));
    }
    let raw_agent = cfg.agent.trim();
    if message_template.contains("{ai_summary}") && raw_agent.is_empty() {
        return Err(format!(
            "Commit & Push node {} must select an AI agent when using {{ai_summary}}",
            idx + 1
        ));
    }
    let agent = if raw_agent.is_empty() {
        String::new()
    } else {
        validate_supported_agent(raw_agent, &format!("Commit & Push node {}", idx + 1))?
    };
    let normalized_cfg = CommitPushStepConfig {
        message_template: message_template.to_string(),
        summary_prompt: trim_non_empty(cfg.summary_prompt.as_deref()),
        agent,
        model: trim_non_empty(cfg.model.as_deref()),
        effort: trim_non_empty(cfg.effort.as_deref()),
    };
    let summary = format_commit_push_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::CommitPush, base, summary);
    out.commit_push_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_create_pr_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    reject_retry_limit_on_non_script(
        node,
        &format!("Create Pull Request node {}", idx + 1),
        WorkflowNodeType::CreatePullRequest.as_str(),
    )?;
    let cfg = node.create_pr_config.as_ref().ok_or_else(|| {
        format!(
            "Create Pull Request node {} configuration is missing",
            idx + 1
        )
    })?;
    let raw_agent = cfg.agent.trim();
    if raw_agent.is_empty() {
        return Err(format!(
            "Create Pull Request node {} must select a coding agent",
            idx + 1
        ));
    }
    let agent =
        validate_supported_agent(raw_agent, &format!("Create Pull Request node {}", idx + 1))?;
    let template_path = trim_non_empty(cfg.template_path.as_deref());
    let custom_template = cfg.custom_template.trim().to_string();
    if template_path.is_none() && custom_template.is_empty() {
        return Err(format!(
            "Create Pull Request node {} custom template cannot be empty",
            idx + 1
        ));
    }
    let normalized_cfg = CreatePullRequestStepConfig {
        template_path,
        custom_template,
        prompt: cfg.prompt.trim().to_string(),
        agent,
        model: trim_non_empty(cfg.model.as_deref()),
        effort: trim_non_empty(cfg.effort.as_deref()),
        base_branch: trim_non_empty(cfg.base_branch.as_deref()),
        draft: cfg.draft,
    };
    let summary = format_create_pr_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::CreatePullRequest, base, summary);
    out.create_pr_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_js_script_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    let cfg = node
        .js_script_config
        .as_ref()
        .ok_or_else(|| format!("JS script node {} configuration is missing", idx + 1))?;
    let pm = cfg.package_manager.trim();
    if pm != "npm" && pm != "pnpm" {
        return Err(format!(
            "JS script node {} package manager must be npm or pnpm",
            idx + 1
        ));
    }
    let script = cfg.script.trim();
    if script.is_empty() {
        return Err(format!("JS script node {} must select a script", idx + 1));
    }
    let cwd = normalize_relative_cwd(&cfg.cwd, "JS script node", idx)?;
    let retry_limit = ScriptRetryLimit::parse(
        node.retry_limit.as_ref(),
        &format!("JS script node {}", idx + 1),
    )?
    .value();
    let normalized_cfg = JsScriptStepConfig {
        package_manager: pm.to_string(),
        script: script.to_string(),
        cwd,
        args: cfg.args.trim().to_string(),
    };
    let summary = format_js_script_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::JsScript, base, summary);
    out.js_script_config = Some(normalized_cfg);
    out.retry_limit = Some(serde_json::Value::Number(retry_limit.into()));
    Ok(out)
}

fn validate_js_install_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    reject_retry_limit_on_non_script(
        node,
        &format!("JS install node {}", idx + 1),
        WorkflowNodeType::JsInstall.as_str(),
    )?;
    let cfg = node
        .js_install_config
        .as_ref()
        .ok_or_else(|| format!("JS install node {} configuration is missing", idx + 1))?;
    let pm = cfg.package_manager.trim();
    if pm != "npm" && pm != "pnpm" {
        return Err(format!(
            "JS install node {} package manager must be npm or pnpm",
            idx + 1
        ));
    }
    let cwd = normalize_relative_cwd(&cfg.cwd, "JS install node", idx)?;
    let normalized_cfg = JsInstallStepConfig {
        package_manager: pm.to_string(),
        cwd,
        args: cfg.args.trim().to_string(),
    };
    let summary = format_js_install_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::JsInstall, base, summary);
    out.js_install_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_makefile_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    let cfg = node
        .makefile_config
        .as_ref()
        .ok_or_else(|| format!("Makefile node {} configuration is missing", idx + 1))?;
    let makefile_path = normalize_relative_makefile_path(&cfg.makefile_path, "Makefile node", idx)?;
    let target = cfg.target.trim();
    if target.is_empty() {
        return Err(format!("Makefile node {} must select a target", idx + 1));
    }
    let retry_limit = ScriptRetryLimit::parse(
        node.retry_limit.as_ref(),
        &format!("Makefile node {}", idx + 1),
    )?
    .value();
    let normalized_cfg = MakefileStepConfig {
        makefile_path,
        target: target.to_string(),
        args: cfg.args.trim().to_string(),
    };
    let summary = format_makefile_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::Makefile, base, summary);
    out.makefile_config = Some(normalized_cfg);
    out.retry_limit = Some(serde_json::Value::Number(retry_limit.into()));
    Ok(out)
}

fn validate_update_pr_description_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    reject_retry_limit_on_non_script(
        node,
        &format!("Update PR Description node {}", idx + 1),
        WorkflowNodeType::UpdatePrDescription.as_str(),
    )?;
    let cfg = node.update_pr_description_config.as_ref().ok_or_else(|| {
        format!(
            "Update PR Description node {} configuration is missing",
            idx + 1
        )
    })?;
    let raw_agent = cfg.agent.trim();
    if raw_agent.is_empty() {
        return Err(format!(
            "Update PR Description node {} must select a coding agent",
            idx + 1
        ));
    }
    let agent = validate_supported_agent(
        raw_agent,
        &format!("Update PR Description node {}", idx + 1),
    )?;
    let normalized_cfg = UpdatePrDescriptionStepConfig {
        prompt: cfg.prompt.trim().to_string(),
        agent,
        model: trim_non_empty(cfg.model.as_deref()),
        effort: trim_non_empty(cfg.effort.as_deref()),
        base_branch: trim_non_empty(cfg.base_branch.as_deref()),
    };
    let summary = format_update_pr_description_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::UpdatePrDescription, base, summary);
    out.update_pr_description_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_issue_update_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    reject_retry_limit_on_non_script(
        node,
        &format!("Issue Update node {}", idx + 1),
        WorkflowNodeType::IssueUpdate.as_str(),
    )?;
    let cfg = node
        .issue_update
        .as_ref()
        .ok_or_else(|| format!("Issue Update node {} configuration is missing", idx + 1))?;
    let normalized_cfg =
        validate_issue_update_config(cfg, &format!("Issue Update node {}", idx + 1))?;
    let summary = format_issue_update_summary(&normalized_cfg);
    let mut out = normalized_node(WorkflowNodeType::IssueUpdate, base, summary);
    out.issue_update = Some(normalized_cfg);
    Ok(out)
}

fn validate_slack_notification_node(
    node: &WorkflowNodeInput,
    base: NodeBase,
    idx: usize,
) -> Result<WorkflowNodeInput, String> {
    reject_retry_limit_on_non_script(
        node,
        &format!("Slack Notification node {}", idx + 1),
        WorkflowNodeType::SlackNotification.as_str(),
    )?;
    let notif = node.slack_notification.as_ref().ok_or_else(|| {
        format!(
            "Slack Notification node {} configuration is missing",
            idx + 1
        )
    })?;
    let channel_id = notif.channel_id.trim();
    if channel_id.is_empty() {
        return Err(format!(
            "Slack Notification node {} channel ID cannot be empty",
            idx + 1
        ));
    }
    let message_template = notif.message_template.trim();
    if message_template.is_empty() {
        return Err(format!(
            "Slack Notification node {} message cannot be empty",
            idx + 1
        ));
    }
    let normalized_notif = SlackNotificationConfig {
        channel_id: channel_id.to_string(),
        message_template: message_template.to_string(),
    };
    let summary = format_slack_notification_summary(&normalized_notif);
    let mut out = normalized_node(WorkflowNodeType::SlackNotification, base, summary);
    out.slack_notification = Some(normalized_notif);
    Ok(out)
}

struct ValidatedNodes {
    nodes: Vec<WorkflowNodeInput>,
    node_types: Vec<WorkflowNodeType>,
    key_to_idx: HashMap<String, usize>,
}

struct ValidatedEdges {
    edges: Vec<WorkflowEdgeInput>,
    adj: Vec<Vec<usize>>,
}

fn validate_and_normalize_nodes(
    raw_nodes: &[WorkflowNodeInput],
) -> Result<ValidatedNodes, WorkflowValidationError> {
    if raw_nodes.is_empty() {
        return Err(WorkflowValidationError::new(
            WorkflowValidationErrorKind::Graph,
            "Workflow graph must contain at least one start and one end node",
        ));
    }

    let mut nodes = Vec::with_capacity(raw_nodes.len());
    let mut node_types = Vec::with_capacity(raw_nodes.len());
    let mut key_to_idx: HashMap<String, usize> = HashMap::with_capacity(raw_nodes.len());
    let mut start_count = 0usize;
    let mut end_count = 0usize;

    for (idx, node) in raw_nodes.iter().enumerate() {
        let node_key = node.node_key.trim();
        if node_key.is_empty() {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Node,
                format!("Workflow node {} key cannot be empty", idx + 1),
            ));
        }
        if key_to_idx.contains_key(node_key) {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Node,
                format!("Duplicate workflow node key '{node_key}'"),
            )
            .with_node_key(node_key));
        }
        let node_type = WorkflowNodeType::parse(&node.node_type).map_err(|msg| {
            WorkflowValidationError::new(WorkflowValidationErrorKind::Node, msg)
                .with_node_key(node_key)
        })?;
        if node_type.is_start() {
            start_count += 1;
        } else if node_type.is_end() {
            end_count += 1;
        }

        let base = NodeBase {
            node_key: node_key.to_string(),
            label: trim_non_empty(node.label.as_deref()),
            loop_group_key: trim_non_empty(node.loop_group_key.as_deref()),
            slack_notification: if node_type != WorkflowNodeType::SlackNotification {
                validate_slack_attachment(node.slack_notification.as_ref(), idx + 1).map_err(
                    |msg| {
                        WorkflowValidationError::new(WorkflowValidationErrorKind::Node, msg)
                            .with_node_key(node_key)
                    },
                )?
            } else {
                None
            },
            issue_update: if node_type != WorkflowNodeType::IssueUpdate {
                node.issue_update
                    .as_ref()
                    .map(|cfg| validate_issue_update_config(cfg, &format!("Node {}", idx + 1)))
                    .transpose()
                    .map_err(|msg| {
                        WorkflowValidationError::new(WorkflowValidationErrorKind::Node, msg)
                            .with_node_key(node_key)
                    })?
            } else {
                None
            },
        };

        let validated_res = match node_type {
            WorkflowNodeType::Start => validate_start_node(node, base),
            WorkflowNodeType::End => validate_end_node(node, base),
            WorkflowNodeType::Script => validate_script_node(node, base, idx),
            WorkflowNodeType::AiAgent => validate_ai_agent_node(node, base, idx),
            WorkflowNodeType::GithubMcp => validate_github_mcp_node(node, base, idx),
            WorkflowNodeType::CommitPush => validate_commit_push_node(node, base, idx),
            WorkflowNodeType::CreatePullRequest => validate_create_pr_node(node, base, idx),
            WorkflowNodeType::JsScript => validate_js_script_node(node, base, idx),
            WorkflowNodeType::JsInstall => validate_js_install_node(node, base, idx),
            WorkflowNodeType::Makefile => validate_makefile_node(node, base, idx),
            WorkflowNodeType::UpdatePrDescription => {
                validate_update_pr_description_node(node, base, idx)
            }
            WorkflowNodeType::IssueUpdate => validate_issue_update_node(node, base, idx),
            WorkflowNodeType::SlackNotification => {
                validate_slack_notification_node(node, base, idx)
            }
        };
        let validated = validated_res.map_err(|msg| {
            WorkflowValidationError::new(WorkflowValidationErrorKind::Node, msg)
                .with_node_key(node_key)
        })?;

        key_to_idx.insert(node_key.to_string(), idx);
        node_types.push(node_type);
        nodes.push(validated);
    }

    if start_count == 0 {
        return Err(WorkflowValidationError::new(
            WorkflowValidationErrorKind::Graph,
            "Workflow graph must contain exactly one start node",
        ));
    }
    if start_count > 1 {
        return Err(WorkflowValidationError::new(
            WorkflowValidationErrorKind::Graph,
            "Workflow graph cannot contain more than one start node",
        ));
    }
    if end_count == 0 {
        return Err(WorkflowValidationError::new(
            WorkflowValidationErrorKind::Graph,
            "Workflow graph must contain at least one end node",
        ));
    }

    Ok(ValidatedNodes {
        nodes,
        node_types,
        key_to_idx,
    })
}

fn validate_and_normalize_loop_groups(
    raw_groups: &[WorkflowLoopGroupInput],
    nodes: &[WorkflowNodeInput],
    node_types: &[WorkflowNodeType],
    key_to_idx: &HashMap<String, usize>,
) -> Result<Vec<WorkflowLoopGroupInput>, WorkflowValidationError> {
    let mut normalized = Vec::with_capacity(raw_groups.len());
    let mut seen_groups: HashSet<String> = HashSet::with_capacity(raw_groups.len());

    for (idx, group) in raw_groups.iter().enumerate() {
        let group_key = group.group_key.trim();
        if group_key.is_empty() {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!("Loop group {} key cannot be empty", idx + 1),
            ));
        }
        if !seen_groups.insert(group_key.to_string()) {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!("Duplicate loop group key '{group_key}'"),
            )
            .with_group_key(group_key));
        }
        let limit = LoopIterationLimit::parse(group.iteration_limit, group_key)
            .map_err(|msg| {
                WorkflowValidationError::new(WorkflowValidationErrorKind::LoopGroup, msg)
                    .with_group_key(group_key)
            })?
            .value();

        let entry_key = group.entry_node_key.trim();
        if entry_key.is_empty() {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!("Loop group '{group_key}' must specify an entry node"),
            )
            .with_group_key(group_key));
        }
        let Some(&entry_idx) = key_to_idx.get(entry_key) else {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!("Loop group '{group_key}' references unknown entry node '{entry_key}'"),
            )
            .with_group_key(group_key)
            .with_node_key(entry_key));
        };
        if node_types[entry_idx].is_start() || node_types[entry_idx].is_end() {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!(
                    "Loop group '{group_key}' entry node '{entry_key}' cannot be a start or end node"
                ),
            )
            .with_group_key(group_key)
            .with_node_key(entry_key));
        }
        if nodes[entry_idx].loop_group_key.as_deref() != Some(group_key) {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!(
                    "Loop group '{group_key}' entry node '{entry_key}' must belong to loop group '{group_key}'"
                ),
            )
            .with_group_key(group_key)
            .with_node_key(entry_key));
        }

        normalized.push(WorkflowLoopGroupInput {
            group_key: group_key.to_string(),
            label: trim_non_empty(group.label.as_deref()),
            iteration_limit: i64::from(limit),
            entry_node_key: entry_key.to_string(),
        });
    }

    for node in nodes {
        if let Some(ref gk) = node.loop_group_key
            && !seen_groups.contains(gk)
        {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!(
                    "Node '{}' references unknown loop group '{gk}'",
                    node.node_key
                ),
            )
            .with_group_key(gk)
            .with_node_key(&node.node_key));
        }
    }

    Ok(normalized)
}

fn validate_and_normalize_edges(
    raw_edges: &[WorkflowEdgeInput],
    nodes: &[WorkflowNodeInput],
    node_types: &[WorkflowNodeType],
    key_to_idx: &HashMap<String, usize>,
) -> Result<ValidatedEdges, WorkflowValidationError> {
    let n = nodes.len();
    let mut adj = vec![Vec::new(); n];
    let mut normalized = Vec::with_capacity(raw_edges.len());
    let mut seen_edges: HashSet<(usize, super::types::WorkflowNodeEvent, usize)> =
        HashSet::with_capacity(raw_edges.len());

    for (idx, edge) in raw_edges.iter().enumerate() {
        let src_key = edge.source_node_key.trim();
        let tgt_key = edge.target_node_key.trim();
        if src_key.is_empty() {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Edge,
                format!("Edge {} source node key cannot be empty", idx + 1),
            ));
        }
        if tgt_key.is_empty() {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Edge,
                format!("Edge {} target node key cannot be empty", idx + 1),
            ));
        }
        let Some(&src_idx) = key_to_idx.get(src_key) else {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Edge,
                format!(
                    "Edge {} references unknown source node '{src_key}'",
                    idx + 1
                ),
            )
            .with_node_key(src_key));
        };
        let Some(&tgt_idx) = key_to_idx.get(tgt_key) else {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Edge,
                format!(
                    "Edge {} references unknown target node '{tgt_key}'",
                    idx + 1
                ),
            )
            .with_node_key(tgt_key));
        };

        let src_type = node_types[src_idx];
        if src_type.is_end() {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Edge,
                format!("End node '{src_key}' cannot have outgoing edges"),
            )
            .with_node_key(src_key));
        }
        if !src_type.supports_event(edge.event) {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Edge,
                format!(
                    "Node '{src_key}' (type '{}') does not support outgoing event '{}'",
                    src_type.as_str(),
                    edge.event.as_str()
                ),
            )
            .with_node_key(src_key));
        }
        if !seen_edges.insert((src_idx, edge.event, tgt_idx)) {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Edge,
                format!(
                    "Duplicate edge from '{src_key}' on event '{}' to '{tgt_key}'",
                    edge.event.as_str()
                ),
            )
            .with_node_key(src_key));
        }

        adj[src_idx].push(tgt_idx);
        normalized.push(WorkflowEdgeInput {
            source_node_key: src_key.to_string(),
            event: edge.event,
            target_node_key: tgt_key.to_string(),
        });
    }

    Ok(ValidatedEdges {
        edges: normalized,
        adj,
    })
}

fn bfs_reachable(seeds: &[usize], adjacency: &[Vec<usize>]) -> Vec<bool> {
    let mut visited = vec![false; adjacency.len()];
    let mut queue = VecDeque::new();
    for &seed in seeds {
        if !visited[seed] {
            visited[seed] = true;
            queue.push_back(seed);
        }
    }
    while let Some(u) = queue.pop_front() {
        for &v in &adjacency[u] {
            if !visited[v] {
                visited[v] = true;
                queue.push_back(v);
            }
        }
    }
    visited
}

fn validate_connectivity(
    nodes: &[WorkflowNodeInput],
    node_types: &[WorkflowNodeType],
    adj: &[Vec<usize>],
) -> Result<(), WorkflowValidationError> {
    let start_idx = node_types
        .iter()
        .position(|t| t.is_start())
        .ok_or_else(|| {
            WorkflowValidationError::new(
                WorkflowValidationErrorKind::Graph,
                "Workflow graph must contain exactly one start node",
            )
        })?;

    let from_start = bfs_reachable(&[start_idx], adj);
    for (idx, reached) in from_start.iter().enumerate() {
        if !reached {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::Graph,
                format!(
                    "Node '{}' is disconnected (unreachable from start node)",
                    nodes[idx].node_key
                ),
            )
            .with_node_key(&nodes[idx].node_key));
        }
    }

    Ok(())
}

fn has_directed_cycle(subset: &HashSet<usize>, adj: &[Vec<usize>]) -> bool {
    let mut state: HashMap<usize, u8> = HashMap::with_capacity(subset.len());

    fn dfs(
        u: usize,
        subset: &HashSet<usize>,
        adj: &[Vec<usize>],
        state: &mut HashMap<usize, u8>,
    ) -> bool {
        state.insert(u, 1);
        for &v in &adj[u] {
            if !subset.contains(&v) {
                continue;
            }
            match state.get(&v).copied().unwrap_or(0) {
                1 => return true,
                0 if dfs(v, subset, adj, state) => return true,
                _ => {}
            }
        }
        state.insert(u, 2);
        false
    }

    for &node in subset {
        if state.get(&node).copied().unwrap_or(0) == 0 && dfs(node, subset, adj, &mut state) {
            return true;
        }
    }
    false
}

fn build_reverse_adjacency(adj: &[Vec<usize>]) -> Vec<Vec<usize>> {
    let mut reverse = vec![Vec::new(); adj.len()];
    for (u, targets) in adj.iter().enumerate() {
        for &v in targets {
            reverse[v].push(u);
        }
    }
    reverse
}

fn is_adjacent_to_member_set(
    candidate_idx: usize,
    member_indices: &HashSet<usize>,
    adj: &[Vec<usize>],
    reverse_adj: &[Vec<usize>],
) -> bool {
    adj[candidate_idx]
        .iter()
        .any(|v| member_indices.contains(v))
        || reverse_adj[candidate_idx]
            .iter()
            .any(|u| member_indices.contains(u))
}

fn has_directed_path_to_end_outside_group(
    start_idx: usize,
    blocked_indices: &HashSet<usize>,
    end_indices: &HashSet<usize>,
    adj: &[Vec<usize>],
) -> bool {
    if blocked_indices.contains(&start_idx) {
        return false;
    }
    if end_indices.contains(&start_idx) {
        return true;
    }
    let mut visited = HashSet::new();
    let mut queue = VecDeque::new();
    visited.insert(start_idx);
    queue.push_back(start_idx);
    while let Some(u) = queue.pop_front() {
        for &v in &adj[u] {
            if blocked_indices.contains(&v) {
                continue;
            }
            if end_indices.contains(&v) {
                return true;
            }
            if visited.insert(v) {
                queue.push_back(v);
            }
        }
    }
    false
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum IneligibleLoopMemberReason {
    NotAdjacent,
    EndPath,
}

fn find_first_ineligible_loop_member(
    entry_idx: usize,
    member_set: &HashSet<usize>,
    end_indices: &HashSet<usize>,
    adj: &[Vec<usize>],
    reverse_adj: &[Vec<usize>],
) -> Option<(usize, IneligibleLoopMemberReason)> {
    let mut eligible = HashSet::with_capacity(member_set.len());
    eligible.insert(entry_idx);

    let mut ordered_members: Vec<usize> = member_set.iter().copied().collect();
    ordered_members.sort_unstable();

    let mut changed = true;
    while changed {
        changed = false;
        for &member_idx in &ordered_members {
            if eligible.contains(&member_idx) {
                continue;
            }
            if is_adjacent_to_member_set(member_idx, &eligible, adj, reverse_adj)
                && !has_directed_path_to_end_outside_group(member_idx, &eligible, end_indices, adj)
            {
                eligible.insert(member_idx);
                changed = true;
            }
        }
    }

    for member_idx in ordered_members {
        if !eligible.contains(&member_idx) {
            let reason = if has_directed_path_to_end_outside_group(
                member_idx,
                &eligible,
                end_indices,
                adj,
            ) {
                IneligibleLoopMemberReason::EndPath
            } else {
                IneligibleLoopMemberReason::NotAdjacent
            };
            return Some((member_idx, reason));
        }
    }
    None
}

fn validate_loop_group_structure(
    loop_groups: &[WorkflowLoopGroupInput],
    nodes: &[WorkflowNodeInput],
    node_types: &[WorkflowNodeType],
    key_to_idx: &HashMap<String, usize>,
    adj: &[Vec<usize>],
) -> Result<(), WorkflowValidationError> {
    let reverse_adj = build_reverse_adjacency(adj);
    let end_indices: HashSet<usize> = node_types
        .iter()
        .enumerate()
        .filter_map(|(idx, nt)| nt.is_end().then_some(idx))
        .collect();
    for group in loop_groups {
        let group_key = group.group_key.as_str();
        let entry_idx = key_to_idx[group.entry_node_key.as_str()];
        let member_set: HashSet<usize> = nodes
            .iter()
            .enumerate()
            .filter_map(|(idx, n)| (n.loop_group_key.as_deref() == Some(group_key)).then_some(idx))
            .collect();

        // Any edge from outside the loop group entering the group must target entry_node_key.
        for (u, targets) in adj.iter().enumerate() {
            if member_set.contains(&u) {
                continue;
            }
            for &v in targets {
                if member_set.contains(&v) && v != entry_idx {
                    return Err(WorkflowValidationError::new(
                        WorkflowValidationErrorKind::LoopGroup,
                        format!(
                            "Edge from '{}' enters loop group '{group_key}' at non-entry node '{}'",
                            nodes[u].node_key, nodes[v].node_key
                        ),
                    )
                    .with_group_key(group_key)
                    .with_node_key(&nodes[v].node_key));
                }
            }
        }

        // Loop group must have at least one loop-back edge to entry_node_key and one exit edge.
        let mut has_loop_back = false;
        let mut has_exit = false;
        for &u in &member_set {
            for &v in &adj[u] {
                if v == entry_idx {
                    has_loop_back = true;
                }
                if !member_set.contains(&v) {
                    has_exit = true;
                }
            }
        }
        if !has_loop_back {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!(
                    "Loop group '{group_key}' must have at least one loop-back edge targeting entry node '{}'",
                    group.entry_node_key
                ),
            )
            .with_group_key(group_key)
            .with_node_key(&group.entry_node_key));
        }
        if !has_exit {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!(
                    "Loop group '{group_key}' must have at least one exit edge leaving the loop group"
                ),
            )
            .with_group_key(group_key));
        }

        if let Some((member_idx, reason)) = find_first_ineligible_loop_member(
            entry_idx,
            &member_set,
            &end_indices,
            adj,
            &reverse_adj,
        ) {
            let detail = match reason {
                IneligibleLoopMemberReason::EndPath => {
                    "has a directed path to an end node outside the loop group"
                }
                IneligibleLoopMemberReason::NotAdjacent => {
                    "is not adjacent to an eligible member of the loop group"
                }
            };
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!(
                    "Node '{}' inside loop group '{group_key}' {detail}",
                    nodes[member_idx].node_key
                ),
            )
            .with_group_key(group_key)
            .with_node_key(&nodes[member_idx].node_key));
        }

        // Every node in the loop group must be reachable from entry_node_key within the group.
        let mut visited_in_group = HashSet::with_capacity(member_set.len());
        let mut queue = VecDeque::new();
        visited_in_group.insert(entry_idx);
        queue.push_back(entry_idx);
        while let Some(u) = queue.pop_front() {
            for &v in &adj[u] {
                if member_set.contains(&v) && visited_in_group.insert(v) {
                    queue.push_back(v);
                }
            }
        }
        for &member_idx in &member_set {
            if !visited_in_group.contains(&member_idx) {
                return Err(WorkflowValidationError::new(
                    WorkflowValidationErrorKind::LoopGroup,
                    format!(
                        "Node '{}' inside loop group '{group_key}' is unreachable from entry node '{}'",
                        nodes[member_idx].node_key, group.entry_node_key
                    ),
                )
                .with_group_key(group_key)
                .with_node_key(&nodes[member_idx].node_key));
            }
        }

        // Removing entry_node_key from the loop group must leave an acyclic body (no sub-cycles).
        let mut body_without_entry = member_set;
        body_without_entry.remove(&entry_idx);
        if has_directed_cycle(&body_without_entry, adj) {
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!(
                    "Loop group '{group_key}' contains a nested cycle that does not pass through entry node '{}'",
                    group.entry_node_key
                ),
            )
            .with_group_key(group_key)
            .with_node_key(&group.entry_node_key));
        }
    }

    Ok(())
}

fn tarjan_sccs(adj: &[Vec<usize>]) -> Vec<Vec<usize>> {
    struct State<'a> {
        adj: &'a [Vec<usize>],
        index: usize,
        indices: Vec<Option<usize>>,
        lowlink: Vec<usize>,
        stack: Vec<usize>,
        on_stack: Vec<bool>,
        sccs: Vec<Vec<usize>>,
    }

    fn strong_connect(v: usize, st: &mut State<'_>) {
        st.indices[v] = Some(st.index);
        st.lowlink[v] = st.index;
        st.index += 1;
        st.stack.push(v);
        st.on_stack[v] = true;

        for &w in &st.adj[v] {
            if st.indices[w].is_none() {
                strong_connect(w, st);
                st.lowlink[v] = st.lowlink[v].min(st.lowlink[w]);
            } else if st.on_stack[w] {
                st.lowlink[v] = st.lowlink[v].min(st.indices[w].unwrap());
            }
        }

        if st.lowlink[v] == st.indices[v].unwrap() {
            let mut component = Vec::new();
            while let Some(w) = st.stack.pop() {
                st.on_stack[w] = false;
                component.push(w);
                if w == v {
                    break;
                }
            }
            st.sccs.push(component);
        }
    }

    let n = adj.len();
    let mut state = State {
        adj,
        index: 0,
        indices: vec![None; n],
        lowlink: vec![0; n],
        stack: Vec::new(),
        on_stack: vec![false; n],
        sccs: Vec::new(),
    };
    for v in 0..n {
        if state.indices[v].is_none() {
            strong_connect(v, &mut state);
        }
    }
    state.sccs
}

fn validate_cycles_and_nesting(
    nodes: &[WorkflowNodeInput],
    adj: &[Vec<usize>],
) -> Result<(), WorkflowValidationError> {
    let sccs = tarjan_sccs(adj);
    for comp in sccs {
        let is_cycle = comp.len() > 1 || (comp.len() == 1 && adj[comp[0]].contains(&comp[0]));
        if !is_cycle {
            continue;
        }

        let mut distinct_groups: HashSet<&str> = HashSet::new();
        for &idx in &comp {
            let Some(ref group_key) = nodes[idx].loop_group_key else {
                return Err(WorkflowValidationError::new(
                    WorkflowValidationErrorKind::Graph,
                    format!(
                        "Arbitrary cycle detected outside loop groups involving node '{}'",
                        nodes[idx].node_key
                    ),
                )
                .with_node_key(&nodes[idx].node_key));
            };
            distinct_groups.insert(group_key.as_str());
        }

        if distinct_groups.len() > 1 {
            let mut names: Vec<&str> = distinct_groups.into_iter().collect();
            names.sort_unstable();
            return Err(WorkflowValidationError::new(
                WorkflowValidationErrorKind::LoopGroup,
                format!(
                    "Nested loop groups are not allowed (cycle spans loop groups: {})",
                    names.join(", ")
                ),
            ));
        }
    }
    Ok(())
}

/// Validates and normalizes an entire workflow graph, including nodes, edges, reachability,
/// loop groups, and cycle constraints, returning a structured [`WorkflowValidationError`].
pub fn validate_workflow_graph_structured(
    graph: &WorkflowGraphInput,
) -> Result<WorkflowGraphInput, WorkflowValidationError> {
    let ValidatedNodes {
        nodes,
        node_types,
        key_to_idx,
    } = validate_and_normalize_nodes(&graph.nodes)?;
    let loop_groups =
        validate_and_normalize_loop_groups(&graph.loop_groups, &nodes, &node_types, &key_to_idx)?;
    let ValidatedEdges { edges, adj } =
        validate_and_normalize_edges(&graph.edges, &nodes, &node_types, &key_to_idx)?;

    validate_connectivity(&nodes, &node_types, &adj)?;
    validate_cycles_and_nesting(&nodes, &adj)?;
    validate_loop_group_structure(&loop_groups, &nodes, &node_types, &key_to_idx, &adj)?;

    Ok(WorkflowGraphInput {
        nodes,
        edges,
        loop_groups,
    })
}

/// Validates and normalizes an entire workflow graph, including nodes, edges, reachability,
/// loop groups, and cycle constraints.
pub fn validate_workflow_graph(graph: &WorkflowGraphInput) -> Result<WorkflowGraphInput, String> {
    validate_workflow_graph_structured(graph).map_err(|err| err.message)
}

#[cfg(test)]
mod tests {
    use super::super::types::*;
    use super::*;

    fn ai_node(key: &str, prompt: &str) -> WorkflowNodeInput {
        WorkflowNodeInput {
            node_key: key.to_string(),
            node_type: STEP_TYPE_AI_AGENT.to_string(),
            label: Some(key.to_string()),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: None,
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: prompt.to_string(),
            }),
            ..WorkflowNodeInput::default()
        }
    }

    fn pr_node(key: &str) -> WorkflowNodeInput {
        WorkflowNodeInput {
            node_key: key.to_string(),
            node_type: STEP_TYPE_CREATE_PULL_REQUEST.to_string(),
            label: Some("Open PR".to_string()),
            create_pr_config: Some(CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "{summary}".to_string(),
                prompt: "Write PR".to_string(),
                agent: "claude".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
            }),
            ..WorkflowNodeInput::default()
        }
    }

    #[test]
    fn validate_workflow_inputs_rejects_empty_metadata_and_unknown_node_type() {
        let minimal = WorkflowGraphInput::minimal();
        assert_eq!(
            validate_workflow_inputs("   ", "feat/{key}", &minimal).unwrap_err(),
            "Workflow name cannot be empty"
        );
        assert_eq!(
            validate_workflow_inputs("CI", " \t ", &minimal).unwrap_err(),
            "Branch naming template cannot be empty"
        );

        let bad_type = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput {
                    node_key: "bad".to_string(),
                    node_type: "docker".to_string(),
                    ..WorkflowNodeInput::default()
                },
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "bad"),
                WorkflowEdgeInput::new("bad", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };
        assert_eq!(
            validate_workflow_inputs("CI", "feat/{key}", &bad_type).unwrap_err(),
            "Unsupported workflow node type: docker"
        );

        let legacy_manual = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput {
                    node_key: "m".to_string(),
                    node_type: "manual_sub_workflow".to_string(),
                    ..WorkflowNodeInput::default()
                },
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "m"),
                WorkflowEdgeInput::new("m", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };
        assert_eq!(
            validate_workflow_inputs("CI", "feat/{key}", &legacy_manual).unwrap_err(),
            "Unsupported workflow node type: manual_sub_workflow"
        );
    }

    #[test]
    fn validate_workflow_graph_requires_exactly_one_start_and_at_least_one_end() {
        assert_eq!(
            validate_workflow_graph(&WorkflowGraphInput::default()).unwrap_err(),
            "Workflow graph must contain at least one start and one end node"
        );

        let no_start = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::script("s1", None, "echo hi"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![WorkflowEdgeInput::new(
                "s1",
                WorkflowNodeEvent::Completed,
                "end",
            )],
            loop_groups: Vec::new(),
        };
        assert_eq!(
            validate_workflow_graph(&no_start).unwrap_err(),
            "Workflow graph must contain exactly one start node"
        );

        let two_starts = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("s_a"),
                WorkflowNodeInput::start("s_b"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("s_a", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("s_b", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };
        assert_eq!(
            validate_workflow_graph(&two_starts).unwrap_err(),
            "Workflow graph cannot contain more than one start node"
        );

        let no_end = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::script("s1", None, "echo hi"),
            ],
            edges: vec![WorkflowEdgeInput::new(
                "start",
                WorkflowNodeEvent::Completed,
                "s1",
            )],
            loop_groups: Vec::new(),
        };
        assert_eq!(
            validate_workflow_graph(&no_end).unwrap_err(),
            "Workflow graph must contain at least one end node"
        );
    }

    #[test]
    fn validate_workflow_graph_supports_multiple_end_nodes_and_multi_branch_edges() {
        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                ai_node("implement", "Implement {key}"),
                WorkflowNodeInput::script("test", Some("Test"), "cargo test"),
                pr_node("pr"),
                WorkflowNodeInput {
                    node_key: "notify_merged".to_string(),
                    node_type: STEP_TYPE_SLACK_NOTIFICATION.to_string(),
                    slack_notification: Some(SlackNotificationConfig {
                        channel_id: "C123".to_string(),
                        message_template: "Merged!".to_string(),
                    }),
                    ..WorkflowNodeInput::default()
                },
                WorkflowNodeInput {
                    node_key: "mark_done".to_string(),
                    node_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
                    issue_update: Some(IssueUpdateConfig {
                        status: "Done".to_string(),
                        assign_to_me: false,
                        skip_if_failed: false,
                        status_condition: String::new(),
                    }),
                    ..WorkflowNodeInput::default()
                },
                WorkflowNodeInput::end("end_done", Some("Done")),
                WorkflowNodeInput::end("end_no_changes", Some("No Changes")),
                WorkflowNodeInput::end("end_failed", Some("Failed")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "implement"),
                WorkflowEdgeInput::new("implement", WorkflowNodeEvent::CodeModified, "test"),
                WorkflowEdgeInput::new(
                    "implement",
                    WorkflowNodeEvent::NotModified,
                    "end_no_changes",
                ),
                WorkflowEdgeInput::new("implement", WorkflowNodeEvent::Failed, "end_failed"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "pr"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "end_failed"),
                // Multiple outgoing edges for the same (source, event) pair:
                WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Merged, "notify_merged"),
                WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Merged, "mark_done"),
                WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Completed, "end_done"),
                WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Failed, "end_failed"),
                WorkflowEdgeInput::new("notify_merged", WorkflowNodeEvent::Completed, "end_done"),
                WorkflowEdgeInput::new("notify_merged", WorkflowNodeEvent::Failed, "end_failed"),
                WorkflowEdgeInput::new("mark_done", WorkflowNodeEvent::Completed, "end_done"),
                WorkflowEdgeInput::new("mark_done", WorkflowNodeEvent::Failed, "end_failed"),
            ],
            loop_groups: Vec::new(),
        };

        let normalized = validate_workflow_graph(&graph).unwrap();
        assert_eq!(normalized.nodes.len(), 9);
        assert_eq!(normalized.edges.len(), 14);
    }

    #[test]
    fn validate_workflow_graph_rejects_invalid_node_event_pairs_and_end_outgoing_edges() {
        let bad_start_event = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![WorkflowEdgeInput::new(
                "start",
                WorkflowNodeEvent::Failed,
                "end",
            )],
            loop_groups: Vec::new(),
        };
        assert!(
            validate_workflow_graph(&bad_start_event)
                .unwrap_err()
                .contains("does not support outgoing event 'failed'")
        );

        let bad_script_event = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::script("s1", None, "echo hi"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "s1"),
                WorkflowEdgeInput::new("s1", WorkflowNodeEvent::Merged, "end"),
            ],
            loop_groups: Vec::new(),
        };
        assert!(
            validate_workflow_graph(&bad_script_event)
                .unwrap_err()
                .contains("does not support outgoing event 'merged'")
        );

        let end_outgoing = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::end("end1", None),
                WorkflowNodeInput::end("end2", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "end1"),
                WorkflowEdgeInput::new("end1", WorkflowNodeEvent::Completed, "end2"),
            ],
            loop_groups: Vec::new(),
        };
        assert_eq!(
            validate_workflow_graph(&end_outgoing).unwrap_err(),
            "End node 'end1' cannot have outgoing edges"
        );
    }

    #[test]
    fn validate_workflow_graph_rejects_unreachable_nodes_and_accepts_step_terminated_branches() {
        let unreachable_from_start = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::script("orphan", None, "echo orphan"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("orphan", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };
        assert!(
            validate_workflow_graph(&unreachable_from_start)
                .unwrap_err()
                .contains("unreachable from start node")
        );

        let step_terminated_branch = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                pr_node("pr"),
                ai_node("review_fix", "Fix review comments"),
                WorkflowNodeInput::script("commit_fix", Some("Commit"), "git commit -am fix"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "pr"),
                WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("pr", WorkflowNodeEvent::CodeReviewAssigned, "review_fix"),
                WorkflowEdgeInput::new("review_fix", WorkflowNodeEvent::Completed, "commit_fix"),
            ],
            loop_groups: Vec::new(),
        };
        assert!(validate_workflow_graph(&step_terminated_branch).is_ok());
    }

    #[test]
    fn validate_workflow_graph_validates_loop_groups_and_rejects_invalid_loops_and_cycles() {
        // Valid 2-node loop group with iteration_limit = 0 and loop-back + exit edges.
        let mut test_node = WorkflowNodeInput::script("test", Some("Run tests"), "cargo test");
        test_node.loop_group_key = Some("retry_loop".to_string());
        let mut fix_node = ai_node("fix", "Fix failures");
        fix_node.loop_group_key = Some("retry_loop".to_string());

        let valid_loop = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                test_node.clone(),
                fix_node.clone(),
                WorkflowNodeInput::end("end_ok", Some("Done")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "end_ok"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
            ],
            loop_groups: vec![WorkflowLoopGroupInput {
                group_key: "retry_loop".to_string(),
                label: Some("Retry Tests".to_string()),
                iteration_limit: 0,
                entry_node_key: "test".to_string(),
            }],
        };
        assert!(validate_workflow_graph(&valid_loop).is_ok());

        // Negative iteration limit rejected.
        let mut neg_limit = valid_loop.clone();
        neg_limit.loop_groups[0].iteration_limit = -1;
        assert!(
            validate_workflow_graph(&neg_limit)
                .unwrap_err()
                .contains("iteration limit cannot be negative")
        );

        // Missing loop-back edge rejected.
        let no_loop_back = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                test_node.clone(),
                fix_node.clone(),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: valid_loop.loop_groups.clone(),
        };
        assert!(
            validate_workflow_graph(&no_loop_back)
                .unwrap_err()
                .contains("loop-back edge")
        );

        // Missing exit edge rejected (no path out of loop).
        let no_exit = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                test_node,
                fix_node,
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
            ],
            loop_groups: valid_loop.loop_groups,
        };
        assert!(validate_workflow_graph(&no_exit).is_err());

        // Arbitrary cycle outside loop group rejected.
        let outside_cycle = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::script("a", None, "echo a"),
                WorkflowNodeInput::script("b", None, "echo b"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "a"),
                WorkflowEdgeInput::new("a", WorkflowNodeEvent::Failed, "b"),
                WorkflowEdgeInput::new("b", WorkflowNodeEvent::Completed, "a"),
                WorkflowEdgeInput::new("a", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };
        assert!(
            validate_workflow_graph(&outside_cycle)
                .unwrap_err()
                .contains("Arbitrary cycle detected outside loop groups")
        );

        // Nested loop groups rejected (cycle spans outer and inner loop groups).
        let mut outer_a = WorkflowNodeInput::script("outer_a", None, "echo a");
        outer_a.loop_group_key = Some("outer".to_string());
        let mut inner_b = WorkflowNodeInput::script("inner_b", None, "echo b");
        inner_b.loop_group_key = Some("inner".to_string());
        let mut inner_c = ai_node("inner_c", "fix inner");
        inner_c.loop_group_key = Some("inner".to_string());
        let nested_loops = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                outer_a,
                inner_b,
                inner_c,
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "outer_a"),
                WorkflowEdgeInput::new("outer_a", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("outer_a", WorkflowNodeEvent::Failed, "inner_b"),
                WorkflowEdgeInput::new("inner_b", WorkflowNodeEvent::Failed, "inner_c"),
                WorkflowEdgeInput::new("inner_c", WorkflowNodeEvent::Completed, "inner_b"),
                WorkflowEdgeInput::new("inner_b", WorkflowNodeEvent::Completed, "outer_a"),
            ],
            loop_groups: vec![
                WorkflowLoopGroupInput {
                    group_key: "outer".to_string(),
                    label: None,
                    iteration_limit: 2,
                    entry_node_key: "outer_a".to_string(),
                },
                WorkflowLoopGroupInput {
                    group_key: "inner".to_string(),
                    label: None,
                    iteration_limit: 2,
                    entry_node_key: "inner_b".to_string(),
                },
            ],
        };
        assert!(
            validate_workflow_graph(&nested_loops)
                .unwrap_err()
                .contains("Nested loop groups are not allowed")
        );
    }

    #[test]
    fn validate_workflow_graph_rejects_ineligible_loop_group_members() {
        let mut node_o = WorkflowNodeInput::script("O", Some("O"), "echo O");
        let mut node_a = WorkflowNodeInput::script("A", Some("A"), "echo A");
        let mut node_b = WorkflowNodeInput::script("B", Some("B"), "echo B");
        let mut node_c = WorkflowNodeInput::script("C", Some("C"), "echo C");
        let mut node_d = WorkflowNodeInput::script("D", Some("D"), "echo D");
        let mut node_e = WorkflowNodeInput::script("E", Some("E"), "echo E");

        let mut make_graph = |members: &[&str], extra_edges: Vec<WorkflowEdgeInput>| {
            let member_set: HashSet<&str> = members.iter().copied().collect();
            node_o.loop_group_key = member_set.contains("O").then(|| "loop_1".to_string());
            node_a.loop_group_key = member_set.contains("A").then(|| "loop_1".to_string());
            node_b.loop_group_key = member_set.contains("B").then(|| "loop_1".to_string());
            node_c.loop_group_key = member_set.contains("C").then(|| "loop_1".to_string());
            node_d.loop_group_key = member_set.contains("D").then(|| "loop_1".to_string());
            node_e.loop_group_key = member_set.contains("E").then(|| "loop_1".to_string());

            let mut edges = vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "A"),
                WorkflowEdgeInput::new("O", WorkflowNodeEvent::Completed, "A"),
                WorkflowEdgeInput::new("A", WorkflowNodeEvent::Completed, "B"),
                WorkflowEdgeInput::new("B", WorkflowNodeEvent::Completed, "C"),
                WorkflowEdgeInput::new("C", WorkflowNodeEvent::Completed, "End"),
                WorkflowEdgeInput::new("B", WorkflowNodeEvent::Failed, "D"),
                WorkflowEdgeInput::new("A", WorkflowNodeEvent::Failed, "E"),
            ];
            edges.extend(extra_edges);

            WorkflowGraphInput {
                nodes: vec![
                    WorkflowNodeInput::start("start"),
                    node_o.clone(),
                    node_a.clone(),
                    node_b.clone(),
                    node_c.clone(),
                    node_d.clone(),
                    node_e.clone(),
                    WorkflowNodeInput::end("End", Some("End")),
                ],
                edges,
                loop_groups: vec![WorkflowLoopGroupInput {
                    group_key: "loop_1".to_string(),
                    label: Some("Loop 1".to_string()),
                    iteration_limit: 3,
                    entry_node_key: "A".to_string(),
                }],
            }
        };

        // Valid loop with O (incoming to A) and E (outgoing from A, looped via E -> O -> A).
        let valid_graph = make_graph(
            &["A", "O", "E"],
            vec![WorkflowEdgeInput::new(
                "E",
                WorkflowNodeEvent::Completed,
                "O",
            )],
        );
        assert!(validate_workflow_graph(&valid_graph).is_ok());

        // Rejects B when B has a directed path to End outside the group (B -> C -> End), even with B -> A loop-back.
        let invalid_b = make_graph(
            &["A", "B"],
            vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "O"),
                WorkflowEdgeInput::new("B", WorkflowNodeEvent::Failed, "A"),
            ],
        );
        let err_b = validate_workflow_graph(&invalid_b).unwrap_err();
        assert!(
            err_b.contains("directed path to an end node"),
            "unexpected error for B: {err_b}"
        );

        // Rejects C when C is not adjacent to A and reaches End.
        let invalid_c = make_graph(
            &["A", "E", "C"],
            vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "O"),
                WorkflowEdgeInput::new("E", WorkflowNodeEvent::Completed, "A"),
            ],
        );
        assert!(validate_workflow_graph(&invalid_c).is_err());

        // Rejects D when D is not adjacent to any eligible group member (even without a path to End).
        let invalid_d = make_graph(
            &["A", "E", "D"],
            vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "O"),
                WorkflowEdgeInput::new("E", WorkflowNodeEvent::Completed, "A"),
            ],
        );
        assert!(validate_workflow_graph(&invalid_d).is_err());

        // Direct structural check confirms non-adjacent member D is rejected with NotAdjacent.
        let adj = vec![
            vec![1],    // 0: A -> B
            vec![2, 3], // 1: B -> C, D
            vec![4],    // 2: C -> End
            vec![],     // 3: D
            vec![],     // 4: End
        ];
        let reverse_adj = build_reverse_adjacency(&adj);
        let member_set: HashSet<usize> = [0, 3].into_iter().collect();
        let end_indices: HashSet<usize> = [4].into_iter().collect();
        assert_eq!(
            find_first_ineligible_loop_member(0, &member_set, &end_indices, &adj, &reverse_adj),
            Some((3, IneligibleLoopMemberReason::NotAdjacent))
        );
    }

    #[test]
    fn normalize_relative_cwd_and_makefile_path_validate_paths() {
        for valid_root in ["", "   ", ".", "./"] {
            assert_eq!(
                normalize_relative_cwd(valid_root, "JS script node", 0).unwrap(),
                "."
            );
        }
        assert_eq!(
            normalize_relative_cwd("apps\\web\\", "JS script node", 0).unwrap(),
            "apps/web"
        );
        assert!(normalize_relative_cwd("../out", "JS script node", 0).is_err());
        assert!(normalize_relative_cwd("/etc", "JS script node", 0).is_err());

        assert_eq!(
            normalize_relative_makefile_path("./services/api/Makefile", "Makefile node", 0)
                .unwrap(),
            "services/api/Makefile"
        );
        assert!(normalize_relative_makefile_path("../Makefile", "Makefile node", 0).is_err());
        assert!(normalize_relative_makefile_path("C:/Makefile", "Makefile node", 0).is_err());
    }

    #[test]
    fn parse_script_retry_limit_validates_non_negative_integers() {
        assert_eq!(
            parse_script_retry_limit(None, "Script node 1").unwrap(),
            DEFAULT_SCRIPT_RETRY_LIMIT
        );
        assert_eq!(
            parse_script_retry_limit(Some(&serde_json::json!(0)), "Script node 1").unwrap(),
            0
        );
        assert!(parse_script_retry_limit(Some(&serde_json::json!(-1)), "Script node 1").is_err());
        assert!(parse_script_retry_limit(Some(&serde_json::json!("3")), "Script node 1").is_err());
    }

    #[test]
    fn validate_workflow_graph_rejects_local_and_unsupported_agents_while_allowing_empty_static_commit_push()
     {
        let graph_with = |node: WorkflowNodeInput| WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                node,
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "step"),
                WorkflowEdgeInput::new("step", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };

        // commit_push without {ai_summary} allows empty agent
        let static_cp = WorkflowNodeInput {
            node_key: "step".to_string(),
            node_type: STEP_TYPE_COMMIT_PUSH.to_string(),
            commit_push_config: Some(CommitPushStepConfig {
                message_template: "{key}: static message".to_string(),
                summary_prompt: None,
                agent: "".to_string(),
                model: None,
                effort: None,
            }),
            ..WorkflowNodeInput::default()
        };
        let normalized = validate_workflow_graph(&graph_with(static_cp)).unwrap();
        assert_eq!(
            normalized.nodes[1]
                .commit_push_config
                .as_ref()
                .unwrap()
                .agent,
            ""
        );

        // commit_push with agent: "local" or unsupported agent is rejected even without {ai_summary}
        for bad_agent in ["local", "unknown-llm"] {
            let cp = WorkflowNodeInput {
                node_key: "step".to_string(),
                node_type: STEP_TYPE_COMMIT_PUSH.to_string(),
                commit_push_config: Some(CommitPushStepConfig {
                    message_template: "{key}: static message".to_string(),
                    summary_prompt: None,
                    agent: bad_agent.to_string(),
                    model: None,
                    effort: None,
                }),
                ..WorkflowNodeInput::default()
            };
            assert!(
                validate_workflow_graph(&graph_with(cp))
                    .unwrap_err()
                    .contains("unsupported agent")
            );
        }

        // create_pull_request, update_pr_description, and ai_agent reject "local", "", and unsupported agents
        for bad_agent in ["local", "unsupported"] {
            let pr = WorkflowNodeInput {
                node_key: "step".to_string(),
                node_type: STEP_TYPE_CREATE_PULL_REQUEST.to_string(),
                create_pr_config: Some(CreatePullRequestStepConfig {
                    custom_template: "## Summary".to_string(),
                    agent: bad_agent.to_string(),
                    ..Default::default()
                }),
                ..WorkflowNodeInput::default()
            };
            assert!(validate_workflow_graph(&graph_with(pr)).is_err());

            let upd = WorkflowNodeInput {
                node_key: "step".to_string(),
                node_type: STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
                update_pr_description_config: Some(UpdatePrDescriptionStepConfig {
                    prompt: "Update".to_string(),
                    agent: bad_agent.to_string(),
                    model: None,
                    effort: None,
                    base_branch: None,
                }),
                ..WorkflowNodeInput::default()
            };
            assert!(validate_workflow_graph(&graph_with(upd)).is_err());

            let ai = WorkflowNodeInput {
                node_key: "step".to_string(),
                node_type: STEP_TYPE_AI_AGENT.to_string(),
                config: Some(AiAgentConfig {
                    agent: bad_agent.to_string(),
                    model: None,
                    effort: None,
                    permission_mode: "default".to_string(),
                    sandbox: false,
                    interactive: false,
                    prompt: "Run".to_string(),
                }),
                ..WorkflowNodeInput::default()
            };
            assert!(validate_workflow_graph(&graph_with(ai)).is_err());
        }
    }
}
