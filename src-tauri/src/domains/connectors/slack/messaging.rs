use super::oauth::{PROVIDER_ID, SlackEndpoints, refresh_slack_token_if_needed};
use crate::db::DbState;
use crate::domains::connectors::mcp::{McpClient, McpClientConfig};
use crate::domains::connectors::repository::{
    ConnectorRecord, get_connector, list_connectors_by_provider,
};
use crate::domains::projects::get_project;
use serde_json::json;
use std::sync::Mutex;

pub async fn send_slack_message_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    channel_id: &str,
    message: &str,
    endpoints: &SlackEndpoints,
) -> Result<(String, String), String> {
    let channel = channel_id.trim();
    if channel.is_empty() {
        return Err("Slack channel_id is empty.".to_string());
    }

    let connector_record = {
        let conn = crate::diagnostics::lock_db_mutex(conn_mutex, "slack_mcp::send_slack_message")?;
        let project = get_project(&conn, project_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Project {project_id} not found."))?;

        if let Some(ref cid) = project.slack_connector_id {
            get_connector(&conn, cid)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| {
                    "Assigned Slack workspace was not found. Reconnect or reassign in Settings."
                        .to_string()
                })?
        } else {
            let all = list_connectors_by_provider(&conn, PROVIDER_ID).map_err(|e| e.to_string())?;
            let connected: Vec<ConnectorRecord> = all
                .into_iter()
                .filter(|c| c.status == "connected" && c.access_token.is_some())
                .collect();
            if connected.len() == 1 {
                connected.into_iter().next().unwrap()
            } else if connected.is_empty() {
                return Err(
                    "No Slack workspace connected. Connect one in Settings -> Connectors."
                        .to_string(),
                );
            } else {
                return Err(
                    "Multiple Slack workspaces connected. Assign one to this project in Projects."
                        .to_string(),
                );
            }
        }
    };

    let refreshed =
        refresh_slack_token_if_needed(http, conn_mutex, connector_record, endpoints).await?;
    let access_token = refreshed
        .access_token
        .clone()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Slack connector has no access token.".to_string())?;
    let workspace_name = refreshed
        .tenant_name
        .clone()
        .or_else(|| refreshed.tenant_id.clone())
        .unwrap_or_else(|| "Slack".to_string());

    let mcp_config = McpClientConfig::new(&endpoints.mcp_endpoint, "Slack MCP")
        .with_protocol_version(None)
        .with_initialized_params(None)
        .with_ignore_initialized_notify_error(true)
        .with_http_fallback(endpoints.http_fallback.clone());
    let mut client = McpClient::connect(mcp_config, http.clone(), access_token).await?;
    let output = client
        .call_tool_text(
            "slack_send_message",
            json!({
                "channel_id": channel,
                "message": message,
            }),
        )
        .await?;

    Ok((workspace_name, output))
}

pub async fn send_slack_message(
    http: &reqwest::Client,
    db: &DbState,
    project_id: i64,
    channel_id: &str,
    message: &str,
) -> Result<(String, String), String> {
    send_slack_message_with_endpoints(
        http,
        &db.0,
        project_id,
        channel_id,
        message,
        &SlackEndpoints::default(),
    )
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::connectors::mcp::{
        extract_tool_text_output_with_label, parse_mcp_response_with_label,
    };
    use crate::domains::connectors::repository::upsert_connector;
    use crate::domains::connectors::slack::oauth::MCP_ENDPOINT;
    use crate::domains::projects::set_project_slack_connector;
    use serde_json::Value;

    #[test]
    fn test_parse_mcp_response_json_success_error_and_null_error() {
        let parse_slack = |ct: &str, body: &str, id: Option<u64>| {
            parse_mcp_response_with_label("Slack MCP", ct, body, id)
        };

        let empty_err = parse_slack("application/json", "", Some(1)).unwrap_err();
        assert!(empty_err.contains("Empty response"));
        let ws_err = parse_slack("application/json", "   \n\t ", Some(1)).unwrap_err();
        assert!(ws_err.contains("Empty response"));

        let bad_json = parse_slack("application/json", "{not-json", Some(1)).unwrap_err();
        assert!(bad_json.contains("Invalid JSON"));

        let ok = parse_slack(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}"#,
            Some(1),
        )
        .unwrap();
        assert_eq!(ok, json!({ "ok": true }));

        let null_result = parse_slack(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"result":null}"#,
            Some(1),
        )
        .unwrap();
        assert_eq!(null_result, Value::Null);

        let null_err = parse_slack(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"error":null,"result":{"ok":true}}"#,
            Some(1),
        )
        .unwrap();
        assert_eq!(null_err, json!({ "ok": true }));

        let rpc_err = parse_slack(
            "application/json",
            r#"{"jsonrpc":"2.0","id":1,"error":{"code":-32000,"message":"bad"}}"#,
            Some(1),
        )
        .unwrap_err();
        assert!(rpc_err.contains("Slack MCP error"));

        let raw_obj = parse_slack("application/json", r#"{"plain":"value"}"#, None).unwrap();
        assert_eq!(raw_obj, json!({ "plain": "value" }));
    }

    #[test]
    fn test_parse_mcp_response_sse_stream_expected_id_and_done() {
        let parse_slack = |ct: &str, body: &str, id: Option<u64>| {
            parse_mcp_response_with_label("Slack MCP", ct, body, id)
        };
        let sse = "\
event: message
data:

data: keepalive
data: {\"jsonrpc\":\"2.0\",\"id\":1,\"result\":{\"step\":\"other\"}}
data: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"step\":\"first\"}}
data: {\"jsonrpc\":\"2.0\",\"id\":2,\"error\":null,\"result\":{\"step\":\"second\"}}
data: [DONE]
";
        let matched = parse_slack("text/event-stream", sse, Some(2)).unwrap();
        assert_eq!(matched, json!({ "step": "second" }));

        let any_id = parse_slack("text/event-stream", sse, None).unwrap();
        assert_eq!(any_id, json!({ "step": "second" }));

        let missing_id = parse_slack("text/event-stream", sse, Some(99)).unwrap_err();
        assert_eq!(missing_id, "Slack MCP SSE stream yielded no result");
    }

    #[test]
    fn test_parse_mcp_response_sse_case_insensitive_header_and_error() {
        let parse_slack = |ct: &str, body: &str, id: Option<u64>| {
            parse_mcp_response_with_label("Slack MCP", ct, body, id)
        };
        let sse_with_comment = "\
: ping
id: 1
data: {\"jsonrpc\":\"2.0\",\"id\":7,\"result\":{\"delivered\":true}}
";
        let parsed = parse_slack(
            "Text/Event-Stream; charset=utf-8",
            sse_with_comment,
            Some(7),
        )
        .unwrap();
        assert_eq!(parsed, json!({ "delivered": true }));

        let sse_error = "\
event: message
data: {\"jsonrpc\":\"2.0\",\"id\":7,\"error\":{\"code\":403,\"message\":\"denied\"}}
";
        let err = parse_slack("TEXT/EVENT-STREAM", sse_error, Some(7)).unwrap_err();
        assert!(err.contains("Slack MCP error"));
        assert!(err.contains("denied"));
    }

    #[test]
    fn test_extract_mcp_text_output_content_and_fallback() {
        let extract_slack = |val: &Value| extract_tool_text_output_with_label("Slack MCP", val);
        let single = json!({
            "content": [{ "type": "text", "text": "hello" }]
        });
        assert_eq!(extract_slack(&single).unwrap(), "hello");

        let multi = json!({
            "content": [
                { "type": "text", "text": "line 1" },
                { "type": "image", "data": "base64..." },
                { "type": "text", "text": "line 2" }
            ]
        });
        assert_eq!(extract_slack(&multi).unwrap(), "line 1\nline 2");

        let empty_text = json!({
            "content": [{ "type": "text", "text": "" }]
        });
        assert_eq!(extract_slack(&empty_text).unwrap(), "");

        let empty_content = json!({ "content": [], "ok": true });
        let fallback_empty = extract_slack(&empty_content).unwrap();
        assert_eq!(
            fallback_empty,
            serde_json::to_string_pretty(&empty_content).unwrap()
        );

        let no_content = json!({ "status": "queued" });
        assert_eq!(
            extract_slack(&no_content).unwrap(),
            serde_json::to_string_pretty(&no_content).unwrap()
        );
    }

    #[test]
    fn test_extract_mcp_text_output_is_error_handling() {
        let extract_slack = |val: &Value| extract_tool_text_output_with_label("Slack MCP", val);
        let err_text = json!({
            "isError": true,
            "content": [{ "type": "text", "text": "channel_not_found" }]
        });
        assert_eq!(
            extract_slack(&err_text).unwrap_err(),
            "Slack MCP tool returned error: channel_not_found"
        );

        let err_no_content = json!({ "isError": true, "code": 500 });
        let err = extract_slack(&err_no_content).unwrap_err();
        assert!(err.starts_with("Slack MCP tool returned error: "));
        assert!(err.contains("\"code\": 500"));

        let not_err_bool = json!({
            "isError": false,
            "content": [{ "type": "text", "text": "ok" }]
        });
        assert_eq!(extract_slack(&not_err_bool).unwrap(), "ok");

        let non_bool_flag = json!({
            "isError": "true",
            "content": [{ "type": "text", "text": "still ok" }]
        });
        assert_eq!(extract_slack(&non_bool_flag).unwrap(), "still ok");
    }

    #[test]
    fn test_send_slack_message_pre_network_validation_errors() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();

        let tmp = crate::test_support::tempdir().unwrap();
        let proj_dir = tmp.path().join("proj");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let project =
            crate::domains::projects::add_project(&conn, proj_dir.to_str().unwrap()).unwrap();

        // Add non-matching connectors: disconnected Slack and connected GitHub
        upsert_connector(
            &conn,
            &ConnectorRecord {
                id: "slack:disconnected".to_string(),
                provider: PROVIDER_ID.to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                client_id: None,
                client_secret: None,
                access_token: Some("xoxp-dis".to_string()),
                refresh_token: None,
                token_expires_at: None,
                scope: None,
                account_name: None,
                account_email: None,
                account_id: None,
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                status: "disconnected".to_string(),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            },
        )
        .unwrap();
        upsert_connector(
            &conn,
            &ConnectorRecord {
                id: "github:1".to_string(),
                provider: "github".to_string(),
                endpoint: "https://api.github.com".to_string(),
                client_id: None,
                client_secret: None,
                access_token: Some("gho_1".to_string()),
                refresh_token: None,
                token_expires_at: None,
                scope: None,
                account_name: None,
                account_email: None,
                account_id: None,
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                status: "connected".to_string(),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            },
        )
        .unwrap();

        let db = DbState(std::sync::Mutex::new(conn));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. Blank channel_id fails before touching DB
        let err_empty_channel = rt
            .block_on(send_slack_message(&http, &db, project.id, "   ", "hello"))
            .unwrap_err();
        assert_eq!(err_empty_channel, "Slack channel_id is empty.");

        // 2. Missing project fails
        let err_missing_proj = rt
            .block_on(send_slack_message(&http, &db, 9999, "C123", "hello"))
            .unwrap_err();
        assert_eq!(err_missing_proj, "Project 9999 not found.");

        // 3. Unassigned project with 0 connected Slack workspaces fails
        let err_no_slack = rt
            .block_on(send_slack_message(&http, &db, project.id, "C123", "hello"))
            .unwrap_err();
        assert!(err_no_slack.contains("No Slack workspace connected"));

        // 4. Assigned missing connector ID fails (simulate dangling ID in DB)
        {
            let guard = db.0.lock().unwrap();
            guard
                .execute(
                    "UPDATE projects SET slack_connector_id = ?2 WHERE id = ?1",
                    rusqlite::params![project.id, "slack:missing"],
                )
                .unwrap();
        }
        let err_missing_assigned = rt
            .block_on(send_slack_message(&http, &db, project.id, "C123", "hello"))
            .unwrap_err();
        assert!(err_missing_assigned.contains("Assigned Slack workspace was not found"));

        // 5. Unassigned project with 2 connected Slack workspaces fails with ambiguity error
        {
            let guard = db.0.lock().unwrap();
            set_project_slack_connector(&guard, project.id, None).unwrap();
            for id in ["slack:T1", "slack:T2"] {
                upsert_connector(
                    &guard,
                    &ConnectorRecord {
                        id: id.to_string(),
                        provider: PROVIDER_ID.to_string(),
                        endpoint: MCP_ENDPOINT.to_string(),
                        client_id: None,
                        client_secret: None,
                        access_token: Some("xoxp-ok".to_string()),
                        refresh_token: None,
                        token_expires_at: None,
                        scope: None,
                        account_name: None,
                        account_email: None,
                        account_id: None,
                        tenant_id: None,
                        tenant_name: None,
                        tenant_url: None,
                        sites_json: None,
                        status: "connected".to_string(),
                        last_error: None,
                        updated_at: String::new(),
                        created_at: String::new(),
                    },
                )
                .unwrap();
            }
        }
        let err_multi = rt
            .block_on(send_slack_message(&http, &db, project.id, "C123", "hello"))
            .unwrap_err();
        assert!(err_multi.contains("Multiple Slack workspaces connected"));
    }
}
