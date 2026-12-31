use super::auth::{AuthStepOutcome, ConnectionAuthSession};
use super::credentials::{PeerIdentity, SessionAuthenticator};
use super::dispatch::{LocalIpcStore, dispatch_authenticated_request};
use super::limits::{
    AuthRateLimitConfig, AuthRateLimiter, FrameLimitError, MAX_IPC_FRAME_BYTES,
    encode_framed_message, read_bounded_frame,
};
use super::policy::{
    HostPolicyEngine, HostScopePolicy, SecondaryApprovalGate, SecondaryApprovalPolicy,
};
use super::protocol::{IpcErrorCode, IpcResponse};
use super::session::{
    MCP_SOCKET_FILE_MODE, SessionError, SessionFile, ensure_secure_ipc_dir, ipc_dir,
    remove_session_file, session_file_path, socket_file_path, write_session_file_atomic,
};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tokio::io::{AsyncWrite, AsyncWriteExt, BufReader};
use tokio::sync::{Semaphore, watch};

pub const DEFAULT_AUTH_HANDSHAKE_TIMEOUT_SECS: u64 = 5;
pub const DEFAULT_MAX_CONCURRENT_IPC_CONNECTIONS: usize = 64;

/// Configuration for the authenticated local IPC Unix domain socket listener.
#[derive(Debug, Clone)]
pub struct LocalIpcConfig {
    pub data_dir: PathBuf,
    pub scope_policy: HostScopePolicy,
    pub rate_limit: AuthRateLimitConfig,
    pub auth_handshake_timeout: Duration,
    pub max_concurrent_connections: usize,
}

impl LocalIpcConfig {
    pub fn new(data_dir: PathBuf) -> Self {
        Self {
            data_dir,
            scope_policy: HostScopePolicy::default(),
            rate_limit: AuthRateLimitConfig::default(),
            auth_handshake_timeout: Duration::from_secs(DEFAULT_AUTH_HANDSHAKE_TIMEOUT_SECS),
            max_concurrent_connections: DEFAULT_MAX_CONCURRENT_IPC_CONNECTIONS,
        }
    }

    pub fn with_scope_policy(mut self, scope_policy: HostScopePolicy) -> Self {
        self.scope_policy = scope_policy;
        self
    }

    pub fn with_rate_limit(mut self, rate_limit: AuthRateLimitConfig) -> Self {
        self.rate_limit = rate_limit;
        self
    }

    pub fn with_auth_handshake_timeout(mut self, timeout: Duration) -> Self {
        self.auth_handshake_timeout = timeout;
        self
    }

    pub fn with_max_concurrent_connections(mut self, max_connections: usize) -> Self {
        self.max_concurrent_connections = max_connections.max(1);
        self
    }
}

/// Authenticated local IPC server listening on `<data_dir>/ipc/mcp.sock` and
/// publishing session credentials at `<data_dir>/ipc/mcp-session.json`.
pub struct LocalIpcServer {
    data_dir: PathBuf,
    socket_path: PathBuf,
    session_path: PathBuf,
    authenticator: Arc<Mutex<SessionAuthenticator>>,
    shutdown_tx: watch::Sender<bool>,
    is_shutdown: AtomicBool,
    runtime: Mutex<Option<tokio::runtime::Runtime>>,
}

impl LocalIpcServer {
    /// Starts the authenticated local IPC listener on a dedicated Tokio runtime
    /// and atomically writes the owner-only `mcp-session.json` metadata file.
    pub fn start(
        config: LocalIpcConfig,
        store: Arc<dyn LocalIpcStore>,
        approval_policy: Arc<dyn SecondaryApprovalPolicy>,
        approval_gate: Arc<dyn SecondaryApprovalGate>,
    ) -> Result<Self, String> {
        let dir = ipc_dir(&config.data_dir);
        ensure_secure_ipc_dir(&dir).map_err(|e| e.to_string())?;

        let socket_path = socket_file_path(&config.data_dir);
        let session_path = session_file_path(&config.data_dir);
        let host_uid = resolve_host_uid();
        let authenticator = SessionAuthenticator::new(host_uid).map_err(|e| e.to_string())?;
        let (shutdown_tx, shutdown_rx) = watch::channel(false);

        #[cfg(unix)]
        {
            prepare_socket_path(&socket_path)?;
            let runtime = tokio::runtime::Builder::new_multi_thread()
                .worker_threads(2)
                .thread_name("local-ipc")
                .enable_all()
                .build()
                .map_err(|e| format!("Failed to create local IPC runtime: {e}"))?;

            let listener = runtime.block_on(async {
                tokio::net::UnixListener::bind(&socket_path).map_err(|e| {
                    format!(
                        "Failed to bind local IPC UDS at {}: {e}",
                        socket_path.display()
                    )
                })
            })?;

            if let Err(err) = harden_socket_permissions(&socket_path, host_uid) {
                let _ = fs::remove_file(&socket_path);
                return Err(err);
            }

            let session = SessionFile::new(
                std::process::id(),
                socket_path.to_string_lossy().into_owned(),
                authenticator.active_token().clone(),
            )
            .map_err(|e| e.to_string())?;
            if let Err(err) = write_session_file_atomic(&config.data_dir, &session) {
                let _ = fs::remove_file(&socket_path);
                return Err(err.to_string());
            }

            let auth_arc = Arc::new(Mutex::new(authenticator));
            let policy = Arc::new(HostPolicyEngine::new(
                host_uid,
                config.scope_policy,
                approval_policy,
                approval_gate,
            ));
            let rate_limiter = Arc::new(Mutex::new(AuthRateLimiter::new(config.rate_limit)));
            let semaphore = Arc::new(Semaphore::new(config.max_concurrent_connections.max(1)));
            let handshake_timeout = config.auth_handshake_timeout;

            let auth_for_loop = Arc::clone(&auth_arc);
            runtime.spawn(async move {
                run_accept_loop(
                    listener,
                    host_uid,
                    auth_for_loop,
                    rate_limiter,
                    policy,
                    store,
                    semaphore,
                    handshake_timeout,
                    shutdown_rx,
                )
                .await;
            });

            Ok(Self {
                data_dir: config.data_dir,
                socket_path,
                session_path,
                authenticator: auth_arc,
                shutdown_tx,
                is_shutdown: AtomicBool::new(false),
                runtime: Mutex::new(Some(runtime)),
            })
        }

        #[cfg(not(unix))]
        {
            let _ = (&store, &approval_policy, &approval_gate, &shutdown_rx);
            Ok(Self {
                data_dir: config.data_dir,
                socket_path,
                session_path,
                authenticator: Arc::new(Mutex::new(authenticator)),
                shutdown_tx,
                is_shutdown: AtomicBool::new(false),
                runtime: Mutex::new(None),
            })
        }
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn socket_path(&self) -> &Path {
        &self.socket_path
    }

    pub fn session_path(&self) -> &Path {
        &self.session_path
    }

    /// Rotates the active session token and atomically updates `mcp-session.json`.
    pub fn rotate_token(&self) -> Result<(), String> {
        if self.is_shutdown.load(Ordering::Acquire) {
            return Err("Cannot rotate token after local IPC server shutdown".to_string());
        }
        let mut auth = self
            .authenticator
            .lock()
            .map_err(|_| "Local IPC authenticator lock poisoned".to_string())?;
        let token = auth.rotate().map_err(|e| e.to_string())?.clone();
        let session = SessionFile::new(
            std::process::id(),
            self.socket_path.to_string_lossy().into_owned(),
            token,
        )
        .map_err(|e| e.to_string())?;
        write_session_file_atomic(&self.data_dir, &session).map_err(|e| e.to_string())?;
        Ok(())
    }

    /// Signals all connections to stop, removes `mcp-session.json` and `mcp.sock`,
    /// and shuts down the listener runtime. Safe to call multiple times; subsequent
    /// calls (including from `Drop`) are no-ops.
    pub fn shutdown(&self) {
        if self.is_shutdown.swap(true, Ordering::AcqRel) {
            return;
        }
        let _ = self.shutdown_tx.send(true);
        let _ = remove_session_file(&self.data_dir);
        let _ = fs::remove_file(&self.socket_path);

        let runtime = self.runtime.lock().ok().and_then(|mut guard| guard.take());
        if let Some(rt) = runtime {
            if tokio::runtime::Handle::try_current().is_ok() {
                rt.shutdown_background();
            } else {
                rt.shutdown_timeout(Duration::from_secs(2));
            }
        }
    }
}

impl Drop for LocalIpcServer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

fn resolve_host_uid() -> u32 {
    #[cfg(unix)]
    {
        crate::os::current_uid()
    }
    #[cfg(not(unix))]
    {
        0
    }
}

#[cfg(unix)]
fn prepare_socket_path(socket_path: &Path) -> Result<(), String> {
    match fs::symlink_metadata(socket_path) {
        Ok(meta) => {
            if meta.file_type().is_symlink() {
                return Err(SessionError::SymlinkRejected(socket_path.to_path_buf()).to_string());
            }
            fs::remove_file(socket_path).map_err(|e| {
                format!(
                    "Failed to remove stale IPC socket {}: {e}",
                    socket_path.display()
                )
            })?;
        }
        Err(err) if err.kind() == ErrorKind::NotFound => {}
        Err(err) => {
            return Err(format!(
                "Failed to inspect IPC socket path {}: {err}",
                socket_path.display()
            ));
        }
    }
    Ok(())
}

#[cfg(unix)]
fn harden_socket_permissions(socket_path: &Path, expected_uid: u32) -> Result<(), String> {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};

    fs::set_permissions(
        socket_path,
        fs::Permissions::from_mode(MCP_SOCKET_FILE_MODE),
    )
    .map_err(|e| {
        format!(
            "Failed to set {MCP_SOCKET_FILE_MODE:04o} permissions on {}: {e}",
            socket_path.display()
        )
    })?;

    let meta = fs::symlink_metadata(socket_path)
        .map_err(|e| format!("Failed to stat IPC socket {}: {e}", socket_path.display()))?;
    if meta.file_type().is_symlink() {
        return Err(SessionError::SymlinkRejected(socket_path.to_path_buf()).to_string());
    }
    if meta.uid() != expected_uid {
        return Err(format!(
            "IPC socket {} owned by UID {} (expected {expected_uid})",
            socket_path.display(),
            meta.uid()
        ));
    }
    let mode = meta.permissions().mode() & 0o777;
    if (mode & 0o077) != 0 {
        return Err(format!(
            "Insecure permissions {mode:04o} on IPC socket {}",
            socket_path.display()
        ));
    }
    Ok(())
}

#[cfg(unix)]
#[allow(clippy::too_many_arguments)]
async fn run_accept_loop(
    listener: tokio::net::UnixListener,
    host_uid: u32,
    authenticator: Arc<Mutex<SessionAuthenticator>>,
    rate_limiter: Arc<Mutex<AuthRateLimiter>>,
    policy: Arc<HostPolicyEngine>,
    store: Arc<dyn LocalIpcStore>,
    semaphore: Arc<Semaphore>,
    handshake_timeout: Duration,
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
                        let Ok(permit) = Arc::clone(&semaphore).try_acquire_owned() else {
                            crate::logging::warn(
                                "local_ipc.server",
                                "Rejecting local IPC connection due to concurrency limit",
                                serde_json::json!({}),
                            );
                            drop(stream);
                            continue;
                        };
                        let authenticator = Arc::clone(&authenticator);
                        let rate_limiter = Arc::clone(&rate_limiter);
                        let policy = Arc::clone(&policy);
                        let store = Arc::clone(&store);
                        let shutdown_rx = shutdown_rx.clone();
                        tokio::spawn(async move {
                            let _permit = permit;
                            handle_connection(
                                stream,
                                host_uid,
                                authenticator,
                                rate_limiter,
                                policy,
                                store,
                                handshake_timeout,
                                shutdown_rx,
                            )
                            .await;
                        });
                    }
                    Err(err) => {
                        crate::logging::warn(
                            "local_ipc.server",
                            "Local IPC socket accept error",
                            serde_json::json!({ "origin_error": err.to_string() }),
                        );
                        tokio::time::sleep(Duration::from_millis(50)).await;
                    }
                }
            }
        }
    }
}

#[cfg(unix)]
#[allow(clippy::too_many_arguments)]
async fn handle_connection(
    stream: tokio::net::UnixStream,
    host_uid: u32,
    authenticator: Arc<Mutex<SessionAuthenticator>>,
    rate_limiter: Arc<Mutex<AuthRateLimiter>>,
    policy: Arc<HostPolicyEngine>,
    store: Arc<dyn LocalIpcStore>,
    handshake_timeout: Duration,
    mut shutdown_rx: watch::Receiver<bool>,
) {
    let cred = match stream.peer_cred() {
        Ok(cred) => cred,
        Err(err) => {
            crate::logging::warn(
                "local_ipc.server",
                "Rejecting local IPC connection without peer credentials",
                serde_json::json!({ "origin_error": err.to_string() }),
            );
            return;
        }
    };

    let peer = PeerIdentity {
        uid: cred.uid(),
        pid: cred.pid().and_then(|p| u32::try_from(p).ok()),
    };
    if peer.uid != host_uid {
        crate::logging::warn(
            "local_ipc.server",
            "Rejecting local IPC connection from mismatched UID",
            serde_json::json!({
                "peer_uid": peer.uid,
                "expected_uid": host_uid,
            }),
        );
        return;
    }

    let (read_half, mut write_half) = stream.into_split();
    let mut reader = BufReader::new(read_half);
    let mut session = ConnectionAuthSession::new(peer);

    loop {
        if *shutdown_rx.borrow() {
            break;
        }

        let max_frame_bytes = session.max_frame_bytes();
        let read_outcome = if session.is_authenticated() {
            tokio::select! {
                changed = shutdown_rx.changed() => {
                    if changed.is_err() || *shutdown_rx.borrow() {
                        break;
                    }
                    continue;
                }
                res = read_bounded_frame(&mut reader, max_frame_bytes) => res,
            }
        } else {
            tokio::select! {
                changed = shutdown_rx.changed() => {
                    if changed.is_err() || *shutdown_rx.borrow() {
                        break;
                    }
                    continue;
                }
                res = tokio::time::timeout(handshake_timeout, read_bounded_frame(&mut reader, max_frame_bytes)) => {
                    match res {
                        Ok(inner) => inner,
                        Err(_) => break,
                    }
                }
            }
        };

        let raw_frame = match read_outcome {
            Ok(frame) => frame,
            Err(FrameLimitError::TooLarge {
                actual_bytes,
                max_bytes,
            }) => {
                let err_resp = IpcResponse::err(
                    None,
                    IpcErrorCode::FrameTooLarge,
                    format!("Frame size ({actual_bytes} bytes) exceeds limit ({max_bytes} bytes)"),
                );
                let _ = write_ipc_response(&mut write_half, &err_resp).await;
                break;
            }
            Err(_) => break,
        };

        let step = process_frame_locked(&mut session, &raw_frame, &authenticator, &rate_limiter);

        match step {
            Ok(AuthStepOutcome::Authenticated { response }) => {
                if write_ipc_response(&mut write_half, &response)
                    .await
                    .is_err()
                {
                    break;
                }
            }
            Ok(AuthStepOutcome::Command { peer, request }) => {
                let store_clone = Arc::clone(&store);
                let policy_clone = Arc::clone(&policy);
                let response = tokio::task::spawn_blocking(move || {
                    dispatch_authenticated_request(&*store_clone, &policy_clone, &peer, request)
                })
                .await
                .unwrap_or_else(|err| {
                    IpcResponse::err(
                        None,
                        IpcErrorCode::InternalError,
                        format!("Local IPC dispatch failed: {err}"),
                    )
                });
                if write_ipc_response(&mut write_half, &response)
                    .await
                    .is_err()
                {
                    break;
                }
            }
            Err(err_resp) => {
                let _ = write_ipc_response(&mut write_half, &err_resp).await;
                if session.is_terminated() {
                    break;
                }
            }
        }
    }
}

#[cfg(unix)]
fn process_frame_locked(
    session: &mut ConnectionAuthSession,
    raw_frame: &[u8],
    authenticator: &Mutex<SessionAuthenticator>,
    rate_limiter: &Mutex<AuthRateLimiter>,
) -> Result<AuthStepOutcome, Box<IpcResponse>> {
    let auth_guard = authenticator.lock().map_err(|_| {
        Box::new(IpcResponse::err(
            None,
            IpcErrorCode::InternalError,
            "Local IPC authenticator unavailable",
        ))
    })?;
    let mut limiter_guard = rate_limiter.lock().map_err(|_| {
        Box::new(IpcResponse::err(
            None,
            IpcErrorCode::InternalError,
            "Local IPC rate limiter unavailable",
        ))
    })?;
    session.process_frame(raw_frame, &auth_guard, &mut limiter_guard, Instant::now())
}

#[cfg(unix)]
async fn write_ipc_response<W: AsyncWrite + Unpin>(
    writer: &mut W,
    response: &IpcResponse,
) -> Result<(), std::io::Error> {
    let encoded = match encode_framed_message(response, MAX_IPC_FRAME_BYTES) {
        Ok(bytes) => bytes,
        Err(err) => {
            let fallback = IpcResponse::err(
                response.request_id.clone(),
                IpcErrorCode::InternalError,
                format!("IPC response encoding failed: {err}"),
            );
            encode_framed_message(&fallback, MAX_IPC_FRAME_BYTES)
                .map_err(|e| std::io::Error::other(e.to_string()))?
        }
    };
    writer.write_all(&encoded).await?;
    writer.flush().await
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::db::{DbState, init_schema};
    use crate::domains::agents::PERMISSION_MODE_PLAN;
    use crate::domains::projects::add_project;
    use crate::domains::workflows::{
        AiAgentConfig, STEP_TYPE_AI_AGENT, WorkflowGraphInput, WorkflowNodeInput,
    };
    use crate::local_ipc::credentials::{OPAQUE_AUTH_ERROR_MESSAGE, SessionToken};
    use crate::local_ipc::dispatch::SqliteLocalIpcStore;
    use crate::local_ipc::limits::MAX_AUTH_FRAME_BYTES;
    use crate::local_ipc::policy::{DefaultHostApprovalPolicy, DenyAllApprovalGate};
    use crate::local_ipc::protocol::{
        AuthenticateRequest, CreateWorkflowRequest, GetProjectRequest, IpcRequest,
        IpcRequestPayload, IpcResponseData, IpcResult, ListProjectsRequest, ListWorkflowsRequest,
        UpdateWorkflowRequest,
    };
    use crate::local_ipc::session::{IPC_DIR_MODE, read_session_file_checked};
    use rusqlite::Connection;
    use std::io::{BufRead, BufReader as StdBufReader, Write};
    use std::os::unix::fs::{PermissionsExt, symlink};
    use std::os::unix::net::UnixStream;
    use tempfile::TempDir;

    fn setup_test_env() -> (TempDir, PathBuf, i64, Arc<dyn LocalIpcStore>) {
        let dir = TempDir::new().unwrap();
        let data_dir = dir.path().join("data");
        let repo_dir = dir.path().join("repo");
        fs::create_dir_all(&data_dir).unwrap();
        fs::create_dir_all(&repo_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let store: Arc<dyn LocalIpcStore> =
            Arc::new(SqliteLocalIpcStore::new(Arc::new(DbState::new(conn))));
        (dir, data_dir, project.id, store)
    }

    fn send_and_recv(stream: &mut UnixStream, req: &IpcRequest) -> IpcResponse {
        let frame = encode_framed_message(req, MAX_IPC_FRAME_BYTES).unwrap();
        stream.write_all(&frame).unwrap();
        stream.flush().unwrap();

        let mut reader = StdBufReader::new(stream.try_clone().unwrap());
        let mut line = String::new();
        let bytes = reader.read_line(&mut line).unwrap();
        assert!(bytes > 0, "expected IPC response frame");
        serde_json::from_str(line.trim()).unwrap()
    }

    fn plan_graph() -> WorkflowGraphInput {
        WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput {
            node_key: "plan".to_string(),
            node_type: STEP_TYPE_AI_AGENT.to_string(),
            label: Some("Plan".to_string()),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: Some("sonnet".to_string()),
                effort: None,
                permission_mode: PERMISSION_MODE_PLAN.to_string(),
                sandbox: true,
                interactive: false,
                prompt: "Inspect repo".to_string(),
            }),
            ..WorkflowNodeInput::default()
        }])
    }

    fn script_graph(command: &str) -> WorkflowGraphInput {
        WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput::script(
            "run",
            Some("Script"),
            command,
        )])
    }

    #[test]
    fn listener_creates_secure_session_authenticates_dispatches_and_cleans_up() {
        let (_dir, data_dir, project_id, store) = setup_test_env();
        let server = LocalIpcServer::start(
            LocalIpcConfig::new(data_dir.clone()),
            store,
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        )
        .unwrap();

        let dir_mode = fs::metadata(ipc_dir(&data_dir))
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        let sock_mode = fs::metadata(server.socket_path())
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(dir_mode, IPC_DIR_MODE);
        assert_eq!(sock_mode, MCP_SOCKET_FILE_MODE);

        let session = read_session_file_checked(&data_dir, crate::os::current_uid()).unwrap();
        assert_eq!(session.pid, std::process::id());
        assert_eq!(
            fs::canonicalize(&session.endpoint).unwrap(),
            fs::canonicalize(server.socket_path()).unwrap()
        );

        let mut stream = UnixStream::connect(&session.endpoint).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();

        let auth_resp = send_and_recv(
            &mut stream,
            &IpcRequest::new(
                Some("auth-1".to_string()),
                IpcRequestPayload::Authenticate(AuthenticateRequest {
                    token: session.token,
                    client_pid: Some(std::process::id()),
                    client_name: Some("integration-test".to_string()),
                }),
            ),
        );
        assert!(matches!(
            auth_resp.result,
            IpcResult::Ok { ref data } if matches!(**data, IpcResponseData::Authenticate(_))
        ));

        // ListProjects
        let list_resp = send_and_recv(
            &mut stream,
            &IpcRequest::new(
                Some("p-1".to_string()),
                IpcRequestPayload::ListProjects(ListProjectsRequest {}),
            ),
        );
        match list_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::ListProjects(res) => {
                    assert_eq!(res.projects.len(), 1);
                    assert_eq!(res.projects[0].id, project_id);
                }
                other => panic!("unexpected response: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        }

        // GetProject
        let get_resp = send_and_recv(
            &mut stream,
            &IpcRequest::new(
                Some("p-2".to_string()),
                IpcRequestPayload::GetProject(GetProjectRequest { project_id }),
            ),
        );
        assert!(matches!(
            get_resp.result,
            IpcResult::Ok { ref data } if matches!(**data, IpcResponseData::GetProject(_))
        ));

        // CreateWorkflow (non-privileged standard write)
        let create_resp = send_and_recv(
            &mut stream,
            &IpcRequest::new(
                Some("w-1".to_string()),
                IpcRequestPayload::CreateWorkflow({
                    let g = plan_graph();
                    CreateWorkflowRequest {
                        project_id,
                        name: "Safe Plan".to_string(),
                        is_default: false,
                        branch_template: "feat/{key}".to_string(),
                        base_branch: Some("main".to_string()),
                        nodes: g.nodes,
                        edges: g.edges,
                        loop_groups: g.loop_groups,
                    }
                }),
            ),
        );
        let wf_id = match create_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::CreateWorkflow(res) => res.workflow.id,
                other => panic!("unexpected response: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        };

        // ListWorkflows
        let list_wf_resp = send_and_recv(
            &mut stream,
            &IpcRequest::new(
                Some("w-2".to_string()),
                IpcRequestPayload::ListWorkflows(ListWorkflowsRequest { project_id }),
            ),
        );
        match list_wf_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::ListWorkflows(res) => {
                    assert_eq!(res.workflows.len(), 1);
                    assert_eq!(res.workflows[0].id, wf_id);
                }
                other => panic!("unexpected response: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        }

        // UpdateWorkflow fails closed under DenyAllApprovalGate
        let update_resp = send_and_recv(
            &mut stream,
            &IpcRequest::new(
                Some("w-3".to_string()),
                IpcRequestPayload::UpdateWorkflow({
                    let g = script_graph("echo blocked");
                    UpdateWorkflowRequest {
                        workflow_id: wf_id,
                        name: "Blocked".to_string(),
                        is_default: false,
                        branch_template: "feat/{key}".to_string(),
                        base_branch: None,
                        nodes: g.nodes,
                        edges: g.edges,
                        loop_groups: g.loop_groups,
                    }
                }),
            ),
        );
        assert!(matches!(
            update_resp.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::ApprovalRequired,
                    ..
                }
            }
        ));

        drop(stream);

        let session_path = server.session_path().to_path_buf();
        let socket_path = server.socket_path().to_path_buf();
        server.shutdown();
        assert!(!session_path.exists());
        assert!(!socket_path.exists());
    }

    #[test]
    fn fails_closed_on_unauthenticated_commands_bad_tokens_rate_limits_and_oversized_frames() {
        let (_dir, data_dir, _project_id, store) = setup_test_env();
        let config = LocalIpcConfig::new(data_dir.clone()).with_rate_limit(AuthRateLimitConfig {
            max_attempts: 2,
            window: Duration::from_secs(60),
            lockout_duration: Duration::from_secs(60),
            max_tracked_keys: 16,
        });
        let server = LocalIpcServer::start(
            config,
            store,
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        )
        .unwrap();

        let session = read_session_file_checked(&data_dir, crate::os::current_uid()).unwrap();

        // 1. Command before authenticate fails closed with opaque Unauthorized and closes connection.
        let mut s1 = UnixStream::connect(&session.endpoint).unwrap();
        s1.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let resp1 = send_and_recv(
            &mut s1,
            &IpcRequest::new(
                Some("unauth".to_string()),
                IpcRequestPayload::ListProjects(ListProjectsRequest {}),
            ),
        );
        match resp1.result {
            IpcResult::Error { error } => {
                assert_eq!(error.code, IpcErrorCode::Unauthorized);
                assert_eq!(error.message, OPAQUE_AUTH_ERROR_MESSAGE);
            }
            IpcResult::Ok { .. } => panic!("expected unauthorized"),
        }

        // 2. Oversized unauthenticated frame returns FrameTooLarge and closes connection.
        let mut s_big = UnixStream::connect(&session.endpoint).unwrap();
        s_big
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let mut oversized = vec![b'a'; MAX_AUTH_FRAME_BYTES + 16];
        oversized.push(b'\n');
        s_big.write_all(&oversized).unwrap();
        s_big.flush().unwrap();
        let mut reader = StdBufReader::new(s_big);
        let mut line = String::new();
        reader.read_line(&mut line).unwrap();
        let big_resp: IpcResponse = serde_json::from_str(line.trim()).unwrap();
        assert!(matches!(
            big_resp.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::FrameTooLarge,
                    ..
                }
            }
        ));

        // 3. Second wrong auth attempt triggers rate-limit lockout on subsequent attempt.
        let mut s2 = UnixStream::connect(&session.endpoint).unwrap();
        s2.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let wrong_auth = IpcRequest::new(
            Some("bad-token".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: SessionToken::generate().unwrap(),
                client_pid: None,
                client_name: None,
            }),
        );
        let resp2 = send_and_recv(&mut s2, &wrong_auth);
        assert!(matches!(
            resp2.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::Unauthorized,
                    ..
                }
            }
        ));

        // 3rd connection (even with valid token!) gets RateLimited.
        let mut s3 = UnixStream::connect(&session.endpoint).unwrap();
        s3.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let valid_auth = IpcRequest::new(
            Some("valid-but-locked".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: session.token,
                client_pid: None,
                client_name: None,
            }),
        );
        let resp3 = send_and_recv(&mut s3, &valid_auth);
        assert!(matches!(
            resp3.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::RateLimited,
                    ..
                }
            }
        ));

        server.shutdown();
    }

    #[test]
    fn rotate_token_invalidates_previous_token_and_rejects_symlink_socket() {
        let (_dir, data_dir, _project_id, store) = setup_test_env();
        let server = LocalIpcServer::start(
            LocalIpcConfig::new(data_dir.clone()),
            Arc::clone(&store),
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        )
        .unwrap();

        let initial_session =
            read_session_file_checked(&data_dir, crate::os::current_uid()).unwrap();
        server.rotate_token().unwrap();
        let rotated_session =
            read_session_file_checked(&data_dir, crate::os::current_uid()).unwrap();
        assert_ne!(initial_session.token, rotated_session.token);

        // Old token fails.
        let mut s_old = UnixStream::connect(&rotated_session.endpoint).unwrap();
        s_old
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let old_resp = send_and_recv(
            &mut s_old,
            &IpcRequest::new(
                Some("old".to_string()),
                IpcRequestPayload::Authenticate(AuthenticateRequest {
                    token: initial_session.token,
                    client_pid: None,
                    client_name: None,
                }),
            ),
        );
        assert!(matches!(
            old_resp.result,
            IpcResult::Error {
                error: super::super::protocol::IpcError {
                    code: IpcErrorCode::Unauthorized,
                    ..
                }
            }
        ));

        // New token succeeds.
        let mut s_new = UnixStream::connect(&rotated_session.endpoint).unwrap();
        s_new
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();
        let new_resp = send_and_recv(
            &mut s_new,
            &IpcRequest::new(
                Some("new".to_string()),
                IpcRequestPayload::Authenticate(AuthenticateRequest {
                    token: rotated_session.token,
                    client_pid: None,
                    client_name: None,
                }),
            ),
        );
        assert!(matches!(
            new_resp.result,
            IpcResult::Ok { ref data } if matches!(**data, IpcResponseData::Authenticate(_))
        ));

        server.shutdown();

        // Starting when socket path is a symlink must fail closed.
        let decoy = data_dir.join("decoy.sock");
        fs::write(&decoy, "x").unwrap();
        symlink(&decoy, socket_file_path(&data_dir)).unwrap();
        let err = LocalIpcServer::start(
            LocalIpcConfig::new(data_dir),
            store,
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        )
        .err()
        .expect("symlinked socket path must be rejected");
        assert!(err.contains("symlink"));
    }

    #[test]
    fn closes_idle_unauthenticated_connection_after_handshake_timeout() {
        let (_dir, data_dir, _project_id, store) = setup_test_env();
        let config = LocalIpcConfig::new(data_dir.clone())
            .with_auth_handshake_timeout(Duration::from_millis(80));
        let server = LocalIpcServer::start(
            config,
            store,
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        )
        .unwrap();

        let session = read_session_file_checked(&data_dir, crate::os::current_uid()).unwrap();
        let mut stream = UnixStream::connect(&session.endpoint).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();

        // Read without sending an authenticate frame; server must close the socket after timeout.
        let mut reader = StdBufReader::new(&mut stream);
        let mut line = String::new();
        let bytes = reader.read_line(&mut line).unwrap();
        assert_eq!(
            bytes, 0,
            "expected server to close idle unauthenticated connection"
        );

        server.shutdown();
    }

    #[test]
    fn shutdown_is_idempotent_and_drop_does_not_remove_replacement_server_files() {
        let (_dir, data_dir, _project_id, store) = setup_test_env();
        let first = LocalIpcServer::start(
            LocalIpcConfig::new(data_dir.clone()),
            Arc::clone(&store),
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        )
        .unwrap();

        first.shutdown();
        assert!(
            first.rotate_token().is_err(),
            "rotate_token must fail after shutdown"
        );
        assert!(!first.session_path().exists());
        assert!(!first.socket_path().exists());

        // Start a replacement server on the same data_dir before dropping `first`.
        let second = LocalIpcServer::start(
            LocalIpcConfig::new(data_dir),
            store,
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        )
        .unwrap();
        let second_session = second.session_path().to_path_buf();
        let second_socket = second.socket_path().to_path_buf();

        drop(first);
        assert!(
            second_session.exists(),
            "dropping already-shut-down server must not delete replacement session file"
        );
        assert!(
            second_socket.exists(),
            "dropping already-shut-down server must not delete replacement socket file"
        );

        second.shutdown();
    }
}
