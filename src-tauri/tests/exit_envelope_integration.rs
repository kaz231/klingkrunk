#![cfg(unix)]

use klingkrunk_core::db;
use klingkrunk_core::domains::agents::{
    AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE, ApprovalBroker, ApprovalDecision, ApprovalEventPayload,
    ApprovalEventSink, ApprovalRequest, ApprovalVerdict,
};
use klingkrunk_core::domains::issues as issue_update;
use klingkrunk_core::domains::projects;
use klingkrunk_core::domains::pull_requests as github_mcp;
use klingkrunk_core::domains::tasks;
use klingkrunk_core::domains::telemetry;
use klingkrunk_core::domains::workflows as workflow_spec;
use klingkrunk_core::workflow_runner::{
    ClaudeHooksPreparer, CreatePrOutcome, LlmCompleter, PrRefreshTrigger, ReviewExecutionQueue,
    SqliteWorkflowRepo, TaskAgentTerminalEvent, TaskPrUpdatedEvent, TaskStepLogEvent,
    TaskStepUpdatedEvent, TerminalSpawner, WorkflowEventSink, WorkflowExecutionStep,
    WorkflowMcpBridge, WorkflowRunner, run_ai_agent_step_with_binary,
    run_antigravity_step_with_binary,
};
use rusqlite::Connection;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::time::{Duration, SystemTime};

#[derive(Default)]
struct RecordingApprovalSink {
    required: Mutex<Vec<ApprovalEventPayload>>,
    resolved: Mutex<Vec<ApprovalEventPayload>>,
}

impl ApprovalEventSink for RecordingApprovalSink {
    fn emit_approval_required(&self, payload: ApprovalEventPayload) {
        self.required.lock().unwrap().push(payload);
    }

    fn emit_approval_resolved(&self, payload: ApprovalEventPayload) {
        self.resolved.lock().unwrap().push(payload);
    }
}

#[derive(Default)]
struct NoopWorkflowSink;

impl WorkflowEventSink for NoopWorkflowSink {
    fn emit_step_updated(&self, _event: TaskStepUpdatedEvent) {}
    fn emit_step_log(&self, _event: TaskStepLogEvent) {}
    fn emit_telemetry_updated(&self, _telemetry: telemetry::StepTelemetry) {}
    fn emit_task_pr_updated(&self, _event: TaskPrUpdatedEvent) {}
    fn emit_agent_terminal(&self, _event: TaskAgentTerminalEvent) {}
}

struct NoopTerminal;
impl TerminalSpawner for NoopTerminal {
    fn spawn_pty(
        &self,
        _id: String,
        _cwd: Option<String>,
        _program: &str,
        _args: &[String],
        _extra_env: &[(&str, String)],
        _cols: u16,
        _rows: u16,
        _exit_tx: Option<mpsc::Sender<bool>>,
    ) -> Result<(), String> {
        Ok(())
    }
}

struct NoopLlm;
impl LlmCompleter for NoopLlm {
    fn generate_commit_summary(
        &self,
        _model_id: Option<&str>,
        _system_prompt: &str,
        _user_prompt: &str,
    ) -> Result<String, String> {
        Ok(String::new())
    }

    fn generate_raw_completion(
        &self,
        _model_id: Option<&str>,
        _task_type: &str,
        _system_prompt: &str,
        _user_prompt: &str,
    ) -> Result<String, String> {
        Ok(String::new())
    }
}

struct NoopPrRefresh;
impl PrRefreshTrigger for NoopPrRefresh {
    fn trigger_refresh(&self) {}
}

struct NoopMcp;
impl WorkflowMcpBridge for NoopMcp {
    fn call_github_tool(
        &self,
        _project_id: i64,
        _tool_name: &str,
        _arguments: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
        Err("unused".to_string())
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
    ) -> Result<CreatePrOutcome, String> {
        Err("unused".to_string())
    }

    fn get_pull_request_metadata(
        &self,
        _project_id: i64,
        _owner: &str,
        _repo: &str,
        _pull_number: u64,
    ) -> Result<github_mcp::GithubPullRequestMetadata, String> {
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
        Err("unused".to_string())
    }

    fn update_issue(
        &self,
        _project_id: i64,
        _issue_source: &str,
        _issue_key: &str,
        _issue_url: Option<&str>,
        _target_status: &str,
        _assign_to_me: bool,
    ) -> Result<issue_update::IssueUpdateOutcome, String> {
        Err("unused".to_string())
    }
}

struct BrokerHooksPreparer {
    broker: Arc<ApprovalBroker>,
}

impl ClaudeHooksPreparer for BrokerHooksPreparer {
    fn prepare_claude_hooks(&self, _task_id: i64, _step_key: &str) -> (u16, Option<PathBuf>) {
        (0, None)
    }

    fn request_approval(&self, request: ApprovalRequest) -> Result<ApprovalVerdict, String> {
        self.broker.request_approval_blocking(request)
    }

    fn collect_worktree_transcripts(
        &self,
        _task_id: i64,
        _step_key: &str,
        _worktree_path: &str,
        _since: SystemTime,
    ) -> Vec<telemetry::CollectedWorktreeTranscript> {
        Vec::new()
    }
}

struct IntegrationHarness {
    conn: Arc<Mutex<Connection>>,
    runner: Arc<WorkflowRunner>,
    broker: Arc<ApprovalBroker>,
    approval_sink: Arc<RecordingApprovalSink>,
    task_id: i64,
    _dir: tempfile::TempDir,
}

fn build_harness(step_label: &str) -> IntegrationHarness {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("approval.sock");
    let approval_sink = Arc::new(RecordingApprovalSink::default());
    let broker = Arc::new(ApprovalBroker::start(sock_path, approval_sink.clone()).unwrap());

    let conn = Connection::open_in_memory().unwrap();
    db::init_schema(&conn).unwrap();
    let wt_path = dir.path().to_str().unwrap();
    let project = projects::add_project(&conn, wt_path).unwrap();
    let task = tasks::create_task(
        &conn,
        &tasks::NewTask {
            project_id: project.id,
            issue_provider: "github",
            issue_repo: Some("acme/web"),
            issue_key: "GH-106",
            issue_summary: "Exit envelope",
            issue_status: Some("open"),
            issue_priority: None,
            issue_type: Some("feature"),
            issue_assignee: None,
            issue_description: "Integration test task",
            issue_url: None,
            worktree_name: "gh-106",
            worktree_path: wt_path,
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();
    tasks::upsert_task_step_with_config(
        &conn,
        task.id,
        "workflow_step_1",
        "ai_agent",
        "Implement",
        "in_progress",
        Some(step_label),
        "",
        None,
        true,
        false,
    )
    .unwrap();

    let conn = Arc::new(Mutex::new(conn));
    let runner = Arc::new(WorkflowRunner {
        repo: Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn))),
        events: Arc::new(NoopWorkflowSink),
        log_flusher: None,
        terminal: Arc::new(NoopTerminal),
        llm: Arc::new(NoopLlm),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(NoopMcp),
        hooks: Arc::new(BrokerHooksPreparer {
            broker: Arc::clone(&broker),
        }),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    });

    IntegrationHarness {
        conn,
        runner,
        broker,
        approval_sink,
        task_id: task.id,
        _dir: dir,
    }
}

fn write_executable_script(dir: &Path, name: &str, body: &str) -> PathBuf {
    let path = dir.join(name);
    fs::write(&path, body).unwrap();
    fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
    path
}

fn make_step(
    agent: &str,
    command: &str,
    prompt: &str,
) -> (WorkflowExecutionStep, workflow_spec::AiAgentConfig) {
    let cfg = workflow_spec::AiAgentConfig {
        agent: agent.to_string(),
        model: None,
        effort: None,
        permission_mode: "acceptEdits".to_string(),
        sandbox: false,
        interactive: false,
        prompt: prompt.to_string(),
    };
    let step = WorkflowExecutionStep {
        step_key: "workflow_step_1".to_string(),
        step_type: "ai_agent".to_string(),
        title: "Implement".to_string(),
        command: command.to_string(),
        agent_config: Some(cfg.clone()),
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
    (step, cfg)
}

fn wait_for_approval_event(sink: &RecordingApprovalSink) -> ApprovalEventPayload {
    for _ in 0..300 {
        let guard = sink.required.lock().unwrap();
        if let Some(first) = guard.first() {
            return first.clone();
        }
        drop(guard);
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("Timed out waiting for approval-required event");
}

fn parse_recorded_calls(args_log: &Path) -> Vec<String> {
    let raw = fs::read_to_string(args_log).unwrap();
    raw.split("===CALL===\n")
        .filter(|s| !s.is_empty())
        .map(|s| s.trim_end().to_string())
        .collect()
}

#[test]
fn claude_approval_pause_and_approval_continuation_in_same_session() {
    let h = build_harness("Claude Code");
    let wt = h._dir.path().to_str().unwrap().to_string();
    let args_log = h._dir.path().join("claude_calls.log");
    let turn_file = h._dir.path().join("turn.txt");

    let script = format!(
        r#"#!/bin/sh
printf '===CALL===\n%s\n' "$*" >> "{args_log}"
TURN=0
if [ -f "{turn_file}" ]; then
  TURN=$(cat "{turn_file}")
fi
TURN=$((TURN + 1))
echo "$TURN" > "{turn_file}"
if [ "$TURN" -eq 1 ]; then
  printf '%s\n' '{{"type":"system","subtype":"init","session_id":"claude-sess-1"}}'
  printf '%s\n' '{{"type":"assistant","message":{{"content":[{{"type":"text","text":"Need approval before editing schema.rs"}}]}}}}'
  printf '%s\n' '{{"type":"result","is_error":false,"session_id":"claude-sess-1","result":"<EXIT_ENVELOPE>\n{{\"requires_approval\":\"yes\",\"approval_request\":\"Approve editing schema.rs\",\"summary\":\"Stopped at AGENTS.md rule\",\"code_was_modified\":\"no\"}}\n</EXIT_ENVELOPE>"}}'
else
  printf '%s\n' '{{"type":"system","subtype":"init","session_id":"claude-sess-1"}}'
  printf '%s\n' '{{"type":"result","is_error":false,"session_id":"claude-sess-1","result":"<EXIT_ENVELOPE>\n{{\"requires_approval\":\"no\",\"approval_request\":\"\",\"summary\":\"Schema updated after approval\",\"code_was_modified\":\"yes\"}}\n</EXIT_ENVELOPE>"}}'
fi
"#,
        args_log = args_log.display(),
        turn_file = turn_file.display()
    );
    let bin = write_executable_script(h._dir.path(), "fake-claude", &script);
    let (step, cfg) = make_step(AGENT_ID_CLAUDE, "Claude Code", "Update DB schema");

    let runner = Arc::clone(&h.runner);
    let task_id = h.task_id;
    let handle = std::thread::spawn(move || {
        run_ai_agent_step_with_binary(&runner, task_id, &step, &wt, &cfg, &bin)
    });

    let event = wait_for_approval_event(&h.approval_sink);
    assert_eq!(event.agent, "claude");
    assert_eq!(event.preview, "Approve editing schema.rs");
    assert_eq!(event.reason, "Stopped at AGENTS.md rule");
    assert_eq!(h.broker.pending_count(), 1);

    h.broker
        .resolve_approval(&event.request_id, ApprovalDecision::Allow, None)
        .unwrap();

    assert!(handle.join().unwrap());

    let lines = parse_recorded_calls(&args_log);
    assert_eq!(lines.len(), 2);
    assert!(lines[0].contains("MANDATORY EXIT ENVELOPE:"));
    assert!(lines[1].contains("--resume claude-sess-1"));
    assert!(lines[1].ends_with(" approval"));

    let conn = h.conn.lock().unwrap();
    let persisted = tasks::get_task_step(&conn, h.task_id, "workflow_step_1")
        .unwrap()
        .unwrap();
    assert_eq!(persisted.status, "completed");
    assert!(
        persisted
            .logs
            .contains("Need approval before editing schema.rs")
    );
    assert!(persisted.logs.contains("Approve editing schema.rs"));
    assert!(persisted.logs.contains("Schema updated after approval"));
    assert!(persisted.logs.contains("User approved request"));
    let envelope = persisted
        .exit_envelope
        .expect("exit_envelope should be populated");
    assert_eq!(envelope.summary, "Schema updated after approval");
    assert!(!envelope.requires_approval.is_yes());
    assert!(envelope.code_was_modified.is_yes());
}

#[test]
fn claude_custom_prompt_continuation_in_same_session() {
    let h = build_harness("Claude Code");
    let wt = h._dir.path().to_str().unwrap().to_string();
    let args_log = h._dir.path().join("claude_custom.log");
    let turn_file = h._dir.path().join("turn.txt");

    let script = format!(
        r#"#!/bin/sh
printf '===CALL===\n%s\n' "$*" >> "{args_log}"
TURN=0
if [ -f "{turn_file}" ]; then
  TURN=$(cat "{turn_file}")
fi
TURN=$((TURN + 1))
echo "$TURN" > "{turn_file}"
if [ "$TURN" -eq 1 ]; then
  printf '%s\n' '{{"type":"result","is_error":false,"session_id":"claude-sess-custom","result":"<EXIT_ENVELOPE>\n{{\"requires_approval\":\"yes\",\"approval_request\":\"Add new npm dependency?\",\"summary\":\"Needs dependency approval\",\"code_was_modified\":\"no\"}}\n</EXIT_ENVELOPE>"}}'
else
  printf '%s\n' '{{"type":"result","is_error":false,"session_id":"claude-sess-custom","result":"<EXIT_ENVELOPE>\n{{\"requires_approval\":\"no\",\"approval_request\":\"\",\"summary\":\"Implemented without dependency\",\"code_was_modified\":\"yes\"}}\n</EXIT_ENVELOPE>"}}'
fi
"#,
        args_log = args_log.display(),
        turn_file = turn_file.display()
    );
    let bin = write_executable_script(h._dir.path(), "fake-claude-custom", &script);
    let (step, cfg) = make_step(AGENT_ID_CLAUDE, "Claude Code", "Parse dates");

    let runner = Arc::clone(&h.runner);
    let task_id = h.task_id;
    let handle = std::thread::spawn(move || {
        run_ai_agent_step_with_binary(&runner, task_id, &step, &wt, &cfg, &bin)
    });

    let event = wait_for_approval_event(&h.approval_sink);
    h.broker
        .resolve_approval(
            &event.request_id,
            ApprovalDecision::Deny,
            Some("Use built-in Intl.DateTimeFormat instead".to_string()),
        )
        .unwrap();

    assert!(handle.join().unwrap());

    let lines = parse_recorded_calls(&args_log);
    assert_eq!(lines.len(), 2);
    assert!(lines[1].contains("--resume claude-sess-custom"));
    assert!(lines[1].contains("Use built-in Intl.DateTimeFormat instead"));
}

#[test]
fn claude_retry_failure_logs_raw_output_and_fails_step() {
    let h = build_harness("Claude Code");
    let wt = h._dir.path().to_str().unwrap().to_string();
    let args_log = h._dir.path().join("claude_retry_fail.log");

    let script = format!(
        r#"#!/bin/sh
printf '===CALL===\n%s\n' "$*" >> "{args_log}"
echo '{{"type":"result","is_error":false,"session_id":"claude-sess-bad","result":"NO_ENVELOPE_RAW_CLAUDE_OUTPUT"}}'
"#,
        args_log = args_log.display(),
    );
    let bin = write_executable_script(h._dir.path(), "fake-claude-bad", &script);
    let (step, cfg) = make_step(AGENT_ID_CLAUDE, "Claude Code", "Do work");

    let ok = run_ai_agent_step_with_binary(&h.runner, h.task_id, &step, &wt, &cfg, &bin);
    assert!(!ok);

    let lines = parse_recorded_calls(&args_log);
    assert_eq!(lines.len(), 2);
    assert!(lines[1].contains("--resume claude-sess-bad"));

    let conn = h.conn.lock().unwrap();
    let persisted = tasks::get_task_step(&conn, h.task_id, "workflow_step_1")
        .unwrap()
        .unwrap();
    assert_eq!(persisted.status, "failed");
    assert!(persisted.logs.contains("NO_ENVELOPE_RAW_CLAUDE_OUTPUT"));
    assert!(persisted.logs.contains("Exit envelope retry still invalid"));
}

#[test]
fn antigravity_approval_pause_and_approval_continuation_in_same_session() {
    let h = build_harness("Antigravity");
    let wt = h._dir.path().to_str().unwrap().to_string();
    let args_log = h._dir.path().join("agy_calls.log");
    let turn_file = h._dir.path().join("turn.txt");

    let script = format!(
        r#"#!/bin/sh
printf '===CALL===\n%s\n' "$*" >> "{args_log}"
TURN=0
if [ -f "{turn_file}" ]; then
  TURN=$(cat "{turn_file}")
fi
TURN=$((TURN + 1))
echo "$TURN" > "{turn_file}"
if [ "$TURN" -eq 1 ]; then
  printf '%s\n' '{{"event":"init","conversation_id":"agy-conv-1"}}'
  printf '%s\n' '{{"event":"step_update","step_update":{{"step_type":"agent_response","text_delta":"Checking AGENTS.md stop conditions...\n"}}}}'
  printf '%s\n' '{{"event":"result","conversation_id":"agy-conv-1","result":{{"status":"SUCCESS","response":"<EXIT_ENVELOPE>\n{{\"requires_approval\":\"yes\",\"approval_request\":\"Approve editing capabilities\",\"summary\":\"Needs Tauri capability approval\",\"code_was_modified\":\"no\"}}\n</EXIT_ENVELOPE>"}}}}'
else
  printf '%s\n' '{{"event":"init","conversation_id":"agy-conv-1"}}'
  printf '%s\n' '{{"event":"result","conversation_id":"agy-conv-1","result":{{"status":"SUCCESS","response":"<EXIT_ENVELOPE>\n{{\"requires_approval\":\"no\",\"approval_request\":\"\",\"summary\":\"Capabilities updated\",\"code_was_modified\":\"yes\"}}\n</EXIT_ENVELOPE>"}}}}'
fi
"#,
        args_log = args_log.display(),
        turn_file = turn_file.display()
    );
    let bin = write_executable_script(h._dir.path(), "fake-agy", &script);
    let (step, cfg) = make_step(AGENT_ID_ANTIGRAVITY, "Antigravity", "Update capabilities");

    let runner = Arc::clone(&h.runner);
    let task_id = h.task_id;
    let handle = std::thread::spawn(move || {
        run_antigravity_step_with_binary(&runner, task_id, &step, &wt, &cfg, &bin)
    });

    let event = wait_for_approval_event(&h.approval_sink);
    assert_eq!(event.agent, "agy");
    assert_eq!(event.preview, "Approve editing capabilities");
    assert_eq!(event.reason, "Needs Tauri capability approval");

    h.broker
        .resolve_approval(&event.request_id, ApprovalDecision::Allow, None)
        .unwrap();

    assert!(handle.join().unwrap());

    let lines = parse_recorded_calls(&args_log);
    assert_eq!(lines.len(), 2);
    assert!(lines[0].contains("MANDATORY EXIT ENVELOPE:"));
    assert!(lines[1].contains("--conversation agy-conv-1"));
    assert!(lines[1].ends_with(" -p approval"));

    let conn = h.conn.lock().unwrap();
    let persisted = tasks::get_task_step(&conn, h.task_id, "workflow_step_1")
        .unwrap()
        .unwrap();
    assert_eq!(persisted.status, "completed");
    assert!(
        persisted
            .logs
            .contains("Checking AGENTS.md stop conditions")
    );
    assert!(persisted.logs.contains("Approve editing capabilities"));
    assert!(persisted.logs.contains("Capabilities updated"));
    assert!(persisted.logs.contains("User approved request"));
    let envelope = persisted
        .exit_envelope
        .expect("exit_envelope should be populated");
    assert_eq!(envelope.summary, "Capabilities updated");
    assert!(!envelope.requires_approval.is_yes());
    assert!(envelope.code_was_modified.is_yes());
}

#[test]
fn antigravity_custom_prompt_continuation_in_same_session() {
    let h = build_harness("Antigravity");
    let wt = h._dir.path().to_str().unwrap().to_string();
    let args_log = h._dir.path().join("agy_custom.log");
    let turn_file = h._dir.path().join("turn.txt");

    let script = format!(
        r#"#!/bin/sh
printf '===CALL===\n%s\n' "$*" >> "{args_log}"
TURN=0
if [ -f "{turn_file}" ]; then
  TURN=$(cat "{turn_file}")
fi
TURN=$((TURN + 1))
echo "$TURN" > "{turn_file}"
if [ "$TURN" -eq 1 ]; then
  printf '%s\n' '{{"event":"init","conversation_id":"agy-conv-custom"}}'
  printf '%s\n' '{{"event":"result","conversation_id":"agy-conv-custom","result":{{"status":"SUCCESS","response":"<EXIT_ENVELOPE>\n{{\"requires_approval\":\"yes\",\"approval_request\":\"Add crate foo?\",\"summary\":\"Dependency check\",\"code_was_modified\":\"no\"}}\n</EXIT_ENVELOPE>"}}}}'
else
  printf '%s\n' '{{"event":"init","conversation_id":"agy-conv-custom"}}'
  printf '%s\n' '{{"event":"result","conversation_id":"agy-conv-custom","result":{{"status":"SUCCESS","response":"<EXIT_ENVELOPE>\n{{\"requires_approval\":\"no\",\"approval_request\":\"\",\"summary\":\"Used stdlib instead\",\"code_was_modified\":\"yes\"}}\n</EXIT_ENVELOPE>"}}}}'
fi
"#,
        args_log = args_log.display(),
        turn_file = turn_file.display()
    );
    let bin = write_executable_script(h._dir.path(), "fake-agy-custom", &script);
    let (step, cfg) = make_step(AGENT_ID_ANTIGRAVITY, "Antigravity", "Add parser");

    let runner = Arc::clone(&h.runner);
    let task_id = h.task_id;
    let handle = std::thread::spawn(move || {
        run_antigravity_step_with_binary(&runner, task_id, &step, &wt, &cfg, &bin)
    });

    let event = wait_for_approval_event(&h.approval_sink);
    h.broker
        .resolve_approval(
            &event.request_id,
            ApprovalDecision::Deny,
            Some("Use stdlib instead of adding a new crate".to_string()),
        )
        .unwrap();

    assert!(handle.join().unwrap());

    let lines = parse_recorded_calls(&args_log);
    assert_eq!(lines.len(), 2);
    assert!(lines[1].contains("--conversation agy-conv-custom"));
    assert!(lines[1].contains("Use stdlib instead of adding a new crate"));
}

#[test]
fn antigravity_retry_failure_logs_raw_output_and_fails_step() {
    let h = build_harness("Antigravity");
    let wt = h._dir.path().to_str().unwrap().to_string();
    let args_log = h._dir.path().join("agy_retry_fail.log");

    let script = format!(
        r#"#!/bin/sh
printf '===CALL===\n%s\n' "$*" >> "{args_log}"
echo '{{"event":"init","conversation_id":"agy-conv-bad"}}'
echo '{{"event":"result","conversation_id":"agy-conv-bad","result":{{"status":"SUCCESS","response":"NO_ENVELOPE_RAW_AGY_OUTPUT"}}}}'
"#,
        args_log = args_log.display(),
    );
    let bin = write_executable_script(h._dir.path(), "fake-agy-bad", &script);
    let (step, cfg) = make_step(AGENT_ID_ANTIGRAVITY, "Antigravity", "Do work");

    let ok = run_antigravity_step_with_binary(&h.runner, h.task_id, &step, &wt, &cfg, &bin);
    assert!(!ok);

    let lines = parse_recorded_calls(&args_log);
    assert_eq!(lines.len(), 2);
    assert!(lines[1].contains("--conversation agy-conv-bad"));

    let conn = h.conn.lock().unwrap();
    let persisted = tasks::get_task_step(&conn, h.task_id, "workflow_step_1")
        .unwrap()
        .unwrap();
    assert_eq!(persisted.status, "failed");
    assert!(persisted.logs.contains("NO_ENVELOPE_RAW_AGY_OUTPUT"));
    assert!(persisted.logs.contains("Exit envelope retry still invalid"));
}
