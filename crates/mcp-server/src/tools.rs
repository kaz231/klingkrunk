use crate::ipc_client::{IpcClient, IpcClientError};
use crate::protocol::{CallToolParams, CallToolResult, ToolDefinition};
use klingkrunk_core::local_ipc::{
    CreateWorkflowRequest, GetProjectRequest, IpcRequestPayload, IpcResponseData,
    ListProjectsRequest, ListWorkflowsRequest, METHOD_CREATE_WORKFLOW, METHOD_GET_PROJECT,
    METHOD_LIST_PROJECTS, METHOD_LIST_WORKFLOWS, METHOD_UPDATE_WORKFLOW, UpdateWorkflowRequest,
};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

pub const TOOL_LIST_PROJECTS: &str = METHOD_LIST_PROJECTS;
pub const TOOL_GET_PROJECT: &str = METHOD_GET_PROJECT;
pub const TOOL_LIST_WORKFLOWS: &str = METHOD_LIST_WORKFLOWS;
pub const TOOL_CREATE_WORKFLOW: &str = METHOD_CREATE_WORKFLOW;
pub const TOOL_UPDATE_WORKFLOW: &str = METHOD_UPDATE_WORKFLOW;

/// Errors raised before executing a tool against the local IPC host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolDispatchError {
    UnknownTool(String),
    InvalidArguments(String),
}

fn workflow_node_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "node_key": {
                "type": "string",
                "description": "Unique identifier for this node within the workflow graph."
            },
            "node_type": {
                "type": "string",
                "description": "Workflow node type (start, end, script, ai_agent, github_mcp, commit_push, create_pull_request, update_pr_description, js_script, js_install, makefile, issue_update, slack_notification)."
            },
            "label": {
                "type": ["string", "null"],
                "description": "Optional display label for the workflow node."
            },
            "command": {
                "type": "string",
                "description": "Shell command when node_type is 'script'."
            },
            "loop_group_key": {
                "type": ["string", "null"],
                "description": "Optional loop group key when this node belongs to a loop group."
            },
            "start_config": { "type": ["object", "null"] },
            "end_config": { "type": ["object", "null"] },
            "config": {
                "type": ["object", "null"],
                "description": "AI agent configuration for 'ai_agent' nodes."
            },
            "github_config": { "type": ["object", "null"] },
            "commit_push_config": { "type": ["object", "null"] },
            "create_pr_config": { "type": ["object", "null"] },
            "update_pr_description_config": { "type": ["object", "null"] },
            "js_script_config": { "type": ["object", "null"] },
            "js_install_config": { "type": ["object", "null"] },
            "makefile_config": { "type": ["object", "null"] },
            "slack_notification": { "type": ["object", "null"] },
            "issue_update": { "type": ["object", "null"] },
            "retry_limit": {
                "type": ["integer", "null"],
                "minimum": 0
            }
        },
        "required": ["node_key"]
    })
}

fn workflow_edge_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "source_node_key": { "type": "string" },
            "event": {
                "type": "string",
                "enum": [
                    "completed",
                    "failed",
                    "code_modified",
                    "not_modified",
                    "code_review_assigned",
                    "merged",
                    "pr_conflict",
                    "pr_action_failed"
                ]
            },
            "target_node_key": { "type": "string" }
        },
        "required": ["source_node_key", "event", "target_node_key"]
    })
}

fn workflow_loop_group_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "group_key": { "type": "string" },
            "label": { "type": ["string", "null"] },
            "iteration_limit": { "type": "integer", "minimum": 0 },
            "entry_node_key": { "type": "string" }
        },
        "required": ["group_key", "iteration_limit", "entry_node_key"]
    })
}

/// Returns the static catalog of MCP tools exposed by the KlingKrunk server.
pub fn list_tool_definitions() -> Vec<ToolDefinition> {
    let node_schema = workflow_node_input_schema();
    let edge_schema = workflow_edge_input_schema();
    let loop_group_schema = workflow_loop_group_input_schema();
    vec![
        ToolDefinition {
            name: TOOL_LIST_PROJECTS.to_string(),
            description: "List projects registered in the running KlingKrunk desktop app."
                .to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: TOOL_GET_PROJECT.to_string(),
            description: "Fetch metadata for a single KlingKrunk project by its numeric ID."
                .to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "project_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "Numeric project identifier."
                    }
                },
                "required": ["project_id"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: TOOL_LIST_WORKFLOWS.to_string(),
            description: "List workflows configured for a KlingKrunk project.".to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "project_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "Numeric project identifier."
                    }
                },
                "required": ["project_id"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: TOOL_CREATE_WORKFLOW.to_string(),
            description: "Create a new workflow on a KlingKrunk project (subject to host scope and secondary approval policy)."
                .to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "project_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "Target project ID."
                    },
                    "name": {
                        "type": "string",
                        "description": "Workflow name."
                    },
                    "is_default": {
                        "type": "boolean",
                        "default": false,
                        "description": "Whether this workflow becomes the project's default."
                    },
                    "branch_template": {
                        "type": "string",
                        "description": "Git branch template (for example: feat/{key})."
                    },
                    "base_branch": {
                        "type": ["string", "null"],
                        "description": "Optional base branch override."
                    },
                    "nodes": {
                        "type": "array",
                        "items": &node_schema,
                        "default": [],
                        "description": "Workflow graph nodes (must include one start node and at least one end node)."
                    },
                    "edges": {
                        "type": "array",
                        "items": &edge_schema,
                        "default": [],
                        "description": "Directed event-labeled graph edges."
                    },
                    "loop_groups": {
                        "type": "array",
                        "items": &loop_group_schema,
                        "default": [],
                        "description": "Bounded loop groups in the workflow graph."
                    }
                },
                "required": ["project_id", "name", "branch_template"],
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: TOOL_UPDATE_WORKFLOW.to_string(),
            description: "Update an existing KlingKrunk workflow (subject to host scope and secondary approval policy)."
                .to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {
                    "workflow_id": {
                        "type": "integer",
                        "minimum": 1,
                        "description": "Existing workflow ID."
                    },
                    "name": {
                        "type": "string",
                        "description": "Updated workflow name."
                    },
                    "is_default": {
                        "type": "boolean",
                        "default": false,
                        "description": "Whether this workflow becomes the project's default."
                    },
                    "branch_template": {
                        "type": "string",
                        "description": "Updated Git branch template."
                    },
                    "base_branch": {
                        "type": ["string", "null"],
                        "description": "Optional base branch override."
                    },
                    "nodes": {
                        "type": "array",
                        "items": &node_schema,
                        "default": [],
                        "description": "Replacement workflow graph nodes."
                    },
                    "edges": {
                        "type": "array",
                        "items": &edge_schema,
                        "default": [],
                        "description": "Replacement directed event-labeled edges."
                    },
                    "loop_groups": {
                        "type": "array",
                        "items": &loop_group_schema,
                        "default": [],
                        "description": "Replacement bounded loop groups."
                    }
                },
                "required": ["workflow_id", "name", "branch_template"],
                "additionalProperties": false
            }),
        },
    ]
}

/// Validates tool arguments and executes the corresponding local IPC call.
pub async fn dispatch_tool_call(
    ipc_client: &dyn IpcClient,
    params: CallToolParams,
) -> Result<CallToolResult, ToolDispatchError> {
    let payload = build_ipc_payload(&params.name, params.arguments)?;

    match ipc_client.call(payload).await {
        Ok(data) => Ok(map_ipc_success(data)),
        Err(err) => Ok(map_ipc_error(err)),
    }
}

fn build_ipc_payload(
    name: &str,
    arguments: Option<Value>,
) -> Result<IpcRequestPayload, ToolDispatchError> {
    let args_value = normalize_tool_arguments(arguments)?;

    match name {
        TOOL_LIST_PROJECTS => {
            ensure_empty_object(&args_value)?;
            Ok(IpcRequestPayload::ListProjects(ListProjectsRequest {}))
        }
        TOOL_GET_PROJECT => {
            let req: GetProjectRequest = parse_args(args_value)?;
            Ok(IpcRequestPayload::GetProject(req))
        }
        TOOL_LIST_WORKFLOWS => {
            let req: ListWorkflowsRequest = parse_args(args_value)?;
            Ok(IpcRequestPayload::ListWorkflows(req))
        }
        TOOL_CREATE_WORKFLOW => {
            let mut normalized = args_value;
            normalize_workflow_graph_fields(&mut normalized);
            let req: CreateWorkflowRequest = parse_args(normalized)?;
            Ok(IpcRequestPayload::CreateWorkflow(req))
        }
        TOOL_UPDATE_WORKFLOW => {
            let mut normalized = args_value;
            normalize_workflow_graph_fields(&mut normalized);
            let req: UpdateWorkflowRequest = parse_args(normalized)?;
            Ok(IpcRequestPayload::UpdateWorkflow(req))
        }
        other => Err(ToolDispatchError::UnknownTool(other.to_string())),
    }
}

fn normalize_tool_arguments(arguments: Option<Value>) -> Result<Value, ToolDispatchError> {
    match arguments {
        None | Some(Value::Null) => Ok(Value::Object(Default::default())),
        Some(val @ Value::Object(_)) => Ok(val),
        Some(_) => Err(ToolDispatchError::InvalidArguments(
            "Tool `arguments` must be a JSON object".to_string(),
        )),
    }
}

fn ensure_empty_object(value: &Value) -> Result<(), ToolDispatchError> {
    let Some(map) = value.as_object() else {
        return Err(ToolDispatchError::InvalidArguments(
            "Tool `arguments` must be a JSON object".to_string(),
        ));
    };
    if let Some(unexpected) = map.keys().next() {
        return Err(ToolDispatchError::InvalidArguments(format!(
            "Unexpected argument `{unexpected}`"
        )));
    }
    Ok(())
}

fn parse_args<T: DeserializeOwned>(value: Value) -> Result<T, ToolDispatchError> {
    serde_json::from_value(value)
        .map_err(|err| ToolDispatchError::InvalidArguments(format!("Invalid arguments: {err}")))
}

/// Ensures optional `label` fields on `WorkflowNodeInput` and `WorkflowLoopGroupInput`
/// default to `null` when omitted by an MCP caller.
fn normalize_workflow_graph_fields(args: &mut Value) {
    let Some(obj) = args.as_object_mut() else {
        return;
    };
    if let Some(items) = obj.get_mut("nodes").and_then(Value::as_array_mut) {
        for item in items {
            if let Some(node) = item.as_object_mut() {
                node.entry("label").or_insert(Value::Null);
            }
        }
    }
    if let Some(items) = obj.get_mut("loop_groups").and_then(Value::as_array_mut) {
        for item in items {
            if let Some(group) = item.as_object_mut() {
                group.entry("label").or_insert(Value::Null);
            }
        }
    }
}

fn map_ipc_success(data: IpcResponseData) -> CallToolResult {
    match data {
        IpcResponseData::ListProjects(resp) => to_tool_result(&resp),
        IpcResponseData::GetProject(resp) => to_tool_result(&resp),
        IpcResponseData::ListWorkflows(resp) => to_tool_result(&resp),
        IpcResponseData::CreateWorkflow(resp) => to_tool_result(&resp),
        IpcResponseData::UpdateWorkflow(resp) => to_tool_result(&resp),
        IpcResponseData::Authenticate(resp) => to_tool_result(&resp),
    }
}

fn to_tool_result<T: Serialize>(value: &T) -> CallToolResult {
    match serde_json::to_value(value)
        .and_then(|v| CallToolResult::success_json(v).map_err(serde::ser::Error::custom))
    {
        Ok(result) => result,
        Err(err) => CallToolResult::error_text(format!("Failed to encode tool result: {err}")),
    }
}

fn map_ipc_error(err: IpcClientError) -> CallToolResult {
    CallToolResult::error_text(err.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::protocol::ToolContent;
    use klingkrunk_core::local_ipc::{IpcError, IpcErrorCode, ListProjectsResponse};
    use std::future::Future;
    use std::pin::Pin;
    use std::sync::Mutex;

    struct FakeIpcClient {
        calls: Mutex<Vec<IpcRequestPayload>>,
        next_result: Mutex<Result<IpcResponseData, IpcClientError>>,
    }

    impl FakeIpcClient {
        fn returning(result: Result<IpcResponseData, IpcClientError>) -> Self {
            Self {
                calls: Mutex::new(Vec::new()),
                next_result: Mutex::new(result),
            }
        }
    }

    impl IpcClient for FakeIpcClient {
        fn call<'a>(
            &'a self,
            payload: IpcRequestPayload,
        ) -> Pin<Box<dyn Future<Output = Result<IpcResponseData, IpcClientError>> + Send + 'a>>
        {
            self.calls.lock().unwrap().push(payload);
            let res = self.next_result.lock().unwrap().clone();
            Box::pin(async move { res })
        }
    }

    #[test]
    fn exposes_all_expected_tool_definitions() {
        let names: Vec<String> = list_tool_definitions()
            .into_iter()
            .map(|t| t.name)
            .collect();
        assert_eq!(
            names,
            vec![
                "list_projects",
                "get_project",
                "list_workflows",
                "create_workflow",
                "update_workflow",
            ]
        );
    }

    #[tokio::test]
    async fn rejects_unknown_tools_and_invalid_arguments() {
        let client =
            FakeIpcClient::returning(Ok(IpcResponseData::ListProjects(ListProjectsResponse {
                projects: Vec::new(),
            })));

        let unknown = dispatch_tool_call(
            &client,
            CallToolParams {
                name: "delete_everything".to_string(),
                arguments: None,
            },
        )
        .await
        .unwrap_err();
        assert_eq!(
            unknown,
            ToolDispatchError::UnknownTool("delete_everything".to_string())
        );

        let extra_arg = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_LIST_PROJECTS.to_string(),
                arguments: Some(json!({"unexpected": 1})),
            },
        )
        .await
        .unwrap_err();
        assert!(matches!(extra_arg, ToolDispatchError::InvalidArguments(_)));

        let missing_project_id = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_GET_PROJECT.to_string(),
                arguments: Some(json!({})),
            },
        )
        .await
        .unwrap_err();
        assert!(matches!(
            missing_project_id,
            ToolDispatchError::InvalidArguments(_)
        ));
        assert!(client.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn normalizes_omitted_step_labels_and_maps_ipc_errors_to_is_error() {
        let client = FakeIpcClient::returning(Err(IpcClientError::HostError(IpcError::new(
            IpcErrorCode::ApprovalRequired,
            "Secondary host approval denied",
        ))));

        let result = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_CREATE_WORKFLOW.to_string(),
                arguments: Some(json!({
                    "project_id": 1,
                    "name": "CI",
                    "branch_template": "feat/{key}",
                    "nodes": [
                        { "node_key": "start", "node_type": "start" },
                        { "node_key": "test", "node_type": "script", "command": "cargo test" },
                        { "node_key": "end", "node_type": "end" }
                    ],
                    "edges": [
                        { "source_node_key": "start", "event": "completed", "target_node_key": "test" },
                        { "source_node_key": "test", "event": "completed", "target_node_key": "end" }
                    ]
                })),
            },
        )
        .await
        .unwrap();

        assert!(result.is_error);
        match &result.content[0] {
            ToolContent::Text { text } => {
                assert!(text.contains("ApprovalRequired"));
                assert!(text.contains("Secondary host approval denied"));
            }
        }
        assert_eq!(client.calls.lock().unwrap().len(), 1);
    }
}
