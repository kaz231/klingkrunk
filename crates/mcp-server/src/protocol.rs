pub use klingkrunk_core::domains::connectors::mcp::MCP_PROTOCOL_VERSION;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// JSON-RPC protocol version string required on every message.
pub const JSONRPC_VERSION: &str = "2.0";

/// MCP JSON-RPC method names handled by the server.
pub const METHOD_PING: &str = "ping";
pub const METHOD_INITIALIZE: &str = "initialize";
pub const METHOD_NOTIFICATIONS_INITIALIZED: &str = "notifications/initialized";
pub const METHOD_TOOLS_LIST: &str = "tools/list";
pub const METHOD_TOOLS_CALL: &str = "tools/call";

/// MCP protocol versions supported by this server (ordered newest-first).
pub const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &[MCP_PROTOCOL_VERSION, "2024-11-05"];

/// Standard JSON-RPC 2.0 error codes.
pub mod error_code {
    pub const PARSE_ERROR: i64 = -32700;
    pub const INVALID_REQUEST: i64 = -32600;
    pub const METHOD_NOT_FOUND: i64 = -32601;
    pub const INVALID_PARAMS: i64 = -32602;
    pub const INTERNAL_ERROR: i64 = -32603;
}

/// Validated MCP JSON-RPC request identifier (`string | integer`).
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(untagged)]
pub enum RequestId {
    Int(i64),
    Str(String),
}

impl RequestId {
    /// Parses a JSON value into a valid MCP `RequestId`, rejecting null, floats, booleans, and containers.
    pub fn parse(value: &Value) -> Result<Self, String> {
        match value {
            Value::Number(num) => num
                .as_i64()
                .map(Self::Int)
                .ok_or_else(|| "JSON-RPC `id` number must be an integer".to_string()),
            Value::String(text) => Ok(Self::Str(text.clone())),
            Value::Null => Err("JSON-RPC `id` must not be null".to_string()),
            _ => Err("JSON-RPC `id` must be a string or integer".to_string()),
        }
    }
}

/// Validated incoming JSON-RPC 2.0 request (expects a response).
#[derive(Debug, Clone, PartialEq)]
pub struct JsonRpcRequest {
    pub id: RequestId,
    pub method: String,
    pub params: Option<Value>,
}

/// Validated incoming JSON-RPC 2.0 notification (must not receive a response).
#[derive(Debug, Clone, PartialEq)]
pub struct JsonRpcNotification {
    pub method: String,
    pub params: Option<Value>,
}

/// Parsed incoming JSON-RPC 2.0 message.
#[derive(Debug, Clone, PartialEq)]
pub enum IncomingJsonRpc {
    Request(JsonRpcRequest),
    Notification(JsonRpcNotification),
}

/// JSON-RPC 2.0 error object.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct JsonRpcError {
    pub code: i64,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<Value>,
}

/// JSON-RPC 2.0 response envelope.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct JsonRpcResponse {
    pub jsonrpc: String,
    pub id: Option<RequestId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<JsonRpcError>,
}

impl JsonRpcResponse {
    pub fn ok(id: RequestId, result: Value) -> Self {
        Self {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id: Some(id),
            result: Some(result),
            error: None,
        }
    }

    pub fn error(id: Option<RequestId>, code: i64, message: impl Into<String>) -> Self {
        Self {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id,
            result: None,
            error: Some(JsonRpcError {
                code,
                message: message.into(),
                data: None,
            }),
        }
    }

    pub fn error_with_data(
        id: Option<RequestId>,
        code: i64,
        message: impl Into<String>,
        data: Value,
    ) -> Self {
        Self {
            jsonrpc: JSONRPC_VERSION.to_string(),
            id,
            result: None,
            error: Some(JsonRpcError {
                code,
                message: message.into(),
                data: Some(data),
            }),
        }
    }
}

/// Parses and validates a single JSON-RPC 2.0 line into a request or notification.
///
/// On failure, returns the spec-compliant JSON-RPC error response to send back.
pub fn parse_incoming_jsonrpc(raw: &[u8]) -> Result<IncomingJsonRpc, Box<JsonRpcResponse>> {
    let value: Value = serde_json::from_slice(raw).map_err(|err| {
        Box::new(JsonRpcResponse::error(
            None,
            error_code::PARSE_ERROR,
            format!("Parse error: {err}"),
        ))
    })?;

    let Value::Object(mut obj) = value else {
        return Err(Box::new(JsonRpcResponse::error(
            None,
            error_code::INVALID_REQUEST,
            "JSON-RPC message must be a JSON object",
        )));
    };

    let id = match obj.remove("id") {
        None => None,
        Some(raw_id) => Some(RequestId::parse(&raw_id).map_err(|msg| {
            Box::new(JsonRpcResponse::error(
                None,
                error_code::INVALID_REQUEST,
                msg,
            ))
        })?),
    };

    let version_ok = obj
        .get("jsonrpc")
        .and_then(Value::as_str)
        .is_some_and(|v| v == JSONRPC_VERSION);
    if !version_ok {
        return Err(Box::new(JsonRpcResponse::error(
            id,
            error_code::INVALID_REQUEST,
            "Invalid Request: `jsonrpc` must be \"2.0\"",
        )));
    }

    let Some(method) = extract_non_empty_method(&mut obj) else {
        return Err(Box::new(JsonRpcResponse::error(
            id,
            error_code::INVALID_REQUEST,
            "Invalid Request: `method` must be a non-empty string",
        )));
    };

    let params = match obj.remove("params") {
        None | Some(Value::Null) => None,
        Some(val @ (Value::Object(_) | Value::Array(_))) => Some(val),
        Some(_) => {
            return Err(Box::new(JsonRpcResponse::error(
                id,
                error_code::INVALID_PARAMS,
                "Invalid params: `params` must be an object or array",
            )));
        }
    };

    match id {
        Some(id) => Ok(IncomingJsonRpc::Request(JsonRpcRequest {
            id,
            method,
            params,
        })),
        None => Ok(IncomingJsonRpc::Notification(JsonRpcNotification {
            method,
            params,
        })),
    }
}

fn extract_non_empty_method(obj: &mut Map<String, Value>) -> Option<String> {
    let method = match obj.remove("method") {
        Some(Value::String(s)) => s,
        _ => return None,
    };
    if method.trim().is_empty() {
        None
    } else {
        Some(method)
    }
}

/// Negotiates an MCP protocol version against [`SUPPORTED_PROTOCOL_VERSIONS`].
pub fn negotiate_protocol_version(requested: &str) -> String {
    let trimmed = requested.trim();
    if SUPPORTED_PROTOCOL_VERSIONS.contains(&trimmed) {
        trimmed.to_string()
    } else {
        MCP_PROTOCOL_VERSION.to_string()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ClientInfo {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct InitializeParams {
    pub protocol_version: String,
    #[serde(default)]
    pub capabilities: Value,
    #[serde(default)]
    pub client_info: Option<ClientInfo>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ToolsCapability {
    pub list_changed: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerCapabilities {
    pub tools: ToolsCapability,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub name: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InitializeResult {
    pub protocol_version: String,
    pub capabilities: ServerCapabilities,
    pub server_info: ServerInfo,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub instructions: Option<String>,
}

/// Behavioral hints advertised for an MCP tool in `tools/list`.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ToolAnnotations {
    pub read_only_hint: bool,
    pub destructive_hint: bool,
    pub idempotent_hint: bool,
    pub open_world_hint: bool,
}

impl ToolAnnotations {
    /// Annotations for local read-only, idempotent lookup tools.
    pub const fn read_only() -> Self {
        Self {
            read_only_hint: true,
            destructive_hint: false,
            idempotent_hint: true,
            open_world_hint: false,
        }
    }

    /// Annotations for local non-destructive, non-idempotent creation tools.
    pub const fn create() -> Self {
        Self {
            read_only_hint: false,
            destructive_hint: false,
            idempotent_hint: false,
            open_world_hint: false,
        }
    }

    /// Annotations for local destructive (overwriting), idempotent update tools.
    pub const fn destructive_update() -> Self {
        Self {
            read_only_hint: false,
            destructive_hint: true,
            idempotent_hint: true,
            open_world_hint: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ToolDefinition {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
    pub output_schema: Value,
    pub annotations: ToolAnnotations,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ListToolsResult {
    pub tools: Vec<ToolDefinition>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CallToolParams {
    pub name: String,
    #[serde(default)]
    pub arguments: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ToolContent {
    Text { text: String },
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct CallToolResult {
    pub content: Vec<ToolContent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub structured_content: Option<Value>,
    pub is_error: bool,
}

impl CallToolResult {
    /// Builds a successful MCP tool response carrying both pretty-printed JSON text
    /// and `structuredContent`.
    pub fn success_json(payload: Value) -> Result<Self, String> {
        let text = serde_json::to_string_pretty(&payload)
            .map_err(|e| format!("Failed to serialize tool output: {e}"))?;
        Ok(Self {
            content: vec![ToolContent::Text { text }],
            structured_content: Some(payload),
            is_error: false,
        })
    }

    /// Builds an MCP tool-level error result (`isError: true`).
    pub fn error_text(message: impl Into<String>) -> Self {
        Self {
            content: vec![ToolContent::Text {
                text: message.into(),
            }],
            structured_content: None,
            is_error: true,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_requests_and_notifications_and_rejects_malformed_envelopes() {
        let req = parse_incoming_jsonrpc(
            br#"{"jsonrpc":"2.0","id":42,"method":"tools/list","params":{}}"#,
        )
        .unwrap();
        assert_eq!(
            req,
            IncomingJsonRpc::Request(JsonRpcRequest {
                id: RequestId::Int(42),
                method: "tools/list".to_string(),
                params: Some(json!({})),
            })
        );

        let notif =
            parse_incoming_jsonrpc(br#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#)
                .unwrap();
        assert_eq!(
            notif,
            IncomingJsonRpc::Notification(JsonRpcNotification {
                method: "notifications/initialized".to_string(),
                params: None,
            })
        );

        let parse_err = parse_incoming_jsonrpc(b"{not-json").unwrap_err();
        assert_eq!(parse_err.id, None);
        assert_eq!(
            parse_err.error.as_ref().unwrap().code,
            error_code::PARSE_ERROR
        );

        let null_id_err =
            parse_incoming_jsonrpc(br#"{"jsonrpc":"2.0","id":null,"method":"ping"}"#).unwrap_err();
        assert_eq!(null_id_err.id, None);
        assert_eq!(
            null_id_err.error.as_ref().unwrap().code,
            error_code::INVALID_REQUEST
        );

        let bad_version =
            parse_incoming_jsonrpc(br#"{"jsonrpc":"1.0","id":"req-1","method":"ping"}"#)
                .unwrap_err();
        assert_eq!(bad_version.id, Some(RequestId::Str("req-1".to_string())));
        assert_eq!(
            bad_version.error.as_ref().unwrap().code,
            error_code::INVALID_REQUEST
        );

        let bad_params =
            parse_incoming_jsonrpc(br#"{"jsonrpc":"2.0","id":7,"method":"ping","params":"bad"}"#)
                .unwrap_err();
        assert_eq!(bad_params.id, Some(RequestId::Int(7)));
        assert_eq!(
            bad_params.error.as_ref().unwrap().code,
            error_code::INVALID_PARAMS
        );
    }

    #[test]
    fn negotiates_supported_and_fallback_protocol_versions() {
        assert_eq!(negotiate_protocol_version("2025-03-26"), "2025-03-26");
        assert_eq!(negotiate_protocol_version("2024-11-05"), "2024-11-05");
        assert_eq!(
            negotiate_protocol_version("2099-01-01"),
            MCP_PROTOCOL_VERSION
        );
    }

    #[test]
    fn response_serialization_always_includes_id_even_when_null() {
        let err = JsonRpcResponse::error(None, error_code::PARSE_ERROR, "Parse error");
        let raw = serde_json::to_value(&err).unwrap();
        assert!(raw.get("id").is_some_and(Value::is_null));
        assert_eq!(raw["jsonrpc"], "2.0");
        assert_eq!(raw["error"]["code"], error_code::PARSE_ERROR);
    }

    #[test]
    fn tool_definition_serializes_annotations_and_output_schema_in_camel_case() {
        let def = ToolDefinition {
            name: "projects_list".to_string(),
            description: "Lists projects".to_string(),
            input_schema: json!({"type": "object", "properties": {}, "required": [], "additionalProperties": false}),
            output_schema: json!({"type": "object", "properties": {}, "required": [], "additionalProperties": false}),
            annotations: ToolAnnotations::read_only(),
        };

        let raw = serde_json::to_value(&def).unwrap();
        assert_eq!(raw["inputSchema"], def.input_schema);
        assert_eq!(raw["outputSchema"], def.output_schema);
        assert_eq!(
            raw["annotations"],
            json!({
                "readOnlyHint": true,
                "destructiveHint": false,
                "idempotentHint": true,
                "openWorldHint": false,
            })
        );

        let roundtrip: ToolDefinition = serde_json::from_value(raw).unwrap();
        assert_eq!(roundtrip, def);
    }
}
