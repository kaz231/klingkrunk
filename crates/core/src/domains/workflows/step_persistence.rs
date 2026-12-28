use super::types::{
    AiAgentConfig, CommitPushStepConfig, CreatePullRequestStepConfig, DEFAULT_SCRIPT_RETRY_LIMIT,
    EndNodeConfig, GithubMcpStepConfig, IssueUpdateConfig, JsInstallStepConfig, JsScriptStepConfig,
    MakefileStepConfig, SlackNotificationConfig, StartNodeConfig, UpdatePrDescriptionStepConfig,
    WorkflowEdge, WorkflowGraphInput, WorkflowLoopGroup, WorkflowLoopGroupInput, WorkflowNode,
    WorkflowNodeEvent, WorkflowNodeInput, WorkflowNodeType,
};
use super::validation::{LoopIterationLimit, parse_script_retry_limit};
use rusqlite::{Connection, Row, params};
use serde::Serialize;
use serde::de::DeserializeOwned;

fn parse_node_config<T: DeserializeOwned>(
    node_type: WorkflowNodeType,
    expected_type: WorkflowNodeType,
    config_json: Option<&str>,
) -> Option<T> {
    if node_type != expected_type {
        return None;
    }
    config_json.and_then(|raw| serde_json::from_str::<T>(raw).ok())
}

fn serialize_opt_json<T: Serialize>(cfg: Option<&T>) -> Result<Option<String>, String> {
    cfg.map(serde_json::to_string)
        .transpose()
        .map_err(|e| e.to_string())
}

fn serialize_with_retry_limit<T: Serialize>(
    cfg: Option<&T>,
    retry_limit: Option<&serde_json::Value>,
) -> Result<Option<String>, String> {
    let Some(cfg) = cfg else {
        return Ok(None);
    };
    let mut val = serde_json::to_value(cfg).map_err(|e| e.to_string())?;
    let limit = parse_script_retry_limit(retry_limit, "Script node")?;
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

fn serialize_node_config(
    node_type: WorkflowNodeType,
    node: &WorkflowNodeInput,
) -> Result<Option<String>, String> {
    match node_type {
        WorkflowNodeType::Start => serialize_opt_json(node.start_config.as_ref()),
        WorkflowNodeType::End => serialize_opt_json(node.end_config.as_ref()),
        WorkflowNodeType::GithubMcp => serialize_opt_json(node.github_config.as_ref()),
        WorkflowNodeType::CommitPush => serialize_opt_json(node.commit_push_config.as_ref()),
        WorkflowNodeType::CreatePullRequest => serialize_opt_json(node.create_pr_config.as_ref()),
        WorkflowNodeType::JsScript => {
            serialize_with_retry_limit(node.js_script_config.as_ref(), node.retry_limit.as_ref())
        }
        WorkflowNodeType::JsInstall => serialize_opt_json(node.js_install_config.as_ref()),
        WorkflowNodeType::Makefile => {
            serialize_with_retry_limit(node.makefile_config.as_ref(), node.retry_limit.as_ref())
        }
        WorkflowNodeType::UpdatePrDescription => {
            serialize_opt_json(node.update_pr_description_config.as_ref())
        }
        WorkflowNodeType::AiAgent => serialize_opt_json(node.config.as_ref()),
        WorkflowNodeType::IssueUpdate => serialize_opt_json(node.issue_update.as_ref()),
        WorkflowNodeType::SlackNotification => serialize_opt_json(node.slack_notification.as_ref()),
        WorkflowNodeType::Script => {
            let limit = parse_script_retry_limit(node.retry_limit.as_ref(), "Script node")?;
            Ok(Some(
                serde_json::json!({ "command": node.command, "retry_limit": limit }).to_string(),
            ))
        }
    }
}

/// Maps a `workflow_nodes` SQL row (with `node_key` starting at `offset`) into a [`WorkflowNode`].
pub(super) fn build_workflow_node_from_row(
    row: &Row<'_>,
    id: i64,
    workflow_id: i64,
    offset: usize,
) -> Result<WorkflowNode, rusqlite::Error> {
    let node_key: String = row.get(offset)?;
    let raw_node_type: String = row.get(offset + 1)?;
    let label: Option<String> = row.get(offset + 2)?;
    let command: String = row.get(offset + 3)?;
    let config_json: Option<String> = row.get(offset + 4)?;
    let slack_notification_json: Option<String> = row.get(offset + 5)?;
    let issue_update_json: Option<String> = row.get(offset + 6)?;
    let loop_group_key: Option<String> = row.get(offset + 7)?;

    let node_type = WorkflowNodeType::parse(&raw_node_type).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(
            offset + 1,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, err)),
        )
    })?;

    let raw_cfg = config_json.as_deref();
    let resolved_command = if node_type == WorkflowNodeType::Script {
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

    let start_config = if node_type == WorkflowNodeType::Start {
        Some(
            parse_node_config::<StartNodeConfig>(node_type, WorkflowNodeType::Start, raw_cfg)
                .unwrap_or_default(),
        )
    } else {
        None
    };
    let end_config = if node_type == WorkflowNodeType::End {
        Some(
            parse_node_config::<EndNodeConfig>(node_type, WorkflowNodeType::End, raw_cfg)
                .unwrap_or_default(),
        )
    } else {
        None
    };
    let config: Option<AiAgentConfig> =
        parse_node_config(node_type, WorkflowNodeType::AiAgent, raw_cfg);
    let github_config: Option<GithubMcpStepConfig> =
        parse_node_config(node_type, WorkflowNodeType::GithubMcp, raw_cfg);
    let commit_push_config: Option<CommitPushStepConfig> =
        parse_node_config(node_type, WorkflowNodeType::CommitPush, raw_cfg);
    let create_pr_config: Option<CreatePullRequestStepConfig> =
        parse_node_config(node_type, WorkflowNodeType::CreatePullRequest, raw_cfg);
    let update_pr_description_config: Option<UpdatePrDescriptionStepConfig> =
        parse_node_config(node_type, WorkflowNodeType::UpdatePrDescription, raw_cfg);
    let js_script_config: Option<JsScriptStepConfig> =
        parse_node_config(node_type, WorkflowNodeType::JsScript, raw_cfg);
    let js_install_config: Option<JsInstallStepConfig> =
        parse_node_config(node_type, WorkflowNodeType::JsInstall, raw_cfg);
    let makefile_config: Option<MakefileStepConfig> =
        parse_node_config(node_type, WorkflowNodeType::Makefile, raw_cfg);

    let slack_notification = if node_type == WorkflowNodeType::SlackNotification {
        parse_node_config(node_type, WorkflowNodeType::SlackNotification, raw_cfg)
    } else {
        slack_notification_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<SlackNotificationConfig>(raw).ok())
    };
    let issue_update = if node_type == WorkflowNodeType::IssueUpdate {
        parse_node_config(node_type, WorkflowNodeType::IssueUpdate, raw_cfg)
    } else {
        issue_update_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<IssueUpdateConfig>(raw).ok())
    };

    let retry_limit = if node_type.is_script() {
        let parsed = raw_cfg
            .and_then(|raw| serde_json::from_str::<serde_json::Value>(raw).ok())
            .and_then(|v| v.get("retry_limit").cloned());
        Some(
            parse_script_retry_limit(parsed.as_ref(), "Stored node")
                .unwrap_or(DEFAULT_SCRIPT_RETRY_LIMIT),
        )
    } else {
        None
    };

    Ok(WorkflowNode {
        id,
        workflow_id,
        node_key,
        node_type,
        label,
        command: resolved_command,
        loop_group_key,
        start_config,
        end_config,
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
    })
}

/// Maps a `workflow_edges` SQL row (with `source_node_key` starting at `offset`) into a [`WorkflowEdge`].
pub(super) fn build_workflow_edge_from_row(
    row: &Row<'_>,
    id: i64,
    workflow_id: i64,
    offset: usize,
) -> Result<WorkflowEdge, rusqlite::Error> {
    let source_node_key: String = row.get(offset)?;
    let raw_event: String = row.get(offset + 1)?;
    let target_node_key: String = row.get(offset + 2)?;
    let edge_order: i32 = row.get(offset + 3)?;

    let event = WorkflowNodeEvent::parse(&raw_event).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(
            offset + 1,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(std::io::ErrorKind::InvalidData, err)),
        )
    })?;

    Ok(WorkflowEdge {
        id,
        workflow_id,
        source_node_key,
        event,
        target_node_key,
        edge_order,
    })
}

/// Maps a `workflow_loop_groups` SQL row (with `group_key` starting at `offset`) into a [`WorkflowLoopGroup`].
pub(super) fn build_workflow_loop_group_from_row(
    row: &Row<'_>,
    id: i64,
    workflow_id: i64,
    offset: usize,
) -> Result<WorkflowLoopGroup, rusqlite::Error> {
    let group_key: String = row.get(offset)?;
    let label: Option<String> = row.get(offset + 1)?;
    let raw_limit: i64 = row.get(offset + 2)?;
    let entry_node_key: String = row.get(offset + 3)?;

    let iteration_limit = u32::try_from(raw_limit).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(
            offset + 2,
            rusqlite::types::Type::Integer,
            Box::new(err),
        )
    })?;

    Ok(WorkflowLoopGroup {
        id,
        workflow_id,
        group_key,
        label,
        iteration_limit,
        entry_node_key,
    })
}

fn insert_loop_group(
    conn: &Connection,
    workflow_id: i64,
    group: &WorkflowLoopGroupInput,
) -> Result<(), String> {
    let limit = LoopIterationLimit::parse(group.iteration_limit, &group.group_key)?.value();
    conn.execute(
        "INSERT INTO workflow_loop_groups (workflow_id, group_key, label, iteration_limit, entry_node_key)
         VALUES (?1, ?2, ?3, ?4, ?5)",
        params![
            workflow_id,
            group.group_key.as_str(),
            group.label.as_deref(),
            i64::from(limit),
            group.entry_node_key.as_str(),
        ],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

fn insert_node(
    conn: &Connection,
    workflow_id: i64,
    node: &WorkflowNodeInput,
) -> Result<(), String> {
    let node_type = WorkflowNodeType::parse(&node.node_type)?;
    let config_json = serialize_node_config(node_type, node)?;
    let slack_json = if node_type != WorkflowNodeType::SlackNotification {
        serialize_opt_json(node.slack_notification.as_ref())?
    } else {
        None
    };
    let issue_update_json = if node_type != WorkflowNodeType::IssueUpdate {
        serialize_opt_json(node.issue_update.as_ref())?
    } else {
        None
    };

    conn.execute(
        "INSERT INTO workflow_nodes (
            workflow_id, node_key, node_type, label, command,
            config_json, slack_notification_json, issue_update_json, loop_group_key
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            workflow_id,
            node.node_key.as_str(),
            node_type.as_str(),
            node.label.as_deref(),
            node.command.as_str(),
            config_json,
            slack_json,
            issue_update_json,
            node.loop_group_key.as_deref(),
        ],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Deletes all graph rows (`workflow_edges`, `workflow_nodes`, `workflow_loop_groups`) for `workflow_id`.
pub(super) fn delete_workflow_graph(conn: &Connection, workflow_id: i64) -> Result<(), String> {
    conn.execute(
        "DELETE FROM workflow_edges WHERE workflow_id = ?1",
        params![workflow_id],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM workflow_nodes WHERE workflow_id = ?1",
        params![workflow_id],
    )
    .map_err(|e| e.to_string())?;
    conn.execute(
        "DELETE FROM workflow_loop_groups WHERE workflow_id = ?1",
        params![workflow_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Replaces all persisted graph rows (`workflow_loop_groups`, `workflow_nodes`, `workflow_edges`)
/// for `workflow_id` with `graph`.
pub(super) fn replace_workflow_graph(
    conn: &Connection,
    workflow_id: i64,
    graph: &WorkflowGraphInput,
) -> Result<(), String> {
    delete_workflow_graph(conn, workflow_id)?;

    for group in &graph.loop_groups {
        insert_loop_group(conn, workflow_id, group)?;
    }
    for node in &graph.nodes {
        insert_node(conn, workflow_id, node)?;
    }
    for (idx, edge) in graph.edges.iter().enumerate() {
        conn.execute(
            "INSERT INTO workflow_edges (workflow_id, source_node_key, event, target_node_key, edge_order)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![
                workflow_id,
                edge.source_node_key.as_str(),
                edge.event.as_str(),
                edge.target_node_key.as_str(),
                (idx + 1) as i32,
            ],
        )
        .map_err(|e| e.to_string())?;
    }

    Ok(())
}
