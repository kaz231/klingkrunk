use crate::{app, os};
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::settings;
use tauri::State;

/// Returns whether PR-ready desktop notifications are enabled.
#[tauri::command]
pub fn get_pr_ready_notifications_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_ready_notifications_enabled");
    let conn = state.lock("get_pr_ready_notifications_enabled")?;
    settings::is_pr_ready_notifications_enabled(&conn).map_err(|e| e.to_string())
}

/// Enables or disables PR-ready desktop notifications.
#[tauri::command]
pub fn set_pr_ready_notifications_enabled(
    enabled: bool,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_pr_ready_notifications_enabled");
    let conn = state.lock("set_pr_ready_notifications_enabled")?;
    settings::set_pr_ready_notifications_enabled(&conn, enabled).map_err(|e| e.to_string())
}

/// Returns whether PR-merged desktop notifications are enabled.
#[tauri::command]
pub fn get_pr_merged_notifications_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_merged_notifications_enabled");
    let conn = state.lock("get_pr_merged_notifications_enabled")?;
    settings::is_pr_merged_notifications_enabled(&conn).map_err(|e| e.to_string())
}

/// Enables or disables PR-merged desktop notifications.
#[tauri::command]
pub fn set_pr_merged_notifications_enabled(
    enabled: bool,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_pr_merged_notifications_enabled");
    let conn = state.lock("set_pr_merged_notifications_enabled")?;
    settings::set_pr_merged_notifications_enabled(&conn, enabled).map_err(|e| e.to_string())
}

/// Returns whether AI agent approval desktop notifications are enabled.
#[tauri::command]
pub fn get_approval_notifications_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_approval_notifications_enabled");
    let conn = state.lock("get_approval_notifications_enabled")?;
    settings::is_approval_notifications_enabled(&conn).map_err(|e| e.to_string())
}

/// Enables or disables AI agent approval desktop notifications.
#[tauri::command]
pub fn set_approval_notifications_enabled(
    enabled: bool,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_approval_notifications_enabled");
    let conn = state.lock("set_approval_notifications_enabled")?;
    settings::set_approval_notifications_enabled(&conn, enabled).map_err(|e| e.to_string())
}

/// Dispatches a test desktop notification via the active OS notification adapter.
#[tauri::command]
pub async fn send_test_notification(
    os: State<'_, std::sync::Arc<os::OsAdapters>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("send_test_notification");
    app::notifications::send_test_notification(os.notifications.as_ref()).await
}

/// Returns whether system sleep prevention while workflows run is enabled.
#[tauri::command]
pub fn get_prevent_system_sleep_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_prevent_system_sleep_enabled");
    let conn = state.lock("get_prevent_system_sleep_enabled")?;
    settings::is_prevent_system_sleep_enabled(&conn).map_err(|e| e.to_string())
}

/// Persists and applies the system sleep prevention preference.
#[tauri::command]
pub fn set_prevent_system_sleep_enabled(
    enabled: bool,
    state: State<'_, DbState>,
    sleep_inhibitor: State<'_, std::sync::Arc<os::SleepInhibitor>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_prevent_system_sleep_enabled");
    {
        let conn = state.lock("set_prevent_system_sleep_enabled")?;
        settings::set_prevent_system_sleep_enabled(&conn, enabled).map_err(|e| e.to_string())?;
    }
    sleep_inhibitor.set_prevent_system_sleep(enabled);
    Ok(())
}

/// Returns whether display sleep prevention while workflows run is enabled.
#[tauri::command]
pub fn get_prevent_display_sleep_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_prevent_display_sleep_enabled");
    let conn = state.lock("get_prevent_display_sleep_enabled")?;
    settings::is_prevent_display_sleep_enabled(&conn).map_err(|e| e.to_string())
}

/// Persists and applies the display sleep prevention preference.
#[tauri::command]
pub fn set_prevent_display_sleep_enabled(
    enabled: bool,
    state: State<'_, DbState>,
    sleep_inhibitor: State<'_, std::sync::Arc<os::SleepInhibitor>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_prevent_display_sleep_enabled");
    {
        let conn = state.lock("set_prevent_display_sleep_enabled")?;
        settings::set_prevent_display_sleep_enabled(&conn, enabled).map_err(|e| e.to_string())?;
    }
    sleep_inhibitor.set_prevent_display_sleep(enabled);
    Ok(())
}
