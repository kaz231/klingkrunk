use crate::ipc_client::{IpcClient, IpcClientError};
use crate::protocol::{CallToolParams, CallToolResult, ToolDefinition};
use klingkrunk_core::local_ipc::{
    CreateWorkflowRequest, GetProjectRequest, IpcRequestPayload, IpcResponseData,
    ListProjectsRequest, ListWorkflowsRequest, UpdateWorkflowRequest,
};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::{Value, json};

pub const TOOL_PROJECTS_LIST: &str = "projects_list";
pub const TOOL_PROJECTS_GET: &str = "projects_get";
pub const TOOL_WORKFLOWS_LIST: &str = "workflows_list";
pub const TOOL_WORKFLOWS_CREATE: &str = "workflows_create";
pub const TOOL_WORKFLOWS_UPDATE: &str = "workflows_update";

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
            name: TOOL_PROJECTS_LIST.to_string(),
            description: "Enumerates all registered repositories and workspaces across the running desktop app. Returns a projects array containing id, name, path, issue_source, and orchestrator_model for each codebase. Pick projects_get if you already know a numeric project_id."
                .to_string(),
            input_schema: json!({
                "type": "object",
                "properties": {},
                "additionalProperties": false
            }),
        },
        ToolDefinition {
            name: TOOL_PROJECTS_GET.to_string(),
            description: "Fetches full configuration metadata for one repository looked up by project_id. Returns a project record (or null when absent) with jira_jql, github_connector_id, slack_connector_id, orchestrator_agent_id, and orchestrator_workflow_id. Call projects_list to discover available IDs, or workflows_list for pipelines."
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
            name: TOOL_WORKFLOWS_LIST.to_string(),
            description: "Inspects every automation pipeline configured under one project_id. Returns workflows entries holding id, name, is_default, branch_template, base_branch, nodes, edges, and loop_groups. Use projects_get for repo settings, or workflows_create / workflows_update to author graph edits."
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
            name: TOOL_WORKFLOWS_CREATE.to_string(),
            description: "Adds a brand-new CI/task flow onto a target project_id (governed by host scope and secondary approval policy). Returns the newly persisted workflow with assigned id, branch settings, and graph components. Switch to workflows_update when editing an existing workflow_id."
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
            name: TOOL_WORKFLOWS_UPDATE.to_string(),
            description: "Replaces the name, branch_template, base_branch, nodes, edges, or loop_groups of an existing pipeline by workflow_id (requires host confirmation). Yields the saved record including updated_at. Choose workflows_create to insert a fresh automation, or workflows_list to inspect current definitions first."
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
        TOOL_PROJECTS_LIST => {
            ensure_empty_object(&args_value)?;
            Ok(IpcRequestPayload::ListProjects(ListProjectsRequest {}))
        }
        TOOL_PROJECTS_GET => {
            let req: GetProjectRequest = parse_args(args_value)?;
            Ok(IpcRequestPayload::GetProject(req))
        }
        TOOL_WORKFLOWS_LIST => {
            let req: ListWorkflowsRequest = parse_args(args_value)?;
            Ok(IpcRequestPayload::ListWorkflows(req))
        }
        TOOL_WORKFLOWS_CREATE => {
            let mut normalized = args_value;
            normalize_workflow_graph_fields(&mut normalized);
            let req: CreateWorkflowRequest = parse_args(normalized)?;
            Ok(IpcRequestPayload::CreateWorkflow(req))
        }
        TOOL_WORKFLOWS_UPDATE => {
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
                "projects_list",
                "projects_get",
                "workflows_list",
                "workflows_create",
                "workflows_update",
            ]
        );
    }

    #[test]
    fn tool_descriptions_meet_length_and_distinctness_requirements() {
        use std::collections::HashSet;

        fn tokenize(text: &str) -> Vec<String> {
            text.split(|c: char| !c.is_alphanumeric() && c != '_')
                .filter(|w| !w.is_empty())
                .map(str::to_lowercase)
                .collect()
        }

        let tools = list_tool_definitions();
        for tool in &tools {
            let words = tokenize(&tool.description);
            assert!(
                words.len() >= 8,
                "tool {} description too short: {} words",
                tool.name,
                words.len()
            );
        }

        for i in 0..tools.len() {
            let words_a: HashSet<String> = tokenize(&tools[i].description).into_iter().collect();
            for j in (i + 1)..tools.len() {
                let words_b: HashSet<String> =
                    tokenize(&tools[j].description).into_iter().collect();
                let shared = words_a.intersection(&words_b).count();
                let min_len = words_a.len().min(words_b.len());
                let ratio = shared as f64 / min_len as f64;
                assert!(
                    ratio < 0.5,
                    "tools {} and {} share {:.1}% of words ({shared}/{min_len})",
                    tools[i].name,
                    tools[j].name,
                    ratio * 100.0
                );
            }
        }
    }

    #[test]
    fn maps_object_first_tool_names_to_ipc_payloads_and_rejects_legacy_names() {
        assert!(matches!(
            build_ipc_payload(TOOL_PROJECTS_LIST, None),
            Ok(IpcRequestPayload::ListProjects(_))
        ));
        assert!(matches!(
            build_ipc_payload(TOOL_PROJECTS_GET, Some(json!({ "project_id": 7 }))),
            Ok(IpcRequestPayload::GetProject(GetProjectRequest {
                project_id: 7
            }))
        ));
        assert!(matches!(
            build_ipc_payload(TOOL_WORKFLOWS_LIST, Some(json!({ "project_id": 7 }))),
            Ok(IpcRequestPayload::ListWorkflows(ListWorkflowsRequest {
                project_id: 7
            }))
        ));
        assert!(matches!(
            build_ipc_payload(
                TOOL_WORKFLOWS_CREATE,
                Some(json!({
                    "project_id": 7,
                    "name": "Flow",
                    "branch_template": "feat/{key}"
                }))
            ),
            Ok(IpcRequestPayload::CreateWorkflow(_))
        ));
        assert!(matches!(
            build_ipc_payload(
                TOOL_WORKFLOWS_UPDATE,
                Some(json!({
                    "workflow_id": 9,
                    "name": "Flow v2",
                    "branch_template": "feat/{key}"
                }))
            ),
            Ok(IpcRequestPayload::UpdateWorkflow(_))
        ));

        for legacy in [
            "list_projects",
            "get_project",
            "list_workflows",
            "create_workflow",
            "update_workflow",
        ] {
            assert_eq!(
                build_ipc_payload(legacy, None).unwrap_err(),
                ToolDispatchError::UnknownTool(legacy.to_string())
            );
        }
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
                name: TOOL_PROJECTS_LIST.to_string(),
                arguments: Some(json!({"unexpected": 1})),
            },
        )
        .await
        .unwrap_err();
        assert!(matches!(extra_arg, ToolDispatchError::InvalidArguments(_)));

        let missing_project_id = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_PROJECTS_GET.to_string(),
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
                name: TOOL_WORKFLOWS_CREATE.to_string(),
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
