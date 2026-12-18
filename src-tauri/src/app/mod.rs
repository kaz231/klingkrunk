pub mod adapters;
pub mod notifications;
pub mod paths;
pub mod tray;
pub mod window_state;

use crate::{DbState, HttpClientState, ai_agent, db, llm, os, process_registry, terminal};
use rusqlite::Connection;
use std::path::{Path, PathBuf};
use tauri::Manager;

const DB_FILENAME: &str = "klingkrunk.db";
const LEGACY_DB_FILENAME: &str = "softwarefactory.db";
const APP_IDENTIFIER: &str = "com.klingkrunk.app";
const LEGACY_APP_IDENTIFIER: &str = "com.softwarefactory.app";

fn copy_sqlite_with_sidecars(src_db: &Path, dst_db: &Path) -> std::io::Result<()> {
    std::fs::copy(src_db, dst_db)?;
    for suffix in ["-wal", "-shm"] {
        let mut src_sidecar = src_db.as_os_str().to_os_string();
        src_sidecar.push(suffix);
        let src_sidecar_path = PathBuf::from(src_sidecar);
        if src_sidecar_path.is_file() {
            let mut dst_sidecar = dst_db.as_os_str().to_os_string();
            dst_sidecar.push(suffix);
            std::fs::copy(&src_sidecar_path, PathBuf::from(dst_sidecar))?;
        }
    }
    Ok(())
}

fn resolve_and_migrate_db_path(data_dir: &Path) -> std::io::Result<PathBuf> {
    let db_path = data_dir.join(DB_FILENAME);
    if db_path.exists() {
        return Ok(db_path);
    }

    let same_dir_legacy = data_dir.join(LEGACY_DB_FILENAME);
    if same_dir_legacy.is_file() {
        copy_sqlite_with_sidecars(&same_dir_legacy, &db_path)?;
        return Ok(db_path);
    }

    if data_dir.file_name().and_then(|n| n.to_str()) == Some(APP_IDENTIFIER)
        && let Some(parent) = data_dir.parent()
    {
        let sibling_legacy = parent.join(LEGACY_APP_IDENTIFIER).join(LEGACY_DB_FILENAME);
        if sibling_legacy.is_file() {
            copy_sqlite_with_sidecars(&sibling_legacy, &db_path)?;
        }
    }

    Ok(db_path)
}

pub fn run<F>(invoke_handler: F)
where
    F: Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
{
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = paths::resolve_data_dir(app)?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = resolve_and_migrate_db_path(&data_dir)?;
            let mut conn = Connection::open(db_path)?;
            db::configure_connection(&conn)?;
            db::init_schema(&conn)?;
            db::reconcile_interrupted_task_steps(&mut conn).map_err(std::io::Error::other)?;
            db::reconcile_interrupted_orchestrators(&mut conn).map_err(std::io::Error::other)?;
            let saved_window_state = window_state::load_window_state(&conn);
            let initial_sleep_settings = os::SleepSettings {
                prevent_system_sleep: db::is_prevent_system_sleep_enabled(&conn).unwrap_or(false),
                prevent_display_sleep: db::is_prevent_display_sleep_enabled(&conn).unwrap_or(false),
            };
            app.manage(DbState::new(conn));
            app.manage(window_state::WindowStateTracker::new(saved_window_state));
            window_state::restore_main_window(app.handle(), saved_window_state);
            let os_adapters = std::sync::Arc::new(os::OsAdapters::native());
            let sleep_inhibitor = std::sync::Arc::new(os::SleepInhibitor::new(
                std::sync::Arc::clone(&os_adapters.sleep_lock),
                initial_sleep_settings,
            ));
            #[cfg(target_os = "macos")]
            if let Some(main_window) = app.get_webview_window("main")
                && let Ok(ns_window) = main_window.ns_window()
            {
                unsafe {
                    os_adapters
                        .title_bar
                        .attach_window(ns_window, os::TITLE_BAR_HEIGHT_PX);
                }
            }
            app.manage(std::sync::Arc::clone(&os_adapters));
            app.manage(sleep_inhibitor);
            app.manage(std::sync::Arc::new(
                terminal::TerminalState::with_shell_adapter(std::sync::Arc::clone(
                    &os_adapters.shell,
                )),
            ));
            app.manage(std::sync::Arc::new(process_registry::ProcessRegistry::new()));
            app.manage(std::sync::Arc::new(llm::LlmState::new()));
            app.manage(std::sync::Arc::new(ai_agent::AiAgentJobRegistry::default()));
            app.manage(HttpClientState::new().map_err(std::io::Error::other)?);
            app.manage(adapters::StepLogState::new(app.handle().clone()));
            app.manage(adapters::ReviewQueueState::new());
            let telemetry_state = adapters::start_telemetry_server(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(telemetry_state);
            let approval_broker_state = adapters::start_approval_broker(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(approval_broker_state);
            let pr_poller_state = adapters::start_pr_poller(app.handle().clone());
            app.manage(pr_poller_state);
            notifications::init(
                app.handle().clone(),
                std::sync::Arc::clone(&os_adapters.notifications),
                std::sync::Arc::clone(&os_adapters.window_focus),
            );
            tray::init(app.handle(), os_adapters.tray.as_ref())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            window_state::handle_window_event(window, event);
            #[cfg(target_os = "macos")]
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::Resized(_)
                        | tauri::WindowEvent::Moved(_)
                        | tauri::WindowEvent::ScaleFactorChanged { .. }
                        | tauri::WindowEvent::Focused(_)
                )
                && let Some(os) = window
                    .app_handle()
                    .try_state::<std::sync::Arc<os::OsAdapters>>()
                && let Ok(ns_window) = window.ns_window()
            {
                unsafe {
                    os.title_bar.refresh_window(ns_window);
                }
            }
            if window.label() == "main"
                && let tauri::WindowEvent::CloseRequested { api, .. } = event
                && window
                    .app_handle()
                    .try_state::<std::sync::Arc<os::OsAdapters>>()
                    .is_some_and(|os| os.window_focus.hide_on_close_requested())
            {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(invoke_handler)
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                adapters::shutdown_app_resources(app_handle);
                window_state::flush(app_handle);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support;

    #[test]
    fn resolve_and_migrate_db_path_copies_legacy_sibling_and_sidecars() {
        let tmp = test_support::tempdir().unwrap();
        let legacy_dir = tmp.path().join(LEGACY_APP_IDENTIFIER);
        let new_dir = tmp.path().join(APP_IDENTIFIER);
        std::fs::create_dir_all(&legacy_dir).unwrap();
        std::fs::create_dir_all(&new_dir).unwrap();

        let legacy_db = legacy_dir.join(LEGACY_DB_FILENAME);
        std::fs::write(&legacy_db, b"legacy-sqlite-data").unwrap();
        std::fs::write(legacy_dir.join("softwarefactory.db-wal"), b"wal-bytes").unwrap();

        let resolved = resolve_and_migrate_db_path(&new_dir).unwrap();
        assert_eq!(resolved, new_dir.join(DB_FILENAME));
        assert_eq!(std::fs::read(&resolved).unwrap(), b"legacy-sqlite-data");
        assert_eq!(
            std::fs::read(new_dir.join("klingkrunk.db-wal")).unwrap(),
            b"wal-bytes"
        );

        // Existing klingkrunk.db is never overwritten on subsequent runs.
        std::fs::write(&resolved, b"updated-data").unwrap();
        let resolved_again = resolve_and_migrate_db_path(&new_dir).unwrap();
        assert_eq!(std::fs::read(&resolved_again).unwrap(), b"updated-data");
    }

    #[test]
    fn resolve_and_migrate_db_path_copies_same_dir_legacy_and_handles_fresh_dir() {
        let tmp = test_support::tempdir().unwrap();
        let fresh_dir = tmp.path().join("fresh");
        std::fs::create_dir_all(&fresh_dir).unwrap();

        let fresh_resolved = resolve_and_migrate_db_path(&fresh_dir).unwrap();
        assert_eq!(fresh_resolved, fresh_dir.join(DB_FILENAME));
        assert!(!fresh_resolved.exists());

        let same_dir = tmp.path().join("same-dir");
        std::fs::create_dir_all(&same_dir).unwrap();
        std::fs::write(same_dir.join(LEGACY_DB_FILENAME), b"same-dir-legacy").unwrap();
        std::fs::write(same_dir.join("softwarefactory.db-shm"), b"shm-bytes").unwrap();

        let migrated = resolve_and_migrate_db_path(&same_dir).unwrap();
        assert_eq!(migrated, same_dir.join(DB_FILENAME));
        assert_eq!(std::fs::read(&migrated).unwrap(), b"same-dir-legacy");
        assert_eq!(
            std::fs::read(same_dir.join("klingkrunk.db-shm")).unwrap(),
            b"shm-bytes"
        );
    }
}
