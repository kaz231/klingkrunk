use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

/// Emits approval lifecycle events to the Tauri frontend.
pub struct TauriApprovalEventSink {
    app: AppHandle,
}

impl TauriApprovalEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl crate::approval::ApprovalEventSink for TauriApprovalEventSink {
    fn emit_approval_required(&self, payload: crate::approval::ApprovalEventPayload) {
        let _ = self
            .app
            .emit(crate::approval::EVENT_APPROVAL_REQUIRED, payload);
    }

    fn emit_approval_resolved(&self, payload: crate::approval::ApprovalEventPayload) {
        let _ = self
            .app
            .emit(crate::approval::EVENT_APPROVAL_RESOLVED, payload);
    }
}

/// Managed Tauri state holding the running approval broker instance.
pub struct ApprovalBrokerState {
    pub broker: Arc<crate::approval::ApprovalBroker>,
}

/// Starts the Unix socket approval broker wired to Tauri event emissions.
pub fn start_approval_broker(app: AppHandle) -> Result<ApprovalBrokerState, String> {
    let sock_path = std::env::var(crate::approval::ENV_APP_SOCK_PATH)
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(crate::approval::default_socket_path);
    let sink = Arc::new(TauriApprovalEventSink::new(app));
    let broker = crate::approval::ApprovalBroker::start(sock_path, sink)?;
    Ok(ApprovalBrokerState {
        broker: Arc::new(broker),
    })
}

#[tauri::command]
pub fn resolve_approval(
    state: State<'_, ApprovalBrokerState>,
    request_id: String,
    decision: String,
    feedback: Option<String>,
) -> Result<crate::approval::ApprovalEventPayload, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("resolve_approval");
    let parsed_decision = crate::approval::ApprovalDecision::parse(&decision).ok_or_else(|| {
        format!("Invalid approval decision `{decision}` (expected `allow` or `deny`)")
    })?;
    state
        .broker
        .resolve_approval(&request_id, parsed_decision, feedback)
}
