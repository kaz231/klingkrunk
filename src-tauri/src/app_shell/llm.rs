use crate::tauri_adapters::{TauriLlmEventSink, llm_model_dir};
use crate::{DbState, HttpClientState, db, llm};
use std::sync::Arc;
use tauri::{AppHandle, State};

/// Lists available local LLM models and their download/load state.
#[tauri::command]
pub async fn list_llm_models(
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
) -> Result<Vec<llm::LlmModelInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_llm_models");
    let dir = llm_model_dir(&app)?;
    llm::list_llm_models(&dir, &state).await
}

/// Starts downloading a local LLM model into the app's model directory.
#[tauri::command]
pub async fn download_llm_model(
    model_id: String,
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
    http_state: State<'_, HttpClientState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("download_llm_model");
    let dir = llm_model_dir(&app)?;
    let sink: Arc<dyn llm::LlmEventSink> = Arc::new(TauriLlmEventSink::new(app));
    let _handle =
        llm::start_download_model(&model_id, &dir, &state, &http_state.download, sink).await?;
    Ok(())
}

/// Cancels an in-progress local LLM model download.
#[tauri::command]
pub fn cancel_llm_download(
    model_id: String,
    state: State<'_, Arc<llm::LlmState>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("cancel_llm_download");
    llm::cancel_llm_download(&model_id, &state)
}

/// Deletes a downloaded local LLM model from disk.
#[tauri::command]
pub async fn delete_llm_model(
    model_id: String,
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_llm_model");
    let dir = llm_model_dir(&app)?;
    llm::delete_llm_model(&model_id, &dir, &state).await
}

/// Generates a short branch title slug from an issue title and description using the local LLM.
#[tauri::command]
pub async fn generate_branch_title(
    title: String,
    description: String,
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
    db_state: State<'_, DbState>,
) -> Result<String, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("generate_branch_title");
    if !state.is_enabled() {
        return Err(llm::local_llm_disabled_error());
    }
    let dir = llm_model_dir(&app)?;
    let sink = TauriLlmEventSink::new(app);
    llm::generate_branch_title(&title, &description, &dir, &state, &db_state.0, &sink).await
}

/// Lists recent local LLM usage log entries.
#[tauri::command]
pub fn list_llm_usage_logs(
    limit: Option<i64>,
    state: State<'_, DbState>,
) -> Result<Vec<db::LlmUsageLog>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_llm_usage_logs");
    llm::list_llm_usage_logs(&state.0, limit)
}

/// Clears all recorded local LLM usage logs.
#[tauri::command]
pub fn clear_llm_usage_logs(state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("clear_llm_usage_logs");
    llm::clear_llm_usage_logs(&state.0)
}
