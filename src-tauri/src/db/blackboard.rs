use rusqlite::{Connection, OptionalExtension, params};

/// Reads the persisted serialized blackboard JSON for a task, if present.
pub fn get_task_blackboard(
    conn: &Connection,
    task_id: i64,
) -> Result<Option<String>, rusqlite::Error> {
    conn.query_row(
        "SELECT blackboard_json FROM task_blackboards WHERE task_id = ?1",
        params![task_id],
        |row| row.get(0),
    )
    .optional()
}

/// Inserts or updates the serialized blackboard JSON for a task.
pub fn upsert_task_blackboard(
    conn: &Connection,
    task_id: i64,
    blackboard_json: &str,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT INTO task_blackboards (task_id, blackboard_json, updated_at, created_at)
         VALUES (?1, ?2, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
         ON CONFLICT(task_id) DO UPDATE SET
             blackboard_json = excluded.blackboard_json,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')",
        params![task_id, blackboard_json],
    )?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{NewTask, add_project, create_task, delete_task, init_schema};
    use std::fs;

    fn seed_task(conn: &Connection, dir: &std::path::Path) -> i64 {
        let proj_dir = dir.join("proj");
        fs::create_dir_all(&proj_dir).unwrap();
        let proj = add_project(conn, proj_dir.to_str().unwrap()).unwrap();
        let task = create_task(
            conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: Some("owner/repo"),
                issue_key: "SF-42",
                issue_summary: "Fix login timeout",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "Detailed issue description",
                issue_url: Some("https://acme.atlassian.net/browse/SF-42"),
                worktree_name: "feat/SF-42",
                worktree_path: proj_dir.to_str().unwrap(),
                additional_context: None,
            },
        )
        .unwrap();
        task.id
    }

    #[test]
    fn blackboard_persists_updates_reloads_and_cascades_on_task_delete() {
        let dir = crate::test_support::tempdir().unwrap();
        let db_path = dir.path().join("blackboard.db");

        let task_id = {
            let conn = Connection::open(&db_path).unwrap();
            init_schema(&conn).unwrap();
            let task_id = seed_task(&conn, dir.path());

            assert!(get_task_blackboard(&conn, task_id).unwrap().is_none());

            let initial = r#"{"workflow":{"project":"proj","repository":"owner/repo","branch":"feat/SF-42","pr_url":""},"task":{"key":"SF-42","title":"Fix login timeout","description":"Detailed issue description","url":"https://acme.atlassian.net/browse/SF-42","additional_context":""},"steps":{}}"#;
            upsert_task_blackboard(&conn, task_id, initial).unwrap();
            assert_eq!(
                get_task_blackboard(&conn, task_id).unwrap().as_deref(),
                Some(initial)
            );

            let updated = r#"{"workflow":{"project":"proj","repository":"owner/repo","branch":"feat/SF-42","pr_url":"https://github.com/owner/repo/pull/7"},"task":{"key":"SF-42","title":"Fix login timeout","description":"Detailed issue description","url":"https://acme.atlassian.net/browse/SF-42","additional_context":""},"steps":{"build_1":{"name":"Build","output":"ok"}}}"#;
            upsert_task_blackboard(&conn, task_id, updated).unwrap();
            task_id
        };

        // Reopen file-backed DB to verify persistence across restarts.
        let reopened = Connection::open(&db_path).unwrap();
        init_schema(&reopened).unwrap();
        let reloaded = get_task_blackboard(&reopened, task_id).unwrap().unwrap();
        assert!(reloaded.contains("\"build_1\""));
        assert!(reloaded.contains("https://github.com/owner/repo/pull/7"));

        // Foreign key enforcement rejects orphan blackboards.
        assert!(upsert_task_blackboard(&reopened, 999_999, "{}").is_err());

        // Deleting parent task via `delete_task` removes the persisted blackboard.
        delete_task(&reopened, task_id).unwrap();
        assert!(get_task_blackboard(&reopened, task_id).unwrap().is_none());
    }

    #[test]
    fn init_schema_migrates_existing_db_without_task_blackboards_preserving_tasks() {
        let dir = crate::test_support::tempdir().unwrap();
        let db_path = dir.path().join("legacy-no-blackboard.db");
        let conn = Connection::open(&db_path).unwrap();
        init_schema(&conn).unwrap();
        let task_id = seed_task(&conn, dir.path());

        // Simulate an existing pre-migration database without `task_blackboards`.
        conn.execute_batch("DROP TABLE task_blackboards;").unwrap();

        // Re-running init_schema migrates idempotently without losing existing tasks.
        init_schema(&conn).unwrap();
        init_schema(&conn).unwrap();

        assert!(crate::db::get_task(&conn, task_id).unwrap().is_some());
        assert!(get_task_blackboard(&conn, task_id).unwrap().is_none());
        upsert_task_blackboard(&conn, task_id, r#"{"workflow":{},"task":{},"steps":{}}"#).unwrap();
        assert!(get_task_blackboard(&conn, task_id).unwrap().is_some());

        // Direct SQL delete of parent task cascade-deletes the blackboard.
        conn.execute("DELETE FROM tasks WHERE id = ?1", params![task_id])
            .unwrap();
        assert!(get_task_blackboard(&conn, task_id).unwrap().is_none());
    }
}
