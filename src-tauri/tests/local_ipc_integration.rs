#![cfg(unix)]

use klingkrunk_core::db::{DbState, configure_connection, init_schema};
use klingkrunk_core::domains::agents::PERMISSION_MODE_PLAN;
use klingkrunk_core::domains::projects::add_project;
use klingkrunk_core::domains::workflows::{
    AiAgentConfig, STEP_TYPE_AI_AGENT, STEP_TYPE_SCRIPT, WorkflowStepInput,
};
use klingkrunk_core::local_ipc::{
    AuthenticateRequest, CreateWorkflowRequest, DefaultHostApprovalPolicy, DenyAllApprovalGate,
    GetProjectRequest, HostScopePolicy, IPC_PROTOCOL_VERSION, IpcErrorCode, IpcRequest,
    IpcRequestPayload, IpcResponse, IpcResponseData, IpcResult, ListProjectsRequest,
    ListWorkflowsRequest, LocalIpcConfig, LocalIpcServer, LocalIpcStore, MAX_IPC_FRAME_BYTES,
    SecondaryApprovalDecision, SecondaryApprovalGate, SecondaryApprovalPrompt, SqliteLocalIpcStore,
    UpdateWorkflowRequest, encode_framed_message, read_session_file_checked,
};
use rusqlite::Connection;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::net::UnixStream;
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

fn plan_step() -> WorkflowStepInput {
    WorkflowStepInput {
        step_type: STEP_TYPE_AI_AGENT.to_string(),
        label: Some("Plan".to_string()),
        command: String::new(),
        config: Some(AiAgentConfig {
            agent: "claude".to_string(),
            model: Some("sonnet".to_string()),
            effort: None,
            permission_mode: PERMISSION_MODE_PLAN.to_string(),
            sandbox: true,
            interactive: false,
            prompt: "Inspect repo".to_string(),
        }),
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        slack_notification: None,
        issue_update: None,
        retry_limit: None,
        failure_sub_workflow: Vec::new(),
    }
}

fn script_step(command: &str) -> WorkflowStepInput {
    WorkflowStepInput {
        step_type: STEP_TYPE_SCRIPT.to_string(),
        label: Some("Build".to_string()),
        command: command.to_string(),
        config: None,
        github_config: None,
        commit_push_config: None,
        create_pr_config: None,
        update_pr_description_config: None,
        js_script_config: None,
        js_install_config: None,
        makefile_config: None,
        slack_notification: None,
        issue_update: None,
        retry_limit: None,
        failure_sub_workflow: Vec::new(),
    }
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
            IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                project_id: project.id,
                name: "CI Pipeline".to_string(),
                is_default: false,
                branch_template: "feat/{key}".to_string(),
                base_branch: Some("main".to_string()),
                steps: vec![script_step("cargo test")],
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
            IpcRequestPayload::UpdateWorkflow(UpdateWorkflowRequest {
                workflow_id,
                name: "Plan Pipeline".to_string(),
                is_default: true,
                branch_template: "feat/{key}".to_string(),
                base_branch: Some("main".to_string()),
                steps: vec![plan_step()],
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
            IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                project_id: project.id,
                name: "Shell CI".to_string(),
                is_default: false,
                branch_template: "feat/{key}".to_string(),
                base_branch: None,
                steps: vec![script_step("rm -rf /tmp/nope")],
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
