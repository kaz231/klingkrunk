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

        CREATE TABLE IF NOT EXISTS llm_usage_logs (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            model_id TEXT NOT NULL,
            task_type TEXT NOT NULL,
            cold_load INTEGER NOT NULL DEFAULT 0,
            model_load_ms INTEGER NOT NULL DEFAULT 0,
            inference_ms INTEGER NOT NULL DEFAULT 0,
            total_ms INTEGER NOT NULL DEFAULT 0,
            prompt_chars INTEGER NOT NULL DEFAULT 0,
            prompt_tokens INTEGER,
            completion_tokens INTEGER,
            output_text TEXT,
            error TEXT,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
        );

        CREATE TABLE IF NOT EXISTS pr_status_cache (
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
    migrate_tasks_issue_columns(conn)?;
    migrate_workflow_steps_tree(conn)?;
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
    let cfg_json: Option<String> = match step_type {
        "ai_agent" => sub
            .get("config")
            .filter(|v| !v.is_null())
            .map(|v| v.to_string()),
        "github_mcp" => sub
            .get("github_config")
            .filter(|v| !v.is_null())
            .map(|v| v.to_string()),
        "commit_push" => sub
            .get("commit_push_config")
            .filter(|v| !v.is_null())
            .map(|v| v.to_string()),
        "js_script" => sub
            .get("js_script_config")
            .filter(|v| !v.is_null())
            .map(|v| v.to_string()),
        "js_install" => sub
            .get("js_install_config")
            .filter(|v| !v.is_null())
            .map(|v| v.to_string()),
        _ => Some(serde_json::json!({ "command": command }).to_string()),
    };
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
        assert!(task.additional_context.is_none());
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
}
