#![cfg(unix)]

use klingkrunk_app_lib::approval::{
    ApprovalBroker, ApprovalDecision, ApprovalEventPayload, ApprovalEventSink, ENV_APP_POLICY_PATH,
    ENV_APP_RUN_ID, ENV_APP_SOCK_PATH,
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
fn non_guardrailed_tool_allows_immediately_without_waking_broker() {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("no-wake.sock");
    let sink = Arc::new(RecordingSink::default());
    let _broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

    let mut child = Command::new(hook_shim_bin())
        .args(["--agent", "claude"])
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
            br#"{"tool_name":"Edit","tool_input":{"file_path":"src/lib/App.svelte","new_string":"ok"}}"#,
        )
        .unwrap();

    let output = child.wait_with_output().unwrap();
    assert_eq!(output.status.code(), Some(0));
    let parsed: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(parsed["hookSpecificOutput"]["permissionDecision"], "allow");
    assert!(
        sink.required.lock().unwrap().is_empty(),
        "Broker should not be woken for non-guardrailed tool calls"
    );
}

#[test]
fn guardrailed_schema_edit_pauses_and_approve_allows_claude_tool() {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("approve.sock");
    let sink = Arc::new(RecordingSink::default());
    let broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

    let mut child = Command::new(hook_shim_bin())
        .args(["--agent", "claude"])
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
                br#"{"tool_name":"Edit","tool_input":{"file_path":"src-tauri/src/db/schema.rs","new_string":"ALTER TABLE tasks ADD COLUMN x INT;"}}"#,
            )
            .unwrap();
    }

    let event = wait_for_required_event(&sink, 1);
    assert_eq!(event.run_id, "11:workflow_step_2");
    assert_eq!(event.agent, "claude");
    assert_eq!(event.tool_name, "Edit");
    assert_eq!(event.target, "src-tauri/src/db/schema.rs");

    // Verify child is still paused waiting for approval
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
    assert_eq!(parsed["hookSpecificOutput"]["hookEventName"], "PreToolUse");
    assert_eq!(parsed["hookSpecificOutput"]["permissionDecision"], "allow");
    assert_eq!(sink.resolved.lock().unwrap().len(), 1);
}

#[test]
fn guardrailed_schema_edit_reject_returns_feedback_and_exits_zero_for_agy() {
    let dir = tempfile::tempdir().unwrap();
    let sock_path = dir.path().join("reject-agy.sock");
    let policy_path = dir.path().join("policy.toml");
    std::fs::write(
        &policy_path,
        r#"
protected_path_globs = ["**/db/migrations/**"]
destructive_command_patterns = ['(?i)\bdrop\s+table\b']
"#,
    )
    .unwrap();

    let sink = Arc::new(RecordingSink::default());
    let broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

    let mut child = Command::new(hook_shim_bin())
        .args(["--agent", "agy"])
        .env(ENV_APP_RUN_ID, "12:workflow_step_3")
        .env(ENV_APP_SOCK_PATH, &sock_path)
        .env(ENV_APP_POLICY_PATH, &policy_path)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    {
        let mut stdin = child.stdin.take().unwrap();
        stdin
            .write_all(
                br#"{"tool_name":"write_file","tool_input":{"Path":"/repo/db/migrations/002_drop.sql","Content":"DROP TABLE legacy;"}}"#,
            )
            .unwrap();
    }

    let event = wait_for_required_event(&sink, 1);
    assert_eq!(event.run_id, "12:workflow_step_3");
    assert_eq!(event.agent, "agy");
    assert_eq!(event.tool_name, "write_file");
    assert_eq!(event.target, "/repo/db/migrations/002_drop.sql");

    broker
        .resolve_approval(
            &event.request_id,
            ApprovalDecision::Deny,
            Some("Archive the table instead of dropping it".to_string()),
        )
        .unwrap();

    let output = child.wait_with_output().unwrap();
    assert_eq!(
        output.status.code(),
        Some(0),
        "agy deny decision must exit 0 so agy does not treat denial as a hook crash"
    );
    let parsed: Value = serde_json::from_slice(&output.stdout).unwrap();
    assert_eq!(parsed["decision"], "deny");
    assert_eq!(parsed["reason"], "Archive the table instead of dropping it");
    assert_eq!(
        parsed["systemMessage"],
        "Archive the table instead of dropping it"
    );
    assert_eq!(sink.resolved.lock().unwrap().len(), 1);
}
