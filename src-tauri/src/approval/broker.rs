use super::protocol::{
    ApprovalDecision, ApprovalEventPayload, ApprovalRequest, ApprovalVerdict,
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
            let sink_clone = Arc::clone(&sink);
            runtime.spawn(async move {
                run_accept_loop(
                    listener,
                    expected_uid,
                    pending_clone,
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
            sink,
            shutdown_tx,
            _runtime: Some(runtime),
        })
    }

    pub fn socket_path(&self) -> &Path {
        &self.socket_path
    }

    /// Registers an in-process approval request, emits `agent://approval-required`, and blocks
    /// the calling non-async thread until `resolve_approval` or `shutdown` delivers a verdict.
    pub fn request_approval_blocking(
        &self,
        request: ApprovalRequest,
    ) -> Result<ApprovalVerdict, String> {
        let request_id = request.request_id.trim().to_string();
        if request_id.is_empty() {
            return Err("request_id cannot be empty".to_string());
        }
        if *self.shutdown_tx.borrow() {
            return Err("Approval broker is shutting down".to_string());
        }

        let payload = ApprovalEventPayload::from(&request);
        let (tx, rx) = oneshot::channel::<ApprovalVerdict>();

        {
            let mut guard = self
                .pending
                .lock()
                .map_err(|_| "Approval broker state lock poisoned".to_string())?;
            guard.insert(
                request_id.clone(),
                PendingApproval {
                    payload: payload.clone(),
                    tx,
                },
            );
        }

        self.sink.emit_approval_required(payload);

        match rx.blocking_recv() {
            Ok(verdict) => {
                if *self.shutdown_tx.borrow() {
                    return Err("Approval broker shutting down".to_string());
                }
                Ok(verdict)
            }
            Err(_) => {
                if let Ok(mut guard) = self.pending.lock() {
                    guard.remove(&request_id);
                }
                Err("Approval request was cancelled before a verdict was received".to_string())
            }
        }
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

        let verdict = ApprovalVerdict {
            request_id: trimmed_id.to_string(),
            decision,
            feedback: cleaned_feedback,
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
            let _ = entry.tx.send(ApprovalVerdict {
                request_id,
                decision: ApprovalDecision::Deny,
                feedback: Some("Approval broker shutting down".to_string()),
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
                        let sink = Arc::clone(&sink);
                        let shutdown_rx = shutdown_rx.clone();
                        tokio::spawn(async move {
                            handle_connection(
                                stream,
                                expected_uid,
                                pending,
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
                remove_and_resolve(&pending, &sink, &request_id);
                ApprovalVerdict {
                    request_id: request_id.clone(),
                    decision: ApprovalDecision::Deny,
                    feedback: Some("Approval request cancelled".to_string()),
                }
            }
        },
        _ = tokio::time::sleep(timeout) => {
            remove_and_resolve(&pending, &sink, &request_id);
            ApprovalVerdict {
                request_id: request_id.clone(),
                decision: ApprovalDecision::Deny,
                feedback: Some("Approval request timed out".to_string()),
            }
        },
        _ = shutdown_rx.changed() => {
            remove_and_resolve(&pending, &sink, &request_id);
            ApprovalVerdict {
                request_id: request_id.clone(),
                decision: ApprovalDecision::Deny,
                feedback: Some("Approval broker shutting down".to_string()),
            }
        },
        // Detect early client disconnect (EOF on read half) and clean up immediately.
        _ = tokio::io::AsyncReadExt::read(&mut reader, &mut disconnect_buf) => {
            remove_and_resolve(&pending, &sink, &request_id);
            return;
        }
    };

    if let Ok(mut encoded) = serde_json::to_string(&verdict) {
        encoded.push('\n');
        let _ = write_half.write_all(encoded.as_bytes()).await;
        let _ = write_half.flush().await;
    }
}

#[cfg(unix)]
fn remove_and_resolve(
    pending: &Arc<Mutex<HashMap<String, PendingApproval>>>,
    sink: &Arc<dyn ApprovalEventSink>,
    request_id: &str,
) {
    let removed = pending
        .lock()
        .ok()
        .and_then(|mut guard| guard.remove(request_id));
    if let Some(entry) = removed {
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
    fn request_approval_blocking_emits_and_returns_verdict() {
        let dir = tempfile::tempdir().unwrap();
        let sock_path = dir.path().join("blocking.sock");
        let sink = Arc::new(RecordingSink::default());
        let broker = Arc::new(ApprovalBroker::start(sock_path, sink.clone()).unwrap());

        let broker_for_thread = Arc::clone(&broker);
        let req = sample_request("req-blocking");
        let handle = std::thread::spawn(move || broker_for_thread.request_approval_blocking(req));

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
                "req-blocking",
                ApprovalDecision::Deny,
                Some("Use safer migration".to_string()),
            )
            .unwrap();

        let verdict = handle.join().unwrap().unwrap();
        assert_eq!(verdict.request_id, "req-blocking");
        assert_eq!(verdict.decision, ApprovalDecision::Deny);
        assert_eq!(verdict.feedback.as_deref(), Some("Use safer migration"));
        assert_eq!(sink.resolved.lock().unwrap().len(), 1);
    }

    #[test]
    fn request_approval_blocking_returns_err_on_shutdown() {
        let dir = tempfile::tempdir().unwrap();
        let sock_path = dir.path().join("blocking-shutdown.sock");
        let sink = Arc::new(RecordingSink::default());
        let broker = Arc::new(ApprovalBroker::start(sock_path, sink.clone()).unwrap());

        let broker_for_thread = Arc::clone(&broker);
        let req = sample_request("req-blocking-shutdown");
        let handle = std::thread::spawn(move || broker_for_thread.request_approval_blocking(req));

        for _ in 0..100 {
            if broker.pending_count() == 1 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(broker.pending_count(), 1);

        broker.shutdown();

        let err = handle.join().unwrap().unwrap_err();
        assert!(err.contains("shutting down"));
        assert_eq!(sink.resolved.lock().unwrap().len(), 1);
    }
}
