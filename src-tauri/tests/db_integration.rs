use klingkrunk_core::db::{configure_connection, init_schema};
use klingkrunk_core::domains::projects::{add_project, remove_project};
use klingkrunk_core::domains::pull_requests::{
    PrStatusRecord, get_pr_status, list_tracked_open_prs, upsert_pr_status_cache,
};
use klingkrunk_core::domains::tasks::{
    NewTask, archive_task, create_task, get_task, get_task_step, list_task_steps,
    update_task_pr_url, upsert_task_step,
};
use klingkrunk_core::domains::telemetry::list_task_telemetry;
use klingkrunk_core::domains::workflows::{
    WorkflowGraphInput, WorkflowNodeInput, create_workflow, list_workflows_for_project,
    update_workflow,
};
use rusqlite::{Connection, params};
use std::collections::HashSet;
use std::fs;
use tempfile::tempdir;

fn make_script_graph(label: Option<&str>, command: &str) -> WorkflowGraphInput {
    WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput::script("s1", label, command)])
}

fn make_task_input<'a>(
    project_id: i64,
    issue_key: &'a str,
    summary: &'a str,
    wt_name: &'a str,
    wt_path: &'a str,
) -> NewTask<'a> {
    NewTask {
        project_id,
        issue_provider: "github",
        issue_repo: Some("acme/web"),
        issue_key,
        issue_summary: summary,
        issue_status: Some("open"),
        issue_priority: None,
        issue_type: Some("bug"),
        issue_assignee: None,
        issue_description: "Integration test task",
        issue_url: Some("https://github.com/acme/web/issues/1"),
        worktree_name: wt_name,
        worktree_path: wt_path,
        base_branch: None,
        additional_context: None,
    }
}

fn table_columns(conn: &Connection, table: &str) -> HashSet<String> {
    let pragma = format!("PRAGMA table_info({table})");
    let mut stmt = conn.prepare(&pragma).unwrap();
    stmt.query_map([], |row| row.get::<_, String>(1))
        .unwrap()
        .map(|r| r.unwrap())
        .collect()
}

#[test]
fn legacy_jira_migration_and_idempotent_init_schema() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("legacy.db");

    let task_id: i64 = {
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE,
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            );

            CREATE TABLE tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                jira_key TEXT NOT NULL,
                jira_summary TEXT NOT NULL,
                jira_status TEXT,
                jira_priority TEXT,
                jira_issue_type TEXT,
                jira_assignee TEXT,
                jira_description TEXT NOT NULL DEFAULT '',
                jira_url TEXT,
                worktree_name TEXT NOT NULL,
                worktree_path TEXT NOT NULL,
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                FOREIGN KEY (project_id) REFERENCES projects(id)
            );

            CREATE TABLE task_steps (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                task_id INTEGER NOT NULL,
                step_key TEXT NOT NULL,
                title TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                subtitle TEXT,
                logs TEXT NOT NULL DEFAULT '',
                started_at TEXT,
                completed_at TEXT,
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                UNIQUE(task_id, step_key),
                FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
            );

            CREATE TABLE workflows (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                is_default INTEGER NOT NULL DEFAULT 0,
                branch_template TEXT NOT NULL DEFAULT '{key}-{title}',
                base_branch TEXT,
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
            );

            CREATE TABLE workflow_steps (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workflow_id INTEGER NOT NULL,
                step_order INTEGER NOT NULL,
                step_type TEXT NOT NULL DEFAULT 'script',
                label TEXT,
                command TEXT NOT NULL,
                FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
            );",
        )
        .unwrap();

        conn.execute(
            "INSERT INTO projects (name, path) VALUES (?1, ?2)",
            params!["legacy-proj", "/tmp/legacy-proj"],
        )
        .unwrap();
        let proj_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO tasks (
                project_id, jira_key, jira_summary, jira_status, jira_priority,
                jira_issue_type, jira_assignee, jira_description, jira_url,
                worktree_name, worktree_path
            ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                proj_id,
                "JIRA-101",
                "Migrate legacy schema",
                "In Progress",
                "High",
                "Story",
                "kamil",
                "Full legacy Jira description",
                "https://jira.example.com/browse/JIRA-101",
                "jira-101-wt",
                "/tmp/worktrees/jira-101-wt",
            ],
        )
        .unwrap();
        let tid = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO workflows (project_id, name, is_default) VALUES (?1, 'Legacy WF', 1)",
            params![proj_id],
        )
        .unwrap();
        let wf_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command)
             VALUES (?1, 1, 'script', 'Test', 'echo legacy')",
            params![wf_id],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO task_steps (task_id, step_key, title, status, subtitle, logs)
             VALUES (?1, 'workflow_step_1', 'Test', 'completed', 'echo legacy', 'legacy ok\n')",
            params![tid],
        )
        .unwrap();

        // Run init_schema twice on the same connection
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();
        tid
    };

    // Reopen and run init_schema a third time
    let reopened = Connection::open(&db_path).unwrap();
    init_schema(&reopened).unwrap();

    // Verify column migrations on projects, workflow_steps, task_steps, tasks
    let proj_cols = table_columns(&reopened, "projects");
    assert!(proj_cols.contains("github_connector_id"));
    assert!(proj_cols.contains("slack_connector_id"));

    let wf_step_cols = table_columns(&reopened, "workflow_steps");
    assert!(wf_step_cols.contains("config_json"));
    assert!(wf_step_cols.contains("slack_notification_json"));

    let task_step_cols = table_columns(&reopened, "task_steps");
    assert!(task_step_cols.contains("config_json"));
    assert!(task_step_cols.contains("step_type"));

    let task_cols = table_columns(&reopened, "tasks");
    for old in [
        "jira_key",
        "jira_summary",
        "jira_status",
        "jira_priority",
        "jira_issue_type",
        "jira_assignee",
        "jira_description",
        "jira_url",
    ] {
        assert!(!task_cols.contains(old), "legacy column {old} still exists");
    }
    for new_col in [
        "issue_provider",
        "issue_repo",
        "issue_key",
        "issue_summary",
        "issue_status",
        "issue_priority",
        "issue_type",
        "issue_assignee",
        "issue_description",
        "issue_url",
        "archived_at",
        "pr_url",
    ] {
        assert!(
            task_cols.contains(new_col),
            "missing migrated column {new_col}"
        );
    }

    // Verify data survived migration
    let migrated_task = get_task(&reopened, task_id).unwrap().unwrap();
    assert_eq!(migrated_task.issue_provider, "jira");
    assert_eq!(migrated_task.issue_repo, None);
    assert_eq!(migrated_task.issue_key, "JIRA-101");
    assert_eq!(migrated_task.issue_summary, "Migrate legacy schema");
    assert_eq!(migrated_task.issue_status.as_deref(), Some("In Progress"));
    assert_eq!(migrated_task.issue_priority.as_deref(), Some("High"));
    assert_eq!(migrated_task.issue_type.as_deref(), Some("Story"));
    assert_eq!(migrated_task.issue_assignee.as_deref(), Some("kamil"));
    assert_eq!(
        migrated_task.issue_description,
        "Full legacy Jira description"
    );
    assert_eq!(
        migrated_task.issue_url.as_deref(),
        Some("https://jira.example.com/browse/JIRA-101")
    );

    let migrated_step = get_task_step(&reopened, task_id, "workflow_step_1")
        .unwrap()
        .unwrap();
    assert_eq!(migrated_step.step_type, "script");
    assert_eq!(migrated_step.logs, "legacy ok\n");

    // Verify all 9 tables exist
    let tables: HashSet<String> = {
        let mut stmt = reopened
            .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
            .unwrap();
        stmt.query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    for expected in [
        "projects",
        "connectors",
        "tasks",
        "task_steps",
        "workflows",
        "workflow_steps",
        "step_telemetry",
        "pr_status_cache",
        "app_settings",
    ] {
        assert!(tables.contains(expected), "missing table {expected}");
    }
    assert!(
        !tables.contains("llm_usage_logs"),
        "llm_usage_logs should not exist"
    );

    // Verify all 6 secondary indexes exist
    let indexes: HashSet<String> = {
        let mut stmt = reopened
            .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
            .unwrap();
        stmt.query_map([], |row| row.get::<_, String>(0))
            .unwrap()
            .map(|r| r.unwrap())
            .collect()
    };
    for idx in [
        "idx_tasks_project_id",
        "idx_tasks_archived_pr_url",
        "idx_task_steps_task_id_status",
        "idx_workflows_project_id",
        "idx_workflow_steps_workflow_id_order",
        "idx_connectors_provider",
    ] {
        assert!(indexes.contains(idx), "missing index {idx}");
    }

    // Verify EXPLAIN QUERY PLAN uses each secondary index
    let plan_checks = [
        (
            "SELECT id FROM tasks WHERE project_id = 1",
            "idx_tasks_project_id",
        ),
        (
            "SELECT id FROM tasks WHERE archived_at IS NULL AND pr_url IS NOT NULL",
            "idx_tasks_archived_pr_url",
        ),
        (
            "SELECT id FROM task_steps WHERE task_id = 1 AND status = 'in_progress'",
            "idx_task_steps_task_id_status",
        ),
        (
            "SELECT id FROM workflows WHERE project_id = 1",
            "idx_workflows_project_id",
        ),
        (
            "SELECT id FROM workflow_steps WHERE workflow_id = 1 ORDER BY step_order",
            "idx_workflow_steps_workflow_id_order",
        ),
        (
            "SELECT id FROM connectors WHERE provider = 'github'",
            "idx_connectors_provider",
        ),
    ];
    for (sql, expected_idx) in plan_checks {
        let explain_sql = format!("EXPLAIN QUERY PLAN {sql}");
        let mut stmt = reopened.prepare(&explain_sql).unwrap();
        let details: Vec<String> = stmt
            .query_map([], |row| row.get::<_, String>(3))
            .unwrap()
            .map(|r| r.unwrap())
            .collect();
        let combined = details.join(" | ");
        assert!(
            combined.contains(expected_idx),
            "expected query plan for `{sql}` to use `{expected_idx}`, got: {combined}"
        );
    }
}

#[test]
fn file_backed_wal_busy_timeout_foreign_keys_and_cascades() {
    let dir = tempdir().unwrap();
    let db_path = dir.path().join("invariants.db");
    let proj_dir = dir.path().join("proj-a");
    let proj2_dir = dir.path().join("proj-b");
    fs::create_dir_all(&proj_dir).unwrap();
    fs::create_dir_all(&proj2_dir).unwrap();

    let conn = Connection::open(&db_path).unwrap();
    init_schema(&conn).unwrap();

    let journal_mode: String = conn
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap();
    let busy_timeout: i64 = conn
        .query_row("PRAGMA busy_timeout", [], |r| r.get(0))
        .unwrap();
    let foreign_keys: i64 = conn
        .query_row("PRAGMA foreign_keys", [], |r| r.get(0))
        .unwrap();
    assert_eq!(journal_mode.to_lowercase(), "wal");
    assert_eq!(busy_timeout, 5000);
    assert_eq!(foreign_keys, 1);

    // Fresh connection also gets PRAGMAs via configure_connection
    let conn2 = Connection::open(&db_path).unwrap();
    configure_connection(&conn2).unwrap();
    assert_eq!(
        conn2
            .query_row("PRAGMA journal_mode", [], |r| r.get::<_, String>(0))
            .unwrap()
            .to_lowercase(),
        "wal"
    );
    assert_eq!(
        conn2
            .query_row("PRAGMA busy_timeout", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        5000
    );
    assert_eq!(
        conn2
            .query_row("PRAGMA foreign_keys", [], |r| r.get::<_, i64>(0))
            .unwrap(),
        1
    );
    drop(conn2);

    // Orphan FK rejections
    assert!(
        conn.execute(
            "INSERT INTO tasks (project_id, issue_key, issue_summary, worktree_name, worktree_path)
             VALUES (9999, 'GH-1', 'orphan', 'wt', '/tmp/wt')",
            [],
        )
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO task_steps (task_id, step_key, title) VALUES (9999, 's1', 'orphan')",
            [],
        )
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO workflows (project_id, name) VALUES (9999, 'orphan')",
            [],
        )
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, step_order, command) VALUES (9999, 1, 'echo x')",
            [],
        )
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO step_telemetry (task_id, step_key) VALUES (9999, 's1')",
            [],
        )
        .is_err()
    );
    assert!(
        conn.execute(
            "INSERT INTO pr_status_cache (task_id, pr_url) VALUES (9999, 'https://example.com/pull/1')",
            [],
        )
        .is_err()
    );

    let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
    let wf = create_workflow(
        &conn,
        proj.id,
        "Default",
        true,
        "{key}",
        None,
        &make_script_graph(Some("Step 1"), "echo 1"),
    )
    .unwrap();
    let task = create_task(
        &conn,
        &make_task_input(proj.id, "42", "Cascade check", "wt-42", "/tmp/wt-42"),
    )
    .unwrap();
    upsert_task_step(
        &conn,
        task.id,
        "workflow_step_1",
        "Step 1",
        "completed",
        Some("echo 1"),
        "ok\n",
        true,
        true,
    )
    .unwrap();
    conn.execute(
        "INSERT INTO step_telemetry (task_id, step_key, cost_usd) VALUES (?1, 'workflow_step_1', 0.25)",
        params![task.id],
    )
    .unwrap();
    upsert_pr_status_cache(
        &conn,
        &PrStatusRecord {
            task_id: task.id,
            pr_url: "https://github.com/acme/web/pull/42".to_string(),
            pr_state: "open".to_string(),
            merged: false,
            draft: false,
            mergeable: Some(true),
            mergeable_state: Some("clean".to_string()),
            head_sha: Some("abc".to_string()),
            review_status: None,
            ci_status: None,
            requested_reviewers: Vec::new(),
            pr_etag: None,
            pr_last_modified: None,
            checks_etag: None,
            github_updated_at: None,
            last_checked_at: None,
            last_error: None,
            updated_at: String::new(),
        },
    )
    .unwrap();

    // tasks.project_id -> projects(id) does NOT cascade
    assert!(
        conn.execute("DELETE FROM projects WHERE id = ?1", params![proj.id])
            .is_err()
    );
    let remove_err = remove_project(&conn, proj.id).unwrap_err();
    assert!(
        remove_err.contains("task(s)"),
        "unexpected remove_project error: {remove_err}"
    );

    // Deleting task cascades to task_steps, step_telemetry, pr_status_cache
    conn.execute("DELETE FROM tasks WHERE id = ?1", params![task.id])
        .unwrap();
    assert!(list_task_steps(&conn, task.id).unwrap().is_empty());
    assert!(list_task_telemetry(&conn, task.id).unwrap().is_empty());
    assert!(get_pr_status(&conn, task.id).unwrap().is_none());

    // Once tasks are deleted, remove_project succeeds and cleans workflows + workflow_nodes
    remove_project(&conn, proj.id).unwrap();
    assert!(
        list_workflows_for_project(&conn, proj.id)
            .unwrap()
            .is_empty()
    );
    let remaining_wf_nodes: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM workflow_nodes WHERE workflow_id = ?1",
            params![wf.id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(remaining_wf_nodes, 0);

    // Raw DELETE FROM projects (with 0 tasks) cascades through workflows to workflow_nodes
    let proj2 = add_project(&conn, proj2_dir.to_str().unwrap()).unwrap();
    let wf2 = create_workflow(
        &conn,
        proj2.id,
        "Raw Cascade",
        true,
        "{key}",
        None,
        &make_script_graph(Some("Step A"), "echo a"),
    )
    .unwrap();
    conn.execute("DELETE FROM projects WHERE id = ?1", params![proj2.id])
        .unwrap();
    assert!(
        list_workflows_for_project(&conn, proj2.id)
            .unwrap()
            .is_empty()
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
fn workflow_default_exclusivity_and_rollback() {
    let dir = tempdir().unwrap();
    let p1_dir = dir.path().join("p1");
    let p2_dir = dir.path().join("p2");
    fs::create_dir_all(&p1_dir).unwrap();
    fs::create_dir_all(&p2_dir).unwrap();

    let conn = Connection::open(dir.path().join("workflows.db")).unwrap();
    init_schema(&conn).unwrap();

    let p1 = add_project(&conn, p1_dir.to_str().unwrap()).unwrap();
    let p2 = add_project(&conn, p2_dir.to_str().unwrap()).unwrap();

    let p2_wf = create_workflow(
        &conn,
        p2.id,
        "P2 Default",
        true,
        "{key}",
        None,
        &make_script_graph(Some("S"), "echo p2"),
    )
    .unwrap();
    assert!(p2_wf.is_default);

    let wf1 = create_workflow(
        &conn,
        p1.id,
        "WF 1",
        true,
        "{key}",
        None,
        &make_script_graph(Some("S1"), "echo 1"),
    )
    .unwrap();
    assert!(wf1.is_default);

    let wf2 = create_workflow(
        &conn,
        p1.id,
        "WF 2",
        true,
        "{key}",
        None,
        &make_script_graph(Some("S2"), "echo 2"),
    )
    .unwrap();
    assert!(wf2.is_default);

    let wf3 = create_workflow(
        &conn,
        p1.id,
        "WF 3",
        false,
        "{key}",
        None,
        &make_script_graph(Some("S3"), "echo 3"),
    )
    .unwrap();
    assert!(!wf3.is_default);

    let p1_list = list_workflows_for_project(&conn, p1.id).unwrap();
    assert_eq!(p1_list.len(), 3);
    assert_eq!(p1_list[0].id, wf2.id);
    assert!(p1_list[0].is_default);
    assert_eq!(
        p1_list.iter().filter(|w| w.is_default).count(),
        1,
        "expected exactly one default in P1"
    );

    // P2 default unaffected
    let p2_list = list_workflows_for_project(&conn, p2.id).unwrap();
    assert_eq!(p2_list.len(), 1);
    assert!(p2_list[0].is_default);

    // Switch default back to wf1 via update_workflow
    let updated_wf1 = update_workflow(
        &conn,
        wf1.id,
        "WF 1",
        true,
        "{key}",
        None,
        &make_script_graph(Some("S1"), "echo 1b"),
    )
    .unwrap();
    assert!(updated_wf1.is_default);
    let p1_list = list_workflows_for_project(&conn, p1.id).unwrap();
    assert_eq!(p1_list[0].id, wf1.id);
    assert!(p1_list[0].is_default);
    assert!(!p1_list.iter().find(|w| w.id == wf2.id).unwrap().is_default);

    // Clear default via update_workflow(..., false, ...)
    let cleared = update_workflow(
        &conn,
        wf1.id,
        "WF 1",
        false,
        "{key}",
        None,
        &make_script_graph(Some("S1"), "echo 1b"),
    )
    .unwrap();
    assert!(!cleared.is_default);
    assert_eq!(
        list_workflows_for_project(&conn, p1.id)
            .unwrap()
            .iter()
            .filter(|w| w.is_default)
            .count(),
        0
    );

    // Restore wf1 as default, then verify validation & mid-transaction rollback preserve it
    update_workflow(
        &conn,
        wf1.id,
        "WF 1",
        true,
        "{key}",
        None,
        &make_script_graph(Some("S1"), "echo 1b"),
    )
    .unwrap();

    assert!(
        create_workflow(
            &conn,
            p1.id,
            "",
            true,
            "{key}",
            None,
            &WorkflowGraphInput::minimal()
        )
        .is_err()
    );
    assert!(
        list_workflows_for_project(&conn, p1.id)
            .unwrap()
            .iter()
            .find(|w| w.id == wf1.id)
            .unwrap()
            .is_default
    );

    conn.execute_batch(
        "CREATE TEMP TRIGGER fail_wf_node_insert BEFORE INSERT ON workflow_nodes
         WHEN NEW.command = 'echo fail_tx'
         BEGIN SELECT RAISE(ABORT, 'injected_node_fail'); END;",
    )
    .unwrap();

    assert!(
        create_workflow(
            &conn,
            p1.id,
            "Aborted WF",
            true,
            "{key}",
            None,
            &make_script_graph(Some("Fail"), "echo fail_tx"),
        )
        .is_err()
    );
    let after_create_abort = list_workflows_for_project(&conn, p1.id).unwrap();
    assert_eq!(after_create_abort.len(), 3);
    assert!(
        after_create_abort
            .iter()
            .find(|w| w.id == wf1.id)
            .unwrap()
            .is_default
    );

    assert!(
        update_workflow(
            &conn,
            wf2.id,
            "WF 2 Aborted",
            true,
            "{key}",
            None,
            &make_script_graph(Some("Fail"), "echo fail_tx"),
        )
        .is_err()
    );
    let after_update_abort = list_workflows_for_project(&conn, p1.id).unwrap();
    assert!(
        after_update_abort
            .iter()
            .find(|w| w.id == wf1.id)
            .unwrap()
            .is_default
    );
    assert_eq!(
        after_update_abort
            .iter()
            .find(|w| w.id == wf2.id)
            .unwrap()
            .name,
        "WF 2"
    );
}

#[test]
fn workflow_graph_loop_groups_multi_branch_multiple_ends_and_invalid_graphs_on_disk() {
    use klingkrunk_core::domains::workflows::{
        AiAgentConfig, CreatePullRequestStepConfig, STEP_TYPE_AI_AGENT,
        STEP_TYPE_CREATE_PULL_REQUEST, STEP_TYPE_SLACK_NOTIFICATION, SlackNotificationConfig,
        WorkflowEdgeInput, WorkflowLoopGroupInput, WorkflowNodeEvent, WorkflowNodeType,
        delete_workflow, get_workflow,
    };

    let dir = tempdir().unwrap();
    let db_path = dir.path().join("graph.db");
    let proj_dir = dir.path().join("repo");
    fs::create_dir_all(&proj_dir).unwrap();

    let conn = Connection::open(&db_path).unwrap();
    init_schema(&conn).unwrap();
    let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();

    let mut test_node = WorkflowNodeInput::script("test", Some("Test"), "cargo test");
    test_node.loop_group_key = Some("fix_loop".to_string());
    let fix_node = WorkflowNodeInput {
        node_key: "fix".to_string(),
        node_type: STEP_TYPE_AI_AGENT.to_string(),
        label: Some("AI Fix".to_string()),
        loop_group_key: Some("fix_loop".to_string()),
        config: Some(AiAgentConfig {
            agent: "claude".to_string(),
            model: Some("sonnet".to_string()),
            effort: None,
            permission_mode: "acceptEdits".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Fix failing tests".to_string(),
        }),
        ..WorkflowNodeInput::default()
    };
    let pr_node = WorkflowNodeInput {
        node_key: "pr".to_string(),
        node_type: STEP_TYPE_CREATE_PULL_REQUEST.to_string(),
        label: Some("Open PR".to_string()),
        create_pr_config: Some(CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "{summary}".to_string(),
            prompt: "Summarize PR".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        }),
        ..WorkflowNodeInput::default()
    };
    let notify_a = WorkflowNodeInput {
        node_key: "notify_a".to_string(),
        node_type: STEP_TYPE_SLACK_NOTIFICATION.to_string(),
        slack_notification: Some(SlackNotificationConfig {
            channel_id: "C1".to_string(),
            message_template: "Merged A".to_string(),
        }),
        ..WorkflowNodeInput::default()
    };
    let notify_b = WorkflowNodeInput {
        node_key: "notify_b".to_string(),
        node_type: STEP_TYPE_SLACK_NOTIFICATION.to_string(),
        slack_notification: Some(SlackNotificationConfig {
            channel_id: "C2".to_string(),
            message_template: "Merged B".to_string(),
        }),
        ..WorkflowNodeInput::default()
    };

    let graph = WorkflowGraphInput {
        nodes: vec![
            WorkflowNodeInput::start("start"),
            test_node,
            fix_node,
            pr_node,
            notify_a,
            notify_b,
            WorkflowNodeInput::end("end_ok", Some("Done")),
            WorkflowNodeInput::end("end_fail", Some("Failed")),
        ],
        edges: vec![
            WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
            WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "pr"),
            WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
            WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
            WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Completed, "end_ok"),
            WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Failed, "end_fail"),
            // Multi-branch outgoing edges for (pr, merged)
            WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Merged, "notify_a"),
            WorkflowEdgeInput::new("pr", WorkflowNodeEvent::Merged, "notify_b"),
            WorkflowEdgeInput::new("notify_a", WorkflowNodeEvent::Completed, "end_ok"),
            WorkflowEdgeInput::new("notify_a", WorkflowNodeEvent::Failed, "end_fail"),
            WorkflowEdgeInput::new("notify_b", WorkflowNodeEvent::Completed, "end_ok"),
            WorkflowEdgeInput::new("notify_b", WorkflowNodeEvent::Failed, "end_fail"),
        ],
        loop_groups: vec![WorkflowLoopGroupInput {
            group_key: "fix_loop".to_string(),
            label: Some("Test Repair Loop".to_string()),
            iteration_limit: 3,
            entry_node_key: "test".to_string(),
        }],
    };

    let created = create_workflow(
        &conn,
        proj.id,
        "Full Graph",
        true,
        "feat/{key}",
        Some("main"),
        &graph,
    )
    .unwrap();
    drop(conn);

    // Reopen SQLite file and verify full graph round-trip.
    let reopened = Connection::open(&db_path).unwrap();
    init_schema(&reopened).unwrap();
    let loaded = get_workflow(&reopened, created.id).unwrap().unwrap();
    assert_eq!(loaded, created);
    assert_eq!(loaded.loop_groups.len(), 1);
    assert_eq!(loaded.loop_groups[0].iteration_limit, 3);
    assert_eq!(
        loaded
            .nodes
            .iter()
            .filter(|n| n.node_type == WorkflowNodeType::End)
            .count(),
        2
    );

    // Reject invalid graph updates and verify original persisted graph remains intact.
    let invalid_cycle = WorkflowGraphInput {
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
        update_workflow(
            &reopened,
            created.id,
            "Invalid Cycle",
            true,
            "feat/{key}",
            None,
            &invalid_cycle
        )
        .is_err()
    );
    assert_eq!(
        get_workflow(&reopened, created.id).unwrap().unwrap(),
        loaded
    );

    // Deleting workflow removes all graph rows via FK / explicit delete.
    delete_workflow(&reopened, created.id).unwrap();
    for table in ["workflow_nodes", "workflow_edges", "workflow_loop_groups"] {
        let count: i64 = reopened
            .query_row(
                &format!("SELECT COUNT(*) FROM {table} WHERE workflow_id = ?1"),
                params![created.id],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(count, 0, "expected 0 rows in {table}");
    }
}

fn cache_pr(conn: &Connection, task_id: i64, pr_url: &str, pr_state: &str, merged: bool) {
    upsert_pr_status_cache(
        conn,
        &PrStatusRecord {
            task_id,
            pr_url: pr_url.to_string(),
            pr_state: pr_state.to_string(),
            merged,
            draft: false,
            mergeable: Some(true),
            mergeable_state: Some("clean".to_string()),
            head_sha: Some("deadbeef".to_string()),
            review_status: Some("approved".to_string()),
            ci_status: Some("success".to_string()),
            requested_reviewers: vec!["alice".to_string()],
            pr_etag: Some("\"etag-1\"".to_string()),
            pr_last_modified: None,
            checks_etag: Some("\"checks-1\"".to_string()),
            github_updated_at: Some("2026-11-28T10:00:00Z".to_string()),
            last_checked_at: Some("2026-11-28T10:01:00Z".to_string()),
            last_error: None,
            updated_at: String::new(),
        },
    )
    .unwrap();
}

#[test]
fn list_tracked_open_prs_edge_cases() {
    let dir = tempdir().unwrap();
    let p1_dir = dir.path().join("repo-1");
    let p2_dir = dir.path().join("repo-2");
    fs::create_dir_all(&p1_dir).unwrap();
    fs::create_dir_all(&p2_dir).unwrap();

    let conn = Connection::open(dir.path().join("prs.db")).unwrap();
    init_schema(&conn).unwrap();

    let p1 = add_project(&conn, p1_dir.to_str().unwrap()).unwrap();
    let p2 = add_project(&conn, p2_dir.to_str().unwrap()).unwrap();

    // T1: pr_url IS NULL -> excluded
    let _t1 = create_task(
        &conn,
        &make_task_input(p1.id, "1", "null pr", "wt-1", "/tmp/1"),
    )
    .unwrap();

    // T2: pr_url = "" -> excluded
    let t2 = create_task(
        &conn,
        &make_task_input(p1.id, "2", "empty pr", "wt-2", "/tmp/2"),
    )
    .unwrap();
    update_task_pr_url(&conn, t2.id, "").unwrap();

    // T3: pr_url whitespace -> excluded
    let t3 = create_task(
        &conn,
        &make_task_input(p1.id, "3", "ws pr", "wt-3", "/tmp/3"),
    )
    .unwrap();
    update_task_pr_url(&conn, t3.id, "   \t\n").unwrap();

    // T4: archived task with pr_url -> excluded
    let t4 = create_task(
        &conn,
        &make_task_input(p1.id, "4", "arch pr", "wt-4", "/tmp/4"),
    )
    .unwrap();
    update_task_pr_url(&conn, t4.id, "https://github.com/acme/web/pull/4").unwrap();
    archive_task(&conn, t4.id).unwrap();

    // T5: uncached PR -> INCLUDED (cached == None)
    let t5 = create_task(
        &conn,
        &make_task_input(p1.id, "5", "uncached", "wt-5", "/tmp/5"),
    )
    .unwrap();
    update_task_pr_url(&conn, t5.id, "https://github.com/acme/web/pull/10").unwrap();

    // T6: cached open PR -> INCLUDED (cached == Some)
    let t6 = create_task(
        &conn,
        &make_task_input(p2.id, "6", "open pr", "wt-6", "/tmp/6"),
    )
    .unwrap();
    let t6_url = "https://github.com/acme/web/pull/20";
    update_task_pr_url(&conn, t6.id, t6_url).unwrap();
    cache_pr(&conn, t6.id, t6_url, "open", false);

    // T7: merged=true with pr_state="open" -> excluded
    let t7 = create_task(
        &conn,
        &make_task_input(p2.id, "7", "merged bool", "wt-7", "/tmp/7"),
    )
    .unwrap();
    let t7_url = "https://github.com/acme/web/pull/30";
    update_task_pr_url(&conn, t7.id, t7_url).unwrap();
    cache_pr(&conn, t7.id, t7_url, "open", true);

    // T8-T11: pr_state case-insensitivity ('merged', 'MERGED', 'closed', 'Closed') -> excluded
    for (idx, state) in [(8, "merged"), (9, "MERGED"), (10, "closed"), (11, "Closed")] {
        let key = idx.to_string();
        let wt = format!("wt-{idx}");
        let path = format!("/tmp/{idx}");
        let task = create_task(&conn, &make_task_input(p1.id, &key, state, &wt, &path)).unwrap();
        let url = format!("https://github.com/acme/web/pull/{idx}");
        update_task_pr_url(&conn, task.id, &url).unwrap();
        cache_pr(&conn, task.id, &url, state, false);
    }

    // T12: stale cache URL mismatch after update_task_pr_url -> INCLUDED (cached == None)
    let t12 = create_task(
        &conn,
        &make_task_input(p2.id, "12", "stale cache", "wt-12", "/tmp/12"),
    )
    .unwrap();
    let old_url = "https://github.com/acme/web/pull/5";
    let new_url = "https://github.com/acme/web/pull/55";
    update_task_pr_url(&conn, t12.id, old_url).unwrap();
    cache_pr(&conn, t12.id, old_url, "closed", false);
    update_task_pr_url(&conn, t12.id, new_url).unwrap();

    let tracked = list_tracked_open_prs(&conn).unwrap();
    let ids: Vec<i64> = tracked.iter().map(|t| t.task_id).collect();
    assert_eq!(ids, vec![t5.id, t6.id, t12.id]);

    assert!(tracked[0].cached.is_none());
    assert_eq!(tracked[0].pr_url, "https://github.com/acme/web/pull/10");

    let t6_cached = tracked[1].cached.as_ref().expect("T6 should have cache");
    assert_eq!(t6_cached.pr_etag.as_deref(), Some("\"etag-1\""));
    assert_eq!(t6_cached.ci_status.as_deref(), Some("success"));
    assert_eq!(t6_cached.requested_reviewers, vec!["alice".to_string()]);

    assert!(tracked[2].cached.is_none());
    assert_eq!(tracked[2].pr_url, new_url);
}

#[test]
fn legacy_workflow_steps_migrate_to_universal_tree_idempotently() {
    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();

    let dir = tempdir().unwrap();
    let repo_dir = dir.path().join("legacy-wf");
    fs::create_dir_all(&repo_dir).unwrap();
    let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();

    conn.execute(
        "INSERT INTO workflows (project_id, name, is_default, branch_template) VALUES (?1, 'Legacy WF', 1, '{key}')",
        rusqlite::params![project.id],
    )
    .unwrap();
    let wf_id = conn.last_insert_rowid();

    // 1. Legacy script step with command only + slack_notification_json
    conn.execute(
        "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json)
         VALUES (?1, 1, 'script', 'Build', 'pnpm build', NULL, '{\"channel_id\":\"C1\",\"message_template\":\"Built\"}')",
        rusqlite::params![wf_id],
    )
    .unwrap();
    let script_id = conn.last_insert_rowid();

    // 2. Legacy create_pull_request with inline review_sub_workflow
    let pr_cfg = serde_json::json!({
        "template_path": null,
        "custom_template": "PR body",
        "prompt": "Open PR",
        "agent": "claude",
        "model": null,
        "effort": null,
        "base_branch": "main",
        "draft": false,
        "review_sub_workflow": [
            {
                "step_type": "script",
                "label": "Fix review",
                "command": "pnpm lint",
                "slack_notification": {
                    "channel_id": "C_REV",
                    "message_template": "Fixed"
                }
            }
        ]
    })
    .to_string();
    conn.execute(
        "INSERT INTO workflow_steps (workflow_id, step_order, step_type, label, command, config_json, slack_notification_json)
         VALUES (?1, 2, 'create_pull_request', 'Open PR', 'Create PR', ?2, NULL)",
        rusqlite::params![wf_id, pr_cfg],
    )
    .unwrap();
    let pr_id = conn.last_insert_rowid();

    // Run init_schema twice to verify migration + idempotency.
    init_schema(&conn).unwrap();
    init_schema(&conn).unwrap();

    // Script config_json populated & slack_notification_json moved to child row.
    let (script_cfg, script_slack): (Option<String>, Option<String>) = conn
        .query_row(
            "SELECT config_json, slack_notification_json FROM workflow_steps WHERE id = ?1",
            rusqlite::params![script_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(script_cfg.as_deref().unwrap()).unwrap(),
        serde_json::json!({ "command": "pnpm build" })
    );
    assert!(script_slack.is_none());

    let slack_children: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM workflow_steps WHERE parent_step_id = ?1 AND step_type = 'slack_notification'",
            rusqlite::params![script_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(slack_children, 1);

    // PR config_json no longer contains review_sub_workflow, and child + grandchild rows exist.
    let pr_cfg_after: String = conn
        .query_row(
            "SELECT config_json FROM workflow_steps WHERE id = ?1",
            rusqlite::params![pr_id],
            |r| r.get(0),
        )
        .unwrap();
    let pr_val: serde_json::Value = serde_json::from_str(&pr_cfg_after).unwrap();
    assert!(pr_val.get("review_sub_workflow").is_none());

    let (rev_child_id, rev_cfg): (i64, String) = conn
        .query_row(
            "SELECT id, config_json FROM workflow_steps WHERE parent_step_id = ?1 AND step_type = 'script'",
            rusqlite::params![pr_id],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&rev_cfg).unwrap(),
        serde_json::json!({ "command": "pnpm lint" })
    );
    let grandchild_slack: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM workflow_steps WHERE parent_step_id = ?1 AND step_type = 'slack_notification'",
            rusqlite::params![rev_child_id],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(grandchild_slack, 1);
}

#[test]
fn startup_reconciliation_clears_in_progress_and_is_idempotent_on_clean_db() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("reconcile.db");
    let proj_dir = dir.path().join("proj");
    std::fs::create_dir_all(&proj_dir).unwrap();

    let mut conn = Connection::open(&db_path).unwrap();
    init_schema(&conn).unwrap();

    // Clean DB with no steps is a no-op.
    let empty_summary =
        klingkrunk_core::domains::tasks::reconcile_interrupted_task_steps(&mut conn).unwrap();
    assert_eq!(
        empty_summary,
        klingkrunk_core::domains::tasks::StartupReconciliationSummary::default()
    );

    let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
    let task = create_task(
        &conn,
        &NewTask {
            project_id: proj.id,
            issue_provider: "github",
            issue_repo: Some("org/repo"),
            issue_key: "#128",
            issue_summary: "Restart recovery integration",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "gh-128",
            worktree_path: proj_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();

    klingkrunk_core::domains::tasks::upsert_task_step_with_config(
        &conn,
        task.id,
        "workflow_step_1",
        "script",
        "Run tests",
        klingkrunk_core::domains::tasks::STEP_STATUS_IN_PROGRESS,
        Some("pnpm test"),
        "Running...\n",
        None,
        true,
        false,
    )
    .unwrap();

    assert!(klingkrunk_core::domains::tasks::list_tasks(&conn).unwrap()[0].has_in_progress_step);

    // Simulate app restart by reopening SQLite file and reconciling.
    drop(conn);
    let mut reopened = Connection::open(&db_path).unwrap();
    init_schema(&reopened).unwrap();
    let summary =
        klingkrunk_core::domains::tasks::reconcile_interrupted_task_steps(&mut reopened).unwrap();
    assert_eq!(summary.in_progress_reconciled, 1);
    assert_eq!(summary.queued_sub_workflows_reconciled, 0);

    assert!(
        !klingkrunk_core::domains::tasks::list_tasks(&reopened).unwrap()[0].has_in_progress_step
    );

    let step =
        klingkrunk_core::domains::tasks::get_task_step(&reopened, task.id, "workflow_step_1")
            .unwrap()
            .unwrap();
    assert_eq!(
        step.status,
        klingkrunk_core::domains::tasks::STEP_STATUS_INTERRUPTED
    );
    assert_eq!(
        step.subtitle.as_deref(),
        Some(klingkrunk_core::domains::tasks::INTERRUPTED_STEP_SUBTITLE)
    );
    assert!(step.completed_at.is_some());
    assert!(step.logs.contains("restarted or exited unexpectedly"));
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(step.config_json.as_deref().unwrap()).unwrap(),
        serde_json::json!({ "command": "pnpm test" })
    );

    // Re-running reconciliation is idempotent.
    let second =
        klingkrunk_core::domains::tasks::reconcile_interrupted_task_steps(&mut reopened).unwrap();
    assert_eq!(
        second,
        klingkrunk_core::domains::tasks::StartupReconciliationSummary::default()
    );
}

#[test]
fn orchestrator_settings_persistence_ordering_sequential_pause_and_auto_archive() {
    use klingkrunk_core::domains::orchestrators::{
        ORCHESTRATOR_STATUS_ARCHIVED, ORCHESTRATOR_STATUS_COMPLETED, ORCHESTRATOR_STATUS_PAUSED,
        ORCHESTRATOR_STATUS_RUNNING, SUBTASK_STATUS_ARCHIVED, SUBTASK_STATUS_COMPLETED,
        SUBTASK_STATUS_FAILED, SUBTASK_STATUS_PENDING, StartOrchestratorInput,
        StartOrchestratorSubtaskInput, TaskExecutionState, find_next_pending_subtask,
        get_orchestrator, initialize_orchestrator, list_orchestrators, mark_subtask_running,
        reconcile_interrupted_orchestrators, set_orchestrator_ordered_subtasks,
        sync_orchestrator_for_task,
    };
    use klingkrunk_core::domains::projects::{get_project, set_project_orchestrator_settings};
    use klingkrunk_core::domains::workflows::{WorkflowGraphInput, WorkflowNodeInput};

    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("orchestrator.db");
    let proj_dir = dir.path().join("orch-proj");
    std::fs::create_dir_all(&proj_dir).unwrap();

    let conn = Connection::open(&db_path).unwrap();
    init_schema(&conn).unwrap();
    let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
    assert_eq!(proj.orchestrator_agent_id, "claude");
    assert_eq!(proj.orchestrator_model, "sonnet");
    assert_eq!(proj.orchestrator_workflow_id, None);

    let wf = create_workflow(
        &conn,
        proj.id,
        "Default Flow",
        true,
        "{key}-{title}",
        None,
        &WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput::script(
            "run",
            Some("Run"),
            "echo ok",
        )]),
    )
    .unwrap();

    set_project_orchestrator_settings(&conn, proj.id, "claude", "opus", Some(wf.id)).unwrap();
    drop(conn);

    // Reopen DB and verify settings persisted.
    let mut reopened = Connection::open(&db_path).unwrap();
    init_schema(&reopened).unwrap();
    let reloaded_proj = get_project(&reopened, proj.id).unwrap().unwrap();
    assert_eq!(reloaded_proj.orchestrator_agent_id, "claude");
    assert_eq!(reloaded_proj.orchestrator_model, "opus");
    assert_eq!(reloaded_proj.orchestrator_workflow_id, Some(wf.id));

    let (orch, _) = initialize_orchestrator(
        &reopened,
        &StartOrchestratorInput {
            project_id: proj.id,
            issue_provider: Some("jira".to_string()),
            issue_repo: None,
            key: "SF-500".to_string(),
            summary: "Epic".to_string(),
            status: Some("In Progress".to_string()),
            priority: None,
            issue_type: Some("Story".to_string()),
            assignee: None,
            description: Some("Parent".to_string()),
            url: None,
            subtasks: vec![
                StartOrchestratorSubtaskInput {
                    issue_provider: None,
                    issue_repo: None,
                    key: "SF-502".to_string(),
                    summary: "UI".to_string(),
                    status: Some("To Do".to_string()),
                    priority: None,
                    issue_type: Some("Sub-task".to_string()),
                    assignee: None,
                    description: None,
                    url: None,
                },
                StartOrchestratorSubtaskInput {
                    issue_provider: None,
                    issue_repo: None,
                    key: "SF-501".to_string(),
                    summary: "DB".to_string(),
                    status: Some("To Do".to_string()),
                    priority: None,
                    issue_type: Some("Sub-task".to_string()),
                    assignee: None,
                    description: None,
                    url: None,
                },
            ],
        },
    )
    .unwrap();

    let ordered = set_orchestrator_ordered_subtasks(
        &reopened,
        orch.id,
        &["SF-501".to_string(), "SF-502".to_string()],
    )
    .unwrap();
    assert_eq!(ordered.status, ORCHESTRATOR_STATUS_RUNNING);
    assert_eq!(ordered.subtasks[0].issue_key, "SF-501");
    assert_eq!(ordered.subtasks[1].issue_key, "SF-502");

    let first = find_next_pending_subtask(&reopened, orch.id)
        .unwrap()
        .unwrap();
    let t1 = create_task(
        &reopened,
        &NewTask {
            project_id: proj.id,
            issue_provider: "jira",
            issue_repo: None,
            issue_key: "SF-501",
            issue_summary: "DB",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "sf-501",
            worktree_path: proj_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    mark_subtask_running(&reopened, first.id, t1.id).unwrap();
    assert_eq!(find_next_pending_subtask(&reopened, orch.id).unwrap(), None);

    // Pause on failure.
    let paused = sync_orchestrator_for_task(
        &reopened,
        t1.id,
        TaskExecutionState::Failed("lint failed".to_string()),
    )
    .unwrap()
    .unwrap();
    assert_eq!(paused.orchestrator.status, ORCHESTRATOR_STATUS_PAUSED);
    assert_eq!(
        paused.orchestrator.subtasks[0].status,
        SUBTASK_STATUS_FAILED
    );
    assert_eq!(
        paused.orchestrator.subtasks[1].status,
        SUBTASK_STATUS_PENDING
    );

    // Resume and complete t1 -> waits for archive before spawning t2.
    sync_orchestrator_for_task(&reopened, t1.id, TaskExecutionState::Running).unwrap();
    let resumed = sync_orchestrator_for_task(&reopened, t1.id, TaskExecutionState::Completed)
        .unwrap()
        .unwrap();
    assert!(!resumed.should_spawn_next);
    assert_eq!(resumed.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);
    assert_eq!(
        resumed.orchestrator.subtasks[0].status,
        SUBTASK_STATUS_COMPLETED
    );

    archive_task(&reopened, t1.id).unwrap();
    let arch_1 = sync_orchestrator_for_task(&reopened, t1.id, TaskExecutionState::Archived)
        .unwrap()
        .unwrap();
    assert!(arch_1.should_spawn_next);
    assert_eq!(
        arch_1.orchestrator.subtasks[0].status,
        SUBTASK_STATUS_ARCHIVED
    );

    let second = find_next_pending_subtask(&reopened, orch.id)
        .unwrap()
        .unwrap();
    assert_eq!(second.issue_key, "SF-502");
    let t2 = create_task(
        &reopened,
        &NewTask {
            project_id: proj.id,
            issue_provider: "jira",
            issue_repo: None,
            issue_key: "SF-502",
            issue_summary: "UI",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "sf-502",
            worktree_path: proj_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    mark_subtask_running(&reopened, second.id, t2.id).unwrap();
    // Simulate app restart while t2 is running with no in_progress steps -> reconciles to paused/failed.
    assert_eq!(
        reconcile_interrupted_orchestrators(&mut reopened).unwrap(),
        1
    );
    let after_restart = get_orchestrator(&reopened, orch.id).unwrap().unwrap();
    assert_eq!(after_restart.status, ORCHESTRATOR_STATUS_PAUSED);
    assert_eq!(after_restart.subtasks[1].status, SUBTASK_STATUS_FAILED);

    sync_orchestrator_for_task(&reopened, t2.id, TaskExecutionState::Running).unwrap();
    let completed = sync_orchestrator_for_task(&reopened, t2.id, TaskExecutionState::Completed)
        .unwrap()
        .unwrap();
    assert_eq!(completed.orchestrator.status, ORCHESTRATOR_STATUS_COMPLETED);
    assert_eq!(list_orchestrators(&reopened, false).unwrap().len(), 1);

    archive_task(&reopened, t2.id).unwrap();
    let archived = sync_orchestrator_for_task(&reopened, t2.id, TaskExecutionState::Archived)
        .unwrap()
        .unwrap();
    assert!(!archived.should_spawn_next);
    assert_eq!(archived.orchestrator.status, ORCHESTRATOR_STATUS_ARCHIVED);
    assert_eq!(
        archived.orchestrator.subtasks[1].status,
        SUBTASK_STATUS_ARCHIVED
    );
    assert!(list_orchestrators(&reopened, false).unwrap().is_empty());
}

#[test]
fn transactions_roll_back_atomically_on_mid_flight_errors() {
    use klingkrunk_core::domains::projects::{list_projects, remove_project};
    use klingkrunk_core::domains::tasks::delete_task;
    use klingkrunk_core::domains::telemetry::{reset_steps_telemetry, upsert_step_session};
    use klingkrunk_core::domains::workflows::{delete_workflow, get_workflow};

    let base = tempdir().unwrap();
    let p_dir = base.path().join("tx-proj");
    fs::create_dir_all(&p_dir).unwrap();

    let conn = Connection::open_in_memory().unwrap();
    init_schema(&conn).unwrap();
    let proj = add_project(&conn, p_dir.to_str().unwrap()).unwrap();

    // 1. create_workflow rollback when workflow_nodes insert fails
    let wf_default = create_workflow(
        &conn,
        proj.id,
        "Default WF",
        true,
        "{key}",
        None,
        &make_script_graph(Some("S1"), "echo 1"),
    )
    .unwrap();
    conn.execute_batch(
        "CREATE TEMP TRIGGER fail_wf_node_insert BEFORE INSERT ON workflow_nodes
         WHEN NEW.command = 'echo fail'
         BEGIN SELECT RAISE(ABORT, 'injected_node_fail'); END;",
    )
    .unwrap();
    let err = create_workflow(
        &conn,
        proj.id,
        "Aborted WF",
        true,
        "{key}",
        None,
        &make_script_graph(Some("Fail"), "echo fail"),
    )
    .unwrap_err();
    assert!(err.contains("injected_node_fail"));
    assert_eq!(list_workflows_for_project(&conn, proj.id).unwrap().len(), 1);
    assert!(
        get_workflow(&conn, wf_default.id)
            .unwrap()
            .unwrap()
            .is_default
    );

    // 2. update_workflow rollback when workflow_nodes replacement fails
    let wf_second = create_workflow(
        &conn,
        proj.id,
        "Second WF",
        false,
        "{key}",
        None,
        &make_script_graph(Some("Orig"), "echo orig"),
    )
    .unwrap();
    let upd_err = update_workflow(
        &conn,
        wf_second.id,
        "Renamed WF",
        true,
        "feat/{key}",
        Some("main"),
        &make_script_graph(Some("Fail"), "echo fail"),
    )
    .unwrap_err();
    assert!(upd_err.contains("injected_node_fail"));
    let after_upd_fail = get_workflow(&conn, wf_second.id).unwrap().unwrap();
    assert_eq!(after_upd_fail.name, "Second WF");
    assert!(!after_upd_fail.is_default);
    assert_eq!(after_upd_fail.nodes.len(), 3);
    assert_eq!(after_upd_fail.nodes[1].command, "echo orig");
    assert!(
        get_workflow(&conn, wf_default.id)
            .unwrap()
            .unwrap()
            .is_default
    );
    conn.execute_batch("DROP TRIGGER fail_wf_node_insert;")
        .unwrap();

    // 3. delete_workflow rollback when workflows delete fails
    conn.execute_batch(
        "CREATE TEMP TRIGGER fail_wf_delete BEFORE DELETE ON workflows
         BEGIN SELECT RAISE(ABORT, 'injected_wf_del_fail'); END;",
    )
    .unwrap();
    let del_wf_err = delete_workflow(&conn, wf_second.id).unwrap_err();
    assert!(del_wf_err.contains("injected_wf_del_fail"));
    assert_eq!(
        get_workflow(&conn, wf_second.id)
            .unwrap()
            .unwrap()
            .nodes
            .len(),
        3
    );
    conn.execute_batch("DROP TRIGGER fail_wf_delete;").unwrap();

    // 4. remove_project rollback when projects delete fails
    conn.execute_batch(
        "CREATE TEMP TRIGGER fail_proj_delete BEFORE DELETE ON projects
         BEGIN SELECT RAISE(ABORT, 'injected_proj_del_fail'); END;",
    )
    .unwrap();
    let rem_err = remove_project(&conn, proj.id).unwrap_err();
    assert!(rem_err.contains("injected_proj_del_fail"));
    assert_eq!(list_projects(&conn).unwrap().len(), 1);
    assert_eq!(list_workflows_for_project(&conn, proj.id).unwrap().len(), 2);
    assert_eq!(
        get_workflow(&conn, wf_default.id)
            .unwrap()
            .unwrap()
            .nodes
            .len(),
        3
    );
    conn.execute_batch("DROP TRIGGER fail_proj_delete;")
        .unwrap();

    // 5. delete_task cleans pr_status_cache and rolls back atomically on failure
    let task = create_task(
        &conn,
        &NewTask {
            project_id: proj.id,
            issue_provider: "github",
            issue_repo: Some("acme/web"),
            issue_key: "#77",
            issue_summary: "Delete tx",
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "wt-77",
            worktree_path: p_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    upsert_task_step(
        &conn,
        task.id,
        "workflow_step_1",
        "Step 1",
        "failed",
        None,
        "err",
        false,
        false,
    )
    .unwrap();
    upsert_step_session(&conn, task.id, "workflow_step_1", "sess-77").unwrap();
    upsert_step_session(&conn, task.id, "workflow_step_2", "sess-78").unwrap();
    upsert_pr_status_cache(
        &conn,
        &PrStatusRecord {
            task_id: task.id,
            pr_url: "https://github.com/acme/web/pull/77".to_string(),
            pr_state: "open".to_string(),
            merged: false,
            draft: false,
            mergeable: None,
            mergeable_state: None,
            head_sha: None,
            review_status: None,
            ci_status: None,
            requested_reviewers: Vec::new(),
            pr_etag: None,
            pr_last_modified: None,
            checks_etag: None,
            github_updated_at: None,
            last_checked_at: None,
            last_error: None,
            updated_at: String::new(),
        },
    )
    .unwrap();

    // reset_steps_telemetry edge cases: empty is no-op, targeted deletes only specified keys
    reset_steps_telemetry(&conn, task.id, &[]).unwrap();
    assert_eq!(list_task_telemetry(&conn, task.id).unwrap().len(), 2);
    reset_steps_telemetry(&conn, task.id, &["workflow_step_2".to_string()]).unwrap();
    let remaining_tel = list_task_telemetry(&conn, task.id).unwrap();
    assert_eq!(remaining_tel.len(), 1);
    assert_eq!(remaining_tel[0].step_key, "workflow_step_1");

    // >500 keys savepoint path works cleanly standalone and inside outer tx
    let many_keys: Vec<String> = (0..505).map(|i| format!("k_{i}")).collect();
    reset_steps_telemetry(&conn, task.id, &many_keys).unwrap();
    assert_eq!(list_task_telemetry(&conn, task.id).unwrap().len(), 1);

    // delete_task rollback when tasks DELETE aborts
    conn.execute_batch(
        "CREATE TEMP TRIGGER fail_task_delete BEFORE DELETE ON tasks
         BEGIN SELECT RAISE(ABORT, 'injected_task_del_fail'); END;",
    )
    .unwrap();
    let del_task_err = delete_task(&conn, task.id).unwrap_err();
    assert!(del_task_err.contains("injected_task_del_fail"));
    assert!(get_pr_status(&conn, task.id).unwrap().is_some());
    assert_eq!(list_task_telemetry(&conn, task.id).unwrap().len(), 1);
    assert_eq!(list_task_steps(&conn, task.id).unwrap().len(), 1);
    conn.execute_batch("DROP TRIGGER fail_task_delete;")
        .unwrap();

    // Happy-path delete_task removes pr_status_cache too
    delete_task(&conn, task.id).unwrap();
    assert!(get_task(&conn, task.id).unwrap().is_none());
    assert!(get_pr_status(&conn, task.id).unwrap().is_none());
    assert!(list_task_telemetry(&conn, task.id).unwrap().is_empty());
    assert!(list_task_steps(&conn, task.id).unwrap().is_empty());
}
