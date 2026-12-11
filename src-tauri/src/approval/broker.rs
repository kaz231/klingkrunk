use super::protocol::{
    APPROVAL_TOOL_STOP, ApprovalDecision, ApprovalEventPayload, ApprovalRequest, ApprovalVerdict,
    DEFAULT_APPROVAL_TIMEOUT_SECS, DEFAULT_SOCKET_APP_NAME,
};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tokio::sync::{oneshot, watch};

pub trait ApprovalEventSink: Send + Sync {
    fn emit_approval_required(&self, payload: ApprovalEventPayload);
    fn emit_approval_resolved(&self, payload: ApprovalEventPayload);
}

#[derive(Debug)]
struct PendingApproval {
    payload: ApprovalEventPayload,
    tx: oneshot::Sender<ApprovalVerdict>,
}

/// Returns the current process effective UID on Unix using safe std filesystem metadata.
#[cfg(unix)]
pub fn current_uid() -> u32 {
    use std::os::unix::fs::MetadataExt;

    static CACHED_UID: OnceLock<u32> = OnceLock::new();
    *CACHED_UID.get_or_init(|| {
        let probe = std::env::temp_dir().join(format!(
            ".{DEFAULT_SOCKET_APP_NAME}-uid-probe-{}",
            std::process::id()
        ));
        if let Ok(file) = std::fs::File::create(&probe) {
            let uid = file.metadata().map(|m| m.uid()).ok();
            let _ = std::fs::remove_file(&probe);
            if let Some(uid) = uid {
                return uid;
            }
        }
        std::process::Command::new("id")
            .arg("-u")
            .output()
            .ok()
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .and_then(|s| s.trim().parse::<u32>().ok())
            .unwrap_or(0)
    })
}

/// Returns the default UDS path `/tmp/<app>-<uid>.sock`.
#[cfg(unix)]
pub fn default_socket_path() -> PathBuf {
    PathBuf::from(format!(
        "/tmp/{DEFAULT_SOCKET_APP_NAME}-{}.sock",
        current_uid()
    ))
}

#[cfg(not(unix))]
pub fn default_socket_path() -> PathBuf {
    std::env::temp_dir().join(format!("{DEFAULT_SOCKET_APP_NAME}.sock"))
}

pub struct ApprovalBroker {
    socket_path: PathBuf,
    pending: Arc<Mutex<HashMap<String, PendingApproval>>>,
    blocked_stops: Arc<Mutex<HashMap<String, String>>>,
    sink: Arc<dyn ApprovalEventSink>,
    shutdown_tx: watch::Sender<bool>,
    _runtime: Option<tokio::runtime::Runtime>,
}

impl ApprovalBroker {
    /// Starts the approval broker UDS listener on a dedicated Tokio runtime thread.
    pub fn start(socket_path: PathBuf, sink: Arc<dyn ApprovalEventSink>) -> Result<Self, String> {
        Self::start_with_timeout(
            socket_path,
            sink,
            Duration::from_secs(DEFAULT_APPROVAL_TIMEOUT_SECS),
        )
    }

    pub fn start_with_timeout(
        socket_path: PathBuf,
        sink: Arc<dyn ApprovalEventSink>,
        timeout: Duration,
    ) -> Result<Self, String> {
        let runtime = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .thread_name("approval-broker")
            .enable_all()
            .build()
            .map_err(|e| format!("Failed to create approval broker runtime: {e}"))?;

        let pending: Arc<Mutex<HashMap<String, PendingApproval>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let blocked_stops: Arc<Mutex<HashMap<String, String>>> =
            Arc::new(Mutex::new(HashMap::new()));
        let (shutdown_tx, shutdown_rx) = watch::channel(false);

        #[cfg(unix)]
        {
            use std::os::unix::fs::{MetadataExt, PermissionsExt};

            if socket_path.exists() {
                let _ = std::fs::remove_file(&socket_path);
            }
            if let Some(parent) = socket_path.parent() {
                std::fs::create_dir_all(parent).map_err(|e| {
                    format!(
                        "Failed to create socket parent directory {}: {e}",
                        parent.display()
                    )
                })?;
            }

            let listener = runtime.block_on(async {
                tokio::net::UnixListener::bind(&socket_path).map_err(|e| {
                    format!(
                        "Failed to bind approval broker UDS at {}: {e}",
                        socket_path.display()
                    )
                })
            })?;

            std::fs::set_permissions(&socket_path, std::fs::Permissions::from_mode(0o600))
                .map_err(|e| {
                    format!(
                        "Failed to set 0600 permissions on {}: {e}",
                        socket_path.display()
                    )
                })?;

            let expected_uid = std::fs::metadata(&socket_path)
                .map(|m| m.uid())
                .unwrap_or_else(|_| current_uid());

            let pending_clone = Arc::clone(&pending);
            let blocked_stops_clone = Arc::clone(&blocked_stops);
            let sink_clone = Arc::clone(&sink);
            runtime.spawn(async move {
                run_accept_loop(
                    listener,
                    expected_uid,
                    pending_clone,
                    blocked_stops_clone,
                    sink_clone,
                    timeout,
                    shutdown_rx,
                )
                .await;
            });
        }

        #[cfg(not(unix))]
        {
            let _ = (&timeout, &shutdown_rx);
        }

        Ok(Self {
            socket_path,
            pending,
            blocked_stops,
            sink,
            shutdown_tx,
            _runtime: Some(runtime),
        })
    }

    pub fn socket_path(&self) -> &Path {
        &self.socket_path
    }

    /// Clears any recorded blocked-stop state for `run_id` before starting a step run.
    pub fn clear_blocked_stop(&self, run_id: &str) {
        let trimmed = run_id.trim();
        if trimmed.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.blocked_stops.lock() {
            guard.remove(trimmed);
        }
    }

    /// Takes and removes any recorded blocked-stop reason for `run_id` (e.g., deny without instructions or timeout).
    pub fn take_blocked_stop_reason(&self, run_id: &str) -> Option<String> {
        let trimmed = run_id.trim();
        if trimmed.is_empty() {
            return None;
        }
        self.blocked_stops
            .lock()
            .ok()
            .and_then(|mut guard| guard.remove(trimmed))
    }

    /// Resolves a pending approval request, unblocking the waiting `hook-shim` process.
    pub fn resolve_approval(
        &self,
        request_id: &str,
        decision: ApprovalDecision,
        feedback: Option<String>,
    ) -> Result<ApprovalEventPayload, String> {
        let trimmed_id = request_id.trim();
        if trimmed_id.is_empty() {
            return Err("request_id cannot be empty".to_string());
        }

        let entry = {
            let mut guard = self
                .pending
                .lock()
                .map_err(|_| "Approval broker state lock poisoned".to_string())?;
            guard.remove(trimmed_id)
        };

        let Some(entry) = entry else {
            return Err(format!(
                "No pending approval request found for request_id `{trimmed_id}`"
            ));
        };

        let cleaned_feedback = feedback
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if entry.payload.tool_name == APPROVAL_TOOL_STOP {
            if decision == ApprovalDecision::Deny && cleaned_feedback.is_none() {
                record_stop_block(
                    &self.blocked_stops,
                    &entry.payload,
                    "Approval denied by user without alternative instructions.",
                );
            } else {
                self.clear_blocked_stop(&entry.payload.run_id);
            }
        }

        let verdict = ApprovalVerdict {
            request_id: trimmed_id.to_string(),
            decision,
            feedback: cleaned_feedback,
            system_denial: false,
        };

        let _ = entry.tx.send(verdict);
        self.sink.emit_approval_resolved(entry.payload.clone());
        Ok(entry.payload)
    }

    /// Returns the number of currently pending approval requests.
    pub fn pending_count(&self) -> usize {
        self.pending.lock().map(|g| g.len()).unwrap_or(0)
    }

    /// Fails closed on all pending requests, stops the accept loop, and removes the socket file.
    pub fn shutdown(&self) {
        let _ = self.shutdown_tx.send(true);
        let drained: Vec<(String, PendingApproval)> = self
            .pending
            .lock()
            .map(|mut guard| guard.drain().collect())
            .unwrap_or_default();

        for (request_id, entry) in drained {
            record_stop_block(
                &self.blocked_stops,
                &entry.payload,
                "Approval broker shut down before approval was resolved.",
            );
            let _ = entry.tx.send(ApprovalVerdict {
                request_id,
                decision: ApprovalDecision::Deny,
                feedback: Some("Approval broker shutting down".to_string()),
                system_denial: true,
            });
            self.sink.emit_approval_resolved(entry.payload);
        }

        let _ = std::fs::remove_file(&self.socket_path);
    }
}

impl Drop for ApprovalBroker {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[cfg(unix)]
async fn run_accept_loop(
    listener: tokio::net::UnixListener,
    expected_uid: u32,
    pending: Arc<Mutex<HashMap<String, PendingApproval>>>,
    blocked_stops: Arc<Mutex<HashMap<String, String>>>,
    sink: Arc<dyn ApprovalEventSink>,
    timeout: Duration,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    loop {
        tokio::select! {
            changed = shutdown_rx.changed() => {
                if changed.is_err() || *shutdown_rx.borrow() {
                    break;
                }
            }
            accepted = listener.accept() => {
                match accepted {
                    Ok((stream, _addr)) => {
                        let pending = Arc::clone(&pending);
                        let blocked_stops = Arc::clone(&blocked_stops);
                        let sink = Arc::clone(&sink);
                        let shutdown_rx = shutdown_rx.clone();
                        tokio::spawn(async move {
                            handle_connection(
                                stream,
                                expected_uid,
                                pending,
                                blocked_stops,
                                sink,
                                timeout,
                                shutdown_rx,
                            )
                            .await;
                        });
                    }
                    Err(err) => {
                        eprintln!("[approval-broker] accept error: {err}");
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }
            }
        }
    }
}

#[cfg(unix)]
async fn handle_connection(
    stream: tokio::net::UnixStream,
    expected_uid: u32,
    pending: Arc<Mutex<HashMap<String, PendingApproval>>>,
    blocked_stops: Arc<Mutex<HashMap<String, String>>>,
    sink: Arc<dyn ApprovalEventSink>,
    timeout: Duration,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    let peer_uid = match stream.peer_cred() {
        Ok(cred) => cred.uid(),
        Err(err) => {
            eprintln!("[approval-broker] rejecting connection without peer credentials: {err}");
            return;
        }
    };

    if peer_uid != expected_uid {
        eprintln!(
            "[approval-broker] rejecting connection from mismatched UID {peer_uid} (expected {expected_uid})"
        );
        return;
    }

    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let mut line = String::new();
    let read_res = tokio::time::timeout(Duration::from_secs(10), reader.read_line(&mut line)).await;
    let Ok(Ok(bytes)) = read_res else {
        return;
    };
    if bytes == 0 {
        return;
    }

    let request: ApprovalRequest = match serde_json::from_str(line.trim()) {
        Ok(req) => req,
        Err(err) => {
            let verdict = ApprovalVerdict {
                request_id: String::new(),
                decision: ApprovalDecision::Deny,
                feedback: Some(format!("Malformed approval request: {err}")),
                system_denial: true,
            };
            if let Ok(mut encoded) = serde_json::to_string(&verdict) {
                encoded.push('\n');
                let _ = write_half.write_all(encoded.as_bytes()).await;
            }
            return;
        }
    };

    let request_id = request.request_id.clone();
    let payload = ApprovalEventPayload::from(&request);
    let (tx, rx) = oneshot::channel::<ApprovalVerdict>();

    if let Ok(mut guard) = pending.lock() {
        guard.insert(
            request_id.clone(),
            PendingApproval {
                payload: payload.clone(),
                tx,
            },
        );
    } else {
        return;
    }

    sink.emit_approval_required(payload.clone());

    let mut disconnect_buf = [0u8; 16];
    let verdict = tokio::select! {
        res = rx => match res {
            Ok(v) => v,
            Err(_) => {
                remove_and_resolve(
                    &pending,
                    &blocked_stops,
                    &sink,
                    &request_id,
                    Some("Approval request was cancelled."),
                );
                ApprovalVerdict {
                    request_id: request_id.clone(),
                    decision: ApprovalDecision::Deny,
                    feedback: Some("Approval request cancelled".to_string()),
                    system_denial: true,
                }
            }
        },
        _ = tokio::time::sleep(timeout) => {
            remove_and_resolve(
                &pending,
                &blocked_stops,
                &sink,
                &request_id,
                Some("Approval request timed out."),
            );
            ApprovalVerdict {
                request_id: request_id.clone(),
                decision: ApprovalDecision::Deny,
                feedback: Some("Approval request timed out".to_string()),
                system_denial: true,
            }
        },
        _ = shutdown_rx.changed() => {
            remove_and_resolve(
                &pending,
                &blocked_stops,
                &sink,
                &request_id,
                Some("Approval broker shut down before approval was resolved."),
            );
            ApprovalVerdict {
                request_id: request_id.clone(),
                decision: ApprovalDecision::Deny,
                feedback: Some("Approval broker shutting down".to_string()),
                system_denial: true,
            }
        },
        // Detect early client disconnect (EOF on read half) and clean up immediately.
        _ = tokio::io::AsyncReadExt::read(&mut reader, &mut disconnect_buf) => {
            remove_and_resolve(
                &pending,
                &blocked_stops,
                &sink,
                &request_id,
                Some("Approval hook disconnected before resolution."),
            );
            return;
        }
    };

    if let Ok(mut encoded) = serde_json::to_string(&verdict) {
        encoded.push('\n');
        let _ = write_half.write_all(encoded.as_bytes()).await;
        let _ = write_half.flush().await;
    }
}

fn record_stop_block(
    blocked_stops: &Arc<Mutex<HashMap<String, String>>>,
    payload: &ApprovalEventPayload,
    reason: &str,
) {
    let run_id = payload.run_id.trim();
    if payload.tool_name != APPROVAL_TOOL_STOP || run_id.is_empty() {
        return;
    }
    if let Ok(mut guard) = blocked_stops.lock() {
        guard.insert(run_id.to_string(), reason.to_string());
    }
}

#[cfg(unix)]
fn remove_and_resolve(
    pending: &Arc<Mutex<HashMap<String, PendingApproval>>>,
    blocked_stops: &Arc<Mutex<HashMap<String, String>>>,
    sink: &Arc<dyn ApprovalEventSink>,
    request_id: &str,
    stop_block_reason: Option<&str>,
) {
    let removed = pending
        .lock()
        .ok()
        .and_then(|mut guard| guard.remove(request_id));
    if let Some(entry) = removed {
        if let Some(reason) = stop_block_reason {
            record_stop_block(blocked_stops, &entry.payload, reason);
        }
        sink.emit_approval_resolved(entry.payload);
    }
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::io::{BufRead, BufReader, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::UnixStream;

    #[derive(Default)]
    struct RecordingSink {
        required: Mutex<Vec<ApprovalEventPayload>>,
        resolved: Mutex<Vec<ApprovalEventPayload>>,
    }

    impl ApprovalEventSink for RecordingSink {
        fn emit_approval_required(&self, payload: ApprovalEventPayload) {
            self.required.lock().unwrap().push(payload);
        }

        fn emit_approval_resolved(&self, payload: ApprovalEventPayload) {
            self.resolved.lock().unwrap().push(payload);
        }
    }

    fn sample_request(id: &str) -> ApprovalRequest {
        ApprovalRequest {
            request_id: id.to_string(),
            run_id: "7:workflow_step_1".to_string(),
            agent: "claude".to_string(),
            tool_name: "Edit".to_string(),
            target: "db/migrations/001.sql".to_string(),
            preview: "DROP TABLE foo;".to_string(),
            reason: "Editing protected schema".to_string(),
        }
    }

    #[test]
    fn socket_has_0600_permissions_and_resolves_allow_and_deny() {
        let dir = tempfile::tempdir().unwrap();
        let sock_path = dir.path().join("broker.sock");
        let sink = Arc::new(RecordingSink::default());
        let broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

        let mode = std::fs::metadata(&sock_path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);

        let req = sample_request("req-1");
        let sock_for_client = sock_path;
        let client_handle = std::thread::spawn(move || {
            let mut stream = UnixStream::connect(&sock_for_client).unwrap();
            let mut line = serde_json::to_string(&req).unwrap();
            line.push('\n');
            stream.write_all(line.as_bytes()).unwrap();
            stream.flush().unwrap();

            let mut reader = BufReader::new(stream);
            let mut resp = String::new();
            reader.read_line(&mut resp).unwrap();
            serde_json::from_str::<ApprovalVerdict>(resp.trim()).unwrap()
        });

        // Wait until request arrives at broker
        for _ in 0..100 {
            if broker.pending_count() == 1 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(broker.pending_count(), 1);
        assert_eq!(sink.required.lock().unwrap().len(), 1);

        broker
            .resolve_approval(
                "req-1",
                ApprovalDecision::Deny,
                Some("Use ALTER TABLE ADD COLUMN instead".to_string()),
            )
            .unwrap();

        let verdict = client_handle.join().unwrap();
        assert_eq!(verdict.request_id, "req-1");
        assert_eq!(verdict.decision, ApprovalDecision::Deny);
        assert_eq!(
            verdict.feedback.as_deref(),
            Some("Use ALTER TABLE ADD COLUMN instead")
        );
        assert_eq!(sink.resolved.lock().unwrap().len(), 1);
        assert_eq!(broker.pending_count(), 0);
    }

    #[test]
    fn fails_closed_on_timeout() {
        let dir = tempfile::tempdir().unwrap();
        let sock_path = dir.path().join("timeout.sock");
        let sink = Arc::new(RecordingSink::default());
        let broker = ApprovalBroker::start_with_timeout(
            sock_path.clone(),
            sink.clone(),
            Duration::from_millis(120),
        )
        .unwrap();

        let req = sample_request("req-timeout");
        let mut stream = UnixStream::connect(&sock_path).unwrap();
        let mut line = serde_json::to_string(&req).unwrap();
        line.push('\n');
        stream.write_all(line.as_bytes()).unwrap();
        stream.flush().unwrap();

        let mut reader = BufReader::new(stream);
        let mut resp = String::new();
        reader.read_line(&mut resp).unwrap();
        let verdict: ApprovalVerdict = serde_json::from_str(resp.trim()).unwrap();

        assert_eq!(verdict.decision, ApprovalDecision::Deny);
        assert!(
            verdict
                .feedback
                .as_deref()
                .unwrap_or("")
                .to_lowercase()
                .contains("timed out")
        );
        assert_eq!(sink.resolved.lock().unwrap().len(), 1);
        drop(broker);
    }

    #[test]
    fn fails_closed_on_shutdown() {
        let dir = tempfile::tempdir().unwrap();
        let sock_path = dir.path().join("shutdown.sock");
        let sink = Arc::new(RecordingSink::default());
        let broker = ApprovalBroker::start(sock_path.clone(), sink).unwrap();

        let req = sample_request("req-shutdown");
        let sock_for_client = sock_path.clone();
        let client_handle = std::thread::spawn(move || {
            let mut stream = UnixStream::connect(&sock_for_client).unwrap();
            let mut line = serde_json::to_string(&req).unwrap();
            line.push('\n');
            stream.write_all(line.as_bytes()).unwrap();
            stream.flush().unwrap();

            let mut reader = BufReader::new(stream);
            let mut resp = String::new();
            reader.read_line(&mut resp).unwrap();
            serde_json::from_str::<ApprovalVerdict>(resp.trim()).unwrap()
        });

        for _ in 0..100 {
            if broker.pending_count() == 1 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }

        broker.shutdown();
        let verdict = client_handle.join().unwrap();
        assert_eq!(verdict.decision, ApprovalDecision::Deny);
        assert!(!sock_path.exists());
    }

    #[test]
    fn fails_closed_and_clears_pending_on_client_disconnect() {
        let dir = tempfile::tempdir().unwrap();
        let sock_path = dir.path().join("disconnect.sock");
        let sink = Arc::new(RecordingSink::default());
        let broker = ApprovalBroker::start(sock_path.clone(), sink.clone()).unwrap();

        let req = sample_request("req-disconnect");
        {
            let mut stream = UnixStream::connect(&sock_path).unwrap();
            let mut line = serde_json::to_string(&req).unwrap();
            line.push('\n');
            stream.write_all(line.as_bytes()).unwrap();
            stream.flush().unwrap();

            for _ in 0..100 {
                if broker.pending_count() == 1 {
                    break;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            assert_eq!(broker.pending_count(), 1);
            // Stream dropped here -> client disconnects before resolution.
        }

        for _ in 0..100 {
            if broker.pending_count() == 0 && sink.resolved.lock().unwrap().len() == 1 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(broker.pending_count(), 0);
        assert_eq!(sink.resolved.lock().unwrap().len(), 1);
        assert!(
            broker
                .resolve_approval("req-disconnect", ApprovalDecision::Allow, None)
                .is_err()
        );
    }

    #[test]
    fn records_and_clears_blocked_stops_for_deny_without_feedback_and_timeout() {
        let dir = tempfile::tempdir().unwrap();
        let sock_path = dir.path().join("stop-block.sock");
        let sink = Arc::new(RecordingSink::default());
        let broker =
            ApprovalBroker::start_with_timeout(sock_path.clone(), sink, Duration::from_millis(120))
                .unwrap();

        let send_stop_req = |id: &str| {
            let mut req = sample_request(id);
            req.tool_name = APPROVAL_TOOL_STOP.to_string();
            req.run_id = "8:workflow_step_1".to_string();
            let mut stream = UnixStream::connect(&sock_path).unwrap();
            let mut line = serde_json::to_string(&req).unwrap();
            line.push('\n');
            stream.write_all(line.as_bytes()).unwrap();
            stream.flush().unwrap();
            let mut reader = BufReader::new(stream);
            let mut resp = String::new();
            reader.read_line(&mut resp).unwrap();
            serde_json::from_str::<ApprovalVerdict>(resp.trim()).unwrap()
        };

        // 1. Timeout on Stop marks run blocked and sets system_denial = true
        let timeout_verdict = send_stop_req("req-stop-timeout");
        assert!(timeout_verdict.system_denial);
        assert!(
            broker
                .take_blocked_stop_reason("8:workflow_step_1")
                .is_some()
        );
        // Take consumes the entry
        assert_eq!(broker.take_blocked_stop_reason("8:workflow_step_1"), None);

        // 2. Deny without feedback on Stop marks run blocked
        let handle = std::thread::spawn({
            let sock = sock_path.clone();
            move || {
                let mut req = sample_request("req-stop-deny");
                req.tool_name = APPROVAL_TOOL_STOP.to_string();
                req.run_id = "8:workflow_step_1".to_string();
                let mut stream = UnixStream::connect(&sock).unwrap();
                let mut line = serde_json::to_string(&req).unwrap();
                line.push('\n');
                stream.write_all(line.as_bytes()).unwrap();
                stream.flush().unwrap();
                let mut reader = BufReader::new(stream);
                let mut resp = String::new();
                reader.read_line(&mut resp).unwrap();
                serde_json::from_str::<ApprovalVerdict>(resp.trim()).unwrap()
            }
        });
        for _ in 0..100 {
            if broker.pending_count() == 1 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        broker
            .resolve_approval("req-stop-deny", ApprovalDecision::Deny, None)
            .unwrap();
        let deny_verdict = handle.join().unwrap();
        assert!(!deny_verdict.system_denial);
        assert!(
            broker
                .take_blocked_stop_reason("8:workflow_step_1")
                .is_some()
        );
    }
}
