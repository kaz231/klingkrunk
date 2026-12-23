use super::blackboard::{
    Blackboard, CODE_REVIEW_EVENT_KEY_PREFIX, FAILURE_EVENT_KEY_PREFIX, MANUAL_EVENT_KEY_PREFIX,
    PR_ACTION_FAILURE_EVENT_KEY_PREFIX, PR_CONFLICT_EVENT_KEY_PREFIX, PR_MERGED_EVENT_KEY_PREFIX,
    WorkflowContext,
};
use super::claude::run_ai_agent_step;
use super::git_step::run_commit_push_step;
use super::github_step::run_github_mcp_step;
use super::issue_update_step::{
    PreparedIssueUpdateRetry, resolve_standalone_reference_status, run_issue_update_sidekick,
    run_standalone_issue_update_step,
};
use super::pr_step::{
    run_create_pr_step, run_mergeability_check_step, run_update_pr_description_step,
};
use super::prompts::{
    BlackboardScope, format_pr_action_failure_context, format_pr_conflict_context,
    format_pr_conflict_status, format_pr_merged_context, format_pr_review_comments_markdown,
    render_blackboard_placeholders, render_manual_prompt_placeholders,
    render_pr_action_failure_placeholders, render_pr_conflict_placeholders,
    render_pr_merged_placeholders, render_pr_review_placeholders,
    render_script_output_placeholders,
};
use super::shell::{
    run_js_install_step, run_js_script_step_attempt, run_makefile_step_attempt,
    run_shell_command_for_step, run_shell_command_for_step_attempt,
};
use super::slack_step::{
    prepare_slack_notification_retry, run_slack_notification_sidekick,
    run_standalone_slack_notification_step,
};
use super::{
    ClaudeHooksPreparer, LlmCompleter, PrRefreshTrigger, STEP_ACTION_FAILURE_PREFIX,
    STEP_CONFLICT_PREFIX, STEP_FAILURE_PREFIX, STEP_MANUAL_PREFIX, STEP_MERGED_PREFIX,
    STEP_PROJECT_SETUP, STEP_REVIEW_PREFIX, STEP_WORKFLOW_PREFIX, TaskStepLogEvent,
    TaskStepUpdatedEvent, TerminalSpawner, WorkflowEventSink, WorkflowMcpBridge, WorkflowRepo,
    action_failure_step_key, conflict_step_key, failure_entry_step_key, failure_sub_step_key,
    manual_step_key, merged_step_key, review_step_key,
};
use crate::domains::workflows as workflow_spec;
use crate::domains::{git, projects, tasks, telemetry};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

pub const LOG_BATCH_MAX_BYTES: usize = 32 * 1024;
pub const LOG_BATCH_MAX_AGE: Duration = Duration::from_millis(150);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PushOutcome {
    Empty,
    Buffered,
    FlushNeeded,
}

struct PendingStepLog {
    text: String,
    first_chunk_at: Instant,
}

struct StepLogBufferInner {
    entries: HashMap<(i64, String), PendingStepLog>,
    order: Vec<(i64, String)>,
    shutdown: bool,
}

pub(crate) type StepLogFlushFn =
    Arc<dyn Fn(&[(i64, String, String)]) -> Result<(), String> + Send + Sync>;

pub struct StepLogBuffer {
    inner: Mutex<StepLogBufferInner>,
    notify: Condvar,
    flush_lock: Mutex<()>,
    max_bytes: usize,
    max_age: Duration,
}

impl StepLogBuffer {
    pub fn new(max_bytes: usize, max_age: Duration) -> Self {
        Self {
            inner: Mutex::new(StepLogBufferInner {
                entries: HashMap::new(),
                order: Vec::new(),
                shutdown: false,
            }),
            notify: Condvar::new(),
            flush_lock: Mutex::new(()),
            max_bytes: max_bytes.max(1),
            max_age,
        }
    }

    pub fn push(&self, task_id: i64, step_key: &str, chunk: &str) -> PushOutcome {
        if chunk.is_empty() {
            return PushOutcome::Empty;
        }
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        let key = (task_id, step_key.to_string());
        let mut inserted_new = false;
        let len = if let Some(entry) = inner.entries.get_mut(&key) {
            entry.text.push_str(chunk);
            entry.text.len()
        } else {
            inserted_new = true;
            inner.order.push(key.clone());
            let len = chunk.len();
            inner.entries.insert(
                key,
                PendingStepLog {
                    text: chunk.to_string(),
                    first_chunk_at: Instant::now(),
                },
            );
            len
        };
        if inserted_new {
            self.notify.notify_all();
        }
        if len >= self.max_bytes {
            PushOutcome::FlushNeeded
        } else {
            PushOutcome::Buffered
        }
    }

    fn restore_failed_batch(&self, batch: Vec<(i64, String, String, Instant)>) {
        if batch.is_empty() {
            return;
        }
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        for (task_id, step_key, failed_text, earlier_at) in batch {
            if failed_text.is_empty() {
                continue;
            }
            let key = (task_id, step_key);
            if let Some(entry) = inner.entries.get_mut(&key) {
                let mut combined = failed_text;
                combined.push_str(&entry.text);
                entry.text = combined;
                if earlier_at < entry.first_chunk_at {
                    entry.first_chunk_at = earlier_at;
                }
            } else {
                inner.order.push(key.clone());
                inner.entries.insert(
                    key,
                    PendingStepLog {
                        text: failed_text,
                        first_chunk_at: earlier_at,
                    },
                );
            }
        }
        self.notify.notify_all();
    }

    pub fn flush_step_with<F>(
        &self,
        task_id: i64,
        step_key: &str,
        mut flush_fn: F,
    ) -> Result<usize, String>
    where
        F: FnMut(&[(i64, String, String)]) -> Result<(), String>,
    {
        let _flush_guard = self.flush_lock.lock().unwrap_or_else(|e| e.into_inner());
        let drained = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let key = (task_id, step_key.to_string());
            let removed = inner.entries.remove(&key);
            if removed.is_some() {
                inner.order.retain(|k| k != &key);
            }
            removed
        };
        let Some(pending) = drained else {
            return Ok(0);
        };
        if pending.text.is_empty() {
            return Ok(0);
        }
        let batch = vec![(task_id, step_key.to_string(), pending.text)];
        if let Err(err) = flush_fn(&batch) {
            let restore = batch
                .into_iter()
                .map(|(tid, sk, text)| (tid, sk, text, pending.first_chunk_at))
                .collect();
            self.restore_failed_batch(restore);
            return Err(err);
        }
        Ok(1)
    }

    pub(crate) fn with_flushed_step<R, F>(
        &self,
        task_id: i64,
        step_key: &str,
        op: F,
    ) -> Result<R, String>
    where
        F: FnOnce(Option<&str>) -> Result<R, String>,
    {
        let _flush_guard = self.flush_lock.lock().unwrap_or_else(|e| e.into_inner());
        let drained = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let key = (task_id, step_key.to_string());
            let removed = inner.entries.remove(&key);
            if removed.is_some() {
                inner.order.retain(|k| k != &key);
            }
            removed
        };
        let (pending_text, first_chunk_at) = match drained {
            Some(p) if !p.text.is_empty() => (Some(p.text), Some(p.first_chunk_at)),
            _ => (None, None),
        };
        match op(pending_text.as_deref()) {
            Ok(res) => Ok(res),
            Err(err) => {
                if let (Some(text), Some(at)) = (pending_text, first_chunk_at) {
                    self.restore_failed_batch(vec![(task_id, step_key.to_string(), text, at)]);
                }
                Err(err)
            }
        }
    }

    pub(crate) fn with_flushed_task<R, F>(&self, task_id: i64, op: F) -> Result<R, String>
    where
        F: FnOnce(&[(i64, String, String)]) -> Result<R, String>,
    {
        let _flush_guard = self.flush_lock.lock().unwrap_or_else(|e| e.into_inner());
        let drained: Vec<(i64, String, String, Instant)> = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let mut out = Vec::new();
            let mut kept_order = Vec::with_capacity(inner.order.len());
            let old_order = std::mem::take(&mut inner.order);
            for key in old_order {
                if key.0 == task_id {
                    if let Some(pending) = inner.entries.remove(&key)
                        && !pending.text.is_empty()
                    {
                        out.push((key.0, key.1, pending.text, pending.first_chunk_at));
                    }
                } else {
                    kept_order.push(key);
                }
            }
            inner.order = kept_order;
            out
        };
        let batch: Vec<(i64, String, String)> = drained
            .iter()
            .map(|(tid, sk, text, _)| (*tid, sk.clone(), text.clone()))
            .collect();
        match op(&batch) {
            Ok(res) => Ok(res),
            Err(err) => {
                self.restore_failed_batch(drained);
                Err(err)
            }
        }
    }

    pub(crate) fn with_discarded_steps<R, F>(
        &self,
        task_id: i64,
        step_keys: Option<&[String]>,
        op: F,
    ) -> R
    where
        F: FnOnce() -> R,
    {
        let _flush_guard = self.flush_lock.lock().unwrap_or_else(|e| e.into_inner());
        {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            match step_keys {
                Some(keys) => {
                    for sk in keys {
                        let key = (task_id, sk.clone());
                        inner.entries.remove(&key);
                    }
                    inner
                        .order
                        .retain(|k| !(k.0 == task_id && keys.iter().any(|sk| sk == &k.1)));
                }
                None => {
                    inner.entries.retain(|k, _| k.0 != task_id);
                    inner.order.retain(|k| k.0 != task_id);
                }
            }
        }
        op()
    }

    pub(crate) fn flush_due_with<F>(&self, now: Instant, mut flush_fn: F) -> Result<usize, String>
    where
        F: FnMut(&[(i64, String, String)]) -> Result<(), String>,
    {
        let _flush_guard = self.flush_lock.lock().unwrap_or_else(|e| e.into_inner());
        let drained: Vec<(i64, String, String, Instant)> = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let mut out = Vec::new();
            let mut kept_order = Vec::with_capacity(inner.order.len());
            let old_order = std::mem::take(&mut inner.order);
            for key in old_order {
                let is_due = inner.entries.get(&key).is_some_and(|entry| {
                    now.saturating_duration_since(entry.first_chunk_at) >= self.max_age
                        || entry.text.len() >= self.max_bytes
                });
                if is_due {
                    if let Some(pending) = inner.entries.remove(&key)
                        && !pending.text.is_empty()
                    {
                        out.push((key.0, key.1, pending.text, pending.first_chunk_at));
                    }
                } else {
                    kept_order.push(key);
                }
            }
            inner.order = kept_order;
            out
        };
        if drained.is_empty() {
            return Ok(0);
        }
        let batch: Vec<(i64, String, String)> = drained
            .iter()
            .map(|(tid, sk, text, _)| (*tid, sk.clone(), text.clone()))
            .collect();
        let count = batch.len();
        if let Err(err) = flush_fn(&batch) {
            self.restore_failed_batch(drained);
            return Err(err);
        }
        Ok(count)
    }

    pub fn flush_all_with<F>(&self, mut flush_fn: F) -> Result<usize, String>
    where
        F: FnMut(&[(i64, String, String)]) -> Result<(), String>,
    {
        let _flush_guard = self.flush_lock.lock().unwrap_or_else(|e| e.into_inner());
        let drained: Vec<(i64, String, String, Instant)> = {
            let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
            let old_order = std::mem::take(&mut inner.order);
            let mut out = Vec::with_capacity(old_order.len());
            for key in old_order {
                if let Some(pending) = inner.entries.remove(&key)
                    && !pending.text.is_empty()
                {
                    out.push((key.0, key.1, pending.text, pending.first_chunk_at));
                }
            }
            out
        };
        if drained.is_empty() {
            return Ok(0);
        }
        let batch: Vec<(i64, String, String)> = drained
            .iter()
            .map(|(tid, sk, text, _)| (*tid, sk.clone(), text.clone()))
            .collect();
        let count = batch.len();
        if let Err(err) = flush_fn(&batch) {
            self.restore_failed_batch(drained);
            return Err(err);
        }
        Ok(count)
    }

    pub(crate) fn shutdown(&self) {
        let mut inner = self.inner.lock().unwrap_or_else(|e| e.into_inner());
        inner.shutdown = true;
        self.notify.notify_all();
    }

    pub(crate) fn spawn_flusher_thread(
        buffer: Arc<Self>,
        flush_fn: StepLogFlushFn,
    ) -> std::thread::JoinHandle<()> {
        std::thread::spawn(move || {
            loop {
                let should_flush = {
                    let mut inner = buffer.inner.lock().unwrap_or_else(|e| e.into_inner());
                    while inner.entries.is_empty() && !inner.shutdown {
                        inner = buffer.notify.wait(inner).unwrap_or_else(|e| e.into_inner());
                    }
                    if inner.shutdown {
                        false
                    } else if let Some(earliest) =
                        inner.entries.values().map(|e| e.first_chunk_at).min()
                    {
                        let deadline = earliest + buffer.max_age;
                        let now = Instant::now();
                        if now < deadline {
                            let (guard, _) = buffer
                                .notify
                                .wait_timeout(inner, deadline - now)
                                .unwrap_or_else(|e| e.into_inner());
                            !guard.shutdown
                        } else {
                            true
                        }
                    } else {
                        false
                    }
                };
                if !should_flush {
                    break;
                }
                let _ = buffer.flush_due_with(Instant::now(), |batch| flush_fn(batch));
            }
            let _ = buffer.flush_all_with(|batch| flush_fn(batch));
        })
    }
}

pub struct StepLogFlusher {
    buffer: Arc<StepLogBuffer>,
    repo: Arc<dyn WorkflowRepo>,
    flusher: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl StepLogFlusher {
    pub fn new(repo: Arc<dyn WorkflowRepo>) -> Self {
        let buffer = Arc::new(StepLogBuffer::new(LOG_BATCH_MAX_BYTES, LOG_BATCH_MAX_AGE));
        let repo_for_thread = Arc::clone(&repo);
        let flush_fn: StepLogFlushFn =
            Arc::new(move |batch| repo_for_thread.append_task_step_logs_batch(batch));
        let handle = StepLogBuffer::spawn_flusher_thread(Arc::clone(&buffer), flush_fn);
        Self {
            buffer,
            repo,
            flusher: Mutex::new(Some(handle)),
        }
    }

    pub(crate) fn buffer(&self) -> &Arc<StepLogBuffer> {
        &self.buffer
    }

    #[cfg_attr(not(test), allow(dead_code))]
    pub fn push_and_flush_if_needed(&self, task_id: i64, step_key: &str, chunk: &str) {
        let outcome = self.buffer.push(task_id, step_key, chunk);
        if outcome == PushOutcome::FlushNeeded {
            let _ = self.flush_step(task_id, step_key);
        }
    }

    pub fn flush_step(&self, task_id: i64, step_key: &str) -> Result<usize, String> {
        self.buffer.flush_step_with(task_id, step_key, |batch| {
            self.repo.append_task_step_logs_batch(batch)
        })
    }

    pub fn flush_task_and_run<R, F>(&self, task_id: i64, op: F) -> Result<R, String>
    where
        F: FnOnce() -> Result<R, String>,
    {
        self.buffer.with_flushed_task(task_id, |batch| {
            if !batch.is_empty() {
                self.repo.append_task_step_logs_batch(batch)?;
            }
            Ok(op())
        })?
    }

    pub fn discard_steps_and_run<R, F>(
        &self,
        task_id: i64,
        step_keys: Option<&[String]>,
        op: F,
    ) -> R
    where
        F: FnOnce() -> R,
    {
        self.buffer.with_discarded_steps(task_id, step_keys, op)
    }

    pub fn with_flushed_step<R, F>(&self, task_id: i64, step_key: &str, op: F) -> Result<R, String>
    where
        F: FnOnce(Option<&str>) -> Result<R, String>,
    {
        self.buffer.with_flushed_step(task_id, step_key, op)
    }

    pub fn shutdown(&self) {
        self.buffer.shutdown();
        if let Ok(mut guard) = self.flusher.lock()
            && let Some(handle) = guard.take()
        {
            let _ = handle.join();
        }
        let _ = self
            .buffer
            .flush_all_with(|batch| self.repo.append_task_step_logs_batch(batch));
    }
}

impl Drop for StepLogFlusher {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub fn sqlite_finish_task_step_with_pending_log(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    pending_chunk: Option<&str>,
    status: &str,
    subtitle: Option<&str>,
) -> Result<tasks::TaskStep, String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    if let Some(chunk) = pending_chunk {
        tasks::append_task_step_log(&tx, task_id, step_key, chunk)?;
    }
    let step = tasks::finish_task_step(&tx, task_id, step_key, status, subtitle)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(step)
}

pub fn sqlite_record_step_telemetry_and_diff(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    transcripts: &[telemetry::CollectedWorktreeTranscript],
    diff_snapshot: &str,
) -> Result<Option<telemetry::StepTelemetry>, String> {
    if !transcripts.is_empty() {
        let _ = telemetry::apply_worktree_transcripts(conn, task_id, step_key, transcripts);
    }
    let _ = telemetry::set_step_diff_snapshot(conn, task_id, step_key, diff_snapshot);
    Ok(telemetry::get_step_telemetry(conn, task_id, step_key)
        .ok()
        .flatten())
}

pub fn sqlite_record_claude_oneshot_telemetry(
    conn: &rusqlite::Connection,
    task_id: i64,
    step_key: &str,
    session_id: Option<&str>,
    cost_usd: Option<f64>,
) -> Result<Option<telemetry::StepTelemetry>, String> {
    let mut updated = false;
    if let Some(sid) = session_id
        && telemetry::upsert_step_session(conn, task_id, step_key, sid).is_ok()
    {
        updated = true;
    }
    if let Some(cost) = cost_usd
        && telemetry::update_step_cost(conn, task_id, step_key, cost, false).is_ok()
    {
        updated = true;
    }
    if updated {
        Ok(telemetry::get_step_telemetry(conn, task_id, step_key)
            .ok()
            .flatten())
    } else {
        Ok(None)
    }
}

#[cfg_attr(not(test), allow(dead_code))]
pub struct SqliteWorkflowRepo {
    conn: Arc<Mutex<rusqlite::Connection>>,
}

impl SqliteWorkflowRepo {
    #[cfg_attr(not(test), allow(dead_code))]
    pub fn new(conn: Arc<Mutex<rusqlite::Connection>>) -> Self {
        Self { conn }
    }
}

impl WorkflowRepo for SqliteWorkflowRepo {
    fn get_task(&self, task_id: i64) -> Result<Option<tasks::Task>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::get_task(&conn, task_id).map_err(|e| e.to_string())
    }

    fn get_orchestrator_pr_base_branch(&self, task_id: i64) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        crate::domains::orchestrators::get_orchestrator_pr_base_branch(&conn, task_id)
            .map_err(|e| e.to_string())
    }

    fn get_project(&self, project_id: i64) -> Result<Option<projects::Project>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        projects::get_project(&conn, project_id).map_err(|e| e.to_string())
    }

    fn list_task_steps(&self, task_id: i64) -> Result<Vec<tasks::TaskStep>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::list_task_steps(&conn, task_id).map_err(|e| e.to_string())
    }

    fn update_task_pr_url(&self, task_id: i64, pr_url: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::update_task_pr_url(&conn, task_id, pr_url).map(|_| ())
    }

    fn get_task_blackboard(&self, task_id: i64) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::get_task_blackboard(&conn, task_id).map_err(|e| e.to_string())
    }

    fn upsert_task_blackboard(&self, task_id: i64, blackboard_json: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::upsert_task_blackboard(&conn, task_id, blackboard_json).map_err(|e| e.to_string())
    }

    fn upsert_task_step_with_config(
        &self,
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
    ) -> Result<tasks::TaskStep, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::upsert_task_step_with_config(
            &conn,
            task_id,
            step_key,
            step_type,
            title,
            status,
            subtitle,
            logs,
            config_json,
            started_at_now,
            completed_at_now,
        )
    }

    fn try_insert_pr_review_step(
        &self,
        task_id: i64,
        step_key: &str,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
        config_json: &str,
        submitted_at: Option<&str>,
    ) -> Result<Option<tasks::TaskStep>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::try_insert_pr_review_step(
            &conn,
            task_id,
            step_key,
            title,
            subtitle,
            logs,
            config_json,
            submitted_at,
        )
    }

    fn try_insert_pr_conflict_step(
        &self,
        task_id: i64,
        conflict: workflow_spec::PrConflictStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::try_insert_pr_conflict_step(&conn, task_id, conflict, title, subtitle, logs)
    }

    fn try_insert_pr_merged_step(
        &self,
        task_id: i64,
        merged: workflow_spec::PrMergedStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::try_insert_pr_merged_step(&conn, task_id, merged, title, subtitle, logs)
    }

    fn try_insert_pr_action_failure_step(
        &self,
        task_id: i64,
        action_failure: workflow_spec::PrActionFailureStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::try_insert_pr_action_failure_step(
            &conn,
            task_id,
            action_failure,
            title,
            subtitle,
            logs,
        )
    }

    fn append_task_step_logs_batch(&self, entries: &[(i64, String, String)]) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        tasks::append_task_step_logs_batch(&conn, entries)
    }

    fn finish_task_step_with_pending_log(
        &self,
        task_id: i64,
        step_key: &str,
        pending_chunk: Option<&str>,
        status: &str,
        subtitle: Option<&str>,
    ) -> Result<tasks::TaskStep, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        sqlite_finish_task_step_with_pending_log(
            &conn,
            task_id,
            step_key,
            pending_chunk,
            status,
            subtitle,
        )
    }

    fn start_workflow_steps_tx(
        &self,
        task_id: i64,
        prepared: &[PreparedWorkflowStep],
    ) -> Result<Vec<tasks::TaskStep>, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        start_workflow_steps_tx(&mut conn, task_id, prepared)
    }

    fn retry_workflow_steps_tx(
        &self,
        task_id: i64,
        prepared: &[PreparedWorkflowStep],
        step_keys: &[String],
    ) -> Result<Vec<tasks::TaskStep>, String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        retry_workflow_steps_tx(&mut conn, task_id, prepared, step_keys)
    }

    fn get_earliest_task_base_commit(&self, task_id: i64) -> Result<Option<String>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        telemetry::get_earliest_task_base_commit(&conn, task_id).map_err(|e| e.to_string())
    }

    fn set_step_base_commit(
        &self,
        task_id: i64,
        step_key: &str,
        base_commit: Option<&str>,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        telemetry::set_step_base_commit(&conn, task_id, step_key, base_commit)
            .map_err(|e| e.to_string())
    }

    fn record_step_telemetry_and_diff(
        &self,
        task_id: i64,
        step_key: &str,
        transcripts: &[telemetry::CollectedWorktreeTranscript],
        diff_snapshot: &str,
    ) -> Result<Option<telemetry::StepTelemetry>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        sqlite_record_step_telemetry_and_diff(&conn, task_id, step_key, transcripts, diff_snapshot)
    }

    fn record_claude_oneshot_telemetry(
        &self,
        task_id: i64,
        step_key: &str,
        session_id: Option<&str>,
        cost_usd: Option<f64>,
    ) -> Result<Option<telemetry::StepTelemetry>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        sqlite_record_claude_oneshot_telemetry(&conn, task_id, step_key, session_id, cost_usd)
    }
}

#[derive(Debug, Clone)]
pub struct WorkflowExecutionStep {
    pub step_key: String,
    pub step_type: String,
    pub title: String,
    pub command: String,
    pub agent_config: Option<workflow_spec::AiAgentConfig>,
    pub github_config: Option<workflow_spec::GithubMcpStepConfig>,
    pub commit_push_config: Option<workflow_spec::CommitPushStepConfig>,
    pub create_pr_config: Option<workflow_spec::CreatePullRequestStepConfig>,
    pub update_pr_description_config: Option<workflow_spec::UpdatePrDescriptionStepConfig>,
    pub js_script_config: Option<workflow_spec::JsScriptStepConfig>,
    pub js_install_config: Option<workflow_spec::JsInstallStepConfig>,
    pub makefile_config: Option<workflow_spec::MakefileStepConfig>,
    pub mergeability_check_config: Option<workflow_spec::MergeabilityCheckStepConfig>,
    pub slack_notification: Option<workflow_spec::SlackNotificationConfig>,
    pub issue_update: Option<workflow_spec::IssueUpdateConfig>,
    pub retry_limit: u32,
    pub failure_sub_workflow: Vec<workflow_spec::WorkflowStepInput>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
struct FailureLoopTaskMeta {
    #[serde(default = "workflow_spec::default_script_retry_limit")]
    retry_limit: u32,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    failure_sub_workflow: Vec<workflow_spec::WorkflowStepInput>,
}

fn serialize_script_config_with_failure_loop<T: serde::Serialize>(
    base: &T,
    item: &WorkflowExecutionStep,
) -> Result<Option<String>, String> {
    let mut val = serde_json::to_value(base).map_err(|e| e.to_string())?;
    if let Some(obj) = val.as_object_mut() {
        obj.insert(
            "retry_limit".to_string(),
            serde_json::Value::Number(item.retry_limit.into()),
        );
        if !item.failure_sub_workflow.is_empty() {
            let sub_val =
                serde_json::to_value(&item.failure_sub_workflow).map_err(|e| e.to_string())?;
            obj.insert("failure_sub_workflow".to_string(), sub_val);
        }
    }
    serde_json::to_string(&val)
        .map(Some)
        .map_err(|e| e.to_string())
}

fn parse_failure_loop_meta(raw: Option<&str>) -> (u32, Vec<workflow_spec::WorkflowStepInput>) {
    raw.and_then(|r| serde_json::from_str::<FailureLoopTaskMeta>(r).ok())
        .map(|meta| (meta.retry_limit, meta.failure_sub_workflow))
        .unwrap_or((workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT, Vec::new()))
}

pub(crate) fn serialize_step_config(
    item: &WorkflowExecutionStep,
) -> Result<Option<String>, String> {
    if item.step_type == "github_mcp" {
        item.github_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == "commit_push" {
        item.commit_push_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == "create_pull_request" {
        item.create_pr_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == "js_script" {
        let Some(ref cfg) = item.js_script_config else {
            return Ok(None);
        };
        serialize_script_config_with_failure_loop(cfg, item)
    } else if item.step_type == "js_install" {
        item.js_install_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == workflow_spec::STEP_TYPE_MAKEFILE {
        let Some(ref cfg) = item.makefile_config else {
            return Ok(None);
        };
        serialize_script_config_with_failure_loop(cfg, item)
    } else if item.step_type == workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION {
        item.update_pr_description_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == workflow_spec::STEP_TYPE_ISSUE_UPDATE {
        item.issue_update
            .as_ref()
            .map(|upd| {
                serde_json::to_string(&workflow_spec::IssueUpdateTaskConfig {
                    status: upd.status.clone(),
                    assign_to_me: upd.assign_to_me,
                    skip_if_failed: upd.skip_if_failed,
                    status_condition: upd.status_condition.clone(),
                    parent_step_key: String::new(),
                    provider: None,
                    issue_key: None,
                    assigned_user: None,
                    error: None,
                })
            })
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == workflow_spec::STEP_TYPE_SLACK_NOTIFICATION {
        item.slack_notification
            .as_ref()
            .map(|notif| {
                serde_json::to_string(&workflow_spec::SlackNotificationTaskConfig {
                    channel_id: notif.channel_id.clone(),
                    message_template: notif.message_template.clone(),
                    parent_step_key: String::new(),
                    sent_message: None,
                    workspace_name: None,
                })
            })
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == workflow_spec::STEP_TYPE_MERGEABILITY_CHECK {
        item.mergeability_check_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == "ai_agent" {
        item.agent_config
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|e| e.to_string())
    } else if item.step_type == "script"
        && (!item.failure_sub_workflow.is_empty()
            || item.retry_limit != workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT)
    {
        serialize_script_config_with_failure_loop(
            &serde_json::json!({ "command": item.command }),
            item,
        )
    } else {
        Ok(None)
    }
}

#[derive(Debug, Clone)]
pub(crate) struct PreparedSlackNotification {
    pub notify_key: String,
    pub title: String,
    pub channel_id: String,
    pub config_json: String,
}

#[derive(Debug, Clone)]
pub(crate) struct PreparedIssueUpdate {
    pub step_key: String,
    pub title: String,
    pub status: String,
    pub config_json: String,
}

#[derive(Debug, Clone)]
pub struct PreparedWorkflowStep {
    pub step_key: String,
    pub step_type: String,
    pub title: String,
    pub command: String,
    pub config_json: Option<String>,
    pub(crate) slack_notify: Option<PreparedSlackNotification>,
    pub(crate) issue_update: Option<PreparedIssueUpdate>,
}

pub fn prepare_workflow_steps(
    steps: &[WorkflowExecutionStep],
) -> Result<Vec<PreparedWorkflowStep>, String> {
    let mut prepared = Vec::with_capacity(steps.len());
    for item in steps {
        let config_json = serialize_step_config(item)?;
        let slack_notify = if item.step_type != workflow_spec::STEP_TYPE_SLACK_NOTIFICATION
            && let Some(ref notif) = item.slack_notification
        {
            let notify_key = format!("{}_notify", item.step_key);
            let notify_cfg = workflow_spec::SlackNotificationTaskConfig {
                channel_id: notif.channel_id.clone(),
                message_template: notif.message_template.clone(),
                parent_step_key: item.step_key.clone(),
                sent_message: None,
                workspace_name: None,
            };
            let notify_cfg_json = serde_json::to_string(&notify_cfg).map_err(|e| e.to_string())?;
            Some(PreparedSlackNotification {
                notify_key,
                title: format!("Slack → {}", notif.channel_id),
                channel_id: notif.channel_id.clone(),
                config_json: notify_cfg_json,
            })
        } else {
            None
        };
        let issue_update = if item.step_type != workflow_spec::STEP_TYPE_ISSUE_UPDATE
            && let Some(ref upd) = item.issue_update
        {
            let sub_key = format!("{}_issue_update", item.step_key);
            let task_cfg = workflow_spec::IssueUpdateTaskConfig {
                status: upd.status.clone(),
                assign_to_me: upd.assign_to_me,
                skip_if_failed: upd.skip_if_failed,
                status_condition: upd.status_condition.clone(),
                parent_step_key: item.step_key.clone(),
                provider: None,
                issue_key: None,
                assigned_user: None,
                error: None,
            };
            let upd_cfg_json = serde_json::to_string(&task_cfg).map_err(|e| e.to_string())?;
            Some(PreparedIssueUpdate {
                step_key: sub_key,
                title: format!("Issue → {}", upd.status.trim()),
                status: upd.status.clone(),
                config_json: upd_cfg_json,
            })
        } else {
            None
        };
        prepared.push(PreparedWorkflowStep {
            step_key: item.step_key.clone(),
            step_type: item.step_type.clone(),
            title: item.title.clone(),
            command: item.command.clone(),
            config_json,
            slack_notify,
            issue_update,
        });
    }
    Ok(prepared)
}

fn upsert_prepared_workflow_steps(
    conn: &rusqlite::Connection,
    task_id: i64,
    prepared: &[PreparedWorkflowStep],
) -> Result<Vec<tasks::TaskStep>, String> {
    let mut out = Vec::with_capacity(prepared.len());
    for item in prepared {
        let step = tasks::upsert_task_step_with_config(
            conn,
            task_id,
            &item.step_key,
            &item.step_type,
            &item.title,
            "pending",
            Some(&item.command),
            "",
            item.config_json.as_deref(),
            false,
            false,
        )?;
        out.push(step);

        if let Some(ref notify) = item.slack_notify {
            let notify_step = tasks::upsert_task_step_with_config(
                conn,
                task_id,
                &notify.notify_key,
                "slack_notification",
                &notify.title,
                "pending",
                Some(&notify.channel_id),
                "",
                Some(&notify.config_json),
                false,
                false,
            )?;
            out.push(notify_step);
        }

        if let Some(ref upd) = item.issue_update {
            let upd_step = tasks::upsert_task_step_with_config(
                conn,
                task_id,
                &upd.step_key,
                "issue_update",
                &upd.title,
                "pending",
                Some(&upd.status),
                "",
                Some(&upd.config_json),
                false,
                false,
            )?;
            out.push(upd_step);
        }
    }
    Ok(out)
}

pub fn start_workflow_steps_tx(
    conn: &mut rusqlite::Connection,
    task_id: i64,
    prepared: &[PreparedWorkflowStep],
) -> Result<Vec<tasks::TaskStep>, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let created_steps = upsert_prepared_workflow_steps(&tx, task_id, prepared)?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(created_steps)
}

pub fn retry_workflow_steps_tx(
    conn: &mut rusqlite::Connection,
    task_id: i64,
    prepared: &[PreparedWorkflowStep],
    step_keys: &[String],
) -> Result<Vec<tasks::TaskStep>, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let reset_steps = upsert_prepared_workflow_steps(&tx, task_id, prepared)?;
    telemetry::reset_steps_telemetry(&tx, task_id, step_keys).map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(reset_steps)
}

fn step_command_from_subtitle<F>(s: &tasks::TaskStep, default_summary: F) -> String
where
    F: FnOnce() -> String,
{
    s.subtitle
        .clone()
        .filter(|sub| !sub.trim().is_empty())
        .unwrap_or_else(default_summary)
}

fn parse_typed_step_config<T: serde::de::DeserializeOwned>(
    s: &tasks::TaskStep,
    step_type: &str,
) -> Result<T, String> {
    let raw = s
        .config_json
        .as_deref()
        .map(str::trim)
        .filter(|raw| !raw.is_empty())
        .ok_or_else(|| {
            format!(
                "Missing config_json for workflow step '{}' (type '{step_type}')",
                s.step_key
            )
        })?;
    serde_json::from_str::<T>(raw).map_err(|e| {
        format!(
            "Invalid config_json for workflow step '{}' (type '{step_type}'): {e}",
            s.step_key
        )
    })
}

fn build_github_mcp_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::GithubMcpStepConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || workflow_spec::format_github_mcp_summary(&cfg));
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: "github_mcp".to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: Some(cfg),
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification,
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn build_commit_push_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::CommitPushStepConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || workflow_spec::format_commit_push_summary(&cfg));
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: "commit_push".to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: Some(cfg),
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification,
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn build_create_pr_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::CreatePullRequestStepConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || workflow_spec::format_create_pr_summary(&cfg));
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: "create_pull_request".to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: Some(cfg),
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification,
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn build_js_script_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::JsScriptStepConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || workflow_spec::format_js_script_summary(&cfg));
    let (retry_limit, failure_sub_workflow) = parse_failure_loop_meta(s.config_json.as_deref());
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: "js_script".to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: Some(cfg),
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification,
        issue_update: None,
        retry_limit,
        failure_sub_workflow,
    }
}

fn build_js_install_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::JsInstallStepConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || workflow_spec::format_js_install_summary(&cfg));
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: "js_install".to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: Some(cfg),
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification,
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn build_makefile_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::MakefileStepConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || workflow_spec::format_makefile_summary(&cfg));
    let (retry_limit, failure_sub_workflow) = parse_failure_loop_meta(s.config_json.as_deref());
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: workflow_spec::STEP_TYPE_MAKEFILE.to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: Some(cfg),
        mergeability_check_config: None,
        slack_notification,
        issue_update: None,
        retry_limit,
        failure_sub_workflow,
    }
}

fn build_update_pr_description_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::UpdatePrDescriptionStepConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || {
        workflow_spec::format_update_pr_description_summary(&cfg)
    });
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION.to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: Some(cfg),
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification,
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn build_mergeability_check_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::MergeabilityCheckStepConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let target = if cfg.base_branch.trim().is_empty() {
        "main"
    } else {
        cfg.base_branch.trim()
    };
    let command = step_command_from_subtitle(s, || format!("Check mergeability with {target}"));
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: workflow_spec::STEP_TYPE_MERGEABILITY_CHECK.to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: Some(cfg),
        slack_notification,
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn build_ai_agent_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::AiAgentConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || workflow_spec::format_ai_agent_summary(&cfg));
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: "ai_agent".to_string(),
        title: s.title.clone(),
        command,
        agent_config: Some(cfg),
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification,
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn build_issue_update_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::IssueUpdateConfig,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    let command =
        step_command_from_subtitle(s, || workflow_spec::format_issue_update_summary(&cfg));
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: workflow_spec::STEP_TYPE_ISSUE_UPDATE.to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification,
        issue_update: Some(cfg),
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

pub(crate) fn is_sidekick_issue_update_step(s: &tasks::TaskStep) -> bool {
    if s.step_type != workflow_spec::STEP_TYPE_ISSUE_UPDATE {
        return false;
    }
    if s.step_key.ends_with("_issue_update") {
        return true;
    }
    s.config_json
        .as_deref()
        .and_then(|raw| serde_json::from_str::<workflow_spec::IssueUpdateTaskConfig>(raw).ok())
        .is_some_and(|cfg| !cfg.parent_step_key.trim().is_empty())
}

pub(crate) fn is_sidekick_slack_notification_step(s: &tasks::TaskStep) -> bool {
    if s.step_type != workflow_spec::STEP_TYPE_SLACK_NOTIFICATION {
        return false;
    }
    if s.step_key.ends_with("_notify") {
        return true;
    }
    s.config_json
        .as_deref()
        .and_then(|raw| {
            serde_json::from_str::<workflow_spec::SlackNotificationTaskConfig>(raw).ok()
        })
        .is_some_and(|cfg| !cfg.parent_step_key.trim().is_empty())
}

fn build_slack_notification_exec_step(
    s: &tasks::TaskStep,
    cfg: workflow_spec::SlackNotificationConfig,
) -> WorkflowExecutionStep {
    let command = step_command_from_subtitle(s, || format!("Slack → {}", cfg.channel_id));
    WorkflowExecutionStep {
        step_key: s.step_key.clone(),
        step_type: workflow_spec::STEP_TYPE_SLACK_NOTIFICATION.to_string(),
        title: s.title.clone(),
        command,
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification: Some(cfg),
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn reconstruct_workflow_execution_step(
    s: &tasks::TaskStep,
    slack_notification: Option<workflow_spec::SlackNotificationConfig>,
) -> Result<Option<WorkflowExecutionStep>, String> {
    match s.step_type.trim() {
        "github_mcp" => {
            let cfg =
                parse_typed_step_config::<workflow_spec::GithubMcpStepConfig>(s, "github_mcp")?;
            Ok(Some(build_github_mcp_exec_step(s, cfg, slack_notification)))
        }
        "commit_push" => {
            let cfg =
                parse_typed_step_config::<workflow_spec::CommitPushStepConfig>(s, "commit_push")?;
            Ok(Some(build_commit_push_exec_step(
                s,
                cfg,
                slack_notification,
            )))
        }
        "create_pull_request" => {
            let cfg = parse_typed_step_config::<workflow_spec::CreatePullRequestStepConfig>(
                s,
                "create_pull_request",
            )?;
            Ok(Some(build_create_pr_exec_step(s, cfg, slack_notification)))
        }
        "js_script" => {
            let cfg = parse_typed_step_config::<workflow_spec::JsScriptStepConfig>(s, "js_script")?;
            Ok(Some(build_js_script_exec_step(s, cfg, slack_notification)))
        }
        "js_install" => {
            let cfg =
                parse_typed_step_config::<workflow_spec::JsInstallStepConfig>(s, "js_install")?;
            Ok(Some(build_js_install_exec_step(s, cfg, slack_notification)))
        }
        workflow_spec::STEP_TYPE_MAKEFILE => {
            let cfg = parse_typed_step_config::<workflow_spec::MakefileStepConfig>(
                s,
                workflow_spec::STEP_TYPE_MAKEFILE,
            )?;
            Ok(Some(build_makefile_exec_step(s, cfg, slack_notification)))
        }
        workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION => {
            let cfg = parse_typed_step_config::<workflow_spec::UpdatePrDescriptionStepConfig>(
                s,
                workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION,
            )?;
            Ok(Some(build_update_pr_description_exec_step(
                s,
                cfg,
                slack_notification,
            )))
        }
        workflow_spec::STEP_TYPE_MERGEABILITY_CHECK => {
            let cfg = parse_typed_step_config::<workflow_spec::MergeabilityCheckStepConfig>(
                s,
                workflow_spec::STEP_TYPE_MERGEABILITY_CHECK,
            )?;
            Ok(Some(build_mergeability_check_exec_step(
                s,
                cfg,
                slack_notification,
            )))
        }
        "ai_agent" => {
            let cfg = parse_typed_step_config::<workflow_spec::AiAgentConfig>(s, "ai_agent")?;
            Ok(Some(build_ai_agent_exec_step(s, cfg, slack_notification)))
        }
        workflow_spec::STEP_TYPE_ISSUE_UPDATE => {
            let cfg = parse_typed_step_config::<workflow_spec::IssueUpdateConfig>(
                s,
                workflow_spec::STEP_TYPE_ISSUE_UPDATE,
            )?;
            Ok(Some(build_issue_update_exec_step(
                s,
                cfg,
                slack_notification,
            )))
        }
        workflow_spec::STEP_TYPE_SLACK_NOTIFICATION => {
            let cfg = parse_typed_step_config::<workflow_spec::SlackNotificationConfig>(
                s,
                workflow_spec::STEP_TYPE_SLACK_NOTIFICATION,
            )?;
            Ok(Some(build_slack_notification_exec_step(s, cfg)))
        }
        "script" | "" => {
            if let Some(raw) = s
                .config_json
                .as_deref()
                .map(str::trim)
                .filter(|r| !r.is_empty())
            {
                if let Ok(cfg) = serde_json::from_str::<workflow_spec::GithubMcpStepConfig>(raw) {
                    return Ok(Some(build_github_mcp_exec_step(s, cfg, slack_notification)));
                }
                if let Ok(cfg) = serde_json::from_str::<workflow_spec::CommitPushStepConfig>(raw) {
                    return Ok(Some(build_commit_push_exec_step(
                        s,
                        cfg,
                        slack_notification,
                    )));
                }
                if let Ok(cfg) = serde_json::from_str::<workflow_spec::AiAgentConfig>(raw) {
                    return Ok(Some(build_ai_agent_exec_step(s, cfg, slack_notification)));
                }
                if let Ok(cfg) =
                    serde_json::from_str::<workflow_spec::CreatePullRequestStepConfig>(raw)
                {
                    return Ok(Some(build_create_pr_exec_step(s, cfg, slack_notification)));
                }
                if let Ok(cfg) = serde_json::from_str::<workflow_spec::JsScriptStepConfig>(raw) {
                    return Ok(Some(build_js_script_exec_step(s, cfg, slack_notification)));
                }
                if let Ok(cfg) = serde_json::from_str::<workflow_spec::JsInstallStepConfig>(raw) {
                    return Ok(Some(build_js_install_exec_step(s, cfg, slack_notification)));
                }
                if let Ok(cfg) = serde_json::from_str::<workflow_spec::MakefileStepConfig>(raw) {
                    return Ok(Some(build_makefile_exec_step(s, cfg, slack_notification)));
                }
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(raw)
                    && let Some(cmd) = val
                        .get("command")
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|c| !c.is_empty())
                {
                    let (retry_limit, failure_sub_workflow) = parse_failure_loop_meta(Some(raw));
                    return Ok(Some(WorkflowExecutionStep {
                        step_key: s.step_key.clone(),
                        step_type: "script".to_string(),
                        title: s.title.clone(),
                        command: cmd.to_string(),
                        agent_config: None,
                        github_config: None,
                        commit_push_config: None,
                        create_pr_config: None,
                        update_pr_description_config: None,
                        js_script_config: None,
                        js_install_config: None,
                        makefile_config: None,
                        mergeability_check_config: None,
                        slack_notification,
                        issue_update: None,
                        retry_limit,
                        failure_sub_workflow,
                    }));
                }
            }

            let cmd = s.subtitle.as_deref().unwrap_or("").trim();
            if cmd.is_empty() {
                Ok(None)
            } else {
                Ok(Some(WorkflowExecutionStep {
                    step_key: s.step_key.clone(),
                    step_type: "script".to_string(),
                    title: s.title.clone(),
                    command: cmd.to_string(),
                    agent_config: None,
                    github_config: None,
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: None,
                    js_install_config: None,
                    makefile_config: None,
                    mergeability_check_config: None,
                    slack_notification,
                    issue_update: None,
                    retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                    failure_sub_workflow: Vec::new(),
                }))
            }
        }
        other => Err(format!(
            "Unsupported workflow step type '{other}' for step '{}'",
            s.step_key
        )),
    }
}

pub fn reconstruct_retry_workflow_steps(
    existing_steps: &[tasks::TaskStep],
    from_step_key: Option<&str>,
) -> Result<Vec<WorkflowExecutionStep>, String> {
    let mut notify_by_parent: HashMap<String, workflow_spec::SlackNotificationConfig> =
        HashMap::new();
    let mut issue_update_by_parent: HashMap<String, workflow_spec::IssueUpdateConfig> =
        HashMap::new();
    for s in existing_steps {
        if is_sidekick_slack_notification_step(s)
            && let Some(cfg) = s.config_json.as_deref().and_then(|raw| {
                serde_json::from_str::<workflow_spec::SlackNotificationTaskConfig>(raw).ok()
            })
            && !cfg.parent_step_key.trim().is_empty()
        {
            notify_by_parent.insert(
                cfg.parent_step_key,
                workflow_spec::SlackNotificationConfig {
                    channel_id: cfg.channel_id,
                    message_template: cfg.message_template,
                },
            );
        } else if is_sidekick_issue_update_step(s)
            && let Some(cfg) = s.config_json.as_deref().and_then(|raw| {
                serde_json::from_str::<workflow_spec::IssueUpdateTaskConfig>(raw).ok()
            })
            && !cfg.parent_step_key.trim().is_empty()
        {
            issue_update_by_parent.insert(
                cfg.parent_step_key,
                workflow_spec::IssueUpdateConfig {
                    status: cfg.status,
                    assign_to_me: cfg.assign_to_me,
                    skip_if_failed: cfg.skip_if_failed,
                    status_condition: cfg.status_condition,
                },
            );
        }
    }

    let branch_prefix = from_step_key.and_then(|key| {
        if (key.starts_with(STEP_REVIEW_PREFIX)
            || key.starts_with(STEP_MANUAL_PREFIX)
            || key.starts_with(STEP_CONFLICT_PREFIX)
            || key.starts_with(STEP_MERGED_PREFIX)
            || key.starts_with(STEP_ACTION_FAILURE_PREFIX))
            && let Some(pos) = key.find("_step_")
        {
            Some(&key[..pos + "_step_".len()])
        } else {
            None
        }
    });

    let workflow_steps: Vec<&tasks::TaskStep> = existing_steps
        .iter()
        .filter(|s| {
            if let Some(prefix) = branch_prefix {
                s.step_key.starts_with(prefix)
                    && !is_sidekick_slack_notification_step(s)
                    && !is_sidekick_issue_update_step(s)
                    && s.step_type != workflow_spec::STEP_TYPE_PR_REVIEW
                    && s.step_type != workflow_spec::STEP_TYPE_PR_MANUAL
                    && s.step_type != workflow_spec::STEP_TYPE_PR_CONFLICT
                    && s.step_type != workflow_spec::STEP_TYPE_PR_MERGED
                    && s.step_type != workflow_spec::STEP_TYPE_PR_ACTION_FAILURE
            } else {
                s.step_key.starts_with(STEP_WORKFLOW_PREFIX)
                    && !is_sidekick_slack_notification_step(s)
                    && !is_sidekick_issue_update_step(s)
            }
        })
        .collect();

    if workflow_steps.is_empty() {
        if let Some(key) = from_step_key {
            return Err(format!("Workflow step '{key}' not found for retry"));
        }
        return Ok(Vec::new());
    }

    let start_idx = if let Some(key) = from_step_key {
        workflow_steps
            .iter()
            .position(|s| s.step_key == key)
            .ok_or_else(|| format!("Workflow step '{key}' not found for retry"))?
    } else {
        workflow_steps
            .iter()
            .position(|s| s.status != "completed")
            .unwrap_or(0)
    };

    let mut to_run = Vec::with_capacity(workflow_steps.len() - start_idx);
    for s in &workflow_steps[start_idx..] {
        if let Some(mut step) =
            reconstruct_workflow_execution_step(s, notify_by_parent.get(&s.step_key).cloned())?
        {
            if step.step_type != workflow_spec::STEP_TYPE_ISSUE_UPDATE {
                step.issue_update = issue_update_by_parent.get(&s.step_key).cloned();
            }
            to_run.push(step);
        }
    }
    Ok(to_run)
}

struct QueuedReviewExecution {
    worktree_path: String,
    steps: Vec<WorkflowExecutionStep>,
}

struct TaskReviewQueueState {
    running: bool,
    pending: VecDeque<QueuedReviewExecution>,
}

/// Per-task FIFO queue ensuring concurrent PR review sub-workflows on the same worktree
/// execute sequentially in chronological order without git/file races.
#[derive(Default)]
pub struct ReviewExecutionQueue {
    by_task: Mutex<HashMap<i64, TaskReviewQueueState>>,
}

impl ReviewExecutionQueue {
    pub fn new() -> Self {
        Self {
            by_task: Mutex::new(HashMap::new()),
        }
    }

    fn enqueue(&self, task_id: i64, item: QueuedReviewExecution) -> bool {
        let mut map = self.by_task.lock().unwrap_or_else(|e| e.into_inner());
        let state = map.entry(task_id).or_insert_with(|| TaskReviewQueueState {
            running: false,
            pending: VecDeque::new(),
        });
        state.pending.push_back(item);
        if !state.running {
            state.running = true;
            true
        } else {
            false
        }
    }

    fn pop_next(&self, task_id: i64) -> Option<QueuedReviewExecution> {
        let mut map = self.by_task.lock().unwrap_or_else(|e| e.into_inner());
        let next = map.get_mut(&task_id).and_then(|s| s.pending.pop_front());
        if next.is_none() {
            map.remove(&task_id);
        }
        next
    }
}

/// Finds the task's `create_pull_request` step and its configured review sub-workflow steps.
pub fn find_task_pr_step_sub_workflow(
    steps: &[tasks::TaskStep],
) -> Option<(String, Vec<workflow_spec::WorkflowStepInput>)> {
    for step in steps {
        if step.step_type != "create_pull_request"
            || !step.step_key.starts_with(STEP_WORKFLOW_PREFIX)
        {
            continue;
        }
        let Some(raw) = step.config_json.as_deref() else {
            continue;
        };
        if let Ok(cfg) = serde_json::from_str::<workflow_spec::CreatePullRequestStepConfig>(raw)
            && !cfg.review_sub_workflow.is_empty()
        {
            return Some((step.step_key.clone(), cfg.review_sub_workflow));
        }
    }
    None
}

/// Finds the task's `create_pull_request` step (matching `step_key` when provided) and its
/// configured manual sub-workflows.
pub fn find_task_pr_step_manual_sub_workflows(
    steps: &[tasks::TaskStep],
    step_key: Option<&str>,
) -> Option<(String, Vec<workflow_spec::ManualSubWorkflowConfig>)> {
    let target_key = step_key.map(str::trim).filter(|s| !s.is_empty());
    for step in steps {
        if step.step_type != "create_pull_request"
            || !step.step_key.starts_with(STEP_WORKFLOW_PREFIX)
        {
            continue;
        }
        if let Some(expected) = target_key
            && step.step_key != expected
        {
            continue;
        }
        let Some(raw) = step.config_json.as_deref() else {
            continue;
        };
        if let Ok(cfg) = serde_json::from_str::<workflow_spec::CreatePullRequestStepConfig>(raw)
            && !cfg.manual_sub_workflows.is_empty()
        {
            return Some((step.step_key.clone(), cfg.manual_sub_workflows));
        }
    }
    None
}

/// Finds the task's `create_pull_request` step and its configured conflict sub-workflow steps
/// along with its configured `base_branch`.
pub fn find_task_pr_step_conflict_sub_workflow(
    steps: &[tasks::TaskStep],
) -> Option<(
    String,
    Option<String>,
    Vec<workflow_spec::WorkflowStepInput>,
)> {
    for step in steps {
        if step.step_type != "create_pull_request"
            || !step.step_key.starts_with(STEP_WORKFLOW_PREFIX)
        {
            continue;
        }
        let Some(raw) = step.config_json.as_deref() else {
            continue;
        };
        if let Ok(cfg) = serde_json::from_str::<workflow_spec::CreatePullRequestStepConfig>(raw)
            && !cfg.conflict_sub_workflow.is_empty()
        {
            return Some((
                step.step_key.clone(),
                cfg.base_branch,
                cfg.conflict_sub_workflow,
            ));
        }
    }
    None
}

/// Finds the task's `create_pull_request` step and its configured merged sub-workflow steps
/// along with its configured `base_branch`.
pub fn find_task_pr_step_merged_sub_workflow(
    steps: &[tasks::TaskStep],
) -> Option<(
    String,
    Option<String>,
    Vec<workflow_spec::WorkflowStepInput>,
)> {
    for step in steps {
        if step.step_type != "create_pull_request"
            || !step.step_key.starts_with(STEP_WORKFLOW_PREFIX)
        {
            continue;
        }
        let Some(raw) = step.config_json.as_deref() else {
            continue;
        };
        if let Ok(cfg) = serde_json::from_str::<workflow_spec::CreatePullRequestStepConfig>(raw)
            && !cfg.merged_sub_workflow.is_empty()
        {
            return Some((
                step.step_key.clone(),
                cfg.base_branch,
                cfg.merged_sub_workflow,
            ));
        }
    }
    None
}

/// Finds the task's `create_pull_request` step and its configured GitHub Action failure sub-workflow.
pub fn find_task_pr_step_action_failure_sub_workflow(
    steps: &[tasks::TaskStep],
) -> Option<(String, workflow_spec::ActionFailureSubWorkflowConfig)> {
    for step in steps {
        if step.step_type != "create_pull_request"
            || !step.step_key.starts_with(STEP_WORKFLOW_PREFIX)
        {
            continue;
        }
        let Some(raw) = step.config_json.as_deref() else {
            continue;
        };
        if let Ok(cfg) = serde_json::from_str::<workflow_spec::CreatePullRequestStepConfig>(raw)
            && let Some(af) = cfg.action_failure_sub_workflow
            && !af.watched_workflows.is_empty()
            && !af.steps.is_empty()
        {
            return Some((step.step_key.clone(), af));
        }
    }
    None
}

fn next_manual_run_id(existing_steps: &[tasks::TaskStep]) -> i64 {
    let max_id = existing_steps
        .iter()
        .filter_map(|s| s.step_key.strip_prefix(STEP_MANUAL_PREFIX))
        .filter_map(|rest| rest.split("_step_").next())
        .filter_map(|id_str| id_str.parse::<i64>().ok())
        .max()
        .unwrap_or(0);
    max_id + 1
}

fn build_sub_workflow_execution_step<F, G>(
    step_key: String,
    idx: usize,
    step: &workflow_spec::WorkflowStepInput,
    render: &F,
    render_ai_prompt: &G,
) -> WorkflowExecutionStep
where
    F: Fn(&str) -> String,
    G: Fn(&str) -> String,
{
    let fallback_title = match step.step_type.as_str() {
        "ai_agent" => format!("AI Agent {}", idx + 1),
        "github_mcp" => format!("GitHub MCP {}", idx + 1),
        "commit_push" => format!("Commit & Push {}", idx + 1),
        "js_script" => format!("JS Script {}", idx + 1),
        "js_install" => format!("JS Install {}", idx + 1),
        workflow_spec::STEP_TYPE_MAKEFILE => format!("Makefile {}", idx + 1),
        workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION => {
            format!("Update PR Description {}", idx + 1)
        }
        workflow_spec::STEP_TYPE_ISSUE_UPDATE => format!("Issue Update {}", idx + 1),
        workflow_spec::STEP_TYPE_SLACK_NOTIFICATION => format!("Slack Notification {}", idx + 1),
        _ => format!("Script {}", idx + 1),
    };
    let title = step
        .label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or(fallback_title);

    let agent_config = step.config.clone().map(|mut c| {
        c.prompt = render_ai_prompt(&c.prompt);
        c
    });
    let github_config = step.github_config.clone().map(|mut c| {
        c.title = c.title.map(|t| render(&t));
        c.body = c.body.map(|b| render(&b));
        c
    });
    let commit_push_config = step.commit_push_config.clone().map(|mut c| {
        c.message_template = render(&c.message_template);
        c.summary_prompt = c.summary_prompt.map(|p| render(&p));
        c
    });
    let js_script_config = step.js_script_config.clone().map(|mut c| {
        c.args = render(&c.args);
        c
    });
    let js_install_config = step.js_install_config.clone().map(|mut c| {
        c.args = render(&c.args);
        c
    });
    let makefile_config = step.makefile_config.clone().map(|mut c| {
        c.args = render(&c.args);
        c
    });
    let update_pr_description_config = step.update_pr_description_config.clone().map(|mut c| {
        c.prompt = render(&c.prompt);
        c
    });
    let slack_notification = step.slack_notification.clone().map(|mut n| {
        n.message_template = render(&n.message_template);
        n
    });
    let command = if step.step_type == "script" {
        render(&step.command)
    } else {
        step.command.clone()
    };

    WorkflowExecutionStep {
        step_key,
        step_type: step.step_type.clone(),
        title,
        command,
        agent_config,
        github_config,
        commit_push_config,
        create_pr_config: None,
        update_pr_description_config,
        js_script_config,
        js_install_config,
        makefile_config,
        mergeability_check_config: None,
        slack_notification,
        issue_update: step.issue_update.clone(),
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

/// Converts configured `failure_sub_workflow` step inputs into execution steps for a failed script attempt,
/// rendering `{script_output}` into AI Agent step prompts.
pub fn build_failure_sub_workflow_execution_steps(
    parent_step_key: &str,
    _task: &tasks::Task,
    script_output: &str,
    sub_steps: &[workflow_spec::WorkflowStepInput],
) -> Vec<WorkflowExecutionStep> {
    let render = |tpl: &str| tpl.to_string();
    let render_ai = |tpl: &str| render_script_output_placeholders(tpl, script_output);
    sub_steps
        .iter()
        .enumerate()
        .map(|(idx, step)| {
            build_sub_workflow_execution_step(
                failure_sub_step_key(parent_step_key, idx + 1),
                idx,
                step,
                &render,
                &render_ai,
            )
        })
        .collect()
}

/// Converts configured manual sub-workflow step inputs into execution steps for a triggered run,
/// passing the submitted `prompt` as `{prompt}` context to every step.
pub fn build_manual_sub_workflow_execution_steps(
    manual_run_id: i64,
    _task: &tasks::Task,
    prompt: &str,
    sub_steps: &[workflow_spec::WorkflowStepInput],
) -> Vec<WorkflowExecutionStep> {
    let render = |tpl: &str| render_manual_prompt_placeholders(tpl, prompt);
    sub_steps
        .iter()
        .enumerate()
        .map(|(idx, step)| {
            build_sub_workflow_execution_step(
                manual_step_key(manual_run_id, idx + 1),
                idx,
                step,
                &render,
                &render,
            )
        })
        .collect()
}

/// Converts configured `review_sub_workflow` step inputs into execution steps for a specific PR review,
/// rendering review placeholders into prompts, commands, and templates.
pub fn build_review_sub_workflow_execution_steps(
    github_review_id: i64,
    review: &workflow_spec::PrReviewStepConfig,
    sub_steps: &[workflow_spec::WorkflowStepInput],
) -> Vec<WorkflowExecutionStep> {
    let render = |tpl: &str| render_pr_review_placeholders(tpl, review);
    sub_steps
        .iter()
        .enumerate()
        .map(|(idx, step)| {
            build_sub_workflow_execution_step(
                review_step_key(github_review_id, idx + 1),
                idx,
                step,
                &render,
                &render,
            )
        })
        .collect()
}

/// Converts configured `conflict_sub_workflow` step inputs into execution steps for a PR conflict run,
/// rendering `{conflict_context}`, and appends an automatic mergeability check step.
pub fn build_conflict_sub_workflow_execution_steps(
    conflict_run_id: i64,
    _task: &tasks::Task,
    conflict: &workflow_spec::PrConflictStepConfig,
    sub_steps: &[workflow_spec::WorkflowStepInput],
) -> Vec<WorkflowExecutionStep> {
    let render = |tpl: &str| render_pr_conflict_placeholders(tpl, conflict);
    let mut steps: Vec<WorkflowExecutionStep> = sub_steps
        .iter()
        .enumerate()
        .map(|(idx, step)| {
            build_sub_workflow_execution_step(
                conflict_step_key(conflict_run_id, idx + 1),
                idx,
                step,
                &render,
                &render,
            )
        })
        .collect();

    let target_label = if conflict.base_branch.trim().is_empty() {
        "main"
    } else {
        conflict.base_branch.trim()
    };
    steps.push(WorkflowExecutionStep {
        step_key: conflict_step_key(conflict_run_id, sub_steps.len() + 1),
        step_type: workflow_spec::STEP_TYPE_MERGEABILITY_CHECK.to_string(),
        title: "Mergeability Check".to_string(),
        command: format!("Check mergeability with {target_label}"),
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: Some(workflow_spec::MergeabilityCheckStepConfig {
            base_branch: conflict.base_branch.clone(),
            head_branch: conflict.head_branch.clone(),
            pr_url: conflict.pr_url.clone(),
        }),
        slack_notification: None,
        issue_update: None,
        retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    });
    steps
}

/// Converts configured `merged_sub_workflow` step inputs into execution steps for a merged PR run,
/// rendering PR merge placeholders (`{pr_url}`, `{pr_number}`, `{pr_title}`, `{base_branch}`,
/// `{head_branch}`).
pub fn build_merged_sub_workflow_execution_steps(
    merged_run_id: i64,
    _task: &tasks::Task,
    merged: &workflow_spec::PrMergedStepConfig,
    sub_steps: &[workflow_spec::WorkflowStepInput],
) -> Vec<WorkflowExecutionStep> {
    let render = |tpl: &str| render_pr_merged_placeholders(tpl, merged);
    sub_steps
        .iter()
        .enumerate()
        .map(|(idx, step)| {
            build_sub_workflow_execution_step(
                merged_step_key(merged_run_id, idx + 1),
                idx,
                step,
                &render,
                &render,
            )
        })
        .collect()
}

/// Converts configured `action_failure_sub_workflow` step inputs into execution steps for a
/// failed or cancelled GitHub Action run.
pub fn build_action_failure_sub_workflow_execution_steps(
    action_failure_run_id: i64,
    _task: &tasks::Task,
    action_failure: &workflow_spec::PrActionFailureStepConfig,
    sub_steps: &[workflow_spec::WorkflowStepInput],
) -> Vec<WorkflowExecutionStep> {
    let render = |tpl: &str| render_pr_action_failure_placeholders(tpl, action_failure);
    sub_steps
        .iter()
        .enumerate()
        .map(|(idx, step)| {
            build_sub_workflow_execution_step(
                action_failure_step_key(action_failure_run_id, idx + 1),
                idx,
                step,
                &render,
                &render,
            )
        })
        .collect()
}

fn sub_workflow_event_descriptor(step_key: &str) -> Option<(&'static str, &'static str, String)> {
    let (step_type, event_prefix) = if step_key.starts_with(STEP_REVIEW_PREFIX) {
        (
            workflow_spec::STEP_TYPE_PR_REVIEW,
            CODE_REVIEW_EVENT_KEY_PREFIX,
        )
    } else if step_key.starts_with(STEP_CONFLICT_PREFIX) {
        (
            workflow_spec::STEP_TYPE_PR_CONFLICT,
            PR_CONFLICT_EVENT_KEY_PREFIX,
        )
    } else if step_key.starts_with(STEP_MERGED_PREFIX) {
        (
            workflow_spec::STEP_TYPE_PR_MERGED,
            PR_MERGED_EVENT_KEY_PREFIX,
        )
    } else if step_key.starts_with(STEP_ACTION_FAILURE_PREFIX) {
        (
            workflow_spec::STEP_TYPE_PR_ACTION_FAILURE,
            PR_ACTION_FAILURE_EVENT_KEY_PREFIX,
        )
    } else if step_key.starts_with(STEP_MANUAL_PREFIX) {
        (workflow_spec::STEP_TYPE_PR_MANUAL, MANUAL_EVENT_KEY_PREFIX)
    } else {
        return None;
    };
    let (prefix, _) = step_key.split_once("_step_")?;
    Some((step_type, event_prefix, format!("{prefix}_step_0")))
}

#[derive(Clone)]
pub struct WorkflowRunner {
    pub repo: Arc<dyn WorkflowRepo>,
    pub events: Arc<dyn WorkflowEventSink>,
    pub log_flusher: Option<Arc<StepLogFlusher>>,
    pub terminal: Arc<dyn TerminalSpawner>,
    pub llm: Arc<dyn LlmCompleter>,
    pub pr_refresh: Arc<dyn PrRefreshTrigger>,
    pub mcp: Arc<dyn WorkflowMcpBridge>,
    pub hooks: Arc<dyn ClaudeHooksPreparer>,
    pub review_queue: Arc<ReviewExecutionQueue>,
    pub process_registry: Arc<crate::process_registry::ProcessRegistry>,
    pub sleep_inhibitor: Option<Arc<crate::os::SleepInhibitor>>,
}

impl WorkflowRunner {
    pub(crate) fn acquire_sleep_guard(&self) -> Option<crate::os::WorkflowSleepGuard> {
        self.sleep_inhibitor
            .as_ref()
            .map(crate::os::SleepInhibitor::acquire_run)
    }

    pub(crate) fn emit_step_updated(&self, task_id: i64, step: tasks::TaskStep) {
        self.events
            .emit_step_updated(TaskStepUpdatedEvent { task_id, step });
    }

    pub(crate) fn discard_steps<R, F>(&self, task_id: i64, step_keys: Option<&[String]>, op: F) -> R
    where
        F: FnOnce() -> R,
    {
        if let Some(ref flusher) = self.log_flusher {
            flusher.discard_steps_and_run(task_id, step_keys, op)
        } else {
            op()
        }
    }

    pub(crate) fn emit_and_append_log(&self, task_id: i64, step_key: &str, chunk: &str) {
        if chunk.is_empty() {
            return;
        }
        if let Some(ref flusher) = self.log_flusher {
            let outcome = flusher.buffer().push(task_id, step_key, chunk);
            self.events.emit_step_log(TaskStepLogEvent {
                task_id,
                step_key: step_key.to_string(),
                chunk: chunk.to_string(),
            });
            if outcome == PushOutcome::FlushNeeded {
                let _ = flusher.flush_step(task_id, step_key);
            }
            return;
        }
        let _ = self.repo.append_task_step_logs_batch(&[(
            task_id,
            step_key.to_string(),
            chunk.to_string(),
        )]);
        self.events.emit_step_log(TaskStepLogEvent {
            task_id,
            step_key: step_key.to_string(),
            chunk: chunk.to_string(),
        });
    }

    pub(crate) fn finish_step(
        &self,
        task_id: i64,
        step_key: &str,
        status: &str,
        subtitle: Option<&str>,
    ) {
        let result = if let Some(ref flusher) = self.log_flusher {
            flusher.with_flushed_step(task_id, step_key, |pending| {
                self.repo
                    .finish_task_step_with_pending_log(task_id, step_key, pending, status, subtitle)
            })
        } else {
            self.repo
                .finish_task_step_with_pending_log(task_id, step_key, None, status, subtitle)
        };
        if let Ok(step) = result {
            if Self::should_record_step_on_blackboard(&step) {
                self.record_completed_step_on_blackboard(task_id, &step);
            }
            self.emit_step_updated(task_id, step);
        }
    }

    /// Initializes the `project_setup` step for a task and spawns the install command in the background.
    pub fn start_project_setup(
        &self,
        task_id: i64,
        worktree_path: String,
    ) -> Result<tasks::TaskStep, String> {
        let dir = Path::new(&worktree_path);
        let Some(pm) = projects::detect_package_manager(dir) else {
            let step_keys = [STEP_PROJECT_SETUP.to_string()];
            let step = self.discard_steps(task_id, Some(&step_keys), || {
                self.repo.upsert_task_step_with_config(
                    task_id,
                    STEP_PROJECT_SETUP,
                    "script",
                    "Project setup",
                    "skipped",
                    Some("No package.json detected"),
                    "No package.json found in worktree; skipping dependency installation.\n",
                    None,
                    true,
                    true,
                )
            })?;
            self.emit_step_updated(task_id, step.clone());
            return Ok(step);
        };

        let cmd_label = pm.command_str();
        let header_log = format!("$ {cmd_label}  (cwd: {worktree_path})\n\n");

        let step_keys = [STEP_PROJECT_SETUP.to_string()];
        let step = self.discard_steps(task_id, Some(&step_keys), || {
            self.repo.upsert_task_step_with_config(
                task_id,
                STEP_PROJECT_SETUP,
                "script",
                "Project setup",
                "in_progress",
                Some(cmd_label),
                &header_log,
                None,
                true,
                false,
            )
        })?;

        self.emit_step_updated(task_id, step.clone());

        let runner = self.clone();
        let sleep_guard = self.acquire_sleep_guard();
        std::thread::spawn(move || {
            let _sleep_guard = sleep_guard;
            run_shell_command_for_step(
                &runner,
                task_id,
                STEP_PROJECT_SETUP,
                &worktree_path,
                cmd_label,
            );
        });

        Ok(step)
    }

    /// Initializes all workflow steps as `pending` and runs them sequentially (fail-fast).
    pub fn start_workflow_steps(
        &self,
        task_id: i64,
        worktree_path: String,
        steps: Vec<WorkflowExecutionStep>,
    ) -> Result<Vec<tasks::TaskStep>, String> {
        if steps.is_empty() {
            return Ok(Vec::new());
        }

        let prepared = prepare_workflow_steps(&steps)?;
        let mut discard_keys: Vec<String> = Vec::with_capacity(prepared.len() * 2);
        for item in &prepared {
            discard_keys.push(item.step_key.clone());
            if let Some(ref notify) = item.slack_notify {
                discard_keys.push(notify.notify_key.clone());
            }
        }
        let created_steps = self.discard_steps(task_id, Some(&discard_keys), || {
            self.repo.start_workflow_steps_tx(task_id, &prepared)
        })?;

        for step in &created_steps {
            self.emit_step_updated(task_id, step.clone());
        }

        let _ = self.load_or_init_blackboard(task_id, &worktree_path);

        let runner = self.clone();
        let sleep_guard = self.acquire_sleep_guard();
        std::thread::spawn(move || {
            let _sleep_guard = sleep_guard;
            runner.execute_workflow_sequence_inner(task_id, &worktree_path, steps);
        });

        Ok(created_steps)
    }

    /// Retries a task's workflow starting from `from_step_key` (or the first non-completed step).
    pub fn retry_workflow_steps(
        &self,
        task_id: i64,
        worktree_path: String,
        from_step_key: Option<String>,
    ) -> Result<Vec<tasks::TaskStep>, String> {
        let existing_steps = self.repo.list_task_steps(task_id)?;

        let to_run = reconstruct_retry_workflow_steps(&existing_steps, from_step_key.as_deref())?;
        if to_run.is_empty() {
            let has_workflow_steps = existing_steps.iter().any(|s| {
                s.step_key.starts_with(STEP_WORKFLOW_PREFIX)
                    && s.step_type != "slack_notification"
                    && !is_sidekick_issue_update_step(s)
            });
            if !has_workflow_steps {
                let step = self.start_project_setup(task_id, worktree_path)?;
                return Ok(vec![step]);
            }
            return Ok(Vec::new());
        }

        let prepared = prepare_workflow_steps(&to_run)?;
        let step_keys: Vec<String> = to_run.iter().map(|s| s.step_key.clone()).collect();
        let mut discard_keys: Vec<String> = Vec::with_capacity(prepared.len() * 2);
        for item in &prepared {
            discard_keys.push(item.step_key.clone());
            if let Some(ref notify) = item.slack_notify {
                discard_keys.push(notify.notify_key.clone());
            }
        }
        let reset_steps = self.discard_steps(task_id, Some(&discard_keys), || {
            self.repo
                .retry_workflow_steps_tx(task_id, &prepared, &step_keys)
        })?;

        for step in &reset_steps {
            self.emit_step_updated(task_id, step.clone());
        }

        let is_branch_retry = from_step_key.as_deref().is_some_and(|k| {
            k.starts_with(STEP_REVIEW_PREFIX)
                || k.starts_with(STEP_MANUAL_PREFIX)
                || k.starts_with(STEP_CONFLICT_PREFIX)
        });
        if is_branch_retry {
            self.enqueue_review_execution(task_id, worktree_path, to_run);
        } else {
            let runner = self.clone();
            let sleep_guard = self.acquire_sleep_guard();
            std::thread::spawn(move || {
                let _sleep_guard = sleep_guard;
                runner.execute_workflow_sequence_inner(task_id, &worktree_path, to_run);
            });
        }

        Ok(reset_steps)
    }

    pub fn retry_slack_notification(
        &self,
        task_id: i64,
        step_key: String,
    ) -> Result<tasks::TaskStep, String> {
        let (notify_step, parent_step, notif) =
            prepare_slack_notification_retry(self, task_id, &step_key)?;

        let runner = self.clone();
        std::thread::spawn(move || {
            run_slack_notification_sidekick(
                &runner,
                task_id,
                &parent_step.step_key,
                &parent_step.step_type,
                &parent_step.title,
                &notif,
            );
        });

        Ok(notify_step)
    }

    pub fn retry_issue_update(
        &self,
        task_id: i64,
        step_key: String,
    ) -> Result<tasks::TaskStep, String> {
        let prepared =
            super::issue_update_step::prepare_issue_update_retry(self, task_id, &step_key)?;
        let runner = self.clone();
        match prepared {
            PreparedIssueUpdateRetry::Sidekick {
                issue_update_step,
                parent_step,
                config,
            } => {
                std::thread::spawn(move || {
                    let _ = super::issue_update_step::run_issue_update_sidekick(
                        &runner,
                        task_id,
                        &parent_step.step_key,
                        &parent_step.status,
                        &config,
                    );
                });
                Ok(issue_update_step)
            }
            PreparedIssueUpdateRetry::Standalone {
                issue_update_step,
                reference_status,
                config,
            } => {
                let key = issue_update_step.step_key.clone();
                let title = issue_update_step.title.clone();
                std::thread::spawn(move || {
                    let _ = run_standalone_issue_update_step(
                        &runner,
                        task_id,
                        &key,
                        &title,
                        &reference_status,
                        &config,
                    );
                });
                Ok(issue_update_step)
            }
        }
    }

    /// Starts a PR review sub-workflow execution for a detected GitHub review.
    ///
    /// - Deduplicates atomically using `(task_id, "review_<github_review_id>_step_0")`.
    /// - Auto-generates the review step (`step_type = "pr_review"`) and initializes configured
    ///   sub-workflow steps (`review_<github_review_id>_step_1..N`).
    /// - Enqueues execution into the per-task FIFO queue so concurrent reviews on the same PR
    ///   run sequentially without worktree races, and failures in one review do not block others.
    ///
    /// Returns `Ok(true)` if a new sub-workflow was started/enqueued, or `Ok(false)` if skipped
    /// (already processed, archived task, or no sub-workflow configured on the PR step).
    pub fn start_pr_review_sub_workflow(
        &self,
        task_id: i64,
        mut review: workflow_spec::PrReviewStepConfig,
    ) -> Result<bool, String> {
        let Some(task) = self.repo.get_task(task_id)? else {
            return Ok(false);
        };
        if task.archived_at.is_some() || task.worktree_path.trim().is_empty() {
            return Ok(false);
        }

        let existing_steps = self.repo.list_task_steps(task_id)?;
        let Some((parent_step_key, sub_step_inputs)) =
            find_task_pr_step_sub_workflow(&existing_steps)
        else {
            return Ok(false);
        };
        review.parent_step_key = parent_step_key;

        let review_step_key_0 = review_step_key(review.github_review_id, 0);
        let review_type_label = workflow_spec::format_review_type_label(&review.review_type);
        let comment_noun = if review.comment_count == 1 {
            "comment"
        } else {
            "comments"
        };
        let title = format!("PR Review · @{}", review.reviewer_login);
        let subtitle = format!(
            "{} {} · {}",
            review.comment_count, comment_noun, review_type_label
        );
        let logs = format_pr_review_comments_markdown(&review);
        let config_json = serde_json::to_string(&review).map_err(|e| e.to_string())?;

        let Some(review_step) = self.repo.try_insert_pr_review_step(
            task_id,
            &review_step_key_0,
            &title,
            Some(&subtitle),
            &logs,
            &config_json,
            review.submitted_at.as_deref(),
        )?
        else {
            // Already processed review; skip.
            return Ok(false);
        };

        self.emit_step_updated(task_id, review_step);
        self.record_pr_review_event_on_blackboard(task_id, &task.worktree_path, &logs);

        let sub_steps = build_review_sub_workflow_execution_steps(
            review.github_review_id,
            &review,
            &sub_step_inputs,
        );
        let prepared = prepare_workflow_steps(&sub_steps)?;
        let mut discard_keys: Vec<String> = Vec::with_capacity(prepared.len() * 2);
        for item in &prepared {
            discard_keys.push(item.step_key.clone());
            if let Some(ref notify) = item.slack_notify {
                discard_keys.push(notify.notify_key.clone());
            }
        }
        let created_steps = self.discard_steps(task_id, Some(&discard_keys), || {
            self.repo.start_workflow_steps_tx(task_id, &prepared)
        })?;
        for step in &created_steps {
            self.emit_step_updated(task_id, step.clone());
        }

        self.enqueue_review_execution(task_id, task.worktree_path, sub_steps);

        Ok(true)
    }

    /// Starts a PR conflict sub-workflow execution when merge conflicts are detected on a PR commit.
    ///
    /// - Deduplicates atomically by `(task_id, head_sha)` using `try_insert_pr_conflict_step`.
    /// - Auto-generates the conflict entry step (`conflict_<run_id>_step_0`, `step_type = "pr_conflict"`),
    ///   initializes configured sub-steps (`conflict_<run_id>_step_1..N`), and appends an automatic
    ///   `mergeability_check` step (`conflict_<run_id>_step_<N+1>`).
    /// - Enqueues execution into the per-task FIFO queue so sub-workflows execute sequentially.
    pub fn start_pr_conflict_sub_workflow(
        &self,
        task_id: i64,
        mut conflict: workflow_spec::PrConflictStepConfig,
    ) -> Result<bool, String> {
        let Some(task) = self.repo.get_task(task_id)? else {
            return Ok(false);
        };
        if task.archived_at.is_some() || task.worktree_path.trim().is_empty() {
            return Ok(false);
        }
        if conflict.head_sha.trim().is_empty() {
            return Ok(false);
        }

        let existing_steps = self.repo.list_task_steps(task_id)?;
        let Some((parent_step_key, pr_base_branch, sub_step_inputs)) =
            find_task_pr_step_conflict_sub_workflow(&existing_steps)
        else {
            return Ok(false);
        };

        conflict.parent_step_key = parent_step_key;
        conflict.head_sha = conflict.head_sha.trim().to_string();
        if conflict.base_branch.trim().is_empty() {
            conflict.base_branch = pr_base_branch
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("main")
                .to_string();
        }
        if conflict.head_branch.trim().is_empty() {
            conflict.head_branch = task.worktree_name.clone();
        }
        if conflict.pr_url.trim().is_empty() {
            conflict.pr_url = task.pr_url.clone().unwrap_or_default();
        }

        let short_sha: String = conflict.head_sha.chars().take(7).collect();
        let title = format!("Merge Conflict · {}", conflict.base_branch.trim());
        let subtitle = format!("{} · {}", conflict.base_branch.trim(), short_sha);
        let logs = format_pr_conflict_context(&conflict);

        let Some((run_id, conflict_step)) = self.repo.try_insert_pr_conflict_step(
            task_id,
            conflict.clone(),
            &title,
            Some(&subtitle),
            &logs,
        )?
        else {
            return Ok(false);
        };

        conflict.conflict_run_id = run_id;
        self.emit_step_updated(task_id, conflict_step);
        let conflicting_files =
            match git::check_mergeability(&task.worktree_path, Some(&conflict.base_branch)) {
                Ok(outcome) if !outcome.mergeable => outcome.conflicting_files,
                _ => Vec::new(),
            };
        let conflict_status = format_pr_conflict_status(&conflict, &conflicting_files);
        self.record_pr_conflict_event_on_blackboard(
            task_id,
            &task.worktree_path,
            conflict.base_branch.trim(),
            &conflict_status,
        );

        let sub_steps =
            build_conflict_sub_workflow_execution_steps(run_id, &task, &conflict, &sub_step_inputs);
        let prepared = prepare_workflow_steps(&sub_steps)?;
        let mut discard_keys: Vec<String> = Vec::with_capacity(prepared.len() * 2);
        for item in &prepared {
            discard_keys.push(item.step_key.clone());
            if let Some(ref notify) = item.slack_notify {
                discard_keys.push(notify.notify_key.clone());
            }
        }
        let created_steps = self.discard_steps(task_id, Some(&discard_keys), || {
            self.repo.start_workflow_steps_tx(task_id, &prepared)
        })?;
        for step in &created_steps {
            self.emit_step_updated(task_id, step.clone());
        }

        self.enqueue_review_execution(task_id, task.worktree_path, sub_steps);

        Ok(true)
    }

    /// Starts a PR merged sub-workflow execution when a tracked pull request enters the merged state.
    ///
    /// - Deduplicates atomically per `(task_id, pr_url)` using `try_insert_pr_merged_step`.
    /// - Auto-generates the merged entry step (`merged_<run_id>_step_0`, `step_type = "pr_merged"`)
    ///   and initializes configured sub-steps (`merged_<run_id>_step_1..N`).
    /// - Enqueues execution into the per-task FIFO queue so sub-workflows execute sequentially.
    pub fn start_pr_merged_sub_workflow(
        &self,
        task_id: i64,
        mut merged: workflow_spec::PrMergedStepConfig,
    ) -> Result<bool, String> {
        let Some(task) = self.repo.get_task(task_id)? else {
            return Ok(false);
        };
        if task.archived_at.is_some() || task.worktree_path.trim().is_empty() {
            return Ok(false);
        }

        let existing_steps = self.repo.list_task_steps(task_id)?;
        let Some((parent_step_key, pr_base_branch, sub_step_inputs)) =
            find_task_pr_step_merged_sub_workflow(&existing_steps)
        else {
            return Ok(false);
        };

        merged.parent_step_key = parent_step_key;
        if merged.base_branch.trim().is_empty() {
            merged.base_branch = pr_base_branch
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("main")
                .to_string();
        }
        if merged.head_branch.trim().is_empty() {
            merged.head_branch = task.worktree_name.clone();
        }
        if merged.pr_url.trim().is_empty() {
            merged.pr_url = task.pr_url.clone().unwrap_or_default();
        }

        let title = if merged.pr_number > 0 {
            format!("PR Merged · #{}", merged.pr_number)
        } else {
            "PR Merged".to_string()
        };
        let subtitle = if !merged.pr_title.trim().is_empty() {
            merged.pr_title.trim().to_string()
        } else {
            merged.base_branch.trim().to_string()
        };
        let logs = format_pr_merged_context(&merged);

        let Some((run_id, merged_step)) = self.repo.try_insert_pr_merged_step(
            task_id,
            merged.clone(),
            &title,
            Some(&subtitle),
            &logs,
        )?
        else {
            return Ok(false);
        };

        merged.merged_run_id = run_id;
        self.emit_step_updated(task_id, merged_step);
        self.record_pr_merged_event_on_blackboard(
            task_id,
            &task.worktree_path,
            merged.head_branch.trim(),
            merged.base_branch.trim(),
            merged.pr_title.trim(),
        );

        let sub_steps =
            build_merged_sub_workflow_execution_steps(run_id, &task, &merged, &sub_step_inputs);
        let prepared = prepare_workflow_steps(&sub_steps)?;
        let mut discard_keys: Vec<String> = Vec::with_capacity(prepared.len() * 2);
        for item in &prepared {
            discard_keys.push(item.step_key.clone());
            if let Some(ref notify) = item.slack_notify {
                discard_keys.push(notify.notify_key.clone());
            }
            if let Some(ref upd) = item.issue_update {
                discard_keys.push(upd.step_key.clone());
            }
        }
        let created_steps = self.discard_steps(task_id, Some(&discard_keys), || {
            self.repo.start_workflow_steps_tx(task_id, &prepared)
        })?;
        for step in &created_steps {
            self.emit_step_updated(task_id, step.clone());
        }

        self.enqueue_review_execution(task_id, task.worktree_path, sub_steps);

        Ok(true)
    }

    /// Starts a PR GitHub Action failure sub-workflow execution when a watched GitHub Action
    /// run finishes with `failed` or `cancelled` status.
    ///
    /// - Deduplicates atomically per `(task_id, github_run_id)` using `try_insert_pr_action_failure_step`.
    /// - Records `pr_action_failure_event_<n>` on the blackboard (`workflow`, `status`, `step`, `logs`).
    /// - Enqueues execution into the per-task FIFO queue so sub-workflows execute sequentially.
    pub fn start_pr_action_failure_sub_workflow(
        &self,
        task_id: i64,
        mut action_failure: workflow_spec::PrActionFailureStepConfig,
    ) -> Result<bool, String> {
        let Some(task) = self.repo.get_task(task_id)? else {
            return Ok(false);
        };
        if task.archived_at.is_some() || task.worktree_path.trim().is_empty() {
            return Ok(false);
        }
        if action_failure.github_run_id <= 0 {
            return Ok(false);
        }

        let existing_steps = self.repo.list_task_steps(task_id)?;
        let Some((parent_step_key, af_cfg)) =
            find_task_pr_step_action_failure_sub_workflow(&existing_steps)
        else {
            return Ok(false);
        };

        action_failure.parent_step_key = parent_step_key;
        let wf_label = if action_failure.workflow.trim().is_empty() {
            action_failure.workflow_path.trim()
        } else {
            action_failure.workflow.trim()
        };
        let status_label = if action_failure
            .status
            .eq_ignore_ascii_case(workflow_spec::ACTION_FAILURE_STATUS_CANCELLED)
        {
            "Action Cancelled"
        } else {
            "Action Failed"
        };
        let title = if wf_label.is_empty() {
            status_label.to_string()
        } else {
            format!("{status_label} · {wf_label}")
        };
        let subtitle = if !action_failure.step.trim().is_empty() {
            Some(action_failure.step.trim().to_string())
        } else if !action_failure.workflow_path.trim().is_empty() {
            Some(action_failure.workflow_path.trim().to_string())
        } else {
            None
        };
        let logs = format_pr_action_failure_context(&action_failure);

        let Some((run_id, entry_step)) = self.repo.try_insert_pr_action_failure_step(
            task_id,
            action_failure.clone(),
            &title,
            subtitle.as_deref(),
            &logs,
        )?
        else {
            return Ok(false);
        };

        action_failure.action_failure_run_id = run_id;
        self.emit_step_updated(task_id, entry_step);
        self.record_pr_action_failure_event_on_blackboard(
            task_id,
            &task.worktree_path,
            action_failure.workflow.trim(),
            action_failure.status.trim(),
            action_failure.step.trim(),
            action_failure.logs.trim(),
        );

        let sub_steps = build_action_failure_sub_workflow_execution_steps(
            run_id,
            &task,
            &action_failure,
            &af_cfg.steps,
        );
        let prepared = prepare_workflow_steps(&sub_steps)?;
        let mut discard_keys: Vec<String> = Vec::with_capacity(prepared.len() * 2);
        for item in &prepared {
            discard_keys.push(item.step_key.clone());
            if let Some(ref notify) = item.slack_notify {
                discard_keys.push(notify.notify_key.clone());
            }
            if let Some(ref upd) = item.issue_update {
                discard_keys.push(upd.step_key.clone());
            }
        }
        let created_steps = self.discard_steps(task_id, Some(&discard_keys), || {
            self.repo.start_workflow_steps_tx(task_id, &prepared)
        })?;
        for step in &created_steps {
            self.emit_step_updated(task_id, step.clone());
        }

        self.enqueue_review_execution(task_id, task.worktree_path, sub_steps);

        Ok(true)
    }

    /// Triggers a configured manual sub-workflow on a task's `create_pull_request` step
    /// with a user-supplied prompt passed as `{prompt}` context to every step.
    pub fn start_manual_sub_workflow(
        &self,
        task_id: i64,
        step_key: String,
        sub_workflow_id: String,
        prompt: String,
    ) -> Result<Vec<tasks::TaskStep>, String> {
        let trimmed_prompt = prompt.trim();
        if trimmed_prompt.is_empty() {
            return Err("Prompt cannot be empty".to_string());
        }
        let task = self
            .repo
            .get_task(task_id)?
            .ok_or_else(|| format!("Task {task_id} not found"))?;
        if task.archived_at.is_some() {
            return Err("Cannot run manual sub-workflow on an archived task".to_string());
        }
        if task.worktree_path.trim().is_empty() {
            return Err("Task worktree path is empty".to_string());
        }

        let existing_steps = self.repo.list_task_steps(task_id)?;
        let (parent_step_key, manual_sub_workflows) =
            find_task_pr_step_manual_sub_workflows(&existing_steps, Some(&step_key)).ok_or_else(
                || format!("Pull request step '{step_key}' has no manual sub-workflows configured"),
            )?;

        let trimmed_sub_id = sub_workflow_id.trim();
        let selected = manual_sub_workflows
            .iter()
            .find(|mw| mw.id == trimmed_sub_id)
            .ok_or_else(|| format!("Manual sub-workflow '{trimmed_sub_id}' not found"))?;

        if selected.steps.is_empty() {
            return Err("Selected manual sub-workflow has no steps configured".to_string());
        }

        let run_id = next_manual_run_id(&existing_steps);
        let entry_step_key = manual_step_key(run_id, 0);
        let display_name = if selected.name.trim().is_empty() {
            "Manual Sub-Workflow".to_string()
        } else {
            selected.name.trim().to_string()
        };
        let subtitle: String = trimmed_prompt.chars().take(120).collect();
        let entry_cfg = workflow_spec::PrManualStepConfig {
            parent_step_key,
            manual_run_id: run_id,
            sub_workflow_id: selected.id.clone(),
            sub_workflow_name: display_name.clone(),
            prompt: trimmed_prompt.to_string(),
            triggered_at: None,
        };
        let entry_cfg_json = serde_json::to_string(&entry_cfg).map_err(|e| e.to_string())?;

        let entry_step = self.repo.upsert_task_step_with_config(
            task_id,
            &entry_step_key,
            workflow_spec::STEP_TYPE_PR_MANUAL,
            &display_name,
            "completed",
            Some(&subtitle),
            trimmed_prompt,
            Some(&entry_cfg_json),
            true,
            true,
        )?;
        self.emit_step_updated(task_id, entry_step.clone());
        self.record_manual_event_on_blackboard(task_id, &task.worktree_path, trimmed_prompt);

        let sub_steps = build_manual_sub_workflow_execution_steps(
            run_id,
            &task,
            trimmed_prompt,
            &selected.steps,
        );
        let prepared = prepare_workflow_steps(&sub_steps)?;
        let mut discard_keys: Vec<String> = Vec::with_capacity(prepared.len() * 2);
        for item in &prepared {
            discard_keys.push(item.step_key.clone());
            if let Some(ref notify) = item.slack_notify {
                discard_keys.push(notify.notify_key.clone());
            }
        }
        let created_steps = self.discard_steps(task_id, Some(&discard_keys), || {
            self.repo.start_workflow_steps_tx(task_id, &prepared)
        })?;
        for step in &created_steps {
            self.emit_step_updated(task_id, step.clone());
        }

        self.enqueue_review_execution(task_id, task.worktree_path, sub_steps);

        let mut all_created = Vec::with_capacity(1 + created_steps.len());
        all_created.push(entry_step);
        all_created.extend(created_steps);
        Ok(all_created)
    }

    fn enqueue_review_execution(
        &self,
        task_id: i64,
        worktree_path: String,
        steps: Vec<WorkflowExecutionStep>,
    ) {
        let should_spawn = self.review_queue.enqueue(
            task_id,
            QueuedReviewExecution {
                worktree_path,
                steps,
            },
        );
        if should_spawn {
            let runner = self.clone();
            let sleep_guard = self.acquire_sleep_guard();
            std::thread::spawn(move || {
                let _sleep_guard = sleep_guard;
                while let Some(next) = runner.review_queue.pop_next(task_id) {
                    runner.execute_workflow_sequence_inner(
                        task_id,
                        &next.worktree_path,
                        next.steps,
                    );
                }
            });
        }
    }

    /// Loads the persisted blackboard for `task_id` from SQLite, or initializes and persists
    /// a new blackboard populated from the task and worktree when none exists yet.
    pub fn load_or_init_blackboard(
        &self,
        task_id: i64,
        worktree_path: &str,
    ) -> Result<Blackboard, String> {
        let task = self
            .repo
            .get_task(task_id)?
            .ok_or_else(|| format!("Task {task_id} not found"))?;
        let fresh_workflow = WorkflowContext::from_task_and_worktree(&task, worktree_path);

        if let Some(raw_json) = self.repo.get_task_blackboard(task_id)? {
            let mut blackboard = Blackboard::from_json(&raw_json).map_err(|e| e.to_string())?;
            blackboard.merge_workflow_defaults(&fresh_workflow);
            return Ok(blackboard);
        }

        let blackboard = Blackboard::from_task(&task, fresh_workflow);
        self.save_blackboard(task_id, &blackboard)?;
        Ok(blackboard)
    }

    pub fn save_blackboard(&self, task_id: i64, blackboard: &Blackboard) -> Result<(), String> {
        let json = blackboard.to_json().map_err(|e| e.to_string())?;
        self.repo.upsert_task_blackboard(task_id, &json)
    }

    fn update_blackboard<F>(&self, task_id: i64, worktree_path: &str, update: F)
    where
        F: FnOnce(&mut Blackboard) -> bool,
    {
        if let Ok(mut blackboard) = self.load_or_init_blackboard(task_id, worktree_path)
            && update(&mut blackboard)
        {
            let _ = self.save_blackboard(task_id, &blackboard);
        }
    }

    pub(crate) fn update_blackboard_pr_url(&self, task_id: i64, worktree_path: &str, pr_url: &str) {
        self.update_blackboard(task_id, worktree_path, |blackboard| {
            blackboard.set_pr_url(pr_url);
            true
        });
    }

    fn record_pr_review_event_on_blackboard(
        &self,
        task_id: i64,
        worktree_path: &str,
        output: &str,
    ) {
        self.update_blackboard(task_id, worktree_path, |blackboard| {
            blackboard.record_pr_review_event(output).is_ok()
        });
    }

    fn record_pr_conflict_event_on_blackboard(
        &self,
        task_id: i64,
        worktree_path: &str,
        target_branch: &str,
        status: &str,
    ) {
        self.update_blackboard(task_id, worktree_path, |blackboard| {
            blackboard
                .record_pr_conflict_event(target_branch, status)
                .is_ok()
        });
    }

    fn record_pr_merged_event_on_blackboard(
        &self,
        task_id: i64,
        worktree_path: &str,
        source_branch: &str,
        target_branch: &str,
        pr_title: &str,
    ) {
        self.update_blackboard(task_id, worktree_path, |blackboard| {
            blackboard
                .record_pr_merged_event(source_branch, target_branch, pr_title)
                .is_ok()
        });
    }

    fn record_manual_event_on_blackboard(&self, task_id: i64, worktree_path: &str, prompt: &str) {
        self.update_blackboard(task_id, worktree_path, |blackboard| {
            blackboard.record_manual_event(prompt).is_ok()
        });
    }

    fn record_failure_event_on_blackboard(&self, task_id: i64, worktree_path: &str, output: &str) {
        self.update_blackboard(task_id, worktree_path, |blackboard| {
            blackboard.record_failure_event(output).is_ok()
        });
    }

    fn record_pr_action_failure_event_on_blackboard(
        &self,
        task_id: i64,
        worktree_path: &str,
        workflow: &str,
        status: &str,
        step: &str,
        logs: &str,
    ) {
        self.update_blackboard(task_id, worktree_path, |blackboard| {
            blackboard
                .record_pr_action_failure_event(workflow, status, step, logs)
                .is_ok()
        });
    }

    pub(crate) fn resolve_step_blackboard_scope(
        &self,
        task_id: i64,
        step_key: &str,
        blackboard: &Blackboard,
    ) -> BlackboardScope {
        let is_pr_sub_workflow = step_key.starts_with(STEP_REVIEW_PREFIX)
            || step_key.starts_with(STEP_MANUAL_PREFIX)
            || step_key.starts_with(STEP_CONFLICT_PREFIX)
            || step_key.starts_with(STEP_MERGED_PREFIX)
            || step_key.starts_with(STEP_ACTION_FAILURE_PREFIX);

        let failure_parent_key = step_key.strip_prefix(STEP_FAILURE_PREFIX).and_then(|rest| {
            rest.rsplit_once("_step_")
                .map(|(parent, _)| parent.to_string())
        });

        if failure_parent_key.is_none() && !is_pr_sub_workflow {
            return BlackboardScope::Full;
        }

        let task_steps = self.repo.list_task_steps(task_id).ok().unwrap_or_default();
        let parent_step_key = if let Some(ref parent) = failure_parent_key {
            Some(parent.clone())
        } else {
            task_steps
                .iter()
                .find(|s| s.step_type == "create_pull_request")
                .map(|s| s.step_key.clone())
        };

        let parent_title = parent_step_key.and_then(|parent_key| {
            task_steps
                .iter()
                .find(|s| s.step_key == parent_key)
                .map(|s| s.title.clone())
        });

        let mut parent_step_keys: Vec<String> = match parent_title {
            Some(title) => blackboard
                .steps
                .iter()
                .filter(|(_, record)| record.as_step().is_some_and(|step| step.name == title))
                .map(|(key, _)| key.clone())
                .collect(),
            None => Vec::new(),
        };

        if let Some((event_step_type, event_prefix, entry_step_key)) =
            sub_workflow_event_descriptor(step_key)
            && let Some(ordinal) = task_steps
                .iter()
                .filter(|s| s.step_type == event_step_type)
                .position(|s| s.step_key == entry_step_key)
                .map(|idx| idx + 1)
        {
            let event_key = format!("{event_prefix}_{ordinal}");
            if blackboard.steps.contains_key(&event_key)
                && !parent_step_keys.iter().any(|k| k == &event_key)
            {
                parent_step_keys.push(event_key);
            }
        } else if failure_parent_key.is_some()
            && let Some(latest_failure_key) = blackboard.latest_event_key(FAILURE_EVENT_KEY_PREFIX)
            && !parent_step_keys.iter().any(|k| k == latest_failure_key)
        {
            parent_step_keys.push(latest_failure_key.to_string());
        }

        BlackboardScope::SubWorkflow { parent_step_keys }
    }

    pub(crate) fn load_blackboard_and_scope(
        &self,
        task_id: i64,
        worktree_path: &str,
        step_key: &str,
    ) -> (Blackboard, BlackboardScope) {
        let blackboard = self
            .load_or_init_blackboard(task_id, worktree_path)
            .unwrap_or_default();
        let scope = self.resolve_step_blackboard_scope(task_id, step_key, &blackboard);
        (blackboard, scope)
    }

    fn should_record_step_on_blackboard(step: &tasks::TaskStep) -> bool {
        super::blackboard::is_step_recorded_on_blackboard(step)
    }

    fn record_completed_step_on_blackboard(&self, task_id: i64, step: &tasks::TaskStep) {
        let Ok(Some(task)) = self.repo.get_task(task_id) else {
            return;
        };
        self.update_blackboard(task_id, &task.worktree_path, |blackboard| {
            blackboard
                .record_step_output(&step.title, &step.logs)
                .is_ok()
        });
    }

    #[cfg(test)]
    pub(crate) fn execute_workflow_sequence(
        &self,
        task_id: i64,
        worktree_path: &str,
        steps: Vec<WorkflowExecutionStep>,
    ) -> bool {
        let _sleep_guard = self.acquire_sleep_guard();
        self.execute_workflow_sequence_inner(task_id, worktree_path, steps)
    }

    fn run_script_attempt(
        &self,
        task_id: i64,
        item: &WorkflowExecutionStep,
        worktree_path: &str,
        finish_on_failure: bool,
    ) -> (bool, String) {
        if item.step_type == "js_script" {
            if let Some(ref cfg) = item.js_script_config {
                run_js_script_step_attempt(
                    self,
                    task_id,
                    item,
                    worktree_path,
                    cfg,
                    finish_on_failure,
                )
            } else {
                let msg = "Missing JS script step configuration.\n";
                self.emit_and_append_log(task_id, &item.step_key, msg);
                if finish_on_failure {
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                }
                (false, msg.to_string())
            }
        } else if item.step_type == workflow_spec::STEP_TYPE_MAKEFILE {
            if let Some(ref cfg) = item.makefile_config {
                run_makefile_step_attempt(
                    self,
                    task_id,
                    item,
                    worktree_path,
                    cfg,
                    finish_on_failure,
                )
            } else {
                let msg = "Missing Makefile step configuration.\n";
                self.emit_and_append_log(task_id, &item.step_key, msg);
                if finish_on_failure {
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                }
                (false, msg.to_string())
            }
        } else {
            run_shell_command_for_step_attempt(
                self,
                task_id,
                &item.step_key,
                worktree_path,
                &item.command,
                finish_on_failure,
            )
        }
    }

    fn run_failure_sub_workflow_try(
        &self,
        task_id: i64,
        worktree_path: &str,
        parent_item: &WorkflowExecutionStep,
        try_number: u32,
        script_output: &str,
    ) -> bool {
        let Ok(Some(task)) = self.repo.get_task(task_id) else {
            return false;
        };

        let entry_key = failure_entry_step_key(&parent_item.step_key);
        let subtitle = format!("Try {try_number} of {}", parent_item.retry_limit);
        let entry_cfg = workflow_spec::FailureSubWorkflowStepConfig {
            parent_step_key: parent_item.step_key.clone(),
            try_count: try_number,
            retry_limit: parent_item.retry_limit,
            script_output: script_output.to_string(),
        };
        let Ok(entry_cfg_json) = serde_json::to_string(&entry_cfg) else {
            return false;
        };

        let try_header = format!(
            "[Try {try_number}/{}] '{}' failed; executing failure sub-workflow.\n",
            parent_item.retry_limit, parent_item.title
        );
        let entry_logs = if try_number == 1 {
            try_header
        } else {
            let existing = self
                .repo
                .list_task_steps(task_id)
                .ok()
                .and_then(|steps| steps.into_iter().find(|s| s.step_key == entry_key))
                .map(|s| s.logs)
                .unwrap_or_default();
            if existing.is_empty() {
                try_header
            } else if existing.ends_with('\n') {
                format!("{existing}\n{try_header}")
            } else {
                format!("{existing}\n\n{try_header}")
            }
        };

        let entry_discard = [entry_key.clone()];
        let entry_step = match self.discard_steps(task_id, Some(&entry_discard), || {
            self.repo.upsert_task_step_with_config(
                task_id,
                &entry_key,
                workflow_spec::STEP_TYPE_FAILURE_SUB_WORKFLOW,
                "Failure Sub-Workflow",
                tasks::STEP_STATUS_IN_PROGRESS,
                Some(&subtitle),
                &entry_logs,
                Some(&entry_cfg_json),
                try_number == 1,
                false,
            )
        }) {
            Ok(step) => step,
            Err(_) => return false,
        };
        self.emit_step_updated(task_id, entry_step);
        self.record_failure_event_on_blackboard(task_id, worktree_path, script_output);

        let sub_steps = build_failure_sub_workflow_execution_steps(
            &parent_item.step_key,
            &task,
            script_output,
            &parent_item.failure_sub_workflow,
        );
        let Ok(prepared) = prepare_workflow_steps(&sub_steps) else {
            self.finish_step(
                task_id,
                &entry_key,
                tasks::STEP_STATUS_FAILED,
                Some(&subtitle),
            );
            return false;
        };
        let sub_keys: Vec<String> = sub_steps.iter().map(|s| s.step_key.clone()).collect();
        let mut discard_keys: Vec<String> = Vec::with_capacity(prepared.len() * 2);
        for prep in &prepared {
            discard_keys.push(prep.step_key.clone());
            if let Some(ref notify) = prep.slack_notify {
                discard_keys.push(notify.notify_key.clone());
            }
            if let Some(ref upd) = prep.issue_update {
                discard_keys.push(upd.step_key.clone());
            }
        }
        let initialized_steps = match self.discard_steps(task_id, Some(&discard_keys), || {
            self.repo
                .retry_workflow_steps_tx(task_id, &prepared, &sub_keys)
        }) {
            Ok(steps) => steps,
            Err(_) => {
                self.finish_step(
                    task_id,
                    &entry_key,
                    tasks::STEP_STATUS_FAILED,
                    Some(&subtitle),
                );
                return false;
            }
        };
        for s in &initialized_steps {
            self.emit_step_updated(task_id, s.clone());
        }

        let sub_ok = self.execute_workflow_sequence_steps(task_id, worktree_path, sub_steps);
        let final_status = if sub_ok {
            tasks::STEP_STATUS_COMPLETED
        } else {
            tasks::STEP_STATUS_FAILED
        };
        self.finish_step(task_id, &entry_key, final_status, Some(&subtitle));
        sub_ok
    }

    fn execute_script_step_with_retry_loop(
        &self,
        task_id: i64,
        worktree_path: &str,
        item: &WorkflowExecutionStep,
    ) -> bool {
        let has_failure_sub = !item.failure_sub_workflow.is_empty();
        let mut retries_used: u32 = 0;

        loop {
            let can_retry_on_fail = has_failure_sub && retries_used < item.retry_limit;
            let (attempt_ok, attempt_output) =
                self.run_script_attempt(task_id, item, worktree_path, false);
            if attempt_ok {
                return true;
            }
            if !can_retry_on_fail {
                if has_failure_sub && item.retry_limit > 0 {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        &format!(
                            "\nRetry loop limit ({}) reached; marking step as failed.\n",
                            item.retry_limit
                        ),
                    );
                }
                self.finish_step(
                    task_id,
                    &item.step_key,
                    tasks::STEP_STATUS_FAILED,
                    Some(&item.command),
                );
                return false;
            }

            retries_used += 1;
            self.emit_and_append_log(
                task_id,
                &item.step_key,
                &format!(
                    "\n[Failure sub-workflow] Script failed; running failure sub-workflow (try {retries_used}/{})...\n",
                    item.retry_limit
                ),
            );

            let sub_ok = self.run_failure_sub_workflow_try(
                task_id,
                worktree_path,
                item,
                retries_used,
                &attempt_output,
            );
            if !sub_ok {
                self.emit_and_append_log(
                    task_id,
                    &item.step_key,
                    "\nFailure sub-workflow failed; marking step as failed and stopping workflow.\n",
                );
                self.finish_step(
                    task_id,
                    &item.step_key,
                    tasks::STEP_STATUS_FAILED,
                    Some(&item.command),
                );
                return false;
            }

            self.emit_and_append_log(
                task_id,
                &item.step_key,
                &format!(
                    "\n--- Retrying {} (retry {retries_used}/{}) ---\n\n",
                    item.command, item.retry_limit
                ),
            );
        }
    }

    pub(crate) fn execute_workflow_sequence_inner(
        &self,
        task_id: i64,
        worktree_path: &str,
        steps: Vec<WorkflowExecutionStep>,
    ) -> bool {
        let succeeded = self.execute_workflow_sequence_steps(task_id, worktree_path, steps);
        self.events
            .on_workflow_sequence_finished(task_id, succeeded);
        succeeded
    }

    fn execute_workflow_sequence_steps(
        &self,
        task_id: i64,
        worktree_path: &str,
        steps: Vec<WorkflowExecutionStep>,
    ) -> bool {
        let recorded_base_commit = self
            .repo
            .get_earliest_task_base_commit(task_id)
            .ok()
            .flatten();
        let workflow_base_commit =
            recorded_base_commit.or_else(|| git::get_head_commit(worktree_path));

        let _ = self.load_or_init_blackboard(task_id, worktree_path);

        let mut prev_step_status: Option<String> = None;

        for item in steps {
            match self.repo.get_task(task_id) {
                Ok(Some(_)) => {}
                Ok(None) | Err(_) => return false,
            }

            if item.step_type == workflow_spec::STEP_TYPE_SLACK_NOTIFICATION {
                let _ = self.repo.set_step_base_commit(
                    task_id,
                    &item.step_key,
                    workflow_base_commit.as_deref(),
                );
                let succeeded = if let Some(ref notif) = item.slack_notification {
                    run_standalone_slack_notification_step(
                        self,
                        task_id,
                        &item.step_key,
                        &item.title,
                        notif,
                    )
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing Slack Notification step configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    false
                };
                prev_step_status = Some(if succeeded { "completed" } else { "failed" }.to_string());

                let diff_snapshot =
                    git::capture_worktree_diff(worktree_path, workflow_base_commit.as_deref());
                if let Ok(Some(telemetry)) = self.repo.record_step_telemetry_and_diff(
                    task_id,
                    &item.step_key,
                    &[],
                    &diff_snapshot,
                ) {
                    self.events.emit_telemetry_updated(telemetry);
                }

                if let Some(ref issue_upd) = item.issue_update {
                    if !matches!(self.repo.get_task(task_id), Ok(Some(_))) {
                        return false;
                    }
                    let parent_status = if succeeded { "completed" } else { "failed" };
                    let should_continue = run_issue_update_sidekick(
                        self,
                        task_id,
                        &item.step_key,
                        parent_status,
                        issue_upd,
                    );
                    if !should_continue {
                        return false;
                    }
                }

                if !succeeded {
                    return false;
                }
                continue;
            }

            if item.step_type == workflow_spec::STEP_TYPE_ISSUE_UPDATE {
                let reference_status = prev_step_status.clone().unwrap_or_else(|| {
                    let existing = self.repo.list_task_steps(task_id).unwrap_or_default();
                    resolve_standalone_reference_status(&existing, &item.step_key)
                });
                let _ = self.repo.set_step_base_commit(
                    task_id,
                    &item.step_key,
                    workflow_base_commit.as_deref(),
                );
                let outcome = if let Some(ref cfg) = item.issue_update {
                    run_standalone_issue_update_step(
                        self,
                        task_id,
                        &item.step_key,
                        &item.title,
                        &reference_status,
                        cfg,
                    )
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing Issue Update step configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    super::issue_update_step::IssueUpdateRunOutcome {
                        succeeded: false,
                        should_continue: false,
                        final_status: "failed",
                    }
                };
                prev_step_status = Some(outcome.final_status.to_string());

                let diff_snapshot =
                    git::capture_worktree_diff(worktree_path, workflow_base_commit.as_deref());
                if let Ok(Some(telemetry)) = self.repo.record_step_telemetry_and_diff(
                    task_id,
                    &item.step_key,
                    &[],
                    &diff_snapshot,
                ) {
                    self.events.emit_telemetry_updated(telemetry);
                }

                if !outcome.should_continue {
                    return false;
                }

                if outcome.succeeded
                    && let Some(ref notif) = item.slack_notification
                {
                    if !matches!(self.repo.get_task(task_id), Ok(Some(_))) {
                        return false;
                    }
                    run_slack_notification_sidekick(
                        self,
                        task_id,
                        &item.step_key,
                        &item.step_type,
                        &item.title,
                        notif,
                    );
                }
                continue;
            }

            let mut item = item;
            if item.step_type == "ai_agent"
                && let Some(ref mut cfg) = item.agent_config
            {
                let (blackboard, scope) =
                    self.load_blackboard_and_scope(task_id, worktree_path, &item.step_key);
                cfg.prompt = render_blackboard_placeholders(&cfg.prompt, &blackboard, &scope);
            }

            let header_log = if item.step_type == "ai_agent" {
                let prompt_preview = item
                    .agent_config
                    .as_ref()
                    .map(|c| c.prompt.as_str())
                    .unwrap_or("");
                format!(
                    "Agent: {}  (cwd: {})\nPrompt:\n{}\n\n",
                    item.command, worktree_path, prompt_preview
                )
            } else {
                format!("$ {}  (cwd: {})\n\n", item.command, worktree_path)
            };

            let config_json = serialize_step_config(&item).ok().flatten();

            let step_key_discard = [item.step_key.clone()];
            let updated = self.discard_steps(task_id, Some(&step_key_discard), || {
                self.repo.upsert_task_step_with_config(
                    task_id,
                    &item.step_key,
                    &item.step_type,
                    &item.title,
                    "in_progress",
                    Some(&item.command),
                    &header_log,
                    config_json.as_deref(),
                    true,
                    false,
                )
            });
            let step = match updated {
                Ok(step) => step,
                Err(_) => return false,
            };
            self.emit_step_updated(task_id, step);

            let _ = self.repo.set_step_base_commit(
                task_id,
                &item.step_key,
                workflow_base_commit.as_deref(),
            );

            let step_started_at = std::time::SystemTime::now();

            let mut imported_diff_snapshot: Option<String> = None;
            let ok = if item.step_type == "github_mcp" {
                if let Some(ref cfg) = item.github_config {
                    run_github_mcp_step(self, task_id, &item, worktree_path, cfg)
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing GitHub MCP step configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    false
                }
            } else if item.step_type == "commit_push" {
                if let Some(ref cfg) = item.commit_push_config {
                    run_commit_push_step(self, task_id, &item, worktree_path, cfg)
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing Commit & Push step configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    false
                }
            } else if item.step_type == "create_pull_request" {
                if let Some(ref cfg) = item.create_pr_config {
                    run_create_pr_step(
                        self,
                        task_id,
                        &item,
                        worktree_path,
                        cfg,
                        &mut imported_diff_snapshot,
                    )
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing Create Pull Request step configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    false
                }
            } else if item.step_type == "ai_agent" {
                if let Some(ref cfg) = item.agent_config {
                    run_ai_agent_step(self, task_id, &item, worktree_path, cfg)
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing AI agent configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    false
                }
            } else if item.step_type == "js_install" {
                if let Some(ref cfg) = item.js_install_config {
                    run_js_install_step(self, task_id, &item, worktree_path, cfg)
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing JS install step configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    false
                }
            } else if item.step_type == workflow_spec::STEP_TYPE_UPDATE_PR_DESCRIPTION {
                if let Some(ref cfg) = item.update_pr_description_config {
                    run_update_pr_description_step(self, task_id, &item, worktree_path, cfg)
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing Update PR Description step configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    false
                }
            } else if item.step_type == workflow_spec::STEP_TYPE_MERGEABILITY_CHECK {
                if let Some(ref cfg) = item.mergeability_check_config {
                    run_mergeability_check_step(self, task_id, &item, worktree_path, cfg)
                } else {
                    self.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "Missing Mergeability Check step configuration.\n",
                    );
                    self.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
                    false
                }
            } else if workflow_spec::is_script_step_type(&item.step_type) {
                self.execute_script_step_with_retry_loop(task_id, worktree_path, &item)
            } else {
                run_shell_command_for_step(
                    self,
                    task_id,
                    &item.step_key,
                    worktree_path,
                    &item.command,
                )
            };

            let diff_snapshot = imported_diff_snapshot.unwrap_or_else(|| {
                git::capture_worktree_diff(worktree_path, workflow_base_commit.as_deref())
            });
            let collected_transcripts = if item.step_type == "ai_agent" {
                self.hooks.collect_worktree_transcripts(
                    task_id,
                    &item.step_key,
                    worktree_path,
                    step_started_at,
                )
            } else {
                Vec::new()
            };
            if let Ok(Some(telemetry)) = self.repo.record_step_telemetry_and_diff(
                task_id,
                &item.step_key,
                &collected_transcripts,
                &diff_snapshot,
            ) {
                self.events.emit_telemetry_updated(telemetry);
            }

            if let Some(ref issue_upd) = item.issue_update {
                if !matches!(self.repo.get_task(task_id), Ok(Some(_))) {
                    return false;
                }
                let parent_status = if ok { "completed" } else { "failed" };
                let should_continue = run_issue_update_sidekick(
                    self,
                    task_id,
                    &item.step_key,
                    parent_status,
                    issue_upd,
                );
                if !should_continue {
                    return false;
                }
            }

            prev_step_status = Some(if ok { "completed" } else { "failed" }.to_string());

            if !ok {
                return false;
            }

            if let Some(ref notif) = item.slack_notification {
                if !matches!(self.repo.get_task(task_id), Ok(Some(_))) {
                    return false;
                }
                // Side-kick notification failures mark the notification step failed,
                // but intentionally do NOT fail or halt the parent workflow.
                run_slack_notification_sidekick(
                    self,
                    task_id,
                    &item.step_key,
                    &item.step_type,
                    &item.title,
                    notif,
                );
            }
        }
        true
    }
}

#[cfg(test)]
mod tests {
    use super::super::STEP_WORKTREE_CREATED;
    use super::super::test_fixtures::{
        build_test_runner_harness, make_base_gh_cfg, make_task_step_fixture, seed_setup_test_task,
        seed_setup_test_task_with_path,
    };
    use super::build_conflict_sub_workflow_execution_steps;
    use super::{
        BlackboardScope, LOG_BATCH_MAX_AGE, LOG_BATCH_MAX_BYTES, PushOutcome, SqliteWorkflowRepo,
        StepLogBuffer, StepLogFlushFn, StepLogFlusher, WorkflowExecutionStep, WorkflowRepo,
        prepare_workflow_steps, reconstruct_retry_workflow_steps, render_blackboard_placeholders,
        retry_workflow_steps_tx, serialize_step_config, start_workflow_steps_tx,
    };
    use crate::db;
    use crate::domains::workflows as workflow_spec;
    use crate::domains::{git, projects, tasks, telemetry};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    #[test]
    fn test_serialize_step_config_dispatches_by_step_type() {
        let make_exec_step = |step_type: &str| WorkflowExecutionStep {
            step_key: "k".to_string(),
            step_type: step_type.to_string(),
            title: "t".to_string(),
            command: "c".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        };

        let mut gh = make_exec_step("github_mcp");
        assert_eq!(serialize_step_config(&gh).unwrap(), None);
        gh.github_config = Some(make_base_gh_cfg("pull_request_read"));
        let gh_json = serialize_step_config(&gh).unwrap().unwrap();
        assert!(gh_json.contains("pull_request_read"));

        let mut cp = make_exec_step("commit_push");
        assert_eq!(serialize_step_config(&cp).unwrap(), None);
        cp.commit_push_config = Some(workflow_spec::CommitPushStepConfig {
            message_template: "msg".to_string(),
            summary_prompt: None,
            agent: "local".to_string(),
            model: None,
            effort: None,
        });
        assert!(serialize_step_config(&cp).unwrap().unwrap().contains("msg"));

        let mut pr = make_exec_step("create_pull_request");
        assert_eq!(serialize_step_config(&pr).unwrap(), None);
        pr.create_pr_config = Some(workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "tpl".to_string(),
            prompt: "p".to_string(),
            agent: "claude".to_string(),
            model: None,
            effort: None,
            base_branch: None,
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        });
        assert!(serialize_step_config(&pr).unwrap().unwrap().contains("tpl"));

        let mut js_s = make_exec_step("js_script");
        assert_eq!(serialize_step_config(&js_s).unwrap(), None);
        js_s.js_script_config = Some(workflow_spec::JsScriptStepConfig {
            package_manager: "pnpm".to_string(),
            script: "build".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        assert!(
            serialize_step_config(&js_s)
                .unwrap()
                .unwrap()
                .contains("build")
        );

        let mut js_i = make_exec_step("js_install");
        assert_eq!(serialize_step_config(&js_i).unwrap(), None);
        js_i.js_install_config = Some(workflow_spec::JsInstallStepConfig {
            package_manager: "npm".to_string(),
            cwd: "apps/web".to_string(),
            args: String::new(),
        });
        assert!(
            serialize_step_config(&js_i)
                .unwrap()
                .unwrap()
                .contains("apps/web")
        );

        let mut mk = make_exec_step("makefile");
        assert_eq!(serialize_step_config(&mk).unwrap(), None);
        mk.makefile_config = Some(workflow_spec::MakefileStepConfig {
            makefile_path: "services/api/Makefile".to_string(),
            target: "test".to_string(),
            args: "-race".to_string(),
        });
        assert!(
            serialize_step_config(&mk)
                .unwrap()
                .unwrap()
                .contains("services/api/Makefile")
        );

        let mut ai = make_exec_step("ai_agent");
        assert_eq!(serialize_step_config(&ai).unwrap(), None);
        ai.agent_config = Some(workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: "default".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "solve".to_string(),
        });
        assert!(
            serialize_step_config(&ai)
                .unwrap()
                .unwrap()
                .contains("solve")
        );

        let mut iu = make_exec_step("issue_update");
        assert_eq!(serialize_step_config(&iu).unwrap(), None);
        iu.issue_update = Some(workflow_spec::IssueUpdateConfig {
            status: "In review".to_string(),
            assign_to_me: true,
            skip_if_failed: false,
            status_condition: "completed".to_string(),
        });
        let iu_json = serialize_step_config(&iu).unwrap().unwrap();
        let parsed_iu: workflow_spec::IssueUpdateTaskConfig =
            serde_json::from_str(&iu_json).unwrap();
        assert_eq!(parsed_iu.status, "In review");
        assert_eq!(parsed_iu.parent_step_key, "");
    }

    #[test]
    fn start_workflow_steps_tx_commits_with_slack_notify_and_rolls_back_on_error() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let task = seed_setup_test_task(&conn);

        let steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "script".to_string(),
                title: "Build".to_string(),
                command: "pnpm build".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: Some(workflow_spec::SlackNotificationConfig {
                    channel_id: "C999".to_string(),
                    message_template: "Built {key}".to_string(),
                }),
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "script".to_string(),
                title: "Test".to_string(),
                command: "pnpm test".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];

        let prepared = prepare_workflow_steps(&steps).unwrap();
        let created = start_workflow_steps_tx(&mut conn, task.id, &prepared).unwrap();
        assert_eq!(created.len(), 3);
        assert_eq!(created[0].step_key, "workflow_step_1");
        assert_eq!(created[1].step_key, "workflow_step_1_notify");
        assert_eq!(created[1].step_type, "slack_notification");
        assert_eq!(created[2].step_key, "workflow_step_2");
        assert!(created.iter().all(|s| s.status == "pending"));

        // Mark step 1 completed, then inject failure on step 2 to verify full rollback.
        tasks::finish_task_step(&conn, task.id, "workflow_step_1", "completed", Some("ok"))
            .unwrap();
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_step_2_upsert BEFORE UPDATE ON task_steps
             WHEN NEW.step_key = 'workflow_step_2'
             BEGIN SELECT RAISE(ABORT, 'injected_step_2_fail'); END;",
        )
        .unwrap();

        let err = start_workflow_steps_tx(&mut conn, task.id, &prepared).unwrap_err();
        assert!(err.contains("injected_step_2_fail"));
        let persisted = tasks::list_task_steps(&conn, task.id).unwrap();
        let step_1 = persisted
            .iter()
            .find(|s| s.step_key == "workflow_step_1")
            .unwrap();
        assert_eq!(step_1.status, "completed");

        // Foreign key enforcement must also reject nonexistent task_id cleanly.
        assert!(start_workflow_steps_tx(&mut conn, 999_999, &prepared).is_err());
    }

    #[test]
    fn retry_workflow_steps_tx_resets_steps_and_telemetry_atomically_and_rolls_back_on_error() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let task = seed_setup_test_task(&conn);

        tasks::upsert_task_step(
            &conn,
            task.id,
            "workflow_step_1",
            "Step 1",
            "completed",
            Some("echo 1"),
            "done\n",
            true,
            true,
        )
        .unwrap();
        tasks::upsert_task_step(
            &conn,
            task.id,
            "workflow_step_2",
            "Step 2",
            "failed",
            Some("echo 2"),
            "boom\n",
            true,
            true,
        )
        .unwrap();
        telemetry::upsert_step_session(&conn, task.id, "workflow_step_1", "sess-1").unwrap();
        telemetry::upsert_step_session(&conn, task.id, "workflow_step_2", "sess-2").unwrap();

        let retry_steps = vec![WorkflowExecutionStep {
            step_key: "workflow_step_2".to_string(),
            step_type: "script".to_string(),
            title: "Step 2".to_string(),
            command: "echo 2".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        }];
        let prepared = prepare_workflow_steps(&retry_steps).unwrap();
        let step_keys = vec!["workflow_step_2".to_string()];

        // First verify rollback when reset_steps_telemetry aborts mid-transaction.
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_telemetry_delete BEFORE DELETE ON step_telemetry
             BEGIN SELECT RAISE(ABORT, 'injected_telemetry_fail'); END;",
        )
        .unwrap();
        let err = retry_workflow_steps_tx(&mut conn, task.id, &prepared, &step_keys).unwrap_err();
        assert!(err.contains("injected_telemetry_fail"));
        let step_2_after_abort = tasks::get_task_step(&conn, task.id, "workflow_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(step_2_after_abort.status, "failed");
        assert_eq!(step_2_after_abort.logs, "boom\n");
        assert!(
            telemetry::get_step_telemetry(&conn, task.id, "workflow_step_2")
                .unwrap()
                .is_some()
        );
        conn.execute_batch("DROP TRIGGER fail_telemetry_delete;")
            .unwrap();

        // Happy path commits step reset AND telemetry deletion together, preserving step 1.
        let reset = retry_workflow_steps_tx(&mut conn, task.id, &prepared, &step_keys).unwrap();
        assert_eq!(reset.len(), 1);
        assert_eq!(reset[0].status, "pending");
        assert_eq!(reset[0].completed_at, None);
        assert!(
            telemetry::get_step_telemetry(&conn, task.id, "workflow_step_2")
                .unwrap()
                .is_none()
        );
        assert_eq!(
            tasks::get_task_step(&conn, task.id, "workflow_step_1")
                .unwrap()
                .unwrap()
                .status,
            "completed"
        );
        assert!(
            telemetry::get_step_telemetry(&conn, task.id, "workflow_step_1")
                .unwrap()
                .is_some()
        );
    }

    #[test]
    fn reconstruct_retry_workflow_steps_round_trips_all_step_types_and_preserves_ai_agent() {
        let ai_cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: Some("sonnet".to_string()),
            effort: Some("high".to_string()),
            permission_mode: "acceptEdits".to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Implement SF-42".to_string(),
        };
        let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
            template_path: Some(".github/pull_request_template.md".to_string()),
            custom_template: String::new(),
            prompt: "Summarize PR".to_string(),
            agent: "claude".to_string(),
            model: Some("haiku".to_string()),
            effort: Some("low".to_string()),
            base_branch: Some("main".to_string()),
            draft: true,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        };
        let gh_cfg = make_base_gh_cfg("create_pull_request");
        let commit_cfg = workflow_spec::CommitPushStepConfig {
            message_template: "feat({key}): {title}".to_string(),
            summary_prompt: Some("Short diff summary".to_string()),
            agent: "claude".to_string(),
            model: Some("haiku".to_string()),
            effort: None,
        };
        let js_script_cfg = workflow_spec::JsScriptStepConfig {
            package_manager: "pnpm".to_string(),
            script: "test".to_string(),
            cwd: "apps/web".to_string(),
            args: "--run".to_string(),
        };
        let js_install_cfg = workflow_spec::JsInstallStepConfig {
            package_manager: "npm".to_string(),
            cwd: ".".to_string(),
            args: "--frozen-lockfile".to_string(),
        };
        let makefile_cfg = workflow_spec::MakefileStepConfig {
            makefile_path: "services/api/makefile".to_string(),
            target: "test".to_string(),
            args: "-v".to_string(),
        };
        let notify_cfg = workflow_spec::SlackNotificationTaskConfig {
            channel_id: "C12345".to_string(),
            message_template: "Step {step_label} finished: {step_status}".to_string(),
            parent_step_key: "workflow_step_1".to_string(),
            sent_message: None,
            workspace_name: None,
        };
        let legacy_ai_cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: "bypassPermissions".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Legacy untyped AI step".to_string(),
        };

        let steps = vec![
            make_task_step_fixture(
                1,
                STEP_WORKTREE_CREATED,
                "script",
                "Worktree",
                "completed",
                Some("wt"),
                None,
            ),
            make_task_step_fixture(
                2,
                "workflow_step_1",
                "ai_agent",
                "Implement",
                "failed",
                Some("Claude Code · sonnet"),
                Some(serde_json::to_string(&ai_cfg).unwrap()),
            ),
            make_task_step_fixture(
                3,
                "workflow_step_1_notify",
                "slack_notification",
                "Slack → C12345",
                "pending",
                Some("C12345"),
                Some(serde_json::to_string(&notify_cfg).unwrap()),
            ),
            make_task_step_fixture(
                4,
                "workflow_step_2",
                "create_pull_request",
                "Create PR",
                "pending",
                None,
                Some(serde_json::to_string(&pr_cfg).unwrap()),
            ),
            make_task_step_fixture(
                5,
                "workflow_step_3",
                "github_mcp",
                "GitHub MCP",
                "pending",
                Some("create_pull_request"),
                Some(serde_json::to_string(&gh_cfg).unwrap()),
            ),
            make_task_step_fixture(
                6,
                "workflow_step_4",
                "commit_push",
                "Commit & Push",
                "pending",
                None,
                Some(serde_json::to_string(&commit_cfg).unwrap()),
            ),
            make_task_step_fixture(
                7,
                "workflow_step_5",
                "js_script",
                "Run JS Tests",
                "pending",
                None,
                Some(serde_json::to_string(&js_script_cfg).unwrap()),
            ),
            make_task_step_fixture(
                8,
                "workflow_step_6",
                "js_install",
                "Install Deps",
                "pending",
                None,
                Some(serde_json::to_string(&js_install_cfg).unwrap()),
            ),
            make_task_step_fixture(
                9,
                "workflow_step_7",
                "makefile",
                "Run Go Tests",
                "pending",
                None,
                Some(serde_json::to_string(&makefile_cfg).unwrap()),
            ),
            make_task_step_fixture(
                10,
                "workflow_step_8",
                "script",
                "Shell Check",
                "pending",
                Some("cargo fmt --check"),
                None,
            ),
            make_task_step_fixture(
                11,
                "workflow_step_9",
                "",
                "Legacy AI",
                "pending",
                None,
                Some(serde_json::to_string(&legacy_ai_cfg).unwrap()),
            ),
        ];

        let reconstructed = reconstruct_retry_workflow_steps(&steps, None).unwrap();
        assert_eq!(reconstructed.len(), 9);

        assert_eq!(reconstructed[0].step_key, "workflow_step_1");
        assert_eq!(reconstructed[0].step_type, "ai_agent");
        assert_eq!(reconstructed[0].agent_config.as_ref(), Some(&ai_cfg));
        assert!(reconstructed[0].create_pr_config.is_none());
        let rebuilt_ai = reconstructed[0].agent_config.as_ref().unwrap();
        assert_eq!(rebuilt_ai.permission_mode, "acceptEdits");
        assert!(rebuilt_ai.interactive);
        assert_eq!(
            reconstructed[0].slack_notification.as_ref(),
            Some(&workflow_spec::SlackNotificationConfig {
                channel_id: "C12345".to_string(),
                message_template: "Step {step_label} finished: {step_status}".to_string(),
            })
        );

        assert_eq!(reconstructed[1].step_type, "create_pull_request");
        assert_eq!(reconstructed[1].create_pr_config.as_ref(), Some(&pr_cfg));
        assert!(reconstructed[1].agent_config.is_none());

        assert_eq!(reconstructed[2].step_type, "github_mcp");
        assert_eq!(reconstructed[2].github_config.as_ref(), Some(&gh_cfg));

        assert_eq!(reconstructed[3].step_type, "commit_push");
        assert_eq!(
            reconstructed[3].commit_push_config.as_ref(),
            Some(&commit_cfg)
        );

        assert_eq!(reconstructed[4].step_type, "js_script");
        assert_eq!(
            reconstructed[4].js_script_config.as_ref(),
            Some(&js_script_cfg)
        );

        assert_eq!(reconstructed[5].step_type, "js_install");
        assert_eq!(
            reconstructed[5].js_install_config.as_ref(),
            Some(&js_install_cfg)
        );

        assert_eq!(reconstructed[6].step_type, "makefile");
        assert_eq!(
            reconstructed[6].makefile_config.as_ref(),
            Some(&makefile_cfg)
        );

        assert_eq!(reconstructed[7].step_type, "script");
        assert_eq!(reconstructed[7].command, "cargo fmt --check");

        assert_eq!(reconstructed[8].step_key, "workflow_step_9");
        assert_eq!(reconstructed[8].step_type, "ai_agent");
        assert_eq!(reconstructed[8].agent_config.as_ref(), Some(&legacy_ai_cfg));
        assert!(reconstructed[8].create_pr_config.is_none());

        let sliced = reconstruct_retry_workflow_steps(&steps, Some("workflow_step_6")).unwrap();
        assert_eq!(sliced.len(), 4);
        assert_eq!(sliced[0].step_key, "workflow_step_6");
        assert_eq!(sliced[1].step_key, "workflow_step_7");
        assert_eq!(sliced[2].step_key, "workflow_step_8");
        assert_eq!(sliced[3].step_key, "workflow_step_9");
    }

    #[test]
    fn prepare_and_reconstruct_standalone_issue_update_step() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let task = seed_setup_test_task(&conn);

        let steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "script".to_string(),
                title: "Build".to_string(),
                command: "echo ok".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: workflow_spec::STEP_TYPE_ISSUE_UPDATE.to_string(),
                title: "Move to Done".to_string(),
                command: "Issue → Done".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: Some(workflow_spec::IssueUpdateConfig {
                    status: "Done".to_string(),
                    assign_to_me: true,
                    skip_if_failed: false,
                    status_condition: "completed".to_string(),
                }),
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];

        let prepared = prepare_workflow_steps(&steps).unwrap();
        assert!(prepared[1].issue_update.is_none());
        assert!(prepared[1].config_json.is_some());

        let created = start_workflow_steps_tx(&mut conn, task.id, &prepared).unwrap();
        assert_eq!(created.len(), 2);
        assert_eq!(created[1].step_key, "workflow_step_2");
        assert_eq!(created[1].step_type, workflow_spec::STEP_TYPE_ISSUE_UPDATE);

        tasks::finish_task_step(&conn, task.id, "workflow_step_1", "completed", Some("ok"))
            .unwrap();
        tasks::finish_task_step(&conn, task.id, "workflow_step_2", "failed", Some("err")).unwrap();

        let persisted = tasks::list_task_steps(&conn, task.id).unwrap();
        let retry_from_2 =
            reconstruct_retry_workflow_steps(&persisted, Some("workflow_step_2")).unwrap();
        assert_eq!(retry_from_2.len(), 1);
        assert_eq!(retry_from_2[0].step_key, "workflow_step_2");
        assert_eq!(
            retry_from_2[0].step_type,
            workflow_spec::STEP_TYPE_ISSUE_UPDATE
        );
        assert_eq!(
            retry_from_2[0].issue_update,
            Some(workflow_spec::IssueUpdateConfig {
                status: "Done".to_string(),
                assign_to_me: true,
                skip_if_failed: false,
                status_condition: "completed".to_string(),
            })
        );

        let auto_retry = reconstruct_retry_workflow_steps(&persisted, None).unwrap();
        assert_eq!(auto_retry.len(), 1);
        assert_eq!(auto_retry[0].step_key, "workflow_step_2");
    }

    #[test]
    fn execute_and_retry_standalone_issue_update_workflow_sequence() {
        let dir = crate::test_support::tempdir().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, dir.path().to_str().unwrap()).id
        };

        let steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "script".to_string(),
                title: "Step 1".to_string(),
                command: "echo step1".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: workflow_spec::STEP_TYPE_ISSUE_UPDATE.to_string(),
                title: "Skipped Update".to_string(),
                command: "Issue → Todo".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: Some(workflow_spec::IssueUpdateConfig {
                    status: "Todo".to_string(),
                    assign_to_me: false,
                    skip_if_failed: false,
                    status_condition: "failed".to_string(),
                }),
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_3".to_string(),
                step_type: workflow_spec::STEP_TYPE_ISSUE_UPDATE.to_string(),
                title: "Move to In Review".to_string(),
                command: "Issue → In Review".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: Some(workflow_spec::IssueUpdateConfig {
                    status: "In Review".to_string(),
                    assign_to_me: true,
                    skip_if_failed: false,
                    status_condition: String::new(),
                }),
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_4".to_string(),
                step_type: "script".to_string(),
                title: "After Update".to_string(),
                command: "echo after".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];

        // Fail step 3 on initial run to verify skip_if_failed = false halts step 4.
        *h.mcp.issue_update_result.lock().unwrap() = Err("Jira 503".to_string());
        {
            let prepared = prepare_workflow_steps(&steps).unwrap();
            let mut conn = h.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, task_id, &prepared).unwrap();
        }
        h.runner
            .execute_workflow_sequence(task_id, dir.path().to_str().unwrap(), steps);

        {
            let conn = h.conn.lock().unwrap();
            assert_eq!(
                tasks::get_task_step(&conn, task_id, "workflow_step_1")
                    .unwrap()
                    .unwrap()
                    .status,
                "completed"
            );
            assert_eq!(
                tasks::get_task_step(&conn, task_id, "workflow_step_2")
                    .unwrap()
                    .unwrap()
                    .status,
                "skipped"
            );
            assert_eq!(
                tasks::get_task_step(&conn, task_id, "workflow_step_3")
                    .unwrap()
                    .unwrap()
                    .status,
                "failed"
            );
            assert_eq!(
                tasks::get_task_step(&conn, task_id, "workflow_step_4")
                    .unwrap()
                    .unwrap()
                    .status,
                "pending"
            );
        }

        // Now recover MCP and retry workflow from workflow_step_3.
        *h.mcp.issue_update_result.lock().unwrap() =
            Ok(crate::domains::issues::IssueUpdateOutcome {
                provider: "jira".to_string(),
                issue_key: "SF-42".to_string(),
                status: "In Review".to_string(),
                assigned_user: Some("alice".to_string()),
                details: "Updated SF-42 to In Review".to_string(),
            });
        h.runner
            .retry_workflow_steps(
                task_id,
                dir.path().to_str().unwrap().to_string(),
                Some("workflow_step_3".to_string()),
            )
            .unwrap();

        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        loop {
            let s4 = {
                let conn = h.conn.lock().unwrap();
                tasks::get_task_step(&conn, task_id, "workflow_step_4")
                    .unwrap()
                    .unwrap()
            };
            if s4.status == "completed" {
                break;
            }
            assert!(
                std::time::Instant::now() < deadline,
                "timed out waiting for workflow_step_4 to complete (status={})",
                s4.status
            );
            std::thread::sleep(Duration::from_millis(20));
        }

        let conn = h.conn.lock().unwrap();
        let s3 = tasks::get_task_step(&conn, task_id, "workflow_step_3")
            .unwrap()
            .unwrap();
        assert_eq!(s3.status, "completed");
        assert_eq!(s3.subtitle.as_deref(), Some("In Review · alice"));
    }

    #[test]
    fn reconstruct_retry_workflow_steps_errors_on_missing_or_malformed_typed_config() {
        for typed in [
            "github_mcp",
            "commit_push",
            "create_pull_request",
            "js_script",
            "js_install",
            "makefile",
            "ai_agent",
        ] {
            let missing_cfg = vec![make_task_step_fixture(
                1,
                "workflow_step_1",
                typed,
                "Typed step",
                "failed",
                Some("GitHub MCP: Create Pull Request"),
                None,
            )];
            let err_missing = reconstruct_retry_workflow_steps(&missing_cfg, None).unwrap_err();
            assert!(
                err_missing.contains("Missing config_json") && err_missing.contains(typed),
                "unexpected missing error for {typed}: {err_missing}"
            );

            let malformed_cfg = vec![make_task_step_fixture(
                1,
                "workflow_step_1",
                typed,
                "Typed step",
                "failed",
                Some("echo should not run as shell"),
                Some("{not valid json".to_string()),
            )];
            let err_malformed = reconstruct_retry_workflow_steps(&malformed_cfg, None).unwrap_err();
            assert!(
                err_malformed.contains("Invalid config_json") && err_malformed.contains(typed),
                "unexpected malformed error for {typed}: {err_malformed}"
            );
        }

        let unknown_type = vec![make_task_step_fixture(
            1,
            "workflow_step_1",
            "bogus_step_type",
            "Unknown",
            "failed",
            Some("echo nope"),
            None,
        )];
        let err_unknown = reconstruct_retry_workflow_steps(&unknown_type, None).unwrap_err();
        assert!(err_unknown.contains("Unsupported workflow step type"));
    }

    #[test]
    fn reconstruct_retry_workflow_steps_errors_on_unknown_or_notify_from_step_key() {
        let steps = vec![
            make_task_step_fixture(
                1,
                "workflow_step_1",
                "script",
                "Build",
                "completed",
                Some("pnpm build"),
                None,
            ),
            make_task_step_fixture(
                2,
                "workflow_step_1_notify",
                "slack_notification",
                "Slack → C1",
                "failed",
                Some("C1"),
                None,
            ),
            make_task_step_fixture(
                3,
                "workflow_step_2",
                "script",
                "Test",
                "failed",
                Some("pnpm test"),
                None,
            ),
        ];

        let err_unknown =
            reconstruct_retry_workflow_steps(&steps, Some("workflow_step_99")).unwrap_err();
        assert!(err_unknown.contains("workflow_step_99"));

        let err_notify =
            reconstruct_retry_workflow_steps(&steps, Some("workflow_step_1_notify")).unwrap_err();
        assert!(err_notify.contains("workflow_step_1_notify"));

        let err_empty = reconstruct_retry_workflow_steps(&[], Some("workflow_step_1")).unwrap_err();
        assert!(err_empty.contains("workflow_step_1"));
        assert!(
            reconstruct_retry_workflow_steps(&[], None)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn reconstruct_retry_workflow_steps_end_to_end_preserves_ai_agent_in_sqlite() {
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let task = seed_setup_test_task(&conn);

        let ai_cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: Some("sonnet".to_string()),
            effort: Some("high".to_string()),
            permission_mode: "acceptEdits".to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Implement SF-42".to_string(),
        };
        let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "PR body".to_string(),
            prompt: "Write PR".to_string(),
            agent: "claude".to_string(),
            model: Some("haiku".to_string()),
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        };

        let initial_steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "ai_agent".to_string(),
                title: "Implement".to_string(),
                command: workflow_spec::format_ai_agent_summary(&ai_cfg),
                agent_config: Some(ai_cfg.clone()),
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: Some(workflow_spec::SlackNotificationConfig {
                    channel_id: "C777".to_string(),
                    message_template: "Done {key}".to_string(),
                }),
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "create_pull_request".to_string(),
                title: "Create PR".to_string(),
                command: workflow_spec::format_create_pr_summary(&pr_cfg),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: Some(pr_cfg.clone()),
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];

        let initial_prepared = prepare_workflow_steps(&initial_steps).unwrap();
        start_workflow_steps_tx(&mut conn, task.id, &initial_prepared).unwrap();
        tasks::finish_task_step(&conn, task.id, "workflow_step_1", "failed", Some("err")).unwrap();
        telemetry::upsert_step_session(&conn, task.id, "workflow_step_1", "sess-ai-1").unwrap();

        let existing_steps = tasks::list_task_steps(&conn, task.id).unwrap();
        let to_run =
            reconstruct_retry_workflow_steps(&existing_steps, Some("workflow_step_1")).unwrap();
        assert_eq!(to_run.len(), 2);
        assert_eq!(to_run[0].step_type, "ai_agent");
        assert_eq!(to_run[0].agent_config.as_ref(), Some(&ai_cfg));

        let prepared = prepare_workflow_steps(&to_run).unwrap();
        let step_keys: Vec<String> = to_run.iter().map(|s| s.step_key.clone()).collect();
        let reset = retry_workflow_steps_tx(&mut conn, task.id, &prepared, &step_keys).unwrap();
        assert_eq!(reset.len(), 3);

        let persisted_ai = tasks::get_task_step(&conn, task.id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted_ai.step_type, "ai_agent");
        assert_eq!(persisted_ai.status, "pending");
        let persisted_cfg: workflow_spec::AiAgentConfig =
            serde_json::from_str(persisted_ai.config_json.as_deref().unwrap()).unwrap();
        assert_eq!(persisted_cfg, ai_cfg);
        assert_eq!(persisted_cfg.permission_mode, "acceptEdits");
        assert!(persisted_cfg.interactive);
        assert!(
            telemetry::get_step_telemetry(&conn, task.id, "workflow_step_1")
                .unwrap()
                .is_none()
        );

        let persisted_notify = tasks::get_task_step(&conn, task.id, "workflow_step_1_notify")
            .unwrap()
            .unwrap();
        assert_eq!(persisted_notify.step_type, "slack_notification");
        assert_eq!(persisted_notify.status, "pending");

        let persisted_pr = tasks::get_task_step(&conn, task.id, "workflow_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(persisted_pr.step_type, "create_pull_request");
        let persisted_pr_cfg: workflow_spec::CreatePullRequestStepConfig =
            serde_json::from_str(persisted_pr.config_json.as_deref().unwrap()).unwrap();
        assert_eq!(persisted_pr_cfg, pr_cfg);
    }

    #[test]
    fn step_log_buffer_flushes_at_size_threshold_and_preserves_order() {
        assert_eq!(LOG_BATCH_MAX_BYTES, 32 * 1024);
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let task = seed_setup_test_task(&conn);
        tasks::upsert_task_step(
            &conn,
            task.id,
            "s1",
            "Step 1",
            "in_progress",
            None,
            "hdr\n",
            true,
            false,
        )
        .unwrap();

        let buf = StepLogBuffer::new(LOG_BATCH_MAX_BYTES, LOG_BATCH_MAX_AGE);
        let mut flush_calls = 0usize;

        assert_eq!(buf.push(task.id, "s1", ""), PushOutcome::Empty);
        let c1 = "a".repeat(16 * 1024);
        assert_eq!(buf.push(task.id, "s1", &c1), PushOutcome::Buffered);
        let c2 = "b".repeat(15 * 1024);
        assert_eq!(buf.push(task.id, "s1", &c2), PushOutcome::Buffered);

        assert_eq!(flush_calls, 0);
        assert_eq!(
            tasks::get_task_step(&conn, task.id, "s1")
                .unwrap()
                .unwrap()
                .logs,
            "hdr\n"
        );

        let c3 = "c".repeat(2 * 1024);
        assert_eq!(buf.push(task.id, "s1", &c3), PushOutcome::FlushNeeded);

        let flushed = buf
            .flush_step_with(task.id, "s1", |batch| {
                flush_calls += 1;
                tasks::append_task_step_logs_batch(&conn, batch)
            })
            .unwrap();
        assert_eq!(flushed, 1);
        assert_eq!(flush_calls, 1);

        let expected = format!("hdr\n{c1}{c2}{c3}");
        assert_eq!(
            tasks::get_task_step(&conn, task.id, "s1")
                .unwrap()
                .unwrap()
                .logs,
            expected
        );

        let flushed_again = buf
            .flush_step_with(task.id, "s1", |batch| {
                flush_calls += 1;
                tasks::append_task_step_logs_batch(&conn, batch)
            })
            .unwrap();
        assert_eq!(flushed_again, 0);
        assert_eq!(flush_calls, 1);
    }

    #[test]
    fn step_log_buffer_flushes_on_time_threshold_via_flusher_thread() {
        assert_eq!(LOG_BATCH_MAX_AGE, Duration::from_millis(150));
        let conn = Arc::new(Mutex::new(rusqlite::Connection::open_in_memory().unwrap()));
        {
            let guard = conn.lock().unwrap();
            db::init_schema(&guard).unwrap();
            let task = seed_setup_test_task(&guard);
            tasks::upsert_task_step(
                &guard,
                task.id,
                "s_time",
                "Timed",
                "in_progress",
                None,
                "",
                true,
                false,
            )
            .unwrap();
        }
        let task_id = {
            let guard = conn.lock().unwrap();
            tasks::list_tasks(&guard).unwrap()[0].id
        };

        let buf = Arc::new(StepLogBuffer::new(32 * 1024, Duration::from_millis(30)));
        let conn_for_thread = Arc::clone(&conn);
        let flush_fn: StepLogFlushFn = Arc::new(move |batch| {
            let guard = conn_for_thread.lock().map_err(|e| e.to_string())?;
            tasks::append_task_step_logs_batch(&guard, batch)
        });
        let handle = StepLogBuffer::spawn_flusher_thread(Arc::clone(&buf), flush_fn);

        assert_eq!(
            buf.push(task_id, "s_time", "timed-chunk\n"),
            PushOutcome::Buffered
        );

        let start = Instant::now();
        let mut persisted = String::new();
        while start.elapsed() < Duration::from_secs(1) {
            {
                let guard = conn.lock().unwrap();
                persisted = tasks::get_task_step(&guard, task_id, "s_time")
                    .unwrap()
                    .unwrap()
                    .logs;
            }
            if persisted == "timed-chunk\n" {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(persisted, "timed-chunk\n");

        buf.shutdown();
        handle.join().unwrap();
    }

    #[test]
    fn step_log_buffer_explicit_flush_on_finish_error_and_shutdown() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let task = seed_setup_test_task(&conn);
        for (sk, title) in [
            ("s_ok", "OK"),
            ("s_err", "Err"),
            ("s_shut1", "Shut1"),
            ("s_shut2", "Shut2"),
        ] {
            tasks::upsert_task_step(
                &conn,
                task.id,
                sk,
                title,
                "in_progress",
                None,
                "",
                true,
                false,
            )
            .unwrap();
        }

        let buf = StepLogBuffer::new(32 * 1024, Duration::from_secs(60));
        buf.push(task.id, "s_ok", "ok-line-1\n");
        buf.push(task.id, "s_ok", "ok-line-2\n");
        let finished_ok = buf
            .with_flushed_step(task.id, "s_ok", |pending| {
                let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
                if let Some(chunk) = pending {
                    tasks::append_task_step_log(&tx, task.id, "s_ok", chunk)?;
                }
                let step =
                    tasks::finish_task_step(&tx, task.id, "s_ok", "completed", Some("done"))?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(step)
            })
            .unwrap();
        assert_eq!(finished_ok.status, "completed");
        assert_eq!(finished_ok.logs, "ok-line-1\nok-line-2\n");

        buf.push(task.id, "s_err", "boom\n");
        let finished_err = buf
            .with_flushed_step(task.id, "s_err", |pending| {
                let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
                if let Some(chunk) = pending {
                    tasks::append_task_step_log(&tx, task.id, "s_err", chunk)?;
                }
                let step = tasks::finish_task_step(&tx, task.id, "s_err", "failed", Some("err"))?;
                tx.commit().map_err(|e| e.to_string())?;
                Ok(step)
            })
            .unwrap();
        assert_eq!(finished_err.status, "failed");
        assert_eq!(finished_err.logs, "boom\n");

        buf.push(task.id, "s_shut1", "shut-1\n");
        buf.push(task.id, "s_shut2", "shut-2\n");
        let count = buf
            .flush_all_with(|batch| tasks::append_task_step_logs_batch(&conn, batch))
            .unwrap();
        assert_eq!(count, 2);
        assert_eq!(
            tasks::get_task_step(&conn, task.id, "s_shut1")
                .unwrap()
                .unwrap()
                .logs,
            "shut-1\n"
        );
        assert_eq!(
            tasks::get_task_step(&conn, task.id, "s_shut2")
                .unwrap()
                .unwrap()
                .logs,
            "shut-2\n"
        );
    }

    #[test]
    fn step_log_buffer_preserves_chunk_order_under_concurrent_flushes() {
        let conn = Arc::new(Mutex::new(rusqlite::Connection::open_in_memory().unwrap()));
        let task_id = {
            let guard = conn.lock().unwrap();
            db::init_schema(&guard).unwrap();
            let task = seed_setup_test_task(&guard);
            for (sk, title) in [("s1", "S1"), ("s2", "S2")] {
                tasks::upsert_task_step(
                    &guard,
                    task.id,
                    sk,
                    title,
                    "in_progress",
                    None,
                    "",
                    true,
                    false,
                )
                .unwrap();
            }
            task.id
        };

        let buf = Arc::new(StepLogBuffer::new(128, Duration::from_millis(2)));
        let done = Arc::new(std::sync::atomic::AtomicBool::new(false));

        let buf_flusher = Arc::clone(&buf);
        let conn_flusher = Arc::clone(&conn);
        let done_flusher = Arc::clone(&done);
        let flusher = std::thread::spawn(move || {
            while !done_flusher.load(std::sync::atomic::Ordering::Relaxed) {
                let _ = buf_flusher.flush_due_with(Instant::now(), |batch| {
                    let guard = conn_flusher.lock().map_err(|e| e.to_string())?;
                    tasks::append_task_step_logs_batch(&guard, batch)
                });
                std::thread::yield_now();
            }
        });

        let mut writers = Vec::new();
        for step_key in ["s1", "s2"] {
            let buf_w = Arc::clone(&buf);
            let conn_w = Arc::clone(&conn);
            let sk = step_key.to_string();
            writers.push(std::thread::spawn(move || {
                for i in 0..100 {
                    let chunk = format!("{sk}:{i:03}\n");
                    if buf_w.push(task_id, &sk, &chunk) == PushOutcome::FlushNeeded {
                        let _ = buf_w.flush_step_with(task_id, &sk, |batch| {
                            let guard = conn_w.lock().map_err(|e| e.to_string())?;
                            tasks::append_task_step_logs_batch(&guard, batch)
                        });
                    }
                }
            }));
        }

        for w in writers {
            w.join().unwrap();
        }
        done.store(true, std::sync::atomic::Ordering::Relaxed);
        flusher.join().unwrap();

        buf.flush_all_with(|batch| {
            let guard = conn.lock().map_err(|e| e.to_string())?;
            tasks::append_task_step_logs_batch(&guard, batch)
        })
        .unwrap();

        let guard = conn.lock().unwrap();
        for sk in ["s1", "s2"] {
            let expected: String = (0..100).map(|i| format!("{sk}:{i:03}\n")).collect();
            let actual = tasks::get_task_step(&guard, task_id, sk)
                .unwrap()
                .unwrap()
                .logs;
            assert_eq!(actual, expected);
        }
    }

    #[test]
    fn step_log_buffer_discard_prevents_pre_retry_logs_from_overwriting_reset() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let task = seed_setup_test_task(&conn);
        tasks::upsert_task_step(
            &conn,
            task.id,
            "s_retry",
            "Retry",
            "in_progress",
            None,
            "old-header\n",
            true,
            false,
        )
        .unwrap();

        let buf = StepLogBuffer::new(32 * 1024, Duration::from_secs(60));
        buf.push(task.id, "s_retry", "stale-1\n");
        buf.push(task.id, "s_retry", "stale-2\n");

        let discard = vec!["s_retry".to_string()];
        buf.with_discarded_steps(task.id, Some(&discard), || {
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "s_retry",
                "script",
                "Retry",
                "in_progress",
                None,
                "new-header\n",
                None,
                true,
                false,
            )
            .unwrap();
        });

        buf.push(task.id, "s_retry", "post\n");
        buf.flush_all_with(|batch| tasks::append_task_step_logs_batch(&conn, batch))
            .unwrap();

        let actual = tasks::get_task_step(&conn, task.id, "s_retry")
            .unwrap()
            .unwrap()
            .logs;
        assert_eq!(actual, "new-header\npost\n");
    }

    #[test]
    fn step_log_buffer_retains_chunks_in_order_on_transient_flush_error() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let task = seed_setup_test_task(&conn);
        tasks::upsert_task_step(
            &conn,
            task.id,
            "s_err_rec",
            "ErrRec",
            "in_progress",
            None,
            "",
            true,
            false,
        )
        .unwrap();

        let buf = StepLogBuffer::new(32 * 1024, Duration::from_secs(60));
        buf.push(task.id, "s_err_rec", "first\n");

        let err = buf
            .flush_step_with(task.id, "s_err_rec", |_| {
                Err("transient sqlite busy".to_string())
            })
            .unwrap_err();
        assert!(err.contains("transient"));

        buf.push(task.id, "s_err_rec", "second\n");
        buf.flush_all_with(|batch| tasks::append_task_step_logs_batch(&conn, batch))
            .unwrap();

        let actual = tasks::get_task_step(&conn, task.id, "s_err_rec")
            .unwrap()
            .unwrap()
            .logs;
        assert_eq!(actual, "first\nsecond\n");
    }

    #[test]
    fn workflow_runner_executes_fail_fast_sequence_and_triggers_slack_sidekick_without_halting() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt_str = tmp.path().to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt_str).id
        };

        *h.mcp.slack_result.lock().unwrap() = Err("slack offline".to_string());

        let steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "github_mcp".to_string(),
                title: "Step 1".to_string(),
                command: "pull_request_read".to_string(),
                agent_config: None,
                github_config: Some(workflow_spec::GithubMcpStepConfig {
                    owner: Some("acme".to_string()),
                    repo: Some("web".to_string()),
                    pull_number: Some(10),
                    ..make_base_gh_cfg("pull_request_read")
                }),
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: Some(workflow_spec::SlackNotificationConfig {
                    channel_id: "C9".to_string(),
                    message_template: "Finished {step_label}".to_string(),
                }),
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "ai_agent".to_string(),
                title: "Step 2 Fails".to_string(),
                command: "unsupported".to_string(),
                agent_config: Some(workflow_spec::AiAgentConfig {
                    agent: "unknown-agent".to_string(),
                    model: None,
                    effort: None,
                    permission_mode: "default".to_string(),
                    sandbox: false,
                    interactive: false,
                    prompt: "noop".to_string(),
                }),
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_3".to_string(),
                step_type: "github_mcp".to_string(),
                title: "Step 3 Skipped On Fail-Fast".to_string(),
                command: "pull_request_read".to_string(),
                agent_config: None,
                github_config: Some(workflow_spec::GithubMcpStepConfig {
                    owner: Some("acme".to_string()),
                    repo: Some("web".to_string()),
                    pull_number: Some(11),
                    ..make_base_gh_cfg("pull_request_read")
                }),
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];

        let prepared = prepare_workflow_steps(&steps).unwrap();
        h.runner
            .repo
            .start_workflow_steps_tx(task_id, &prepared)
            .unwrap();
        h.runner.execute_workflow_sequence(task_id, wt_str, steps);

        // Slack sidekick failure did NOT prevent step 2 from running; step 2 failure halted step 3.
        let conn = h.conn.lock().unwrap();
        let s1 = tasks::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        let s1_notify = tasks::get_task_step(&conn, task_id, "workflow_step_1_notify")
            .unwrap()
            .unwrap();
        let s2 = tasks::get_task_step(&conn, task_id, "workflow_step_2")
            .unwrap()
            .unwrap();
        let s3 = tasks::get_task_step(&conn, task_id, "workflow_step_3")
            .unwrap()
            .unwrap();
        assert_eq!(s1.status, "completed");
        assert_eq!(s1_notify.status, "failed");
        assert_eq!(s2.status, "failed");
        assert_eq!(s3.status, "pending");
        assert_eq!(h.mcp.github_calls.lock().unwrap().len(), 1);
    }

    #[test]
    fn workflow_runner_start_project_setup_skips_when_no_package_json_and_emits_updated() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt_str = tmp.path().to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt_str).id
        };

        let step = h
            .runner
            .start_project_setup(task_id, wt_str.to_string())
            .unwrap();
        assert_eq!(step.step_key, "project_setup");
        assert_eq!(step.status, "skipped");
        assert_eq!(step.subtitle.as_deref(), Some("No package.json detected"));

        let updates = h.events.step_updated.lock().unwrap();
        assert_eq!(updates.len(), 1);
        assert_eq!(updates[0].task_id, task_id);
        assert_eq!(updates[0].step.status, "skipped");
    }

    #[test]
    fn step_log_flusher_flushes_via_fake_repo_and_joins_on_shutdown() {
        let conn = Arc::new(Mutex::new(rusqlite::Connection::open_in_memory().unwrap()));
        let task_id = {
            let guard = conn.lock().unwrap();
            db::init_schema(&guard).unwrap();
            let task = seed_setup_test_task(&guard);
            tasks::upsert_task_step(
                &guard,
                task.id,
                "s_flusher",
                "Flusher",
                "in_progress",
                None,
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
        let flusher = StepLogFlusher::new(repo);
        flusher.push_and_flush_if_needed(task_id, "s_flusher", "line-1\n");

        let seen = flusher
            .flush_task_and_run(task_id, || {
                let guard = conn.lock().unwrap();
                Ok(tasks::get_task_step(&guard, task_id, "s_flusher")
                    .unwrap()
                    .unwrap()
                    .logs)
            })
            .unwrap();
        assert_eq!(seen, "line-1\n");

        flusher.push_and_flush_if_needed(task_id, "s_flusher", "line-2\n");
        flusher.shutdown();

        let guard = conn.lock().unwrap();
        let after = tasks::get_task_step(&guard, task_id, "s_flusher")
            .unwrap()
            .unwrap();
        assert_eq!(after.logs, "line-1\nline-2\n");
    }

    #[test]
    fn step_log_flusher_flushes_pending_logs_on_drop_and_restores_on_with_flushed_step_error() {
        let conn = Arc::new(Mutex::new(rusqlite::Connection::open_in_memory().unwrap()));
        let task_id = {
            let guard = conn.lock().unwrap();
            db::init_schema(&guard).unwrap();
            let task = seed_setup_test_task(&guard);
            tasks::upsert_task_step(
                &guard,
                task.id,
                "s_drop",
                "Drop",
                "in_progress",
                None,
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
        {
            let flusher = StepLogFlusher::new(repo);
            flusher.push_and_flush_if_needed(task_id, "s_drop", "buffered-before-err\n");
            let err = flusher
                .with_flushed_step(task_id, "s_drop", |pending| {
                    assert_eq!(pending, Some("buffered-before-err\n"));
                    Err::<(), String>("simulated step finish failure".to_string())
                })
                .unwrap_err();
            assert!(err.contains("simulated step finish failure"));
            // Drop runs here without explicit shutdown(); pending chunk must be flushed.
        }

        let guard = conn.lock().unwrap();
        let persisted = tasks::get_task_step(&guard, task_id, "s_drop")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.logs, "buffered-before-err\n");
    }

    #[test]
    fn workflow_runner_aborts_sequence_when_task_deleted_mid_workflow_or_db_poisoned() {
        use super::super::WorkflowRunner;
        use super::super::test_fixtures::{
            FakeClaudeHooksPreparer, FakeEventSink, FakeLlmCompleter, FakeMcpBridge,
            FakePrRefreshTrigger, FakeTerminalSpawner,
        };

        let tmp = crate::test_support::tempdir().unwrap();
        let wt_str = tmp.path().to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt_str).id
        };

        // Custom MCP bridge that deletes the task while step 1 runs.
        struct TaskDeletingMcpBridge {
            conn: Arc<Mutex<rusqlite::Connection>>,
            task_id: i64,
            calls: Mutex<Vec<String>>,
        }
        impl super::super::WorkflowMcpBridge for TaskDeletingMcpBridge {
            fn call_github_tool(
                &self,
                _project_id: i64,
                tool_name: &str,
                _arguments: serde_json::Value,
            ) -> Result<serde_json::Value, String> {
                self.calls.lock().unwrap().push(tool_name.to_string());
                let guard = self.conn.lock().unwrap();
                tasks::delete_task(&guard, self.task_id)?;
                Ok(serde_json::json!({ "deleted": true }))
            }
            fn find_or_create_pull_request(
                &self,
                _project_id: i64,
                _owner: &str,
                _repo: &str,
                _head: &str,
                _base: &str,
                _title: &str,
                _body: &str,
                _draft: bool,
            ) -> Result<crate::domains::pull_requests::CreatePrOutcome, String> {
                unreachable!()
            }
            fn get_pull_request_metadata(
                &self,
                _project_id: i64,
                _owner: &str,
                _repo: &str,
                _pull_number: u64,
            ) -> Result<crate::domains::pull_requests::GithubPullRequestMetadata, String>
            {
                unreachable!()
            }
            fn update_pull_request_body(
                &self,
                _project_id: i64,
                _owner: &str,
                _repo: &str,
                _pull_number: u64,
                _body: &str,
            ) -> Result<String, String> {
                unreachable!()
            }
            fn send_slack_message(
                &self,
                _project_id: i64,
                _channel_id: &str,
                _message: &str,
            ) -> Result<(String, String), String> {
                self.calls.lock().unwrap().push("slack".to_string());
                Ok(("Acme".to_string(), "ok".to_string()))
            }
            fn update_issue(
                &self,
                _project_id: i64,
                _issue_source: &str,
                _issue_key: &str,
                _issue_url: Option<&str>,
                _target_status: &str,
                _assign_to_me: bool,
            ) -> Result<crate::domains::issues::IssueUpdateOutcome, String> {
                unreachable!()
            }
        }

        let mcp = Arc::new(TaskDeletingMcpBridge {
            conn: Arc::clone(&h.conn),
            task_id,
            calls: Mutex::new(Vec::new()),
        });
        let runner = WorkflowRunner {
            repo: Arc::new(SqliteWorkflowRepo::new(Arc::clone(&h.conn))),
            events: Arc::new(FakeEventSink::new()),
            log_flusher: None,
            terminal: Arc::new(FakeTerminalSpawner::succeeding(true)),
            llm: Arc::new(FakeLlmCompleter::new(Ok("ok".into()), Ok("ok".into()))),
            pr_refresh: Arc::new(FakePrRefreshTrigger::new()),
            mcp: Arc::clone(&mcp) as Arc<dyn super::super::WorkflowMcpBridge>,
            hooks: Arc::new(FakeClaudeHooksPreparer {
                port: 0,
                settings_path: None,
            }),
            review_queue: Arc::new(super::ReviewExecutionQueue::new()),
            process_registry: Arc::new(crate::process_registry::ProcessRegistry::new()),
            sleep_inhibitor: None,
        };

        let marker = tmp.path().join("step2_must_not_run.txt");
        let steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "github_mcp".to_string(),
                title: "Step 1 Deletes Task".to_string(),
                command: "pull_request_read".to_string(),
                agent_config: None,
                github_config: Some(workflow_spec::GithubMcpStepConfig {
                    owner: Some("acme".to_string()),
                    repo: Some("web".to_string()),
                    pull_number: Some(1),
                    ..make_base_gh_cfg("pull_request_read")
                }),
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: Some(workflow_spec::SlackNotificationConfig {
                    channel_id: "C1".to_string(),
                    message_template: "Should not send after delete".to_string(),
                }),
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "script".to_string(),
                title: "Step 2 Must Not Run".to_string(),
                command: format!("touch '{}'", marker.display()),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];

        let prepared = prepare_workflow_steps(&steps).unwrap();
        runner
            .repo
            .start_workflow_steps_tx(task_id, &prepared)
            .unwrap();
        runner.execute_workflow_sequence(task_id, wt_str, steps.clone());

        assert!(
            !marker.exists(),
            "step 2 must NOT run after task is deleted mid-workflow"
        );
        assert_eq!(
            *mcp.calls.lock().unwrap(),
            vec!["pull_request_read".to_string()],
            "Slack sidekick must NOT run after task deletion"
        );

        // Also verify DB lock poison aborts cleanly before executing any step.
        let poisoned_conn = Arc::new(Mutex::new(rusqlite::Connection::open_in_memory().unwrap()));
        let _ = std::panic::catch_unwind({
            let c = Arc::clone(&poisoned_conn);
            move || {
                let _guard = c.lock().unwrap();
                panic!("intentional poison");
            }
        });
        let poisoned_runner = WorkflowRunner {
            repo: Arc::new(SqliteWorkflowRepo::new(poisoned_conn)),
            events: Arc::new(FakeEventSink::new()),
            log_flusher: None,
            terminal: Arc::new(FakeTerminalSpawner::succeeding(true)),
            llm: Arc::new(FakeLlmCompleter::new(Ok("ok".into()), Ok("ok".into()))),
            pr_refresh: Arc::new(FakePrRefreshTrigger::new()),
            mcp: Arc::new(FakeMcpBridge::new()),
            hooks: Arc::new(FakeClaudeHooksPreparer {
                port: 0,
                settings_path: None,
            }),
            review_queue: Arc::new(super::ReviewExecutionQueue::new()),
            process_registry: Arc::new(crate::process_registry::ProcessRegistry::new()),
            sleep_inhibitor: None,
        };
        poisoned_runner.execute_workflow_sequence(999, wt_str, vec![steps[1].clone()]);
        assert!(
            !marker.exists(),
            "step must NOT run when DB mutex is poisoned"
        );
    }

    #[test]
    fn concurrent_start_workflow_steps_on_same_task_serializes_cleanly() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt_str = tmp.path().to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt_str).id
        };

        let make_steps = |tag: &str| {
            vec![WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "github_mcp".to_string(),
                title: format!("Launch {tag}"),
                command: "pull_request_read".to_string(),
                agent_config: None,
                github_config: Some(workflow_spec::GithubMcpStepConfig {
                    owner: Some("acme".to_string()),
                    repo: Some("web".to_string()),
                    pull_number: Some(1),
                    ..make_base_gh_cfg("pull_request_read")
                }),
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            }]
        };

        let r1 = h.runner.clone();
        let r2 = h.runner.clone();
        let wt1 = wt_str.to_string();
        let wt2 = wt_str.to_string();
        let s1 = make_steps("A");
        let s2 = make_steps("B");

        let t1 = std::thread::spawn(move || r1.start_workflow_steps(task_id, wt1, s1));
        let t2 = std::thread::spawn(move || r2.start_workflow_steps(task_id, wt2, s2));

        let res1 = t1.join().unwrap().unwrap();
        let res2 = t2.join().unwrap().unwrap();
        assert_eq!(res1.len(), 1);
        assert_eq!(res2.len(), 1);

        // Wait briefly for the spawned sequences to finish the mocked MCP call cleanly.
        let deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < deadline {
            let conn = h.conn.lock().unwrap();
            let step = tasks::get_task_step(&conn, task_id, "workflow_step_1")
                .unwrap()
                .unwrap();
            if step.status == "completed" {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }
        let conn = h.conn.lock().unwrap();
        let step = tasks::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step.status, "completed");
    }

    #[test]
    fn pr_review_sub_workflow_deduplicates_runs_fifo_and_isolates_failures() {
        struct RecordingReviewMcpBridge {
            calls: Mutex<Vec<String>>,
        }
        impl super::super::WorkflowMcpBridge for RecordingReviewMcpBridge {
            fn call_github_tool(
                &self,
                _project_id: i64,
                _tool_name: &str,
                arguments: serde_json::Value,
            ) -> Result<serde_json::Value, String> {
                let body = arguments
                    .get("body")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                self.calls.lock().unwrap().push(body.clone());
                if body.starts_with("bob:") {
                    return Err("intentional review 102 failure".to_string());
                }
                Ok(serde_json::json!({ "ok": true }))
            }

            fn find_or_create_pull_request(
                &self,
                _project_id: i64,
                _owner: &str,
                _repo: &str,
                _head: &str,
                _base: &str,
                _title: &str,
                _body: &str,
                _draft: bool,
            ) -> Result<crate::domains::pull_requests::CreatePrOutcome, String> {
                Err("unused".to_string())
            }

            fn get_pull_request_metadata(
                &self,
                _project_id: i64,
                _owner: &str,
                _repo: &str,
                _pull_number: u64,
            ) -> Result<crate::domains::pull_requests::GithubPullRequestMetadata, String>
            {
                Err("unused".to_string())
            }

            fn update_pull_request_body(
                &self,
                _project_id: i64,
                _owner: &str,
                _repo: &str,
                _pull_number: u64,
                _body: &str,
            ) -> Result<String, String> {
                Err("unused".to_string())
            }

            fn send_slack_message(
                &self,
                _project_id: i64,
                _channel_id: &str,
                _message: &str,
            ) -> Result<(String, String), String> {
                Ok(("Acme".to_string(), "ok".to_string()))
            }
            fn update_issue(
                &self,
                _project_id: i64,
                _issue_source: &str,
                _issue_key: &str,
                _issue_url: Option<&str>,
                _target_status: &str,
                _assign_to_me: bool,
            ) -> Result<crate::domains::issues::IssueUpdateOutcome, String> {
                unreachable!()
            }
        }

        let tmp = crate::test_support::tempdir().unwrap();
        let wt_str = tmp.path().to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt_str).id
        };
        let mcp = Arc::new(RecordingReviewMcpBridge {
            calls: Mutex::new(Vec::new()),
        });
        let mut runner = h.runner.clone();
        runner.mcp = Arc::clone(&mcp) as Arc<dyn super::super::WorkflowMcpBridge>;

        // Seed a create_pull_request step with a 2-step review_sub_workflow.
        let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "## Summary\n{summary}".to_string(),
            prompt: "Write PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: vec![
                workflow_spec::WorkflowStepInput {
                    step_type: "github_mcp".to_string(),
                    label: Some("Address feedback".to_string()),
                    command: "GitHub MCP: Add Issue Comment".to_string(),
                    config: None,
                    github_config: Some(workflow_spec::GithubMcpStepConfig {
                        owner: Some("acme".to_string()),
                        repo: Some("web".to_string()),
                        issue_number: Some(7),
                        body: Some("{review_author}:step1:{review_type}".to_string()),
                        ..make_base_gh_cfg("add_issue_comment")
                    }),
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: None,
                    js_install_config: None,
                    makefile_config: None,
                    slack_notification: None,
                    issue_update: None,
                    retry_limit: None,
                    failure_sub_workflow: Vec::new(),
                },
                workflow_spec::WorkflowStepInput {
                    step_type: "github_mcp".to_string(),
                    label: Some("Post summary".to_string()),
                    command: "GitHub MCP: Add Issue Comment".to_string(),
                    config: None,
                    github_config: Some(workflow_spec::GithubMcpStepConfig {
                        owner: Some("acme".to_string()),
                        repo: Some("web".to_string()),
                        issue_number: Some(7),
                        body: Some("{review_author}:step2:{review_comment_count}".to_string()),
                        ..make_base_gh_cfg("add_issue_comment")
                    }),
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: None,
                    js_install_config: None,
                    makefile_config: None,
                    slack_notification: None,
                    issue_update: None,
                    retry_limit: None,
                    failure_sub_workflow: Vec::new(),
                },
            ],
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        };
        {
            let conn = h.conn.lock().unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task_id,
                "workflow_step_1",
                "create_pull_request",
                "Create Pull Request",
                "completed",
                Some("https://github.com/acme/web/pull/7"),
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
        }

        let make_review =
            |id: i64, author: &str, rtype: &str, count: usize| workflow_spec::PrReviewStepConfig {
                parent_step_key: String::new(),
                github_review_id: id,
                review_type: rtype.to_string(),
                reviewer_login: author.to_string(),
                review_body: format!("Feedback from {author}"),
                comments: vec![],
                comment_count: count,
                submitted_at: Some("2026-12-01T12:00:00Z".to_string()),
                html_url: Some(format!(
                    "https://github.com/acme/web/pull/7#pullrequestreview-{id}"
                )),
            };

        // Enqueue 3 reviews concurrently: 101 (alice, succeeds), 102 (bob, fails step 1), 103 (carol, succeeds).
        assert!(
            runner
                .start_pr_review_sub_workflow(
                    task_id,
                    make_review(101, "alice", workflow_spec::REVIEW_TYPE_COMMENTS, 2)
                )
                .unwrap()
        );
        // Duplicate review 101 must be skipped atomically.
        assert!(
            !runner
                .start_pr_review_sub_workflow(
                    task_id,
                    make_review(101, "alice", workflow_spec::REVIEW_TYPE_COMMENTS, 2)
                )
                .unwrap()
        );
        assert!(
            runner
                .start_pr_review_sub_workflow(
                    task_id,
                    make_review(102, "bob", workflow_spec::REVIEW_TYPE_REQUEST_CHANGES, 1)
                )
                .unwrap()
        );
        assert!(
            runner
                .start_pr_review_sub_workflow(
                    task_id,
                    make_review(103, "carol", workflow_spec::REVIEW_TYPE_REQUEST_CHANGES, 3)
                )
                .unwrap()
        );

        // Wait for the last queued step (review_103_step_2) to complete.
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let conn = h.conn.lock().unwrap();
            let s3 = tasks::get_task_step(&conn, task_id, "review_103_step_2").unwrap();
            if s3.as_ref().is_some_and(|s| s.status == "completed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }

        let conn = h.conn.lock().unwrap();
        // Review 101: auto-generated review step + both sub-steps completed with timestamps.
        let r101_0 = tasks::get_task_step(&conn, task_id, "review_101_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(r101_0.step_type, workflow_spec::STEP_TYPE_PR_REVIEW);
        assert_eq!(r101_0.status, "completed");
        assert_eq!(r101_0.subtitle.as_deref(), Some("2 comments · comments"));
        let r101_1 = tasks::get_task_step(&conn, task_id, "review_101_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(r101_1.status, "completed");
        assert!(r101_1.started_at.is_some() && r101_1.completed_at.is_some());
        let r101_2 = tasks::get_task_step(&conn, task_id, "review_101_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(r101_2.status, "completed");

        // Review 102: step 1 failed, step 2 stayed pending, did NOT block review 103.
        let r102_1 = tasks::get_task_step(&conn, task_id, "review_102_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(r102_1.status, "failed");
        let r102_2 = tasks::get_task_step(&conn, task_id, "review_102_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(r102_2.status, "pending");

        // Review 103: ran after review 102 failed and completed cleanly.
        let r103_2 = tasks::get_task_step(&conn, task_id, "review_103_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(r103_2.status, "completed");

        // Verify strict FIFO execution order and placeholder rendering.
        assert_eq!(
            *mcp.calls.lock().unwrap(),
            vec![
                "alice:step1:comments".to_string(),
                "alice:step2:2".to_string(),
                "bob:step1:request changes".to_string(),
                "carol:step1:request changes".to_string(),
                "carol:step2:3".to_string(),
            ]
        );

        // Verify retry reconstruction scopes cleanly to review 102's branch only.
        let all_steps = tasks::list_task_steps(&conn, task_id).unwrap();
        let retry_steps =
            reconstruct_retry_workflow_steps(&all_steps, Some("review_102_step_1")).unwrap();
        let retry_keys: Vec<&str> = retry_steps.iter().map(|s| s.step_key.as_str()).collect();
        assert_eq!(retry_keys, vec!["review_102_step_1", "review_102_step_2"]);
    }

    #[test]
    fn issue_update_workflow_execution_handles_stop_continue_and_failed_condition() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt = tmp.path().to_str().unwrap();

        // Case 1: skip_if_failed = false stops workflow before step 2.
        let h1 = build_test_runner_harness();
        let t1 = {
            let conn = h1.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt).id
        };
        *h1.mcp.issue_update_result.lock().unwrap() = Err("API down".to_string());
        let steps_stop = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "script".to_string(),
                title: "Step 1".to_string(),
                command: "echo one".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: Some(workflow_spec::IssueUpdateConfig {
                    status: "In Progress".to_string(),
                    assign_to_me: false,
                    skip_if_failed: false,
                    status_condition: String::new(),
                }),
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "script".to_string(),
                title: "Step 2".to_string(),
                command: "echo two".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];
        let prep1 = prepare_workflow_steps(&steps_stop).unwrap();
        {
            let mut conn = h1.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, t1, &prep1).unwrap();
        }
        h1.runner.execute_workflow_sequence(t1, wt, steps_stop);
        {
            let conn = h1.conn.lock().unwrap();
            assert_eq!(
                tasks::get_task_step(&conn, t1, "workflow_step_1_issue_update")
                    .unwrap()
                    .unwrap()
                    .status,
                "failed"
            );
            assert_eq!(
                tasks::get_task_step(&conn, t1, "workflow_step_2")
                    .unwrap()
                    .unwrap()
                    .status,
                "pending"
            );
        }

        // Case 2: skip_if_failed = true continues to step 2 even when issue update fails.
        let h2 = build_test_runner_harness();
        let t2 = {
            let conn = h2.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt).id
        };
        *h2.mcp.issue_update_result.lock().unwrap() = Err("Rate limited".to_string());
        let steps_continue = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "script".to_string(),
                title: "Step 1".to_string(),
                command: "echo one".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: Some(workflow_spec::IssueUpdateConfig {
                    status: "In Progress".to_string(),
                    assign_to_me: false,
                    skip_if_failed: true,
                    status_condition: String::new(),
                }),
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "script".to_string(),
                title: "Step 2".to_string(),
                command: "echo two".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];
        let prep2 = prepare_workflow_steps(&steps_continue).unwrap();
        {
            let mut conn = h2.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, t2, &prep2).unwrap();
        }
        h2.runner.execute_workflow_sequence(t2, wt, steps_continue);
        {
            let conn = h2.conn.lock().unwrap();
            let sub = tasks::get_task_step(&conn, t2, "workflow_step_1_issue_update")
                .unwrap()
                .unwrap();
            assert_eq!(sub.status, "failed");
            assert!(sub.logs.contains("Rate limited"));
            assert_eq!(
                tasks::get_task_step(&conn, t2, "workflow_step_2")
                    .unwrap()
                    .unwrap()
                    .status,
                "completed"
            );
        }
    }

    #[test]
    fn manual_sub_workflow_validates_prompt_substitutes_placeholders_and_runs_steps() {
        let h = build_test_runner_harness();
        let wt_dir = crate::test_support::tempdir().unwrap();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, wt_dir.path().to_str().unwrap());
            let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "{title}\n\n{summary}".to_string(),
                prompt: "Summarize".to_string(),
                agent: "claude".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: vec![
                    workflow_spec::ManualSubWorkflowConfig {
                        id: "custom_fix".to_string(),
                        name: "Custom Fix".to_string(),
                        steps: vec![
                            workflow_spec::WorkflowStepInput {
                                step_type: "github_mcp".to_string(),
                                label: Some("Record Instructions".to_string()),
                                command: "GitHub MCP".to_string(),
                                config: None,
                                github_config: Some(workflow_spec::GithubMcpStepConfig {
                                    tool: "add_issue_comment".to_string(),
                                    owner: Some("acme".to_string()),
                                    repo: Some("web".to_string()),
                                    title: None,
                                    body: Some("Issue {task.key}: {prompt}".to_string()),
                                    head: None,
                                    base: None,
                                    draft: None,
                                    pull_number: None,
                                    issue_number: Some(42),
                                    event: None,
                                    workflow_id: None,
                                    ref_name: None,
                                    run_id: None,
                                    job_id: None,
                                    extra_args_json: None,
                                }),
                                commit_push_config: None,
                                create_pr_config: None,
                                update_pr_description_config: None,
                                js_script_config: None,
                                js_install_config: None,
                                makefile_config: None,
                                slack_notification: None,
                                issue_update: None,
                                retry_limit: None,
                                failure_sub_workflow: Vec::new(),
                            },
                            workflow_spec::WorkflowStepInput {
                                step_type: "github_mcp".to_string(),
                                label: Some("Comment Prompt".to_string()),
                                command: "GitHub MCP".to_string(),
                                config: None,
                                github_config: Some(workflow_spec::GithubMcpStepConfig {
                                    tool: "add_issue_comment".to_string(),
                                    owner: Some("acme".to_string()),
                                    repo: Some("web".to_string()),
                                    title: None,
                                    body: Some("Ran manual action: {prompt}".to_string()),
                                    head: None,
                                    base: None,
                                    draft: None,
                                    pull_number: None,
                                    issue_number: Some(42),
                                    event: None,
                                    workflow_id: None,
                                    ref_name: None,
                                    run_id: None,
                                    job_id: None,
                                    extra_args_json: None,
                                }),
                                commit_push_config: None,
                                create_pr_config: None,
                                update_pr_description_config: None,
                                js_script_config: None,
                                js_install_config: None,
                                makefile_config: None,
                                slack_notification: None,
                                issue_update: None,
                                retry_limit: None,
                                failure_sub_workflow: Vec::new(),
                            },
                        ],
                    },
                    workflow_spec::ManualSubWorkflowConfig {
                        id: "ai_fix".to_string(),
                        name: "AI Fix".to_string(),
                        steps: vec![workflow_spec::WorkflowStepInput {
                            step_type: "ai_agent".to_string(),
                            label: Some("Apply Instructions".to_string()),
                            command: String::new(),
                            config: Some(workflow_spec::AiAgentConfig {
                                agent: "claude".to_string(),
                                model: None,
                                effort: None,
                                permission_mode: "default".to_string(),
                                sandbox: false,
                                interactive: true,
                                prompt: "Issue {key}: {prompt}".to_string(),
                            }),
                            github_config: None,
                            commit_push_config: None,
                            create_pr_config: None,
                            update_pr_description_config: None,
                            js_script_config: None,
                            js_install_config: None,
                            makefile_config: None,
                            slack_notification: None,
                            issue_update: None,
                            retry_limit: None,
                            failure_sub_workflow: Vec::new(),
                        }],
                    },
                ],
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            };
            let pr_cfg_json = serde_json::to_string(&pr_cfg).unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "create_pull_request",
                "Create PR",
                "completed",
                Some("https://github.com/acme/web/pull/10"),
                "",
                Some(&pr_cfg_json),
                true,
                true,
            )
            .unwrap();
            task.id
        };

        // Empty prompt is rejected.
        let empty_err = h
            .runner
            .start_manual_sub_workflow(
                task_id,
                "workflow_step_1".to_string(),
                "custom_fix".to_string(),
                "   \n\t ".to_string(),
            )
            .unwrap_err();
        assert_eq!(empty_err, "Prompt cannot be empty");

        // Unknown sub-workflow ID is rejected.
        let missing_err = h
            .runner
            .start_manual_sub_workflow(
                task_id,
                "workflow_step_1".to_string(),
                "nonexistent".to_string(),
                "Fix the flaky test".to_string(),
            )
            .unwrap_err();
        assert!(missing_err.contains("not found"));

        // Verify build_manual_sub_workflow_execution_steps substitutes `{prompt}` and task tokens.
        let task = {
            let conn = h.conn.lock().unwrap();
            tasks::get_task(&conn, task_id).unwrap().unwrap()
        };
        let steps_in_db = {
            let conn = h.conn.lock().unwrap();
            tasks::list_task_steps(&conn, task_id).unwrap()
        };
        let (parent_key, manual_wfs) =
            super::find_task_pr_step_manual_sub_workflows(&steps_in_db, Some("workflow_step_1"))
                .unwrap();
        assert_eq!(parent_key, "workflow_step_1");
        let built = super::build_manual_sub_workflow_execution_steps(
            1,
            &task,
            "Fix the {title} flaky test",
            &manual_wfs[0].steps,
        );
        assert_eq!(built.len(), 2);
        assert_eq!(built[0].step_key, "manual_1_step_1");
        assert_eq!(
            built[0].github_config.as_ref().unwrap().body.as_deref(),
            Some("Issue {task.key}: Fix the {title} flaky test")
        );
        assert_eq!(built[1].step_key, "manual_1_step_2");
        assert_eq!(
            built[1].github_config.as_ref().unwrap().body.as_deref(),
            Some("Ran manual action: Fix the {title} flaky test")
        );

        let built_ai = super::build_manual_sub_workflow_execution_steps(
            2,
            &task,
            "Fix the {title} flaky test",
            &manual_wfs[1].steps,
        );
        assert_eq!(built_ai.len(), 1);
        assert_eq!(built_ai[0].step_key, "manual_2_step_1");
        assert_eq!(
            built_ai[0].agent_config.as_ref().unwrap().prompt,
            "Issue {key}: Fix the {title} flaky test"
        );

        // Trigger the manual sub-workflow and verify entry + child steps and retry reconstruction.
        let created = h
            .runner
            .start_manual_sub_workflow(
                task_id,
                "workflow_step_1".to_string(),
                "custom_fix".to_string(),
                "  Add regression test  ".to_string(),
            )
            .unwrap();
        assert_eq!(created.len(), 3);
        assert_eq!(created[0].step_key, "manual_1_step_0");
        assert_eq!(created[0].step_type, workflow_spec::STEP_TYPE_PR_MANUAL);
        assert_eq!(created[0].title, "Custom Fix");
        assert_eq!(created[0].logs, "Add regression test");
        assert_eq!(created[1].step_key, "manual_1_step_1");
        assert_eq!(created[2].step_key, "manual_1_step_2");

        // Wait briefly for the background worker to finish executing the steps.
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        loop {
            let conn = h.conn.lock().unwrap();
            let s2 = tasks::get_task_step(&conn, task_id, "manual_1_step_2")
                .unwrap()
                .unwrap();
            if s2.status == "completed" || s2.status == "failed" {
                break;
            }
            drop(conn);
            assert!(
                std::time::Instant::now() <= deadline,
                "manual sub-workflow did not finish in time"
            );
            std::thread::sleep(std::time::Duration::from_millis(20));
        }

        // Verify both steps completed, substituted config persisted, and retry reconstruction works.
        let all_steps = {
            let conn = h.conn.lock().unwrap();
            tasks::list_task_steps(&conn, task_id).unwrap()
        };
        let step1 = all_steps
            .iter()
            .find(|s| s.step_key == "manual_1_step_1")
            .unwrap();
        let step2 = all_steps
            .iter()
            .find(|s| s.step_key == "manual_1_step_2")
            .unwrap();
        assert_eq!(step1.status, "completed");
        assert_eq!(step2.status, "completed");

        let persisted_gh: workflow_spec::GithubMcpStepConfig =
            serde_json::from_str(step2.config_json.as_deref().unwrap()).unwrap();
        assert_eq!(
            persisted_gh.body.as_deref(),
            Some("Ran manual action: Add regression test")
        );

        let gh_calls = h.mcp.github_calls.lock().unwrap();
        assert_eq!(gh_calls.len(), 2);
        assert_eq!(
            gh_calls[0].2.get("body").and_then(|v| v.as_str()),
            Some("Issue #101: Add regression test")
        );
        assert_eq!(
            gh_calls[1].2.get("body").and_then(|v| v.as_str()),
            Some("Ran manual action: Add regression test")
        );
        drop(gh_calls);

        let retry_steps =
            reconstruct_retry_workflow_steps(&all_steps, Some("manual_1_step_2")).unwrap();
        assert_eq!(retry_steps.len(), 1);
        assert_eq!(retry_steps[0].step_key, "manual_1_step_2");
    }

    #[test]
    fn commit_push_with_no_changes_stops_workflow_sequence_and_skips_later_steps() {
        let tmp = crate::test_support::tempdir().unwrap();
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&work).unwrap();

        let run_git = |args: &[&str]| {
            let out = crate::domains::git::git_command(Some(&work))
                .args(args)
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
        };
        run_git(&["init", "-b", "main"]);
        run_git(&["config", "user.email", "test@example.com"]);
        run_git(&["config", "user.name", "Test User"]);
        std::fs::write(work.join("README.md"), "# Init\n").unwrap();
        run_git(&["add", "README.md"]);
        run_git(&["commit", "-m", "init"]);

        let wt = work.to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt).id
        };

        let sentinel = work.join("later_step_ran.txt");
        let steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "commit_push".to_string(),
                title: "Commit & Push".to_string(),
                command: "commit_push".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: Some(workflow_spec::CommitPushStepConfig {
                    message_template: "{issue_key}: {ai_summary}".to_string(),
                    summary_prompt: None,
                    agent: crate::domains::agents::AGENT_ID_LOCAL.to_string(),
                    model: Some("qwen".to_string()),
                    effort: None,
                }),
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "script".to_string(),
                title: "Later Step".to_string(),
                command: "touch later_step_ran.txt".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
                failure_sub_workflow: Vec::new(),
            },
        ];

        let prepared = prepare_workflow_steps(&steps).unwrap();
        {
            let mut conn = h.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, task_id, &prepared).unwrap();
        }

        h.runner.execute_workflow_sequence(task_id, wt, steps);

        assert_eq!(
            h.llm.commit_calls.load(std::sync::atomic::Ordering::SeqCst),
            0
        );
        assert!(
            !sentinel.exists(),
            "later workflow step must not execute after empty commit_push"
        );

        let conn = h.conn.lock().unwrap();
        let step1 = tasks::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step1.status, super::super::claude::STEP_STATUS_FAILED);
        assert!(step1.completed_at.is_some());
        assert!(step1.logs.contains("No file changes found in worktree"));

        let step2 = tasks::get_task_step(&conn, task_id, "workflow_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(step2.status, "pending");
        assert!(step2.started_at.is_none());
        assert!(step2.completed_at.is_none());
    }

    #[test]
    fn reconstruct_retry_workflow_steps_recovers_reconciled_interrupted_steps_and_sidekicks() {
        let h = build_test_runner_harness();
        let task_id = {
            let mut conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task(&conn);

            // Seed main workflow (plain script in_progress + ai_agent pending + sidekicks in_progress)
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "script",
                "Build",
                tasks::STEP_STATUS_IN_PROGRESS,
                Some("pnpm build"),
                "Building...\n",
                None,
                true,
                false,
            )
            .unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_2",
                "ai_agent",
                "Implement",
                tasks::STEP_STATUS_PENDING,
                Some("Claude Code"),
                "",
                Some(
                    &serde_json::to_string(&workflow_spec::AiAgentConfig {
                        agent: "claude".to_string(),
                        prompt: "Implement feature".to_string(),
                        model: Some("sonnet".to_string()),
                        effort: None,
                        permission_mode: String::new(),
                        sandbox: false,
                        interactive: false,
                    })
                    .unwrap(),
                ),
                false,
                false,
            )
            .unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1_notify",
                "slack_notification",
                "Slack → C123",
                tasks::STEP_STATUS_IN_PROGRESS,
                Some("C123"),
                "Sending...\n",
                Some(
                    &serde_json::to_string(&workflow_spec::SlackNotificationTaskConfig {
                        channel_id: "C123".to_string(),
                        message_template: "Build done".to_string(),
                        parent_step_key: "workflow_step_1".to_string(),
                        sent_message: None,
                        workspace_name: None,
                    })
                    .unwrap(),
                ),
                true,
                false,
            )
            .unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1_issue_update",
                "issue_update",
                "Issue → In Review",
                tasks::STEP_STATUS_IN_PROGRESS,
                Some("Updating"),
                "",
                Some(
                    &serde_json::to_string(&workflow_spec::IssueUpdateTaskConfig {
                        status: "In Review".to_string(),
                        assign_to_me: true,
                        skip_if_failed: true,
                        status_condition: String::new(),
                        parent_step_key: "workflow_step_1".to_string(),
                        provider: Some("github".to_string()),
                        issue_key: Some("#128".to_string()),
                        assigned_user: None,
                        error: None,
                    })
                    .unwrap(),
                ),
                true,
                false,
            )
            .unwrap();

            // Seed queued PR review sub-workflow (all child steps pending)
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "review_55_step_0",
                workflow_spec::STEP_TYPE_PR_REVIEW,
                "PR Review",
                tasks::STEP_STATUS_COMPLETED,
                Some("@reviewer"),
                "Fix tests",
                None,
                true,
                true,
            )
            .unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "review_55_step_1",
                "script",
                "Fix tests",
                tasks::STEP_STATUS_PENDING,
                Some("pnpm test"),
                "",
                None,
                false,
                false,
            )
            .unwrap();

            // Seed queued manual sub-workflow (all child steps pending)
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "manual_3_step_0",
                workflow_spec::STEP_TYPE_PR_MANUAL,
                "Manual Run",
                tasks::STEP_STATUS_COMPLETED,
                Some("Lint"),
                "",
                None,
                true,
                true,
            )
            .unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "manual_3_step_1",
                "script",
                "Run lint",
                tasks::STEP_STATUS_PENDING,
                Some("pnpm lint"),
                "",
                None,
                false,
                false,
            )
            .unwrap();

            let summary = tasks::reconcile_interrupted_task_steps(&mut conn).unwrap();
            assert_eq!(summary.in_progress_reconciled, 3);
            assert_eq!(summary.queued_sub_workflows_reconciled, 2);

            task.id
        };

        let steps = {
            let conn = h.conn.lock().unwrap();
            tasks::list_task_steps(&conn, task_id).unwrap()
        };

        // Main workflow retry recovers preserved script command from config_json + downstream ai_agent + sidekicks
        let main_retry = reconstruct_retry_workflow_steps(&steps, None).unwrap();
        assert_eq!(main_retry.len(), 2);
        assert_eq!(main_retry[0].step_key, "workflow_step_1");
        assert_eq!(main_retry[0].command, "pnpm build");
        assert!(main_retry[0].slack_notification.is_some());
        assert!(main_retry[0].issue_update.is_some());
        assert_eq!(main_retry[1].step_key, "workflow_step_2");
        assert_eq!(
            main_retry[1].agent_config.as_ref().unwrap().prompt,
            "Implement feature"
        );

        // Reconciled queued review sub-workflow retry recovers preserved script command
        let review_retry =
            reconstruct_retry_workflow_steps(&steps, Some("review_55_step_1")).unwrap();
        assert_eq!(review_retry.len(), 1);
        assert_eq!(review_retry[0].step_key, "review_55_step_1");
        assert_eq!(review_retry[0].command, "pnpm test");

        // Reconciled queued manual sub-workflow retry recovers preserved script command
        let manual_retry =
            reconstruct_retry_workflow_steps(&steps, Some("manual_3_step_1")).unwrap();
        assert_eq!(manual_retry.len(), 1);
        assert_eq!(manual_retry[0].step_key, "manual_3_step_1");
        assert_eq!(manual_retry[0].command, "pnpm lint");

        // Slack & issue_update sidekick retry preparation succeeds on reconciled steps
        let (slack_step, slack_parent, slack_cfg) =
            super::super::slack_step::prepare_slack_notification_retry(
                &h.runner,
                task_id,
                "workflow_step_1_notify",
            )
            .unwrap();
        assert_eq!(slack_step.status, tasks::STEP_STATUS_INTERRUPTED);
        assert_eq!(slack_parent.step_key, "workflow_step_1");
        assert_eq!(slack_cfg.channel_id, "C123");

        match super::super::issue_update_step::prepare_issue_update_retry(
            &h.runner,
            task_id,
            "workflow_step_1_issue_update",
        )
        .unwrap()
        {
            super::super::issue_update_step::PreparedIssueUpdateRetry::Sidekick {
                issue_update_step: upd_step,
                parent_step: upd_parent,
                config: upd_cfg,
            } => {
                assert_eq!(upd_step.status, tasks::STEP_STATUS_INTERRUPTED);
                assert_eq!(upd_parent.step_key, "workflow_step_1");
                assert_eq!(upd_cfg.status, "In Review");
            }
            super::super::issue_update_step::PreparedIssueUpdateRetry::Standalone { .. } => {
                panic!("expected sidekick retry variant");
            }
        }
    }

    #[test]
    fn failure_sub_workflow_round_trips_config_and_renders_script_output() {
        let task = super::super::test_fixtures::make_test_task();
        let sub_steps = vec![workflow_spec::WorkflowStepInput {
            step_type: "ai_agent".to_string(),
            label: Some("Diagnose & Fix".to_string()),
            command: String::new(),
            config: Some(workflow_spec::AiAgentConfig {
                agent: "claude".to_string(),
                model: Some("sonnet".to_string()),
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "Issue {key}: {title}\nFailure:\n{script_output}".to_string(),
            }),
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        }];

        // Script output containing `{key}` must NOT be expanded by task placeholder substitution.
        let built = super::build_failure_sub_workflow_execution_steps(
            "workflow_step_2",
            &task,
            "error in {key}: exit 1",
            &sub_steps,
        );
        assert_eq!(built.len(), 1);
        assert_eq!(built[0].step_key, "failure_workflow_step_2_step_1");
        assert_eq!(built[0].title, "Diagnose & Fix");
        assert_eq!(
            built[0].agent_config.as_ref().unwrap().prompt,
            "Issue {key}: {title}\nFailure:\nerror in {key}: exit 1"
        );

        // Round-trip `retry_limit` and `failure_sub_workflow` through prepare_workflow_steps + reconstruct_retry_workflow_steps.
        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let seeded = seed_setup_test_task(&conn);

        let steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "script".to_string(),
                title: "Check".to_string(),
                command: "cargo check".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: 2,
                failure_sub_workflow: sub_steps.clone(),
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "makefile".to_string(),
                title: "Make Test".to_string(),
                command: "make test".to_string(),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: Some(workflow_spec::MakefileStepConfig {
                    makefile_path: "Makefile".to_string(),
                    target: "test".to_string(),
                    args: String::new(),
                }),
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: 4,
                failure_sub_workflow: sub_steps,
            },
        ];

        let prepared = prepare_workflow_steps(&steps).unwrap();
        start_workflow_steps_tx(&mut conn, seeded.id, &prepared).unwrap();
        let persisted = tasks::list_task_steps(&conn, seeded.id).unwrap();
        let reconstructed =
            reconstruct_retry_workflow_steps(&persisted, Some("workflow_step_1")).unwrap();
        assert_eq!(reconstructed.len(), 2);
        assert_eq!(reconstructed[0].retry_limit, 2);
        assert_eq!(reconstructed[0].failure_sub_workflow.len(), 1);
        assert_eq!(reconstructed[1].retry_limit, 4);
        assert_eq!(reconstructed[1].failure_sub_workflow.len(), 1);
    }

    #[test]
    fn failure_sub_workflow_enforces_loop_limit_and_zero_retries() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt = tmp.path();
        let wt_str = wt.to_str().unwrap();

        // Case 1: retry_limit = 0 must not run failure sub-workflow and marks failed immediately.
        let h0 = build_test_runner_harness();
        let t0 = {
            let conn = h0.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt_str).id
        };
        let sub_marker = wt.join("sub_ran.txt");
        let zero_steps = vec![WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "script".to_string(),
            title: "Always Fail".to_string(),
            command: "echo fail_zero >&2; exit 1".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: 0,
            failure_sub_workflow: vec![workflow_spec::WorkflowStepInput {
                step_type: "script".to_string(),
                label: Some("Sub".to_string()),
                command: format!("touch '{}'", sub_marker.display()),
                config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: None,
                failure_sub_workflow: Vec::new(),
            }],
        }];
        let prep0 = prepare_workflow_steps(&zero_steps).unwrap();
        {
            let mut conn = h0.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, t0, &prep0).unwrap();
        }
        assert!(!h0.runner.execute_workflow_sequence(t0, wt_str, zero_steps));
        assert!(!sub_marker.exists());
        {
            let conn = h0.conn.lock().unwrap();
            let steps = tasks::list_task_steps(&conn, t0).unwrap();
            assert_eq!(steps.len(), 1);
            assert_eq!(steps[0].status, "failed");
        }

        // Case 2: retry_limit = 2 runs script 3 times (1 initial + 2 retries) and failure sub-workflow 2 tries.
        let h2 = build_test_runner_harness();
        let t2 = {
            let conn = h2.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt_str).id
        };
        let count_file = wt.join("script_runs.txt");
        let sub_count_file = wt.join("sub_runs.txt");
        let next_marker = wt.join("next_step_must_not_run.txt");
        let limited_steps = vec![
            WorkflowExecutionStep {
                step_key: "workflow_step_1".to_string(),
                step_type: "script".to_string(),
                title: "Fail Always".to_string(),
                command: format!(
                    "echo run >> '{}'; echo broken >&2; exit 2",
                    count_file.display()
                ),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: 2,
                failure_sub_workflow: vec![workflow_spec::WorkflowStepInput {
                    step_type: "script".to_string(),
                    label: Some("Attempt Fix".to_string()),
                    command: format!("echo sub >> '{}'", sub_count_file.display()),
                    config: None,
                    github_config: None,
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: None,
                    js_install_config: None,
                    makefile_config: None,
                    slack_notification: None,
                    issue_update: None,
                    retry_limit: None,
                    failure_sub_workflow: Vec::new(),
                }],
            },
            WorkflowExecutionStep {
                step_key: "workflow_step_2".to_string(),
                step_type: "script".to_string(),
                title: "After".to_string(),
                command: format!("touch '{}'", next_marker.display()),
                agent_config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                mergeability_check_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: 3,
                failure_sub_workflow: Vec::new(),
            },
        ];
        let prep2 = prepare_workflow_steps(&limited_steps).unwrap();
        {
            let mut conn = h2.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, t2, &prep2).unwrap();
        }
        assert!(
            !h2.runner
                .execute_workflow_sequence(t2, wt_str, limited_steps)
        );
        assert!(!next_marker.exists());
        assert_eq!(
            std::fs::read_to_string(&count_file)
                .unwrap()
                .lines()
                .count(),
            3
        );
        assert_eq!(
            std::fs::read_to_string(&sub_count_file)
                .unwrap()
                .lines()
                .count(),
            2
        );

        let conn = h2.conn.lock().unwrap();
        let step1 = tasks::get_task_step(&conn, t2, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(step1.status, "failed");
        assert!(step1.logs.contains("Retry loop limit (2) reached"));
        let entry = tasks::get_task_step(&conn, t2, "failure_workflow_step_1_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(entry.status, "completed");
        assert_eq!(entry.subtitle.as_deref(), Some("Try 2 of 2"));
        let parsed_entry: workflow_spec::FailureSubWorkflowStepConfig =
            serde_json::from_str(entry.config_json.as_deref().unwrap()).unwrap();
        assert_eq!(parsed_entry.try_count, 2);
        assert_eq!(parsed_entry.retry_limit, 2);
        assert!(parsed_entry.script_output.contains("broken"));
        let step2 = tasks::get_task_step(&conn, t2, "workflow_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(step2.status, "pending");
    }

    #[test]
    fn conflict_sub_workflow_deduplicates_head_sha_renders_placeholder_and_checks_mergeability() {
        let tmp = crate::test_support::tempdir().unwrap();
        let bare = tmp.path().join("origin.git");
        let maint = tmp.path().join("maint");
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&bare).unwrap();
        std::fs::create_dir_all(&maint).unwrap();
        std::fs::create_dir_all(&work).unwrap();

        let git_ok = |cwd: &std::path::Path, args: &[&str]| {
            let out = git::git_command(Some(cwd)).args(args).output().unwrap();
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
        };
        git_ok(&bare, &["init", "--bare", "-b", "main"]);
        git_ok(&maint, &["init", "-b", "main"]);
        git_ok(&maint, &["config", "user.email", "test@example.com"]);
        git_ok(&maint, &["config", "user.name", "Test User"]);
        let remote_url = format!("file://{}", bare.display());
        git_ok(&maint, &["remote", "add", "origin", &remote_url]);
        std::fs::write(maint.join("shared.txt"), "base\n").unwrap();
        git_ok(&maint, &["add", "shared.txt"]);
        git_ok(&maint, &["commit", "-m", "base"]);
        git_ok(&maint, &["push", "-u", "origin", "main"]);

        git_ok(&work, &["clone", &remote_url, "."]);
        git_ok(&work, &["config", "user.email", "test@example.com"]);
        git_ok(&work, &["config", "user.name", "Test User"]);
        git_ok(&work, &["checkout", "-b", "feat/conflict"]);
        std::fs::write(work.join("shared.txt"), "feature change\n").unwrap();
        git_ok(&work, &["add", "shared.txt"]);
        git_ok(&work, &["commit", "-m", "feature"]);

        std::fs::write(maint.join("shared.txt"), "main change\n").unwrap();
        git_ok(&maint, &["add", "shared.txt"]);
        git_ok(&maint, &["commit", "-m", "main"]);
        git_ok(&maint, &["push", "origin", "main"]);

        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, work.to_str().unwrap());
            tasks::update_task_pr_url(&conn, task.id, "https://github.com/acme/web/pull/55")
                .unwrap();
            let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "Body".to_string(),
                prompt: "Write PR".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: vec![workflow_spec::WorkflowStepInput {
                    step_type: "script".to_string(),
                    label: Some("Record Conflict Context".to_string()),
                    command: "printf '%s' '{conflict_context}' > conflict_ctx.txt".to_string(),
                    config: None,
                    github_config: None,
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: None,
                    js_install_config: None,
                    makefile_config: None,
                    slack_notification: None,
                    issue_update: None,
                    retry_limit: None,
                    failure_sub_workflow: Vec::new(),
                }],
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            };
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "create_pull_request",
                "Create PR",
                "completed",
                Some("https://github.com/acme/web/pull/55"),
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
            task.id
        };

        let conflict = workflow_spec::PrConflictStepConfig {
            parent_step_key: String::new(),
            conflict_run_id: 0,
            head_sha: "sha-conflict-1".to_string(),
            base_branch: "main".to_string(),
            head_branch: "feat/conflict".to_string(),
            pr_url: "https://github.com/acme/web/pull/55".to_string(),
            pr_number: 55,
            pr_title: "Add feature".to_string(),
            pr_body: "PR body".to_string(),
            detected_at: None,
        };

        // First trigger starts conflict_1; duplicate head_sha is ignored.
        assert!(
            h.runner
                .start_pr_conflict_sub_workflow(task_id, conflict.clone())
                .unwrap()
        );
        assert!(
            !h.runner
                .start_pr_conflict_sub_workflow(task_id, conflict.clone())
                .unwrap()
        );

        // Wait for conflict_1_step_2 (mergeability_check) to finish (should fail since conflict remains).
        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let conn = h.conn.lock().unwrap();
            let chk = tasks::get_task_step(&conn, task_id, "conflict_1_step_2").unwrap();
            if chk.as_ref().is_some_and(|s| s.status == "failed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }

        {
            let conn = h.conn.lock().unwrap();
            let entry = tasks::get_task_step(&conn, task_id, "conflict_1_step_0")
                .unwrap()
                .unwrap();
            assert_eq!(entry.step_type, workflow_spec::STEP_TYPE_PR_CONFLICT);
            let s1 = tasks::get_task_step(&conn, task_id, "conflict_1_step_1")
                .unwrap()
                .unwrap();
            assert_eq!(s1.status, "completed");
            let s2 = tasks::get_task_step(&conn, task_id, "conflict_1_step_2")
                .unwrap()
                .unwrap();
            assert_eq!(s2.step_type, workflow_spec::STEP_TYPE_MERGEABILITY_CHECK);
            assert_eq!(s2.status, "failed");
            assert!(
                s2.subtitle
                    .as_deref()
                    .is_some_and(|sub| sub.contains("Conflicts remain"))
            );
        }

        let ctx_written = std::fs::read_to_string(work.join("conflict_ctx.txt")).unwrap();
        assert!(ctx_written.contains("Target branch: main"));
        assert!(ctx_written.contains("Pull request: #55 - Add feature"));

        // Verify AI agent placeholder rendering in build_conflict_sub_workflow_execution_steps.
        let task = h.runner.repo.get_task(task_id).unwrap().unwrap();
        let built = build_conflict_sub_workflow_execution_steps(
            9,
            &task,
            &conflict,
            &[workflow_spec::WorkflowStepInput {
                step_type: "ai_agent".to_string(),
                label: Some("Resolve".to_string()),
                command: String::new(),
                config: Some(workflow_spec::AiAgentConfig {
                    agent: "claude".to_string(),
                    model: None,
                    effort: None,
                    permission_mode: "default".to_string(),
                    sandbox: false,
                    interactive: false,
                    prompt: "Fix {key} conflicts:\n{conflict_context}".to_string(),
                }),
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: None,
                failure_sub_workflow: Vec::new(),
            }],
        );
        assert_eq!(built.len(), 2);
        let ai_prompt = &built[0].agent_config.as_ref().unwrap().prompt;
        assert!(ai_prompt.contains("Fix {key} conflicts:"));
        assert!(ai_prompt.contains("Target branch: main"));
        assert_eq!(
            built[1].step_type,
            workflow_spec::STEP_TYPE_MERGEABILITY_CHECK
        );
        assert_eq!(built[1].step_key, "conflict_9_step_2");

        // Now resolve the conflict in the worktree and retry conflict_1_step_2 -> should succeed!
        let merge_attempt = git::git_command(Some(&work))
            .args(["merge", "origin/main"])
            .output()
            .unwrap();
        assert!(!merge_attempt.status.success());
        std::fs::write(work.join("shared.txt"), "resolved\n").unwrap();
        git_ok(&work, &["add", "shared.txt"]);
        git_ok(&work, &["commit", "-m", "resolve conflict"]);

        h.runner
            .retry_workflow_steps(
                task_id,
                work.to_str().unwrap().to_string(),
                Some("conflict_1_step_2".to_string()),
            )
            .unwrap();

        let deadline2 = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline2 {
            let conn = h.conn.lock().unwrap();
            let chk = tasks::get_task_step(&conn, task_id, "conflict_1_step_2").unwrap();
            if chk.as_ref().is_some_and(|s| s.status == "completed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }

        let conn = h.conn.lock().unwrap();
        let s2_after = tasks::get_task_step(&conn, task_id, "conflict_1_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(s2_after.status, "completed");
        assert!(
            s2_after
                .subtitle
                .as_deref()
                .is_some_and(|sub| sub.contains("No conflicts"))
        );
    }

    #[test]
    fn merged_sub_workflow_executes_allowed_steps_and_deduplicates() {
        let dir = crate::test_support::tempdir().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let proj = projects::add_project(&conn, dir.path().to_str().unwrap()).unwrap();
            let task = tasks::create_task(
                &conn,
                &tasks::NewTask {
                    project_id: proj.id,
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: "#149",
                    issue_summary: "Add merged sub-workflow",
                    issue_status: Some("In Review"),
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: Some("https://github.com/acme/web/issues/149"),
                    worktree_name: "gh-149",
                    worktree_path: dir.path().to_str().unwrap(),
                    additional_context: None,
                },
            )
            .unwrap();
            let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "PR template".to_string(),
                prompt: "Create PR".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: vec![
                    workflow_spec::WorkflowStepInput {
                        step_type: workflow_spec::STEP_TYPE_ISSUE_UPDATE.to_string(),
                        label: Some("Close Issue".to_string()),
                        command: String::new(),
                        config: None,
                        github_config: None,
                        commit_push_config: None,
                        create_pr_config: None,
                        update_pr_description_config: None,
                        js_script_config: None,
                        js_install_config: None,
                        makefile_config: None,
                        slack_notification: None,
                        issue_update: Some(workflow_spec::IssueUpdateConfig {
                            status: "Done".to_string(),
                            assign_to_me: false,
                            skip_if_failed: false,
                            status_condition: String::new(),
                        }),
                        retry_limit: None,
                        failure_sub_workflow: Vec::new(),
                    },
                    workflow_spec::WorkflowStepInput {
                        step_type: workflow_spec::STEP_TYPE_SLACK_NOTIFICATION.to_string(),
                        label: Some("Announce Merge".to_string()),
                        command: String::new(),
                        config: None,
                        github_config: None,
                        commit_push_config: None,
                        create_pr_config: None,
                        update_pr_description_config: None,
                        js_script_config: None,
                        js_install_config: None,
                        makefile_config: None,
                        slack_notification: Some(workflow_spec::SlackNotificationConfig {
                            channel_id: "C-MERGED".to_string(),
                            message_template: "Merged #{pr_number}: {pr_title} ({pr_url})"
                                .to_string(),
                        }),
                        issue_update: None,
                        retry_limit: None,
                        failure_sub_workflow: Vec::new(),
                    },
                    workflow_spec::WorkflowStepInput {
                        step_type: "script".to_string(),
                        label: Some("Record Merge".to_string()),
                        command: "printf '%s' '{pr_url}' > merged_url.txt".to_string(),
                        config: None,
                        github_config: None,
                        commit_push_config: None,
                        create_pr_config: None,
                        update_pr_description_config: None,
                        js_script_config: None,
                        js_install_config: None,
                        makefile_config: None,
                        slack_notification: None,
                        issue_update: None,
                        retry_limit: None,
                        failure_sub_workflow: Vec::new(),
                    },
                ],
                action_failure_sub_workflow: None,
            };
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "create_pull_request",
                "Create PR",
                "completed",
                None,
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
            task.id
        };

        let merged_cfg = workflow_spec::PrMergedStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            merged_run_id: 0,
            pr_url: "https://github.com/acme/web/pull/149".to_string(),
            pr_number: 149,
            pr_title: "Add merged sub-workflow".to_string(),
            pr_body: String::new(),
            base_branch: "main".to_string(),
            head_branch: "gh-149".to_string(),
            merged_at: Some("2026-12-13T12:00:00Z".to_string()),
        };

        assert!(
            h.runner
                .start_pr_merged_sub_workflow(task_id, merged_cfg.clone())
                .unwrap()
        );
        // Second call for same PR is deduplicated atomically.
        assert!(
            !h.runner
                .start_pr_merged_sub_workflow(task_id, merged_cfg)
                .unwrap()
        );

        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let conn = h.conn.lock().unwrap();
            let s3 = tasks::get_task_step(&conn, task_id, "merged_1_step_3").unwrap();
            if s3.as_ref().is_some_and(|s| s.status == "completed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }

        let conn = h.conn.lock().unwrap();
        let entry = tasks::get_task_step(&conn, task_id, "merged_1_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(entry.step_type, workflow_spec::STEP_TYPE_PR_MERGED);
        assert_eq!(entry.status, "completed");

        let s1 = tasks::get_task_step(&conn, task_id, "merged_1_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(s1.step_type, workflow_spec::STEP_TYPE_ISSUE_UPDATE);
        assert_eq!(s1.status, "completed");

        let s2 = tasks::get_task_step(&conn, task_id, "merged_1_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(s2.step_type, workflow_spec::STEP_TYPE_SLACK_NOTIFICATION);
        assert_eq!(s2.status, "completed");

        let s3 = tasks::get_task_step(&conn, task_id, "merged_1_step_3")
            .unwrap()
            .unwrap();
        assert_eq!(s3.step_type, "script");
        assert_eq!(s3.status, "completed");

        let written = std::fs::read_to_string(dir.path().join("merged_url.txt")).unwrap();
        assert_eq!(written, "https://github.com/acme/web/pull/149");
    }

    #[test]
    fn pr_review_events_record_blackboard_steps_skip_duplicates_and_scope_sub_workflows() {
        let tmp = crate::test_support::tempdir().unwrap();
        let wt_str = tmp.path().to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, wt_str).id
        };

        // Pre-populate blackboard with an unrelated prior step and a parent create_pull_request step.
        let mut initial_bb = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        initial_bb
            .record_step_output("Implement", "impl logs")
            .unwrap();
        initial_bb
            .record_step_output("Create Pull Request", "https://github.com/acme/web/pull/7")
            .unwrap();
        h.runner.save_blackboard(task_id, &initial_bb).unwrap();

        // When no review_sub_workflow is configured, event is skipped and blackboard is untouched.
        let pr_cfg_no_review = workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "Body".to_string(),
            prompt: "Write PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        };
        {
            let conn = h.conn.lock().unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task_id,
                "workflow_step_1",
                "create_pull_request",
                "Create Pull Request",
                "completed",
                Some("https://github.com/acme/web/pull/7"),
                "",
                Some(&serde_json::to_string(&pr_cfg_no_review).unwrap()),
                true,
                true,
            )
            .unwrap();
        }

        let make_review = |id: i64, author: &str, body: &str| workflow_spec::PrReviewStepConfig {
            parent_step_key: String::new(),
            github_review_id: id,
            review_type: workflow_spec::REVIEW_TYPE_REQUEST_CHANGES.to_string(),
            reviewer_login: author.to_string(),
            review_body: body.to_string(),
            comments: vec![workflow_spec::PrReviewComment {
                id: id * 10,
                author: author.to_string(),
                body: format!("Fix issue from {author}"),
                path: Some("src/lib.rs".to_string()),
                line: Some(12),
                diff_hunk: None,
                created_at: None,
                html_url: None,
            }],
            comment_count: 1,
            submitted_at: Some("2026-12-01T12:00:00Z".to_string()),
            html_url: None,
        };

        assert!(
            !h.runner
                .start_pr_review_sub_workflow(task_id, make_review(101, "alice", "Needs tests"))
                .unwrap()
        );
        let bb_after_skip = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        assert_eq!(bb_after_skip.steps.len(), 2);

        // Configure a review_sub_workflow step and trigger two distinct reviews + one duplicate.
        let mut pr_cfg = pr_cfg_no_review;
        pr_cfg.review_sub_workflow = vec![workflow_spec::WorkflowStepInput {
            step_type: "script".to_string(),
            label: Some("Echo".to_string()),
            command: "true".to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        }];
        {
            let conn = h.conn.lock().unwrap();
            tasks::upsert_task_step_with_config(
                &conn,
                task_id,
                "workflow_step_1",
                "create_pull_request",
                "Create Pull Request",
                "completed",
                Some("https://github.com/acme/web/pull/7"),
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
        }

        assert!(
            h.runner
                .start_pr_review_sub_workflow(task_id, make_review(101, "alice", "Needs tests"))
                .unwrap()
        );
        // Duplicate review 101 must not write a second event record.
        assert!(
            !h.runner
                .start_pr_review_sub_workflow(task_id, make_review(101, "alice", "Needs tests"))
                .unwrap()
        );
        assert!(
            h.runner
                .start_pr_review_sub_workflow(task_id, make_review(102, "bob", "Check edge case"))
                .unwrap()
        );

        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let conn = h.conn.lock().unwrap();
            let s2 = tasks::get_task_step(&conn, task_id, "review_102_step_1").unwrap();
            if s2.as_ref().is_some_and(|s| s.status == "completed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }

        let bb = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        let ev1 = bb.steps["code_review_event_1"].as_code_review().unwrap();
        assert!(
            ev1.output
                .contains("Review summary by @alice:\nNeeds tests")
        );
        assert!(
            ev1.output
                .contains("- [src/lib.rs:12] @alice: Fix issue from alice")
        );

        let ev2 = bb.steps["code_review_event_2"].as_code_review().unwrap();
        assert!(
            ev2.output
                .contains("Review summary by @bob:\nCheck edge case")
        );
        assert!(!bb.steps.contains_key("code_review_event_3"));

        let scope1 = h
            .runner
            .resolve_step_blackboard_scope(task_id, "review_101_step_1", &bb);
        assert_eq!(
            scope1,
            BlackboardScope::sub_workflow(["create_pull_request_1", "code_review_event_1"])
        );

        let scope2 = h
            .runner
            .resolve_step_blackboard_scope(task_id, "review_102_step_1", &bb);
        assert_eq!(
            scope2,
            BlackboardScope::sub_workflow(["create_pull_request_1", "code_review_event_2"])
        );

        let rendered1 = render_blackboard_placeholders(
            "{workflow.project}|{task.key}|{steps.create_pull_request_1.output}|{steps.code_review_event_1.output}|{steps.code_review_event.output}|{steps.code_review_event_2.output}|{steps.implement_1.output}",
            &bb,
            &scope1,
        );
        assert!(rendered1.contains("https://github.com/acme/web/pull/7"));
        assert!(rendered1.contains("Review summary by @alice:\nNeeds tests"));
        assert!(!rendered1.contains("{steps.code_review_event.output}"));
        assert!(rendered1.contains("{steps.code_review_event_2.output}"));
        assert!(rendered1.contains("{steps.implement_1.output}"));
    }

    #[test]
    fn pr_conflict_events_record_conflicting_files_skip_duplicates_and_scope_sub_workflow() {
        let tmp = crate::test_support::tempdir().unwrap();
        let bare = tmp.path().join("origin.git");
        let maint = tmp.path().join("maint");
        let work = tmp.path().join("work");
        std::fs::create_dir_all(&bare).unwrap();
        std::fs::create_dir_all(&maint).unwrap();
        std::fs::create_dir_all(&work).unwrap();

        let git_ok = |cwd: &std::path::Path, args: &[&str]| {
            let out = git::git_command(Some(cwd)).args(args).output().unwrap();
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
        };
        git_ok(&bare, &["init", "--bare", "-b", "main"]);
        git_ok(&maint, &["init", "-b", "main"]);
        git_ok(&maint, &["config", "user.email", "test@example.com"]);
        git_ok(&maint, &["config", "user.name", "Test User"]);
        let remote_url = format!("file://{}", bare.display());
        git_ok(&maint, &["remote", "add", "origin", &remote_url]);
        std::fs::write(maint.join("shared.txt"), "base\n").unwrap();
        git_ok(&maint, &["add", "shared.txt"]);
        git_ok(&maint, &["commit", "-m", "base"]);
        git_ok(&maint, &["push", "-u", "origin", "main"]);

        git_ok(&work, &["clone", &remote_url, "."]);
        git_ok(&work, &["config", "user.email", "test@example.com"]);
        git_ok(&work, &["config", "user.name", "Test User"]);
        git_ok(&work, &["checkout", "-b", "feat/conflict"]);
        std::fs::write(work.join("shared.txt"), "feature change\n").unwrap();
        git_ok(&work, &["add", "shared.txt"]);
        git_ok(&work, &["commit", "-m", "feature"]);

        std::fs::write(maint.join("shared.txt"), "main change\n").unwrap();
        git_ok(&maint, &["add", "shared.txt"]);
        git_ok(&maint, &["commit", "-m", "main"]);
        git_ok(&maint, &["push", "origin", "main"]);

        let wt_str = work.to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, wt_str);
            let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "Body".to_string(),
                prompt: "Write PR".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: vec![workflow_spec::WorkflowStepInput {
                    step_type: "script".to_string(),
                    label: Some("Resolve".to_string()),
                    command: "true".to_string(),
                    config: None,
                    github_config: None,
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: None,
                    js_install_config: None,
                    makefile_config: None,
                    slack_notification: None,
                    issue_update: None,
                    retry_limit: None,
                    failure_sub_workflow: Vec::new(),
                }],
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            };
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "create_pull_request",
                "Create PR",
                "completed",
                Some("https://github.com/acme/web/pull/55"),
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
            task.id
        };

        let mut initial_bb = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        initial_bb
            .record_step_output("Create PR", "https://github.com/acme/web/pull/55")
            .unwrap();
        h.runner.save_blackboard(task_id, &initial_bb).unwrap();

        let conflict_1 = workflow_spec::PrConflictStepConfig {
            parent_step_key: String::new(),
            conflict_run_id: 0,
            head_sha: "sha-conflict-1".to_string(),
            base_branch: "main".to_string(),
            head_branch: "feat/conflict".to_string(),
            pr_url: "https://github.com/acme/web/pull/55".to_string(),
            pr_number: 55,
            pr_title: "Add feature".to_string(),
            pr_body: "PR body".to_string(),
            detected_at: None,
        };
        let conflict_2 = workflow_spec::PrConflictStepConfig {
            head_sha: "sha-conflict-2".to_string(),
            ..conflict_1.clone()
        };

        assert!(
            h.runner
                .start_pr_conflict_sub_workflow(task_id, conflict_1.clone())
                .unwrap()
        );
        // Duplicate head_sha must be skipped without writing to blackboard.
        assert!(
            !h.runner
                .start_pr_conflict_sub_workflow(task_id, conflict_1)
                .unwrap()
        );
        // Empty head_sha is skipped without writing to blackboard.
        assert!(
            !h.runner
                .start_pr_conflict_sub_workflow(
                    task_id,
                    workflow_spec::PrConflictStepConfig {
                        head_sha: String::new(),
                        ..conflict_2.clone()
                    }
                )
                .unwrap()
        );
        assert!(
            h.runner
                .start_pr_conflict_sub_workflow(task_id, conflict_2)
                .unwrap()
        );

        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let conn = h.conn.lock().unwrap();
            let chk = tasks::get_task_step(&conn, task_id, "conflict_2_step_2").unwrap();
            if chk.as_ref().is_some_and(|s| s.status == "failed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }

        let bb = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        let ev1 = bb.steps["pr_conflict_event_1"].as_pr_conflict().unwrap();
        assert_eq!(ev1.target_branch, "main");
        assert!(ev1.status.contains("Target branch: main"));
        assert!(ev1.status.contains("Conflicting files:\n- shared.txt"));

        assert!(bb.steps.contains_key("pr_conflict_event_2"));
        assert!(!bb.steps.contains_key("pr_conflict_event_3"));

        let scope1 = h
            .runner
            .resolve_step_blackboard_scope(task_id, "conflict_1_step_1", &bb);
        assert_eq!(
            scope1,
            BlackboardScope::sub_workflow(["create_pr_1", "pr_conflict_event_1"])
        );
        let rendered = render_blackboard_placeholders(
            "Target={steps.pr_conflict_event_1.target_branch}|Unnum={steps.pr_conflict_event.target_branch}|PR={steps.create_pr_1.output}|Other={steps.pr_conflict_event_2.target_branch}",
            &bb,
            &scope1,
        );
        assert_eq!(
            rendered,
            "Target=main|Unnum=main|PR=https://github.com/acme/web/pull/55|Other={steps.pr_conflict_event_2.target_branch}"
        );
    }

    #[test]
    fn pr_merged_events_record_metadata_skip_duplicates_and_scope_sub_workflow() {
        let dir = crate::test_support::tempdir().unwrap();
        let wt_str = dir.path().to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, wt_str);
            let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "PR template".to_string(),
                prompt: "Create PR".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: vec![workflow_spec::WorkflowStepInput {
                    step_type: "script".to_string(),
                    label: Some("Cleanup".to_string()),
                    command: "true".to_string(),
                    config: None,
                    github_config: None,
                    commit_push_config: None,
                    create_pr_config: None,
                    update_pr_description_config: None,
                    js_script_config: None,
                    js_install_config: None,
                    makefile_config: None,
                    slack_notification: None,
                    issue_update: None,
                    retry_limit: None,
                    failure_sub_workflow: Vec::new(),
                }],
                action_failure_sub_workflow: None,
            };
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "create_pull_request",
                "Create PR",
                "completed",
                None,
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
            task.id
        };

        let mut initial_bb = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        initial_bb
            .record_step_output("Create PR", "https://github.com/acme/web/pull/149")
            .unwrap();
        h.runner.save_blackboard(task_id, &initial_bb).unwrap();

        let merged_1 = workflow_spec::PrMergedStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            merged_run_id: 0,
            pr_url: "https://github.com/acme/web/pull/149".to_string(),
            pr_number: 149,
            pr_title: "Add merged sub-workflow".to_string(),
            pr_body: String::new(),
            base_branch: "main".to_string(),
            head_branch: "gh-149".to_string(),
            merged_at: Some("2026-12-13T12:00:00Z".to_string()),
        };
        let merged_2 = workflow_spec::PrMergedStepConfig {
            pr_url: "https://github.com/acme/web/pull/150".to_string(),
            pr_number: 150,
            ..merged_1.clone()
        };

        assert!(
            h.runner
                .start_pr_merged_sub_workflow(task_id, merged_1.clone())
                .unwrap()
        );
        // Duplicate PR URL must not record pr_merged_event_2.
        assert!(
            !h.runner
                .start_pr_merged_sub_workflow(task_id, merged_1)
                .unwrap()
        );
        assert!(
            h.runner
                .start_pr_merged_sub_workflow(task_id, merged_2)
                .unwrap()
        );

        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let conn = h.conn.lock().unwrap();
            let s1 = tasks::get_task_step(&conn, task_id, "merged_2_step_1").unwrap();
            if s1.as_ref().is_some_and(|s| s.status == "completed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }

        let bb = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        let json_val: serde_json::Value = serde_json::from_str(&bb.to_json().unwrap()).unwrap();
        assert_eq!(
            json_val["steps"]["pr_merged_event_1"],
            serde_json::json!({
                "source_branch": "gh-149",
                "target_branch": "main",
                "pr_title": "Add merged sub-workflow"
            })
        );
        assert_eq!(
            json_val["steps"]["pr_merged_event_2"],
            serde_json::json!({
                "source_branch": "gh-149",
                "target_branch": "main",
                "pr_title": "Add merged sub-workflow"
            })
        );
        assert!(!bb.steps.contains_key("pr_merged_event_3"));

        let scope1 = h
            .runner
            .resolve_step_blackboard_scope(task_id, "merged_1_step_1", &bb);
        assert_eq!(
            scope1,
            BlackboardScope::sub_workflow(["create_pr_1", "pr_merged_event_1"])
        );
        let rendered = render_blackboard_placeholders(
            "{steps.pr_merged_event.source_branch}|{steps.pr_merged_event.target_branch}|{steps.pr_merged_event.pr_title}|{steps.pr_merged_event_1.pr_title}",
            &bb,
            &scope1,
        );
        assert_eq!(
            rendered,
            "gh-149|main|Add merged sub-workflow|Add merged sub-workflow"
        );
    }

    #[test]
    fn manual_and_failure_events_record_on_blackboard_and_resolve_unnumbered_placeholders() {
        let dir = crate::test_support::tempdir().unwrap();
        let wt_str = dir.path().to_str().unwrap();
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, wt_str);
            let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "PR template".to_string(),
                prompt: "Create PR".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: vec![workflow_spec::ManualSubWorkflowConfig {
                    id: "fix_lint".to_string(),
                    name: "Fix Lint".to_string(),
                    steps: vec![workflow_spec::WorkflowStepInput {
                        step_type: "script".to_string(),
                        label: Some("Run Fix".to_string()),
                        command: "true".to_string(),
                        config: None,
                        github_config: None,
                        commit_push_config: None,
                        create_pr_config: None,
                        update_pr_description_config: None,
                        js_script_config: None,
                        js_install_config: None,
                        makefile_config: None,
                        slack_notification: None,
                        issue_update: None,
                        retry_limit: None,
                        failure_sub_workflow: Vec::new(),
                    }],
                }],
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            };
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "create_pull_request",
                "Create PR",
                "completed",
                None,
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
            task.id
        };

        let mut initial_bb = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        initial_bb
            .record_step_output("Create PR", "https://github.com/acme/web/pull/200")
            .unwrap();
        h.runner.save_blackboard(task_id, &initial_bb).unwrap();

        h.runner
            .start_manual_sub_workflow(
                task_id,
                "workflow_step_1".to_string(),
                "fix_lint".to_string(),
                "  Fix clippy warnings in engine.rs  ".to_string(),
            )
            .unwrap();
        h.runner
            .start_manual_sub_workflow(
                task_id,
                "workflow_step_1".to_string(),
                "fix_lint".to_string(),
                "Second manual request".to_string(),
            )
            .unwrap();

        let deadline = Instant::now() + Duration::from_secs(5);
        while Instant::now() < deadline {
            let conn = h.conn.lock().unwrap();
            let s2 = tasks::get_task_step(&conn, task_id, "manual_2_step_1").unwrap();
            if s2.as_ref().is_some_and(|s| s.status == "completed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(10));
        }

        let bb_manual = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        assert_eq!(
            bb_manual.steps["manual_event_1"].resolve_field("prompt"),
            Some("Fix clippy warnings in engine.rs")
        );
        assert_eq!(
            bb_manual.steps["manual_event_2"].resolve_field("prompt"),
            Some("Second manual request")
        );

        let manual_scope_1 =
            h.runner
                .resolve_step_blackboard_scope(task_id, "manual_1_step_1", &bb_manual);
        assert_eq!(
            manual_scope_1,
            BlackboardScope::sub_workflow(["create_pr_1", "manual_event_1"])
        );
        assert_eq!(
            render_blackboard_placeholders(
                "{steps.manual_event.prompt}|{steps.manual_event_1.prompt}|{steps.manual_event_2.prompt}",
                &bb_manual,
                &manual_scope_1,
            ),
            "Fix clippy warnings in engine.rs|Fix clippy warnings in engine.rs|{steps.manual_event_2.prompt}"
        );

        // Failure sub-workflow records complete failure log under failure_event_<n>.
        let marker = dir.path().join("fail_once");
        let cmd = format!(
            "if [ ! -f '{}' ]; then echo 'compile error line 1'; echo 'compile error line 2' >&2; touch '{}'; exit 1; fi; echo 'ok'",
            marker.display(),
            marker.display()
        );
        let fail_steps = vec![WorkflowExecutionStep {
            step_key: "workflow_step_2".to_string(),
            step_type: "script".to_string(),
            title: "Build".to_string(),
            command: cmd,
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: 2,
            failure_sub_workflow: vec![workflow_spec::WorkflowStepInput {
                step_type: "script".to_string(),
                label: Some("Repair".to_string()),
                command: "true".to_string(),
                config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: None,
                failure_sub_workflow: Vec::new(),
            }],
        }];
        let prepared = prepare_workflow_steps(&fail_steps).unwrap();
        {
            let mut conn = h.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, task_id, &prepared).unwrap();
        }
        assert!(
            h.runner
                .execute_workflow_sequence(task_id, wt_str, fail_steps)
        );

        let bb_after_fail = h.runner.load_or_init_blackboard(task_id, wt_str).unwrap();
        let failure_output = bb_after_fail.steps["failure_event_1"]
            .resolve_field("output")
            .unwrap();
        assert!(failure_output.contains("compile error line 1"));
        assert!(failure_output.contains("compile error line 2"));

        let failure_scope = h.runner.resolve_step_blackboard_scope(
            task_id,
            "failure_workflow_step_2_step_1",
            &bb_after_fail,
        );
        assert!(
            failure_scope == BlackboardScope::sub_workflow(["build_1", "failure_event_1"])
                || failure_scope == BlackboardScope::sub_workflow(["failure_event_1"])
        );
        assert_eq!(
            render_blackboard_placeholders(
                "{steps.failure_event.output}|{steps.failure_event_1.output}",
                &bb_after_fail,
                &failure_scope,
            ),
            format!("{failure_output}|{failure_output}")
        );
    }

    #[test]
    fn workflow_runner_acquires_and_releases_sleep_locks_across_success_failure_and_concurrency() {
        struct RecordingSleepAdapter {
            next_id: Mutex<u64>,
            acquires: Mutex<Vec<crate::os::SleepLockKind>>,
            releases: Mutex<Vec<(crate::os::SleepLockKind, crate::os::SleepLockHandle)>>,
        }

        impl crate::os::SleepLockAdapter for RecordingSleepAdapter {
            fn acquire(
                &self,
                kind: crate::os::SleepLockKind,
                _reason: &str,
            ) -> Result<crate::os::SleepLockHandle, String> {
                let mut id = self.next_id.lock().unwrap();
                let handle = crate::os::SleepLockHandle::new(*id);
                *id += 1;
                self.acquires.lock().unwrap().push(kind);
                Ok(handle)
            }

            fn release(
                &self,
                kind: crate::os::SleepLockKind,
                handle: crate::os::SleepLockHandle,
            ) -> Result<(), String> {
                self.releases.lock().unwrap().push((kind, handle));
                Ok(())
            }
        }

        let tmp = crate::test_support::tempdir().unwrap();
        let wt_str = tmp.path().to_str().unwrap();
        let mut h = build_test_runner_harness();
        let adapter = Arc::new(RecordingSleepAdapter {
            next_id: Mutex::new(1),
            acquires: Mutex::new(Vec::new()),
            releases: Mutex::new(Vec::new()),
        });
        let inhibitor = Arc::new(crate::os::SleepInhibitor::new(
            Arc::clone(&adapter) as Arc<dyn crate::os::SleepLockAdapter>,
            crate::os::SleepSettings {
                prevent_system_sleep: true,
                prevent_display_sleep: false,
            },
        ));
        h.runner.sleep_inhibitor = Some(Arc::clone(&inhibitor));

        let task_id = {
            let conn = h.conn.lock().unwrap();
            let proj = projects::add_project(&conn, wt_str).unwrap();
            tasks::create_task(
                &conn,
                &tasks::NewTask {
                    project_id: proj.id,
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: "#70",
                    issue_summary: "Sleep lock runner test",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: "wt-70",
                    worktree_path: wt_str,
                    additional_context: None,
                },
            )
            .unwrap()
            .id
        };

        let ok_steps = vec![WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "script".to_string(),
            title: "Succeed".to_string(),
            command: "true".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: 0,
            failure_sub_workflow: Vec::new(),
        }];
        let prepared_ok = prepare_workflow_steps(&ok_steps).unwrap();
        {
            let mut conn = h.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, task_id, &prepared_ok).unwrap();
        }
        assert!(
            h.runner
                .execute_workflow_sequence(task_id, wt_str, ok_steps)
        );
        assert_eq!(
            *adapter.acquires.lock().unwrap(),
            vec![crate::os::SleepLockKind::SystemIdle]
        );
        assert_eq!(adapter.releases.lock().unwrap().len(), 1);
        assert_eq!(inhibitor.snapshot().active_runs, 0);

        // Failing workflow also releases the lock.
        let fail_steps = vec![WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "script".to_string(),
            title: "Fail".to_string(),
            command: "false".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: 0,
            failure_sub_workflow: Vec::new(),
        }];
        let prepared_fail = prepare_workflow_steps(&fail_steps).unwrap();
        {
            let mut conn = h.conn.lock().unwrap();
            start_workflow_steps_tx(&mut conn, task_id, &prepared_fail).unwrap();
        }
        assert!(
            !h.runner
                .execute_workflow_sequence(task_id, wt_str, fail_steps)
        );
        assert_eq!(adapter.acquires.lock().unwrap().len(), 2);
        assert_eq!(adapter.releases.lock().unwrap().len(), 2);
        assert!(!inhibitor.snapshot().holding_system_lock);
        assert_eq!(inhibitor.snapshot().active_runs, 0);
    }

    #[test]
    fn pr_action_failure_sub_workflow_records_blackboard_and_runs_steps() {
        let h = build_test_runner_harness();
        let wt = crate::test_support::tempdir().unwrap();
        let wt_str = wt.path().to_str().unwrap();

        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task_with_path(&conn, wt_str);
            let pr_cfg = workflow_spec::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "Body".to_string(),
                prompt: "Write PR".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: Some(workflow_spec::ActionFailureSubWorkflowConfig {
                    watched_workflows: vec![".github/workflows/ci.yml".to_string()],
                    auto_retry: false,
                    steps: vec![workflow_spec::WorkflowStepInput {
                        step_type: "script".to_string(),
                        label: Some("Record Failure".to_string()),
                        command: "printf '%s|%s|%s' '{workflow}' '{status}' '{step}' > af.txt"
                            .to_string(),
                        config: None,
                        github_config: None,
                        commit_push_config: None,
                        create_pr_config: None,
                        update_pr_description_config: None,
                        js_script_config: None,
                        js_install_config: None,
                        makefile_config: None,
                        slack_notification: None,
                        issue_update: None,
                        retry_limit: None,
                        failure_sub_workflow: Vec::new(),
                    }],
                }),
            };
            tasks::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "create_pull_request",
                "Create PR",
                "completed",
                None,
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
            task.id
        };

        let started = h
            .runner
            .start_pr_action_failure_sub_workflow(
                task_id,
                workflow_spec::PrActionFailureStepConfig {
                    parent_step_key: String::new(),
                    action_failure_run_id: 0,
                    github_run_id: 777,
                    run_attempt: 1,
                    workflow: "CI".to_string(),
                    workflow_path: ".github/workflows/ci.yml".to_string(),
                    status: "failed".to_string(),
                    step: "Run tests".to_string(),
                    logs: "test failed".to_string(),
                    html_url: Some("https://github.com/acme/web/actions/runs/777".to_string()),
                    completed_at: None,
                },
            )
            .unwrap();
        assert!(started);

        // Wait for review_queue thread to complete the script step.
        for _ in 0..250 {
            let conn = h.conn.lock().unwrap();
            if let Some(step) =
                tasks::get_task_step(&conn, task_id, "action_failure_1_step_1").unwrap()
                && step.status == "completed"
            {
                break;
            }
            drop(conn);
            std::thread::sleep(std::time::Duration::from_millis(20));
        }

        let conn = h.conn.lock().unwrap();
        let entry = tasks::get_task_step(&conn, task_id, "action_failure_1_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(entry.title, "Action Failed · CI");
        assert_eq!(entry.subtitle.as_deref(), Some("Run tests"));

        let sub = tasks::get_task_step(&conn, task_id, "action_failure_1_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(sub.status, "completed");
        assert_eq!(
            std::fs::read_to_string(wt.path().join("af.txt")).unwrap(),
            "CI|failed|Run tests"
        );

        let raw_bb = tasks::get_task_blackboard(&conn, task_id).unwrap().unwrap();
        let bb = crate::workflow_runner::Blackboard::from_json(&raw_bb).unwrap();
        let rec = bb.steps["pr_action_failure_event_1"]
            .as_pr_action_failure()
            .unwrap();
        assert_eq!(rec.workflow, "CI");
        assert_eq!(rec.status, "failed");
        assert_eq!(rec.step, "Run tests");
        assert_eq!(rec.logs, "test failed");

        // Duplicate github_run_id is skipped.
        drop(conn);
        let dup = h
            .runner
            .start_pr_action_failure_sub_workflow(
                task_id,
                workflow_spec::PrActionFailureStepConfig {
                    parent_step_key: String::new(),
                    action_failure_run_id: 0,
                    github_run_id: 777,
                    run_attempt: 1,
                    workflow: "CI".to_string(),
                    workflow_path: ".github/workflows/ci.yml".to_string(),
                    status: "failed".to_string(),
                    step: "Run tests".to_string(),
                    logs: "test failed".to_string(),
                    html_url: None,
                    completed_at: None,
                },
            )
            .unwrap();
        assert!(!dup);
    }
}
