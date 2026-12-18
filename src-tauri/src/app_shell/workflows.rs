use crate::db::Workflow;
use crate::workflow_spec::WorkflowStepInput;
use crate::{DbState, db};
use std::collections::BTreeMap;
use tauri::State;

/// Lists all workflow definitions belonging to a project.
#[tauri::command]
pub fn list_project_workflows(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<Workflow>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_workflows");
    let conn = state.lock("list_project_workflows")?;
    db::list_workflows_for_project(&conn, project_id).map_err(|e| e.to_string())
}

/// Lists historical blackboard example values grouped by key for a project.
#[tauri::command]
pub fn list_project_blackboard_examples(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<BTreeMap<String, Vec<String>>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_blackboard_examples");
    let conn = state.lock("list_project_blackboard_examples")?;
    db::list_project_blackboard_examples(&conn, project_id).map_err(|e| e.to_string())
}

/// Creates a new workflow definition for a project.
#[tauri::command]
pub fn create_project_workflow(
    project_id: i64,
    name: String,
    is_default: bool,
    branch_template: String,
    base_branch: Option<String>,
    steps: Vec<WorkflowStepInput>,
    state: State<'_, DbState>,
) -> Result<Workflow, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_project_workflow");
    let conn = state.lock("create_project_workflow")?;
    db::create_workflow(
        &conn,
        project_id,
        &name,
        is_default,
        &branch_template,
        base_branch.as_deref(),
        &steps,
    )
}

/// Updates an existing project workflow definition.
#[tauri::command]
pub fn update_project_workflow(
    workflow_id: i64,
    name: String,
    is_default: bool,
    branch_template: String,
    base_branch: Option<String>,
    steps: Vec<WorkflowStepInput>,
    state: State<'_, DbState>,
) -> Result<Workflow, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_project_workflow");
    let conn = state.lock("update_project_workflow")?;
    db::update_workflow(
        &conn,
        workflow_id,
        &name,
        is_default,
        &branch_template,
        base_branch.as_deref(),
        &steps,
    )
}

/// Deletes a project workflow definition by ID.
#[tauri::command]
pub fn delete_project_workflow(workflow_id: i64, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_project_workflow");
    let conn = state.lock("delete_project_workflow")?;
    db::delete_workflow(&conn, workflow_id)
}
