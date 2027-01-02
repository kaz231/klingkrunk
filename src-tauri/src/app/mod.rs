pub mod adapters;
pub mod commands;
pub mod notifications;
pub mod paths;
pub mod tray;
pub mod window_state;

use crate::os;
use klingkrunk_core::db::{self, DbState};
use klingkrunk_core::domains::{agents, orchestrators, settings, tasks, terminal};
use klingkrunk_core::http::HttpClientState;
use klingkrunk_core::process_registry;
use rusqlite::Connection;
use tauri::Manager;

const DB_FILENAME: &str = "klingkrunk.db";
const LEGACY_DB_FILENAME: &str = "softwarefactory.db";
const APP_IDENTIFIER: &str = "com.klingkrunk.app";
const LEGACY_APP_IDENTIFIER: &str = "com.softwarefactory.app";
const LEGACY_LLMS_SUBDIR: &str = "llms";

fn cleanup_legacy_llms_dir(llms_dir: &std::path::Path) {
    if !llms_dir.exists() {
        return;
    }
    if let Err(err) = std::fs::remove_dir_all(llms_dir) {
        klingkrunk_core::logging::warn(
            "app::startup",
            "Failed to delete legacy local LLM directory",
            serde_json::json!({
                "path": llms_dir.display().to_string(),
                "origin_error": err.to_string(),
            }),
        );
    }
}

fn copy_sqlite_with_sidecars(
    src_db: &std::path::Path,
    dst_db: &std::path::Path,
) -> std::io::Result<()> {
    std::fs::copy(src_db, dst_db)?;
    for suffix in ["-wal", "-shm"] {
        let mut src_sidecar = src_db.as_os_str().to_os_string();
        src_sidecar.push(suffix);
        let src_sidecar_path = std::path::PathBuf::from(src_sidecar);
        if src_sidecar_path.is_file() {
            let mut dst_sidecar = dst_db.as_os_str().to_os_string();
            dst_sidecar.push(suffix);
            std::fs::copy(&src_sidecar_path, std::path::PathBuf::from(dst_sidecar))?;
        }
    }
    Ok(())
}

fn resolve_and_migrate_db_path(data_dir: &std::path::Path) -> std::io::Result<std::path::PathBuf> {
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

/// Builds and runs the Tauri desktop application.
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let data_dir = paths::resolve_data_dir(app)?;
            std::fs::create_dir_all(&data_dir)?;
            klingkrunk_core::logging::init_file_logger(&data_dir).map_err(std::io::Error::other)?;
            if let Ok(llms_dir) = paths::app_dir(app.handle(), LEGACY_LLMS_SUBDIR) {
                cleanup_legacy_llms_dir(&llms_dir);
            }
            let db_path = resolve_and_migrate_db_path(&data_dir)?;
            let mut conn = Connection::open(db_path)?;
            db::configure_connection(&conn)?;
            db::init_schema(&conn)?;
            tasks::reconcile_interrupted_task_steps(&mut conn).map_err(std::io::Error::other)?;
            orchestrators::reconcile_interrupted_orchestrators(&mut conn)
                .map_err(std::io::Error::other)?;
            let saved_window_state = window_state::load_window_state(&conn);
            let debug_logs_enabled = settings::is_debug_logs_enabled(&conn).unwrap_or(false);
            klingkrunk_core::logging::set_debug_logs_enabled(debug_logs_enabled);
            let initial_sleep_settings = os::SleepSettings {
                prevent_system_sleep: settings::is_prevent_system_sleep_enabled(&conn)
                    .unwrap_or(false),
                prevent_display_sleep: settings::is_prevent_display_sleep_enabled(&conn)
                    .unwrap_or(false),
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
            app.manage(std::sync::Arc::new(agents::AiAgentJobRegistry::default()));
            app.manage(HttpClientState::new().map_err(std::io::Error::other)?);
            app.manage(adapters::StepLogState::new(app.handle().clone()));
            app.manage(adapters::ReviewQueueState::new());
            let telemetry_state = adapters::start_telemetry_server(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(telemetry_state);
            let approval_broker_state = adapters::start_approval_broker(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(approval_broker_state);
            let local_ipc_state = adapters::start_local_ipc_server(app.handle().clone(), data_dir)
                .map_err(std::io::Error::other)?;
            app.manage(local_ipc_state);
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
        .invoke_handler(tauri::generate_handler![
            commands::projects::list_projects,
            commands::projects::add_project,
            commands::projects::remove_project,
            commands::projects::rename_project,
            commands::projects::set_project_issue_source,
            commands::projects::set_project_jira_jql,
            commands::projects::set_project_orchestrator_settings,
            commands::projects::list_project_notes,
            commands::projects::create_project_note,
            commands::projects::update_project_note,
            commands::projects::delete_project_note,
            commands::orchestrators::list_orchestrators,
            commands::orchestrators::get_orchestrator,
            commands::orchestrators::start_orchestrator,
            commands::orchestrators::archive_orchestrator,
            commands::orchestrators::retry_orchestrator_subtask,
            commands::tasks::list_tasks,
            commands::tasks::list_project_archived_tasks,
            commands::tasks::create_task,
            commands::tasks::refresh_task_issue,
            commands::tasks::delete_task,
            commands::tasks::archive_task,
            commands::tasks::list_task_steps,
            commands::tasks::list_task_telemetry,
            commands::tasks::get_task_blackboard,
            commands::tasks::get_task_export_filename,
            commands::tasks::export_task_execution,
            commands::tasks::rerun_task_setup,
            commands::tasks::retry_task_workflow,
            commands::projects::list_project_workflows,
            commands::projects::list_project_blackboard_examples,
            commands::projects::list_project_pr_templates,
            commands::projects::list_project_github_workflows,
            commands::projects::fetch_project_origin,
            commands::projects::list_project_remote_branches,
            commands::projects::list_project_local_branches,
            commands::projects::get_project_pull_status,
            commands::projects::switch_project_branch,
            commands::projects::pull_project_branch,
            commands::projects::create_project_workflow,
            commands::projects::update_project_workflow,
            commands::projects::delete_project_workflow,
            commands::system::detect_coding_agents,
            commands::system::list_coding_agent_models,
            commands::system::detect_project_technologies,
            commands::system::get_git_info,
            commands::system::list_worktrees,
            commands::system::create_worktree,
            commands::system::remove_worktree,
            commands::system::open_project_folder,
            commands::system::is_vscode_available,
            commands::system::open_project_in_vscode,
            commands::system::read_project_file,
            commands::system::open_project_file_in_vscode,
            commands::system::reveal_project_file_in_finder,
            commands::system::open_external_url,
            adapters::terminal::spawn_terminal,
            adapters::terminal::attach_terminal,
            adapters::terminal::write_terminal,
            adapters::terminal::resize_terminal,
            adapters::terminal::close_terminal,
            commands::atlassian::get_atlassian_connector_status,
            commands::atlassian::connect_atlassian_mcp,
            commands::atlassian::select_atlassian_tenant,
            commands::atlassian::disconnect_atlassian_mcp,
            commands::atlassian::search_atlassian_issues,
            commands::atlassian::get_atlassian_issue,
            commands::atlassian::list_atlassian_projects,
            commands::atlassian::list_atlassian_issue_types,
            commands::atlassian::create_atlassian_issue,
            commands::atlassian::create_atlassian_issue_with_subtasks,
            commands::atlassian::update_atlassian_issue_content,
            commands::projects::list_project_issue_statuses,
            commands::github::get_github_default_client_id,
            commands::github::list_github_accounts,
            commands::github::start_github_device_flow,
            commands::github::poll_github_device_flow,
            commands::github::disconnect_github_account,
            commands::github::set_project_github_account,
            commands::github::detect_project_github_repo,
            commands::github::list_project_github_repos,
            commands::github::search_github_issues,
            commands::github::get_github_issue,
            commands::github::get_github_issue_subtasks,
            commands::github::create_github_issue,
            commands::github::create_github_issue_with_subtasks,
            commands::github::update_github_issue_content,
            commands::github::call_github_mcp_tool,
            commands::issue_specs::list_issue_specs,
            commands::issue_specs::create_issue_spec,
            commands::issue_specs::update_issue_spec,
            commands::issue_specs::delete_issue_spec,
            commands::issue_specs::list_personas,
            commands::issue_specs::create_persona,
            commands::issue_specs::update_persona,
            commands::issue_specs::generate_issue_draft,
            commands::issue_specs::refine_issue_draft,
            commands::issue_specs::cancel_issue_draft,
            commands::github::get_task_pr_details,
            commands::tasks::get_task_pr_diff,
            adapters::pr_poller::get_tracked_pr_statuses,
            adapters::pr_poller::refresh_tracked_prs,
            adapters::pr_poller::get_pr_poll_status,
            commands::slack::get_slack_default_client_id,
            commands::slack::list_slack_accounts,
            commands::slack::connect_slack_mcp,
            commands::slack::disconnect_slack_account,
            commands::slack::set_project_slack_account,
            adapters::workflow::retry_slack_notification_step,
            adapters::workflow::retry_issue_update_step,
            adapters::approval::resolve_approval,
            adapters::local_ipc::resolve_local_ipc_approval,
            commands::settings::get_pr_ready_notifications_enabled,
            commands::settings::set_pr_ready_notifications_enabled,
            commands::settings::get_pr_merged_notifications_enabled,
            commands::settings::set_pr_merged_notifications_enabled,
            commands::settings::send_test_notification,
            commands::settings::get_prevent_system_sleep_enabled,
            commands::settings::set_prevent_system_sleep_enabled,
            commands::settings::get_prevent_display_sleep_enabled,
            commands::settings::set_prevent_display_sleep_enabled,
            commands::settings::get_debug_logs_enabled,
            commands::settings::set_debug_logs_enabled,
            commands::logging::write_frontend_log
        ])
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
    use klingkrunk_core::test_support;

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
    fn cleanup_legacy_llms_dir_deletes_downloaded_model_files_and_ignores_missing() {
        let tmp = test_support::tempdir().unwrap();
        let missing = tmp.path().join("missing-llms");
        cleanup_legacy_llms_dir(&missing);
        assert!(!missing.exists());

        let llms_dir = tmp.path().join(LEGACY_LLMS_SUBDIR);
        std::fs::create_dir_all(&llms_dir).unwrap();
        std::fs::write(llms_dir.join("Qwen3-4B-Instruct-2507-Q4_K_M.gguf"), b"gguf").unwrap();
        std::fs::write(llms_dir.join("model.gguf.part"), b"partial").unwrap();

        cleanup_legacy_llms_dir(&llms_dir);
        assert!(!llms_dir.exists());
    }
}
