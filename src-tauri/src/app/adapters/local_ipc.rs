use klingkrunk_core::db::DbState;
use klingkrunk_core::local_ipc::{
    DECISION_ALLOW, DECISION_DENY, DefaultHostApprovalPolicy, EVENT_LOCAL_IPC_APPROVAL_REQUIRED,
    EVENT_LOCAL_IPC_APPROVAL_RESOLVED, InteractiveApprovalGate, LocalIpcApprovalEventPayload,
    LocalIpcApprovalHost, LocalIpcApprovalResolvedPayload, LocalIpcConfig, LocalIpcServer,
    LocalIpcStore, SecondaryApprovalDecision, SecondaryApprovalGate,
};
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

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

/// Bridges `InteractiveApprovalGate` window focus and event emission to the Tauri desktop shell.
pub struct TauriLocalIpcApprovalHost {
    app: AppHandle,
}

impl TauriLocalIpcApprovalHost {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl LocalIpcApprovalHost for TauriLocalIpcApprovalHost {
    fn focus_main_window(&self) -> bool {
        let Some(os) = self.app.try_state::<Arc<crate::os::OsAdapters>>() else {
            return false;
        };
        crate::app::notifications::focus_main_window(&self.app, os.window_focus.as_ref())
    }

    fn emit_approval_required(&self, payload: &LocalIpcApprovalEventPayload) -> Result<(), String> {
        self.app
            .emit(EVENT_LOCAL_IPC_APPROVAL_REQUIRED, payload)
            .map_err(|err| format!("Failed to emit {EVENT_LOCAL_IPC_APPROVAL_REQUIRED}: {err}"))
    }

    fn emit_approval_resolved(&self, payload: &LocalIpcApprovalResolvedPayload) {
        let _ = self.app.emit(EVENT_LOCAL_IPC_APPROVAL_RESOLVED, payload);
    }
}

/// Managed Tauri state holding the running authenticated local IPC listener and interactive approval gate.
pub struct LocalIpcState {
    pub server: Arc<LocalIpcServer>,
    pub approval_gate: Arc<InteractiveApprovalGate>,
}

/// Starts the authenticated local IPC Unix socket listener and writes `<data_dir>/ipc/mcp-session.json`.
pub fn start_local_ipc_server(app: AppHandle, data_dir: PathBuf) -> Result<LocalIpcState, String> {
    let store: Arc<dyn LocalIpcStore> = Arc::new(TauriLocalIpcStore::new(app.clone()));
    let host: Arc<dyn LocalIpcApprovalHost> = Arc::new(TauriLocalIpcApprovalHost::new(app));
    let approval_gate = Arc::new(InteractiveApprovalGate::new(host));
    let server = LocalIpcServer::start(
        LocalIpcConfig::new(data_dir),
        store,
        Arc::new(DefaultHostApprovalPolicy::default()),
        Arc::clone(&approval_gate) as Arc<dyn SecondaryApprovalGate>,
    )?;
    Ok(LocalIpcState {
        server: Arc::new(server),
        approval_gate,
    })
}

/// Parses a frontend approval decision string (`"allow"` or `"deny"`) into a [`SecondaryApprovalDecision`].
pub fn parse_local_ipc_approval_decision(
    decision: &str,
    reason: Option<String>,
) -> Result<SecondaryApprovalDecision, String> {
    match decision.trim().to_ascii_lowercase().as_str() {
        DECISION_ALLOW => Ok(SecondaryApprovalDecision::Allow),
        DECISION_DENY => Ok(SecondaryApprovalDecision::Deny {
            reason: reason
                .map(|r| r.trim().to_string())
                .filter(|r| !r.is_empty()),
        }),
        _ => Err(format!(
            "Invalid local IPC approval decision `{decision}` (expected `{DECISION_ALLOW}` or `{DECISION_DENY}`)"
        )),
    }
}

/// Resolves a pending secondary approval prompt from the interactive host UI.
#[tauri::command]
pub fn resolve_local_ipc_approval(
    state: State<'_, LocalIpcState>,
    request_id: String,
    decision: String,
    reason: Option<String>,
) -> Result<LocalIpcApprovalResolvedPayload, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("resolve_local_ipc_approval");
    let parsed_decision = parse_local_ipc_approval_decision(&decision, reason)?;
    state
        .approval_gate
        .resolve_approval(&request_id, parsed_decision)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_local_ipc_approval_decision_parses_allow_deny_and_rejects_invalid() {
        assert_eq!(
            parse_local_ipc_approval_decision("allow", None).unwrap(),
            SecondaryApprovalDecision::Allow
        );
        assert_eq!(
            parse_local_ipc_approval_decision("  ALLOW ", Some("ignored".to_string())).unwrap(),
            SecondaryApprovalDecision::Allow
        );
        assert_eq!(
            parse_local_ipc_approval_decision("deny", Some("  Denied by user  ".to_string()))
                .unwrap(),
            SecondaryApprovalDecision::Deny {
                reason: Some("Denied by user".to_string()),
            }
        );
        assert_eq!(
            parse_local_ipc_approval_decision("DENY", Some("   ".to_string())).unwrap(),
            SecondaryApprovalDecision::Deny { reason: None }
        );
        assert!(parse_local_ipc_approval_decision("maybe", None).is_err());
        assert!(parse_local_ipc_approval_decision("", None).is_err());
    }
}
