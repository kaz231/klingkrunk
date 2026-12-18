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
    match event.kind {
        DiagnosticKind::SlowDbLock => eprintln!(
            "[diagnostics][slow-db-lock] site={} held_ms={:.2} threshold_ms={}",
            event.name,
            event.elapsed.as_secs_f64() * 1000.0,
            event.threshold.as_millis()
        ),
        DiagnosticKind::SlowIpcCommand => eprintln!(
            "[diagnostics][slow-ipc] command={} elapsed_ms={:.2} threshold_ms={}",
            event.name,
            event.elapsed.as_secs_f64() * 1000.0,
            event.threshold.as_millis()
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
    use crate::DbState;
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

    fn strip_cfg_test_blocks(src: &str) -> String {
        let mut out = String::with_capacity(src.len());
        let mut skipping = false;
        let mut saw_open_brace = false;
        let mut brace_depth: usize = 0;
        let mut in_block_comment = false;
        let mut in_string = false;
        let mut escape = false;
        let mut raw_hashes: Option<usize> = None;

        for line in src.split_inclusive('\n') {
            let trimmed = line.trim();
            let has_newline = line.ends_with('\n');
            if !skipping
                && !in_block_comment
                && !in_string
                && raw_hashes.is_none()
                && trimmed.starts_with("#[cfg(test)]")
            {
                skipping = true;
                saw_open_brace = false;
                brace_depth = 0;
            }

            let bytes = line.as_bytes();
            let mut i = 0;
            let mut finished_semicolon = false;
            let was_skipping = skipping;

            while i < bytes.len() {
                if in_block_comment {
                    if i + 1 < bytes.len() && bytes[i] == b'*' && bytes[i + 1] == b'/' {
                        in_block_comment = false;
                        i += 2;
                        continue;
                    }
                    i += 1;
                    continue;
                }
                if let Some(hashes) = raw_hashes {
                    if bytes[i] == b'"' {
                        let mut matched = 0usize;
                        while matched < hashes
                            && i + 1 + matched < bytes.len()
                            && bytes[i + 1 + matched] == b'#'
                        {
                            matched += 1;
                        }
                        if matched == hashes {
                            raw_hashes = None;
                            i += 1 + hashes;
                            continue;
                        }
                    }
                    i += 1;
                    continue;
                }
                if in_string {
                    if escape {
                        escape = false;
                    } else if bytes[i] == b'\\' {
                        escape = true;
                    } else if bytes[i] == b'"' {
                        in_string = false;
                    }
                    i += 1;
                    continue;
                }
                if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'/' {
                    break;
                }
                if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
                    in_block_comment = true;
                    i += 2;
                    continue;
                }
                // Detect raw string literals: r"..." or r#"..."# (not preceded by ident char)
                if bytes[i] == b'r'
                    && (i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_'))
                {
                    let mut j = i + 1;
                    while j < bytes.len() && bytes[j] == b'#' {
                        j += 1;
                    }
                    if j < bytes.len() && bytes[j] == b'"' {
                        raw_hashes = Some(j - (i + 1));
                        i = j + 1;
                        continue;
                    }
                }
                // Skip char literals like `'{'`, `'}'`, `'"'`, `'\\'` (avoid lifetimes `'a`)
                if bytes[i] == b'\'' && i + 2 < bytes.len() {
                    if bytes[i + 1] == b'\\' && i + 3 < bytes.len() && bytes[i + 3] == b'\'' {
                        i += 4;
                        continue;
                    }
                    if bytes[i + 1] != b'\\' && bytes[i + 2] == b'\'' {
                        i += 3;
                        continue;
                    }
                }
                if bytes[i] == b'"' {
                    in_string = true;
                    i += 1;
                    continue;
                }
                if skipping {
                    match bytes[i] {
                        b'{' => {
                            saw_open_brace = true;
                            brace_depth += 1;
                        }
                        b'}' => {
                            brace_depth = brace_depth.saturating_sub(1);
                            if saw_open_brace && brace_depth == 0 {
                                skipping = false;
                            }
                        }
                        b';' if !saw_open_brace => {
                            finished_semicolon = true;
                        }
                        _ => {}
                    }
                }
                i += 1;
            }

            if finished_semicolon {
                skipping = false;
            }
            if was_skipping {
                if has_newline {
                    out.push('\n');
                }
            } else {
                out.push_str(line);
            }
        }
        out
    }

    #[test]
    fn strip_cfg_test_blocks_preserves_trailing_production_code_and_line_numbers() {
        let sample = concat!(
            "fn prod_before() {}\n",
            "#[cfg(test)]\n",
            "mod tests {\n",
            "    fn helper() {\n",
            "        let _s = \"}} // not real brace\";\n",
            "        let _c = '}';\n",
            "        let _raw = r#\"}}}\"#;\n",
            "    }\n",
            "}\n",
            "#[cfg(test)]\n",
            "use std::collections::HashMap;\n",
            "fn prod_after() {}\n",
        );
        let stripped = strip_cfg_test_blocks(sample);
        let lines: Vec<&str> = stripped.lines().collect();
        assert_eq!(lines[0], "fn prod_before() {}");
        assert!(!stripped.contains("helper"));
        assert!(!stripped.contains("HashMap"));
        assert_eq!(lines[11], "fn prod_after() {}");
    }

    #[test]
    fn all_tauri_commands_and_db_state_locks_are_instrumented() {
        let src_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut rs_files = Vec::new();
        fn collect_rs(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    collect_rs(&path, out);
                } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
                    out.push(path);
                }
            }
        }
        collect_rs(&src_dir, &mut rs_files);
        rs_files.sort();

        let command_attr = ["#", "[tauri", "::command]"].concat();
        let mut command_count = 0usize;
        for path in rs_files {
            let rel = path
                .strip_prefix(&src_dir)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            let full = std::fs::read_to_string(&path).unwrap();
            let prod = strip_cfg_test_blocks(&full);

            if rel != "domains/telemetry/service.rs" && rel != "domains/pull_requests/state.rs" {
                assert!(
                    !prod.contains(".0.lock("),
                    "raw .0.lock( found in production code of {rel}"
                );
            }

            let lines: Vec<&str> = prod.lines().collect();
            for (idx, line) in lines.iter().enumerate() {
                if line.trim() == command_attr {
                    command_count += 1;
                    let window = lines[idx..lines.len().min(idx + 30)].join("\n");
                    assert!(
                        window.contains("diagnostics::ipc_guard(")
                            || window.contains("diagnostics::measure_ipc_"),
                        "command handler at {rel}:{} is missing diagnostics IPC instrumentation",
                        idx + 1
                    );
                }
            }
        }

        assert_eq!(
            command_count, 114,
            "expected 114 command handlers, found {command_count}"
        );
    }

    #[test]
    fn tauri_commands_and_handles_stay_inside_app_shell() {
        let src_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut rs_files = Vec::new();
        fn collect_rs(dir: &std::path::Path, out: &mut Vec<std::path::PathBuf>) {
            for entry in std::fs::read_dir(dir).unwrap() {
                let path = entry.unwrap().path();
                if path.is_dir() {
                    collect_rs(&path, out);
                } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
                    out.push(path);
                }
            }
        }
        collect_rs(&src_dir, &mut rs_files);
        rs_files.sort();

        let command_attr = ["#", "[tauri", "::command]"].concat();
        let forbidden = [
            command_attr.as_str(),
            "AppHandle",
            "tauri::State",
            "tauri_plugin_opener",
        ];

        for path in rs_files {
            let rel = path
                .strip_prefix(&src_dir)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            if rel.starts_with("app/") {
                continue;
            }
            let full = std::fs::read_to_string(&path).unwrap();
            let prod = strip_cfg_test_blocks(&full);
            for needle in forbidden {
                assert!(
                    !prod.contains(needle),
                    "forbidden Tauri symbol '{needle}' found outside app shell in {rel}"
                );
            }
        }
    }
}
