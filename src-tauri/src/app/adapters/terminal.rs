use klingkrunk_core::domains::terminal;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};

/// Streams terminal PTY output and exit events to the Tauri frontend.
pub struct TauriTerminalEventSink {
    app: AppHandle,
}

impl TauriTerminalEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl terminal::TerminalEventSink for TauriTerminalEventSink {
    fn on_output(&self, id: &str, chunk: &[u8]) {
        let _ = self
            .app
            .emit(&format!("terminal-output-{id}"), chunk.to_vec());
    }

    fn on_exit(&self, id: &str, _succeeded: bool) {
        let _ = self.app.emit(&format!("terminal-exit-{id}"), ());
    }
}

#[tauri::command]
pub fn spawn_terminal(
    app: AppHandle,
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("spawn_terminal");
    let sink: Arc<dyn terminal::TerminalEventSink> = Arc::new(TauriTerminalEventSink::new(app));
    state.spawn_shell(id, cwd, cols, rows, sink)
}

#[tauri::command]
pub fn attach_terminal(
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
) -> Result<Vec<u8>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("attach_terminal");
    state.attach_terminal(&id)
}

#[tauri::command]
pub fn write_terminal(
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
    data: String,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("write_terminal");
    state.write_terminal(&id, &data)
}

#[tauri::command]
pub fn resize_terminal(
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("resize_terminal");
    state.resize_terminal(&id, cols, rows)
}

#[tauri::command]
pub fn close_terminal(
    state: State<'_, Arc<terminal::TerminalState>>,
    id: String,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("close_terminal");
    state.close_terminal(&id)
}
