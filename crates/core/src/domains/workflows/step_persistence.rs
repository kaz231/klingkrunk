use super::types::{
    ActionFailureSubWorkflowConfig, DEFAULT_SCRIPT_RETRY_LIMIT, IssueUpdateConfig,
    ManualSubWorkflowConfig, STEP_TYPE_ACTION_FAILURE_SUB_WORKFLOW, STEP_TYPE_AI_AGENT,
    STEP_TYPE_COMMIT_PUSH, STEP_TYPE_CONFLICT_SUB_WORKFLOW, STEP_TYPE_CREATE_PULL_REQUEST,
    STEP_TYPE_GITHUB_MCP, STEP_TYPE_ISSUE_UPDATE, STEP_TYPE_JS_INSTALL, STEP_TYPE_JS_SCRIPT,
    STEP_TYPE_MAKEFILE, STEP_TYPE_MANUAL_SUB_WORKFLOW, STEP_TYPE_MERGED_SUB_WORKFLOW,
    STEP_TYPE_SCRIPT, STEP_TYPE_SLACK_NOTIFICATION, STEP_TYPE_UPDATE_PR_DESCRIPTION,
    SlackNotificationConfig, WorkflowStep, WorkflowStepInput, is_script_step_type,
};
use super::validation::parse_script_retry_limit;
use rusqlite::{Connection, params};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

fn parse_step_config<T: DeserializeOwned>(
    step_type: &str,
    expected_type: &str,
    config_json: Option<&str>,
) -> Option<T> {
    if step_type != expected_type {
        return None;
    }
    config_json.and_then(|raw| serde_json::from_str::<T>(raw).ok())
}

fn serialize_opt_json<T: Serialize>(cfg: Option<&T>) -> Result<Option<String>, String> {
    cfg.map(serde_json::to_string)
        .transpose()
        .map_err(|e| e.to_string())
}

#[allow(clippy::too_many_arguments)]
fn build_workflow_step(
    id: i64,
    workflow_id: i64,
    step_order: i32,
    step_type: String,
    label: Option<String>,
    command: String,
    config_json: Option<String>,
    slack_notification_json: Option<String>,
) -> WorkflowStep {
    let raw_cfg = config_json.as_deref();
    let slack_notification = slack_notification_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<SlackNotificationConfig>(raw).ok());
    let resolved_command = if step_type == STEP_TYPE_SCRIPT {
        raw_cfg
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
            .and_then(|v| {
                v.get("command")
                    .and_then(|c| c.as_str())
                    .map(ToString::to_string)
            })
            .filter(|c| !c.is_empty())
            .unwrap_or(command)
    } else {
        command
    };
    let config = parse_step_config(&step_type, STEP_TYPE_AI_AGENT, raw_cfg);
    let github_config = parse_step_config(&step_type, STEP_TYPE_GITHUB_MCP, raw_cfg);
    let commit_push_config = parse_step_config(&step_type, STEP_TYPE_COMMIT_PUSH, raw_cfg);
    let create_pr_config = parse_step_config(&step_type, STEP_TYPE_CREATE_PULL_REQUEST, raw_cfg);
    let update_pr_description_config =
        parse_step_config(&step_type, STEP_TYPE_UPDATE_PR_DESCRIPTION, raw_cfg);
    let js_script_config = parse_step_config(&step_type, STEP_TYPE_JS_SCRIPT, raw_cfg);
    let js_install_config = parse_step_config(&step_type, STEP_TYPE_JS_INSTALL, raw_cfg);
    let makefile_config = parse_step_config(&step_type, STEP_TYPE_MAKEFILE, raw_cfg);
    let issue_update = parse_step_config(&step_type, STEP_TYPE_ISSUE_UPDATE, raw_cfg);
    let retry_limit = if is_script_step_type(&step_type) {
        let parsed = raw_cfg
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
            .and_then(|v| v.get("retry_limit").cloned());
        Some(
            parse_script_retry_limit(parsed.as_ref(), "Stored step")
                .unwrap_or(DEFAULT_SCRIPT_RETRY_LIMIT),
        )
    } else {
        None
    };
    WorkflowStep {
        id,
        workflow_id,
        step_order,
        step_type,
        label,
        command: resolved_command,
        config,
        github_config,
        commit_push_config,
        create_pr_config,
        update_pr_description_config,
        js_script_config,
        js_install_config,
        makefile_config,
        slack_notification,
        issue_update,
        retry_limit,
        failure_sub_workflow: Vec::new(),
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ManualSubWorkflowNodeMeta {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
struct ActionFailureSubWorkflowNodeMeta {
    #[serde(default)]
    watched_workflows: Vec<String>,
    #[serde(default)]
    auto_retry: bool,
}

pub(super) struct RawWorkflowStep {
    step: WorkflowStep,
    parent_step_id: Option<i64>,
    manual_meta: Option<ManualSubWorkflowNodeMeta>,
    action_failure_meta: Option<ActionFailureSubWorkflowNodeMeta>,
}

fn workflow_step_to_input(step: &WorkflowStep) -> WorkflowStepInput {
    WorkflowStepInput {
        step_type: step.step_type.clone(),
        label: step.label.clone(),
        command: step.command.clone(),
        config: step.config.clone(),
        github_config: step.github_config.clone(),
        commit_push_config: step.commit_push_config.clone(),
        create_pr_config: step.create_pr_config.clone(),
        update_pr_description_config: step.update_pr_description_config.clone(),
        js_script_config: step.js_script_config.clone(),
        js_install_config: step.js_install_config.clone(),
        makefile_config: step.makefile_config.clone(),
        slack_notification: step.slack_notification.clone(),
        issue_update: step.issue_update.clone(),
        retry_limit: step
            .retry_limit
            .map(|limit| serde_json::Value::Number(limit.into())),
        failure_sub_workflow: step.failure_sub_workflow.clone(),
    }
}

fn attach_sidekick_child(target: &mut WorkflowStep, child: &WorkflowStep) -> bool {
    if child.step_type == STEP_TYPE_ISSUE_UPDATE {
        if let Some(ref cfg) = child.issue_update {
            target.issue_update = Some(cfg.clone());
        }
        return true;
    }
    if child.step_type == STEP_TYPE_SLACK_NOTIFICATION {
        if let Some(ref cfg) = child.slack_notification {
            target.slack_notification = Some(cfg.clone());
        }
        return true;
    }
    false
}

/// Reconstructs nested `WorkflowStep` trees (sidekicks, sub-workflows) from flat `workflow_steps` rows.
pub(super) fn assemble_workflow_steps(raw_steps: Vec<RawWorkflowStep>) -> Vec<WorkflowStep> {
    let mut parents: Vec<WorkflowStep> = Vec::new();
    let mut child_nodes: Vec<RawWorkflowStep> = Vec::new();
    for raw in raw_steps {
        if raw.parent_step_id.is_some() {
            child_nodes.push(raw);
        } else {
            parents.push(raw.step);
        }
    }

    // Separate sidekick leaf nodes (`slack_notification`, `issue_update`), manual/conflict/merged
    // sub-workflow containers, and nested step nodes so deepest children attach first.
    let merged_container_ids: HashSet<i64> = child_nodes
        .iter()
        .filter(|raw| raw.step.step_type == STEP_TYPE_MERGED_SUB_WORKFLOW)
        .map(|raw| raw.step.id)
        .collect();
    let mut sidekicks: Vec<(i64, WorkflowStep)> = Vec::new();
    let mut manual_containers: Vec<(i64, i64, ManualSubWorkflowConfig)> = Vec::new();
    let mut conflict_containers: Vec<(i64, i64, Vec<WorkflowStepInput>)> = Vec::new();
    let mut merged_containers: Vec<(i64, i64, Vec<WorkflowStepInput>)> = Vec::new();
    let mut action_failure_containers: Vec<(i64, i64, ActionFailureSubWorkflowConfig)> = Vec::new();
    let mut nested_steps: Vec<(i64, WorkflowStep)> = Vec::new();
    for raw in child_nodes {
        let Some(pid) = raw.parent_step_id else {
            continue;
        };
        if (raw.step.step_type == STEP_TYPE_SLACK_NOTIFICATION
            || raw.step.step_type == STEP_TYPE_ISSUE_UPDATE)
            && !merged_container_ids.contains(&pid)
        {
            sidekicks.push((pid, raw.step));
        } else if raw.step.step_type == STEP_TYPE_MANUAL_SUB_WORKFLOW {
            let meta = raw.manual_meta.unwrap_or(ManualSubWorkflowNodeMeta {
                id: format!("manual_{}", raw.step.step_order.max(1)),
                name: raw.step.label.clone().unwrap_or_default(),
            });
            manual_containers.push((
                pid,
                raw.step.id,
                ManualSubWorkflowConfig {
                    id: meta.id,
                    name: meta.name,
                    steps: Vec::new(),
                },
            ));
        } else if raw.step.step_type == STEP_TYPE_CONFLICT_SUB_WORKFLOW {
            conflict_containers.push((pid, raw.step.id, Vec::new()));
        } else if raw.step.step_type == STEP_TYPE_MERGED_SUB_WORKFLOW {
            merged_containers.push((pid, raw.step.id, Vec::new()));
        } else if raw.step.step_type == STEP_TYPE_ACTION_FAILURE_SUB_WORKFLOW {
            let meta = raw.action_failure_meta.unwrap_or_default();
            action_failure_containers.push((
                pid,
                raw.step.id,
                ActionFailureSubWorkflowConfig {
                    watched_workflows: meta.watched_workflows,
                    auto_retry: meta.auto_retry,
                    steps: Vec::new(),
                },
            ));
        } else {
            nested_steps.push((pid, raw.step));
        }
    }

    for (pid, sidekick) in sidekicks {
        if let Some(parent) = parents.iter_mut().find(|p| p.id == pid) {
            attach_sidekick_child(parent, &sidekick);
        } else if let Some((_, nested)) = nested_steps.iter_mut().find(|(_, n)| n.id == pid) {
            attach_sidekick_child(nested, &sidekick);
        }
    }

    for (pid, nested) in nested_steps {
        if let Some((_, _, manual_cfg)) = manual_containers
            .iter_mut()
            .find(|(_, node_id, _)| *node_id == pid)
        {
            manual_cfg.steps.push(workflow_step_to_input(&nested));
        } else if let Some((_, _, conflict_steps)) = conflict_containers
            .iter_mut()
            .find(|(_, node_id, _)| *node_id == pid)
        {
            conflict_steps.push(workflow_step_to_input(&nested));
        } else if let Some((_, _, merged_steps)) = merged_containers
            .iter_mut()
            .find(|(_, node_id, _)| *node_id == pid)
        {
            merged_steps.push(workflow_step_to_input(&nested));
        } else if let Some((_, _, af_cfg)) = action_failure_containers
            .iter_mut()
            .find(|(_, node_id, _)| *node_id == pid)
        {
            af_cfg.steps.push(workflow_step_to_input(&nested));
        } else if let Some(parent) = parents.iter_mut().find(|p| p.id == pid) {
            if parent.step_type == STEP_TYPE_CREATE_PULL_REQUEST
                && let Some(ref mut pr_cfg) = parent.create_pr_config
            {
                pr_cfg
                    .review_sub_workflow
                    .push(workflow_step_to_input(&nested));
            } else if is_script_step_type(&parent.step_type) {
                parent
                    .failure_sub_workflow
                    .push(workflow_step_to_input(&nested));
            }
        }
    }

    for (pid, _, manual_cfg) in manual_containers {
        if let Some(parent) = parents.iter_mut().find(|p| p.id == pid)
            && parent.step_type == STEP_TYPE_CREATE_PULL_REQUEST
            && let Some(ref mut pr_cfg) = parent.create_pr_config
        {
            pr_cfg.manual_sub_workflows.push(manual_cfg);
        }
    }

    for (pid, _, conflict_steps) in conflict_containers {
        if let Some(parent) = parents.iter_mut().find(|p| p.id == pid)
            && parent.step_type == STEP_TYPE_CREATE_PULL_REQUEST
            && let Some(ref mut pr_cfg) = parent.create_pr_config
        {
            pr_cfg.conflict_sub_workflow.extend(conflict_steps);
        }
    }

    for (pid, _, merged_steps) in merged_containers {
        if let Some(parent) = parents.iter_mut().find(|p| p.id == pid)
            && parent.step_type == STEP_TYPE_CREATE_PULL_REQUEST
            && let Some(ref mut pr_cfg) = parent.create_pr_config
        {
            pr_cfg.merged_sub_workflow.extend(merged_steps);
        }
    }

    for (pid, _, af_cfg) in action_failure_containers {
        if let Some(parent) = parents.iter_mut().find(|p| p.id == pid)
            && parent.step_type == STEP_TYPE_CREATE_PULL_REQUEST
            && let Some(ref mut pr_cfg) = parent.create_pr_config
        {
            pr_cfg.action_failure_sub_workflow = Some(af_cfg);
        }
    }

    parents
}

/// Maps a `workflow_steps` SQL row (starting at `step_order` at `offset`) into a `RawWorkflowStep`.
pub(super) fn build_raw_workflow_step_from_row(
    row: &rusqlite::Row<'_>,
    id: i64,
    workflow_id: i64,
    offset: usize,
) -> Result<RawWorkflowStep, rusqlite::Error> {
    let step_order: i32 = row.get(offset)?;
    let step_type: String = row.get(offset + 1)?;
    let label: Option<String> = row.get(offset + 2)?;
    let command: String = row.get(offset + 3)?;
    let config_json: Option<String> = row.get(offset + 4)?;
    let slack_notification_json: Option<String> = row.get(offset + 5)?;
    let parent_step_id: Option<i64> = row.get(offset + 6)?;

    if step_type == STEP_TYPE_ISSUE_UPDATE && parent_step_id.is_some() {
        let issue_update = config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<IssueUpdateConfig>(raw).ok());
        let mut step = build_workflow_step(
            id,
            workflow_id,
            step_order,
            step_type,
            label,
            command,
            None,
            None,
        );
        step.issue_update = issue_update;
        return Ok(RawWorkflowStep {
            step,
            parent_step_id,
            manual_meta: None,
            action_failure_meta: None,
        });
    }
    if step_type == STEP_TYPE_SLACK_NOTIFICATION && parent_step_id.is_some() {
        let slack_notification = config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<SlackNotificationConfig>(raw).ok());
        let mut step = build_workflow_step(
            id,
            workflow_id,
            step_order,
            step_type,
            label,
            command,
            None,
            None,
        );
        step.slack_notification = slack_notification;
        return Ok(RawWorkflowStep {
            step,
            parent_step_id,
            manual_meta: None,
            action_failure_meta: None,
        });
    }
    if step_type == STEP_TYPE_MANUAL_SUB_WORKFLOW && parent_step_id.is_some() {
        let manual_meta = config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<ManualSubWorkflowNodeMeta>(raw).ok());
        let step = build_workflow_step(
            id,
            workflow_id,
            step_order,
            step_type,
            label,
            command,
            None,
            None,
        );
        return Ok(RawWorkflowStep {
            step,
            parent_step_id,
            manual_meta,
            action_failure_meta: None,
        });
    }
    if step_type == STEP_TYPE_ACTION_FAILURE_SUB_WORKFLOW && parent_step_id.is_some() {
        let action_failure_meta = config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<ActionFailureSubWorkflowNodeMeta>(raw).ok());
        let step = build_workflow_step(
            id,
            workflow_id,
            step_order,
            step_type,
            label,
            command,
            None,
            None,
        );
        return Ok(RawWorkflowStep {
            step,
            parent_step_id,
            manual_meta: None,
            action_failure_meta,
        });
    }
    Ok(RawWorkflowStep {
        step: build_workflow_step(
            id,
            workflow_id,
            step_order,
            step_type,
            label,
            command,
            config_json,
            slack_notification_json,
        ),
        parent_step_id,
        manual_meta: None,
        action_failure_meta: None,
    })
}

fn serialize_with_retry_limit<T: Serialize>(
    cfg: Option<&T>,
    retry_limit: Option<&serde_json::Value>,
) -> Result<Option<String>, String> {
    let Some(cfg) = cfg else {
        return Ok(None);
    };
    let mut val = serde_json::to_value(cfg).map_err(|e| e.to_string())?;
    let limit = parse_script_retry_limit(retry_limit, "Script step")?;
    if let Some(obj) = val.as_object_mut() {
        obj.insert(
            "retry_limit".to_string(),
            serde_json::Value::Number(limit.into()),
        );
    }
    serde_json::to_string(&val)
        .map(Some)
        .map_err(|e| e.to_string())
}

fn serialize_step_node_config(step: &WorkflowStepInput) -> Result<Option<String>, String> {
    match step.step_type.as_str() {
        STEP_TYPE_GITHUB_MCP => serialize_opt_json(step.github_config.as_ref()),
        STEP_TYPE_COMMIT_PUSH => serialize_opt_json(step.commit_push_config.as_ref()),
        STEP_TYPE_CREATE_PULL_REQUEST => {
            let Some(ref cfg) = step.create_pr_config else {
                return Ok(None);
            };
            let mut stripped = cfg.clone();
            stripped.review_sub_workflow.clear();
            stripped.manual_sub_workflows.clear();
            stripped.conflict_sub_workflow.clear();
            stripped.merged_sub_workflow.clear();
            stripped.action_failure_sub_workflow = None;
            serde_json::to_string(&stripped)
                .map(Some)
                .map_err(|e| e.to_string())
        }
        STEP_TYPE_JS_SCRIPT => {
            serialize_with_retry_limit(step.js_script_config.as_ref(), step.retry_limit.as_ref())
        }
        STEP_TYPE_JS_INSTALL => serialize_opt_json(step.js_install_config.as_ref()),
        STEP_TYPE_MAKEFILE => {
            serialize_with_retry_limit(step.makefile_config.as_ref(), step.retry_limit.as_ref())
        }
        STEP_TYPE_UPDATE_PR_DESCRIPTION => {
            serialize_opt_json(step.update_pr_description_config.as_ref())
        }
        STEP_TYPE_AI_AGENT => serialize_opt_json(step.config.as_ref()),
        STEP_TYPE_ISSUE_UPDATE => serialize_opt_json(step.issue_update.as_ref()),
        STEP_TYPE_SLACK_NOTIFICATION => serialize_opt_json(step.slack_notification.as_ref()),
        _ => {
            let limit = parse_script_retry_limit(step.retry_limit.as_ref(), "Script step")?;
            Ok(Some(
                serde_json::json!({ "command": step.command, "retry_limit": limit }).to_string(),
            ))
        }
    }
}

struct SubWorkflowContainer<'a> {
    step_order: i32,
    container_type: &'a str,
    label: Option<&'a str>,
    meta_json: Option<&'a str>,
    steps: &'a [WorkflowStepInput],
}

fn insert_sub_workflow_container(
    conn: &Connection,
    workflow_id: i64,
    parent_node_id: i64,
    container: SubWorkflowContainer<'_>,
) -> Result<(), String> {
    conn.execute(
        "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
         VALUES (?1, ?2, ?3, ?4, '', ?5, NULL, ?6)",
        params![
            workflow_id,
            container.step_order,
            container.container_type,
            container.label,
            container.meta_json,
            parent_node_id,
        ],
    )
    .map_err(|e| e.to_string())?;
    let container_node_id = conn.last_insert_rowid();
    for (sub_idx, sub_step) in container.steps.iter().enumerate() {
        insert_workflow_step_node(
            conn,
            workflow_id,
            Some(container_node_id),
            (sub_idx + 1) as i32,
            sub_step,
        )?;
    }
    Ok(())
}

fn insert_workflow_step_node(
    conn: &Connection,
    workflow_id: i64,
    parent_step_id: Option<i64>,
    step_order: i32,
    step: &WorkflowStepInput,
) -> Result<(), String> {
    let config_json = serialize_step_node_config(step)?;
    conn.execute(
        "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, NULL, ?7)",
        params![
            workflow_id,
            step_order,
            step.step_type.as_str(),
            step.label.as_deref(),
            step.command.as_str(),
            config_json,
            parent_step_id,
        ],
    )
    .map_err(|e| e.to_string())?;
    let node_id = conn.last_insert_rowid();

    if step.step_type != STEP_TYPE_SLACK_NOTIFICATION
        && let Some(ref notif) = step.slack_notification
        && !notif.channel_id.trim().is_empty()
    {
        let slack_cfg_json = serde_json::to_string(notif).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
             VALUES (?1, 0, ?2, NULL, '', ?3, NULL, ?4)",
            params![workflow_id, STEP_TYPE_SLACK_NOTIFICATION, slack_cfg_json, node_id],
        )
        .map_err(|e| e.to_string())?;
    }

    if step.step_type != STEP_TYPE_ISSUE_UPDATE
        && let Some(ref issue_update) = step.issue_update
    {
        let upd_cfg_json = serde_json::to_string(issue_update).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
             VALUES (?1, 1, ?2, NULL, '', ?3, NULL, ?4)",
            params![workflow_id, STEP_TYPE_ISSUE_UPDATE, upd_cfg_json, node_id],
        )
        .map_err(|e| e.to_string())?;
    }

    if is_script_step_type(&step.step_type) {
        for (sub_idx, sub_step) in step.failure_sub_workflow.iter().enumerate() {
            insert_workflow_step_node(
                conn,
                workflow_id,
                Some(node_id),
                (sub_idx + 1) as i32,
                sub_step,
            )?;
        }
    }

    if step.step_type == STEP_TYPE_CREATE_PULL_REQUEST
        && let Some(ref pr_cfg) = step.create_pr_config
    {
        for (sub_idx, sub_step) in pr_cfg.review_sub_workflow.iter().enumerate() {
            insert_workflow_step_node(
                conn,
                workflow_id,
                Some(node_id),
                (sub_idx + 1) as i32,
                sub_step,
            )?;
        }
        for (manual_idx, manual) in pr_cfg.manual_sub_workflows.iter().enumerate() {
            let meta_json = serde_json::to_string(&ManualSubWorkflowNodeMeta {
                id: manual.id.clone(),
                name: manual.name.clone(),
            })
            .map_err(|e| e.to_string())?;
            let label = if manual.name.is_empty() {
                None
            } else {
                Some(manual.name.as_str())
            };
            insert_sub_workflow_container(
                conn,
                workflow_id,
                node_id,
                SubWorkflowContainer {
                    step_order: (manual_idx + 1) as i32,
                    container_type: STEP_TYPE_MANUAL_SUB_WORKFLOW,
                    label,
                    meta_json: Some(&meta_json),
                    steps: &manual.steps,
                },
            )?;
        }
        if !pr_cfg.conflict_sub_workflow.is_empty() {
            insert_sub_workflow_container(
                conn,
                workflow_id,
                node_id,
                SubWorkflowContainer {
                    step_order: 1,
                    container_type: STEP_TYPE_CONFLICT_SUB_WORKFLOW,
                    label: None,
                    meta_json: None,
                    steps: &pr_cfg.conflict_sub_workflow,
                },
            )?;
        }
        if !pr_cfg.merged_sub_workflow.is_empty() {
            insert_sub_workflow_container(
                conn,
                workflow_id,
                node_id,
                SubWorkflowContainer {
                    step_order: 1,
                    container_type: STEP_TYPE_MERGED_SUB_WORKFLOW,
                    label: None,
                    meta_json: None,
                    steps: &pr_cfg.merged_sub_workflow,
                },
            )?;
        }
        if let Some(ref af_cfg) = pr_cfg.action_failure_sub_workflow {
            let meta_json = serde_json::to_string(&ActionFailureSubWorkflowNodeMeta {
                watched_workflows: af_cfg.watched_workflows.clone(),
                auto_retry: af_cfg.auto_retry,
            })
            .map_err(|e| e.to_string())?;
            insert_sub_workflow_container(
                conn,
                workflow_id,
                node_id,
                SubWorkflowContainer {
                    step_order: 1,
                    container_type: STEP_TYPE_ACTION_FAILURE_SUB_WORKFLOW,
                    label: None,
                    meta_json: Some(&meta_json),
                    steps: &af_cfg.steps,
                },
            )?;
        }
    }

    Ok(())
}

/// Replaces all persisted step rows for `workflow_id` with `steps`.
pub(super) fn replace_workflow_steps(
    conn: &Connection,
    workflow_id: i64,
    steps: &[WorkflowStepInput],
) -> Result<(), String> {
    conn.execute(
        "DELETE FROM workflow_steps WHERE workflow_id = ?1",
        params![workflow_id],
    )
    .map_err(|e| e.to_string())?;

    for (idx, step) in steps.iter().enumerate() {
        insert_workflow_step_node(conn, workflow_id, None, (idx + 1) as i32, step)?;
    }
    Ok(())
}
