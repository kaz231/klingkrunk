use crate::app;
use crate::os::{ApprovalNotification, OsAdapters};
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::agents::{
    APPROVAL_AGENT_AGY, APPROVAL_AGENT_CLAUDE, APPROVAL_AGENT_CODEX, ApprovalBroker,
    ApprovalDecision, ApprovalEventPayload, ApprovalEventSink, ENV_APP_SOCK_PATH,
    EVENT_APPROVAL_REQUIRED, EVENT_APPROVAL_RESOLVED, default_socket_path, parse_run_id,
};
use klingkrunk_core::domains::settings;
use klingkrunk_core::domains::tasks::{self, Task};
use klingkrunk_core::text::{trim_non_empty_str, truncate_preview};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

const MAX_APPROVAL_SUBTITLE_CHARS: usize = 120;
const MAX_APPROVAL_BODY_CHARS: usize = 240;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct FormattedApprovalNotification {
    pub title: String,
    pub subtitle: String,
    pub body: String,
}

fn format_agent_display_name(agent: &str) -> String {
    let trimmed = agent.trim();
    if trimmed.eq_ignore_ascii_case(APPROVAL_AGENT_CLAUDE) {
        "Claude".to_string()
    } else if trimmed.eq_ignore_ascii_case(APPROVAL_AGENT_CODEX) {
        "Codex".to_string()
    } else if trimmed.eq_ignore_ascii_case(APPROVAL_AGENT_AGY) {
        "Antigravity".to_string()
    } else if trimmed.is_empty() {
        "AI Agent".to_string()
    } else {
        trimmed.to_string()
    }
}

fn collapse_whitespace(raw: &str) -> String {
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub(crate) fn format_approval_notification_content(
    task_id: i64,
    task: Option<&Task>,
    payload: &ApprovalEventPayload,
) -> FormattedApprovalNotification {
    let agent_label = format_agent_display_name(&payload.agent);
    let title = format!("{agent_label} Approval Required");

    let subtitle_raw = match task {
        Some(task) => {
            let project = trim_non_empty_str(Some(task.project_name.as_str()));
            let issue_key = trim_non_empty_str(Some(task.issue_key.as_str()));
            let issue_summary = trim_non_empty_str(Some(task.issue_summary.as_str()));
            let task_label = match (issue_key, issue_summary) {
                (Some(key), Some(summary)) => format!("{key}: {summary}"),
                (Some(key), None) => key.to_string(),
                (None, Some(summary)) => summary.to_string(),
                (None, None) => format!("Task #{task_id}"),
            };
            match project {
                Some(name) => format!("{name} · {task_label}"),
                None => task_label,
            }
        }
        None => format!("Task #{task_id}"),
    };
    let subtitle = truncate_preview(
        &collapse_whitespace(&subtitle_raw),
        MAX_APPROVAL_SUBTITLE_CHARS,
    );

    let tool = trim_non_empty_str(Some(payload.tool_name.as_str()));
    let target = trim_non_empty_str(Some(payload.target.as_str()));
    let reason = trim_non_empty_str(Some(payload.reason.as_str()));
    let preview = trim_non_empty_str(Some(payload.preview.as_str()));

    let action_summary = match (tool, target) {
        (Some(t), Some(tgt)) => format!("{t}: {tgt}"),
        (Some(t), None) => t.to_string(),
        (None, Some(tgt)) => tgt.to_string(),
        (None, None) => String::new(),
    };
    let detail = reason.or(preview).unwrap_or("");
    let body_raw = match (action_summary.is_empty(), detail.is_empty()) {
        (false, false) => format!("{action_summary} — {detail}"),
        (false, true) => action_summary,
        (true, false) => detail.to_string(),
        (true, true) => "Waiting for your approval to continue.".to_string(),
    };
    let body = truncate_preview(&collapse_whitespace(&body_raw), MAX_APPROVAL_BODY_CHARS);

    FormattedApprovalNotification {
        title,
        subtitle,
        body,
    }
}

pub(crate) fn resolve_approval_notification_task_id(payload: &ApprovalEventPayload) -> Option<i64> {
    let parsed = parse_run_id(&payload.run_id)
        .map(|(task_id, _step_key)| task_id)
        .filter(|&task_id| task_id > 0);
    if parsed.is_none() {
        klingkrunk_core::logging::warn(
            "app.adapters.approval",
            "Ignoring approval notification for missing or invalid task_id",
            serde_json::json!({
                "request_id": payload.request_id,
                "run_id": payload.run_id,
            }),
        );
    }
    parsed
}

pub(crate) fn dispatch_approval_notification_with<LoadContextFn, SendFn>(
    payload: &ApprovalEventPayload,
    load_context: LoadContextFn,
    send_notification: SendFn,
) where
    LoadContextFn: FnOnce(i64) -> (bool, Option<Task>),
    SendFn: FnOnce(bool, &ApprovalNotification<'_>),
{
    let Some(task_id) = resolve_approval_notification_task_id(payload) else {
        return;
    };

    let (enabled, task) = load_context(task_id);
    if !enabled {
        return;
    }

    let formatted = format_approval_notification_content(task_id, task.as_ref(), payload);
    let notification = ApprovalNotification {
        task_id,
        title: &formatted.title,
        subtitle: &formatted.subtitle,
        body: &formatted.body,
    };
    send_notification(enabled, &notification);
}

/// Emits approval lifecycle events to the Tauri frontend.
pub struct TauriApprovalEventSink {
    app: AppHandle,
}

impl TauriApprovalEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl ApprovalEventSink for TauriApprovalEventSink {
    fn emit_approval_required(&self, payload: ApprovalEventPayload) {
        let _ = self.app.emit(EVENT_APPROVAL_REQUIRED, &payload);

        let app = &self.app;
        dispatch_approval_notification_with(
            &payload,
            |task_id| {
                let Some(db) = app.try_state::<DbState>() else {
                    return (true, None);
                };
                match db.lock("approval_notification_context") {
                    Ok(conn) => {
                        let enabled = settings::is_notification_enabled(
                            &conn,
                            settings::DesktopNotification::Approval,
                        )
                        .unwrap_or(true);
                        let task = if enabled {
                            tasks::get_task(&conn, task_id).ok().flatten()
                        } else {
                            None
                        };
                        (enabled, task)
                    }
                    Err(err) => {
                        klingkrunk_core::logging::warn(
                            "app.adapters.approval",
                            "Failed to lock DB for approval notification context",
                            serde_json::json!({
                                "task_id": task_id,
                                "origin_error": err,
                            }),
                        );
                        (true, None)
                    }
                }
            },
            |enabled, notification| {
                if let Some(os) = app.try_state::<Arc<OsAdapters>>() {
                    app::notifications::send_approval_required_notification(
                        app,
                        enabled,
                        os.notifications.as_ref(),
                        notification,
                    );
                }
            },
        );
    }

    fn emit_approval_resolved(&self, payload: ApprovalEventPayload) {
        let _ = self.app.emit(EVENT_APPROVAL_RESOLVED, payload);
    }
}

/// Managed Tauri state holding the running approval broker instance.
pub struct ApprovalBrokerState {
    pub broker: Arc<ApprovalBroker>,
}

/// Starts the Unix socket approval broker wired to Tauri event emissions.
pub fn start_approval_broker(app: AppHandle) -> Result<ApprovalBrokerState, String> {
    let sock_path = std::env::var(ENV_APP_SOCK_PATH)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(default_socket_path);
    let sink = Arc::new(TauriApprovalEventSink::new(app));
    let broker = ApprovalBroker::start(sock_path, sink)?;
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
) -> Result<ApprovalEventPayload, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("resolve_approval");
    let parsed_decision = ApprovalDecision::parse(&decision).ok_or_else(|| {
        format!("Invalid approval decision `{decision}` (expected `allow` or `deny`)")
    })?;
    state
        .broker
        .resolve_approval(&request_id, parsed_decision, feedback)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_payload(run_id: &str) -> ApprovalEventPayload {
        ApprovalEventPayload {
            request_id: "req-1".to_string(),
            run_id: run_id.to_string(),
            agent: "claude".to_string(),
            tool_name: "Bash".to_string(),
            target: "git push --force".to_string(),
            preview: "git push --force origin main".to_string(),
            reason: "Force push requires user approval".to_string(),
        }
    }

    fn sample_task(id: i64) -> Task {
        Task {
            id,
            project_id: 10,
            project_name: "KlingKrunk".to_string(),
            project_path: "/tmp/repo".to_string(),
            issue_provider: "github".to_string(),
            issue_repo: Some("acme/klingkrunk".to_string()),
            issue_key: "GH-392".to_string(),
            issue_summary: "Add desktop notification for approvals".to_string(),
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: String::new(),
            issue_url: None,
            worktree_name: "feat-392".to_string(),
            worktree_path: "/tmp/wt".to_string(),
            base_branch: None,
            additional_context: None,
            pr_url: None,
            archived_at: None,
            updated_at: "2027-01-02T00:00:00Z".to_string(),
            created_at: "2027-01-02T00:00:00Z".to_string(),
            has_in_progress_step: true,
            latest_execution_at: None,
        }
    }

    #[test]
    fn format_approval_notification_includes_task_context_and_summary() {
        let payload = sample_payload("42:workflow_step_1");
        let task = sample_task(42);
        let formatted = format_approval_notification_content(42, Some(&task), &payload);
        assert_eq!(formatted.title, "Claude Approval Required");
        assert_eq!(
            formatted.subtitle,
            "KlingKrunk · GH-392: Add desktop notification for approvals"
        );
        assert_eq!(
            formatted.body,
            "Bash: git push --force — Force push requires user approval"
        );
    }

    #[test]
    fn format_approval_notification_handles_missing_task_and_long_fields() {
        let payload = ApprovalEventPayload {
            request_id: "req-2".to_string(),
            run_id: "9:step".to_string(),
            agent: "agy".to_string(),
            tool_name: String::new(),
            target: String::new(),
            preview: "x".repeat(300),
            reason: String::new(),
        };
        let formatted = format_approval_notification_content(9, None, &payload);
        assert_eq!(formatted.title, "Antigravity Approval Required");
        assert_eq!(formatted.subtitle, "Task #9");
        assert!(formatted.body.ends_with("..."));
        assert!(formatted.body.chars().count() <= MAX_APPROVAL_BODY_CHARS + 3);

        let empty_payload = ApprovalEventPayload {
            request_id: "req-3".to_string(),
            run_id: "9:step".to_string(),
            agent: String::new(),
            tool_name: String::new(),
            target: String::new(),
            preview: String::new(),
            reason: String::new(),
        };
        let empty_formatted = format_approval_notification_content(9, None, &empty_payload);
        assert_eq!(empty_formatted.title, "AI Agent Approval Required");
        assert_eq!(
            empty_formatted.body,
            "Waiting for your approval to continue."
        );
    }

    #[test]
    fn dispatch_approval_notification_dispatches_valid_task_and_respects_setting() {
        let payload = sample_payload("42:workflow_step_1");
        let task = sample_task(42);
        let mut sent = Vec::new();

        dispatch_approval_notification_with(
            &payload,
            |id| {
                assert_eq!(id, 42);
                (true, Some(task.clone()))
            },
            |enabled, notif| {
                assert!(enabled);
                sent.push((
                    notif.task_id,
                    notif.title.to_string(),
                    notif.subtitle.to_string(),
                    notif.body.to_string(),
                ));
            },
        );
        assert_eq!(sent.len(), 1);
        assert_eq!(sent[0].0, 42);
        assert!(sent[0].2.contains("GH-392"));

        let mut suppressed_sent = false;
        dispatch_approval_notification_with(
            &payload,
            |_| (false, Some(task)),
            |_, _| {
                suppressed_sent = true;
            },
        );
        assert!(!suppressed_sent);
    }

    #[test]
    fn invalid_or_missing_task_id_is_ignored_and_logs_warning() {
        for bad_run_id in ["", "invalid", "42:", "abc:step", "0:step", "-7:step"] {
            let payload = sample_payload(bad_run_id);
            let (dispatched, logs) = klingkrunk_core::logging::capture_logs(|| {
                let mut called = false;
                dispatch_approval_notification_with(
                    &payload,
                    |_| (true, None),
                    |_, _| {
                        called = true;
                    },
                );
                called
            });
            assert!(!dispatched, "should not dispatch for run_id={bad_run_id}");
            assert_eq!(logs.len(), 1);
            assert_eq!(logs[0].level, klingkrunk_core::logging::LogLevel::Warn);
            assert_eq!(
                logs[0].message,
                "Ignoring approval notification for missing or invalid task_id"
            );
        }
    }
}
