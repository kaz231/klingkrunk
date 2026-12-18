use crate::db::DbState;
use crate::domains::agents::{
    self, AiAgentJobRegistry, AiAgentProgressEvent, Persona, PersonaInput,
};
use crate::domains::issues::{
    self, GeneratedIssueDraft, ISSUE_DRAFT_PROGRESS_EVENT, IssueDraftRequest, IssueSpec,
    IssueSpecInput,
};
use tauri::{Emitter, State};

/// Lists all saved issue draft specifications.
#[tauri::command]
pub fn list_issue_specs(state: State<'_, DbState>) -> Result<Vec<IssueSpec>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_issue_specs");
    let conn = state.lock("list_issue_specs")?;
    issues::list_issue_specs(&conn).map_err(|e| e.to_string())
}

/// Creates a new issue draft specification.
#[tauri::command]
pub fn create_issue_spec(
    input: IssueSpecInput,
    state: State<'_, DbState>,
) -> Result<IssueSpec, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_issue_spec");
    let conn = state.lock("create_issue_spec")?;
    issues::create_issue_spec(&conn, &input)
}

/// Updates an existing issue draft specification.
#[tauri::command]
pub fn update_issue_spec(
    id: i64,
    input: IssueSpecInput,
    state: State<'_, DbState>,
) -> Result<IssueSpec, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_issue_spec");
    let conn = state.lock("update_issue_spec")?;
    issues::update_issue_spec(&conn, id, &input)
}

/// Deletes an issue draft specification by ID.
#[tauri::command]
pub fn delete_issue_spec(id: i64, state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_issue_spec");
    let conn = state.lock("delete_issue_spec")?;
    issues::delete_issue_spec(&conn, id).map_err(|e| e.to_string())
}

/// Lists all saved issue-generation personas.
#[tauri::command]
pub fn list_personas(state: State<'_, DbState>) -> Result<Vec<Persona>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_personas");
    let conn = state.lock("list_personas")?;
    agents::list_personas(&conn).map_err(|e| e.to_string())
}

/// Creates a new issue-generation persona.
#[tauri::command]
pub fn create_persona(input: PersonaInput, state: State<'_, DbState>) -> Result<Persona, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_persona");
    let conn = state.lock("create_persona")?;
    agents::create_persona(&conn, &input)
}

/// Updates an existing issue-generation persona.
#[tauri::command]
pub fn update_persona(
    id: i64,
    input: PersonaInput,
    state: State<'_, DbState>,
) -> Result<Persona, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_persona");
    let conn = state.lock("update_persona")?;
    agents::update_persona(&conn, id, &input)
}

/// Runs an AI agent job to generate or refine an issue draft, streaming progress events.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn generate_issue_draft(
    request_id: String,
    spec_id: i64,
    user_description: String,
    previous_draft: Option<GeneratedIssueDraft>,
    feedback: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
    jobs: State<'_, std::sync::Arc<AiAgentJobRegistry>>,
) -> Result<GeneratedIssueDraft, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("generate_issue_draft");
    let trimmed_desc = user_description.trim().to_string();
    if trimmed_desc.is_empty() {
        return Err("Task description cannot be empty.".to_string());
    }

    let spec = {
        let conn = state.lock("generate_issue_draft")?;
        issues::get_issue_spec(&conn, spec_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Issue spec {spec_id} not found"))?
    };

    let agent = agents::resolve_ai_agent(&spec.agent_id)?;
    let jobs_arc = std::sync::Arc::clone(&jobs);
    let cancel_flag = jobs_arc.register(&request_id);
    let req_id_for_cleanup = request_id.clone();

    let req = IssueDraftRequest {
        request_id,
        spec,
        user_description: trimmed_desc,
        previous_draft,
        feedback,
    };

    tauri::async_runtime::spawn_blocking(move || {
        let on_progress = |ev: AiAgentProgressEvent| {
            let _ = app.emit(ISSUE_DRAFT_PROGRESS_EVENT, ev);
        };
        let res = issues::generate_issue_draft(agent.as_ref(), &req, &cancel_flag, &on_progress);
        jobs_arc.unregister(&req_id_for_cleanup);
        res
    })
    .await
    .map_err(|e| format!("Issue draft task failed: {e}"))?
}

/// Cancels an in-flight `generate_issue_draft` job by `request_id`.
#[tauri::command]
pub fn cancel_issue_draft(
    request_id: String,
    jobs: State<'_, std::sync::Arc<AiAgentJobRegistry>>,
) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("cancel_issue_draft");
    Ok(jobs.cancel(&request_id))
}
