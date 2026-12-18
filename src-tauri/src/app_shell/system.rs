use crate::approval::{ApprovalDecision, ApprovalEventPayload};
use crate::tauri_adapters::ApprovalBrokerState;
use crate::{DbState, coding_agents, db, notifications, os, vscode};
use std::sync::Arc;
use tauri::State;

/// Resolves a pending tool-approval prompt (`allow` or `deny`) with optional user feedback.
#[tauri::command]
pub fn resolve_approval(
    state: State<'_, ApprovalBrokerState>,
    request_id: String,
    decision: String,
    feedback: Option<String>,
) -> Result<ApprovalEventPayload, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("resolve_approval");
    let parsed_decision = ApprovalDecision::parse(&decision).ok_or_else(|| {
        format!("Invalid approval decision `{decision}` (expected `allow` or `deny`)")
    })?;
    state
        .broker
        .resolve_approval(&request_id, parsed_decision, feedback)
}

/// Detects locally installed coding agent CLIs.
#[tauri::command]
pub fn detect_coding_agents() -> Vec<coding_agents::DetectedCodingAgent> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_coding_agents");
    coding_agents::CodingAgentsDetector::new().detect_available()
}

/// Lists available models for a given coding agent CLI.
#[tauri::command]
pub async fn list_coding_agent_models(
    agent_id: String,
) -> Result<Vec<coding_agents::CodingAgentModel>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_coding_agent_models");
    tauri::async_runtime::spawn_blocking(move || {
        match coding_agents::resolve_coding_agent(&agent_id) {
            Some(agent) => agent.list_models(),
            None => Ok(Vec::new()),
        }
    })
    .await
    .map_err(|e| format!("Failed to list coding agent models: {e}"))?
}

/// Opens a project folder in the OS file manager.
#[tauri::command]
pub fn open_project_folder(path: String, app: tauri::AppHandle) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_project_folder");
    let dir = std::path::Path::new(&path);
    if !dir.is_dir() {
        return Err(format!("Folder does not exist: {path}"));
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|e| e.to_string())
}

/// Returns whether VS Code CLI is available on the host.
#[tauri::command]
pub fn is_vscode_available() -> bool {
    let _ipc_guard = crate::diagnostics::ipc_guard("is_vscode_available");
    vscode::is_vscode_available()
}

/// Opens a project folder in VS Code.
#[tauri::command]
pub async fn open_project_in_vscode(path: String) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_project_in_vscode");
    tauri::async_runtime::spawn_blocking(move || vscode::open_project_in_vscode(&path))
        .await
        .map_err(|e| format!("Failed to launch VS Code: {e}"))?
}

/// Opens an external HTTP/HTTPS URL in the default browser.
#[tauri::command]
pub fn open_external_url(url: String, app: tauri::AppHandle) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_external_url");
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Only http and https URLs can be opened externally".to_string());
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Returns whether PR-ready desktop notifications are enabled.
#[tauri::command]
pub fn get_pr_ready_notifications_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_ready_notifications_enabled");
    let conn = state.lock("get_pr_ready_notifications_enabled")?;
    db::is_pr_ready_notifications_enabled(&conn).map_err(|e| e.to_string())
}

/// Enables or disables PR-ready desktop notifications.
#[tauri::command]
pub fn set_pr_ready_notifications_enabled(
    enabled: bool,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_pr_ready_notifications_enabled");
    let conn = state.lock("set_pr_ready_notifications_enabled")?;
    db::set_pr_ready_notifications_enabled(&conn, enabled).map_err(|e| e.to_string())
}

/// Returns whether PR-merged desktop notifications are enabled.
#[tauri::command]
pub fn get_pr_merged_notifications_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_merged_notifications_enabled");
    let conn = state.lock("get_pr_merged_notifications_enabled")?;
    db::is_pr_merged_notifications_enabled(&conn).map_err(|e| e.to_string())
}

/// Enables or disables PR-merged desktop notifications.
#[tauri::command]
pub fn set_pr_merged_notifications_enabled(
    enabled: bool,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_pr_merged_notifications_enabled");
    let conn = state.lock("set_pr_merged_notifications_enabled")?;
    db::set_pr_merged_notifications_enabled(&conn, enabled).map_err(|e| e.to_string())
}

/// Sends a test desktop notification via the OS adapter.
#[tauri::command]
pub async fn send_test_notification(os: State<'_, Arc<os::OsAdapters>>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("send_test_notification");
    notifications::send_test_notification(os.notifications.as_ref()).await
}

/// Returns whether preventing system sleep while workflows run is enabled.
#[tauri::command]
pub fn get_prevent_system_sleep_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_prevent_system_sleep_enabled");
    let conn = state.lock("get_prevent_system_sleep_enabled")?;
    db::is_prevent_system_sleep_enabled(&conn).map_err(|e| e.to_string())
}

/// Persists and applies the prevent-system-sleep preference.
#[tauri::command]
pub fn set_prevent_system_sleep_enabled(
    enabled: bool,
    state: State<'_, DbState>,
    sleep_inhibitor: State<'_, Arc<os::SleepInhibitor>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_prevent_system_sleep_enabled");
    {
        let conn = state.lock("set_prevent_system_sleep_enabled")?;
        db::set_prevent_system_sleep_enabled(&conn, enabled).map_err(|e| e.to_string())?;
    }
    sleep_inhibitor.set_prevent_system_sleep(enabled);
    Ok(())
}

/// Returns whether preventing display sleep while workflows run is enabled.
#[tauri::command]
pub fn get_prevent_display_sleep_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_prevent_display_sleep_enabled");
    let conn = state.lock("get_prevent_display_sleep_enabled")?;
    db::is_prevent_display_sleep_enabled(&conn).map_err(|e| e.to_string())
}

/// Persists and applies the prevent-display-sleep preference.
#[tauri::command]
pub fn set_prevent_display_sleep_enabled(
    enabled: bool,
    state: State<'_, DbState>,
    sleep_inhibitor: State<'_, Arc<os::SleepInhibitor>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_prevent_display_sleep_enabled");
    {
        let conn = state.lock("set_prevent_display_sleep_enabled")?;
        db::set_prevent_display_sleep_enabled(&conn, enabled).map_err(|e| e.to_string())?;
    }
    sleep_inhibitor.set_prevent_display_sleep(enabled);
    Ok(())
}
