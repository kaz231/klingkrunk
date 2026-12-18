use crate::app::{notifications as app_notifications, paths};
use crate::workflow_runner::{
    ClaudeHooksPreparer, LlmCompleter, PrRefreshTrigger, PreparedWorkflowStep,
    ReviewExecutionQueue, StepLogFlusher, TaskAgentTerminalEvent, TaskPrUpdatedEvent,
    TaskStepLogEvent, TaskStepUpdatedEvent, TerminalSpawner, WorkflowEventSink,
    WorkflowExecutionStep, WorkflowMcpBridge, WorkflowRepo, WorkflowRunner,
    retry_workflow_steps_tx, sqlite_finish_task_step_with_pending_log,
    sqlite_record_claude_oneshot_telemetry, sqlite_record_step_telemetry_and_diff,
    start_workflow_steps_tx,
};
use crate::{
    DbState, HttpClientState, db, github_mcp, llm, pr_poller, slack_mcp, telemetry, terminal,
};
use std::path::PathBuf;
use std::sync::{Arc, mpsc};
use tauri::{AppHandle, Emitter, Manager, State};

pub struct StepLogState(pub Arc<StepLogFlusher>);

pub struct ReviewQueueState(pub Arc<ReviewExecutionQueue>);

impl Default for ReviewQueueState {
    fn default() -> Self {
        Self::new()
    }
}

impl ReviewQueueState {
    pub fn new() -> Self {
        Self(Arc::new(ReviewExecutionQueue::new()))
    }

    pub fn queue(&self) -> Arc<ReviewExecutionQueue> {
        Arc::clone(&self.0)
    }
}

impl StepLogState {
    pub fn new(app: AppHandle) -> Self {
        let repo: Arc<dyn WorkflowRepo> = Arc::new(TauriWorkflowRepo::new(app));
        Self(Arc::new(StepLogFlusher::new(repo)))
    }

    pub fn flusher(&self) -> Arc<StepLogFlusher> {
        Arc::clone(&self.0)
    }

    pub fn flush_task_and_run<R, F>(
        &self,
        db_state: &DbState,
        task_id: i64,
        op: F,
    ) -> Result<R, String>
    where
        F: FnOnce(&rusqlite::Connection) -> Result<R, String>,
    {
        self.0.flush_task_and_run(task_id, || {
            let conn = db_state.lock("StepLogState::flush_task_and_run")?;
            op(&conn)
        })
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
        self.0.discard_steps_and_run(task_id, step_keys, op)
    }

    pub fn shutdown(&self) {
        self.0.shutdown();
    }
}

pub fn shutdown_step_logs(app: &AppHandle) {
    if let Some(log_state) = app.try_state::<StepLogState>() {
        log_state.shutdown();
    }
}

/// Stops tracked workflow child processes and active PTY sessions, flushes step logs,
/// and releases all active OS sleep locks.
pub fn shutdown_app_resources(app: &AppHandle) {
    if let Some(registry) = app.try_state::<Arc<crate::process_registry::ProcessRegistry>>() {
        registry.terminate_all();
    }
    if let Some(terminal_state) = app.try_state::<Arc<terminal::TerminalState>>() {
        terminal_state.close_all();
    }
    shutdown_step_logs(app);
    if let Some(sleep_inhibitor) = app.try_state::<Arc<crate::os::SleepInhibitor>>() {
        sleep_inhibitor.shutdown();
    }
}

pub struct TauriWorkflowEventSink {
    app: AppHandle,
}

impl TauriWorkflowEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl WorkflowEventSink for TauriWorkflowEventSink {
    fn emit_step_updated(&self, event: TaskStepUpdatedEvent) {
        let _ = self.app.emit("task-step-updated", event);
    }

    fn emit_step_log(&self, event: TaskStepLogEvent) {
        let _ = self.app.emit("task-step-log", event);
    }

    fn emit_telemetry_updated(&self, telemetry: db::StepTelemetry) {
        let _ = self.app.emit("task-telemetry-updated", telemetry);
    }

    fn emit_task_pr_updated(&self, event: TaskPrUpdatedEvent) {
        let _ = self.app.emit("task-pr-updated", event);
    }

    fn emit_agent_terminal(&self, event: TaskAgentTerminalEvent) {
        let _ = self.app.emit("task-agent-terminal", event);
    }

    fn on_workflow_sequence_finished(&self, task_id: i64, succeeded: bool) {
        crate::on_task_workflow_sequence_finished(&self.app, task_id, succeeded);
    }
}

pub struct TauriWorkflowRepo {
    app: AppHandle,
}

impl TauriWorkflowRepo {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl WorkflowRepo for TauriWorkflowRepo {
    fn get_task(&self, task_id: i64) -> Result<Option<db::Task>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_task")?;
        db::get_task(&conn, task_id).map_err(|e| e.to_string())
    }

    fn get_project(&self, project_id: i64) -> Result<Option<db::Project>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_project")?;
        db::get_project(&conn, project_id).map_err(|e| e.to_string())
    }

    fn list_task_steps(&self, task_id: i64) -> Result<Vec<db::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::list_task_steps")?;
        db::list_task_steps(&conn, task_id).map_err(|e| e.to_string())
    }

    fn update_task_pr_url(&self, task_id: i64, pr_url: &str) -> Result<(), String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::update_task_pr_url")?;
        db::update_task_pr_url(&conn, task_id, pr_url).map(|_| ())
    }

    fn get_task_blackboard(&self, task_id: i64) -> Result<Option<String>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_task_blackboard")?;
        db::get_task_blackboard(&conn, task_id).map_err(|e| e.to_string())
    }

    fn upsert_task_blackboard(&self, task_id: i64, blackboard_json: &str) -> Result<(), String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::upsert_task_blackboard")?;
        db::upsert_task_blackboard(&conn, task_id, blackboard_json).map_err(|e| e.to_string())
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
    ) -> Result<db::TaskStep, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::upsert_task_step_with_config")?;
        db::upsert_task_step_with_config(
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
    ) -> Result<Option<db::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_review_step")?;
        db::try_insert_pr_review_step(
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
        conflict: crate::workflow_spec::PrConflictStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, db::TaskStep)>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_conflict_step")?;
        db::try_insert_pr_conflict_step(&conn, task_id, conflict, title, subtitle, logs)
    }

    fn try_insert_pr_merged_step(
        &self,
        task_id: i64,
        merged: crate::workflow_spec::PrMergedStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, db::TaskStep)>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_merged_step")?;
        db::try_insert_pr_merged_step(&conn, task_id, merged, title, subtitle, logs)
    }

    fn try_insert_pr_action_failure_step(
        &self,
        task_id: i64,
        action_failure: crate::workflow_spec::PrActionFailureStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, db::TaskStep)>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_action_failure_step")?;
        db::try_insert_pr_action_failure_step(&conn, task_id, action_failure, title, subtitle, logs)
    }

    fn append_task_step_logs_batch(&self, entries: &[(i64, String, String)]) -> Result<(), String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::append_task_step_logs_batch")?;
        db::append_task_step_logs_batch(&conn, entries)
    }

    fn finish_task_step_with_pending_log(
        &self,
        task_id: i64,
        step_key: &str,
        pending_chunk: Option<&str>,
        status: &str,
        subtitle: Option<&str>,
    ) -> Result<db::TaskStep, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::finish_task_step_with_pending_log")?;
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
    ) -> Result<Vec<db::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let mut conn = state.lock("TauriWorkflowRepo::start_workflow_steps_tx")?;
        start_workflow_steps_tx(&mut conn, task_id, prepared)
    }

    fn retry_workflow_steps_tx(
        &self,
        task_id: i64,
        prepared: &[PreparedWorkflowStep],
        step_keys: &[String],
    ) -> Result<Vec<db::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let mut conn = state.lock("TauriWorkflowRepo::retry_workflow_steps_tx")?;
        retry_workflow_steps_tx(&mut conn, task_id, prepared, step_keys)
    }

    fn get_earliest_task_base_commit(&self, task_id: i64) -> Result<Option<String>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_earliest_task_base_commit")?;
        db::get_earliest_task_base_commit(&conn, task_id).map_err(|e| e.to_string())
    }

    fn set_step_base_commit(
        &self,
        task_id: i64,
        step_key: &str,
        base_commit: Option<&str>,
    ) -> Result<(), String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::set_step_base_commit")?;
        db::set_step_base_commit(&conn, task_id, step_key, base_commit).map_err(|e| e.to_string())
    }

    fn record_step_telemetry_and_diff(
        &self,
        task_id: i64,
        step_key: &str,
        transcripts: &[telemetry::CollectedWorktreeTranscript],
        diff_snapshot: &str,
    ) -> Result<Option<db::StepTelemetry>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::record_step_telemetry_and_diff")?;
        sqlite_record_step_telemetry_and_diff(&conn, task_id, step_key, transcripts, diff_snapshot)
    }

    fn record_claude_oneshot_telemetry(
        &self,
        task_id: i64,
        step_key: &str,
        session_id: Option<&str>,
        cost_usd: Option<f64>,
    ) -> Result<Option<db::StepTelemetry>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::record_claude_oneshot_telemetry")?;
        sqlite_record_claude_oneshot_telemetry(&conn, task_id, step_key, session_id, cost_usd)
    }
}

pub struct TauriTerminalEventSink {
    app: AppHandle,
}

impl TauriTerminalEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl terminal::TerminalEventSink for TauriTerminalEventSink {
    fn on_output(&self, id: &str, chunk: &[u8]) {
        let _ = self
            .app
            .emit(&format!("terminal-output-{id}"), chunk.to_vec());
    }

    fn on_exit(&self, id: &str, _succeeded: bool) {
        let _ = self.app.emit(&format!("terminal-exit-{id}"), ());
    }
}

pub struct TauriTerminalSpawner {
    app: AppHandle,
}

impl TauriTerminalSpawner {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl TerminalSpawner for TauriTerminalSpawner {
    fn spawn_pty(
        &self,
        id: String,
        cwd: Option<String>,
        program: &str,
        args: &[String],
        extra_env: &[(&str, String)],
        cols: u16,
        rows: u16,
        exit_tx: Option<mpsc::Sender<bool>>,
    ) -> Result<(), String> {
        let state = self.app.state::<Arc<terminal::TerminalState>>();
        let sink: Arc<dyn terminal::TerminalEventSink> =
            Arc::new(TauriTerminalEventSink::new(self.app.clone()));
        state.spawn_pty(id, cwd, program, args, extra_env, cols, rows, exit_tx, sink)
    }
}

#[tauri::command]
pub fn spawn_terminal(
    app: AppHandle,
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("spawn_terminal");
    let sink: Arc<dyn terminal::TerminalEventSink> = Arc::new(TauriTerminalEventSink::new(app));
    state.spawn_shell(id, cwd, cols, rows, sink)
}

#[tauri::command]
pub fn attach_terminal(
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
) -> Result<Vec<u8>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("attach_terminal");
    state.attach_terminal(&id)
}

#[tauri::command]
pub fn write_terminal(
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
    data: String,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("write_terminal");
    state.write_terminal(&id, &data)
}

#[tauri::command]
pub fn resize_terminal(
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("resize_terminal");
    state.resize_terminal(&id, cols, rows)
}

#[tauri::command]
pub fn close_terminal(
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("close_terminal");
    state.close_terminal(&id)
}

pub struct TauriLlmEventSink {
    app: AppHandle,
}

impl TauriLlmEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl llm::LlmEventSink for TauriLlmEventSink {
    fn on_download_progress(&self, payload: llm::LlmDownloadProgress) {
        let _ = self.app.emit(llm::LLM_DOWNLOAD_PROGRESS_EVENT, payload);
    }

    fn on_usage_recorded(&self) {
        let _ = self.app.emit(llm::LLM_USAGE_RECORDED_EVENT, ());
    }
}

fn llm_model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    paths::app_dir(app, llm::LLMS_SUBDIR)
}

pub struct TauriLlmCompleter {
    app: AppHandle,
}

impl TauriLlmCompleter {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    fn complete_prompt(
        &self,
        model_id: Option<&str>,
        task_type: &str,
        system_prompt: &str,
        user_prompt: &str,
        json_schema: Option<&serde_json::Value>,
    ) -> Result<String, String> {
        let state = self.app.state::<Arc<llm::LlmState>>();
        if !state.is_enabled() {
            return Err(llm::local_llm_disabled_error());
        }
        let dir = llm_model_dir(&self.app)?;
        let db_state = self.app.state::<DbState>();
        let sink = TauriLlmEventSink::new(self.app.clone());
        match json_schema {
            Some(schema) => tauri::async_runtime::block_on(llm::generate_json_completion(
                model_id,
                task_type,
                system_prompt,
                user_prompt,
                schema,
                &dir,
                &state,
                &db_state.0,
                &sink,
            )),
            None => tauri::async_runtime::block_on(llm::generate_raw_completion(
                model_id,
                task_type,
                system_prompt,
                user_prompt,
                &dir,
                &state,
                &db_state.0,
                &sink,
            )),
        }
    }
}

impl LlmCompleter for TauriLlmCompleter {
    fn generate_commit_summary(
        &self,
        model_id: Option<&str>,
        system_prompt: &str,
        user_prompt: &str,
    ) -> Result<String, String> {
        let state = self.app.state::<Arc<llm::LlmState>>();
        if !state.is_enabled() {
            return Err(llm::local_llm_disabled_error());
        }
        let dir = llm_model_dir(&self.app)?;
        let db_state = self.app.state::<DbState>();
        let sink = TauriLlmEventSink::new(self.app.clone());
        tauri::async_runtime::block_on(llm::generate_commit_summary(
            model_id,
            system_prompt,
            user_prompt,
            &dir,
            &state,
            &db_state.0,
            &sink,
        ))
    }

    fn generate_raw_completion(
        &self,
        model_id: Option<&str>,
        task_type: &str,
        system_prompt: &str,
        user_prompt: &str,
    ) -> Result<String, String> {
        self.complete_prompt(model_id, task_type, system_prompt, user_prompt, None)
    }

    fn generate_json_completion(
        &self,
        model_id: Option<&str>,
        task_type: &str,
        system_prompt: &str,
        user_prompt: &str,
        json_schema: &serde_json::Value,
    ) -> Result<String, String> {
        self.complete_prompt(
            model_id,
            task_type,
            system_prompt,
            user_prompt,
            Some(json_schema),
        )
    }
}

#[tauri::command]
pub async fn list_llm_models(
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
) -> Result<Vec<llm::LlmModelInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_llm_models");
    let dir = llm_model_dir(&app)?;
    llm::list_llm_models(&dir, &state).await
}

#[tauri::command]
pub async fn download_llm_model(
    model_id: String,
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
    http_state: State<'_, HttpClientState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("download_llm_model");
    let dir = llm_model_dir(&app)?;
    let sink: Arc<dyn llm::LlmEventSink> = Arc::new(TauriLlmEventSink::new(app));
    let _handle =
        llm::start_download_model(&model_id, &dir, &state, &http_state.download, sink).await?;
    Ok(())
}

#[tauri::command]
pub fn cancel_llm_download(
    model_id: String,
    state: State<'_, Arc<llm::LlmState>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("cancel_llm_download");
    llm::cancel_llm_download(&model_id, &state)
}

#[tauri::command]
pub async fn delete_llm_model(
    model_id: String,
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_llm_model");
    let dir = llm_model_dir(&app)?;
    llm::delete_llm_model(&model_id, &dir, &state).await
}

#[tauri::command]
pub async fn generate_branch_title(
    title: String,
    description: String,
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
    db_state: State<'_, DbState>,
) -> Result<String, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("generate_branch_title");
    if !state.is_enabled() {
        return Err(llm::local_llm_disabled_error());
    }
    let dir = llm_model_dir(&app)?;
    let sink = TauriLlmEventSink::new(app);
    llm::generate_branch_title(&title, &description, &dir, &state, &db_state.0, &sink).await
}

#[tauri::command]
pub fn list_llm_usage_logs(
    limit: Option<i64>,
    state: State<'_, DbState>,
) -> Result<Vec<db::LlmUsageLog>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_llm_usage_logs");
    llm::list_llm_usage_logs(&state.0, limit)
}

#[tauri::command]
pub fn clear_llm_usage_logs(state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("clear_llm_usage_logs");
    llm::clear_llm_usage_logs(&state.0)
}

pub struct TauriPrRefreshTrigger {
    app: AppHandle,
}

impl TauriPrRefreshTrigger {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl PrRefreshTrigger for TauriPrRefreshTrigger {
    fn trigger_refresh(&self) {
        if let Some(poller) = self.app.try_state::<pr_poller::PrPollerState>() {
            poller.trigger_refresh();
        }
    }
}

pub struct TauriGithubEventSink {
    app: AppHandle,
}

impl TauriGithubEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl github_mcp::GithubEventSink for TauriGithubEventSink {
    fn emit_credentials_expired(&self, payload: &github_mcp::GithubCredentialsExpiredPayload) {
        if let Err(err) = self
            .app
            .emit(github_mcp::GITHUB_CREDENTIALS_EXPIRED_EVENT, payload)
        {
            eprintln!(
                "[github_mcp] failed to emit {}: {err}",
                github_mcp::GITHUB_CREDENTIALS_EXPIRED_EVENT
            );
        }
    }
}

pub struct TauriWorkflowMcpBridge {
    app: AppHandle,
}

impl TauriWorkflowMcpBridge {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl WorkflowMcpBridge for TauriWorkflowMcpBridge {
    fn call_github_tool(
        &self,
        project_id: i64,
        tool_name: &str,
        arguments: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        let sink = TauriGithubEventSink::new(self.app.clone());
        tauri::async_runtime::block_on(github_mcp::call_project_github_tool_with_sink(
            &http_state.api,
            &state.0,
            project_id,
            tool_name,
            arguments,
            Some(&sink),
        ))
    }

    fn find_or_create_pull_request(
        &self,
        project_id: i64,
        owner: &str,
        repo: &str,
        head: &str,
        base: &str,
        title: &str,
        body: &str,
        draft: bool,
    ) -> Result<github_mcp::CreatePrOutcome, String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        let sink = TauriGithubEventSink::new(self.app.clone());
        tauri::async_runtime::block_on(github_mcp::find_or_create_pull_request_with_sink(
            &http_state.api,
            &state.0,
            project_id,
            owner,
            repo,
            head,
            base,
            title,
            body,
            draft,
            Some(&sink),
        ))
    }

    fn get_pull_request_metadata(
        &self,
        project_id: i64,
        owner: &str,
        repo: &str,
        pull_number: u64,
    ) -> Result<github_mcp::GithubPullRequestMetadata, String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        let sink = TauriGithubEventSink::new(self.app.clone());
        tauri::async_runtime::block_on(github_mcp::fetch_pull_request_metadata_with_sink(
            &http_state.api,
            &state.0,
            project_id,
            owner,
            repo,
            pull_number,
            Some(&sink),
        ))
    }

    fn update_pull_request_body(
        &self,
        project_id: i64,
        owner: &str,
        repo: &str,
        pull_number: u64,
        body: &str,
    ) -> Result<String, String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        let sink = TauriGithubEventSink::new(self.app.clone());
        tauri::async_runtime::block_on(github_mcp::update_pull_request_body_with_sink(
            &http_state.api,
            &state.0,
            project_id,
            owner,
            repo,
            pull_number,
            body,
            Some(&sink),
        ))
    }

    fn send_slack_message(
        &self,
        project_id: i64,
        channel_id: &str,
        message: &str,
    ) -> Result<(String, String), String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        tauri::async_runtime::block_on(slack_mcp::send_slack_message(
            &http_state.api,
            &state,
            project_id,
            channel_id,
            message,
        ))
    }

    fn update_issue(
        &self,
        project_id: i64,
        issue_source: &str,
        issue_key: &str,
        issue_url: Option<&str>,
        target_status: &str,
        assign_to_me: bool,
    ) -> Result<crate::issue_update::IssueUpdateOutcome, String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        match crate::issue_update::IssueProvider::from_issue_source(issue_source)? {
            crate::issue_update::IssueProvider::Jira => tauri::async_runtime::block_on(
                crate::atlassian_mcp::update_atlassian_issue_with_endpoints(
                    &http_state.api,
                    &state.0,
                    issue_key,
                    target_status,
                    assign_to_me,
                    &crate::atlassian_mcp::AtlassianEndpoints::default(),
                ),
            ),
            crate::issue_update::IssueProvider::GitHub => {
                let sink = TauriGithubEventSink::new(self.app.clone());
                tauri::async_runtime::block_on(
                    crate::github_mcp::update_github_issue_with_endpoints_and_sink(
                        &http_state.api,
                        &state.0,
                        project_id,
                        issue_key,
                        issue_url,
                        target_status,
                        assign_to_me,
                        &crate::github_mcp::GithubEndpoints::default(),
                        Some(&sink),
                    ),
                )
            }
        }
    }
}

pub struct TauriTelemetryEventSink {
    app: AppHandle,
}

impl TauriTelemetryEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl telemetry::TelemetryEventSink for TauriTelemetryEventSink {
    fn emit_telemetry_updated(&self, telemetry: db::StepTelemetry) {
        let _ = self
            .app
            .emit(telemetry::TASK_TELEMETRY_UPDATED_EVENT, telemetry);
    }
}

pub struct TauriTelemetryStore {
    app: AppHandle,
}

impl TauriTelemetryStore {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl telemetry::TelemetryStore for TauriTelemetryStore {
    fn with_connection(&self, f: &mut dyn FnMut(&rusqlite::Connection)) {
        let db_state = self.app.state::<DbState>();
        if let Ok(conn) = db_state.lock("TauriTelemetryStore::with_connection") {
            f(&conn);
        }
    }
}

pub fn start_telemetry_server(app: AppHandle) -> Result<telemetry::TelemetryServerState, String> {
    let store: Arc<dyn telemetry::TelemetryStore> = Arc::new(TauriTelemetryStore::new(app.clone()));
    let sink: Arc<dyn telemetry::TelemetryEventSink> = Arc::new(TauriTelemetryEventSink::new(app));
    telemetry::start_telemetry_server_with(store, sink)
}

pub struct TauriPrNotificationSink {
    app: AppHandle,
}

impl TauriPrNotificationSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl pr_poller::PrNotificationSink for TauriPrNotificationSink {
    fn emit_poll_status(&self, payload: &pr_poller::PrPollStatusPayload) {
        if let Err(err) = self.app.emit(pr_poller::PR_POLL_STATUS_EVENT, payload) {
            eprintln!(
                "[pr_poller] failed to emit {}: {err}",
                pr_poller::PR_POLL_STATUS_EVENT
            );
        }
    }

    fn emit_pr_updated(&self, payload: &pr_poller::PrUpdatedPayload) {
        if let Err(err) = self.app.emit(pr_poller::PR_UPDATED_EVENT, payload) {
            eprintln!(
                "[pr_poller] failed to emit {}: {err}",
                pr_poller::PR_UPDATED_EVENT
            );
        }
    }

    fn notify_pr_ready(&self, task_id: i64, title: &str, subtitle: &str, body: &str, pr_url: &str) {
        let os = self.app.state::<Arc<crate::os::OsAdapters>>();
        let notification = crate::os::PrNotification {
            task_id,
            title,
            subtitle,
            body,
            pr_url,
        };
        app_notifications::send_pr_ready_notification(
            &self.app,
            os.notifications.as_ref(),
            &notification,
        );
    }

    fn notify_pr_merged(
        &self,
        task_id: i64,
        title: &str,
        subtitle: &str,
        body: &str,
        pr_url: &str,
    ) {
        let os = self.app.state::<Arc<crate::os::OsAdapters>>();
        let notification = crate::os::PrNotification {
            task_id,
            title,
            subtitle,
            body,
            pr_url,
        };
        app_notifications::send_pr_merged_notification(
            &self.app,
            os.notifications.as_ref(),
            &notification,
        );
    }

    fn trigger_pr_review_sub_workflow(
        &self,
        task_id: i64,
        review: crate::workflow_spec::PrReviewStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone()).start_pr_review_sub_workflow(task_id, review)
    }

    fn trigger_pr_conflict_sub_workflow(
        &self,
        task_id: i64,
        conflict: crate::workflow_spec::PrConflictStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone())
            .start_pr_conflict_sub_workflow(task_id, conflict)
    }

    fn trigger_pr_merged_sub_workflow(
        &self,
        task_id: i64,
        merged: crate::workflow_spec::PrMergedStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone()).start_pr_merged_sub_workflow(task_id, merged)
    }

    fn trigger_pr_action_failure_sub_workflow(
        &self,
        task_id: i64,
        action_failure: crate::workflow_spec::PrActionFailureStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone())
            .start_pr_action_failure_sub_workflow(task_id, action_failure)
    }

    fn emit_github_credentials_expired(
        &self,
        payload: &github_mcp::GithubCredentialsExpiredPayload,
    ) {
        use github_mcp::GithubEventSink;
        TauriGithubEventSink::new(self.app.clone()).emit_credentials_expired(payload);
    }
}

pub struct TauriPrPollerRepo {
    app: AppHandle,
}

impl TauriPrPollerRepo {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl pr_poller::PrPollerRepo for TauriPrPollerRepo {
    fn list_tracked_open_prs(&self) -> Result<Vec<db::TrackedPrTarget>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriPrPollerRepo::list_tracked_open_prs")?;
        db::list_tracked_open_prs(&conn).map_err(|e| e.to_string())
    }

    fn upsert_pr_status_cache(
        &self,
        record: &db::PrStatusRecord,
    ) -> Result<db::PrStatusRecord, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriPrPollerRepo::upsert_pr_status_cache")?;
        db::upsert_pr_status_cache(&conn, record)
    }

    fn get_task(&self, task_id: i64) -> Result<Option<db::Task>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriPrPollerRepo::get_task")?;
        db::get_task(&conn, task_id).map_err(|e| e.to_string())
    }

    fn list_task_steps(&self, task_id: i64) -> Result<Vec<db::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriPrPollerRepo::list_task_steps")?;
        db::list_task_steps(&conn, task_id).map_err(|e| e.to_string())
    }

    fn get_notification_context(
        &self,
        task_id: i64,
        for_merged: bool,
    ) -> Option<(bool, Option<String>)> {
        let state = self.app.state::<DbState>();
        let conn = state
            .lock("TauriPrPollerRepo::get_notification_context")
            .ok()?;
        pr_poller::get_notification_context_with_conn(&conn, task_id, for_merged)
    }

    fn get_project_github_token<'a>(
        &'a self,
        http: &'a reqwest::Client,
        project_id: i64,
        config: &'a pr_poller::GithubApiConfig,
    ) -> pr_poller::PollerBoxFuture<'a, Result<Option<String>, String>> {
        let base_url = config.base_url().to_string();
        Box::pin(async move {
            let db_state = self.app.state::<DbState>();
            if base_url == pr_poller::GITHUB_API_BASE_URL {
                github_mcp::get_project_github_token(http, &db_state.0, project_id).await
            } else {
                let endpoints = github_mcp::GithubEndpoints {
                    api_base_url: base_url,
                    ..Default::default()
                };
                github_mcp::get_project_github_token_with_endpoints(
                    http,
                    &db_state.0,
                    project_id,
                    &endpoints,
                )
                .await
            }
        })
    }

    fn mark_project_github_credentials_expired(
        &self,
        project_id: i64,
        err: &str,
    ) -> Option<github_mcp::GithubCredentialsExpiredPayload> {
        let db_state = self.app.state::<DbState>();
        github_mcp::mark_project_github_credentials_expired(&db_state.0, project_id, err)
    }

    fn fetch_full_pr_details<'a>(
        &'a self,
        http: &'a reqwest::Client,
        project_id: i64,
        pr_url: &'a str,
        config: &'a pr_poller::GithubApiConfig,
    ) -> pr_poller::PollerBoxFuture<'a, Option<github_mcp::PullRequestDetails>> {
        let endpoints = pr_poller::github_endpoints_from_config(config);
        let pr_url_owned = pr_url.to_string();
        Box::pin(async move {
            let db_state = self.app.state::<DbState>();
            github_mcp::get_task_pr_details_with_endpoints(
                http,
                &db_state.0,
                project_id,
                &pr_url_owned,
                &endpoints,
            )
            .await
            .ok()
        })
    }

    fn fetch_action_run_failure_summary<'a>(
        &'a self,
        http: &'a reqwest::Client,
        project_id: i64,
        request: github_mcp::ActionRunSummaryRequest<'a>,
        config: &'a pr_poller::GithubApiConfig,
    ) -> pr_poller::PollerBoxFuture<'a, Result<github_mcp::ActionRunFailureSummary, String>> {
        let endpoints = pr_poller::github_endpoints_from_config(config);
        let owner = request.owner.to_string();
        let repo = request.repo.to_string();
        let run_id = request.run_id;
        let run_status = request.run_status.to_string();
        Box::pin(async move {
            let db_state = self.app.state::<DbState>();
            github_mcp::fetch_action_run_failure_summary_with_endpoints(
                http,
                &db_state.0,
                project_id,
                github_mcp::ActionRunSummaryRequest {
                    owner: &owner,
                    repo: &repo,
                    run_id,
                    run_status: &run_status,
                },
                &endpoints,
            )
            .await
        })
    }
}

pub fn start_pr_poller(app: AppHandle) -> pr_poller::PrPollerState {
    let state = pr_poller::PrPollerState::new();
    let http = app.state::<HttpClientState>().api.clone();
    let repo: Arc<dyn pr_poller::PrPollerRepo> = Arc::new(TauriPrPollerRepo::new(app.clone()));
    let sink: Arc<dyn pr_poller::PrNotificationSink> = Arc::new(TauriPrNotificationSink::new(app));
    tauri::async_runtime::spawn(pr_poller::run_pr_poller_loop(
        state.clone(),
        repo,
        http,
        pr_poller::GithubApiConfig::default(),
        sink,
    ));
    state
}

pub async fn squash_merge_task_pr(app: &AppHandle, task_id: i64) -> Result<(), String> {
    let repo = TauriPrPollerRepo::new(app.clone());
    let http = app.state::<HttpClientState>().api.clone();
    let poller = app.state::<pr_poller::PrPollerState>();
    let res = pr_poller::squash_merge_task_pr(
        &repo,
        &http,
        &pr_poller::GithubApiConfig::default(),
        &poller,
        task_id,
    )
    .await;
    if let Err(ref err) = res
        && github_mcp::is_github_credentials_expired_error(err)
    {
        use github_mcp::GithubEventSink;
        use pr_poller::PrPollerRepo;
        let payload = repo
            .get_task(task_id)
            .ok()
            .flatten()
            .and_then(|task| repo.mark_project_github_credentials_expired(task.project_id, err))
            .unwrap_or(github_mcp::GithubCredentialsExpiredPayload {
                connector_id: None,
                account_name: None,
                error: err.clone(),
            });
        TauriGithubEventSink::new(app.clone()).emit_credentials_expired(&payload);
    }
    res
}

#[tauri::command]
pub fn get_tracked_pr_statuses(
    state: State<'_, DbState>,
    poller: State<'_, pr_poller::PrPollerState>,
) -> Result<Vec<pr_poller::PrUpdatedPayload>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_tracked_pr_statuses");
    let records = {
        let conn = state.lock("get_tracked_pr_statuses")?;
        db::list_pr_statuses(&conn).map_err(|e| e.to_string())?
    };
    Ok(pr_poller::hydrate_tracked_pr_statuses(&records, &poller))
}

#[tauri::command]
pub fn refresh_tracked_prs(poller: State<'_, pr_poller::PrPollerState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("refresh_tracked_prs");
    poller.trigger_refresh();
    Ok(())
}

#[tauri::command]
pub fn get_pr_poll_status(
    poller: State<'_, pr_poller::PrPollerState>,
) -> pr_poller::PrPollStatusPayload {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_poll_status");
    poller.current_status()
}

pub struct TauriClaudeHooksPreparer {
    app: AppHandle,
}

impl TauriClaudeHooksPreparer {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl ClaudeHooksPreparer for TauriClaudeHooksPreparer {
    fn prepare_claude_hooks(&self, task_id: i64, step_key: &str) -> (u16, Option<PathBuf>) {
        let telemetry_port = self.app.state::<telemetry::TelemetryServerState>().port;
        let hook_shim = crate::approval::resolve_hook_shim_binary();
        let settings_path = paths::home_dir(&self.app).ok().and_then(|home| {
            telemetry::write_claude_hooks_settings_with_approval(
                &home,
                telemetry_port,
                task_id,
                step_key,
                hook_shim.as_deref(),
            )
            .ok()
        });
        (telemetry_port, settings_path)
    }

    fn approval_hook_env(&self) -> crate::approval::ApprovalHookEnv {
        let sock_path = self
            .app
            .try_state::<ApprovalBrokerState>()
            .map(|s| s.broker.socket_path().to_path_buf())
            .or_else(|| Some(crate::approval::default_socket_path()));
        let hook_shim_path = crate::approval::resolve_hook_shim_binary();
        crate::approval::ApprovalHookEnv {
            sock_path,
            hook_shim_path,
        }
    }

    fn request_approval(
        &self,
        request: crate::approval::ApprovalRequest,
    ) -> Result<crate::approval::ApprovalVerdict, String> {
        let Some(state) = self.app.try_state::<ApprovalBrokerState>() else {
            return Err("Approval broker is not running".to_string());
        };
        state.broker.request_approval_blocking(request)
    }

    fn collect_worktree_transcripts(
        &self,
        task_id: i64,
        step_key: &str,
        worktree_path: &str,
        since: std::time::SystemTime,
    ) -> Vec<telemetry::CollectedWorktreeTranscript> {
        let Ok(home) = paths::home_dir(&self.app) else {
            return Vec::new();
        };
        telemetry::collect_worktree_transcripts_since(
            task_id,
            step_key,
            &home,
            worktree_path,
            since,
        )
    }
}

pub fn build_tauri_workflow_runner(app: AppHandle) -> WorkflowRunner {
    let log_flusher = app.try_state::<StepLogState>().map(|s| s.flusher());
    let review_queue = app
        .try_state::<ReviewQueueState>()
        .map(|s| s.queue())
        .unwrap_or_else(|| Arc::new(ReviewExecutionQueue::new()));
    let process_registry = app
        .try_state::<Arc<crate::process_registry::ProcessRegistry>>()
        .map(|s| Arc::clone(&s))
        .unwrap_or_else(|| Arc::new(crate::process_registry::ProcessRegistry::new()));
    let sleep_inhibitor = app
        .try_state::<Arc<crate::os::SleepInhibitor>>()
        .map(|s| Arc::clone(&s));
    WorkflowRunner {
        repo: Arc::new(TauriWorkflowRepo::new(app.clone())),
        events: Arc::new(TauriWorkflowEventSink::new(app.clone())),
        log_flusher,
        terminal: Arc::new(TauriTerminalSpawner::new(app.clone())),
        llm: Arc::new(TauriLlmCompleter::new(app.clone())),
        pr_refresh: Arc::new(TauriPrRefreshTrigger::new(app.clone())),
        mcp: Arc::new(TauriWorkflowMcpBridge::new(app.clone())),
        hooks: Arc::new(TauriClaudeHooksPreparer::new(app)),
        review_queue,
        process_registry,
        sleep_inhibitor,
    }
}

pub fn start_project_setup(
    app: AppHandle,
    task_id: i64,
    worktree_path: String,
) -> Result<db::TaskStep, String> {
    build_tauri_workflow_runner(app).start_project_setup(task_id, worktree_path)
}

pub fn start_workflow_steps(
    app: AppHandle,
    task_id: i64,
    worktree_path: String,
    steps: Vec<WorkflowExecutionStep>,
) -> Result<Vec<db::TaskStep>, String> {
    build_tauri_workflow_runner(app).start_workflow_steps(task_id, worktree_path, steps)
}

pub fn retry_workflow_steps(
    app: AppHandle,
    task_id: i64,
    worktree_path: String,
    from_step_key: Option<String>,
) -> Result<Vec<db::TaskStep>, String> {
    build_tauri_workflow_runner(app).retry_workflow_steps(task_id, worktree_path, from_step_key)
}

pub fn trigger_manual_sub_workflow(
    app: AppHandle,
    task_id: i64,
    step_key: String,
    sub_workflow_id: String,
    prompt: String,
) -> Result<Vec<db::TaskStep>, String> {
    build_tauri_workflow_runner(app).start_manual_sub_workflow(
        task_id,
        step_key,
        sub_workflow_id,
        prompt,
    )
}

#[tauri::command]
pub fn retry_slack_notification_step(
    app: AppHandle,
    task_id: i64,
    step_key: String,
) -> Result<db::TaskStep, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_slack_notification_step");
    build_tauri_workflow_runner(app).retry_slack_notification(task_id, step_key)
}

#[tauri::command]
pub fn retry_issue_update_step(
    app: AppHandle,
    task_id: i64,
    step_key: String,
) -> Result<db::TaskStep, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_issue_update_step");
    build_tauri_workflow_runner(app).retry_issue_update(task_id, step_key)
}

pub struct TauriApprovalEventSink {
    app: AppHandle,
}

impl TauriApprovalEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl crate::approval::ApprovalEventSink for TauriApprovalEventSink {
    fn emit_approval_required(&self, payload: crate::approval::ApprovalEventPayload) {
        let _ = self
            .app
            .emit(crate::approval::EVENT_APPROVAL_REQUIRED, payload);
    }

    fn emit_approval_resolved(&self, payload: crate::approval::ApprovalEventPayload) {
        let _ = self
            .app
            .emit(crate::approval::EVENT_APPROVAL_RESOLVED, payload);
    }
}

pub struct ApprovalBrokerState {
    pub broker: Arc<crate::approval::ApprovalBroker>,
}

pub fn start_approval_broker(app: AppHandle) -> Result<ApprovalBrokerState, String> {
    let sock_path = std::env::var(crate::approval::ENV_APP_SOCK_PATH)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(crate::approval::default_socket_path);
    let sink = Arc::new(TauriApprovalEventSink::new(app));
    let broker = crate::approval::ApprovalBroker::start(sock_path, sink)?;
    Ok(ApprovalBrokerState {
        broker: Arc::new(broker),
    })
}

#[tauri::command]
pub fn resolve_approval(
    state: State<'_, ApprovalBrokerState>,
    request_id: String,
    decision: String,
    feedback: Option<String>,
) -> Result<crate::approval::ApprovalEventPayload, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("resolve_approval");
    let parsed_decision = crate::approval::ApprovalDecision::parse(&decision).ok_or_else(|| {
        format!("Invalid approval decision `{decision}` (expected `allow` or `deny`)")
    })?;
    state
        .broker
        .resolve_approval(&request_id, parsed_decision, feedback)
}
