use serde::Serialize;
use std::ffi::{CStr, CString};
use std::os::raw::c_char;
use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::mpsc;

const ACTION_SQUASH_MERGE: &str = "PR_ACTION_SQUASH_MERGE";
const ACTION_OPEN: &str = "PR_ACTION_OPEN";
const ACTION_DISMISS: &str = "PR_ACTION_DISMISS";
const APPLE_DEFAULT_ACTION: &str = "com.apple.UNNotificationDefaultActionIdentifier";
const APPLE_DISMISS_ACTION: &str = "com.apple.UNNotificationDismissActionIdentifier";

pub const OPEN_TASK_PR_EVENT: &str = "open-task-pr";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenTaskPrPayload {
    pub task_id: i64,
}

static ACTION_TX: OnceLock<mpsc::UnboundedSender<(i64, String)>> = OnceLock::new();
#[cfg(target_os = "macos")]
static UN_CENTER_AVAILABLE: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
unsafe extern "C" {
    fn sf_notifications_init(callback: extern "C" fn(i64, *const c_char)) -> bool;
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
    fn sf_notifications_send_error(task_id: i64, title: *const c_char, body: *const c_char);
    fn sf_notifications_send_test(
        error_buf: *mut c_char,
        error_buf_len: std::os::raw::c_int,
    ) -> bool;
    fn sf_activate_app();
}

#[cfg(target_os = "macos")]
extern "C" fn on_notification_action(task_id: i64, action_id: *const c_char) {
    let action = if action_id.is_null() {
        String::new()
    } else {
        unsafe { CStr::from_ptr(action_id) }
            .to_string_lossy()
            .into_owned()
    };
    if let Some(tx) = ACTION_TX.get() {
        let _ = tx.send((task_id, action));
    }
}

pub fn init(app: AppHandle) {
    let (tx, mut rx) = mpsc::unbounded_channel::<(i64, String)>();
    let _ = ACTION_TX.set(tx);

    #[cfg(target_os = "macos")]
    {
        let ok = unsafe { sf_notifications_init(on_notification_action) };
        UN_CENTER_AVAILABLE.store(ok, Ordering::Relaxed);
        if !ok {
            eprintln!(
                "[notifications] macOS UNUserNotificationCenter unavailable (unbundled dev binary?); using osascript fallback"
            );
        }
    }

    tauri::async_runtime::spawn(async move {
        while let Some((task_id, action)) = rx.recv().await {
            if task_id <= 0 {
                continue;
            }
            match action.as_str() {
                ACTION_SQUASH_MERGE => {
                    if let Err(err) =
                        crate::tauri_adapters::squash_merge_task_pr(&app, task_id).await
                    {
                        send_merge_error_notification(task_id, "Squash & Merge Failed", &err);
                        open_task_pr_in_app(&app, task_id);
                    }
                }
                ACTION_OPEN | APPLE_DEFAULT_ACTION => {
                    open_task_pr_in_app(&app, task_id);
                }
                ACTION_DISMISS | APPLE_DISMISS_ACTION | "" => {}
                other => {
                    eprintln!(
                        "[notifications] unhandled notification action '{other}' for task {task_id}"
                    );
                }
            }
        }
    });
}

pub fn is_main_window_focused(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|w| w.is_focused().ok())
        .unwrap_or(false)
}

#[cfg(target_os = "macos")]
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
                eprintln!(
                    "[notifications] osascript notification failed: {}",
                    stderr.trim()
                );
            }
            Err(err) => {
                eprintln!("[notifications] failed to run osascript: {err}");
            }
            _ => {}
        }
    });
}

#[cfg(target_os = "macos")]
fn send_pr_notification_with(
    app: &AppHandle,
    task_id: i64,
    title: &str,
    subtitle: &str,
    body: &str,
    pr_url: &str,
    sender: unsafe extern "C" fn(i64, *const c_char, *const c_char, *const c_char, *const c_char),
) {
    if is_main_window_focused(app) {
        return;
    }

    if !UN_CENTER_AVAILABLE.load(Ordering::Relaxed) {
        send_osascript_notification(title, subtitle, body);
        return;
    }

    let Ok(c_title) = CString::new(sanitize_cstr(title)) else {
        return;
    };
    let Ok(c_subtitle) = CString::new(sanitize_cstr(subtitle)) else {
        return;
    };
    let Ok(c_body) = CString::new(sanitize_cstr(body)) else {
        return;
    };
    let Ok(c_pr_url) = CString::new(sanitize_cstr(pr_url)) else {
        return;
    };
    unsafe {
        sender(
            task_id,
            c_title.as_ptr(),
            c_subtitle.as_ptr(),
            c_body.as_ptr(),
            c_pr_url.as_ptr(),
        );
    }
}

pub fn send_pr_ready_notification(
    app: &AppHandle,
    task_id: i64,
    title: &str,
    subtitle: &str,
    body: &str,
    pr_url: &str,
) {
    #[cfg(target_os = "macos")]
    {
        send_pr_notification_with(
            app,
            task_id,
            title,
            subtitle,
            body,
            pr_url,
            sf_notifications_send_pr_ready,
        );
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, task_id, title, subtitle, body, pr_url);
    }
}

pub fn send_pr_merged_notification(
    app: &AppHandle,
    task_id: i64,
    title: &str,
    subtitle: &str,
    body: &str,
    pr_url: &str,
) {
    #[cfg(target_os = "macos")]
    {
        send_pr_notification_with(
            app,
            task_id,
            title,
            subtitle,
            body,
            pr_url,
            sf_notifications_send_pr_merged,
        );
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (app, task_id, title, subtitle, body, pr_url);
    }
}

pub fn send_merge_error_notification(task_id: i64, title: &str, body: &str) {
    #[cfg(target_os = "macos")]
    {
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
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (task_id, title, body);
    }
}

pub async fn send_test_notification() -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        if !UN_CENTER_AVAILABLE.load(Ordering::Relaxed) {
            send_osascript_notification(
                "KlingKrunk Notifications Enabled",
                "KlingKrunk",
                "macOS notifications are working for PR updates.",
            );
            return Ok(());
        }
        tauri::async_runtime::spawn_blocking(|| {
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
                let len = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
                let msg = String::from_utf8_lossy(&buf[..len]).trim().to_string();
                Err(if msg.is_empty() {
                    "Failed to send macOS notification.".to_string()
                } else {
                    msg
                })
            }
        })
        .await
        .map_err(|e| format!("Notification test task failed: {e}"))?
    }
    #[cfg(not(target_os = "macos"))]
    {
        Ok(())
    }
}

pub fn focus_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }

    #[cfg(target_os = "macos")]
    unsafe {
        sf_activate_app();
    }
}

pub fn open_task_pr_in_app(app: &AppHandle, task_id: i64) {
    focus_main_window(app);

    if let Err(err) = app.emit(OPEN_TASK_PR_EVENT, OpenTaskPrPayload { task_id }) {
        eprintln!("[notifications] failed to emit {OPEN_TASK_PR_EVENT}: {err}");
    }
}

fn sanitize_cstr(s: &str) -> String {
    s.replace('\0', "")
}
