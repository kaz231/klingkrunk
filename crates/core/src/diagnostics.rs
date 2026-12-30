use rusqlite::Connection;
use std::cell::RefCell;
use std::future::Future;
use std::ops::{Deref, DerefMut};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

pub const DIAGNOSTICS_ENABLED: bool = cfg!(any(debug_assertions, feature = "profile-diagnostics"));
pub const DB_LOCK_WARN_THRESHOLD: Duration = Duration::from_millis(50);
pub const IPC_WARN_THRESHOLD: Duration = Duration::from_millis(250);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DiagnosticKind {
    SlowDbLock,
    SlowIpcCommand,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiagnosticEvent {
    pub kind: DiagnosticKind,
    pub name: &'static str,
    pub elapsed: Duration,
    pub threshold: Duration,
}

pub trait DiagnosticSink: Send + Sync {
    fn record(&self, event: &DiagnosticEvent);
}

#[derive(Default)]
pub struct RecordingDiagnosticSink {
    events: Mutex<Vec<DiagnosticEvent>>,
}

impl RecordingDiagnosticSink {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn events(&self) -> Vec<DiagnosticEvent> {
        self.events.lock().map(|g| g.clone()).unwrap_or_default()
    }
}

impl DiagnosticSink for RecordingDiagnosticSink {
    fn record(&self, event: &DiagnosticEvent) {
        if let Ok(mut guard) = self.events.lock() {
            guard.push(event.clone());
        }
    }
}

thread_local! {
    static SCOPED_SINK: RefCell<Option<Arc<dyn DiagnosticSink>>> = const { RefCell::new(None) };
}

pub fn evaluate_duration(
    kind: DiagnosticKind,
    name: &'static str,
    elapsed: Duration,
    threshold: Duration,
) -> Option<DiagnosticEvent> {
    if elapsed > threshold {
        Some(DiagnosticEvent {
            kind,
            name,
            elapsed,
            threshold,
        })
    } else {
        None
    }
}

fn emit_diagnostic(sink_override: Option<&Arc<dyn DiagnosticSink>>, event: DiagnosticEvent) {
    let held_ms = event.elapsed.as_secs_f64() * 1000.0;
    let threshold_ms = event.threshold.as_millis() as u64;
    match event.kind {
        DiagnosticKind::SlowDbLock => crate::logging::warn(
            "diagnostics.db_lock",
            "Slow SQLite mutex lock held",
            serde_json::json!({
                "site": event.name,
                "duration_ms": held_ms,
                "threshold_ms": threshold_ms,
            }),
        ),
        DiagnosticKind::SlowIpcCommand => crate::logging::warn(
            "diagnostics.ipc",
            "Slow IPC command execution",
            serde_json::json!({
                "command": event.name,
                "duration_ms": held_ms,
                "threshold_ms": threshold_ms,
            }),
        ),
    }
    if let Some(sink) = sink_override {
        sink.record(&event);
        return;
    }
    SCOPED_SINK.with(|cell| {
        if let Some(sink) = cell.borrow().as_ref() {
            sink.record(&event);
        }
    });
}

pub fn capture_diagnostics<R>(f: impl FnOnce() -> R) -> (R, Vec<DiagnosticEvent>) {
    let recorder = Arc::new(RecordingDiagnosticSink::new());
    let sink: Arc<dyn DiagnosticSink> = recorder.clone();
    let prev = SCOPED_SINK.with(|cell| cell.borrow_mut().replace(sink));
    struct Reset(Option<Arc<dyn DiagnosticSink>>);
    impl Drop for Reset {
        fn drop(&mut self) {
            let prev = self.0.take();
            SCOPED_SINK.with(|cell| *cell.borrow_mut() = prev);
        }
    }
    let _reset = Reset(prev);
    let out = f();
    (out, recorder.events())
}

pub struct TimedDbGuard<'a> {
    guard: Option<MutexGuard<'a, Connection>>,
    site: &'static str,
    acquired_at: Instant,
    threshold: Duration,
    enabled: bool,
    sink: Option<Arc<dyn DiagnosticSink>>,
}

impl Deref for TimedDbGuard<'_> {
    type Target = Connection;

    fn deref(&self) -> &Self::Target {
        self.guard.as_ref().expect("TimedDbGuard active until Drop")
    }
}

impl DerefMut for TimedDbGuard<'_> {
    fn deref_mut(&mut self) -> &mut Self::Target {
        self.guard.as_mut().expect("TimedDbGuard active until Drop")
    }
}

impl Drop for TimedDbGuard<'_> {
    fn drop(&mut self) {
        let held = self.acquired_at.elapsed();
        drop(self.guard.take());
        if self.enabled
            && let Some(event) =
                evaluate_duration(DiagnosticKind::SlowDbLock, self.site, held, self.threshold)
        {
            emit_diagnostic(self.sink.as_ref(), event);
        }
    }
}

pub fn lock_db_mutex<'a>(
    mutex: &'a Mutex<Connection>,
    site: &'static str,
) -> Result<TimedDbGuard<'a>, String> {
    lock_db_mutex_with(
        mutex,
        site,
        DB_LOCK_WARN_THRESHOLD,
        DIAGNOSTICS_ENABLED,
        None,
    )
}

pub fn lock_db_mutex_with<'a>(
    mutex: &'a Mutex<Connection>,
    site: &'static str,
    threshold: Duration,
    enabled: bool,
    sink: Option<Arc<dyn DiagnosticSink>>,
) -> Result<TimedDbGuard<'a>, String> {
    let guard = mutex.lock().map_err(|e| e.to_string())?;
    Ok(TimedDbGuard {
        guard: Some(guard),
        site,
        acquired_at: Instant::now(),
        threshold,
        enabled,
        sink,
    })
}

#[must_use = "bind to a named variable (e.g. `let _ipc = ...`) so timing spans the full command"]
pub struct IpcTimingGuard {
    command: &'static str,
    started_at: Instant,
    threshold: Duration,
    enabled: bool,
    sink: Option<Arc<dyn DiagnosticSink>>,
}

impl IpcTimingGuard {
    pub fn with_sink(
        command: &'static str,
        threshold: Duration,
        enabled: bool,
        sink: Option<Arc<dyn DiagnosticSink>>,
    ) -> Self {
        Self {
            command,
            started_at: Instant::now(),
            threshold,
            enabled,
            sink,
        }
    }
}

impl Drop for IpcTimingGuard {
    fn drop(&mut self) {
        if self.enabled
            && let Some(event) = evaluate_duration(
                DiagnosticKind::SlowIpcCommand,
                self.command,
                self.started_at.elapsed(),
                self.threshold,
            )
        {
            emit_diagnostic(self.sink.as_ref(), event);
        }
    }
}

#[inline]
pub fn ipc_guard(command: &'static str) -> IpcTimingGuard {
    IpcTimingGuard::with_sink(command, IPC_WARN_THRESHOLD, DIAGNOSTICS_ENABLED, None)
}

#[inline]
pub fn measure_ipc_sync<R>(command: &'static str, f: impl FnOnce() -> R) -> R {
    let _guard = ipc_guard(command);
    f()
}

#[inline]
pub async fn measure_ipc_async<R>(command: &'static str, fut: impl Future<Output = R>) -> R {
    let _guard = ipc_guard(command);
    fut.await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::DbState;
    use std::sync::atomic::{AtomicBool, Ordering};

    #[test]
    fn evaluate_duration_boundary_checks() {
        assert_eq!(
            evaluate_duration(
                DiagnosticKind::SlowDbLock,
                "db_zero",
                Duration::ZERO,
                DB_LOCK_WARN_THRESHOLD
            ),
            None
        );
        assert_eq!(
            evaluate_duration(
                DiagnosticKind::SlowDbLock,
                "db_exact",
                DB_LOCK_WARN_THRESHOLD,
                DB_LOCK_WARN_THRESHOLD
            ),
            None
        );
        let db_over = DB_LOCK_WARN_THRESHOLD + Duration::from_nanos(1);
        assert_eq!(
            evaluate_duration(
                DiagnosticKind::SlowDbLock,
                "db_over",
                db_over,
                DB_LOCK_WARN_THRESHOLD
            ),
            Some(DiagnosticEvent {
                kind: DiagnosticKind::SlowDbLock,
                name: "db_over",
                elapsed: db_over,
                threshold: DB_LOCK_WARN_THRESHOLD,
            })
        );

        assert_eq!(
            evaluate_duration(
                DiagnosticKind::SlowIpcCommand,
                "ipc_zero",
                Duration::ZERO,
                IPC_WARN_THRESHOLD
            ),
            None
        );
        assert_eq!(
            evaluate_duration(
                DiagnosticKind::SlowIpcCommand,
                "ipc_exact",
                IPC_WARN_THRESHOLD,
                IPC_WARN_THRESHOLD
            ),
            None
        );
        let ipc_over = IPC_WARN_THRESHOLD + Duration::from_nanos(1);
        assert_eq!(
            evaluate_duration(
                DiagnosticKind::SlowIpcCommand,
                "ipc_over",
                ipc_over,
                IPC_WARN_THRESHOLD
            ),
            Some(DiagnosticEvent {
                kind: DiagnosticKind::SlowIpcCommand,
                name: "ipc_over",
                elapsed: ipc_over,
                threshold: IPC_WARN_THRESHOLD,
            })
        );
    }

    #[test]
    fn db_state_lock_below_and_above_threshold_with_real_sleep() {
        let db = Arc::new(DbState::new(Connection::open_in_memory().unwrap()));

        let (_, fast_events) = capture_diagnostics(|| {
            let conn = db.lock("fast_query").unwrap();
            let val: i64 = conn.query_row("SELECT 1", [], |r| r.get(0)).unwrap();
            assert_eq!(val, 1);
        });
        assert!(
            fast_events.is_empty(),
            "fast DB lock should not emit diagnostics"
        );

        let (_, slow_events) = capture_diagnostics(|| {
            let _conn = db.lock("slow_query").unwrap();
            std::thread::sleep(Duration::from_millis(60));
        });
        assert_eq!(slow_events.len(), 1);
        assert_eq!(slow_events[0].kind, DiagnosticKind::SlowDbLock);
        assert_eq!(slow_events[0].name, "slow_query");
        assert_eq!(slow_events[0].threshold, DB_LOCK_WARN_THRESHOLD);
        assert!(slow_events[0].elapsed > DB_LOCK_WARN_THRESHOLD);

        struct UnlockCheckingSink {
            db: Arc<DbState>,
            unlocked_during_record: AtomicBool,
            recorded: AtomicBool,
        }
        impl DiagnosticSink for UnlockCheckingSink {
            fn record(&self, _event: &DiagnosticEvent) {
                self.recorded.store(true, Ordering::SeqCst);
                let unlocked = self.db.0.try_lock().is_ok();
                self.unlocked_during_record
                    .store(unlocked, Ordering::SeqCst);
            }
        }

        let unlock_sink = Arc::new(UnlockCheckingSink {
            db: Arc::clone(&db),
            unlocked_during_record: AtomicBool::new(false),
            recorded: AtomicBool::new(false),
        });
        {
            let _conn = lock_db_mutex_with(
                &db.0,
                "unlock_check",
                Duration::from_millis(10),
                true,
                Some(Arc::clone(&unlock_sink) as Arc<dyn DiagnosticSink>),
            )
            .unwrap();
            std::thread::sleep(Duration::from_millis(20));
        }
        assert!(unlock_sink.recorded.load(Ordering::SeqCst));
        assert!(
            unlock_sink.unlocked_during_record.load(Ordering::SeqCst),
            "MutexGuard must be released before DiagnosticSink::record runs"
        );
    }

    #[test]
    fn ipc_guard_sync_and_async_below_and_above_threshold_with_real_sleep() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let (_, fast_events) = capture_diagnostics(|| {
            let sync_res = measure_ipc_sync("fast_sync", || 42);
            assert_eq!(sync_res, 42);
            let async_res = rt.block_on(measure_ipc_async("fast_async", async { 7 }));
            assert_eq!(async_res, 7);
        });
        assert!(
            fast_events.is_empty(),
            "fast sync/async IPC calls should not emit diagnostics"
        );

        let (_, slow_events) = capture_diagnostics(|| {
            rt.block_on(measure_ipc_async("slow_async", async {
                tokio::time::sleep(Duration::from_millis(260)).await;
            }));
        });
        assert_eq!(slow_events.len(), 1);
        assert_eq!(slow_events[0].kind, DiagnosticKind::SlowIpcCommand);
        assert_eq!(slow_events[0].name, "slow_async");
        assert_eq!(slow_events[0].threshold, IPC_WARN_THRESHOLD);
        assert!(slow_events[0].elapsed > IPC_WARN_THRESHOLD);
    }

    #[test]
    fn disabled_diagnostics_emits_no_events() {
        let db = DbState::new(Connection::open_in_memory().unwrap());
        let recorder = Arc::new(RecordingDiagnosticSink::new());
        let sink: Arc<dyn DiagnosticSink> = recorder.clone();

        {
            let _conn = lock_db_mutex_with(
                &db.0,
                "disabled_db",
                Duration::ZERO,
                false,
                Some(sink.clone()),
            )
            .unwrap();
            std::thread::sleep(Duration::from_millis(2));
        }
        {
            let _ipc = IpcTimingGuard::with_sink("disabled_ipc", Duration::ZERO, false, Some(sink));
            std::thread::sleep(Duration::from_millis(2));
        }

        assert!(recorder.events().is_empty());
    }
}
