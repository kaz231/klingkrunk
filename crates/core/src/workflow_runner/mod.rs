mod antigravity;
mod blackboard;
mod claude;
mod codex;
mod engine;
mod exit_envelope;
mod git_step;
mod github_step;
mod graph;
mod issue_update_step;
mod pr_step;
mod prompts;
mod shell;
mod slack_step;

use crate::domains::{agents, issues, projects, pull_requests as github_mcp, tasks, telemetry};
use serde::Serialize;
use std::path::PathBuf;
use std::sync::mpsc;

pub const STEP_WORKTREE_CREATED: &str = "worktree_created";
pub const STEP_PROJECT_SETUP: &str = "project_setup";
pub const STEP_WORKFLOW_GRAPH: &str = "workflow_graph";
pub const STEP_TYPE_WORKFLOW_GRAPH: &str = "workflow_graph";
pub const STEP_TYPE_LOOP_GROUP: &str = "loop_group";
pub const STEP_LOOP_GROUP_PREFIX: &str = "loop_group_";
pub const STEP_WORKFLOW_PREFIX: &str = "workflow_step_";
pub const STEP_REVIEW_PREFIX: &str = "review_";
pub const STEP_FAILURE_PREFIX: &str = "failure_";
pub const STEP_CONFLICT_PREFIX: &str = "conflict_";
pub const STEP_MERGED_PREFIX: &str = "merged_";
pub const STEP_READY_FOR_REVIEW_PREFIX: &str = "ready_for_review_";
pub const STEP_ACTION_FAILURE_PREFIX: &str = "action_failure_";

pub fn review_step_prefix(github_review_id: i64) -> String {
    format!("{STEP_REVIEW_PREFIX}{github_review_id}_step_")
}

pub fn review_step_key(github_review_id: i64, step_index: usize) -> String {
    format!("{STEP_REVIEW_PREFIX}{github_review_id}_step_{step_index}")
}

pub fn failure_entry_step_key(parent_step_key: &str) -> String {
    format!("{STEP_FAILURE_PREFIX}{parent_step_key}_step_0")
}

pub fn failure_sub_step_key(parent_step_key: &str, step_index: usize) -> String {
    format!("{STEP_FAILURE_PREFIX}{parent_step_key}_step_{step_index}")
}

pub fn conflict_step_key(conflict_run_id: i64, step_index: usize) -> String {
    format!("{STEP_CONFLICT_PREFIX}{conflict_run_id}_step_{step_index}")
}

pub fn merged_step_key(merged_run_id: i64, step_index: usize) -> String {
    format!("{STEP_MERGED_PREFIX}{merged_run_id}_step_{step_index}")
}

pub fn ready_for_review_step_key(ready_for_review_run_id: i64, step_index: usize) -> String {
    format!("{STEP_READY_FOR_REVIEW_PREFIX}{ready_for_review_run_id}_step_{step_index}")
}

pub fn action_failure_step_key(action_failure_run_id: i64, step_index: usize) -> String {
    format!("{STEP_ACTION_FAILURE_PREFIX}{action_failure_run_id}_step_{step_index}")
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TaskStepLogEvent {
    pub task_id: i64,
    pub step_key: String,
    pub chunk: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct TaskStepUpdatedEvent {
    pub task_id: i64,
    pub step: tasks::TaskStep,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct TaskAgentTerminalEvent {
    pub task_id: i64,
    pub step_key: String,
    pub terminal_id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TaskPrUpdatedEvent {
    pub task_id: i64,
    pub pr_url: String,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowGraphNodeEvent {
    pub task_id: i64,
    pub source_key: String,
    pub is_loop_group: bool,
    pub event: crate::domains::workflows::WorkflowNodeEvent,
}

pub trait WorkflowEventSink: Send + Sync {
    fn emit_step_updated(&self, event: TaskStepUpdatedEvent);
    fn emit_step_log(&self, event: TaskStepLogEvent);
    fn emit_telemetry_updated(&self, telemetry: telemetry::StepTelemetry);
    fn emit_task_pr_updated(&self, event: TaskPrUpdatedEvent);
    fn emit_agent_terminal(&self, event: TaskAgentTerminalEvent);
    fn on_graph_node_event(&self, _event: WorkflowGraphNodeEvent) {}
    fn on_workflow_sequence_finished(&self, _task_id: i64, _succeeded: bool) {}
}

pub trait WorkflowRepo: Send + Sync {
    fn get_task(&self, task_id: i64) -> Result<Option<tasks::Task>, String>;
    fn get_orchestrator_pr_base_branch(&self, _task_id: i64) -> Result<Option<String>, String> {
        Ok(None)
    }
    fn list_task_steps(&self, task_id: i64) -> Result<Vec<tasks::TaskStep>, String>;
    fn update_task_pr_url(&self, task_id: i64, pr_url: &str) -> Result<(), String>;
    fn get_task_blackboard(&self, task_id: i64) -> Result<Option<String>, String>;
    fn upsert_task_blackboard(&self, task_id: i64, blackboard_json: &str) -> Result<(), String>;

    #[allow(clippy::too_many_arguments)]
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
    ) -> Result<tasks::TaskStep, String>;

    #[allow(clippy::too_many_arguments)]
    fn try_insert_pr_review_step(
        &self,
        task_id: i64,
        step_key: &str,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
        config_json: &str,
        submitted_at: Option<&str>,
    ) -> Result<Option<tasks::TaskStep>, String>;

    fn try_insert_pr_conflict_step(
        &self,
        task_id: i64,
        conflict: crate::domains::workflows::PrConflictStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String>;

    fn try_insert_pr_merged_step(
        &self,
        task_id: i64,
        merged: crate::domains::workflows::PrMergedStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String>;

    fn try_insert_pr_ready_for_review_step(
        &self,
        task_id: i64,
        ready: crate::domains::workflows::PrReadyForReviewStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String>;

    fn try_insert_pr_action_failure_step(
        &self,
        task_id: i64,
        action_failure: crate::domains::workflows::PrActionFailureStepConfig,
        title: &str,
        subtitle: Option<&str>,
        logs: &str,
    ) -> Result<Option<(i64, tasks::TaskStep)>, String>;

    fn append_task_step_logs_batch(&self, entries: &[(i64, String, String)]) -> Result<(), String>;

    fn finish_task_step_with_pending_log(
        &self,
        task_id: i64,
        step_key: &str,
        pending_chunk: Option<&str>,
        status: &str,
        subtitle: Option<&str>,
    ) -> Result<tasks::TaskStep, String>;

    fn start_workflow_steps_tx(
        &self,
        task_id: i64,
        prepared: &[PreparedWorkflowStep],
    ) -> Result<Vec<tasks::TaskStep>, String>;

    fn retry_workflow_steps_tx(
        &self,
        task_id: i64,
        prepared: &[PreparedWorkflowStep],
        step_keys: &[String],
    ) -> Result<Vec<tasks::TaskStep>, String>;

    fn get_project(&self, project_id: i64) -> Result<Option<projects::Project>, String>;

    fn get_earliest_task_base_commit(&self, task_id: i64) -> Result<Option<String>, String>;

    fn set_step_base_commit(
        &self,
        task_id: i64,
        step_key: &str,
        base_commit: Option<&str>,
    ) -> Result<(), String>;

    fn record_step_telemetry_and_diff(
        &self,
        task_id: i64,
        step_key: &str,
        transcripts: &[telemetry::CollectedWorktreeTranscript],
        diff_snapshot: &str,
    ) -> Result<Option<telemetry::StepTelemetry>, String>;

    fn record_claude_oneshot_telemetry(
        &self,
        task_id: i64,
        step_key: &str,
        session_id: Option<&str>,
        cost_usd: Option<f64>,
    ) -> Result<Option<telemetry::StepTelemetry>, String>;
}

pub trait TerminalSpawner: Send + Sync {
    #[allow(clippy::too_many_arguments)]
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
    ) -> Result<(), String>;
}

pub trait LlmCompleter: Send + Sync {
    fn generate_commit_summary(
        &self,
        model_id: Option<&str>,
        system_prompt: &str,
        user_prompt: &str,
    ) -> Result<String, String>;

    fn generate_raw_completion(
        &self,
        model_id: Option<&str>,
        task_type: &str,
        system_prompt: &str,
        user_prompt: &str,
    ) -> Result<String, String>;

    fn generate_json_completion(
        &self,
        model_id: Option<&str>,
        task_type: &str,
        system_prompt: &str,
        user_prompt: &str,
        _json_schema: &serde_json::Value,
    ) -> Result<String, String> {
        self.generate_raw_completion(model_id, task_type, system_prompt, user_prompt)
    }
}

pub trait PrRefreshTrigger: Send + Sync {
    fn trigger_refresh(&self);
}

pub trait WorkflowMcpBridge: Send + Sync {
    fn call_github_tool(
        &self,
        project_id: i64,
        tool_name: &str,
        arguments: serde_json::Value,
    ) -> Result<serde_json::Value, String>;

    #[allow(clippy::too_many_arguments)]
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
    ) -> Result<github_mcp::CreatePrOutcome, String>;

    fn get_pull_request_metadata(
        &self,
        project_id: i64,
        owner: &str,
        repo: &str,
        pull_number: u64,
    ) -> Result<github_mcp::GithubPullRequestMetadata, String>;

    fn update_pull_request_body(
        &self,
        project_id: i64,
        owner: &str,
        repo: &str,
        pull_number: u64,
        body: &str,
    ) -> Result<String, String>;

    fn send_slack_message(
        &self,
        project_id: i64,
        channel_id: &str,
        message: &str,
    ) -> Result<(String, String), String>;

    fn update_issue(
        &self,
        project_id: i64,
        issue_source: &str,
        issue_key: &str,
        issue_url: Option<&str>,
        target_status: &str,
        assign_to_me: bool,
    ) -> Result<issues::IssueUpdateOutcome, String>;
}

pub trait ClaudeHooksPreparer: Send + Sync {
    fn prepare_claude_hooks(&self, task_id: i64, step_key: &str) -> (u16, Option<PathBuf>);
    fn approval_hook_env(&self) -> agents::ApprovalHookEnv {
        agents::ApprovalHookEnv::default()
    }
    fn request_approval(
        &self,
        _request: agents::ApprovalRequest,
    ) -> Result<agents::ApprovalVerdict, String> {
        Err("Approval broker is not configured for this workflow runner".to_string())
    }
    fn collect_worktree_transcripts(
        &self,
        task_id: i64,
        step_key: &str,
        worktree_path: &str,
        since: std::time::SystemTime,
    ) -> Vec<telemetry::CollectedWorktreeTranscript>;
    fn resolve_agent_binary(&self, _agent: &str) -> Option<PathBuf> {
        None
    }
}

#[allow(unused_imports)]
pub use crate::domains::agents::{
    CodingAgentModel, DetectedCodingAgent, detect_coding_agents, list_antigravity_models,
    resolve_antigravity_binary, resolve_claude_binary, resolve_codex_binary,
};
#[allow(unused_imports)]
pub use crate::domains::projects::{PackageManager, detect_package_manager};
#[allow(unused_imports)]
pub use crate::domains::pull_requests::CreatePrOutcome;
#[allow(unused_imports)]
pub use crate::exit_envelope::{AgentExitEnvelope, YesNo, parse_exit_envelope};
#[allow(unused_imports)]
pub use antigravity::run_antigravity_step_with_binary;
#[allow(unused_imports)]
pub use blackboard::{
    Blackboard, BlackboardError, BlackboardStepRecord, CODE_REVIEW_EVENT_KEY_PREFIX,
    CodeReviewEventRecord, DEFAULT_STEP_KEY_PREFIX, FAILURE_EVENT_KEY_PREFIX, FailureEventRecord,
    PR_ACTION_FAILURE_EVENT_KEY_PREFIX, PR_CONFLICT_EVENT_KEY_PREFIX, PR_MERGED_EVENT_KEY_PREFIX,
    PR_READY_FOR_REVIEW_EVENT_KEY_PREFIX, PrActionFailureEventRecord, PrConflictEventRecord,
    PrMergedEventRecord, PrReadyForReviewEventRecord, STEPS_NAMESPACE_PREFIX, StepBlackboardPath,
    StepRecord, TaskBlackboard, TaskContext, TaskStepBlackboardContext, WorkflowContext,
    build_task_blackboard_from_json, map_task_steps_to_blackboard, sanitize_step_name,
};
#[allow(unused_imports)]
pub use claude::run_ai_agent_step_with_binary;
#[allow(unused_imports)]
pub use codex::run_codex_step_with_binary;
#[allow(unused_imports)]
pub use engine::{
    LOG_BATCH_MAX_AGE, LOG_BATCH_MAX_BYTES, LegacyActionFailureSubWorkflowConfig,
    LegacyExecutionStepInput, LegacyTaskPrStepConfig, PreparedWorkflowStep, PushOutcome,
    ReviewExecutionQueue, SqliteWorkflowRepo, StepLogBuffer, StepLogFlusher, WorkflowExecutionStep,
    WorkflowRunner, build_action_failure_sub_workflow_execution_steps,
    build_conflict_sub_workflow_execution_steps, build_failure_sub_workflow_execution_steps,
    build_merged_sub_workflow_execution_steps, build_review_sub_workflow_execution_steps,
    find_task_pr_step_action_failure_sub_workflow, find_task_pr_step_conflict_sub_workflow,
    find_task_pr_step_merged_sub_workflow, find_task_pr_step_sub_workflow, prepare_workflow_steps,
    reconstruct_retry_workflow_steps,
};
#[allow(unused_imports)]
pub(crate) use engine::{PreparedSlackNotification, StepLogFlushFn};
#[allow(unused_imports)]
pub use engine::{
    retry_workflow_steps_tx, sqlite_finish_task_step_with_pending_log,
    sqlite_record_claude_oneshot_telemetry, sqlite_record_step_telemetry_and_diff,
    start_workflow_steps_tx,
};
#[allow(unused_imports)]
pub use exit_envelope::append_exit_envelope_instruction;
#[allow(unused_imports)]
pub use graph::{
    PersistedWorkflowGraph, PrEventGraphTarget, WorkflowGraphRunSummary, extract_workflow_name,
    find_task_pr_event_handler,
};
#[allow(unused_imports)]
pub use prompts::{
    BlackboardScope, format_pr_action_failure_context, format_pr_conflict_context,
    format_pr_conflict_status, format_pr_merged_context, format_pr_ready_for_review_context,
    render_agent_prompt, render_blackboard_placeholders, render_pr_action_failure_placeholders,
    render_pr_conflict_placeholders, render_pr_merged_placeholders,
    render_pr_ready_for_review_placeholders, render_script_output_placeholders,
};

#[cfg(test)]
pub(crate) mod test_fixtures {
    use super::{
        ClaudeHooksPreparer, LlmCompleter, PrRefreshTrigger, SqliteWorkflowRepo, StepLogFlusher,
        TaskAgentTerminalEvent, TaskPrUpdatedEvent, TaskStepLogEvent, TaskStepUpdatedEvent,
        TerminalSpawner, WorkflowEventSink, WorkflowMcpBridge, WorkflowRepo, WorkflowRunner,
    };
    use crate::domains::issues;
    use crate::domains::projects::add_project;
    use crate::domains::pull_requests as github_mcp;
    use crate::domains::tasks::{self, NewTask, create_task};
    use crate::domains::telemetry;
    use crate::domains::workflows as workflow_spec;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{Arc, Mutex, mpsc};

    pub(crate) struct FakeEventSink {
        pub(crate) step_updated: Mutex<Vec<TaskStepUpdatedEvent>>,
        pub(crate) step_logs: Mutex<Vec<TaskStepLogEvent>>,
        pub(crate) telemetry_updated: Mutex<Vec<telemetry::StepTelemetry>>,
        pub(crate) pr_updated: Mutex<Vec<TaskPrUpdatedEvent>>,
        pub(crate) agent_terminals: Mutex<Vec<TaskAgentTerminalEvent>>,
    }

    impl FakeEventSink {
        pub(crate) fn new() -> Self {
            Self {
                step_updated: Mutex::new(Vec::new()),
                step_logs: Mutex::new(Vec::new()),
                telemetry_updated: Mutex::new(Vec::new()),
                pr_updated: Mutex::new(Vec::new()),
                agent_terminals: Mutex::new(Vec::new()),
            }
        }
    }

    impl WorkflowEventSink for FakeEventSink {
        fn emit_step_updated(&self, event: TaskStepUpdatedEvent) {
            self.step_updated.lock().unwrap().push(event);
        }

        fn emit_step_log(&self, event: TaskStepLogEvent) {
            self.step_logs.lock().unwrap().push(event);
        }

        fn emit_telemetry_updated(&self, telemetry: telemetry::StepTelemetry) {
            self.telemetry_updated.lock().unwrap().push(telemetry);
        }

        fn emit_task_pr_updated(&self, event: TaskPrUpdatedEvent) {
            self.pr_updated.lock().unwrap().push(event);
        }

        fn emit_agent_terminal(&self, event: TaskAgentTerminalEvent) {
            self.agent_terminals.lock().unwrap().push(event);
        }
    }

    pub(crate) struct SpawnedPtyCall {
        pub(crate) id: String,
        pub(crate) cwd: Option<String>,
        pub(crate) program: String,
        pub(crate) args: Vec<String>,
    }

    pub(crate) struct FakeTerminalSpawner {
        pub(crate) calls: Mutex<Vec<SpawnedPtyCall>>,
        pub(crate) spawn_result: Mutex<Result<(), String>>,
        pub(crate) exit_status: bool,
    }

    impl FakeTerminalSpawner {
        pub(crate) fn succeeding(exit_status: bool) -> Self {
            Self {
                calls: Mutex::new(Vec::new()),
                spawn_result: Mutex::new(Ok(())),
                exit_status,
            }
        }
    }

    impl TerminalSpawner for FakeTerminalSpawner {
        fn spawn_pty(
            &self,
            id: String,
            cwd: Option<String>,
            program: &str,
            args: &[String],
            _extra_env: &[(&str, String)],
            _cols: u16,
            _rows: u16,
            exit_tx: Option<mpsc::Sender<bool>>,
        ) -> Result<(), String> {
            self.calls.lock().unwrap().push(SpawnedPtyCall {
                id,
                cwd,
                program: program.to_string(),
                args: args.to_vec(),
            });
            let res = self.spawn_result.lock().unwrap().clone();
            if res.is_ok()
                && let Some(tx) = exit_tx
            {
                let _ = tx.send(self.exit_status);
            }
            res
        }
    }

    pub(crate) struct FakeLlmCompleter {
        pub(crate) commit_result: Mutex<Result<String, String>>,
        pub(crate) raw_result: Mutex<Result<String, String>>,
        pub(crate) raw_queue: Mutex<std::collections::VecDeque<Result<String, String>>>,
        pub(crate) recorded_raw_requests: Mutex<Vec<(String, String, Option<serde_json::Value>)>>,
        pub(crate) commit_calls: AtomicUsize,
        pub(crate) raw_calls: AtomicUsize,
    }

    impl FakeLlmCompleter {
        pub(crate) fn new(
            commit_result: Result<String, String>,
            raw_result: Result<String, String>,
        ) -> Self {
            Self {
                commit_result: Mutex::new(commit_result),
                raw_result: Mutex::new(raw_result),
                raw_queue: Mutex::new(std::collections::VecDeque::new()),
                recorded_raw_requests: Mutex::new(Vec::new()),
                commit_calls: AtomicUsize::new(0),
                raw_calls: AtomicUsize::new(0),
            }
        }

        fn next_raw_response(&self) -> Result<String, String> {
            let mut queue = self.raw_queue.lock().unwrap();
            if let Some(next) = queue.pop_front() {
                next
            } else {
                self.raw_result.lock().unwrap().clone()
            }
        }
    }

    impl LlmCompleter for FakeLlmCompleter {
        fn generate_commit_summary(
            &self,
            _model_id: Option<&str>,
            _system_prompt: &str,
            _user_prompt: &str,
        ) -> Result<String, String> {
            self.commit_calls.fetch_add(1, Ordering::SeqCst);
            self.commit_result.lock().unwrap().clone()
        }

        fn generate_raw_completion(
            &self,
            _model_id: Option<&str>,
            _task_type: &str,
            system_prompt: &str,
            user_prompt: &str,
        ) -> Result<String, String> {
            self.raw_calls.fetch_add(1, Ordering::SeqCst);
            self.recorded_raw_requests.lock().unwrap().push((
                system_prompt.to_string(),
                user_prompt.to_string(),
                None,
            ));
            self.next_raw_response()
        }

        fn generate_json_completion(
            &self,
            _model_id: Option<&str>,
            _task_type: &str,
            system_prompt: &str,
            user_prompt: &str,
            json_schema: &serde_json::Value,
        ) -> Result<String, String> {
            self.raw_calls.fetch_add(1, Ordering::SeqCst);
            self.recorded_raw_requests.lock().unwrap().push((
                system_prompt.to_string(),
                user_prompt.to_string(),
                Some(json_schema.clone()),
            ));
            self.next_raw_response()
        }
    }

    pub(crate) struct FakePrRefreshTrigger {
        pub(crate) count: AtomicUsize,
    }

    impl FakePrRefreshTrigger {
        pub(crate) fn new() -> Self {
            Self {
                count: AtomicUsize::new(0),
            }
        }
    }

    impl PrRefreshTrigger for FakePrRefreshTrigger {
        fn trigger_refresh(&self) {
            self.count.fetch_add(1, Ordering::SeqCst);
        }
    }

    #[allow(dead_code)]
    pub(crate) struct RecordedIssueUpdateCall {
        pub(crate) project_id: i64,
        pub(crate) issue_source: String,
        pub(crate) issue_key: String,
        pub(crate) issue_url: Option<String>,
        pub(crate) target_status: String,
        pub(crate) assign_to_me: bool,
    }

    pub(crate) type RecordedUpdatePrBodyCall = (i64, String, String, u64, String);

    pub(crate) struct FakeMcpBridge {
        pub(crate) github_tool_result: Mutex<Result<serde_json::Value, String>>,
        pub(crate) pr_result: Mutex<Result<github_mcp::CreatePrOutcome, String>>,
        pub(crate) pr_metadata_result: Mutex<Result<github_mcp::GithubPullRequestMetadata, String>>,
        pub(crate) update_pr_body_result: Mutex<Result<String, String>>,
        pub(crate) slack_result: Mutex<Result<(String, String), String>>,
        pub(crate) issue_update_result: Mutex<Result<issues::IssueUpdateOutcome, String>>,
        pub(crate) github_calls: Mutex<Vec<(i64, String, serde_json::Value)>>,
        pub(crate) create_pr_calls: Mutex<Vec<(String, String)>>,
        pub(crate) create_pr_branch_calls: Mutex<Vec<(String, String)>>,
        pub(crate) update_pr_body_calls: Mutex<Vec<RecordedUpdatePrBodyCall>>,
        pub(crate) slack_calls: Mutex<Vec<(i64, String, String)>>,
        pub(crate) issue_update_calls: Mutex<Vec<RecordedIssueUpdateCall>>,
    }

    impl FakeMcpBridge {
        pub(crate) fn new() -> Self {
            Self {
                github_tool_result: Mutex::new(Ok(serde_json::json!({"ok": true}))),
                pr_result: Mutex::new(Ok(github_mcp::CreatePrOutcome {
                    url: "https://github.com/acme/web/pull/100".to_string(),
                    created: true,
                    diff: None,
                })),
                pr_metadata_result: Mutex::new(Ok(github_mcp::GithubPullRequestMetadata {
                    html_url: "https://github.com/acme/web/pull/100".to_string(),
                    title: "feat: initial PR".to_string(),
                    body: "## Summary\nInitial description".to_string(),
                    base_ref: "main".to_string(),
                    head_ref: "feat/pr-step".to_string(),
                    state: "open".to_string(),
                })),
                update_pr_body_result: Mutex::new(Ok(
                    "https://github.com/acme/web/pull/100".to_string()
                )),
                slack_result: Mutex::new(Ok(("Acme".to_string(), "ok".to_string()))),
                issue_update_result: Mutex::new(Ok(issues::IssueUpdateOutcome {
                    provider: "jira".to_string(),
                    issue_key: "#101".to_string(),
                    status: "In Progress".to_string(),
                    assigned_user: None,
                    details: "Updated issue #101 to 'In Progress'".to_string(),
                })),
                github_calls: Mutex::new(Vec::new()),
                create_pr_calls: Mutex::new(Vec::new()),
                create_pr_branch_calls: Mutex::new(Vec::new()),
                update_pr_body_calls: Mutex::new(Vec::new()),
                slack_calls: Mutex::new(Vec::new()),
                issue_update_calls: Mutex::new(Vec::new()),
            }
        }
    }

    impl WorkflowMcpBridge for FakeMcpBridge {
        fn call_github_tool(
            &self,
            project_id: i64,
            tool_name: &str,
            arguments: serde_json::Value,
        ) -> Result<serde_json::Value, String> {
            self.github_calls
                .lock()
                .unwrap()
                .push((project_id, tool_name.to_string(), arguments));
            self.github_tool_result.lock().unwrap().clone()
        }

        fn find_or_create_pull_request(
            &self,
            _project_id: i64,
            _owner: &str,
            _repo: &str,
            head: &str,
            base: &str,
            title: &str,
            body: &str,
            _draft: bool,
        ) -> Result<github_mcp::CreatePrOutcome, String> {
            self.create_pr_calls
                .lock()
                .unwrap()
                .push((title.to_string(), body.to_string()));
            self.create_pr_branch_calls
                .lock()
                .unwrap()
                .push((head.to_string(), base.to_string()));
            self.pr_result.lock().unwrap().clone()
        }

        fn get_pull_request_metadata(
            &self,
            _project_id: i64,
            _owner: &str,
            _repo: &str,
            _pull_number: u64,
        ) -> Result<github_mcp::GithubPullRequestMetadata, String> {
            self.pr_metadata_result.lock().unwrap().clone()
        }

        fn update_pull_request_body(
            &self,
            project_id: i64,
            owner: &str,
            repo: &str,
            pull_number: u64,
            body: &str,
        ) -> Result<String, String> {
            self.update_pr_body_calls.lock().unwrap().push((
                project_id,
                owner.to_string(),
                repo.to_string(),
                pull_number,
                body.to_string(),
            ));
            self.update_pr_body_result.lock().unwrap().clone()
        }

        fn send_slack_message(
            &self,
            project_id: i64,
            channel_id: &str,
            message: &str,
        ) -> Result<(String, String), String> {
            self.slack_calls.lock().unwrap().push((
                project_id,
                channel_id.to_string(),
                message.to_string(),
            ));
            self.slack_result.lock().unwrap().clone()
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
            self.issue_update_calls
                .lock()
                .unwrap()
                .push(RecordedIssueUpdateCall {
                    project_id,
                    issue_source: issue_source.to_string(),
                    issue_key: issue_key.to_string(),
                    issue_url: issue_url.map(ToString::to_string),
                    target_status: target_status.to_string(),
                    assign_to_me,
                });
            self.issue_update_result.lock().unwrap().clone()
        }
    }

    pub(crate) struct FakeClaudeHooksPreparer {
        pub(crate) port: u16,
        pub(crate) settings_path: Option<PathBuf>,
    }

    impl ClaudeHooksPreparer for FakeClaudeHooksPreparer {
        fn prepare_claude_hooks(&self, _task_id: i64, _step_key: &str) -> (u16, Option<PathBuf>) {
            (self.port, self.settings_path.clone())
        }

        fn collect_worktree_transcripts(
            &self,
            _task_id: i64,
            _step_key: &str,
            _worktree_path: &str,
            _since: std::time::SystemTime,
        ) -> Vec<telemetry::CollectedWorktreeTranscript> {
            Vec::new()
        }
    }

    pub(crate) struct TestRunnerHarness {
        pub(crate) conn: Arc<Mutex<rusqlite::Connection>>,
        pub(crate) events: Arc<FakeEventSink>,
        pub(crate) terminal: Arc<FakeTerminalSpawner>,
        pub(crate) llm: Arc<FakeLlmCompleter>,
        pub(crate) pr_refresh: Arc<FakePrRefreshTrigger>,
        pub(crate) mcp: Arc<FakeMcpBridge>,
        pub(crate) runner: WorkflowRunner,
    }

    pub(crate) fn build_test_runner_harness() -> TestRunnerHarness {
        let conn_raw = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn_raw).unwrap();
        let conn = Arc::new(Mutex::new(conn_raw));
        let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
        let events = Arc::new(FakeEventSink::new());
        let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
        let terminal = Arc::new(FakeTerminalSpawner::succeeding(true));
        let llm = Arc::new(FakeLlmCompleter::new(
            Ok("feat: test summary".to_string()),
            Ok(r#"{"title":"feat: PR title","summary":"PR summary"}"#.to_string()),
        ));
        let pr_refresh = Arc::new(FakePrRefreshTrigger::new());
        let mcp = Arc::new(FakeMcpBridge::new());
        let hooks = Arc::new(FakeClaudeHooksPreparer {
            port: 43123,
            settings_path: None,
        });

        let runner = WorkflowRunner {
            repo,
            events: Arc::clone(&events) as Arc<dyn WorkflowEventSink>,
            log_flusher: Some(flusher),
            terminal: Arc::clone(&terminal) as Arc<dyn TerminalSpawner>,
            llm: Arc::clone(&llm) as Arc<dyn LlmCompleter>,
            pr_refresh: Arc::clone(&pr_refresh) as Arc<dyn PrRefreshTrigger>,
            mcp: Arc::clone(&mcp) as Arc<dyn WorkflowMcpBridge>,
            hooks,
            review_queue: Arc::new(super::ReviewExecutionQueue::new()),
            process_registry: Arc::new(crate::process_registry::ProcessRegistry::new()),
            sleep_inhibitor: None,
        };

        TestRunnerHarness {
            conn,
            events,
            terminal,
            llm,
            pr_refresh,
            mcp,
            runner,
        }
    }

    pub(crate) fn make_test_task() -> tasks::Task {
        tasks::Task {
            id: 42,
            project_id: 7,
            project_name: "klingkrunk".to_string(),
            project_path: "/tmp/projects/klingkrunk".to_string(),
            issue_provider: "jira".to_string(),
            issue_repo: None,
            issue_key: "SF-42".to_string(),
            issue_summary: "Fix login timeout".to_string(),
            issue_status: Some("In Progress".to_string()),
            issue_priority: Some("High".to_string()),
            issue_type: Some("Bug".to_string()),
            issue_assignee: Some("Ada".to_string()),
            issue_description: "Detailed issue description".to_string(),
            issue_url: Some("https://acme.atlassian.net/browse/SF-42".to_string()),
            worktree_name: "feat/SF-42-fix-login".to_string(),
            worktree_path: "/tmp/worktrees/SF-42".to_string(),
            base_branch: None,
            additional_context: None,
            pr_url: Some("https://github.com/acme/web/pull/99".to_string()),
            archived_at: None,
            updated_at: "2026-01-01T00:00:00Z".to_string(),
            created_at: "2026-01-01T00:00:00Z".to_string(),
            has_in_progress_step: false,
            latest_execution_at: None,
        }
    }

    pub(crate) fn make_base_gh_cfg(tool: &str) -> workflow_spec::GithubMcpStepConfig {
        workflow_spec::GithubMcpStepConfig {
            tool: tool.to_string(),
            owner: None,
            repo: None,
            title: None,
            body: None,
            head: None,
            base: None,
            draft: None,
            pull_number: None,
            issue_number: None,
            event: None,
            workflow_id: None,
            ref_name: None,
            run_id: None,
            job_id: None,
            extra_args_json: None,
        }
    }

    pub(crate) fn seed_setup_test_task(conn: &rusqlite::Connection) -> tasks::Task {
        let dir = crate::test_support::tempdir().unwrap();
        seed_setup_test_task_with_path(conn, dir.path().to_str().unwrap())
    }

    pub(crate) fn seed_setup_test_task_with_path(
        conn: &rusqlite::Connection,
        path: &str,
    ) -> tasks::Task {
        let proj = add_project(conn, path).unwrap();
        create_task(
            conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#101",
                issue_summary: "Setup tx test",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "wt-101",
                worktree_path: path,
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
    }

    pub(crate) fn make_task_step_fixture(
        id: i64,
        step_key: &str,
        step_type: &str,
        title: &str,
        status: &str,
        subtitle: Option<&str>,
        config_json: Option<String>,
    ) -> tasks::TaskStep {
        tasks::TaskStep {
            id,
            task_id: 1,
            step_key: step_key.to_string(),
            step_type: step_type.to_string(),
            title: title.to_string(),
            status: status.to_string(),
            subtitle: subtitle.map(str::to_string),
            logs: String::new(),
            config_json,
            exit_envelope: None,
            started_at: None,
            completed_at: None,
            created_at: "2026-01-01T00:00:00Z".to_string(),
        }
    }
}
