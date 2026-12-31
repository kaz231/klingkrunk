use super::orchestrators::{
    sync_and_emit_orchestrator_for_task, sync_emit_and_spawn_next_orchestrator_subtask,
};
use crate::app;
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::connectors::{atlassian as atlassian_mcp, github as github_mcp};
use klingkrunk_core::domains::git::{self, WorktreeInfo};
use klingkrunk_core::domains::issues;
use klingkrunk_core::domains::orchestrators;
use klingkrunk_core::domains::projects;
use klingkrunk_core::domains::pull_requests as pr_poller;
use klingkrunk_core::domains::tasks::{self, ArchivedProjectTask, NewTask, Task, TaskStep};
use klingkrunk_core::domains::telemetry::StepTelemetry;
use klingkrunk_core::domains::workflows::{self, Workflow};
use klingkrunk_core::http::HttpClientState;
use klingkrunk_core::workflow_runner;
use rusqlite::Connection;
use tauri::{Emitter, Manager, State};

const PR_STATE_MERGED: &str = "merged";

/// Lists all non-archived tasks.
#[tauri::command]
pub fn list_tasks(state: State<'_, DbState>) -> Result<Vec<Task>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_tasks");
    let conn = state.lock("list_tasks")?;
    tasks::list_tasks(&conn).map_err(|e| e.to_string())
}

/// Lists archived tasks belonging to `project_id`.
#[tauri::command]
pub fn list_project_archived_tasks(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<ArchivedProjectTask>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_archived_tasks");
    let conn = state.lock("list_project_archived_tasks")?;
    tasks::list_project_archived_tasks(&conn, project_id).map_err(|e| e.to_string())
}

pub(crate) fn persist_created_task_tx(
    conn: &mut Connection,
    new_task: &NewTask<'_>,
    wt_info: &WorktreeInfo,
) -> Result<Task, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let created = tasks::create_task(&tx, new_task)?;
    let branch_label = wt_info.git.branch.as_deref().unwrap_or(&wt_info.name);
    let wt_log = format!(
        "Created git worktree '{}' (branch '{}') at {}\n",
        wt_info.name, branch_label, wt_info.path
    );
    tasks::upsert_task_step(
        &tx,
        created.id,
        workflow_runner::STEP_WORKTREE_CREATED,
        "Worktree created",
        "completed",
        Some(branch_label),
        &wt_log,
        true,
        true,
    )?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(created)
}

pub(crate) async fn create_task_core<P>(
    worktrees_root: std::path::PathBuf,
    project_path: String,
    worktree_name: String,
    base_branch: Option<String>,
    persist: P,
) -> Result<Task, String>
where
    P: FnOnce(&WorktreeInfo) -> Result<Task, String>,
{
    let wt_root_create = worktrees_root.clone();
    let proj_path_create = project_path.clone();
    let wt_info = tokio::task::spawn_blocking(move || {
        git::create_worktree_with_branch(
            &wt_root_create,
            &proj_path_create,
            &worktree_name,
            base_branch.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())??;

    match persist(&wt_info) {
        Ok(task) => Ok(task),
        Err(db_err) => {
            let wt_name = wt_info.name.clone();
            let rollback_res = tokio::task::spawn_blocking(move || {
                git::remove_worktree_in_dir(&worktrees_root, &project_path, &wt_name, true)
            })
            .await;
            match rollback_res {
                Ok(Ok(())) => {}
                Ok(Err(rb_err)) => {
                    klingkrunk_core::logging::warn(
                        "app.commands.tasks",
                        "Failed to roll back worktree after DB error",
                        serde_json::json!({
                            "worktree_name": wt_info.name,
                            "origin_error": rb_err,
                        }),
                    );
                }
                Err(join_err) => {
                    klingkrunk_core::logging::warn(
                        "app.commands.tasks",
                        "Worktree rollback task panicked",
                        serde_json::json!({
                            "worktree_name": wt_info.name,
                            "origin_error": join_err.to_string(),
                        }),
                    );
                }
            }
            Err(db_err)
        }
    }
}

/// Returns `true` when `wf` contains at least one executable (non-start, non-end) node.
pub(crate) fn workflow_has_executable_nodes(wf: &Workflow) -> bool {
    wf.nodes
        .iter()
        .any(|node| !node.node_type.is_start() && !node.node_type.is_end())
}

/// Creates a task worktree, persists the task + initial step atomically, and starts any selected workflow.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
pub async fn create_task(
    project_id: i64,
    issue_provider: String,
    issue_repo: Option<String>,
    issue_key: String,
    issue_summary: String,
    issue_status: Option<String>,
    issue_priority: Option<String>,
    issue_type: Option<String>,
    issue_assignee: Option<String>,
    issue_description: String,
    issue_url: Option<String>,
    worktree_name: String,
    additional_context: Option<String>,
    workflow_id: Option<i64>,
    base_branch: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Task, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_task");
    let (project_path, workflow) = {
        let conn = state.lock("create_task::load_project_and_workflow")?;
        let project = projects::get_project(&conn, project_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Project {project_id} not found"))?;
        let wf = match workflow_id {
            Some(wf_id) => {
                let found = workflows::get_workflow(&conn, wf_id)
                    .map_err(|e| e.to_string())?
                    .ok_or_else(|| format!("Workflow {wf_id} not found"))?;
                if found.project_id != project_id {
                    return Err("Selected workflow does not belong to this project".to_string());
                }
                Some(found)
            }
            None => None,
        };
        (project.path, wf)
    };

    let worktrees_root = app::paths::app_dir(&app, "worktrees")?;

    let task_base_branch = base_branch.clone();
    let task = create_task_core(
        worktrees_root,
        project_path,
        worktree_name,
        base_branch,
        |wt_info| {
            let mut conn = state.lock("create_task::persist")?;
            persist_created_task_tx(
                &mut conn,
                &NewTask {
                    project_id,
                    issue_provider: issue_provider.trim(),
                    issue_repo: issue_repo.as_deref(),
                    issue_key: issue_key.trim(),
                    issue_summary: issue_summary.trim(),
                    issue_status: issue_status.as_deref(),
                    issue_priority: issue_priority.as_deref(),
                    issue_type: issue_type.as_deref(),
                    issue_assignee: issue_assignee.as_deref(),
                    issue_description: &issue_description,
                    issue_url: issue_url.as_deref(),
                    worktree_name: &wt_info.name,
                    worktree_path: &wt_info.path,
                    base_branch: task_base_branch.as_deref(),
                    additional_context: additional_context.as_deref(),
                },
                wt_info,
            )
        },
    )
    .await?;

    if let Some(wf) = workflow
        && workflow_has_executable_nodes(&wf)
    {
        let _ = app::adapters::start_workflow_graph(app, task.id, task.worktree_path.clone(), wf);
    }

    Ok(task)
}

/// Flushes pending step logs and lists all execution steps for `task_id`.
#[tauri::command]
pub fn list_task_steps(
    task_id: i64,
    state: State<'_, DbState>,
    log_state: State<'_, app::adapters::StepLogState>,
) -> Result<Vec<TaskStep>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_task_steps");
    log_state.flush_task_and_run(&state, task_id, |conn| {
        let mut steps = tasks::list_task_steps(conn, task_id).map_err(|e| e.to_string())?;
        if steps.is_empty()
            && let Some(task) = tasks::get_task(conn, task_id).map_err(|e| e.to_string())?
        {
            let wt_log = format!(
                "Created git worktree '{}' at {}\n",
                task.worktree_name, task.worktree_path
            );
            let step = tasks::upsert_task_step(
                conn,
                task.id,
                workflow_runner::STEP_WORKTREE_CREATED,
                "Worktree created",
                "completed",
                Some(&task.worktree_name),
                &wt_log,
                true,
                true,
            )?;
            steps.push(step);
        }
        Ok(steps)
    })
}

/// Re-runs the project setup step for `task_id` inside its worktree.
#[tauri::command]
pub fn rerun_task_setup(
    task_id: i64,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<TaskStep, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("rerun_task_setup");
    let worktree_path = {
        let conn = state.lock("rerun_task_setup")?;
        let task = tasks::get_task(&conn, task_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {task_id} not found"))?;
        task.worktree_path
    };
    app::adapters::start_project_setup(app, task_id, worktree_path)
}

/// Refreshes a task's cached issue metadata from GitHub or Jira.
#[tauri::command]
pub async fn refresh_task_issue(
    id: i64,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Task, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("refresh_task_issue");
    let task = {
        let conn = state.lock("refresh_task_issue::load_task")?;
        tasks::get_task(&conn, id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {id} not found"))?
    };

    let sink = app::adapters::TauriGithubEventSink::new(app);
    let detail = issues::fetch_issue_details_with_endpoints(
        &http_state.api,
        &state.0,
        issues::FetchIssueDetailsParams {
            provider: &task.issue_provider,
            project_id: task.project_id,
            project_path: &task.project_path,
            issue_repo: task.issue_repo.as_deref(),
            issue_key: &task.issue_key,
        },
        &github_mcp::GithubEndpoints::default(),
        &atlassian_mcp::AtlassianEndpoints::default(),
        Some(&sink),
    )
    .await?;

    let conn = state.lock("refresh_task_issue::update")?;
    tasks::update_task_issue(
        &conn,
        id,
        &detail.summary,
        detail.status.as_deref(),
        detail.priority.as_deref(),
        detail.issue_type.as_deref(),
        detail.assignee.as_deref(),
        &detail.description,
        detail.url.as_deref(),
    )
}

pub(crate) async fn remove_task_worktree_if_present(
    app: &tauri::AppHandle,
    task: &Task,
    force: bool,
) -> Result<(), String> {
    if task.worktree_name.trim().is_empty() {
        return Ok(());
    }
    let worktrees_root = app::paths::app_dir(app, "worktrees")?;
    let project_path = task.project_path.clone();
    let worktree_name = task.worktree_name.clone();
    // Only error if the worktree exists and git fails to remove it (e.g. uncommitted changes);
    // if it was already deleted manually, allow proceeding cleanly.
    let wt_result = tauri::async_runtime::spawn_blocking(move || {
        git::remove_worktree_in_dir(&worktrees_root, &project_path, &worktree_name, force)
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Err(err) = wt_result
        && !err.contains("does not exist")
    {
        return Err(err);
    }
    Ok(())
}

pub(crate) async fn ensure_tasks_worktrees_clean(
    app: &tauri::AppHandle,
    tasks: &[Task],
) -> Result<(), String> {
    let worktrees_root = app::paths::app_dir(app, "worktrees")?;
    let targets: Vec<(String, String)> = tasks
        .iter()
        .filter(|t| !t.worktree_name.trim().is_empty())
        .map(|t| (t.project_path.clone(), t.worktree_name.clone()))
        .collect();
    if targets.is_empty() {
        return Ok(());
    }
    tauri::async_runtime::spawn_blocking(move || {
        for (project_path, worktree_name) in targets {
            git::ensure_worktree_clean_in_dir(&worktrees_root, &project_path, &worktree_name)?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Deletes a task, optionally removing its worktree, and purges PR poller details.
#[tauri::command]
pub async fn delete_task(
    id: i64,
    remove_worktree: bool,
    force_worktree: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
    log_state: State<'_, app::adapters::StepLogState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_task");
    let task = {
        let conn = state.lock("delete_task::load_task")?;
        tasks::get_task(&conn, id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {id} not found"))?
    };

    if remove_worktree {
        remove_task_worktree_if_present(&app, &task, force_worktree.unwrap_or(false)).await?;
    }

    let res = log_state.discard_steps_and_run(id, None, || {
        let conn = state.lock("delete_task::delete")?;
        if let Ok(Some(sync)) = orchestrators::sync_orchestrator_for_task(
            &conn,
            id,
            orchestrators::TaskExecutionState::Deleted,
        ) {
            let _ = app.emit(
                orchestrators::ORCHESTRATOR_UPDATED_EVENT,
                &sync.orchestrator,
            );
        }
        tasks::delete_task(&conn, id)
    });
    if res.is_ok()
        && let Some(poller) = app.try_state::<pr_poller::PrPollerState>()
    {
        poller.purge_pr_details(id);
    }
    res
}

fn is_pr_status_merged_for_task(
    task: &Task,
    pr_status: Option<&pr_poller::PrStatusRecord>,
) -> bool {
    let Some(status) = pr_status else {
        return false;
    };
    let Some(task_pr_url) = task
        .pr_url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
    else {
        return false;
    };
    status.pr_url.trim() == task_pr_url
        && (status.merged || status.pr_state.trim().eq_ignore_ascii_case(PR_STATE_MERGED))
}

fn resolve_task_pr_diff_repo(
    task: &Task,
    pr_status: Option<&pr_poller::PrStatusRecord>,
    head_ref: Option<&str>,
) -> Result<(String, Option<String>), String> {
    if task
        .archived_at
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some()
    {
        return Err("Code review is unavailable for archived workflows".to_string());
    }

    if is_pr_status_merged_for_task(task, pr_status) {
        return Err("Code review is unavailable for merged pull requests".to_string());
    }

    let normalized_head = head_ref
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if std::path::Path::new(&task.worktree_path).is_dir() {
        return Ok((task.worktree_path.clone(), normalized_head));
    }

    if std::path::Path::new(&task.project_path).is_dir() {
        let head = normalized_head.ok_or_else(|| {
            "Worktree directory is unavailable and pull request head branch is unknown".to_string()
        })?;
        return Ok((task.project_path.clone(), Some(head)));
    }

    Err(format!(
        "Repository directory not found for pull request (worktree: {})",
        task.worktree_path
    ))
}

async fn get_task_pr_diff_core(
    task_id: i64,
    base_ref: Option<String>,
    head_ref: Option<String>,
    state: &DbState,
) -> Result<String, String> {
    let (task, pr_status) = {
        let conn = state.lock("get_task_pr_diff")?;
        let task = tasks::get_task(&conn, task_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {task_id} not found"))?;
        let pr_status = pr_poller::get_pr_status(&conn, task_id).map_err(|e| e.to_string())?;
        (task, pr_status)
    };

    let (repo_path, resolved_head) =
        resolve_task_pr_diff_repo(&task, pr_status.as_ref(), head_ref.as_deref())?;
    tokio::task::spawn_blocking(move || {
        git::get_pr_diff(&repo_path, base_ref.as_deref(), resolved_head.as_deref())
    })
    .await
    .map_err(|e| format!("Failed to load pull request diff: {e}"))?
}

/// Computes the git diff for a task's pull request from its local worktree or project repository.
#[tauri::command]
pub async fn get_task_pr_diff(
    task_id: i64,
    base_ref: Option<String>,
    head_ref: Option<String>,
    state: State<'_, DbState>,
) -> Result<String, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_task_pr_diff");
    get_task_pr_diff_core(task_id, base_ref, head_ref, &state).await
}

/// Retries workflow steps for `task_id`, optionally starting from `step_key`.
#[tauri::command]
pub fn retry_task_workflow(
    task_id: i64,
    step_key: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Vec<TaskStep>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_task_workflow");
    let worktree_path = {
        let conn = state.lock("retry_task_workflow")?;
        let task = tasks::get_task(&conn, task_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {task_id} not found"))?;
        task.worktree_path
    };
    let steps = app::adapters::retry_workflow_steps(app.clone(), task_id, worktree_path, step_key)?;
    if !steps.is_empty() {
        sync_and_emit_orchestrator_for_task(
            &app,
            task_id,
            orchestrators::TaskExecutionState::Running,
        );
    }
    Ok(steps)
}

/// Lists recorded agent telemetry entries for `task_id`.
#[tauri::command]
pub fn list_task_telemetry(
    task_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<StepTelemetry>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_task_telemetry");
    let conn = state.lock("list_task_telemetry")?;
    klingkrunk_core::domains::telemetry::list_task_telemetry(&conn, task_id)
        .map_err(|e| e.to_string())
}

pub(crate) fn get_task_blackboard_core(
    conn: &Connection,
    task_id: i64,
) -> Result<Option<workflow_runner::TaskBlackboard>, String> {
    let Some(raw_json) = tasks::get_task_blackboard(conn, task_id).map_err(|e| e.to_string())?
    else {
        return Ok(None);
    };
    let task_steps = tasks::list_task_steps(conn, task_id).map_err(|e| e.to_string())?;
    Ok(workflow_runner::build_task_blackboard_from_json(
        &raw_json,
        &task_steps,
    ))
}

/// Returns the persisted blackboard context and mapped step contexts for `task_id`.
#[tauri::command]
pub fn get_task_blackboard(
    task_id: i64,
    state: State<'_, DbState>,
) -> Result<Option<workflow_runner::TaskBlackboard>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_task_blackboard");
    let conn = state.lock("get_task_blackboard")?;
    get_task_blackboard_core(&conn, task_id)
}

pub(crate) fn collect_task_export_inputs(
    conn: &Connection,
    task_id: i64,
) -> Result<(Task, Vec<TaskStep>, Option<String>), String> {
    let task = tasks::get_task(conn, task_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Task {task_id} not found"))?;
    let steps = tasks::list_task_steps(conn, task_id).map_err(|e| e.to_string())?;
    let blackboard_json = tasks::get_task_blackboard(conn, task_id).map_err(|e| e.to_string())?;
    Ok((task, steps, blackboard_json))
}

/// Builds the default filesystem-safe export filename for `task_id`.
#[tauri::command]
pub fn get_task_export_filename(task_id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_task_export_filename");
    let conn = state.lock("get_task_export_filename")?;
    let task = tasks::get_task(&conn, task_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Task {task_id} not found"))?;
    let steps = tasks::list_task_steps(&conn, task_id).map_err(|e| e.to_string())?;
    let workflow_name = workflow_runner::extract_workflow_name(&steps);
    Ok(tasks::build_export_filename(
        task.id,
        workflow_name.as_deref(),
        &task.issue_key,
    ))
}

/// Flushes pending step logs, assembles a redacted JSON execution export, and writes it to `output_path`.
#[tauri::command]
pub async fn export_task_execution(
    task_id: i64,
    output_path: String,
    state: State<'_, DbState>,
    log_state: State<'_, app::adapters::StepLogState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("export_task_execution");
    let trimmed_path = output_path.trim();
    if trimmed_path.is_empty() {
        return Err("Export file path cannot be empty".to_string());
    }
    let destination = std::path::PathBuf::from(trimmed_path);

    let (task, steps, blackboard_json) = log_state.flush_task_and_run(&state, task_id, |conn| {
        collect_task_export_inputs(conn, task_id)
    })?;

    let workflow_name = workflow_runner::extract_workflow_name(&steps);
    let pretty_json = tasks::build_redacted_task_execution_export_json(
        &task,
        &steps,
        blackboard_json.as_deref(),
        workflow_name.as_deref(),
    )?;

    tokio::task::spawn_blocking(move || {
        if let Some(parent) = destination.parent()
            && !parent.as_os_str().is_empty()
        {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create export directory: {e}"))?;
        }
        std::fs::write(&destination, pretty_json)
            .map_err(|e| format!("Failed to write export file: {e}"))
    })
    .await
    .map_err(|e| format!("Failed to export workflow execution: {e}"))?
}

/// Removes a task's worktree, archives the task, and advances any owning orchestrator.
#[tauri::command]
pub async fn archive_task(
    task_id: i64,
    force_worktree: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Task, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("archive_task");
    let task = {
        let conn = state.lock("archive_task::load_task")?;
        tasks::get_task(&conn, task_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {task_id} not found"))?
    };

    remove_task_worktree_if_present(&app, &task, force_worktree.unwrap_or(false)).await?;

    let archived = {
        let conn = state.lock("archive_task::archive")?;
        tasks::archive_task(&conn, task_id)?
    };
    if let Some(poller) = app.try_state::<pr_poller::PrPollerState>() {
        poller.purge_pr_details(task_id);
    }
    sync_emit_and_spawn_next_orchestrator_subtask(
        &app,
        task_id,
        orchestrators::TaskExecutionState::Archived,
    );
    Ok(archived)
}

#[cfg(test)]
mod tests {
    use super::*;
    use klingkrunk_core::db;
    use klingkrunk_core::test_support::{self, init_real_git_repo};

    #[test]
    fn create_task_core_rolls_back_worktree_and_branch_when_db_persist_fails() {
        let tmp = test_support::tempdir().unwrap();
        let repo_dir = tmp.path().join("demo-repo");
        let worktrees_root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&repo_dir).unwrap();
        std::fs::create_dir_all(&worktrees_root).unwrap();
        init_real_git_repo(&repo_dir);

        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let proj = projects::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();

        // Abort when inserting the worktree_created step so both the task row AND
        // the newly created git worktree + slash branch must roll back cleanly.
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_worktree_step_insert BEFORE INSERT ON task_steps
             BEGIN SELECT RAISE(ABORT, 'injected_step_insert_fail'); END;",
        )
        .unwrap();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let err = rt
            .block_on(create_task_core(
                worktrees_root.clone(),
                proj.path.clone(),
                "feat/SF-99-rollback".to_string(),
                None,
                |wt_info| {
                    persist_created_task_tx(
                        &mut conn,
                        &NewTask {
                            project_id: proj.id,
                            issue_provider: "github",
                            issue_repo: Some("acme/web"),
                            issue_key: "#99",
                            issue_summary: "Rollback test",
                            issue_status: None,
                            issue_priority: None,
                            issue_type: None,
                            issue_assignee: None,
                            issue_description: "",
                            issue_url: None,
                            worktree_name: &wt_info.name,
                            worktree_path: &wt_info.path,
                            base_branch: None,
                            additional_context: None,
                        },
                        wt_info,
                    )
                },
            ))
            .unwrap_err();

        assert!(
            err.contains("injected_step_insert_fail"),
            "unexpected err: {err}"
        );

        let wt_dir = worktrees_root.join("demo-repo").join("feat-SF-99-rollback");
        assert!(
            !wt_dir.exists(),
            "worktree directory should be removed on DB rollback: {}",
            wt_dir.display()
        );

        let branch_check = git::git_command(Some(&repo_dir))
            .args(["show-ref", "--verify", "refs/heads/feat/SF-99-rollback"])
            .output()
            .unwrap();
        assert!(
            !branch_check.status.success(),
            "created slash branch should be deleted on DB rollback"
        );

        assert!(
            tasks::list_tasks(&conn).unwrap().is_empty(),
            "task row transaction should have rolled back"
        );
    }

    #[test]
    fn create_task_core_persists_task_and_worktree_step_atomically_on_success() {
        let tmp = test_support::tempdir().unwrap();
        let repo_dir = tmp.path().join("demo-repo");
        let worktrees_root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&repo_dir).unwrap();
        std::fs::create_dir_all(&worktrees_root).unwrap();
        init_real_git_repo(&repo_dir);

        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let proj = projects::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let created = rt
            .block_on(create_task_core(
                worktrees_root,
                proj.path.clone(),
                "feat/SF-100-ok".to_string(),
                None,
                |wt_info| {
                    persist_created_task_tx(
                        &mut conn,
                        &NewTask {
                            project_id: proj.id,
                            issue_provider: "github",
                            issue_repo: Some("acme/web"),
                            issue_key: "#100",
                            issue_summary: "Happy create_task test",
                            issue_status: None,
                            issue_priority: None,
                            issue_type: None,
                            issue_assignee: None,
                            issue_description: "",
                            issue_url: None,
                            worktree_name: &wt_info.name,
                            worktree_path: &wt_info.path,
                            base_branch: None,
                            additional_context: None,
                        },
                        wt_info,
                    )
                },
            ))
            .unwrap();

        assert_eq!(created.worktree_name, "feat-SF-100-ok");
        assert!(std::path::Path::new(&created.worktree_path).is_dir());

        let steps = tasks::list_task_steps(&conn, created.id).unwrap();
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0].step_key, workflow_runner::STEP_WORKTREE_CREATED);
        assert_eq!(steps[0].status, "completed");
        assert_eq!(steps[0].subtitle.as_deref(), Some("feat/SF-100-ok"));
    }

    #[test]
    fn create_task_core_persists_selected_base_branch() {
        let tmp = test_support::tempdir().unwrap();
        let repo_dir = tmp.path().join("demo-repo");
        let worktrees_root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&repo_dir).unwrap();
        std::fs::create_dir_all(&worktrees_root).unwrap();
        init_real_git_repo(&repo_dir);

        let release_branch = git::git_command(Some(&repo_dir))
            .args(["branch", "release/v2"])
            .output()
            .unwrap();
        assert!(release_branch.status.success());

        let mut conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let proj = projects::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();

        let selected_base = Some("release/v2".to_string());
        let task_base_branch = selected_base.clone();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let created = rt
            .block_on(create_task_core(
                worktrees_root,
                proj.path.clone(),
                "feat/SF-102-base".to_string(),
                selected_base,
                |wt_info| {
                    persist_created_task_tx(
                        &mut conn,
                        &NewTask {
                            project_id: proj.id,
                            issue_provider: "github",
                            issue_repo: Some("acme/web"),
                            issue_key: "#102",
                            issue_summary: "Persist selected base branch",
                            issue_status: None,
                            issue_priority: None,
                            issue_type: None,
                            issue_assignee: None,
                            issue_description: "",
                            issue_url: None,
                            worktree_name: &wt_info.name,
                            worktree_path: &wt_info.path,
                            base_branch: task_base_branch.as_deref(),
                            additional_context: None,
                        },
                        wt_info,
                    )
                },
            ))
            .unwrap();

        assert_eq!(created.base_branch.as_deref(), Some("release/v2"));
        let reloaded = tasks::get_task(&conn, created.id).unwrap().unwrap();
        assert_eq!(reloaded.base_branch.as_deref(), Some("release/v2"));
    }

    #[test]
    fn create_task_core_preserves_db_error_when_rollback_also_fails() {
        let tmp = test_support::tempdir().unwrap();
        let repo_dir = tmp.path().join("demo-repo");
        let worktrees_root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&repo_dir).unwrap();
        std::fs::create_dir_all(&worktrees_root).unwrap();
        init_real_git_repo(&repo_dir);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let err = rt
            .block_on(create_task_core(
                worktrees_root,
                repo_dir.to_string_lossy().into_owned(),
                "feat/SF-101-rb-fail".to_string(),
                None,
                |wt_info| {
                    // Delete the worktree directory before returning DB error so rollback's
                    // `remove_worktree_in_dir` fails with "does not exist".
                    let _ = std::fs::remove_dir_all(&wt_info.path);
                    Err("primary db persist failure".to_string())
                },
            ))
            .unwrap_err();

        assert_eq!(err, "primary db persist failure");
    }

    #[test]
    fn create_task_core_errors_when_base_branch_ref_is_missing_or_invalid() {
        let tmp = test_support::tempdir().unwrap();
        let repo_dir = tmp.path().join("demo-repo");
        let worktrees_root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&repo_dir).unwrap();
        std::fs::create_dir_all(&worktrees_root).unwrap();
        init_real_git_repo(&repo_dir);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        for (branch, expected_substr) in [
            ("origin/main", "origin/main"),
            ("nonexistent", "nonexistent"),
            ("bad..ref", "Invalid"),
            ("origin/", "origin/"),
        ] {
            let err = rt
                .block_on(create_task_core(
                    worktrees_root.clone(),
                    repo_dir.to_string_lossy().into_owned(),
                    "feat/SF-102-missing-base".to_string(),
                    Some(branch.to_string()),
                    |_wt_info| {
                        unreachable!("persist should not be called when base_branch is invalid")
                    },
                ))
                .unwrap_err();

            assert!(err.contains(expected_substr), "unexpected err: {err}");
            assert!(
                !worktrees_root
                    .join("demo-repo")
                    .join("feat-SF-102-missing-base")
                    .exists()
            );
        }
    }

    #[test]
    fn resolve_task_pr_diff_repo_rejects_archived_merged_and_resolves_paths() {
        let tmp = test_support::tempdir().unwrap();
        let project_dir = tmp.path().join("project");
        let worktree_dir = tmp.path().join("worktree");
        std::fs::create_dir_all(&project_dir).unwrap();
        std::fs::create_dir_all(&worktree_dir).unwrap();

        let base_task = Task {
            id: 1,
            project_id: 1,
            project_name: "demo".to_string(),
            project_path: project_dir.to_string_lossy().into_owned(),
            issue_provider: "github".to_string(),
            issue_repo: Some("acme/demo".to_string()),
            issue_key: "#1".to_string(),
            issue_summary: "Demo".to_string(),
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: String::new(),
            issue_url: None,
            worktree_name: "feat-1".to_string(),
            worktree_path: worktree_dir.to_string_lossy().into_owned(),
            base_branch: None,
            additional_context: None,
            pr_url: Some("https://github.com/acme/demo/pull/1".to_string()),
            archived_at: None,
            updated_at: String::new(),
            created_at: String::new(),
            has_in_progress_step: false,
            latest_execution_at: None,
        };

        let make_pr_status =
            |pr_url: &str, pr_state: &str, merged: bool| pr_poller::PrStatusRecord {
                task_id: base_task.id,
                pr_url: pr_url.to_string(),
                pr_state: pr_state.to_string(),
                merged,
                draft: false,
                mergeable: None,
                mergeable_state: None,
                head_sha: None,
                review_status: None,
                ci_status: None,
                requested_reviewers: Vec::new(),
                pr_etag: None,
                pr_last_modified: None,
                checks_etag: None,
                github_updated_at: None,
                last_checked_at: None,
                last_error: None,
                updated_at: String::new(),
            };

        // Prefers worktree when present
        let (repo, head) = resolve_task_pr_diff_repo(&base_task, None, Some(" feat-1 ")).unwrap();
        assert_eq!(repo, base_task.worktree_path);
        assert_eq!(head.as_deref(), Some("feat-1"));

        // Works even when pr_url is missing (active workflow without PR or no backfill)
        let mut no_pr_task = base_task.clone();
        no_pr_task.pr_url = None;
        let (repo, head) = resolve_task_pr_diff_repo(&no_pr_task, None, Some("feat-1")).unwrap();
        assert_eq!(repo, no_pr_task.worktree_path);
        assert_eq!(head.as_deref(), Some("feat-1"));

        // Rejects archived tasks even when pr_url and worktree exist
        let mut archived_task = base_task.clone();
        archived_task.archived_at = Some("2026-12-09T12:00:00Z".to_string());
        assert!(
            resolve_task_pr_diff_repo(&archived_task, None, Some("feat-1"))
                .unwrap_err()
                .contains("archived")
        );

        // Rejects merged PRs (via merged flag or pr_state == "merged")
        let merged_status = make_pr_status("https://github.com/acme/demo/pull/1", "merged", true);
        assert!(
            resolve_task_pr_diff_repo(&base_task, Some(&merged_status), Some("feat-1"))
                .unwrap_err()
                .contains("merged")
        );
        let merged_state_only =
            make_pr_status("https://github.com/acme/demo/pull/1", "MERGED", false);
        assert!(
            resolve_task_pr_diff_repo(&base_task, Some(&merged_state_only), Some("feat-1"))
                .unwrap_err()
                .contains("merged")
        );

        // Ignores stale merged cache for a different PR URL and allows open PRs
        let open_status = make_pr_status("https://github.com/acme/demo/pull/1", "open", false);
        assert!(resolve_task_pr_diff_repo(&base_task, Some(&open_status), Some("feat-1")).is_ok());
        let other_url_merged =
            make_pr_status("https://github.com/acme/demo/pull/999", "merged", true);
        assert!(
            resolve_task_pr_diff_repo(&base_task, Some(&other_url_merged), Some("feat-1")).is_ok()
        );

        // Falls back to project_path when worktree is removed and head_ref is provided
        let mut missing_wt_task = base_task;
        missing_wt_task.worktree_path =
            tmp.path().join("missing-wt").to_string_lossy().into_owned();
        let (repo, head) =
            resolve_task_pr_diff_repo(&missing_wt_task, None, Some("feat-1")).unwrap();
        assert_eq!(repo, missing_wt_task.project_path);
        assert_eq!(head.as_deref(), Some("feat-1"));

        // Errors when worktree is missing and head_ref is unknown
        assert!(
            resolve_task_pr_diff_repo(&missing_wt_task, None, None)
                .unwrap_err()
                .contains("head branch is unknown")
        );

        // Errors when neither worktree nor project exists
        missing_wt_task.project_path = tmp
            .path()
            .join("missing-proj")
            .to_string_lossy()
            .into_owned();
        assert!(
            resolve_task_pr_diff_repo(&missing_wt_task, None, Some("feat-1"))
                .unwrap_err()
                .contains("Repository directory not found")
        );
    }

    #[test]
    fn get_task_pr_diff_core_computes_real_time_diffs_and_rejects_archived_tasks() {
        let tmp = test_support::tempdir().unwrap();
        let repo_dir = tmp.path().join("demo-repo");
        let worktrees_root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&repo_dir).unwrap();
        std::fs::create_dir_all(&worktrees_root).unwrap();
        init_real_git_repo(&repo_dir);

        let wt_info =
            git::create_worktree_in_dir(&worktrees_root, repo_dir.to_str().unwrap(), "feat-sf-71")
                .unwrap();

        let run_wt_git = |args: &[&str]| {
            let out = git::git_command(Some(std::path::Path::new(&wt_info.path)))
                .args(args)
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
        };

        std::fs::write(
            std::path::Path::new(&wt_info.path).join("feature.txt"),
            "first\n",
        )
        .unwrap();
        run_wt_git(&["add", "feature.txt"]);
        run_wt_git(&["commit", "-m", "first change"]);

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let proj = projects::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let task_without_pr = tasks::create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/demo"),
                issue_key: "#71",
                issue_summary: "Real-time diff",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: &wt_info.name,
                worktree_path: &wt_info.path,
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();

        let task_with_pr = tasks::create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/demo"),
                issue_key: "#72",
                issue_summary: "Existing PR",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: &wt_info.name,
                worktree_path: &wt_info.path,
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        tasks::update_task_pr_url(
            &conn,
            task_with_pr.id,
            "https://github.com/acme/demo/pull/72",
        )
        .unwrap();

        let db_state = DbState::new(conn);
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // Works without pr_url
        let initial_diff = rt
            .block_on(get_task_pr_diff_core(
                task_without_pr.id,
                Some("main".to_string()),
                None,
                &db_state,
            ))
            .unwrap();
        assert!(initial_diff.contains("feature.txt"));
        assert!(initial_diff.contains("+first"));

        // Works for existing task with pr_url without backfill
        let existing_pr_diff = rt
            .block_on(get_task_pr_diff_core(
                task_with_pr.id,
                Some("main".to_string()),
                Some("feat-sf-71".to_string()),
                &db_state,
            ))
            .unwrap();
        assert_eq!(existing_pr_diff, initial_diff);

        // Reflects new commits in real time when re-requested
        std::fs::write(
            std::path::Path::new(&wt_info.path).join("second.txt"),
            "second\n",
        )
        .unwrap();
        run_wt_git(&["add", "second.txt"]);
        run_wt_git(&["commit", "-m", "second change"]);

        let updated_diff = rt
            .block_on(get_task_pr_diff_core(
                task_with_pr.id,
                Some("main".to_string()),
                Some("feat-sf-71".to_string()),
                &db_state,
            ))
            .unwrap();
        assert!(updated_diff.contains("feature.txt"));
        assert!(updated_diff.contains("second.txt"));
        assert!(updated_diff.contains("+second"));

        // Rejects merged PRs when cached PR status is merged
        {
            let conn = db_state.lock("test_merged_pr").unwrap();
            pr_poller::upsert_pr_status_cache(
                &conn,
                &pr_poller::PrStatusRecord {
                    task_id: task_with_pr.id,
                    pr_url: "https://github.com/acme/demo/pull/72".to_string(),
                    pr_state: PR_STATE_MERGED.to_string(),
                    merged: true,
                    draft: false,
                    mergeable: None,
                    mergeable_state: None,
                    head_sha: None,
                    review_status: None,
                    ci_status: None,
                    requested_reviewers: Vec::new(),
                    pr_etag: None,
                    pr_last_modified: None,
                    checks_etag: None,
                    github_updated_at: None,
                    last_checked_at: None,
                    last_error: None,
                    updated_at: String::new(),
                },
            )
            .unwrap();
        }
        let merged_err = rt
            .block_on(get_task_pr_diff_core(
                task_with_pr.id,
                Some("main".to_string()),
                Some("feat-sf-71".to_string()),
                &db_state,
            ))
            .unwrap_err();
        assert!(merged_err.contains("merged"));

        // Rejects archived tasks
        {
            let conn = db_state.lock("test_archive").unwrap();
            tasks::archive_task(&conn, task_with_pr.id).unwrap();
        }
        let archived_err = rt
            .block_on(get_task_pr_diff_core(
                task_with_pr.id,
                Some("main".to_string()),
                Some("feat-sf-71".to_string()),
                &db_state,
            ))
            .unwrap_err();
        assert!(archived_err.contains("archived"));

        // Rejects missing task IDs
        let missing_err = rt
            .block_on(get_task_pr_diff_core(999_999, None, None, &db_state))
            .unwrap_err();
        assert!(missing_err.contains("Task 999999 not found"));
    }

    #[test]
    fn get_task_blackboard_core_returns_none_when_missing_or_malformed_and_maps_steps() {
        let tmp = test_support::tempdir().unwrap();
        let proj_dir = tmp.path().join("bb-proj");
        std::fs::create_dir_all(&proj_dir).unwrap();

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let proj = projects::add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        let task = tasks::create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#222",
                issue_summary: "Add Context tab",
                issue_status: Some("open"),
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "Inspect blackboard",
                issue_url: Some("https://github.com/acme/web/issues/222"),
                worktree_name: "feat/gh-222",
                worktree_path: proj_dir.to_str().unwrap(),
                base_branch: None,
                additional_context: Some("Check drawer"),
            },
        )
        .unwrap();

        // Missing blackboard returns Ok(None)
        assert!(get_task_blackboard_core(&conn, task.id).unwrap().is_none());

        // Malformed JSON returns Ok(None) without crashing
        tasks::upsert_task_blackboard(&conn, task.id, "{malformed json").unwrap();
        assert!(get_task_blackboard_core(&conn, task.id).unwrap().is_none());

        // Valid blackboard + completed step + sub-workflow event + pending step
        tasks::upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1",
            "ai_agent",
            "Implement",
            "completed",
            None,
            "Implemented Context tab",
            None,
            true,
            true,
        )
        .unwrap();
        tasks::upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_2",
            "script",
            "Run Tests",
            "pending",
            None,
            "",
            None,
            false,
            false,
        )
        .unwrap();
        tasks::upsert_task_step_with_config(
            &conn,
            task.id,
            "review_10_step_0",
            "pr_review",
            "PR Review · @alice",
            "completed",
            None,
            "Looks great",
            None,
            true,
            true,
        )
        .unwrap();

        let bb_json = serde_json::json!({
            "workflow": {
                "project": proj.name,
                "repository": "acme/web",
                "branch": "feat/gh-222",
                "pr_url": "https://github.com/acme/web/pull/222"
            },
            "task": {
                "key": "#222",
                "title": "Add Context tab",
                "description": "Inspect blackboard",
                "url": "https://github.com/acme/web/issues/222",
                "additional_context": "Check drawer"
            },
            "steps": {
                "implement_1": {
                    "name": "Implement",
                    "output": "Implemented Context tab"
                },
                "code_review_event_1": {
                    "output": "Looks great"
                }
            }
        })
        .to_string();
        tasks::upsert_task_blackboard(&conn, task.id, &bb_json).unwrap();

        let result = get_task_blackboard_core(&conn, task.id).unwrap().unwrap();
        assert_eq!(result.workflow.branch, "feat/gh-222");
        assert_eq!(result.task.key, "#222");
        assert_eq!(
            result.step_contexts["workflow_step_1"].blackboard_key,
            "implement_1"
        );
        assert_eq!(
            result.step_contexts["workflow_step_1"].fields["output"],
            "Implemented Context tab"
        );
        assert_eq!(
            result.step_contexts["review_10_step_0"].blackboard_key,
            "code_review_event_1"
        );
        assert_eq!(
            result.step_contexts["review_10_step_0"].fields["output"],
            "Looks great"
        );
        assert!(!result.step_contexts.contains_key("workflow_step_2"));
    }

    #[test]
    fn collect_task_export_inputs_assembles_workflow_name_steps_and_optional_blackboard() {
        let tmp = test_support::tempdir().unwrap();
        let repo_dir = tmp.path().join("export-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let proj = projects::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let task = tasks::create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#373",
                issue_summary: "Export workflow execution",
                issue_status: Some("open"),
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "Details",
                issue_url: Some("https://github.com/acme/web/issues/373"),
                worktree_name: "feat-373",
                worktree_path: "/tmp/wt-373",
                base_branch: Some("main"),
                additional_context: None,
            },
        )
        .unwrap();

        let graph_config = serde_json::json!({
            "workflow_name": "Feature Delivery",
            "graph": {
                "nodes": [
                    { "node_key": "start", "node_type": "start" },
                    { "node_key": "end", "node_type": "end" }
                ],
                "edges": [
                    { "source_node_key": "start", "event": "completed", "target_node_key": "end" }
                ],
                "loop_groups": []
            },
            "node_step_keys": {},
            "step_node_keys": {}
        })
        .to_string();

        tasks::upsert_task_step_with_config(
            &conn,
            task.id,
            workflow_runner::STEP_WORKFLOW_GRAPH,
            workflow_runner::STEP_TYPE_WORKFLOW_GRAPH,
            "Workflow Graph",
            "completed",
            None,
            "",
            Some(&graph_config),
            true,
            true,
        )
        .unwrap();
        tasks::upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1",
            "ai_agent",
            "Implement",
            "completed",
            Some("claude"),
            "Bearer secret-token-123",
            None,
            true,
            true,
        )
        .unwrap();

        let (loaded_task, loaded_steps, loaded_bb) =
            collect_task_export_inputs(&conn, task.id).unwrap();
        let workflow_name = workflow_runner::extract_workflow_name(&loaded_steps);
        assert_eq!(workflow_name.as_deref(), Some("Feature Delivery"));
        assert_eq!(
            tasks::build_export_filename(
                loaded_task.id,
                workflow_name.as_deref(),
                &loaded_task.issue_key
            ),
            format!("workflow_execution_feature_delivery_{}.json", task.id)
        );
        assert!(loaded_bb.is_none());

        let json = tasks::build_redacted_task_execution_export_json(
            &loaded_task,
            &loaded_steps,
            loaded_bb.as_deref(),
            workflow_name.as_deref(),
        )
        .unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed["schema_version"], 1);
        assert_eq!(parsed["execution"]["workflow_name"], "Feature Delivery");
        assert!(parsed["blackboard"].is_null());
        assert_eq!(parsed["nodes"][1]["logs"], "Bearer [REDACTED]");
    }
}
