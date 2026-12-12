use crate::exit_envelope::{AgentExitEnvelope, parse_latest_exit_envelope};
use crate::workflow_spec::{STEP_TYPE_AI_AGENT, infer_step_type_from_config};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TaskStep {
    pub id: i64,
    pub task_id: i64,
    pub step_key: String,
    pub step_type: String,
    pub title: String,
    pub status: String,
    pub subtitle: Option<String>,
    pub logs: String,
    pub config_json: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub exit_envelope: Option<AgentExitEnvelope>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub created_at: String,
}

fn map_task_step_row(row: &rusqlite::Row<'_>) -> Result<TaskStep, rusqlite::Error> {
    let config_json: Option<String> = row.get(7)?;
    let stored_step_type: Option<String> = row.get(11)?;
    let step_type = match stored_step_type {
        Some(st) if !st.trim().is_empty() && (st != "script" || config_json.is_none()) => st,
        _ => infer_step_type_from_config(config_json.as_deref()),
    };
    let logs: String = row.get(6)?;
    let exit_envelope = if step_type == STEP_TYPE_AI_AGENT {
        parse_latest_exit_envelope(&logs)
    } else {
        None
    };

    Ok(TaskStep {
        id: row.get(0)?,
        task_id: row.get(1)?,
        step_key: row.get(2)?,
        step_type,
        title: row.get(3)?,
        status: row.get(4)?,
        subtitle: row.get(5)?,
        logs,
        config_json,
        exit_envelope,
        started_at: row.get(8)?,
        completed_at: row.get(9)?,
        created_at: row.get(10)?,
    })
}

/// Returns all execution steps for a task ordered by creation.
pub fn list_task_steps(conn: &Connection, task_id: i64) -> Result<Vec<TaskStep>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, task_id, step_key, title, status, subtitle, logs, config_json, started_at, completed_at, created_at, step_type
         FROM task_steps
         WHERE task_id = ?1
         ORDER BY id ASC",
    )?;
    let rows = stmt.query_map(params![task_id], map_task_step_row)?;
    rows.collect()
}

/// Fetches a single execution step for a task by its step key.
pub fn get_task_step(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
) -> Result<Option<TaskStep>, rusqlite::Error> {
    conn.query_row(
        "SELECT id, task_id, step_key, title, status, subtitle, logs, config_json, started_at, completed_at, created_at, step_type
         FROM task_steps
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key],
        map_task_step_row,
    )
    .optional()
}

/// Inserts or updates a task execution step and returns the stored row.
#[allow(clippy::too_many_arguments)]
pub fn upsert_task_step(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    title: &str,
    status: &str,
    subtitle: Option<&str>,
    logs: &str,
    started_at_now: bool,
    completed_at_now: bool,
) -> Result<TaskStep, String> {
    upsert_task_step_with_config(
        conn,
        task_id,
        step_key,
        "script",
        title,
        status,
        subtitle,
        logs,
        None,
        started_at_now,
        completed_at_now,
    )
}

/// Inserts or updates a task execution step with an optional serialized config and returns the stored row.
#[allow(clippy::too_many_arguments)]
pub fn upsert_task_step_with_config(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    step_type: &str,
    title: &str,
    status: &str,
    subtitle: Option<&str>,
    logs: &str,
    config_json: Option<&str>,
    started_at_now: bool,
    completed_at_now: bool,
) -> Result<TaskStep, String> {
    let normalized_step_type = if step_type.trim().is_empty() {
        "script"
    } else {
        step_type.trim()
    };
    conn.execute(
        "INSERT INTO task_steps (task_id, step_key, step_type, title, status, subtitle, logs, config_json, started_at, completed_at)
         VALUES (
             ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
             CASE WHEN ?9 THEN strftime('%Y-%m-%dT%H:%M:%SZ', 'now') ELSE NULL END,
             CASE WHEN ?10 THEN strftime('%Y-%m-%dT%H:%M:%SZ', 'now') ELSE NULL END
         )
         ON CONFLICT(task_id, step_key) DO UPDATE SET
             step_type = excluded.step_type,
             title = excluded.title,
             status = excluded.status,
             subtitle = excluded.subtitle,
             logs = excluded.logs,
             config_json = COALESCE(excluded.config_json, task_steps.config_json),
             started_at = CASE WHEN ?9 THEN strftime('%Y-%m-%dT%H:%M:%SZ', 'now') ELSE task_steps.started_at END,
             completed_at = CASE WHEN ?10 THEN strftime('%Y-%m-%dT%H:%M:%SZ', 'now') ELSE NULL END",
        params![
            task_id,
            step_key,
            normalized_step_type,
            title,
            status,
            subtitle,
            logs,
            config_json,
            started_at_now,
            completed_at_now
        ],
    )
    .map_err(|e| e.to_string())?;

    get_task_step(conn, task_id, step_key)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Failed to load step {step_key} for task {task_id}"))
}

/// Appends a log chunk to an existing task execution step.
pub fn append_task_step_log(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    chunk: &str,
) -> Result<(), String> {
    conn.execute(
        "UPDATE task_steps
         SET logs = logs || ?3
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key, chunk],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

/// Appends multiple `(task_id, step_key, chunk)` log entries in a single transaction.
pub fn append_task_step_logs_batch(
    conn: &Connection,
    entries: &[(i64, String, String)],
) -> Result<(), String> {
    if entries.is_empty() {
        return Ok(());
    }
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    {
        let mut stmt = tx
            .prepare_cached(
                "UPDATE task_steps
                 SET logs = logs || ?3
                 WHERE task_id = ?1 AND step_key = ?2",
            )
            .map_err(|e| e.to_string())?;
        for (task_id, step_key, chunk) in entries {
            if chunk.is_empty() {
                continue;
            }
            stmt.execute(params![task_id, step_key, chunk])
                .map_err(|e| e.to_string())?;
        }
    }
    tx.commit().map_err(|e| e.to_string())
}

/// Marks a task execution step as finished (completed/failed/skipped) and sets completed_at.
pub fn finish_task_step(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    status: &str,
    subtitle: Option<&str>,
) -> Result<TaskStep, String> {
    conn.execute(
        "UPDATE task_steps
         SET status = ?3,
             subtitle = COALESCE(?4, subtitle),
             completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key, status, subtitle],
    )
    .map_err(|e| e.to_string())?;

    get_task_step(conn, task_id, step_key)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Failed to load step {step_key} for task {task_id}"))
}

/// Atomically inserts an auto-generated PR review step if `(task_id, step_key)` does not exist yet.
/// Returns `Ok(Some(step))` when newly inserted, or `Ok(None)` when that review was already processed.
#[allow(clippy::too_many_arguments)]
pub fn try_insert_pr_review_step(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    title: &str,
    subtitle: Option<&str>,
    logs: &str,
    config_json: &str,
    submitted_at: Option<&str>,
) -> Result<Option<TaskStep>, String> {
    let ts = submitted_at.map(str::trim).filter(|s| !s.is_empty());
    let rows_affected = conn
        .execute(
            "INSERT OR IGNORE INTO task_steps (
                 task_id, step_key, step_type, title, status, subtitle, logs, config_json, started_at, completed_at
             )
             VALUES (
                 ?1, ?2, ?3, ?4, 'completed', ?5, ?6, ?7,
                 COALESCE(?8, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                 COALESCE(?8, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
             )",
            params![
                task_id,
                step_key,
                crate::workflow_spec::STEP_TYPE_PR_REVIEW,
                title,
                subtitle,
                logs,
                config_json,
                ts,
            ],
        )
        .map_err(|e| e.to_string())?;

    if rows_affected == 0 {
        return Ok(None);
    }

    get_task_step(conn, task_id, step_key).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{NewTask, add_project, create_task, init_schema};

    #[test]
    fn map_task_step_row_recovers_legacy_step_type_from_config() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-10",
                issue_summary: "Legacy step row",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "sf-10",
                worktree_path: "/tmp/wt",
                additional_context: None,
            },
        )
        .unwrap();

        upsert_task_step_with_config(
            &conn,
            task.id,
            "s1",
            "script",
            "Run build",
            "pending",
            None,
            "",
            Some(r#"{"package_manager":"pnpm","script":"build"}"#),
            false,
            false,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "s2",
            "custom_explicit",
            "Explicit",
            "pending",
            None,
            "",
            Some(r#"{"package_manager":"pnpm","script":"build"}"#),
            false,
            false,
        )
        .unwrap();

        let steps = list_task_steps(&conn, task.id).unwrap();
        assert_eq!(steps[0].step_type, "js_script");
        assert_eq!(steps[1].step_type, "custom_explicit");
    }

    #[test]
    fn task_steps_upsert_log_append_and_finish_lifecycle() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("org/repo"),
                issue_key: "#12",
                issue_summary: "Lifecycle",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-12",
                worktree_path: "/tmp/wt",
                additional_context: None,
            },
        )
        .unwrap();

        let created = upsert_task_step_with_config(
            &conn,
            task.id,
            "step_0",
            "   ",
            "Run checks",
            "in_progress",
            Some("initial sub"),
            "line1\n",
            Some(r#"{"k":1}"#),
            true,
            false,
        )
        .unwrap();
        assert_eq!(created.step_type, "script");
        assert!(created.started_at.is_some());
        assert!(created.completed_at.is_none());

        let updated = upsert_task_step_with_config(
            &conn,
            task.id,
            "step_0",
            "ai_agent",
            "Run checks v2",
            "in_progress",
            Some("initial sub"),
            "line1\n",
            None,
            false,
            false,
        )
        .unwrap();
        assert_eq!(updated.config_json.as_deref(), Some(r#"{"k":1}"#));
        assert_eq!(updated.started_at, created.started_at);

        append_task_step_log(&conn, task.id, "step_0", "line2\n").unwrap();
        append_task_step_log(&conn, task.id, "step_0", "line3\n").unwrap();

        let finished = finish_task_step(&conn, task.id, "step_0", "completed", None).unwrap();
        assert_eq!(finished.status, "completed");
        assert_eq!(finished.subtitle.as_deref(), Some("initial sub"));
        assert_eq!(finished.logs, "line1\nline2\nline3\n");
        assert!(finished.completed_at.is_some());

        let loaded = get_task_step(&conn, task.id, "step_0").unwrap().unwrap();
        assert_eq!(loaded, finished);
    }

    #[test]
    fn append_task_step_logs_batch_handles_empty_and_multi_step_entries() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("org/repo"),
                issue_key: "#13",
                issue_summary: "Batch logs",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-13",
                worktree_path: "/tmp/wt",
                additional_context: None,
            },
        )
        .unwrap();

        upsert_task_step(
            &conn, task.id, "s1", "Step 1", "running", None, "", false, false,
        )
        .unwrap();
        upsert_task_step(
            &conn, task.id, "s2", "Step 2", "running", None, "", false, false,
        )
        .unwrap();

        // Empty slice is a no-op.
        append_task_step_logs_batch(&conn, &[]).unwrap();

        append_task_step_logs_batch(
            &conn,
            &[
                (task.id, "s1".to_string(), "a".to_string()),
                (task.id, "s1".to_string(), String::new()),
                (task.id, "s2".to_string(), "x".to_string()),
                (task.id, "s1".to_string(), "b".to_string()),
            ],
        )
        .unwrap();

        assert_eq!(
            get_task_step(&conn, task.id, "s1").unwrap().unwrap().logs,
            "ab"
        );
        assert_eq!(
            get_task_step(&conn, task.id, "s2").unwrap().unwrap().logs,
            "x"
        );
    }
}
