use crate::os::{
    ApprovalNotification, NotificationAction, NotificationAdapter, NotificationBoxFuture,
    PrNotification, SleepLockAdapter, SleepLockHandle, SleepLockKind, TRAY_ID, TRAY_TOOLTIP,
    TitleBarAdapter, TrayAdapter, TrayIconSpec, WindowFocusAdapter,
    compute_title_bar_control_layout, sanitize_cstr,
};
use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use tokio::sync::mpsc;

const ACTION_SQUASH_MERGE: &str = "PR_ACTION_SQUASH_MERGE";
const ACTION_OPEN: &str = "PR_ACTION_OPEN";
const ACTION_WORKFLOW_OPEN: &str = "WORKFLOW_ACTION_OPEN";
const ACTION_DISMISS: &str = "PR_ACTION_DISMISS";
const CATEGORY_AGENT_APPROVAL: &str = "AGENT_APPROVAL_CATEGORY";
const APPLE_DEFAULT_ACTION: &str = "com.apple.UNNotificationDefaultActionIdentifier";
const APPLE_DISMISS_ACTION: &str = "com.apple.UNNotificationDismissActionIdentifier";

static ACTION_TX: OnceLock<mpsc::UnboundedSender<NotificationAction>> = OnceLock::new();
static UN_CENTER_AVAILABLE: AtomicBool = AtomicBool::new(false);

unsafe extern "C" {
    fn sf_notifications_init(callback: extern "C" fn(i64, *const c_char, *const c_char)) -> bool;
    fn sf_notifications_send_pr_ready(
        task_id: i64,
        title: *const c_char,
        subtitle: *const c_char,
        body: *const c_char,
        pr_url: *const c_char,
    );
    fn sf_notifications_send_pr_merged(
        task_id: i64,
        title: *const c_char,
        subtitle: *const c_char,
        body: *const c_char,
        pr_url: *const c_char,
    );
    fn sf_notifications_send_approval_required(
        task_id: i64,
        title: *const c_char,
        subtitle: *const c_char,
        body: *const c_char,
    );
    fn sf_notifications_send_error(task_id: i64, title: *const c_char, body: *const c_char);
    fn sf_notifications_send_test(
        error_buf: *mut c_char,
        error_buf_len: std::os::raw::c_int,
    ) -> bool;
    fn sf_activate_app();
    fn sf_macos_titlebar_attach(
        ns_window_ptr: *mut std::ffi::c_void,
        title_bar_height: f64,
        layout_cb: TitleBarLayoutCallback,
    );
    fn sf_macos_titlebar_refresh(ns_window_ptr: *mut std::ffi::c_void);
    fn sf_macos_sleep_acquire(
        kind: i32,
        reason: *const c_char,
        out_assertion_id: *mut u32,
        error_buf: *mut c_char,
        error_buf_len: std::os::raw::c_int,
    ) -> bool;
    fn sf_macos_sleep_release(
        assertion_id: u32,
        error_buf: *mut c_char,
        error_buf_len: std::os::raw::c_int,
    ) -> bool;
}

fn read_c_error_buf(buf: &[u8]) -> String {
    let len = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
    String::from_utf8_lossy(&buf[..len]).trim().to_string()
}

pub(crate) fn map_macos_action(
    task_id: i64,
    category_id: &str,
    action_id: &str,
) -> NotificationAction {
    match action_id {
        ACTION_SQUASH_MERGE => NotificationAction::SquashMerge { task_id },
        ACTION_WORKFLOW_OPEN => NotificationAction::OpenWorkflow { task_id },
        APPLE_DEFAULT_ACTION if category_id == CATEGORY_AGENT_APPROVAL => {
            NotificationAction::OpenWorkflow { task_id }
        }
        ACTION_OPEN | APPLE_DEFAULT_ACTION => NotificationAction::Open { task_id },
        ACTION_DISMISS | APPLE_DISMISS_ACTION | "" => NotificationAction::Dismiss { task_id },
        other => NotificationAction::Unknown {
            task_id,
            action_id: other.to_string(),
        },
    }
}

extern "C" fn on_notification_action(
    task_id: i64,
    category_id: *const c_char,
    action_id: *const c_char,
) {
    let raw_category = if category_id.is_null() {
        String::new()
    } else {
        unsafe { CStr::from_ptr(category_id) }
            .to_string_lossy()
            .into_owned()
    };
    let raw_action = if action_id.is_null() {
        String::new()
    } else {
        unsafe { CStr::from_ptr(action_id) }
            .to_string_lossy()
            .into_owned()
    };
    if let Some(tx) = ACTION_TX.get() {
        let _ = tx.send(map_macos_action(task_id, &raw_category, &raw_action));
    }
}

fn send_osascript_notification(title: &str, subtitle: &str, body: &str) {
    let title = sanitize_cstr(title);
    let subtitle = sanitize_cstr(subtitle);
    let body = sanitize_cstr(body);

    std::thread::spawn(move || {
        let output = std::process::Command::new("osascript")
            .args([
                "-e",
                "on run argv",
                "-e",
                "if (count of argv) >= 3 and (item 3 of argv) is not \"\" then",
                "-e",
                "display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv) sound name \"default\"",
                "-e",
                "else",
                "-e",
                "display notification (item 1 of argv) with title (item 2 of argv) sound name \"default\"",
                "-e",
                "end if",
                "-e",
                "end run",
                "--",
                &body,
                &title,
                &subtitle,
            ])
            .output();
        match output {
            Ok(out) if !out.status.success() => {
                let stderr = String::from_utf8_lossy(&out.stderr);
                klingkrunk_core::logging::warn(
                    "os.macos.notifications",
                    "osascript notification failed",
                    serde_json::json!({ "origin_error": stderr.trim() }),
                );
            }
            Err(err) => {
                klingkrunk_core::logging::warn(
                    "os.macos.notifications",
                    "Failed to run osascript notification",
                    serde_json::json!({ "origin_error": err.to_string() }),
                );
            }
            _ => {}
        }
    });
}

fn send_pr_notification_with(
    notification: &PrNotification<'_>,
    sender: unsafe extern "C" fn(i64, *const c_char, *const c_char, *const c_char, *const c_char),
) {
    if !UN_CENTER_AVAILABLE.load(Ordering::Relaxed) {
        send_osascript_notification(notification.title, notification.subtitle, notification.body);
        return;
    }

    let Ok(c_title) = CString::new(sanitize_cstr(notification.title)) else {
        return;
    };
    let Ok(c_subtitle) = CString::new(sanitize_cstr(notification.subtitle)) else {
        return;
    };
    let Ok(c_body) = CString::new(sanitize_cstr(notification.body)) else {
        return;
    };
    let Ok(c_pr_url) = CString::new(sanitize_cstr(notification.pr_url)) else {
        return;
    };
    unsafe {
        sender(
            notification.task_id,
            c_title.as_ptr(),
            c_subtitle.as_ptr(),
            c_body.as_ptr(),
            c_pr_url.as_ptr(),
        );
    }
}

#[derive(Default)]
pub struct MacosNotificationAdapter;

impl MacosNotificationAdapter {
    pub fn new() -> Self {
        Self
    }
}

impl NotificationAdapter for MacosNotificationAdapter {
    fn init(&self, action_tx: mpsc::UnboundedSender<NotificationAction>) {
        let _ = ACTION_TX.set(action_tx);
        let ok = unsafe { sf_notifications_init(on_notification_action) };
        UN_CENTER_AVAILABLE.store(ok, Ordering::Relaxed);
        if !ok {
            klingkrunk_core::logging::info(
                "os.macos.notifications",
                "macOS UNUserNotificationCenter unavailable; using osascript fallback",
                serde_json::json!({}),
            );
        }
    }

    fn send_pr_ready(&self, notification: &PrNotification<'_>) {
        send_pr_notification_with(notification, sf_notifications_send_pr_ready);
    }

    fn send_pr_merged(&self, notification: &PrNotification<'_>) {
        send_pr_notification_with(notification, sf_notifications_send_pr_merged);
    }

    fn send_approval_required(&self, notification: &ApprovalNotification<'_>) {
        if !UN_CENTER_AVAILABLE.load(Ordering::Relaxed) {
            send_osascript_notification(
                notification.title,
                notification.subtitle,
                notification.body,
            );
            return;
        }
        let Ok(c_title) = CString::new(sanitize_cstr(notification.title)) else {
            return;
        };
        let Ok(c_subtitle) = CString::new(sanitize_cstr(notification.subtitle)) else {
            return;
        };
        let Ok(c_body) = CString::new(sanitize_cstr(notification.body)) else {
            return;
        };
        unsafe {
            sf_notifications_send_approval_required(
                notification.task_id,
                c_title.as_ptr(),
                c_subtitle.as_ptr(),
                c_body.as_ptr(),
            );
        }
    }

    fn send_error(&self, task_id: i64, title: &str, body: &str) {
        if !UN_CENTER_AVAILABLE.load(Ordering::Relaxed) {
            send_osascript_notification(title, "", body);
            return;
        }
        let Ok(c_title) = CString::new(sanitize_cstr(title)) else {
            return;
        };
        let Ok(c_body) = CString::new(sanitize_cstr(body)) else {
            return;
        };
        unsafe {
            sf_notifications_send_error(task_id, c_title.as_ptr(), c_body.as_ptr());
        }
    }

    fn send_test(&self) -> NotificationBoxFuture<'_, Result<(), String>> {
        Box::pin(async {
            if !UN_CENTER_AVAILABLE.load(Ordering::Relaxed) {
                send_osascript_notification(
                    "KlingKrunk Notifications Enabled",
                    "KlingKrunk",
                    "macOS notifications are working for PR updates.",
                );
                return Ok(());
            }
            tokio::task::spawn_blocking(|| {
                let mut buf = [0u8; 512];
                let ok = unsafe {
                    sf_notifications_send_test(
                        buf.as_mut_ptr() as *mut c_char,
                        buf.len() as std::os::raw::c_int,
                    )
                };
                if ok {
                    Ok(())
                } else {
                    let msg = read_c_error_buf(&buf);
                    Err(if msg.is_empty() {
                        "Failed to send macOS notification.".to_string()
                    } else {
                        msg
                    })
                }
            })
            .await
            .map_err(|e| format!("Notification test task failed: {e}"))?
        })
    }
}

pub struct MacosTrayAdapter;

impl TrayAdapter for MacosTrayAdapter {
    fn tray_icon_spec(&self) -> Option<TrayIconSpec> {
        Some(TrayIconSpec {
            id: TRAY_ID,
            tooltip: TRAY_TOOLTIP,
            icon_png_bytes: include_bytes!("../../../resources/logo_mac.png"),
            icon_as_template: true,
            show_menu_on_left_click: true,
        })
    }
}

pub struct MacosWindowFocusAdapter;

impl WindowFocusAdapter for MacosWindowFocusAdapter {
    fn activate_app(&self) {
        unsafe {
            sf_activate_app();
        }
    }

    fn hide_on_close_requested(&self) -> bool {
        true
    }
}

pub use klingkrunk_core::os::MacosDefaultShellAdapter;
#[cfg(test)]
use klingkrunk_core::os::{DefaultShellAdapter, ShellSpec, resolve_macos_shell};

#[repr(C)]
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct CTitleBarControlLayout {
    pub container_y: f64,
    pub container_height: f64,
    pub button_y: f64,
}

type TitleBarLayoutCallback = extern "C" fn(
    window_height: f64,
    title_bar_height: f64,
    button_height: f64,
    fullscreen: bool,
    out_layout: *mut CTitleBarControlLayout,
) -> bool;

pub(crate) extern "C" fn compute_title_bar_layout_cb(
    window_height: f64,
    title_bar_height: f64,
    button_height: f64,
    fullscreen: bool,
    out_layout: *mut CTitleBarControlLayout,
) -> bool {
    if out_layout.is_null() {
        return false;
    }
    let Some(layout) = compute_title_bar_control_layout(
        window_height,
        title_bar_height,
        button_height,
        fullscreen,
    ) else {
        return false;
    };
    unsafe {
        *out_layout = CTitleBarControlLayout {
            container_y: layout.container_y,
            container_height: layout.container_height,
            button_y: layout.button_y,
        };
    }
    true
}

pub struct MacosTitleBarAdapter;

impl TitleBarAdapter for MacosTitleBarAdapter {
    unsafe fn attach_window(
        &self,
        native_window_handle: *mut std::ffi::c_void,
        title_bar_height: f64,
    ) {
        if native_window_handle.is_null() {
            return;
        }
        unsafe {
            sf_macos_titlebar_attach(
                native_window_handle,
                title_bar_height,
                compute_title_bar_layout_cb,
            );
        }
    }

    unsafe fn refresh_window(&self, native_window_handle: *mut std::ffi::c_void) {
        if native_window_handle.is_null() {
            return;
        }
        unsafe {
            sf_macos_titlebar_refresh(native_window_handle);
        }
    }
}

const MACOS_SLEEP_LOCK_KIND_SYSTEM_IDLE: i32 = 0;
const MACOS_SLEEP_LOCK_KIND_DISPLAY: i32 = 1;

pub struct MacosSleepLockAdapter;

impl SleepLockAdapter for MacosSleepLockAdapter {
    fn acquire(&self, kind: SleepLockKind, reason: &str) -> Result<SleepLockHandle, String> {
        let kind_code = match kind {
            SleepLockKind::SystemIdle => MACOS_SLEEP_LOCK_KIND_SYSTEM_IDLE,
            SleepLockKind::Display => MACOS_SLEEP_LOCK_KIND_DISPLAY,
        };
        let c_reason = CString::new(sanitize_cstr(reason))
            .map_err(|e| format!("Invalid sleep lock reason: {e}"))?;
        let mut assertion_id: u32 = 0;
        let mut error_buf = [0u8; 256];
        let ok = unsafe {
            sf_macos_sleep_acquire(
                kind_code,
                c_reason.as_ptr(),
                &mut assertion_id,
                error_buf.as_mut_ptr() as *mut c_char,
                error_buf.len() as std::os::raw::c_int,
            )
        };
        if ok {
            Ok(SleepLockHandle::new(u64::from(assertion_id)))
        } else {
            let msg = read_c_error_buf(&error_buf);
            Err(if msg.is_empty() {
                format!("Failed to acquire macOS {} lock", kind.label())
            } else {
                msg
            })
        }
    }

    fn release(&self, kind: SleepLockKind, handle: SleepLockHandle) -> Result<(), String> {
        let assertion_id = u32::try_from(handle.as_raw())
            .map_err(|_| format!("Invalid macOS sleep assertion handle: {}", handle.as_raw()))?;
        let mut error_buf = [0u8; 256];
        let ok = unsafe {
            sf_macos_sleep_release(
                assertion_id,
                error_buf.as_mut_ptr() as *mut c_char,
                error_buf.len() as std::os::raw::c_int,
            )
        };
        if ok {
            Ok(())
        } else {
            let msg = read_c_error_buf(&error_buf);
            Err(if msg.is_empty() {
                format!("Failed to release macOS {} lock", kind.label())
            } else {
                msg
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_action_mapping_covers_known_apple_and_unknown_ids() {
        assert_eq!(
            map_macos_action(7, "PR_READY_CATEGORY", ACTION_SQUASH_MERGE),
            NotificationAction::SquashMerge { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, "PR_READY_CATEGORY", ACTION_OPEN),
            NotificationAction::Open { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, "PR_READY_CATEGORY", APPLE_DEFAULT_ACTION),
            NotificationAction::Open { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, CATEGORY_AGENT_APPROVAL, APPLE_DEFAULT_ACTION),
            NotificationAction::OpenWorkflow { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, CATEGORY_AGENT_APPROVAL, ACTION_WORKFLOW_OPEN),
            NotificationAction::OpenWorkflow { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, "", ACTION_WORKFLOW_OPEN),
            NotificationAction::OpenWorkflow { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, CATEGORY_AGENT_APPROVAL, ACTION_DISMISS),
            NotificationAction::Dismiss { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, "PR_READY_CATEGORY", ACTION_DISMISS),
            NotificationAction::Dismiss { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, "PR_READY_CATEGORY", APPLE_DISMISS_ACTION),
            NotificationAction::Dismiss { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, "PR_READY_CATEGORY", ""),
            NotificationAction::Dismiss { task_id: 7 }
        );
        assert_eq!(
            map_macos_action(7, "PR_READY_CATEGORY", "CUSTOM_ACTION"),
            NotificationAction::Unknown {
                task_id: 7,
                action_id: "CUSTOM_ACTION".to_string(),
            }
        );
    }

    #[test]
    fn macos_tray_spec_uses_template_icon() {
        let adapter = MacosTrayAdapter;
        let spec = adapter
            .tray_icon_spec()
            .expect("macOS tray must be enabled");
        assert_eq!(spec.id, TRAY_ID);
        assert_eq!(spec.tooltip, TRAY_TOOLTIP);
        assert!(spec.icon_as_template);
        assert!(spec.show_menu_on_left_click);
        assert!(!spec.icon_png_bytes.is_empty());
    }

    #[test]
    fn macos_window_focus_hides_on_close_requested() {
        let adapter = MacosWindowFocusAdapter;
        assert!(adapter.hide_on_close_requested());
    }

    #[test]
    fn macos_default_shell_prefers_bin_zsh_login_shell() {
        assert_eq!(
            resolve_macos_shell(true),
            ShellSpec {
                program: "/bin/zsh".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        assert_eq!(
            resolve_macos_shell(false),
            ShellSpec {
                program: "zsh".to_string(),
                args: vec!["-l".to_string()],
            }
        );
        let live = MacosDefaultShellAdapter.default_shell();
        assert_eq!(live.args, vec!["-l".to_string()]);
        assert!(live.program == "/bin/zsh" || live.program == "zsh");
    }

    #[test]
    fn macos_title_bar_layout_callback_bridges_pure_layout_and_rejects_invalid_inputs() {
        let mut out = CTitleBarControlLayout {
            container_y: 0.0,
            container_height: 0.0,
            button_y: 0.0,
        };
        assert!(compute_title_bar_layout_cb(
            600.0,
            crate::os::TITLE_BAR_HEIGHT_PX,
            16.0,
            false,
            &mut out
        ));
        assert_eq!(
            out,
            CTitleBarControlLayout {
                container_y: 555.0,
                container_height: 45.0,
                button_y: 14.5,
            }
        );

        assert!(!compute_title_bar_layout_cb(
            600.0,
            crate::os::TITLE_BAR_HEIGHT_PX,
            16.0,
            true,
            &mut out
        ));
        assert!(!compute_title_bar_layout_cb(
            600.0,
            crate::os::TITLE_BAR_HEIGHT_PX,
            16.0,
            false,
            std::ptr::null_mut()
        ));
    }

    #[test]
    fn macos_title_bar_adapter_handles_null_window_safely() {
        let adapter = MacosTitleBarAdapter;
        unsafe {
            adapter.attach_window(std::ptr::null_mut(), crate::os::TITLE_BAR_HEIGHT_PX);
            adapter.refresh_window(std::ptr::null_mut());
        }
    }

    #[test]
    fn macos_sleep_lock_adapter_acquires_and_releases_both_lock_types() {
        let adapter = MacosSleepLockAdapter;
        for kind in [SleepLockKind::SystemIdle, SleepLockKind::Display] {
            match adapter.acquire(kind, "KlingKrunk unit test") {
                Ok(handle) => {
                    assert_ne!(handle.as_raw(), 0);
                    adapter
                        .release(kind, handle)
                        .expect("IOKit sleep assertion release should succeed on macOS");
                }
                Err(err)
                    if err.contains("0xe00002c9")
                        || err.contains("0xe00002c1")
                        || err.contains("0xe00002e2") =>
                {
                    // Sandboxed test runners deny Mach IPC to powerd; verified unsandboxed.
                }
                Err(err) => {
                    panic!("Unexpected IOKit sleep assertion error for {kind:?}: {err}");
                }
            }
        }
    }

    #[test]
    fn macos_sleep_lock_adapter_rejects_invalid_release_handles() {
        let adapter = MacosSleepLockAdapter;
        let overflow_err = adapter
            .release(SleepLockKind::SystemIdle, SleepLockHandle::new(u64::MAX))
            .unwrap_err();
        assert!(overflow_err.contains("Invalid macOS sleep assertion handle"));
        // Handle 0 (kIOPMNullAssertionID) is a safe no-op.
        adapter
            .release(SleepLockKind::Display, SleepLockHandle::NOOP)
            .unwrap();
    }
}
