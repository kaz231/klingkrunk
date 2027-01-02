use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use tokio::sync::mpsc;

pub mod fallback;
pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;

pub use klingkrunk_core::os::{
    DefaultShellAdapter, ShellSpec, SleepInhibitor, SleepInhibitorSnapshot, SleepLockAdapter,
    SleepLockHandle, SleepLockKind, SleepSettings, WorkflowSleepGuard,
    native_default_shell_adapter,
};

pub const TRAY_ID: &str = "main-tray";
pub const TRAY_TOOLTIP: &str = "KlingKrunk";
pub const TITLE_BAR_HEIGHT_PX: f64 = 45.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TitleBarControlLayout {
    pub container_y: f64,
    pub container_height: f64,
    pub button_y: f64,
}

/// Compute the AppKit container and standard window button vertical offsets needed
/// to center window controls inside a custom title bar height.
///
/// Returns `None` while the window is in fullscreen or when dimensions are invalid.
pub fn compute_title_bar_control_layout(
    window_height: f64,
    title_bar_height: f64,
    button_height: f64,
    fullscreen: bool,
) -> Option<TitleBarControlLayout> {
    if fullscreen
        || !window_height.is_finite()
        || !title_bar_height.is_finite()
        || !button_height.is_finite()
        || window_height <= 0.0
        || title_bar_height <= 0.0
        || button_height < 0.0
    {
        return None;
    }

    let container_height = title_bar_height.min(window_height);
    let container_y = window_height - container_height;
    let button_y = ((container_height - button_height) / 2.0).max(0.0);

    Some(TitleBarControlLayout {
        container_y,
        container_height,
        button_y,
    })
}

pub type NotificationBoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotificationAction {
    SquashMerge { task_id: i64 },
    Open { task_id: i64 },
    OpenWorkflow { task_id: i64 },
    Dismiss { task_id: i64 },
    Unknown { task_id: i64, action_id: String },
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrNotification<'a> {
    pub task_id: i64,
    pub title: &'a str,
    pub subtitle: &'a str,
    pub body: &'a str,
    pub pr_url: &'a str,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApprovalNotification<'a> {
    pub task_id: i64,
    pub title: &'a str,
    pub subtitle: &'a str,
    pub body: &'a str,
}

pub trait NotificationAdapter: Send + Sync + 'static {
    fn init(&self, action_tx: mpsc::UnboundedSender<NotificationAction>);
    fn send_pr_ready(&self, notification: &PrNotification<'_>);
    fn send_pr_merged(&self, notification: &PrNotification<'_>);
    fn send_approval_required(&self, notification: &ApprovalNotification<'_>);
    fn send_error(&self, task_id: i64, title: &str, body: &str);
    fn send_test(&self) -> NotificationBoxFuture<'_, Result<(), String>>;
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TrayIconSpec {
    pub id: &'static str,
    pub tooltip: &'static str,
    pub icon_png_bytes: &'static [u8],
    pub icon_as_template: bool,
    pub show_menu_on_left_click: bool,
}

pub trait TrayAdapter: Send + Sync + 'static {
    fn tray_icon_spec(&self) -> Option<TrayIconSpec>;
}

pub trait WindowFocusAdapter: Send + Sync + 'static {
    fn activate_app(&self);

    fn hide_on_close_requested(&self) -> bool {
        false
    }
}

pub trait TitleBarAdapter: Send + Sync + 'static {
    /// Attach native window-control positioning for the given title bar height.
    ///
    /// # Safety
    /// `native_window_handle` must be a valid platform window pointer (such as `NSWindow*` on
    /// macOS) or null.
    unsafe fn attach_window(
        &self,
        native_window_handle: *mut std::ffi::c_void,
        title_bar_height: f64,
    );

    /// Re-apply native window-control positioning after window resize, restore, or fullscreen exit.
    ///
    /// # Safety
    /// `native_window_handle` must be a valid platform window pointer (such as `NSWindow*` on
    /// macOS) or null.
    unsafe fn refresh_window(&self, native_window_handle: *mut std::ffi::c_void);
}

pub struct OsAdapters {
    pub notifications: Arc<dyn NotificationAdapter>,
    pub tray: Arc<dyn TrayAdapter>,
    pub window_focus: Arc<dyn WindowFocusAdapter>,
    pub shell: Arc<dyn DefaultShellAdapter>,
    pub title_bar: Arc<dyn TitleBarAdapter>,
    pub sleep_lock: Arc<dyn SleepLockAdapter>,
}

impl OsAdapters {
    pub fn native() -> Self {
        Self {
            notifications: native_notification_adapter(),
            tray: native_tray_adapter(),
            window_focus: native_window_focus_adapter(),
            shell: native_default_shell_adapter(),
            title_bar: native_title_bar_adapter(),
            sleep_lock: native_sleep_lock_adapter(),
        }
    }
}

pub fn native_notification_adapter() -> Arc<dyn NotificationAdapter> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacosNotificationAdapter::new())
    }
    #[cfg(target_os = "linux")]
    {
        Arc::new(linux::LinuxNotificationAdapter::new())
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Arc::new(fallback::FallbackNotificationAdapter)
    }
}

pub fn native_tray_adapter() -> Arc<dyn TrayAdapter> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacosTrayAdapter)
    }
    #[cfg(target_os = "linux")]
    {
        Arc::new(linux::LinuxTrayAdapter)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Arc::new(fallback::FallbackTrayAdapter)
    }
}

pub fn native_window_focus_adapter() -> Arc<dyn WindowFocusAdapter> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacosWindowFocusAdapter)
    }
    #[cfg(target_os = "linux")]
    {
        Arc::new(linux::LinuxWindowFocusAdapter)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Arc::new(fallback::FallbackWindowFocusAdapter)
    }
}

pub fn native_title_bar_adapter() -> Arc<dyn TitleBarAdapter> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacosTitleBarAdapter)
    }
    #[cfg(target_os = "linux")]
    {
        Arc::new(linux::LinuxTitleBarAdapter)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Arc::new(fallback::FallbackTitleBarAdapter)
    }
}

pub fn native_sleep_lock_adapter() -> Arc<dyn SleepLockAdapter> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacosSleepLockAdapter)
    }
    #[cfg(target_os = "linux")]
    {
        Arc::new(linux::LinuxSleepLockAdapter)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Arc::new(fallback::FallbackSleepLockAdapter)
    }
}

pub(crate) fn sanitize_cstr(s: &str) -> String {
    s.replace('\0', "")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    type RecordedPrNotification = (i64, String, String, String, String);

    struct MockNotificationAdapter {
        init_count: AtomicUsize,
        ready: Mutex<Vec<RecordedPrNotification>>,
        merged: Mutex<Vec<RecordedPrNotification>>,
        approvals: Mutex<Vec<(i64, String, String, String)>>,
        errors: Mutex<Vec<(i64, String, String)>>,
        test_result: Result<(), String>,
    }

    impl MockNotificationAdapter {
        fn new(test_result: Result<(), String>) -> Self {
            Self {
                init_count: AtomicUsize::new(0),
                ready: Mutex::new(Vec::new()),
                merged: Mutex::new(Vec::new()),
                approvals: Mutex::new(Vec::new()),
                errors: Mutex::new(Vec::new()),
                test_result,
            }
        }
    }

    impl NotificationAdapter for MockNotificationAdapter {
        fn init(&self, action_tx: mpsc::UnboundedSender<NotificationAction>) {
            self.init_count.fetch_add(1, Ordering::Relaxed);
            let _ = action_tx.send(NotificationAction::Open { task_id: 99 });
        }

        fn send_pr_ready(&self, notification: &PrNotification<'_>) {
            self.ready.lock().unwrap().push((
                notification.task_id,
                notification.title.to_string(),
                notification.subtitle.to_string(),
                notification.body.to_string(),
                notification.pr_url.to_string(),
            ));
        }

        fn send_pr_merged(&self, notification: &PrNotification<'_>) {
            self.merged.lock().unwrap().push((
                notification.task_id,
                notification.title.to_string(),
                notification.subtitle.to_string(),
                notification.body.to_string(),
                notification.pr_url.to_string(),
            ));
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

    struct MockTrayAdapter {
        spec: Option<TrayIconSpec>,
    }

    impl TrayAdapter for MockTrayAdapter {
        fn tray_icon_spec(&self) -> Option<TrayIconSpec> {
            self.spec.clone()
        }
    }

    struct MockWindowFocusAdapter {
        activated: AtomicBool,
        hide_on_close: bool,
    }

    impl WindowFocusAdapter for MockWindowFocusAdapter {
        fn activate_app(&self) {
            self.activated.store(true, Ordering::Relaxed);
        }

        fn hide_on_close_requested(&self) -> bool {
            self.hide_on_close
        }
    }

    struct MockShellAdapter {
        spec: ShellSpec,
    }

    impl DefaultShellAdapter for MockShellAdapter {
        fn default_shell(&self) -> ShellSpec {
            self.spec.clone()
        }
    }

    struct MockTitleBarAdapter {
        attached_height: Mutex<Option<f64>>,
        refresh_count: AtomicUsize,
    }

    impl TitleBarAdapter for MockTitleBarAdapter {
        unsafe fn attach_window(
            &self,
            _native_window_handle: *mut std::ffi::c_void,
            title_bar_height: f64,
        ) {
            *self.attached_height.lock().unwrap() = Some(title_bar_height);
        }

        unsafe fn refresh_window(&self, _native_window_handle: *mut std::ffi::c_void) {
            self.refresh_count.fetch_add(1, Ordering::Relaxed);
        }
    }

    struct MockSleepLockAdapter {
        acquires: Mutex<Vec<(SleepLockKind, String)>>,
        releases: Mutex<Vec<(SleepLockKind, SleepLockHandle)>>,
    }

    impl SleepLockAdapter for MockSleepLockAdapter {
        fn acquire(&self, kind: SleepLockKind, reason: &str) -> Result<SleepLockHandle, String> {
            self.acquires
                .lock()
                .unwrap()
                .push((kind, reason.to_string()));
            Ok(SleepLockHandle::new(1))
        }

        fn release(&self, kind: SleepLockKind, handle: SleepLockHandle) -> Result<(), String> {
            self.releases.lock().unwrap().push((kind, handle));
            Ok(())
        }
    }

    #[tokio::test]
    async fn mock_adapters_satisfy_port_contracts() {
        let notifications = Arc::new(MockNotificationAdapter::new(Ok(())));
        let tray = Arc::new(MockTrayAdapter {
            spec: Some(TrayIconSpec {
                id: "mock-tray",
                tooltip: "Mock",
                icon_png_bytes: &[1, 2, 3],
                icon_as_template: false,
                show_menu_on_left_click: true,
            }),
        });
        let window_focus = Arc::new(MockWindowFocusAdapter {
            activated: AtomicBool::new(false),
            hide_on_close: true,
        });
        let shell = Arc::new(MockShellAdapter {
            spec: ShellSpec {
                program: "/bin/sh".to_string(),
                args: vec!["-l".to_string()],
            },
        });
        let title_bar = Arc::new(MockTitleBarAdapter {
            attached_height: Mutex::new(None),
            refresh_count: AtomicUsize::new(0),
        });
        let sleep_lock = Arc::new(MockSleepLockAdapter {
            acquires: Mutex::new(Vec::new()),
            releases: Mutex::new(Vec::new()),
        });

        let adapters = OsAdapters {
            notifications: Arc::clone(&notifications) as Arc<dyn NotificationAdapter>,
            tray: Arc::clone(&tray) as Arc<dyn TrayAdapter>,
            window_focus: Arc::clone(&window_focus) as Arc<dyn WindowFocusAdapter>,
            shell: Arc::clone(&shell) as Arc<dyn DefaultShellAdapter>,
            title_bar: Arc::clone(&title_bar) as Arc<dyn TitleBarAdapter>,
            sleep_lock: Arc::clone(&sleep_lock) as Arc<dyn SleepLockAdapter>,
        };

        let (tx, mut rx) = mpsc::unbounded_channel();
        adapters.notifications.init(tx);
        assert_eq!(notifications.init_count.load(Ordering::Relaxed), 1);
        assert_eq!(
            rx.recv().await,
            Some(NotificationAction::Open { task_id: 99 })
        );

        let notif = PrNotification {
            task_id: 42,
            title: "PR Ready",
            subtitle: "repo",
            body: "Checks passed",
            pr_url: "https://github.com/org/repo/pull/42",
        };
        adapters.notifications.send_pr_ready(&notif);
        adapters.notifications.send_pr_merged(&notif);
        adapters
            .notifications
            .send_approval_required(&ApprovalNotification {
                task_id: 42,
                title: "Approval Required",
                subtitle: "SF-42",
                body: "Edit schema",
            });
        adapters.notifications.send_error(42, "Err", "Details");
        assert!(adapters.notifications.send_test().await.is_ok());

        assert_eq!(notifications.ready.lock().unwrap().len(), 1);
        assert_eq!(notifications.merged.lock().unwrap().len(), 1);
        assert_eq!(notifications.approvals.lock().unwrap().len(), 1);
        assert_eq!(notifications.errors.lock().unwrap().len(), 1);

        let tray_spec = adapters.tray.tray_icon_spec().unwrap();
        assert_eq!(tray_spec.id, "mock-tray");
        assert_eq!(tray_spec.tooltip, "Mock");

        adapters.window_focus.activate_app();
        assert!(window_focus.activated.load(Ordering::Relaxed));
        assert!(adapters.window_focus.hide_on_close_requested());

        assert_eq!(
            adapters.shell.default_shell(),
            ShellSpec {
                program: "/bin/sh".to_string(),
                args: vec!["-l".to_string()],
            }
        );

        unsafe {
            adapters
                .title_bar
                .attach_window(std::ptr::null_mut(), TITLE_BAR_HEIGHT_PX);
            adapters.title_bar.refresh_window(std::ptr::null_mut());
        }
        assert_eq!(
            *title_bar.attached_height.lock().unwrap(),
            Some(TITLE_BAR_HEIGHT_PX)
        );
        assert_eq!(title_bar.refresh_count.load(Ordering::Relaxed), 1);
    }

    #[test]
    fn compute_title_bar_control_layout_centers_controls_in_45px_bar() {
        let layout = compute_title_bar_control_layout(600.0, TITLE_BAR_HEIGHT_PX, 16.0, false)
            .expect("valid window dimensions should yield layout");
        assert_eq!(layout.container_height, 45.0);
        assert_eq!(layout.container_y, 555.0);
        assert_eq!(layout.button_y, 14.5);

        // Top and bottom margins inside the 45px title bar match symmetrically.
        let top_margin = layout.container_height - (layout.button_y + 16.0);
        assert_eq!(top_margin, layout.button_y);
    }

    #[test]
    fn compute_title_bar_control_layout_handles_resize_clamping_and_fullscreen() {
        // Resized/restored window heights keep controls centered in the 45px title bar.
        let resized = compute_title_bar_control_layout(920.0, TITLE_BAR_HEIGHT_PX, 16.0, false)
            .expect("resized window should yield layout");
        assert_eq!(resized.container_y, 875.0);
        assert_eq!(resized.button_y, 14.5);

        // Smaller button height (e.g., 12px or 14px) centers accurately.
        let compact_btn = compute_title_bar_control_layout(600.0, TITLE_BAR_HEIGHT_PX, 12.0, false)
            .expect("compact button should yield layout");
        assert_eq!(compact_btn.button_y, 16.5);

        // Window shorter than title bar clamps container height and never yields negative offsets.
        let tiny_win = compute_title_bar_control_layout(30.0, TITLE_BAR_HEIGHT_PX, 16.0, false)
            .expect("tiny window should clamp container height");
        assert_eq!(tiny_win.container_height, 30.0);
        assert_eq!(tiny_win.container_y, 0.0);
        assert_eq!(tiny_win.button_y, 7.0);

        let ultra_tiny = compute_title_bar_control_layout(10.0, TITLE_BAR_HEIGHT_PX, 16.0, false)
            .expect("ultra-tiny window should clamp button_y to 0");
        assert_eq!(ultra_tiny.button_y, 0.0);

        // Fullscreen mode skips custom title bar adjustments; exiting fullscreen resumes them.
        assert_eq!(
            compute_title_bar_control_layout(900.0, TITLE_BAR_HEIGHT_PX, 16.0, true),
            None
        );

        // Invalid dimensions return None.
        assert_eq!(
            compute_title_bar_control_layout(0.0, TITLE_BAR_HEIGHT_PX, 16.0, false),
            None
        );
        assert_eq!(
            compute_title_bar_control_layout(600.0, 0.0, 16.0, false),
            None
        );
        assert_eq!(
            compute_title_bar_control_layout(600.0, TITLE_BAR_HEIGHT_PX, -1.0, false),
            None
        );
        assert_eq!(
            compute_title_bar_control_layout(f64::NAN, TITLE_BAR_HEIGHT_PX, 16.0, false),
            None
        );
    }

    #[test]
    fn native_adapters_resolve_for_current_platform() {
        let adapters = OsAdapters::native();
        let shell = adapters.shell.default_shell();
        assert!(!shell.program.is_empty());
        assert_eq!(sanitize_cstr("a\0b\0c"), "abc");
    }
}
