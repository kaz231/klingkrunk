use super::IPC_PROTOCOL_VERSION;
use super::credentials::{OPAQUE_AUTH_ERROR_MESSAGE, SessionToken};
use crate::domains::projects::Project;
use crate::domains::workflows::{
    Workflow, WorkflowEdgeInput, WorkflowGraphInput, WorkflowLoopGroupInput, WorkflowNodeInput,
};
use serde::{Deserialize, Serialize};

pub const METHOD_AUTHENTICATE: &str = "authenticate";
pub const METHOD_LIST_PROJECTS: &str = "list_projects";
pub const METHOD_GET_PROJECT: &str = "get_project";
pub const METHOD_LIST_WORKFLOWS: &str = "list_workflows";
pub const METHOD_GET_WORKFLOW: &str = "get_workflow";
pub const METHOD_CREATE_WORKFLOW: &str = "create_workflow";
pub const METHOD_UPDATE_WORKFLOW: &str = "update_workflow";

/// Top-level versioned local IPC request envelope.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct IpcRequest {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    pub payload: IpcRequestPayload,
}

impl IpcRequest {
    pub fn new(request_id: Option<String>, payload: IpcRequestPayload) -> Self {
        Self {
            version: IPC_PROTOCOL_VERSION,
            request_id,
            payload,
        }
    }

    pub fn validate_version(&self) -> Result<(), IpcError> {
        if self.version != IPC_PROTOCOL_VERSION {
            return Err(IpcError::new(
                IpcErrorCode::ProtocolVersionMismatch,
                format!(
                    "Unsupported IPC protocol version {} (expected {IPC_PROTOCOL_VERSION})",
                    self.version
                ),
            ));
        }
        Ok(())
    }
}

/// Supported local IPC command payloads.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "method", content = "params", rename_all = "snake_case")]
pub enum IpcRequestPayload {
    Authenticate(AuthenticateRequest),
    ListProjects(ListProjectsRequest),
    GetProject(GetProjectRequest),
    ListWorkflows(ListWorkflowsRequest),
    GetWorkflow(GetWorkflowRequest),
    CreateWorkflow(CreateWorkflowRequest),
    UpdateWorkflow(UpdateWorkflowRequest),
}

impl IpcRequestPayload {
    pub fn method_name(&self) -> &'static str {
        match self {
            Self::Authenticate(_) => METHOD_AUTHENTICATE,
            Self::ListProjects(_) => METHOD_LIST_PROJECTS,
            Self::GetProject(_) => METHOD_GET_PROJECT,
            Self::ListWorkflows(_) => METHOD_LIST_WORKFLOWS,
            Self::GetWorkflow(_) => METHOD_GET_WORKFLOW,
            Self::CreateWorkflow(_) => METHOD_CREATE_WORKFLOW,
            Self::UpdateWorkflow(_) => METHOD_UPDATE_WORKFLOW,
        }
    }

    pub fn is_authenticate(&self) -> bool {
        matches!(self, Self::Authenticate(_))
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct AuthenticateRequest {
    pub token: SessionToken,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_pid: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_name: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct ListProjectsRequest {}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct GetProjectRequest {
    pub project_id: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ListWorkflowsRequest {
    pub project_id: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct GetWorkflowRequest {
    pub workflow_id: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct CreateWorkflowRequest {
    pub project_id: i64,
    pub name: String,
    #[serde(default)]
    pub is_default: bool,
    pub branch_template: String,
    #[serde(default)]
    pub base_branch: Option<String>,
    #[serde(default)]
    pub nodes: Vec<WorkflowNodeInput>,
    #[serde(default)]
    pub edges: Vec<WorkflowEdgeInput>,
    #[serde(default)]
    pub loop_groups: Vec<WorkflowLoopGroupInput>,
}

impl CreateWorkflowRequest {
    pub fn graph(&self) -> WorkflowGraphInput {
        WorkflowGraphInput {
            nodes: self.nodes.clone(),
            edges: self.edges.clone(),
            loop_groups: self.loop_groups.clone(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct UpdateWorkflowRequest {
    pub workflow_id: i64,
    pub name: String,
    #[serde(default)]
    pub is_default: bool,
    pub branch_template: String,
    #[serde(default)]
    pub base_branch: Option<String>,
    #[serde(default)]
    pub nodes: Vec<WorkflowNodeInput>,
    #[serde(default)]
    pub edges: Vec<WorkflowEdgeInput>,
    #[serde(default)]
    pub loop_groups: Vec<WorkflowLoopGroupInput>,
}

impl UpdateWorkflowRequest {
    pub fn graph(&self) -> WorkflowGraphInput {
        WorkflowGraphInput {
            nodes: self.nodes.clone(),
            edges: self.edges.clone(),
            loop_groups: self.loop_groups.clone(),
        }
    }
}

/// Top-level versioned local IPC response envelope.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct IpcResponse {
    pub version: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    pub result: IpcResult,
}

impl IpcResponse {
    pub fn ok(request_id: Option<String>, data: IpcResponseData) -> Self {
        Self {
            version: IPC_PROTOCOL_VERSION,
            request_id,
            result: IpcResult::Ok {
                data: Box::new(data),
            },
        }
    }

    pub fn err(request_id: Option<String>, code: IpcErrorCode, message: impl Into<String>) -> Self {
        Self::error(request_id, IpcError::new(code, message))
    }

    pub fn error(request_id: Option<String>, error: IpcError) -> Self {
        Self {
            version: IPC_PROTOCOL_VERSION,
            request_id,
            result: IpcResult::Error { error },
        }
    }

    pub fn unauthorized(request_id: Option<String>) -> Self {
        Self::err(
            request_id,
            IpcErrorCode::Unauthorized,
            OPAQUE_AUTH_ERROR_MESSAGE,
        )
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum IpcResult {
    Ok { data: Box<IpcResponseData> },
    Error { error: IpcError },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "method", content = "payload", rename_all = "snake_case")]
pub enum IpcResponseData {
    Authenticate(AuthenticateResponse),
    ListProjects(ListProjectsResponse),
    GetProject(GetProjectResponse),
    ListWorkflows(ListWorkflowsResponse),
    GetWorkflow(GetWorkflowResponse),
    CreateWorkflow(CreateWorkflowResponse),
    UpdateWorkflow(UpdateWorkflowResponse),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct AuthenticateResponse {
    pub protocol_version: u32,
    pub host_pid: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ListProjectsResponse {
    pub projects: Vec<Project>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct GetProjectResponse {
    pub project: Option<Project>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ListWorkflowsResponse {
    pub workflows: Vec<Workflow>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct GetWorkflowResponse {
    pub workflow: Option<Workflow>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct CreateWorkflowResponse {
    pub workflow: Workflow,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct UpdateWorkflowResponse {
    pub workflow: Workflow,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum IpcErrorCode {
    ProtocolVersionMismatch,
    InvalidFrame,
    FrameTooLarge,
    Unauthorized,
    RateLimited,
    Forbidden,
    ApprovalRequired,
    InvalidInput,
    NotFound,
    InternalError,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct IpcError {
    pub code: IpcErrorCode,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
}

impl IpcError {
    pub fn new(code: IpcErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            details: None,
        }
    }

    pub fn with_details(
        code: IpcErrorCode,
        message: impl Into<String>,
        details: serde_json::Value,
    ) -> Self {
        Self {
            code,
            message: message.into(),
            details: Some(details),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::workflows::{
        WorkflowEdge, WorkflowNode, WorkflowNodeEvent, WorkflowNodeType,
    };

    fn sample_project() -> Project {
        Project {
            id: 1,
            name: "KlingKrunk".to_string(),
            path: "/Users/test/repo".to_string(),
            issue_source: "github".to_string(),
            jira_jql: None,
            github_connector_id: Some("gh-1".to_string()),
            slack_connector_id: None,
            orchestrator_agent_id: "claude".to_string(),
            orchestrator_model: "sonnet".to_string(),
            orchestrator_workflow_id: Some(10),
            updated_at: "2026-12-21T00:00:00Z".to_string(),
            created_at: "2026-12-21T00:00:00Z".to_string(),
        }
    }

    fn sample_graph_inputs() -> WorkflowGraphInput {
        WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput::script(
            "test",
            Some("Run tests"),
            "pnpm test",
        )])
    }

    fn sample_workflow() -> Workflow {
        Workflow {
            id: 10,
            project_id: 1,
            name: "CI".to_string(),
            is_default: true,
            branch_template: "feat/{key}".to_string(),
            base_branch: Some("main".to_string()),
            nodes: vec![
                WorkflowNode {
                    id: 99,
                    workflow_id: 10,
                    node_key: "start".to_string(),
                    node_type: WorkflowNodeType::Start,
                    label: None,
                    command: String::new(),
                    loop_group_key: None,
                    start_config: Some(Default::default()),
                    end_config: None,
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
                },
                WorkflowNode {
                    id: 100,
                    workflow_id: 10,
                    node_key: "test".to_string(),
                    node_type: WorkflowNodeType::Script,
                    label: Some("Run tests".to_string()),
                    command: "pnpm test".to_string(),
                    loop_group_key: None,
                    start_config: None,
                    end_config: None,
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
                    retry_limit: Some(3),
                },
                WorkflowNode {
                    id: 101,
                    workflow_id: 10,
                    node_key: "end".to_string(),
                    node_type: WorkflowNodeType::End,
                    label: None,
                    command: String::new(),
                    loop_group_key: None,
                    start_config: None,
                    end_config: Some(Default::default()),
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
                },
            ],
            edges: vec![
                WorkflowEdge {
                    id: 1,
                    workflow_id: 10,
                    source_node_key: "start".to_string(),
                    event: WorkflowNodeEvent::Completed,
                    target_node_key: "test".to_string(),
                    edge_order: 1,
                },
                WorkflowEdge {
                    id: 2,
                    workflow_id: 10,
                    source_node_key: "test".to_string(),
                    event: WorkflowNodeEvent::Completed,
                    target_node_key: "end".to_string(),
                    edge_order: 2,
                },
            ],
            loop_groups: Vec::new(),
            updated_at: "2026-12-21T00:00:00Z".to_string(),
            created_at: "2026-12-21T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn request_and_response_schemas_round_trip_for_all_methods() {
        let token = SessionToken::generate().unwrap();
        let requests = vec![
            IpcRequest::new(
                Some("req-auth".to_string()),
                IpcRequestPayload::Authenticate(AuthenticateRequest {
                    token,
                    client_pid: Some(999),
                    client_name: Some("mcp-server".to_string()),
                }),
            ),
            IpcRequest::new(
                Some("req-1".to_string()),
                IpcRequestPayload::ListProjects(ListProjectsRequest {}),
            ),
            IpcRequest::new(
                Some("req-2".to_string()),
                IpcRequestPayload::GetProject(GetProjectRequest { project_id: 1 }),
            ),
            IpcRequest::new(
                Some("req-3".to_string()),
                IpcRequestPayload::ListWorkflows(ListWorkflowsRequest { project_id: 1 }),
            ),
            IpcRequest::new(
                Some("req-3b".to_string()),
                IpcRequestPayload::GetWorkflow(GetWorkflowRequest { workflow_id: 10 }),
            ),
            IpcRequest::new(
                Some("req-4".to_string()),
                IpcRequestPayload::CreateWorkflow({
                    let g = sample_graph_inputs();
                    CreateWorkflowRequest {
                        project_id: 1,
                        name: "Build".to_string(),
                        is_default: false,
                        branch_template: "feat/{key}".to_string(),
                        base_branch: Some("main".to_string()),
                        nodes: g.nodes,
                        edges: g.edges,
                        loop_groups: g.loop_groups,
                    }
                }),
            ),
            IpcRequest::new(
                Some("req-5".to_string()),
                IpcRequestPayload::UpdateWorkflow({
                    let g = sample_graph_inputs();
                    UpdateWorkflowRequest {
                        workflow_id: 10,
                        name: "Build v2".to_string(),
                        is_default: true,
                        branch_template: "feat/{key}".to_string(),
                        base_branch: None,
                        nodes: g.nodes,
                        edges: g.edges,
                        loop_groups: g.loop_groups,
                    }
                }),
            ),
        ];

        for req in requests {
            assert!(req.validate_version().is_ok());
            let json = serde_json::to_string(&req).unwrap();
            let decoded: IpcRequest = serde_json::from_str(&json).unwrap();
            assert_eq!(decoded, req);
        }

        let responses = vec![
            IpcResponse::ok(
                Some("req-auth".to_string()),
                IpcResponseData::Authenticate(AuthenticateResponse {
                    protocol_version: IPC_PROTOCOL_VERSION,
                    host_pid: 123,
                }),
            ),
            IpcResponse::ok(
                Some("req-1".to_string()),
                IpcResponseData::ListProjects(ListProjectsResponse {
                    projects: vec![sample_project()],
                }),
            ),
            IpcResponse::ok(
                Some("req-2".to_string()),
                IpcResponseData::GetProject(GetProjectResponse {
                    project: Some(sample_project()),
                }),
            ),
            IpcResponse::ok(
                Some("req-3".to_string()),
                IpcResponseData::ListWorkflows(ListWorkflowsResponse {
                    workflows: vec![sample_workflow()],
                }),
            ),
            IpcResponse::ok(
                Some("req-3b".to_string()),
                IpcResponseData::GetWorkflow(GetWorkflowResponse {
                    workflow: Some(sample_workflow()),
                }),
            ),
            IpcResponse::ok(
                Some("req-4".to_string()),
                IpcResponseData::CreateWorkflow(CreateWorkflowResponse {
                    workflow: sample_workflow(),
                }),
            ),
            IpcResponse::ok(
                Some("req-5".to_string()),
                IpcResponseData::UpdateWorkflow(UpdateWorkflowResponse {
                    workflow: sample_workflow(),
                }),
            ),
            IpcResponse::unauthorized(Some("req-bad".to_string())),
        ];

        for resp in responses {
            let json = serde_json::to_string(&resp).unwrap();
            let decoded: IpcResponse = serde_json::from_str(&json).unwrap();
            assert_eq!(decoded, resp);
        }
    }

    #[test]
    fn rejects_protocol_version_mismatch_and_unknown_fields() {
        let mut req = IpcRequest::new(
            None,
            IpcRequestPayload::ListProjects(ListProjectsRequest {}),
        );
        req.version = IPC_PROTOCOL_VERSION + 1;
        let err = req.validate_version().unwrap_err();
        assert_eq!(err.code, IpcErrorCode::ProtocolVersionMismatch);

        let with_unknown =
            r#"{"version":1,"extra":true,"payload":{"method":"list_projects","params":{}}}"#;
        assert!(serde_json::from_str::<IpcRequest>(with_unknown).is_err());

        // Legacy CreateWorkflow payload containing `steps` is rejected cleanly.
        let legacy_create = r#"{"version":1,"payload":{"method":"create_workflow","params":{"project_id":1,"name":"Legacy","branch_template":"feat/{key}","steps":[]}}}"#;
        assert!(serde_json::from_str::<IpcRequest>(legacy_create).is_err());
    }

    #[test]
    fn graph_with_event_edges_and_loop_groups_round_trips_over_ipc_protocol() {
        let mut test_node = WorkflowNodeInput::script("test", Some("Run tests"), "cargo test");
        test_node.loop_group_key = Some("retry_loop".to_string());
        let mut fix_node = WorkflowNodeInput {
            node_key: "fix".to_string(),
            node_type: "ai_agent".to_string(),
            label: Some("Fix tests".to_string()),
            loop_group_key: Some("retry_loop".to_string()),
            config: Some(crate::domains::workflows::AiAgentConfig {
                agent: "claude".to_string(),
                model: Some("sonnet".to_string()),
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: true,
                interactive: false,
                prompt: "Fix failing tests".to_string(),
            }),
            ..WorkflowNodeInput::default()
        };
        fix_node.slack_notification = None;

        let req = IpcRequest::new(
            Some("req-loop".to_string()),
            IpcRequestPayload::CreateWorkflow(CreateWorkflowRequest {
                project_id: 1,
                name: "Loop Flow".to_string(),
                is_default: false,
                branch_template: "feat/{key}".to_string(),
                base_branch: Some("main".to_string()),
                nodes: vec![
                    WorkflowNodeInput::start("start"),
                    test_node,
                    fix_node,
                    WorkflowNodeInput::end("end_ok", Some("Done")),
                    WorkflowNodeInput::end("end_fail", Some("Failed")),
                ],
                edges: vec![
                    WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                    WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "end_ok"),
                    WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                    WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
                    WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Failed, "end_fail"),
                ],
                loop_groups: vec![WorkflowLoopGroupInput {
                    group_key: "retry_loop".to_string(),
                    label: Some("Retry Loop".to_string()),
                    iteration_limit: 2,
                    entry_node_key: "test".to_string(),
                }],
            }),
        );

        let json = serde_json::to_string(&req).unwrap();
        let decoded: IpcRequest = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, req);

        let err_resp = IpcResponse {
            version: IPC_PROTOCOL_VERSION,
            request_id: Some("req-err".to_string()),
            result: IpcResult::Error {
                error: IpcError::with_details(
                    IpcErrorCode::InvalidInput,
                    "Loop group 'retry_loop' iteration limit cannot be negative (got -1)",
                    serde_json::json!({
                        "kind": "loop_group",
                        "group_key": "retry_loop"
                    }),
                ),
            },
        };
        let err_json = serde_json::to_string(&err_resp).unwrap();
        let decoded_err: IpcResponse = serde_json::from_str(&err_json).unwrap();
        assert_eq!(decoded_err, err_resp);
    }
}
