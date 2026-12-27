use super::step_persistence::{
    build_workflow_edge_from_row, build_workflow_loop_group_from_row, build_workflow_node_from_row,
    delete_workflow_graph, replace_workflow_graph,
};
pub use super::types::Workflow;
use super::types::{WorkflowEdge, WorkflowGraphInput, WorkflowLoopGroup, WorkflowNode};
use super::validation::{WorkflowValidationError, validate_workflow_inputs_structured};
use crate::text::trim_non_empty;
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashMap;
use std::fmt;

/// Structured failure returned when creating or updating a workflow.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum WorkflowMutationError {
    Validation(WorkflowValidationError),
    NotFound(String),
    Internal(String),
}

impl WorkflowMutationError {
    pub fn into_message(self) -> String {
        match self {
            Self::Validation(err) => err.message,
            Self::NotFound(msg) | Self::Internal(msg) => msg,
        }
    }
}

impl fmt::Display for WorkflowMutationError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Validation(err) => f.write_str(&err.message),
            Self::NotFound(msg) | Self::Internal(msg) => f.write_str(msg),
        }
    }
}

impl std::error::Error for WorkflowMutationError {}

fn list_workflow_nodes(
    conn: &Connection,
    workflow_id: i64,
) -> Result<Vec<WorkflowNode>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, workflow_id, node_key, node_type, label, command,
                config_json, slack_notification_json, issue_update_json, loop_group_key
         FROM workflow_nodes
         WHERE workflow_id = ?1
         ORDER BY id ASC",
    )?;
    let rows = stmt.query_map(params![workflow_id], |row| {
        let id: i64 = row.get(0)?;
        let wf_id: i64 = row.get(1)?;
        build_workflow_node_from_row(row, id, wf_id, 2)
    })?;
    rows.collect()
}

fn list_workflow_edges(
    conn: &Connection,
    workflow_id: i64,
) -> Result<Vec<WorkflowEdge>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, workflow_id, source_node_key, event, target_node_key, edge_order
         FROM workflow_edges
         WHERE workflow_id = ?1
         ORDER BY edge_order ASC, id ASC",
    )?;
    let rows = stmt.query_map(params![workflow_id], |row| {
        let id: i64 = row.get(0)?;
        let wf_id: i64 = row.get(1)?;
        build_workflow_edge_from_row(row, id, wf_id, 2)
    })?;
    rows.collect()
}

fn list_workflow_loop_groups(
    conn: &Connection,
    workflow_id: i64,
) -> Result<Vec<WorkflowLoopGroup>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, workflow_id, group_key, label, iteration_limit, entry_node_key
         FROM workflow_loop_groups
         WHERE workflow_id = ?1
         ORDER BY id ASC",
    )?;
    let rows = stmt.query_map(params![workflow_id], |row| {
        let id: i64 = row.get(0)?;
        let wf_id: i64 = row.get(1)?;
        build_workflow_loop_group_from_row(row, id, wf_id, 2)
    })?;
    rows.collect()
}

/// Fetches a single workflow by ID, including its graph nodes, edges, and loop groups.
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
                    nodes: Vec::new(),
                    edges: Vec::new(),
                    loop_groups: Vec::new(),
                    updated_at: row.get(6)?,
                    created_at: row.get(7)?,
                })
            },
        )
        .optional()?;

    match row {
        Some(mut wf) => {
            wf.nodes = list_workflow_nodes(conn, wf.id)?;
            wf.edges = list_workflow_edges(conn, wf.id)?;
            wf.loop_groups = list_workflow_loop_groups(conn, wf.id)?;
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
    let mut wf_stmt = conn.prepare(
        "SELECT id, project_id, name, is_default, branch_template, base_branch, updated_at, created_at
         FROM workflows
         WHERE project_id = ?1
         ORDER BY is_default DESC, updated_at DESC, id DESC",
    )?;
    let mut workflows: Vec<Workflow> = wf_stmt
        .query_map(params![project_id], |row| {
            let is_default_int: i64 = row.get(3)?;
            Ok(Workflow {
                id: row.get(0)?,
                project_id: row.get(1)?,
                name: row.get(2)?,
                is_default: is_default_int != 0,
                branch_template: row.get(4)?,
                base_branch: row.get(5)?,
                nodes: Vec::new(),
                edges: Vec::new(),
                loop_groups: Vec::new(),
                updated_at: row.get(6)?,
                created_at: row.get(7)?,
            })
        })?
        .collect::<Result<_, _>>()?;

    if workflows.is_empty() {
        return Ok(workflows);
    }

    let id_to_pos: HashMap<i64, usize> = workflows
        .iter()
        .enumerate()
        .map(|(pos, wf)| (wf.id, pos))
        .collect();

    let mut nodes_stmt = conn.prepare(
        "SELECT n.id, n.workflow_id, n.node_key, n.node_type, n.label, n.command,
                n.config_json, n.slack_notification_json, n.issue_update_json, n.loop_group_key
         FROM workflow_nodes n
         JOIN workflows w ON w.id = n.workflow_id
         WHERE w.project_id = ?1
         ORDER BY n.workflow_id ASC, n.id ASC",
    )?;
    let mut node_rows = nodes_stmt.query(params![project_id])?;
    while let Some(row) = node_rows.next()? {
        let id: i64 = row.get(0)?;
        let wf_id: i64 = row.get(1)?;
        let node = build_workflow_node_from_row(row, id, wf_id, 2)?;
        if let Some(&pos) = id_to_pos.get(&wf_id) {
            workflows[pos].nodes.push(node);
        }
    }

    let mut edges_stmt = conn.prepare(
        "SELECT e.id, e.workflow_id, e.source_node_key, e.event, e.target_node_key, e.edge_order
         FROM workflow_edges e
         JOIN workflows w ON w.id = e.workflow_id
         WHERE w.project_id = ?1
         ORDER BY e.workflow_id ASC, e.edge_order ASC, e.id ASC",
    )?;
    let mut edge_rows = edges_stmt.query(params![project_id])?;
    while let Some(row) = edge_rows.next()? {
        let id: i64 = row.get(0)?;
        let wf_id: i64 = row.get(1)?;
        let edge = build_workflow_edge_from_row(row, id, wf_id, 2)?;
        if let Some(&pos) = id_to_pos.get(&wf_id) {
            workflows[pos].edges.push(edge);
        }
    }

    let mut groups_stmt = conn.prepare(
        "SELECT g.id, g.workflow_id, g.group_key, g.label, g.iteration_limit, g.entry_node_key
         FROM workflow_loop_groups g
         JOIN workflows w ON w.id = g.workflow_id
         WHERE w.project_id = ?1
         ORDER BY g.workflow_id ASC, g.id ASC",
    )?;
    let mut group_rows = groups_stmt.query(params![project_id])?;
    while let Some(row) = group_rows.next()? {
        let id: i64 = row.get(0)?;
        let wf_id: i64 = row.get(1)?;
        let group = build_workflow_loop_group_from_row(row, id, wf_id, 2)?;
        if let Some(&pos) = id_to_pos.get(&wf_id) {
            workflows[pos].loop_groups.push(group);
        }
    }

    Ok(workflows)
}

fn assign_default_orchestrator_workflow_if_unset(
    conn: &Connection,
    project_id: i64,
    workflow_id: i64,
) -> Result<(), String> {
    conn.execute(
        "UPDATE projects
         SET orchestrator_workflow_id = ?2
         WHERE id = ?1 AND orchestrator_workflow_id IS NULL",
        params![project_id, workflow_id],
    )
    .map(|_| ())
    .map_err(|e| e.to_string())
}

/// Creates a new workflow for a project with a validated directed workflow graph,
/// returning a structured [`WorkflowMutationError`] on failure.
pub fn create_workflow_structured(
    conn: &Connection,
    project_id: i64,
    name: &str,
    is_default: bool,
    branch_template: &str,
    base_branch: Option<&str>,
    graph: &WorkflowGraphInput,
) -> Result<Workflow, WorkflowMutationError> {
    let (wf_name, template, normalized_graph) =
        validate_workflow_inputs_structured(name, branch_template, graph)
            .map_err(WorkflowMutationError::Validation)?;
    let normalized_base = trim_non_empty(base_branch);

    let tx = conn
        .unchecked_transaction()
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?;

    if is_default {
        tx.execute(
            "UPDATE workflows SET is_default = 0 WHERE project_id = ?1",
            params![project_id],
        )
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?;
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
    .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?;

    let workflow_id = tx.last_insert_rowid();
    replace_workflow_graph(&tx, workflow_id, &normalized_graph)
        .map_err(WorkflowMutationError::Internal)?;

    if is_default {
        assign_default_orchestrator_workflow_if_unset(&tx, project_id, workflow_id)
            .map_err(WorkflowMutationError::Internal)?;
    }

    let workflow = get_workflow(&tx, workflow_id)
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?
        .ok_or_else(|| WorkflowMutationError::Internal("Created workflow not found".to_string()))?;
    tx.commit()
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?;
    Ok(workflow)
}

/// Creates a new workflow for a project with a validated directed workflow graph.
pub fn create_workflow(
    conn: &Connection,
    project_id: i64,
    name: &str,
    is_default: bool,
    branch_template: &str,
    base_branch: Option<&str>,
    graph: &WorkflowGraphInput,
) -> Result<Workflow, String> {
    create_workflow_structured(
        conn,
        project_id,
        name,
        is_default,
        branch_template,
        base_branch,
        graph,
    )
    .map_err(WorkflowMutationError::into_message)
}

/// Updates an existing workflow and replaces its directed workflow graph,
/// returning a structured [`WorkflowMutationError`] on failure.
pub fn update_workflow_structured(
    conn: &Connection,
    workflow_id: i64,
    name: &str,
    is_default: bool,
    branch_template: &str,
    base_branch: Option<&str>,
    graph: &WorkflowGraphInput,
) -> Result<Workflow, WorkflowMutationError> {
    let tx = conn
        .unchecked_transaction()
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?;

    let existing = get_workflow(&tx, workflow_id)
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?
        .ok_or_else(|| {
            WorkflowMutationError::NotFound(format!("Workflow {workflow_id} not found"))
        })?;

    let (wf_name, template, normalized_graph) =
        validate_workflow_inputs_structured(name, branch_template, graph)
            .map_err(WorkflowMutationError::Validation)?;
    let normalized_base = trim_non_empty(base_branch);

    if is_default {
        tx.execute(
            "UPDATE workflows SET is_default = 0 WHERE project_id = ?1 AND id != ?2",
            params![existing.project_id, workflow_id],
        )
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?;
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
    .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?;

    replace_workflow_graph(&tx, workflow_id, &normalized_graph)
        .map_err(WorkflowMutationError::Internal)?;

    if is_default {
        assign_default_orchestrator_workflow_if_unset(&tx, existing.project_id, workflow_id)
            .map_err(WorkflowMutationError::Internal)?;
    }

    let workflow = get_workflow(&tx, workflow_id)
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?
        .ok_or_else(|| WorkflowMutationError::Internal("Updated workflow not found".to_string()))?;
    tx.commit()
        .map_err(|e| WorkflowMutationError::Internal(e.to_string()))?;
    Ok(workflow)
}

/// Updates an existing workflow and replaces its directed workflow graph.
pub fn update_workflow(
    conn: &Connection,
    workflow_id: i64,
    name: &str,
    is_default: bool,
    branch_template: &str,
    base_branch: Option<&str>,
    graph: &WorkflowGraphInput,
) -> Result<Workflow, String> {
    update_workflow_structured(
        conn,
        workflow_id,
        name,
        is_default,
        branch_template,
        base_branch,
        graph,
    )
    .map_err(WorkflowMutationError::into_message)
}

/// Deletes a workflow and its graph rows by ID.
pub fn delete_workflow(conn: &Connection, workflow_id: i64) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    delete_workflow_graph(&tx, workflow_id)?;
    tx.execute("DELETE FROM workflows WHERE id = ?1", params![workflow_id])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::super::types::{
        AiAgentConfig, CreatePullRequestStepConfig, IssueUpdateConfig, JsScriptStepConfig,
        MakefileStepConfig, STEP_TYPE_AI_AGENT, STEP_TYPE_CREATE_PULL_REQUEST,
        STEP_TYPE_ISSUE_UPDATE, STEP_TYPE_JS_SCRIPT, STEP_TYPE_MAKEFILE,
        STEP_TYPE_SLACK_NOTIFICATION, STEP_TYPE_UPDATE_PR_DESCRIPTION, SlackNotificationConfig,
        UpdatePrDescriptionStepConfig, WorkflowEdgeInput, WorkflowLoopGroupInput,
        WorkflowNodeEvent, WorkflowNodeInput, WorkflowNodeType,
    };
    use super::*;
    use crate::db::init_schema;
    use crate::domains::projects::add_project;
    use std::fs;

    #[test]
    fn test_workflow_crud_and_default_switching() {
        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("wf-repo");
        fs::create_dir_all(&repo).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo.to_str().unwrap()).unwrap();

        let wf1_graph = WorkflowGraphInput::from_linear_nodes(vec![
            WorkflowNodeInput::script("install", Some("Install deps"), "pnpm install"),
            WorkflowNodeInput::script("build", None, "pnpm build"),
        ]);
        let wf1 = create_workflow(
            &conn,
            project.id,
            "Frontend Setup",
            true,
            "feat/{key}-{title}",
            Some("main"),
            &wf1_graph,
        )
        .unwrap();
        assert!(wf1.is_default);
        assert_eq!(wf1.branch_template, "feat/{key}-{title}");
        assert_eq!(wf1.base_branch.as_deref(), Some("main"));
        assert_eq!(wf1.nodes.len(), 4);
        assert_eq!(wf1.nodes[0].node_type, WorkflowNodeType::Start);
        assert_eq!(wf1.nodes[1].label.as_deref(), Some("Install deps"));
        assert_eq!(wf1.nodes[2].command, "pnpm build");
        assert_eq!(wf1.nodes[3].node_type, WorkflowNodeType::End);
        assert_eq!(wf1.edges.len(), 3);

        let wf2 = create_workflow(
            &conn,
            project.id,
            "Quick Fix",
            true,
            "fix/{key}-{title}",
            None,
            &WorkflowGraphInput::minimal(),
        )
        .unwrap();
        assert!(wf2.is_default);

        let all = list_workflows_for_project(&conn, project.id).unwrap();
        assert_eq!(all.len(), 2);
        let refreshed_wf1 = get_workflow(&conn, wf1.id).unwrap().unwrap();
        assert!(!refreshed_wf1.is_default);

        let updated_graph = WorkflowGraphInput::from_linear_nodes(vec![
            WorkflowNodeInput::script("test", Some("Test"), "pnpm test"),
            WorkflowNodeInput {
                node_key: "agent".to_string(),
                node_type: STEP_TYPE_AI_AGENT.to_string(),
                label: Some("Implement ticket".to_string()),
                config: Some(AiAgentConfig {
                    agent: "claude".to_string(),
                    model: Some("sonnet".to_string()),
                    effort: Some("high".to_string()),
                    permission_mode: "acceptEdits".to_string(),
                    sandbox: false,
                    interactive: false,
                    prompt: "Solve {key}: {title}".to_string(),
                }),
                ..WorkflowNodeInput::default()
            },
        ]);
        let updated_wf1 = update_workflow(
            &conn,
            wf1.id,
            "Frontend Full",
            true,
            "feat/{key}/{title}",
            Some("develop"),
            &updated_graph,
        )
        .unwrap();
        assert_eq!(updated_wf1.name, "Frontend Full");
        assert!(updated_wf1.is_default);
        assert_eq!(updated_wf1.nodes.len(), 4);
        assert_eq!(updated_wf1.nodes[1].command, "pnpm test");
        assert_eq!(updated_wf1.nodes[2].node_type, WorkflowNodeType::AiAgent);
        assert_eq!(
            updated_wf1.nodes[2].command,
            "Claude Code (sonnet, high effort)"
        );
        assert_eq!(
            updated_wf1.nodes[2].config.as_ref().unwrap().prompt,
            "Solve {key}: {title}"
        );

        delete_workflow(&conn, wf2.id).unwrap();
        assert_eq!(
            list_workflows_for_project(&conn, project.id).unwrap().len(),
            1
        );
        let wf2_nodes: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workflow_nodes WHERE workflow_id = ?1",
                params![wf2.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(wf2_nodes, 0);
    }

    #[test]
    fn list_workflows_for_project_handles_ordering_and_project_isolation() {
        let base = crate::test_support::tempdir().unwrap();
        let d1 = base.path().join("proj-a");
        let d2 = base.path().join("proj-b");
        fs::create_dir_all(&d1).unwrap();
        fs::create_dir_all(&d2).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let p1 = add_project(&conn, d1.to_str().unwrap()).unwrap();
        let p2 = add_project(&conn, d2.to_str().unwrap()).unwrap();

        let wf_min = create_workflow(
            &conn,
            p1.id,
            "Minimal WF",
            false,
            "{key}",
            None,
            &WorkflowGraphInput::minimal(),
        )
        .unwrap();
        conn.execute(
            "UPDATE workflows SET updated_at = '2026-01-01T00:00:00Z' WHERE id = ?1",
            params![wf_min.id],
        )
        .unwrap();

        let wf_two = create_workflow(
            &conn,
            p1.id,
            "Build & Test",
            false,
            "feat/{key}",
            Some("main"),
            &WorkflowGraphInput::from_linear_nodes(vec![
                WorkflowNodeInput::script("install", Some("Install"), "pnpm install"),
                WorkflowNodeInput::script("test", Some("Test"), "pnpm test"),
            ]),
        )
        .unwrap();
        conn.execute(
            "UPDATE workflows SET updated_at = '2026-06-01T00:00:00Z' WHERE id = ?1",
            params![wf_two.id],
        )
        .unwrap();

        let wf_default = create_workflow(
            &conn,
            p1.id,
            "Default Full",
            true,
            "fix/{key}",
            None,
            &WorkflowGraphInput::from_linear_nodes(vec![
                WorkflowNodeInput {
                    node_key: "impl".to_string(),
                    node_type: STEP_TYPE_AI_AGENT.to_string(),
                    label: Some("Implement".to_string()),
                    config: Some(AiAgentConfig {
                        agent: "claude".to_string(),
                        model: Some("sonnet".to_string()),
                        effort: Some("medium".to_string()),
                        permission_mode: "acceptEdits".to_string(),
                        sandbox: false,
                        interactive: false,
                        prompt: "Fix {key}".to_string(),
                    }),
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
                    ..WorkflowNodeInput::default()
                },
                WorkflowNodeInput {
                    node_key: "verify".to_string(),
                    node_type: STEP_TYPE_JS_SCRIPT.to_string(),
                    label: Some("Verify".to_string()),
                    js_script_config: Some(JsScriptStepConfig {
                        package_manager: "pnpm".to_string(),
                        script: "verify:fast".to_string(),
                        cwd: ".".to_string(),
                        args: String::new(),
                    }),
                    ..WorkflowNodeInput::default()
                },
            ]),
        )
        .unwrap();

        let _wf_other = create_workflow(
            &conn,
            p2.id,
            "Other Project WF",
            true,
            "{key}",
            None,
            &WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput::script(
                "other",
                None,
                "echo other",
            )]),
        )
        .unwrap();

        let listed = list_workflows_for_project(&conn, p1.id).unwrap();
        assert_eq!(listed.len(), 3);
        assert_eq!(listed[0].id, wf_default.id);
        assert_eq!(listed[1].id, wf_two.id);
        assert_eq!(listed[2].id, wf_min.id);
        assert_eq!(listed[2].nodes.len(), 2);

        for wf in &listed {
            let single = get_workflow(&conn, wf.id).unwrap().unwrap();
            assert_eq!(wf, &single);
        }

        assert_eq!(
            wf_default.nodes[1].issue_update,
            Some(IssueUpdateConfig {
                status: "In Progress".to_string(),
                assign_to_me: true,
                skip_if_failed: false,
                status_condition: "completed".to_string(),
            })
        );
        assert_eq!(
            wf_default.nodes[1].slack_notification,
            Some(SlackNotificationConfig {
                channel_id: "C123".to_string(),
                message_template: "Done {key}".to_string(),
            })
        );
    }

    #[test]
    fn create_and_list_workflow_round_trips_loop_groups_multi_branch_edges_and_multiple_end_nodes()
    {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("proj-graph");
        fs::create_dir_all(&proj_dir).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();

        let mut test_node = WorkflowNodeInput {
            node_key: "run_tests".to_string(),
            node_type: STEP_TYPE_MAKEFILE.to_string(),
            label: Some("Run Make Tests".to_string()),
            loop_group_key: Some("test_fix_loop".to_string()),
            makefile_config: Some(MakefileStepConfig {
                makefile_path: "services/api/makefile".to_string(),
                target: "test".to_string(),
                args: "-v".to_string(),
            }),
            retry_limit: Some(serde_json::json!(2)),
            ..WorkflowNodeInput::default()
        };
        test_node.loop_group_key = Some("test_fix_loop".to_string());

        let fix_node = WorkflowNodeInput {
            node_key: "ai_fix".to_string(),
            node_type: STEP_TYPE_AI_AGENT.to_string(),
            label: Some("AI Fix".to_string()),
            loop_group_key: Some("test_fix_loop".to_string()),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: None,
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "Fix test failure".to_string(),
            }),
            ..WorkflowNodeInput::default()
        };

        let pr_node = WorkflowNodeInput {
            node_key: "open_pr".to_string(),
            node_type: STEP_TYPE_CREATE_PULL_REQUEST.to_string(),
            label: Some("Open PR".to_string()),
            create_pr_config: Some(CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "{summary}".to_string(),
                prompt: "Summarize".to_string(),
                agent: "claude".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
            }),
            ..WorkflowNodeInput::default()
        };

        let update_pr_desc = WorkflowNodeInput {
            node_key: "sync_pr_desc".to_string(),
            node_type: STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
            label: Some("Update PR Description".to_string()),
            update_pr_description_config: Some(UpdatePrDescriptionStepConfig {
                prompt: "Refresh PR".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
            }),
            ..WorkflowNodeInput::default()
        };

        let notify_merged = WorkflowNodeInput {
            node_key: "notify_merged".to_string(),
            node_type: STEP_TYPE_SLACK_NOTIFICATION.to_string(),
            label: Some("Notify Slack".to_string()),
            slack_notification: Some(SlackNotificationConfig {
                channel_id: "C-RELEASES".to_string(),
                message_template: "Merged {pr_url}".to_string(),
            }),
            ..WorkflowNodeInput::default()
        };

        let mark_done = WorkflowNodeInput {
            node_key: "mark_done".to_string(),
            node_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
            label: Some("Mark Done".to_string()),
            issue_update: Some(IssueUpdateConfig {
                status: "Done".to_string(),
                assign_to_me: true,
                skip_if_failed: false,
                status_condition: String::new(),
            }),
            ..WorkflowNodeInput::default()
        };

        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                test_node,
                fix_node,
                pr_node,
                update_pr_desc,
                notify_merged,
                mark_done,
                WorkflowNodeInput::end("end_merged", Some("Merged")),
                WorkflowNodeInput::end("end_failed", Some("Failed")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "run_tests"),
                WorkflowEdgeInput::new("run_tests", WorkflowNodeEvent::Completed, "open_pr"),
                WorkflowEdgeInput::new("run_tests", WorkflowNodeEvent::Failed, "ai_fix"),
                WorkflowEdgeInput::new("ai_fix", WorkflowNodeEvent::Completed, "run_tests"),
                WorkflowEdgeInput::new("ai_fix", WorkflowNodeEvent::Failed, "end_failed"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Completed, "sync_pr_desc"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Failed, "end_failed"),
                // Multiple outgoing edges for same (open_pr, merged):
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Merged, "notify_merged"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Merged, "mark_done"),
                WorkflowEdgeInput::new("sync_pr_desc", WorkflowNodeEvent::Completed, "end_merged"),
                WorkflowEdgeInput::new("sync_pr_desc", WorkflowNodeEvent::Failed, "end_failed"),
                WorkflowEdgeInput::new("notify_merged", WorkflowNodeEvent::Completed, "end_merged"),
                WorkflowEdgeInput::new("notify_merged", WorkflowNodeEvent::Failed, "end_failed"),
                WorkflowEdgeInput::new("mark_done", WorkflowNodeEvent::Completed, "end_merged"),
                WorkflowEdgeInput::new("mark_done", WorkflowNodeEvent::Failed, "end_failed"),
            ],
            loop_groups: vec![WorkflowLoopGroupInput {
                group_key: "test_fix_loop".to_string(),
                label: Some("Test & Fix Loop".to_string()),
                iteration_limit: 3,
                entry_node_key: "run_tests".to_string(),
            }],
        };

        let created = create_workflow(
            &conn,
            proj.id,
            "Unified Graph Flow",
            true,
            "feat/{key}",
            Some("main"),
            &graph,
        )
        .unwrap();

        let listed = list_workflows_for_project(&conn, proj.id).unwrap();
        assert_eq!(listed, vec![created.clone()]);

        assert_eq!(created.loop_groups.len(), 1);
        assert_eq!(created.loop_groups[0].group_key, "test_fix_loop");
        assert_eq!(created.loop_groups[0].iteration_limit, 3);
        assert_eq!(created.loop_groups[0].entry_node_key, "run_tests");
        assert_eq!(
            created.loop_groups[0].label.as_deref(),
            Some("Test & Fix Loop")
        );

        let end_count = created
            .nodes
            .iter()
            .filter(|n| n.node_type == WorkflowNodeType::End)
            .count();
        assert_eq!(end_count, 2);

        let merged_branches: Vec<&str> = created
            .edges
            .iter()
            .filter(|e| e.source_node_key == "open_pr" && e.event == WorkflowNodeEvent::Merged)
            .map(|e| e.target_node_key.as_str())
            .collect();
        assert_eq!(merged_branches, vec!["notify_merged", "mark_done"]);

        let test_loaded = created
            .nodes
            .iter()
            .find(|n| n.node_key == "run_tests")
            .unwrap();
        assert_eq!(test_loaded.loop_group_key.as_deref(), Some("test_fix_loop"));
        assert_eq!(test_loaded.retry_limit, Some(2));
        assert_eq!(
            test_loaded.command,
            "make -f makefile test -v (in services/api)"
        );
    }

    #[test]
    fn create_workflow_rejects_invalid_graphs_and_does_not_persist_partial_rows() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();

        let invalid = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::script("orphan", None, "echo hi"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![WorkflowEdgeInput::new(
                "start",
                WorkflowNodeEvent::Completed,
                "end",
            )],
            loop_groups: Vec::new(),
        };
        assert!(create_workflow(&conn, proj.id, "Broken", true, "{key}", None, &invalid).is_err());
        assert!(
            list_workflows_for_project(&conn, proj.id)
                .unwrap()
                .is_empty()
        );
    }
}
