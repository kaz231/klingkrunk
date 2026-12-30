use super::auth::AuthenticatedPeer;
use super::policy::HostPolicyEngine;
use super::protocol::{
    CreateWorkflowRequest, CreateWorkflowResponse, GetProjectRequest, GetProjectResponse,
    GetWorkflowRequest, GetWorkflowResponse, IpcError, IpcErrorCode, IpcRequest, IpcRequestPayload,
    IpcResponse, IpcResponseData, ListWorkflowsRequest, ListWorkflowsResponse,
    UpdateWorkflowRequest, UpdateWorkflowResponse,
};
use crate::db::DbState;
use crate::domains::projects::{self, Project};
use crate::domains::workflows::{self, WorkflowMutationError};
use rusqlite::Connection;
use std::sync::Arc;

/// Persistence boundary for executing authorized local IPC queries and mutations.
pub trait LocalIpcStore: Send + Sync {
    /// Runs `f` with a short-lived SQLite connection lock.
    ///
    /// Implementations must never hold the database lock across filesystem or approval I/O.
    fn with_connection(
        &self,
        f: &mut dyn FnMut(&Connection) -> Result<(), String>,
    ) -> Result<(), String>;
}

/// Core SQLite-backed [`LocalIpcStore`] using [`DbState`] timed mutex diagnostics.
pub struct SqliteLocalIpcStore {
    db: Arc<DbState>,
}

impl SqliteLocalIpcStore {
    pub fn new(db: Arc<DbState>) -> Self {
        Self { db }
    }
}

impl LocalIpcStore for SqliteLocalIpcStore {
    fn with_connection(
        &self,
        f: &mut dyn FnMut(&Connection) -> Result<(), String>,
    ) -> Result<(), String> {
        let conn = self.db.lock("SqliteLocalIpcStore::with_connection")?;
        f(&conn)
    }
}

/// Authorizes and dispatches an authenticated IPC request against host policy and storage.
pub fn dispatch_authenticated_request(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    peer: &AuthenticatedPeer,
    request: IpcRequest,
) -> IpcResponse {
    let request_id = request.request_id.clone();
    match dispatch_inner(store, policy, peer, &request) {
        Ok(data) => IpcResponse::ok(request_id, data),
        Err(err) => IpcResponse::error(request_id, err),
    }
}

fn dispatch_inner(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    peer: &AuthenticatedPeer,
    request: &IpcRequest,
) -> Result<IpcResponseData, IpcError> {
    match &request.payload {
        IpcRequestPayload::Authenticate(_) => Err(IpcError::new(
            IpcErrorCode::InvalidInput,
            "Authenticate is only valid as the initial handshake message",
        )),
        IpcRequestPayload::ListProjects(_) => handle_list_projects(store, policy, peer, request),
        IpcRequestPayload::GetProject(req) => handle_get_project(store, policy, peer, request, req),
        IpcRequestPayload::ListWorkflows(req) => {
            handle_list_workflows(store, policy, peer, request, req)
        }
        IpcRequestPayload::GetWorkflow(req) => {
            handle_get_workflow(store, policy, peer, request, req)
        }
        IpcRequestPayload::CreateWorkflow(req) => {
            handle_create_workflow(store, policy, peer, request, req)
        }
        IpcRequestPayload::UpdateWorkflow(req) => {
            handle_update_workflow(store, policy, peer, request, req)
        }
    }
}

fn handle_list_projects(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    peer: &AuthenticatedPeer,
    request: &IpcRequest,
) -> Result<IpcResponseData, IpcError> {
    policy.authorize_request(peer, request, None)?;
    let all_projects = with_store(store, |conn| {
        projects::list_projects(conn).map_err(|e| e.to_string())
    })?;
    let projects = all_projects
        .into_iter()
        .filter(|project| policy.scope_policy().allows_project(project))
        .collect();
    Ok(IpcResponseData::ListProjects(
        super::protocol::ListProjectsResponse { projects },
    ))
}

fn handle_get_project(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    peer: &AuthenticatedPeer,
    request: &IpcRequest,
    req: &GetProjectRequest,
) -> Result<IpcResponseData, IpcError> {
    let target_project = fetch_project_if_permitted(store, policy, req.project_id)?;
    policy.authorize_request(peer, request, target_project.as_ref())?;
    Ok(IpcResponseData::GetProject(GetProjectResponse {
        project: target_project,
    }))
}

fn handle_list_workflows(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    peer: &AuthenticatedPeer,
    request: &IpcRequest,
    req: &ListWorkflowsRequest,
) -> Result<IpcResponseData, IpcError> {
    let target_project = fetch_project_if_permitted(store, policy, req.project_id)?;
    if target_project.is_none() {
        policy.validate_policy_and_inputs(peer, request, None)?;
        return Err(IpcError::new(
            IpcErrorCode::NotFound,
            format!("Project {} not found", req.project_id),
        ));
    }
    policy.authorize_request(peer, request, target_project.as_ref())?;
    let workflows = with_store(store, |conn| {
        workflows::list_workflows_for_project(conn, req.project_id).map_err(|e| e.to_string())
    })?;
    Ok(IpcResponseData::ListWorkflows(ListWorkflowsResponse {
        workflows,
    }))
}

fn handle_get_workflow(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    peer: &AuthenticatedPeer,
    request: &IpcRequest,
    req: &GetWorkflowRequest,
) -> Result<IpcResponseData, IpcError> {
    let (workflow, target_project) = if req.workflow_id > 0 {
        with_store(store, |conn| {
            let Some(workflow) =
                workflows::get_workflow(conn, req.workflow_id).map_err(|e| e.to_string())?
            else {
                return Ok((None, None));
            };
            let Some(project) =
                projects::get_project(conn, workflow.project_id).map_err(|e| e.to_string())?
            else {
                return Ok((None, None));
            };
            Ok((Some(workflow), Some(project)))
        })?
    } else {
        (None, None)
    };

    policy.authorize_request(peer, request, target_project.as_ref())?;
    Ok(IpcResponseData::GetWorkflow(GetWorkflowResponse {
        workflow,
    }))
}

fn handle_create_workflow(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    peer: &AuthenticatedPeer,
    request: &IpcRequest,
    req: &CreateWorkflowRequest,
) -> Result<IpcResponseData, IpcError> {
    let target_project = fetch_project_if_permitted(store, policy, req.project_id)?;
    if target_project.is_none() {
        policy.validate_policy_and_inputs(peer, request, None)?;
        return Err(IpcError::new(
            IpcErrorCode::NotFound,
            format!("Project {} not found", req.project_id),
        ));
    }
    policy.authorize_request(peer, request, target_project.as_ref())?;
    let graph = req.graph();
    let workflow = with_workflow_mutation(store, |conn| {
        workflows::create_workflow_structured(
            conn,
            req.project_id,
            &req.name,
            req.is_default,
            &req.branch_template,
            req.base_branch.as_deref(),
            &graph,
        )
    })?;
    Ok(IpcResponseData::CreateWorkflow(CreateWorkflowResponse {
        workflow,
    }))
}

fn handle_update_workflow(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    peer: &AuthenticatedPeer,
    request: &IpcRequest,
    req: &UpdateWorkflowRequest,
) -> Result<IpcResponseData, IpcError> {
    let target_project = if req.workflow_id > 0 {
        with_store(store, |conn| {
            let Some(workflow) =
                workflows::get_workflow(conn, req.workflow_id).map_err(|e| e.to_string())?
            else {
                return Ok(None);
            };
            projects::get_project(conn, workflow.project_id).map_err(|e| e.to_string())
        })?
    } else {
        None
    };

    if target_project.is_none() {
        policy.validate_policy_and_inputs(peer, request, None)?;
        return Err(IpcError::new(
            IpcErrorCode::NotFound,
            format!("Workflow {} not found", req.workflow_id),
        ));
    }

    policy.authorize_request(peer, request, target_project.as_ref())?;
    let graph = req.graph();
    let workflow = with_workflow_mutation(store, |conn| {
        workflows::update_workflow_structured(
            conn,
            req.workflow_id,
            &req.name,
            req.is_default,
            &req.branch_template,
            req.base_branch.as_deref(),
            &graph,
        )
    })?;
    Ok(IpcResponseData::UpdateWorkflow(UpdateWorkflowResponse {
        workflow,
    }))
}

fn fetch_project_if_permitted(
    store: &dyn LocalIpcStore,
    policy: &HostPolicyEngine,
    project_id: i64,
) -> Result<Option<Project>, IpcError> {
    if project_id <= 0 || !policy.scope_policy().allows_project_id(project_id) {
        return Ok(None);
    }
    with_store(store, |conn| {
        projects::get_project(conn, project_id).map_err(|e| e.to_string())
    })
}

fn with_workflow_mutation<T, F>(store: &dyn LocalIpcStore, mut op: F) -> Result<T, IpcError>
where
    F: FnMut(&Connection) -> Result<T, WorkflowMutationError>,
{
    let mut output: Option<Result<T, WorkflowMutationError>> = None;
    store
        .with_connection(&mut |conn| {
            output = Some(op(conn));
            Ok(())
        })
        .map_err(|err| IpcError::new(IpcErrorCode::InternalError, err))?;
    match output {
        Some(Ok(value)) => Ok(value),
        Some(Err(WorkflowMutationError::Validation(err))) => {
            let details = err.to_details_value();
            Err(IpcError::with_details(
                IpcErrorCode::InvalidInput,
                err.message,
                details,
            ))
        }
        Some(Err(WorkflowMutationError::NotFound(msg))) => {
            Err(IpcError::new(IpcErrorCode::NotFound, msg))
        }
        Some(Err(WorkflowMutationError::Internal(msg))) => {
            Err(IpcError::new(IpcErrorCode::InternalError, msg))
        }
        None => Err(IpcError::new(
            IpcErrorCode::InternalError,
            "Local IPC store closure did not produce a value",
        )),
    }
}

fn with_store<T, F>(store: &dyn LocalIpcStore, mut op: F) -> Result<T, IpcError>
where
    F: FnMut(&Connection) -> Result<T, String>,
{
    let mut output: Option<T> = None;
    store
        .with_connection(&mut |conn| {
            output = Some(op(conn)?);
            Ok(())
        })
        .map_err(|err| IpcError::new(IpcErrorCode::InternalError, err))?;
    output.ok_or_else(|| {
        IpcError::new(
            IpcErrorCode::InternalError,
            "Local IPC store closure did not produce a value",
        )
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::agents::PERMISSION_MODE_PLAN;
    use crate::domains::projects::add_project;
    use crate::domains::workflows::{
        AiAgentConfig, STEP_TYPE_AI_AGENT, WorkflowGraphInput, WorkflowNodeInput,
    };
    use crate::local_ipc::credentials::PeerIdentity;
    use crate::local_ipc::policy::{
        DefaultHostApprovalPolicy, DenyAllApprovalGate, HostScopePolicy, SecondaryApprovalDecision,
        SecondaryApprovalGate, SecondaryApprovalPrompt,
    };
    use crate::local_ipc::protocol::{IpcResult, ListProjectsRequest};
    use std::fs;
    use std::sync::Mutex;
    use std::time::Instant;
    use tempfile::TempDir;

    struct AllowingGate {
        prompts: Mutex<Vec<SecondaryApprovalPrompt>>,
    }

    impl AllowingGate {
        fn new() -> Self {
            Self {
                prompts: Mutex::new(Vec::new()),
            }
        }
    }

    impl SecondaryApprovalGate for AllowingGate {
        fn request_approval(
            &self,
            prompt: &SecondaryApprovalPrompt,
        ) -> Result<SecondaryApprovalDecision, String> {
            self.prompts.lock().unwrap().push(prompt.clone());
            Ok(SecondaryApprovalDecision::Allow)
        }
    }

    fn setup_store() -> (
        TempDir,
        std::path::PathBuf,
        std::path::PathBuf,
        SqliteLocalIpcStore,
    ) {
        let dir = TempDir::new().unwrap();
        let root_a = dir.path().join("allowed");
        let root_b = dir.path().join("other");
        let proj_a = root_a.join("repo-a");
        let proj_b = root_b.join("repo-b");
        fs::create_dir_all(&proj_a).unwrap();
        fs::create_dir_all(&proj_b).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        add_project(&conn, proj_a.to_str().unwrap()).unwrap();
        add_project(&conn, proj_b.to_str().unwrap()).unwrap();

        let db = Arc::new(DbState::new(conn));
        (dir, root_a, proj_a, SqliteLocalIpcStore::new(db))
    }

    fn peer(uid: u32) -> AuthenticatedPeer {
        AuthenticatedPeer {
            peer: PeerIdentity {
                uid,
                pid: Some(4242),
            },
            client_pid: Some(4242),
            client_name: Some("test-client".to_string()),
            authenticated_at: Instant::now(),
        }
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
            Some("Test"),
            command,
        )])
    }

    #[test]
    fn dispatches_read_write_and_policy_gated_commands() {
        let (_dir, root_a, _proj_a, store) = setup_store();
        let gate = Arc::new(AllowingGate::new());
        let policy = HostPolicyEngine::new(
            501,
            HostScopePolicy::default().with_allowed_project_roots([root_a]),
            Arc::new(DefaultHostApprovalPolicy::default()),
            gate.clone(),
        );
        let auth_peer = peer(501);

        // ListProjects filters out repo-b outside allowed root.
        let list_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r1".to_string()),
                IpcRequestPayload::ListProjects(ListProjectsRequest {}),
            ),
        );
        let project_id = match list_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::ListProjects(res) => {
                    assert_eq!(res.projects.len(), 1);
                    assert_eq!(res.projects[0].name, "repo-a");
                    res.projects[0].id
                }
                other => panic!("unexpected data: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        };

        // GetProject on project outside allowed root fails closed with Forbidden.
        let forbidden_proj = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r2".to_string()),
                IpcRequestPayload::GetProject(GetProjectRequest {
                    project_id: project_id + 1,
                }),
            ),
        );
        assert!(matches!(
            forbidden_proj.result,
            IpcResult::Error {
                error: IpcError {
                    code: IpcErrorCode::Forbidden,
                    ..
                }
            }
        ));

        // CreateWorkflow (non-privileged standard write) succeeds without triggering approval gate.
        let create_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r3".to_string()),
                IpcRequestPayload::CreateWorkflow({
                    let g = plan_graph();
                    CreateWorkflowRequest {
                        project_id,
                        name: "Plan Workflow".to_string(),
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
                IpcResponseData::CreateWorkflow(res) => {
                    assert_eq!(res.workflow.name, "Plan Workflow");
                    res.workflow.id
                }
                other => panic!("unexpected data: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        };
        assert!(gate.prompts.lock().unwrap().is_empty());

        // ListWorkflows returns the newly created workflow.
        let wf_list_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r4".to_string()),
                IpcRequestPayload::ListWorkflows(ListWorkflowsRequest { project_id }),
            ),
        );
        match wf_list_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::ListWorkflows(res) => {
                    assert_eq!(res.workflows.len(), 1);
                    assert_eq!(res.workflows[0].id, workflow_id);
                }
                other => panic!("unexpected data: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        }

        // GetWorkflow fetches the workflow when in scope and returns None when missing.
        let wf_get_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r4b".to_string()),
                IpcRequestPayload::GetWorkflow(GetWorkflowRequest { workflow_id }),
            ),
        );
        match wf_get_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::GetWorkflow(res) => {
                    let wf = res.workflow.expect("workflow should exist");
                    assert_eq!(wf.id, workflow_id);
                    assert_eq!(wf.name, "Plan Workflow");
                }
                other => panic!("unexpected data: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        }

        let wf_missing_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r4c".to_string()),
                IpcRequestPayload::GetWorkflow(GetWorkflowRequest { workflow_id: 9999 }),
            ),
        );
        match wf_missing_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::GetWorkflow(res) => assert!(res.workflow.is_none()),
                other => panic!("unexpected data: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        }

        // GetWorkflow on a workflow belonging to a project outside allowed root fails closed with Forbidden.
        let mut outside_workflow_id = 0;
        store
            .with_connection(&mut |conn| {
                let all_projects = projects::list_projects(conn).map_err(|e| e.to_string())?;
                let outside_proj = all_projects
                    .into_iter()
                    .find(|p| p.id != project_id)
                    .expect("repo-b exists");
                let g = plan_graph();
                let wf = workflows::create_workflow_structured(
                    conn,
                    outside_proj.id,
                    "Outside WF",
                    false,
                    "feat/{key}",
                    None,
                    &g,
                )
                .map_err(|e| e.into_message())?;
                outside_workflow_id = wf.id;
                Ok(())
            })
            .unwrap();
        let forbidden_wf = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r4d".to_string()),
                IpcRequestPayload::GetWorkflow(GetWorkflowRequest {
                    workflow_id: outside_workflow_id,
                }),
            ),
        );
        assert!(matches!(
            forbidden_wf.result,
            IpcResult::Error {
                error: IpcError {
                    code: IpcErrorCode::Forbidden,
                    ..
                }
            }
        ));

        // UpdateWorkflow triggers secondary approval gate and updates when allowed.
        let update_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r5".to_string()),
                IpcRequestPayload::UpdateWorkflow({
                    let g = script_graph("cargo test");
                    UpdateWorkflowRequest {
                        workflow_id,
                        name: "Updated Workflow".to_string(),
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
        assert_eq!(gate.prompts.lock().unwrap().len(), 1);
        match update_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::UpdateWorkflow(res) => {
                    assert_eq!(res.workflow.name, "Updated Workflow");
                    assert!(res.workflow.is_default);
                    assert_eq!(res.workflow.nodes.len(), 3);
                }
                other => panic!("unexpected data: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        }
    }

    #[test]
    fn missing_target_returns_not_found_without_triggering_approval_gate() {
        let (_dir, _root_a, _proj_a, store) = setup_store();
        let gate = Arc::new(AllowingGate::new());
        let policy = HostPolicyEngine::new(
            501,
            HostScopePolicy::default(),
            Arc::new(DefaultHostApprovalPolicy::default()),
            gate.clone(),
        );
        let auth_peer = peer(501);

        let missing_wf = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("r-missing".to_string()),
                IpcRequestPayload::UpdateWorkflow({
                    let g = script_graph("echo hi");
                    UpdateWorkflowRequest {
                        workflow_id: 9999,
                        name: "Missing".to_string(),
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
            missing_wf.result,
            IpcResult::Error {
                error: IpcError {
                    code: IpcErrorCode::NotFound,
                    ..
                }
            }
        ));
        assert!(
            gate.prompts.lock().unwrap().is_empty(),
            "missing workflow must not prompt secondary approval"
        );

        // Unauthorized read-only policy still returns Forbidden instead of NotFound.
        let ro_policy = HostPolicyEngine::new(
            501,
            HostScopePolicy::read_only(),
            Arc::new(DefaultHostApprovalPolicy::default()),
            Arc::new(DenyAllApprovalGate),
        );
        let forbidden_missing = dispatch_authenticated_request(
            &store,
            &ro_policy,
            &auth_peer,
            IpcRequest::new(
                Some("r-ro".to_string()),
                IpcRequestPayload::UpdateWorkflow({
                    let g = script_graph("echo hi");
                    UpdateWorkflowRequest {
                        workflow_id: 9999,
                        name: "Missing".to_string(),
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
            forbidden_missing.result,
            IpcResult::Error {
                error: IpcError {
                    code: IpcErrorCode::Forbidden,
                    ..
                }
            }
        ));
    }

    #[test]
    fn create_and_update_workflow_persist_loop_groups_and_return_structured_validation_errors() {
        use crate::domains::workflows::{
            WorkflowEdgeInput, WorkflowLoopGroupInput, WorkflowNodeEvent,
        };

        let (_dir, root_a, _proj_a, store) = setup_store();
        let gate = Arc::new(AllowingGate::new());
        let policy = HostPolicyEngine::new(
            501,
            HostScopePolicy::default().with_allowed_project_roots([root_a]),
            Arc::new(DefaultHostApprovalPolicy::default()),
            gate.clone(),
        );
        let auth_peer = peer(501);

        let projects_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("p1".to_string()),
                IpcRequestPayload::ListProjects(ListProjectsRequest {}),
            ),
        );
        let project_id = match projects_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::ListProjects(res) => res.projects[0].id,
                other => panic!("unexpected data: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        };

        // Invalid graph payload (missing end node) returns InvalidInput with structured details.
        let missing_end_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("bad-graph".to_string()),
                IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                    project_id,
                    name: "Broken Graph".to_string(),
                    is_default: false,
                    branch_template: "feat/{key}".to_string(),
                    base_branch: None,
                    nodes: vec![
                        WorkflowNodeInput::start("start"),
                        WorkflowNodeInput::script("s1", None, "cargo test"),
                    ],
                    edges: vec![WorkflowEdgeInput::new(
                        "start",
                        WorkflowNodeEvent::Completed,
                        "s1",
                    )],
                    loop_groups: Vec::new(),
                }),
            ),
        );
        match missing_end_resp.result {
            IpcResult::Error { error } => {
                assert_eq!(error.code, IpcErrorCode::InvalidInput);
                assert!(error.message.contains("end node"));
                assert_eq!(
                    error.details.as_ref().and_then(|d| d.get("kind")),
                    Some(&serde_json::json!("graph"))
                );
            }
            IpcResult::Ok { .. } => panic!("expected graph validation error"),
        }

        // Invalid loop group (negative iteration limit) returns InvalidInput with loop_group details.
        let mut test_node = WorkflowNodeInput::script("test", Some("Test"), "cargo test");
        test_node.loop_group_key = Some("retry_loop".to_string());
        let mut fix_node = WorkflowNodeInput {
            node_key: "fix".to_string(),
            node_type: STEP_TYPE_AI_AGENT.to_string(),
            label: Some("Fix".to_string()),
            loop_group_key: Some("retry_loop".to_string()),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: Some("sonnet".to_string()),
                effort: None,
                permission_mode: PERMISSION_MODE_PLAN.to_string(),
                sandbox: true,
                interactive: false,
                prompt: "Fix test failure".to_string(),
            }),
            ..WorkflowNodeInput::default()
        };
        let bad_loop_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("bad-loop".to_string()),
                IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                    project_id,
                    name: "Bad Loop".to_string(),
                    is_default: false,
                    branch_template: "feat/{key}".to_string(),
                    base_branch: None,
                    nodes: vec![
                        WorkflowNodeInput::start("start"),
                        test_node.clone(),
                        fix_node.clone(),
                        WorkflowNodeInput::end("end", None),
                    ],
                    edges: vec![
                        WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                        WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "end"),
                        WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                        WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
                    ],
                    loop_groups: vec![WorkflowLoopGroupInput {
                        group_key: "retry_loop".to_string(),
                        label: Some("Retry".to_string()),
                        iteration_limit: -1,
                        entry_node_key: "test".to_string(),
                    }],
                }),
            ),
        );
        match bad_loop_resp.result {
            IpcResult::Error { error } => {
                assert_eq!(error.code, IpcErrorCode::InvalidInput);
                assert!(error.message.contains("iteration limit cannot be negative"));
                assert_eq!(
                    error.details,
                    Some(serde_json::json!({
                        "kind": "loop_group",
                        "group_key": "retry_loop"
                    }))
                );
            }
            IpcResult::Ok { .. } => panic!("expected loop group validation error"),
        }
        assert!(
            gate.prompts.lock().unwrap().is_empty(),
            "validation failure must fail before approval gate"
        );

        // Valid graph with loop group succeeds and persists nodes, edges, and loop_groups.
        fix_node.slack_notification = None;
        let valid_loop_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("ok-loop".to_string()),
                IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                    project_id,
                    name: "Loop Workflow".to_string(),
                    is_default: false,
                    branch_template: "feat/{key}".to_string(),
                    base_branch: Some("main".to_string()),
                    nodes: vec![
                        WorkflowNodeInput::start("start"),
                        test_node,
                        fix_node,
                        WorkflowNodeInput::end("end", None),
                    ],
                    edges: vec![
                        WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                        WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "end"),
                        WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                        WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
                    ],
                    loop_groups: vec![WorkflowLoopGroupInput {
                        group_key: "retry_loop".to_string(),
                        label: Some("Retry".to_string()),
                        iteration_limit: 2,
                        entry_node_key: "test".to_string(),
                    }],
                }),
            ),
        );
        let workflow_id = match valid_loop_resp.result {
            IpcResult::Ok { data } => match *data {
                IpcResponseData::CreateWorkflow(res) => {
                    assert_eq!(res.workflow.nodes.len(), 4);
                    assert_eq!(res.workflow.edges.len(), 4);
                    assert_eq!(res.workflow.loop_groups.len(), 1);
                    assert_eq!(res.workflow.loop_groups[0].group_key, "retry_loop");
                    assert_eq!(res.workflow.loop_groups[0].iteration_limit, 2);
                    res.workflow.id
                }
                other => panic!("unexpected data: {other:?}"),
            },
            IpcResult::Error { error } => panic!("unexpected error: {error:?}"),
        };

        // Invalid UpdateWorkflow graph payload fails validation before triggering approval gate.
        let bad_update_resp = dispatch_authenticated_request(
            &store,
            &policy,
            &auth_peer,
            IpcRequest::new(
                Some("bad-upd".to_string()),
                IpcRequestPayload::UpdateWorkflow(UpdateWorkflowRequest {
                    workflow_id,
                    name: "Loop Workflow".to_string(),
                    is_default: false,
                    branch_template: "feat/{key}".to_string(),
                    base_branch: None,
                    nodes: vec![
                        WorkflowNodeInput::start("start"),
                        WorkflowNodeInput::script("a", None, "echo a"),
                        WorkflowNodeInput::script("b", None, "echo b"),
                        WorkflowNodeInput::end("end", None),
                    ],
                    edges: vec![
                        WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "a"),
                        WorkflowEdgeInput::new("a", WorkflowNodeEvent::Failed, "b"),
                        WorkflowEdgeInput::new("b", WorkflowNodeEvent::Completed, "a"),
                        WorkflowEdgeInput::new("a", WorkflowNodeEvent::Completed, "end"),
                    ],
                    loop_groups: Vec::new(),
                }),
            ),
        );
        match bad_update_resp.result {
            IpcResult::Error { error } => {
                assert_eq!(error.code, IpcErrorCode::InvalidInput);
                assert!(error.message.contains("Arbitrary cycle detected"));
                assert_eq!(
                    error.details.as_ref().and_then(|d| d.get("kind")),
                    Some(&serde_json::json!("graph"))
                );
            }
            IpcResult::Ok { .. } => panic!("expected invalid cycle error"),
        }
    }
}
