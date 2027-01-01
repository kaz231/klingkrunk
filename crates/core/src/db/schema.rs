use rusqlite::Connection;

/// Configures connection-level SQLite PRAGMAs (WAL mode, busy timeout, and foreign keys).
pub fn configure_connection(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA busy_timeout = 5000;
         PRAGMA foreign_keys = ON;",
    )
}

/// Initializes the SQLite schema for projects and connectors.
pub fn init_schema(conn: &Connection) -> Result<(), rusqlite::Error> {
    configure_connection(conn)?;
    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS projects (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            path TEXT NOT NULL UNIQUE,
            issue_source TEXT NOT NULL DEFAULT 'jira' CHECK(issue_source IN ('jira', 'github')),
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );

        CREATE TABLE IF NOT EXISTS connectors (
            id TEXT PRIMARY KEY,
            provider TEXT NOT NULL,
            endpoint TEXT NOT NULL,
            client_id TEXT,
            client_secret TEXT,
            access_token TEXT,
            refresh_token TEXT,
            token_expires_at INTEGER,
            scope TEXT,
            account_name TEXT,
            account_email TEXT,
            account_id TEXT,
            tenant_id TEXT,
            tenant_name TEXT,
            tenant_url TEXT,
            sites_json TEXT,
            status TEXT NOT NULL DEFAULT 'disconnected',
            last_error TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );

        CREATE TABLE IF NOT EXISTS tasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            issue_provider TEXT NOT NULL DEFAULT 'jira',
            issue_repo TEXT,
            issue_key TEXT NOT NULL,
            issue_summary TEXT NOT NULL,
            issue_status TEXT,
            issue_priority TEXT,
            issue_type TEXT,
            issue_assignee TEXT,
            issue_description TEXT NOT NULL DEFAULT '',
            issue_url TEXT,
            worktree_name TEXT NOT NULL,
            worktree_path TEXT NOT NULL,
            base_branch TEXT,
            additional_context TEXT,
            archived_at TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            FOREIGN KEY (project_id) REFERENCES projects(id)
        );

        CREATE TABLE IF NOT EXISTS task_steps (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id INTEGER NOT NULL,
            step_key TEXT NOT NULL,
            step_type TEXT NOT NULL DEFAULT 'script',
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

        CREATE TABLE IF NOT EXISTS workflows (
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

        CREATE TABLE IF NOT EXISTS workflow_steps (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            workflow_id INTEGER NOT NULL,
            step_order INTEGER NOT NULL,
            step_type TEXT NOT NULL DEFAULT 'script',
            label TEXT,
            command TEXT NOT NULL,
            config_json TEXT,
            FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS workflow_loop_groups (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            workflow_id INTEGER NOT NULL,
            group_key TEXT NOT NULL,
            label TEXT,
            iteration_limit INTEGER NOT NULL CHECK(iteration_limit >= 0),
            entry_node_key TEXT NOT NULL,
            UNIQUE(workflow_id, group_key),
            FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS workflow_nodes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            workflow_id INTEGER NOT NULL,
            node_key TEXT NOT NULL,
            node_type TEXT NOT NULL,
            label TEXT,
            command TEXT NOT NULL DEFAULT '',
            config_json TEXT,
            slack_notification_json TEXT,
            issue_update_json TEXT,
            loop_group_key TEXT,
            UNIQUE(workflow_id, node_key),
            FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
            FOREIGN KEY (workflow_id, loop_group_key) REFERENCES workflow_loop_groups(workflow_id, group_key) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS workflow_edges (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            workflow_id INTEGER NOT NULL,
            source_node_key TEXT NOT NULL,
            event TEXT NOT NULL CHECK(event IN (
                'completed',
                'failed',
                'code_modified',
                'not_modified',
                'code_review_assigned',
                'merged',
                'pr_ready_for_review',
                'pr_conflict',
                'pr_action_failed'
            )),
            target_node_key TEXT NOT NULL,
            edge_order INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
            FOREIGN KEY (workflow_id, source_node_key) REFERENCES workflow_nodes(workflow_id, node_key) ON DELETE CASCADE,
            FOREIGN KEY (workflow_id, target_node_key) REFERENCES workflow_nodes(workflow_id, node_key) ON DELETE CASCADE
        );",
    )?;

    ensure_column_exists(conn, "projects", "github_connector_id", "TEXT")?;
    ensure_column_exists(conn, "projects", "slack_connector_id", "TEXT")?;
    ensure_column_exists(
        conn,
        "projects",
        "issue_source",
        "TEXT NOT NULL DEFAULT 'jira' CHECK(issue_source IN ('jira', 'github'))",
    )?;
    ensure_column_exists(conn, "projects", "jira_jql", "TEXT")?;
    ensure_column_exists(conn, "workflow_steps", "config_json", "TEXT")?;
    ensure_column_exists(conn, "workflow_steps", "slack_notification_json", "TEXT")?;
    ensure_column_exists(
        conn,
        "workflow_steps",
        "parent_step_id",
        "INTEGER REFERENCES workflow_steps(id) ON DELETE CASCADE",
    )?;
    ensure_column_exists(conn, "task_steps", "config_json", "TEXT")?;
    ensure_column_exists(
        conn,
        "task_steps",
        "step_type",
        "TEXT NOT NULL DEFAULT 'script'",
    )?;
    ensure_column_exists(conn, "tasks", "archived_at", "TEXT")?;
    ensure_column_exists(conn, "tasks", "pr_url", "TEXT")?;
    ensure_column_exists(conn, "tasks", "base_branch", "TEXT")?;
    ensure_column_exists(conn, "tasks", "additional_context", "TEXT")?;

    conn.execute_batch(
        "CREATE TABLE IF NOT EXISTS step_telemetry (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            task_id INTEGER NOT NULL,
            step_key TEXT NOT NULL,
            claude_session_id TEXT,
            cost_usd REAL NOT NULL DEFAULT 0.0,
            skills_json TEXT NOT NULL DEFAULT '[]',
            mcp_used INTEGER NOT NULL DEFAULT 0,
            base_commit TEXT,
            diff_snapshot TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            UNIQUE(task_id, step_key),
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        DROP TABLE IF EXISTS llm_usage_logs;

        CREATE TABLE IF NOT EXISTS pr_status_cache (
            task_id INTEGER PRIMARY KEY,
            pr_url TEXT NOT NULL,
            pr_state TEXT NOT NULL DEFAULT 'open',
            merged INTEGER NOT NULL DEFAULT 0,
            draft INTEGER NOT NULL DEFAULT 0,
            mergeable INTEGER,
            mergeable_state TEXT,
            head_sha TEXT,
            review_status TEXT,
            ci_status TEXT,
            requested_reviewers_json TEXT NOT NULL DEFAULT '[]',
            pr_etag TEXT,
            pr_last_modified TEXT,
            checks_etag TEXT,
            github_updated_at TEXT,
            last_checked_at TEXT,
            last_error TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS task_blackboards (
            task_id INTEGER PRIMARY KEY,
            blackboard_json TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );

        CREATE TABLE IF NOT EXISTS issue_specs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            title TEXT NOT NULL,
            project_id INTEGER NOT NULL,
            issue_hosting TEXT NOT NULL CHECK(issue_hosting IN ('jira', 'github')),
            jira_project_key TEXT,
            jira_issue_type TEXT,
            github_repo TEXT,
            labels_json TEXT NOT NULL DEFAULT '[]',
            title_spec TEXT NOT NULL DEFAULT '',
            description_spec TEXT NOT NULL DEFAULT '',
            split_subtasks INTEGER NOT NULL DEFAULT 0,
            split_prompt TEXT NOT NULL DEFAULT '',
            agent_id TEXT NOT NULL DEFAULT 'claude',
            agent_model TEXT,
            agent_effort TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS personas (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            prompt TEXT NOT NULL,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        );

        CREATE TABLE IF NOT EXISTS orchestrators (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            workflow_id INTEGER,
            agent_id TEXT NOT NULL,
            agent_model TEXT NOT NULL,
            issue_provider TEXT NOT NULL DEFAULT 'jira',
            issue_repo TEXT,
            parent_issue_key TEXT NOT NULL,
            parent_issue_summary TEXT NOT NULL,
            parent_issue_status TEXT,
            parent_issue_priority TEXT,
            parent_issue_type TEXT,
            parent_issue_assignee TEXT,
            parent_issue_description TEXT NOT NULL DEFAULT '',
            parent_issue_url TEXT,
            status TEXT NOT NULL DEFAULT 'ordering',
            error TEXT,
            archived_at TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
            FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS orchestrator_subtasks (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            orchestrator_id INTEGER NOT NULL,
            position INTEGER NOT NULL,
            issue_provider TEXT NOT NULL DEFAULT 'jira',
            issue_repo TEXT,
            issue_key TEXT NOT NULL,
            issue_summary TEXT NOT NULL,
            issue_status TEXT,
            issue_priority TEXT,
            issue_type TEXT,
            issue_assignee TEXT,
            issue_description TEXT NOT NULL DEFAULT '',
            issue_url TEXT,
            task_id INTEGER,
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'running', 'failed', 'completed', 'archived')),
            error TEXT,
            depends_on_json TEXT,
            source_branch TEXT,
            branch_name TEXT,
            pr_url TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            UNIQUE(orchestrator_id, issue_key),
            FOREIGN KEY (orchestrator_id) REFERENCES orchestrators(id) ON DELETE CASCADE,
            FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS project_notes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            project_id INTEGER NOT NULL,
            content TEXT NOT NULL DEFAULT '',
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );",
    )?;
    ensure_column_exists(
        conn,
        "projects",
        "orchestrator_agent_id",
        "TEXT NOT NULL DEFAULT 'claude'",
    )?;
    ensure_column_exists(
        conn,
        "projects",
        "orchestrator_model",
        "TEXT NOT NULL DEFAULT 'sonnet'",
    )?;
    ensure_column_exists(
        conn,
        "projects",
        "orchestrator_workflow_id",
        "INTEGER REFERENCES workflows(id) ON DELETE SET NULL",
    )?;
    ensure_column_exists(
        conn,
        "issue_specs",
        "split_subtasks",
        "INTEGER NOT NULL DEFAULT 0",
    )?;
    ensure_column_exists(
        conn,
        "issue_specs",
        "split_prompt",
        "TEXT NOT NULL DEFAULT ''",
    )?;
    ensure_column_exists(conn, "orchestrator_subtasks", "depends_on_json", "TEXT")?;
    ensure_column_exists(conn, "orchestrator_subtasks", "source_branch", "TEXT")?;
    ensure_column_exists(conn, "orchestrator_subtasks", "branch_name", "TEXT")?;
    ensure_column_exists(conn, "orchestrator_subtasks", "pr_url", "TEXT")?;
    ensure_column_exists(conn, "pr_status_cache", "mergeable_state", "TEXT")?;
    migrate_tasks_issue_columns(conn)?;
    migrate_workflow_edges_check_constraint(conn)?;
    migrate_workflow_steps_tree(conn)?;
    migrate_legacy_workflows_to_graphs(conn)?;
    migrate_remove_local_llm_data(conn)?;
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);
         CREATE INDEX IF NOT EXISTS idx_tasks_archived_pr_url ON tasks(archived_at, pr_url);
         CREATE INDEX IF NOT EXISTS idx_task_steps_task_id_status ON task_steps(task_id, status);
         CREATE INDEX IF NOT EXISTS idx_workflows_project_id ON workflows(project_id);
         CREATE INDEX IF NOT EXISTS idx_workflow_steps_workflow_id_order ON workflow_steps(workflow_id, step_order);
         CREATE INDEX IF NOT EXISTS idx_workflow_steps_parent_step_id ON workflow_steps(parent_step_id, step_order);
         CREATE INDEX IF NOT EXISTS idx_workflow_loop_groups_workflow_id ON workflow_loop_groups(workflow_id);
         CREATE INDEX IF NOT EXISTS idx_workflow_nodes_workflow_id ON workflow_nodes(workflow_id, id);
         CREATE INDEX IF NOT EXISTS idx_workflow_edges_workflow_id_order ON workflow_edges(workflow_id, edge_order, id);
         CREATE INDEX IF NOT EXISTS idx_workflow_edges_source_event ON workflow_edges(workflow_id, source_node_key, event);
         CREATE INDEX IF NOT EXISTS idx_connectors_provider ON connectors(provider);
         CREATE INDEX IF NOT EXISTS idx_issue_specs_project_id ON issue_specs(project_id);
         CREATE INDEX IF NOT EXISTS idx_orchestrators_project_id ON orchestrators(project_id);
         CREATE INDEX IF NOT EXISTS idx_orchestrators_archived_at ON orchestrators(archived_at);
         CREATE INDEX IF NOT EXISTS idx_orchestrator_subtasks_orchestrator_id_pos ON orchestrator_subtasks(orchestrator_id, position);
         CREATE INDEX IF NOT EXISTS idx_orchestrator_subtasks_task_id ON orchestrator_subtasks(task_id);
         CREATE INDEX IF NOT EXISTS idx_project_notes_project_updated ON project_notes(project_id, updated_at DESC, id DESC);",
    )?;
    Ok(())
}

fn migrate_tasks_issue_columns(conn: &Connection) -> Result<(), rusqlite::Error> {
    let mut stmt = conn.prepare("PRAGMA table_info(tasks)")?;
    let existing: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;

    let renames = [
        ("jira_key", "issue_key"),
        ("jira_summary", "issue_summary"),
        ("jira_status", "issue_status"),
        ("jira_priority", "issue_priority"),
        ("jira_issue_type", "issue_type"),
        ("jira_assignee", "issue_assignee"),
        ("jira_description", "issue_description"),
        ("jira_url", "issue_url"),
    ];
    for (old_col, new_col) in renames {
        if existing.iter().any(|c| c == old_col) && !existing.iter().any(|c| c == new_col) {
            let alter = format!("ALTER TABLE tasks RENAME COLUMN {old_col} TO {new_col}");
            conn.execute(&alter, [])?;
        }
    }

    ensure_column_exists(
        conn,
        "tasks",
        "issue_provider",
        "TEXT NOT NULL DEFAULT 'jira'",
    )?;
    ensure_column_exists(conn, "tasks", "issue_repo", "TEXT")?;
    Ok(())
}

fn migrate_workflow_steps_tree(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch("SAVEPOINT sp_workflow_steps_tree;")?;
    let res = migrate_workflow_steps_tree_inner(conn);
    match res {
        Ok(()) => {
            conn.execute_batch("RELEASE SAVEPOINT sp_workflow_steps_tree;")?;
            Ok(())
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_workflow_steps_tree; RELEASE SAVEPOINT sp_workflow_steps_tree;",
            );
            Err(err)
        }
    }
}

fn migrate_workflow_steps_tree_inner(conn: &Connection) -> Result<(), rusqlite::Error> {
    // 1. Move legacy `script` command into `config_json` (`{"command": "..."}`).
    let mut script_stmt = conn.prepare(
        "SELECT id, command FROM workflow_steps
         WHERE step_type = 'script'
           AND (config_json IS NULL OR trim(config_json) = '')
           AND trim(command) != ''",
    )?;
    let script_rows: Vec<(i64, String)> = script_stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (step_id, command) in script_rows {
        let cfg = serde_json::json!({ "command": command }).to_string();
        conn.execute(
            "UPDATE workflow_steps SET config_json = ?1 WHERE id = ?2",
            rusqlite::params![cfg, step_id],
        )?;
    }

    // 2. Move `slack_notification_json` into child rows (`parent_step_id = row.id`).
    let mut slack_stmt = conn.prepare(
        "SELECT id, workflow_id, slack_notification_json FROM workflow_steps
         WHERE slack_notification_json IS NOT NULL AND trim(slack_notification_json) != ''",
    )?;
    let slack_rows: Vec<(i64, i64, String)> = slack_stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<Result<_, _>>()?;
    for (parent_id, workflow_id, slack_json) in slack_rows {
        let exists: Option<i64> = conn
            .query_row(
                "SELECT 1 FROM workflow_steps
                 WHERE parent_step_id = ?1 AND step_type = 'slack_notification' LIMIT 1",
                rusqlite::params![parent_id],
                |r| r.get(0),
            )
            .ok();
        if exists.is_none() {
            conn.execute(
                "INSERT INTO workflow_steps
                    (workflow_id, parent_step_id, step_order, step_type, label, command, config_json, slack_notification_json)
                 VALUES (?1, ?2, 0, 'slack_notification', NULL, '', ?3, NULL)",
                rusqlite::params![workflow_id, parent_id, slack_json],
            )?;
        }
        conn.execute(
            "UPDATE workflow_steps SET slack_notification_json = NULL WHERE id = ?1",
            rusqlite::params![parent_id],
        )?;
    }

    // 3. Move `create_pull_request.review_sub_workflow` out of parent `config_json` into child rows.
    let mut pr_stmt = conn.prepare(
        "SELECT id, workflow_id, config_json FROM workflow_steps
         WHERE step_type = 'create_pull_request' AND config_json IS NOT NULL AND trim(config_json) != ''",
    )?;
    let pr_rows: Vec<(i64, i64, String)> = pr_stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<Result<_, _>>()?;
    for (pr_id, workflow_id, raw_cfg) in pr_rows {
        let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw_cfg) else {
            continue;
        };
        let Some(obj) = val.as_object_mut() else {
            continue;
        };
        let Some(sub_val) = obj.remove("review_sub_workflow") else {
            continue;
        };
        if let Some(sub_steps) = sub_val.as_array()
            && !sub_steps.is_empty()
        {
            let has_children: Option<i64> = conn
                .query_row(
                    "SELECT 1 FROM workflow_steps
                     WHERE parent_step_id = ?1
                       AND step_type NOT IN ('slack_notification', 'issue_update')
                     LIMIT 1",
                    rusqlite::params![pr_id],
                    |r| r.get(0),
                )
                .ok();
            if has_children.is_none() {
                for (idx, sub) in sub_steps.iter().enumerate() {
                    insert_legacy_sub_step(conn, workflow_id, pr_id, (idx + 1) as i32, sub)?;
                }
            }
        }
        let cleaned_cfg = serde_json::to_string(&val).unwrap_or(raw_cfg);
        conn.execute(
            "UPDATE workflow_steps SET config_json = ?1 WHERE id = ?2",
            rusqlite::params![cleaned_cfg, pr_id],
        )?;
    }

    Ok(())
}

fn insert_legacy_sub_step(
    conn: &Connection,
    workflow_id: i64,
    parent_step_id: i64,
    step_order: i32,
    sub: &serde_json::Value,
) -> Result<(), rusqlite::Error> {
    let step_type = sub
        .get("step_type")
        .and_then(|v| v.as_str())
        .unwrap_or("script");
    let label = sub
        .get("label")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let command = sub.get("command").and_then(|v| v.as_str()).unwrap_or("");
    let mut cfg_val: Option<serde_json::Value> = match step_type {
        "ai_agent" => sub.get("config").filter(|v| !v.is_null()).cloned(),
        "github_mcp" => sub.get("github_config").filter(|v| !v.is_null()).cloned(),
        "commit_push" => sub
            .get("commit_push_config")
            .filter(|v| !v.is_null())
            .cloned(),
        "update_pr_description" => sub
            .get("update_pr_description_config")
            .filter(|v| !v.is_null())
            .cloned(),
        "js_script" => sub
            .get("js_script_config")
            .filter(|v| !v.is_null())
            .cloned(),
        "js_install" => sub
            .get("js_install_config")
            .filter(|v| !v.is_null())
            .cloned(),
        "makefile" => sub.get("makefile_config").filter(|v| !v.is_null()).cloned(),
        "issue_update" => sub.get("issue_update").filter(|v| !v.is_null()).cloned(),
        "slack_notification" => sub
            .get("slack_notification")
            .filter(|v| !v.is_null())
            .cloned(),
        _ => Some(serde_json::json!({ "command": command })),
    };
    if matches!(step_type, "script" | "js_script" | "makefile")
        && let Some(serde_json::Value::Object(map)) = cfg_val.as_mut()
    {
        if let Some(retry) = sub.get("retry_limit").filter(|v| !v.is_null()) {
            map.insert("retry_limit".to_string(), retry.clone());
        }
        if let Some(failure_sub) = sub.get("failure_sub_workflow").filter(|v| !v.is_null()) {
            map.insert("failure_sub_workflow".to_string(), failure_sub.clone());
        }
    }
    let cfg_json = cfg_val.map(|v| v.to_string());
    conn.execute(
        "INSERT INTO workflow_steps
            (workflow_id, parent_step_id, step_order, step_type, label, command, config_json, slack_notification_json)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL)",
        rusqlite::params![
            workflow_id,
            parent_step_id,
            step_order,
            step_type,
            label,
            command,
            cfg_json
        ],
    )?;
    let child_id = conn.last_insert_rowid();
    if let Some(slack) = sub.get("slack_notification").filter(|v| !v.is_null()) {
        conn.execute(
            "INSERT INTO workflow_steps
                (workflow_id, parent_step_id, step_order, step_type, label, command, config_json, slack_notification_json)
             VALUES (?1, ?2, 0, 'slack_notification', NULL, '', ?3, NULL)",
            rusqlite::params![workflow_id, child_id, slack.to_string()],
        )?;
    }
    if let Some(upd) = sub.get("issue_update").filter(|v| !v.is_null()) {
        conn.execute(
            "INSERT INTO workflow_steps
                (workflow_id, parent_step_id, step_order, step_type, label, command, config_json, slack_notification_json)
             VALUES (?1, ?2, 1, 'issue_update', NULL, '', ?3, NULL)",
            rusqlite::params![workflow_id, child_id, upd.to_string()],
        )?;
    }
    Ok(())
}

fn migration_invalid_data_err(msg: String) -> rusqlite::Error {
    rusqlite::Error::ToSqlConversionFailure(Box::new(std::io::Error::new(
        std::io::ErrorKind::InvalidData,
        msg,
    )))
}

fn migrate_legacy_workflows_to_graphs(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch("SAVEPOINT sp_workflows_to_graph;")?;
    match migrate_legacy_workflows_to_graphs_inner(conn) {
        Ok(()) => {
            conn.execute_batch("RELEASE SAVEPOINT sp_workflows_to_graph;")?;
            Ok(())
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_workflows_to_graph; RELEASE SAVEPOINT sp_workflows_to_graph;",
            );
            Err(err)
        }
    }
}

fn migrate_legacy_workflows_to_graphs_inner(conn: &Connection) -> Result<(), rusqlite::Error> {
    use crate::domains::workflows::{
        LEGACY_STEP_TYPE_MANUAL_SUB_WORKFLOW, LegacyWorkflowStepRow,
        convert_legacy_workflow_steps_to_graph, replace_workflow_graph,
    };

    // 1. Drop legacy `manual_sub_workflow` container rows and all descendant child rows.
    conn.execute(
        "WITH RECURSIVE manual_rows(id) AS (
             SELECT id FROM workflow_steps WHERE step_type = ?1
             UNION ALL
             SELECT ws.id FROM workflow_steps ws
             JOIN manual_rows mr ON ws.parent_step_id = mr.id
         )
         DELETE FROM workflow_steps WHERE id IN (SELECT id FROM manual_rows)",
        rusqlite::params![LEGACY_STEP_TYPE_MANUAL_SUB_WORKFLOW],
    )?;

    // Strip legacy `manual_sub_workflows` payloads from `create_pull_request` rows if present.
    let mut manual_cfg_stmt = conn.prepare(
        "SELECT id, config_json FROM workflow_steps
         WHERE step_type = 'create_pull_request' AND config_json LIKE '%manual_sub_workflows%'",
    )?;
    let manual_cfg_rows: Vec<(i64, String)> = manual_cfg_stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    for (step_id, raw_cfg) in manual_cfg_rows {
        if let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw_cfg)
            && let Some(obj) = val.as_object_mut()
            && obj.remove("manual_sub_workflows").is_some()
        {
            let cleaned = serde_json::to_string(&val).unwrap_or(raw_cfg);
            conn.execute(
                "UPDATE workflow_steps SET config_json = ?1 WHERE id = ?2",
                rusqlite::params![cleaned, step_id],
            )?;
        }
    }

    // 2. Migrate any workflow not yet present in `workflow_nodes` into the unified graph model.
    let mut wf_stmt = conn.prepare(
        "SELECT w.id
         FROM workflows w
         WHERE NOT EXISTS (
             SELECT 1 FROM workflow_nodes wn WHERE wn.workflow_id = w.id
         )
         ORDER BY w.id ASC",
    )?;
    let workflow_ids: Vec<i64> = wf_stmt
        .query_map([], |row| row.get(0))?
        .collect::<Result<_, _>>()?;

    if workflow_ids.is_empty() {
        return Ok(());
    }

    let mut step_stmt = conn.prepare(
        "SELECT id, parent_step_id, step_order, step_type, label, command, config_json, slack_notification_json
         FROM workflow_steps
         WHERE workflow_id = ?1
         ORDER BY step_order ASC, id ASC",
    )?;

    for workflow_id in workflow_ids {
        let rows: Vec<LegacyWorkflowStepRow> = step_stmt
            .query_map(rusqlite::params![workflow_id], |row| {
                Ok(LegacyWorkflowStepRow {
                    id: row.get(0)?,
                    parent_step_id: row.get(1)?,
                    step_order: row.get(2)?,
                    step_type: row.get(3)?,
                    label: row.get(4)?,
                    command: row.get(5)?,
                    config_json: row.get(6)?,
                    slack_notification_json: row.get(7)?,
                })
            })?
            .collect::<Result<_, _>>()?;

        let graph =
            convert_legacy_workflow_steps_to_graph(&rows).map_err(migration_invalid_data_err)?;
        replace_workflow_graph(conn, workflow_id, &graph).map_err(migration_invalid_data_err)?;
    }

    Ok(())
}

fn migrate_workflow_edges_check_constraint(conn: &Connection) -> Result<(), rusqlite::Error> {
    let table_sql: Option<String> = conn
        .query_row(
            "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'workflow_edges'",
            [],
            |row| row.get(0),
        )
        .ok();
    let Some(sql) = table_sql else {
        return Ok(());
    };
    if sql.contains("'pr_ready_for_review'") {
        return Ok(());
    }

    conn.execute_batch("SAVEPOINT sp_workflow_edges_check;")?;
    let res = conn.execute_batch(
        "CREATE TABLE workflow_edges_new (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            workflow_id INTEGER NOT NULL,
            source_node_key TEXT NOT NULL,
            event TEXT NOT NULL CHECK(event IN (
                'completed',
                'failed',
                'code_modified',
                'not_modified',
                'code_review_assigned',
                'merged',
                'pr_ready_for_review',
                'pr_conflict',
                'pr_action_failed'
            )),
            target_node_key TEXT NOT NULL,
            edge_order INTEGER NOT NULL DEFAULT 0,
            FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
            FOREIGN KEY (workflow_id, source_node_key) REFERENCES workflow_nodes(workflow_id, node_key) ON DELETE CASCADE,
            FOREIGN KEY (workflow_id, target_node_key) REFERENCES workflow_nodes(workflow_id, node_key) ON DELETE CASCADE
        );
        INSERT INTO workflow_edges_new (id, workflow_id, source_node_key, event, target_node_key, edge_order)
        SELECT id, workflow_id, source_node_key, event, target_node_key, edge_order FROM workflow_edges;
        DROP TABLE workflow_edges;
        ALTER TABLE workflow_edges_new RENAME TO workflow_edges;",
    );
    match res {
        Ok(()) => {
            conn.execute_batch("RELEASE SAVEPOINT sp_workflow_edges_check;")?;
            Ok(())
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_workflow_edges_check; RELEASE SAVEPOINT sp_workflow_edges_check;",
            );
            Err(err)
        }
    }
}

fn migrate_remove_local_llm_data(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute_batch("SAVEPOINT sp_remove_local_llm;")?;
    match migrate_remove_local_llm_data_inner(conn) {
        Ok(()) => {
            conn.execute_batch("RELEASE SAVEPOINT sp_remove_local_llm;")?;
            Ok(())
        }
        Err(err) => {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT sp_remove_local_llm; RELEASE SAVEPOINT sp_remove_local_llm;",
            );
            Err(err)
        }
    }
}

fn migrate_remove_local_llm_data_inner(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute(
        "UPDATE workflows
         SET branch_template = REPLACE(branch_template, '{ai-title}', '{title}')
         WHERE branch_template LIKE '%{ai-title}%'",
        [],
    )?;

    let mut stmt = conn.prepare(
        "SELECT id, config_json
         FROM workflow_nodes
         WHERE config_json IS NOT NULL AND config_json LIKE '%local%'",
    )?;
    let rows: Vec<(i64, String)> = stmt
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;

    for (node_id, raw_cfg) in rows {
        let Ok(mut val) = serde_json::from_str::<serde_json::Value>(&raw_cfg) else {
            continue;
        };
        let Some(obj) = val.as_object_mut() else {
            continue;
        };
        let is_local = obj
            .get("agent")
            .and_then(|v| v.as_str())
            .is_some_and(|a| a.trim().eq_ignore_ascii_case("local"));
        if !is_local {
            continue;
        }
        obj.insert(
            "agent".to_string(),
            serde_json::Value::String(String::new()),
        );
        obj.insert("model".to_string(), serde_json::Value::Null);
        obj.insert("effort".to_string(), serde_json::Value::Null);
        if let Ok(updated) = serde_json::to_string(&val) {
            conn.execute(
                "UPDATE workflow_nodes SET config_json = ?1 WHERE id = ?2",
                rusqlite::params![updated, node_id],
            )?;
        }
    }

    Ok(())
}

fn ensure_column_exists(
    conn: &Connection,
    table: &str,
    column: &str,
    definition: &str,
) -> Result<(), rusqlite::Error> {
    let pragma = format!("PRAGMA table_info({table})");
    let mut stmt = conn.prepare(&pragma)?;
    let existing: Vec<String> = stmt
        .query_map([], |row| row.get::<_, String>(1))?
        .collect::<Result<Vec<_>, _>>()?;
    if !existing.iter().any(|c| c == column) {
        let alter = format!("ALTER TABLE {table} ADD COLUMN {column} {definition}");
        conn.execute(&alter, [])?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::projects::{add_project, get_project};
    use crate::domains::pull_requests::{PrStatusRecord, get_pr_status, upsert_pr_status_cache};
    use crate::domains::tasks::{
        NewTask, create_task, get_task, get_task_blackboard, list_task_steps,
        upsert_task_blackboard, upsert_task_step,
    };
    use crate::domains::telemetry::{list_task_telemetry, upsert_step_session};
    use crate::domains::workflows::{WorkflowGraphInput, create_workflow};
    use rusqlite::params;
    use std::fs;

    #[test]
    fn init_schema_migrates_legacy_jira_columns_idempotently() {
        let conn = Connection::open_in_memory().unwrap();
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
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            );
            INSERT INTO projects (id, name, path) VALUES (1, 'legacy', '/tmp/legacy');
            INSERT INTO tasks (
                id, project_id, jira_key, jira_summary, jira_status, jira_priority,
                jira_issue_type, jira_assignee, jira_description, jira_url,
                worktree_name, worktree_path
            ) VALUES (
                7, 1, 'LEG-1', 'Legacy summary', 'Open', 'High',
                'Bug', 'Ada', 'Legacy desc', 'https://jira.example/LEG-1',
                'leg-1', '/tmp/wt/leg-1'
            );",
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let project = get_project(&conn, 1).unwrap().unwrap();
        assert_eq!(project.name, "legacy");
        assert_eq!(project.path, "/tmp/legacy");
        assert_eq!(project.issue_source, "jira");
        assert_eq!(project.jira_jql, None);

        let task = get_task(&conn, 7).unwrap().unwrap();
        assert_eq!(task.issue_provider, "jira");
        assert_eq!(task.issue_key, "LEG-1");
        assert_eq!(task.issue_summary, "Legacy summary");
        assert_eq!(task.issue_status.as_deref(), Some("Open"));
        assert_eq!(task.issue_priority.as_deref(), Some("High"));
        assert_eq!(task.issue_type.as_deref(), Some("Bug"));
        assert_eq!(task.issue_assignee.as_deref(), Some("Ada"));
        assert_eq!(task.issue_description, "Legacy desc");
        assert_eq!(
            task.issue_url.as_deref(),
            Some("https://jira.example/LEG-1")
        );
        assert!(task.base_branch.is_none());
        assert!(task.additional_context.is_none());
    }

    #[test]
    fn init_schema_adds_nullable_base_branch_to_existing_tasks_idempotently() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE,
                issue_source TEXT NOT NULL DEFAULT 'jira',
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            );
            CREATE TABLE tasks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                project_id INTEGER NOT NULL,
                issue_provider TEXT NOT NULL DEFAULT 'jira',
                issue_repo TEXT,
                issue_key TEXT NOT NULL,
                issue_summary TEXT NOT NULL,
                issue_status TEXT,
                issue_priority TEXT,
                issue_type TEXT,
                issue_assignee TEXT,
                issue_description TEXT NOT NULL DEFAULT '',
                issue_url TEXT,
                worktree_name TEXT NOT NULL,
                worktree_path TEXT NOT NULL,
                additional_context TEXT,
                pr_url TEXT,
                archived_at TEXT,
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            );
            INSERT INTO projects (id, name, path) VALUES (1, 'legacy', '/tmp/legacy-base');
            INSERT INTO tasks (
                id, project_id, issue_key, issue_summary, worktree_name, worktree_path
            ) VALUES (
                11, 1, 'SF-11', 'Existing row without base_branch', 'sf-11', '/tmp/wt/sf-11'
            );",
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let mut stmt = conn.prepare("PRAGMA table_info(tasks)").unwrap();
        let cols: Vec<(String, String, i64)> = stmt
            .query_map([], |r| Ok((r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        let base_col = cols
            .iter()
            .find(|(name, _, _)| name == "base_branch")
            .expect("tasks.base_branch column must exist after migration");
        assert_eq!(base_col.1, "TEXT");
        assert_eq!(base_col.2, 0, "tasks.base_branch must be nullable");

        let existing_base: Option<String> = conn
            .query_row("SELECT base_branch FROM tasks WHERE id = 11", [], |r| {
                r.get(0)
            })
            .unwrap();
        assert_eq!(existing_base, None);
    }

    #[test]
    fn init_schema_adds_nullable_mergeable_state_to_existing_pr_status_cache_idempotently() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE pr_status_cache (
                task_id INTEGER PRIMARY KEY,
                pr_url TEXT NOT NULL,
                pr_state TEXT NOT NULL DEFAULT 'open',
                merged INTEGER NOT NULL DEFAULT 0,
                draft INTEGER NOT NULL DEFAULT 0,
                mergeable INTEGER,
                head_sha TEXT,
                review_status TEXT,
                ci_status TEXT,
                requested_reviewers_json TEXT NOT NULL DEFAULT '[]',
                pr_etag TEXT,
                pr_last_modified TEXT,
                checks_etag TEXT,
                github_updated_at TEXT,
                last_checked_at TEXT,
                last_error TEXT,
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            );
            INSERT INTO pr_status_cache (task_id, pr_url, mergeable)
            VALUES (7, 'https://github.com/acme/web/pull/7', 1);",
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let mut stmt = conn.prepare("PRAGMA table_info(pr_status_cache)").unwrap();
        let cols: Vec<(String, String, i64)> = stmt
            .query_map([], |r| Ok((r.get(1)?, r.get(2)?, r.get(3)?)))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        let mergeable_state_col = cols
            .iter()
            .find(|(name, _, _)| name == "mergeable_state")
            .expect("pr_status_cache.mergeable_state column must exist after migration");
        assert_eq!(mergeable_state_col.1, "TEXT");
        assert_eq!(
            mergeable_state_col.2, 0,
            "pr_status_cache.mergeable_state must be nullable"
        );

        let existing: Option<String> = conn
            .query_row(
                "SELECT mergeable_state FROM pr_status_cache WHERE task_id = 7",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(existing, None);
    }

    #[test]
    fn init_schema_enables_wal_busy_timeout_and_foreign_keys() {
        // File-backed SQLite must activate WAL mode, 5000ms busy_timeout, and foreign_keys = ON.
        let dir = crate::test_support::tempdir().unwrap();
        let db_path = dir.path().join("wal-test.db");
        let conn = Connection::open(&db_path).unwrap();
        configure_connection(&conn).unwrap();
        init_schema(&conn).unwrap();

        let journal_mode: String = conn
            .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
            .unwrap();
        let busy_timeout: i64 = conn
            .query_row("PRAGMA busy_timeout;", [], |r| r.get(0))
            .unwrap();
        let foreign_keys: i64 = conn
            .query_row("PRAGMA foreign_keys;", [], |r| r.get(0))
            .unwrap();

        assert_eq!(journal_mode.to_lowercase(), "wal");
        assert_eq!(busy_timeout, 5000);
        assert_eq!(foreign_keys, 1);

        // In-memory SQLite must succeed cleanly with "memory" journal_mode.
        let mem = Connection::open_in_memory().unwrap();
        init_schema(&mem).unwrap();
        let mem_mode: String = mem
            .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
            .unwrap();
        let mem_busy: i64 = mem
            .query_row("PRAGMA busy_timeout;", [], |r| r.get(0))
            .unwrap();
        let mem_fk: i64 = mem
            .query_row("PRAGMA foreign_keys;", [], |r| r.get(0))
            .unwrap();
        assert_eq!(mem_mode.to_lowercase(), "memory");
        assert_eq!(mem_busy, 5000);
        assert_eq!(mem_fk, 1);

        // FK rejection: inserting child rows for nonexistent parent fails.
        assert!(
            upsert_task_step(
                &mem, 9999, "step_1", "Step 1", "pending", None, "", false, false
            )
            .is_err()
        );
        assert!(
            create_workflow(
                &mem,
                9999,
                "Orphan WF",
                false,
                "{key}",
                None,
                &WorkflowGraphInput::minimal()
            )
            .is_err()
        );

        // ON DELETE CASCADE: deleting a task directly removes task_steps, step_telemetry, pr_status_cache.
        let proj_dir = dir.path().join("proj");
        fs::create_dir_all(&proj_dir).unwrap();
        let proj = add_project(&mem, proj_dir.to_str().unwrap()).unwrap();
        let task = create_task(
            &mem,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#1",
                issue_summary: "FK test",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "wt-1",
                worktree_path: proj_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        upsert_task_step(
            &mem,
            task.id,
            "workflow_step_1",
            "Step 1",
            "pending",
            None,
            "",
            false,
            false,
        )
        .unwrap();
        upsert_step_session(&mem, task.id, "workflow_step_1", "sess-1").unwrap();
        upsert_pr_status_cache(
            &mem,
            &PrStatusRecord {
                task_id: task.id,
                pr_url: "https://github.com/acme/web/pull/1".to_string(),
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
        upsert_task_blackboard(&mem, task.id, r#"{"workflow":{},"task":{},"steps":{}}"#).unwrap();
        assert!(get_task_blackboard(&mem, task.id).unwrap().is_some());

        mem.execute("DELETE FROM tasks WHERE id = ?1", params![task.id])
            .unwrap();
        assert!(list_task_steps(&mem, task.id).unwrap().is_empty());
        assert!(list_task_telemetry(&mem, task.id).unwrap().is_empty());
        assert!(get_pr_status(&mem, task.id).unwrap().is_none());
        assert!(get_task_blackboard(&mem, task.id).unwrap().is_none());
    }

    #[test]
    fn init_schema_creates_all_secondary_indexes_idempotently_and_planner_uses_them() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let mut stmt = conn
            .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
            .unwrap();
        let indexes: Vec<String> = stmt
            .query_map([], |r| r.get(0))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();

        let expected = [
            "idx_tasks_project_id",
            "idx_tasks_archived_pr_url",
            "idx_task_steps_task_id_status",
            "idx_workflows_project_id",
            "idx_workflow_steps_workflow_id_order",
            "idx_connectors_provider",
            "idx_issue_specs_project_id",
        ];
        for idx_name in expected {
            assert!(
                indexes.iter().any(|n| n == idx_name),
                "missing index {idx_name} in {indexes:?}"
            );
        }

        let explain_details = |query: &str| -> String {
            let mut s = conn
                .prepare(&format!("EXPLAIN QUERY PLAN {query}"))
                .unwrap();
            let details: Vec<String> = s
                .query_map([], |r| r.get::<_, String>(3))
                .unwrap()
                .collect::<Result<Vec<_>, _>>()
                .unwrap();
            details.join(" | ")
        };

        assert!(
            explain_details("SELECT COUNT(*) FROM tasks WHERE project_id = 1")
                .contains("idx_tasks_project_id")
        );
        assert!(
            explain_details(
                "SELECT id FROM tasks WHERE archived_at IS NULL AND pr_url IS NOT NULL"
            )
            .contains("idx_tasks_archived_pr_url")
        );
        assert!(
            explain_details(
                "SELECT 1 FROM task_steps WHERE task_id = 1 AND status = 'in_progress'"
            )
            .contains("idx_task_steps_task_id_status")
        );
        assert!(
            explain_details("SELECT id FROM workflows WHERE project_id = 1")
                .contains("idx_workflows_project_id")
        );
        assert!(
            explain_details(
                "SELECT id FROM workflow_steps WHERE workflow_id = 1 ORDER BY step_order ASC"
            )
            .contains("idx_workflow_steps_workflow_id_order")
        );
        assert!(
            explain_details("SELECT id FROM connectors WHERE provider = 'github'")
                .contains("idx_connectors_provider")
        );
    }

    #[test]
    fn init_schema_migrates_existing_issue_specs_with_split_subtasks_false() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE,
                issue_source TEXT NOT NULL DEFAULT 'jira' CHECK(issue_source IN ('jira', 'github')),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            );
            CREATE TABLE issue_specs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                project_id INTEGER NOT NULL,
                issue_hosting TEXT NOT NULL CHECK(issue_hosting IN ('jira', 'github')),
                jira_project_key TEXT,
                jira_issue_type TEXT,
                github_repo TEXT,
                labels_json TEXT NOT NULL DEFAULT '[]',
                title_spec TEXT NOT NULL DEFAULT '',
                description_spec TEXT NOT NULL DEFAULT '',
                agent_id TEXT NOT NULL DEFAULT 'claude',
                agent_model TEXT,
                agent_effort TEXT,
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
            );
            INSERT INTO projects (id, name, path) VALUES (1, 'legacy', '/tmp/legacy');
            INSERT INTO issue_specs (id, title, project_id, issue_hosting, jira_project_key, jira_issue_type)
            VALUES (5, 'Legacy Spec', 1, 'jira', 'ENG', 'Story');",
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let spec = crate::domains::issues::get_issue_spec(&conn, 5)
            .unwrap()
            .unwrap();
        assert!(!spec.split_subtasks);
        assert_eq!(spec.split_prompt, "");
    }

    #[test]
    fn init_schema_migrates_legacy_projects_with_orchestrator_defaults_and_creates_orchestrator_indexes()
     {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(
            "CREATE TABLE projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE,
                issue_source TEXT NOT NULL DEFAULT 'jira' CHECK(issue_source IN ('jira', 'github')),
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
            );
            INSERT INTO projects (id, name, path) VALUES (1, 'legacy', '/tmp/legacy-orch');",
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let proj = crate::domains::projects::get_project(&conn, 1)
            .unwrap()
            .unwrap();
        assert_eq!(proj.orchestrator_agent_id, "claude");
        assert_eq!(proj.orchestrator_model, "sonnet");
        assert_eq!(proj.orchestrator_workflow_id, None);

        let explain = |sql: &str| -> String {
            conn.query_row(&format!("EXPLAIN QUERY PLAN {sql}"), [], |r| {
                r.get::<_, String>(3)
            })
            .unwrap()
        };
        assert!(
            explain("SELECT id FROM orchestrators WHERE project_id = 1")
                .contains("idx_orchestrators_project_id")
        );
        assert!(
            explain("SELECT id FROM orchestrators WHERE archived_at IS NULL")
                .contains("idx_orchestrators_archived_at")
        );
        assert!(explain("SELECT id FROM orchestrator_subtasks WHERE orchestrator_id = 1 ORDER BY position ASC").contains("idx_orchestrator_subtasks_orchestrator_id_pos"));
        assert!(
            explain("SELECT id FROM orchestrator_subtasks WHERE task_id = 1")
                .contains("idx_orchestrator_subtasks_task_id")
        );

        // Verify stacked-PR / dependency columns exist and are nullable for legacy rows.
        let mut col_stmt = conn
            .prepare("PRAGMA table_info(orchestrator_subtasks)")
            .unwrap();
        let cols: Vec<String> = col_stmt
            .query_map([], |r| r.get::<_, String>(1))
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        for expected in ["depends_on_json", "source_branch", "branch_name", "pr_url"] {
            assert!(
                cols.iter().any(|c| c == expected),
                "missing column {expected}"
            );
        }
    }

    #[test]
    fn init_schema_creates_project_notes_index_and_cascades_on_project_delete() {
        let dir = crate::test_support::tempdir().unwrap();
        let proj_dir = dir.path().join("notes-proj");
        fs::create_dir_all(&proj_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let plan: String = conn
            .query_row(
                "EXPLAIN QUERY PLAN SELECT id, project_id, content, updated_at, created_at FROM project_notes WHERE project_id = 1 ORDER BY updated_at DESC, id DESC",
                [],
                |r| r.get(3),
            )
            .unwrap();
        assert!(
            plan.contains("idx_project_notes_project_updated"),
            "unexpected query plan: {plan}"
        );

        let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        let note = crate::domains::projects::create_project_note(&conn, proj.id, "# Note").unwrap();
        assert_eq!(note.project_id, proj.id);

        conn.execute("DELETE FROM projects WHERE id = ?1", params![proj.id])
            .unwrap();
        assert!(
            crate::domains::projects::list_project_notes(&conn, proj.id)
                .unwrap()
                .is_empty()
        );
    }

    fn workflow_to_graph_input(wf: &crate::domains::workflows::Workflow) -> WorkflowGraphInput {
        use crate::domains::workflows::{
            WorkflowEdgeInput, WorkflowLoopGroupInput, WorkflowNodeInput,
        };
        WorkflowGraphInput {
            nodes: wf
                .nodes
                .iter()
                .map(|n| WorkflowNodeInput {
                    node_key: n.node_key.clone(),
                    node_type: n.node_type.as_str().to_string(),
                    label: n.label.clone(),
                    command: n.command.clone(),
                    loop_group_key: n.loop_group_key.clone(),
                    start_config: n.start_config.clone(),
                    end_config: n.end_config.clone(),
                    config: n.config.clone(),
                    github_config: n.github_config.clone(),
                    commit_push_config: n.commit_push_config.clone(),
                    create_pr_config: n.create_pr_config.clone(),
                    update_pr_description_config: n.update_pr_description_config.clone(),
                    js_script_config: n.js_script_config.clone(),
                    js_install_config: n.js_install_config.clone(),
                    makefile_config: n.makefile_config.clone(),
                    slack_notification: n.slack_notification.clone(),
                    issue_update: n.issue_update.clone(),
                    retry_limit: n.retry_limit.map(|r| serde_json::Value::Number(r.into())),
                })
                .collect(),
            edges: wf
                .edges
                .iter()
                .map(|e| {
                    WorkflowEdgeInput::new(
                        e.source_node_key.clone(),
                        e.event,
                        e.target_node_key.clone(),
                    )
                })
                .collect(),
            loop_groups: wf
                .loop_groups
                .iter()
                .map(|g| WorkflowLoopGroupInput {
                    group_key: g.group_key.clone(),
                    label: g.label.clone(),
                    iteration_limit: i64::from(g.iteration_limit),
                    entry_node_key: g.entry_node_key.clone(),
                })
                .collect(),
        }
    }

    fn seed_legacy_workflow_db(conn: &Connection) -> i64 {
        conn.execute_batch(
            "CREATE TABLE projects (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                name TEXT NOT NULL,
                path TEXT NOT NULL UNIQUE,
                issue_source TEXT NOT NULL DEFAULT 'jira',
                updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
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
                parent_step_id INTEGER REFERENCES workflow_steps(id) ON DELETE CASCADE,
                step_order INTEGER NOT NULL,
                step_type TEXT NOT NULL DEFAULT 'script',
                label TEXT,
                command TEXT NOT NULL DEFAULT '',
                config_json TEXT,
                slack_notification_json TEXT,
                FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
            );
            INSERT INTO projects (id, name, path) VALUES (1, 'legacy', '/tmp/legacy-wf');",
        )
        .unwrap();
        1
    }

    #[test]
    fn init_schema_migrates_sequential_workflow_steps_with_all_step_types_and_zero_data_loss() {
        use crate::domains::workflows::{
            AiAgentConfig, CommitPushStepConfig, CreatePullRequestStepConfig, GithubMcpStepConfig,
            IssueUpdateConfig, JsInstallStepConfig, JsScriptStepConfig, MakefileStepConfig,
            SlackNotificationConfig, UpdatePrDescriptionStepConfig, WorkflowNodeEvent,
            WorkflowNodeType, get_workflow, validate_workflow_graph,
        };

        let conn = Connection::open_in_memory().unwrap();
        let proj_id = seed_legacy_workflow_db(&conn);

        conn.execute(
            "INSERT INTO workflows (id, project_id, name, is_default, branch_template, base_branch)
             VALUES (10, ?1, 'All Types Sequential', 1, 'feat/{key}', 'main'),
                    (11, ?1, 'Empty Legacy WF', 0, '{key}', NULL)",
            params![proj_id],
        )
        .unwrap();

        let ai_cfg = AiAgentConfig {
            agent: "claude".to_string(),
            model: Some("sonnet".to_string()),
            effort: Some("high".to_string()),
            permission_mode: "acceptEdits".to_string(),
            sandbox: true,
            interactive: false,
            prompt: "Implement {key}".to_string(),
        };
        let gh_cfg = GithubMcpStepConfig {
            tool: "pull_request_read".to_string(),
            owner: Some("acme".to_string()),
            repo: Some("web".to_string()),
            title: None,
            body: None,
            head: None,
            base: None,
            draft: None,
            pull_number: Some(42),
            issue_number: None,
            event: None,
            workflow_id: None,
            ref_name: None,
            run_id: None,
            job_id: None,
            extra_args_json: Some(r#"{"include_comments":true}"#.to_string()),
        };
        let cp_cfg = CommitPushStepConfig {
            message_template: "{task.key}: {ai_summary}".to_string(),
            summary_prompt: Some("Summarize".to_string()),
            agent: "claude".to_string(),
            model: Some("haiku".to_string()),
            effort: None,
        };
        let jsi_cfg = JsInstallStepConfig {
            package_manager: "pnpm".to_string(),
            cwd: "apps/web".to_string(),
            args: "--frozen-lockfile".to_string(),
        };
        let jss_cfg = JsScriptStepConfig {
            package_manager: "pnpm".to_string(),
            script: "test:unit".to_string(),
            cwd: "apps/web".to_string(),
            args: "--run".to_string(),
        };
        let mut jss_val = serde_json::to_value(&jss_cfg).unwrap();
        jss_val
            .as_object_mut()
            .unwrap()
            .insert("retry_limit".to_string(), serde_json::json!(4));

        let mk_cfg = MakefileStepConfig {
            makefile_path: "services/api/Makefile".to_string(),
            target: "lint".to_string(),
            args: "-j2".to_string(),
        };
        let mut mk_val = serde_json::to_value(&mk_cfg).unwrap();
        mk_val
            .as_object_mut()
            .unwrap()
            .insert("retry_limit".to_string(), serde_json::json!(2));

        let pr_cfg = CreatePullRequestStepConfig {
            template_path: Some(".github/pull_request_template.md".to_string()),
            custom_template: "Summary: {summary}".to_string(),
            prompt: "Write PR".to_string(),
            agent: "claude".to_string(),
            model: Some("opus".to_string()),
            effort: Some("medium".to_string()),
            base_branch: Some("main".to_string()),
            draft: true,
        };
        let upd_pr_cfg = UpdatePrDescriptionStepConfig {
            prompt: "Refresh PR".to_string(),
            agent: "claude".to_string(),
            model: Some("haiku".to_string()),
            effort: None,
            base_branch: Some("main".to_string()),
        };
        let standalone_slack = SlackNotificationConfig {
            channel_id: "C-OPS".to_string(),
            message_template: "Finished {key}".to_string(),
        };
        let standalone_issue = IssueUpdateConfig {
            status: "In Review".to_string(),
            assign_to_me: true,
            skip_if_failed: true,
            status_condition: "completed".to_string(),
        };

        let insert_step = |order: i32,
                           stype: &str,
                           label: Option<&str>,
                           cmd: &str,
                           cfg: Option<String>| {
            conn.execute(
                "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json, slack_notification_json)
                 VALUES (10, NULL, ?1, ?2, ?3, ?4, ?5, NULL)",
                params![order, stype, label, cmd, cfg],
            )
            .unwrap();
        };

        insert_step(1, "script", Some("Check"), "echo check", None);
        insert_step(
            2,
            "ai_agent",
            Some("Implement"),
            "",
            Some(serde_json::to_string(&ai_cfg).unwrap()),
        );
        insert_step(
            3,
            "github_mcp",
            Some("Read PR"),
            "",
            Some(serde_json::to_string(&gh_cfg).unwrap()),
        );
        insert_step(
            4,
            "commit_push",
            Some("Push"),
            "",
            Some(serde_json::to_string(&cp_cfg).unwrap()),
        );
        insert_step(
            5,
            "js_install",
            Some("Install"),
            "",
            Some(serde_json::to_string(&jsi_cfg).unwrap()),
        );
        insert_step(
            6,
            "js_script",
            Some("Unit Test"),
            "",
            Some(jss_val.to_string()),
        );
        insert_step(7, "makefile", Some("Lint"), "", Some(mk_val.to_string()));
        insert_step(
            8,
            "create_pull_request",
            Some("Open PR"),
            "",
            Some(serde_json::to_string(&pr_cfg).unwrap()),
        );
        insert_step(
            9,
            "update_pr_description",
            Some("Sync PR"),
            "",
            Some(serde_json::to_string(&upd_pr_cfg).unwrap()),
        );
        insert_step(
            10,
            "slack_notification",
            Some("Notify"),
            "",
            Some(serde_json::to_string(&standalone_slack).unwrap()),
        );
        insert_step(
            11,
            "issue_update",
            Some("Update Issue"),
            "",
            Some(serde_json::to_string(&standalone_issue).unwrap()),
        );

        init_schema(&conn).unwrap();
        let after_first = get_workflow(&conn, 10).unwrap().unwrap();
        init_schema(&conn).unwrap();
        let after_second = get_workflow(&conn, 10).unwrap().unwrap();
        assert_eq!(after_first, after_second);

        validate_workflow_graph(&workflow_to_graph_input(&after_first)).unwrap();

        assert_eq!(after_first.nodes.len(), 13);
        assert_eq!(after_first.nodes[0].node_type, WorkflowNodeType::Start);
        assert_eq!(after_first.nodes[1].command, "echo check");
        assert_eq!(after_first.nodes[1].retry_limit, Some(3));
        assert_eq!(after_first.nodes[2].config.as_ref(), Some(&ai_cfg));
        assert_eq!(after_first.nodes[3].github_config.as_ref(), Some(&gh_cfg));
        assert_eq!(
            after_first.nodes[4].commit_push_config.as_ref(),
            Some(&cp_cfg)
        );
        assert_eq!(
            after_first.nodes[5].js_install_config.as_ref(),
            Some(&jsi_cfg)
        );
        assert_eq!(
            after_first.nodes[6].js_script_config.as_ref(),
            Some(&jss_cfg)
        );
        assert_eq!(after_first.nodes[6].retry_limit, Some(4));
        assert_eq!(after_first.nodes[7].makefile_config.as_ref(), Some(&mk_cfg));
        assert_eq!(after_first.nodes[7].retry_limit, Some(2));
        assert_eq!(
            after_first.nodes[8].create_pr_config.as_ref(),
            Some(&pr_cfg)
        );
        assert_eq!(
            after_first.nodes[9].update_pr_description_config.as_ref(),
            Some(&upd_pr_cfg)
        );
        assert_eq!(
            after_first.nodes[10].slack_notification.as_ref(),
            Some(&standalone_slack)
        );
        assert_eq!(
            after_first.nodes[11].issue_update.as_ref(),
            Some(&standalone_issue)
        );
        assert_eq!(after_first.nodes[12].node_type, WorkflowNodeType::End);

        // Sequential completed edges: start -> step_1 -> ... -> step_11 -> end
        assert_eq!(after_first.edges.len(), 12);
        for pair in after_first.nodes.windows(2) {
            assert!(after_first.edges.iter().any(|e| {
                e.source_node_key == pair[0].node_key
                    && e.event == WorkflowNodeEvent::Completed
                    && e.target_node_key == pair[1].node_key
            }));
        }

        // Empty legacy workflow migrates to minimal graph (start --completed--> end).
        let empty_wf = get_workflow(&conn, 11).unwrap().unwrap();
        validate_workflow_graph(&workflow_to_graph_input(&empty_wf)).unwrap();
        assert_eq!(empty_wf.nodes.len(), 2);
        assert_eq!(empty_wf.edges.len(), 1);
        assert_eq!(empty_wf.edges[0].event, WorkflowNodeEvent::Completed);
    }

    #[test]
    fn init_schema_migrates_script_failure_sub_workflows_into_bounded_loop_groups() {
        use crate::domains::workflows::{
            WorkflowNodeEvent, WorkflowNodeType, get_workflow, validate_workflow_graph,
        };

        let conn = Connection::open_in_memory().unwrap();
        let proj_id = seed_legacy_workflow_db(&conn);

        conn.execute(
            "INSERT INTO workflows (id, project_id, name, is_default, branch_template)
             VALUES (20, ?1, 'Loop Group WF', 1, '{key}')",
            params![proj_id],
        )
        .unwrap();

        // 1. Script step with `failure_sub_workflow` container, retry_limit=5, and sidekick on recovery step.
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (20, NULL, 1, 'script', 'Cargo Test', 'cargo test', '{\"command\":\"cargo test\",\"retry_limit\":5}')",
            [],
        )
        .unwrap();
        let s1_id = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command)
             VALUES (20, ?1, 1, 'failure_sub_workflow', NULL, '')",
            params![s1_id],
        )
        .unwrap();
        let s1_fail_container = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (20, ?1, 1, 'ai_agent', 'Fix Tests', '', '{\"agent\":\"claude\",\"permission_mode\":\"default\",\"interactive\":false,\"prompt\":\"Fix test\"}')",
            params![s1_fail_container],
        )
        .unwrap();
        let s1_rec1 = conn.last_insert_rowid();

        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (20, ?1, 2, 'script', 'Format', 'cargo fmt', '{\"command\":\"cargo fmt\"}')",
            params![s1_fail_container],
        )
        .unwrap();

        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (20, ?1, 0, 'issue_update', NULL, '', '{\"status\":\"Blocked\",\"assign_to_me\":false,\"skip_if_failed\":false,\"status_condition\":\"failed\"}')",
            params![s1_rec1],
        )
        .unwrap();

        // 2. js_script step with retry_limit=0 and direct child recovery step.
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (20, NULL, 2, 'js_script', 'Web Test', '', '{\"package_manager\":\"pnpm\",\"script\":\"test\",\"cwd\":\".\",\"args\":\"\",\"retry_limit\":0}')",
            [],
        )
        .unwrap();
        let s2_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (20, ?1, 1, 'ai_agent', 'Fix JS', '', '{\"agent\":\"claude\",\"permission_mode\":\"default\",\"interactive\":false,\"prompt\":\"Fix JS\"}')",
            params![s2_id],
        )
        .unwrap();

        // 3. makefile step with inline `failure_sub_workflow` in config_json.
        let mk_inline_cfg = serde_json::json!({
            "makefile_path": "Makefile",
            "target": "verify",
            "args": "",
            "retry_limit": 2,
            "failure_sub_workflow": [
                {
                    "step_type": "script",
                    "label": "Clean",
                    "command": "make clean"
                }
            ]
        })
        .to_string();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (20, NULL, 3, 'makefile', 'Make Verify', '', ?1)",
            params![mk_inline_cfg],
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let wf = get_workflow(&conn, 20).unwrap().unwrap();
        validate_workflow_graph(&workflow_to_graph_input(&wf)).unwrap();

        assert_eq!(wf.loop_groups.len(), 3);
        let lg1 = wf
            .loop_groups
            .iter()
            .find(|g| g.iteration_limit == 5)
            .unwrap();
        let lg2 = wf
            .loop_groups
            .iter()
            .find(|g| g.iteration_limit == 0)
            .unwrap();
        let lg3 = wf
            .loop_groups
            .iter()
            .find(|g| g.iteration_limit == 2)
            .unwrap();

        // Check group 1 structure: entry -> rec1 -> rec2 -> entry, and entry --completed--> step_2.
        let entry1 = wf
            .nodes
            .iter()
            .find(|n| n.node_key == lg1.entry_node_key)
            .unwrap();
        assert_eq!(entry1.retry_limit, Some(5));
        assert_eq!(
            entry1.loop_group_key.as_deref(),
            Some(lg1.group_key.as_str())
        );

        let rec1_key = &wf
            .edges
            .iter()
            .find(|e| e.source_node_key == entry1.node_key && e.event == WorkflowNodeEvent::Failed)
            .unwrap()
            .target_node_key;
        let rec1 = wf.nodes.iter().find(|n| &n.node_key == rec1_key).unwrap();
        assert_eq!(rec1.loop_group_key.as_deref(), Some(lg1.group_key.as_str()));
        assert_eq!(rec1.config.as_ref().unwrap().prompt, "Fix test");

        let rec2_key = &wf
            .edges
            .iter()
            .find(|e| e.source_node_key == *rec1_key && e.event == WorkflowNodeEvent::Completed)
            .unwrap()
            .target_node_key;
        let rec2 = wf.nodes.iter().find(|n| &n.node_key == rec2_key).unwrap();
        assert_eq!(rec2.command, "cargo fmt");
        assert_eq!(rec2.loop_group_key.as_deref(), Some(lg1.group_key.as_str()));

        assert!(wf.edges.iter().any(|e| {
            e.source_node_key == *rec2_key
                && e.event == WorkflowNodeEvent::Completed
                && e.target_node_key == entry1.node_key
        }));

        // Recovery step's failed issue_update sidekick sits outside the loop group and reaches end.
        let rec1_issue_key = &wf
            .edges
            .iter()
            .find(|e| e.source_node_key == *rec1_key && e.event == WorkflowNodeEvent::Failed)
            .unwrap()
            .target_node_key;
        let rec1_issue = wf
            .nodes
            .iter()
            .find(|n| &n.node_key == rec1_issue_key)
            .unwrap();
        assert_eq!(rec1_issue.node_type, WorkflowNodeType::IssueUpdate);
        assert_eq!(rec1_issue.loop_group_key, None);
        assert_eq!(rec1_issue.issue_update.as_ref().unwrap().status, "Blocked");

        // Group 2 (retry_limit = 0) and Group 3 (inline failure_sub_workflow) loop back cleanly.
        assert_eq!(
            wf.nodes
                .iter()
                .find(|n| n.node_key == lg2.entry_node_key)
                .unwrap()
                .retry_limit,
            Some(0)
        );
        let lg3_rec_key = &wf
            .edges
            .iter()
            .find(|e| {
                e.source_node_key == lg3.entry_node_key && e.event == WorkflowNodeEvent::Failed
            })
            .unwrap()
            .target_node_key;
        assert_eq!(
            wf.nodes
                .iter()
                .find(|n| &n.node_key == lg3_rec_key)
                .unwrap()
                .command,
            "make clean"
        );
    }

    #[test]
    fn init_schema_migrates_pr_sub_workflows_sidekicks_and_drops_manual_sub_workflows() {
        use crate::domains::workflows::{
            WorkflowNodeEvent, WorkflowNodeType, get_workflow, validate_workflow_graph,
        };

        let conn = Connection::open_in_memory().unwrap();
        let proj_id = seed_legacy_workflow_db(&conn);

        conn.execute(
            "INSERT INTO workflows (id, project_id, name, is_default, branch_template)
             VALUES (30, ?1, 'PR + Sidekicks + Manual WF', 1, '{key}'),
                    (31, ?1, 'Inline PR Subworkflows WF', 0, '{key}')",
            params![proj_id],
        )
        .unwrap();

        // Main step 1: script with slack_notification_json + issue_update (status_condition = "").
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json, slack_notification_json)
             VALUES (30, NULL, 1, 'script', 'Build', 'pnpm build', '{\"command\":\"pnpm build\"}', '{\"channel_id\":\"C-BUILD\",\"message_template\":\"Built {key}\"}')",
            [],
        )
        .unwrap();
        let build_id = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (30, ?1, 0, 'issue_update', NULL, '', '{\"status\":\"In Progress\",\"assign_to_me\":true,\"skip_if_failed\":false,\"status_condition\":\"\"}')",
            params![build_id],
        )
        .unwrap();

        // Main step 2: create_pull_request with container rows for review, conflict, merged, action_failure, AND manual_sub_workflow.
        let pr_cfg = serde_json::json!({
            "template_path": null,
            "custom_template": "PR {summary}",
            "prompt": "Open PR",
            "agent": "claude",
            "model": "sonnet",
            "effort": "medium",
            "base_branch": "main",
            "draft": false,
            "manual_sub_workflows": [
                {
                    "id": "manual_inline",
                    "name": "Legacy Manual Inline",
                    "steps": [{ "step_type": "script", "command": "echo manual inline" }]
                }
            ]
        })
        .to_string();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (30, NULL, 2, 'create_pull_request', 'Create PR', '', ?1)",
            params![pr_cfg],
        )
        .unwrap();
        let pr_id = conn.last_insert_rowid();

        // Review container + 2 steps + slack sidekick.
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type)
             VALUES (30, ?1, 1, 'pr_review')",
            params![pr_id],
        )
        .unwrap();
        let rev_container = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, config_json)
             VALUES (30, ?1, 1, 'ai_agent', 'Address Review', '{\"agent\":\"claude\",\"permission_mode\":\"default\",\"interactive\":false,\"prompt\":\"Fix review\"}')",
            params![rev_container],
        )
        .unwrap();
        let rev_step1 = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, config_json)
             VALUES (30, ?1, 2, 'update_pr_description', 'Sync PR Desc', '{\"prompt\":\"Update\",\"agent\":\"claude\"}')",
            params![rev_container],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, config_json)
             VALUES (30, ?1, 0, 'slack_notification', '{\"channel_id\":\"C-REV\",\"message_template\":\"Reviewed\"}')",
            params![rev_step1],
        )
        .unwrap();

        // Conflict container + child step.
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type)
             VALUES (30, ?1, 2, 'pr_conflict')",
            params![pr_id],
        )
        .unwrap();
        let conf_container = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, config_json)
             VALUES (30, ?1, 1, 'ai_agent', 'Resolve Conflicts', '{\"agent\":\"claude\",\"permission_mode\":\"default\",\"interactive\":false,\"prompt\":\"Rebase\"}')",
            params![conf_container],
        )
        .unwrap();

        // Merged container + child step.
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type)
             VALUES (30, ?1, 3, 'pr_merged')",
            params![pr_id],
        )
        .unwrap();
        let merged_container = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, config_json)
             VALUES (30, ?1, 1, 'issue_update', 'Close Issue', '{\"status\":\"Done\",\"assign_to_me\":false,\"skip_if_failed\":false,\"status_condition\":\"\"}')",
            params![merged_container],
        )
        .unwrap();

        // Action failure container + child step.
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type)
             VALUES (30, ?1, 4, 'pr_action_failure')",
            params![pr_id],
        )
        .unwrap();
        let af_container = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, config_json)
             VALUES (30, ?1, 1, 'ai_agent', 'Fix CI', '{\"agent\":\"claude\",\"permission_mode\":\"default\",\"interactive\":false,\"prompt\":\"Fix CI\"}')",
            params![af_container],
        )
        .unwrap();

        // Manual sub-workflow container + child + grandchild (must all be dropped!).
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label)
             VALUES (30, ?1, 5, 'manual_sub_workflow', 'Manual Deploy')",
            params![pr_id],
        )
        .unwrap();
        let manual_container = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command)
             VALUES (30, ?1, 1, 'script', 'Manual Child', 'echo manual')",
            params![manual_container],
        )
        .unwrap();
        let manual_child = conn.last_insert_rowid();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, config_json)
             VALUES (30, ?1, 0, 'slack_notification', '{\"channel_id\":\"C-MAN\",\"message_template\":\"Manual\"}')",
            params![manual_child],
        )
        .unwrap();

        // Workflow 31: inline PR sub-workflows inside config_json.
        let inline_pr_cfg = serde_json::json!({
            "custom_template": "Body",
            "prompt": "PR",
            "agent": "claude",
            "review_sub_workflow": [
                {
                    "step_type": "ai_agent",
                    "label": "Inline Review",
                    "config": {
                        "agent": "claude",
                        "permission_mode": "default",
                        "interactive": false,
                        "prompt": "Review"
                    }
                }
            ],
            "conflict_sub_workflow": [
                { "step_type": "script", "label": "Inline Conflict", "command": "git status" }
            ],
            "merged_sub_workflow": [
                {
                    "step_type": "slack_notification",
                    "slack_notification": { "channel_id": "C-M", "message_template": "Merged" }
                }
            ],
            "action_failure_sub_workflow": {
                "watched_workflows": ["ci.yml"],
                "auto_retry": true,
                "steps": [
                    { "step_type": "script", "label": "Inline CI", "command": "cargo check" }
                ]
            }
        })
        .to_string();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, config_json)
             VALUES (31, NULL, 1, 'create_pull_request', 'Inline PR', ?1)",
            params![inline_pr_cfg],
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        // Verify all manual_sub_workflow container, child, and grandchild rows were dropped.
        let remaining_manual: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workflow_steps WHERE id IN (?1, ?2, ?3) OR step_type = 'manual_sub_workflow'",
                params![manual_container, manual_child, manual_child + 1],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(remaining_manual, 0);

        let wf30 = get_workflow(&conn, 30).unwrap().unwrap();
        validate_workflow_graph(&workflow_to_graph_input(&wf30)).unwrap();

        // Check step 1 sidekicks: slack on completed, issue_update on BOTH completed and failed.
        let build_node = wf30
            .nodes
            .iter()
            .find(|n| n.command == "pnpm build")
            .unwrap();
        let build_slack_edge = wf30
            .edges
            .iter()
            .find(|e| {
                e.source_node_key == build_node.node_key
                    && e.event == WorkflowNodeEvent::Completed
                    && wf30.nodes.iter().any(|t| {
                        t.node_key == e.target_node_key
                            && t.node_type == WorkflowNodeType::SlackNotification
                    })
            })
            .unwrap();
        let build_slack_node = wf30
            .nodes
            .iter()
            .find(|n| n.node_key == build_slack_edge.target_node_key)
            .unwrap();
        assert_eq!(
            build_slack_node
                .slack_notification
                .as_ref()
                .unwrap()
                .channel_id,
            "C-BUILD"
        );

        let build_issue_node = wf30
            .nodes
            .iter()
            .find(|n| {
                n.node_type == WorkflowNodeType::IssueUpdate
                    && n.issue_update.as_ref().unwrap().status == "In Progress"
            })
            .unwrap();
        assert!(wf30.edges.iter().any(|e| {
            e.source_node_key == build_node.node_key
                && e.event == WorkflowNodeEvent::Completed
                && e.target_node_key == build_issue_node.node_key
        }));
        assert!(wf30.edges.iter().any(|e| {
            e.source_node_key == build_node.node_key
                && e.event == WorkflowNodeEvent::Failed
                && e.target_node_key == build_issue_node.node_key
        }));

        // Check PR outgoing event edges and absence of manual nodes.
        let pr_node = wf30
            .nodes
            .iter()
            .find(|n| n.node_type == WorkflowNodeType::CreatePullRequest)
            .unwrap();
        for (event, expected_label) in [
            (WorkflowNodeEvent::CodeReviewAssigned, "Address Review"),
            (WorkflowNodeEvent::PrConflict, "Resolve Conflicts"),
            (WorkflowNodeEvent::Merged, "Close Issue"),
            (WorkflowNodeEvent::PrActionFailed, "Fix CI"),
        ] {
            let edge = wf30
                .edges
                .iter()
                .find(|e| e.source_node_key == pr_node.node_key && e.event == event)
                .unwrap_or_else(|| panic!("missing PR edge for {event:?}"));
            let target = wf30
                .nodes
                .iter()
                .find(|n| n.node_key == edge.target_node_key)
                .unwrap();
            assert_eq!(target.label.as_deref(), Some(expected_label));
        }
        assert!(
            !wf30
                .nodes
                .iter()
                .any(|n| n.command.contains("manual") || n.label.as_deref() == Some("Manual Child"))
        );

        // Workflow 31 (inline PR sub-workflows) also migrated and passes validation.
        let wf31 = get_workflow(&conn, 31).unwrap().unwrap();
        validate_workflow_graph(&workflow_to_graph_input(&wf31)).unwrap();
        let pr31 = wf31
            .nodes
            .iter()
            .find(|n| n.node_type == WorkflowNodeType::CreatePullRequest)
            .unwrap();
        for event in [
            WorkflowNodeEvent::CodeReviewAssigned,
            WorkflowNodeEvent::PrConflict,
            WorkflowNodeEvent::Merged,
            WorkflowNodeEvent::PrActionFailed,
        ] {
            assert!(
                wf31.edges
                    .iter()
                    .any(|e| { e.source_node_key == pr31.node_key && e.event == event })
            );
        }
    }

    #[test]
    fn init_schema_rolls_back_workflow_graph_migration_cleanly_on_failure() {
        let conn = Connection::open_in_memory().unwrap();
        let proj_id = seed_legacy_workflow_db(&conn);

        conn.execute(
            "INSERT INTO workflows (id, project_id, name, is_default, branch_template)
             VALUES (40, ?1, 'Valid WF', 1, '{key}'),
                    (41, ?1, 'Corrupt WF', 0, '{key}')",
            params![proj_id],
        )
        .unwrap();

        // Workflow 40 is valid and has a manual_sub_workflow row.
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command)
             VALUES (40, NULL, 1, 'script', 'OK', 'echo ok')",
            [],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command)
             VALUES (40, NULL, 2, 'manual_sub_workflow', 'Manual', '')",
            [],
        )
        .unwrap();

        // Workflow 41 has an ai_agent step with missing config_json -> conversion must fail.
        conn.execute(
            "INSERT INTO workflow_steps (workflow_id, parent_step_id, step_order, step_type, label, command, config_json)
             VALUES (41, NULL, 1, 'ai_agent', 'Broken', '', NULL)",
            [],
        )
        .unwrap();

        let err = init_schema(&conn).unwrap_err();
        assert!(
            err.to_string()
                .contains("AI agent step configuration is missing")
        );

        // Everything inside the migration transaction must roll back cleanly:
        let node_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM workflow_nodes", [], |r| r.get(0))
            .unwrap();
        let edge_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM workflow_edges", [], |r| r.get(0))
            .unwrap();
        let group_count: i64 = conn
            .query_row("SELECT COUNT(*) FROM workflow_loop_groups", [], |r| {
                r.get(0)
            })
            .unwrap();
        let manual_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM workflow_steps WHERE step_type = 'manual_sub_workflow'",
                [],
                |r| r.get(0),
            )
            .unwrap();

        assert_eq!(node_count, 0);
        assert_eq!(edge_count, 0);
        assert_eq!(group_count, 0);
        assert_eq!(manual_count, 1);
    }

    #[test]
    fn init_schema_migrates_workflow_edges_check_constraint_idempotently() {
        use crate::domains::workflows::{
            CreatePullRequestStepConfig, WorkflowEdgeInput, WorkflowGraphInput, WorkflowNodeEvent,
            WorkflowNodeInput, create_workflow, get_workflow,
        };

        let conn = Connection::open_in_memory().unwrap();
        let proj_id = seed_legacy_workflow_db(&conn);
        conn.execute_batch(
            "CREATE TABLE workflow_loop_groups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workflow_id INTEGER NOT NULL,
                group_key TEXT NOT NULL,
                label TEXT,
                iteration_limit INTEGER NOT NULL CHECK(iteration_limit >= 0),
                entry_node_key TEXT NOT NULL,
                UNIQUE(workflow_id, group_key),
                FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
            );
            CREATE TABLE workflow_nodes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workflow_id INTEGER NOT NULL,
                node_key TEXT NOT NULL,
                node_type TEXT NOT NULL,
                label TEXT,
                command TEXT NOT NULL DEFAULT '',
                config_json TEXT,
                slack_notification_json TEXT,
                issue_update_json TEXT,
                loop_group_key TEXT,
                UNIQUE(workflow_id, node_key),
                FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
                FOREIGN KEY (workflow_id, loop_group_key) REFERENCES workflow_loop_groups(workflow_id, group_key) ON DELETE SET NULL
            );
            CREATE TABLE workflow_edges (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workflow_id INTEGER NOT NULL,
                source_node_key TEXT NOT NULL,
                event TEXT NOT NULL CHECK(event IN (
                    'completed',
                    'failed',
                    'code_modified',
                    'not_modified',
                    'code_review_assigned',
                    'merged',
                    'pr_conflict',
                    'pr_action_failed'
                )),
                target_node_key TEXT NOT NULL,
                edge_order INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
                FOREIGN KEY (workflow_id, source_node_key) REFERENCES workflow_nodes(workflow_id, node_key) ON DELETE CASCADE,
                FOREIGN KEY (workflow_id, target_node_key) REFERENCES workflow_nodes(workflow_id, node_key) ON DELETE CASCADE
            );
            INSERT INTO workflows (id, project_id, name, is_default, branch_template)
            VALUES (50, 1, 'Existing Graph WF', 1, '{key}');
            INSERT INTO workflow_nodes (workflow_id, node_key, node_type, label, command)
            VALUES (50, 'start', 'start', NULL, ''),
                   (50, 'pr', 'create_pull_request', 'Open PR', ''),
                   (50, 'end', 'end', NULL, '');
            INSERT INTO workflow_edges (workflow_id, source_node_key, event, target_node_key, edge_order)
            VALUES (50, 'start', 'completed', 'pr', 0),
                   (50, 'pr', 'completed', 'end', 1);",
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        // Existing workflow and its edges remain intact.
        let existing_wf = get_workflow(&conn, 50).unwrap().unwrap();
        assert_eq!(existing_wf.edges.len(), 2);
        assert_eq!(existing_wf.edges[0].event, WorkflowNodeEvent::Completed);
        assert_eq!(existing_wf.edges[1].event, WorkflowNodeEvent::Completed);

        // New workflows can persist `pr_ready_for_review` edges.
        let pr_node = WorkflowNodeInput {
            node_key: "open_pr".to_string(),
            node_type: "create_pull_request".to_string(),
            create_pr_config: Some(CreatePullRequestStepConfig {
                custom_template: "PR body".to_string(),
                agent: "claude".to_string(),
                draft: true,
                ..Default::default()
            }),
            ..WorkflowNodeInput::default()
        };
        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                pr_node,
                WorkflowNodeInput::script("on_ready", Some("Ready"), "echo ready"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "open_pr"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::PrReadyForReview, "on_ready"),
                WorkflowEdgeInput::new("on_ready", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };
        let created =
            create_workflow(&conn, proj_id, "Ready WF", false, "{key}", None, &graph).unwrap();
        assert!(created.edges.iter().any(|e| {
            e.source_node_key == "open_pr"
                && e.event == WorkflowNodeEvent::PrReadyForReview
                && e.target_node_key == "on_ready"
        }));
    }

    #[test]
    fn init_schema_drops_llm_usage_logs_and_migrates_ai_title_and_local_agent_idempotently() {
        let conn = Connection::open_in_memory().unwrap();
        let proj_id = seed_legacy_workflow_db(&conn);

        conn.execute_batch(
            "CREATE TABLE llm_usage_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                model_id TEXT NOT NULL,
                task_type TEXT NOT NULL
            );
            INSERT INTO llm_usage_logs (model_id, task_type) VALUES ('qwen', 'branch_title');
            CREATE TABLE workflow_loop_groups (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workflow_id INTEGER NOT NULL,
                group_key TEXT NOT NULL,
                label TEXT,
                iteration_limit INTEGER NOT NULL CHECK(iteration_limit >= 0),
                entry_node_key TEXT NOT NULL,
                UNIQUE(workflow_id, group_key),
                FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE
            );
            CREATE TABLE workflow_nodes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                workflow_id INTEGER NOT NULL,
                node_key TEXT NOT NULL,
                node_type TEXT NOT NULL,
                label TEXT,
                command TEXT NOT NULL DEFAULT '',
                config_json TEXT,
                slack_notification_json TEXT,
                issue_update_json TEXT,
                loop_group_key TEXT,
                UNIQUE(workflow_id, node_key),
                FOREIGN KEY (workflow_id) REFERENCES workflows(id) ON DELETE CASCADE,
                FOREIGN KEY (workflow_id, loop_group_key) REFERENCES workflow_loop_groups(workflow_id, group_key) ON DELETE SET NULL
            );",
        )
        .unwrap();

        conn.execute(
            "INSERT INTO workflows (id, project_id, name, is_default, branch_template)
             VALUES (60, ?1, 'AI Title WF', 1, 'feat/{key}-{ai-title}-{ai-title}'),
                    (61, ?1, 'Static WF', 0, 'fix/{key}-{title}')",
            params![proj_id],
        )
        .unwrap();

        conn.execute_batch(
            "INSERT INTO workflow_nodes (workflow_id, node_key, node_type, label, command, config_json)
             VALUES
               (60, 'start', 'start', NULL, '', NULL),
               (60, 'cp_local', 'commit_push', 'Commit', '', '{\"message_template\":\"{ai_summary}\",\"agent\":\"local\",\"model\":\"qwen3-4b-instruct-2507\",\"effort\":\"high\"}'),
               (60, 'pr_local', 'create_pull_request', 'Open PR', '', '{\"custom_template\":\"Body\",\"prompt\":\"\",\"agent\":\"local\",\"model\":\"qwen3\",\"effort\":\"low\",\"draft\":false}'),
               (60, 'upd_local', 'update_pr_description', 'Update PR', '', '{\"prompt\":\"\",\"agent\":\"local\",\"model\":\"qwen3\",\"effort\":\"medium\"}'),
               (60, 'pr_claude', 'create_pull_request', 'Claude PR', '', '{\"custom_template\":\"Body\",\"prompt\":\"\",\"agent\":\"claude\",\"model\":\"sonnet\",\"effort\":\"high\",\"draft\":false}'),
               (60, 'end', 'end', NULL, '', NULL),
               (61, 'start', 'start', NULL, '', NULL),
               (61, 'end', 'end', NULL, '', NULL);",
        )
        .unwrap();

        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        let llm_table_exists: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'llm_usage_logs'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(llm_table_exists, 0);

        let migrated_tpl: String = conn
            .query_row(
                "SELECT branch_template FROM workflows WHERE id = 60",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(migrated_tpl, "feat/{key}-{title}-{title}");

        let untouched_tpl: String = conn
            .query_row(
                "SELECT branch_template FROM workflows WHERE id = 61",
                [],
                |r| r.get(0),
            )
            .unwrap();
        assert_eq!(untouched_tpl, "fix/{key}-{title}");

        for node_key in ["cp_local", "pr_local", "upd_local"] {
            let cfg_raw: String = conn
                .query_row(
                    "SELECT config_json FROM workflow_nodes WHERE workflow_id = 60 AND node_key = ?1",
                    params![node_key],
                    |r| r.get(0),
                )
                .unwrap();
            let val: serde_json::Value = serde_json::from_str(&cfg_raw).unwrap();
            assert_eq!(val.get("agent").and_then(|v| v.as_str()), Some(""));
            assert!(val.get("model").is_some_and(serde_json::Value::is_null));
            assert!(val.get("effort").is_some_and(serde_json::Value::is_null));
        }

        let claude_cfg_raw: String = conn
            .query_row(
                "SELECT config_json FROM workflow_nodes WHERE workflow_id = 60 AND node_key = 'pr_claude'",
                [],
                |r| r.get(0),
            )
            .unwrap();
        let claude_val: serde_json::Value = serde_json::from_str(&claude_cfg_raw).unwrap();
        assert_eq!(
            claude_val.get("agent").and_then(|v| v.as_str()),
            Some("claude")
        );
        assert_eq!(
            claude_val.get("model").and_then(|v| v.as_str()),
            Some("sonnet")
        );
        assert_eq!(
            claude_val.get("effort").and_then(|v| v.as_str()),
            Some("high")
        );
    }
}
