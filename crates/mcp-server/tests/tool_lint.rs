mod common;

use common::tokenize_words;
use klingkrunk_core::local_ipc::{IpcRequestPayload, IpcResponseData};
use klingkrunk_mcp_server::ipc_client::{IpcClient, IpcClientError};
use klingkrunk_mcp_server::protocol::{
    IncomingJsonRpc, JsonRpcRequest, ListToolsResult, MCP_PROTOCOL_VERSION, METHOD_INITIALIZE,
    METHOD_TOOLS_LIST, RequestId, ToolDefinition,
};
use klingkrunk_mcp_server::server::McpServer;
use klingkrunk_mcp_server::tools::{ALL_TOOL_NAMES, list_tool_definitions};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::future::Future;
use std::pin::Pin;
use std::sync::Arc;

const MAX_TOOL_NAME_LEN: usize = 128;
const MIN_DESCRIPTION_WORDS: usize = 8;
const MAX_DESCRIPTION_OVERLAP_RATIO: f64 = 0.50;
const ANNOTATION_HINT_KEYS: [&str; 4] = [
    "readOnlyHint",
    "destructiveHint",
    "idempotentHint",
    "openWorldHint",
];

struct NoopIpcClient;

impl IpcClient for NoopIpcClient {
    fn call<'a>(
        &'a self,
        _payload: IpcRequestPayload,
    ) -> Pin<Box<dyn Future<Output = Result<IpcResponseData, IpcClientError>> + Send + 'a>> {
        Box::pin(async {
            Err(IpcClientError::HostUnavailable(
                "unused in tools/list audit".into(),
            ))
        })
    }
}

async fn fetch_tools_list_json() -> Value {
    let mut server = McpServer::new(Arc::new(NoopIpcClient));
    let init_resp = server
        .handle_message(IncomingJsonRpc::Request(JsonRpcRequest {
            id: RequestId::Int(1),
            method: METHOD_INITIALIZE.to_string(),
            params: Some(json!({
                "protocolVersion": MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": { "name": "mcp-tool-lint", "version": "1.0" }
            })),
        }))
        .await
        .expect("initialize must return a response");
    assert!(
        init_resp.error.is_none(),
        "initialize failed: {:?}",
        init_resp.error
    );

    let list_resp = server
        .handle_message(IncomingJsonRpc::Request(JsonRpcRequest {
            id: RequestId::Int(2),
            method: METHOD_TOOLS_LIST.to_string(),
            params: Some(json!({})),
        }))
        .await
        .expect("tools/list must return a response");
    assert!(
        list_resp.error.is_none(),
        "tools/list failed: {:?}",
        list_resp.error
    );
    list_resp.result.expect("tools/list must have result")
}

fn is_valid_snake_case_tool_name(name: &str) -> bool {
    if name.is_empty() || name.len() > MAX_TOOL_NAME_LEN {
        return false;
    }
    let bytes = name.as_bytes();
    if !bytes[0].is_ascii_lowercase() {
        return false;
    }
    if bytes[bytes.len() - 1] == b'_' {
        return false;
    }
    let mut prev_underscore = false;
    for &b in bytes {
        let valid_char = b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_';
        if !valid_char {
            return false;
        }
        if b == b'_' && prev_underscore {
            return false;
        }
        prev_underscore = b == b'_';
    }
    true
}

fn schema_types(schema: &Value) -> Vec<&str> {
    match schema.get("type") {
        Some(Value::String(ty)) => vec![ty.as_str()],
        Some(Value::Array(types)) => types.iter().filter_map(Value::as_str).collect(),
        _ => Vec::new(),
    }
}

fn lint_schema_node(schema: &Value, path: &str, require_non_empty_object_props: bool) {
    let types = schema_types(schema);
    assert!(
        !types.is_empty(),
        "schema at {path} must declare an explicit non-empty `type` (no bare untyped schemas)"
    );

    if types.contains(&"object") {
        let props = schema
            .get("properties")
            .and_then(Value::as_object)
            .unwrap_or_else(|| {
                panic!("object schema at {path} is bare: missing `properties` object")
            });

        let allows_empty_nullable = types.contains(&"null") && !require_non_empty_object_props;
        if !allows_empty_nullable {
            assert!(
                !props.is_empty(),
                "object schema at {path} is bare: `properties` must not be empty"
            );
        }

        assert_eq!(
            schema.get("additionalProperties"),
            Some(&Value::Bool(false)),
            "object schema at {path} must explicitly set `additionalProperties: false`"
        );

        let required = schema
            .get("required")
            .and_then(Value::as_array)
            .unwrap_or_else(|| {
                panic!("object schema at {path} must declare an explicit `required` array")
            });

        let mut seen_required = HashSet::new();
        for req in required {
            let req_name = req
                .as_str()
                .unwrap_or_else(|| panic!("non-string entry in `required` at {path}: {req}"));
            assert!(
                props.contains_key(req_name),
                "`required` key `{req_name}` at {path} does not exist in `properties`"
            );
            assert!(
                seen_required.insert(req_name),
                "duplicate `required` key `{req_name}` at {path}"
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
                "property `{prop_path}` must declare a non-empty `description`"
            );
            // Nested non-root object properties can be intentionally empty nullable configs (e.g. start_config).
            lint_schema_node(prop_schema, &prop_path, false);
        }
    }

    if types.contains(&"array") {
        let items = schema
            .get("items")
            .unwrap_or_else(|| panic!("array schema at {path} must declare `items`"));
        lint_schema_node(items, &format!("{path}[]"), true);
    }
}

#[test]
fn tool_names_are_unique_valid_snake_case_and_bounded() {
    let tools = list_tool_definitions();
    assert!(!tools.is_empty(), "tool catalog must not be empty");

    let mut seen = HashSet::new();
    for tool in &tools {
        assert!(
            is_valid_snake_case_tool_name(&tool.name),
            "tool name `{}` must be 1..=128 chars of valid snake_case ([a-z0-9_], starting with [a-z], no trailing or double `_`)",
            tool.name
        );
        assert!(
            seen.insert(tool.name.clone()),
            "duplicate tool name `{}` in tools/list",
            tool.name
        );
    }

    // Verify helper rejects invalid names too.
    assert!(!is_valid_snake_case_tool_name(""));
    assert!(!is_valid_snake_case_tool_name(
        &"a".repeat(MAX_TOOL_NAME_LEN + 1)
    ));
    assert!(!is_valid_snake_case_tool_name("ProjectsList"));
    assert!(!is_valid_snake_case_tool_name("projects-list"));
    assert!(!is_valid_snake_case_tool_name("projects__list"));
    assert!(!is_valid_snake_case_tool_name("_projects_list"));
    assert!(!is_valid_snake_case_tool_name("projects_list_"));
    assert!(is_valid_snake_case_tool_name(
        &"a".repeat(MAX_TOOL_NAME_LEN)
    ));
}

#[tokio::test]
async fn tools_list_ordering_is_deterministic_across_calls() {
    let direct_a = list_tool_definitions();
    let direct_b = list_tool_definitions();
    assert_eq!(direct_a, direct_b);

    let names_from_defs: Vec<&str> = direct_a.iter().map(|t| t.name.as_str()).collect();
    assert_eq!(names_from_defs.as_slice(), ALL_TOOL_NAMES);

    let wire_a = fetch_tools_list_json().await;
    let wire_b = fetch_tools_list_json().await;
    assert_eq!(
        wire_a, wire_b,
        "tools/list JSON response must be deterministic across server instances"
    );

    let parsed: ListToolsResult =
        serde_json::from_value(wire_a).expect("tools/list wire JSON must deserialize");
    assert_eq!(parsed.tools, direct_a);
}

#[test]
fn tool_descriptions_are_sufficiently_descriptive_and_pairwise_distinct() {
    let tools = list_tool_definitions();
    let word_sets: Vec<(&str, HashSet<String>)> = tools
        .iter()
        .map(|tool| {
            let trimmed = tool.description.trim();
            assert_eq!(
                trimmed, tool.description,
                "tool `{}` description must not have leading or trailing whitespace",
                tool.name
            );
            let words = tokenize_words(trimmed);
            assert!(
                words.len() >= MIN_DESCRIPTION_WORDS,
                "tool `{}` description must have at least {MIN_DESCRIPTION_WORDS} words, found {}",
                tool.name,
                words.len()
            );
            (tool.name.as_str(), words.into_iter().collect())
        })
        .collect();

    for i in 0..word_sets.len() {
        for j in (i + 1)..word_sets.len() {
            let (name_a, set_a) = &word_sets[i];
            let (name_b, set_b) = &word_sets[j];
            let shared = set_a.intersection(set_b).count();
            let min_len = set_a.len().min(set_b.len());
            let overlap_ratio = shared as f64 / min_len as f64;
            assert!(
                overlap_ratio < MAX_DESCRIPTION_OVERLAP_RATIO,
                "tools `{name_a}` and `{name_b}` share {shared}/{min_len} ({:.1}%) description words; must be < {:.0}%",
                overlap_ratio * 100.0,
                MAX_DESCRIPTION_OVERLAP_RATIO * 100.0
            );
        }
    }
}

#[tokio::test]
async fn tools_list_wire_payload_defines_explicit_annotations_and_strict_schemas() {
    let wire = fetch_tools_list_json().await;
    let tools_array = wire["tools"]
        .as_array()
        .expect("tools/list result must contain `tools` array");
    assert_eq!(tools_array.len(), ALL_TOOL_NAMES.len());

    for raw_tool in tools_array {
        let name = raw_tool["name"]
            .as_str()
            .expect("each wire tool must have string `name`");

        // Explicit annotations check on wire JSON.
        let annotations = raw_tool
            .get("annotations")
            .and_then(Value::as_object)
            .unwrap_or_else(|| panic!("tool `{name}` missing `annotations` object"));
        for hint_key in ANNOTATION_HINT_KEYS {
            assert!(
                annotations.get(hint_key).and_then(Value::as_bool).is_some(),
                "tool `{name}` annotations missing explicit boolean `{hint_key}`"
            );
        }
        if annotations["readOnlyHint"].as_bool() == Some(true) {
            assert_eq!(
                annotations["destructiveHint"].as_bool(),
                Some(false),
                "read-only tool `{name}` must not set destructiveHint: true"
            );
        }

        // Strict inputSchema check (root must be non-bare object).
        let input_schema = raw_tool
            .get("inputSchema")
            .unwrap_or_else(|| panic!("tool `{name}` missing `inputSchema`"));
        assert_eq!(
            input_schema.get("type").and_then(Value::as_str),
            Some("object"),
            "tool `{name}` inputSchema root must have `type: \"object\"`"
        );
        lint_schema_node(input_schema, &format!("{name}.inputSchema"), true);

        // Strict outputSchema check (root must be non-bare object with properties).
        let output_schema = raw_tool
            .get("outputSchema")
            .unwrap_or_else(|| panic!("tool `{name}` missing `outputSchema`"));
        assert_eq!(
            output_schema.get("type").and_then(Value::as_str),
            Some("object"),
            "tool `{name}` outputSchema root must have `type: \"object\"`"
        );
        lint_schema_node(output_schema, &format!("{name}.outputSchema"), true);
    }

    // Sanity check: confirm lint_schema_node rejects bare objects.
    let bare = std::panic::catch_unwind(|| {
        lint_schema_node(&json!({ "type": "object" }), "bare_test", true);
    });
    assert!(bare.is_err(), "bare object schema must fail lint");

    // Ensure ToolDefinition struct invariants match too.
    let defs: Vec<ToolDefinition> = list_tool_definitions();
    assert_eq!(defs.len(), tools_array.len());
}
