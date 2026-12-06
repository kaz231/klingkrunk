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
            agent_id TEXT NOT NULL DEFAULT 'claude',
            agent_model TEXT,
            agent_effort TEXT,
            updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
            FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
        );",
    )?;
    migrate_tasks_issue_columns(conn)?;
    conn.execute_batch(
        "CREATE INDEX IF NOT EXISTS idx_tasks_project_id ON tasks(project_id);
         CREATE INDEX IF NOT EXISTS idx_tasks_archived_pr_url ON tasks(archived_at, pr_url);
         CREATE INDEX IF NOT EXISTS idx_task_steps_task_id_status ON task_steps(task_id, status);
         CREATE INDEX IF NOT EXISTS idx_workflows_project_id ON workflows(project_id);
         CREATE INDEX IF NOT EXISTS idx_workflow_steps_workflow_id_order ON workflow_steps(workflow_id, step_order);
         CREATE INDEX IF NOT EXISTS idx_connectors_provider ON connectors(provider);
         CREATE INDEX IF NOT EXISTS idx_issue_specs_project_id ON issue_specs(project_id);",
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
    use crate::db::{
        NewTask, PrStatusRecord, add_project, create_task, create_workflow, get_pr_status,
        get_project, get_task, list_task_steps, list_task_telemetry, upsert_pr_status_cache,
        upsert_step_session, upsert_task_step,
    };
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
        assert!(create_workflow(&mem, 9999, "Orphan WF", false, "{key}", None, &[]).is_err());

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

        mem.execute("DELETE FROM tasks WHERE id = ?1", params![task.id])
            .unwrap();
        assert!(list_task_steps(&mem, task.id).unwrap().is_empty());
        assert!(list_task_telemetry(&mem, task.id).unwrap().is_empty());
        assert!(get_pr_status(&mem, task.id).unwrap().is_none());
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
}
