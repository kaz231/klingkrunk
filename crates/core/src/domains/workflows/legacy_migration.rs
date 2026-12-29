use super::types::{
    DEFAULT_SCRIPT_RETRY_LIMIT, IssueUpdateConfig, STEP_TYPE_CREATE_PULL_REQUEST,
    STEP_TYPE_FAILURE_SUB_WORKFLOW, STEP_TYPE_ISSUE_UPDATE, STEP_TYPE_PR_ACTION_FAILURE,
    STEP_TYPE_PR_CONFLICT, STEP_TYPE_PR_MERGED, STEP_TYPE_PR_REVIEW, STEP_TYPE_SCRIPT,
    STEP_TYPE_SLACK_NOTIFICATION, SlackNotificationConfig, WorkflowEdgeInput, WorkflowGraphInput,
    WorkflowLoopGroupInput, WorkflowNodeEvent, WorkflowNodeInput, WorkflowNodeType,
    infer_step_type_from_config,
};
use super::validation::{parse_script_retry_limit, validate_workflow_graph};
use crate::text::trim_non_empty;
use serde::de::DeserializeOwned;
use std::collections::{HashMap, HashSet};

pub const LEGACY_STEP_TYPE_MANUAL_SUB_WORKFLOW: &str = "manual_sub_workflow";
const LEGACY_REVIEW_CONTAINER_TYPES: &[&str] = &[STEP_TYPE_PR_REVIEW, "review_sub_workflow"];
const LEGACY_CONFLICT_CONTAINER_TYPES: &[&str] = &[STEP_TYPE_PR_CONFLICT, "conflict_sub_workflow"];
const LEGACY_MERGED_CONTAINER_TYPES: &[&str] = &[STEP_TYPE_PR_MERGED, "merged_sub_workflow"];
const LEGACY_ACTION_FAILURE_CONTAINER_TYPES: &[&str] =
    &[STEP_TYPE_PR_ACTION_FAILURE, "action_failure_sub_workflow"];

/// Raw row loaded from the legacy `workflow_steps` table for graph migration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LegacyWorkflowStepRow {
    pub id: i64,
    pub parent_step_id: Option<i64>,
    pub step_order: i32,
    pub step_type: String,
    pub label: Option<String>,
    pub command: String,
    pub config_json: Option<String>,
    pub slack_notification_json: Option<String>,
}

#[derive(Debug, Clone)]
enum LegacyConfigSource {
    SqlConfigJson(Option<String>),
    InlineObject(serde_json::Map<String, serde_json::Value>),
}

#[derive(Debug, Clone)]
struct LegacyStepItem {
    step_type: String,
    label: Option<String>,
    command: String,
    config_source: LegacyConfigSource,
    slack_sidekicks: Vec<SlackNotificationConfig>,
    issue_update_sidekicks: Vec<IssueUpdateConfig>,
    failure_retry_limit: Option<serde_json::Value>,
    failure_steps: Vec<LegacyStepItem>,
    pr_branches: Vec<(WorkflowNodeEvent, &'static str, Vec<LegacyStepItem>)>,
}

fn is_known_pr_container_type(step_type: &str) -> bool {
    LEGACY_REVIEW_CONTAINER_TYPES.contains(&step_type)
        || LEGACY_CONFLICT_CONTAINER_TYPES.contains(&step_type)
        || LEGACY_MERGED_CONTAINER_TYPES.contains(&step_type)
        || LEGACY_ACTION_FAILURE_CONTAINER_TYPES.contains(&step_type)
}

fn is_dropped_legacy_step_type(step_type: &str) -> bool {
    step_type == LEGACY_STEP_TYPE_MANUAL_SUB_WORKFLOW
}

fn parse_json_object(
    raw: Option<&str>,
) -> Result<Option<serde_json::Map<String, serde_json::Value>>, String> {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    let val: serde_json::Value = serde_json::from_str(trimmed)
        .map_err(|e| format!("Invalid legacy workflow step config JSON: {e}"))?;
    match val {
        serde_json::Value::Object(map) => Ok(Some(map)),
        serde_json::Value::Null => Ok(None),
        _ => Err("Legacy workflow step config_json must be a JSON object".to_string()),
    }
}

fn parse_typed_json_str<T: DeserializeOwned>(raw: Option<&str>, ctx: &str) -> Result<T, String> {
    let trimmed = raw
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("{ctx} configuration is missing"))?;
    serde_json::from_str::<T>(trimmed).map_err(|e| format!("Invalid {ctx} configuration: {e}"))
}

fn parse_typed_json_value<T: DeserializeOwned>(
    val: Option<&serde_json::Value>,
    ctx: &str,
) -> Result<T, String> {
    let v = val
        .filter(|v| !v.is_null())
        .ok_or_else(|| format!("{ctx} configuration is missing"))?;
    serde_json::from_value::<T>(v.clone()).map_err(|e| format!("Invalid {ctx} configuration: {e}"))
}

fn resolve_legacy_step_type(
    raw_type: &str,
    command: &str,
    config_json: Option<&str>,
    cfg_obj: Option<&serde_json::Map<String, serde_json::Value>>,
) -> String {
    let trimmed = raw_type.trim();
    if trimmed.is_empty() {
        return infer_step_type_from_config(config_json);
    }
    if trimmed == STEP_TYPE_SCRIPT && command.trim().is_empty() {
        let has_cmd = cfg_obj
            .and_then(|m| m.get("command"))
            .and_then(|v| v.as_str())
            .is_some_and(|s| !s.trim().is_empty());
        if !has_cmd
            && let Some(raw) = config_json
            && !raw.trim().is_empty()
        {
            return infer_step_type_from_config(Some(raw));
        }
    }
    trimmed.to_string()
}

fn parse_inline_sub_steps_array(
    val: Option<&serde_json::Value>,
) -> Result<Vec<LegacyStepItem>, String> {
    let Some(arr) = val.and_then(|v| v.as_array()) else {
        return Ok(Vec::new());
    };
    let mut items = Vec::with_capacity(arr.len());
    for entry in arr {
        let obj = entry
            .as_object()
            .ok_or_else(|| "Legacy sub-workflow step entry must be a JSON object".to_string())?;
        let raw_type = obj
            .get("step_type")
            .and_then(|v| v.as_str())
            .unwrap_or(STEP_TYPE_SCRIPT)
            .trim();
        if is_dropped_legacy_step_type(raw_type) {
            continue;
        }
        items.push(build_item_from_inline_object(obj)?);
    }
    Ok(items)
}

fn parse_inline_action_failure_steps(
    val: Option<&serde_json::Value>,
) -> Result<Vec<LegacyStepItem>, String> {
    let Some(v) = val.filter(|v| !v.is_null()) else {
        return Ok(Vec::new());
    };
    if v.is_array() {
        return parse_inline_sub_steps_array(Some(v));
    }
    if let Some(obj) = v.as_object() {
        return parse_inline_sub_steps_array(obj.get("steps"));
    }
    Ok(Vec::new())
}

fn build_item_from_inline_object(
    obj: &serde_json::Map<String, serde_json::Value>,
) -> Result<LegacyStepItem, String> {
    let raw_type = obj
        .get("step_type")
        .and_then(|v| v.as_str())
        .unwrap_or(STEP_TYPE_SCRIPT)
        .trim()
        .to_string();
    let label = obj
        .get("label")
        .and_then(|v| v.as_str())
        .and_then(|s| trim_non_empty(Some(s)));
    let command = obj
        .get("command")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let mut slack_sidekicks = Vec::new();
    if raw_type != STEP_TYPE_SLACK_NOTIFICATION
        && let Some(slack_val) = obj.get("slack_notification").filter(|v| !v.is_null())
    {
        slack_sidekicks.push(parse_typed_json_value::<SlackNotificationConfig>(
            Some(slack_val),
            "Slack notification sidekick",
        )?);
    }

    let mut issue_update_sidekicks = Vec::new();
    if raw_type != STEP_TYPE_ISSUE_UPDATE
        && let Some(upd_val) = obj.get("issue_update").filter(|v| !v.is_null())
    {
        issue_update_sidekicks.push(parse_typed_json_value::<IssueUpdateConfig>(
            Some(upd_val),
            "Issue update sidekick",
        )?);
    }

    let failure_retry_limit = obj.get("retry_limit").filter(|v| !v.is_null()).cloned();
    let failure_steps = parse_inline_sub_steps_array(obj.get("failure_sub_workflow"))?;

    let mut pr_branches = Vec::new();
    if raw_type == STEP_TYPE_CREATE_PULL_REQUEST
        && let Some(pr_obj) = obj.get("create_pr_config").and_then(|v| v.as_object())
    {
        let review = parse_inline_sub_steps_array(pr_obj.get("review_sub_workflow"))?;
        if !review.is_empty() {
            pr_branches.push((WorkflowNodeEvent::CodeReviewAssigned, "review", review));
        }
        let conflict = parse_inline_sub_steps_array(pr_obj.get("conflict_sub_workflow"))?;
        if !conflict.is_empty() {
            pr_branches.push((WorkflowNodeEvent::PrConflict, "conflict", conflict));
        }
        let merged = parse_inline_sub_steps_array(pr_obj.get("merged_sub_workflow"))?;
        if !merged.is_empty() {
            pr_branches.push((WorkflowNodeEvent::Merged, "merged", merged));
        }
        let action_failure =
            parse_inline_action_failure_steps(pr_obj.get("action_failure_sub_workflow"))?;
        if !action_failure.is_empty() {
            pr_branches.push((
                WorkflowNodeEvent::PrActionFailed,
                "action_failure",
                action_failure,
            ));
        }
    }

    Ok(LegacyStepItem {
        step_type: raw_type,
        label,
        command,
        config_source: LegacyConfigSource::InlineObject(obj.clone()),
        slack_sidekicks,
        issue_update_sidekicks,
        failure_retry_limit,
        failure_steps,
        pr_branches,
    })
}

fn collect_sql_children(
    parent_id: i64,
    children_map: &HashMap<Option<i64>, Vec<&LegacyWorkflowStepRow>>,
) -> Result<Vec<LegacyStepItem>, String> {
    let Some(rows) = children_map.get(&Some(parent_id)) else {
        return Ok(Vec::new());
    };
    let mut items = Vec::new();
    for row in rows {
        let step_type = row.step_type.trim();
        if is_dropped_legacy_step_type(step_type) {
            continue;
        }
        items.push(build_item_from_sql_row(row, children_map)?);
    }
    Ok(items)
}

fn build_item_from_sql_row(
    row: &LegacyWorkflowStepRow,
    children_map: &HashMap<Option<i64>, Vec<&LegacyWorkflowStepRow>>,
) -> Result<LegacyStepItem, String> {
    let cfg_obj = parse_json_object(row.config_json.as_deref())?;
    let step_type = resolve_legacy_step_type(
        &row.step_type,
        &row.command,
        row.config_json.as_deref(),
        cfg_obj.as_ref(),
    );
    let child_rows = children_map
        .get(&Some(row.id))
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut slack_sidekicks = Vec::new();
    let mut issue_update_sidekicks = Vec::new();

    if step_type != STEP_TYPE_SLACK_NOTIFICATION {
        for child in child_rows {
            if child.step_type.trim() == STEP_TYPE_SLACK_NOTIFICATION {
                let raw = child
                    .config_json
                    .as_deref()
                    .filter(|s| !s.trim().is_empty())
                    .or(child.slack_notification_json.as_deref());
                slack_sidekicks.push(parse_typed_json_str::<SlackNotificationConfig>(
                    raw,
                    "Slack notification sidekick",
                )?);
            }
        }
        if slack_sidekicks.is_empty()
            && let Some(raw_col) = trim_non_empty(row.slack_notification_json.as_deref())
        {
            slack_sidekicks.push(parse_typed_json_str::<SlackNotificationConfig>(
                Some(&raw_col),
                "Slack notification sidekick",
            )?);
        }
        if slack_sidekicks.is_empty()
            && let Some(val) = cfg_obj
                .as_ref()
                .and_then(|m| m.get("slack_notification"))
                .filter(|v| !v.is_null())
        {
            slack_sidekicks.push(parse_typed_json_value::<SlackNotificationConfig>(
                Some(val),
                "Slack notification sidekick",
            )?);
        }
    }

    if step_type != STEP_TYPE_ISSUE_UPDATE {
        for child in child_rows {
            if child.step_type.trim() == STEP_TYPE_ISSUE_UPDATE {
                issue_update_sidekicks.push(parse_typed_json_str::<IssueUpdateConfig>(
                    child.config_json.as_deref(),
                    "Issue update sidekick",
                )?);
            }
        }
        if issue_update_sidekicks.is_empty()
            && let Some(val) = cfg_obj
                .as_ref()
                .and_then(|m| m.get("issue_update"))
                .filter(|v| !v.is_null())
        {
            issue_update_sidekicks.push(parse_typed_json_value::<IssueUpdateConfig>(
                Some(val),
                "Issue update sidekick",
            )?);
        }
    }

    let mut failure_retry_limit = cfg_obj
        .as_ref()
        .and_then(|m| m.get("retry_limit"))
        .filter(|v| !v.is_null())
        .cloned();
    let mut failure_steps = Vec::new();
    let mut pr_branches = Vec::new();

    if let Ok(node_type) = WorkflowNodeType::parse(&step_type) {
        if node_type.is_script() {
            let mut direct_failure_children = Vec::new();
            for child in child_rows {
                let child_type = child.step_type.trim();
                if matches!(
                    child_type,
                    STEP_TYPE_SLACK_NOTIFICATION | STEP_TYPE_ISSUE_UPDATE
                ) || is_dropped_legacy_step_type(child_type)
                {
                    continue;
                }
                if child_type == STEP_TYPE_FAILURE_SUB_WORKFLOW {
                    if failure_retry_limit.is_none()
                        && let Some(container_cfg) =
                            parse_json_object(child.config_json.as_deref())?
                    {
                        failure_retry_limit = container_cfg
                            .get("retry_limit")
                            .filter(|v| !v.is_null())
                            .cloned();
                    }
                    failure_steps.extend(collect_sql_children(child.id, children_map)?);
                } else {
                    direct_failure_children.push(build_item_from_sql_row(child, children_map)?);
                }
            }
            if failure_steps.is_empty() && !direct_failure_children.is_empty() {
                failure_steps = direct_failure_children;
            }
            if failure_steps.is_empty()
                && let Some(inline) = cfg_obj.as_ref().and_then(|m| m.get("failure_sub_workflow"))
            {
                failure_steps = parse_inline_sub_steps_array(Some(inline))?;
            }
        } else if node_type == WorkflowNodeType::CreatePullRequest {
            let mut review_steps = Vec::new();
            let mut conflict_steps = Vec::new();
            let mut merged_steps = Vec::new();
            let mut action_failure_steps = Vec::new();
            let mut direct_review_steps = Vec::new();

            for child in child_rows {
                let child_type = child.step_type.trim();
                if matches!(
                    child_type,
                    STEP_TYPE_SLACK_NOTIFICATION | STEP_TYPE_ISSUE_UPDATE
                ) || is_dropped_legacy_step_type(child_type)
                {
                    continue;
                }
                if LEGACY_REVIEW_CONTAINER_TYPES.contains(&child_type) {
                    review_steps.extend(collect_sql_children(child.id, children_map)?);
                } else if LEGACY_CONFLICT_CONTAINER_TYPES.contains(&child_type) {
                    conflict_steps.extend(collect_sql_children(child.id, children_map)?);
                } else if LEGACY_MERGED_CONTAINER_TYPES.contains(&child_type) {
                    merged_steps.extend(collect_sql_children(child.id, children_map)?);
                } else if LEGACY_ACTION_FAILURE_CONTAINER_TYPES.contains(&child_type) {
                    action_failure_steps.extend(collect_sql_children(child.id, children_map)?);
                } else if !is_known_pr_container_type(child_type) {
                    direct_review_steps.push(build_item_from_sql_row(child, children_map)?);
                }
            }

            if review_steps.is_empty() && !direct_review_steps.is_empty() {
                review_steps = direct_review_steps;
            }
            if review_steps.is_empty()
                && let Some(inline) = cfg_obj.as_ref().and_then(|m| m.get("review_sub_workflow"))
            {
                review_steps = parse_inline_sub_steps_array(Some(inline))?;
            }
            if conflict_steps.is_empty()
                && let Some(inline) = cfg_obj
                    .as_ref()
                    .and_then(|m| m.get("conflict_sub_workflow"))
            {
                conflict_steps = parse_inline_sub_steps_array(Some(inline))?;
            }
            if merged_steps.is_empty()
                && let Some(inline) = cfg_obj.as_ref().and_then(|m| m.get("merged_sub_workflow"))
            {
                merged_steps = parse_inline_sub_steps_array(Some(inline))?;
            }
            if action_failure_steps.is_empty()
                && let Some(inline) = cfg_obj
                    .as_ref()
                    .and_then(|m| m.get("action_failure_sub_workflow"))
            {
                action_failure_steps = parse_inline_action_failure_steps(Some(inline))?;
            }

            for (event, suffix, steps) in [
                (
                    WorkflowNodeEvent::CodeReviewAssigned,
                    "review",
                    review_steps,
                ),
                (WorkflowNodeEvent::PrConflict, "conflict", conflict_steps),
                (WorkflowNodeEvent::Merged, "merged", merged_steps),
                (
                    WorkflowNodeEvent::PrActionFailed,
                    "action_failure",
                    action_failure_steps,
                ),
            ] {
                if !steps.is_empty() {
                    pr_branches.push((event, suffix, steps));
                }
            }
        }
    }

    let config_source = if step_type == STEP_TYPE_SLACK_NOTIFICATION
        && row
            .config_json
            .as_deref()
            .is_none_or(|s| s.trim().is_empty())
    {
        LegacyConfigSource::SqlConfigJson(row.slack_notification_json.clone())
    } else {
        LegacyConfigSource::SqlConfigJson(row.config_json.clone())
    };

    Ok(LegacyStepItem {
        step_type,
        label: trim_non_empty(row.label.as_deref()),
        command: row.command.clone(),
        config_source,
        slack_sidekicks,
        issue_update_sidekicks,
        failure_retry_limit,
        failure_steps,
        pr_branches,
    })
}

fn extract_config<T: DeserializeOwned>(
    source: &LegacyConfigSource,
    inline_key: &str,
    ctx: &str,
) -> Result<T, String> {
    match source {
        LegacyConfigSource::SqlConfigJson(raw) => parse_typed_json_str(raw.as_deref(), ctx),
        LegacyConfigSource::InlineObject(obj) => parse_typed_json_value(obj.get(inline_key), ctx),
    }
}

fn extract_script_command(source: &LegacyConfigSource, fallback: &str) -> Result<String, String> {
    let from_cfg = match source {
        LegacyConfigSource::SqlConfigJson(raw) => parse_json_object(raw.as_deref())?
            .and_then(|m| {
                m.get("command")
                    .and_then(|v| v.as_str())
                    .map(ToString::to_string)
            })
            .filter(|s| !s.trim().is_empty()),
        LegacyConfigSource::InlineObject(obj) => obj
            .get("config")
            .and_then(|v| v.get("command"))
            .and_then(|v| v.as_str())
            .filter(|s| !s.trim().is_empty())
            .map(ToString::to_string),
    };
    Ok(from_cfg.unwrap_or_else(|| fallback.to_string()))
}

fn build_node_input_from_item(
    node_key: String,
    item: &LegacyStepItem,
    loop_group_key: Option<String>,
) -> Result<(WorkflowNodeType, WorkflowNodeInput), String> {
    let node_type = WorkflowNodeType::parse(&item.step_type)?;
    let mut node = WorkflowNodeInput {
        node_key,
        node_type: node_type.as_str().to_string(),
        label: item.label.clone(),
        loop_group_key,
        ..WorkflowNodeInput::default()
    };

    let src = &item.config_source;
    match node_type {
        WorkflowNodeType::Script => {
            node.command = extract_script_command(src, &item.command)?;
            let limit = parse_script_retry_limit(item.failure_retry_limit.as_ref(), "Script step")?;
            node.retry_limit = Some(serde_json::Value::Number(limit.into()));
        }
        WorkflowNodeType::AiAgent => {
            node.config = Some(extract_config(src, "config", "AI agent step")?);
        }
        WorkflowNodeType::GithubMcp => {
            node.github_config = Some(extract_config(src, "github_config", "GitHub MCP step")?);
        }
        WorkflowNodeType::CommitPush => {
            node.commit_push_config = Some(extract_config(
                src,
                "commit_push_config",
                "Commit & Push step",
            )?);
        }
        WorkflowNodeType::CreatePullRequest => {
            node.create_pr_config =
                Some(extract_config(src, "create_pr_config", "Create PR step")?);
        }
        WorkflowNodeType::UpdatePrDescription => {
            node.update_pr_description_config = Some(extract_config(
                src,
                "update_pr_description_config",
                "Update PR Description step",
            )?);
        }
        WorkflowNodeType::JsScript => {
            node.js_script_config =
                Some(extract_config(src, "js_script_config", "JS script step")?);
            let limit =
                parse_script_retry_limit(item.failure_retry_limit.as_ref(), "JS script step")?;
            node.retry_limit = Some(serde_json::Value::Number(limit.into()));
        }
        WorkflowNodeType::JsInstall => {
            node.js_install_config =
                Some(extract_config(src, "js_install_config", "JS install step")?);
        }
        WorkflowNodeType::Makefile => {
            node.makefile_config = Some(extract_config(src, "makefile_config", "Makefile step")?);
            let limit =
                parse_script_retry_limit(item.failure_retry_limit.as_ref(), "Makefile step")?;
            node.retry_limit = Some(serde_json::Value::Number(limit.into()));
        }
        WorkflowNodeType::IssueUpdate => {
            node.issue_update = Some(extract_config(src, "issue_update", "Issue update step")?);
        }
        WorkflowNodeType::SlackNotification => {
            node.slack_notification = Some(extract_config(
                src,
                "slack_notification",
                "Slack notification step",
            )?);
        }
        WorkflowNodeType::Start | WorkflowNodeType::End => {}
    }

    Ok((node_type, node))
}

struct GraphBuilder {
    nodes: Vec<WorkflowNodeInput>,
    edges: Vec<WorkflowEdgeInput>,
    loop_groups: Vec<WorkflowLoopGroupInput>,
    used_node_keys: HashSet<String>,
    used_group_keys: HashSet<String>,
}

impl GraphBuilder {
    fn new() -> Self {
        Self {
            nodes: Vec::new(),
            edges: Vec::new(),
            loop_groups: Vec::new(),
            used_node_keys: HashSet::new(),
            used_group_keys: HashSet::new(),
        }
    }

    fn alloc_node_key(&mut self, base: &str) -> String {
        if self.used_node_keys.insert(base.to_string()) {
            return base.to_string();
        }
        let mut idx = 2usize;
        loop {
            let candidate = format!("{base}_{idx}");
            if self.used_node_keys.insert(candidate.clone()) {
                return candidate;
            }
            idx += 1;
        }
    }

    fn alloc_group_key(&mut self, base: &str) -> String {
        if self.used_group_keys.insert(base.to_string()) {
            return base.to_string();
        }
        let mut idx = 2usize;
        loop {
            let candidate = format!("{base}_{idx}");
            if self.used_group_keys.insert(candidate.clone()) {
                return candidate;
            }
            idx += 1;
        }
    }

    fn attach_sidekicks(
        &mut self,
        source_key: &str,
        item: &LegacyStepItem,
        terminal_end_key: Option<&str>,
    ) {
        for (idx, slack) in item.slack_sidekicks.iter().enumerate() {
            let suffix = if idx == 0 {
                format!("{source_key}_slack")
            } else {
                format!("{source_key}_slack_{}", idx + 1)
            };
            let slack_key = self.alloc_node_key(&suffix);
            self.nodes.push(WorkflowNodeInput {
                node_key: slack_key.clone(),
                node_type: STEP_TYPE_SLACK_NOTIFICATION.to_string(),
                slack_notification: Some(slack.clone()),
                ..WorkflowNodeInput::default()
            });
            self.edges.push(WorkflowEdgeInput::new(
                source_key,
                WorkflowNodeEvent::Completed,
                slack_key.clone(),
            ));
            if let Some(end_key) = terminal_end_key {
                self.edges.push(WorkflowEdgeInput::new(
                    slack_key,
                    WorkflowNodeEvent::Completed,
                    end_key,
                ));
            }
        }

        for (idx, upd) in item.issue_update_sidekicks.iter().enumerate() {
            let suffix = if idx == 0 {
                format!("{source_key}_issue_update")
            } else {
                format!("{source_key}_issue_update_{}", idx + 1)
            };
            let upd_key = self.alloc_node_key(&suffix);
            self.nodes.push(WorkflowNodeInput {
                node_key: upd_key.clone(),
                node_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
                issue_update: Some(upd.clone()),
                ..WorkflowNodeInput::default()
            });

            let condition = upd.status_condition.trim().to_ascii_lowercase();
            match condition.as_str() {
                "completed" => {
                    self.edges.push(WorkflowEdgeInput::new(
                        source_key,
                        WorkflowNodeEvent::Completed,
                        upd_key.clone(),
                    ));
                }
                "failed" => {
                    self.edges.push(WorkflowEdgeInput::new(
                        source_key,
                        WorkflowNodeEvent::Failed,
                        upd_key.clone(),
                    ));
                }
                _ => {
                    self.edges.push(WorkflowEdgeInput::new(
                        source_key,
                        WorkflowNodeEvent::Completed,
                        upd_key.clone(),
                    ));
                    self.edges.push(WorkflowEdgeInput::new(
                        source_key,
                        WorkflowNodeEvent::Failed,
                        upd_key.clone(),
                    ));
                }
            }
            if let Some(end_key) = terminal_end_key {
                self.edges.push(WorkflowEdgeInput::new(
                    upd_key,
                    WorkflowNodeEvent::Completed,
                    end_key,
                ));
            }
        }
    }

    fn emit_sequence(
        &mut self,
        items: &[LegacyStepItem],
        ctx: SequenceContext<'_>,
    ) -> Result<(), String> {
        let SequenceContext {
            key_prefix,
            entry_source,
            entry_event,
            exit_target,
            loop_group_key,
            sidekick_end_key,
        } = ctx;
        if items.is_empty() {
            self.edges.push(WorkflowEdgeInput::new(
                entry_source,
                entry_event,
                exit_target,
            ));
            return Ok(());
        }

        let mut step_keys = Vec::with_capacity(items.len());
        for idx in 0..items.len() {
            step_keys.push(self.alloc_node_key(&format!("{key_prefix}_{}", idx + 1)));
        }

        self.edges.push(WorkflowEdgeInput::new(
            entry_source,
            entry_event,
            step_keys[0].clone(),
        ));

        for (idx, item) in items.iter().enumerate() {
            let node_key = step_keys[idx].clone();
            let next_key = if idx + 1 < step_keys.len() {
                step_keys[idx + 1].as_str()
            } else {
                exit_target
            };

            let has_failure_sub = !item.failure_steps.is_empty();
            let mut active_loop_key = loop_group_key.map(ToString::to_string);
            let mut created_loop_group: Option<String> = None;

            if has_failure_sub {
                if loop_group_key.is_some() {
                    return Err(format!(
                        "Nested failure sub-workflows inside loop group '{key_prefix}' are not supported"
                    ));
                }
                let group_key = self.alloc_group_key(&format!("loop_{node_key}"));
                active_loop_key = Some(group_key.clone());
                created_loop_group = Some(group_key);
            }

            let (node_type, node) =
                build_node_input_from_item(node_key.clone(), item, active_loop_key)?;
            let retry_limit = i64::from(
                node.retry_limit
                    .as_ref()
                    .and_then(|v| v.as_u64())
                    .and_then(|v| u32::try_from(v).ok())
                    .unwrap_or(DEFAULT_SCRIPT_RETRY_LIMIT),
            );
            let group_label = node.label.clone();
            self.nodes.push(node);

            self.edges.push(WorkflowEdgeInput::new(
                node_key.clone(),
                WorkflowNodeEvent::Completed,
                next_key,
            ));

            self.attach_sidekicks(
                &node_key,
                item,
                loop_group_key.is_none().then_some(sidekick_end_key),
            );

            if let Some(group_key) = created_loop_group {
                self.loop_groups.push(WorkflowLoopGroupInput {
                    group_key: group_key.clone(),
                    label: group_label,
                    iteration_limit: retry_limit,
                    entry_node_key: node_key.clone(),
                });
                let failure_prefix = format!("{node_key}_failure");
                self.emit_sequence(
                    &item.failure_steps,
                    SequenceContext {
                        key_prefix: &failure_prefix,
                        entry_source: &node_key,
                        entry_event: WorkflowNodeEvent::Failed,
                        exit_target: &node_key,
                        loop_group_key: Some(&group_key),
                        sidekick_end_key,
                    },
                )?;
            }

            if node_type == WorkflowNodeType::CreatePullRequest {
                for (event, suffix, branch_steps) in &item.pr_branches {
                    let branch_end_key = self.alloc_node_key(&format!("end_{node_key}_{suffix}"));
                    self.nodes
                        .push(WorkflowNodeInput::end(branch_end_key.clone(), None));
                    let branch_prefix = format!("{node_key}_{suffix}");
                    self.emit_sequence(
                        branch_steps,
                        SequenceContext {
                            key_prefix: &branch_prefix,
                            entry_source: &node_key,
                            entry_event: *event,
                            exit_target: &branch_end_key,
                            loop_group_key: None,
                            sidekick_end_key: &branch_end_key,
                        },
                    )?;
                }
            }
        }

        Ok(())
    }
}

struct SequenceContext<'a> {
    key_prefix: &'a str,
    entry_source: &'a str,
    entry_event: WorkflowNodeEvent,
    exit_target: &'a str,
    loop_group_key: Option<&'a str>,
    sidekick_end_key: &'a str,
}

/// Converts a workflow's legacy `workflow_steps` rows into a validated [`WorkflowGraphInput`].
///
/// Drops legacy `manual_sub_workflow` container/child rows and converts main sequences,
/// script failure sub-workflows (into bounded loop groups), PR event sub-workflows, and
/// attached Slack/issue-update sidekicks into event-edged graph branches.
pub fn convert_legacy_workflow_steps_to_graph(
    rows: &[LegacyWorkflowStepRow],
) -> Result<WorkflowGraphInput, String> {
    let mut children_map: HashMap<Option<i64>, Vec<&LegacyWorkflowStepRow>> = HashMap::new();
    for row in rows {
        children_map
            .entry(row.parent_step_id)
            .or_default()
            .push(row);
    }
    for siblings in children_map.values_mut() {
        siblings.sort_by_key(|r| (r.step_order, r.id));
    }

    let mut main_items = Vec::new();
    if let Some(root_rows) = children_map.get(&None) {
        for row in root_rows {
            if is_dropped_legacy_step_type(row.step_type.trim()) {
                continue;
            }
            main_items.push(build_item_from_sql_row(row, &children_map)?);
        }
    }

    if main_items.is_empty() {
        return Ok(WorkflowGraphInput::minimal());
    }

    let mut builder = GraphBuilder::new();
    let start_key = builder.alloc_node_key("start");
    let end_key = builder.alloc_node_key("end");
    builder
        .nodes
        .push(WorkflowNodeInput::start(start_key.clone()));

    builder.emit_sequence(
        &main_items,
        SequenceContext {
            key_prefix: "step",
            entry_source: &start_key,
            entry_event: WorkflowNodeEvent::Completed,
            exit_target: &end_key,
            loop_group_key: None,
            sidekick_end_key: &end_key,
        },
    )?;

    builder.nodes.push(WorkflowNodeInput::end(end_key, None));

    let graph = WorkflowGraphInput {
        nodes: builder.nodes,
        edges: builder.edges,
        loop_groups: builder.loop_groups,
    };
    validate_workflow_graph(&graph)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(
        id: i64,
        parent_step_id: Option<i64>,
        step_order: i32,
        step_type: &str,
        command: &str,
        config_json: Option<&str>,
    ) -> LegacyWorkflowStepRow {
        LegacyWorkflowStepRow {
            id,
            parent_step_id,
            step_order,
            step_type: step_type.to_string(),
            label: None,
            command: command.to_string(),
            config_json: config_json.map(ToString::to_string),
            slack_notification_json: None,
        }
    }

    #[test]
    fn infers_missing_step_type_and_rejects_nested_failure_loops() {
        let inferred = convert_legacy_workflow_steps_to_graph(&[row(
            1,
            None,
            1,
            "script",
            "",
            Some(r#"{"package_manager":"pnpm","script":"test"}"#),
        )])
        .unwrap();
        assert_eq!(inferred.nodes[1].node_type, "js_script");

        // Nested failure_sub_workflow inside another failure_sub_workflow is rejected.
        let nested_err = convert_legacy_workflow_steps_to_graph(&[
            row(1, None, 1, "script", "cargo test", None),
            row(2, Some(1), 1, "failure_sub_workflow", "", None),
            row(3, Some(2), 1, "script", "cargo check", None),
            row(4, Some(3), 1, "failure_sub_workflow", "", None),
            row(5, Some(4), 1, "script", "cargo clean", None),
        ])
        .unwrap_err();
        assert!(nested_err.contains("Nested failure sub-workflows"));
    }

    #[test]
    fn rejects_negative_retry_limit_and_invalid_json() {
        let bad_retry = convert_legacy_workflow_steps_to_graph(&[row(
            1,
            None,
            1,
            "script",
            "echo hi",
            Some(r#"{"command":"echo hi","retry_limit":-2}"#),
        )])
        .unwrap_err();
        assert!(bad_retry.contains("cannot be negative"));

        let bad_json = convert_legacy_workflow_steps_to_graph(&[row(
            1,
            None,
            1,
            "ai_agent",
            "",
            Some("{not json"),
        )])
        .unwrap_err();
        assert!(bad_json.contains("Invalid legacy workflow step config JSON"));
    }

    #[test]
    fn slack_sidekick_child_falls_back_when_config_json_is_blank() {
        let mut sidekick = row(2, Some(1), 0, "slack_notification", "", Some("   "));
        sidekick.slack_notification_json =
            Some(r#"{"channel_id":"C-FALLBACK","message_template":"Done"}"#.to_string());

        let graph = convert_legacy_workflow_steps_to_graph(&[
            row(1, None, 1, "script", "echo ok", None),
            sidekick,
        ])
        .unwrap();

        let slack_node = graph
            .nodes
            .iter()
            .find(|n| n.node_type == STEP_TYPE_SLACK_NOTIFICATION)
            .expect("expected slack sidekick node");
        assert_eq!(
            slack_node.slack_notification.as_ref().unwrap().channel_id,
            "C-FALLBACK"
        );
    }
}
