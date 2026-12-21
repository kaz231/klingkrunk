use klingkrunk_core::db::DbState;
use klingkrunk_core::local_ipc::{
    DefaultHostApprovalPolicy, DenyAllApprovalGate, LocalIpcConfig, LocalIpcServer, LocalIpcStore,
};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Manager};

/// Provides `LocalIpcStore` SQLite access backed by Tauri-managed `DbState`.
pub struct TauriLocalIpcStore {
    app: AppHandle,
}

impl TauriLocalIpcStore {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl LocalIpcStore for TauriLocalIpcStore {
    fn with_connection(
        &self,
        f: &mut dyn FnMut(&rusqlite::Connection) -> Result<(), String>,
    ) -> Result<(), String> {
        let db_state = self.app.state::<DbState>();
        let conn = db_state.lock("TauriLocalIpcStore::with_connection")?;
        f(&conn)
    }
}

/// Managed Tauri state holding the running authenticated local IPC listener.
pub struct LocalIpcState {
    pub server: Arc<LocalIpcServer>,
}

/// Starts the authenticated local IPC Unix socket listener and writes `<data_dir>/ipc/mcp-session.json`.
pub fn start_local_ipc_server(app: AppHandle, data_dir: PathBuf) -> Result<LocalIpcState, String> {
    let store: Arc<dyn LocalIpcStore> = Arc::new(TauriLocalIpcStore::new(app));
    let server = LocalIpcServer::start(
        LocalIpcConfig::new(data_dir),
        store,
        Arc::new(DefaultHostApprovalPolicy::default()),
        Arc::new(DenyAllApprovalGate),
    )?;
    Ok(LocalIpcState {
        server: Arc::new(server),
    })
}
