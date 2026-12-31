use super::approval::ApprovalBrokerState;
use super::llm::TauriLlmCompleter;
use super::pr_poller::TauriGithubEventSink;
use super::terminal::TauriTerminalEventSink;
use crate::app;
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::connectors::{
    atlassian as atlassian_mcp, github as github_mcp, slack as slack_mcp,
};
use klingkrunk_core::domains::{
    agents, issues, projects, pull_requests as pr_poller, tasks, telemetry, terminal,
};
use klingkrunk_core::http::HttpClientState;
use klingkrunk_core::workflow_runner::{
    ClaudeHooksPreparer, PrRefreshTrigger, PreparedWorkflowStep, ReviewExecutionQueue,
    StepLogFlusher, TaskAgentTerminalEvent, TaskPrUpdatedEvent, TaskStepLogEvent,
    TaskStepUpdatedEvent, TerminalSpawner, WorkflowEventSink, WorkflowExecutionStep,
    WorkflowMcpBridge, WorkflowRepo, WorkflowRunner, retry_workflow_steps_tx,
    sqlite_finish_task_step_with_pending_log, sqlite_record_claude_oneshot_telemetry,
    sqlite_record_step_telemetry_and_diff, start_workflow_steps_tx,
};
use std::path::PathBuf;
use std::sync::{Arc, mpsc};
use tauri::{AppHandle, Emitter, Manager};

/// Managed Tauri state wrapping the asynchronous step log flusher.
pub struct StepLogState(pub Arc<StepLogFlusher>);

/// Managed Tauri state serializing PR review executions per task.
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

/// Flushes and shuts down the background step log writer if initialized.
pub fn shutdown_step_logs(app: &AppHandle) {
    if let Some(log_state) = app.try_state::<StepLogState>() {
        log_state.shutdown();
    }
}

/// Stops the local IPC listener, tracked workflow child processes, and active PTY sessions,
/// flushes step logs, and releases all active OS sleep locks.
pub fn shutdown_app_resources(app: &AppHandle) {
    if let Some(local_ipc) = app.try_state::<super::local_ipc::LocalIpcState>() {
        local_ipc.approval_gate.shutdown();
        local_ipc.server.shutdown();
    }
    if let Some(registry) =
        app.try_state::<Arc<klingkrunk_core::process_registry::ProcessRegistry>>()
    {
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

/// Emits workflow execution events to the Tauri frontend and notifies orchestrators.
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

    fn emit_telemetry_updated(&self, telemetry: telemetry::StepTelemetry) {
        let _ = self
            .app
            .emit(telemetry::TASK_TELEMETRY_UPDATED_EVENT, telemetry);
    }

    fn emit_task_pr_updated(&self, event: TaskPrUpdatedEvent) {
        let task_id = event.task_id;
        let pr_url = event.pr_url.clone();
        let _ = self.app.emit("task-pr-updated", event);
        app::commands::orchestrators::on_task_pr_updated(&self.app, task_id, &pr_url);
    }

    fn emit_agent_terminal(&self, event: TaskAgentTerminalEvent) {
        let _ = self.app.emit("task-agent-terminal", event);
    }

    fn on_workflow_sequence_finished(&self, task_id: i64, succeeded: bool) {
        app::commands::orchestrators::on_task_workflow_sequence_finished(
            &self.app, task_id, succeeded,
        );
    }
}

/// Implements `WorkflowRepo` using Tauri-managed `DbState`.
pub struct TauriWorkflowRepo {
    app: AppHandle,
}

impl TauriWorkflowRepo {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl WorkflowRepo for TauriWorkflowRepo {
    fn get_task(&self, task_id: i64) -> Result<Option<tasks::Task>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_task")?;
        tasks::get_task(&conn, task_id).map_err(|e| e.to_string())
    }

    fn get_orchestrator_pr_base_branch(&self, task_id: i64) -> Result<Option<String>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_orchestrator_pr_base_branch")?;
        klingkrunk_core::domains::orchestrators::get_orchestrator_pr_base_branch(&conn, task_id)
            .map_err(|e| e.to_string())
    }

    fn get_project(&self, project_id: i64) -> Result<Option<projects::Project>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_project")?;
        projects::get_project(&conn, project_id).map_err(|e| e.to_string())
    }

    fn list_task_steps(&self, task_id: i64) -> Result<Vec<tasks::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::list_task_steps")?;
        tasks::list_task_steps(&conn, task_id).map_err(|e| e.to_string())
    }

    fn update_task_pr_url(&self, task_id: i64, pr_url: &str) -> Result<(), String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::update_task_pr_url")?;
        tasks::update_task_pr_url(&conn, task_id, pr_url).map(|_| ())
    }

    fn get_task_blackboard(&self, task_id: i64) -> Result<Option<String>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_task_blackboard")?;
        tasks::get_task_blackboard(&conn, task_id).map_err(|e| e.to_string())
    }

    fn upsert_task_blackboard(&self, task_id: i64, blackboard_json: &str) -> Result<(), String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::upsert_task_blackboard")?;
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
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::upsert_task_step_with_config")?;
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
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_review_step")?;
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
        conflict: klingkrunk_core::domains::workflows::PrConflictStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_conflict_step")?;
        tasks::try_insert_pr_conflict_step(&conn, task_id, conflict, title, subtitle, logs)
    }

    fn try_insert_pr_merged_step(
        &self,
        task_id: i64,
        merged: klingkrunk_core::domains::workflows::PrMergedStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_merged_step")?;
        tasks::try_insert_pr_merged_step(&conn, task_id, merged, title, subtitle, logs)
    }

    fn try_insert_pr_ready_for_review_step(
        &self,
        task_id: i64,
        ready: klingkrunk_core::domains::workflows::PrReadyForReviewStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_ready_for_review_step")?;
        tasks::try_insert_pr_ready_for_review_step(&conn, task_id, ready, title, subtitle, logs)
    }

    fn try_insert_pr_action_failure_step(
        &self,
        task_id: i64,
        action_failure: klingkrunk_core::domains::workflows::PrActionFailureStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::try_insert_pr_action_failure_step")?;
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
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::append_task_step_logs_batch")?;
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
    ) -> Result<Vec<tasks::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let mut conn = state.lock("TauriWorkflowRepo::start_workflow_steps_tx")?;
        start_workflow_steps_tx(&mut conn, task_id, prepared)
    }

    fn retry_workflow_steps_tx(
        &self,
        task_id: i64,
        prepared: &[PreparedWorkflowStep],
        step_keys: &[String],
    ) -> Result<Vec<tasks::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let mut conn = state.lock("TauriWorkflowRepo::retry_workflow_steps_tx")?;
        retry_workflow_steps_tx(&mut conn, task_id, prepared, step_keys)
    }

    fn get_earliest_task_base_commit(&self, task_id: i64) -> Result<Option<String>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::get_earliest_task_base_commit")?;
        telemetry::get_earliest_task_base_commit(&conn, task_id).map_err(|e| e.to_string())
    }

    fn set_step_base_commit(
        &self,
        task_id: i64,
        step_key: &str,
        base_commit: Option<&str>,
    ) -> Result<(), String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::set_step_base_commit")?;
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
    ) -> Result<Option<telemetry::StepTelemetry>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriWorkflowRepo::record_claude_oneshot_telemetry")?;
        sqlite_record_claude_oneshot_telemetry(&conn, task_id, step_key, session_id, cost_usd)
    }
}

/// Spawns PTY sessions for agent workflow steps via Tauri-managed `TerminalState`.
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

/// Nudges the PR poller when a workflow step creates or updates a pull request.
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

/// Bridges workflow MCP/API operations (GitHub, Slack, Jira) to Tauri-managed state.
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
    ) -> Result<pr_poller::CreatePrOutcome, String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        let sink = TauriGithubEventSink::new(self.app.clone());
        tauri::async_runtime::block_on(pr_poller::find_or_create_pull_request_with_sink(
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
    ) -> Result<pr_poller::GithubPullRequestMetadata, String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        let sink = TauriGithubEventSink::new(self.app.clone());
        tauri::async_runtime::block_on(pr_poller::fetch_pull_request_metadata_with_sink(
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
        tauri::async_runtime::block_on(pr_poller::update_pull_request_body_with_sink(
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
    ) -> Result<issues::IssueUpdateOutcome, String> {
        let state = self.app.state::<DbState>();
        let http_state = self.app.state::<HttpClientState>();
        match issues::IssueProvider::from_issue_source(issue_source)? {
            issues::IssueProvider::Jira => tauri::async_runtime::block_on(
                atlassian_mcp::update_atlassian_issue_with_endpoints(
                    &http_state.api,
                    &state.0,
                    issue_key,
                    target_status,
                    assign_to_me,
                    &atlassian_mcp::AtlassianEndpoints::default(),
                ),
            ),
            issues::IssueProvider::GitHub => {
                let sink = TauriGithubEventSink::new(self.app.clone());
                tauri::async_runtime::block_on(
                    github_mcp::update_github_issue_with_endpoints_and_sink(
                        &http_state.api,
                        &state.0,
                        project_id,
                        issue_key,
                        issue_url,
                        target_status,
                        assign_to_me,
                        &github_mcp::GithubEndpoints::default(),
                        Some(&sink),
                    ),
                )
            }
        }
    }
}

/// Prepares Claude hook configurations, approval broker requests, and transcript collection.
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
        let hook_shim = agents::resolve_hook_shim_binary();
        let settings_path = app::paths::home_dir(&self.app).ok().and_then(|home| {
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

    fn approval_hook_env(&self) -> agents::ApprovalHookEnv {
        let sock_path = self
            .app
            .try_state::<ApprovalBrokerState>()
            .map(|s| s.broker.socket_path().to_path_buf())
            .or_else(|| Some(agents::default_socket_path()));
        let hook_shim_path = agents::resolve_hook_shim_binary();
        agents::ApprovalHookEnv {
            sock_path,
            hook_shim_path,
        }
    }

    fn request_approval(
        &self,
        request: agents::ApprovalRequest,
    ) -> Result<agents::ApprovalVerdict, String> {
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
        let Ok(home) = app::paths::home_dir(&self.app) else {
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

/// Constructs a `WorkflowRunner` wired to Tauri's managed state and event sinks.
pub fn build_tauri_workflow_runner(app: AppHandle) -> WorkflowRunner {
    let log_flusher = app.try_state::<StepLogState>().map(|s| s.flusher());
    let review_queue = app
        .try_state::<ReviewQueueState>()
        .map(|s| s.queue())
        .unwrap_or_else(|| Arc::new(ReviewExecutionQueue::new()));
    let process_registry = app
        .try_state::<Arc<klingkrunk_core::process_registry::ProcessRegistry>>()
        .map(|s| Arc::clone(&s))
        .unwrap_or_else(|| Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()));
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
) -> Result<tasks::TaskStep, String> {
    build_tauri_workflow_runner(app).start_project_setup(task_id, worktree_path)
}

pub fn start_workflow_graph(
    app: AppHandle,
    task_id: i64,
    worktree_path: String,
    workflow: klingkrunk_core::domains::workflows::Workflow,
) -> Result<Vec<tasks::TaskStep>, String> {
    let workflow_name = klingkrunk_core::text::trim_non_empty(Some(workflow.name.as_str()));
    build_tauri_workflow_runner(app).start_workflow_graph_with_name(
        task_id,
        worktree_path,
        workflow.to_graph_input(),
        workflow_name,
    )
}

#[allow(dead_code)]
pub fn start_workflow_steps(
    app: AppHandle,
    task_id: i64,
    worktree_path: String,
    steps: Vec<WorkflowExecutionStep>,
) -> Result<Vec<tasks::TaskStep>, String> {
    build_tauri_workflow_runner(app).start_workflow_steps(task_id, worktree_path, steps)
}

pub fn retry_workflow_steps(
    app: AppHandle,
    task_id: i64,
    worktree_path: String,
    from_step_key: Option<String>,
) -> Result<Vec<tasks::TaskStep>, String> {
    build_tauri_workflow_runner(app).retry_workflow_steps(task_id, worktree_path, from_step_key)
}

#[tauri::command]
pub fn retry_slack_notification_step(
    app: AppHandle,
    task_id: i64,
    step_key: String,
) -> Result<tasks::TaskStep, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_slack_notification_step");
    build_tauri_workflow_runner(app).retry_slack_notification(task_id, step_key)
}

#[tauri::command]
pub fn retry_issue_update_step(
    app: AppHandle,
    task_id: i64,
    step_key: String,
) -> Result<tasks::TaskStep, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_issue_update_step");
    build_tauri_workflow_runner(app).retry_issue_update(task_id, step_key)
}
