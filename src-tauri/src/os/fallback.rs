use crate::os::{
    DefaultShellAdapter, NotificationAction, NotificationAdapter, NotificationBoxFuture,
    PrNotification, ShellSpec, SleepLockAdapter, SleepLockHandle, SleepLockKind, TitleBarAdapter,
    TrayAdapter, TrayIconSpec, WindowFocusAdapter,
};
use tokio::sync::mpsc;

pub struct FallbackNotificationAdapter;

impl NotificationAdapter for FallbackNotificationAdapter {
    fn init(&self, _action_tx: mpsc::UnboundedSender<NotificationAction>) {}

    fn send_pr_ready(&self, _notification: &PrNotification<'_>) {}

    fn send_pr_merged(&self, _notification: &PrNotification<'_>) {}

    fn send_error(&self, _task_id: i64, _title: &str, _body: &str) {}

    fn send_test(&self) -> NotificationBoxFuture<'_, Result<(), String>> {
        Box::pin(async { Ok(()) })
    }
}

pub struct FallbackTrayAdapter;

impl TrayAdapter for FallbackTrayAdapter {
    fn tray_icon_spec(&self) -> Option<TrayIconSpec> {
        None
    }
}

pub struct FallbackWindowFocusAdapter;

impl WindowFocusAdapter for FallbackWindowFocusAdapter {
    fn activate_app(&self) {}

    fn hide_on_close_requested(&self) -> bool {
        false
    }
}

pub(crate) fn resolve_fallback_shell(
    env_shell: Option<&str>,
    env_comspec: Option<&str>,
) -> ShellSpec {
    if let Some(shell) = env_shell.map(str::trim).filter(|s| !s.is_empty()) {
        return ShellSpec {
            program: shell.to_string(),
            args: Vec::new(),
        };
    }
    if let Some(comspec) = env_comspec.map(str::trim).filter(|s| !s.is_empty()) {
        return ShellSpec {
            program: comspec.to_string(),
            args: Vec::new(),
        };
    }
    ShellSpec {
        program: "/bin/sh".to_string(),
        args: Vec::new(),
    }
}

pub struct FallbackDefaultShellAdapter;

impl DefaultShellAdapter for FallbackDefaultShellAdapter {
    fn default_shell(&self) -> ShellSpec {
        let env_shell = std::env::var("SHELL").ok();
        let env_comspec = std::env::var("COMSPEC").ok();
        resolve_fallback_shell(env_shell.as_deref(), env_comspec.as_deref())
    }
}

pub struct FallbackTitleBarAdapter;

impl TitleBarAdapter for FallbackTitleBarAdapter {
    unsafe fn attach_window(
        &self,
        _native_window_handle: *mut std::ffi::c_void,
        _title_bar_height: f64,
    ) {
    }

    unsafe fn refresh_window(&self, _native_window_handle: *mut std::ffi::c_void) {}
}

pub struct FallbackSleepLockAdapter;

impl SleepLockAdapter for FallbackSleepLockAdapter {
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

    #[tokio::test]
    async fn fallback_notification_adapter_is_safe_noop() {
        let adapter = FallbackNotificationAdapter;
        let (tx, _rx) = mpsc::unbounded_channel();
        adapter.init(tx);
        let notif = PrNotification {
            task_id: 1,
            title: "PR Ready",
            subtitle: "Repo",
            body: "All checks passed",
            pr_url: "https://example.com/pr/1",
        };
        adapter.send_pr_ready(&notif);
        adapter.send_pr_merged(&notif);
        adapter.send_error(1, "Error", "Failed");
        assert!(adapter.send_test().await.is_ok());
    }

    #[test]
    fn fallback_tray_adapter_is_disabled() {
        assert!(FallbackTrayAdapter.tray_icon_spec().is_none());
    }

    #[test]
    fn fallback_window_focus_does_not_hide_on_close() {
        let adapter = FallbackWindowFocusAdapter;
        adapter.activate_app();
        assert!(!adapter.hide_on_close_requested());
    }

    #[test]
    fn fallback_default_shell_prefers_shell_then_comspec_then_sh() {
        assert_eq!(
            resolve_fallback_shell(Some("/bin/zsh"), Some("C:\\Windows\\System32\\cmd.exe")),
            ShellSpec {
                program: "/bin/zsh".to_string(),
                args: Vec::new(),
            }
        );
        assert_eq!(
            resolve_fallback_shell(None, Some("C:\\Windows\\System32\\cmd.exe")),
            ShellSpec {
                program: "C:\\Windows\\System32\\cmd.exe".to_string(),
                args: Vec::new(),
            }
        );
        assert_eq!(
            resolve_fallback_shell(None, None),
            ShellSpec {
                program: "/bin/sh".to_string(),
                args: Vec::new(),
            }
        );
    }

    #[test]
    fn fallback_sleep_lock_adapter_is_safe_noop() {
        let adapter = FallbackSleepLockAdapter;
        for kind in [SleepLockKind::SystemIdle, SleepLockKind::Display] {
            let handle = adapter.acquire(kind, "test").unwrap();
            assert_eq!(handle, SleepLockHandle::NOOP);
            adapter.release(kind, handle).unwrap();
        }
    }
}
