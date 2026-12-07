use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;
use tokio::sync::mpsc;

pub mod fallback;
pub mod linux;
#[cfg(target_os = "macos")]
pub mod macos;

pub const TRAY_ID: &str = "main-tray";
pub const TRAY_TOOLTIP: &str = "KlingKrunk";

pub type NotificationBoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum NotificationAction {
    SquashMerge { task_id: i64 },
    Open { task_id: i64 },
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

pub trait NotificationAdapter: Send + Sync + 'static {
    fn init(&self, action_tx: mpsc::UnboundedSender<NotificationAction>);
    fn send_pr_ready(&self, notification: &PrNotification<'_>);
    fn send_pr_merged(&self, notification: &PrNotification<'_>);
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

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ShellSpec {
    pub program: String,
    pub args: Vec<String>,
}

pub trait DefaultShellAdapter: Send + Sync + 'static {
    fn default_shell(&self) -> ShellSpec;
}

pub struct OsAdapters {
    pub notifications: Arc<dyn NotificationAdapter>,
    pub tray: Arc<dyn TrayAdapter>,
    pub window_focus: Arc<dyn WindowFocusAdapter>,
    pub shell: Arc<dyn DefaultShellAdapter>,
}

impl OsAdapters {
    pub fn native() -> Self {
        Self {
            notifications: native_notification_adapter(),
            tray: native_tray_adapter(),
            window_focus: native_window_focus_adapter(),
            shell: native_default_shell_adapter(),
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

pub fn native_default_shell_adapter() -> Arc<dyn DefaultShellAdapter> {
    #[cfg(target_os = "macos")]
    {
        Arc::new(macos::MacosDefaultShellAdapter)
    }
    #[cfg(target_os = "linux")]
    {
        Arc::new(linux::LinuxDefaultShellAdapter)
    }
    #[cfg(not(any(target_os = "macos", target_os = "linux")))]
    {
        Arc::new(fallback::FallbackDefaultShellAdapter)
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
        errors: Mutex<Vec<(i64, String, String)>>,
        test_result: Result<(), String>,
    }

    impl MockNotificationAdapter {
        fn new(test_result: Result<(), String>) -> Self {
            Self {
                init_count: AtomicUsize::new(0),
                ready: Mutex::new(Vec::new()),
                merged: Mutex::new(Vec::new()),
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

        let adapters = OsAdapters {
            notifications: Arc::clone(&notifications) as Arc<dyn NotificationAdapter>,
            tray: Arc::clone(&tray) as Arc<dyn TrayAdapter>,
            window_focus: Arc::clone(&window_focus) as Arc<dyn WindowFocusAdapter>,
            shell: Arc::clone(&shell) as Arc<dyn DefaultShellAdapter>,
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
        adapters.notifications.send_error(42, "Err", "Details");
        assert!(adapters.notifications.send_test().await.is_ok());

        assert_eq!(notifications.ready.lock().unwrap().len(), 1);
        assert_eq!(notifications.merged.lock().unwrap().len(), 1);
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
    }

    #[test]
    fn native_adapters_resolve_for_current_platform() {
        let adapters = OsAdapters::native();
        let shell = adapters.shell.default_shell();
        assert!(!shell.program.is_empty());
        assert_eq!(sanitize_cstr("a\0b\0c"), "abc");
    }
}
