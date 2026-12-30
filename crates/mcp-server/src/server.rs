use crate::ipc_client::IpcClient;
use crate::protocol::{
    CallToolParams, ClientInfo, IncomingJsonRpc, InitializeParams, InitializeResult,
    JsonRpcNotification, JsonRpcRequest, JsonRpcResponse, ListToolsResult, METHOD_INITIALIZE,
    METHOD_NOTIFICATIONS_INITIALIZED, METHOD_PING, METHOD_TOOLS_CALL, METHOD_TOOLS_LIST, RequestId,
    ServerCapabilities, ServerInfo, ToolsCapability, error_code, negotiate_protocol_version,
    parse_incoming_jsonrpc,
};
use crate::tools::{ALL_TOOL_NAMES, ToolDispatchError, dispatch_tool_call, list_tool_definitions};
use crate::transport::{
    MAX_STDIO_FRAME_BYTES, StdioTransportError, read_stdio_frame, write_stdio_response,
};
use serde_json::{Value, json};
use std::sync::Arc;
use tokio::io::{AsyncBufRead, AsyncWrite};

const SERVER_NAME: &str = "klingkrunk-mcp";

#[derive(Debug, Clone, PartialEq, Eq)]
enum LifecycleState {
    Uninitialized,
    Initialized {
        protocol_version: String,
        client_info: Option<ClientInfo>,
        client_ready_notified: bool,
    },
}

/// MCP stdio server bridging JSON-RPC 2.0 requests to a KlingKrunk [`IpcClient`].
pub struct McpServer {
    ipc_client: Arc<dyn IpcClient>,
    state: LifecycleState,
}

impl McpServer {
    pub fn new(ipc_client: Arc<dyn IpcClient>) -> Self {
        Self {
            ipc_client,
            state: LifecycleState::Uninitialized,
        }
    }

    pub fn is_initialized(&self) -> bool {
        matches!(self.state, LifecycleState::Initialized { .. })
    }

    /// Serves newline-delimited MCP JSON-RPC messages from `reader` to `writer` until EOF.
    pub async fn serve_stdio<R, W>(
        &mut self,
        reader: &mut R,
        writer: &mut W,
    ) -> Result<(), StdioTransportError>
    where
        R: AsyncBufRead + Unpin,
        W: AsyncWrite + Unpin,
    {
        loop {
            match read_stdio_frame(reader, MAX_STDIO_FRAME_BYTES).await {
                Ok(None) => return Ok(()),
                Ok(Some(raw)) => {
                    let maybe_response = match parse_incoming_jsonrpc(&raw) {
                        Ok(msg) => self.handle_message(msg).await,
                        Err(err_resp) => Some(*err_resp),
                    };
                    if let Some(response) = maybe_response {
                        match write_stdio_response(writer, &response, MAX_STDIO_FRAME_BYTES).await {
                            Ok(()) => {}
                            Err(StdioTransportError::FrameTooLarge {
                                actual_bytes,
                                max_bytes,
                            }) => {
                                let fallback = JsonRpcResponse::error(
                                    response.id,
                                    error_code::INTERNAL_ERROR,
                                    format!(
                                        "MCP response size ({actual_bytes} bytes) exceeds maximum limit ({max_bytes} bytes)"
                                    ),
                                );
                                write_stdio_response(writer, &fallback, MAX_STDIO_FRAME_BYTES)
                                    .await?;
                            }
                            Err(err) => return Err(err),
                        }
                    }
                }
                Err(StdioTransportError::FrameTooLarge {
                    actual_bytes,
                    max_bytes,
                }) => {
                    let err_resp = JsonRpcResponse::error(
                        None,
                        error_code::INVALID_REQUEST,
                        format!(
                            "MCP message size ({actual_bytes} bytes) exceeds maximum limit ({max_bytes} bytes)"
                        ),
                    );
                    write_stdio_response(writer, &err_resp, MAX_STDIO_FRAME_BYTES).await?;
                }
                Err(StdioTransportError::EmbeddedNewline) => {
                    let err_resp = JsonRpcResponse::error(
                        None,
                        error_code::INVALID_REQUEST,
                        "MCP message contains unexpected embedded newline",
                    );
                    write_stdio_response(writer, &err_resp, MAX_STDIO_FRAME_BYTES).await?;
                }
                Err(err @ StdioTransportError::Io(_)) => return Err(err),
            }
        }
    }

    /// Dispatches a parsed JSON-RPC request or notification.
    ///
    /// Notifications always return `None`.
    pub async fn handle_message(&mut self, msg: IncomingJsonRpc) -> Option<JsonRpcResponse> {
        match msg {
            IncomingJsonRpc::Notification(notif) => {
                self.handle_notification(notif);
                None
            }
            IncomingJsonRpc::Request(req) => Some(self.handle_request(req).await),
        }
    }

    fn handle_notification(&mut self, notif: JsonRpcNotification) {
        if notif.method == METHOD_NOTIFICATIONS_INITIALIZED
            && let LifecycleState::Initialized {
                client_ready_notified,
                ..
            } = &mut self.state
        {
            *client_ready_notified = true;
        }
    }

    async fn handle_request(&mut self, req: JsonRpcRequest) -> JsonRpcResponse {
        match req.method.as_str() {
            METHOD_PING => JsonRpcResponse::ok(req.id, json!({})),
            METHOD_INITIALIZE => self.handle_initialize(req.id, req.params),
            METHOD_TOOLS_LIST => self.handle_tools_list(req.id, req.params),
            METHOD_TOOLS_CALL => self.handle_tools_call(req.id, req.params).await,
            other => JsonRpcResponse::error(
                Some(req.id),
                error_code::METHOD_NOT_FOUND,
                format!("Method not found: {other}"),
            ),
        }
    }

    fn handle_initialize(&mut self, id: RequestId, params: Option<Value>) -> JsonRpcResponse {
        if self.is_initialized() {
            return JsonRpcResponse::error(
                Some(id),
                error_code::INVALID_REQUEST,
                "MCP server is already initialized",
            );
        }

        let Some(raw_params) = params else {
            return JsonRpcResponse::error(
                Some(id),
                error_code::INVALID_PARAMS,
                "Missing required `initialize` params",
            );
        };

        let parsed: InitializeParams = match serde_json::from_value(raw_params) {
            Ok(p) => p,
            Err(err) => {
                return JsonRpcResponse::error(
                    Some(id),
                    error_code::INVALID_PARAMS,
                    format!("Invalid `initialize` params: {err}"),
                );
            }
        };

        if parsed.protocol_version.trim().is_empty() {
            return JsonRpcResponse::error(
                Some(id),
                error_code::INVALID_PARAMS,
                "`protocolVersion` must be a non-empty string",
            );
        }

        let negotiated_version = negotiate_protocol_version(&parsed.protocol_version);
        self.state = LifecycleState::Initialized {
            protocol_version: negotiated_version.clone(),
            client_info: parsed.client_info,
            client_ready_notified: false,
        };

        let result = InitializeResult {
            protocol_version: negotiated_version,
            capabilities: ServerCapabilities {
                tools: ToolsCapability {
                    list_changed: false,
                },
            },
            server_info: ServerInfo {
                name: SERVER_NAME.to_string(),
                version: env!("CARGO_PKG_VERSION").to_string(),
            },
            instructions: Some(
                "KlingKrunk MCP server. Connects to the running KlingKrunk desktop app via authenticated local IPC."
                    .to_string(),
            ),
        };

        serialize_ok(id, &result)
    }

    fn handle_tools_list(&self, id: RequestId, params: Option<Value>) -> JsonRpcResponse {
        if !self.is_initialized() {
            return JsonRpcResponse::error(
                Some(id),
                error_code::INVALID_REQUEST,
                "Server not initialized; call `initialize` first",
            );
        }

        if let Some(val) = params
            && !val.is_object()
        {
            return JsonRpcResponse::error(
                Some(id),
                error_code::INVALID_PARAMS,
                "`tools/list` params must be a JSON object when provided",
            );
        }

        let result = ListToolsResult {
            tools: list_tool_definitions(),
        };
        serialize_ok(id, &result)
    }

    async fn handle_tools_call(&self, id: RequestId, params: Option<Value>) -> JsonRpcResponse {
        if !self.is_initialized() {
            return JsonRpcResponse::error(
                Some(id),
                error_code::INVALID_REQUEST,
                "Server not initialized; call `initialize` first",
            );
        }

        let Some(raw_params) = params else {
            return JsonRpcResponse::error(
                Some(id),
                error_code::INVALID_PARAMS,
                "Missing required `tools/call` params",
            );
        };

        let parsed: CallToolParams = match serde_json::from_value(raw_params) {
            Ok(p) => p,
            Err(err) => {
                return JsonRpcResponse::error(
                    Some(id),
                    error_code::INVALID_PARAMS,
                    format!("Invalid `tools/call` params: {err}"),
                );
            }
        };

        match dispatch_tool_call(self.ipc_client.as_ref(), parsed).await {
            Ok(result) => serialize_ok(id, &result),
            Err(ToolDispatchError::UnknownTool(name)) => JsonRpcResponse::error(
                Some(id),
                error_code::INVALID_PARAMS,
                format!(
                    "Unknown tool: {name}. Available tools: {}",
                    ALL_TOOL_NAMES.join(", ")
                ),
            ),
        }
    }
}

fn serialize_ok<T: serde::Serialize>(id: RequestId, payload: &T) -> JsonRpcResponse {
    match serde_json::to_value(payload) {
        Ok(value) => JsonRpcResponse::ok(id, value),
        Err(err) => JsonRpcResponse::error(
            Some(id),
            error_code::INTERNAL_ERROR,
            format!("Failed to serialize MCP response: {err}"),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc_client::IpcClientError;
    use crate::protocol::MCP_PROTOCOL_VERSION;
    use klingkrunk_core::domains::projects::Project;
    use klingkrunk_core::local_ipc::{IpcRequestPayload, IpcResponseData, ListProjectsResponse};
    use std::future::Future;
    use std::pin::Pin;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

    struct StubIpcClient;

    impl IpcClient for StubIpcClient {
        fn call<'a>(
            &'a self,
            payload: IpcRequestPayload,
        ) -> Pin<Box<dyn Future<Output = Result<IpcResponseData, IpcClientError>> + Send + 'a>>
        {
            Box::pin(async move {
                match payload {
                    IpcRequestPayload::ListProjects(_) => {
                        Ok(IpcResponseData::ListProjects(ListProjectsResponse {
                            projects: vec![Project {
                                id: 1,
                                name: "Demo".to_string(),
                                path: "/tmp/demo".to_string(),
                                issue_source: "github".to_string(),
                                jira_jql: None,
                                github_connector_id: None,
                                slack_connector_id: None,
                                orchestrator_agent_id: "claude".to_string(),
                                orchestrator_model: "sonnet".to_string(),
                                orchestrator_workflow_id: None,
                                updated_at: "2026-12-21T00:00:00Z".to_string(),
                                created_at: "2026-12-21T00:00:00Z".to_string(),
                            }],
                        }))
                    }
                    other => Err(IpcClientError::Transport(format!(
                        "Stub did not implement {other:?}"
                    ))),
                }
            })
        }
    }

    #[tokio::test]
    async fn enforces_initialize_lifecycle_and_handles_stdio_session() {
        let (mut client_write, server_read) = tokio::io::duplex(8192);
        let (server_write, client_read) = tokio::io::duplex(8192);

        let mut server = McpServer::new(Arc::new(StubIpcClient));
        let server_task = tokio::spawn(async move {
            let mut reader = BufReader::new(server_read);
            let mut writer = server_write;
            server.serve_stdio(&mut reader, &mut writer).await.unwrap();
            server.is_initialized()
        });

        let mut resp_reader = BufReader::new(client_read).lines();

        // 1. Ping is allowed before initialize.
        client_write
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"ping\"}\n")
            .await
            .unwrap();
        let ping_resp: JsonRpcResponse =
            serde_json::from_str(&resp_reader.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(ping_resp.result, Some(json!({})));

        // 2. tools/list before initialize is rejected.
        client_write
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"tools/list\"}\n")
            .await
            .unwrap();
        let pre_init_err: JsonRpcResponse =
            serde_json::from_str(&resp_reader.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(
            pre_init_err.error.unwrap().code,
            error_code::INVALID_REQUEST
        );

        // 3. Initialize succeeds.
        client_write
            .write_all(
                br#"{"jsonrpc":"2.0","id":3,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test-client","version":"1.0"}}}"#,
            )
            .await
            .unwrap();
        client_write.write_all(b"\n").await.unwrap();
        let init_resp: JsonRpcResponse =
            serde_json::from_str(&resp_reader.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(
            init_resp.result.unwrap()["protocolVersion"],
            MCP_PROTOCOL_VERSION
        );

        // 4. notifications/initialized produces no response.
        client_write
            .write_all(b"{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}\n")
            .await
            .unwrap();

        // 5. tools/list and tools/call succeed.
        client_write
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":4,\"method\":\"tools/list\"}\n")
            .await
            .unwrap();
        let list_resp: JsonRpcResponse =
            serde_json::from_str(&resp_reader.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(
            list_resp.result.unwrap()["tools"].as_array().unwrap().len(),
            6
        );

        client_write
            .write_all(
                br#"{"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"projects_list","arguments":{}}}"#,
            )
            .await
            .unwrap();
        client_write.write_all(b"\n").await.unwrap();
        let call_resp: JsonRpcResponse =
            serde_json::from_str(&resp_reader.next_line().await.unwrap().unwrap()).unwrap();
        let call_res = call_resp.result.unwrap();
        assert_eq!(call_res["isError"], false);
        assert_eq!(call_res["structuredContent"]["projects"][0]["name"], "Demo");
        assert_eq!(call_res["structuredContent"]["total_count"], 1);
        assert_eq!(call_res["structuredContent"]["returned_count"], 1);
        assert_eq!(call_res["structuredContent"]["truncated"], false);
        assert!(
            call_res["structuredContent"]["projects"][0]
                .get("jira_jql")
                .is_none()
        );

        // Invalid tool arguments return CallToolResult with isError: true rather than JSON-RPC -32602.
        client_write
            .write_all(
                br#"{"jsonrpc":"2.0","id":55,"method":"tools/call","params":{"name":"projects_get","arguments":{}}}"#,
            )
            .await
            .unwrap();
        client_write.write_all(b"\n").await.unwrap();
        let bad_args_resp: JsonRpcResponse =
            serde_json::from_str(&resp_reader.next_line().await.unwrap().unwrap()).unwrap();
        assert!(bad_args_resp.error.is_none());
        let bad_args_res = bad_args_resp.result.unwrap();
        assert_eq!(bad_args_res["isError"], true);
        let bad_args_text = bad_args_res["content"][0]["text"].as_str().unwrap();
        assert!(bad_args_text.contains("project_id"));
        assert!(bad_args_text.contains("Example:"));

        // 6. Unknown method returns -32601.
        client_write
            .write_all(b"{\"jsonrpc\":\"2.0\",\"id\":6,\"method\":\"resources/list\"}\n")
            .await
            .unwrap();
        let unknown_resp: JsonRpcResponse =
            serde_json::from_str(&resp_reader.next_line().await.unwrap().unwrap()).unwrap();
        assert_eq!(
            unknown_resp.error.unwrap().code,
            error_code::METHOD_NOT_FOUND
        );

        // Close client stdin -> clean EOF shutdown.
        drop(client_write);
        assert!(server_task.await.unwrap());
    }
}
