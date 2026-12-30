#![cfg(unix)]

use klingkrunk_core::db::{DbState, configure_connection, init_schema};
use klingkrunk_core::domains::projects::add_project;
use klingkrunk_core::domains::workflows::STEP_TYPE_SCRIPT;
use klingkrunk_core::local_ipc::{
    DefaultHostApprovalPolicy, DenyAllApprovalGate, HostScopePolicy, LocalIpcConfig,
    LocalIpcServer, LocalIpcStore, SecondaryApprovalDecision, SecondaryApprovalGate,
    SecondaryApprovalPrompt, SqliteLocalIpcStore,
};
use klingkrunk_mcp_server::config::DataDirPath;
use klingkrunk_mcp_server::ipc_client::LocalIpcClient;
use klingkrunk_mcp_server::protocol::{JsonRpcResponse, ListToolsResult, MCP_PROTOCOL_VERSION};
use klingkrunk_mcp_server::server::McpServer;
use rusqlite::Connection;
use serde_json::{Value, json};
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use tempfile::tempdir;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader as TokioBufReader};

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
                reason: Some("Denied in integration test".to_string()),
            })
        }
    }
}

fn setup_test_db_store(
    data_dir: &std::path::Path,
    project_dir: &std::path::Path,
) -> (Arc<dyn LocalIpcStore>, i64) {
    let conn = Connection::open(data_dir.join("klingkrunk.db")).unwrap();
    configure_connection(&conn).unwrap();
    init_schema(&conn).unwrap();
    let project = add_project(&conn, project_dir.to_str().unwrap()).unwrap();
    let store: Arc<dyn LocalIpcStore> =
        Arc::new(SqliteLocalIpcStore::new(Arc::new(DbState::new(conn))));
    (store, project.id)
}

fn send_stdio_json(
    stdin: &mut impl Write,
    stdout: &mut impl BufRead,
    message: &Value,
) -> JsonRpcResponse {
    let mut line = serde_json::to_string(message).unwrap();
    line.push('\n');
    stdin.write_all(line.as_bytes()).unwrap();
    stdin.flush().unwrap();

    let mut resp_line = String::new();
    let bytes = stdout.read_line(&mut resp_line).unwrap();
    assert!(bytes > 0, "expected JSON-RPC response on stdout");
    serde_json::from_str(resp_line.trim()).unwrap()
}

fn send_stdio_notification(stdin: &mut impl Write, message: &Value) {
    let mut line = serde_json::to_string(message).unwrap();
    line.push('\n');
    stdin.write_all(line.as_bytes()).unwrap();
    stdin.flush().unwrap();
}

#[test]
fn cli_help_and_version_exit_cleanly() {
    let exe = env!("CARGO_BIN_EXE_klingkrunk-mcp");

    let help = Command::new(exe).arg("--help").output().unwrap();
    assert!(help.status.success());
    assert!(String::from_utf8_lossy(&help.stdout).contains("USAGE:"));

    let version = Command::new(exe).arg("--version").output().unwrap();
    assert!(version.status.success());
    assert!(String::from_utf8_lossy(&version.stdout).contains("klingkrunk-mcp"));

    let bad = Command::new(exe).arg("--unknown-flag").output().unwrap();
    assert_eq!(bad.status.code(), Some(2));
}

#[test]
fn binary_serves_mcp_stdio_against_live_local_ipc_server() {
    let dir = tempdir().unwrap();
    let data_dir = dir.path().join("data");
    let workspace_root = dir.path().join("workspace");
    let project_dir = workspace_root.join("app");
    fs::create_dir_all(&data_dir).unwrap();
    fs::create_dir_all(&project_dir).unwrap();

    let (store, project_id) = setup_test_db_store(&data_dir, &project_dir);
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

    let mut child = Command::new(env!("CARGO_BIN_EXE_klingkrunk-mcp"))
        .arg("--data-dir")
        .arg(&data_dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();

    let mut child_stdin = child.stdin.take().unwrap();
    let mut child_stdout = BufReader::new(child.stdout.take().unwrap());

    let init_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 1,
            "method": "initialize",
            "params": {
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "e2e-stdio-client", "version": "0.1.0" }
            }
        }),
    );
    assert_eq!(
        init_resp.result.unwrap()["protocolVersion"],
        MCP_PROTOCOL_VERSION
    );

    send_stdio_notification(
        &mut child_stdin,
        &json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized"
        }),
    );

    let list_tools_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 2,
            "method": "tools/list"
        }),
    );
    let tools_list = list_tools_resp.result.unwrap();
    let parsed_tools_list: ListToolsResult = serde_json::from_value(tools_list.clone())
        .expect("tools/list response should deserialize into ListToolsResult");
    assert_eq!(parsed_tools_list.tools.len(), 6);

    let tools_array = tools_list["tools"].as_array().unwrap();
    let tool_names: Vec<&str> = tools_array
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        tool_names,
        vec![
            "projects_list",
            "projects_get",
            "workflows_list",
            "workflows_get",
            "workflows_create",
            "workflows_update",
        ]
    );

    let find_tool = |name: &str| -> &Value {
        tools_array
            .iter()
            .find(|tool| tool["name"].as_str() == Some(name))
            .unwrap_or_else(|| panic!("missing tool {name} in tools/list"))
    };

    let read_only_annotations = json!({
        "readOnlyHint": true,
        "destructiveHint": false,
        "idempotentHint": true,
        "openWorldHint": false,
    });
    for name in [
        "projects_list",
        "projects_get",
        "workflows_list",
        "workflows_get",
    ] {
        assert_eq!(find_tool(name)["annotations"], read_only_annotations);
    }
    assert_eq!(
        find_tool("workflows_create")["annotations"],
        json!({
            "readOnlyHint": false,
            "destructiveHint": false,
            "idempotentHint": false,
            "openWorldHint": false,
        })
    );
    assert_eq!(
        find_tool("workflows_update")["annotations"],
        json!({
            "readOnlyHint": false,
            "destructiveHint": true,
            "idempotentHint": true,
            "openWorldHint": false,
        })
    );

    for tool in tools_array {
        let output_schema = &tool["outputSchema"];
        assert_eq!(output_schema["type"], "object");
        assert_eq!(output_schema["additionalProperties"], false);
        assert!(
            output_schema["properties"]
                .as_object()
                .is_some_and(|p| !p.is_empty()),
            "tool {} outputSchema must declare properties",
            tool["name"]
        );
        assert!(
            output_schema["required"]
                .as_array()
                .is_some_and(|r| !r.is_empty()),
            "tool {} outputSchema must declare required keys",
            tool["name"]
        );
    }

    let list_projects_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 3,
            "method": "tools/call",
            "params": { "name": "projects_list", "arguments": {} }
        }),
    );
    let projects_res = list_projects_resp.result.unwrap();
    assert_eq!(
        projects_res["isError"], false,
        "projects_res={projects_res}"
    );
    assert_eq!(
        projects_res["structuredContent"]["projects"][0]["id"],
        project_id
    );
    assert_eq!(projects_res["structuredContent"]["total_count"], 1);
    assert_eq!(projects_res["structuredContent"]["returned_count"], 1);
    assert_eq!(projects_res["structuredContent"]["truncated"], false);
    assert!(
        projects_res["structuredContent"]["projects"][0]
            .get("jira_jql")
            .is_none()
    );

    let get_project_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 4,
            "method": "tools/call",
            "params": { "name": "projects_get", "arguments": { "project_id": project_id } }
        }),
    );
    let got_project = get_project_resp.result.unwrap();
    assert_eq!(
        got_project["structuredContent"]["project"]["id"],
        project_id
    );

    // Missing project returns isError: true with actionable guidance.
    let missing_project_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 401,
            "method": "tools/call",
            "params": { "name": "projects_get", "arguments": { "project_id": 99999 } }
        }),
    );
    let missing_project_res = missing_project_resp.result.unwrap();
    assert_eq!(missing_project_res["isError"], true);
    let missing_project_text = missing_project_res["content"][0]["text"].as_str().unwrap();
    assert!(missing_project_text.contains("projects_list"));

    // Invalid arguments return isError: true with example instead of JSON-RPC -32602.
    let invalid_args_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 402,
            "method": "tools/call",
            "params": { "name": "projects_list", "arguments": { "limit": 0 } }
        }),
    );
    assert!(invalid_args_resp.error.is_none());
    let invalid_args_res = invalid_args_resp.result.unwrap();
    assert_eq!(invalid_args_res["isError"], true);
    let invalid_args_text = invalid_args_res["content"][0]["text"].as_str().unwrap();
    assert!(invalid_args_text.contains("Example:"));

    let create_wf_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 5,
            "method": "tools/call",
            "params": {
                "name": "workflows_create",
                "arguments": {
                    "project_id": project_id,
                    "name": "MCP CI",
                    "is_default": false,
                    "branch_template": "feat/{key}",
                    "base_branch": "main",
                    "nodes": [
                        { "node_key": "start", "node_type": "start" },
                        { "node_key": "test", "node_type": STEP_TYPE_SCRIPT, "command": "cargo test" },
                        { "node_key": "end", "node_type": "end" }
                    ],
                    "edges": [
                        { "source_node_key": "start", "event": "completed", "target_node_key": "test" },
                        { "source_node_key": "test", "event": "completed", "target_node_key": "end" }
                    ]
                }
            }
        }),
    );
    let created = create_wf_resp.result.unwrap();
    assert_eq!(created["isError"], false);
    let workflow_id = created["structuredContent"]["workflow"]["id"]
        .as_i64()
        .unwrap();
    assert_eq!(gate.prompts.lock().unwrap().len(), 1);
    assert_eq!(
        gate.prompts.lock().unwrap()[0].client_name.as_deref(),
        Some("mcp-server")
    );

    let update_wf_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 6,
            "method": "tools/call",
            "params": {
                "name": "workflows_update",
                "arguments": {
                    "workflow_id": workflow_id,
                    "name": "MCP CI v2",
                    "is_default": true,
                    "branch_template": "feat/{key}",
                    "nodes": [
                        { "node_key": "start", "node_type": "start" },
                        {
                            "node_key": "test",
                            "node_type": STEP_TYPE_SCRIPT,
                            "label": "Test suite",
                            "command": "cargo test --workspace"
                        },
                        { "node_key": "end", "node_type": "end" }
                    ],
                    "edges": [
                        { "source_node_key": "start", "event": "completed", "target_node_key": "test" },
                        { "source_node_key": "test", "event": "completed", "target_node_key": "end" }
                    ]
                }
            }
        }),
    );
    let updated = update_wf_resp.result.unwrap();
    assert_eq!(updated["isError"], false);
    assert_eq!(
        updated["structuredContent"]["workflow"]["name"],
        "MCP CI v2"
    );

    let list_wf_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 7,
            "method": "tools/call",
            "params": { "name": "workflows_list", "arguments": { "project_id": project_id } }
        }),
    );
    let listed = list_wf_resp.result.unwrap();
    assert_eq!(listed["isError"], false);
    assert_eq!(
        listed["structuredContent"]["workflows"][0]["name"],
        "MCP CI v2"
    );
    assert!(
        listed["structuredContent"]["workflows"][0]
            .get("nodes")
            .is_none()
    );
    assert_eq!(listed["structuredContent"]["workflows"][0]["node_count"], 3);
    assert_eq!(listed["structuredContent"]["workflows"][0]["edge_count"], 2);
    assert_eq!(listed["structuredContent"]["total_count"], 1);
    assert_eq!(listed["structuredContent"]["truncated"], false);

    // workflows_get fetches the full workflow graph on demand.
    let get_wf_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 8,
            "method": "tools/call",
            "params": { "name": "workflows_get", "arguments": { "workflow_id": workflow_id } }
        }),
    );
    let got_wf = get_wf_resp.result.unwrap();
    assert_eq!(got_wf["isError"], false);
    assert_eq!(
        got_wf["structuredContent"]["workflow"]["nodes"]
            .as_array()
            .unwrap()
            .len(),
        3
    );

    let assert_matches_output_schema = |tool_name: &str, structured: &Value| {
        let schema = &find_tool(tool_name)["outputSchema"];
        let obj = structured
            .as_object()
            .unwrap_or_else(|| panic!("{tool_name} structuredContent must be an object"));
        let props = schema["properties"].as_object().unwrap();
        for req in schema["required"].as_array().unwrap() {
            let key = req.as_str().unwrap();
            assert!(
                obj.contains_key(key),
                "{tool_name} structuredContent missing required key `{key}`"
            );
        }
        for key in obj.keys() {
            assert!(
                props.contains_key(key),
                "{tool_name} structuredContent contains unexpected key `{key}`"
            );
        }
    };
    assert_matches_output_schema("projects_list", &projects_res["structuredContent"]);
    assert_matches_output_schema("projects_get", &got_project["structuredContent"]);
    assert_matches_output_schema("workflows_create", &created["structuredContent"]);
    assert_matches_output_schema("workflows_update", &updated["structuredContent"]);
    assert_matches_output_schema("workflows_list", &listed["structuredContent"]);
    assert_matches_output_schema("workflows_get", &got_wf["structuredContent"]);

    // Missing workflow returns isError: true with actionable guidance.
    let missing_wf_resp = send_stdio_json(
        &mut child_stdin,
        &mut child_stdout,
        &json!({
            "jsonrpc": "2.0",
            "id": 9,
            "method": "tools/call",
            "params": { "name": "workflows_get", "arguments": { "workflow_id": 99999 } }
        }),
    );
    let missing_wf = missing_wf_resp.result.unwrap();
    assert_eq!(missing_wf["isError"], true);
    assert!(
        missing_wf["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("workflows_list")
    );

    // Closing stdin ends the MCP stdio server cleanly.
    drop(child_stdin);
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "stderr: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    server.shutdown();
}

#[test]
fn mcp_server_propagates_fail_closed_denial_and_recovers_after_host_restart() {
    let dir = tempdir().unwrap();
    let data_dir = dir.path().join("data");
    let project_dir = dir.path().join("repo");
    fs::create_dir_all(&data_dir).unwrap();
    fs::create_dir_all(&project_dir).unwrap();

    let (store, project_id) = setup_test_db_store(&data_dir, &project_dir);
    let server_v1 = LocalIpcServer::start(
        LocalIpcConfig::new(data_dir.clone()),
        Arc::clone(&store),
        Arc::new(DefaultHostApprovalPolicy::default()),
        Arc::new(DenyAllApprovalGate),
    )
    .unwrap();

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();

    let validated_data_dir =
        DataDirPath::try_from_path_buf(data_dir.clone()).expect("valid temp data dir");
    let ipc_client = Arc::new(LocalIpcClient::new(validated_data_dir));
    let mut mcp = McpServer::new(ipc_client);

    let (mut client_write, server_read) = tokio::io::duplex(8192);
    let (server_write, client_read) = tokio::io::duplex(8192);
    let task = rt.spawn(async move {
        let mut reader = TokioBufReader::new(server_read);
        let mut writer = server_write;
        mcp.serve_stdio(&mut reader, &mut writer).await.unwrap();
    });
    let mut lines = TokioBufReader::new(client_read).lines();

    rt.block_on(async {
        client_write
            .write_all(
                format!(
                    "{{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{{\"protocolVersion\":\"{MCP_PROTOCOL_VERSION}\",\"capabilities\":{{}}}}}}\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let _init: JsonRpcResponse =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();

        // Denied privileged action returns tool-level error (`isError: true`).
        client_write
            .write_all(
                format!(
                    "{{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{{\"name\":\"workflows_create\",\"arguments\":{{\"project_id\":{project_id},\"name\":\"Blocked\",\"branch_template\":\"feat/{{key}}\",\"nodes\":[{{\"node_key\":\"start\",\"node_type\":\"start\"}},{{\"node_key\":\"s1\",\"node_type\":\"script\",\"command\":\"echo hi\"}},{{\"node_key\":\"end\",\"node_type\":\"end\"}}],\"edges\":[{{\"source_node_key\":\"start\",\"event\":\"completed\",\"target_node_key\":\"s1\"}},{{\"source_node_key\":\"s1\",\"event\":\"completed\",\"target_node_key\":\"end\"}}]}}}}}}\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let denied: JsonRpcResponse =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        let denied_res = denied.result.unwrap();
        assert_eq!(denied_res["isError"], true, "denied_res={denied_res}");
        let denied_text = denied_res["content"][0]["text"].as_str().unwrap();
        assert!(
            denied_text.contains("ApprovalRequired"),
            "denied_res={denied_res}"
        );
        assert!(
            denied_text.to_lowercase().contains("avoid privileged"),
            "expected recovery guidance in denied_text={denied_text}"
        );
    });

    // Simulate desktop host restart with fresh socket + session token.
    server_v1.shutdown();
    let server_v2 = LocalIpcServer::start(
        LocalIpcConfig::new(data_dir.clone()),
        store,
        Arc::new(DefaultHostApprovalPolicy::default()),
        Arc::new(DenyAllApprovalGate),
    )
    .unwrap();

    rt.block_on(async {
        client_write
            .write_all(
                b"{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"projects_list\",\"arguments\":{}}}\n",
            )
            .await
            .unwrap();
        let recovered: JsonRpcResponse =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        let recovered_res = recovered.result.unwrap();
        assert_eq!(recovered_res["isError"], false, "recovered_res={recovered_res}");
        assert_eq!(
            recovered_res["structuredContent"]["projects"][0]["id"],
            project_id
        );

        drop(client_write);
        task.await.unwrap();
    });

    server_v2.shutdown();
}

#[test]
fn list_tools_enforce_default_cap_and_filters_against_live_ipc_server() {
    use klingkrunk_core::domains::workflows::{WorkflowGraphInput, create_workflow_structured};

    let dir = tempdir().unwrap();
    let data_dir = dir.path().join("data");
    let workspace_root = dir.path().join("workspace");
    fs::create_dir_all(&data_dir).unwrap();
    fs::create_dir_all(&workspace_root).unwrap();

    let conn = Connection::open(data_dir.join("klingkrunk.db")).unwrap();
    configure_connection(&conn).unwrap();
    init_schema(&conn).unwrap();

    let mut first_project_id = 0;
    for i in 1..=23 {
        let proj_dir = workspace_root.join(format!("repo-{i:02}"));
        fs::create_dir_all(&proj_dir).unwrap();
        let p = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        if i == 1 {
            first_project_id = p.id;
        }
    }
    for i in 1..=22 {
        let graph = WorkflowGraphInput::minimal();
        create_workflow_structured(
            &conn,
            first_project_id,
            &format!("Pipeline {i:02}"),
            i == 2,
            "feat/{key}",
            None,
            &graph,
        )
        .unwrap();
    }

    let store: Arc<dyn LocalIpcStore> =
        Arc::new(SqliteLocalIpcStore::new(Arc::new(DbState::new(conn))));
    let server = LocalIpcServer::start(
        LocalIpcConfig::new(data_dir.clone()).with_scope_policy(
            HostScopePolicy::default().with_allowed_project_roots([workspace_root]),
        ),
        store,
        Arc::new(DefaultHostApprovalPolicy::default()),
        Arc::new(DenyAllApprovalGate),
    )
    .unwrap();

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .unwrap();
    let validated_data_dir = DataDirPath::try_from_path_buf(data_dir).unwrap();
    let mut mcp = McpServer::new(Arc::new(LocalIpcClient::new(validated_data_dir)));

    let (mut client_write, server_read) = tokio::io::duplex(65536);
    let (server_write, client_read) = tokio::io::duplex(65536);
    let task = rt.spawn(async move {
        let mut reader = TokioBufReader::new(server_read);
        let mut writer = server_write;
        mcp.serve_stdio(&mut reader, &mut writer).await.unwrap();
    });
    let mut lines = TokioBufReader::new(client_read).lines();

    rt.block_on(async {
        client_write
            .write_all(
                format!(
                    "{{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{{\"protocolVersion\":\"{MCP_PROTOCOL_VERSION}\",\"capabilities\":{{}}}}}}\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let _init: JsonRpcResponse =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();

        // Default projects_list caps at 20.
        client_write
            .write_all(
                b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/call\",\"params\":{\"name\":\"projects_list\",\"arguments\":{}}}\n",
            )
            .await
            .unwrap();
        let proj_list: JsonRpcResponse =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        let proj_res = proj_list.result.unwrap();
        assert_eq!(proj_res["structuredContent"]["total_count"], 23);
        assert_eq!(proj_res["structuredContent"]["returned_count"], 20);
        assert_eq!(proj_res["structuredContent"]["truncated"], true);

        // Filtered projects_list narrows results.
        client_write
            .write_all(
                b"{\"jsonrpc\":\"2.0\",\"id\":3,\"method\":\"tools/call\",\"params\":{\"name\":\"projects_list\",\"arguments\":{\"query\":\"repo-2\",\"limit\":2}}}\n",
            )
            .await
            .unwrap();
        let proj_filt: JsonRpcResponse =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        let proj_filt_res = proj_filt.result.unwrap();
        assert_eq!(proj_filt_res["structuredContent"]["total_count"], 4);
        assert_eq!(proj_filt_res["structuredContent"]["returned_count"], 2);
        assert_eq!(proj_filt_res["structuredContent"]["truncated"], true);

        // Default workflows_list caps at 20 and omits graph arrays.
        client_write
            .write_all(
                format!(
                    "{{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"tools/call\",\"params\":{{\"name\":\"workflows_list\",\"arguments\":{{\"project_id\":{first_project_id}}}}}}}\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let wf_list: JsonRpcResponse =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        let wf_res = wf_list.result.unwrap();
        assert_eq!(wf_res["structuredContent"]["total_count"], 22);
        assert_eq!(wf_res["structuredContent"]["returned_count"], 20);
        assert_eq!(wf_res["structuredContent"]["truncated"], true);
        assert!(wf_res["structuredContent"]["workflows"][0].get("nodes").is_none());

        // Filtered workflows_list by is_default returns only the default workflow.
        client_write
            .write_all(
                format!(
                    "{{\"jsonrpc\":\"2.0\",\"id\":5,\"method\":\"tools/call\",\"params\":{{\"name\":\"workflows_list\",\"arguments\":{{\"project_id\":{first_project_id},\"is_default\":true}}}}}}\n"
                )
                .as_bytes(),
            )
            .await
            .unwrap();
        let wf_default: JsonRpcResponse =
            serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
        let wf_def_res = wf_default.result.unwrap();
        assert_eq!(wf_def_res["structuredContent"]["total_count"], 1);
        assert_eq!(
            wf_def_res["structuredContent"]["workflows"][0]["name"],
            "Pipeline 02"
        );

        drop(client_write);
        task.await.unwrap();
    });

    server.shutdown();
}
