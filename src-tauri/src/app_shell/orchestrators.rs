use crate::app_shell::tasks::{
    TASK_CREATED_EVENT, build_workflow_execution_steps, create_task_core, persist_created_task_tx,
};
use crate::db::{NewTask, Orchestrator};
use crate::{DbState, ai_agent, db, orchestrator, paths, tauri_adapters};
use rusqlite::Connection;
use tauri::{Emitter, Manager, State};

fn emit_orchestrator_updated(app: &tauri::AppHandle, orchestrator: &Orchestrator) {
    let _ = app.emit(orchestrator::ORCHESTRATOR_UPDATED_EVENT, orchestrator);
}

fn resolve_failed_task_reason(conn: &Connection, task_id: i64) -> String {
    if let Ok(steps) = db::list_task_steps(conn, task_id)
        && let Some(failed) = steps
            .into_iter()
            .rev()
            .find(|s| s.status == db::STEP_STATUS_FAILED || s.status == db::STEP_STATUS_INTERRUPTED)
    {
        return format!("Step '{}' failed", failed.title);
    }
    "Workflow execution failed".to_string()
}

pub(crate) fn sync_and_emit_orchestrator_for_task(
    app: &tauri::AppHandle,
    task_id: i64,
    exec_state: db::TaskExecutionState,
) -> Option<i64> {
    let db_state = app.try_state::<DbState>()?;
    let sync = {
        let conn = db_state.lock("sync_orchestrator_for_task").ok()?;
        db::sync_orchestrator_for_task(&conn, task_id, exec_state)
            .ok()
            .flatten()
    };
    if let Some(res) = sync {
        emit_orchestrator_updated(app, &res.orchestrator);
        if res.should_spawn_next {
            return Some(res.orchestrator.id);
        }
    }
    None
}

pub(crate) fn on_task_workflow_sequence_finished(
    app: &tauri::AppHandle,
    task_id: i64,
    succeeded: bool,
) {
    let exec_state = if succeeded {
        db::TaskExecutionState::Completed
    } else {
        let reason = if let Some(db_state) = app.try_state::<DbState>()
            && let Ok(conn) = db_state.lock("on_task_workflow_sequence_finished")
        {
            resolve_failed_task_reason(&conn, task_id)
        } else {
            "Workflow execution failed".to_string()
        };
        db::TaskExecutionState::Failed(reason)
    };

    if let Some(orchestrator_id) = sync_and_emit_orchestrator_for_task(app, task_id, exec_state) {
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            spawn_next_orchestrator_subtask(app_handle, orchestrator_id).await;
        });
    }
}

async fn spawn_next_orchestrator_subtask(app: tauri::AppHandle, orchestrator_id: i64) {
    let Some(db_state) = app.try_state::<DbState>() else {
        return;
    };

    let loaded = {
        let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::load") else {
            return;
        };
        let Ok(Some(subtask)) = db::find_next_pending_subtask(&conn, orchestrator_id) else {
            return;
        };
        let Ok(Some(orch)) = db::get_orchestrator(&conn, orchestrator_id) else {
            return;
        };
        let workflow = orch
            .workflow_id
            .and_then(|wf_id| db::get_workflow(&conn, wf_id).ok().flatten());
        (orch, subtask, workflow)
    };

    let (orch, subtask, maybe_workflow) = loaded;
    let Some(workflow) = maybe_workflow else {
        if let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::missing_wf")
            && let Ok(updated) = db::mark_subtask_failed_and_pause(
                &conn,
                subtask.id,
                "Configured workflow for orchestrator no longer exists.",
            )
        {
            emit_orchestrator_updated(&app, &updated);
        }
        return;
    };

    let worktrees_root = match paths::app_dir(&app, super::WORKTREES_SUBDIR) {
        Ok(dir) => dir,
        Err(err) => {
            if let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::worktree_dir_err")
                && let Ok(updated) = db::mark_subtask_failed_and_pause(&conn, subtask.id, &err)
            {
                emit_orchestrator_updated(&app, &updated);
            }
            return;
        }
    };

    let branch_name = orchestrator::format_subtask_branch_name(&workflow.branch_template, &subtask);
    let base_branch = workflow.base_branch.clone();
    let project_id = orch.project_id;
    let project_path = orch.project_path.clone();

    let created_task = create_task_core(
        worktrees_root,
        project_path,
        branch_name,
        base_branch,
        false,
        |wt_info| {
            let mut conn = db_state.lock("spawn_next_orchestrator_subtask::persist_task")?;
            persist_created_task_tx(
                &mut conn,
                &NewTask {
                    project_id,
                    issue_provider: &subtask.issue_provider,
                    issue_repo: subtask.issue_repo.as_deref(),
                    issue_key: &subtask.issue_key,
                    issue_summary: &subtask.issue_summary,
                    issue_status: subtask.issue_status.as_deref(),
                    issue_priority: subtask.issue_priority.as_deref(),
                    issue_type: subtask.issue_type.as_deref(),
                    issue_assignee: subtask.issue_assignee.as_deref(),
                    issue_description: &subtask.issue_description,
                    issue_url: subtask.issue_url.as_deref(),
                    worktree_name: &wt_info.name,
                    worktree_path: &wt_info.path,
                    additional_context: None,
                },
                wt_info,
            )
        },
    )
    .await;

    let task = match created_task {
        Ok(t) => t,
        Err(err) => {
            if let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::task_err")
                && let Ok(updated) = db::mark_subtask_failed_and_pause(&conn, subtask.id, &err)
            {
                emit_orchestrator_updated(&app, &updated);
            }
            return;
        }
    };

    let updated_orch = {
        let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::mark_running") else {
            return;
        };
        match db::mark_subtask_running(&conn, subtask.id, task.id) {
            Ok(o) => o,
            Err(_) => return,
        }
    };
    let _ = app.emit(TASK_CREATED_EVENT, &task);
    emit_orchestrator_updated(&app, &updated_orch);

    let exec_steps = build_workflow_execution_steps(workflow);
    if exec_steps.is_empty() {
        if let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::empty_steps")
            && let Ok(updated) = db::mark_subtask_failed_and_pause(
                &conn,
                subtask.id,
                "Configured workflow has no executable steps.",
            )
        {
            emit_orchestrator_updated(&app, &updated);
        }
        return;
    }

    if let Err(err) =
        tauri_adapters::start_workflow_steps(app.clone(), task.id, task.worktree_path, exec_steps)
        && let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::start_err")
        && let Ok(updated) = db::mark_subtask_failed_and_pause(&conn, subtask.id, &err)
    {
        emit_orchestrator_updated(&app, &updated);
    }
}

/// Lists orchestrators, optionally including archived ones.
#[tauri::command]
pub fn list_orchestrators(
    include_archived: Option<bool>,
    state: State<'_, DbState>,
) -> Result<Vec<Orchestrator>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_orchestrators");
    let conn = state.lock("list_orchestrators")?;
    db::list_orchestrators(&conn, include_archived.unwrap_or(false)).map_err(|e| e.to_string())
}

/// Fetches a single orchestrator and its subtasks by ID.
#[tauri::command]
pub fn get_orchestrator(
    orchestrator_id: i64,
    state: State<'_, DbState>,
) -> Result<Option<Orchestrator>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_orchestrator");
    let conn = state.lock("get_orchestrator")?;
    db::get_orchestrator(&conn, orchestrator_id).map_err(|e| e.to_string())
}

/// Initializes an orchestrator run, orders subtasks with the configured AI agent, and spawns the first subtask.
#[tauri::command]
pub async fn start_orchestrator(
    input: orchestrator::StartOrchestratorInput,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Orchestrator, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("start_orchestrator");
    let (created, _config) = {
        let conn = state.lock("start_orchestrator::init")?;
        orchestrator::initialize_orchestrator(&conn, &input)?
    };
    emit_orchestrator_updated(&app, &created);

    let orch_for_agent = created.clone();
    let app_handle = app;
    tauri::async_runtime::spawn(async move {
        let orch_id = orch_for_agent.id;
        let agent_id = orch_for_agent.agent_id.clone();
        let order_res = tauri::async_runtime::spawn_blocking(move || {
            let agent = ai_agent::resolve_ai_agent(&agent_id)?;
            let cancel_flag = std::sync::atomic::AtomicBool::new(false);
            orchestrator::order_subtasks_with_agent(agent.as_ref(), &orch_for_agent, &cancel_flag)
        })
        .await
        .map_err(|e| format!("Subtask ordering task panicked: {e}"))
        .and_then(|res| res);

        let Some(db_state) = app_handle.try_state::<DbState>() else {
            return;
        };

        match order_res {
            Ok(ordered_keys) => {
                let updated = {
                    let Ok(conn) = db_state.lock("start_orchestrator::save_order") else {
                        return;
                    };
                    db::set_orchestrator_ordered_subtasks(&conn, orch_id, &ordered_keys)
                };
                match updated {
                    Ok(orch) => {
                        emit_orchestrator_updated(&app_handle, &orch);
                        spawn_next_orchestrator_subtask(app_handle, orch.id).await;
                    }
                    Err(err) => {
                        if let Ok(conn) = db_state.lock("start_orchestrator::save_order_err")
                            && let Ok(failed) =
                                db::mark_orchestrator_ordering_failed(&conn, orch_id, &err)
                        {
                            emit_orchestrator_updated(&app_handle, &failed);
                        }
                    }
                }
            }
            Err(err) => {
                if let Ok(conn) = db_state.lock("start_orchestrator::agent_err")
                    && let Ok(failed) = db::mark_orchestrator_ordering_failed(&conn, orch_id, &err)
                {
                    emit_orchestrator_updated(&app_handle, &failed);
                }
            }
        }
    });

    Ok(created)
}

/// Retries a failed orchestrator subtask (retrying its existing task or spawning a fresh one).
#[tauri::command]
pub async fn retry_orchestrator_subtask(
    orchestrator_id: i64,
    subtask_id: i64,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Orchestrator, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_orchestrator_subtask");
    let (updated, task_to_retry) = {
        let conn = state.lock("retry_orchestrator_subtask::prepare")?;
        let orch = db::get_orchestrator(&conn, orchestrator_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
        let subtask = orch
            .subtasks
            .iter()
            .find(|s| s.id == subtask_id)
            .ok_or_else(|| format!("Subtask {subtask_id} not found"))?
            .clone();
        if subtask.status != db::SUBTASK_STATUS_FAILED {
            return Err("Only failed subtasks can be retried.".to_string());
        }
        if let Some(tid) = subtask.task_id {
            let task = db::get_task(&conn, tid)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| format!("Task {tid} not found"))?;
            let sync = db::sync_orchestrator_for_task(&conn, tid, db::TaskExecutionState::Running)?
                .ok_or_else(|| "Subtask link not found".to_string())?;
            (sync.orchestrator, Some((tid, task.worktree_path)))
        } else {
            let refreshed = db::reset_failed_subtask_for_retry(&conn, orchestrator_id, subtask_id)?;
            (refreshed, None)
        }
    };

    emit_orchestrator_updated(&app, &updated);
    if let Some((tid, worktree_path)) = task_to_retry {
        tauri_adapters::retry_workflow_steps(app, tid, worktree_path, None)?;
    } else {
        let app_handle = app;
        tauri::async_runtime::spawn(async move {
            spawn_next_orchestrator_subtask(app_handle, orchestrator_id).await;
        });
    }
    Ok(updated)
}
