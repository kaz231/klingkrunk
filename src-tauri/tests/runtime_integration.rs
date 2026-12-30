use klingkrunk_core::db::init_schema;
use klingkrunk_core::domains::git::{enable_hermetic_git_for_process, git_command_hermetic};
use klingkrunk_core::domains::projects::add_project;
use klingkrunk_core::domains::tasks::{
    NewTask, TaskStep, create_task, get_task_step, list_task_steps, upsert_task_step_with_config,
};
use klingkrunk_core::domains::telemetry::{
    SqliteTelemetryStore, StepTelemetry, TelemetryEventSink, TelemetryStore, get_step_telemetry,
    serve_telemetry_stream_with, start_telemetry_server_with, write_claude_hooks_settings,
};
use klingkrunk_core::domains::terminal::{MAX_BACKLOG_BYTES, TerminalEventSink, TerminalState};
use klingkrunk_core::domains::workflows::SlackNotificationConfig;
use klingkrunk_core::workflow_runner::{
    ClaudeHooksPreparer, CreatePrOutcome, LlmCompleter, PrRefreshTrigger, ReviewExecutionQueue,
    SqliteWorkflowRepo, StepLogFlusher, TaskAgentTerminalEvent, TaskPrUpdatedEvent,
    TaskStepLogEvent, TaskStepUpdatedEvent, TerminalSpawner, WorkflowEventSink,
    WorkflowExecutionStep, WorkflowMcpBridge, WorkflowRepo, WorkflowRunner,
    reconstruct_retry_workflow_steps,
};
use rusqlite::Connection;
use std::fs;
use std::io::{ErrorKind, Read, Write};
use std::net::TcpStream;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;
use tempfile::tempdir;

struct RecordingWorkflowSink {
    step_updates: Mutex<Vec<TaskStepUpdatedEvent>>,
    step_logs: Mutex<Vec<TaskStepLogEvent>>,
    notify_tx: mpsc::Sender<(String, String)>,
}

impl RecordingWorkflowSink {
    fn new(notify_tx: mpsc::Sender<(String, String)>) -> Self {
        Self {
            step_updates: Mutex::new(Vec::new()),
            step_logs: Mutex::new(Vec::new()),
            notify_tx,
        }
    }
}

impl WorkflowEventSink for RecordingWorkflowSink {
    fn emit_step_updated(&self, event: TaskStepUpdatedEvent) {
        let key = event.step.step_key.clone();
        let status = event.step.status.clone();
        self.step_updates.lock().unwrap().push(event);
        let _ = self.notify_tx.send((key, status));
    }

    fn emit_step_log(&self, event: TaskStepLogEvent) {
        self.step_logs.lock().unwrap().push(event);
    }

    fn emit_telemetry_updated(&self, _telemetry: StepTelemetry) {}
    fn emit_task_pr_updated(&self, _event: TaskPrUpdatedEvent) {}
    fn emit_agent_terminal(&self, _event: TaskAgentTerminalEvent) {}
}

struct NoopTerminalSpawner;
impl TerminalSpawner for NoopTerminalSpawner {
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

struct NoopLlmCompleter;
impl LlmCompleter for NoopLlmCompleter {
    fn generate_commit_summary(
        &self,
        _model_id: Option<&str>,
        _system_prompt: &str,
        _user_prompt: &str,
    ) -> Result<String, String> {
        Ok("chore: summary".to_string())
    }

    fn generate_raw_completion(
        &self,
        _model_id: Option<&str>,
        _task_type: &str,
        _system_prompt: &str,
        _user_prompt: &str,
    ) -> Result<String, String> {
        Ok("ok".to_string())
    }
}

struct NoopPrRefresh;
impl PrRefreshTrigger for NoopPrRefresh {
    fn trigger_refresh(&self) {}
}

struct FailingSlackMcpBridge {
    slack_calls: Mutex<Vec<(i64, String, String)>>,
}

impl FailingSlackMcpBridge {
    fn new() -> Self {
        Self {
            slack_calls: Mutex::new(Vec::new()),
        }
    }
}

impl WorkflowMcpBridge for FailingSlackMcpBridge {
    fn call_github_tool(
        &self,
        _project_id: i64,
        _tool_name: &str,
        _arguments: serde_json::Value,
    ) -> Result<serde_json::Value, String> {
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
    ) -> Result<CreatePrOutcome, String> {
        Ok(CreatePrOutcome {
            url: "https://github.com/acme/web/pull/1".to_string(),
            created: true,
            diff: None,
        })
    }

    fn get_pull_request_metadata(
        &self,
        _project_id: i64,
        _owner: &str,
        _repo: &str,
        _pull_number: u64,
    ) -> Result<klingkrunk_core::domains::pull_requests::GithubPullRequestMetadata, String> {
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
        project_id: i64,
        channel_id: &str,
        message: &str,
    ) -> Result<(String, String), String> {
        self.slack_calls.lock().unwrap().push((
            project_id,
            channel_id.to_string(),
            message.to_string(),
        ));
        Err("simulated slack outage".to_string())
    }

    fn update_issue(
        &self,
        _project_id: i64,
        issue_source: &str,
        issue_key: &str,
        _issue_url: Option<&str>,
        target_status: &str,
        _assign_to_me: bool,
    ) -> Result<klingkrunk_core::domains::issues::IssueUpdateOutcome, String> {
        Ok(klingkrunk_core::domains::issues::IssueUpdateOutcome {
            provider: issue_source.to_string(),
            issue_key: issue_key.to_string(),
            status: target_status.to_string(),
            assigned_user: None,
            details: format!("Issue transitioned to {target_status}"),
        })
    }
}

struct NoopClaudeHooks;
impl ClaudeHooksPreparer for NoopClaudeHooks {
    fn prepare_claude_hooks(&self, _task_id: i64, _step_key: &str) -> (u16, Option<PathBuf>) {
        (0, None)
    }

    fn collect_worktree_transcripts(
        &self,
        _task_id: i64,
        _step_key: &str,
        _worktree_path: &str,
        _since: std::time::SystemTime,
    ) -> Vec<klingkrunk_core::domains::telemetry::CollectedWorktreeTranscript> {
        Vec::new()
    }
}

fn make_shell_step(
    step_key: &str,
    title: &str,
    command: &str,
    slack_notification: Option<SlackNotificationConfig>,
) -> WorkflowExecutionStep {
    WorkflowExecutionStep {
        step_key: step_key.to_string(),
        step_type: "script".to_string(),
        title: title.to_string(),
        command: command.to_string(),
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
        retry_limit: klingkrunk_core::domains::workflows::DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    }
}

fn wait_for_step_terminal_status(
    rx: &mpsc::Receiver<(String, String)>,
    target_key: &str,
    target_status: &str,
) {
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    loop {
        let now = std::time::Instant::now();
        assert!(
            now < deadline,
            "timed out waiting for step '{target_key}' to reach '{target_status}'"
        );
        let remaining = deadline - now;
        let (key, status) = rx
            .recv_timeout(remaining)
            .expect("workflow event channel closed prematurely");
        if key == target_key && status == target_status {
            return;
        }
    }
}

fn git_hermetic(dir: &Path, args: &[&str]) {
    let out = git_command_hermetic(Some(dir))
        .args(args)
        .output()
        .expect("spawn git");
    assert!(
        out.status.success(),
        "git {} failed: {}",
        args.join(" "),
        String::from_utf8_lossy(&out.stderr)
    );
}

#[test]
fn workflow_multi_step_fail_fast_retry_and_slack_sidekick() {
    enable_hermetic_git_for_process();

    let dir = tempdir().unwrap();
    let repo_dir = dir.path().join("repo");
    fs::create_dir_all(&repo_dir).unwrap();
    git_hermetic(&repo_dir, &["init", "-b", "main"]);
    git_hermetic(&repo_dir, &["config", "user.name", "Tester"]);
    git_hermetic(&repo_dir, &["config", "user.email", "tester@example.com"]);
    fs::write(repo_dir.join("README.md"), "init\n").unwrap();
    git_hermetic(&repo_dir, &["add", "-A"]);
    git_hermetic(&repo_dir, &["commit", "-m", "initial"]);

    let db_path = dir.path().join("workflow.db");
    let conn = Arc::new(Mutex::new(Connection::open(&db_path).unwrap()));
    {
        let guard = conn.lock().unwrap();
        init_schema(&guard).unwrap();
    }

    let task = {
        let guard = conn.lock().unwrap();
        let proj = add_project(&guard, repo_dir.to_str().unwrap()).unwrap();
        create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "SF-10",
                issue_summary: "Workflow runtime test",
                issue_status: Some("open"),
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "desc",
                issue_url: None,
                worktree_name: "sf-10",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
    };

    let (notify_tx, notify_rx) = mpsc::channel();
    let events = Arc::new(RecordingWorkflowSink::new(notify_tx));
    let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
    let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
    let mcp = Arc::new(FailingSlackMcpBridge::new());

    let runner = WorkflowRunner {
        repo: Arc::clone(&repo),
        events: Arc::clone(&events) as Arc<dyn WorkflowEventSink>,
        log_flusher: Some(Arc::clone(&flusher)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::clone(&mcp) as Arc<dyn WorkflowMcpBridge>,
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    let steps = vec![
        make_shell_step(
            "workflow_step_1",
            "Step 1",
            "echo step1-ok && echo step1 > step1.txt",
            Some(SlackNotificationConfig {
                channel_id: "C123".to_string(),
                message_template: "Step 1 done".to_string(),
            }),
        ),
        make_shell_step(
            "workflow_step_2",
            "Step 2",
            "echo step2-failing >&2; exit 2",
            Some(SlackNotificationConfig {
                channel_id: "C123".to_string(),
                message_template: "Step 2 done".to_string(),
            }),
        ),
        make_shell_step("workflow_step_3", "Step 3", "echo step3-ok", None),
    ];

    runner
        .start_workflow_steps(task.id, repo_dir.to_string_lossy().into_owned(), steps)
        .unwrap();

    // Wait for Step 1 Slack sidekick failure and Step 2 fail-fast failure
    wait_for_step_terminal_status(&notify_rx, "workflow_step_1_notify", "failed");
    wait_for_step_terminal_status(&notify_rx, "workflow_step_2", "failed");

    let steps_after_fail: Vec<TaskStep> = {
        let guard = conn.lock().unwrap();
        list_task_steps(&guard, task.id).unwrap()
    };
    let s1 = steps_after_fail
        .iter()
        .find(|s| s.step_key == "workflow_step_1")
        .unwrap();
    let s1_notify = steps_after_fail
        .iter()
        .find(|s| s.step_key == "workflow_step_1_notify")
        .unwrap();
    let s2 = steps_after_fail
        .iter()
        .find(|s| s.step_key == "workflow_step_2")
        .unwrap();
    let s2_notify = steps_after_fail
        .iter()
        .find(|s| s.step_key == "workflow_step_2_notify")
        .unwrap();
    let s3 = steps_after_fail
        .iter()
        .find(|s| s.step_key == "workflow_step_3")
        .unwrap();

    assert_eq!(s1.status, "completed");
    assert!(s1.logs.contains("step1-ok"));
    assert_eq!(s1_notify.status, "failed");
    assert_eq!(s2.status, "failed");
    assert!(s2.logs.contains("step2-failing"));
    assert_eq!(
        s2_notify.status, "pending",
        "failed step must skip Slack sidekick"
    );
    assert_eq!(s3.status, "pending", "fail-fast must leave Step 3 pending");
    assert_eq!(mcp.slack_calls.lock().unwrap().len(), 1);

    // Seed distinct telemetry on Step 1 and Step 2 before retry to verify Step 1 preservation & Step 2 reset
    {
        let guard = conn.lock().unwrap();
        let t1 = get_step_telemetry(&guard, task.id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert!(t1.diff_snapshot.contains("step1.txt"));
        guard
            .execute(
                "UPDATE step_telemetry SET cost_usd = 1.25 WHERE task_id = ?1 AND step_key = 'workflow_step_1'",
                [task.id],
            )
            .unwrap();
        guard
            .execute(
                "UPDATE step_telemetry SET cost_usd = 9.99 WHERE task_id = ?1 AND step_key = 'workflow_step_2'",
                [task.id],
            )
            .unwrap();

        // Fix Step 2 command in DB so retry succeeds
        upsert_task_step_with_config(
            &guard,
            task.id,
            "workflow_step_2",
            "script",
            "Step 2",
            "failed",
            Some("echo step2-fixed"),
            &s2.logs,
            None,
            false,
            false,
        )
        .unwrap();
    }

    // Also verify reconstruct_retry_workflow_steps directly from Step 2
    let reconstructed = {
        let guard = conn.lock().unwrap();
        let current = list_task_steps(&guard, task.id).unwrap();
        reconstruct_retry_workflow_steps(&current, Some("workflow_step_2")).unwrap()
    };
    assert_eq!(
        reconstructed
            .iter()
            .map(|s| s.step_key.as_str())
            .collect::<Vec<_>>(),
        vec!["workflow_step_2", "workflow_step_3"]
    );
    assert_eq!(reconstructed[0].command, "echo step2-fixed");

    runner
        .retry_workflow_steps(
            task.id,
            repo_dir.to_string_lossy().into_owned(),
            Some("workflow_step_2".to_string()),
        )
        .unwrap();

    wait_for_step_terminal_status(&notify_rx, "workflow_step_3", "completed");

    let (s1_final, s2_final, s3_final, t1_final, t2_final) = {
        let guard = conn.lock().unwrap();
        (
            get_task_step(&guard, task.id, "workflow_step_1")
                .unwrap()
                .unwrap(),
            get_task_step(&guard, task.id, "workflow_step_2")
                .unwrap()
                .unwrap(),
            get_task_step(&guard, task.id, "workflow_step_3")
                .unwrap()
                .unwrap(),
            get_step_telemetry(&guard, task.id, "workflow_step_1")
                .unwrap()
                .unwrap(),
            get_step_telemetry(&guard, task.id, "workflow_step_2")
                .unwrap()
                .unwrap(),
        )
    };

    assert_eq!(s1_final.status, "completed");
    assert_eq!(t1_final.cost_usd, 1.25);
    assert_eq!(s2_final.status, "completed");
    assert!(s2_final.logs.contains("step2-fixed"));
    assert_eq!(
        t2_final.cost_usd, 0.0,
        "Step 2 telemetry should have been cleared on retry"
    );
    assert_eq!(s3_final.status, "completed");
    assert!(s3_final.logs.contains("step3-ok"));

    flusher.shutdown();
}

struct RecordingTelemetrySink {
    events: Mutex<Vec<StepTelemetry>>,
}

impl RecordingTelemetrySink {
    fn new() -> Self {
        Self {
            events: Mutex::new(Vec::new()),
        }
    }
}

impl TelemetryEventSink for RecordingTelemetrySink {
    fn emit_telemetry_updated(&self, telemetry: StepTelemetry) {
        self.events.lock().unwrap().push(telemetry);
    }
}

fn send_http_request_with_fallback(
    port: u16,
    store: Arc<dyn TelemetryStore>,
    sink: Arc<dyn TelemetryEventSink>,
    raw_request: &[u8],
) -> String {
    let require_tcp = std::env::var("KLINGKRUNK_REQUIRE_TCP")
        .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
        .unwrap_or(false);

    match TcpStream::connect(("127.0.0.1", port)) {
        Ok(mut stream) => {
            stream
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            stream.write_all(raw_request).unwrap();
            stream.flush().unwrap();
            let mut resp = String::new();
            stream.read_to_string(&mut resp).unwrap();
            resp
        }
        Err(err) => {
            assert!(
                !require_tcp,
                "KLINGKRUNK_REQUIRE_TCP=1 set, but TcpStream::connect failed: {err}"
            );
            #[cfg(unix)]
            if err.kind() == ErrorKind::PermissionDenied {
                let (mut client_stream, server_stream) =
                    std::os::unix::net::UnixStream::pair().unwrap();
                let handle = std::thread::spawn(move || {
                    serve_telemetry_stream_with(server_stream, store, sink);
                });
                client_stream
                    .set_read_timeout(Some(Duration::from_secs(5)))
                    .unwrap();
                client_stream.write_all(raw_request).unwrap();
                client_stream.flush().unwrap();
                let mut resp = String::new();
                client_stream.read_to_string(&mut resp).unwrap();
                handle.join().unwrap();
                return resp;
            }
            panic!("TcpStream::connect failed unexpectedly: {err}");
        }
    }
}

fn encode_chunked(body: &[u8]) -> Vec<u8> {
    let mid = body.len() / 2;
    let first = &body[..mid];
    let second = &body[mid..];
    let mut out = Vec::new();
    if !first.is_empty() {
        out.extend_from_slice(format!("{:X}\r\n", first.len()).as_bytes());
        out.extend_from_slice(first);
        out.extend_from_slice(b"\r\n");
    }
    if !second.is_empty() {
        out.extend_from_slice(format!("{:X}\r\n", second.len()).as_bytes());
        out.extend_from_slice(second);
        out.extend_from_slice(b"\r\n");
    }
    out.extend_from_slice(b"0\r\n\r\n");
    out
}

fn build_post_request(target: &str, body: &[u8], chunked: bool) -> Vec<u8> {
    let mut req = Vec::new();
    if chunked {
        let encoded = encode_chunked(body);
        req.extend_from_slice(
            format!(
                "POST {target} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n"
            )
            .as_bytes(),
        );
        req.extend_from_slice(&encoded);
    } else {
        req.extend_from_slice(
            format!(
                "POST {target} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .as_bytes(),
        );
        req.extend_from_slice(body);
    }
    req
}

#[test]
fn telemetry_http_hooks_otlp_chunked_and_transcript_tailing() {
    let dir = tempdir().unwrap();
    let proj_dir = dir.path().join("proj");
    let home_dir = dir.path().join("home");
    fs::create_dir_all(&proj_dir).unwrap();
    fs::create_dir_all(&home_dir).unwrap();

    let conn = Arc::new(Mutex::new(
        Connection::open(dir.path().join("telemetry.db")).unwrap(),
    ));
    let task = {
        let guard = conn.lock().unwrap();
        init_schema(&guard).unwrap();
        let proj = add_project(&guard, proj_dir.to_str().unwrap()).unwrap();
        create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "SF-20",
                issue_summary: "Telemetry test",
                issue_status: Some("open"),
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "desc",
                issue_url: None,
                worktree_name: "sf-20",
                worktree_path: proj_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
    };

    let store_concrete = Arc::new(SqliteTelemetryStore(Arc::clone(&conn)));
    let sink_concrete = Arc::new(RecordingTelemetrySink::new());
    let store: Arc<dyn TelemetryStore> = store_concrete;
    let sink: Arc<dyn TelemetryEventSink> =
        Arc::clone(&sink_concrete) as Arc<dyn TelemetryEventSink>;

    let state = start_telemetry_server_with(Arc::clone(&store), Arc::clone(&sink)).unwrap();
    assert!(state.port > 0);

    // Verify write_claude_hooks_settings output
    let hooks_file =
        write_claude_hooks_settings(&home_dir, state.port, task.id, "workflow_step_1").unwrap();
    let hooks_raw = fs::read_to_string(&hooks_file).unwrap();
    let hooks_json: serde_json::Value = serde_json::from_str(&hooks_raw).unwrap();
    let cmd = hooks_json["hooks"]["UserPromptSubmit"][0]["hooks"][0]["command"]
        .as_str()
        .unwrap();
    assert!(cmd.contains(&format!(
        "http://127.0.0.1:{}/hooks?task_id={}&step_key=workflow_step_1",
        state.port, task.id
    )));

    // Create transcript .jsonl with initial Skill tool_use line
    let transcript_path = dir.path().join("transcript.jsonl");
    let line1 = serde_json::json!({
        "message": {
            "content": [{
                "type": "tool_use",
                "id": "tu-1",
                "name": "Skill",
                "input": { "skill": "verification-before-completion" }
            }]
        }
    });
    fs::write(&transcript_path, format!("{line1}\n")).unwrap();

    // 1. UserPromptSubmit
    let hook1_body = serde_json::json!({
        "hook_event_name": "UserPromptSubmit",
        "session_id": "sess-rt-1",
        "prompt": "/grill-me inspect telemetry"
    })
    .to_string();
    let resp1 = send_http_request_with_fallback(
        state.port,
        Arc::clone(&store),
        Arc::clone(&sink),
        &build_post_request(
            &format!("/hooks?task_id={}&step_key=workflow_step_1", task.id),
            hook1_body.as_bytes(),
            false,
        ),
    );
    assert!(resp1.starts_with("HTTP/1.1 200 OK") && resp1.ends_with("{}"));

    // 2. PostToolUse (chunked) with transcript_path -> reads line 1 via TranscriptTailer
    let hook2_body = serde_json::json!({
        "hook_event_name": "PostToolUse",
        "tool_name": "Bash",
        "transcript_path": transcript_path.to_string_lossy()
    })
    .to_string();
    let resp2 = send_http_request_with_fallback(
        state.port,
        Arc::clone(&store),
        Arc::clone(&sink),
        &build_post_request(
            &format!("/hooks?task_id={}&step_key=workflow_step_1", task.id),
            hook2_body.as_bytes(),
            true,
        ),
    );
    assert!(resp2.starts_with("HTTP/1.1 200 OK") && resp2.ends_with("{}"));

    // Append line 2 (mcp__ tool) and send Stop -> incremental TranscriptTailer reads delta only
    let line2 = serde_json::json!({
        "message": {
            "content": [{
                "type": "tool_use",
                "id": "tu-2",
                "name": "mcp__github__get_issue",
                "input": { "issue_number": 20 }
            }]
        }
    });
    {
        let mut f = fs::OpenOptions::new()
            .append(true)
            .open(&transcript_path)
            .unwrap();
        writeln!(f, "{line2}").unwrap();
    }
    let hook3_body = serde_json::json!({
        "hook_event_name": "Stop",
        "transcript_path": transcript_path.to_string_lossy()
    })
    .to_string();
    let resp3 = send_http_request_with_fallback(
        state.port,
        Arc::clone(&store),
        Arc::clone(&sink),
        &build_post_request(
            &format!("/hooks?task_id={}&step_key=workflow_step_1", task.id),
            hook3_body.as_bytes(),
            false,
        ),
    );
    assert!(resp3.starts_with("HTTP/1.1 200 OK") && resp3.ends_with("{}"));

    // 3. /v1/metrics (chunked OTLP claude_code.cost.usage)
    let metrics_body = serde_json::json!({
        "resourceMetrics": [{
            "resource": {
                "attributes": [
                    { "key": "sf.task_id", "value": { "intValue": task.id.to_string() } },
                    { "key": "sf.step_key", "value": { "stringValue": "workflow_step_1" } }
                ]
            },
            "scopeMetrics": [{
                "metrics": [{
                    "name": "claude_code.cost.usage",
                    "sum": {
                        "aggregationTemporality": 1,
                        "dataPoints": [{
                            "asDouble": 0.42,
                            "attributes": [
                                { "key": "session.id", "value": { "stringValue": "sess-rt-1" } }
                            ]
                        }]
                    }
                }]
            }]
        }]
    })
    .to_string();
    let resp4 = send_http_request_with_fallback(
        state.port,
        Arc::clone(&store),
        Arc::clone(&sink),
        &build_post_request("/v1/metrics", metrics_body.as_bytes(), true),
    );
    assert!(resp4.starts_with("HTTP/1.1 200 OK") && resp4.ends_with("{}"));

    // 4. /v1/logs (OTLP Skill + mcp__*)
    let logs_body = serde_json::json!({
        "resourceLogs": [{
            "resource": {
                "attributes": [
                    { "key": "sf.task_id", "value": { "stringValue": task.id.to_string() } },
                    { "key": "sf.step_key", "value": { "stringValue": "workflow_step_1" } }
                ]
            },
            "scopeLogs": [{
                "logRecords": [
                    {
                        "attributes": [
                            { "key": "session.id", "value": { "stringValue": "sess-rt-1" } },
                            { "key": "tool_name", "value": { "stringValue": "Skill" } },
                            { "key": "skill_name", "value": { "stringValue": "systematic-debugging" } }
                        ]
                    },
                    {
                        "attributes": [
                            { "key": "tool_name", "value": { "stringValue": "mcp__slack__post_message" } }
                        ]
                    }
                ]
            }]
        }]
    })
    .to_string();
    let resp5 = send_http_request_with_fallback(
        state.port,
        Arc::clone(&store),
        Arc::clone(&sink),
        &build_post_request("/v1/logs", logs_body.as_bytes(), false),
    );
    assert!(resp5.starts_with("HTTP/1.1 200 OK") && resp5.ends_with("{}"));

    let persisted = {
        let guard = conn.lock().unwrap();
        get_step_telemetry(&guard, task.id, "workflow_step_1")
            .unwrap()
            .unwrap()
    };
    assert_eq!(persisted.claude_session_id.as_deref(), Some("sess-rt-1"));
    assert!((persisted.cost_usd - 0.42).abs() < 1e-6);
    assert!(persisted.mcp_used);
    let skill_names: Vec<&str> = persisted.skills.iter().map(|s| s.name.as_str()).collect();
    assert!(skill_names.contains(&"grill-me"));
    assert!(skill_names.contains(&"verification-before-completion"));
    assert!(skill_names.contains(&"systematic-debugging"));
    assert!(sink_concrete.events.lock().unwrap().len() >= 5);
}

type PtyExitHook = Box<dyn Fn(&str, bool) + Send + Sync>;

struct RecordingTerminalSink {
    output: Mutex<Vec<u8>>,
    exits: Mutex<Vec<(String, bool)>>,
    on_exit_hook: Option<PtyExitHook>,
    output_notify: Option<mpsc::Sender<usize>>,
}

impl RecordingTerminalSink {
    fn new() -> Self {
        Self {
            output: Mutex::new(Vec::new()),
            exits: Mutex::new(Vec::new()),
            on_exit_hook: None,
            output_notify: None,
        }
    }

    fn with_exit_hook(hook: impl Fn(&str, bool) + Send + Sync + 'static) -> Self {
        Self {
            output: Mutex::new(Vec::new()),
            exits: Mutex::new(Vec::new()),
            on_exit_hook: Some(Box::new(hook)),
            output_notify: None,
        }
    }

    fn with_output_notify(tx: mpsc::Sender<usize>) -> Self {
        Self {
            output: Mutex::new(Vec::new()),
            exits: Mutex::new(Vec::new()),
            on_exit_hook: None,
            output_notify: Some(tx),
        }
    }
}

impl TerminalEventSink for RecordingTerminalSink {
    fn on_output(&self, _id: &str, chunk: &[u8]) {
        let total = {
            let mut guard = self.output.lock().unwrap();
            guard.extend_from_slice(chunk);
            guard.len()
        };
        if let Some(ref tx) = self.output_notify {
            let _ = tx.send(total);
        }
    }

    fn on_exit(&self, id: &str, succeeded: bool) {
        if let Some(ref hook) = self.on_exit_hook {
            hook(id, succeeded);
        }
        self.exits.lock().unwrap().push((id.to_string(), succeeded));
    }
}

#[test]
fn pty_lifecycle_backlog_truncation_resize_kill_and_cleanup() {
    // 1. Spawn, write, resize, natural exit cleanup before on_exit, post-exit failures
    {
        let state = TerminalState::new();
        let id = "rt-pty-exit".to_string();
        let (exit_tx, exit_rx) = mpsc::channel();
        let state_in_hook = state.clone();
        let has_session_in_hook = Arc::new(Mutex::new(true));
        let flag = Arc::clone(&has_session_in_hook);

        let sink = Arc::new(RecordingTerminalSink::with_exit_hook(
            move |exited_id, _| {
                *flag.lock().unwrap() = state_in_hook.has_session(exited_id);
            },
        ));

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &[
                    "-c".to_string(),
                    "read line; printf 'pty:%s\\n' \"$line\"; exit 0".to_string(),
                ],
                &[],
                80,
                24,
                Some(exit_tx),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        assert!(state.has_session(&id));
        state.resize_terminal(&id, 120, 40).unwrap();
        state.write_terminal(&id, "hello-rt\n").unwrap();

        let succeeded = exit_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(succeeded);
        assert!(
            !*has_session_in_hook.lock().unwrap(),
            "session must be removed before on_exit runs"
        );
        assert!(!state.has_session(&id));

        let output_str = String::from_utf8_lossy(&sink.output.lock().unwrap()).into_owned();
        assert!(output_str.contains("pty:hello-rt"));
        assert!(state.attach_terminal(&id).is_err());
        assert!(state.write_terminal(&id, "x\n").is_err());
        assert!(state.resize_terminal(&id, 80, 24).is_err());
    }

    // 2. 256 KiB VecDeque<u8> backlog truncation
    {
        let state = TerminalState::new();
        let id = "rt-pty-backlog".to_string();
        let (out_tx, out_rx) = mpsc::channel();
        let (exit_tx, exit_rx) = mpsc::channel();
        let sink = Arc::new(RecordingTerminalSink::with_output_notify(out_tx));

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &[
                    "-c".to_string(),
                    "head -c 300000 /dev/zero | tr '\\0' 'Z'; read done".to_string(),
                ],
                &[],
                80,
                24,
                Some(exit_tx),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        loop {
            let total = out_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            if total >= 300_000 {
                break;
            }
        }

        let snapshot = state.attach_terminal(&id).unwrap();
        assert_eq!(snapshot.len(), MAX_BACKLOG_BYTES);
        assert!(snapshot.iter().all(|&b| b == b'Z'));

        state.write_terminal(&id, "\n").unwrap();
        assert!(exit_rx.recv_timeout(Duration::from_secs(5)).unwrap());
    }

    // 3. close_terminal kills running PTY, removes session, and fires on_exit(id, false)
    {
        let state = TerminalState::new();
        let id = "rt-pty-kill".to_string();
        let (exit_tx, exit_rx) = mpsc::channel();
        let sink = Arc::new(RecordingTerminalSink::new());

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &["-c".to_string(), "sleep 30".to_string()],
                &[],
                80,
                24,
                Some(exit_tx),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        assert!(state.has_session(&id));
        state.close_terminal(&id).unwrap();
        assert!(!state.has_session(&id));

        let succeeded = exit_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(!succeeded);
        assert_eq!(*sink.exits.lock().unwrap(), vec![(id, false)]);
    }
}

#[test]
fn diagnostics_records_slow_db_lock_and_slow_ipc_outside_unit_cfg() {
    use klingkrunk_core::db::DbState;
    use klingkrunk_core::diagnostics::{
        DIAGNOSTICS_ENABLED, DiagnosticKind, RecordingDiagnosticSink, capture_diagnostics,
        measure_ipc_async,
    };

    const {
        assert!(
            DIAGNOSTICS_ENABLED,
            "diagnostics must be enabled in debug/integration test builds"
        );
    }

    let db = DbState::new(Connection::open_in_memory().unwrap());
    let sink = Arc::new(RecordingDiagnosticSink::new());

    {
        let conn = db.lock_with_sink("rt_fast", sink.clone()).unwrap();
        let one: i64 = conn.query_row("SELECT 1", [], |r| r.get(0)).unwrap();
        assert_eq!(one, 1);
    }
    assert!(sink.events().is_empty());

    {
        let _conn = db.lock_with_sink("rt_slow_db", sink.clone()).unwrap();
        std::thread::sleep(Duration::from_millis(60));
    }
    let db_events = sink.events();
    assert_eq!(db_events.len(), 1);
    assert_eq!(db_events[0].kind, DiagnosticKind::SlowDbLock);
    assert_eq!(db_events[0].name, "rt_slow_db");

    let rt = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap();
    let (_, ipc_events) = capture_diagnostics(|| {
        rt.block_on(measure_ipc_async("rt_fast_ipc", async { 1 }));
        rt.block_on(measure_ipc_async("rt_slow_ipc", async {
            tokio::time::sleep(Duration::from_millis(260)).await;
        }));
    });
    assert_eq!(ipc_events.len(), 1);
    assert_eq!(ipc_events[0].kind, DiagnosticKind::SlowIpcCommand);
    assert_eq!(ipc_events[0].name, "rt_slow_ipc");
}

#[test]
fn pr_review_sub_workflow_execution_fifo_isolation_and_telemetry_tracking() {
    use klingkrunk_core::domains::workflows::{
        CreatePullRequestStepConfig, PrReviewComment, PrReviewStepConfig, REVIEW_TYPE_COMMENTS,
        REVIEW_TYPE_REQUEST_CHANGES, STEP_TYPE_PR_REVIEW,
    };
    use klingkrunk_core::workflow_runner::{LegacyExecutionStepInput, LegacyTaskPrStepConfig};

    let tmp = tempdir().unwrap();
    let worktree_dir = tmp.path().join("wt-review");
    fs::create_dir_all(&worktree_dir).unwrap();
    let wt_str = worktree_dir.to_str().unwrap();

    let conn = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
    {
        let guard = conn.lock().unwrap();
        init_schema(&guard).unwrap();
    }
    let project = {
        let guard = conn.lock().unwrap();
        add_project(&guard, wt_str).unwrap()
    };
    let task = {
        let guard = conn.lock().unwrap();
        create_task(
            &guard,
            &NewTask {
                project_id: project.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "REV-10",
                issue_summary: "PR review integration",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "rev-10",
                worktree_path: wt_str,
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
    };

    let order_log = tmp.path().join("review_order.log");
    let flag_file = tmp.path().join("allow_bob.flag");
    let order_log_str = order_log.to_str().unwrap();
    let flag_file_str = flag_file.to_str().unwrap();

    let pr_cfg = LegacyTaskPrStepConfig {
        base: CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "## Summary".to_string(),
            prompt: "Write PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        },
        review_sub_workflow: vec![
            LegacyExecutionStepInput {
                step_type: "script".to_string(),
                label: Some("Handle Review".to_string()),
                command: format!(
                    "printf '%s:step1:%s\\n' '{{review_author}}' '{{review_type}}' >> '{order_log_str}'; if [ '{{review_author}}' = 'bob' ] && [ ! -f '{flag_file_str}' ]; then exit 1; fi"
                ),
                ..Default::default()
            },
            LegacyExecutionStepInput {
                step_type: "script".to_string(),
                label: Some("Verify Review".to_string()),
                command: format!(
                    "printf '%s:step2:%s\\n' '{{review_author}}' '{{review_comment_count}}' >> '{order_log_str}'"
                ),
                ..Default::default()
            },
        ],
        ..Default::default()
    };
    {
        let guard = conn.lock().unwrap();
        upsert_task_step_with_config(
            &guard,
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
    }

    let (tx, _rx) = mpsc::channel();
    let sink = Arc::new(RecordingWorkflowSink::new(tx));
    let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
    let runner = WorkflowRunner {
        repo,
        events: Arc::clone(&sink) as Arc<dyn WorkflowEventSink>,
        log_flusher: None,
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(FailingSlackMcpBridge::new()),
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    let make_review = |id: i64, author: &str, review_type: &str, count: usize| PrReviewStepConfig {
        parent_step_key: String::new(),
        github_review_id: id,
        review_type: review_type.to_string(),
        reviewer_login: author.to_string(),
        review_body: format!("Review from {author}"),
        comments: vec![PrReviewComment {
            id: id * 10,
            author: author.to_string(),
            body: "Please check edge case".to_string(),
            path: Some("src/lib.rs".to_string()),
            line: Some(12),
            diff_hunk: None,
            created_at: None,
            html_url: None,
        }],
        comment_count: count,
        submitted_at: Some("2026-12-01T12:00:00Z".to_string()),
        html_url: Some(format!(
            "https://github.com/acme/web/pull/10#pullrequestreview-{id}"
        )),
    };

    assert!(
        runner
            .start_pr_review_sub_workflow(
                task.id,
                make_review(501, "alice", REVIEW_TYPE_COMMENTS, 2)
            )
            .unwrap()
    );
    // Duplicate review is skipped atomically.
    assert!(
        !runner
            .start_pr_review_sub_workflow(
                task.id,
                make_review(501, "alice", REVIEW_TYPE_COMMENTS, 2)
            )
            .unwrap()
    );
    assert!(
        runner
            .start_pr_review_sub_workflow(
                task.id,
                make_review(502, "bob", REVIEW_TYPE_REQUEST_CHANGES, 1)
            )
            .unwrap()
    );
    assert!(
        runner
            .start_pr_review_sub_workflow(
                task.id,
                make_review(503, "carol", REVIEW_TYPE_REQUEST_CHANGES, 3)
            )
            .unwrap()
    );

    // Wait for carol's final step to finish (allow headroom under parallel test load).
    let deadline = std::time::Instant::now() + Duration::from_secs(15);
    while std::time::Instant::now() < deadline {
        let guard = conn.lock().unwrap();
        let step_1 = get_task_step(&guard, task.id, "review_503_step_1").unwrap();
        let step_2 = get_task_step(&guard, task.id, "review_503_step_2").unwrap();
        if step_1.as_ref().is_some_and(|s| s.status == "failed")
            || step_2
                .as_ref()
                .is_some_and(|s| s.status == "completed" || s.status == "failed")
        {
            break;
        }
        drop(guard);
        std::thread::sleep(Duration::from_millis(15));
    }

    {
        let guard = conn.lock().unwrap();
        let r501_0 = get_task_step(&guard, task.id, "review_501_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(r501_0.step_type, STEP_TYPE_PR_REVIEW);
        assert_eq!(r501_0.status, "completed");
        let r501_1 = get_task_step(&guard, task.id, "review_501_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(r501_1.status, "completed");
        assert!(r501_1.started_at.is_some() && r501_1.completed_at.is_some());

        // Review 502 failed on step 1, stayed pending on step 2, and did not block 503.
        assert_eq!(
            get_task_step(&guard, task.id, "review_502_step_1")
                .unwrap()
                .unwrap()
                .status,
            "failed"
        );
        assert_eq!(
            get_task_step(&guard, task.id, "review_502_step_2")
                .unwrap()
                .unwrap()
                .status,
            "pending"
        );
        assert_eq!(
            get_task_step(&guard, task.id, "review_503_step_2")
                .unwrap()
                .unwrap()
                .status,
            "completed"
        );
    }

    let order_lines: Vec<String> = fs::read_to_string(&order_log)
        .unwrap()
        .lines()
        .map(ToString::to_string)
        .collect();
    assert_eq!(
        order_lines,
        vec![
            "alice:step1:comments",
            "alice:step2:2",
            "bob:step1:request changes",
            "carol:step1:request changes",
            "carol:step2:3",
        ]
    );

    // Telemetry tracking for sub-workflow steps via OTLP metrics ingestion.
    let telemetry_store: Arc<dyn TelemetryStore> =
        Arc::new(SqliteTelemetryStore(Arc::clone(&conn)));
    let telemetry_sink: Arc<dyn TelemetryEventSink> = Arc::new(RecordingTelemetrySink::new());
    let telemetry_state =
        start_telemetry_server_with(Arc::clone(&telemetry_store), Arc::clone(&telemetry_sink))
            .unwrap();
    let metrics_body = serde_json::json!({
        "resourceMetrics": [{
            "resource": {
                "attributes": [
                    { "key": "sf.task_id", "value": { "stringValue": task.id.to_string() } },
                    { "key": "sf.step_key", "value": { "stringValue": "review_501_step_1" } }
                ]
            },
            "scopeMetrics": [{
                "metrics": [{
                    "name": "claude_code.cost.usage",
                    "sum": { "dataPoints": [{ "asDouble": 0.27 }] }
                }]
            }]
        }]
    })
    .to_string();
    let resp = send_http_request_with_fallback(
        telemetry_state.port,
        Arc::clone(&telemetry_store),
        Arc::clone(&telemetry_sink),
        &build_post_request("/v1/metrics", metrics_body.as_bytes(), false),
    );
    assert!(resp.starts_with("HTTP/1.1 200 OK"));
    let persisted_telemetry = {
        let guard = conn.lock().unwrap();
        get_step_telemetry(&guard, task.id, "review_501_step_1")
            .unwrap()
            .unwrap()
    };
    assert!((persisted_telemetry.cost_usd - 0.27).abs() < 1e-6);

    // Retry failed review 502 branch through ReviewExecutionQueue.
    fs::write(&flag_file, "ok").unwrap();
    runner
        .retry_workflow_steps(
            task.id,
            wt_str.to_string(),
            Some("review_502_step_1".to_string()),
        )
        .unwrap();
    let retry_deadline = std::time::Instant::now() + Duration::from_secs(15);
    while std::time::Instant::now() < retry_deadline {
        let guard = conn.lock().unwrap();
        let step_1 = get_task_step(&guard, task.id, "review_502_step_1").unwrap();
        let step_2 = get_task_step(&guard, task.id, "review_502_step_2").unwrap();
        if step_1.as_ref().is_some_and(|s| s.status == "failed")
            || step_2
                .as_ref()
                .is_some_and(|s| s.status == "completed" || s.status == "failed")
        {
            break;
        }
        drop(guard);
        std::thread::sleep(Duration::from_millis(15));
    }
    {
        let guard = conn.lock().unwrap();
        assert_eq!(
            get_task_step(&guard, task.id, "review_502_step_2")
                .unwrap()
                .unwrap()
                .status,
            "completed"
        );
    }
}

#[test]
fn pr_sub_workflows_commit_push_and_update_github_pr_description_via_connector() {
    use klingkrunk_core::domains::connectors::github::{GithubEndpoints, MCP_ENDPOINT};
    use klingkrunk_core::domains::connectors::mcp::{HttpFallbackTransport, HttpResponseData};
    use klingkrunk_core::domains::connectors::{ConnectorRecord, upsert_connector};
    use klingkrunk_core::domains::git::git_command_hermetic;
    use klingkrunk_core::domains::projects::set_project_github_connector;
    use klingkrunk_core::domains::pull_requests::{
        GithubPullRequestMetadata, fetch_pull_request_metadata_with_endpoints_and_sink,
        update_pull_request_body_with_endpoints_and_sink,
    };
    use klingkrunk_core::domains::tasks::update_task_pr_url;
    use klingkrunk_core::domains::workflows::{
        CommitPushStepConfig, CreatePullRequestStepConfig, PrReviewStepConfig,
        REVIEW_TYPE_REQUEST_CHANGES, STEP_TYPE_UPDATE_PR_DESCRIPTION,
        UpdatePrDescriptionStepConfig,
    };
    use klingkrunk_core::workflow_runner::{LegacyExecutionStepInput, LegacyTaskPrStepConfig};

    enable_hermetic_git_for_process();

    let tmp = tempdir().unwrap();
    let bare = tmp.path().join("origin.git");
    let work = tmp.path().join("work");
    fs::create_dir_all(&bare).unwrap();
    fs::create_dir_all(&work).unwrap();

    let run_git = |cwd: &std::path::Path, args: &[&str]| {
        let out = git_command_hermetic(Some(cwd)).args(args).output().unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    };
    run_git(&bare, &["init", "--bare", "-b", "main"]);
    run_git(&work, &["init", "-b", "main"]);
    run_git(&work, &["config", "user.email", "test@example.com"]);
    run_git(&work, &["config", "user.name", "Test User"]);
    let remote_url = format!("file://{}", bare.display());
    run_git(&work, &["remote", "add", "origin", &remote_url]);
    fs::write(work.join("app.txt"), "v1\n").unwrap();
    run_git(&work, &["add", "app.txt"]);
    run_git(&work, &["commit", "-m", "init"]);
    run_git(&work, &["push", "-u", "origin", "main"]);

    run_git(&work, &["checkout", "-b", "feat/rev-20"]);
    fs::write(work.join("app.txt"), "v1\nfeature-base\n").unwrap();
    run_git(&work, &["add", "app.txt"]);
    run_git(&work, &["commit", "-m", "feat: initial feature"]);
    run_git(&work, &["push", "-u", "origin", "feat/rev-20"]);

    let wt_str = work.to_str().unwrap();
    let conn = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
    {
        let guard = conn.lock().unwrap();
        init_schema(&guard).unwrap();
    }
    let project = {
        let guard = conn.lock().unwrap();
        let proj = add_project(&guard, wt_str).unwrap();
        let rec = ConnectorRecord {
            id: "github:50".to_string(),
            provider: "github".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("50".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_integration_token".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&guard, &rec).unwrap();
        set_project_github_connector(&guard, proj.id, Some(&rec.id)).unwrap();
        proj
    };

    let task = {
        let guard = conn.lock().unwrap();
        let t = create_task(
            &guard,
            &NewTask {
                project_id: project.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "REV-20",
                issue_summary: "Keep PR description synced",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "Integration test",
                issue_url: Some("https://github.com/acme/web/issues/20"),
                worktree_name: "feat/rev-20",
                worktree_path: wt_str,
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        update_task_pr_url(&guard, t.id, "https://github.com/acme/web/pull/20").unwrap();
        t
    };

    type RecordedGithubHttpRequests = Arc<Mutex<Vec<(String, String, Option<String>)>>>;
    let pr_body_state = Arc::new(Mutex::new("## Summary\nInitial PR description".to_string()));
    let http_requests: RecordedGithubHttpRequests = Arc::new(Mutex::new(Vec::new()));

    let handle_github_http = {
        let pr_body_ref = Arc::clone(&pr_body_state);
        let http_req_ref = Arc::clone(&http_requests);
        move |method: String,
              path_or_url: String,
              parsed_body: Option<serde_json::Value>|
              -> Vec<u8> {
            let new_body = parsed_body
                .as_ref()
                .and_then(|v| v.get("body").and_then(|b| b.as_str()))
                .map(ToString::to_string);
            if method == "PATCH"
                && let Some(ref updated) = new_body
            {
                *pr_body_ref.lock().unwrap() = updated.clone();
            }
            http_req_ref
                .lock()
                .unwrap()
                .push((method, path_or_url, new_body));
            let current_body = pr_body_ref.lock().unwrap().clone();
            serde_json::json!({
                "html_url": "https://github.com/acme/web/pull/20",
                "title": "feat: keep PR description synced",
                "body": current_body,
                "state": "open",
                "base": { "ref": "main" },
                "head": { "ref": "feat/rev-20" }
            })
            .to_string()
            .into_bytes()
        }
    };

    let (api_base_url, _server_handle) = match std::net::TcpListener::bind("127.0.0.1:0") {
        Ok(listener) => {
            let port = listener.local_addr().unwrap().port();
            let handler = handle_github_http.clone();
            let join = std::thread::spawn(move || {
                for stream in listener.incoming().flatten() {
                    let mut stream = stream;
                    let mut buf = [0u8; 16384];
                    let n = match stream.read(&mut buf) {
                        Ok(n) if n > 0 => n,
                        _ => continue,
                    };
                    let raw = String::from_utf8_lossy(&buf[..n]);
                    let mut lines = raw.lines();
                    let req_line = lines.next().unwrap_or("");
                    let mut parts = req_line.split_whitespace();
                    let method = parts.next().unwrap_or("GET").to_string();
                    let target = parts.next().unwrap_or("/").to_string();
                    let body_str = raw.split("\r\n\r\n").nth(1).unwrap_or("");
                    let parsed_body: Option<serde_json::Value> =
                        serde_json::from_str(body_str).ok();
                    let json_bytes = handler(method, target, parsed_body);
                    let resp_head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        json_bytes.len()
                    );
                    let _ = stream.write_all(resp_head.as_bytes());
                    let _ = stream.write_all(&json_bytes);
                    let _ = stream.flush();
                }
            });
            (format!("http://127.0.0.1:{port}"), Some(join))
        }
        Err(_) => ("http://127.0.0.1:1".to_string(), None),
    };

    let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
        let handler = handle_github_http.clone();
        Box::pin(async move {
            let method = req.method().as_str().to_string();
            let url = req.url().to_string();
            let parsed_body: Option<serde_json::Value> = req
                .body()
                .and_then(|b| b.as_bytes())
                .and_then(|bytes| serde_json::from_slice(bytes).ok());
            let body = handler(method, url, parsed_body);
            Ok(HttpResponseData {
                status: reqwest::StatusCode::OK,
                headers: Default::default(),
                body,
            })
        })
    }));
    let mut endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
    endpoints.api_base_url = api_base_url;

    struct RealGithubRestMcpBridge {
        conn: Arc<Mutex<Connection>>,
        http: reqwest::Client,
        endpoints: GithubEndpoints,
        rt: tokio::runtime::Runtime,
    }
    impl WorkflowMcpBridge for RealGithubRestMcpBridge {
        fn call_github_tool(
            &self,
            _project_id: i64,
            _tool_name: &str,
            _arguments: serde_json::Value,
        ) -> Result<serde_json::Value, String> {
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
        ) -> Result<CreatePrOutcome, String> {
            unreachable!()
        }
        fn get_pull_request_metadata(
            &self,
            project_id: i64,
            owner: &str,
            repo: &str,
            pull_number: u64,
        ) -> Result<GithubPullRequestMetadata, String> {
            self.rt
                .block_on(fetch_pull_request_metadata_with_endpoints_and_sink(
                    &self.http,
                    &self.conn,
                    project_id,
                    owner,
                    repo,
                    pull_number,
                    &self.endpoints,
                    None,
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
            self.rt
                .block_on(update_pull_request_body_with_endpoints_and_sink(
                    &self.http,
                    &self.conn,
                    project_id,
                    owner,
                    repo,
                    pull_number,
                    body,
                    &self.endpoints,
                    None,
                ))
        }
        fn send_slack_message(
            &self,
            _project_id: i64,
            _channel_id: &str,
            _message: &str,
        ) -> Result<(String, String), String> {
            unreachable!()
        }
        fn update_issue(
            &self,
            _project_id: i64,
            _issue_source: &str,
            _issue_key: &str,
            _issue_url: Option<&str>,
            _target_status: &str,
            _assign_to_me: bool,
        ) -> Result<klingkrunk_core::domains::issues::IssueUpdateOutcome, String> {
            unreachable!()
        }
    }

    struct RecordingLlm {
        raw_prompts: Mutex<Vec<String>>,
    }
    impl LlmCompleter for RecordingLlm {
        fn generate_commit_summary(
            &self,
            _model_id: Option<&str>,
            _system_prompt: &str,
            _user_prompt: &str,
        ) -> Result<String, String> {
            Ok("apply requested PR changes".to_string())
        }
        fn generate_raw_completion(
            &self,
            _model_id: Option<&str>,
            _task_type: &str,
            _system_prompt: &str,
            user_prompt: &str,
        ) -> Result<String, String> {
            self.raw_prompts
                .lock()
                .unwrap()
                .push(user_prompt.to_string());
            let count = self.raw_prompts.lock().unwrap().len();
            Ok(format!("## Summary\nUpdated PR description pass #{count}"))
        }
    }

    let make_step = |step_type: &str, label: &str, command: &str| LegacyExecutionStepInput {
        step_type: step_type.to_string(),
        label: Some(label.to_string()),
        command: command.to_string(),
        ..Default::default()
    };

    let mut commit_push_step = make_step("commit_push", "Commit & Push", "");
    commit_push_step.commit_push_config = Some(CommitPushStepConfig {
        message_template: "{task.key}: {ai_summary}".to_string(),
        summary_prompt: None,
        agent: "local".to_string(),
        model: None,
        effort: None,
    });

    let mut update_pr_step =
        make_step(STEP_TYPE_UPDATE_PR_DESCRIPTION, "Update PR Description", "");
    update_pr_step.update_pr_description_config = Some(UpdatePrDescriptionStepConfig {
        prompt: "Keep PR body accurate.".to_string(),
        agent: "local".to_string(),
        model: None,
        effort: None,
        base_branch: None,
    });

    let pr_cfg = LegacyTaskPrStepConfig {
        base: CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "## Summary\n{summary}".to_string(),
            prompt: "Summarize".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
        },
        review_sub_workflow: vec![
            make_step("script", "Apply Fix", "printf 'review-fix\\n' >> app.txt"),
            commit_push_step,
            update_pr_step,
        ],
        ..Default::default()
    };
    {
        let guard = conn.lock().unwrap();
        upsert_task_step_with_config(
            &guard,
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
    }

    let (tx, rx) = mpsc::channel();
    let sink = Arc::new(RecordingWorkflowSink::new(tx));
    let llm = Arc::new(RecordingLlm {
        raw_prompts: Mutex::new(Vec::new()),
    });
    let mcp = Arc::new(RealGithubRestMcpBridge {
        conn: Arc::clone(&conn),
        http: reqwest::Client::new(),
        endpoints,
        rt: tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap(),
    });
    let runner = WorkflowRunner {
        repo: Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn))),
        events: Arc::clone(&sink) as Arc<dyn WorkflowEventSink>,
        log_flusher: None,
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::clone(&llm) as Arc<dyn LlmCompleter>,
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp,
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    // 1. Trigger review sub-workflow
    assert!(
        runner
            .start_pr_review_sub_workflow(
                task.id,
                PrReviewStepConfig {
                    parent_step_key: String::new(),
                    github_review_id: 700,
                    review_type: REVIEW_TYPE_REQUEST_CHANGES.to_string(),
                    reviewer_login: "alice".to_string(),
                    review_body: "Update readme & app".to_string(),
                    comments: Vec::new(),
                    comment_count: 0,
                    submitted_at: None,
                    html_url: None,
                },
            )
            .unwrap()
    );
    let wait_with_logs = |target_key: &str| {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        let mut seen = Vec::new();
        loop {
            let now = std::time::Instant::now();
            if now >= deadline {
                let guard = conn.lock().unwrap();
                let steps = list_task_steps(&guard, task.id).unwrap();
                panic!(
                    "timed out waiting for '{target_key}'; seen={seen:?}; steps={:#?}",
                    steps
                        .iter()
                        .map(|s| (&s.step_key, &s.status, &s.logs))
                        .collect::<Vec<_>>()
                );
            }
            match rx.recv_timeout(deadline - now) {
                Ok((key, status)) => {
                    seen.push((key.clone(), status.clone()));
                    if key == target_key && status == "completed" {
                        return;
                    }
                    if status == "failed" {
                        let guard = conn.lock().unwrap();
                        let steps = list_task_steps(&guard, task.id).unwrap();
                        panic!(
                            "step '{key}' failed while waiting for '{target_key}'; steps={:#?}",
                            steps
                                .iter()
                                .map(|s| (&s.step_key, &s.status, &s.logs))
                                .collect::<Vec<_>>()
                        );
                    }
                }
                Err(e) => {
                    let guard = conn.lock().unwrap();
                    let steps = list_task_steps(&guard, task.id).unwrap();
                    panic!(
                        "channel error waiting for '{target_key}': {e}; seen={seen:?}; steps={:#?}",
                        steps
                            .iter()
                            .map(|s| (&s.step_key, &s.status, &s.logs))
                            .collect::<Vec<_>>()
                    );
                }
            }
        }
    };
    wait_with_logs("review_700_step_3");

    assert_eq!(
        *pr_body_state.lock().unwrap(),
        "## Summary\nUpdated PR description pass #1"
    );
    {
        let prompts = llm.raw_prompts.lock().unwrap();
        assert_eq!(prompts.len(), 1);
        assert!(prompts[0].contains("Initial PR description"));
        assert!(prompts[0].contains("REV-20: apply requested PR changes"));
        assert!(prompts[0].contains("+review-fix"));
    }

    {
        let reqs = http_requests.lock().unwrap();
        assert_eq!(reqs.len(), 2);
        assert_eq!(reqs[0].0, "GET");
        assert_eq!(reqs[1].0, "PATCH");
    }
    {
        let guard = conn.lock().unwrap();
        let review_step = get_task_step(&guard, task.id, "review_700_step_3")
            .unwrap()
            .unwrap();
        assert_eq!(review_step.status, "completed");
        assert!(
            review_step
                .logs
                .contains("Updated Pull Request description: https://github.com/acme/web/pull/20")
        );
    }
}

#[test]
fn reconciled_interrupted_steps_reconstruct_and_retry_end_to_end() {
    let dir = tempdir().unwrap();
    let repo_dir = dir.path().join("repo");
    fs::create_dir_all(&repo_dir).unwrap();

    let db_path = dir.path().join("reconcile_retry.db");
    let mut raw_conn = Connection::open(&db_path).unwrap();
    init_schema(&raw_conn).unwrap();

    let proj = add_project(&raw_conn, repo_dir.to_str().unwrap()).unwrap();
    let task = create_task(
        &raw_conn,
        &NewTask {
            project_id: proj.id,
            issue_provider: "github",
            issue_repo: Some("acme/web"),
            issue_key: "#128",
            issue_summary: "Retry reconciled steps",
            issue_status: Some("open"),
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "desc",
            issue_url: None,
            worktree_name: "gh-128",
            worktree_path: repo_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();

    // Seed interrupted project_setup, main workflow, sidekicks, and queued review/manual branches.
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "project_setup",
        "script",
        "Project setup",
        klingkrunk_core::domains::tasks::STEP_STATUS_IN_PROGRESS,
        Some("pnpm install"),
        "Installing...\n",
        None,
        true,
        false,
    )
    .unwrap();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "workflow_step_1",
        "script",
        "Step 1",
        klingkrunk_core::domains::tasks::STEP_STATUS_COMPLETED,
        Some("echo step1"),
        "step1\n",
        None,
        true,
        true,
    )
    .unwrap();
    let slack_cfg = serde_json::json!({
        "channel_id": "C_DEV",
        "message_template": "Completed {{step_title}}",
        "parent_step_key": "workflow_step_1"
    })
    .to_string();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "workflow_step_1_notify",
        "slack_notification",
        "Slack -> #dev",
        klingkrunk_core::domains::tasks::STEP_STATUS_IN_PROGRESS,
        Some("C_DEV"),
        "",
        Some(&slack_cfg),
        true,
        false,
    )
    .unwrap();
    let issue_cfg = serde_json::json!({
        "status": "In Review",
        "assign_to_me": false,
        "skip_if_failed": false,
        "status_condition": "",
        "parent_step_key": "workflow_step_1"
    })
    .to_string();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "workflow_step_1_issue_update",
        "issue_update",
        "Update issue -> In Review",
        klingkrunk_core::domains::tasks::STEP_STATUS_IN_PROGRESS,
        Some("In Review"),
        "",
        Some(&issue_cfg),
        true,
        false,
    )
    .unwrap();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "workflow_step_2",
        "script",
        "Step 2",
        klingkrunk_core::domains::tasks::STEP_STATUS_IN_PROGRESS,
        Some("echo recovered_main"),
        "partial\n",
        None,
        true,
        false,
    )
    .unwrap();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "workflow_step_3",
        "script",
        "Step 3",
        klingkrunk_core::domains::tasks::STEP_STATUS_PENDING,
        Some("echo downstream_main"),
        "",
        None,
        false,
        false,
    )
    .unwrap();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "review_99_step_0",
        klingkrunk_core::domains::workflows::STEP_TYPE_PR_REVIEW,
        "PR Review",
        klingkrunk_core::domains::tasks::STEP_STATUS_COMPLETED,
        Some("Review"),
        "",
        None,
        true,
        true,
    )
    .unwrap();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "review_99_step_1",
        "script",
        "Review check",
        klingkrunk_core::domains::tasks::STEP_STATUS_PENDING,
        Some("echo recovered_review"),
        "",
        None,
        false,
        false,
    )
    .unwrap();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "conflict_5_step_0",
        klingkrunk_core::domains::workflows::STEP_TYPE_PR_CONFLICT,
        "Conflict run",
        klingkrunk_core::domains::tasks::STEP_STATUS_COMPLETED,
        Some("Conflict"),
        "",
        None,
        true,
        true,
    )
    .unwrap();
    upsert_task_step_with_config(
        &raw_conn,
        task.id,
        "conflict_5_step_1",
        "script",
        "Conflict check",
        klingkrunk_core::domains::tasks::STEP_STATUS_PENDING,
        Some("echo recovered_conflict"),
        "",
        None,
        false,
        false,
    )
    .unwrap();

    // Run startup reconciliation as app restart does.
    let summary =
        klingkrunk_core::domains::tasks::reconcile_interrupted_task_steps(&mut raw_conn).unwrap();
    assert_eq!(summary.in_progress_reconciled, 4);
    assert_eq!(summary.queued_sub_workflows_reconciled, 2);
    assert!(
        !klingkrunk_core::domains::tasks::get_task(&raw_conn, task.id)
            .unwrap()
            .unwrap()
            .has_in_progress_step
    );

    // Verify retry reconstruction from reconciled SQLite rows.
    let reconciled_steps = list_task_steps(&raw_conn, task.id).unwrap();
    let main_reconstructed =
        reconstruct_retry_workflow_steps(&reconciled_steps, Some("workflow_step_2")).unwrap();
    assert_eq!(main_reconstructed.len(), 2);
    assert_eq!(main_reconstructed[0].command, "echo recovered_main");
    assert_eq!(main_reconstructed[1].command, "echo downstream_main");

    let review_reconstructed =
        reconstruct_retry_workflow_steps(&reconciled_steps, Some("review_99_step_1")).unwrap();
    assert_eq!(review_reconstructed.len(), 1);
    assert_eq!(review_reconstructed[0].command, "echo recovered_review");

    let conflict_reconstructed =
        reconstruct_retry_workflow_steps(&reconciled_steps, Some("conflict_5_step_1")).unwrap();
    assert_eq!(conflict_reconstructed.len(), 1);
    assert_eq!(conflict_reconstructed[0].command, "echo recovered_conflict");

    // Wire WorkflowRunner to execute retries end-to-end.
    let conn = Arc::new(Mutex::new(raw_conn));
    let (notify_tx, notify_rx) = mpsc::channel();
    let events = Arc::new(RecordingWorkflowSink::new(notify_tx));
    let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
    let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
    let mcp = Arc::new(FailingSlackMcpBridge::new());

    let runner = WorkflowRunner {
        repo: Arc::clone(&repo),
        events: Arc::clone(&events) as Arc<dyn WorkflowEventSink>,
        log_flusher: Some(Arc::clone(&flusher)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::clone(&mcp) as Arc<dyn WorkflowMcpBridge>,
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    let wait_for_status = |target_key: &str, target_status: &str| {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while std::time::Instant::now() < deadline {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            match notify_rx.recv_timeout(remaining) {
                Ok((k, s)) if k == target_key && s == target_status => return,
                Ok(_) => continue,
                Err(e) => panic!("timed out waiting for {target_key} -> {target_status}: {e}"),
            }
        }
        panic!("timed out waiting for {target_key} -> {target_status}");
    };

    // 1. Retry reconciled main workflow from workflow_step_2.
    runner
        .retry_workflow_steps(
            task.id,
            repo_dir.to_str().unwrap().to_string(),
            Some("workflow_step_2".to_string()),
        )
        .unwrap();
    wait_for_status("workflow_step_3", "completed");

    // 2. Retry reconciled queued PR review branch.
    runner
        .retry_workflow_steps(
            task.id,
            repo_dir.to_str().unwrap().to_string(),
            Some("review_99_step_1".to_string()),
        )
        .unwrap();
    wait_for_status("review_99_step_1", "completed");

    // 3. Retry reconciled queued conflict sub-workflow branch.
    runner
        .retry_workflow_steps(
            task.id,
            repo_dir.to_str().unwrap().to_string(),
            Some("conflict_5_step_1".to_string()),
        )
        .unwrap();
    wait_for_status("conflict_5_step_1", "completed");

    // 4. Rerun reconciled project_setup (skips cleanly without package.json).
    let setup_step = runner
        .start_project_setup(task.id, repo_dir.to_str().unwrap().to_string())
        .unwrap();
    assert_eq!(setup_step.status, "skipped");

    // 5. Retry reconciled Slack notification sidekick using persisted config_json.
    runner
        .retry_slack_notification(task.id, "workflow_step_1_notify".to_string())
        .unwrap();
    wait_for_status("workflow_step_1_notify", "failed");
    assert_eq!(mcp.slack_calls.lock().unwrap().len(), 1);

    // 6. Retry reconciled issue_update sidekick using persisted config_json.
    runner
        .retry_issue_update(task.id, "workflow_step_1_issue_update".to_string())
        .unwrap();
    wait_for_status("workflow_step_1_issue_update", "completed");

    flusher.shutdown();

    let guard = conn.lock().unwrap();
    let step2 = get_task_step(&guard, task.id, "workflow_step_2")
        .unwrap()
        .unwrap();
    assert_eq!(step2.status, "completed");
    assert!(step2.logs.contains("recovered_main"));

    let step3 = get_task_step(&guard, task.id, "workflow_step_3")
        .unwrap()
        .unwrap();
    assert_eq!(step3.status, "completed");
    assert!(step3.logs.contains("downstream_main"));

    let review1 = get_task_step(&guard, task.id, "review_99_step_1")
        .unwrap()
        .unwrap();
    assert_eq!(review1.status, "completed");
    assert!(review1.logs.contains("recovered_review"));

    let conflict1 = get_task_step(&guard, task.id, "conflict_5_step_1")
        .unwrap()
        .unwrap();
    assert_eq!(conflict1.status, "completed");
    assert!(conflict1.logs.contains("recovered_conflict"));
}

#[test]
fn runtime_failure_sub_workflow_retries_script_exposes_output_and_enforces_limits() {
    use klingkrunk_core::domains::workflows::{
        AiAgentConfig, FailureSubWorkflowStepConfig, MakefileStepConfig,
    };
    use klingkrunk_core::workflow_runner::{
        LegacyExecutionStepInput, build_failure_sub_workflow_execution_steps,
        run_ai_agent_step_with_binary,
    };
    use std::os::unix::fs::PermissionsExt;

    enable_hermetic_git_for_process();
    let base = tempdir().unwrap();
    let repo_dir = base.path().join("failure-loop-repo");
    fs::create_dir_all(&repo_dir).unwrap();
    git_hermetic(&repo_dir, &["init", "-b", "main"]);
    git_hermetic(&repo_dir, &["config", "user.name", "Tester"]);
    git_hermetic(&repo_dir, &["config", "user.email", "tester@example.com"]);
    fs::write(repo_dir.join("README.md"), "# Failure Loop Test\n").unwrap();
    git_hermetic(&repo_dir, &["add", "."]);
    git_hermetic(&repo_dir, &["commit", "-m", "init"]);

    let make_input = |step_type: &str, label: &str, command: &str| LegacyExecutionStepInput {
        step_type: step_type.to_string(),
        label: Some(label.to_string()),
        command: command.to_string(),
        ..Default::default()
    };

    // Scenario 1: Script fails twice, failure sub-workflow fixes on try 2, try count displays 2,
    // automatic retry #2 succeeds, and downstream step runs.
    let conn1 = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
    {
        let guard = conn1.lock().unwrap();
        init_schema(&guard).unwrap();
    }
    let repo1: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn1)));
    let (tx1, rx1) = mpsc::channel::<(String, String)>();
    let sink1 = Arc::new(RecordingWorkflowSink::new(tx1));
    let flusher1 = Arc::new(StepLogFlusher::new(Arc::clone(&repo1)));
    let fix_flag = repo_dir.join("fixed.flag");
    let try_counter = repo_dir.join("try_counter.txt");

    let runner1 = WorkflowRunner {
        repo: repo1,
        events: sink1,
        log_flusher: Some(Arc::clone(&flusher1)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(FailingSlackMcpBridge::new()),
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    let task1 = {
        let guard = conn1.lock().unwrap();
        let proj = add_project(&guard, repo_dir.to_str().unwrap()).unwrap();
        create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#138",
                issue_summary: "Fix failing build",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "Build fails until flag exists",
                issue_url: None,
                worktree_name: "feat/gh-138",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
    };

    let fix_script = make_input(
        "script",
        "Auto Fix Script",
        &format!(
            "echo try >> '{}'; if [ \"$(wc -l < '{}')\" -ge 2 ]; then touch '{}'; fi",
            try_counter.display(),
            try_counter.display(),
            fix_flag.display()
        ),
    );

    let steps1 = vec![
        WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "script".to_string(),
            title: "Build Check".to_string(),
            command: format!(
                "if [ ! -f '{}' ]; then echo 'MISSING_FIX_FLAG' >&2; exit 3; fi; echo 'BUILD_OK'",
                fix_flag.display()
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
            retry_limit: 3,
            failure_sub_workflow: vec![fix_script],
        },
        make_shell_step(
            "workflow_step_2",
            "After Fix",
            "echo 'AFTER_FIX_DONE'",
            None,
        ),
    ];

    runner1
        .start_workflow_steps(task1.id, repo_dir.to_str().unwrap().to_string(), steps1)
        .unwrap();
    wait_for_step_terminal_status(&rx1, "workflow_step_2", "completed");
    flusher1.shutdown();

    {
        let guard = conn1.lock().unwrap();
        let s1 = get_task_step(&guard, task1.id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(s1.status, "completed");
        assert!(s1.logs.contains("BUILD_OK"));

        let entry = get_task_step(&guard, task1.id, "failure_workflow_step_1_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(entry.status, "completed");
        assert_eq!(entry.subtitle.as_deref(), Some("Try 2 of 3"));
        let entry_cfg: FailureSubWorkflowStepConfig =
            serde_json::from_str(entry.config_json.as_deref().unwrap()).unwrap();
        assert_eq!(entry_cfg.try_count, 2);
        assert_eq!(entry_cfg.retry_limit, 3);
        assert!(entry_cfg.script_output.contains("MISSING_FIX_FLAG"));

        let sub1 = get_task_step(&guard, task1.id, "failure_workflow_step_1_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(sub1.status, "completed");

        let s2 = get_task_step(&guard, task1.id, "workflow_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(s2.status, "completed");
        assert!(s2.logs.contains("AFTER_FIX_DONE"));
    }

    // Scenario 1b: Verify AI Agent step inside failure sub-workflow receives rendered {script_output}.
    let fake_claude = base.path().join("fake_claude");
    let captured_prompt_file = base.path().join("captured_prompt.txt");
    fs::write(
        &fake_claude,
        format!(
            "#!/bin/sh\nprintf '%s' \"$*\" > '{}'\nprintf '%s\\n' '{{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"Fixed\\n<EXIT_ENVELOPE>{{\\\"requires_approval\\\":\\\"no\\\",\\\"approval_request\\\":\\\"\\\",\\\"summary\\\":\\\"Fixed\\\",\\\"code_was_modified\\\":\\\"yes\\\"}}</EXIT_ENVELOPE>\"}}'\n",
            captured_prompt_file.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&fake_claude, fs::Permissions::from_mode(0o755)).unwrap();

    let mut ai_fix = make_input("ai_agent", "AI Fix Failure", "");
    ai_fix.config = Some(AiAgentConfig {
        agent: "claude".to_string(),
        model: None,
        effort: None,
        permission_mode: "default".to_string(),
        sandbox: false,
        interactive: false,
        prompt: "Fix {task.key} failure:\n{script_output}".to_string(),
    });
    let built_sub = build_failure_sub_workflow_execution_steps(
        "workflow_step_1",
        &task1,
        "error[E0425]: missing symbol",
        &[ai_fix],
    );
    assert_eq!(built_sub.len(), 1);
    {
        let guard = conn1.lock().unwrap();
        upsert_task_step_with_config(
            &guard,
            task1.id,
            &built_sub[0].step_key,
            &built_sub[0].step_type,
            &built_sub[0].title,
            "in_progress",
            Some(&built_sub[0].command),
            "",
            None,
            true,
            false,
        )
        .unwrap();
    }
    let ai_cfg = built_sub[0].agent_config.as_ref().unwrap();
    assert!(run_ai_agent_step_with_binary(
        &runner1,
        task1.id,
        &built_sub[0],
        repo_dir.to_str().unwrap(),
        ai_cfg,
        &fake_claude,
    ));
    let cli_args = fs::read_to_string(&captured_prompt_file).unwrap();
    assert!(cli_args.contains("Fix {task.key} failure:\nerror[E0425]: missing symbol"));

    // Scenario 2: Failure sub-workflow fails -> marks script step as failed and stops workflow.
    let conn2 = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
    {
        let guard = conn2.lock().unwrap();
        init_schema(&guard).unwrap();
    }
    let repo2: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn2)));
    let (tx2, rx2) = mpsc::channel::<(String, String)>();
    let sink2 = Arc::new(RecordingWorkflowSink::new(tx2));
    let flusher2 = Arc::new(StepLogFlusher::new(Arc::clone(&repo2)));
    let runner2 = WorkflowRunner {
        repo: repo2,
        events: sink2,
        log_flusher: Some(Arc::clone(&flusher2)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(FailingSlackMcpBridge::new()),
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };
    let task2 = {
        let guard = conn2.lock().unwrap();
        let proj = add_project(&guard, repo_dir.to_str().unwrap()).unwrap();
        create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#139",
                issue_summary: "Sub-workflow fails",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "feat/gh-139",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
    };

    let failing_sub = make_input("script", "Failing Sub Step", "echo sub_boom >&2; exit 4");
    let steps2 = vec![
        WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "script".to_string(),
            title: "Main Script".to_string(),
            command: "echo main_fail >&2; exit 1".to_string(),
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
            failure_sub_workflow: vec![failing_sub],
        },
        make_shell_step("workflow_step_2", "Must Stay Pending", "echo nope", None),
    ];
    runner2
        .start_workflow_steps(task2.id, repo_dir.to_str().unwrap().to_string(), steps2)
        .unwrap();
    wait_for_step_terminal_status(&rx2, "workflow_step_1", "failed");
    flusher2.shutdown();

    {
        let guard = conn2.lock().unwrap();
        let s1 = get_task_step(&guard, task2.id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(s1.status, "failed");
        let entry = get_task_step(&guard, task2.id, "failure_workflow_step_1_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(entry.status, "failed");
        assert_eq!(entry.subtitle.as_deref(), Some("Try 1 of 3"));
        let sub1 = get_task_step(&guard, task2.id, "failure_workflow_step_1_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(sub1.status, "failed");
        let s2 = get_task_step(&guard, task2.id, "workflow_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(s2.status, "pending");
    }

    // Scenario 3: Makefile step reaches configured loop limit (2), marks failed, and stops workflow.
    fs::write(
        repo_dir.join("Makefile"),
        "check:\n\t@echo \"make_err\" >&2\n\t@exit 2\n",
    )
    .unwrap();
    let conn3 = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
    {
        let guard = conn3.lock().unwrap();
        init_schema(&guard).unwrap();
    }
    let repo3: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn3)));
    let (tx3, rx3) = mpsc::channel::<(String, String)>();
    let sink3 = Arc::new(RecordingWorkflowSink::new(tx3));
    let flusher3 = Arc::new(StepLogFlusher::new(Arc::clone(&repo3)));
    let runner3 = WorkflowRunner {
        repo: repo3,
        events: sink3,
        log_flusher: Some(Arc::clone(&flusher3)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(FailingSlackMcpBridge::new()),
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };
    let task3 = {
        let guard = conn3.lock().unwrap();
        let proj = add_project(&guard, repo_dir.to_str().unwrap()).unwrap();
        create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#140",
                issue_summary: "Makefile limit",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "feat/gh-140",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
    };

    let sub_ok_step = make_input("script", "Fix Attempt", "echo trying_fix");
    let steps3 = vec![
        WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "makefile".to_string(),
            title: "Make Check".to_string(),
            command: "make check".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: Some(MakefileStepConfig {
                makefile_path: "Makefile".to_string(),
                target: "check".to_string(),
                args: String::new(),
            }),
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: 2,
            failure_sub_workflow: vec![sub_ok_step],
        },
        make_shell_step("workflow_step_2", "Must Not Run", "echo nope", None),
    ];
    runner3
        .start_workflow_steps(task3.id, repo_dir.to_str().unwrap().to_string(), steps3)
        .unwrap();
    wait_for_step_terminal_status(&rx3, "workflow_step_1", "failed");
    flusher3.shutdown();

    {
        let guard = conn3.lock().unwrap();
        let s1 = get_task_step(&guard, task3.id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(s1.status, "failed");
        let entry = get_task_step(&guard, task3.id, "failure_workflow_step_1_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(entry.status, "completed");
        assert_eq!(entry.subtitle.as_deref(), Some("Try 2 of 2"));
        let entry_cfg: FailureSubWorkflowStepConfig =
            serde_json::from_str(entry.config_json.as_deref().unwrap()).unwrap();
        assert_eq!(entry_cfg.try_count, 2);
        assert!(entry_cfg.script_output.contains("make_err"));
        let s2 = get_task_step(&guard, task3.id, "workflow_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(s2.status, "pending");
    }
}

#[test]
fn standalone_issue_update_workflow_execution_and_retry_end_to_end() {
    use klingkrunk_core::domains::projects::add_project;
    use klingkrunk_core::domains::tasks::{
        STEP_STATUS_COMPLETED, STEP_STATUS_FAILED, STEP_STATUS_PENDING, STEP_STATUS_SKIPPED,
        create_task, get_task_step,
    };
    use klingkrunk_core::domains::workflows::{
        IssueUpdateConfig, STEP_TYPE_ISSUE_UPDATE, WorkflowGraphInput, WorkflowNodeInput,
        create_workflow,
    };
    use klingkrunk_core::workflow_runner::{
        SqliteWorkflowRepo, StepLogFlusher, WorkflowExecutionStep, WorkflowRepo, WorkflowRunner,
    };

    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("repo");
    fs::create_dir_all(&repo_dir).unwrap();

    let raw_conn = Connection::open_in_memory().unwrap();
    init_schema(&raw_conn).unwrap();
    let project = add_project(&raw_conn, repo_dir.to_str().unwrap()).unwrap();

    let workflow = create_workflow(
        &raw_conn,
        project.id,
        "Standalone Issue Update Flow",
        true,
        "feat/{key}",
        None,
        &WorkflowGraphInput::from_linear_nodes(vec![
            WorkflowNodeInput::script("checks", Some("Run checks"), "echo ok"),
            WorkflowNodeInput {
                node_key: "skip_failed".to_string(),
                node_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
                label: Some("Skip when failed".to_string()),
                issue_update: Some(IssueUpdateConfig {
                    status: "Todo".to_string(),
                    assign_to_me: false,
                    skip_if_failed: false,
                    status_condition: "failed".to_string(),
                }),
                ..WorkflowNodeInput::default()
            },
            WorkflowNodeInput {
                node_key: "in_review".to_string(),
                node_type: STEP_TYPE_ISSUE_UPDATE.to_string(),
                label: Some("Move to In Review".to_string()),
                issue_update: Some(IssueUpdateConfig {
                    status: "In Review".to_string(),
                    assign_to_me: true,
                    skip_if_failed: false,
                    status_condition: String::new(),
                }),
                ..WorkflowNodeInput::default()
            },
            WorkflowNodeInput::script("final", Some("Final step"), "echo done"),
        ]),
    )
    .unwrap();

    let task = create_task(
        &raw_conn,
        &NewTask {
            project_id: project.id,
            issue_provider: "jira",
            issue_repo: None,
            issue_key: "SF-137",
            issue_summary: "Standalone issue update",
            issue_status: Some("To Do"),
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
            worktree_name: "wt-137",
            worktree_path: repo_dir.to_str().unwrap(),
            base_branch: None,
            additional_context: None,
        },
    )
    .unwrap();

    let exec_steps: Vec<WorkflowExecutionStep> = workflow
        .nodes
        .into_iter()
        .filter(|n| !n.node_type.is_start() && !n.node_type.is_end())
        .enumerate()
        .map(|(idx, node)| WorkflowExecutionStep {
            step_key: format!("workflow_step_{}", idx + 1),
            step_type: node.node_type.as_str().to_string(),
            title: node.label.unwrap_or_else(|| node.command.clone()),
            command: node.command,
            agent_config: node.config,
            github_config: node.github_config,
            commit_push_config: node.commit_push_config,
            create_pr_config: node.create_pr_config,
            update_pr_description_config: node.update_pr_description_config,
            js_script_config: node.js_script_config,
            js_install_config: node.js_install_config,
            makefile_config: node.makefile_config,
            mergeability_check_config: None,
            slack_notification: node.slack_notification,
            issue_update: node.issue_update,
            retry_limit: node
                .retry_limit
                .unwrap_or(klingkrunk_core::domains::workflows::DEFAULT_SCRIPT_RETRY_LIMIT),
            failure_sub_workflow: Vec::new(),
        })
        .collect();

    struct ToggleIssueMcp {
        should_fail: Mutex<bool>,
    }
    impl WorkflowMcpBridge for ToggleIssueMcp {
        fn call_github_tool(
            &self,
            _project_id: i64,
            _tool_name: &str,
            _arguments: serde_json::Value,
        ) -> Result<serde_json::Value, String> {
            unreachable!()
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
            unreachable!()
        }
        fn get_pull_request_metadata(
            &self,
            _project_id: i64,
            _owner: &str,
            _repo: &str,
            _pull_number: u64,
        ) -> Result<klingkrunk_core::domains::pull_requests::GithubPullRequestMetadata, String>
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
            unreachable!()
        }
        fn update_issue(
            &self,
            _project_id: i64,
            issue_source: &str,
            issue_key: &str,
            _issue_url: Option<&str>,
            target_status: &str,
            assign_to_me: bool,
        ) -> Result<klingkrunk_core::domains::issues::IssueUpdateOutcome, String> {
            if *self.should_fail.lock().unwrap() {
                return Err("Jira 503 Unavailable".to_string());
            }
            Ok(klingkrunk_core::domains::issues::IssueUpdateOutcome {
                provider: issue_source.to_string(),
                issue_key: issue_key.to_string(),
                status: target_status.to_string(),
                assigned_user: if assign_to_me {
                    Some("alice".to_string())
                } else {
                    None
                },
                details: format!("Updated {issue_key} to {target_status}"),
            })
        }
    }

    let conn = Arc::new(Mutex::new(raw_conn));
    let (notify_tx, notify_rx) = mpsc::channel();
    let events = Arc::new(RecordingWorkflowSink::new(notify_tx));
    let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
    let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
    let mcp = Arc::new(ToggleIssueMcp {
        should_fail: Mutex::new(true),
    });

    let runner = WorkflowRunner {
        repo: Arc::clone(&repo),
        events: Arc::clone(&events) as Arc<dyn WorkflowEventSink>,
        log_flusher: Some(Arc::clone(&flusher)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::clone(&mcp) as Arc<dyn WorkflowMcpBridge>,
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    let wait_for_status = |target_key: &str, target_status: &str| {
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while std::time::Instant::now() < deadline {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            match notify_rx.recv_timeout(remaining) {
                Ok((k, s)) if k == target_key && s == target_status => return,
                Ok(_) => continue,
                Err(e) => panic!("timed out waiting for {target_key} -> {target_status}: {e}"),
            }
        }
        panic!("timed out waiting for {target_key} -> {target_status}");
    };

    runner
        .start_workflow_steps(task.id, repo_dir.to_str().unwrap().to_string(), exec_steps)
        .unwrap();
    wait_for_status("workflow_step_3", STEP_STATUS_FAILED);

    {
        let guard = conn.lock().unwrap();
        assert_eq!(
            get_task_step(&guard, task.id, "workflow_step_2")
                .unwrap()
                .unwrap()
                .status,
            STEP_STATUS_SKIPPED
        );
        assert_eq!(
            get_task_step(&guard, task.id, "workflow_step_4")
                .unwrap()
                .unwrap()
                .status,
            STEP_STATUS_PENDING
        );
    }

    // Retry standalone step via retry_issue_update and verify it completes.
    *mcp.should_fail.lock().unwrap() = false;
    runner
        .retry_issue_update(task.id, "workflow_step_3".to_string())
        .unwrap();
    wait_for_status("workflow_step_3", STEP_STATUS_COMPLETED);

    // Retry workflow from workflow_step_3 and verify downstream step 4 completes.
    runner
        .retry_workflow_steps(
            task.id,
            repo_dir.to_str().unwrap().to_string(),
            Some("workflow_step_3".to_string()),
        )
        .unwrap();
    wait_for_status("workflow_step_4", STEP_STATUS_COMPLETED);

    flusher.shutdown();

    let guard = conn.lock().unwrap();
    assert_eq!(
        get_task_step(&guard, task.id, "workflow_step_3")
            .unwrap()
            .unwrap()
            .subtitle
            .as_deref(),
        Some("In Review · alice")
    );
}

#[test]
fn workflow_blackboard_persists_multi_step_outputs_and_reloads_across_restart() {
    use klingkrunk_core::domains::tasks::{
        NewTask, STEP_STATUS_COMPLETED, STEP_STATUS_FAILED, create_task, get_task_blackboard,
    };
    use klingkrunk_core::workflow_runner::{
        Blackboard, ReviewExecutionQueue, SqliteWorkflowRepo, StepLogFlusher,
        WorkflowExecutionStep, WorkflowRepo, WorkflowRunner,
    };

    enable_hermetic_git_for_process();
    let tmp = tempdir().unwrap();
    let db_path = tmp.path().join("blackboard-runtime.db");
    let repo_dir = tmp.path().join("xyz");
    fs::create_dir_all(&repo_dir).unwrap();

    // Initialize a hermetic git repo with an origin remote and feature branch.
    git_hermetic(&repo_dir, &["init", "-b", "feat/SF-42"]);
    git_hermetic(&repo_dir, &["config", "user.email", "test@example.com"]);
    git_hermetic(&repo_dir, &["config", "user.name", "Test User"]);
    git_hermetic(
        &repo_dir,
        &[
            "remote",
            "add",
            "origin",
            "https://github.com/owner/repo.git",
        ],
    );
    fs::write(repo_dir.join("README.md"), "hello\n").unwrap();
    git_hermetic(&repo_dir, &["add", "."]);
    git_hermetic(&repo_dir, &["commit", "-m", "init"]);

    let make_script_step = |step_key: &str, title: &str, command: &str| WorkflowExecutionStep {
        step_key: step_key.to_string(),
        step_type: "script".to_string(),
        title: title.to_string(),
        command: command.to_string(),
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        mergeability_check_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        slack_notification: None,
        issue_update: None,
        retry_limit: 0,
        failure_sub_workflow: Vec::new(),
    };

    let task_id = {
        let raw_conn = Connection::open(&db_path).unwrap();
        init_schema(&raw_conn).unwrap();
        let project = add_project(&raw_conn, repo_dir.to_str().unwrap()).unwrap();
        let task = create_task(
            &raw_conn,
            &NewTask {
                project_id: project.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-42",
                issue_summary: "Fix login timeout",
                issue_status: Some("In Progress"),
                issue_priority: Some("High"),
                issue_type: Some("Bug"),
                issue_assignee: Some("Ada"),
                issue_description: "Detailed issue description",
                issue_url: Some("https://acme.atlassian.net/browse/SF-42"),
                worktree_name: "feat/SF-42",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: Some("Check auth middleware"),
            },
        )
        .unwrap();

        let conn = Arc::new(Mutex::new(raw_conn));
        let (notify_tx, notify_rx) = mpsc::channel();
        let events = Arc::new(RecordingWorkflowSink::new(notify_tx));
        let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
        let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
        let runner = WorkflowRunner {
            repo: Arc::clone(&repo),
            events: Arc::clone(&events) as Arc<dyn WorkflowEventSink>,
            log_flusher: Some(Arc::clone(&flusher)),
            terminal: Arc::new(NoopTerminalSpawner),
            llm: Arc::new(NoopLlmCompleter),
            pr_refresh: Arc::new(NoopPrRefresh),
            mcp: Arc::new(FailingSlackMcpBridge::new()),
            hooks: Arc::new(NoopClaudeHooks),
            review_queue: Arc::new(ReviewExecutionQueue::new()),
            process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
            sleep_inhibitor: None,
        };

        // Run first two steps (step 1 succeeds, step 2 fails to simulate interruption before restart).
        let marker = repo_dir.join("resume_ok");
        let step2_cmd = format!(
            "if [ -f '{}' ]; then echo 'second pass ok'; else echo 'boom' && exit 1; fi",
            marker.display()
        );
        let steps = vec![
            make_script_step("workflow_step_1", "Create workflow", "echo 'first output'"),
            make_script_step("workflow_step_2", "Create workflow", &step2_cmd),
            make_script_step("workflow_step_3", "!!!", "echo 'fallback step output'"),
        ];

        runner
            .start_workflow_steps(task.id, repo_dir.to_str().unwrap().to_string(), steps)
            .unwrap();

        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while std::time::Instant::now() < deadline {
            let remaining = deadline.saturating_duration_since(std::time::Instant::now());
            match notify_rx.recv_timeout(remaining) {
                Ok((k, s)) if k == "workflow_step_2" && s == STEP_STATUS_FAILED => break,
                Ok(_) => continue,
                Err(e) => panic!("timed out waiting for workflow_step_2 failure: {e}"),
            }
        }
        flusher.shutdown();

        // Verify blackboard persisted after step 1 before the simulated restart.
        let guard = conn.lock().unwrap();
        let raw_bb = get_task_blackboard(&guard, task.id).unwrap().unwrap();
        let bb = Blackboard::from_json(&raw_bb).unwrap();
        assert_eq!(bb.steps.len(), 1);
        assert!(bb.steps.contains_key("create_workflow_1"));
        assert!(
            bb.steps["create_workflow_1"]
                .as_step()
                .unwrap()
                .output
                .contains("first output")
        );

        task.id
    };

    // Simulate app restart: create a marker so step 2 succeeds, open a brand-new SQLite connection
    // and WorkflowRunner, and resume from the first non-completed step.
    fs::write(repo_dir.join("resume_ok"), "1").unwrap();
    let reopened = Connection::open(&db_path).unwrap();
    init_schema(&reopened).unwrap();
    let conn2 = Arc::new(Mutex::new(reopened));
    let (notify_tx2, notify_rx2) = mpsc::channel();
    let events2 = Arc::new(RecordingWorkflowSink::new(notify_tx2));
    let repo2: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn2)));
    let flusher2 = Arc::new(StepLogFlusher::new(Arc::clone(&repo2)));
    let runner2 = WorkflowRunner {
        repo: Arc::clone(&repo2),
        events: Arc::clone(&events2) as Arc<dyn WorkflowEventSink>,
        log_flusher: Some(Arc::clone(&flusher2)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(FailingSlackMcpBridge::new()),
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    runner2
        .retry_workflow_steps(task_id, repo_dir.to_str().unwrap().to_string(), None)
        .unwrap();

    let deadline = std::time::Instant::now() + Duration::from_secs(10);
    while std::time::Instant::now() < deadline {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        match notify_rx2.recv_timeout(remaining) {
            Ok((k, s)) if k == "workflow_step_3" && s == STEP_STATUS_COMPLETED => break,
            Ok(_) => continue,
            Err(e) => panic!("timed out waiting for workflow_step_3 completion: {e}"),
        }
    }
    flusher2.shutdown();

    // Reload directly from SQLite and verify workflow, task, and all accumulated steps.
    let guard = conn2.lock().unwrap();
    let raw_bb = get_task_blackboard(&guard, task_id).unwrap().unwrap();
    let bb = Blackboard::from_json(&raw_bb).unwrap();

    assert_eq!(bb.workflow.project, "xyz");
    assert_eq!(bb.workflow.repository, "owner/repo");
    assert_eq!(bb.workflow.branch, "feat/SF-42");
    assert_eq!(bb.workflow.pr_url, "");

    assert_eq!(bb.task.key, "SF-42");
    assert_eq!(bb.task.title, "Fix login timeout");
    assert_eq!(bb.task.description, "Detailed issue description");
    assert_eq!(bb.task.url, "https://acme.atlassian.net/browse/SF-42");
    assert_eq!(bb.task.additional_context, "Check auth middleware");

    assert_eq!(bb.steps.len(), 3);
    assert_eq!(
        bb.steps["create_workflow_1"].as_step().unwrap().name,
        "Create workflow"
    );
    assert!(
        bb.steps["create_workflow_1"]
            .as_step()
            .unwrap()
            .output
            .contains("first output")
    );
    assert_eq!(
        bb.steps["create_workflow_2"].as_step().unwrap().name,
        "Create workflow"
    );
    assert!(
        bb.steps["create_workflow_2"]
            .as_step()
            .unwrap()
            .output
            .contains("second pass ok")
    );
    assert_eq!(bb.steps["step_1"].as_step().unwrap().name, "!!!");
    assert!(
        bb.steps["step_1"]
            .as_step()
            .unwrap()
            .output
            .contains("fallback step output")
    );
}

#[test]
fn orchestrator_runtime_orders_subtasks_runs_sequentially_pauses_resumes_and_archives() {
    use klingkrunk_core::domains::agents::{
        AiAgentProgressEvent, AiAgentRunRequest, AiAgentService,
    };
    use klingkrunk_core::domains::orchestrators::{
        ORCHESTRATOR_STATUS_ARCHIVED, ORCHESTRATOR_STATUS_COMPLETED, ORCHESTRATOR_STATUS_PAUSED,
        SUBTASK_STATUS_ARCHIVED, SUBTASK_STATUS_COMPLETED, SUBTASK_STATUS_FAILED,
        SUBTASK_STATUS_PENDING, StartOrchestratorInput, StartOrchestratorSubtaskInput,
        TaskExecutionState, find_next_pending_subtask, get_orchestrator, initialize_orchestrator,
        list_orchestrators, mark_subtask_running, order_subtasks_with_agent,
        set_orchestrator_ordered_subtasks, sync_orchestrator_for_task,
    };
    use klingkrunk_core::domains::tasks::archive_task;
    use klingkrunk_core::domains::workflows::{
        DEFAULT_SCRIPT_RETRY_LIMIT, WorkflowGraphInput, WorkflowNodeInput, create_workflow,
    };
    use std::sync::atomic::AtomicBool;

    struct StubOrderAgent;
    impl AiAgentService for StubOrderAgent {
        fn id(&self) -> &'static str {
            "claude"
        }

        fn run_prompt(
            &self,
            _req: &AiAgentRunRequest,
            _cancel_flag: &AtomicBool,
            _on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
        ) -> Result<String, String> {
            Ok(r#"{"ordered_keys":["SUB-1","SUB-2"]}"#.to_string())
        }
    }

    struct OrchestratorTestSink {
        inner: RecordingWorkflowSink,
        finished_tx: mpsc::Sender<(i64, bool)>,
    }

    impl WorkflowEventSink for OrchestratorTestSink {
        fn emit_step_updated(&self, event: TaskStepUpdatedEvent) {
            self.inner.emit_step_updated(event);
        }
        fn emit_step_log(&self, event: TaskStepLogEvent) {
            self.inner.emit_step_log(event);
        }
        fn emit_telemetry_updated(&self, telemetry: StepTelemetry) {
            self.inner.emit_telemetry_updated(telemetry);
        }
        fn emit_task_pr_updated(&self, event: TaskPrUpdatedEvent) {
            self.inner.emit_task_pr_updated(event);
        }
        fn emit_agent_terminal(&self, event: TaskAgentTerminalEvent) {
            self.inner.emit_agent_terminal(event);
        }
        fn on_workflow_sequence_finished(&self, task_id: i64, succeeded: bool) {
            let _ = self.finished_tx.send((task_id, succeeded));
        }
    }

    enable_hermetic_git_for_process();
    let dir = tempdir().unwrap();
    let repo_dir = dir.path().join("orch-runtime-repo");
    fs::create_dir_all(&repo_dir).unwrap();
    let git_init = git_command_hermetic(Some(&repo_dir))
        .args(["init"])
        .output()
        .unwrap();
    assert!(git_init.status.success());
    fs::write(repo_dir.join("README.md"), "# orch\n").unwrap();
    git_command_hermetic(Some(&repo_dir))
        .args(["add", "."])
        .output()
        .unwrap();
    git_command_hermetic(Some(&repo_dir))
        .args([
            "-c",
            "user.name=Test",
            "-c",
            "user.email=test@example.com",
            "commit",
            "-m",
            "init",
        ])
        .output()
        .unwrap();

    let conn_raw = Connection::open_in_memory().unwrap();
    init_schema(&conn_raw).unwrap();
    let proj = add_project(&conn_raw, repo_dir.to_str().unwrap()).unwrap();
    let wf = create_workflow(
        &conn_raw,
        proj.id,
        "CI",
        true,
        "{key}",
        None,
        &WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput {
            node_key: "check".to_string(),
            node_type: "script".to_string(),
            label: Some("Check marker".to_string()),
            command: "test -f ready_flag".to_string(),
            retry_limit: Some(serde_json::json!(1)),
            ..WorkflowNodeInput::default()
        }]),
    )
    .unwrap();

    let (orch, _) = initialize_orchestrator(
        &conn_raw,
        &StartOrchestratorInput {
            project_id: proj.id,
            issue_provider: Some("jira".to_string()),
            issue_repo: None,
            key: "EPIC-1".to_string(),
            summary: "Epic task".to_string(),
            status: None,
            priority: None,
            issue_type: None,
            assignee: None,
            description: None,
            url: None,
            subtasks: vec![
                StartOrchestratorSubtaskInput {
                    issue_provider: None,
                    issue_repo: None,
                    key: "SUB-2".to_string(),
                    summary: "Second".to_string(),
                    status: None,
                    priority: None,
                    issue_type: None,
                    assignee: None,
                    description: None,
                    url: None,
                },
                StartOrchestratorSubtaskInput {
                    issue_provider: None,
                    issue_repo: None,
                    key: "SUB-1".to_string(),
                    summary: "First".to_string(),
                    status: None,
                    priority: None,
                    issue_type: None,
                    assignee: None,
                    description: None,
                    url: None,
                },
            ],
        },
    )
    .unwrap();

    let cancel = AtomicBool::new(false);
    let ordered_keys = order_subtasks_with_agent(&StubOrderAgent, &orch, &cancel).unwrap();
    assert_eq!(ordered_keys, vec!["SUB-1", "SUB-2"]);
    set_orchestrator_ordered_subtasks(&conn_raw, orch.id, &ordered_keys).unwrap();

    let conn = Arc::new(Mutex::new(conn_raw));
    let (notify_tx, _notify_rx) = mpsc::channel();
    let (finished_tx, finished_rx) = mpsc::channel();
    let events = Arc::new(OrchestratorTestSink {
        inner: RecordingWorkflowSink::new(notify_tx),
        finished_tx,
    });
    let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
    let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
    let runner = WorkflowRunner {
        repo: Arc::clone(&repo),
        events: events as Arc<dyn WorkflowEventSink>,
        log_flusher: Some(Arc::clone(&flusher)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(FailingSlackMcpBridge::new()),
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    let make_step = || WorkflowExecutionStep {
        step_key: "workflow_step_1".to_string(),
        step_type: "script".to_string(),
        title: "Check marker".to_string(),
        command: "test -f ready_flag".to_string(),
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
        retry_limit: DEFAULT_SCRIPT_RETRY_LIMIT,
        failure_sub_workflow: Vec::new(),
    };

    // Spawn first subtask (without ready_flag -> fails and pauses).
    let (sub1_id, t1_id) = {
        let guard = conn.lock().unwrap();
        let sub1 = find_next_pending_subtask(&guard, orch.id).unwrap().unwrap();
        let t1 = create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SUB-1",
                issue_summary: "First",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "sub-1",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        mark_subtask_running(&guard, sub1.id, t1.id).unwrap();
        (sub1.id, t1.id)
    };
    let _ = wf;
    runner
        .start_workflow_steps(
            t1_id,
            repo_dir.to_str().unwrap().to_string(),
            vec![make_step()],
        )
        .unwrap();

    let (fin_id_1, fin_ok_1) = finished_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(fin_id_1, t1_id);
    assert!(!fin_ok_1);

    {
        let guard = conn.lock().unwrap();
        let sync_fail = sync_orchestrator_for_task(
            &guard,
            t1_id,
            TaskExecutionState::Failed("marker missing".to_string()),
        )
        .unwrap()
        .unwrap();
        assert!(!sync_fail.should_spawn_next);
        assert_eq!(sync_fail.orchestrator.status, ORCHESTRATOR_STATUS_PAUSED);
        assert_eq!(sync_fail.orchestrator.subtasks[0].id, sub1_id);
        assert_eq!(
            sync_fail.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_FAILED
        );
        assert_eq!(
            sync_fail.orchestrator.subtasks[1].status,
            SUBTASK_STATUS_PENDING
        );
        assert_eq!(find_next_pending_subtask(&guard, orch.id).unwrap(), None);
    }

    // Fix the failure and retry t1 -> succeeds, then archiving t1 spawns SUB-2.
    fs::write(repo_dir.join("ready_flag"), "ok").unwrap();
    {
        let guard = conn.lock().unwrap();
        sync_orchestrator_for_task(&guard, t1_id, TaskExecutionState::Running).unwrap();
    }
    runner
        .retry_workflow_steps(t1_id, repo_dir.to_str().unwrap().to_string(), None)
        .unwrap();
    let (fin_id_1_retry, fin_ok_1_retry) =
        finished_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(fin_id_1_retry, t1_id);
    assert!(fin_ok_1_retry);

    let t2_id = {
        let guard = conn.lock().unwrap();
        let sync_ok = sync_orchestrator_for_task(&guard, t1_id, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert!(!sync_ok.should_spawn_next);
        assert_eq!(
            sync_ok.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_COMPLETED
        );
        archive_task(&guard, t1_id).unwrap();
        let sync_arch_1 = sync_orchestrator_for_task(&guard, t1_id, TaskExecutionState::Archived)
            .unwrap()
            .unwrap();
        assert!(sync_arch_1.should_spawn_next);
        assert_eq!(
            sync_arch_1.orchestrator.subtasks[0].status,
            SUBTASK_STATUS_ARCHIVED
        );
        let sub2 = find_next_pending_subtask(&guard, orch.id).unwrap().unwrap();
        assert_eq!(sub2.issue_key, "SUB-2");
        let t2 = create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SUB-2",
                issue_summary: "Second",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "sub-2",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        mark_subtask_running(&guard, sub2.id, t2.id).unwrap();
        t2.id
    };

    runner
        .start_workflow_steps(
            t2_id,
            repo_dir.to_str().unwrap().to_string(),
            vec![make_step()],
        )
        .unwrap();
    let (fin_id_2, fin_ok_2) = finished_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(fin_id_2, t2_id);
    assert!(fin_ok_2);
    flusher.shutdown();

    let guard = conn.lock().unwrap();
    let sync_ok_2 = sync_orchestrator_for_task(&guard, t2_id, TaskExecutionState::Completed)
        .unwrap()
        .unwrap();
    assert!(!sync_ok_2.should_spawn_next);
    assert_eq!(sync_ok_2.orchestrator.status, ORCHESTRATOR_STATUS_COMPLETED);
    assert_eq!(list_orchestrators(&guard, false).unwrap().len(), 1);

    archive_task(&guard, t2_id).unwrap();
    let sync_arch = sync_orchestrator_for_task(&guard, t2_id, TaskExecutionState::Archived)
        .unwrap()
        .unwrap();
    assert!(!sync_arch.should_spawn_next);
    assert_eq!(sync_arch.orchestrator.status, ORCHESTRATOR_STATUS_ARCHIVED);
    assert_eq!(
        sync_arch.orchestrator.subtasks[0].status,
        SUBTASK_STATUS_ARCHIVED
    );
    assert_eq!(
        sync_arch.orchestrator.subtasks[1].status,
        SUBTASK_STATUS_ARCHIVED
    );
    assert!(list_orchestrators(&guard, false).unwrap().is_empty());
    assert_eq!(
        get_orchestrator(&guard, orch.id).unwrap().unwrap().status,
        ORCHESTRATOR_STATUS_ARCHIVED
    );
}

#[test]
fn nested_failure_sub_workflow_does_not_fire_workflow_sequence_finished_prematurely() {
    use klingkrunk_core::workflow_runner::LegacyExecutionStepInput;

    let dir = tempdir().unwrap();
    let repo_dir = dir.path().join("repo");
    fs::create_dir_all(&repo_dir).unwrap();

    let conn = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
    {
        let guard = conn.lock().unwrap();
        init_schema(&guard).unwrap();
    }

    let task = {
        let guard = conn.lock().unwrap();
        let proj = add_project(&guard, repo_dir.to_str().unwrap()).unwrap();
        create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SUB-NESTED",
                issue_summary: "Retry with failure sub-workflow",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "sub-nested",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap()
    };

    let (finished_tx, finished_rx) = mpsc::channel::<(i64, bool)>();
    struct FinishOnlySink {
        finished_tx: mpsc::Sender<(i64, bool)>,
    }
    impl WorkflowEventSink for FinishOnlySink {
        fn emit_step_updated(&self, _event: TaskStepUpdatedEvent) {}
        fn emit_step_log(&self, _event: TaskStepLogEvent) {}
        fn emit_telemetry_updated(
            &self,
            _telemetry: klingkrunk_core::domains::telemetry::StepTelemetry,
        ) {
        }
        fn emit_task_pr_updated(&self, _event: TaskPrUpdatedEvent) {}
        fn emit_agent_terminal(&self, _event: TaskAgentTerminalEvent) {}
        fn on_workflow_sequence_finished(&self, task_id: i64, succeeded: bool) {
            let _ = self.finished_tx.send((task_id, succeeded));
        }
    }

    let runner = WorkflowRunner {
        repo: Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn))),
        events: Arc::new(FinishOnlySink { finished_tx }),
        log_flusher: None,
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(FailingSlackMcpBridge::new()),
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    let fix_sub_step = LegacyExecutionStepInput {
        step_type: "script".to_string(),
        label: Some("Create marker".to_string()),
        command: "touch marker".to_string(),
        ..Default::default()
    };

    let step = WorkflowExecutionStep {
        step_key: "workflow_step_1".to_string(),
        step_type: "script".to_string(),
        title: "Require marker".to_string(),
        command: "test -f marker".to_string(),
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
        retry_limit: 1,
        failure_sub_workflow: vec![fix_sub_step],
    };

    runner
        .start_workflow_steps(task.id, repo_dir.to_str().unwrap().to_string(), vec![step])
        .unwrap();

    let (fin_id, fin_ok) = finished_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(fin_id, task.id);
    assert!(fin_ok);
    // Must not have fired a second time for the nested failure_sub_workflow.
    assert!(
        finished_rx
            .recv_timeout(Duration::from_millis(150))
            .is_err()
    );
}

#[test]
fn orchestrator_parallel_stacked_prs_5_limit_pr_advancement_and_failure_isolation() {
    use klingkrunk_core::domains::agents::{
        AiAgentProgressEvent, AiAgentRunRequest, AiAgentService,
    };
    use klingkrunk_core::domains::orchestrators::{
        MAX_PARALLEL_ORCHESTRATOR_SUBTASKS, ORCHESTRATOR_STATUS_PAUSED,
        ORCHESTRATOR_STATUS_RUNNING, OrderedSubtaskDependency, SUBTASK_STATUS_COMPLETED,
        SUBTASK_STATUS_FAILED, SUBTASK_STATUS_PENDING, SUBTASK_STATUS_RUNNING,
        StartOrchestratorInput, StartOrchestratorSubtaskInput, TaskExecutionState,
        find_ready_pending_subtasks, initialize_orchestrator, mark_subtask_running_with_branch,
        plan_subtask_dependencies_with_agent, set_orchestrator_subtask_graph,
        sync_orchestrator_for_task, sync_orchestrator_pr_created,
    };
    use klingkrunk_core::domains::workflows::{CreatePullRequestStepConfig, create_workflow};
    use std::sync::atomic::AtomicBool;

    enable_hermetic_git_for_process();
    let dir = tempdir().unwrap();
    let bare = dir.path().join("origin.git");
    let work = dir.path().join("repo");
    fs::create_dir_all(&bare).unwrap();
    fs::create_dir_all(&work).unwrap();

    let git_ok = |cwd: &std::path::Path, args: &[&str]| {
        let out = git_command_hermetic(Some(cwd)).args(args).output().unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed: {}",
            args,
            String::from_utf8_lossy(&out.stderr)
        );
    };
    git_ok(&bare, &["init", "--bare", "-b", "main"]);
    git_ok(&work, &["init", "-b", "main"]);
    git_ok(&work, &["config", "user.name", "Test"]);
    git_ok(&work, &["config", "user.email", "test@example.com"]);
    let bare_url = format!("file://{}", bare.display());
    git_ok(
        &work,
        &["remote", "add", "origin", "https://github.com/acme/web.git"],
    );
    git_ok(
        &work,
        &[
            "config",
            &format!("url.{bare_url}.insteadOf"),
            "https://github.com/acme/web.git",
        ],
    );
    fs::write(work.join("README.md"), "# init\n").unwrap();
    git_ok(&work, &["add", "."]);
    git_ok(&work, &["commit", "-m", "init"]);
    git_ok(&work, &["push", "-u", "origin", "main"]);

    // Prepare branch for subtask A and stacked branch for subtask B on origin.
    git_ok(&work, &["checkout", "-b", "feat/sub-a"]);
    fs::write(work.join("a.txt"), "a\n").unwrap();
    git_ok(&work, &["add", "a.txt"]);
    git_ok(&work, &["commit", "-m", "feat: a"]);
    git_ok(&work, &["push", "-u", "origin", "feat/sub-a"]);

    git_ok(&work, &["checkout", "-b", "feat/sub-b"]);
    fs::write(work.join("b.txt"), "b\n").unwrap();
    git_ok(&work, &["add", "b.txt"]);
    git_ok(&work, &["commit", "-m", "feat: b"]);
    git_ok(&work, &["push", "-u", "origin", "feat/sub-b"]);

    struct StubDagAgent;
    impl AiAgentService for StubDagAgent {
        fn id(&self) -> &'static str {
            "claude"
        }
        fn run_prompt(
            &self,
            _req: &AiAgentRunRequest,
            _cancel_flag: &AtomicBool,
            _on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
        ) -> Result<String, String> {
            Ok(r#"{"subtasks":[
                {"key":"SUB-A","depends_on":[]},
                {"key":"SUB-C","depends_on":[]},
                {"key":"SUB-D","depends_on":[]},
                {"key":"SUB-E","depends_on":[]},
                {"key":"SUB-F","depends_on":[]},
                {"key":"SUB-G","depends_on":[]},
                {"key":"SUB-B","depends_on":["SUB-A"]},
                {"key":"SUB-H","depends_on":["SUB-C"]}
            ]}"#
            .to_string())
        }
    }

    struct RecordingPrBridge {
        calls: Mutex<Vec<(String, String)>>,
    }
    impl WorkflowMcpBridge for RecordingPrBridge {
        fn call_github_tool(
            &self,
            _: i64,
            _: &str,
            _: serde_json::Value,
        ) -> Result<serde_json::Value, String> {
            Ok(serde_json::json!({}))
        }
        fn find_or_create_pull_request(
            &self,
            _: i64,
            _: &str,
            _: &str,
            head: &str,
            base: &str,
            _: &str,
            _: &str,
            _: bool,
        ) -> Result<CreatePrOutcome, String> {
            self.calls
                .lock()
                .unwrap()
                .push((head.to_string(), base.to_string()));
            Ok(CreatePrOutcome {
                url: format!(
                    "https://github.com/acme/web/pull/{}",
                    self.calls.lock().unwrap().len()
                ),
                created: true,
                diff: None,
            })
        }
        fn get_pull_request_metadata(
            &self,
            _: i64,
            _: &str,
            _: &str,
            _: u64,
        ) -> Result<klingkrunk_core::domains::pull_requests::GithubPullRequestMetadata, String>
        {
            Err("unused".into())
        }
        fn update_pull_request_body(
            &self,
            _: i64,
            _: &str,
            _: &str,
            _: u64,
            _: &str,
        ) -> Result<String, String> {
            Err("unused".into())
        }
        fn send_slack_message(&self, _: i64, _: &str, _: &str) -> Result<(String, String), String> {
            Err("unused".into())
        }
        fn update_issue(
            &self,
            _: i64,
            _: &str,
            _: &str,
            _: Option<&str>,
            _: &str,
            _: bool,
        ) -> Result<klingkrunk_core::domains::issues::IssueUpdateOutcome, String> {
            Err("unused".into())
        }
    }

    struct LocalJsonLlm;
    impl LlmCompleter for LocalJsonLlm {
        fn generate_commit_summary(
            &self,
            _: Option<&str>,
            _: &str,
            _: &str,
        ) -> Result<String, String> {
            Ok("summary".into())
        }
        fn generate_raw_completion(
            &self,
            _: Option<&str>,
            _: &str,
            _: &str,
            _: &str,
        ) -> Result<String, String> {
            Ok(r#"{"title":"Stacked PR","summary":"Stacked PR body"}"#.into())
        }
    }

    struct PrTriggerSink {
        conn: Arc<Mutex<Connection>>,
        pr_events: Mutex<Vec<TaskPrUpdatedEvent>>,
        finished_tx: mpsc::Sender<(i64, bool)>,
    }
    impl WorkflowEventSink for PrTriggerSink {
        fn emit_step_updated(&self, _: TaskStepUpdatedEvent) {}
        fn emit_step_log(&self, _: TaskStepLogEvent) {}
        fn emit_telemetry_updated(&self, _: klingkrunk_core::domains::telemetry::StepTelemetry) {}
        fn emit_agent_terminal(&self, _: TaskAgentTerminalEvent) {}
        fn emit_task_pr_updated(&self, event: TaskPrUpdatedEvent) {
            let guard = self.conn.lock().unwrap();
            let _ = sync_orchestrator_pr_created(&guard, event.task_id, &event.pr_url);
            self.pr_events.lock().unwrap().push(event);
        }
        fn on_workflow_sequence_finished(&self, task_id: i64, succeeded: bool) {
            let _ = self.finished_tx.send((task_id, succeeded));
        }
    }

    let conn_raw = Connection::open_in_memory().unwrap();
    init_schema(&conn_raw).unwrap();
    let proj = add_project(&conn_raw, work.to_str().unwrap()).unwrap();
    let wf = create_workflow(
        &conn_raw,
        proj.id,
        "Stacked",
        true,
        "{key}",
        None,
        &klingkrunk_core::domains::workflows::WorkflowGraphInput::from_linear_nodes(vec![
            klingkrunk_core::domains::workflows::WorkflowNodeInput::script(
                "run",
                Some("Run"),
                "echo ok",
            ),
        ]),
    )
    .unwrap();
    let _ = wf;

    let keys = [
        "SUB-A", "SUB-B", "SUB-C", "SUB-D", "SUB-E", "SUB-F", "SUB-G", "SUB-H",
    ];
    let (orch, _) = initialize_orchestrator(
        &conn_raw,
        &StartOrchestratorInput {
            project_id: proj.id,
            issue_provider: Some("jira".into()),
            issue_repo: None,
            key: "EPIC-STACK".into(),
            summary: "Stacked parallel epic".into(),
            status: None,
            priority: None,
            issue_type: None,
            assignee: None,
            description: None,
            url: None,
            subtasks: keys
                .iter()
                .map(|k| StartOrchestratorSubtaskInput {
                    issue_provider: None,
                    issue_repo: None,
                    key: (*k).into(),
                    summary: format!("Task {k}"),
                    status: None,
                    priority: None,
                    issue_type: None,
                    assignee: None,
                    description: None,
                    url: None,
                })
                .collect(),
        },
    )
    .unwrap();

    let planned: Vec<OrderedSubtaskDependency> =
        plan_subtask_dependencies_with_agent(&StubDagAgent, &orch, &AtomicBool::new(false))
            .unwrap();
    set_orchestrator_subtask_graph(&conn_raw, orch.id, &planned).unwrap();

    // 6 independent roots (A, C, D, E, F, G) -> capped at 5 parallel workflows.
    let initial_ready = find_ready_pending_subtasks(&conn_raw, orch.id).unwrap();
    assert_eq!(initial_ready.len(), MAX_PARALLEL_ORCHESTRATOR_SUBTASKS);
    assert_eq!(
        initial_ready
            .iter()
            .map(|s| s.issue_key.as_str())
            .collect::<Vec<_>>(),
        vec!["SUB-A", "SUB-C", "SUB-D", "SUB-E", "SUB-F"]
    );

    let mut task_ids = std::collections::HashMap::new();
    for sub in &initial_ready {
        let branch = if sub.issue_key == "SUB-A" {
            "feat/sub-a".to_string()
        } else {
            format!("feat/{}", sub.issue_key.to_lowercase())
        };
        let t = create_task(
            &conn_raw,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: &sub.issue_key,
                issue_summary: &sub.issue_summary,
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: &branch,
                worktree_path: work.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        mark_subtask_running_with_branch(&conn_raw, sub.id, t.id, Some(&branch)).unwrap();
        task_ids.insert(sub.issue_key.clone(), t.id);
    }

    // Subtask SUB-C fails without PR -> SUB-H remains blocked, siblings stay running, SUB-G opens up!
    let fail_c = sync_orchestrator_for_task(
        &conn_raw,
        task_ids["SUB-C"],
        TaskExecutionState::Failed("test error".into()),
    )
    .unwrap()
    .unwrap();
    assert!(fail_c.should_spawn_next);
    assert_eq!(fail_c.orchestrator.status, ORCHESTRATOR_STATUS_RUNNING);

    let after_c_fail_ready = find_ready_pending_subtasks(&conn_raw, orch.id).unwrap();
    assert_eq!(
        after_c_fail_ready
            .iter()
            .map(|s| s.issue_key.as_str())
            .collect::<Vec<_>>(),
        vec!["SUB-G"]
    );
    // Spawn SUB-G into the freed slot -> back to 5 running (A, D, E, F, G).
    {
        let sub_g = &after_c_fail_ready[0];
        let tg = create_task(
            &conn_raw,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SUB-G",
                issue_summary: &sub_g.issue_summary,
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "feat/sub-g",
                worktree_path: work.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        mark_subtask_running_with_branch(&conn_raw, sub_g.id, tg.id, Some("feat/sub-g")).unwrap();
        task_ids.insert("SUB-G".to_string(), tg.id);
    }

    let conn = Arc::new(Mutex::new(conn_raw));
    let (finished_tx, finished_rx) = mpsc::channel();
    let sink = Arc::new(PrTriggerSink {
        conn: Arc::clone(&conn),
        pr_events: Mutex::new(Vec::new()),
        finished_tx,
    });
    let pr_bridge = Arc::new(RecordingPrBridge {
        calls: Mutex::new(Vec::new()),
    });
    let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
    let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
    let runner = WorkflowRunner {
        repo,
        events: sink,
        log_flusher: Some(flusher),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(LocalJsonLlm),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: pr_bridge.clone(),
        hooks: Arc::new(NoopClaudeHooks),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    // Execute Create Pull Request step on SUB-A (on branch feat/sub-a) -> triggers PR event -> unlocks SUB-B!
    git_ok(&work, &["checkout", "feat/sub-a"]);
    let pr_step = WorkflowExecutionStep {
        step_key: "workflow_step_1".into(),
        step_type: "create_pull_request".into(),
        title: "Create PR".into(),
        command: "Create PR".into(),
        agent_config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: Some(CreatePullRequestStepConfig {
            prompt: "Make PR".into(),
            agent: "local".into(),
            model: None,
            effort: None,
            base_branch: Some("main".into()),
            draft: false,
            template_path: None,
            custom_template: "{summary}".into(),
        }),
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        mergeability_check_config: None,
        slack_notification: None,
        issue_update: None,
        retry_limit: 0,
        failure_sub_workflow: Vec::new(),
    };
    runner
        .start_workflow_steps(
            task_ids["SUB-A"],
            work.to_str().unwrap().to_string(),
            vec![pr_step.clone()],
        )
        .unwrap();
    let (fin_a, ok_a) = finished_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(fin_a, task_ids["SUB-A"]);
    if !ok_a {
        let guard = conn.lock().unwrap();
        let steps = klingkrunk_core::domains::tasks::list_task_steps(&guard, fin_a).unwrap();
        panic!("SUB-A PR step failed: {steps:?}");
    }

    // While 5 workflows are running (A, D, E, F, G), SUB-B has source_branch = feat/sub-a
    // and waits for a slot; completing SUB-D frees a slot so SUB-B spawns immediately
    // BEFORE SUB-A finishes or archives!
    let sub_b_id = {
        let guard = conn.lock().unwrap();
        assert!(
            find_ready_pending_subtasks(&guard, orch.id)
                .unwrap()
                .is_empty()
        );
        sync_orchestrator_for_task(&guard, task_ids["SUB-D"], TaskExecutionState::Completed)
            .unwrap();
        let ready = find_ready_pending_subtasks(&guard, orch.id).unwrap();
        let sub_b = ready.iter().find(|s| s.issue_key == "SUB-B").unwrap();
        assert_eq!(sub_b.source_branch.as_deref(), Some("feat/sub-a"));
        let tb = create_task(
            &guard,
            &NewTask {
                project_id: proj.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SUB-B",
                issue_summary: "Task SUB-B",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "feat/sub-b",
                worktree_path: work.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        mark_subtask_running_with_branch(&guard, sub_b.id, tb.id, Some("feat/sub-b")).unwrap();
        tb.id
    };

    // Execute Create Pull Request step on SUB-B -> MUST target `feat/sub-a` (stacked PR base branch)!
    git_ok(&work, &["checkout", "feat/sub-b"]);
    runner
        .start_workflow_steps(sub_b_id, work.to_str().unwrap().to_string(), vec![pr_step])
        .unwrap();
    let (fin_b, ok_b) = finished_rx.recv_timeout(Duration::from_secs(10)).unwrap();
    assert_eq!(fin_b, sub_b_id);
    assert!(ok_b);

    let pr_calls = pr_bridge.calls.lock().unwrap().clone();
    assert_eq!(
        pr_calls,
        vec![
            ("feat/sub-a".to_string(), "main".to_string()),
            ("feat/sub-b".to_string(), "feat/sub-a".to_string()),
        ]
    );

    // Complete remaining running tasks -> SUB-H stays blocked (parent SUB-C failed without PR) -> orchestrator pauses.
    {
        let guard = conn.lock().unwrap();
        for key in ["SUB-A", "SUB-E", "SUB-F", "SUB-G"] {
            sync_orchestrator_for_task(&guard, task_ids[key], TaskExecutionState::Completed)
                .unwrap();
        }
        let end = sync_orchestrator_for_task(&guard, sub_b_id, TaskExecutionState::Completed)
            .unwrap()
            .unwrap();
        assert_eq!(end.orchestrator.status, ORCHESTRATOR_STATUS_PAUSED);
        let sub_c = end
            .orchestrator
            .subtasks
            .iter()
            .find(|s| s.issue_key == "SUB-C")
            .unwrap();
        assert_eq!(sub_c.status, SUBTASK_STATUS_FAILED);
        let sub_h = end
            .orchestrator
            .subtasks
            .iter()
            .find(|s| s.issue_key == "SUB-H")
            .unwrap();
        assert_eq!(sub_h.status, SUBTASK_STATUS_PENDING);
        let sub_b = end
            .orchestrator
            .subtasks
            .iter()
            .find(|s| s.issue_key == "SUB-B")
            .unwrap();
        assert_eq!(sub_b.status, SUBTASK_STATUS_COMPLETED);
        let sub_g = end
            .orchestrator
            .subtasks
            .iter()
            .find(|s| s.issue_key == "SUB-G")
            .unwrap();
        assert_eq!(sub_g.status, SUBTASK_STATUS_COMPLETED);
        assert_eq!(
            end.orchestrator
                .subtasks
                .iter()
                .filter(|s| s.status == SUBTASK_STATUS_RUNNING)
                .count(),
            0
        );
    }
}

#[test]
fn runtime_workflow_graph_execution_covers_events_fan_out_loop_groups_and_multiple_ends() {
    use klingkrunk_core::domains::workflows::{
        AiAgentConfig, STEP_TYPE_AI_AGENT, WorkflowEdgeInput, WorkflowGraphInput,
        WorkflowLoopGroupInput, WorkflowNodeEvent, WorkflowNodeInput, create_workflow,
        get_workflow,
    };
    use klingkrunk_core::workflow_runner::WorkflowGraphNodeEvent;
    use std::os::unix::fs::PermissionsExt;

    enable_hermetic_git_for_process();
    let tmp = tempdir().unwrap();
    let repo_dir = tmp.path().join("graph-runtime-repo");
    fs::create_dir_all(&repo_dir).unwrap();
    git_hermetic(&repo_dir, &["init", "-b", "main"]);
    git_hermetic(&repo_dir, &["config", "user.name", "Tester"]);
    git_hermetic(&repo_dir, &["config", "user.email", "tester@example.com"]);
    fs::write(repo_dir.join("README.md"), "# Graph Runtime Test\n").unwrap();
    git_hermetic(&repo_dir, &["add", "."]);
    git_hermetic(&repo_dir, &["commit", "-m", "init"]);

    let fake_claude = tmp.path().join("fake_claude");
    let mode_file = tmp.path().join("mode.txt");
    fs::write(
        &fake_claude,
        format!(
            "#!/bin/sh\n\
             MODE=$(cat '{}')\n\
             if [ \"$MODE\" = \"modify\" ]; then\n\
               echo 'agent edit' >> README.md\n\
             fi\n\
             printf '%s\\n' '{{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"Done\\n<EXIT_ENVELOPE>{{\\\"requires_approval\\\":\\\"no\\\",\\\"approval_request\\\":\\\"\\\",\\\"summary\\\":\\\"Done\\\",\\\"code_was_modified\\\":\\\"yes\\\"}}</EXIT_ENVELOPE>\"}}'\n",
            mode_file.display()
        ),
    )
    .unwrap();
    fs::set_permissions(&fake_claude, fs::Permissions::from_mode(0o755)).unwrap();

    struct GraphHooks {
        bin: PathBuf,
    }
    impl ClaudeHooksPreparer for GraphHooks {
        fn prepare_claude_hooks(&self, _t: i64, _s: &str) -> (u16, Option<PathBuf>) {
            (0, None)
        }
        fn collect_worktree_transcripts(
            &self,
            _t: i64,
            _s: &str,
            _w: &str,
            _since: std::time::SystemTime,
        ) -> Vec<klingkrunk_core::domains::telemetry::CollectedWorktreeTranscript> {
            Vec::new()
        }
        fn resolve_agent_binary(&self, agent: &str) -> Option<PathBuf> {
            (agent == "claude").then(|| self.bin.clone())
        }
    }

    struct GraphSink {
        events: Mutex<Vec<WorkflowGraphNodeEvent>>,
        finished: mpsc::Sender<bool>,
    }
    impl WorkflowEventSink for GraphSink {
        fn emit_step_updated(&self, _e: TaskStepUpdatedEvent) {}
        fn emit_step_log(&self, _e: TaskStepLogEvent) {}
        fn emit_telemetry_updated(&self, _t: StepTelemetry) {}
        fn emit_task_pr_updated(&self, _e: TaskPrUpdatedEvent) {}
        fn emit_agent_terminal(&self, _e: TaskAgentTerminalEvent) {}
        fn on_graph_node_event(&self, event: WorkflowGraphNodeEvent) {
            self.events.lock().unwrap().push(event);
        }
        fn on_workflow_sequence_finished(&self, _task_id: i64, succeeded: bool) {
            let _ = self.finished.send(succeeded);
        }
    }

    let conn = Arc::new(Mutex::new(Connection::open_in_memory().unwrap()));
    {
        let g = conn.lock().unwrap();
        init_schema(&g).unwrap();
    }

    let attempts_file = repo_dir.join("loop_attempts.txt");
    let fanout_a = repo_dir.join("fanout_a.txt");
    let fanout_b = repo_dir.join("fanout_b.txt");
    let unchanged_marker = repo_dir.join("unchanged_done.txt");

    let mut test_node = WorkflowNodeInput::script(
        "test",
        Some("Run Tests"),
        format!(
            "echo try >> '{}'; if [ \"$(wc -l < '{}')\" -lt 2 ]; then exit 1; fi",
            attempts_file.display(),
            attempts_file.display()
        ),
    );
    test_node.loop_group_key = Some("repair_loop".to_string());
    let mut fix_node = WorkflowNodeInput::script("fix", Some("Auto Fix"), "echo fixed");
    fix_node.loop_group_key = Some("repair_loop".to_string());

    let graph_input = WorkflowGraphInput {
        nodes: vec![
            WorkflowNodeInput::start("start"),
            WorkflowNodeInput {
                node_key: "agent".to_string(),
                node_type: STEP_TYPE_AI_AGENT.to_string(),
                label: Some("Implement".to_string()),
                config: Some(AiAgentConfig {
                    agent: "claude".to_string(),
                    model: None,
                    effort: None,
                    permission_mode: "default".to_string(),
                    sandbox: false,
                    interactive: false,
                    prompt: "Implement {task.key}".to_string(),
                }),
                ..WorkflowNodeInput::default()
            },
            test_node,
            fix_node,
            WorkflowNodeInput::script(
                "fan_a",
                Some("Fanout A"),
                format!("echo a > '{}'", fanout_a.display()),
            ),
            WorkflowNodeInput::script(
                "fan_b",
                Some("Fanout B"),
                format!("echo b > '{}'", fanout_b.display()),
            ),
            WorkflowNodeInput::script(
                "unchanged",
                Some("No Changes"),
                format!("echo noop > '{}'", unchanged_marker.display()),
            ),
            WorkflowNodeInput::end("end_a", Some("End A")),
            WorkflowNodeInput::end("end_b", Some("End B")),
            WorkflowNodeInput::end("end_unchanged", Some("End Unchanged")),
        ],
        edges: vec![
            WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "agent"),
            WorkflowEdgeInput::new("agent", WorkflowNodeEvent::CodeModified, "test"),
            WorkflowEdgeInput::new("agent", WorkflowNodeEvent::NotModified, "unchanged"),
            WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "fan_a"),
            WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "fan_b"),
            WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
            WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
            WorkflowEdgeInput::new("fan_a", WorkflowNodeEvent::Completed, "end_a"),
            WorkflowEdgeInput::new("fan_b", WorkflowNodeEvent::Completed, "end_b"),
            WorkflowEdgeInput::new("unchanged", WorkflowNodeEvent::Completed, "end_unchanged"),
        ],
        loop_groups: vec![WorkflowLoopGroupInput {
            group_key: "repair_loop".to_string(),
            label: Some("Repair Loop".to_string()),
            iteration_limit: 3,
            entry_node_key: "test".to_string(),
        }],
    };

    let (proj, wf, task_modified, task_unchanged) = {
        let g = conn.lock().unwrap();
        let proj = add_project(&g, repo_dir.to_str().unwrap()).unwrap();
        let created_wf = create_workflow(
            &g,
            proj.id,
            "Graph E2E",
            true,
            "feat/{key}",
            Some("main"),
            &graph_input,
        )
        .unwrap();
        let loaded_wf = get_workflow(&g, created_wf.id).unwrap().unwrap();
        let t1 = create_task(
            &g,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#304-A",
                issue_summary: "Modified branch + loop + fanout",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "wt-304-a",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        let t2 = create_task(
            &g,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#304-B",
                issue_summary: "Not modified branch",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "wt-304-b",
                worktree_path: repo_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        (proj, loaded_wf, t1, t2)
    };
    let _ = proj;

    let (fin_tx, fin_rx) = mpsc::channel();
    let sink = Arc::new(GraphSink {
        events: Mutex::new(Vec::new()),
        finished: fin_tx,
    });
    let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(Arc::clone(&conn)));
    let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
    let runner = WorkflowRunner {
        repo,
        events: Arc::clone(&sink) as Arc<dyn WorkflowEventSink>,
        log_flusher: Some(Arc::clone(&flusher)),
        terminal: Arc::new(NoopTerminalSpawner),
        llm: Arc::new(NoopLlmCompleter),
        pr_refresh: Arc::new(NoopPrRefresh),
        mcp: Arc::new(FailingSlackMcpBridge::new()),
        hooks: Arc::new(GraphHooks { bin: fake_claude }),
        review_queue: Arc::new(ReviewExecutionQueue::new()),
        process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
        sleep_inhibitor: None,
    };

    // Run 1: CodeModified -> Repair Loop (2 iterations) -> Fanout to fan_a + fan_b -> end_a + end_b.
    fs::write(&mode_file, "modify").unwrap();
    runner
        .start_workflow_graph(
            task_modified.id,
            repo_dir.to_str().unwrap().to_string(),
            wf.to_graph_input(),
        )
        .unwrap();
    assert!(fin_rx.recv_timeout(Duration::from_secs(10)).unwrap());
    flusher
        .flush_task_and_run(task_modified.id, || Ok(()))
        .unwrap();

    assert_eq!(
        fs::read_to_string(&attempts_file).unwrap().lines().count(),
        2
    );
    assert!(fanout_a.exists());
    assert!(fanout_b.exists());
    assert!(!unchanged_marker.exists());

    // Run 2: NotModified -> routes to unchanged -> end_unchanged.
    fs::write(&mode_file, "noop").unwrap();
    runner
        .start_workflow_graph(
            task_unchanged.id,
            repo_dir.to_str().unwrap().to_string(),
            wf.to_graph_input(),
        )
        .unwrap();
    assert!(fin_rx.recv_timeout(Duration::from_secs(10)).unwrap());
    flusher.shutdown();

    assert!(unchanged_marker.exists());
    let events = sink.events.lock().unwrap();
    assert!(events.iter().any(|e| {
        e.task_id == task_modified.id
            && e.source_key == "agent"
            && e.event == WorkflowNodeEvent::CodeModified
    }));
    assert!(events.iter().any(|e| {
        e.task_id == task_modified.id
            && e.is_loop_group
            && e.source_key == "repair_loop"
            && e.event == WorkflowNodeEvent::Completed
    }));
    assert!(events.iter().any(|e| {
        e.task_id == task_unchanged.id
            && e.source_key == "agent"
            && e.event == WorkflowNodeEvent::NotModified
    }));
}
