use crate::os::{
    ApprovalNotification, NotificationAction, NotificationAdapter, PrNotification,
    WindowFocusAdapter,
};
use serde::Serialize;
use std::future::Future;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;

pub const OPEN_TASK_PR_EVENT: &str = "open-task-pr";
pub const OPEN_TASK_WORKFLOW_EVENT: &str = "open-task-workflow";
const MAIN_WINDOW_LABEL: &str = "main";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTaskPrPayload {
    pub task_id: i64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTaskWorkflowPayload {
    pub task_id: i64,
}

pub fn init(
    app: AppHandle,
    notifications: Arc<dyn NotificationAdapter>,
    window_focus: Arc<dyn WindowFocusAdapter>,
) {
    let (tx, mut rx) = mpsc::unbounded_channel::<NotificationAction>();
    notifications.init(tx);

    tauri::async_runtime::spawn(async move {
        while let Some(action) = rx.recv().await {
            let app_for_merge = app.clone();
            let app_for_open = app.clone();
            let app_for_open_workflow = app.clone();
            let window_focus_for_open = Arc::clone(&window_focus);
            let window_focus_for_open_workflow = Arc::clone(&window_focus);
            dispatch_notification_action(
                action,
                notifications.as_ref(),
                move |task_id| async move {
                    super::adapters::squash_merge_task_pr(&app_for_merge, task_id).await
                },
                move |task_id| {
                    open_task_pr_in_app(&app_for_open, window_focus_for_open.as_ref(), task_id);
                },
                move |task_id| {
                    open_task_workflow_in_app(
                        &app_for_open_workflow,
                        window_focus_for_open_workflow.as_ref(),
                        task_id,
                    );
                },
            )
            .await;
        }
    });
}

pub(crate) async fn dispatch_notification_action<MergeFn, MergeFut, OpenFn, OpenWorkflowFn>(
    action: NotificationAction,
    notifications: &dyn NotificationAdapter,
    squash_merge: MergeFn,
    open_task_pr: OpenFn,
    open_task_workflow: OpenWorkflowFn,
) where
    MergeFn: FnOnce(i64) -> MergeFut,
    MergeFut: Future<Output = Result<(), String>>,
    OpenFn: FnOnce(i64),
    OpenWorkflowFn: FnOnce(i64),
{
    match action {
        NotificationAction::SquashMerge { task_id } if task_id > 0 => {
            if let Err(err) = squash_merge(task_id).await {
                send_merge_error_notification(
                    notifications,
                    task_id,
                    "Squash & Merge Failed",
                    &err,
                );
                open_task_pr(task_id);
            }
        }
        NotificationAction::Open { task_id } if task_id > 0 => {
            open_task_pr(task_id);
        }
        NotificationAction::OpenWorkflow { task_id } if task_id > 0 => {
            open_task_workflow(task_id);
        }
        NotificationAction::SquashMerge { task_id }
        | NotificationAction::Open { task_id }
        | NotificationAction::OpenWorkflow { task_id } => {
            klingkrunk_core::logging::warn(
                "app.notifications",
                "Ignoring notification action with invalid task_id",
                serde_json::json!({
                    "task_id": task_id,
                }),
            );
        }
        NotificationAction::Unknown { task_id, action_id } if task_id > 0 => {
            klingkrunk_core::logging::warn(
                "app.notifications",
                "Unhandled notification action",
                serde_json::json!({
                    "task_id": task_id,
                    "action_id": action_id,
                }),
            );
        }
        _ => {}
    }
}

pub fn is_main_window_focused(app: &AppHandle) -> bool {
    app.get_webview_window(MAIN_WINDOW_LABEL)
        .and_then(|w| w.is_focused().ok())
        .unwrap_or(false)
}

pub(crate) fn send_pr_ready_with_focus(
    is_focused: bool,
    adapter: &dyn NotificationAdapter,
    notification: &PrNotification<'_>,
) {
    if is_focused {
        return;
    }
    adapter.send_pr_ready(notification);
}

pub(crate) fn send_pr_merged_with_focus(
    is_focused: bool,
    adapter: &dyn NotificationAdapter,
    notification: &PrNotification<'_>,
) {
    if is_focused {
        return;
    }
    adapter.send_pr_merged(notification);
}

pub fn send_pr_ready_notification(
    app: &AppHandle,
    adapter: &dyn NotificationAdapter,
    notification: &PrNotification<'_>,
) {
    send_pr_ready_with_focus(is_main_window_focused(app), adapter, notification);
}

pub fn send_pr_merged_notification(
    app: &AppHandle,
    adapter: &dyn NotificationAdapter,
    notification: &PrNotification<'_>,
) {
    send_pr_merged_with_focus(is_main_window_focused(app), adapter, notification);
}

pub(crate) fn send_approval_required_with_focus(
    is_focused: bool,
    enabled: bool,
    adapter: &dyn NotificationAdapter,
    notification: &ApprovalNotification<'_>,
) {
    if is_focused || !enabled {
        return;
    }
    adapter.send_approval_required(notification);
}

pub fn send_approval_required_notification(
    app: &AppHandle,
    enabled: bool,
    adapter: &dyn NotificationAdapter,
    notification: &ApprovalNotification<'_>,
) {
    send_approval_required_with_focus(is_main_window_focused(app), enabled, adapter, notification);
}

pub fn send_merge_error_notification(
    adapter: &dyn NotificationAdapter,
    task_id: i64,
    title: &str,
    body: &str,
) {
    adapter.send_error(task_id, title, body);
}

pub async fn send_test_notification(adapter: &dyn NotificationAdapter) -> Result<(), String> {
    adapter.send_test().await
}

pub fn focus_main_window(app: &AppHandle, window_focus: &dyn WindowFocusAdapter) -> bool {
    let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return false;
    };

    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
    window_focus.activate_app();
    true
}

pub fn open_task_pr_in_app(app: &AppHandle, window_focus: &dyn WindowFocusAdapter, task_id: i64) {
    focus_main_window(app, window_focus);

    if let Err(err) = app.emit(OPEN_TASK_PR_EVENT, OpenTaskPrPayload { task_id }) {
        klingkrunk_core::logging::warn(
            "app.notifications",
            "Failed to emit open task PR event",
            serde_json::json!({
                "event": OPEN_TASK_PR_EVENT,
                "task_id": task_id,
                "origin_error": err.to_string(),
            }),
        );
    }
}

pub fn open_task_workflow_in_app(
    app: &AppHandle,
    window_focus: &dyn WindowFocusAdapter,
    task_id: i64,
) {
    focus_main_window(app, window_focus);

    if let Err(err) = app.emit(
        OPEN_TASK_WORKFLOW_EVENT,
        OpenTaskWorkflowPayload { task_id },
    ) {
        klingkrunk_core::logging::warn(
            "app.notifications",
            "Failed to emit open task workflow event",
            serde_json::json!({
                "event": OPEN_TASK_WORKFLOW_EVENT,
                "task_id": task_id,
                "origin_error": err.to_string(),
            }),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::os::NotificationBoxFuture;
    use std::sync::Mutex;

    struct RecordingNotificationAdapter {
        ready: Mutex<Vec<i64>>,
        merged: Mutex<Vec<i64>>,
        approvals: Mutex<Vec<(i64, String, String, String)>>,
        errors: Mutex<Vec<(i64, String, String)>>,
        test_result: Result<(), String>,
    }

    impl RecordingNotificationAdapter {
        fn new(test_result: Result<(), String>) -> Self {
            Self {
                ready: Mutex::new(Vec::new()),
                merged: Mutex::new(Vec::new()),
                approvals: Mutex::new(Vec::new()),
                errors: Mutex::new(Vec::new()),
                test_result,
            }
        }
    }

    impl NotificationAdapter for RecordingNotificationAdapter {
        fn init(&self, _action_tx: mpsc::UnboundedSender<NotificationAction>) {}

        fn send_pr_ready(&self, notification: &PrNotification<'_>) {
            self.ready.lock().unwrap().push(notification.task_id);
        }

        fn send_pr_merged(&self, notification: &PrNotification<'_>) {
            self.merged.lock().unwrap().push(notification.task_id);
        }

        fn send_approval_required(&self, notification: &ApprovalNotification<'_>) {
            self.approvals.lock().unwrap().push((
                notification.task_id,
                notification.title.to_string(),
                notification.subtitle.to_string(),
                notification.body.to_string(),
            ));
        }

        fn send_error(&self, task_id: i64, title: &str, body: &str) {
            self.errors
                .lock()
                .unwrap()
                .push((task_id, title.to_string(), body.to_string()));
        }

        fn send_test(&self) -> NotificationBoxFuture<'_, Result<(), String>> {
            let res = self.test_result.clone();
            Box::pin(async move { res })
        }
    }

    #[test]
    fn focused_window_suppresses_pr_ready_and_merged_notifications() {
        let adapter = RecordingNotificationAdapter::new(Ok(()));
        let notif = PrNotification {
            task_id: 11,
            title: "PR Ready",
            subtitle: "Repo",
            body: "Ready to merge",
            pr_url: "https://example.com/pr/11",
        };

        send_pr_ready_with_focus(true, &adapter, &notif);
        send_pr_merged_with_focus(true, &adapter, &notif);
        assert!(adapter.ready.lock().unwrap().is_empty());
        assert!(adapter.merged.lock().unwrap().is_empty());

        send_pr_ready_with_focus(false, &adapter, &notif);
        send_pr_merged_with_focus(false, &adapter, &notif);
        assert_eq!(*adapter.ready.lock().unwrap(), vec![11]);
        assert_eq!(*adapter.merged.lock().unwrap(), vec![11]);
    }

    #[test]
    fn focus_and_setting_suppress_approval_notifications() {
        let adapter = RecordingNotificationAdapter::new(Ok(()));
        let notif = ApprovalNotification {
            task_id: 21,
            title: "Claude Approval Required",
            subtitle: "SF-21: Fix workflow",
            body: "Bash: rm -rf tmp",
        };

        // Focused -> suppressed even when enabled
        send_approval_required_with_focus(true, true, &adapter, &notif);
        assert!(adapter.approvals.lock().unwrap().is_empty());

        // Disabled -> suppressed even when unfocused
        send_approval_required_with_focus(false, false, &adapter, &notif);
        assert!(adapter.approvals.lock().unwrap().is_empty());

        // Unfocused and enabled -> dispatched
        send_approval_required_with_focus(false, true, &adapter, &notif);
        assert_eq!(
            *adapter.approvals.lock().unwrap(),
            vec![(
                21,
                "Claude Approval Required".to_string(),
                "SF-21: Fix workflow".to_string(),
                "Bash: rm -rf tmp".to_string(),
            )]
        );
    }

    #[tokio::test]
    async fn send_test_notification_propagates_adapter_result() {
        let ok_adapter = RecordingNotificationAdapter::new(Ok(()));
        assert!(send_test_notification(&ok_adapter).await.is_ok());

        let err_adapter = RecordingNotificationAdapter::new(Err("boom".to_string()));
        assert_eq!(
            send_test_notification(&err_adapter).await.unwrap_err(),
            "boom"
        );
    }

    #[tokio::test]
    async fn dispatch_notification_action_handles_merge_open_dismiss_and_errors() {
        let adapter = RecordingNotificationAdapter::new(Ok(()));
        let opened = Arc::new(Mutex::new(Vec::new()));
        let opened_workflows = Arc::new(Mutex::new(Vec::new()));

        // Squash merge success
        let opened_clone = Arc::clone(&opened);
        let wf_clone = Arc::clone(&opened_workflows);
        dispatch_notification_action(
            NotificationAction::SquashMerge { task_id: 5 },
            &adapter,
            |_| async { Ok(()) },
            move |id| opened_clone.lock().unwrap().push(id),
            move |id| wf_clone.lock().unwrap().push(id),
        )
        .await;
        assert!(adapter.errors.lock().unwrap().is_empty());
        assert!(opened.lock().unwrap().is_empty());
        assert!(opened_workflows.lock().unwrap().is_empty());

        // Squash merge error -> sends error notification and opens task PR
        let opened_clone = Arc::clone(&opened);
        let wf_clone = Arc::clone(&opened_workflows);
        dispatch_notification_action(
            NotificationAction::SquashMerge { task_id: 6 },
            &adapter,
            |_| async { Err("merge conflict".to_string()) },
            move |id| opened_clone.lock().unwrap().push(id),
            move |id| wf_clone.lock().unwrap().push(id),
        )
        .await;
        assert_eq!(
            *adapter.errors.lock().unwrap(),
            vec![(
                6,
                "Squash & Merge Failed".to_string(),
                "merge conflict".to_string()
            )]
        );
        assert_eq!(*opened.lock().unwrap(), vec![6]);

        // Open action -> opens task PR
        let opened_clone = Arc::clone(&opened);
        let wf_clone = Arc::clone(&opened_workflows);
        dispatch_notification_action(
            NotificationAction::Open { task_id: 7 },
            &adapter,
            |_| async { Ok(()) },
            move |id| opened_clone.lock().unwrap().push(id),
            move |id| wf_clone.lock().unwrap().push(id),
        )
        .await;
        assert_eq!(*opened.lock().unwrap(), vec![6, 7]);
        assert!(opened_workflows.lock().unwrap().is_empty());

        // OpenWorkflow action -> opens task workflow without opening PR
        let opened_clone = Arc::clone(&opened);
        let wf_clone = Arc::clone(&opened_workflows);
        dispatch_notification_action(
            NotificationAction::OpenWorkflow { task_id: 9 },
            &adapter,
            |_| async { Ok(()) },
            move |id| opened_clone.lock().unwrap().push(id),
            move |id| wf_clone.lock().unwrap().push(id),
        )
        .await;
        assert_eq!(*opened.lock().unwrap(), vec![6, 7]);
        assert_eq!(*opened_workflows.lock().unwrap(), vec![9]);

        // Dismiss / invalid task id -> ignored and warns for invalid non-dismiss action
        let opened_clone = Arc::clone(&opened);
        let wf_clone = Arc::clone(&opened_workflows);
        dispatch_notification_action(
            NotificationAction::Dismiss { task_id: 8 },
            &adapter,
            |_| async { Err("should not run".to_string()) },
            move |id| opened_clone.lock().unwrap().push(id),
            move |id| wf_clone.lock().unwrap().push(id),
        )
        .await;

        let (_, logs) = klingkrunk_core::logging::capture_logs_async(async {
            let opened_clone = Arc::clone(&opened);
            let wf_clone = Arc::clone(&opened_workflows);
            dispatch_notification_action(
                NotificationAction::Open { task_id: 0 },
                &adapter,
                |_| async { Ok(()) },
                move |id| opened_clone.lock().unwrap().push(id),
                move |id| wf_clone.lock().unwrap().push(id),
            )
            .await;

            let opened_clone = Arc::clone(&opened);
            let wf_clone = Arc::clone(&opened_workflows);
            dispatch_notification_action(
                NotificationAction::OpenWorkflow { task_id: -3 },
                &adapter,
                |_| async { Ok(()) },
                move |id| opened_clone.lock().unwrap().push(id),
                move |id| wf_clone.lock().unwrap().push(id),
            )
            .await;
        })
        .await;

        assert_eq!(*opened.lock().unwrap(), vec![6, 7]);
        assert_eq!(*opened_workflows.lock().unwrap(), vec![9]);
        assert_eq!(logs.len(), 2);
        assert!(
            logs.iter()
                .all(|l| l.message == "Ignoring notification action with invalid task_id")
        );
    }
}
