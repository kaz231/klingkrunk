use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::connectors::slack::{
    self as slack_mcp, SlackAccountStatus, SlackEndpoints, SlackOAuthExchangeParams,
};
use klingkrunk_core::domains::projects::Project;
use klingkrunk_core::http::HttpClientState;
use serde_json::Value;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;

/// Returns the default Slack OAuth client ID.
#[tauri::command]
pub fn get_slack_default_client_id() -> &'static str {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_slack_default_client_id");
    slack_mcp::DEFAULT_CLIENT_ID
}

/// Lists all persisted Slack accounts with their assigned project counts.
#[tauri::command]
pub fn list_slack_accounts(db: State<'_, DbState>) -> Result<Vec<SlackAccountStatus>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_slack_accounts");
    let conn = db.lock("list_slack_accounts")?;
    slack_mcp::list_slack_accounts_from_conn(&conn).map_err(|e| e.to_string())
}

/// Runs the browser PKCE OAuth flow to connect a Slack workspace.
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
    let prepared = slack_mcp::prepare_slack_oauth_with_endpoints(
        client_id.as_deref(),
        client_secret.as_deref(),
        redirect_uri.as_deref(),
        &endpoints,
    )?;

    app.opener()
        .open_url(&prepared.auth_url, None::<&str>)
        .map_err(|e| format!("Failed opening browser for Slack OAuth: {e}"))?;

    let listener = prepared.listener;
    let state_clone = prepared.oauth_state;
    let code = tokio::task::spawn_blocking(move || {
        slack_mcp::wait_for_slack_oauth_callback(listener, &state_clone)
    })
    .await
    .map_err(|e| format!("Slack OAuth callback task failed: {e}"))??;

    slack_mcp::complete_slack_oauth_with_endpoints(
        &http_state.api,
        &db.0,
        SlackOAuthExchangeParams {
            client_id: &prepared.client_id,
            client_secret: prepared.client_secret.as_deref(),
            code: &code,
            redirect_uri: &prepared.redirect_uri,
            code_verifier: &prepared.code_verifier,
        },
        &endpoints,
    )
    .await
}

/// Disconnects a Slack workspace connector, requesting confirmation when projects use it unless `force` is true.
#[tauri::command]
pub fn disconnect_slack_account(
    db: State<'_, DbState>,
    connector_id: String,
    force: Option<bool>,
) -> Result<Value, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("disconnect_slack_account");
    let conn = db.lock("disconnect_slack_account")?;
    slack_mcp::disconnect_slack_account_in_conn(&conn, &connector_id, force.unwrap_or(false))
}

/// Assigns or clears the Slack connector account for a project.
#[tauri::command]
pub fn set_project_slack_account(
    db: State<'_, DbState>,
    project_id: i64,
    connector_id: Option<String>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_slack_account");
    let conn = db.lock("set_project_slack_account")?;
    slack_mcp::set_project_slack_account_in_conn(&conn, project_id, connector_id.as_deref())
}
