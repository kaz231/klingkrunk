use crate::db::Project;
use crate::slack_mcp::{
    DEFAULT_CLIENT_ID, SlackAccountStatus, SlackEndpoints, connect_slack_mcp_with_endpoints,
    disconnect_slack_account_from_conn, list_slack_accounts_from_conn,
};
use crate::{DbState, HttpClientState, db};
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

/// Returns the default Slack OAuth client ID bundled with the app.
#[tauri::command]
pub fn get_slack_default_client_id() -> &'static str {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_slack_default_client_id");
    DEFAULT_CLIENT_ID
}

/// Lists all connected Slack accounts along with the count of projects using each.
#[tauri::command]
pub fn list_slack_accounts(db: State<'_, DbState>) -> Result<Vec<SlackAccountStatus>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_slack_accounts");
    let conn = db.lock("list_slack_accounts")?;
    list_slack_accounts_from_conn(&conn).map_err(|e| e.to_string())
}

/// Starts the Slack OAuth PKCE flow in the system browser and persists the connected workspace.
#[tauri::command]
pub async fn connect_slack_mcp(
    app: AppHandle,
    db: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
    client_id: Option<String>,
    client_secret: Option<String>,
    redirect_uri: Option<String>,
) -> Result<SlackAccountStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("connect_slack_mcp");
    let endpoints = SlackEndpoints::default();
    connect_slack_mcp_with_endpoints(
        &http_state.api,
        &db.0,
        client_id,
        client_secret,
        redirect_uri,
        &endpoints,
        |auth_url| {
            app.opener()
                .open_url(auth_url, None::<&str>)
                .map_err(|e| format!("Failed opening browser for Slack OAuth: {e}"))
        },
    )
    .await
}

/// Disconnects a Slack workspace connector, requesting confirmation if projects still reference it.
#[tauri::command]
pub fn disconnect_slack_account(
    db: State<'_, DbState>,
    connector_id: String,
    force: Option<bool>,
) -> Result<Value, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("disconnect_slack_account");
    let mut conn = db.lock("disconnect_slack_account")?;
    disconnect_slack_account_from_conn(&mut conn, &connector_id, force.unwrap_or(false))
}

/// Associates (or clears) the Slack workspace connector for a project.
#[tauri::command]
pub fn set_project_slack_account(
    db: State<'_, DbState>,
    project_id: i64,
    connector_id: Option<String>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_slack_account");
    let conn = db.lock("set_project_slack_account")?;
    db::set_project_slack_connector(&conn, project_id, connector_id.as_deref())
}
