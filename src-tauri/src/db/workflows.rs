use crate::workflow_spec::{
    ActionFailureSubWorkflowConfig, AiAgentConfig, CommitPushStepConfig,
    CreatePullRequestStepConfig, DEFAULT_SCRIPT_RETRY_LIMIT, GithubMcpStepConfig,
    IssueUpdateConfig, JsInstallStepConfig, JsScriptStepConfig, MakefileStepConfig,
    ManualSubWorkflowConfig, STEP_TYPE_ACTION_FAILURE_SUB_WORKFLOW,
    STEP_TYPE_CONFLICT_SUB_WORKFLOW, STEP_TYPE_ISSUE_UPDATE, STEP_TYPE_MAKEFILE,
    STEP_TYPE_MANUAL_SUB_WORKFLOW, STEP_TYPE_MERGED_SUB_WORKFLOW, STEP_TYPE_SLACK_NOTIFICATION,
    STEP_TYPE_UPDATE_PR_DESCRIPTION, SlackNotificationConfig, UpdatePrDescriptionStepConfig,
    WorkflowStepInput, is_script_step_type, parse_script_retry_limit, validate_workflow_inputs,
};
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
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

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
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
    let slack_notification = slack_notification_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<SlackNotificationConfig>(raw).ok());
    let resolved_command = if step_type == "script" {
        config_json
            .as_deref()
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
    let config = if step_type == "ai_agent" {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<AiAgentConfig>(raw).ok())
    } else {
        None
    };
    let github_config = if step_type == "github_mcp" {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<GithubMcpStepConfig>(raw).ok())
    } else {
        None
    };
    let commit_push_config = if step_type == "commit_push" {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<CommitPushStepConfig>(raw).ok())
    } else {
        None
    };
    let create_pr_config = if step_type == "create_pull_request" {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<CreatePullRequestStepConfig>(raw).ok())
    } else {
        None
    };
    let update_pr_description_config = if step_type == STEP_TYPE_UPDATE_PR_DESCRIPTION {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<UpdatePrDescriptionStepConfig>(raw).ok())
    } else {
        None
    };
    let js_script_config = if step_type == "js_script" {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<JsScriptStepConfig>(raw).ok())
    } else {
        None
    };
    let js_install_config = if step_type == "js_install" {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<JsInstallStepConfig>(raw).ok())
    } else {
        None
    };
    let makefile_config = if step_type == STEP_TYPE_MAKEFILE {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<MakefileStepConfig>(raw).ok())
    } else {
        None
    };
    let issue_update = if step_type == STEP_TYPE_ISSUE_UPDATE {
        config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<IssueUpdateConfig>(raw).ok())
    } else {
        None
    };
    let retry_limit = if is_script_step_type(&step_type) {
        let parsed = config_json
            .as_deref()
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

struct RawWorkflowStep {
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
    if child.step_type == "slack_notification" {
        if let Some(ref cfg) = child.slack_notification {
            target.slack_notification = Some(cfg.clone());
        }
        return true;
    }
    false
}

fn assemble_workflow_steps(raw_steps: Vec<RawWorkflowStep>) -> Vec<WorkflowStep> {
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
            if parent.step_type == "create_pull_request"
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
            && parent.step_type == "create_pull_request"
            && let Some(ref mut pr_cfg) = parent.create_pr_config
        {
            pr_cfg.manual_sub_workflows.push(manual_cfg);
        }
    }

    for (pid, _, conflict_steps) in conflict_containers {
        if let Some(parent) = parents.iter_mut().find(|p| p.id == pid)
            && parent.step_type == "create_pull_request"
            && let Some(ref mut pr_cfg) = parent.create_pr_config
        {
            pr_cfg.conflict_sub_workflow.extend(conflict_steps);
        }
    }

    for (pid, _, merged_steps) in merged_containers {
        if let Some(parent) = parents.iter_mut().find(|p| p.id == pid)
            && parent.step_type == "create_pull_request"
            && let Some(ref mut pr_cfg) = parent.create_pr_config
        {
            pr_cfg.merged_sub_workflow.extend(merged_steps);
        }
    }

    for (pid, _, af_cfg) in action_failure_containers {
        if let Some(parent) = parents.iter_mut().find(|p| p.id == pid)
            && parent.step_type == "create_pull_request"
            && let Some(ref mut pr_cfg) = parent.create_pr_config
        {
            pr_cfg.action_failure_sub_workflow = Some(af_cfg);
        }
    }

    parents
}

fn build_raw_workflow_step_from_row(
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

fn list_workflow_steps(
    conn: &Connection,
    workflow_id: i64,
) -> Result<Vec<WorkflowStep>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id
         FROM workflow_steps
         WHERE workflow_id = ?1
         ORDER BY step_order ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![workflow_id], |row| {
        let id: i64 = row.get(0)?;
        let wf_id: i64 = row.get(1)?;
        build_raw_workflow_step_from_row(row, id, wf_id, 2)
    })?;
    let raw: Vec<RawWorkflowStep> = rows.collect::<Result<_, _>>()?;
    Ok(assemble_workflow_steps(raw))
}

/// Fetches a single workflow by ID, including its ordered script steps.
pub fn get_workflow(conn: &Connection, id: i64) -> Result<Option<Workflow>, rusqlite::Error> {
    let row = conn
        .query_row(
            "SELECT id, project_id, name, is_default, branch_template, base_branch, updated_at, created_at
             FROM workflows
             WHERE id = ?1",
            params![id],
            |row| {
                let is_default_int: i64 = row.get(3)?;
                Ok(Workflow {
                    id: row.get(0)?,
                    project_id: row.get(1)?,
                    name: row.get(2)?,
                    is_default: is_default_int != 0,
                    branch_template: row.get(4)?,
                    base_branch: row.get(5)?,
                    steps: Vec::new(),
                    updated_at: row.get(6)?,
                    created_at: row.get(7)?,
                })
            },
        )
        .optional()?;

    match row {
        Some(mut wf) => {
            wf.steps = list_workflow_steps(conn, wf.id)?;
            Ok(Some(wf))
        }
        None => Ok(None),
    }
}

/// Lists all workflows for a project, ordered with default first then most recently updated.
pub fn list_workflows_for_project(
    conn: &Connection,
    project_id: i64,
) -> Result<Vec<Workflow>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT w.id, w.project_id, w.name, w.is_default, w.branch_template, w.base_branch,
                w.updated_at, w.created_at,
                ws.id, ws.step_order, ws.step_type, ws.label, ws.command, ws.config_json,
                ws.slack_notification_json, ws.parent_step_id
         FROM workflows w
         LEFT JOIN workflow_steps ws ON ws.workflow_id = w.id
         WHERE w.project_id = ?1
         ORDER BY w.is_default DESC, w.updated_at DESC, w.id DESC, ws.step_order ASC, ws.id ASC",
    )?;
    let mut rows = stmt.query(params![project_id])?;
    let mut workflows: Vec<(Workflow, Vec<RawWorkflowStep>)> = Vec::new();
    while let Some(row) = rows.next()? {
        let wf_id: i64 = row.get(0)?;
        if workflows.last().is_none_or(|(wf, _)| wf.id != wf_id) {
            let is_default_int: i64 = row.get(3)?;
            workflows.push((
                Workflow {
                    id: wf_id,
                    project_id: row.get(1)?,
                    name: row.get(2)?,
                    is_default: is_default_int != 0,
                    branch_template: row.get(4)?,
                    base_branch: row.get(5)?,
                    steps: Vec::new(),
                    updated_at: row.get(6)?,
                    created_at: row.get(7)?,
                },
                Vec::new(),
            ));
        }
        let step_id: Option<i64> = row.get(8)?;
        if let Some(sid) = step_id {
            let raw_step = build_raw_workflow_step_from_row(row, sid, wf_id, 9)?;
            if let Some((_, raw_steps)) = workflows.last_mut() {
                raw_steps.push(raw_step);
            }
        }
    }
    Ok(workflows
        .into_iter()
        .map(|(mut wf, raw_steps)| {
            wf.steps = assemble_workflow_steps(raw_steps);
            wf
        })
        .collect())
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
        "github_mcp" => step
            .github_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string()),
        "commit_push" => step
            .commit_push_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string()),
        "create_pull_request" => {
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
        "js_script" => {
            serialize_with_retry_limit(step.js_script_config.as_ref(), step.retry_limit.as_ref())
        }
        "js_install" => step
            .js_install_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string()),
        STEP_TYPE_MAKEFILE => {
            serialize_with_retry_limit(step.makefile_config.as_ref(), step.retry_limit.as_ref())
        }
        STEP_TYPE_UPDATE_PR_DESCRIPTION => step
            .update_pr_description_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string()),
        "ai_agent" => step
            .config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string()),
        STEP_TYPE_ISSUE_UPDATE => step
            .issue_update
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string()),
        STEP_TYPE_SLACK_NOTIFICATION => step
            .slack_notification
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string()),
        _ => {
            let limit = parse_script_retry_limit(step.retry_limit.as_ref(), "Script step")?;
            Ok(Some(
                serde_json::json!({ "command": step.command, "retry_limit": limit }).to_string(),
            ))
        }
    }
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
             VALUES (?1, 0, 'slack_notification', NULL, '', ?2, NULL, ?3)",
            params![workflow_id, slack_cfg_json, node_id],
        )
        .map_err(|e| e.to_string())?;
    }

    if step.step_type != STEP_TYPE_ISSUE_UPDATE
        && let Some(ref issue_update) = step.issue_update
    {
        let upd_cfg_json = serde_json::to_string(issue_update).map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
             VALUES (?1, 1, 'issue_update', NULL, '', ?2, NULL, ?3)",
            params![workflow_id, upd_cfg_json, node_id],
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

    if step.step_type == "create_pull_request"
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
            conn.execute(
                "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
                 VALUES (?1, ?2, ?3, ?4, '', ?5, NULL, ?6)",
                params![
                    workflow_id,
                    (manual_idx + 1) as i32,
                    STEP_TYPE_MANUAL_SUB_WORKFLOW,
                    label,
                    meta_json,
                    node_id,
                ],
            )
            .map_err(|e| e.to_string())?;
            let manual_node_id = conn.last_insert_rowid();
            for (sub_idx, sub_step) in manual.steps.iter().enumerate() {
                insert_workflow_step_node(
                    conn,
                    workflow_id,
                    Some(manual_node_id),
                    (sub_idx + 1) as i32,
                    sub_step,
                )?;
            }
        }
        if !pr_cfg.conflict_sub_workflow.is_empty() {
            conn.execute(
                "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
                 VALUES (?1, 1, ?2, NULL, '', NULL, NULL, ?3)",
                params![workflow_id, STEP_TYPE_CONFLICT_SUB_WORKFLOW, node_id],
            )
            .map_err(|e| e.to_string())?;
            let conflict_node_id = conn.last_insert_rowid();
            for (sub_idx, sub_step) in pr_cfg.conflict_sub_workflow.iter().enumerate() {
                insert_workflow_step_node(
                    conn,
                    workflow_id,
                    Some(conflict_node_id),
                    (sub_idx + 1) as i32,
                    sub_step,
                )?;
            }
        }
        if !pr_cfg.merged_sub_workflow.is_empty() {
            conn.execute(
                "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
                 VALUES (?1, 1, ?2, NULL, '', NULL, NULL, ?3)",
                params![workflow_id, STEP_TYPE_MERGED_SUB_WORKFLOW, node_id],
            )
            .map_err(|e| e.to_string())?;
            let merged_node_id = conn.last_insert_rowid();
            for (sub_idx, sub_step) in pr_cfg.merged_sub_workflow.iter().enumerate() {
                insert_workflow_step_node(
                    conn,
                    workflow_id,
                    Some(merged_node_id),
                    (sub_idx + 1) as i32,
                    sub_step,
                )?;
            }
        }
        if let Some(ref af_cfg) = pr_cfg.action_failure_sub_workflow {
            let meta_json = serde_json::to_string(&ActionFailureSubWorkflowNodeMeta {
                watched_workflows: af_cfg.watched_workflows.clone(),
                auto_retry: af_cfg.auto_retry,
            })
            .map_err(|e| e.to_string())?;
            conn.execute(
                "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json, parent_step_id)
                 VALUES (?1, 1, ?2, NULL, '', ?3, NULL, ?4)",
                params![
                    workflow_id,
                    STEP_TYPE_ACTION_FAILURE_SUB_WORKFLOW,
                    meta_json,
                    node_id
                ],
            )
            .map_err(|e| e.to_string())?;
            let af_node_id = conn.last_insert_rowid();
            for (sub_idx, sub_step) in af_cfg.steps.iter().enumerate() {
                insert_workflow_step_node(
                    conn,
                    workflow_id,
                    Some(af_node_id),
                    (sub_idx + 1) as i32,
                    sub_step,
                )?;
            }
        }
    }

    Ok(())
}

fn replace_workflow_steps(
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

/// Creates a new workflow for a project with its linear script steps.
pub fn create_workflow(
    conn: &Connection,
    project_id: i64,
    name: &str,
    is_default: bool,
    branch_template: &str,
    base_branch: Option<&str>,
    steps: &[WorkflowStepInput],
) -> Result<Workflow, String> {
    let (wf_name, template, normalized_steps) =
        validate_workflow_inputs(name, branch_template, steps)?;
    let normalized_base = base_branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;

    if is_default {
        tx.execute(
            "UPDATE workflows SET is_default = 0 WHERE project_id = ?1",
            params![project_id],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.execute(
        "INSERT INTO workflows (project_id, name, is_default, branch_template, base_branch)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            project_id,
            wf_name,
            if is_default { 1 } else { 0 },
            template,
            normalized_base.as_deref(),
        ],
    )
    .map_err(|e| e.to_string())?;

    let workflow_id = tx.last_insert_rowid();
    replace_workflow_steps(&tx, workflow_id, &normalized_steps)?;

    if is_default {
        tx.execute(
            "UPDATE projects
             SET orchestrator_workflow_id = ?2
             WHERE id = ?1 AND orchestrator_workflow_id IS NULL",
            params![project_id, workflow_id],
        )
        .map_err(|e| e.to_string())?;
    }

    let workflow = get_workflow(&tx, workflow_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Created workflow not found".to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(workflow)
}

/// Updates an existing workflow and replaces its script steps.
pub fn update_workflow(
    conn: &Connection,
    workflow_id: i64,
    name: &str,
    is_default: bool,
    branch_template: &str,
    base_branch: Option<&str>,
    steps: &[WorkflowStepInput],
) -> Result<Workflow, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;

    let existing = get_workflow(&tx, workflow_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Workflow {workflow_id} not found"))?;

    let (wf_name, template, normalized_steps) =
        validate_workflow_inputs(name, branch_template, steps)?;
    let normalized_base = base_branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    if is_default {
        tx.execute(
            "UPDATE workflows SET is_default = 0 WHERE project_id = ?1 AND id != ?2",
            params![existing.project_id, workflow_id],
        )
        .map_err(|e| e.to_string())?;
    }

    tx.execute(
        "UPDATE workflows
         SET name = ?2,
             is_default = ?3,
             branch_template = ?4,
             base_branch = ?5,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE id = ?1",
        params![
            workflow_id,
            wf_name,
            if is_default { 1 } else { 0 },
            template,
            normalized_base.as_deref(),
        ],
    )
    .map_err(|e| e.to_string())?;

    replace_workflow_steps(&tx, workflow_id, &normalized_steps)?;

    if is_default {
        tx.execute(
            "UPDATE projects
             SET orchestrator_workflow_id = ?2
             WHERE id = ?1 AND orchestrator_workflow_id IS NULL",
            params![existing.project_id, workflow_id],
        )
        .map_err(|e| e.to_string())?;
    }

    let workflow = get_workflow(&tx, workflow_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Updated workflow not found".to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(workflow)
}

/// Deletes a workflow and its steps by ID.
pub fn delete_workflow(conn: &Connection, workflow_id: i64) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM workflow_steps WHERE workflow_id = ?1",
        params![workflow_id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM workflows WHERE id = ?1", params![workflow_id])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{add_project, init_schema};
    use std::fs;

    fn make_script_step_input(label: Option<&str>, command: &str) -> WorkflowStepInput {
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: label.map(ToString::to_string),
            command: command.to_string(),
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
    fn test_workflow_crud_and_default_switching() {
        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("wf-repo");
        fs::create_dir_all(&repo).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo.to_str().unwrap()).unwrap();

        let wf1 = create_workflow(
            &conn,
            project.id,
            "Frontend Setup",
            true,
            "feat/{key}-{title}",
            Some("main"),
            &[
                WorkflowStepInput {
                    step_type: "script".to_string(),
                    label: Some("Install deps".to_string()),
                    command: "pnpm install".to_string(),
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
                },
                WorkflowStepInput {
                    step_type: "script".to_string(),
                    label: None,
                    command: "pnpm build".to_string(),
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
                },
            ],
        )
        .unwrap();
        assert!(wf1.is_default);
        assert_eq!(wf1.branch_template, "feat/{key}-{title}");
        assert_eq!(wf1.base_branch.as_deref(), Some("main"));
        assert_eq!(wf1.steps.len(), 2);
        assert_eq!(wf1.steps[0].label.as_deref(), Some("Install deps"));
        assert_eq!(wf1.steps[1].command, "pnpm build");

        let wf2 = create_workflow(
            &conn,
            project.id,
            "Quick Fix",
            true,
            "fix/{key}-{title}",
            None,
            &[],
        )
        .unwrap();
        assert!(wf2.is_default);

        let all = list_workflows_for_project(&conn, project.id).unwrap();
        assert_eq!(all.len(), 2);
        let refreshed_wf1 = get_workflow(&conn, wf1.id).unwrap().unwrap();
        assert!(!refreshed_wf1.is_default);

        let updated_wf1 = update_workflow(
            &conn,
            wf1.id,
            "Frontend Full",
            true,
            "feat/{key}/{title}",
            Some("develop"),
            &[
                WorkflowStepInput {
                    step_type: "script".to_string(),
                    label: Some("Test".to_string()),
                    command: "pnpm test".to_string(),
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
                },
                WorkflowStepInput {
                    step_type: "ai_agent".to_string(),
                    label: Some("Implement ticket".to_string()),
                    command: String::new(),
                    config: Some(AiAgentConfig {
                        agent: "claude".to_string(),
                        model: Some("sonnet".to_string()),
                        effort: Some("high".to_string()),
                        permission_mode: "acceptEdits".to_string(),
                        sandbox: false,
                        interactive: false,
                        prompt: "Solve {key}: {title}".to_string(),
                    }),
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
                },
            ],
        )
        .unwrap();
        assert_eq!(updated_wf1.name, "Frontend Full");
        assert!(updated_wf1.is_default);
        assert_eq!(updated_wf1.steps.len(), 2);
        assert_eq!(updated_wf1.steps[0].command, "pnpm test");
        assert_eq!(updated_wf1.steps[1].step_type, "ai_agent");
        assert_eq!(
            updated_wf1.steps[1].command,
            "Claude Code (sonnet, high effort)"
        );
        assert_eq!(
            updated_wf1.steps[1].config.as_ref().unwrap().prompt,
            "Solve {key}: {title}"
        );

        delete_workflow(&conn, wf2.id).unwrap();
        assert_eq!(
            list_workflows_for_project(&conn, project.id).unwrap().len(),
            1
        );
    }

    #[test]
    fn list_workflows_for_project_handles_zero_step_multi_step_ordering_and_isolation() {
        let base = crate::test_support::tempdir().unwrap();
        let d1 = base.path().join("proj-a");
        let d2 = base.path().join("proj-b");
        fs::create_dir_all(&d1).unwrap();
        fs::create_dir_all(&d2).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let p1 = add_project(&conn, d1.to_str().unwrap()).unwrap();
        let p2 = add_project(&conn, d2.to_str().unwrap()).unwrap();

        // Zero-step non-default workflow (older updated_at)
        let wf_zero = create_workflow(&conn, p1.id, "Empty WF", false, "{key}", None, &[]).unwrap();
        conn.execute(
            "UPDATE workflows SET updated_at = '2026-01-01T00:00:00Z' WHERE id = ?1",
            params![wf_zero.id],
        )
        .unwrap();

        // Multi-step non-default workflow (newer updated_at)
        let wf_two = create_workflow(
            &conn,
            p1.id,
            "Build & Test",
            false,
            "feat/{key}",
            Some("main"),
            &[
                make_script_step_input(Some("Install"), "pnpm install"),
                make_script_step_input(Some("Test"), "pnpm test"),
            ],
        )
        .unwrap();
        conn.execute(
            "UPDATE workflows SET updated_at = '2026-06-01T00:00:00Z' WHERE id = ?1",
            params![wf_two.id],
        )
        .unwrap();

        // Default workflow with typed step configs + slack notification
        let wf_default = create_workflow(
            &conn,
            p1.id,
            "Default Full",
            true,
            "fix/{key}",
            None,
            &[
                WorkflowStepInput {
                    step_type: "ai_agent".to_string(),
                    label: Some("Implement".to_string()),
                    command: String::new(),
                    config: Some(AiAgentConfig {
                        agent: "claude".to_string(),
                        model: Some("sonnet".to_string()),
                        effort: Some("medium".to_string()),
                        permission_mode: "acceptEdits".to_string(),
                        sandbox: false,
                        interactive: false,
                        prompt: "Fix {key}".to_string(),
                    }),
                    github_config: None,
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: None,
                    js_install_config: None,
                    makefile_config: None,
                    slack_notification: Some(SlackNotificationConfig {
                        channel_id: "C123".to_string(),
                        message_template: "Done {key}".to_string(),
                    }),
                    issue_update: Some(IssueUpdateConfig {
                        status: "In Progress".to_string(),
                        assign_to_me: true,
                        skip_if_failed: false,
                        status_condition: "completed".to_string(),
                    }),
                    retry_limit: None,
                    failure_sub_workflow: Vec::new(),
                },
                WorkflowStepInput {
                    step_type: "js_script".to_string(),
                    label: Some("Verify".to_string()),
                    command: String::new(),
                    config: None,
                    github_config: None,
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: Some(JsScriptStepConfig {
                        package_manager: "pnpm".to_string(),
                        script: "verify:fast".to_string(),
                        cwd: ".".to_string(),
                        args: String::new(),
                    }),
                    js_install_config: None,
                    makefile_config: None,
                    slack_notification: None,
                    issue_update: None,
                    retry_limit: None,
                    failure_sub_workflow: Vec::new(),
                },
            ],
        )
        .unwrap();

        // Other project's workflow must not appear for p1
        let _wf_other = create_workflow(
            &conn,
            p2.id,
            "Other Project WF",
            true,
            "{key}",
            None,
            &[make_script_step_input(None, "echo other")],
        )
        .unwrap();

        let listed = list_workflows_for_project(&conn, p1.id).unwrap();
        assert_eq!(listed.len(), 3);
        assert_eq!(listed[0].id, wf_default.id);
        assert_eq!(listed[1].id, wf_two.id);
        assert_eq!(listed[2].id, wf_zero.id);
        assert!(listed[2].steps.is_empty());

        for wf in &listed {
            let single = get_workflow(&conn, wf.id).unwrap().unwrap();
            assert_eq!(wf, &single);
        }

        // Verify issue_update is persisted as a child row with parent_step_id.
        let child_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workflow_steps WHERE workflow_id = ?1 AND parent_step_id IS NOT NULL AND step_type = 'issue_update'",
                params![wf_default.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(child_count, 1);
        assert_eq!(
            wf_default.steps[0].issue_update,
            Some(IssueUpdateConfig {
                status: "In Progress".to_string(),
                assign_to_me: true,
                skip_if_failed: false,
                status_condition: "completed".to_string(),
            })
        );

        // Verify slack_notification is persisted as a child row and slack_notification_json is NULL.
        let slack_child_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workflow_steps WHERE workflow_id = ?1 AND parent_step_id IS NOT NULL AND step_type = 'slack_notification'",
                params![wf_default.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(slack_child_count, 1);
        let legacy_slack_cols: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workflow_steps WHERE workflow_id = ?1 AND slack_notification_json IS NOT NULL",
                params![wf_default.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(legacy_slack_cols, 0);
    }

    #[test]
    fn create_and_list_workflow_round_trips_manual_sub_workflows_and_sidekicks() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let dir = crate::test_support::tempdir().unwrap();
        let proj = add_project(&conn, dir.path().to_str().unwrap()).unwrap();

        let pr_step = WorkflowStepInput {
            step_type: "create_pull_request".to_string(),
            label: Some("Open PR".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: Some(CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "{title}\n\n{summary}".to_string(),
                prompt: "Summarize PR".to_string(),
                agent: "claude".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: vec![make_script_step_input(
                    Some("Review Check"),
                    "pnpm check",
                )],
                manual_sub_workflows: vec![
                    ManualSubWorkflowConfig {
                        id: "fix_tests".to_string(),
                        name: "Fix Tests".to_string(),
                        steps: vec![
                            WorkflowStepInput {
                                step_type: "ai_agent".to_string(),
                                label: Some("Apply Prompt".to_string()),
                                command: String::new(),
                                config: Some(AiAgentConfig {
                                    agent: "claude".to_string(),
                                    model: None,
                                    effort: None,
                                    permission_mode: "default".to_string(),
                                    sandbox: false,
                                    interactive: false,
                                    prompt: "Handle request: {prompt}".to_string(),
                                }),
                                github_config: None,
                                commit_push_config: None,
                                create_pr_config: None,
                                update_pr_description_config: None,
                                js_script_config: None,
                                js_install_config: None,
                                makefile_config: None,
                                slack_notification: Some(SlackNotificationConfig {
                                    channel_id: "C123".to_string(),
                                    message_template: "Done: {prompt}".to_string(),
                                }),
                                issue_update: None,
                                retry_limit: None,
                                failure_sub_workflow: Vec::new(),
                            },
                            make_script_step_input(Some("Run Tests"), "pnpm test"),
                        ],
                    },
                    ManualSubWorkflowConfig {
                        id: "rebase".to_string(),
                        name: "Rebase".to_string(),
                        steps: vec![make_script_step_input(
                            Some("Rebase Main"),
                            "git rebase main",
                        )],
                    },
                ],
                conflict_sub_workflow: vec![make_script_step_input(
                    Some("Resolve Conflicts"),
                    "git status",
                )],
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            }),
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };

        let created = create_workflow(
            &conn,
            proj.id,
            "PR With Manual",
            true,
            "feat/{key}",
            Some("main"),
            &[pr_step],
        )
        .unwrap();

        let listed = list_workflows_for_project(&conn, proj.id).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0], created);

        let pr_cfg = created.steps[0].create_pr_config.as_ref().unwrap();
        assert_eq!(pr_cfg.review_sub_workflow.len(), 1);
        assert_eq!(pr_cfg.manual_sub_workflows.len(), 2);
        assert_eq!(pr_cfg.manual_sub_workflows[0].id, "fix_tests");
        assert_eq!(pr_cfg.manual_sub_workflows[0].name, "Fix Tests");
        assert_eq!(pr_cfg.manual_sub_workflows[0].steps.len(), 2);
        assert_eq!(
            pr_cfg.manual_sub_workflows[0].steps[0]
                .config
                .as_ref()
                .unwrap()
                .prompt,
            "Handle request: {prompt}"
        );
        assert_eq!(
            pr_cfg.manual_sub_workflows[0].steps[0]
                .slack_notification
                .as_ref()
                .unwrap()
                .channel_id,
            "C123"
        );
        assert_eq!(pr_cfg.manual_sub_workflows[1].id, "rebase");
        assert_eq!(pr_cfg.manual_sub_workflows[1].name, "Rebase");
        assert_eq!(pr_cfg.conflict_sub_workflow.len(), 1);
        assert_eq!(
            pr_cfg.conflict_sub_workflow[0].label.as_deref(),
            Some("Resolve Conflicts")
        );
        assert_eq!(pr_cfg.conflict_sub_workflow[0].command, "git status");
    }

    #[test]
    fn test_workflow_persists_and_loads_makefile_step() {
        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("go-repo");
        fs::create_dir_all(&repo).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo.to_str().unwrap()).unwrap();

        let wf = create_workflow(
            &conn,
            project.id,
            "Go CI",
            true,
            "feat/{key}",
            None,
            &[WorkflowStepInput {
                step_type: "makefile".to_string(),
                label: Some("Run Go Tests".to_string()),
                command: String::new(),
                config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: Some(MakefileStepConfig {
                    makefile_path: "services/api/makefile".to_string(),
                    target: "test".to_string(),
                    args: "-v".to_string(),
                }),
                slack_notification: None,
                issue_update: None,
                retry_limit: None,
                failure_sub_workflow: Vec::new(),
            }],
        )
        .unwrap();

        assert_eq!(wf.steps.len(), 1);
        assert_eq!(wf.steps[0].step_type, "makefile");
        assert_eq!(
            wf.steps[0].command,
            "make -f makefile test -v (in services/api)"
        );
        assert_eq!(
            wf.steps[0].makefile_config,
            Some(MakefileStepConfig {
                makefile_path: "services/api/makefile".to_string(),
                target: "test".to_string(),
                args: "-v".to_string(),
            })
        );
    }

    #[test]
    fn create_and_list_workflow_round_trips_update_pr_description_in_sub_workflows() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("proj-update-pr");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let proj = crate::db::add_project(&conn, proj_dir.to_str().unwrap()).unwrap();

        let review_update_step = WorkflowStepInput {
            step_type: STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
            label: Some("Update PR Description".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: Some(UpdatePrDescriptionStepConfig {
                prompt: "Update PR from review fixes".to_string(),
                agent: "local".to_string(),
                model: Some("qwen3-4b-instruct-2507".to_string()),
                effort: None,
                base_branch: Some("main".to_string()),
            }),
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };

        let manual_update_step = WorkflowStepInput {
            step_type: STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
            label: None,
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: Some(UpdatePrDescriptionStepConfig {
                prompt: String::new(),
                agent: "claude".to_string(),
                model: None,
                effort: Some("medium".to_string()),
                base_branch: None,
            }),
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };

        let pr_step = WorkflowStepInput {
            step_type: "create_pull_request".to_string(),
            label: Some("Create PR".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: Some(CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "{summary}".to_string(),
                prompt: "Summarize".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: vec![review_update_step],
                manual_sub_workflows: vec![ManualSubWorkflowConfig {
                    id: "sync_pr".to_string(),
                    name: "Sync PR".to_string(),
                    steps: vec![manual_update_step],
                }],
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            }),
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };

        let created = create_workflow(
            &conn,
            proj.id,
            "PR Sync Flow",
            true,
            "feat/{key}",
            Some("main"),
            &[pr_step],
        )
        .unwrap();

        let listed = list_workflows_for_project(&conn, proj.id).unwrap();
        assert_eq!(listed, vec![created.clone()]);
        let pr_cfg = created.steps[0].create_pr_config.as_ref().unwrap();
        assert_eq!(
            pr_cfg.review_sub_workflow[0].step_type,
            STEP_TYPE_UPDATE_PR_DESCRIPTION
        );
        assert_eq!(
            pr_cfg.review_sub_workflow[0]
                .update_pr_description_config
                .as_ref()
                .unwrap()
                .prompt,
            "Update PR from review fixes"
        );
        assert_eq!(
            pr_cfg.manual_sub_workflows[0].steps[0]
                .update_pr_description_config
                .as_ref()
                .unwrap()
                .agent,
            "claude"
        );
    }

    #[test]
    fn create_and_list_workflow_round_trips_failure_sub_workflows_and_retry_limits() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("proj-failure-sub");
        fs::create_dir_all(&proj_dir).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();

        let fix_step = WorkflowStepInput {
            step_type: "ai_agent".to_string(),
            label: Some("AI Fix".to_string()),
            command: String::new(),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: None,
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "Fix failure:\n{script_output}".to_string(),
            }),
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: Some(SlackNotificationConfig {
                channel_id: "C999".to_string(),
                message_template: "Fixed".to_string(),
            }),
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };

        let mut script_step = make_script_step_input(Some("Run Tests"), "cargo test");
        script_step.retry_limit = Some(serde_json::json!(2));
        script_step.failure_sub_workflow = vec![fix_step.clone()];

        let js_step = WorkflowStepInput {
            step_type: "js_script".to_string(),
            label: Some("JS Lint".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: Some(JsScriptStepConfig {
                package_manager: "pnpm".to_string(),
                script: "lint".to_string(),
                cwd: ".".to_string(),
                args: String::new(),
            }),
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: vec![fix_step.clone()],
        };

        let mk_step = WorkflowStepInput {
            step_type: "makefile".to_string(),
            label: Some("Make Check".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: Some(MakefileStepConfig {
                makefile_path: "Makefile".to_string(),
                target: "check".to_string(),
                args: String::new(),
            }),
            slack_notification: None,
            issue_update: None,
            retry_limit: Some(serde_json::json!(4)),
            failure_sub_workflow: vec![fix_step],
        };

        let created = create_workflow(
            &conn,
            proj.id,
            "Failure Loop WF",
            true,
            "feat/{key}",
            None,
            &[script_step, js_step, mk_step],
        )
        .unwrap();

        let listed = list_workflows_for_project(&conn, proj.id).unwrap();
        assert_eq!(listed, vec![created.clone()]);

        assert_eq!(created.steps[0].retry_limit, Some(2));
        assert_eq!(created.steps[0].failure_sub_workflow.len(), 1);
        assert_eq!(
            created.steps[0].failure_sub_workflow[0]
                .config
                .as_ref()
                .unwrap()
                .prompt,
            "Fix failure:\n{script_output}"
        );
        assert_eq!(
            created.steps[0].failure_sub_workflow[0]
                .slack_notification
                .as_ref()
                .unwrap()
                .channel_id,
            "C999"
        );

        // js_script defaulted to 3
        assert_eq!(created.steps[1].retry_limit, Some(3));
        assert_eq!(created.steps[1].failure_sub_workflow.len(), 1);

        // makefile kept 4
        assert_eq!(created.steps[2].retry_limit, Some(4));
        assert_eq!(created.steps[2].failure_sub_workflow.len(), 1);
    }

    #[test]
    fn create_and_list_workflow_round_trips_standalone_and_sidekick_issue_update_steps() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let dir = crate::test_support::tempdir().unwrap();
        let proj = add_project(&conn, dir.path().to_str().unwrap()).unwrap();

        let mut script_with_sidekick = make_script_step_input(Some("Run tests"), "pnpm test");
        script_with_sidekick.issue_update = Some(IssueUpdateConfig {
            status: "In Progress".to_string(),
            assign_to_me: false,
            skip_if_failed: true,
            status_condition: String::new(),
        });

        let standalone_issue_step = WorkflowStepInput {
            step_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
            label: Some("Mark Done".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: Some(SlackNotificationConfig {
                channel_id: "C777".to_string(),
                message_template: "Issue updated".to_string(),
            }),
            issue_update: Some(IssueUpdateConfig {
                status: "  Done  ".to_string(),
                assign_to_me: true,
                skip_if_failed: false,
                status_condition: "COMPLETED".to_string(),
            }),
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };

        let created = create_workflow(
            &conn,
            proj.id,
            "Standalone Issue Flow",
            true,
            "feat/{key}",
            None,
            &[script_with_sidekick, standalone_issue_step],
        )
        .unwrap();

        let top_level_issue_rows: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workflow_steps WHERE workflow_id = ?1 AND parent_step_id IS NULL AND step_type = 'issue_update'",
                params![created.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(top_level_issue_rows, 1);

        let sidekick_issue_rows: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workflow_steps WHERE workflow_id = ?1 AND parent_step_id IS NOT NULL AND step_type = 'issue_update'",
                params![created.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(sidekick_issue_rows, 1);

        let listed = list_workflows_for_project(&conn, proj.id).unwrap();
        assert_eq!(listed, vec![created.clone()]);
        assert_eq!(created.steps.len(), 2);
        assert_eq!(created.steps[0].step_type, "script");
        assert_eq!(
            created.steps[0].issue_update,
            Some(IssueUpdateConfig {
                status: "In Progress".to_string(),
                assign_to_me: false,
                skip_if_failed: true,
                status_condition: String::new(),
            })
        );
        assert_eq!(created.steps[1].step_type, STEP_TYPE_ISSUE_UPDATE);
        assert_eq!(created.steps[1].label.as_deref(), Some("Mark Done"));
        assert_eq!(created.steps[1].command, "Issue → Done");
        assert_eq!(
            created.steps[1].issue_update,
            Some(IssueUpdateConfig {
                status: "Done".to_string(),
                assign_to_me: true,
                skip_if_failed: false,
                status_condition: "completed".to_string(),
            })
        );
        assert_eq!(
            created.steps[1].slack_notification,
            Some(SlackNotificationConfig {
                channel_id: "C777".to_string(),
                message_template: "Issue updated".to_string(),
            })
        );

        let updated = update_workflow(
            &conn,
            created.id,
            "Standalone Issue Flow",
            true,
            "feat/{key}",
            None,
            &[WorkflowStepInput {
                step_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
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
                issue_update: Some(IssueUpdateConfig {
                    status: "In review".to_string(),
                    assign_to_me: false,
                    skip_if_failed: true,
                    status_condition: String::new(),
                }),
                retry_limit: None,
                failure_sub_workflow: Vec::new(),
            }],
        )
        .unwrap();
        assert_eq!(updated.steps.len(), 1);
        assert_eq!(updated.steps[0].step_type, STEP_TYPE_ISSUE_UPDATE);
        assert_eq!(updated.steps[0].command, "Issue → In review");
        assert_eq!(
            updated.steps[0].issue_update.as_ref().unwrap().status,
            "In review"
        );
    }

    #[test]
    fn merged_sub_workflow_round_trips_all_allowed_step_types_in_order() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let proj = crate::db::add_project(&conn, base.path().to_str().unwrap()).unwrap();

        let issue_step = WorkflowStepInput {
            step_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
            label: Some("Move to Done".to_string()),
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
            issue_update: Some(IssueUpdateConfig {
                status: "Done".to_string(),
                assign_to_me: false,
                skip_if_failed: false,
                status_condition: String::new(),
            }),
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };
        let slack_step = WorkflowStepInput {
            step_type: STEP_TYPE_SLACK_NOTIFICATION.to_string(),
            label: Some("Notify Release".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: Some(SlackNotificationConfig {
                channel_id: "C-RELEASES".to_string(),
                message_template: "Merged {pr_url}".to_string(),
            }),
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };
        let mut script_step = make_script_step_input(Some("Post-merge cleanup"), "echo cleaned");
        script_step.slack_notification = Some(SlackNotificationConfig {
            channel_id: "C-OPS".to_string(),
            message_template: "Cleanup finished".to_string(),
        });
        let ai_step = WorkflowStepInput {
            step_type: "ai_agent".to_string(),
            label: Some("Draft changelog".to_string()),
            command: String::new(),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: None,
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "Write release note for {pr_title}".to_string(),
            }),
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
        };

        let pr_step = WorkflowStepInput {
            step_type: "create_pull_request".to_string(),
            label: Some("Open PR".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: Some(CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "PR template".to_string(),
                prompt: "Describe changes".to_string(),
                agent: "claude".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: vec![issue_step, slack_step, script_step, ai_step],
                action_failure_sub_workflow: None,
            }),
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };

        let created = create_workflow(
            &conn,
            proj.id,
            "Merged Flow",
            true,
            "feat/{key}",
            None,
            &[pr_step],
        )
        .unwrap();
        let reloaded = get_workflow(&conn, created.id).unwrap().unwrap();
        let pr_cfg = reloaded.steps[0].create_pr_config.as_ref().unwrap();
        assert_eq!(pr_cfg.merged_sub_workflow.len(), 4);
        assert_eq!(
            pr_cfg.merged_sub_workflow[0].step_type,
            STEP_TYPE_ISSUE_UPDATE
        );
        assert_eq!(
            pr_cfg.merged_sub_workflow[0].label.as_deref(),
            Some("Move to Done")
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
            pr_cfg.merged_sub_workflow[1].label.as_deref(),
            Some("Notify Release")
        );
        assert_eq!(
            pr_cfg.merged_sub_workflow[1]
                .slack_notification
                .as_ref()
                .unwrap()
                .channel_id,
            "C-RELEASES"
        );
        assert_eq!(pr_cfg.merged_sub_workflow[2].step_type, "script");
        assert_eq!(pr_cfg.merged_sub_workflow[2].command, "echo cleaned");
        assert_eq!(
            pr_cfg.merged_sub_workflow[2]
                .slack_notification
                .as_ref()
                .unwrap()
                .channel_id,
            "C-OPS"
        );
        assert_eq!(pr_cfg.merged_sub_workflow[3].step_type, "ai_agent");
        assert_eq!(
            pr_cfg.merged_sub_workflow[3]
                .config
                .as_ref()
                .unwrap()
                .prompt,
            "Write release note for {pr_title}"
        );
    }

    #[test]
    fn action_failure_sub_workflow_round_trips_watched_workflows_auto_retry_and_steps() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("proj-af");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let proj = crate::db::add_project(&conn, proj_dir.to_str().unwrap()).unwrap();

        let ai_step = WorkflowStepInput {
            step_type: "ai_agent".to_string(),
            label: Some("Fix CI Failure".to_string()),
            command: String::new(),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: None,
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "Fix {steps.pr_action_failure_event.workflow} step {steps.pr_action_failure_event.step}".to_string(),
            }),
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
        };

        let pr_step = WorkflowStepInput {
            step_type: "create_pull_request".to_string(),
            label: Some("Open PR".to_string()),
            command: String::new(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: Some(CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "{summary}".to_string(),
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
                        ".github/workflows/ci.yml".to_string(),
                        ".github/workflows/lint.yml".to_string(),
                    ],
                    auto_retry: true,
                    steps: vec![ai_step],
                }),
            }),
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        };

        let created = create_workflow(
            &conn,
            proj.id,
            "Action Failure Flow",
            true,
            "feat/{key}",
            None,
            &[pr_step],
        )
        .unwrap();
        let listed = list_workflows_for_project(&conn, proj.id).unwrap();
        assert_eq!(listed, vec![created.clone()]);
        let af = created.steps[0]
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
                ".github/workflows/lint.yml".to_string(),
            ]
        );
        assert!(af.auto_retry);
        assert_eq!(af.steps.len(), 1);
        assert_eq!(af.steps[0].step_type, "ai_agent");
    }
}
