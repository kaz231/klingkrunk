use crate::{app, os};
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::settings;
use tauri::State;

fn get_notification_enabled_in_db(db: &DbState, notification: &str) -> Result<bool, String> {
    let kind = settings::DesktopNotification::parse(notification)?;
    let conn = db.lock("get_notification_enabled")?;
    settings::is_notification_enabled(&conn, kind).map_err(|e| e.to_string())
}

fn set_notification_enabled_in_db(
    db: &DbState,
    notification: &str,
    enabled: bool,
) -> Result<(), String> {
    let kind = settings::DesktopNotification::parse(notification)?;
    let conn = db.lock("set_notification_enabled")?;
    settings::set_notification_enabled(&conn, kind, enabled).map_err(|e| e.to_string())
}

/// Returns whether the given desktop notification is enabled.
#[tauri::command]
pub fn get_notification_enabled(
    notification: String,
    state: State<'_, DbState>,
) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_notification_enabled");
    get_notification_enabled_in_db(&state, &notification)
}

/// Enables or disables the given desktop notification.
#[tauri::command]
pub fn set_notification_enabled(
    notification: String,
    enabled: bool,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_notification_enabled");
    set_notification_enabled_in_db(&state, &notification, enabled)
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

/// Returns whether debug-level logging is enabled.
#[tauri::command]
pub fn get_debug_logs_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_debug_logs_enabled");
    let conn = state.lock("get_debug_logs_enabled")?;
    settings::is_debug_logs_enabled(&conn).map_err(|e| e.to_string())
}

/// Persists and applies the debug-level logging preference.
#[tauri::command]
pub fn set_debug_logs_enabled(enabled: bool, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_debug_logs_enabled");
    {
        let conn = state.lock("set_debug_logs_enabled")?;
        settings::set_debug_logs_enabled(&conn, enabled).map_err(|e| e.to_string())?;
    }
    klingkrunk_core::logging::set_debug_logs_enabled(enabled);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use klingkrunk_core::db::init_schema;
    use rusqlite::Connection;

    #[test]
    fn notification_commands_validate_existence_and_roundtrip() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let db = DbState::new(conn);

        for name in ["pr_ready", "pr_merged", "approval"] {
            assert!(get_notification_enabled_in_db(&db, name).unwrap());
            set_notification_enabled_in_db(&db, name, false).unwrap();
            assert!(!get_notification_enabled_in_db(&db, name).unwrap());
            set_notification_enabled_in_db(&db, name, true).unwrap();
            assert!(get_notification_enabled_in_db(&db, name).unwrap());
        }

        assert_eq!(
            get_notification_enabled_in_db(&db, "unknown"),
            Err("Unknown desktop notification: unknown".to_string())
        );
        assert_eq!(
            set_notification_enabled_in_db(&db, "unknown", false),
            Err("Unknown desktop notification: unknown".to_string())
        );
    }
}
