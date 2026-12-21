use crate::config::{DataDirPath, MCP_CLIENT_NAME};
use klingkrunk_core::local_ipc::{
    AuthenticateRequest, IPC_PROTOCOL_VERSION, IpcError, IpcRequest, IpcRequestPayload,
    IpcResponse, IpcResponseData, IpcResult, MAX_IPC_FRAME_BYTES, SessionError,
    decode_framed_message, encode_framed_message, read_bounded_frame, read_session_file_checked,
    session_file_path,
};
use std::fmt;
use std::future::Future;
use std::io::ErrorKind;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::sync::Mutex;

#[cfg(unix)]
use tokio::io::{AsyncWriteExt, BufReader};
#[cfg(unix)]
use tokio::net::UnixStream;
#[cfg(unix)]
use tokio::net::unix::{OwnedReadHalf, OwnedWriteHalf};

/// Default timeout for a single local IPC handshake or request round-trip.
pub const DEFAULT_IPC_REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

/// Errors returned by [`IpcClient`] when communicating with the KlingKrunk host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum IpcClientError {
    HostUnavailable(String),
    SessionInvalid(String),
    HostError(IpcError),
    Transport(String),
}

impl fmt::Display for IpcClientError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::HostUnavailable(msg) | Self::SessionInvalid(msg) | Self::Transport(msg) => {
                f.write_str(msg)
            }
            Self::HostError(err) => write!(f, "{:?}: {}", err.code, err.message),
        }
    }
}

impl std::error::Error for IpcClientError {}

/// Async boundary for sending authenticated requests to the KlingKrunk host.
pub trait IpcClient: Send + Sync {
    fn call<'a>(
        &'a self,
        payload: IpcRequestPayload,
    ) -> Pin<Box<dyn Future<Output = Result<IpcResponseData, IpcClientError>> + Send + 'a>>;
}

#[cfg(unix)]
struct AuthenticatedStream {
    reader: BufReader<OwnedReadHalf>,
    writer: OwnedWriteHalf,
}

#[cfg(not(unix))]
struct AuthenticatedStream;

/// Authenticated local IPC client connecting to `<data_dir>/ipc/mcp.sock`
/// using credentials discovered from `<data_dir>/ipc/mcp-session.json`.
pub struct LocalIpcClient {
    data_dir: DataDirPath,
    timeout: Duration,
    connection: Mutex<Option<AuthenticatedStream>>,
    next_request_id: AtomicU64,
}

impl LocalIpcClient {
    pub fn new(data_dir: DataDirPath) -> Self {
        Self {
            data_dir,
            timeout: DEFAULT_IPC_REQUEST_TIMEOUT,
            connection: Mutex::new(None),
            next_request_id: AtomicU64::new(1),
        }
    }

    pub fn with_timeout(mut self, timeout: Duration) -> Self {
        self.timeout = timeout.max(Duration::from_millis(10));
        self
    }

    pub fn data_dir(&self) -> &DataDirPath {
        &self.data_dir
    }

    fn allocate_request_id(&self) -> String {
        let seq = self.next_request_id.fetch_add(1, Ordering::Relaxed);
        format!("mcp-{seq}")
    }

    async fn call_inner(
        &self,
        payload: IpcRequestPayload,
    ) -> Result<IpcResponseData, IpcClientError> {
        let mut guard = self.connection.lock().await;
        let had_cached_conn = guard.is_some();

        if guard.is_none() {
            *guard = Some(self.connect_and_authenticate().await?);
        }

        let stream = guard.as_mut().expect("connection initialized above");
        let req_id = self.allocate_request_id();
        match send_ipc_request(stream, &req_id, payload.clone(), self.timeout).await {
            Ok(data) => Ok(data),
            Err(err) if had_cached_conn && matches!(err, IpcClientError::Transport(_)) => {
                // Host may have restarted and rotated its socket/token; reconnect once.
                *guard = None;
                let mut fresh = self.connect_and_authenticate().await?;
                let retry_id = self.allocate_request_id();
                let res = send_ipc_request(&mut fresh, &retry_id, payload, self.timeout).await;
                if res.is_ok() {
                    *guard = Some(fresh);
                }
                res
            }
            Err(err) => {
                if matches!(err, IpcClientError::Transport(_)) {
                    *guard = None;
                }
                Err(err)
            }
        }
    }

    #[cfg(unix)]
    async fn connect_and_authenticate(&self) -> Result<AuthenticatedStream, IpcClientError> {
        let session_path = session_file_path(self.data_dir.as_path());
        if let Err(err) = std::fs::symlink_metadata(&session_path)
            && err.kind() == ErrorKind::NotFound
        {
            return Err(IpcClientError::HostUnavailable(format!(
                "KlingKrunk local IPC session not found at {}; ensure the KlingKrunk desktop app is running",
                session_path.display()
            )));
        }

        let uid = klingkrunk_core::os::current_uid();
        let session =
            read_session_file_checked(self.data_dir.as_path(), uid).map_err(map_session_error)?;

        let stream = tokio::time::timeout(self.timeout, UnixStream::connect(&session.endpoint))
            .await
            .map_err(|_| {
                IpcClientError::HostUnavailable(format!(
                    "Timed out connecting to KlingKrunk IPC socket {}",
                    session.endpoint
                ))
            })?
            .map_err(|err| {
                IpcClientError::HostUnavailable(format!(
                    "Failed to connect to KlingKrunk IPC socket {}: {err}",
                    session.endpoint
                ))
            })?;

        let (read_half, write_half) = stream.into_split();
        let mut auth_stream = AuthenticatedStream {
            reader: BufReader::new(read_half),
            writer: write_half,
        };

        let auth_id = self.allocate_request_id();
        let auth_payload = IpcRequestPayload::Authenticate(AuthenticateRequest {
            token: session.token,
            client_pid: Some(std::process::id()),
            client_name: Some(MCP_CLIENT_NAME.to_string()),
        });

        let data = send_ipc_request(&mut auth_stream, &auth_id, auth_payload, self.timeout).await?;
        match data {
            IpcResponseData::Authenticate(auth_resp) => {
                if auth_resp.protocol_version != IPC_PROTOCOL_VERSION {
                    return Err(IpcClientError::Transport(format!(
                        "Host IPC protocol version {} does not match expected {IPC_PROTOCOL_VERSION}",
                        auth_resp.protocol_version
                    )));
                }
                Ok(auth_stream)
            }
            other => Err(IpcClientError::Transport(format!(
                "Unexpected response to authenticate handshake: {other:?}"
            ))),
        }
    }

    #[cfg(not(unix))]
    async fn connect_and_authenticate(&self) -> Result<AuthenticatedStream, IpcClientError> {
        Err(IpcClientError::HostUnavailable(
            "KlingKrunk local IPC Unix domain sockets are only supported on Unix hosts".to_string(),
        ))
    }
}

impl IpcClient for LocalIpcClient {
    fn call<'a>(
        &'a self,
        payload: IpcRequestPayload,
    ) -> Pin<Box<dyn Future<Output = Result<IpcResponseData, IpcClientError>> + Send + 'a>> {
        Box::pin(self.call_inner(payload))
    }
}

#[cfg(unix)]
async fn send_ipc_request(
    stream: &mut AuthenticatedStream,
    request_id: &str,
    payload: IpcRequestPayload,
    timeout: Duration,
) -> Result<IpcResponseData, IpcClientError> {
    let request = IpcRequest::new(Some(request_id.to_string()), payload);
    let encoded = encode_framed_message(&request, MAX_IPC_FRAME_BYTES)
        .map_err(|e| IpcClientError::Transport(format!("Failed to encode IPC request: {e}")))?;

    let raw_response =
        tokio::time::timeout(timeout, async {
            stream.writer.write_all(&encoded).await.map_err(|e| {
                IpcClientError::Transport(format!("Failed writing IPC request: {e}"))
            })?;
            stream.writer.flush().await.map_err(|e| {
                IpcClientError::Transport(format!("Failed flushing IPC request: {e}"))
            })?;

            read_bounded_frame(&mut stream.reader, MAX_IPC_FRAME_BYTES)
                .await
                .map_err(|e| IpcClientError::Transport(format!("Failed reading IPC response: {e}")))
        })
        .await
        .map_err(|_| {
            IpcClientError::Transport(format!(
                "Timed out waiting for KlingKrunk IPC response after {}ms",
                timeout.as_millis()
            ))
        })??;

    let response: IpcResponse = decode_framed_message(&raw_response, MAX_IPC_FRAME_BYTES)
        .map_err(|e| IpcClientError::Transport(format!("Invalid IPC response frame: {e}")))?;

    validate_ipc_response(response, request_id)
}

#[cfg(not(unix))]
async fn send_ipc_request(
    _stream: &mut AuthenticatedStream,
    _request_id: &str,
    _payload: IpcRequestPayload,
    _timeout: Duration,
) -> Result<IpcResponseData, IpcClientError> {
    Err(IpcClientError::HostUnavailable(
        "KlingKrunk local IPC Unix domain sockets are only supported on Unix hosts".to_string(),
    ))
}

fn validate_ipc_response(
    response: IpcResponse,
    expected_request_id: &str,
) -> Result<IpcResponseData, IpcClientError> {
    if response.version != IPC_PROTOCOL_VERSION {
        return Err(IpcClientError::Transport(format!(
            "Unsupported IPC response version {} (expected {IPC_PROTOCOL_VERSION})",
            response.version
        )));
    }
    if response.request_id.as_deref() != Some(expected_request_id) {
        return Err(IpcClientError::Transport(format!(
            "IPC response request_id {:?} did not match expected {:?}",
            response.request_id, expected_request_id
        )));
    }

    match response.result {
        IpcResult::Ok { data } => Ok(*data),
        IpcResult::Error { error } => Err(IpcClientError::HostError(error)),
    }
}

fn map_session_error(err: SessionError) -> IpcClientError {
    match err {
        SessionError::Io(msg) => IpcClientError::HostUnavailable(msg),
        SessionError::InvalidInput(msg)
        | SessionError::PermissionDenied(msg)
        | SessionError::InvalidSession(msg) => IpcClientError::SessionInvalid(msg),
        SessionError::SymlinkRejected(path) => IpcClientError::SessionInvalid(format!(
            "Refusing symlinked IPC path: {}",
            path.display()
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use klingkrunk_core::local_ipc::{IpcErrorCode, ListProjectsResponse};
    use std::ffi::OsStr;
    use tempfile::tempdir;

    #[test]
    fn validate_ipc_response_checks_version_request_id_and_errors() {
        let ok = IpcResponse::ok(
            Some("mcp-1".to_string()),
            IpcResponseData::ListProjects(ListProjectsResponse {
                projects: Vec::new(),
            }),
        );
        let decoded = validate_ipc_response(ok, "mcp-1").unwrap();
        assert!(matches!(decoded, IpcResponseData::ListProjects(_)));

        let mismatched_id = IpcResponse::ok(
            Some("mcp-999".to_string()),
            IpcResponseData::ListProjects(ListProjectsResponse {
                projects: Vec::new(),
            }),
        );
        assert!(matches!(
            validate_ipc_response(mismatched_id, "mcp-1"),
            Err(IpcClientError::Transport(_))
        ));

        let mut bad_version = IpcResponse::ok(
            Some("mcp-1".to_string()),
            IpcResponseData::ListProjects(ListProjectsResponse {
                projects: Vec::new(),
            }),
        );
        bad_version.version = IPC_PROTOCOL_VERSION + 1;
        assert!(matches!(
            validate_ipc_response(bad_version, "mcp-1"),
            Err(IpcClientError::Transport(_))
        ));

        let host_err = IpcResponse::err(
            Some("mcp-1".to_string()),
            IpcErrorCode::ApprovalRequired,
            "Secondary approval denied",
        );
        assert_eq!(
            validate_ipc_response(host_err, "mcp-1").unwrap_err(),
            IpcClientError::HostError(IpcError::new(
                IpcErrorCode::ApprovalRequired,
                "Secondary approval denied"
            ))
        );
    }

    #[tokio::test]
    async fn missing_session_file_reports_host_unavailable() {
        let dir = tempdir().unwrap();
        let data_dir = DataDirPath::parse(OsStr::new(dir.path().to_str().unwrap())).unwrap();
        let client = LocalIpcClient::new(data_dir);
        let err = client
            .call(IpcRequestPayload::ListProjects(Default::default()))
            .await
            .unwrap_err();
        assert!(matches!(err, IpcClientError::HostUnavailable(_)));
    }
}
