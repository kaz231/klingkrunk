use super::formatting::{
    format_ai_agent_summary, format_commit_push_summary, format_create_pr_summary,
    format_github_mcp_summary, format_issue_update_summary, format_js_install_summary,
    format_js_script_summary, format_makefile_summary, format_slack_notification_summary,
    format_update_pr_description_summary,
};
use super::types::{
    ActionFailureSubWorkflowConfig, AiAgentConfig, CommitPushStepConfig,
    CreatePullRequestStepConfig, DEFAULT_SCRIPT_RETRY_LIMIT, GithubMcpStepConfig,
    IssueUpdateConfig, JsInstallStepConfig, JsScriptStepConfig, MakefileStepConfig,
    ManualSubWorkflowConfig, STEP_TYPE_AI_AGENT, STEP_TYPE_COMMIT_PUSH,
    STEP_TYPE_CREATE_PULL_REQUEST, STEP_TYPE_GITHUB_MCP, STEP_TYPE_ISSUE_UPDATE,
    STEP_TYPE_JS_INSTALL, STEP_TYPE_JS_SCRIPT, STEP_TYPE_MAKEFILE, STEP_TYPE_SCRIPT,
    STEP_TYPE_SLACK_NOTIFICATION, STEP_TYPE_UPDATE_PR_DESCRIPTION, SlackNotificationConfig,
    UpdatePrDescriptionStepConfig, VALID_ISSUE_UPDATE_CONDITIONS, WorkflowStepInput,
};
use crate::text::trim_non_empty;
use std::collections::HashSet;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubWorkflowKind {
    None,
    PrReview,
    PrManual,
    PrMerged,
    PrActionFailure,
    Failure,
}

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

/// Parses and validates a script step's retry loop limit, defaulting to `DEFAULT_SCRIPT_RETRY_LIMIT` (3).
/// Rejects negative or non-integer values with a clear validation error.
pub fn parse_script_retry_limit(
    raw: Option<&serde_json::Value>,
    step_prefix: &str,
) -> Result<u32, String> {
    ScriptRetryLimit::parse(raw, step_prefix).map(ScriptRetryLimit::value)
}

/// Returns whether a step type is allowed inside a PR merged sub-workflow.
pub fn is_allowed_in_merged_sub_workflow(step_type: &str) -> bool {
    matches!(
        step_type,
        STEP_TYPE_ISSUE_UPDATE
            | STEP_TYPE_SLACK_NOTIFICATION
            | STEP_TYPE_SCRIPT
            | STEP_TYPE_AI_AGENT
    )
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

/// Validates and normalizes workflow metadata and its ordered step definitions.
pub fn validate_workflow_inputs(
    name: &str,
    branch_template: &str,
    steps: &[WorkflowStepInput],
) -> Result<(String, String, Vec<WorkflowStepInput>), String> {
    let trimmed_name = name.trim();
    if trimmed_name.is_empty() {
        return Err("Workflow name cannot be empty".to_string());
    }
    let trimmed_template = branch_template.trim();
    if trimmed_template.is_empty() {
        return Err("Branch naming template cannot be empty".to_string());
    }
    let normalized_steps = validate_workflow_steps(steps, false)?;
    Ok((
        trimmed_name.to_string(),
        trimmed_template.to_string(),
        normalized_steps,
    ))
}

/// Validates workflow steps either as top-level steps or as a PR review sub-workflow.
pub fn validate_workflow_steps(
    steps: &[WorkflowStepInput],
    is_sub_workflow: bool,
) -> Result<Vec<WorkflowStepInput>, String> {
    let kind = if is_sub_workflow {
        SubWorkflowKind::PrReview
    } else {
        SubWorkflowKind::None
    };
    validate_workflow_steps_with_kind(steps, kind)
}

struct StepBase {
    label: Option<String>,
    slack_notification: Option<SlackNotificationConfig>,
    issue_update: Option<IssueUpdateConfig>,
}

fn normalized_step(step_type: &str, base: StepBase, command: String) -> WorkflowStepInput {
    WorkflowStepInput {
        step_type: step_type.to_string(),
        label: base.label,
        command,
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
        failure_sub_workflow: Vec::new(),
    }
}

fn validate_script_retry_and_failure_sub_workflow(
    step: &WorkflowStepInput,
    step_prefix: &str,
    kind: SubWorkflowKind,
) -> Result<(u32, Vec<WorkflowStepInput>), String> {
    let retry_limit = ScriptRetryLimit::parse(step.retry_limit.as_ref(), step_prefix)?.value();
    if kind != SubWorkflowKind::None && !step.failure_sub_workflow.is_empty() {
        return Err(format!(
            "{step_prefix} inside a sub-workflow cannot have its own failure sub-workflow"
        ));
    }
    let failure_sub_workflow =
        validate_workflow_steps_with_kind(&step.failure_sub_workflow, SubWorkflowKind::Failure)
            .map_err(|err| format!("{step_prefix} failure sub-workflow: {err}"))?;
    Ok((retry_limit, failure_sub_workflow))
}

fn reject_failure_sub_workflow_on_non_script(
    step: &WorkflowStepInput,
    step_prefix: &str,
    step_type: &str,
) -> Result<(), String> {
    if !step.failure_sub_workflow.is_empty() {
        return Err(format!(
            "{step_prefix} ({step_type}) does not support failure sub-workflows"
        ));
    }
    if step.retry_limit.as_ref().is_some_and(|v| !v.is_null()) {
        return Err(format!(
            "{step_prefix} ({step_type}) does not support retry limits"
        ));
    }
    Ok(())
}

fn validate_slack_attachment(
    notif: Option<&SlackNotificationConfig>,
    step_num: usize,
) -> Result<Option<SlackNotificationConfig>, String> {
    let Some(notif) = notif else {
        return Ok(None);
    };
    let channel_id = notif.channel_id.trim();
    if channel_id.is_empty() {
        return Err(format!(
            "Step {step_num} Slack notification channel ID cannot be empty"
        ));
    }
    let message_template = notif.message_template.trim();
    if message_template.is_empty() {
        return Err(format!(
            "Step {step_num} Slack notification message cannot be empty"
        ));
    }
    Ok(Some(SlackNotificationConfig {
        channel_id: channel_id.to_string(),
        message_template: message_template.to_string(),
    }))
}

fn validate_script_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
    kind: SubWorkflowKind,
) -> Result<WorkflowStepInput, String> {
    let cmd = step.command.trim();
    if cmd.is_empty() {
        return Err(format!("Script step {} command cannot be empty", idx + 1));
    }
    let (retry_limit, failure_sub_workflow) = validate_script_retry_and_failure_sub_workflow(
        step,
        &format!("Script step {}", idx + 1),
        kind,
    )?;
    let mut out = normalized_step(STEP_TYPE_SCRIPT, base, cmd.to_string());
    out.retry_limit = Some(serde_json::Value::Number(retry_limit.into()));
    out.failure_sub_workflow = failure_sub_workflow;
    Ok(out)
}

fn validate_ai_agent_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
) -> Result<WorkflowStepInput, String> {
    reject_failure_sub_workflow_on_non_script(
        step,
        &format!("AI Agent step {}", idx + 1),
        STEP_TYPE_AI_AGENT,
    )?;
    let cfg = step
        .config
        .as_ref()
        .ok_or_else(|| format!("AI Agent step {} configuration is missing", idx + 1))?;
    let agent = cfg.agent.trim();
    if agent.is_empty() {
        return Err(format!("AI Agent step {} must select an agent", idx + 1));
    }
    if cfg.prompt.trim().is_empty() {
        return Err(format!("AI Agent step {} prompt cannot be empty", idx + 1));
    }
    let normalized_cfg = AiAgentConfig {
        agent: agent.to_string(),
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
    let mut out = normalized_step(STEP_TYPE_AI_AGENT, base, summary);
    out.config = Some(normalized_cfg);
    Ok(out)
}

fn validate_github_mcp_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
) -> Result<WorkflowStepInput, String> {
    reject_failure_sub_workflow_on_non_script(
        step,
        &format!("GitHub MCP step {}", idx + 1),
        STEP_TYPE_GITHUB_MCP,
    )?;
    if step.create_pr_config.as_ref().is_some_and(|c| {
        !c.review_sub_workflow.is_empty()
            || !c.manual_sub_workflows.is_empty()
            || !c.conflict_sub_workflow.is_empty()
            || !c.merged_sub_workflow.is_empty()
            || c.action_failure_sub_workflow.is_some()
    }) {
        return Err(format!(
            "GitHub MCP step {} does not support sub-workflows",
            idx + 1
        ));
    }
    let cfg = step
        .github_config
        .as_ref()
        .ok_or_else(|| format!("GitHub MCP step {} configuration is missing", idx + 1))?;
    let tool = cfg.tool.trim();
    if !crate::domains::connectors::github::is_allowed_tool(tool) {
        return Err(format!(
            "GitHub MCP step {} tool '{tool}' is not in the allowed tool list",
            idx + 1
        ));
    }
    if let Some(ref extra) = cfg.extra_args_json {
        let trimmed = extra.trim();
        if !trimmed.is_empty() {
            let parsed: serde_json::Value = serde_json::from_str(trimmed)
                .map_err(|e| format!("GitHub MCP step {} extra JSON args invalid: {e}", idx + 1))?;
            if !parsed.is_object() {
                return Err(format!(
                    "GitHub MCP step {} extra JSON args must be a JSON object",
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
    let mut out = normalized_step(STEP_TYPE_GITHUB_MCP, base, summary);
    out.github_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_commit_push_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
) -> Result<WorkflowStepInput, String> {
    reject_failure_sub_workflow_on_non_script(
        step,
        &format!("Commit & Push step {}", idx + 1),
        STEP_TYPE_COMMIT_PUSH,
    )?;
    let cfg = step
        .commit_push_config
        .as_ref()
        .ok_or_else(|| format!("Commit & Push step {} configuration is missing", idx + 1))?;
    let message_template = cfg.message_template.trim();
    if message_template.is_empty() {
        return Err(format!(
            "Commit & Push step {} commit message format cannot be empty",
            idx + 1
        ));
    }
    let agent = cfg.agent.trim();
    if message_template.contains("{ai_summary}") && agent.is_empty() {
        return Err(format!(
            "Commit & Push step {} must select an AI agent when using {{ai_summary}}",
            idx + 1
        ));
    }
    let normalized_cfg = CommitPushStepConfig {
        message_template: message_template.to_string(),
        summary_prompt: trim_non_empty(cfg.summary_prompt.as_deref()),
        agent: if agent.is_empty() {
            "local".to_string()
        } else {
            agent.to_string()
        },
        model: trim_non_empty(cfg.model.as_deref()),
        effort: trim_non_empty(cfg.effort.as_deref()),
    };
    let summary = format_commit_push_summary(&normalized_cfg);
    let mut out = normalized_step(STEP_TYPE_COMMIT_PUSH, base, summary);
    out.commit_push_config = Some(normalized_cfg);
    Ok(out)
}

fn normalize_manual_sub_workflows(
    manual_configs: &[ManualSubWorkflowConfig],
    idx: usize,
) -> Result<Vec<ManualSubWorkflowConfig>, String> {
    let require_manual_names = manual_configs.len() > 1;
    let mut used_manual_ids = HashSet::new();
    let mut normalized = Vec::with_capacity(manual_configs.len());
    for (manual_idx, manual) in manual_configs.iter().enumerate() {
        let trimmed_name = manual.name.trim().to_string();
        if require_manual_names && trimmed_name.is_empty() {
            return Err(format!(
                "Create Pull Request step {} manual sub-workflow {} name cannot be empty when multiple manual sub-workflows are configured",
                idx + 1,
                manual_idx + 1
            ));
        }
        let base_id = manual.id.trim();
        let mut normalized_id = if base_id.is_empty() {
            format!("manual_{}", manual_idx + 1)
        } else {
            base_id.to_string()
        };
        if !used_manual_ids.insert(normalized_id.clone()) {
            let mut suffix = 2usize;
            loop {
                let candidate = format!("{normalized_id}_{suffix}");
                if used_manual_ids.insert(candidate.clone()) {
                    normalized_id = candidate;
                    break;
                }
                suffix += 1;
            }
        }
        let manual_steps =
            validate_workflow_steps_with_kind(&manual.steps, SubWorkflowKind::PrManual).map_err(
                |err| {
                    format!(
                        "Create Pull Request step {} manual sub-workflow {}: {err}",
                        idx + 1,
                        manual_idx + 1
                    )
                },
            )?;
        normalized.push(ManualSubWorkflowConfig {
            id: normalized_id,
            name: trimmed_name,
            steps: manual_steps,
        });
    }
    Ok(normalized)
}

fn normalize_action_failure_sub_workflow(
    af: &ActionFailureSubWorkflowConfig,
    idx: usize,
) -> Result<ActionFailureSubWorkflowConfig, String> {
    let mut seen_wf = HashSet::new();
    let watched_workflows: Vec<String> = af
        .watched_workflows
        .iter()
        .map(|w| w.trim().to_string())
        .filter(|w| !w.is_empty() && seen_wf.insert(w.to_lowercase()))
        .collect();
    let steps = validate_workflow_steps_with_kind(&af.steps, SubWorkflowKind::PrActionFailure)
        .map_err(|err| {
            format!(
                "Create Pull Request step {} action failure sub-workflow: {err}",
                idx + 1
            )
        })?;
    Ok(ActionFailureSubWorkflowConfig {
        watched_workflows,
        auto_retry: af.auto_retry,
        steps,
    })
}

fn validate_create_pr_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
    kind: SubWorkflowKind,
) -> Result<WorkflowStepInput, String> {
    if kind != SubWorkflowKind::None {
        return Err(format!(
            "Sub-workflow step {} cannot be a Create Pull Request step",
            idx + 1
        ));
    }
    reject_failure_sub_workflow_on_non_script(
        step,
        &format!("Create Pull Request step {}", idx + 1),
        STEP_TYPE_CREATE_PULL_REQUEST,
    )?;
    let cfg = step.create_pr_config.as_ref().ok_or_else(|| {
        format!(
            "Create Pull Request step {} configuration is missing",
            idx + 1
        )
    })?;
    let agent = cfg.agent.trim();
    if agent.is_empty() {
        return Err(format!(
            "Create Pull Request step {} must select an Agent or LLM",
            idx + 1
        ));
    }
    let template_path = trim_non_empty(cfg.template_path.as_deref());
    let custom_template = cfg.custom_template.trim().to_string();
    if template_path.is_none() && custom_template.is_empty() {
        return Err(format!(
            "Create Pull Request step {} custom template cannot be empty",
            idx + 1
        ));
    }
    let review_sub_workflow =
        validate_workflow_steps_with_kind(&cfg.review_sub_workflow, SubWorkflowKind::PrReview)
            .map_err(|err| {
                format!(
                    "Create Pull Request step {} review sub-workflow: {err}",
                    idx + 1
                )
            })?;
    let conflict_sub_workflow =
        validate_workflow_steps(&cfg.conflict_sub_workflow, true).map_err(|err| {
            format!(
                "Create Pull Request step {} conflict sub-workflow: {err}",
                idx + 1
            )
        })?;
    let merged_sub_workflow =
        validate_workflow_steps_with_kind(&cfg.merged_sub_workflow, SubWorkflowKind::PrMerged)
            .map_err(|err| {
                format!(
                    "Create Pull Request step {} merged sub-workflow: {err}",
                    idx + 1
                )
            })?;
    let manual_sub_workflows = normalize_manual_sub_workflows(&cfg.manual_sub_workflows, idx)?;
    let action_failure_sub_workflow = cfg
        .action_failure_sub_workflow
        .as_ref()
        .map(|af| normalize_action_failure_sub_workflow(af, idx))
        .transpose()?;
    let normalized_cfg = CreatePullRequestStepConfig {
        template_path,
        custom_template,
        prompt: cfg.prompt.trim().to_string(),
        agent: agent.to_string(),
        model: trim_non_empty(cfg.model.as_deref()),
        effort: trim_non_empty(cfg.effort.as_deref()),
        base_branch: trim_non_empty(cfg.base_branch.as_deref()),
        draft: cfg.draft,
        review_sub_workflow,
        manual_sub_workflows,
        conflict_sub_workflow,
        merged_sub_workflow,
        action_failure_sub_workflow,
    };
    let summary = format_create_pr_summary(&normalized_cfg);
    let mut out = normalized_step(STEP_TYPE_CREATE_PULL_REQUEST, base, summary);
    out.create_pr_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_js_script_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
    kind: SubWorkflowKind,
) -> Result<WorkflowStepInput, String> {
    let cfg = step
        .js_script_config
        .as_ref()
        .ok_or_else(|| format!("JS script step {} configuration is missing", idx + 1))?;
    let pm = cfg.package_manager.trim();
    if pm != "npm" && pm != "pnpm" {
        return Err(format!(
            "JS script step {} package manager must be npm or pnpm",
            idx + 1
        ));
    }
    let script = cfg.script.trim();
    if script.is_empty() {
        return Err(format!("JS script step {} must select a script", idx + 1));
    }
    let cwd = normalize_relative_cwd(&cfg.cwd, "JS script step", idx)?;
    let (retry_limit, failure_sub_workflow) = validate_script_retry_and_failure_sub_workflow(
        step,
        &format!("JS script step {}", idx + 1),
        kind,
    )?;
    let normalized_cfg = JsScriptStepConfig {
        package_manager: pm.to_string(),
        script: script.to_string(),
        cwd,
        args: cfg.args.trim().to_string(),
    };
    let summary = format_js_script_summary(&normalized_cfg);
    let mut out = normalized_step(STEP_TYPE_JS_SCRIPT, base, summary);
    out.js_script_config = Some(normalized_cfg);
    out.retry_limit = Some(serde_json::Value::Number(retry_limit.into()));
    out.failure_sub_workflow = failure_sub_workflow;
    Ok(out)
}

fn validate_js_install_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
) -> Result<WorkflowStepInput, String> {
    reject_failure_sub_workflow_on_non_script(
        step,
        &format!("JS install step {}", idx + 1),
        STEP_TYPE_JS_INSTALL,
    )?;
    let cfg = step
        .js_install_config
        .as_ref()
        .ok_or_else(|| format!("JS install step {} configuration is missing", idx + 1))?;
    let pm = cfg.package_manager.trim();
    if pm != "npm" && pm != "pnpm" {
        return Err(format!(
            "JS install step {} package manager must be npm or pnpm",
            idx + 1
        ));
    }
    let cwd = normalize_relative_cwd(&cfg.cwd, "JS install step", idx)?;
    let normalized_cfg = JsInstallStepConfig {
        package_manager: pm.to_string(),
        cwd,
        args: cfg.args.trim().to_string(),
    };
    let summary = format_js_install_summary(&normalized_cfg);
    let mut out = normalized_step(STEP_TYPE_JS_INSTALL, base, summary);
    out.js_install_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_makefile_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
    kind: SubWorkflowKind,
) -> Result<WorkflowStepInput, String> {
    let cfg = step
        .makefile_config
        .as_ref()
        .ok_or_else(|| format!("Makefile step {} configuration is missing", idx + 1))?;
    let makefile_path = normalize_relative_makefile_path(&cfg.makefile_path, "Makefile step", idx)?;
    let target = cfg.target.trim();
    if target.is_empty() {
        return Err(format!("Makefile step {} must select a target", idx + 1));
    }
    let (retry_limit, failure_sub_workflow) = validate_script_retry_and_failure_sub_workflow(
        step,
        &format!("Makefile step {}", idx + 1),
        kind,
    )?;
    let normalized_cfg = MakefileStepConfig {
        makefile_path,
        target: target.to_string(),
        args: cfg.args.trim().to_string(),
    };
    let summary = format_makefile_summary(&normalized_cfg);
    let mut out = normalized_step(STEP_TYPE_MAKEFILE, base, summary);
    out.makefile_config = Some(normalized_cfg);
    out.retry_limit = Some(serde_json::Value::Number(retry_limit.into()));
    out.failure_sub_workflow = failure_sub_workflow;
    Ok(out)
}

fn validate_update_pr_description_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
    kind: SubWorkflowKind,
) -> Result<WorkflowStepInput, String> {
    if !matches!(
        kind,
        SubWorkflowKind::PrReview | SubWorkflowKind::PrManual | SubWorkflowKind::PrActionFailure
    ) {
        return Err(format!(
            "Step {} (Update PR Description) can only be used inside a PR sub-workflow",
            idx + 1
        ));
    }
    reject_failure_sub_workflow_on_non_script(
        step,
        &format!("Update PR Description step {}", idx + 1),
        STEP_TYPE_UPDATE_PR_DESCRIPTION,
    )?;
    let cfg = step.update_pr_description_config.as_ref().ok_or_else(|| {
        format!(
            "Update PR Description step {} configuration is missing",
            idx + 1
        )
    })?;
    let agent = cfg.agent.trim();
    if agent.is_empty() {
        return Err(format!(
            "Update PR Description step {} must select an Agent or LLM",
            idx + 1
        ));
    }
    let normalized_cfg = UpdatePrDescriptionStepConfig {
        prompt: cfg.prompt.trim().to_string(),
        agent: agent.to_string(),
        model: trim_non_empty(cfg.model.as_deref()),
        effort: trim_non_empty(cfg.effort.as_deref()),
        base_branch: trim_non_empty(cfg.base_branch.as_deref()),
    };
    let summary = format_update_pr_description_summary(&normalized_cfg);
    let mut out = normalized_step(STEP_TYPE_UPDATE_PR_DESCRIPTION, base, summary);
    out.update_pr_description_config = Some(normalized_cfg);
    Ok(out)
}

fn validate_issue_update_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
    kind: SubWorkflowKind,
) -> Result<WorkflowStepInput, String> {
    if !matches!(kind, SubWorkflowKind::None | SubWorkflowKind::PrMerged) {
        return Err(format!(
            "Sub-workflow step {} cannot be an Issue Update step",
            idx + 1
        ));
    }
    reject_failure_sub_workflow_on_non_script(
        step,
        &format!("Issue Update step {}", idx + 1),
        STEP_TYPE_ISSUE_UPDATE,
    )?;
    let cfg = step
        .issue_update
        .as_ref()
        .ok_or_else(|| format!("Issue Update step {} configuration is missing", idx + 1))?;
    let normalized_cfg =
        validate_issue_update_config(cfg, &format!("Issue Update step {}", idx + 1))?;
    let summary = format_issue_update_summary(&normalized_cfg);
    let mut out = normalized_step(STEP_TYPE_ISSUE_UPDATE, base, summary);
    out.issue_update = Some(normalized_cfg);
    Ok(out)
}

fn validate_slack_notification_step(
    step: &WorkflowStepInput,
    base: StepBase,
    idx: usize,
    kind: SubWorkflowKind,
) -> Result<WorkflowStepInput, String> {
    if kind != SubWorkflowKind::PrMerged {
        return Err(format!(
            "Slack Notification step {} is only supported inside a merged sub-workflow",
            idx + 1
        ));
    }
    reject_failure_sub_workflow_on_non_script(
        step,
        &format!("Slack Notification step {}", idx + 1),
        STEP_TYPE_SLACK_NOTIFICATION,
    )?;
    let notif = step.slack_notification.as_ref().ok_or_else(|| {
        format!(
            "Slack Notification step {} configuration is missing",
            idx + 1
        )
    })?;
    let channel_id = notif.channel_id.trim();
    if channel_id.is_empty() {
        return Err(format!(
            "Slack Notification step {} channel ID cannot be empty",
            idx + 1
        ));
    }
    let message_template = notif.message_template.trim();
    if message_template.is_empty() {
        return Err(format!(
            "Slack Notification step {} message cannot be empty",
            idx + 1
        ));
    }
    let normalized_notif = SlackNotificationConfig {
        channel_id: channel_id.to_string(),
        message_template: message_template.to_string(),
    };
    let summary = format_slack_notification_summary(&normalized_notif);
    let mut out = normalized_step(STEP_TYPE_SLACK_NOTIFICATION, base, summary);
    out.slack_notification = Some(normalized_notif);
    Ok(out)
}

/// Validates and normalizes workflow steps for a specific execution context (`SubWorkflowKind`).
pub fn validate_workflow_steps_with_kind(
    steps: &[WorkflowStepInput],
    kind: SubWorkflowKind,
) -> Result<Vec<WorkflowStepInput>, String> {
    let mut normalized_steps = Vec::with_capacity(steps.len());
    for (idx, step) in steps.iter().enumerate() {
        let step_type = step.step_type.trim();
        if kind == SubWorkflowKind::PrMerged && !is_allowed_in_merged_sub_workflow(step_type) {
            return Err(format!(
                "Merged sub-workflow step {} has unsupported step type '{step_type}' (allowed: issue_update, slack_notification, script, ai_agent)",
                idx + 1
            ));
        }

        let base = StepBase {
            label: trim_non_empty(step.label.as_deref()),
            slack_notification: if step_type != STEP_TYPE_SLACK_NOTIFICATION {
                validate_slack_attachment(step.slack_notification.as_ref(), idx + 1)?
            } else {
                None
            },
            issue_update: if step_type != STEP_TYPE_ISSUE_UPDATE {
                step.issue_update
                    .as_ref()
                    .map(|cfg| validate_issue_update_config(cfg, &format!("Step {}", idx + 1)))
                    .transpose()?
            } else {
                None
            },
        };

        let validated = match step_type {
            STEP_TYPE_SCRIPT => validate_script_step(step, base, idx, kind)?,
            STEP_TYPE_AI_AGENT => validate_ai_agent_step(step, base, idx)?,
            STEP_TYPE_GITHUB_MCP => validate_github_mcp_step(step, base, idx)?,
            STEP_TYPE_COMMIT_PUSH => validate_commit_push_step(step, base, idx)?,
            STEP_TYPE_CREATE_PULL_REQUEST => validate_create_pr_step(step, base, idx, kind)?,
            STEP_TYPE_JS_SCRIPT => validate_js_script_step(step, base, idx, kind)?,
            STEP_TYPE_JS_INSTALL => validate_js_install_step(step, base, idx)?,
            STEP_TYPE_MAKEFILE => validate_makefile_step(step, base, idx, kind)?,
            STEP_TYPE_UPDATE_PR_DESCRIPTION => {
                validate_update_pr_description_step(step, base, idx, kind)?
            }
            STEP_TYPE_ISSUE_UPDATE => validate_issue_update_step(step, base, idx, kind)?,
            STEP_TYPE_SLACK_NOTIFICATION => {
                validate_slack_notification_step(step, base, idx, kind)?
            }
            other => {
                return Err(format!("Unsupported workflow step type: {other}"));
            }
        };
        normalized_steps.push(validated);
    }
    Ok(normalized_steps)
}

#[cfg(test)]
mod tests {
    use super::super::types::*;
    use super::*;

    fn make_step_input(step_type: &str) -> WorkflowStepInput {
        WorkflowStepInput {
            step_type: step_type.to_string(),
            label: None,
            command: String::new(),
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
            failure_sub_workflow: Vec::new(),
        }
    }

    #[test]
    fn validate_workflow_inputs_rejects_empty_metadata_and_unknown_step_type() {
        assert_eq!(
            validate_workflow_inputs("   ", "feat/{key}", &[]).unwrap_err(),
            "Workflow name cannot be empty"
        );
        assert_eq!(
            validate_workflow_inputs("CI", " \t ", &[]).unwrap_err(),
            "Branch naming template cannot be empty"
        );
        assert_eq!(
            validate_workflow_inputs("CI", "feat/{key}", &[make_step_input("docker")]).unwrap_err(),
            "Unsupported workflow step type: docker"
        );

        let (name, tpl, steps) =
            validate_workflow_inputs("  CI Flow  ", "  feat/{key}  ", &[]).unwrap();
        assert_eq!(name, "CI Flow");
        assert_eq!(tpl, "feat/{key}");
        assert!(steps.is_empty());
    }

    #[test]
    fn validate_workflow_inputs_script_and_slack_notification_normalization() {
        let mut bad_cmd = make_step_input(" script ");
        bad_cmd.command = "   ".to_string();
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[bad_cmd]).unwrap_err(),
            "Script step 1 command cannot be empty"
        );

        let mut bad_channel = make_step_input("script");
        bad_channel.command = "echo ok".to_string();
        bad_channel.slack_notification = Some(SlackNotificationConfig {
            channel_id: "  ".to_string(),
            message_template: "done".to_string(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[bad_channel]).unwrap_err(),
            "Step 1 Slack notification channel ID cannot be empty"
        );

        let mut bad_msg = make_step_input("script");
        bad_msg.command = "echo ok".to_string();
        bad_msg.slack_notification = Some(SlackNotificationConfig {
            channel_id: "C123".to_string(),
            message_template: " \n ".to_string(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[bad_msg]).unwrap_err(),
            "Step 1 Slack notification message cannot be empty"
        );

        let mut blank_label = make_step_input(" script ");
        blank_label.label = Some("   ".to_string());
        blank_label.command = "  cargo test  ".to_string();
        blank_label.slack_notification = Some(SlackNotificationConfig {
            channel_id: " C999 ".to_string(),
            message_template: "  Finished {issue_key}  ".to_string(),
        });
        let (_, _, steps) = validate_workflow_inputs("WF", "b/{key}", &[blank_label]).unwrap();
        assert_eq!(steps[0].step_type, "script");
        assert_eq!(steps[0].label, None);
        assert_eq!(steps[0].command, "cargo test");
        assert_eq!(
            steps[0].slack_notification,
            Some(SlackNotificationConfig {
                channel_id: "C999".to_string(),
                message_template: "Finished {issue_key}".to_string(),
            })
        );
    }

    #[test]
    fn validate_workflow_inputs_ai_agent_validation_and_defaults() {
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[make_step_input("ai_agent")]).unwrap_err(),
            "AI Agent step 1 configuration is missing"
        );

        let mut blank_agent = make_step_input("ai_agent");
        blank_agent.config = Some(AiAgentConfig {
            agent: "  ".to_string(),
            model: None,
            effort: None,
            permission_mode: String::new(),
            sandbox: false,
            interactive: false,
            prompt: "Do work".to_string(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[blank_agent]).unwrap_err(),
            "AI Agent step 1 must select an agent"
        );

        let mut blank_prompt = make_step_input("ai_agent");
        blank_prompt.config = Some(AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: String::new(),
            sandbox: false,
            interactive: false,
            prompt: "   ".to_string(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[blank_prompt]).unwrap_err(),
            "AI Agent step 1 prompt cannot be empty"
        );

        let mut valid = make_step_input("ai_agent");
        valid.label = Some("  Implement  ".to_string());
        valid.config = Some(AiAgentConfig {
            agent: " claude ".to_string(),
            model: Some("   ".to_string()),
            effort: Some(" high ".to_string()),
            permission_mode: "  ".to_string(),
            sandbox: false,
            interactive: true,
            prompt: "  Fix {key}  ".to_string(),
        });
        let (_, _, steps) = validate_workflow_inputs("WF", "b/{key}", &[valid]).unwrap();
        let cfg = steps[0].config.as_ref().unwrap();
        assert_eq!(cfg.agent, "claude");
        assert_eq!(cfg.model, None);
        assert_eq!(cfg.effort.as_deref(), Some("high"));
        assert_eq!(cfg.permission_mode, "default");
        assert!(cfg.interactive);
        assert_eq!(cfg.prompt, "Fix {key}");
        assert_eq!(steps[0].command, "Claude Code (high effort, interactive)");
        assert_eq!(steps[0].label.as_deref(), Some("Implement"));
    }

    #[test]
    fn validate_workflow_inputs_github_mcp_allowlist_and_extra_args_json() {
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[make_step_input("github_mcp")])
                .unwrap_err(),
            "GitHub MCP step 1 configuration is missing"
        );

        let base_gh = GithubMcpStepConfig {
            tool: "delete_repo".to_string(),
            owner: None,
            repo: None,
            title: None,
            body: None,
            head: None,
            base: None,
            draft: None,
            pull_number: None,
            issue_number: None,
            event: None,
            workflow_id: None,
            ref_name: None,
            run_id: None,
            job_id: None,
            extra_args_json: None,
        };

        let mut disallowed = make_step_input("github_mcp");
        disallowed.github_config = Some(base_gh.clone());
        let err = validate_workflow_inputs("WF", "b/{key}", &[disallowed]).unwrap_err();
        assert!(err.contains("not in the allowed tool list"));

        let mut malformed_json = make_step_input("github_mcp");
        malformed_json.github_config = Some(GithubMcpStepConfig {
            tool: "pull_request_read".to_string(),
            extra_args_json: Some("{bad".to_string()),
            ..base_gh.clone()
        });
        let err = validate_workflow_inputs("WF", "b/{key}", &[malformed_json]).unwrap_err();
        assert!(err.contains("extra JSON args invalid"));

        for non_obj in ["[1, 2]", "\"x\"", "42", "null"] {
            let mut s = make_step_input("github_mcp");
            s.github_config = Some(GithubMcpStepConfig {
                tool: "pull_request_read".to_string(),
                extra_args_json: Some(non_obj.to_string()),
                ..base_gh.clone()
            });
            let err = validate_workflow_inputs("WF", "b/{key}", &[s]).unwrap_err();
            assert!(err.contains("must be a JSON object"));
        }

        let mut whitespace_extra = make_step_input("github_mcp");
        whitespace_extra.github_config = Some(GithubMcpStepConfig {
            tool: " pull_request_read ".to_string(),
            owner: Some("  octocat  ".to_string()),
            repo: Some("   ".to_string()),
            extra_args_json: Some("   ".to_string()),
            ..base_gh.clone()
        });
        let (_, _, steps) = validate_workflow_inputs("WF", "b/{key}", &[whitespace_extra]).unwrap();
        let cfg = steps[0].github_config.as_ref().unwrap();
        assert_eq!(cfg.tool, "pull_request_read");
        assert_eq!(cfg.owner.as_deref(), Some("octocat"));
        assert_eq!(cfg.repo, None);
        assert_eq!(cfg.extra_args_json, None);

        let mut valid_obj = make_step_input("github_mcp");
        valid_obj.github_config = Some(GithubMcpStepConfig {
            tool: "create_pull_request".to_string(),
            owner: Some(" org ".to_string()),
            repo: Some(" app ".to_string()),
            extra_args_json: Some(" {\"draft\":true} ".to_string()),
            ..base_gh
        });
        let (_, _, steps) = validate_workflow_inputs("WF", "b/{key}", &[valid_obj]).unwrap();
        let cfg = steps[0].github_config.as_ref().unwrap();
        assert_eq!(cfg.extra_args_json.as_deref(), Some("{\"draft\":true}"));
        assert_eq!(
            steps[0].command,
            "GitHub MCP: Create Pull Request (org/app)"
        );
    }

    #[test]
    fn validate_workflow_inputs_commit_push_and_create_pr_rules() {
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[make_step_input("commit_push")])
                .unwrap_err(),
            "Commit & Push step 1 configuration is missing"
        );

        let mut blank_tpl = make_step_input("commit_push");
        blank_tpl.commit_push_config = Some(CommitPushStepConfig {
            message_template: "  ".to_string(),
            summary_prompt: None,
            agent: "claude".to_string(),
            model: None,
            effort: None,
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[blank_tpl]).unwrap_err(),
            "Commit & Push step 1 commit message format cannot be empty"
        );

        let mut ai_no_agent = make_step_input("commit_push");
        ai_no_agent.commit_push_config = Some(CommitPushStepConfig {
            message_template: "{key}: {ai_summary}".to_string(),
            summary_prompt: None,
            agent: "  ".to_string(),
            model: None,
            effort: None,
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[ai_no_agent]).unwrap_err(),
            "Commit & Push step 1 must select an AI agent when using {ai_summary}"
        );

        let mut static_no_agent = make_step_input("commit_push");
        static_no_agent.commit_push_config = Some(CommitPushStepConfig {
            message_template: " {key}: static ".to_string(),
            summary_prompt: Some("  ".to_string()),
            agent: " ".to_string(),
            model: Some("  ".to_string()),
            effort: None,
        });
        let (_, _, steps) = validate_workflow_inputs("WF", "b/{key}", &[static_no_agent]).unwrap();
        let cp_cfg = steps[0].commit_push_config.as_ref().unwrap();
        assert_eq!(cp_cfg.agent, "local");
        assert_eq!(cp_cfg.message_template, "{key}: static");
        assert_eq!(cp_cfg.summary_prompt, None);
        assert_eq!(steps[0].command, "Commit & Push (static message)");

        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[make_step_input("create_pull_request")])
                .unwrap_err(),
            "Create Pull Request step 1 configuration is missing"
        );

        let mut pr_no_agent = make_step_input("create_pull_request");
        pr_no_agent.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some("PR.md".to_string()),
            custom_template: String::new(),
            prompt: String::new(),
            agent: " ".to_string(),
            model: None,
            effort: None,
            base_branch: None,
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[pr_no_agent]).unwrap_err(),
            "Create Pull Request step 1 must select an Agent or LLM"
        );

        let mut pr_empty_tpl = make_step_input("create_pull_request");
        pr_empty_tpl.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some("   ".to_string()),
            custom_template: "  ".to_string(),
            prompt: String::new(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: None,
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[pr_empty_tpl]).unwrap_err(),
            "Create Pull Request step 1 custom template cannot be empty"
        );

        let mut pr_with_path = make_step_input("create_pull_request");
        pr_with_path.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(" .github/PR.md ".to_string()),
            custom_template: "  ".to_string(),
            prompt: "  ".to_string(),
            agent: " local ".to_string(),
            model: Some(" qwen ".to_string()),
            effort: None,
            base_branch: Some(" develop ".to_string()),
            draft: true,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        let (_, _, steps) = validate_workflow_inputs("WF", "b/{key}", &[pr_with_path]).unwrap();
        let pr_cfg = steps[0].create_pr_config.as_ref().unwrap();
        assert_eq!(pr_cfg.template_path.as_deref(), Some(".github/PR.md"));
        assert_eq!(pr_cfg.custom_template, "");
        assert_eq!(pr_cfg.prompt, "");
        assert_eq!(steps[0].command, "Create PR (Draft -> develop, Local LLM)");
    }

    #[test]
    fn validate_workflow_inputs_js_script_and_js_install_rules() {
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[make_step_input("js_script")]).unwrap_err(),
            "JS script step 1 configuration is missing"
        );

        let mut bad_pm = make_step_input("js_script");
        bad_pm.js_script_config = Some(JsScriptStepConfig {
            package_manager: "yarn".to_string(),
            script: "build".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[bad_pm]).unwrap_err(),
            "JS script step 1 package manager must be npm or pnpm"
        );

        let mut blank_script = make_step_input("js_script");
        blank_script.js_script_config = Some(JsScriptStepConfig {
            package_manager: "npm".to_string(),
            script: "  ".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[blank_script]).unwrap_err(),
            "JS script step 1 must select a script"
        );

        let mut traversal = make_step_input("js_script");
        traversal.js_script_config = Some(JsScriptStepConfig {
            package_manager: "pnpm".to_string(),
            script: "test".to_string(),
            cwd: "../out".to_string(),
            args: String::new(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[traversal]).unwrap_err(),
            "JS script step 1 cwd must be a relative path inside the project"
        );

        let mut valid_js = make_step_input("js_script");
        valid_js.js_script_config = Some(JsScriptStepConfig {
            package_manager: " pnpm ".to_string(),
            script: " test:unit ".to_string(),
            cwd: " apps\\web\\ ".to_string(),
            args: " --watch=false ".to_string(),
        });
        let mut valid_install = make_step_input("js_install");
        valid_install.js_install_config = Some(JsInstallStepConfig {
            package_manager: " pnpm ".to_string(),
            cwd: " ".to_string(),
            args: " --frozen-lockfile ".to_string(),
        });

        let (_, _, steps) =
            validate_workflow_inputs("WF", "b/{key}", &[valid_js, valid_install]).unwrap();
        let js_cfg = steps[0].js_script_config.as_ref().unwrap();
        assert_eq!(js_cfg.package_manager, "pnpm");
        assert_eq!(js_cfg.script, "test:unit");
        assert_eq!(js_cfg.cwd, "apps/web");
        assert_eq!(js_cfg.args, "--watch=false");
        assert_eq!(
            steps[0].command,
            "pnpm run test:unit --watch=false (in apps/web)"
        );

        let install_cfg = steps[1].js_install_config.as_ref().unwrap();
        assert_eq!(install_cfg.package_manager, "pnpm");
        assert_eq!(install_cfg.cwd, ".");
        assert_eq!(install_cfg.args, "--frozen-lockfile");
        assert_eq!(steps[1].command, "pnpm install --frozen-lockfile");

        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[make_step_input("js_install")])
                .unwrap_err(),
            "JS install step 1 configuration is missing"
        );
        let mut bad_install_pm = make_step_input("js_install");
        bad_install_pm.js_install_config = Some(JsInstallStepConfig {
            package_manager: "".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[bad_install_pm]).unwrap_err(),
            "JS install step 1 package manager must be npm or pnpm"
        );
        let mut bad_install_cwd = make_step_input("js_install");
        bad_install_cwd.js_install_config = Some(JsInstallStepConfig {
            package_manager: "npm".to_string(),
            cwd: "/etc".to_string(),
            args: String::new(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "b/{key}", &[bad_install_cwd]).unwrap_err(),
            "JS install step 1 cwd must be a relative path inside the project"
        );
    }

    #[test]
    fn normalize_relative_cwd_valid_traversal_and_absolute_cases() {
        for valid_root in ["", "   ", ".", "./"] {
            assert_eq!(
                normalize_relative_cwd(valid_root, "JS script step", 1).unwrap(),
                "."
            );
        }
        for valid_web in ["apps/web", "apps/web/", "apps\\web", "apps\\web\\"] {
            assert_eq!(
                normalize_relative_cwd(valid_web, "JS script step", 1).unwrap(),
                "apps/web"
            );
        }
        assert_eq!(
            normalize_relative_cwd("apps/..foo", "JS script step", 1).unwrap(),
            "apps/..foo"
        );
        assert_eq!(
            normalize_relative_cwd("./apps/web/", "JS script step", 1).unwrap(),
            "./apps/web"
        );
        assert_eq!(
            normalize_relative_cwd("a/./b", "JS script step", 1).unwrap(),
            "a/./b"
        );
        assert_eq!(
            normalize_relative_cwd("...", "JS script step", 1).unwrap(),
            "..."
        );

        for invalid in [
            "/",
            "///",
            "/etc/passwd",
            "\\etc\\passwd",
            "..",
            "../a",
            "apps/../a",
            "apps\\..\\a",
            "/..",
        ] {
            let err = normalize_relative_cwd(invalid, "JS script step", 1).unwrap_err();
            assert_eq!(
                err,
                "JS script step 2 cwd must be a relative path inside the project"
            );
        }
    }

    #[test]
    fn validate_workflow_inputs_multi_step_index_and_ai_agent_slack_notification() {
        let mut step1 = make_step_input("ai_agent");
        step1.config = Some(AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: "default".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Analyze".to_string(),
        });
        step1.slack_notification = Some(SlackNotificationConfig {
            channel_id: " C123 ".to_string(),
            message_template: " Done {issue_key} ".to_string(),
        });

        let mut step2 = make_step_input("script");
        step2.command = "cargo test".to_string();

        let mut step3 = make_step_input("script");
        step3.command = "   ".to_string();

        assert_eq!(
            validate_workflow_inputs(
                "Multi",
                "feat/{key}",
                &[step1.clone(), step2.clone(), step3]
            )
            .unwrap_err(),
            "Script step 3 command cannot be empty"
        );

        let mut bad_slack_step2 = step2.clone();
        bad_slack_step2.slack_notification = Some(SlackNotificationConfig {
            channel_id: "  ".to_string(),
            message_template: "ok".to_string(),
        });
        assert_eq!(
            validate_workflow_inputs("Multi", "feat/{key}", &[step1.clone(), bad_slack_step2])
                .unwrap_err(),
            "Step 2 Slack notification channel ID cannot be empty"
        );

        let (_, _, normalized) =
            validate_workflow_inputs("Multi", "feat/{key}", &[step1, step2]).unwrap();
        assert_eq!(
            normalized[0].slack_notification,
            Some(SlackNotificationConfig {
                channel_id: "C123".to_string(),
                message_template: "Done {issue_key}".to_string(),
            })
        );
    }

    #[test]
    fn validate_workflow_inputs_validates_pr_review_sub_workflow_and_rejects_github_mcp() {
        let mut sub_script = make_step_input("script");
        sub_script.label = Some("  Run tests  ".to_string());
        sub_script.command = "  pnpm test  ".to_string();

        let mut pr_step = make_step_input("create_pull_request");
        pr_step.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(".github/PR.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: vec![sub_script],
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });

        let (_, _, normalized) =
            validate_workflow_inputs("PR Flow", "feat/{key}", &[pr_step.clone()]).unwrap();
        let pr_cfg = normalized[0].create_pr_config.as_ref().unwrap();
        assert_eq!(pr_cfg.review_sub_workflow.len(), 1);
        assert_eq!(
            pr_cfg.review_sub_workflow[0].label.as_deref(),
            Some("Run tests")
        );
        assert_eq!(pr_cfg.review_sub_workflow[0].command, "pnpm test");

        // Nested create_pull_request inside review_sub_workflow is rejected.
        let mut nested_pr = pr_step.clone();
        nested_pr
            .create_pr_config
            .as_mut()
            .unwrap()
            .review_sub_workflow = vec![pr_step.clone()];
        assert!(
            validate_workflow_inputs("PR Flow", "feat/{key}", &[nested_pr])
                .unwrap_err()
                .contains("cannot be a Create Pull Request step")
        );

        // github_mcp steps do not support sub-workflows.
        let mut gh_step = make_step_input("github_mcp");
        gh_step.github_config = Some(GithubMcpStepConfig {
            tool: "create_pull_request".to_string(),
            owner: None,
            repo: None,
            title: None,
            body: None,
            head: None,
            base: None,
            draft: None,
            pull_number: None,
            issue_number: None,
            event: None,
            workflow_id: None,
            ref_name: None,
            run_id: None,
            job_id: None,
            extra_args_json: None,
        });
        gh_step.create_pr_config = pr_step.create_pr_config;
        assert_eq!(
            validate_workflow_inputs("GH Flow", "feat/{key}", &[gh_step]).unwrap_err(),
            "GitHub MCP step 1 does not support sub-workflows"
        );

        // PrReviewStepConfig infers STEP_TYPE_PR_REVIEW.
        let review_cfg = PrReviewStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            github_review_id: 9001,
            review_type: REVIEW_TYPE_REQUEST_CHANGES.to_string(),
            reviewer_login: "alice".to_string(),
            review_body: "Please fix edge case".to_string(),
            comments: vec![PrReviewComment {
                id: 55,
                author: "alice".to_string(),
                body: "Handle None here".to_string(),
                path: Some("src/main.rs".to_string()),
                line: Some(42),
                diff_hunk: None,
                created_at: None,
                html_url: None,
            }],
            comment_count: 1,
            submitted_at: Some("2026-12-01T12:00:00Z".to_string()),
            html_url: Some("https://github.com/org/repo/pull/1#pullrequestreview-9001".to_string()),
        };
        let raw = serde_json::to_string(&review_cfg).unwrap();
        assert_eq!(infer_step_type_from_config(Some(&raw)), STEP_TYPE_PR_REVIEW);
    }

    #[test]
    fn validate_workflow_inputs_validates_and_normalizes_issue_update() {
        let mut step = make_step_input("script");
        step.command = "pnpm test".to_string();
        step.issue_update = Some(IssueUpdateConfig {
            status: "  In Progress  ".to_string(),
            assign_to_me: true,
            skip_if_failed: true,
            status_condition: " COMPLETED ".to_string(),
        });

        let (_, _, normalized) = validate_workflow_inputs("WF", "feat/{key}", &[step]).unwrap();
        assert_eq!(
            normalized[0].issue_update,
            Some(IssueUpdateConfig {
                status: "In Progress".to_string(),
                assign_to_me: true,
                skip_if_failed: true,
                status_condition: "completed".to_string(),
            })
        );

        let mut bad_status = make_step_input("script");
        bad_status.command = "pnpm test".to_string();
        bad_status.issue_update = Some(IssueUpdateConfig {
            status: "   ".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: String::new(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "feat/{key}", &[bad_status]).unwrap_err(),
            "Step 1 issue update target status cannot be empty"
        );

        let mut bad_cond = make_step_input("script");
        bad_cond.command = "pnpm test".to_string();
        bad_cond.issue_update = Some(IssueUpdateConfig {
            status: "closed".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: "in_progress".to_string(),
        });
        assert!(
            validate_workflow_inputs("WF", "feat/{key}", &[bad_cond])
                .unwrap_err()
                .contains("issue update status condition must be empty, 'completed', or 'failed'")
        );
    }

    #[test]
    fn validate_workflow_inputs_supports_standalone_issue_update_and_rejects_in_sub_workflows() {
        let mut step = make_step_input(STEP_TYPE_ISSUE_UPDATE);
        step.label = Some("  Move to In Review  ".to_string());
        step.issue_update = Some(IssueUpdateConfig {
            status: "  In Review  ".to_string(),
            assign_to_me: true,
            skip_if_failed: true,
            status_condition: " COMPLETED ".to_string(),
        });

        let (_, _, normalized) = validate_workflow_inputs("WF", "feat/{key}", &[step]).unwrap();
        assert_eq!(normalized[0].step_type, STEP_TYPE_ISSUE_UPDATE);
        assert_eq!(normalized[0].label.as_deref(), Some("Move to In Review"));
        assert_eq!(normalized[0].command, "Issue → In Review");
        assert_eq!(
            normalized[0].issue_update,
            Some(IssueUpdateConfig {
                status: "In Review".to_string(),
                assign_to_me: true,
                skip_if_failed: true,
                status_condition: "completed".to_string(),
            })
        );

        let missing_cfg = make_step_input(STEP_TYPE_ISSUE_UPDATE);
        assert_eq!(
            validate_workflow_inputs("WF", "feat/{key}", &[missing_cfg]).unwrap_err(),
            "Issue Update step 1 configuration is missing"
        );

        let mut bad_status = make_step_input(STEP_TYPE_ISSUE_UPDATE);
        bad_status.issue_update = Some(IssueUpdateConfig {
            status: "   ".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: String::new(),
        });
        assert_eq!(
            validate_workflow_inputs("WF", "feat/{key}", &[bad_status]).unwrap_err(),
            "Issue Update step 1 issue update target status cannot be empty"
        );

        let mut bad_cond = make_step_input(STEP_TYPE_ISSUE_UPDATE);
        bad_cond.issue_update = Some(IssueUpdateConfig {
            status: "Done".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: "pending".to_string(),
        });
        assert!(
            validate_workflow_inputs("WF", "feat/{key}", &[bad_cond])
                .unwrap_err()
                .contains("issue update status condition must be empty, 'completed', or 'failed'")
        );

        let mut standalone_in_sub = make_step_input(STEP_TYPE_ISSUE_UPDATE);
        standalone_in_sub.issue_update = Some(IssueUpdateConfig {
            status: "Done".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: String::new(),
        });

        let mut pr_review = make_step_input("create_pull_request");
        pr_review.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(".github/PR.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: vec![standalone_in_sub.clone()],
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        assert_eq!(
            validate_workflow_inputs("WF", "feat/{key}", &[pr_review]).unwrap_err(),
            "Create Pull Request step 1 review sub-workflow: Sub-workflow step 1 cannot be an Issue Update step"
        );

        let mut pr_conflict = make_step_input("create_pull_request");
        pr_conflict.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(".github/PR.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: vec![standalone_in_sub.clone()],
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        assert_eq!(
            validate_workflow_inputs("WF", "feat/{key}", &[pr_conflict]).unwrap_err(),
            "Create Pull Request step 1 conflict sub-workflow: Sub-workflow step 1 cannot be an Issue Update step"
        );

        let mut pr_manual = make_step_input("create_pull_request");
        pr_manual.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(".github/PR.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: vec![ManualSubWorkflowConfig {
                id: "sync".to_string(),
                name: "Sync".to_string(),
                steps: vec![standalone_in_sub],
            }],
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        assert_eq!(
            validate_workflow_inputs("WF", "feat/{key}", &[pr_manual]).unwrap_err(),
            "Create Pull Request step 1 manual sub-workflow 1: Sub-workflow step 1 cannot be an Issue Update step"
        );
    }

    #[test]
    fn validate_workflow_inputs_validates_manual_sub_workflows_and_name_rules() {
        let mut sub_script = make_step_input("script");
        sub_script.label = Some("  Run lint  ".to_string());
        sub_script.command = "  pnpm lint  ".to_string();

        let mut pr_single = make_step_input("create_pull_request");
        pr_single.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(".github/PR.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: vec![ManualSubWorkflowConfig {
                id: "  ".to_string(),
                name: "   ".to_string(),
                steps: vec![sub_script.clone()],
            }],
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });

        let (_, _, normalized) =
            validate_workflow_inputs("PR Flow", "feat/{key}", &[pr_single.clone()]).unwrap();
        let pr_cfg = normalized[0].create_pr_config.as_ref().unwrap();
        assert_eq!(pr_cfg.manual_sub_workflows.len(), 1);
        assert_eq!(pr_cfg.manual_sub_workflows[0].id, "manual_1");
        assert_eq!(pr_cfg.manual_sub_workflows[0].name, "");
        assert_eq!(pr_cfg.manual_sub_workflows[0].steps[0].command, "pnpm lint");

        let mut pr_multi_empty = pr_single.clone();
        pr_multi_empty
            .create_pr_config
            .as_mut()
            .unwrap()
            .manual_sub_workflows = vec![
            ManualSubWorkflowConfig {
                id: "m1".to_string(),
                name: "Fix Lint".to_string(),
                steps: vec![sub_script.clone()],
            },
            ManualSubWorkflowConfig {
                id: "m2".to_string(),
                name: "   ".to_string(),
                steps: vec![sub_script.clone()],
            },
        ];
        let err = validate_workflow_inputs("PR Flow", "feat/{key}", &[pr_multi_empty]).unwrap_err();
        assert!(
            err.contains("manual sub-workflow 2 name cannot be empty"),
            "unexpected err: {err}"
        );

        let mut pr_multi_valid = pr_single.clone();
        pr_multi_valid
            .create_pr_config
            .as_mut()
            .unwrap()
            .manual_sub_workflows = vec![
            ManualSubWorkflowConfig {
                id: "dup".to_string(),
                name: "  Fix Lint  ".to_string(),
                steps: vec![sub_script.clone()],
            },
            ManualSubWorkflowConfig {
                id: "dup".to_string(),
                name: "  Add Tests  ".to_string(),
                steps: vec![sub_script],
            },
        ];
        let (_, _, norm_multi) =
            validate_workflow_inputs("PR Flow", "feat/{key}", &[pr_multi_valid]).unwrap();
        let multi_cfg = norm_multi[0].create_pr_config.as_ref().unwrap();
        assert_eq!(multi_cfg.manual_sub_workflows[0].id, "dup");
        assert_eq!(multi_cfg.manual_sub_workflows[0].name, "Fix Lint");
        assert_eq!(multi_cfg.manual_sub_workflows[1].id, "dup_2");
        assert_eq!(multi_cfg.manual_sub_workflows[1].name, "Add Tests");

        let mut nested_pr = pr_single.clone();
        nested_pr
            .create_pr_config
            .as_mut()
            .unwrap()
            .manual_sub_workflows[0]
            .steps = vec![pr_single];
        assert!(
            validate_workflow_inputs("PR Flow", "feat/{key}", &[nested_pr])
                .unwrap_err()
                .contains("cannot be a Create Pull Request step")
        );

        let manual_step_cfg = PrManualStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            manual_run_id: 1,
            sub_workflow_id: "manual_1".to_string(),
            sub_workflow_name: "Fix Lint".to_string(),
            prompt: "Please fix lint warnings".to_string(),
            triggered_at: Some("2026-12-08T14:00:00Z".to_string()),
        };
        let raw = serde_json::to_string(&manual_step_cfg).unwrap();
        assert_eq!(infer_step_type_from_config(Some(&raw)), STEP_TYPE_PR_MANUAL);
    }

    #[test]
    fn makefile_step_validation_and_normalization() {
        let missing = make_step_input("makefile");
        assert_eq!(
            validate_workflow_inputs("Go CI", "feat/{key}", &[missing]).unwrap_err(),
            "Makefile step 1 configuration is missing"
        );

        for bad_path in [
            "../Makefile",
            "services/../../Makefile",
            "/etc/Makefile",
            "services/./Makefile",
            "C:\\Makefile",
        ] {
            let mut s = make_step_input("makefile");
            s.makefile_config = Some(MakefileStepConfig {
                makefile_path: bad_path.to_string(),
                target: "test".to_string(),
                args: String::new(),
            });
            let err = validate_workflow_inputs("Go CI", "feat/{key}", &[s]).unwrap_err();
            assert!(
                err.contains("Makefile path must be a relative path inside the project"),
                "unexpected error for {bad_path:?}: {err}"
            );
        }

        for empty_path in ["", "   ", ".", "services/api/"] {
            let mut s = make_step_input("makefile");
            s.makefile_config = Some(MakefileStepConfig {
                makefile_path: empty_path.to_string(),
                target: "test".to_string(),
                args: String::new(),
            });
            let err = validate_workflow_inputs("Go CI", "feat/{key}", &[s]).unwrap_err();
            assert!(
                err.contains("Makefile path cannot be empty"),
                "unexpected error for {empty_path:?}: {err}"
            );
        }

        let mut empty_target = make_step_input("makefile");
        empty_target.makefile_config = Some(MakefileStepConfig {
            makefile_path: "Makefile".to_string(),
            target: "   ".to_string(),
            args: String::new(),
        });
        assert_eq!(
            validate_workflow_inputs("Go CI", "feat/{key}", &[empty_target]).unwrap_err(),
            "Makefile step 1 must select a target"
        );

        let mut valid = make_step_input("makefile");
        valid.makefile_config = Some(MakefileStepConfig {
            makefile_path: "  ./services\\api\\makefile  ".to_string(),
            target: "  test  ".to_string(),
            args: "  -v  ".to_string(),
        });
        let (_, _, normalized) = validate_workflow_inputs("Go CI", "feat/{key}", &[valid]).unwrap();
        assert_eq!(
            normalized[0].command,
            "make -f makefile test -v (in services/api)"
        );
        assert_eq!(
            normalized[0].makefile_config,
            Some(MakefileStepConfig {
                makefile_path: "services/api/makefile".to_string(),
                target: "test".to_string(),
                args: "-v".to_string(),
            })
        );
    }

    #[test]
    fn validate_workflow_inputs_update_pr_description_scope_and_config() {
        let mut top_level = make_step_input(STEP_TYPE_UPDATE_PR_DESCRIPTION);
        top_level.update_pr_description_config = Some(UpdatePrDescriptionStepConfig {
            prompt: "Update summary".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: None,
        });
        assert_eq!(
            validate_workflow_inputs("Main WF", "feat/{key}", &[top_level]).unwrap_err(),
            "Step 1 (Update PR Description) can only be used inside a PR sub-workflow"
        );

        let missing_cfg = make_step_input(STEP_TYPE_UPDATE_PR_DESCRIPTION);
        let mut pr_with_missing = make_step_input("create_pull_request");
        pr_with_missing.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "{summary}".to_string(),
            prompt: "Summarize".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: vec![missing_cfg],
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        assert!(
            validate_workflow_inputs("WF", "feat/{key}", &[pr_with_missing])
                .unwrap_err()
                .contains("Update PR Description step 1 configuration is missing")
        );

        let mut empty_agent = make_step_input(STEP_TYPE_UPDATE_PR_DESCRIPTION);
        empty_agent.update_pr_description_config = Some(UpdatePrDescriptionStepConfig {
            prompt: "Update".to_string(),
            agent: "   ".to_string(),
            model: None,
            effort: None,
            base_branch: None,
        });
        let mut pr_with_empty_agent = make_step_input("create_pull_request");
        pr_with_empty_agent.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "{summary}".to_string(),
            prompt: "Summarize".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: vec![ManualSubWorkflowConfig {
                id: "update_pr".to_string(),
                name: "Update PR".to_string(),
                steps: vec![empty_agent],
            }],
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        assert!(
            validate_workflow_inputs("WF", "feat/{key}", &[pr_with_empty_agent])
                .unwrap_err()
                .contains("Update PR Description step 1 must select an Agent or LLM")
        );

        let mut valid_review_sub = make_step_input(STEP_TYPE_UPDATE_PR_DESCRIPTION);
        valid_review_sub.label = Some("  Refresh PR body  ".to_string());
        valid_review_sub.update_pr_description_config = Some(UpdatePrDescriptionStepConfig {
            prompt: "  Keep template sections and update changes.  ".to_string(),
            agent: " claude ".to_string(),
            model: Some(" claude-sonnet-4-5 ".to_string()),
            effort: Some("  ".to_string()),
            base_branch: Some("  main  ".to_string()),
        });

        let mut valid_manual_sub = make_step_input(STEP_TYPE_UPDATE_PR_DESCRIPTION);
        valid_manual_sub.update_pr_description_config = Some(UpdatePrDescriptionStepConfig {
            prompt: String::new(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: None,
        });

        let mut valid_pr = make_step_input("create_pull_request");
        valid_pr.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "{summary}".to_string(),
            prompt: "Summarize".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: vec![valid_review_sub],
            manual_sub_workflows: vec![ManualSubWorkflowConfig {
                id: "sync_pr".to_string(),
                name: "Sync PR".to_string(),
                steps: vec![valid_manual_sub],
            }],
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });

        let (_, _, normalized) =
            validate_workflow_inputs("PR WF", "feat/{key}", &[valid_pr]).unwrap();
        let pr_cfg = normalized[0].create_pr_config.as_ref().unwrap();
        let rev_step = &pr_cfg.review_sub_workflow[0];
        assert_eq!(rev_step.step_type, STEP_TYPE_UPDATE_PR_DESCRIPTION);
        assert_eq!(rev_step.label.as_deref(), Some("Refresh PR body"));
        assert_eq!(
            rev_step.command,
            "Update PR Description (Claude Code, claude-sonnet-4-5)"
        );
        assert_eq!(
            rev_step.update_pr_description_config,
            Some(UpdatePrDescriptionStepConfig {
                prompt: "Keep template sections and update changes.".to_string(),
                agent: "claude".to_string(),
                model: Some("claude-sonnet-4-5".to_string()),
                effort: None,
                base_branch: Some("main".to_string()),
            })
        );
        assert_eq!(
            pr_cfg.manual_sub_workflows[0].steps[0].command,
            "Update PR Description (Local LLM)"
        );
    }

    #[test]
    fn validate_workflow_inputs_retry_limit_defaults_and_validation() {
        let mut script_default = make_step_input("script");
        script_default.command = "cargo test".to_string();

        let mut js_custom = make_step_input("js_script");
        js_custom.js_script_config = Some(JsScriptStepConfig {
            package_manager: "pnpm".to_string(),
            script: "test".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        js_custom.retry_limit = Some(serde_json::json!(5));

        let mut mk_zero = make_step_input("makefile");
        mk_zero.makefile_config = Some(MakefileStepConfig {
            makefile_path: "Makefile".to_string(),
            target: "test".to_string(),
            args: String::new(),
        });
        mk_zero.retry_limit = Some(serde_json::json!(0));

        let (_, _, normalized) = validate_workflow_inputs(
            "Retry WF",
            "feat/{key}",
            &[script_default, js_custom, mk_zero],
        )
        .unwrap();
        assert_eq!(normalized[0].retry_limit, Some(serde_json::json!(3)));
        assert_eq!(normalized[1].retry_limit, Some(serde_json::json!(5)));
        assert_eq!(normalized[2].retry_limit, Some(serde_json::json!(0)));

        let mut negative = make_step_input("script");
        negative.command = "echo test".to_string();
        negative.retry_limit = Some(serde_json::json!(-1));
        let err = validate_workflow_inputs("WF", "b/{key}", &[negative]).unwrap_err();
        assert!(err.contains("cannot be negative"), "got: {err}");

        for bad_val in [
            serde_json::json!(1.5),
            serde_json::json!("3"),
            serde_json::json!(true),
            serde_json::json!({"limit": 2}),
        ] {
            let mut bad = make_step_input("js_script");
            bad.js_script_config = Some(JsScriptStepConfig {
                package_manager: "npm".to_string(),
                script: "lint".to_string(),
                cwd: ".".to_string(),
                args: String::new(),
            });
            bad.retry_limit = Some(bad_val.clone());
            let err = validate_workflow_inputs("WF", "b/{key}", &[bad]).unwrap_err();
            assert!(
                err.contains("must be a non-negative integer"),
                "unexpected error for {bad_val}: {err}"
            );
        }

        let mut null_limit = make_step_input("script");
        null_limit.command = "echo ok".to_string();
        null_limit.retry_limit = Some(serde_json::Value::Null);
        let (_, _, normalized_null) =
            validate_workflow_inputs("WF", "b/{key}", &[null_limit]).unwrap();
        assert_eq!(normalized_null[0].retry_limit, Some(serde_json::json!(3)));

        let mut overflow = make_step_input("script");
        overflow.command = "echo ok".to_string();
        overflow.retry_limit = Some(serde_json::json!(u64::from(u32::MAX) + 1));
        let err = validate_workflow_inputs("WF", "b/{key}", &[overflow]).unwrap_err();
        assert!(err.contains("too large"), "got: {err}");
    }

    #[test]
    fn validate_workflow_inputs_failure_sub_workflow_attachment_and_scope() {
        let mut fix_agent = make_step_input("ai_agent");
        fix_agent.label = Some("Fix failure".to_string());
        fix_agent.config = Some(AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: "default".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Fix error:\n{script_output}".to_string(),
        });

        let mut script_step = make_step_input("script");
        script_step.command = "cargo test".to_string();
        script_step.retry_limit = Some(serde_json::json!(2));
        script_step.failure_sub_workflow = vec![fix_agent.clone()];

        let mut js_step = make_step_input("js_script");
        js_step.js_script_config = Some(JsScriptStepConfig {
            package_manager: "pnpm".to_string(),
            script: "test".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        js_step.failure_sub_workflow = vec![fix_agent.clone()];

        let mut mk_step = make_step_input("makefile");
        mk_step.makefile_config = Some(MakefileStepConfig {
            makefile_path: "Makefile".to_string(),
            target: "check".to_string(),
            args: String::new(),
        });
        mk_step.failure_sub_workflow = vec![fix_agent.clone()];

        let (_, _, normalized) =
            validate_workflow_inputs("WF", "b/{key}", &[script_step, js_step, mk_step]).unwrap();
        assert_eq!(normalized[0].failure_sub_workflow.len(), 1);
        assert_eq!(normalized[1].failure_sub_workflow.len(), 1);
        assert_eq!(normalized[2].failure_sub_workflow.len(), 1);

        let mut bad_ai = fix_agent.clone();
        bad_ai.failure_sub_workflow = vec![fix_agent.clone()];
        assert!(
            validate_workflow_inputs("WF", "b/{key}", &[bad_ai])
                .unwrap_err()
                .contains("does not support failure sub-workflows")
        );

        let mut bad_install = make_step_input("js_install");
        bad_install.js_install_config = Some(JsInstallStepConfig {
            package_manager: "pnpm".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        bad_install.failure_sub_workflow = vec![fix_agent.clone()];
        assert!(
            validate_workflow_inputs("WF", "b/{key}", &[bad_install])
                .unwrap_err()
                .contains("does not support failure sub-workflows")
        );

        let mut inner_script = make_step_input("script");
        inner_script.command = "echo fix".to_string();
        inner_script.failure_sub_workflow = vec![fix_agent];
        let mut outer_script = make_step_input("script");
        outer_script.command = "cargo test".to_string();
        outer_script.failure_sub_workflow = vec![inner_script];
        assert!(
            validate_workflow_inputs("WF", "b/{key}", &[outer_script])
                .unwrap_err()
                .contains("cannot have its own failure sub-workflow")
        );

        let mut bad_update_pr = make_step_input(STEP_TYPE_UPDATE_PR_DESCRIPTION);
        bad_update_pr.update_pr_description_config = Some(UpdatePrDescriptionStepConfig {
            prompt: String::new(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: None,
        });
        let mut script_with_pr_update = make_step_input("script");
        script_with_pr_update.command = "cargo test".to_string();
        script_with_pr_update.failure_sub_workflow = vec![bad_update_pr];
        assert!(
            validate_workflow_inputs("WF", "b/{key}", &[script_with_pr_update])
                .unwrap_err()
                .contains("can only be used inside a PR sub-workflow")
        );

        let failure_cfg = serde_json::to_string(&FailureSubWorkflowStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            try_count: 1,
            retry_limit: 3,
            script_output: "error".to_string(),
        })
        .unwrap();
        assert_eq!(
            infer_step_type_from_config(Some(&failure_cfg)),
            STEP_TYPE_FAILURE_SUB_WORKFLOW
        );
        let slack_like_cfg = r#"{"parent_step_key":"workflow_step_1","channel_id":"C123"}"#;
        assert_ne!(
            infer_step_type_from_config(Some(slack_like_cfg)),
            STEP_TYPE_FAILURE_SUB_WORKFLOW
        );

        let mut nested_pr_script = make_step_input("script");
        nested_pr_script.command = "cargo test".to_string();
        let mut nested_fix = make_step_input("script");
        nested_fix.command = "echo fix".to_string();
        nested_pr_script.failure_sub_workflow = vec![nested_fix];
        let mut pr_step = make_step_input("create_pull_request");
        pr_step.create_pr_config = Some(CreatePullRequestStepConfig {
            agent: "local".to_string(),
            model: None,
            effort: None,
            template_path: None,
            custom_template: "## Summary".to_string(),
            prompt: String::new(),
            base_branch: None,
            draft: false,
            review_sub_workflow: vec![nested_pr_script],
            manual_sub_workflows: vec![],
            conflict_sub_workflow: vec![],
            merged_sub_workflow: vec![],
            action_failure_sub_workflow: None,
        });
        assert!(
            validate_workflow_inputs("WF", "b/{key}", &[pr_step])
                .unwrap_err()
                .contains("cannot have its own failure sub-workflow")
        );
    }

    #[test]
    fn validate_workflow_inputs_validates_conflict_sub_workflow_and_rejects_invalid_definitions() {
        let mut resolve_ai = make_step_input("ai_agent");
        resolve_ai.label = Some("  Resolve conflicts  ".to_string());
        resolve_ai.config = Some(AiAgentConfig {
            agent: " claude ".to_string(),
            model: Some(" sonnet ".to_string()),
            effort: None,
            permission_mode: "  ".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "  Resolve conflicts using {conflict_context}  ".to_string(),
        });

        let mut push_step = make_step_input("commit_push");
        push_step.commit_push_config = Some(CommitPushStepConfig {
            message_template: "chore: resolve merge conflicts".to_string(),
            summary_prompt: None,
            agent: "local".to_string(),
            model: None,
            effort: None,
        });

        let mut pr_step = make_step_input("create_pull_request");
        pr_step.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(".github/PR.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: vec![resolve_ai, push_step],
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });

        let (_, _, normalized) =
            validate_workflow_inputs("Conflict WF", "feat/{key}", &[pr_step.clone()]).unwrap();
        let pr_cfg = normalized[0].create_pr_config.as_ref().unwrap();
        assert_eq!(pr_cfg.conflict_sub_workflow.len(), 2);
        assert_eq!(
            pr_cfg.conflict_sub_workflow[0].label.as_deref(),
            Some("Resolve conflicts")
        );
        assert_eq!(
            pr_cfg.conflict_sub_workflow[0]
                .config
                .as_ref()
                .unwrap()
                .prompt,
            "Resolve conflicts using {conflict_context}"
        );
        assert_eq!(pr_cfg.conflict_sub_workflow[1].step_type, "commit_push");

        let mut nested_pr = pr_step.clone();
        nested_pr
            .create_pr_config
            .as_mut()
            .unwrap()
            .conflict_sub_workflow = vec![pr_step.clone()];
        let nested_err =
            validate_workflow_inputs("Conflict WF", "feat/{key}", &[nested_pr]).unwrap_err();
        assert!(
            nested_err.contains("conflict sub-workflow")
                && nested_err.contains("cannot be a Create Pull Request step"),
            "unexpected err: {nested_err}"
        );

        let mut empty_script = make_step_input("script");
        empty_script.command = "   ".to_string();
        let mut invalid_sub = pr_step.clone();
        invalid_sub
            .create_pr_config
            .as_mut()
            .unwrap()
            .conflict_sub_workflow = vec![empty_script];
        let invalid_err =
            validate_workflow_inputs("Conflict WF", "feat/{key}", &[invalid_sub]).unwrap_err();
        assert!(
            invalid_err.contains("conflict sub-workflow")
                && invalid_err.contains("Script step 1 command cannot be empty"),
            "unexpected err: {invalid_err}"
        );

        let mut gh_step = make_step_input("github_mcp");
        gh_step.github_config = Some(GithubMcpStepConfig {
            tool: "create_pull_request".to_string(),
            owner: None,
            repo: None,
            title: None,
            body: None,
            head: None,
            base: None,
            draft: None,
            pull_number: None,
            issue_number: None,
            event: None,
            workflow_id: None,
            ref_name: None,
            run_id: None,
            job_id: None,
            extra_args_json: None,
        });
        gh_step.create_pr_config = pr_step.create_pr_config;
        assert_eq!(
            validate_workflow_inputs("GH WF", "feat/{key}", &[gh_step]).unwrap_err(),
            "GitHub MCP step 1 does not support sub-workflows"
        );

        let conflict_cfg = PrConflictStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            conflict_run_id: 1,
            head_sha: "deadbeef".to_string(),
            base_branch: "main".to_string(),
            head_branch: "feat/x".to_string(),
            pr_url: "https://github.com/acme/web/pull/1".to_string(),
            pr_number: 1,
            pr_title: "Fix bug".to_string(),
            pr_body: String::new(),
            detected_at: None,
        };
        let raw = serde_json::to_string(&conflict_cfg).unwrap();
        assert_eq!(
            infer_step_type_from_config(Some(&raw)),
            STEP_TYPE_PR_CONFLICT
        );
    }

    #[test]
    fn validate_workflow_inputs_validates_merged_sub_workflow_allowed_steps_and_rejects_invalid() {
        let mut issue_step = make_step_input(STEP_TYPE_ISSUE_UPDATE);
        issue_step.label = Some("  Close issue  ".to_string());
        issue_step.issue_update = Some(IssueUpdateConfig {
            status: "  Done  ".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: String::new(),
        });

        let mut slack_step = make_step_input(STEP_TYPE_SLACK_NOTIFICATION);
        slack_step.label = Some("  Announce merge  ".to_string());
        slack_step.slack_notification = Some(SlackNotificationConfig {
            channel_id: "  C12345  ".to_string(),
            message_template: "  PR {pr_url} merged!  ".to_string(),
        });

        let mut script_step = make_step_input("script");
        script_step.label = Some("  Cleanup  ".to_string());
        script_step.command = "  echo merged  ".to_string();

        let mut ai_step = make_step_input(STEP_TYPE_AI_AGENT);
        ai_step.label = Some("  Post-merge notes  ".to_string());
        ai_step.config = Some(AiAgentConfig {
            agent: " claude ".to_string(),
            model: None,
            effort: None,
            permission_mode: String::new(),
            sandbox: false,
            interactive: false,
            prompt: "  Summarize merged PR {pr_url}  ".to_string(),
        });

        let mut pr_step = make_step_input("create_pull_request");
        pr_step.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(".github/PR.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: vec![issue_step, slack_step.clone(), script_step, ai_step],
            action_failure_sub_workflow: None,
        });

        let (_, _, normalized) =
            validate_workflow_inputs("Merged WF", "feat/{key}", &[pr_step.clone()]).unwrap();
        let pr_cfg = normalized[0].create_pr_config.as_ref().unwrap();
        assert_eq!(pr_cfg.merged_sub_workflow.len(), 4);
        assert_eq!(
            pr_cfg.merged_sub_workflow[0].step_type,
            STEP_TYPE_ISSUE_UPDATE
        );
        assert_eq!(
            pr_cfg.merged_sub_workflow[0]
                .issue_update
                .as_ref()
                .unwrap()
                .status,
            "Done"
        );
        assert_eq!(
            pr_cfg.merged_sub_workflow[1].step_type,
            STEP_TYPE_SLACK_NOTIFICATION
        );
        assert_eq!(
            pr_cfg.merged_sub_workflow[1]
                .slack_notification
                .as_ref()
                .unwrap()
                .channel_id,
            "C12345"
        );
        assert_eq!(
            pr_cfg.merged_sub_workflow[1]
                .slack_notification
                .as_ref()
                .unwrap()
                .message_template,
            "PR {pr_url} merged!"
        );
        assert_eq!(pr_cfg.merged_sub_workflow[2].step_type, "script");
        assert_eq!(pr_cfg.merged_sub_workflow[2].command, "echo merged");
        assert_eq!(pr_cfg.merged_sub_workflow[3].step_type, STEP_TYPE_AI_AGENT);

        for unsupported_type in [
            "commit_push",
            "github_mcp",
            "create_pull_request",
            "js_script",
            "js_install",
            STEP_TYPE_MAKEFILE,
            STEP_TYPE_UPDATE_PR_DESCRIPTION,
            "unknown_step",
        ] {
            let mut bad_pr = pr_step.clone();
            bad_pr
                .create_pr_config
                .as_mut()
                .unwrap()
                .merged_sub_workflow = vec![make_step_input(unsupported_type)];
            let err = validate_workflow_inputs("Merged WF", "feat/{key}", &[bad_pr]).unwrap_err();
            assert!(
                err.contains("merged sub-workflow")
                    && err.contains("unsupported step type")
                    && err.contains(unsupported_type),
                "expected clear error for {unsupported_type}, got: {err}"
            );
        }

        let mut bad_issue = make_step_input(STEP_TYPE_ISSUE_UPDATE);
        bad_issue.issue_update = Some(IssueUpdateConfig {
            status: "   ".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: String::new(),
        });
        let mut bad_pr = pr_step.clone();
        bad_pr
            .create_pr_config
            .as_mut()
            .unwrap()
            .merged_sub_workflow = vec![bad_issue];
        assert!(
            validate_workflow_inputs("Merged WF", "feat/{key}", &[bad_pr])
                .unwrap_err()
                .contains("merged sub-workflow")
        );

        let mut bad_slack = make_step_input(STEP_TYPE_SLACK_NOTIFICATION);
        bad_slack.slack_notification = Some(SlackNotificationConfig {
            channel_id: "   ".to_string(),
            message_template: "Hi".to_string(),
        });
        let mut bad_pr = pr_step.clone();
        bad_pr
            .create_pr_config
            .as_mut()
            .unwrap()
            .merged_sub_workflow = vec![bad_slack];
        let slack_err = validate_workflow_inputs("Merged WF", "feat/{key}", &[bad_pr]).unwrap_err();
        assert!(
            slack_err.contains("merged sub-workflow") && slack_err.contains("channel ID"),
            "unexpected err: {slack_err}"
        );

        let mut bad_script = make_step_input("script");
        bad_script.command = "   ".to_string();
        let mut bad_pr = pr_step.clone();
        bad_pr
            .create_pr_config
            .as_mut()
            .unwrap()
            .merged_sub_workflow = vec![bad_script];
        let script_err =
            validate_workflow_inputs("Merged WF", "feat/{key}", &[bad_pr]).unwrap_err();
        assert!(
            script_err.contains("merged sub-workflow")
                && script_err.contains("command cannot be empty"),
            "unexpected err: {script_err}"
        );

        let mut bad_ai = make_step_input(STEP_TYPE_AI_AGENT);
        bad_ai.config = Some(AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: String::new(),
            sandbox: false,
            interactive: false,
            prompt: "   ".to_string(),
        });
        let mut bad_pr = pr_step;
        bad_pr
            .create_pr_config
            .as_mut()
            .unwrap()
            .merged_sub_workflow = vec![bad_ai];
        let ai_err = validate_workflow_inputs("Merged WF", "feat/{key}", &[bad_pr]).unwrap_err();
        assert!(
            ai_err.contains("merged sub-workflow") && ai_err.contains("prompt cannot be empty"),
            "unexpected err: {ai_err}"
        );

        let standalone_slack_err =
            validate_workflow_inputs("WF", "feat/{key}", &[slack_step]).unwrap_err();
        assert!(
            standalone_slack_err.contains("only supported inside a merged sub-workflow"),
            "unexpected err: {standalone_slack_err}"
        );

        let merged_cfg = PrMergedStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            merged_run_id: 1,
            pr_url: "https://github.com/acme/web/pull/1".to_string(),
            pr_number: 1,
            pr_title: "Fix bug".to_string(),
            pr_body: String::new(),
            base_branch: "main".to_string(),
            head_branch: "feat/x".to_string(),
            merged_at: None,
        };
        let raw = serde_json::to_string(&merged_cfg).unwrap();
        assert_eq!(infer_step_type_from_config(Some(&raw)), STEP_TYPE_PR_MERGED);
    }

    #[test]
    fn validate_workflow_inputs_validates_action_failure_sub_workflow_and_normalizes_watched_list()
    {
        let mut fix_ai = make_step_input(STEP_TYPE_AI_AGENT);
        fix_ai.label = Some("  Fix CI  ".to_string());
        fix_ai.config = Some(AiAgentConfig {
            agent: " claude ".to_string(),
            model: None,
            effort: None,
            permission_mode: String::new(),
            sandbox: false,
            interactive: false,
            prompt: "  Fix {steps.pr_action_failure_event.workflow}  ".to_string(),
        });

        let mut pr_step = make_step_input("create_pull_request");
        pr_step.create_pr_config = Some(CreatePullRequestStepConfig {
            template_path: Some(".github/PR.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: Some(ActionFailureSubWorkflowConfig {
                watched_workflows: vec![
                    "  .github/workflows/ci.yml  ".to_string(),
                    "".to_string(),
                    ".github/workflows/CI.yml".to_string(),
                    ".github/workflows/lint.yaml".to_string(),
                ],
                auto_retry: true,
                steps: vec![fix_ai],
            }),
        });

        let (_, _, normalized) =
            validate_workflow_inputs("Action Fail WF", "feat/{key}", &[pr_step.clone()]).unwrap();
        let af = normalized[0]
            .create_pr_config
            .as_ref()
            .unwrap()
            .action_failure_sub_workflow
            .as_ref()
            .unwrap();
        assert_eq!(
            af.watched_workflows,
            vec![
                ".github/workflows/ci.yml".to_string(),
                ".github/workflows/lint.yaml".to_string(),
            ]
        );
        assert!(af.auto_retry);
        assert_eq!(af.steps.len(), 1);
        assert_eq!(af.steps[0].label.as_deref(), Some("Fix CI"));

        let mut nested_pr = pr_step.clone();
        nested_pr
            .create_pr_config
            .as_mut()
            .unwrap()
            .action_failure_sub_workflow
            .as_mut()
            .unwrap()
            .steps = vec![pr_step];
        let err = validate_workflow_inputs("WF", "feat/{key}", &[nested_pr]).unwrap_err();
        assert!(
            err.contains("action failure sub-workflow")
                && err.contains("cannot be a Create Pull Request step"),
            "unexpected err: {err}"
        );

        let cfg = PrActionFailureStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            action_failure_run_id: 1,
            github_run_id: 999,
            run_attempt: 1,
            workflow: "CI".to_string(),
            workflow_path: ".github/workflows/ci.yml".to_string(),
            status: "failed".to_string(),
            step: "Run tests".to_string(),
            logs: "error".to_string(),
            html_url: None,
            completed_at: None,
        };
        let raw = serde_json::to_string(&cfg).unwrap();
        assert_eq!(
            infer_step_type_from_config(Some(&raw)),
            STEP_TYPE_PR_ACTION_FAILURE
        );
    }
}
