use crate::os::{
    ApprovalNotification, NotificationAction, NotificationAdapter, NotificationBoxFuture,
    PrNotification, SleepLockAdapter, SleepLockHandle, SleepLockKind, TRAY_ID, TRAY_TOOLTIP,
    TitleBarAdapter, TrayAdapter, TrayIconSpec, WindowFocusAdapter, sanitize_cstr,
};
use tokio::sync::mpsc;

const NOTIFY_SEND_BIN: &str = "notify-send";
const NOTIFY_APP_NAME_ARG: &str = "--app-name=KlingKrunk";
const URGENCY_CRITICAL: &str = "critical";

pub(crate) fn format_linux_notification_body(subtitle: &str, body: &str) -> String {
    let subtitle = sanitize_cstr(subtitle).trim().to_string();
    let body = sanitize_cstr(body).trim().to_string();
    match (subtitle.is_empty(), body.is_empty()) {
        (true, _) => body,
        (false, true) => subtitle,
        (false, false) => format!("{subtitle}\n{body}"),
    }
}

pub(crate) fn build_notify_send_args(
    title: &str,
    subtitle: &str,
    body: &str,
    urgency: Option<&str>,
) -> Vec<String> {
    let mut args = vec![NOTIFY_APP_NAME_ARG.to_string()];
    if let Some(level) = urgency {
        args.push(format!("--urgency={level}"));
    }
    args.push("--".to_string());
    args.push(sanitize_cstr(title));
    args.push(format_linux_notification_body(subtitle, body));
    args
}

fn spawn_notify_send(title: &str, subtitle: &str, body: &str, urgency: Option<&'static str>) {
    let args = build_notify_send_args(title, subtitle, body, urgency);

    std::thread::spawn(move || {
        match std::process::Command::new(NOTIFY_SEND_BIN)
            .args(&args)
            .output()
        {
            Ok(out) if !out.status.success() => {
                let stderr = String::from_utf8_lossy(&out.stderr);
                klingkrunk_core::logging::warn(
                    "os.linux.notifications",
                    "notify-send notification failed",
                    serde_json::json!({ "origin_error": stderr.trim() }),
                );
            }
            Err(err) => {
                klingkrunk_core::logging::warn(
                    "os.linux.notifications",
                    "Failed to run notify-send notification",
                    serde_json::json!({ "origin_error": err.to_string() }),
                );
            }
            _ => {}
        }
    });
}

#[derive(Default)]
pub struct LinuxNotificationAdapter;

impl LinuxNotificationAdapter {
    pub fn new() -> Self {
        Self
    }
}

impl NotificationAdapter for LinuxNotificationAdapter {
    fn init(&self, _action_tx: mpsc::UnboundedSender<NotificationAction>) {}

    fn send_pr_ready(&self, notification: &PrNotification<'_>) {
        spawn_notify_send(
            notification.title,
            notification.subtitle,
            notification.body,
            None,
        );
    }

    fn send_pr_merged(&self, notification: &PrNotification<'_>) {
        spawn_notify_send(
            notification.title,
            notification.subtitle,
            notification.body,
            None,
        );
    }

    fn send_approval_required(&self, notification: &ApprovalNotification<'_>) {
        spawn_notify_send(
            notification.title,
            notification.subtitle,
            notification.body,
            None,
        );
    }

    fn send_error(&self, _task_id: i64, title: &str, body: &str) {
        spawn_notify_send(title, "", body, Some(URGENCY_CRITICAL));
    }

    fn send_test(&self) -> NotificationBoxFuture<'_, Result<(), String>> {
        Box::pin(async {
            let args = build_notify_send_args(
                "KlingKrunk Notifications Enabled",
                "",
                "Linux desktop notifications are working for PR updates.",
                None,
            );
            let output = tokio::task::spawn_blocking(move || {
                std::process::Command::new(NOTIFY_SEND_BIN)
                    .args(&args)
                    .output()
            })
            .await
            .map_err(|e| format!("Notification test task failed: {e}"))?;

            match output {
                Ok(out) if out.status.success() => Ok(()),
                Ok(out) => {
                    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    Err(if stderr.is_empty() {
                        "Failed to send Linux notification via notify-send.".to_string()
                    } else {
                        format!("notify-send failed: {stderr}")
                    })
                }
                Err(err) => Err(format!(
                    "Failed to run notify-send (install libnotify-bin): {err}"
                )),
            }
        })
    }
}

pub struct LinuxTrayAdapter;

impl TrayAdapter for LinuxTrayAdapter {
    fn tray_icon_spec(&self) -> Option<TrayIconSpec> {
        Some(TrayIconSpec {
            id: TRAY_ID,
            tooltip: TRAY_TOOLTIP,
            icon_png_bytes: include_bytes!("../../icons/32x32.png"),
            icon_as_template: false,
            show_menu_on_left_click: true,
        })
    }
}

pub struct LinuxWindowFocusAdapter;

impl WindowFocusAdapter for LinuxWindowFocusAdapter {
    fn activate_app(&self) {}

    fn hide_on_close_requested(&self) -> bool {
        false
    }
}

pub use klingkrunk_core::os::LinuxDefaultShellAdapter;
#[cfg(test)]
use klingkrunk_core::os::{ShellSpec, resolve_linux_shell};
#[cfg(test)]
use std::path::Path;

pub struct LinuxTitleBarAdapter;

impl TitleBarAdapter for LinuxTitleBarAdapter {
    unsafe fn attach_window(
        &self,
        _native_window_handle: *mut std::ffi::c_void,
        _title_bar_height: f64,
    ) {
    }

    unsafe fn refresh_window(&self, _native_window_handle: *mut std::ffi::c_void) {}
}

pub struct LinuxSleepLockAdapter;

impl SleepLockAdapter for LinuxSleepLockAdapter {
    fn acquire(&self, _kind: SleepLockKind, _reason: &str) -> Result<SleepLockHandle, String> {
        Ok(SleepLockHandle::NOOP)
    }

    fn release(&self, _kind: SleepLockKind, _handle: SleepLockHandle) -> Result<(), String> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn linux_notification_body_combines_subtitle_and_body() {
        assert_eq!(format_linux_notification_body("Sub", "Body"), "Sub\nBody");
        assert_eq!(format_linux_notification_body("", "Body"), "Body");
        assert_eq!(format_linux_notification_body("Sub", ""), "Sub");
        assert_eq!(
            format_linux_notification_body("Sub\0", "Bo\0dy"),
            "Sub\nBody"
        );
    }

    #[test]
    fn linux_notify_send_args_include_app_name_optional_urgency_and_sanitized_fields() {
        assert_eq!(
            build_notify_send_args("PR Ready", "org/repo", "Checks passed", None),
            vec![
                NOTIFY_APP_NAME_ARG.to_string(),
                "--".to_string(),
                "PR Ready".to_string(),
                "org/repo\nChecks passed".to_string(),
            ]
        );
        assert_eq!(
            build_notify_send_args("Err\0or", "", "Fa\0iled", Some(URGENCY_CRITICAL)),
            vec![
                NOTIFY_APP_NAME_ARG.to_string(),
                "--urgency=critical".to_string(),
                "--".to_string(),
                "Error".to_string(),
                "Failed".to_string(),
            ]
        );
    }

    #[test]
    fn linux_tray_spec_uses_non_template_icon() {
        let adapter = LinuxTrayAdapter;
        let spec = adapter
            .tray_icon_spec()
            .expect("Linux tray must be enabled");
        assert_eq!(spec.id, TRAY_ID);
        assert_eq!(spec.tooltip, TRAY_TOOLTIP);
        assert!(!spec.icon_as_template);
        assert!(spec.show_menu_on_left_click);
        assert!(!spec.icon_png_bytes.is_empty());
    }

    #[test]
    fn linux_window_focus_does_not_hide_on_close() {
        let adapter = LinuxWindowFocusAdapter;
        adapter.activate_app();
        assert!(!adapter.hide_on_close_requested());
    }

    #[test]
    fn linux_default_shell_prefers_existing_env_shell_then_bash_then_sh() {
        assert_eq!(
            resolve_linux_shell(Some("/usr/bin/fish"), |p| p == Path::new("/usr/bin/fish")),
            ShellSpec {
                program: "/usr/bin/fish".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        assert_eq!(
            resolve_linux_shell(Some("/missing/shell"), |p| p == Path::new("/bin/bash")),
            ShellSpec {
                program: "/bin/bash".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        assert_eq!(
            resolve_linux_shell(None, |p| p == Path::new("/bin/sh")),
            ShellSpec {
                program: "/bin/sh".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        assert_eq!(
            resolve_linux_shell(None, |_| false),
            ShellSpec {
                program: "sh".to_string(),
                args: vec!["-l".to_string()],
            }
        );
    }

    #[test]
    fn linux_sleep_lock_adapter_is_safe_noop() {
        let adapter = LinuxSleepLockAdapter;
        for kind in [SleepLockKind::SystemIdle, SleepLockKind::Display] {
            let handle = adapter.acquire(kind, "test").unwrap();
            assert_eq!(handle, SleepLockHandle::NOOP);
            adapter.release(kind, handle).unwrap();
        }
    }
}
