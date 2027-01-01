use crate::ipc_client::IpcClient;
use crate::protocol::{CallToolParams, CallToolResult, ToolAnnotations, ToolDefinition};
use crate::tool_errors::{invalid_arguments_result, map_ipc_error, not_found_result};
use crate::tool_schemas::{
    project_id_input_schema, projects_get_output_schema, projects_list_input_schema,
    projects_list_output_schema, workflow_edge_input_schema, workflow_id_input_schema,
    workflow_loop_group_input_schema, workflow_mutation_input_schema, workflow_node_input_schema,
    workflow_response_output_schema, workflows_list_input_schema, workflows_list_output_schema,
};
use crate::tool_views::{
    ListLimit, PositiveId, ProjectsFilter, SearchQuery, WorkflowsFilter,
    build_projects_list_result, build_workflows_list_result,
};
use klingkrunk_core::domains::issues::IssueHosting;
use klingkrunk_core::local_ipc::{
    CreateWorkflowRequest, GetProjectRequest, GetWorkflowRequest, IpcRequestPayload,
    IpcResponseData, ListProjectsRequest, ListWorkflowsRequest, UpdateWorkflowRequest,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const TOOL_PROJECTS_LIST: &str = "projects_list";
pub const TOOL_PROJECTS_GET: &str = "projects_get";
pub const TOOL_WORKFLOWS_LIST: &str = "workflows_list";
pub const TOOL_WORKFLOWS_GET: &str = "workflows_get";
pub const TOOL_WORKFLOWS_CREATE: &str = "workflows_create";
pub const TOOL_WORKFLOWS_UPDATE: &str = "workflows_update";

pub const ALL_TOOL_NAMES: &[&str] = &[
    TOOL_PROJECTS_LIST,
    TOOL_PROJECTS_GET,
    TOOL_WORKFLOWS_LIST,
    TOOL_WORKFLOWS_GET,
    TOOL_WORKFLOWS_CREATE,
    TOOL_WORKFLOWS_UPDATE,
];

/// Errors raised before executing a tool against the local IPC host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolDispatchError {
    UnknownTool(String),
}

/// Returns the static catalog of MCP tools exposed by the KlingKrunk server.
pub fn list_tool_definitions() -> Vec<ToolDefinition> {
    let node_schema = workflow_node_input_schema();
    let edge_schema = workflow_edge_input_schema();
    let loop_group_schema = workflow_loop_group_input_schema();
    let workflow_output_schema = workflow_response_output_schema();
    vec![
        ToolDefinition {
            name: TOOL_PROJECTS_LIST.to_string(),
            description: "Lists registered repositories with optional query or issue_source filters, returning concise summary fields (id, name, path, issue_source, orchestrator_model) capped at 20 results by default (max 100) alongside total_count and truncated flags. Call projects_get for full repository configuration."
                .to_string(),
            input_schema: projects_list_input_schema(),
            output_schema: projects_list_output_schema(),
            annotations: ToolAnnotations::read_only(),
        },
        ToolDefinition {
            name: TOOL_PROJECTS_GET.to_string(),
            description: "Fetches full configuration metadata for one repository looked up by project_id, including jira_jql, github_connector_id, slack_connector_id, orchestrator_agent_id, and orchestrator_workflow_id. Returns an actionable error when absent; call projects_list first to discover valid repository IDs."
                .to_string(),
            input_schema: project_id_input_schema(),
            output_schema: projects_get_output_schema(),
            annotations: ToolAnnotations::read_only(),
        },
        ToolDefinition {
            name: TOOL_WORKFLOWS_LIST.to_string(),
            description: "Enumerates automation pipelines under one project_id with optional query and is_default filters, returning concise summaries (node_count, edge_count, loop_group_count without graph arrays) capped at 20 entries by default (max 100). Call workflows_get with a workflow_id to inspect full graph details."
                .to_string(),
            input_schema: workflows_list_input_schema(),
            output_schema: workflows_list_output_schema(),
            annotations: ToolAnnotations::read_only(),
        },
        ToolDefinition {
            name: TOOL_WORKFLOWS_GET.to_string(),
            description: "Loads the complete graph definition for one workflow_id including all nodes, edges, loop_groups, and node configs. Prefer workflows_list for browsing summaries first, or workflows_update after reading to submit graph revisions."
                .to_string(),
            input_schema: workflow_id_input_schema(),
            output_schema: workflow_output_schema.clone(),
            annotations: ToolAnnotations::read_only(),
        },
        ToolDefinition {
            name: TOOL_WORKFLOWS_CREATE.to_string(),
            description: "Adds a brand-new CI/task flow onto a target project_id (governed by host scope and secondary approval policy). Returns the newly persisted workflow with assigned id, branch settings, and graph components. Switch to workflows_update when editing an existing workflow_id."
                .to_string(),
            input_schema: workflow_mutation_input_schema(
                "project_id",
                "Target project ID (for example: 1).",
                &node_schema,
                &edge_schema,
                &loop_group_schema,
            ),
            output_schema: workflow_output_schema.clone(),
            annotations: ToolAnnotations::create(),
        },
        ToolDefinition {
            name: TOOL_WORKFLOWS_UPDATE.to_string(),
            description: "Replaces the name, branch_template, base_branch, nodes, edges, or loop_groups of an existing pipeline by workflow_id (requires host confirmation). Yields the saved record including updated_at. Choose workflows_create to insert a fresh automation, or workflows_get to inspect current definitions first."
                .to_string(),
            input_schema: workflow_mutation_input_schema(
                "workflow_id",
                "Existing workflow ID to update (for example: 42).",
                &node_schema,
                &edge_schema,
                &loop_group_schema,
            ),
            output_schema: workflow_output_schema,
            annotations: ToolAnnotations::destructive_update(),
        },
    ]
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectsListArgs {
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    issue_source: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectsGetArgs {
    project_id: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowsListArgs {
    project_id: i64,
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    is_default: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowsGetArgs {
    workflow_id: i64,
}

enum ToolView {
    ProjectsList(ProjectsFilter),
    ProjectsGet { project_id: i64 },
    WorkflowsList(WorkflowsFilter),
    WorkflowsGet { workflow_id: i64 },
    Passthrough,
}

struct PreparedToolCall {
    payload: IpcRequestPayload,
    view: ToolView,
}

/// Validates tool arguments and executes the corresponding local IPC call.
pub async fn dispatch_tool_call(
    ipc_client: &dyn IpcClient,
    params: CallToolParams,
) -> Result<CallToolResult, ToolDispatchError> {
    if !is_known_tool(&params.name) {
        return Err(ToolDispatchError::UnknownTool(params.name));
    }

    let prepared = match prepare_tool_call(&params.name, params.arguments) {
        Ok(prepared) => prepared,
        Err(detail) => return Ok(invalid_arguments_result(&params.name, &detail)),
    };

    match ipc_client.call(prepared.payload).await {
        Ok(data) => Ok(map_ipc_success(data, prepared.view)),
        Err(err) => Ok(map_ipc_error(&params.name, err)),
    }
}

fn is_known_tool(name: &str) -> bool {
    ALL_TOOL_NAMES.contains(&name)
}

#[cfg(test)]
fn build_ipc_payload(name: &str, arguments: Option<Value>) -> Result<IpcRequestPayload, String> {
    if !is_known_tool(name) {
        return Err(format!("Unknown tool: {name}"));
    }
    prepare_tool_call(name, arguments).map(|prepared| prepared.payload)
}

fn prepare_tool_call(name: &str, arguments: Option<Value>) -> Result<PreparedToolCall, String> {
    let args_value = normalize_tool_arguments(arguments)?;

    match name {
        TOOL_PROJECTS_LIST => {
            let args: ProjectsListArgs = parse_args(args_value)?;
            let filter = ProjectsFilter {
                limit: ListLimit::parse(args.limit)?,
                query: SearchQuery::from_optional(args.query),
                issue_source: args
                    .issue_source
                    .as_deref()
                    .map(IssueHosting::parse)
                    .transpose()?,
            };
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::ListProjects(ListProjectsRequest {}),
                view: ToolView::ProjectsList(filter),
            })
        }
        TOOL_PROJECTS_GET => {
            let args: ProjectsGetArgs = parse_args(args_value)?;
            let project_id = PositiveId::parse("project_id", args.project_id)?.get();
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::GetProject(GetProjectRequest { project_id }),
                view: ToolView::ProjectsGet { project_id },
            })
        }
        TOOL_WORKFLOWS_LIST => {
            let args: WorkflowsListArgs = parse_args(args_value)?;
            let project_id = PositiveId::parse("project_id", args.project_id)?.get();
            let filter = WorkflowsFilter {
                limit: ListLimit::parse(args.limit)?,
                query: SearchQuery::from_optional(args.query),
                is_default: args.is_default,
            };
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::ListWorkflows(ListWorkflowsRequest { project_id }),
                view: ToolView::WorkflowsList(filter),
            })
        }
        TOOL_WORKFLOWS_GET => {
            let args: WorkflowsGetArgs = parse_args(args_value)?;
            let workflow_id = PositiveId::parse("workflow_id", args.workflow_id)?.get();
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::GetWorkflow(GetWorkflowRequest { workflow_id }),
                view: ToolView::WorkflowsGet { workflow_id },
            })
        }
        TOOL_WORKFLOWS_CREATE => {
            let mut normalized = args_value;
            normalize_workflow_graph_fields(&mut normalized);
            let req: CreateWorkflowRequest = parse_args(normalized)?;
            PositiveId::parse("project_id", req.project_id)?;
            validate_non_empty_field("name", &req.name)?;
            validate_non_empty_field("branch_template", &req.branch_template)?;
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::CreateWorkflow(req),
                view: ToolView::Passthrough,
            })
        }
        TOOL_WORKFLOWS_UPDATE => {
            let mut normalized = args_value;
            normalize_workflow_graph_fields(&mut normalized);
            let req: UpdateWorkflowRequest = parse_args(normalized)?;
            PositiveId::parse("workflow_id", req.workflow_id)?;
            validate_non_empty_field("name", &req.name)?;
            validate_non_empty_field("branch_template", &req.branch_template)?;
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::UpdateWorkflow(req),
                view: ToolView::Passthrough,
            })
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

fn normalize_tool_arguments(arguments: Option<Value>) -> Result<Value, String> {
    match arguments {
        None | Some(Value::Null) => Ok(Value::Object(Default::default())),
        Some(val @ Value::Object(_)) => Ok(val),
        Some(_) => Err("Tool `arguments` must be a JSON object".to_string()),
    }
}

fn validate_non_empty_field(field: &str, value: &str) -> Result<(), String> {
    if value.trim().is_empty() {
        return Err(format!("`{field}` must be a non-empty string"));
    }
    Ok(())
}

fn parse_args<T: DeserializeOwned>(value: Value) -> Result<T, String> {
    serde_json::from_value(value).map_err(|err| err.to_string())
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

fn map_ipc_success(data: IpcResponseData, view: ToolView) -> CallToolResult {
    match (data, view) {
        (IpcResponseData::ListProjects(resp), ToolView::ProjectsList(filter)) => {
            to_tool_result(&build_projects_list_result(resp.projects, &filter))
        }
        (IpcResponseData::GetProject(resp), ToolView::ProjectsGet { project_id }) => {
            match resp.project {
                Some(project) => to_tool_result(&json!({ "project": project })),
                None => not_found_result(TOOL_PROJECTS_GET, project_id),
            }
        }
        (IpcResponseData::ListWorkflows(resp), ToolView::WorkflowsList(filter)) => {
            to_tool_result(&build_workflows_list_result(resp.workflows, &filter))
        }
        (IpcResponseData::GetWorkflow(resp), ToolView::WorkflowsGet { workflow_id }) => {
            match resp.workflow {
                Some(workflow) => to_tool_result(&json!({ "workflow": workflow })),
                None => not_found_result(TOOL_WORKFLOWS_GET, workflow_id),
            }
        }
        (IpcResponseData::ListProjects(resp), _) => to_tool_result(&resp),
        (IpcResponseData::GetProject(resp), _) => to_tool_result(&resp),
        (IpcResponseData::ListWorkflows(resp), _) => to_tool_result(&resp),
        (IpcResponseData::GetWorkflow(resp), _) => to_tool_result(&resp),
        (IpcResponseData::CreateWorkflow(resp), _) => to_tool_result(&resp),
        (IpcResponseData::UpdateWorkflow(resp), _) => to_tool_result(&resp),
        (IpcResponseData::Authenticate(resp), _) => to_tool_result(&resp),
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc_client::IpcClientError;
    use crate::protocol::ToolContent;
    use crate::tool_schemas::{
        workflow_edge_input_schema, workflow_loop_group_input_schema, workflow_node_input_schema,
    };
    use crate::tool_views::DEFAULT_LIST_LIMIT;
    use klingkrunk_core::domains::connectors::github::ALLOWED_TOOLS as ALLOWED_GITHUB_MCP_TOOLS;
    use klingkrunk_core::domains::issues::{ISSUE_HOSTING_GITHUB, ISSUE_HOSTING_JIRA};
    use klingkrunk_core::domains::projects::Project;
    use klingkrunk_core::domains::workflows::{
        VALID_ISSUE_UPDATE_CONDITIONS, Workflow, WorkflowEdge, WorkflowLoopGroup, WorkflowNode,
        WorkflowNodeEvent, WorkflowNodeType,
    };
    use klingkrunk_core::local_ipc::{
        CreateWorkflowResponse, GetProjectResponse, GetWorkflowResponse, IpcError, IpcErrorCode,
        ListProjectsResponse, ListWorkflowsResponse, UpdateWorkflowResponse,
    };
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
                "workflows_get",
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
            build_ipc_payload(
                TOOL_PROJECTS_LIST,
                Some(json!({ "limit": 5, "query": "demo", "issue_source": "github" }))
            ),
            Ok(IpcRequestPayload::ListProjects(_))
        ));
        assert!(matches!(
            build_ipc_payload(TOOL_PROJECTS_GET, Some(json!({ "project_id": 7 }))),
            Ok(IpcRequestPayload::GetProject(GetProjectRequest {
                project_id: 7
            }))
        ));
        assert!(matches!(
            build_ipc_payload(
                TOOL_WORKFLOWS_LIST,
                Some(json!({ "project_id": 7, "limit": 10, "is_default": true }))
            ),
            Ok(IpcRequestPayload::ListWorkflows(ListWorkflowsRequest {
                project_id: 7
            }))
        ));
        assert!(matches!(
            build_ipc_payload(TOOL_WORKFLOWS_GET, Some(json!({ "workflow_id": 9 }))),
            Ok(IpcRequestPayload::GetWorkflow(GetWorkflowRequest {
                workflow_id: 9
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
            "get_workflow",
            "create_workflow",
            "update_workflow",
        ] {
            assert_eq!(
                build_ipc_payload(legacy, None).unwrap_err(),
                format!("Unknown tool: {legacy}")
            );
        }
    }

    #[tokio::test]
    async fn rejects_unknown_tools_and_returns_actionable_is_error_for_invalid_arguments() {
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

        let invalid_cases = vec![
            (
                TOOL_PROJECTS_LIST,
                Some(json!({"unexpected": 1})),
                "Example:",
            ),
            (TOOL_PROJECTS_LIST, Some(json!({"limit": 0})), "1 and 100"),
            (TOOL_PROJECTS_LIST, Some(json!({"limit": 101})), "1 and 100"),
            (
                TOOL_PROJECTS_LIST,
                Some(json!({"issue_source": "linear"})),
                "github",
            ),
            (TOOL_PROJECTS_GET, Some(json!({})), "projects_list"),
            (
                TOOL_PROJECTS_GET,
                Some(json!({"project_id": 0})),
                "Example:",
            ),
            (
                TOOL_WORKFLOWS_LIST,
                Some(json!({"project_id": -1})),
                "Example:",
            ),
            (
                TOOL_WORKFLOWS_GET,
                Some(json!({"workflow_id": 0})),
                "workflows_list",
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                Some(json!({"project_id": 1, "name": "   ", "branch_template": "feat/{key}"})),
                "Example:",
            ),
            (TOOL_PROJECTS_GET, Some(json!(["bad"])), "JSON object"),
        ];

        for (tool_name, args, expected_snippet) in invalid_cases {
            let res = dispatch_tool_call(
                &client,
                CallToolParams {
                    name: tool_name.to_string(),
                    arguments: args,
                },
            )
            .await
            .expect("validation error should return CallToolResult with isError: true");
            assert!(res.is_error, "expected is_error for {tool_name}");
            let ToolContent::Text { text } = &res.content[0];
            assert!(
                text.contains(expected_snippet),
                "expected `{expected_snippet}` in `{text}`"
            );
            assert!(text.contains("Example:"), "expected example in `{text}`");
        }
        assert!(client.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn returns_actionable_is_error_when_project_or_workflow_not_found() {
        let missing_project_client =
            FakeIpcClient::returning(Ok(IpcResponseData::GetProject(GetProjectResponse {
                project: None,
            })));
        let proj_res = dispatch_tool_call(
            &missing_project_client,
            CallToolParams {
                name: TOOL_PROJECTS_GET.to_string(),
                arguments: Some(json!({ "project_id": 404 })),
            },
        )
        .await
        .unwrap();
        assert!(proj_res.is_error);
        let ToolContent::Text { text: proj_text } = &proj_res.content[0];
        assert!(proj_text.contains("404"));
        assert!(proj_text.contains("projects_list"));
        assert!(proj_text.contains("project_id"));

        let missing_wf_client =
            FakeIpcClient::returning(Ok(IpcResponseData::GetWorkflow(GetWorkflowResponse {
                workflow: None,
            })));
        let wf_res = dispatch_tool_call(
            &missing_wf_client,
            CallToolParams {
                name: TOOL_WORKFLOWS_GET.to_string(),
                arguments: Some(json!({ "workflow_id": 999 })),
            },
        )
        .await
        .unwrap();
        assert!(wf_res.is_error);
        let ToolContent::Text { text: wf_text } = &wf_res.content[0];
        assert!(wf_text.contains("999"));
        assert!(wf_text.contains("workflows_list"));
    }

    #[tokio::test]
    async fn maps_all_ipc_client_error_variants_to_actionable_messages() {
        let cases = vec![
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::HostUnavailable("socket missing".to_string()),
                "Start the KlingKrunk desktop app",
            ),
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::SessionInvalid("bad perms".to_string()),
                "mcp-session.json",
            ),
            (
                TOOL_WORKFLOWS_LIST,
                IpcClientError::Transport("timeout".to_string()),
                "limit",
            ),
            (
                TOOL_WORKFLOWS_LIST,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::NotFound,
                    "Project 77 not found",
                )),
                "projects_list",
            ),
            (
                TOOL_WORKFLOWS_UPDATE,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::NotFound,
                    "Workflow 88 not found",
                )),
                "workflows_list",
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::ApprovalRequired,
                    "Secondary host approval denied",
                )),
                "Avoid privileged",
            ),
            (
                TOOL_PROJECTS_GET,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::Forbidden,
                    "Outside allowed root",
                )),
                "projects_list",
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::InvalidInput,
                    "Missing end node",
                )),
                "Example:",
            ),
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::RateLimited,
                    "Too many requests",
                )),
                "Wait briefly",
            ),
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::HostError(IpcError::new(IpcErrorCode::Unauthorized, "Bad token")),
                "reconnects",
            ),
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::ProtocolVersionMismatch,
                    "Version 99",
                )),
                "matching builds",
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                IpcClientError::HostError(IpcError::new(IpcErrorCode::FrameTooLarge, "Too big")),
                "Reduce the request payload size",
            ),
            (
                TOOL_PROJECTS_GET,
                IpcClientError::HostError(IpcError::new(IpcErrorCode::InternalError, "DB busy")),
                "KlingKrunk desktop app",
            ),
        ];

        for (tool_name, err, expected_guidance) in cases {
            let client = FakeIpcClient::returning(Err(err));
            let args = match tool_name {
                TOOL_PROJECTS_LIST => Some(json!({})),
                TOOL_PROJECTS_GET | TOOL_WORKFLOWS_LIST => Some(json!({ "project_id": 1 })),
                TOOL_WORKFLOWS_CREATE => Some(json!({
                    "project_id": 1,
                    "name": "CI",
                    "branch_template": "feat/{key}"
                })),
                TOOL_WORKFLOWS_UPDATE => Some(json!({
                    "workflow_id": 1,
                    "name": "CI",
                    "branch_template": "feat/{key}"
                })),
                _ => unreachable!(),
            };
            let res = dispatch_tool_call(
                &client,
                CallToolParams {
                    name: tool_name.to_string(),
                    arguments: args,
                },
            )
            .await
            .unwrap();
            assert!(res.is_error);
            let ToolContent::Text { text } = &res.content[0];
            assert!(
                text.to_lowercase()
                    .contains(&expected_guidance.to_lowercase()),
                "expected `{expected_guidance}` in `{text}`"
            );
        }
    }

    #[tokio::test]
    async fn workflows_list_caps_and_summarizes_while_workflows_get_returns_full_graph() {
        let workflows: Vec<Workflow> = (1..=25)
            .map(|id| Workflow {
                id,
                project_id: 1,
                name: format!("Workflow {id}"),
                is_default: id == 1,
                branch_template: "feat/{key}".to_string(),
                base_branch: Some("main".to_string()),
                nodes: Vec::new(),
                edges: Vec::new(),
                loop_groups: Vec::new(),
                updated_at: "2026-12-29T00:00:00Z".to_string(),
                created_at: "2026-12-29T00:00:00Z".to_string(),
            })
            .collect();

        let list_client =
            FakeIpcClient::returning(Ok(IpcResponseData::ListWorkflows(ListWorkflowsResponse {
                workflows: workflows.clone(),
            })));
        let list_res = dispatch_tool_call(
            &list_client,
            CallToolParams {
                name: TOOL_WORKFLOWS_LIST.to_string(),
                arguments: Some(json!({ "project_id": 1 })),
            },
        )
        .await
        .unwrap();
        assert!(!list_res.is_error);
        let structured = list_res.structured_content.unwrap();
        assert_eq!(structured["total_count"], 25);
        assert_eq!(structured["returned_count"], 20);
        assert_eq!(structured["truncated"], true);
        assert!(structured["workflows"][0].get("nodes").is_none());
        assert_eq!(structured["workflows"][0]["node_count"], 0);

        let get_client =
            FakeIpcClient::returning(Ok(IpcResponseData::GetWorkflow(GetWorkflowResponse {
                workflow: Some(workflows[0].clone()),
            })));
        let get_res = dispatch_tool_call(
            &get_client,
            CallToolParams {
                name: TOOL_WORKFLOWS_GET.to_string(),
                arguments: Some(json!({ "workflow_id": 1 })),
            },
        )
        .await
        .unwrap();
        assert!(!get_res.is_error);
        let wf = &get_res.structured_content.unwrap()["workflow"];
        assert!(wf.get("nodes").is_some());
        assert!(wf.get("edges").is_some());
        assert!(wf.get("loop_groups").is_some());
    }

    #[tokio::test]
    async fn projects_list_caps_filters_and_returns_concise_summaries() {
        let projects: Vec<Project> = (1..=25)
            .map(|id| Project {
                id,
                name: format!("Repo {id:02}"),
                path: format!("/tmp/repo-{id:02}"),
                issue_source: if id % 2 == 0 {
                    ISSUE_HOSTING_JIRA.to_string()
                } else {
                    ISSUE_HOSTING_GITHUB.to_string()
                },
                jira_jql: Some("project = KK".to_string()),
                github_connector_id: Some("gh-1".to_string()),
                slack_connector_id: Some("sl-1".to_string()),
                orchestrator_agent_id: "claude".to_string(),
                orchestrator_model: "sonnet".to_string(),
                orchestrator_workflow_id: Some(1),
                updated_at: "2026-12-29T00:00:00Z".to_string(),
                created_at: "2026-12-29T00:00:00Z".to_string(),
            })
            .collect();

        let client =
            FakeIpcClient::returning(Ok(IpcResponseData::ListProjects(ListProjectsResponse {
                projects,
            })));

        let default_res = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_PROJECTS_LIST.to_string(),
                arguments: Some(json!({})),
            },
        )
        .await
        .unwrap();
        assert!(!default_res.is_error);
        let structured = default_res.structured_content.unwrap();
        assert_eq!(structured["total_count"], 25);
        assert_eq!(structured["returned_count"], DEFAULT_LIST_LIMIT);
        assert_eq!(structured["truncated"], true);
        assert!(structured["projects"][0].get("jira_jql").is_none());

        let filtered_res = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_PROJECTS_LIST.to_string(),
                arguments: Some(json!({
                    "issue_source": ISSUE_HOSTING_JIRA,
                    "query": "repo 0",
                    "limit": 2
                })),
            },
        )
        .await
        .unwrap();
        assert!(!filtered_res.is_error);
        let filtered = filtered_res.structured_content.unwrap();
        assert_eq!(filtered["total_count"], 4);
        assert_eq!(filtered["returned_count"], 2);
        assert_eq!(filtered["truncated"], true);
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

    fn schema_includes_type(schema: &Value, expected: &str) -> bool {
        match schema.get("type") {
            Some(Value::String(ty)) => ty == expected,
            Some(Value::Array(types)) => types.iter().any(|ty| ty.as_str() == Some(expected)),
            _ => false,
        }
    }

    fn assert_strict_schema_node(schema: &Value, path: &str) {
        if schema_includes_type(schema, "object") {
            let props = schema
                .get("properties")
                .and_then(Value::as_object)
                .unwrap_or_else(|| panic!("object schema at {path} is missing `properties`"));

            assert_eq!(
                schema.get("additionalProperties"),
                Some(&Value::Bool(false)),
                "object schema at {path} must set `additionalProperties: false`"
            );

            let required = schema
                .get("required")
                .and_then(Value::as_array)
                .unwrap_or_else(|| panic!("object schema at {path} is missing `required` array"));
            for req in required {
                let req_name = req
                    .as_str()
                    .unwrap_or_else(|| panic!("non-string required entry at {path}: {req}"));
                assert!(
                    props.contains_key(req_name),
                    "required field `{req_name}` at {path} is absent from `properties`"
                );
            }

            for (prop_name, prop_schema) in props {
                let prop_path = format!("{path}.{prop_name}");
                let desc = prop_schema
                    .get("description")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .unwrap_or("");
                assert!(
                    !desc.is_empty(),
                    "property `{prop_path}` is missing a non-empty `description`"
                );
                assert!(
                    desc.contains("for example:"),
                    "property `{prop_path}` description should include an example value: {desc}"
                );
                assert_strict_schema_node(prop_schema, &prop_path);
            }
        }

        if schema_includes_type(schema, "array") {
            let items = schema
                .get("items")
                .unwrap_or_else(|| panic!("array schema at {path} is missing `items`"));
            assert_strict_schema_node(items, &format!("{path}[]"));
        }
    }

    #[test]
    fn all_tool_schemas_enforce_strict_objects_properties_and_descriptions() {
        for tool in list_tool_definitions() {
            assert_strict_schema_node(&tool.input_schema, &format!("{}.inputSchema", tool.name));
            assert_strict_schema_node(&tool.output_schema, &format!("{}.outputSchema", tool.name));
        }
    }

    #[test]
    fn tool_annotations_match_mcp_behavioral_contracts() {
        let tools = list_tool_definitions();
        let find = |name: &str| {
            tools
                .iter()
                .find(|t| t.name == name)
                .unwrap_or_else(|| panic!("missing tool {name}"))
        };

        for read_only_name in [
            TOOL_PROJECTS_LIST,
            TOOL_PROJECTS_GET,
            TOOL_WORKFLOWS_LIST,
            TOOL_WORKFLOWS_GET,
        ] {
            let ann = find(read_only_name).annotations;
            assert_eq!(
                ann,
                ToolAnnotations {
                    read_only_hint: true,
                    destructive_hint: false,
                    idempotent_hint: true,
                    open_world_hint: false,
                },
                "unexpected annotations on {read_only_name}"
            );
        }

        assert_eq!(
            find(TOOL_WORKFLOWS_CREATE).annotations,
            ToolAnnotations {
                read_only_hint: false,
                destructive_hint: false,
                idempotent_hint: false,
                open_world_hint: false,
            }
        );

        assert_eq!(
            find(TOOL_WORKFLOWS_UPDATE).annotations,
            ToolAnnotations {
                read_only_hint: false,
                destructive_hint: true,
                idempotent_hint: true,
                open_world_hint: false,
            }
        );
    }

    #[test]
    fn workflow_node_schema_lists_all_node_types_events_and_twelve_configs() {
        let node_schema = workflow_node_input_schema();
        let node_props = node_schema["properties"].as_object().unwrap();

        let schema_node_types: Vec<&str> = node_props["node_type"]["enum"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        let expected_node_types: Vec<&str> =
            WorkflowNodeType::ALL.iter().map(|t| t.as_str()).collect();
        assert_eq!(schema_node_types, expected_node_types);

        let expected_configs = [
            "start_config",
            "end_config",
            "config",
            "github_config",
            "commit_push_config",
            "create_pr_config",
            "update_pr_description_config",
            "js_script_config",
            "js_install_config",
            "makefile_config",
            "slack_notification",
            "issue_update",
        ];
        for cfg_key in expected_configs {
            let cfg_schema = &node_props[cfg_key];
            assert_strict_schema_node(cfg_schema, &format!("node.{cfg_key}"));
        }

        let schema_github_tools: Vec<&str> =
            node_props["github_config"]["properties"]["tool"]["enum"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap())
                .collect();
        assert_eq!(schema_github_tools, ALLOWED_GITHUB_MCP_TOOLS);

        let schema_issue_conditions: Vec<&str> =
            node_props["issue_update"]["properties"]["status_condition"]["enum"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap())
                .collect();
        assert_eq!(schema_issue_conditions, VALID_ISSUE_UPDATE_CONDITIONS);

        let edge_schema = workflow_edge_input_schema();
        let schema_events: Vec<&str> = edge_schema["properties"]["event"]["enum"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        let expected_events: Vec<&str> =
            WorkflowNodeEvent::ALL.iter().map(|e| e.as_str()).collect();
        assert_eq!(schema_events, expected_events);

        assert_strict_schema_node(&edge_schema, "edge");
        assert_strict_schema_node(&workflow_loop_group_input_schema(), "loop_group");
    }

    #[test]
    fn all_documented_node_configs_deserialize_and_validate() {
        use klingkrunk_core::domains::workflows::validate_workflow_inputs;

        let payload = json!({
            "project_id": 1,
            "name": "Full Coverage Workflow",
            "branch_template": "feat/{key}",
            "nodes": [
                { "node_key": "start", "node_type": "start", "start_config": {} },
                { "node_key": "install", "node_type": "js_install", "js_install_config": { "package_manager": "pnpm" } },
                { "node_key": "js_test", "node_type": "js_script", "js_script_config": { "package_manager": "npm", "script": "test" } },
                { "node_key": "make_lint", "node_type": "makefile", "makefile_config": { "target": "lint" } },
                { "node_key": "script_check", "node_type": "script", "command": "cargo test", "loop_group_key": "fix_loop" },
                {
                    "node_key": "agent_fix",
                    "node_type": "ai_agent",
                    "loop_group_key": "fix_loop",
                    "config": {
                        "agent": "claude",
                        "model": "sonnet",
                        "effort": "medium",
                        "permission_mode": "acceptEdits",
                        "interactive": false,
                        "prompt": "Fix any failing checks."
                    }
                },
                {
                    "node_key": "commit",
                    "node_type": "commit_push",
                    "commit_push_config": {
                        "message_template": "{task.key}: {ai_summary}",
                        "agent": "claude"
                    }
                },
                {
                    "node_key": "create_pr",
                    "node_type": "create_pull_request",
                    "create_pr_config": {
                        "custom_template": "## Summary\n{summary}",
                        "agent": "claude"
                    }
                },
                {
                    "node_key": "update_pr",
                    "node_type": "update_pr_description",
                    "update_pr_description_config": {
                        "agent": "claude"
                    }
                },
                {
                    "node_key": "gh_comment",
                    "node_type": "github_mcp",
                    "github_config": {
                        "tool": "add_issue_comment",
                        "issue_number": 42,
                        "body": "Automated checks complete."
                    }
                },
                {
                    "node_key": "mark_review",
                    "node_type": "issue_update",
                    "issue_update": {
                        "status": "In review"
                    }
                },
                {
                    "node_key": "notify",
                    "node_type": "slack_notification",
                    "slack_notification": {
                        "channel_id": "C0123456789",
                        "message_template": "Done for {task.key}"
                    }
                },
                { "node_key": "end", "node_type": "end", "end_config": {} }
            ],
            "edges": [
                { "source_node_key": "start", "event": "completed", "target_node_key": "install" },
                { "source_node_key": "install", "event": "completed", "target_node_key": "js_test" },
                { "source_node_key": "js_test", "event": "completed", "target_node_key": "make_lint" },
                { "source_node_key": "make_lint", "event": "completed", "target_node_key": "script_check" },
                { "source_node_key": "script_check", "event": "failed", "target_node_key": "agent_fix" },
                { "source_node_key": "agent_fix", "event": "completed", "target_node_key": "script_check" },
                { "source_node_key": "script_check", "event": "completed", "target_node_key": "commit" },
                { "source_node_key": "commit", "event": "completed", "target_node_key": "create_pr" },
                { "source_node_key": "create_pr", "event": "completed", "target_node_key": "update_pr" },
                { "source_node_key": "update_pr", "event": "completed", "target_node_key": "gh_comment" },
                { "source_node_key": "gh_comment", "event": "completed", "target_node_key": "mark_review" },
                { "source_node_key": "mark_review", "event": "completed", "target_node_key": "notify" },
                { "source_node_key": "notify", "event": "completed", "target_node_key": "end" }
            ],
            "loop_groups": [
                {
                    "group_key": "fix_loop",
                    "iteration_limit": 2,
                    "entry_node_key": "script_check"
                }
            ]
        });

        let ipc_payload = build_ipc_payload(TOOL_WORKFLOWS_CREATE, Some(payload)).unwrap();
        let IpcRequestPayload::CreateWorkflow(req) = ipc_payload else {
            panic!("expected CreateWorkflow payload");
        };
        validate_workflow_inputs(&req.name, &req.branch_template, &req.graph())
            .expect("workflow with all 13 node types and 12 configs should validate");
    }

    fn json_type_name(value: &Value) -> &'static str {
        match value {
            Value::Null => "null",
            Value::Bool(_) => "boolean",
            Value::Number(n) if n.is_i64() || n.is_u64() => "integer",
            Value::Number(_) => "number",
            Value::String(_) => "string",
            Value::Array(_) => "array",
            Value::Object(_) => "object",
        }
    }

    fn assert_value_matches_schema(value: &Value, schema: &Value, path: &str) {
        let actual_type = json_type_name(value);
        assert!(
            schema_includes_type(schema, actual_type),
            "at {path}: expected schema type {:?}, got {actual_type} ({value})",
            schema.get("type")
        );

        if value.is_null() {
            return;
        }

        if let Some(allowed) = schema.get("enum").and_then(Value::as_array) {
            assert!(
                allowed.contains(value),
                "at {path}: value {value} not in enum {allowed:?}"
            );
        }

        if let Some(min) = schema.get("minimum").and_then(Value::as_i64)
            && let Some(num) = value.as_i64()
        {
            assert!(num >= min, "at {path}: value {num} < minimum {min}");
        }

        if let Some(obj) = value.as_object() {
            let props = schema["properties"]
                .as_object()
                .unwrap_or_else(|| panic!("at {path}: object schema missing properties"));
            let required = schema["required"]
                .as_array()
                .unwrap_or_else(|| panic!("at {path}: object schema missing required"));

            for req in required {
                let key = req.as_str().unwrap();
                assert!(
                    obj.contains_key(key),
                    "at {path}: missing required key `{key}` in {obj:?}"
                );
            }

            if schema.get("additionalProperties") == Some(&Value::Bool(false)) {
                for key in obj.keys() {
                    assert!(
                        props.contains_key(key),
                        "at {path}: unexpected additional property `{key}`"
                    );
                }
            }

            for (key, prop_schema) in props {
                if let Some(child) = obj.get(key) {
                    assert_value_matches_schema(child, prop_schema, &format!("{path}.{key}"));
                }
            }
        }

        if let Some(items) = value.as_array() {
            let item_schema = &schema["items"];
            for (idx, item) in items.iter().enumerate() {
                assert_value_matches_schema(item, item_schema, &format!("{path}[{idx}]"));
            }
        }
    }

    #[tokio::test]
    async fn all_tool_output_schemas_match_structured_content_payloads() {
        use klingkrunk_core::domains::workflows::{
            AiAgentConfig, CommitPushStepConfig, CreatePullRequestStepConfig, EndNodeConfig,
            GithubMcpStepConfig, IssueUpdateConfig, JsInstallStepConfig, JsScriptStepConfig,
            MakefileStepConfig, SlackNotificationConfig, StartNodeConfig,
            UpdatePrDescriptionStepConfig,
        };

        let sample_project = Project {
            id: 1,
            name: "KlingKrunk".to_string(),
            path: "/tmp/klingkrunk".to_string(),
            issue_source: ISSUE_HOSTING_GITHUB.to_string(),
            jira_jql: None,
            github_connector_id: Some("gh-1".to_string()),
            slack_connector_id: None,
            orchestrator_agent_id: "claude".to_string(),
            orchestrator_model: "sonnet".to_string(),
            orchestrator_workflow_id: Some(42),
            updated_at: "2026-12-29T00:00:00Z".to_string(),
            created_at: "2026-12-28T00:00:00Z".to_string(),
        };

        let sample_workflow = Workflow {
            id: 42,
            project_id: 1,
            name: "Full Flow".to_string(),
            is_default: true,
            branch_template: "feat/{key}".to_string(),
            base_branch: Some("main".to_string()),
            nodes: vec![
                WorkflowNode {
                    id: 1,
                    workflow_id: 42,
                    node_key: "start".to_string(),
                    node_type: WorkflowNodeType::Start,
                    label: None,
                    command: String::new(),
                    loop_group_key: None,
                    start_config: Some(StartNodeConfig {}),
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
                    id: 2,
                    workflow_id: 42,
                    node_key: "agent".to_string(),
                    node_type: WorkflowNodeType::AiAgent,
                    label: Some("Implement".to_string()),
                    command: "claude".to_string(),
                    loop_group_key: Some("fix_loop".to_string()),
                    start_config: None,
                    end_config: None,
                    config: Some(AiAgentConfig {
                        agent: "claude".to_string(),
                        model: Some("sonnet".to_string()),
                        effort: Some("medium".to_string()),
                        permission_mode: "acceptEdits".to_string(),
                        sandbox: true,
                        interactive: false,
                        prompt: "Implement feature".to_string(),
                    }),
                    github_config: Some(GithubMcpStepConfig {
                        tool: "add_issue_comment".to_string(),
                        owner: None,
                        repo: None,
                        title: None,
                        body: Some("Done".to_string()),
                        head: None,
                        base: None,
                        draft: Some(false),
                        pull_number: None,
                        issue_number: Some(12),
                        event: None,
                        workflow_id: None,
                        ref_name: None,
                        run_id: None,
                        job_id: None,
                        extra_args_json: None,
                    }),
                    commit_push_config: Some(CommitPushStepConfig {
                        message_template: "{task.key}: {ai_summary}".to_string(),
                        summary_prompt: None,
                        agent: "claude".to_string(),
                        model: None,
                        effort: None,
                    }),
                    create_pr_config: Some(CreatePullRequestStepConfig {
                        template_path: None,
                        custom_template: "## Summary".to_string(),
                        prompt: "Summarize".to_string(),
                        agent: "claude".to_string(),
                        model: None,
                        effort: None,
                        base_branch: Some("main".to_string()),
                        draft: false,
                    }),
                    update_pr_description_config: Some(UpdatePrDescriptionStepConfig {
                        prompt: "Update".to_string(),
                        agent: "claude".to_string(),
                        model: None,
                        effort: None,
                        base_branch: None,
                    }),
                    js_script_config: Some(JsScriptStepConfig {
                        package_manager: "pnpm".to_string(),
                        script: "test".to_string(),
                        cwd: ".".to_string(),
                        args: "--run".to_string(),
                    }),
                    js_install_config: Some(JsInstallStepConfig {
                        package_manager: "pnpm".to_string(),
                        cwd: ".".to_string(),
                        args: "--frozen-lockfile".to_string(),
                    }),
                    makefile_config: Some(MakefileStepConfig {
                        makefile_path: "Makefile".to_string(),
                        target: "lint".to_string(),
                        args: String::new(),
                    }),
                    slack_notification: Some(SlackNotificationConfig {
                        channel_id: "C123".to_string(),
                        message_template: "Done".to_string(),
                    }),
                    issue_update: Some(IssueUpdateConfig {
                        status: "In review".to_string(),
                        assign_to_me: true,
                        skip_if_failed: false,
                        status_condition: "completed".to_string(),
                    }),
                    retry_limit: Some(3),
                },
                WorkflowNode {
                    id: 3,
                    workflow_id: 42,
                    node_key: "end".to_string(),
                    node_type: WorkflowNodeType::End,
                    label: None,
                    command: String::new(),
                    loop_group_key: None,
                    start_config: None,
                    end_config: Some(EndNodeConfig {}),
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
            edges: vec![WorkflowEdge {
                id: 1,
                workflow_id: 42,
                source_node_key: "start".to_string(),
                event: WorkflowNodeEvent::Completed,
                target_node_key: "end".to_string(),
                edge_order: 1,
            }],
            loop_groups: vec![WorkflowLoopGroup {
                id: 1,
                workflow_id: 42,
                group_key: "fix_loop".to_string(),
                label: Some("Fix Loop".to_string()),
                iteration_limit: 2,
                entry_node_key: "agent".to_string(),
            }],
            updated_at: "2026-12-29T00:00:00Z".to_string(),
            created_at: "2026-12-28T00:00:00Z".to_string(),
        };

        let definitions = list_tool_definitions();
        let schema_for = |name: &str| {
            definitions
                .iter()
                .find(|t| t.name == name)
                .unwrap()
                .output_schema
                .clone()
        };

        let cases = vec![
            (
                TOOL_PROJECTS_LIST,
                json!({}),
                IpcResponseData::ListProjects(ListProjectsResponse {
                    projects: vec![sample_project.clone()],
                }),
            ),
            (
                TOOL_PROJECTS_GET,
                json!({ "project_id": 1 }),
                IpcResponseData::GetProject(GetProjectResponse {
                    project: Some(sample_project),
                }),
            ),
            (
                TOOL_WORKFLOWS_LIST,
                json!({ "project_id": 1 }),
                IpcResponseData::ListWorkflows(ListWorkflowsResponse {
                    workflows: vec![sample_workflow.clone()],
                }),
            ),
            (
                TOOL_WORKFLOWS_GET,
                json!({ "workflow_id": 42 }),
                IpcResponseData::GetWorkflow(GetWorkflowResponse {
                    workflow: Some(sample_workflow.clone()),
                }),
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                json!({ "project_id": 1, "name": "Full Flow", "branch_template": "feat/{key}" }),
                IpcResponseData::CreateWorkflow(CreateWorkflowResponse {
                    workflow: sample_workflow.clone(),
                }),
            ),
            (
                TOOL_WORKFLOWS_UPDATE,
                json!({ "workflow_id": 42, "name": "Full Flow", "branch_template": "feat/{key}" }),
                IpcResponseData::UpdateWorkflow(UpdateWorkflowResponse {
                    workflow: sample_workflow,
                }),
            ),
        ];

        for (tool_name, args, ipc_response) in cases {
            let client = FakeIpcClient::returning(Ok(ipc_response));
            let res = dispatch_tool_call(
                &client,
                CallToolParams {
                    name: tool_name.to_string(),
                    arguments: Some(args),
                },
            )
            .await
            .unwrap();
            assert!(!res.is_error, "expected success for {tool_name}");
            let structured = res
                .structured_content
                .unwrap_or_else(|| panic!("missing structuredContent for {tool_name}"));
            assert_value_matches_schema(&structured, &schema_for(tool_name), tool_name);
        }
    }
}
