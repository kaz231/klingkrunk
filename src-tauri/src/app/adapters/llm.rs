use crate::app;
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::{llm, telemetry};
use klingkrunk_core::http::HttpClientState;
use klingkrunk_core::workflow_runner::LlmCompleter;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

/// Emits local LLM download progress and usage telemetry events to the frontend.
pub struct TauriLlmEventSink {
    app: AppHandle,
}

impl TauriLlmEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl llm::LlmEventSink for TauriLlmEventSink {
    fn on_download_progress(&self, payload: llm::LlmDownloadProgress) {
        let _ = self.app.emit(llm::LLM_DOWNLOAD_PROGRESS_EVENT, payload);
    }

    fn on_usage_recorded(&self) {
        let _ = self.app.emit(llm::LLM_USAGE_RECORDED_EVENT, ());
    }
}

fn llm_model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app::paths::app_dir(app, llm::LLMS_SUBDIR)
}

/// Bridges workflow runner LLM completion requests to Tauri-managed `LlmState`.
pub struct TauriLlmCompleter {
    app: AppHandle,
}

impl TauriLlmCompleter {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }

    fn complete_prompt(
        &self,
        model_id: Option<&str>,
        task_type: &str,
        system_prompt: &str,
        user_prompt: &str,
        json_schema: Option<&serde_json::Value>,
    ) -> Result<String, String> {
        let state = self.app.state::<Arc<llm::LlmState>>();
        if !state.is_enabled() {
            return Err(llm::local_llm_disabled_error());
        }
        let dir = llm_model_dir(&self.app)?;
        let db_state = self.app.state::<DbState>();
        let sink = TauriLlmEventSink::new(self.app.clone());
        match json_schema {
            Some(schema) => tauri::async_runtime::block_on(llm::generate_json_completion(
                model_id,
                task_type,
                system_prompt,
                user_prompt,
                schema,
                &dir,
                &state,
                &db_state.0,
                &sink,
            )),
            None => tauri::async_runtime::block_on(llm::generate_raw_completion(
                model_id,
                task_type,
                system_prompt,
                user_prompt,
                &dir,
                &state,
                &db_state.0,
                &sink,
            )),
        }
    }
}

impl LlmCompleter for TauriLlmCompleter {
    fn generate_commit_summary(
        &self,
        model_id: Option<&str>,
        system_prompt: &str,
        user_prompt: &str,
    ) -> Result<String, String> {
        let state = self.app.state::<Arc<llm::LlmState>>();
        if !state.is_enabled() {
            return Err(llm::local_llm_disabled_error());
        }
        let dir = llm_model_dir(&self.app)?;
        let db_state = self.app.state::<DbState>();
        let sink = TauriLlmEventSink::new(self.app.clone());
        tauri::async_runtime::block_on(llm::generate_commit_summary(
            model_id,
            system_prompt,
            user_prompt,
            &dir,
            &state,
            &db_state.0,
            &sink,
        ))
    }

    fn generate_raw_completion(
        &self,
        model_id: Option<&str>,
        task_type: &str,
        system_prompt: &str,
        user_prompt: &str,
    ) -> Result<String, String> {
        self.complete_prompt(model_id, task_type, system_prompt, user_prompt, None)
    }

    fn generate_json_completion(
        &self,
        model_id: Option<&str>,
        task_type: &str,
        system_prompt: &str,
        user_prompt: &str,
        json_schema: &serde_json::Value,
    ) -> Result<String, String> {
        self.complete_prompt(
            model_id,
            task_type,
            system_prompt,
            user_prompt,
            Some(json_schema),
        )
    }
}

#[tauri::command]
pub async fn list_llm_models(
    app: AppHandle,
    state: State<'_, Arc<llm::LlmState>>,
) -> Result<Vec<llm::LlmModelInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_llm_models");
    let dir = llm_model_dir(&app)?;
    llm::list_llm_models(&dir, &state).await
}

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

#[tauri::command]
pub fn cancel_llm_download(
    model_id: String,
    state: State<'_, Arc<llm::LlmState>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("cancel_llm_download");
    llm::cancel_llm_download(&model_id, &state)
}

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

#[tauri::command]
pub fn list_llm_usage_logs(
    limit: Option<i64>,
    state: State<'_, DbState>,
) -> Result<Vec<telemetry::LlmUsageLog>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_llm_usage_logs");
    llm::list_llm_usage_logs(&state.0, limit)
}

#[tauri::command]
pub fn clear_llm_usage_logs(state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("clear_llm_usage_logs");
    llm::clear_llm_usage_logs(&state.0)
}
