#![cfg(unix)]

use klingkrunk_app_lib::domains::agents::{
    ApprovalBroker, ApprovalDecision, ApprovalEventPayload, ApprovalEventSink, ENV_APP_RUN_ID,
    ENV_APP_SOCK_PATH,
};
use serde_json::Value;
use std::io::Write;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::Duration;

#[derive(Default)]
struct RecordingSink {
    required: Mutex<Vec<ApprovalEventPayload>>,
    resolved: Mutex<Vec<ApprovalEventPayload>>,
}

impl ApprovalEventSink for RecordingSink {
    fn emit_approval_required(&self, payload: ApprovalEventPayload) {
        self.required.lock().unwrap().push(payload);
    }

    fn emit_approval_resolved(&self, payload: ApprovalEventPayload) {
        self.resolved.lock().unwrap().push(payload);
    }
}

fn hook_shim_bin() -> &'static str {
    env!("CARGO_BIN_EXE_hook-shim")
}

fn wait_for_required_event(sink: &RecordingSink, expected_len: usize) -> ApprovalEventPayload {
    for _ in 0..200 {
        let guard = sink.required.lock().unwrap();
        if guard.len() >= expected_len {
            return guard[expected_len - 1].clone();
        }
        drop(guard);
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("Timed out waiting for approval-required event #{expected_len}");
}

#[test]
fn normal_completion_stop_allows_without_waking_broker() {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("no-wake-stop.sock");
    let sink = Arc::new(RecordingSink::default());
    let _broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

    let mut child = Command::new(hook_shim_bin())
        .args(["--agent", "claude", "--event", "stop"])
        .env(ENV_APP_RUN_ID, "10:workflow_step_1")
        .env(ENV_APP_SOCK_PATH, &sock_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(
            br#"{"hook_event_name":"Stop","last_assistant_message":"Implemented the feature and all tests pass."}"#,
        )
        .unwrap();

    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let parsed: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(parsed, serde_json::json!({}));
    assert!(
        sink.required.lock().unwrap().is_empty(),
        "Broker should not be woken on normal task completion"
    );
}

#[test]
fn regular_pre_tool_use_allows_without_waking_broker() {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("no-wake-tool.sock");
    let sink = Arc::new(RecordingSink::default());
    let _broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

    let mut child = Command::new(hook_shim_bin())
        .args(["--agent", "claude", "--event", "pre-tool-use"])
        .env(ENV_APP_RUN_ID, "10:workflow_step_1")
        .env(ENV_APP_SOCK_PATH, &sock_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    child
        .stdin
        .as_mut()
        .unwrap()
        .write_all(
            br#"{"tool_name":"Edit","tool_input":{"file_path":"src-tauri/src/db/schema.rs","new_string":"ok"}}"#,
        )
        .unwrap();

    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let parsed: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(parsed["hookSpecificOutput"]["permissionDecision"], "allow");
    assert!(
        sink.required.lock().unwrap().is_empty(),
        "App must not enforce its own PreToolUse policy on regular tools"
    );
}

#[test]
fn agent_stop_for_approval_pauses_and_approve_resumes_claude() {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("stop-approve.sock");
    let sink = Arc::new(RecordingSink::default());
    let broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

    let mut child = Command::new(hook_shim_bin())
        .args(["--agent", "claude", "--event", "stop"])
        .env(ENV_APP_RUN_ID, "11:workflow_step_2")
        .env(ENV_APP_SOCK_PATH, &sock_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    {
        let mut stdin = child.stdin.take().unwrap();
        stdin
            .write_all(
                br#"{"hook_event_name":"Stop","last_assistant_message":"AGENTS.md requires approval before modifying src-tauri/src/db/schema.rs. Should I proceed?"}"#,
            )
            .unwrap();
    }

    let event = wait_for_required_event(&sink, 1);
    assert_eq!(event.run_id, "11:workflow_step_2");
    assert_eq!(event.agent, "claude");
    assert_eq!(event.tool_name, "Stop");
    assert!(event.preview.contains("src-tauri/src/db/schema.rs"));

    assert!(
        child.try_wait().unwrap().is_none(),
        "hook-shim should remain paused until resolved"
    );

    broker
        .resolve_approval(&event.request_id, ApprovalDecision::Allow, None)
        .unwrap();

    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let parsed: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(parsed["decision"], "block");
    assert_eq!(parsed["reason"], "Approved by user. Please proceed.");
    assert_eq!(sink.resolved.lock().unwrap().len(), 1);
}

#[test]
fn agent_stop_reject_with_feedback_returns_alternative_instructions_for_agy() {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("stop-reject-agy.sock");
    let sink = Arc::new(RecordingSink::default());
    let broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

    let mut child = Command::new(hook_shim_bin())
        .args(["--agent", "agy", "--event", "stop"])
        .env(ENV_APP_RUN_ID, "12:workflow_step_3")
        .env(ENV_APP_SOCK_PATH, &sock_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    {
        let mut stdin = child.stdin.take().unwrap();
        stdin
            .write_all(
                br#"{"hook_event_name":"Stop","last_assistant_message":"Modifying the database schema requires approval. Would you like me to drop the legacy column?"}"#,
            )
            .unwrap();
    }

    let event = wait_for_required_event(&sink, 1);
    assert_eq!(event.run_id, "12:workflow_step_3");
    assert_eq!(event.agent, "agy");
    assert_eq!(event.tool_name, "Stop");

    broker
        .resolve_approval(
            &event.request_id,
            ApprovalDecision::Deny,
            Some("Archive the table instead of dropping it".to_string()),
        )
        .unwrap();

    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let parsed: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(parsed["decision"], "block");
    assert_eq!(parsed["reason"], "Archive the table instead of dropping it");
    assert_eq!(sink.resolved.lock().unwrap().len(), 1);
}

#[test]
fn ask_user_question_tool_pauses_and_forwards_feedback() {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("ask-user.sock");
    let sink = Arc::new(RecordingSink::default());
    let broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

    let mut child = Command::new(hook_shim_bin())
        .args(["--agent", "claude", "--event", "pre-tool-use"])
        .env(ENV_APP_RUN_ID, "13:workflow_step_4")
        .env(ENV_APP_SOCK_PATH, &sock_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    {
        let mut stdin = child.stdin.take().unwrap();
        stdin
            .write_all(
                br#"{"tool_name":"AskUserQuestion","tool_input":{"question":"AGENTS.md requires approval before editing schema.rs. Proceed?"}}"#,
            )
            .unwrap();
    }

    let event = wait_for_required_event(&sink, 1);
    assert_eq!(event.tool_name, "AskUserQuestion");

    broker
        .resolve_approval(
            &event.request_id,
            ApprovalDecision::Deny,
            Some("Keep schema.rs unchanged and add a migration note instead".to_string()),
        )
        .unwrap();

    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let parsed: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(parsed["hookSpecificOutput"]["permissionDecision"], "deny");
    assert_eq!(
        parsed["hookSpecificOutput"]["permissionDecisionReason"],
        "Keep schema.rs unchanged and add a migration note instead"
    );
}
