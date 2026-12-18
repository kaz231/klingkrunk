pub mod ai_agent;
mod app_shell;
pub mod approval;
pub mod atlassian_mcp;
pub mod backoff;
pub mod cli;
pub mod coding_agents;
pub mod db;
pub mod diagnostics;
pub mod exit_envelope;
pub mod git;
pub mod github_mcp;
pub mod issue_draft;
pub mod issue_update;
mod llm;
pub mod mcp_client;
pub mod notifications;
pub mod oauth_callback;
pub mod orchestrator;
pub mod os;
mod paths;
pub mod pr_poller;
pub mod process_registry;
pub mod slack_mcp;
mod tauri_adapters;
mod techs;
pub mod telemetry;
pub mod terminal;
pub mod text;
mod tray;
pub mod vscode;
mod window_state;
pub mod workflow_runner;
pub mod workflow_spec;
pub mod worktree;

use rusqlite::Connection;
use std::sync::Mutex;
use tauri::Manager;

pub struct DbState(pub Mutex<Connection>);

impl DbState {
    pub fn new(conn: Connection) -> Self {
        Self(Mutex::new(conn))
    }

    pub fn lock(&self, site: &'static str) -> Result<diagnostics::TimedDbGuard<'_>, String> {
        diagnostics::lock_db_mutex(&self.0, site)
    }

    pub fn lock_with_sink(
        &self,
        site: &'static str,
        sink: std::sync::Arc<dyn diagnostics::DiagnosticSink>,
    ) -> Result<diagnostics::TimedDbGuard<'_>, String> {
        diagnostics::lock_db_mutex_with(
            &self.0,
            site,
            diagnostics::DB_LOCK_WARN_THRESHOLD,
            diagnostics::DIAGNOSTICS_ENABLED,
            Some(sink),
        )
    }
}

#[derive(Clone)]
pub struct HttpClientState {
    pub api: reqwest::Client,
    pub download: reqwest::Client,
}

impl HttpClientState {
    pub fn new() -> Result<Self, String> {
        let api = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Failed to build API HTTP client: {e}"))?;
        let download = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(30))
            .read_timeout(std::time::Duration::from_secs(60))
            .user_agent("KlingKrunk/0.1.0")
            .build()
            .map_err(|e| format!("Failed to build download HTTP client: {e}"))?;
        Ok(Self { api, download })
    }
}

const DATA_DIR_ENV: &str = "KLINGKRUNK_DATA_DIR";
const DB_FILENAME: &str = "klingkrunk.db";
const LEGACY_DB_FILENAME: &str = "softwarefactory.db";
const APP_IDENTIFIER: &str = "com.klingkrunk.app";
const LEGACY_APP_IDENTIFIER: &str = "com.softwarefactory.app";

fn resolve_data_dir_with<E, F>(
    override_dir: Option<&std::ffi::OsStr>,
    default_fn: F,
) -> Result<std::path::PathBuf, E>
where
    F: FnOnce() -> Result<std::path::PathBuf, E>,
{
    paths::resolve_dir_with(override_dir, default_fn)
}

fn resolve_data_dir(app: &tauri::App) -> Result<std::path::PathBuf, tauri::Error> {
    let env_override = std::env::var_os(DATA_DIR_ENV);
    resolve_data_dir_with(env_override.as_deref(), || app.path().app_data_dir())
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = resolve_data_dir(app)?;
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
            app.manage(DbState(Mutex::new(conn)));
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
            app.manage(tauri_adapters::StepLogState::new(app.handle().clone()));
            app.manage(tauri_adapters::ReviewQueueState::new());
            let telemetry_state = tauri_adapters::start_telemetry_server(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(telemetry_state);
            let approval_broker_state = tauri_adapters::start_approval_broker(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(approval_broker_state);
            let pr_poller_state = tauri_adapters::start_pr_poller(app.handle().clone());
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
        });
    app_shell::register_invoke_handler(builder)
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                tauri_adapters::shutdown_app_resources(app_handle);
                window_state::flush(app_handle);
            }
        });
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::ops::Deref;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEMP_DIR_SEQ: AtomicU64 = AtomicU64::new(0);

    #[derive(Debug)]
    pub(crate) struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        pub(crate) fn new() -> std::io::Result<Self> {
            let base = std::env::temp_dir();
            std::fs::create_dir_all(&base)?;
            let pid = std::process::id();
            loop {
                let seq = TEMP_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
                let candidate = base.join(format!("sf_test_{pid}_{seq}"));
                match std::fs::create_dir(&candidate) {
                    Ok(()) => return Ok(Self { path: candidate }),
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(e) => return Err(e),
                }
            }
        }

        pub fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Deref for TempDir {
        type Target = Path;

        fn deref(&self) -> &Self::Target {
            &self.path
        }
    }

    impl AsRef<Path> for TempDir {
        fn as_ref(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    pub(crate) fn tempdir() -> std::io::Result<TempDir> {
        TempDir::new()
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn test_tempdir_uniqueness_traits_and_drop_cleanup() {
            let d1 = tempdir().expect("first tempdir should be created");
            let d2 = tempdir().expect("second tempdir should be created");
            assert_ne!(d1.path(), d2.path());
            assert!(d1.path().is_dir());
            assert!(d2.path().is_dir());

            let as_deref: &Path = &d1;
            let as_ref: &Path = d1.as_ref();
            assert_eq!(as_deref, d1.path());
            assert_eq!(as_ref, d1.path());

            let p1 = d1.path().to_path_buf();
            std::fs::write(p1.join("nested.txt"), "hello").unwrap();
            drop(d1);
            assert!(
                !p1.exists(),
                "dropped TempDir should remove directory and contents"
            );
            assert!(d2.path().exists(), "other TempDir should remain intact");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsStr;
    use std::path::PathBuf;

    #[test]
    fn test_resolve_data_dir_with_override_and_fallback() {
        let custom = resolve_data_dir_with(Some(OsStr::new("/tmp/custom-data")), || {
            Err::<PathBuf, _>("default should not be called")
        })
        .unwrap();
        assert_eq!(custom, PathBuf::from("/tmp/custom-data"));

        let trimmed = resolve_data_dir_with(Some(OsStr::new("  /tmp/trimmed-data\t")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(trimmed, PathBuf::from("/tmp/trimmed-data"));

        let none_fallback = resolve_data_dir_with(None, || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(none_fallback, PathBuf::from("/tmp/default-data"));

        let empty_fallback = resolve_data_dir_with(Some(OsStr::new("")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(empty_fallback, PathBuf::from("/tmp/default-data"));

        let whitespace_fallback = resolve_data_dir_with(Some(OsStr::new("   \t")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(whitespace_fallback, PathBuf::from("/tmp/default-data"));

        let err =
            resolve_data_dir_with(None, || Err::<PathBuf, _>("data dir missing")).unwrap_err();
        assert_eq!(err, "data dir missing");
    }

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
}
