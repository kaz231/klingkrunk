use rusqlite::{Connection, OptionalExtension, params};
use std::collections::BTreeMap;

const MAX_BLACKBOARD_EXAMPLES_PER_KEY: usize = 3;
const MAX_BLACKBOARD_ROWS_TO_SCAN: i64 = 100;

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

fn collect_blackboard_leaf_examples(
    prefix: &str,
    value: &serde_json::Value,
    examples: &mut BTreeMap<String, Vec<String>>,
) {
    match value {
        serde_json::Value::Object(map) => {
            for (k, v) in map {
                let next_prefix = if prefix.is_empty() {
                    k.clone()
                } else {
                    format!("{prefix}.{k}")
                };
                collect_blackboard_leaf_examples(&next_prefix, v, examples);
            }
        }
        serde_json::Value::String(s) => {
            if prefix.is_empty() || s.trim().is_empty() {
                return;
            }
            let entry = examples.entry(prefix.to_string()).or_default();
            if entry.len() < MAX_BLACKBOARD_EXAMPLES_PER_KEY
                && !entry.iter().any(|existing| existing == s)
            {
                entry.push(s.clone());
            }
        }
        _ => {}
    }
}

/// Returns up to 3 recent distinct non-empty example values per dot-separated
/// blackboard key across tasks belonging to `project_id`, ordered most recent first.
pub fn list_project_blackboard_examples(
    conn: &Connection,
    project_id: i64,
) -> Result<BTreeMap<String, Vec<String>>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT tb.blackboard_json
         FROM task_blackboards tb
         JOIN tasks t ON t.id = tb.task_id
         WHERE t.project_id = ?1
         ORDER BY tb.updated_at DESC, tb.task_id DESC
         LIMIT ?2",
    )?;
    let rows = stmt.query_map(params![project_id, MAX_BLACKBOARD_ROWS_TO_SCAN], |row| {
        row.get::<_, String>(0)
    })?;

    let mut examples: BTreeMap<String, Vec<String>> = BTreeMap::new();
    for row in rows {
        let raw_json = row?;
        if let Ok(parsed) = serde_json::from_str::<serde_json::Value>(&raw_json) {
            collect_blackboard_leaf_examples("", &parsed, &mut examples);
        }
    }
    Ok(examples)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::projects::add_project;
    use crate::domains::tasks::{NewTask, create_task, delete_task};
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
                base_branch: None,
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

        assert!(
            crate::domains::tasks::get_task(&conn, task_id)
                .unwrap()
                .is_some()
        );
        assert!(get_task_blackboard(&conn, task_id).unwrap().is_none());
        upsert_task_blackboard(&conn, task_id, r#"{"workflow":{},"task":{},"steps":{}}"#).unwrap();
        assert!(get_task_blackboard(&conn, task_id).unwrap().is_some());

        // Direct SQL delete of parent task cascade-deletes the blackboard.
        conn.execute("DELETE FROM tasks WHERE id = ?1", params![task_id])
            .unwrap();
        assert!(get_task_blackboard(&conn, task_id).unwrap().is_none());
    }

    fn seed_task_for_project(
        conn: &Connection,
        project_id: i64,
        worktree_path: &str,
        issue_key: &str,
    ) -> i64 {
        create_task(
            conn,
            &NewTask {
                project_id,
                issue_provider: "jira",
                issue_repo: Some("owner/repo"),
                issue_key,
                issue_summary: "Summary",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "Desc",
                issue_url: None,
                worktree_name: &format!("feat/{issue_key}"),
                worktree_path,
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
        .id
    }

    #[test]
    fn list_project_blackboard_examples_returns_up_to_three_recent_distinct_values_per_project() {
        let dir = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let proj_a_dir = dir.path().join("proj-a");
        let proj_b_dir = dir.path().join("proj-b");
        fs::create_dir_all(&proj_a_dir).unwrap();
        fs::create_dir_all(&proj_b_dir).unwrap();
        let proj_a = add_project(&conn, proj_a_dir.to_str().unwrap()).unwrap();
        let proj_b = add_project(&conn, proj_b_dir.to_str().unwrap()).unwrap();

        assert!(
            list_project_blackboard_examples(&conn, proj_a.id)
                .unwrap()
                .is_empty()
        );

        let t1 = seed_task_for_project(&conn, proj_a.id, proj_a_dir.to_str().unwrap(), "SF-1");
        let t2 = seed_task_for_project(&conn, proj_a.id, proj_a_dir.to_str().unwrap(), "SF-2");
        let t3 = seed_task_for_project(&conn, proj_a.id, proj_a_dir.to_str().unwrap(), "SF-3");
        let t4 = seed_task_for_project(&conn, proj_a.id, proj_a_dir.to_str().unwrap(), "SF-4");
        let t_other =
            seed_task_for_project(&conn, proj_b.id, proj_b_dir.to_str().unwrap(), "OTHER-1");

        upsert_task_blackboard(
            &conn,
            t1,
            r#"{"workflow":{"project":"proj-a","pr_url":"https://github.com/o/r/pull/1"},"task":{"key":"SF-1","additional_context":""},"steps":{"build_1":{"name":"Build","output":"out-1"}}}"#,
        )
        .unwrap();
        upsert_task_blackboard(
            &conn,
            t2,
            r#"{"workflow":{"project":"proj-a","pr_url":"https://github.com/o/r/pull/2"},"task":{"key":"SF-2","additional_context":"   "},"steps":{"build_1":{"name":"Build","output":"out-2"}}}"#,
        )
        .unwrap();
        upsert_task_blackboard(
            &conn,
            t3,
            r#"{"workflow":{"project":"proj-a","pr_url":""},"task":{"key":"SF-3","additional_context":""},"steps":{"build_1":{"name":"Build","output":"out-2"}}}"#,
        )
        .unwrap();
        upsert_task_blackboard(
            &conn,
            t4,
            r#"{"workflow":{"project":"proj-a","pr_url":"https://github.com/o/r/pull/4"},"task":{"key":"SF-4","additional_context":""},"steps":{"build_1":{"name":"Build","output":"out-4"}}}"#,
        )
        .unwrap();
        upsert_task_blackboard(
            &conn,
            t_other,
            r#"{"workflow":{"project":"proj-b","pr_url":"https://github.com/o/r/pull/99"},"task":{"key":"OTHER-1"},"steps":{"build_1":{"name":"Build","output":"other-out"}}}"#,
        )
        .unwrap();

        // Explicit timestamps ensure deterministic recency ordering: t4 > t3 > t2 > t1.
        conn.execute(
            "UPDATE task_blackboards SET updated_at = '2026-01-01T00:00:01Z' WHERE task_id = ?1",
            params![t1],
        )
        .unwrap();
        conn.execute(
            "UPDATE task_blackboards SET updated_at = '2026-01-01T00:00:02Z' WHERE task_id = ?1",
            params![t2],
        )
        .unwrap();
        conn.execute(
            "UPDATE task_blackboards SET updated_at = '2026-01-01T00:00:03Z' WHERE task_id = ?1",
            params![t3],
        )
        .unwrap();
        conn.execute(
            "UPDATE task_blackboards SET updated_at = '2026-01-01T00:00:04Z' WHERE task_id = ?1",
            params![t4],
        )
        .unwrap();

        let examples = list_project_blackboard_examples(&conn, proj_a.id).unwrap();

        // Capped at 3 most recent values; oldest (SF-1) is excluded.
        assert_eq!(
            examples.get("task.key").map(Vec::as_slice),
            Some(["SF-4", "SF-3", "SF-2"].map(str::to_string).as_slice())
        );
        // Empty `pr_url` on t3 is skipped so t1's older PR URL fills the 3rd slot.
        assert_eq!(
            examples.get("workflow.pr_url").map(Vec::as_slice),
            Some(
                [
                    "https://github.com/o/r/pull/4",
                    "https://github.com/o/r/pull/2",
                    "https://github.com/o/r/pull/1",
                ]
                .map(str::to_string)
                .as_slice()
            )
        );
        // Duplicate values across runs (t3 == t2 == "out-2", project == "proj-a") are deduplicated.
        assert_eq!(
            examples.get("steps.build_1.output").map(Vec::as_slice),
            Some(["out-4", "out-2", "out-1"].map(str::to_string).as_slice())
        );
        assert_eq!(
            examples.get("workflow.project").map(Vec::as_slice),
            Some(["proj-a"].map(str::to_string).as_slice())
        );
        // Keys with only empty/whitespace values have no entry.
        assert!(!examples.contains_key("task.additional_context"));
        // Project B examples do not bleed into Project A.
        let other_examples = list_project_blackboard_examples(&conn, proj_b.id).unwrap();
        assert_eq!(
            other_examples.get("task.key").map(Vec::as_slice),
            Some(["OTHER-1"].map(str::to_string).as_slice())
        );
    }

    #[test]
    fn list_project_blackboard_examples_skips_malformed_json_rows() {
        let dir = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let proj_dir = dir.path().join("proj-bad-json");
        fs::create_dir_all(&proj_dir).unwrap();
        let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        let t_bad = seed_task_for_project(&conn, proj.id, proj_dir.to_str().unwrap(), "BAD-1");
        let t_good = seed_task_for_project(&conn, proj.id, proj_dir.to_str().unwrap(), "GOOD-1");

        upsert_task_blackboard(&conn, t_bad, "{not valid json").unwrap();
        upsert_task_blackboard(&conn, t_good, r#"{"task":{"key":"GOOD-1"}}"#).unwrap();

        let examples = list_project_blackboard_examples(&conn, proj.id).unwrap();
        assert_eq!(
            examples.get("task.key").map(Vec::as_slice),
            Some(["GOOD-1"].map(str::to_string).as_slice())
        );
    }
}
