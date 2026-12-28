#![cfg(unix)]

use klingkrunk_core::db::{DbState, configure_connection, init_schema};
use klingkrunk_core::domains::agents::PERMISSION_MODE_PLAN;
use klingkrunk_core::domains::projects::add_project;
use klingkrunk_core::domains::workflows::{
    AiAgentConfig, STEP_TYPE_AI_AGENT, WorkflowGraphInput, WorkflowNodeInput,
};
use klingkrunk_core::local_ipc::{
    ActionRiskClass, AuthenticateRequest, CreateWorkflowRequest, DECISION_DENY,
    DefaultHostApprovalPolicy, DenyAllApprovalGate, GetProjectRequest, HostScopePolicy,
    IPC_PROTOCOL_VERSION, InteractiveApprovalGate, IpcErrorCode, IpcRequest, IpcRequestPayload,
    IpcResponse, IpcResponseData, IpcResult, ListProjectsRequest, ListWorkflowsRequest,
    LocalIpcApprovalEventPayload, LocalIpcApprovalHost, LocalIpcApprovalResolvedPayload,
    LocalIpcConfig, LocalIpcServer, LocalIpcStore, MAX_IPC_FRAME_BYTES, SecondaryApprovalDecision,
    SecondaryApprovalGate, SecondaryApprovalPrompt, SqliteLocalIpcStore, UpdateWorkflowRequest,
    encode_framed_message, read_session_file_checked,
};
use rusqlite::Connection;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tempfile::tempdir;

struct RecordingApprovalGate {
    prompts: Mutex<Vec<SecondaryApprovalPrompt>>,
    allow: bool,
}

impl RecordingApprovalGate {
    fn allow() -> Self {
        Self {
            prompts: Mutex::new(Vec::new()),
            allow: true,
        }
    }
}

impl SecondaryApprovalGate for RecordingApprovalGate {
    fn request_approval(
        &self,
        prompt: &SecondaryApprovalPrompt,
    ) -> Result<SecondaryApprovalDecision, String> {
        self.prompts.lock().unwrap().push(prompt.clone());
        if self.allow {
            Ok(SecondaryApprovalDecision::Allow)
        } else {
            Ok(SecondaryApprovalDecision::Deny {
                reason: Some("Denied in test".to_string()),
            })
        }
    }
}

fn send_ipc(stream: &mut UnixStream, req: &IpcRequest) -> IpcResponse {
    let encoded = encode_framed_message(req, MAX_IPC_FRAME_BYTES).unwrap();
    stream.write_all(&encoded).unwrap();
    stream.flush().unwrap();

    let mut reader = BufReader::new(stream.try_clone().unwrap());
    let mut line = String::new();
    let n = reader.read_line(&mut line).unwrap();
    assert!(n > 0, "expected IPC response");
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
        "build",
        Some("Build"),
        command,
    )])
}

#[test]
fn local_ipc_server_end_to_end_with_disk_sqlite_and_secondary_approval_gate() {
    let dir = tempdir().unwrap();
    let data_dir = dir.path().join("data");
    let workspace_root = dir.path().join("workspace");
    let project_dir = workspace_root.join("app");
    fs::create_dir_all(&data_dir).unwrap();
    fs::create_dir_all(&project_dir).unwrap();

    let db_path = data_dir.join("klingkrunk.db");
    let conn = Connection::open(&db_path).unwrap();
    configure_connection(&conn).unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, project_dir.to_str().unwrap()).unwrap();

    let store: Arc<dyn LocalIpcStore> =
        Arc::new(SqliteLocalIpcStore::new(Arc::new(DbState::new(conn))));
    let gate = Arc::new(RecordingApprovalGate::allow());
    let config = LocalIpcConfig::new(data_dir.clone())
        .with_scope_policy(HostScopePolicy::default().with_allowed_project_roots([workspace_root]));

    let server = LocalIpcServer::start(
        config,
        store,
        Arc::new(DefaultHostApprovalPolicy::default()),
        gate.clone(),
    )
    .unwrap();

    let session = read_session_file_checked(&data_dir, klingkrunk_core::os::current_uid()).unwrap();
    assert_eq!(session.version, IPC_PROTOCOL_VERSION);

    let mut stream = UnixStream::connect(&session.endpoint).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();

    // Handshake
    let auth = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("h1".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: session.token,
                client_pid: Some(std::process::id()),
                client_name: Some("e2e-ipc-client".to_string()),
            }),
        ),
    );
    assert!(matches!(auth.result, IpcResult::Ok { .. }));

    // Read project
    let proj_resp = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("g1".to_string()),
            IpcRequestPayload::GetProject(GetProjectRequest {
                project_id: project.id,
            }),
        ),
    );
    match proj_resp.result {
        IpcResult::Ok { data } => match *data {
            IpcResponseData::GetProject(res) => {
                assert_eq!(res.project.unwrap().id, project.id);
            }
            other => panic!("unexpected payload: {other:?}"),
        },
        IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
    }

    // Create privileged workflow -> allowed by gate
    let create_resp = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("c1".to_string()),
            IpcRequestPayload::CreateWorkflow({
                let g = script_graph("cargo test");
                CreateWorkflowRequest {
                    project_id: project.id,
                    name: "CI Pipeline".to_string(),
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
    let workflow_id = match create_resp.result {
        IpcResult::Ok { data } => match *data {
            IpcResponseData::CreateWorkflow(res) => res.workflow.id,
            other => panic!("unexpected payload: {other:?}"),
        },
        IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
    };
    assert_eq!(gate.prompts.lock().unwrap().len(), 1);

    // Update workflow -> allowed by gate
    let update_resp = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("u1".to_string()),
            IpcRequestPayload::UpdateWorkflow({
                let g = plan_graph();
                UpdateWorkflowRequest {
                    workflow_id,
                    name: "Plan Pipeline".to_string(),
                    is_default: true,
                    branch_template: "feat/{key}".to_string(),
                    base_branch: Some("main".to_string()),
                    nodes: g.nodes,
                    edges: g.edges,
                    loop_groups: g.loop_groups,
                }
            }),
        ),
    );
    assert_eq!(gate.prompts.lock().unwrap().len(), 2);
    match update_resp.result {
        IpcResult::Ok { data } => match *data {
            IpcResponseData::UpdateWorkflow(res) => {
                assert_eq!(res.workflow.name, "Plan Pipeline");
                assert!(res.workflow.is_default);
            }
            other => panic!("unexpected payload: {other:?}"),
        },
        IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
    }

    // List workflows reflects updated state
    let list_wf = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("lw1".to_string()),
            IpcRequestPayload::ListWorkflows(ListWorkflowsRequest {
                project_id: project.id,
            }),
        ),
    );
    match list_wf.result {
        IpcResult::Ok { data } => match *data {
            IpcResponseData::ListWorkflows(res) => {
                assert_eq!(res.workflows.len(), 1);
                assert_eq!(res.workflows[0].name, "Plan Pipeline");
            }
            other => panic!("unexpected payload: {other:?}"),
        },
        IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
    }

    drop(stream);
    let session_path = server.session_path().to_path_buf();
    let socket_path = server.socket_path().to_path_buf();
    server.shutdown();
    assert!(!session_path.exists());
    assert!(!socket_path.exists());
}

#[test]
fn tauri_default_fail_closed_gate_blocks_privileged_actions_over_uds() {
    let dir = tempdir().unwrap();
    let data_dir = dir.path().join("data");
    let project_dir = dir.path().join("repo");
    fs::create_dir_all(&data_dir).unwrap();
    fs::create_dir_all(&project_dir).unwrap();

    let conn = Connection::open(data_dir.join("klingkrunk.db")).unwrap();
    configure_connection(&conn).unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, project_dir.to_str().unwrap()).unwrap();

    let store: Arc<dyn LocalIpcStore> =
        Arc::new(SqliteLocalIpcStore::new(Arc::new(DbState::new(conn))));
    let server = LocalIpcServer::start(
        LocalIpcConfig::new(data_dir.clone()),
        store,
        Arc::new(DefaultHostApprovalPolicy::default()),
        Arc::new(DenyAllApprovalGate),
    )
    .unwrap();

    let session = read_session_file_checked(&data_dir, klingkrunk_core::os::current_uid()).unwrap();
    let mut stream = UnixStream::connect(&session.endpoint).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();

    let auth = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("h1".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: session.token,
                client_pid: None,
                client_name: None,
            }),
        ),
    );
    assert!(matches!(auth.result, IpcResult::Ok { .. }));

    let projects_resp = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("p1".to_string()),
            IpcRequestPayload::ListProjects(ListProjectsRequest {}),
        ),
    );
    assert!(matches!(projects_resp.result, IpcResult::Ok { .. }));

    let blocked = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("c1".to_string()),
            IpcRequestPayload::CreateWorkflow({
                let g = script_graph("rm -rf /tmp/nope");
                CreateWorkflowRequest {
                    project_id: project.id,
                    name: "Shell CI".to_string(),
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
    match blocked.result {
        IpcResult::Error { error } => {
            assert_eq!(error.code, IpcErrorCode::ApprovalRequired);
        }
        IpcResult::Ok { .. } => panic!("expected fail-closed approval denial"),
    }

    server.shutdown();
}

struct MockApprovalHost {
    has_window: AtomicBool,
    focus_calls: AtomicUsize,
    emit_error: Mutex<Option<String>>,
    required: Mutex<Vec<LocalIpcApprovalEventPayload>>,
    resolved: Mutex<Vec<LocalIpcApprovalResolvedPayload>>,
}

impl MockApprovalHost {
    fn with_window() -> Self {
        Self {
            has_window: AtomicBool::new(true),
            focus_calls: AtomicUsize::new(0),
            emit_error: Mutex::new(None),
            required: Mutex::new(Vec::new()),
            resolved: Mutex::new(Vec::new()),
        }
    }

    fn without_window() -> Self {
        Self {
            has_window: AtomicBool::new(false),
            ..Self::with_window()
        }
    }

    fn failing_emit(message: &str) -> Self {
        Self {
            emit_error: Mutex::new(Some(message.to_string())),
            ..Self::with_window()
        }
    }
}

impl LocalIpcApprovalHost for MockApprovalHost {
    fn focus_main_window(&self) -> bool {
        self.focus_calls.fetch_add(1, Ordering::AcqRel);
        self.has_window.load(Ordering::Acquire)
    }

    fn emit_approval_required(&self, payload: &LocalIpcApprovalEventPayload) -> Result<(), String> {
        if let Some(err) = self.emit_error.lock().unwrap().as_ref() {
            return Err(err.clone());
        }
        self.required.lock().unwrap().push(payload.clone());
        Ok(())
    }

    fn emit_approval_resolved(&self, payload: &LocalIpcApprovalResolvedPayload) {
        self.resolved.lock().unwrap().push(payload.clone());
    }
}

fn setup_interactive_ipc_env(
    host: Arc<MockApprovalHost>,
    timeout: Duration,
) -> (
    tempfile::TempDir,
    LocalIpcServer,
    Arc<InteractiveApprovalGate>,
    UnixStream,
    i64,
    i64,
) {
    let dir = tempdir().unwrap();
    let data_dir = dir.path().join("data");
    let project_dir = dir.path().join("repo");
    fs::create_dir_all(&data_dir).unwrap();
    fs::create_dir_all(&project_dir).unwrap();

    let conn = Connection::open(data_dir.join("klingkrunk.db")).unwrap();
    configure_connection(&conn).unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, project_dir.to_str().unwrap()).unwrap();

    let store: Arc<dyn LocalIpcStore> =
        Arc::new(SqliteLocalIpcStore::new(Arc::new(DbState::new(conn))));
    let gate = Arc::new(InteractiveApprovalGate::with_timeout(host, timeout));
    let server = LocalIpcServer::start(
        LocalIpcConfig::new(data_dir.clone()),
        store,
        Arc::new(DefaultHostApprovalPolicy::default()),
        Arc::clone(&gate) as Arc<dyn SecondaryApprovalGate>,
    )
    .unwrap();

    let session = read_session_file_checked(&data_dir, klingkrunk_core::os::current_uid()).unwrap();
    let mut stream = UnixStream::connect(&session.endpoint).unwrap();
    stream
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();

    let auth = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("auth-1".to_string()),
            IpcRequestPayload::Authenticate(AuthenticateRequest {
                token: session.token,
                client_pid: Some(std::process::id()),
                client_name: Some("antigravity-mcp".to_string()),
            }),
        ),
    );
    assert!(matches!(auth.result, IpcResult::Ok { .. }));

    // Create a baseline non-privileged workflow first.
    let create_resp = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("create-1".to_string()),
            IpcRequestPayload::CreateWorkflow({
                let g = plan_graph();
                CreateWorkflowRequest {
                    project_id: project.id,
                    name: "Initial Workflow".to_string(),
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
    let workflow_id = match create_resp.result {
        IpcResult::Ok { data } => match *data {
            IpcResponseData::CreateWorkflow(res) => res.workflow.id,
            other => panic!("unexpected response: {other:?}"),
        },
        IpcResult::Error { error } => panic!("unexpected create error: {error:?}"),
    };

    (dir, server, gate, stream, project.id, workflow_id)
}

fn wait_for_prompt(host: &MockApprovalHost, idx: usize) -> LocalIpcApprovalEventPayload {
    for _ in 0..200 {
        let guard = host.required.lock().unwrap();
        if let Some(item) = guard.get(idx) {
            return item.clone();
        }
        drop(guard);
        std::thread::sleep(Duration::from_millis(10));
    }
    panic!("timed out waiting for local-ipc approval prompt #{idx}");
}

fn list_workflow_names(stream: &mut UnixStream, project_id: i64) -> Vec<String> {
    let resp = send_ipc(
        stream,
        &IpcRequest::new(
            Some("list-wf".to_string()),
            IpcRequestPayload::ListWorkflows(ListWorkflowsRequest { project_id }),
        ),
    );
    match resp.result {
        IpcResult::Ok { data } => match *data {
            IpcResponseData::ListWorkflows(res) => {
                res.workflows.into_iter().map(|w| w.name).collect()
            }
            other => panic!("unexpected response: {other:?}"),
        },
        IpcResult::Error { error } => panic!("unexpected list_workflows error: {error:?}"),
    }
}

#[test]
fn interactive_gate_allows_and_denies_update_workflow_over_uds() {
    let host = Arc::new(MockApprovalHost::with_window());
    let (_dir, server, gate, mut stream, project_id, workflow_id) =
        setup_interactive_ipc_env(Arc::clone(&host), Duration::from_secs(5));

    // 1. Deny path -> returns ApprovalRequired and leaves workflow unmodified.
    let gate_for_deny = Arc::clone(&gate);
    let host_for_deny = Arc::clone(&host);
    let deny_thread = std::thread::spawn(move || {
        let prompt = wait_for_prompt(&host_for_deny, 0);
        assert_eq!(prompt.method, "update_workflow");
        assert_eq!(prompt.risk_class, ActionRiskClass::Destructive);
        assert_eq!(prompt.target_project_id, Some(project_id));
        assert_eq!(prompt.target_workflow_id, Some(workflow_id));
        assert_eq!(prompt.client_name.as_deref(), Some("antigravity-mcp"));
        gate_for_deny
            .resolve_approval(
                &prompt.request_id,
                SecondaryApprovalDecision::Deny {
                    reason: Some("User denied workflow change".to_string()),
                },
            )
            .unwrap();
    });

    let deny_resp = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("upd-deny".to_string()),
            IpcRequestPayload::UpdateWorkflow({
                let g = script_graph("echo denied");
                UpdateWorkflowRequest {
                    workflow_id,
                    name: "Denied Update".to_string(),
                    is_default: true,
                    branch_template: "fix/{key}".to_string(),
                    base_branch: None,
                    nodes: g.nodes,
                    edges: g.edges,
                    loop_groups: g.loop_groups,
                }
            }),
        ),
    );
    deny_thread.join().unwrap();
    match deny_resp.result {
        IpcResult::Error { error } => {
            assert_eq!(error.code, IpcErrorCode::ApprovalRequired);
            assert!(error.message.contains("User denied workflow change"));
        }
        IpcResult::Ok { .. } => panic!("expected ApprovalRequired when user denies"),
    }
    assert_eq!(
        list_workflow_names(&mut stream, project_id),
        vec!["Initial Workflow".to_string()]
    );

    // 2. Allow path -> executes update_workflow and persists updated workflow.
    let gate_for_allow = Arc::clone(&gate);
    let host_for_allow = Arc::clone(&host);
    let allow_thread = std::thread::spawn(move || {
        let prompt = wait_for_prompt(&host_for_allow, 1);
        gate_for_allow
            .resolve_approval(&prompt.request_id, SecondaryApprovalDecision::Allow)
            .unwrap();
    });

    let allow_resp = send_ipc(
        &mut stream,
        &IpcRequest::new(
            Some("upd-allow".to_string()),
            IpcRequestPayload::UpdateWorkflow({
                let g = script_graph("cargo test");
                UpdateWorkflowRequest {
                    workflow_id,
                    name: "Approved Workflow".to_string(),
                    is_default: true,
                    branch_template: "fix/{key}".to_string(),
                    base_branch: Some("main".to_string()),
                    nodes: g.nodes,
                    edges: g.edges,
                    loop_groups: g.loop_groups,
                }
            }),
        ),
    );
    allow_thread.join().unwrap();
    match allow_resp.result {
        IpcResult::Ok { data } => match *data {
            IpcResponseData::UpdateWorkflow(res) => {
                assert_eq!(res.workflow.name, "Approved Workflow");
                assert!(res.workflow.is_default);
            }
            other => panic!("unexpected response: {other:?}"),
        },
        IpcResult::Error { error } => panic!("unexpected allow error: {error:?}"),
    }
    assert_eq!(
        list_workflow_names(&mut stream, project_id),
        vec!["Approved Workflow".to_string()]
    );

    gate.shutdown();
    server.shutdown();
}

#[test]
fn interactive_gate_fails_closed_on_timeout_missing_window_and_emit_error() {
    // 1. Timeout
    let timeout_host = Arc::new(MockApprovalHost::with_window());
    let (_dir1, server1, gate1, mut stream1, project_id1, wf_id1) =
        setup_interactive_ipc_env(Arc::clone(&timeout_host), Duration::from_millis(60));
    let timeout_resp = send_ipc(
        &mut stream1,
        &IpcRequest::new(
            Some("upd-timeout".to_string()),
            IpcRequestPayload::UpdateWorkflow({
                let g = script_graph("echo timeout");
                UpdateWorkflowRequest {
                    workflow_id: wf_id1,
                    name: "Timed Out".to_string(),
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
    match timeout_resp.result {
        IpcResult::Error { error } => {
            assert_eq!(error.code, IpcErrorCode::ApprovalRequired);
            assert!(error.message.contains("timed out"));
        }
        IpcResult::Ok { .. } => panic!("expected ApprovalRequired on timeout"),
    }
    assert_eq!(timeout_host.resolved.lock().unwrap().len(), 1);
    assert_eq!(
        timeout_host.resolved.lock().unwrap()[0].decision,
        DECISION_DENY
    );
    assert_eq!(
        list_workflow_names(&mut stream1, project_id1),
        vec!["Initial Workflow".to_string()]
    );
    gate1.shutdown();
    server1.shutdown();

    // 2. Missing main window
    let missing_host = Arc::new(MockApprovalHost::without_window());
    let (_dir2, server2, gate2, mut stream2, project_id2, wf_id2) =
        setup_interactive_ipc_env(Arc::clone(&missing_host), Duration::from_secs(5));
    let missing_resp = send_ipc(
        &mut stream2,
        &IpcRequest::new(
            Some("upd-missing-win".to_string()),
            IpcRequestPayload::UpdateWorkflow({
                let g = script_graph("echo missing");
                UpdateWorkflowRequest {
                    workflow_id: wf_id2,
                    name: "No Window".to_string(),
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
    match missing_resp.result {
        IpcResult::Error { error } => {
            assert_eq!(error.code, IpcErrorCode::ApprovalRequired);
            assert!(error.message.contains("No main application window"));
        }
        IpcResult::Ok { .. } => panic!("expected ApprovalRequired when main window is missing"),
    }
    assert_eq!(missing_host.focus_calls.load(Ordering::Acquire), 1);
    assert!(missing_host.required.lock().unwrap().is_empty());
    assert_eq!(
        list_workflow_names(&mut stream2, project_id2),
        vec!["Initial Workflow".to_string()]
    );
    gate2.shutdown();
    server2.shutdown();

    // 3. Emit error
    let emit_err_host = Arc::new(MockApprovalHost::failing_emit("webview emit failed"));
    let (_dir3, server3, gate3, mut stream3, project_id3, wf_id3) =
        setup_interactive_ipc_env(Arc::clone(&emit_err_host), Duration::from_secs(5));
    let emit_err_resp = send_ipc(
        &mut stream3,
        &IpcRequest::new(
            Some("upd-emit-err".to_string()),
            IpcRequestPayload::UpdateWorkflow({
                let g = script_graph("echo emit-err");
                UpdateWorkflowRequest {
                    workflow_id: wf_id3,
                    name: "Emit Failed".to_string(),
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
    match emit_err_resp.result {
        IpcResult::Error { error } => {
            assert_eq!(error.code, IpcErrorCode::ApprovalRequired);
            assert!(error.message.contains("webview emit failed"));
        }
        IpcResult::Ok { .. } => panic!("expected ApprovalRequired on emit error"),
    }
    assert_eq!(
        list_workflow_names(&mut stream3, project_id3),
        vec!["Initial Workflow".to_string()]
    );
    gate3.shutdown();
    server3.shutdown();
}
