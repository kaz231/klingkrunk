use rusqlite::{Connection, OptionalExtension, ToSql, params, params_from_iter};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LlmUsageLog {
    pub id: i64,
    pub model_id: String,
    pub task_type: String,
    pub cold_load: bool,
    pub model_load_ms: i64,
    pub inference_ms: i64,
    pub total_ms: i64,
    pub prompt_chars: i64,
    pub prompt_tokens: Option<i64>,
    pub completion_tokens: Option<i64>,
    pub output_text: Option<String>,
    pub error: Option<String>,
    pub created_at: String,
}

pub struct NewLlmUsageLog<'a> {
    pub model_id: &'a str,
    pub task_type: &'a str,
    pub cold_load: bool,
    pub model_load_ms: i64,
    pub inference_ms: i64,
    pub total_ms: i64,
    pub prompt_chars: i64,
    pub prompt_tokens: Option<i64>,
    pub completion_tokens: Option<i64>,
    pub output_text: Option<&'a str>,
    pub error: Option<&'a str>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SkillUsage {
    pub name: String,
    pub trigger: String,
    pub failed: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct StepTelemetry {
    pub id: i64,
    pub task_id: i64,
    pub step_key: String,
    pub claude_session_id: Option<String>,
    pub cost_usd: f64,
    pub skills: Vec<SkillUsage>,
    pub mcp_used: bool,
    pub base_commit: Option<String>,
    pub diff_snapshot: String,
    pub updated_at: String,
    pub created_at: String,
}

fn map_step_telemetry_row(row: &rusqlite::Row<'_>) -> Result<StepTelemetry, rusqlite::Error> {
    let skills_raw: String = row.get(5)?;
    let skills: Vec<SkillUsage> = serde_json::from_str(&skills_raw).unwrap_or_default();
    let mcp_int: i64 = row.get(6)?;
    Ok(StepTelemetry {
        id: row.get(0)?,
        task_id: row.get(1)?,
        step_key: row.get(2)?,
        claude_session_id: row.get(3)?,
        cost_usd: row.get(4)?,
        skills,
        mcp_used: mcp_int != 0,
        base_commit: row.get(7)?,
        diff_snapshot: row.get(8)?,
        updated_at: row.get(9)?,
        created_at: row.get(10)?,
    })
}

fn ensure_step_telemetry_row(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT OR IGNORE INTO step_telemetry (task_id, step_key) VALUES (?1, ?2)",
        params![task_id, step_key],
    )?;
    Ok(())
}

/// Returns all step telemetry records for a given task.
pub fn list_task_telemetry(
    conn: &Connection,
    task_id: i64,
) -> Result<Vec<StepTelemetry>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, task_id, step_key, claude_session_id, cost_usd, skills_json,
                mcp_used, base_commit, diff_snapshot, updated_at, created_at
         FROM step_telemetry
         WHERE task_id = ?1
         ORDER BY id ASC",
    )?;
    let rows = stmt.query_map(params![task_id], map_step_telemetry_row)?;
    rows.collect()
}

/// Returns a single step telemetry record if present.
pub fn get_step_telemetry(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
) -> Result<Option<StepTelemetry>, rusqlite::Error> {
    conn.query_row(
        "SELECT id, task_id, step_key, claude_session_id, cost_usd, skills_json,
                mcp_used, base_commit, diff_snapshot, updated_at, created_at
         FROM step_telemetry
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key],
        map_step_telemetry_row,
    )
    .optional()
}

/// Associates a Claude Code session ID with a task step (if not already set).
pub fn upsert_step_session(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    session_id: &str,
) -> Result<(), rusqlite::Error> {
    ensure_step_telemetry_row(conn, task_id, step_key)?;
    conn.execute(
        "UPDATE step_telemetry
         SET claude_session_id = COALESCE(claude_session_id, ?3),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key, session_id],
    )?;
    Ok(())
}

/// Records a skill usage (invoked or auto-triggered, including failed runs) for a task step.
pub fn record_step_skill(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    skill_name: &str,
    trigger: &str,
    failed: bool,
) -> Result<(), rusqlite::Error> {
    let trimmed = skill_name.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    ensure_step_telemetry_row(conn, task_id, step_key)?;

    let existing_raw: String = conn.query_row(
        "SELECT skills_json FROM step_telemetry WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key],
        |r| r.get(0),
    )?;

    let mut skills: Vec<SkillUsage> = serde_json::from_str(&existing_raw).unwrap_or_default();
    if let Some(found) = skills.iter_mut().find(|s| s.name == trimmed) {
        if trigger == "invoked" {
            found.trigger = "invoked".to_string();
        }
        if failed {
            found.failed = true;
        }
    } else {
        skills.push(SkillUsage {
            name: trimmed.to_string(),
            trigger: trigger.to_string(),
            failed,
        });
    }

    let serialized = serde_json::to_string(&skills).unwrap_or_else(|_| "[]".to_string());
    conn.execute(
        "UPDATE step_telemetry
         SET skills_json = ?3,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key, serialized],
    )?;
    Ok(())
}

/// Marks that an MCP tool was used during a task step.
pub fn mark_step_mcp_used(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
) -> Result<(), rusqlite::Error> {
    ensure_step_telemetry_row(conn, task_id, step_key)?;
    conn.execute(
        "UPDATE step_telemetry
         SET mcp_used = 1,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key],
    )?;
    Ok(())
}

/// Updates the headline USD cost for a task step (delta adds, cumulative takes max).
pub fn update_step_cost(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    cost_usd: f64,
    is_delta: bool,
) -> Result<(), rusqlite::Error> {
    if cost_usd <= 0.0 || !cost_usd.is_finite() {
        return Ok(());
    }
    ensure_step_telemetry_row(conn, task_id, step_key)?;
    if is_delta {
        conn.execute(
            "UPDATE step_telemetry
             SET cost_usd = cost_usd + ?3,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE task_id = ?1 AND step_key = ?2",
            params![task_id, step_key, cost_usd],
        )?;
    } else {
        conn.execute(
            "UPDATE step_telemetry
             SET cost_usd = MAX(cost_usd, ?3),
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE task_id = ?1 AND step_key = ?2",
            params![task_id, step_key, cost_usd],
        )?;
    }
    Ok(())
}

/// Records the starting git commit SHA before a step executes.
pub fn set_step_base_commit(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    base_commit: Option<&str>,
) -> Result<(), rusqlite::Error> {
    ensure_step_telemetry_row(conn, task_id, step_key)?;
    conn.execute(
        "UPDATE step_telemetry
         SET base_commit = COALESCE(base_commit, ?3),
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key, base_commit],
    )?;
    Ok(())
}

/// Saves the combined git diff snapshot captured when a workflow step completes.
pub fn set_step_diff_snapshot(
    conn: &Connection,
    task_id: i64,
    step_key: &str,
    diff_snapshot: &str,
) -> Result<(), rusqlite::Error> {
    ensure_step_telemetry_row(conn, task_id, step_key)?;
    conn.execute(
        "UPDATE step_telemetry
         SET diff_snapshot = ?3,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE task_id = ?1 AND step_key = ?2",
        params![task_id, step_key, diff_snapshot],
    )?;
    Ok(())
}

/// Returns the earliest non-empty `base_commit` recorded for a task's workflow steps.
pub fn get_earliest_task_base_commit(
    conn: &Connection,
    task_id: i64,
) -> Result<Option<String>, rusqlite::Error> {
    conn.query_row(
        "SELECT base_commit
         FROM step_telemetry
         WHERE task_id = ?1 AND base_commit IS NOT NULL AND TRIM(base_commit) != ''
         ORDER BY id ASC
         LIMIT 1",
        params![task_id],
        |row| row.get(0),
    )
    .optional()
}

/// Clears step telemetry for a task when retrying a workflow.
#[allow(dead_code)]
pub fn reset_task_telemetry(conn: &Connection, task_id: i64) -> Result<(), rusqlite::Error> {
    conn.execute(
        "DELETE FROM step_telemetry WHERE task_id = ?1",
        params![task_id],
    )?;
    Ok(())
}

fn delete_steps_telemetry_chunk(
    conn: &Connection,
    task_id: i64,
    chunk: &[String],
) -> Result<(), rusqlite::Error> {
    let placeholders: Vec<String> = (2..=chunk.len() + 1).map(|i| format!("?{i}")).collect();
    let sql = format!(
        "DELETE FROM step_telemetry WHERE task_id = ?1 AND step_key IN ({})",
        placeholders.join(", ")
    );
    let mut param_values: Vec<&dyn ToSql> = Vec::with_capacity(chunk.len() + 1);
    param_values.push(&task_id);
    for key in chunk {
        param_values.push(key);
    }
    conn.execute(&sql, params_from_iter(param_values))?;
    Ok(())
}

/// Clears step telemetry only for the specified step keys when retrying from a given step.
///
/// Atomic both standalone and when composed inside an active outer SQLite transaction.
pub fn reset_steps_telemetry(
    conn: &Connection,
    task_id: i64,
    step_keys: &[String],
) -> Result<(), rusqlite::Error> {
    const CHUNK_SIZE: usize = 500;
    if step_keys.is_empty() {
        return Ok(());
    }
    if step_keys.len() <= CHUNK_SIZE {
        return delete_steps_telemetry_chunk(conn, task_id, step_keys);
    }
    conn.execute_batch("SAVEPOINT reset_steps_telemetry_sp;")?;
    for chunk in step_keys.chunks(CHUNK_SIZE) {
        if let Err(err) = delete_steps_telemetry_chunk(conn, task_id, chunk) {
            let _ = conn.execute_batch(
                "ROLLBACK TO SAVEPOINT reset_steps_telemetry_sp; RELEASE SAVEPOINT reset_steps_telemetry_sp;",
            );
            return Err(err);
        }
    }
    conn.execute_batch("RELEASE SAVEPOINT reset_steps_telemetry_sp;")?;
    Ok(())
}

pub fn insert_llm_usage_log(
    conn: &Connection,
    entry: &NewLlmUsageLog<'_>,
) -> Result<(), rusqlite::Error> {
    conn.execute(
        "INSERT INTO llm_usage_logs (
            model_id, task_type, cold_load, model_load_ms, inference_ms, total_ms,
            prompt_chars, prompt_tokens, completion_tokens, output_text, error
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            entry.model_id,
            entry.task_type,
            if entry.cold_load { 1 } else { 0 },
            entry.model_load_ms,
            entry.inference_ms,
            entry.total_ms,
            entry.prompt_chars,
            entry.prompt_tokens,
            entry.completion_tokens,
            entry.output_text,
            entry.error,
        ],
    )?;
    Ok(())
}

pub fn list_llm_usage_logs(
    conn: &Connection,
    limit: i64,
) -> Result<Vec<LlmUsageLog>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT id, model_id, task_type, cold_load, model_load_ms, inference_ms, total_ms,
                prompt_chars, prompt_tokens, completion_tokens, output_text, error, created_at
         FROM llm_usage_logs
         ORDER BY id DESC
         LIMIT ?1",
    )?;
    let rows = stmt.query_map([limit], |row| {
        Ok(LlmUsageLog {
            id: row.get(0)?,
            model_id: row.get(1)?,
            task_type: row.get(2)?,
            cold_load: row.get::<_, i64>(3)? != 0,
            model_load_ms: row.get(4)?,
            inference_ms: row.get(5)?,
            total_ms: row.get(6)?,
            prompt_chars: row.get(7)?,
            prompt_tokens: row.get(8)?,
            completion_tokens: row.get(9)?,
            output_text: row.get(10)?,
            error: row.get(11)?,
            created_at: row.get(12)?,
        })
    })?;

    rows.collect()
}

pub fn clear_llm_usage_logs(conn: &Connection) -> Result<(), rusqlite::Error> {
    conn.execute("DELETE FROM llm_usage_logs", [])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::projects::add_project;
    use crate::domains::tasks::{NewTask, archive_task, create_task};
    use std::fs;

    #[test]
    fn test_archive_task_and_step_telemetry() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("repo");
        fs::create_dir_all(&proj_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let project = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: project.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-42",
                issue_summary: "Track Claude telemetry",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "sf-42",
                worktree_path: "/tmp/wt/sf-42",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        assert!(task.archived_at.is_none());

        let archived = archive_task(&conn, task.id).unwrap();
        assert!(archived.archived_at.is_some());
        assert_eq!(archived.worktree_name, "");
        assert_eq!(archived.worktree_path, "");

        upsert_step_session(&conn, task.id, "workflow_step_0", "sess-abc").unwrap();
        record_step_skill(&conn, task.id, "workflow_step_0", "grill-me", "auto", false).unwrap();
        record_step_skill(
            &conn,
            task.id,
            "workflow_step_0",
            "grill-me",
            "invoked",
            true,
        )
        .unwrap();
        mark_step_mcp_used(&conn, task.id, "workflow_step_0").unwrap();
        update_step_cost(&conn, task.id, "workflow_step_0", 0.015, true).unwrap();
        update_step_cost(&conn, task.id, "workflow_step_0", 0.010, true).unwrap();
        update_step_cost(&conn, task.id, "workflow_step_0", 0.040, false).unwrap();
        set_step_diff_snapshot(&conn, task.id, "workflow_step_0", "diff --git a/a b/a\n").unwrap();

        let items = list_task_telemetry(&conn, task.id).unwrap();
        assert_eq!(items.len(), 1);
        let t = &items[0];
        assert_eq!(t.claude_session_id.as_deref(), Some("sess-abc"));
        assert!(t.mcp_used);
        assert!((t.cost_usd - 0.040).abs() < 1e-9);
        assert_eq!(t.skills.len(), 1);
        assert_eq!(t.skills[0].name, "grill-me");
        assert_eq!(t.skills[0].trigger, "invoked");
        assert!(t.skills[0].failed);
        assert!(t.diff_snapshot.contains("diff --git"));

        set_step_base_commit(&conn, task.id, "workflow_step_0", Some("base-sha-1")).unwrap();
        set_step_base_commit(&conn, task.id, "workflow_step_1", Some("base-sha-2")).unwrap();
        set_step_diff_snapshot(&conn, task.id, "workflow_step_1", "diff --git a/b b/b\n").unwrap();

        assert_eq!(
            get_earliest_task_base_commit(&conn, task.id)
                .unwrap()
                .as_deref(),
            Some("base-sha-1")
        );

        reset_steps_telemetry(&conn, task.id, &["workflow_step_1".to_string()]).unwrap();
        let after_partial_reset = list_task_telemetry(&conn, task.id).unwrap();
        assert_eq!(after_partial_reset.len(), 1);
        assert_eq!(after_partial_reset[0].step_key, "workflow_step_0");
        assert!(
            after_partial_reset[0]
                .diff_snapshot
                .contains("diff --git a/a")
        );
    }

    #[test]
    fn test_llm_usage_logs_crud() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        insert_llm_usage_log(
            &conn,
            &NewLlmUsageLog {
                model_id: "qwen3-4b-instruct-2507",
                task_type: "branch_title",
                cold_load: true,
                model_load_ms: 1450,
                inference_ms: 620,
                total_ms: 2070,
                prompt_chars: 180,
                prompt_tokens: Some(48),
                completion_tokens: Some(7),
                output_text: Some("fix-login-timeout"),
                error: None,
            },
        )
        .unwrap();

        let logs = list_llm_usage_logs(&conn, 20).unwrap();
        assert_eq!(logs.len(), 1);
        assert!(logs[0].cold_load);
        assert_eq!(logs[0].model_load_ms, 1450);
        assert_eq!(logs[0].inference_ms, 620);
        assert_eq!(logs[0].prompt_tokens, Some(48));
        assert_eq!(logs[0].completion_tokens, Some(7));
        assert_eq!(logs[0].output_text.as_deref(), Some("fix-login-timeout"));

        clear_llm_usage_logs(&conn).unwrap();
        assert!(list_llm_usage_logs(&conn, 20).unwrap().is_empty());
    }

    #[test]
    fn step_telemetry_guards_skill_merging_and_session_coalesce() {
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
                issue_key: "SF-77",
                issue_summary: "Telemetry guards",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "sf-77",
                worktree_path: "/tmp/wt",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        upsert_step_session(&conn, task.id, "s0", "sess-1").unwrap();
        upsert_step_session(&conn, task.id, "s0", "sess-2").unwrap();

        record_step_skill(&conn, task.id, "s0", "   ", "auto", false).unwrap();
        record_step_skill(&conn, task.id, "s0", "review", "auto", true).unwrap();
        record_step_skill(&conn, task.id, "s0", "review", "invoked", false).unwrap();
        record_step_skill(&conn, task.id, "s0", "review", "auto", false).unwrap();

        update_step_cost(&conn, task.id, "s0", 0.0, true).unwrap();
        update_step_cost(&conn, task.id, "s0", -1.5, true).unwrap();
        update_step_cost(&conn, task.id, "s0", f64::NAN, true).unwrap();
        update_step_cost(&conn, task.id, "s0", f64::INFINITY, false).unwrap();
        update_step_cost(&conn, task.id, "s0", 0.25, true).unwrap();

        set_step_base_commit(&conn, task.id, "s0", Some("   ")).unwrap();
        set_step_base_commit(&conn, task.id, "s1", Some("abc123")).unwrap();
        assert_eq!(
            get_earliest_task_base_commit(&conn, task.id)
                .unwrap()
                .as_deref(),
            Some("abc123")
        );

        let rows = list_task_telemetry(&conn, task.id).unwrap();
        let s0 = rows.iter().find(|r| r.step_key == "s0").unwrap();
        assert_eq!(s0.claude_session_id.as_deref(), Some("sess-1"));
        assert_eq!(s0.skills.len(), 1);
        assert_eq!(s0.skills[0].trigger, "invoked");
        assert!(s0.skills[0].failed);
        assert!((s0.cost_usd - 0.25).abs() < 1e-9);

        reset_task_telemetry(&conn, task.id).unwrap();
        assert!(list_task_telemetry(&conn, task.id).unwrap().is_empty());
    }

    #[test]
    fn reset_steps_telemetry_works_inside_outer_tx_and_at_chunk_boundaries() {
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
                issue_key: "#201",
                issue_summary: "Telemetry chunking",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-201",
                worktree_path: "/tmp/wt",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        // Exact 500 boundary (single-query path).
        let keys_500: Vec<String> = (0..500).map(|i| format!("k_{i}")).collect();
        for key in &keys_500 {
            ensure_step_telemetry_row(&conn, task.id, key).unwrap();
        }
        ensure_step_telemetry_row(&conn, task.id, "keep_me").unwrap();
        reset_steps_telemetry(&conn, task.id, &keys_500).unwrap();
        let after_500 = list_task_telemetry(&conn, task.id).unwrap();
        assert_eq!(after_500.len(), 1);
        assert_eq!(after_500[0].step_key, "keep_me");

        // 501 boundary inside active outer transaction.
        let keys_501: Vec<String> = (0..501).map(|i| format!("m_{i}")).collect();
        for key in &keys_501 {
            ensure_step_telemetry_row(&conn, task.id, key).unwrap();
        }
        {
            let tx = conn.unchecked_transaction().unwrap();
            reset_steps_telemetry(&tx, task.id, &keys_501).unwrap();
            tx.commit().unwrap();
        }
        let after_501 = list_task_telemetry(&conn, task.id).unwrap();
        assert_eq!(after_501.len(), 1);
        assert_eq!(after_501[0].step_key, "keep_me");

        // 1001 boundary (3 chunks) inside active outer transaction + savepoint rollback on mid-flight error.
        let keys_1001: Vec<String> = (0..1001).map(|i| format!("n_{i}")).collect();
        for key in &keys_1001 {
            ensure_step_telemetry_row(&conn, task.id, key).unwrap();
        }
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_second_chunk_del BEFORE DELETE ON step_telemetry
             WHEN OLD.step_key = 'n_600'
             BEGIN SELECT RAISE(ABORT, 'injected_chunk_fail'); END;",
        )
        .unwrap();
        {
            let tx = conn.unchecked_transaction().unwrap();
            let err = reset_steps_telemetry(&tx, task.id, &keys_1001).unwrap_err();
            assert!(err.to_string().contains("injected_chunk_fail"));
            // Savepoint rolled back all chunks (even chunk 1's n_0), leaving outer tx usable.
            assert!(get_step_telemetry(&tx, task.id, "n_0").unwrap().is_some());
            upsert_step_session(&tx, task.id, "keep_me", "outer-tx-sess").unwrap();
            tx.commit().unwrap();
        }
        assert_eq!(
            get_step_telemetry(&conn, task.id, "keep_me")
                .unwrap()
                .unwrap()
                .claude_session_id
                .as_deref(),
            Some("outer-tx-sess")
        );

        conn.execute_batch("DROP TRIGGER fail_second_chunk_del;")
            .unwrap();
        reset_steps_telemetry(&conn, task.id, &keys_1001).unwrap();
        let final_rows = list_task_telemetry(&conn, task.id).unwrap();
        assert_eq!(final_rows.len(), 1);
        assert_eq!(final_rows[0].step_key, "keep_me");
    }

    #[test]
    fn update_step_cost_max_vs_delta_interaction() {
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
                issue_key: "#202",
                issue_summary: "Cost interaction",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-202",
                worktree_path: "/tmp/wt",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        update_step_cost(&conn, task.id, "s0", 0.50, false).unwrap();
        // Smaller non-delta value must not lower existing cost.
        update_step_cost(&conn, task.id, "s0", 0.20, false).unwrap();
        assert!(
            (get_step_telemetry(&conn, task.id, "s0")
                .unwrap()
                .unwrap()
                .cost_usd
                - 0.50)
                .abs()
                < 1e-9
        );

        // Delta adds on top.
        update_step_cost(&conn, task.id, "s0", 0.15, true).unwrap();
        assert!(
            (get_step_telemetry(&conn, task.id, "s0")
                .unwrap()
                .unwrap()
                .cost_usd
                - 0.65)
                .abs()
                < 1e-9
        );
    }

    #[test]
    fn list_llm_usage_logs_ordering_limit_and_error_fields() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        insert_llm_usage_log(
            &conn,
            &NewLlmUsageLog {
                model_id: "m1",
                task_type: "t1",
                cold_load: false,
                model_load_ms: 0,
                inference_ms: 100,
                total_ms: 100,
                prompt_chars: 10,
                prompt_tokens: Some(5),
                completion_tokens: Some(2),
                output_text: Some("ok"),
                error: None,
            },
        )
        .unwrap();
        insert_llm_usage_log(
            &conn,
            &NewLlmUsageLog {
                model_id: "m2",
                task_type: "t2",
                cold_load: true,
                model_load_ms: 200,
                inference_ms: 0,
                total_ms: 200,
                prompt_chars: 20,
                prompt_tokens: None,
                completion_tokens: None,
                output_text: None,
                error: Some("oom"),
            },
        )
        .unwrap();

        assert!(list_llm_usage_logs(&conn, 0).unwrap().is_empty());

        let top_one = list_llm_usage_logs(&conn, 1).unwrap();
        assert_eq!(top_one.len(), 1);
        assert_eq!(top_one[0].model_id, "m2");
        assert!(top_one[0].prompt_tokens.is_none());
        assert!(top_one[0].completion_tokens.is_none());
        assert!(top_one[0].output_text.is_none());
        assert_eq!(top_one[0].error.as_deref(), Some("oom"));

        let all = list_llm_usage_logs(&conn, 10).unwrap();
        assert_eq!(all.len(), 2);
        assert!(all[0].id > all[1].id);
    }
}
