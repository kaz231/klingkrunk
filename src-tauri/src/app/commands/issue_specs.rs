use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::agents::{
    self, AiAgentJobRegistry, AiAgentProgressEvent, AiAgentService, Persona, PersonaInput,
};
use klingkrunk_core::domains::issues::{
    self, GeneratedIssueDraft, ISSUE_DRAFT_PROGRESS_EVENT, IssueDraftRequest,
    IssueRefinementRequest, IssueSpec, IssueSpecInput, RefinedIssueDraft,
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

fn load_spec_and_agent_for_job(
    state: &DbState,
    ipc_name: &'static str,
    spec_id: i64,
) -> Result<(IssueSpec, Box<dyn AiAgentService>), String> {
    let spec = {
        let conn = state.lock(ipc_name)?;
        issues::get_issue_spec(&conn, spec_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Issue spec {spec_id} not found"))?
    };
    let agent = agents::resolve_ai_agent(&spec.agent_id)?;
    Ok((spec, agent))
}

async fn run_registered_agent_job<T, F>(
    request_id: &str,
    app: tauri::AppHandle,
    jobs: &std::sync::Arc<AiAgentJobRegistry>,
    task_label: &str,
    runner: F,
) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce(
            &std::sync::atomic::AtomicBool,
            &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
        ) -> Result<T, String>
        + Send
        + 'static,
{
    let jobs_arc = std::sync::Arc::clone(jobs);
    let cancel_flag = jobs_arc.register(request_id);
    let req_id_for_cleanup = request_id.to_string();

    tauri::async_runtime::spawn_blocking(move || {
        let on_progress = |ev: AiAgentProgressEvent| {
            let _ = app.emit(ISSUE_DRAFT_PROGRESS_EVENT, ev);
        };
        let res = runner(&cancel_flag, &on_progress);
        jobs_arc.unregister(&req_id_for_cleanup);
        res
    })
    .await
    .map_err(|e| format!("{task_label} task failed: {e}"))?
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

    let (spec, agent) = load_spec_and_agent_for_job(&state, "generate_issue_draft", spec_id)?;
    let req = IssueDraftRequest {
        request_id: request_id.clone(),
        spec,
        user_description: trimmed_desc,
        previous_draft,
        feedback,
    };

    run_registered_agent_job(
        &request_id,
        app,
        &jobs,
        "Issue draft",
        move |cancel_flag, on_progress| {
            issues::generate_issue_draft(agent.as_ref(), &req, cancel_flag, on_progress)
        },
    )
    .await
}

/// Runs an AI agent job to refine an existing issue's title and description, streaming progress events.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn refine_issue_draft(
    request_id: String,
    spec_id: i64,
    issue_key: String,
    current_title: String,
    current_description: String,
    previous_draft: Option<GeneratedIssueDraft>,
    feedback: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
    jobs: State<'_, std::sync::Arc<AiAgentJobRegistry>>,
) -> Result<RefinedIssueDraft, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("refine_issue_draft");
    let trimmed_key = issue_key.trim().to_string();
    if trimmed_key.is_empty() {
        return Err("Issue key cannot be empty.".to_string());
    }
    let trimmed_title = current_title.trim().to_string();
    if trimmed_title.is_empty() {
        return Err("Issue title cannot be empty.".to_string());
    }

    let (spec, agent) = load_spec_and_agent_for_job(&state, "refine_issue_draft", spec_id)?;
    let req = IssueRefinementRequest {
        request_id: request_id.clone(),
        spec,
        issue_key: trimmed_key,
        current_title: trimmed_title,
        current_description,
        previous_draft,
        feedback,
    };

    run_registered_agent_job(
        &request_id,
        app,
        &jobs,
        "Issue refinement",
        move |cancel_flag, on_progress| {
            issues::refine_issue_draft(agent.as_ref(), &req, cancel_flag, on_progress)
        },
    )
    .await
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
