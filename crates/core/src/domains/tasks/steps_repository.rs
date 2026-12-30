use crate::domains::workflows::{
    PrActionFailureStepConfig, PrConflictStepConfig, PrMergedStepConfig,
    PrReadyForReviewStepConfig, STEP_TYPE_AI_AGENT, STEP_TYPE_FAILURE_SUB_WORKFLOW,
    STEP_TYPE_PR_ACTION_FAILURE, STEP_TYPE_PR_CONFLICT, STEP_TYPE_PR_MERGED,
    STEP_TYPE_PR_READY_FOR_REVIEW, STEP_TYPE_PR_REVIEW, infer_step_type_from_config,
};

const LEGACY_STEP_TYPE_PR_MANUAL: &str = "pr_manual";
use crate::exit_envelope::{AgentExitEnvelope, parse_latest_exit_envelope};
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;
use std::collections::BTreeMap;

pub const STEP_STATUS_PENDING: &str = "pending";
pub const STEP_STATUS_IN_PROGRESS: &str = "in_progress";
pub const STEP_STATUS_COMPLETED: &str = "completed";
pub const STEP_STATUS_FAILED: &str = "failed";
pub const STEP_STATUS_INTERRUPTED: &str = "interrupted";
pub const STEP_STATUS_SKIPPED: &str = "skipped";

pub const INTERRUPTED_STEP_SUBTITLE: &str = "Interrupted by app restart";
pub const INTERRUPTED_QUEUED_SUBTITLE: &str = "Queued execution interrupted by app restart";
pub const INTERRUPTED_STEP_LOG_LINE: &str = "\n[System] Step was interrupted because the application restarted or exited unexpectedly. Click Retry to run it again.\n";
pub const INTERRUPTED_QUEUED_LOG_LINE: &str = "\n[System] Queued sub-workflow did not start before the application restarted or exited. Click Retry to run it again.\n";

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct StartupReconciliationSummary {
    pub in_progress_reconciled: usize,
    pub queued_sub_workflows_reconciled: usize,
}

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
                crate::domains::workflows::STEP_TYPE_PR_REVIEW,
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

trait PrSubWorkflowEntryConfig: Serialize + serde::de::DeserializeOwned {
    const STEP_TYPE: &'static str;
    const KEY_PREFIX: &'static str;
    const LABEL: &'static str;

    fn normalize(&mut self) -> Result<(), String>;
    fn is_duplicate(&self, existing: Option<&Self>) -> bool;
    fn set_run_id(&mut self, run_id: i64);
    fn timestamp(&self) -> Option<&str>;
}

impl PrSubWorkflowEntryConfig for PrConflictStepConfig {
    const STEP_TYPE: &'static str = STEP_TYPE_PR_CONFLICT;
    const KEY_PREFIX: &'static str = "conflict_";
    const LABEL: &'static str = "conflict";

    fn normalize(&mut self) -> Result<(), String> {
        let target_sha = self.head_sha.trim().to_string();
        if target_sha.is_empty() {
            return Err("PR conflict head_sha cannot be empty".to_string());
        }
        self.head_sha = target_sha;
        Ok(())
    }

    fn is_duplicate(&self, existing: Option<&Self>) -> bool {
        existing.is_some_and(|parsed| parsed.head_sha.trim() == self.head_sha)
    }

    fn set_run_id(&mut self, run_id: i64) {
        self.conflict_run_id = run_id;
    }

    fn timestamp(&self) -> Option<&str> {
        self.detected_at.as_deref()
    }
}

impl PrSubWorkflowEntryConfig for PrMergedStepConfig {
    const STEP_TYPE: &'static str = STEP_TYPE_PR_MERGED;
    const KEY_PREFIX: &'static str = "merged_";
    const LABEL: &'static str = "merged";

    fn normalize(&mut self) -> Result<(), String> {
        self.pr_url = self.pr_url.trim().to_string();
        Ok(())
    }

    fn is_duplicate(&self, existing: Option<&Self>) -> bool {
        if self.pr_url.is_empty() {
            return true;
        }
        match existing {
            Some(parsed) => {
                let existing_url = parsed.pr_url.trim();
                existing_url.is_empty() || existing_url.eq_ignore_ascii_case(&self.pr_url)
            }
            None => true,
        }
    }

    fn set_run_id(&mut self, run_id: i64) {
        self.merged_run_id = run_id;
    }

    fn timestamp(&self) -> Option<&str> {
        self.merged_at.as_deref()
    }
}

impl PrSubWorkflowEntryConfig for PrReadyForReviewStepConfig {
    const STEP_TYPE: &'static str = STEP_TYPE_PR_READY_FOR_REVIEW;
    const KEY_PREFIX: &'static str = "ready_for_review_";
    const LABEL: &'static str = "ready for review";

    fn normalize(&mut self) -> Result<(), String> {
        self.pr_url = self.pr_url.trim().to_string();
        Ok(())
    }

    fn is_duplicate(&self, _existing: Option<&Self>) -> bool {
        // Every draft -> ready_for_review transition starts a new sub-workflow run.
        false
    }

    fn set_run_id(&mut self, run_id: i64) {
        self.ready_for_review_run_id = run_id;
    }

    fn timestamp(&self) -> Option<&str> {
        self.ready_at.as_deref()
    }
}

impl PrSubWorkflowEntryConfig for PrActionFailureStepConfig {
    const STEP_TYPE: &'static str = STEP_TYPE_PR_ACTION_FAILURE;
    const KEY_PREFIX: &'static str = "action_failure_";
    const LABEL: &'static str = "action failure";

    fn normalize(&mut self) -> Result<(), String> {
        if self.github_run_id <= 0 {
            return Err("GitHub workflow run ID must be positive".to_string());
        }
        self.workflow = self.workflow.trim().to_string();
        self.workflow_path = self.workflow_path.trim().to_string();
        self.status = self.status.trim().to_string();
        self.step = self.step.trim().to_string();
        Ok(())
    }

    fn is_duplicate(&self, existing: Option<&Self>) -> bool {
        existing.is_some_and(|parsed| parsed.github_run_id == self.github_run_id)
    }

    fn set_run_id(&mut self, run_id: i64) {
        self.action_failure_run_id = run_id;
    }

    fn timestamp(&self) -> Option<&str> {
        self.completed_at.as_deref()
    }
}

/// Atomically allocates the next `<prefix><run_id>_step_0` entry row for a PR sub-workflow
/// (`pr_conflict` or `pr_merged`) inside a transaction unless an existing row matches `is_duplicate`.
fn try_insert_pr_sub_workflow_step<C: PrSubWorkflowEntryConfig>(
    conn: &Connection,
    task_id: i64,
    mut config: C,
    title: &str,
    subtitle: Option<&str>,
    logs: &str,
) -> Result<Option<(i64, TaskStep)>, String> {
    config.normalize()?;

    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let existing_rows: Vec<(String, Option<String>)> = {
        let mut stmt = tx
            .prepare(
                "SELECT step_key, config_json
                 FROM task_steps
                 WHERE task_id = ?1 AND step_type = ?2",
            )
            .map_err(|e| e.to_string())?;
        let mapped = stmt
            .query_map(params![task_id, C::STEP_TYPE], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, Option<String>>(1)?))
            })
            .map_err(|e| e.to_string())?;
        mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    let mut max_run_id = 0i64;
    for (step_key, config_json) in existing_rows {
        if let Some(run_id) = step_key
            .strip_prefix(C::KEY_PREFIX)
            .and_then(|rest| rest.split("_step_").next())
            .and_then(|s| s.parse::<i64>().ok())
        {
            max_run_id = max_run_id.max(run_id);
        }
        let existing = config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<C>(raw).ok());
        if config.is_duplicate(existing.as_ref()) {
            tx.commit().map_err(|e| e.to_string())?;
            return Ok(None);
        }
    }

    let run_id = max_run_id + 1;
    config.set_run_id(run_id);
    let step_key = format!("{}{run_id}_step_0", C::KEY_PREFIX);
    let config_json = serde_json::to_string(&config).map_err(|e| e.to_string())?;
    let ts = config.timestamp().map(str::trim).filter(|s| !s.is_empty());

    tx.execute(
        "INSERT INTO task_steps (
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
            C::STEP_TYPE,
            title,
            subtitle,
            logs,
            config_json,
            ts,
        ],
    )
    .map_err(|e| e.to_string())?;

    let step = get_task_step(&tx, task_id, &step_key)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Failed to load inserted {} step {step_key}", C::LABEL))?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(Some((run_id, step)))
}

/// Atomically records a PR conflict sub-workflow entry step (`conflict_<run_id>_step_0`)
/// if no `pr_conflict` step already exists for `(task_id, head_sha)`.
/// Returns `Ok(Some((run_id, step)))` when newly inserted, or `Ok(None)` if already handled.
pub fn try_insert_pr_conflict_step(
    conn: &Connection,
    task_id: i64,
    conflict: PrConflictStepConfig,
    title: &str,
    subtitle: Option<&str>,
    logs: &str,
) -> Result<Option<(i64, TaskStep)>, String> {
    try_insert_pr_sub_workflow_step(conn, task_id, conflict, title, subtitle, logs)
}

/// Atomically records a PR merged sub-workflow entry step (`merged_<run_id>_step_0`)
/// if no `pr_merged` step already exists for `(task_id, pr_url)`.
/// Returns `Ok(Some((run_id, step)))` when newly inserted, or `Ok(None)` if already handled.
pub fn try_insert_pr_merged_step(
    conn: &Connection,
    task_id: i64,
    merged: PrMergedStepConfig,
    title: &str,
    subtitle: Option<&str>,
    logs: &str,
) -> Result<Option<(i64, TaskStep)>, String> {
    try_insert_pr_sub_workflow_step(conn, task_id, merged, title, subtitle, logs)
}

/// Atomically records a PR ready-for-review sub-workflow entry step
/// (`ready_for_review_<run_id>_step_0`), allocating a monotonically increasing `run_id`.
pub fn try_insert_pr_ready_for_review_step(
    conn: &Connection,
    task_id: i64,
    ready: PrReadyForReviewStepConfig,
    title: &str,
    subtitle: Option<&str>,
    logs: &str,
) -> Result<Option<(i64, TaskStep)>, String> {
    try_insert_pr_sub_workflow_step(conn, task_id, ready, title, subtitle, logs)
}

/// Atomically records a PR GitHub Action failure sub-workflow entry step (`action_failure_<run_id>_step_0`)
/// if no `pr_action_failure` step already exists for `(task_id, github_run_id)`.
/// Returns `Ok(Some((run_id, step)))` when newly inserted, or `Ok(None)` if already handled.
pub fn try_insert_pr_action_failure_step(
    conn: &Connection,
    task_id: i64,
    action_failure: PrActionFailureStepConfig,
    title: &str,
    subtitle: Option<&str>,
    logs: &str,
) -> Result<Option<(i64, TaskStep)>, String> {
    try_insert_pr_sub_workflow_step(conn, task_id, action_failure, title, subtitle, logs)
}

fn parse_sub_workflow_child_step<'a>(
    step_key: &'a str,
    step_type: &str,
) -> Option<(&'a str, usize)> {
    if matches!(
        step_type,
        STEP_TYPE_PR_REVIEW
            | LEGACY_STEP_TYPE_PR_MANUAL
            | STEP_TYPE_FAILURE_SUB_WORKFLOW
            | STEP_TYPE_PR_CONFLICT
            | STEP_TYPE_PR_MERGED
            | STEP_TYPE_PR_READY_FOR_REVIEW
            | STEP_TYPE_PR_ACTION_FAILURE
    ) {
        return None;
    }
    if step_key.ends_with("_notify") || step_key.ends_with("_issue_update") {
        return None;
    }
    if !(step_key.starts_with("review_")
        || step_key.starts_with("manual_")
        || step_key.starts_with("conflict_")
        || step_key.starts_with("merged_")
        || step_key.starts_with("ready_for_review_")
        || step_key.starts_with("action_failure_"))
    {
        return None;
    }
    let marker = "_step_";
    let pos = step_key.find(marker)?;
    let prefix_end = pos + marker.len();
    let index_str = &step_key[prefix_end..];
    let step_index = index_str.parse::<usize>().ok()?;
    if step_index == 0 {
        return None;
    }
    Some((&step_key[..prefix_end], step_index))
}

/// Reconciles orphaned workflow execution rows left behind by an app restart or crash.
///
/// Runs inside a single SQLite transaction:
/// 1. Marks every `in_progress` row in `task_steps` as `interrupted`, sets `completed_at`,
///    records an interruption subtitle, and appends an interruption log line.
/// 2. For PR review (`review_<id>_step_*`) and manual sub-workflow (`manual_<id>_step_*`)
///    branches whose child steps are all still `pending`, marks the first pending child step
///    (`*_step_1`) as `interrupted` so the user can retry the queued execution.
///
/// This operation is idempotent and never auto-resumes any workflow step.
pub fn reconcile_interrupted_task_steps(
    conn: &mut Connection,
) -> Result<StartupReconciliationSummary, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;

    let in_progress_reconciled = tx
        .execute(
            "UPDATE task_steps
             SET status = ?1,
                 config_json = CASE
                     WHEN step_type = 'script'
                      AND (config_json IS NULL OR trim(config_json) = '')
                      AND subtitle IS NOT NULL
                      AND trim(subtitle) != ''
                     THEN json_object('command', subtitle)
                     ELSE config_json
                 END,
                 subtitle = ?2,
                 logs = CASE
                     WHEN logs = '' THEN ltrim(?3, char(10))
                     WHEN substr(logs, -1) = char(10) THEN logs || ltrim(?3, char(10))
                     ELSE logs || ?3
                 END,
                 completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE status = ?4",
            params![
                STEP_STATUS_INTERRUPTED,
                INTERRUPTED_STEP_SUBTITLE,
                INTERRUPTED_STEP_LOG_LINE,
                STEP_STATUS_IN_PROGRESS,
            ],
        )
        .map_err(|e| e.to_string())?;

    let sub_workflow_rows: Vec<(i64, i64, String, String, String)> = {
        let mut stmt = tx
            .prepare(
                "SELECT id, task_id, step_key, step_type, status
                 FROM task_steps
                 WHERE step_key LIKE 'review_%_step_%'
                    OR step_key LIKE 'manual_%_step_%'
                    OR step_key LIKE 'conflict_%_step_%'
                    OR step_key LIKE 'merged_%_step_%'
                    OR step_key LIKE 'ready_for_review_%_step_%'
                    OR step_key LIKE 'action_failure_%_step_%'
                 ORDER BY task_id ASC, id ASC",
            )
            .map_err(|e| e.to_string())?;
        let mapped = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, i64>(0)?,
                    row.get::<_, i64>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        mapped
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?
    };

    struct SubWorkflowChildRow {
        id: i64,
        step_index: usize,
        status: String,
    }

    let mut groups: BTreeMap<(i64, String), Vec<SubWorkflowChildRow>> = BTreeMap::new();
    for (id, task_id, step_key, step_type, status) in &sub_workflow_rows {
        if let Some((prefix, step_index)) = parse_sub_workflow_child_step(step_key, step_type) {
            groups
                .entry((*task_id, prefix.to_string()))
                .or_default()
                .push(SubWorkflowChildRow {
                    id: *id,
                    step_index,
                    status: status.clone(),
                });
        }
    }

    let mut first_pending_ids: Vec<i64> = Vec::new();
    for members in groups.values() {
        if !members.is_empty()
            && members.iter().all(|row| row.status == STEP_STATUS_PENDING)
            && let Some(first) = members.iter().min_by_key(|row| row.step_index)
        {
            first_pending_ids.push(first.id);
        }
    }

    let mut queued_sub_workflows_reconciled = 0usize;
    if !first_pending_ids.is_empty() {
        let mut update_stmt = tx
            .prepare(
                "UPDATE task_steps
                 SET status = ?1,
                     config_json = CASE
                         WHEN step_type = 'script'
                          AND (config_json IS NULL OR trim(config_json) = '')
                          AND subtitle IS NOT NULL
                          AND trim(subtitle) != ''
                         THEN json_object('command', subtitle)
                         ELSE config_json
                     END,
                     subtitle = ?2,
                     logs = CASE
                         WHEN logs = '' THEN ltrim(?3, char(10))
                         WHEN substr(logs, -1) = char(10) THEN logs || ltrim(?3, char(10))
                         ELSE logs || ?3
                     END,
                     completed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
                 WHERE id = ?4",
            )
            .map_err(|e| e.to_string())?;
        for row_id in first_pending_ids {
            queued_sub_workflows_reconciled += update_stmt
                .execute(params![
                    STEP_STATUS_INTERRUPTED,
                    INTERRUPTED_QUEUED_SUBTITLE,
                    INTERRUPTED_QUEUED_LOG_LINE,
                    row_id,
                ])
                .map_err(|e| e.to_string())?;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;

    Ok(StartupReconciliationSummary {
        in_progress_reconciled,
        queued_sub_workflows_reconciled,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::projects::add_project;
    use crate::domains::tasks::{NewTask, create_task};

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
                base_branch: None,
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
                base_branch: None,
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
                base_branch: None,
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

    #[test]
    fn reconcile_interrupted_task_steps_marks_in_progress_and_queued_sub_workflows_idempotently() {
        let base = crate::test_support::tempdir().unwrap();
        let mut conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("org/repo"),
                issue_key: "#128",
                issue_summary: "Startup reconciliation",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-128",
                worktree_path: "/tmp/wt",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        // Main workflow + project_setup + slack_notification + issue_update in_progress
        upsert_task_step_with_config(
            &conn,
            task.id,
            "project_setup",
            "script",
            "Project setup",
            STEP_STATUS_IN_PROGRESS,
            Some("pnpm install"),
            "Installing deps",
            None,
            true,
            false,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1",
            "script",
            "Build",
            STEP_STATUS_COMPLETED,
            Some("pnpm build"),
            "done\n",
            None,
            true,
            true,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_2",
            "ai_agent",
            "Implement",
            STEP_STATUS_IN_PROGRESS,
            Some("Claude Code"),
            "Working...\n",
            Some(r#"{"agent":"claude"}"#),
            true,
            false,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_3",
            "script",
            "Test",
            STEP_STATUS_PENDING,
            Some("pnpm test"),
            "",
            None,
            false,
            false,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1_notify",
            "slack_notification",
            "Slack → #dev",
            STEP_STATUS_IN_PROGRESS,
            Some("#dev"),
            "Sending...\n",
            Some(r##"{"channel_id":"#dev","message_template":"hi","parent_step_key":"workflow_step_1"}"##),
            true,
            false,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1_issue_update",
            "issue_update",
            "Issue → In Review",
            STEP_STATUS_IN_PROGRESS,
            Some("Updating"),
            "",
            Some(r#"{"status":"In Review","assign_to_me":false,"skip_if_failed":true,"status_condition":"","parent_step_key":"workflow_step_1"}"#),
            true,
            false,
        )
        .unwrap();

        // Active PR review sub-workflow (step 1 in_progress, step 2 pending)
        upsert_task_step_with_config(
            &conn,
            task.id,
            "review_10_step_0",
            STEP_TYPE_PR_REVIEW,
            "PR Review",
            STEP_STATUS_COMPLETED,
            Some("@alice"),
            "Please fix",
            None,
            true,
            true,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "review_10_step_1",
            "ai_agent",
            "Fix review",
            STEP_STATUS_IN_PROGRESS,
            Some("Claude Code"),
            "Fixing...\n",
            None,
            true,
            false,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "review_10_step_2",
            "commit_push",
            "Push fixes",
            STEP_STATUS_PENDING,
            None,
            "",
            None,
            false,
            false,
        )
        .unwrap();

        // Queued PR review sub-workflow (all child steps pending)
        upsert_task_step_with_config(
            &conn,
            task.id,
            "review_20_step_0",
            STEP_TYPE_PR_REVIEW,
            "PR Review 2",
            STEP_STATUS_COMPLETED,
            Some("@bob"),
            "Another comment",
            None,
            true,
            true,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "review_20_step_1",
            "ai_agent",
            "Fix review 2",
            STEP_STATUS_PENDING,
            None,
            "",
            None,
            false,
            false,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "review_20_step_2",
            "commit_push",
            "Push fixes 2",
            STEP_STATUS_PENDING,
            None,
            "",
            None,
            false,
            false,
        )
        .unwrap();

        // Queued manual sub-workflow (all child steps pending)
        upsert_task_step_with_config(
            &conn,
            task.id,
            "manual_1_step_0",
            LEGACY_STEP_TYPE_PR_MANUAL,
            "Manual Run",
            STEP_STATUS_COMPLETED,
            Some("Run lint"),
            "",
            None,
            true,
            true,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "manual_1_step_1",
            "script",
            "Lint",
            STEP_STATUS_PENDING,
            None,
            "",
            None,
            false,
            false,
        )
        .unwrap();
        upsert_task_step_with_config(
            &conn,
            task.id,
            "manual_1_step_2",
            "script",
            "Format",
            STEP_STATUS_PENDING,
            None,
            "",
            None,
            false,
            false,
        )
        .unwrap();

        // Before reconciliation, task has_in_progress_step is true.
        assert!(
            crate::domains::tasks::get_task(&conn, task.id)
                .unwrap()
                .unwrap()
                .has_in_progress_step
        );

        let summary = reconcile_interrupted_task_steps(&mut conn).unwrap();
        assert_eq!(summary.in_progress_reconciled, 5);
        assert_eq!(summary.queued_sub_workflows_reconciled, 2);

        // After reconciliation, task has_in_progress_step is false.
        assert!(
            !crate::domains::tasks::get_task(&conn, task.id)
                .unwrap()
                .unwrap()
                .has_in_progress_step
        );

        for key in [
            "project_setup",
            "workflow_step_2",
            "workflow_step_1_notify",
            "workflow_step_1_issue_update",
            "review_10_step_1",
        ] {
            let step = get_task_step(&conn, task.id, key).unwrap().unwrap();
            assert_eq!(step.status, STEP_STATUS_INTERRUPTED, "step {key}");
            assert_eq!(
                step.subtitle.as_deref(),
                Some(INTERRUPTED_STEP_SUBTITLE),
                "step {key}"
            );
            assert!(step.completed_at.is_some(), "step {key}");
            assert!(
                step.logs.contains("restarted or exited unexpectedly"),
                "step {key} logs: {:?}",
                step.logs
            );
        }

        // Downstream pending steps of active workflows remain pending.
        assert_eq!(
            get_task_step(&conn, task.id, "workflow_step_3")
                .unwrap()
                .unwrap()
                .status,
            STEP_STATUS_PENDING
        );
        assert_eq!(
            get_task_step(&conn, task.id, "review_10_step_2")
                .unwrap()
                .unwrap()
                .status,
            STEP_STATUS_PENDING
        );

        // First pending step of each queued sub-workflow is marked interrupted; second remains pending.
        for key in ["review_20_step_1", "manual_1_step_1"] {
            let step = get_task_step(&conn, task.id, key).unwrap().unwrap();
            assert_eq!(step.status, STEP_STATUS_INTERRUPTED, "queued step {key}");
            assert_eq!(
                step.subtitle.as_deref(),
                Some(INTERRUPTED_QUEUED_SUBTITLE),
                "queued step {key}"
            );
            assert!(step.completed_at.is_some(), "queued step {key}");
            assert!(
                step.logs.contains("Queued sub-workflow did not start"),
                "queued step {key} logs: {:?}",
                step.logs
            );
        }
        assert_eq!(
            get_task_step(&conn, task.id, "review_20_step_2")
                .unwrap()
                .unwrap()
                .status,
            STEP_STATUS_PENDING
        );
        assert_eq!(
            get_task_step(&conn, task.id, "manual_1_step_2")
                .unwrap()
                .unwrap()
                .status,
            STEP_STATUS_PENDING
        );

        // Idempotency: running reconciliation again changes nothing.
        let logs_before = get_task_step(&conn, task.id, "workflow_step_2")
            .unwrap()
            .unwrap()
            .logs;
        let second = reconcile_interrupted_task_steps(&mut conn).unwrap();
        assert_eq!(second, StartupReconciliationSummary::default());
        assert_eq!(
            get_task_step(&conn, task.id, "workflow_step_2")
                .unwrap()
                .unwrap()
                .logs,
            logs_before
        );
    }

    #[test]
    fn try_insert_pr_conflict_step_deduplicates_by_head_sha_and_increments_run_id() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "GH-1",
                issue_summary: "Fix conflict",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-1",
                worktree_path: "/tmp/wt",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        let mk_cfg = |sha: &str| PrConflictStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            conflict_run_id: 0,
            head_sha: sha.to_string(),
            base_branch: "main".to_string(),
            head_branch: "gh-1".to_string(),
            pr_url: "https://github.com/acme/web/pull/1".to_string(),
            pr_number: 1,
            pr_title: "Fix conflict".to_string(),
            pr_body: String::new(),
            detected_at: None,
        };

        let first = try_insert_pr_conflict_step(
            &conn,
            task.id,
            mk_cfg("sha-1"),
            "Merge Conflict · main",
            Some("sha-1"),
            "Conflict detected",
        )
        .unwrap();
        let (run_id_1, step_1) = first.expect("first sha-1 should insert");
        assert_eq!(run_id_1, 1);
        assert_eq!(step_1.step_key, "conflict_1_step_0");
        assert_eq!(step_1.step_type, STEP_TYPE_PR_CONFLICT);

        // Duplicate head_sha is skipped atomically.
        let dup = try_insert_pr_conflict_step(
            &conn,
            task.id,
            mk_cfg("sha-1"),
            "Merge Conflict · main",
            Some("sha-1"),
            "Conflict detected",
        )
        .unwrap();
        assert!(dup.is_none());

        // New head_sha creates run 2.
        let second = try_insert_pr_conflict_step(
            &conn,
            task.id,
            mk_cfg("sha-2"),
            "Merge Conflict · main",
            Some("sha-2"),
            "Conflict detected",
        )
        .unwrap();
        let (run_id_2, step_2) = second.expect("second sha-2 should insert");
        assert_eq!(run_id_2, 2);
        assert_eq!(step_2.step_key, "conflict_2_step_0");
    }

    #[test]
    fn try_insert_pr_merged_step_deduplicates_per_pr_url() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "GH-2",
                issue_summary: "Ship feature",
                issue_status: Some("In Review"),
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-2",
                worktree_path: "/tmp/wt2",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        let mk_cfg = |url: &str| PrMergedStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            merged_run_id: 0,
            pr_url: url.to_string(),
            pr_number: 42,
            pr_title: "Ship feature".to_string(),
            pr_body: String::new(),
            base_branch: "main".to_string(),
            head_branch: "gh-2".to_string(),
            merged_at: Some("2026-12-13T12:00:00Z".to_string()),
        };

        let first = try_insert_pr_merged_step(
            &conn,
            task.id,
            mk_cfg("https://github.com/acme/web/pull/42"),
            "PR Merged · #42",
            Some("main"),
            "PR merged",
        )
        .unwrap();
        let (run_id_1, step_1) = first.expect("first merge should insert");
        assert_eq!(run_id_1, 1);
        assert_eq!(step_1.step_key, "merged_1_step_0");
        assert_eq!(step_1.step_type, STEP_TYPE_PR_MERGED);

        // Duplicate merge for same PR URL is skipped atomically (case-insensitive).
        let dup = try_insert_pr_merged_step(
            &conn,
            task.id,
            mk_cfg("HTTPS://GITHUB.COM/ACME/WEB/PULL/42"),
            "PR Merged · #42",
            Some("main"),
            "PR merged",
        )
        .unwrap();
        assert!(dup.is_none());
    }

    #[test]
    fn try_insert_pr_action_failure_step_deduplicates_per_github_run_id() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "GH-3",
                issue_summary: "Fix CI",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-3",
                worktree_path: "/tmp/wt3",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        let mk_cfg = |run_id: i64| PrActionFailureStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            action_failure_run_id: 0,
            github_run_id: run_id,
            run_attempt: 1,
            workflow: "CI".to_string(),
            workflow_path: ".github/workflows/ci.yml".to_string(),
            status: "failed".to_string(),
            step: "Run tests".to_string(),
            logs: "exit 1".to_string(),
            html_url: None,
            completed_at: Some("2026-12-15T12:00:00Z".to_string()),
        };

        let first = try_insert_pr_action_failure_step(
            &conn,
            task.id,
            mk_cfg(1001),
            "Action Failed · CI",
            Some("Run tests"),
            "exit 1",
        )
        .unwrap();
        let (run_id_1, step_1) = first.expect("first action failure should insert");
        assert_eq!(run_id_1, 1);
        assert_eq!(step_1.step_key, "action_failure_1_step_0");
        assert_eq!(step_1.step_type, STEP_TYPE_PR_ACTION_FAILURE);

        let dup = try_insert_pr_action_failure_step(
            &conn,
            task.id,
            mk_cfg(1001),
            "Action Failed · CI",
            Some("Run tests"),
            "exit 1",
        )
        .unwrap();
        assert!(dup.is_none());

        let second = try_insert_pr_action_failure_step(
            &conn,
            task.id,
            mk_cfg(1002),
            "Action Cancelled · CI",
            Some("Wait"),
            "",
        )
        .unwrap();
        let (run_id_2, step_2) = second.expect("distinct github_run_id should insert");
        assert_eq!(run_id_2, 2);
        assert_eq!(step_2.step_key, "action_failure_2_step_0");
    }

    #[test]
    fn try_insert_pr_ready_for_review_step_allocates_monotonic_run_ids() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "GH-365",
                issue_summary: "Ready for review",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-365",
                worktree_path: "/tmp/wt365",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        let mk_cfg = || PrReadyForReviewStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            ready_for_review_run_id: 0,
            pr_url: "https://github.com/acme/web/pull/365".to_string(),
            pr_number: 365,
            pr_title: "Add ready event".to_string(),
            pr_body: String::new(),
            base_branch: "main".to_string(),
            head_branch: "gh-365".to_string(),
            ready_at: Some("2026-12-30T12:00:00Z".to_string()),
        };

        let (run_1, step_1) = try_insert_pr_ready_for_review_step(
            &conn,
            task.id,
            mk_cfg(),
            "PR Ready for Review · #365",
            Some("Add ready event"),
            "ready 1",
        )
        .unwrap()
        .expect("first ready transition should insert");
        assert_eq!(run_1, 1);
        assert_eq!(step_1.step_key, "ready_for_review_1_step_0");
        assert_eq!(step_1.step_type, STEP_TYPE_PR_READY_FOR_REVIEW);

        // Repeated draft -> ready_for_review transition for the same PR inserts a new run.
        let (run_2, step_2) = try_insert_pr_ready_for_review_step(
            &conn,
            task.id,
            mk_cfg(),
            "PR Ready for Review · #365",
            Some("Add ready event"),
            "ready 2",
        )
        .unwrap()
        .expect("second ready transition should insert");
        assert_eq!(run_2, 2);
        assert_eq!(step_2.step_key, "ready_for_review_2_step_0");
        assert_eq!(step_2.step_type, STEP_TYPE_PR_READY_FOR_REVIEW);
    }
}
