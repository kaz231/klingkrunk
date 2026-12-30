mod approval;
mod auth;
mod credentials;
mod dispatch;
mod limits;
mod policy;
mod protocol;
mod server;
mod session;

/// Current local IPC protocol and session metadata schema version.
pub const IPC_PROTOCOL_VERSION: u32 = 1;

pub use approval::{
    DECISION_ALLOW, DECISION_DENY, DEFAULT_SECONDARY_APPROVAL_TIMEOUT_SECS,
    EVENT_LOCAL_IPC_APPROVAL_REQUIRED, EVENT_LOCAL_IPC_APPROVAL_RESOLVED, InteractiveApprovalGate,
    LocalIpcApprovalEventPayload, LocalIpcApprovalHost, LocalIpcApprovalResolvedPayload,
};

pub use auth::{AuthStepOutcome, AuthenticatedPeer, ConnectionAuthSession};
pub use credentials::{
    AuthError, AuthFailureReason, CredentialError, OPAQUE_AUTH_ERROR_MESSAGE, PeerIdentity,
    SESSION_TOKEN_BYTES, SESSION_TOKEN_ENCODED_LEN, SessionAuthenticator, SessionToken,
    constant_time_eq,
};
pub use dispatch::{LocalIpcStore, SqliteLocalIpcStore, dispatch_authenticated_request};
pub use limits::{
    AuthRateLimitConfig, AuthRateLimiter, DEFAULT_AUTH_LOCKOUT_SECS, DEFAULT_AUTH_MAX_ATTEMPTS,
    DEFAULT_AUTH_WINDOW_SECS, DEFAULT_RATE_LIMIT_MAX_BUCKETS, FrameLimitError,
    MAX_AUTH_FRAME_BYTES, MAX_IPC_FRAME_BYTES, decode_framed_message, encode_framed_message,
    read_bounded_frame, validate_frame_size,
};
pub use policy::{
    ActionClassification, ActionRiskClass, ApprovalRequirement, DefaultHostApprovalPolicy,
    DenyAllApprovalGate, HostPolicyContext, HostPolicyEngine, HostScopePolicy, IpcScope,
    SecondaryApprovalDecision, SecondaryApprovalGate, SecondaryApprovalPolicy,
    SecondaryApprovalPrompt, classify_ipc_action, required_scopes, validate_project_path_for_scope,
};
pub use protocol::{
    AuthenticateRequest, AuthenticateResponse, CreateWorkflowRequest, CreateWorkflowResponse,
    GetProjectRequest, GetProjectResponse, GetWorkflowRequest, GetWorkflowResponse, IpcError,
    IpcErrorCode, IpcRequest, IpcRequestPayload, IpcResponse, IpcResponseData, IpcResult,
    ListProjectsRequest, ListProjectsResponse, ListWorkflowsRequest, ListWorkflowsResponse,
    METHOD_AUTHENTICATE, METHOD_CREATE_WORKFLOW, METHOD_GET_PROJECT, METHOD_GET_WORKFLOW,
    METHOD_LIST_PROJECTS, METHOD_LIST_WORKFLOWS, METHOD_UPDATE_WORKFLOW, UpdateWorkflowRequest,
    UpdateWorkflowResponse,
};
pub use server::{
    DEFAULT_AUTH_HANDSHAKE_TIMEOUT_SECS, DEFAULT_MAX_CONCURRENT_IPC_CONNECTIONS, LocalIpcConfig,
    LocalIpcServer,
};
pub use session::{
    IPC_DIR_MODE, IPC_DIR_NAME, MAX_SESSION_FILE_BYTES, MCP_SESSION_FILE_MODE,
    MCP_SESSION_FILE_NAME, MCP_SOCKET_FILE_MODE, MCP_SOCKET_FILE_NAME, SessionError, SessionFile,
    ipc_dir, read_session_file_checked, remove_session_file, session_file_path, socket_file_path,
    write_session_file_atomic,
};
