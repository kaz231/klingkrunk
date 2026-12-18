use crate::os::{DefaultShellAdapter, native_default_shell_adapter};
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, mpsc};

pub const MAX_BACKLOG_BYTES: usize = 256 * 1024;
static NEXT_SESSION_GENERATION: AtomicU64 = AtomicU64::new(1);

pub trait TerminalEventSink: Send + Sync + 'static {
    fn on_output(&self, id: &str, chunk: &[u8]);
    fn on_exit(&self, id: &str, succeeded: bool);
}

pub struct TerminalSession {
    generation: u64,
    master: Arc<Mutex<Box<dyn MasterPty + Send>>>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    child: Box<dyn portable_pty::Child + Send + Sync>,
    backlog: Arc<Mutex<VecDeque<u8>>>,
}

#[derive(Clone)]
pub struct TerminalState {
    sessions: Arc<Mutex<HashMap<String, TerminalSession>>>,
    shell_adapter: Arc<dyn DefaultShellAdapter>,
}

impl Default for TerminalState {
    fn default() -> Self {
        Self::new()
    }
}

impl TerminalState {
    pub fn new() -> Self {
        Self::with_shell_adapter(native_default_shell_adapter())
    }

    pub fn with_shell_adapter(shell_adapter: Arc<dyn DefaultShellAdapter>) -> Self {
        Self {
            sessions: Arc::new(Mutex::new(HashMap::new())),
            shell_adapter,
        }
    }

    pub fn has_session(&self, id: &str) -> bool {
        self.sessions
            .lock()
            .map(|guard| guard.contains_key(id))
            .unwrap_or(false)
    }

    pub fn attach_terminal(&self, id: &str) -> Result<Vec<u8>, String> {
        let backlog = {
            let sessions = self.sessions.lock().map_err(|e| e.to_string())?;
            let session = sessions
                .get(id)
                .ok_or_else(|| format!("Terminal session not found: {id}"))?;
            Arc::clone(&session.backlog)
        };
        let guard = backlog.lock().map_err(|e| e.to_string())?;
        Ok(backlog_to_vec(&guard))
    }

    pub fn write_terminal(&self, id: &str, data: &str) -> Result<(), String> {
        let writer = {
            let sessions = self.sessions.lock().map_err(|e| e.to_string())?;
            let session = sessions
                .get(id)
                .ok_or_else(|| format!("Terminal session not found: {id}"))?;
            Arc::clone(&session.writer)
        };
        let mut writer = writer.lock().map_err(|e| e.to_string())?;
        writer
            .write_all(data.as_bytes())
            .map_err(|e| format!("Failed to write to terminal: {e}"))?;
        writer
            .flush()
            .map_err(|e| format!("Failed to flush terminal: {e}"))?;
        Ok(())
    }

    pub fn resize_terminal(&self, id: &str, cols: u16, rows: u16) -> Result<(), String> {
        let master = {
            let sessions = self.sessions.lock().map_err(|e| e.to_string())?;
            let session = sessions
                .get(id)
                .ok_or_else(|| format!("Terminal session not found: {id}"))?;
            Arc::clone(&session.master)
        };
        let master = master.lock().map_err(|e| e.to_string())?;
        master
            .resize(PtySize {
                rows: rows.max(1),
                cols: cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| format!("Failed to resize terminal: {e}"))?;
        Ok(())
    }

    pub fn close_terminal(&self, id: &str) -> Result<(), String> {
        let removed = {
            let mut sessions = self.sessions.lock().map_err(|e| e.to_string())?;
            sessions.remove(id)
        };
        if let Some(mut session) = removed {
            let _ = session.child.kill();
            let _ = session.child.wait();
        }
        Ok(())
    }

    /// Terminates and removes all active PTY sessions (used on application exit).
    pub fn close_all(&self) {
        let drained: Vec<TerminalSession> = self
            .sessions
            .lock()
            .map(|mut sessions| sessions.drain().map(|(_, session)| session).collect())
            .unwrap_or_default();
        for mut session in drained {
            let _ = session.child.kill();
            let _ = session.child.wait();
        }
    }

    pub fn spawn_shell(
        &self,
        id: String,
        cwd: Option<String>,
        cols: u16,
        rows: u16,
        sink: Arc<dyn TerminalEventSink>,
    ) -> Result<(), String> {
        let shell = self.shell_adapter.default_shell();
        self.spawn_pty(
            id,
            cwd,
            &shell.program,
            &shell.args,
            &[],
            cols,
            rows,
            None,
            sink,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn spawn_pty(
        &self,
        id: String,
        cwd: Option<String>,
        program: &str,
        args: &[String],
        extra_env: &[(&str, String)],
        cols: u16,
        rows: u16,
        exit_tx: Option<mpsc::Sender<bool>>,
        sink: Arc<dyn TerminalEventSink>,
    ) -> Result<(), String> {
        spawn_pty_process_with_sink(
            Arc::clone(&self.sessions),
            id,
            cwd,
            program,
            args,
            extra_env,
            cols,
            rows,
            exit_tx,
            sink,
        )
    }
}

fn trim_leading_utf8_continuations(backlog: &mut VecDeque<u8>) {
    while let Some(&b) = backlog.front() {
        if (b & 0b1100_0000) == 0b1000_0000 {
            backlog.pop_front();
        } else {
            break;
        }
    }
}

fn push_backlog_bytes(backlog: &mut VecDeque<u8>, chunk: &[u8], max_bytes: usize) {
    if max_bytes == 0 {
        backlog.clear();
        return;
    }
    if chunk.len() >= max_bytes {
        backlog.clear();
        backlog.extend(&chunk[chunk.len() - max_bytes..]);
        trim_leading_utf8_continuations(backlog);
        return;
    }
    let overflow = (backlog.len() + chunk.len()).saturating_sub(max_bytes);
    if overflow > 0 {
        backlog.drain(..overflow);
    }
    backlog.extend(chunk);
    if overflow > 0 {
        trim_leading_utf8_continuations(backlog);
    }
}

fn backlog_to_vec(backlog: &VecDeque<u8>) -> Vec<u8> {
    let mut out = Vec::with_capacity(backlog.len());
    let (front, back) = backlog.as_slices();
    out.extend_from_slice(front);
    out.extend_from_slice(back);
    out
}

#[allow(clippy::too_many_arguments)]
pub fn spawn_pty_process_with_sink(
    sessions: Arc<Mutex<HashMap<String, TerminalSession>>>,
    id: String,
    cwd: Option<String>,
    program: &str,
    args: &[String],
    extra_env: &[(&str, String)],
    cols: u16,
    rows: u16,
    exit_tx: Option<mpsc::Sender<bool>>,
    sink: Arc<dyn TerminalEventSink>,
) -> Result<(), String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(PtySize {
            rows: rows.max(1),
            cols: cols.max(1),
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|e| format!("Failed to open PTY: {e}"))?;

    let mut cmd = CommandBuilder::new(program);
    for arg in args {
        cmd.arg(arg);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    for (k, v) in extra_env {
        cmd.env(k, v);
    }

    if let Some(dir) = cwd {
        let path = Path::new(&dir);
        if path.is_dir() {
            cmd.cwd(path);
        }
    }

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn {program}: {e}"))?;
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to take PTY writer: {e}"))?;
    let backlog = Arc::new(Mutex::new(VecDeque::new()));
    let generation = NEXT_SESSION_GENERATION.fetch_add(1, Ordering::Relaxed);

    let displaced = {
        let mut guard = sessions.lock().map_err(|e| e.to_string())?;
        guard.insert(
            id.clone(),
            TerminalSession {
                generation,
                master: Arc::new(Mutex::new(pair.master)),
                writer: Arc::new(Mutex::new(writer)),
                child,
                backlog: Arc::clone(&backlog),
            },
        )
    };
    if let Some(mut prev) = displaced {
        let _ = prev.child.kill();
        let _ = prev.child.wait();
    }

    std::thread::spawn(move || {
        let mut buf = [0u8; 4096];
        loop {
            match reader.read(&mut buf) {
                Ok(0) => break,
                Ok(n) => {
                    let chunk = &buf[..n];
                    if let Ok(mut guard) = backlog.lock() {
                        push_backlog_bytes(&mut guard, chunk, MAX_BACKLOG_BYTES);
                    }
                    sink.on_output(&id, chunk);
                }
                Err(_) => break,
            }
        }

        let (removed, displaced_by_newer) = sessions
            .lock()
            .ok()
            .map(|mut map| {
                if map.get(&id).is_some_and(|s| s.generation == generation) {
                    (map.remove(&id), false)
                } else {
                    (None, map.contains_key(&id))
                }
            })
            .unwrap_or((None, false));
        let succeeded = removed
            .and_then(|mut session| session.child.wait().ok())
            .map(|status| status.success())
            .unwrap_or(false);

        if !displaced_by_newer {
            sink.on_exit(&id, succeeded);
        }
        if let Some(tx) = exit_tx {
            let _ = tx.send(succeeded);
        }
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    type ExitHookFn = Box<dyn Fn(&str, bool) + Send + Sync>;

    struct RecordingSink {
        output: Mutex<Vec<u8>>,
        exits: Mutex<Vec<(String, bool)>>,
        on_exit_hook: Option<ExitHookFn>,
        output_notify: Option<mpsc::Sender<usize>>,
    }

    impl RecordingSink {
        fn new() -> Self {
            Self {
                output: Mutex::new(Vec::new()),
                exits: Mutex::new(Vec::new()),
                on_exit_hook: None,
                output_notify: None,
            }
        }

        fn with_exit_hook(hook: impl Fn(&str, bool) + Send + Sync + 'static) -> Self {
            Self {
                output: Mutex::new(Vec::new()),
                exits: Mutex::new(Vec::new()),
                on_exit_hook: Some(Box::new(hook)),
                output_notify: None,
            }
        }

        fn with_output_notify(tx: mpsc::Sender<usize>) -> Self {
            Self {
                output: Mutex::new(Vec::new()),
                exits: Mutex::new(Vec::new()),
                on_exit_hook: None,
                output_notify: Some(tx),
            }
        }
    }

    impl TerminalEventSink for RecordingSink {
        fn on_output(&self, _id: &str, chunk: &[u8]) {
            let len = if let Ok(mut guard) = self.output.lock() {
                guard.extend_from_slice(chunk);
                guard.len()
            } else {
                0
            };
            if let Some(ref tx) = self.output_notify {
                let _ = tx.send(len);
            }
        }

        fn on_exit(&self, id: &str, succeeded: bool) {
            if let Some(ref hook) = self.on_exit_hook {
                hook(id, succeeded);
            }
            if let Ok(mut guard) = self.exits.lock() {
                guard.push((id.to_string(), succeeded));
            }
        }
    }

    #[test]
    fn test_push_backlog_bytes_ring_buffer_truncation_and_wraparound() {
        let mut buf = VecDeque::with_capacity(8);

        // Under-limit appends
        push_backlog_bytes(&mut buf, b"abc", 8);
        push_backlog_bytes(&mut buf, b"de", 8);
        assert_eq!(backlog_to_vec(&buf), b"abcde");

        // Trigger pop/drain + wraparound inside VecDeque ring buffer
        push_backlog_bytes(&mut buf, b"fghij", 8);
        assert_eq!(backlog_to_vec(&buf), b"cdefghij");

        // Pop from front and push again so as_slices().1 is non-empty (wrapped)
        let _ = buf.pop_front();
        push_backlog_bytes(&mut buf, b"kl", 8);
        let (_, back) = buf.as_slices();
        assert!(!back.is_empty(), "expected VecDeque wraparound");
        assert_eq!(backlog_to_vec(&buf), b"efghijkl");

        // Boundary crossing with large buffers (200KB + 100KB -> trailing 256KB)
        let mut large = VecDeque::new();
        let part1 = vec![b'a'; 200 * 1024];
        let part2 = vec![b'b'; 100 * 1024];
        push_backlog_bytes(&mut large, &part1, MAX_BACKLOG_BYTES);
        push_backlog_bytes(&mut large, &part2, MAX_BACKLOG_BYTES);
        let out = backlog_to_vec(&large);
        assert_eq!(out.len(), MAX_BACKLOG_BYTES);
        assert!(out[..156 * 1024].iter().all(|&b| b == b'a'));
        assert!(out[156 * 1024..].iter().all(|&b| b == b'b'));

        // Single oversized chunk (300KB -> trailing 256KB)
        let mut huge: Vec<u8> = vec![b'x'; 44 * 1024];
        huge.extend(vec![b'y'; MAX_BACKLOG_BYTES]);
        push_backlog_bytes(&mut large, &huge, MAX_BACKLOG_BYTES);
        let out2 = backlog_to_vec(&large);
        assert_eq!(out2.len(), MAX_BACKLOG_BYTES);
        assert!(out2.iter().all(|&b| b == b'y'));
    }

    #[test]
    fn test_pty_exit_cleans_up_session_before_wait_and_notifies_sink() {
        for (exit_code, expected_success) in [(0, true), (1, false)] {
            let state = TerminalState::new();
            let id = format!("test-exit-{exit_code}");
            let (exit_tx, exit_rx) = mpsc::channel();

            let state_in_hook = state.clone();
            let session_present_during_on_exit = Arc::new(Mutex::new(true));
            let flag_in_hook = Arc::clone(&session_present_during_on_exit);
            let sink = Arc::new(RecordingSink::with_exit_hook(move |exited_id, _| {
                if let Ok(mut flag) = flag_in_hook.lock() {
                    *flag = state_in_hook
                        .sessions
                        .lock()
                        .map(|s| s.contains_key(exited_id))
                        .unwrap_or(true);
                }
            }));

            let cmd = format!("printf 'hello-pty'; exit {exit_code}");
            state
                .spawn_pty(
                    id.clone(),
                    None,
                    "/bin/sh",
                    &["-c".to_string(), cmd],
                    &[],
                    80,
                    24,
                    Some(exit_tx),
                    Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
                )
                .unwrap();

            let succeeded = exit_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            assert_eq!(succeeded, expected_success);
            assert!(
                !*session_present_during_on_exit.lock().unwrap(),
                "session must be removed before on_exit is invoked"
            );
            assert_eq!(
                *sink.exits.lock().unwrap(),
                vec![(id.clone(), expected_success)]
            );
            let out_str = String::from_utf8_lossy(&sink.output.lock().unwrap()).to_string();
            assert!(
                out_str.contains("hello-pty"),
                "unexpected output: {out_str}"
            );

            assert!(!state.sessions.lock().unwrap().contains_key(&id));
            assert!(state.attach_terminal(&id).is_err());
            assert!(state.write_terminal(&id, "ls\n").is_err());
            assert!(state.resize_terminal(&id, 100, 30).is_err());
            assert!(state.close_terminal(&id).is_ok());
        }
    }

    #[test]
    fn test_close_terminal_kills_running_pty_and_removes_session() {
        let state = TerminalState::new();
        let id = "test-close-running".to_string();
        let (exit_tx, exit_rx) = mpsc::channel();
        let sink = Arc::new(RecordingSink::new());

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &["-c".to_string(), "read dummy".to_string()],
                &[],
                80,
                24,
                Some(exit_tx),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        assert!(state.sessions.lock().unwrap().contains_key(&id));
        state.close_terminal(&id).unwrap();
        assert!(!state.sessions.lock().unwrap().contains_key(&id));

        let succeeded = exit_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(!succeeded);
        assert_eq!(*sink.exits.lock().unwrap(), vec![(id, false)]);
    }

    #[test]
    fn test_attach_terminal_returns_live_backlog_snapshot_and_truncates_at_256kib() {
        let state = TerminalState::new();
        let id = "test-live-backlog".to_string();
        let (out_tx, out_rx) = mpsc::channel();
        let (exit_tx, exit_rx) = mpsc::channel();
        let sink = Arc::new(RecordingSink::with_output_notify(out_tx));

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &[
                    "-c".to_string(),
                    "head -c 300000 /dev/zero | tr '\\0' 'A'; read dummy".to_string(),
                ],
                &[],
                80,
                24,
                Some(exit_tx),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        loop {
            let total = out_rx.recv_timeout(Duration::from_secs(5)).unwrap();
            if total >= 300_000 {
                break;
            }
        }

        let snapshot = state.attach_terminal(&id).unwrap();
        assert_eq!(snapshot.len(), MAX_BACKLOG_BYTES);
        assert!(snapshot.iter().all(|&b| b == b'A'));

        state.write_terminal(&id, "\n").unwrap();
        let succeeded = exit_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(succeeded);
    }

    #[test]
    fn test_write_resize_and_close_edge_cases() {
        let state = TerminalState::new();
        assert!(
            state
                .attach_terminal("missing")
                .unwrap_err()
                .contains("not found")
        );
        assert!(
            state
                .write_terminal("missing", "hi")
                .unwrap_err()
                .contains("not found")
        );
        assert!(
            state
                .resize_terminal("missing", 80, 24)
                .unwrap_err()
                .contains("not found")
        );
        assert!(state.close_terminal("missing").is_ok());

        let id = "test-write-resize".to_string();
        let (exit_tx, exit_rx) = mpsc::channel();
        let sink = Arc::new(RecordingSink::new());

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &[
                    "-c".to_string(),
                    "read line; printf 'got:%s\\n' \"$line\"".to_string(),
                ],
                &[],
                80,
                24,
                Some(exit_tx),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        state.resize_terminal(&id, 0, 0).unwrap();
        state.write_terminal(&id, "pong\n").unwrap();

        let succeeded = exit_rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(succeeded);
        let out_str = String::from_utf8_lossy(&sink.output.lock().unwrap()).to_string();
        assert!(out_str.contains("got:pong"), "unexpected output: {out_str}");
    }

    #[test]
    fn test_push_backlog_bytes_trims_leading_utf8_continuations() {
        let mut buf = VecDeque::new();
        let mut payload = vec![b'a'; 100];
        payload.extend_from_slice("é".as_bytes()); // [0xC3, 0xA9] at indices 100..102
        payload.extend(vec![b'a'; MAX_BACKLOG_BYTES - 1]); // total = MAX_BACKLOG_BYTES + 101
        // Draining 101 bytes lands directly on 0xA9 (continuation byte of 'é') if untrimmed.
        push_backlog_bytes(&mut buf, &payload, MAX_BACKLOG_BYTES);

        let out = backlog_to_vec(&buf);
        assert!(
            std::str::from_utf8(&out).is_ok(),
            "backlog must remain valid UTF-8 at start after truncation"
        );
        assert_eq!(out.len(), MAX_BACKLOG_BYTES - 1);
        assert!(out.iter().all(|&b| b == b'a'));

        // Also test multi-chunk overflow path where overflow > 0 splits a 4-byte emoji
        let mut buf2 = VecDeque::new();
        push_backlog_bytes(&mut buf2, "a🚀b".as_bytes(), 8); // "a" (1) + "🚀" (4) + "b" (1) = 6 bytes
        // Push 4 bytes -> total 10, overflow = 2 -> drains "a" and 0xF0, leaving [0x9F, 0x9A, 0x80] + "b" + "cdef"
        push_backlog_bytes(&mut buf2, b"cdef", 8);
        let out2 = backlog_to_vec(&buf2);
        assert_eq!(std::str::from_utf8(&out2).unwrap(), "bcdef");
    }

    #[test]
    fn test_duplicate_session_id_kills_displaced_child_without_evicting_new_session() {
        let state = TerminalState::new();
        let id = "dup-session-id".to_string();
        let (exit_tx1, exit_rx1) = mpsc::channel();
        let (exit_tx2, exit_rx2) = mpsc::channel();
        let sink = Arc::new(RecordingSink::new());

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &["-c".to_string(), "sleep 5".to_string()],
                &[],
                80,
                24,
                Some(exit_tx1),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &[
                    "-c".to_string(),
                    "read line; printf 'new:%s\\n' \"$line\"".to_string(),
                ],
                &[],
                80,
                24,
                Some(exit_tx2),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        // Session 1 must terminate promptly (killed during displacement), NOT block on session 2.
        let res1 = exit_rx1.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(!res1);

        // Session 2 must still be present and writable, and must NOT have received spurious on_exit.
        assert!(state.has_session(&id));
        assert!(
            sink.exits.lock().unwrap().is_empty(),
            "displaced session must not emit on_exit for active session id"
        );

        state.write_terminal(&id, "alive\n").unwrap();
        let res2 = exit_rx2.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(res2);
        assert!(!state.has_session(&id));
        assert_eq!(*sink.exits.lock().unwrap(), vec![(id, true)]);
        let out_str = String::from_utf8_lossy(&sink.output.lock().unwrap()).to_string();
        assert!(
            out_str.contains("new:alive"),
            "unexpected output: {out_str}"
        );
    }

    #[test]
    fn test_write_and_resize_release_sessions_lock_before_pty_io() {
        struct BlockingWriter {
            entered_tx: mpsc::Sender<()>,
            release_rx: mpsc::Receiver<()>,
        }
        impl Write for BlockingWriter {
            fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
                let _ = self.entered_tx.send(());
                let _ = self.release_rx.recv();
                Ok(buf.len())
            }
            fn flush(&mut self) -> std::io::Result<()> {
                Ok(())
            }
        }

        let state = TerminalState::new();
        let id = "lock-free-io".to_string();
        let (exit_tx, exit_rx) = mpsc::channel();
        let sink = Arc::new(RecordingSink::new());

        state
            .spawn_pty(
                id.clone(),
                None,
                "/bin/sh",
                &["-c".to_string(), "sleep 5".to_string()],
                &[],
                80,
                24,
                Some(exit_tx),
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        // 1. Verify write_terminal releases self.sessions before writer I/O.
        let (entered_tx, entered_rx) = mpsc::channel();
        let (release_tx, release_rx) = mpsc::channel();
        let master_arc = {
            let mut sessions = state.sessions.lock().unwrap();
            let session = sessions.get_mut(&id).unwrap();
            session.writer = Arc::new(Mutex::new(Box::new(BlockingWriter {
                entered_tx,
                release_rx,
            })));
            Arc::clone(&session.master)
        };

        let state_w = state.clone();
        let id_w = id.clone();
        let write_handle = std::thread::spawn(move || state_w.write_terminal(&id_w, "hello"));
        entered_rx.recv_timeout(Duration::from_secs(2)).unwrap();

        assert!(
            state.sessions.try_lock().is_ok(),
            "self.sessions must NOT be held during write_terminal I/O"
        );
        assert!(state.has_session(&id));
        assert!(state.attach_terminal(&id).is_ok());

        release_tx.send(()).unwrap();
        write_handle.join().unwrap().unwrap();

        // 2. Verify resize_terminal releases self.sessions before master lock/resize.
        let master_guard = master_arc.lock().unwrap();
        let state_r = state.clone();
        let id_r = id.clone();
        let resize_handle = std::thread::spawn(move || state_r.resize_terminal(&id_r, 120, 40));

        // Give resize thread a moment to drop self.sessions and block on master_arc.
        std::thread::sleep(Duration::from_millis(30));
        assert!(
            state.sessions.try_lock().is_ok(),
            "self.sessions must NOT be held during resize_terminal I/O"
        );
        assert!(state.has_session(&id));

        drop(master_guard);
        resize_handle.join().unwrap().unwrap();

        state.close_terminal(&id).unwrap();
        let _ = exit_rx.recv_timeout(Duration::from_secs(2));
    }

    #[test]
    fn test_spawn_shell_uses_injected_default_shell_adapter() {
        use crate::os::ShellSpec;

        struct MockShellAdapter;
        impl DefaultShellAdapter for MockShellAdapter {
            fn default_shell(&self) -> ShellSpec {
                ShellSpec {
                    program: "/bin/sh".to_string(),
                    args: vec!["-c".to_string(), "printf 'mock-shell-ok'".to_string()],
                }
            }
        }

        let state = TerminalState::with_shell_adapter(Arc::new(MockShellAdapter));
        let (out_tx, out_rx) = mpsc::channel();
        let sink = Arc::new(RecordingSink::with_output_notify(out_tx));

        state
            .spawn_shell(
                "mock-shell-test".to_string(),
                None,
                80,
                24,
                Arc::clone(&sink) as Arc<dyn TerminalEventSink>,
            )
            .unwrap();

        let deadline = std::time::Instant::now() + Duration::from_secs(5);
        while std::time::Instant::now() < deadline {
            let _ = out_rx.recv_timeout(Duration::from_millis(200));
            let text = String::from_utf8_lossy(&sink.output.lock().unwrap()).to_string();
            if text.contains("mock-shell-ok") {
                return;
            }
        }
        panic!(
            "expected output from mock shell adapter, got: {}",
            String::from_utf8_lossy(&sink.output.lock().unwrap())
        );
    }

    #[test]
    fn test_close_all_terminates_and_clears_all_sessions() {
        let state = TerminalState::new();
        let sink = Arc::new(RecordingSink::new()) as Arc<dyn TerminalEventSink>;

        for id in ["exit-cleanup-1", "exit-cleanup-2"] {
            state
                .spawn_pty(
                    id.to_string(),
                    None,
                    "/bin/sh",
                    &["-c".to_string(), "sleep 30".to_string()],
                    &[],
                    80,
                    24,
                    None,
                    Arc::clone(&sink),
                )
                .unwrap();
            assert!(state.has_session(id));
        }

        state.close_all();

        assert!(!state.has_session("exit-cleanup-1"));
        assert!(!state.has_session("exit-cleanup-2"));
    }
}
