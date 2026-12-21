use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::telemetry;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};

/// Emits step telemetry updates to the Tauri frontend.
pub struct TauriTelemetryEventSink {
    app: AppHandle,
}

impl TauriTelemetryEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl telemetry::TelemetryEventSink for TauriTelemetryEventSink {
    fn emit_telemetry_updated(&self, telemetry: telemetry::StepTelemetry) {
        let _ = self
            .app
            .emit(telemetry::TASK_TELEMETRY_UPDATED_EVENT, telemetry);
    }
}

/// Provides `TelemetryStore` database access backed by Tauri-managed `DbState`.
pub struct TauriTelemetryStore {
    app: AppHandle,
}

impl TauriTelemetryStore {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl telemetry::TelemetryStore for TauriTelemetryStore {
    fn with_connection(&self, f: &mut dyn FnMut(&rusqlite::Connection)) {
        let db_state = self.app.state::<DbState>();
        if let Ok(conn) = db_state.lock("TauriTelemetryStore::with_connection") {
            f(&conn);
        }
    }
}

/// Starts the local telemetry HTTP server wired to Tauri's `DbState` and event bus.
pub fn start_telemetry_server(app: AppHandle) -> Result<telemetry::TelemetryServerState, String> {
    let store: Arc<dyn telemetry::TelemetryStore> = Arc::new(TauriTelemetryStore::new(app.clone()));
    let sink: Arc<dyn telemetry::TelemetryEventSink> = Arc::new(TauriTelemetryEventSink::new(app));
    telemetry::start_telemetry_server_with(store, sink)
}
