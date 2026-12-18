use crate::tauri_adapters::TauriTerminalEventSink;
use crate::terminal::{TerminalEventSink, TerminalState};
use std::sync::Arc;
use tauri::{AppHandle, State};

/// Spawns a new interactive PTY shell session and streams output events to the frontend.
#[tauri::command]
pub fn spawn_terminal(
    app: AppHandle,
    state: State<'_, Arc<TerminalState>>,
    id: String,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("spawn_terminal");
    let sink: Arc<dyn TerminalEventSink> = Arc::new(TauriTerminalEventSink::new(app));
    state.spawn_shell(id, cwd, cols, rows, sink)
}

/// Attaches to an existing terminal session and returns its buffered output backlog.
#[tauri::command]
pub fn attach_terminal(
    state: State<'_, Arc<TerminalState>>,
    id: String,
) -> Result<Vec<u8>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("attach_terminal");
    state.attach_terminal(&id)
}

/// Writes user input bytes to an active PTY terminal session.
#[tauri::command]
pub fn write_terminal(
    state: State<'_, Arc<TerminalState>>,
    id: String,
    data: String,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("write_terminal");
    state.write_terminal(&id, &data)
}

/// Resizes an active PTY terminal session.
#[tauri::command]
pub fn resize_terminal(
    state: State<'_, Arc<TerminalState>>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("resize_terminal");
    state.resize_terminal(&id, cols, rows)
}

/// Closes and cleans up an active PTY terminal session.
#[tauri::command]
pub fn close_terminal(state: State<'_, Arc<TerminalState>>, id: String) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("close_terminal");
    state.close_terminal(&id)
}
