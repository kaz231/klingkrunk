use super::tasks::{
    build_workflow_execution_steps, create_task_core, ensure_tasks_worktrees_clean,
    persist_created_task_tx, remove_task_worktree_if_present,
};
use crate::app;
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::agents;
use klingkrunk_core::domains::git;
use klingkrunk_core::domains::orchestrators::{self, Orchestrator};
use klingkrunk_core::domains::pull_requests as pr_poller;
use klingkrunk_core::domains::tasks::{self, NewTask, Task};
use klingkrunk_core::domains::workflows;
use klingkrunk_core::workflow_runner;
use rusqlite::Connection;
use tauri::{Emitter, Manager, State};

fn emit_orchestrator_updated(app: &tauri::AppHandle, orchestrator: &Orchestrator) {
    let _ = app.emit(orchestrators::ORCHESTRATOR_UPDATED_EVENT, orchestrator);
}

fn resolve_failed_task_reason(conn: &Connection, task_id: i64) -> String {
    if let Ok(steps) = tasks::list_task_steps(conn, task_id)
        && let Some(failed) = steps.into_iter().rev().find(|s| {
            s.status == tasks::STEP_STATUS_FAILED || s.status == tasks::STEP_STATUS_INTERRUPTED
        })
    {
        return format!("Step '{}' failed", failed.title);
    }
    "Workflow execution failed".to_string()
}

pub(crate) fn sync_and_emit_orchestrator_for_task(
    app: &tauri::AppHandle,
    task_id: i64,
    exec_state: orchestrators::TaskExecutionState,
) -> Option<i64> {
    let db_state = app.try_state::<DbState>()?;
    let sync = {
        let conn = db_state.lock("sync_orchestrator_for_task").ok()?;
        orchestrators::sync_orchestrator_for_task(&conn, task_id, exec_state)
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

pub(crate) fn sync_emit_and_spawn_next_orchestrator_subtask(
    app: &tauri::AppHandle,
    task_id: i64,
    exec_state: orchestrators::TaskExecutionState,
) {
    if let Some(orchestrator_id) = sync_and_emit_orchestrator_for_task(app, task_id, exec_state) {
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            spawn_next_orchestrator_subtask(app_handle, orchestrator_id).await;
        });
    }
}

/// Syncs orchestrator state when a task's workflow sequence finishes and spawns the next subtask if ready.
pub(crate) fn on_task_workflow_sequence_finished(
    app: &tauri::AppHandle,
    task_id: i64,
    succeeded: bool,
) {
    let exec_state = if succeeded {
        orchestrators::TaskExecutionState::Completed
    } else {
        let reason = if let Some(db_state) = app.try_state::<DbState>()
            && let Ok(conn) = db_state.lock("on_task_workflow_sequence_finished")
        {
            resolve_failed_task_reason(&conn, task_id)
        } else {
            "Workflow execution failed".to_string()
        };
        orchestrators::TaskExecutionState::Failed(reason)
    };

    sync_emit_and_spawn_next_orchestrator_subtask(app, task_id, exec_state);
}

struct PreparedSubtaskSpawn {
    task: Task,
    exec_steps: Vec<workflow_runner::WorkflowExecutionStep>,
    orchestrator: Orchestrator,
}

enum SpawnSubtaskPrepOutcome {
    NothingPending,
    Spawned(Box<PreparedSubtaskSpawn>),
    Paused(Option<Box<Orchestrator>>),
}

fn pause_subtask_on_spawn_error(
    db_state: &DbState,
    lock_label: &'static str,
    subtask_id: i64,
    err: &str,
) -> Option<Orchestrator> {
    let conn = db_state.lock(lock_label).ok()?;
    orchestrators::mark_subtask_failed_and_pause(&conn, subtask_id, err).ok()
}

async fn prepare_next_orchestrator_subtask_core<F>(
    db_state: &DbState,
    orchestrator_id: i64,
    resolve_worktrees_root: F,
) -> SpawnSubtaskPrepOutcome
where
    F: FnOnce() -> Result<std::path::PathBuf, String>,
{
    let loaded = {
        let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::load") else {
            return SpawnSubtaskPrepOutcome::NothingPending;
        };
        let Ok(Some(subtask)) = orchestrators::find_next_pending_subtask(&conn, orchestrator_id)
        else {
            return SpawnSubtaskPrepOutcome::NothingPending;
        };
        let Ok(Some(orch)) = orchestrators::get_orchestrator(&conn, orchestrator_id) else {
            return SpawnSubtaskPrepOutcome::NothingPending;
        };
        let workflow = orch
            .workflow_id
            .and_then(|wf_id| workflows::get_workflow(&conn, wf_id).ok().flatten());
        (orch, subtask, workflow)
    };

    let (orch, subtask, maybe_workflow) = loaded;
    let Some(workflow) = maybe_workflow else {
        let orchestrator = pause_subtask_on_spawn_error(
            db_state,
            "spawn_next_orchestrator_subtask::missing_wf",
            subtask.id,
            "Configured workflow for orchestrator no longer exists.",
        );
        return SpawnSubtaskPrepOutcome::Paused(orchestrator.map(Box::new));
    };

    let worktrees_root = match resolve_worktrees_root() {
        Ok(dir) => dir,
        Err(err) => {
            let orchestrator = pause_subtask_on_spawn_error(
                db_state,
                "spawn_next_orchestrator_subtask::worktree_dir_err",
                subtask.id,
                &err,
            );
            return SpawnSubtaskPrepOutcome::Paused(orchestrator.map(Box::new));
        }
    };

    let branch_name =
        orchestrators::format_subtask_branch_name(&workflow.branch_template, &subtask);
    let project_id = orch.project_id;
    let project_path = orch.project_path.clone();

    let fetch_path = project_path.clone();
    let fetch_res = tokio::task::spawn_blocking(move || {
        git::fetch_origin_branch(&fetch_path, orchestrators::ORCHESTRATOR_BASE_BRANCH)
    })
    .await
    .map_err(|e| {
        format!(
            "Failed to fetch origin/{}: {e}",
            orchestrators::ORCHESTRATOR_BASE_BRANCH
        )
    })
    .and_then(|res| res);
    if let Err(err) = fetch_res {
        let orchestrator = pause_subtask_on_spawn_error(
            db_state,
            "spawn_next_orchestrator_subtask::fetch_origin_err",
            subtask.id,
            &err,
        );
        return SpawnSubtaskPrepOutcome::Paused(orchestrator.map(Box::new));
    }

    let created_task = create_task_core(
        worktrees_root,
        project_path,
        branch_name,
        Some(orchestrators::ORCHESTRATOR_BASE_BRANCH.to_string()),
        true,
        |wt_info| {
            let mut conn = db_state.lock("spawn_next_orchestrator_subtask::persist_task")?;
            let current = orchestrators::get_orchestrator(&conn, orchestrator_id)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
            if current.is_archived() {
                return Err(format!("Orchestrator {orchestrator_id} is archived"));
            }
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
            let orchestrator = pause_subtask_on_spawn_error(
                db_state,
                "spawn_next_orchestrator_subtask::task_err",
                subtask.id,
                &err,
            );
            return SpawnSubtaskPrepOutcome::Paused(orchestrator.map(Box::new));
        }
    };

    let updated_orch = {
        let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::mark_running") else {
            return SpawnSubtaskPrepOutcome::NothingPending;
        };
        match orchestrators::mark_subtask_running(&conn, subtask.id, task.id) {
            Ok(o) => o,
            Err(_) => return SpawnSubtaskPrepOutcome::NothingPending,
        }
    };

    let exec_steps = build_workflow_execution_steps(workflow);
    SpawnSubtaskPrepOutcome::Spawned(Box::new(PreparedSubtaskSpawn {
        task,
        exec_steps,
        orchestrator: updated_orch,
    }))
}

async fn spawn_next_orchestrator_subtask(app: tauri::AppHandle, orchestrator_id: i64) {
    let Some(db_state) = app.try_state::<DbState>() else {
        return;
    };

    let PreparedSubtaskSpawn {
        task,
        exec_steps,
        orchestrator: updated_orch,
    } = match prepare_next_orchestrator_subtask_core(db_state.inner(), orchestrator_id, || {
        app::paths::app_dir(&app, "worktrees")
    })
    .await
    {
        SpawnSubtaskPrepOutcome::NothingPending => return,
        SpawnSubtaskPrepOutcome::Paused(orchestrator) => {
            if let Some(updated) = orchestrator {
                emit_orchestrator_updated(&app, &updated);
            }
            return;
        }
        SpawnSubtaskPrepOutcome::Spawned(prepared) => *prepared,
    };

    let subtask_id = updated_orch
        .subtasks
        .iter()
        .find(|s| s.task_id == Some(task.id))
        .map(|s| s.id);
    let _ = app.emit("task-created", &task);
    emit_orchestrator_updated(&app, &updated_orch);

    if exec_steps.is_empty() {
        if let Some(sub_id) = subtask_id
            && let Some(updated) = pause_subtask_on_spawn_error(
                db_state.inner(),
                "spawn_next_orchestrator_subtask::empty_steps",
                sub_id,
                "Configured workflow has no executable steps.",
            )
        {
            emit_orchestrator_updated(&app, &updated);
        }
        return;
    }

    if let Err(err) =
        app::adapters::start_workflow_steps(app.clone(), task.id, task.worktree_path, exec_steps)
        && let Some(sub_id) = subtask_id
        && let Some(updated) = pause_subtask_on_spawn_error(
            db_state.inner(),
            "spawn_next_orchestrator_subtask::start_err",
            sub_id,
            &err,
        )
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
    orchestrators::list_orchestrators(&conn, include_archived.unwrap_or(false))
        .map_err(|e| e.to_string())
}

/// Fetches a single orchestrator and its subtasks by ID.
#[tauri::command]
pub fn get_orchestrator(
    orchestrator_id: i64,
    state: State<'_, DbState>,
) -> Result<Option<Orchestrator>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_orchestrator");
    let conn = state.lock("get_orchestrator")?;
    orchestrators::get_orchestrator(&conn, orchestrator_id).map_err(|e| e.to_string())
}

/// Creates an orchestrator, orders its subtasks via the configured AI agent, and starts execution.
#[tauri::command]
pub async fn start_orchestrator(
    input: orchestrators::StartOrchestratorInput,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Orchestrator, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("start_orchestrator");
    let (created, _config) = {
        let conn = state.lock("start_orchestrators::init")?;
        orchestrators::initialize_orchestrator(&conn, &input)?
    };
    emit_orchestrator_updated(&app, &created);

    let orch_for_agent = created.clone();
    let app_handle = app;
    tauri::async_runtime::spawn(async move {
        let orch_id = orch_for_agent.id;
        let agent_id = orch_for_agent.agent_id.clone();
        let job_request_id = orchestrators::ordering_job_request_id(orch_id);
        let job_registry = app_handle
            .try_state::<std::sync::Arc<agents::AiAgentJobRegistry>>()
            .map(|s| std::sync::Arc::clone(s.inner()));
        let cancel_flag = job_registry
            .as_ref()
            .map(|reg| reg.register(&job_request_id))
            .unwrap_or_else(|| std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)));

        let order_res = tauri::async_runtime::spawn_blocking(move || {
            let agent = agents::resolve_ai_agent(&agent_id)?;
            orchestrators::order_subtasks_with_agent(agent.as_ref(), &orch_for_agent, &cancel_flag)
        })
        .await
        .map_err(|e| format!("Subtask ordering task panicked: {e}"))
        .and_then(|res| res);

        if let Some(reg) = job_registry {
            reg.unregister(&job_request_id);
        }

        let Some(db_state) = app_handle.try_state::<DbState>() else {
            return;
        };

        let is_archived = {
            let Ok(conn) = db_state.lock("start_orchestrators::check_archived") else {
                return;
            };
            orchestrators::get_orchestrator(&conn, orch_id)
                .ok()
                .flatten()
                .is_none_or(|o| o.is_archived())
        };
        if is_archived {
            return;
        }

        match order_res {
            Ok(ordered_keys) => {
                let updated = {
                    let Ok(conn) = db_state.lock("start_orchestrators::save_order") else {
                        return;
                    };
                    orchestrators::set_orchestrator_ordered_subtasks(&conn, orch_id, &ordered_keys)
                };
                match updated {
                    Ok(orch) => {
                        emit_orchestrator_updated(&app_handle, &orch);
                        spawn_next_orchestrator_subtask(app_handle, orch.id).await;
                    }
                    Err(err) => {
                        if let Ok(conn) = db_state.lock("start_orchestrators::save_order_err")
                            && let Ok(failed) = orchestrators::mark_orchestrator_ordering_failed(
                                &conn, orch_id, &err,
                            )
                        {
                            emit_orchestrator_updated(&app_handle, &failed);
                        }
                    }
                }
            }
            Err(err) => {
                if let Ok(conn) = db_state.lock("start_orchestrators::agent_err")
                    && let Ok(failed) =
                        orchestrators::mark_orchestrator_ordering_failed(&conn, orch_id, &err)
                {
                    emit_orchestrator_updated(&app_handle, &failed);
                }
            }
        }
    });

    Ok(created)
}

/// Cleans up linked worktrees, cancels any ordering job, and archives the orchestrator.
#[tauri::command]
pub async fn archive_orchestrator(
    orchestrator_id: i64,
    force_worktree: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Orchestrator, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("archive_orchestrator");
    let force = force_worktree.unwrap_or(false);

    let linked_tasks: Vec<Task> = {
        let conn = state.lock("archive_orchestrators::load")?;
        let orch = orchestrators::get_orchestrator(&conn, orchestrator_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
        orch.subtasks
            .iter()
            .filter_map(|sub| sub.task_id)
            .filter_map(|tid| tasks::get_task(&conn, tid).ok().flatten())
            .collect()
    };

    if !force {
        ensure_tasks_worktrees_clean(&app, &linked_tasks).await?;
    }

    for task in &linked_tasks {
        remove_task_worktree_if_present(&app, task, force).await?;
    }

    if let Some(job_registry) = app.try_state::<std::sync::Arc<agents::AiAgentJobRegistry>>() {
        job_registry.cancel(&orchestrators::ordering_job_request_id(orchestrator_id));
    }

    let archived = {
        let conn = state.lock("archive_orchestrators::archive")?;
        orchestrators::archive_orchestrator(&conn, orchestrator_id)?
    };

    if let Some(poller) = app.try_state::<pr_poller::PrPollerState>() {
        for sub in &archived.subtasks {
            if let Some(tid) = sub.task_id {
                poller.purge_pr_details(tid);
            }
        }
    }

    emit_orchestrator_updated(&app, &archived);
    Ok(archived)
}

/// Retries a failed orchestrator subtask, either re-running its task workflow or spawning it anew.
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
        let orch = orchestrators::get_orchestrator(&conn, orchestrator_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
        if orch.is_archived() {
            return Err("Cannot retry subtask on an archived orchestrator.".to_string());
        }
        let subtask = orch
            .subtasks
            .iter()
            .find(|s| s.id == subtask_id)
            .ok_or_else(|| format!("Subtask {subtask_id} not found"))?
            .clone();
        if subtask.status != orchestrators::SUBTASK_STATUS_FAILED {
            return Err("Only failed subtasks can be retried.".to_string());
        }
        if let Some(tid) = subtask.task_id {
            let task = tasks::get_task(&conn, tid)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| format!("Task {tid} not found"))?;
            let sync = orchestrators::sync_orchestrator_for_task(
                &conn,
                tid,
                orchestrators::TaskExecutionState::Running,
            )?
            .ok_or_else(|| "Subtask link not found".to_string())?;
            (sync.orchestrator, Some((tid, task.worktree_path)))
        } else {
            let refreshed =
                orchestrators::reset_failed_subtask_for_retry(&conn, orchestrator_id, subtask_id)?;
            (refreshed, None)
        }
    };

    emit_orchestrator_updated(&app, &updated);
    if let Some((tid, worktree_path)) = task_to_retry {
        app::adapters::retry_workflow_steps(app, tid, worktree_path, None)?;
    } else {
        let app_handle = app;
        tauri::async_runtime::spawn(async move {
            spawn_next_orchestrator_subtask(app_handle, orchestrator_id).await;
        });
    }
    Ok(updated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use klingkrunk_core::db;
    use klingkrunk_core::domains::workflows;
    use klingkrunk_core::test_support::{self, init_real_git_repo};

    fn run_git_checked_in(dir: &std::path::Path, args: &[&str]) -> String {
        let out = git::git_command(Some(dir)).args(args).output().unwrap();
        assert!(
            out.status.success(),
            "git {:?} failed in {}: {}",
            args,
            dir.display(),
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8_lossy(&out.stdout).trim().to_string()
    }

    fn seed_orchestrator_workflow(conn: &rusqlite::Connection, project_id: i64) -> i64 {
        workflows::create_workflow(
            conn,
            project_id,
            "Orch Flow",
            true,
            "{key}",
            Some("local-only-other-branch"),
            &[workflows::WorkflowStepInput {
                step_type: "script".to_string(),
                label: Some("Run".to_string()),
                command: "echo ok".to_string(),
                config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: None,
                update_pr_description_config: None,
                js_script_config: None,
                js_install_config: None,
                makefile_config: None,
                slack_notification: None,
                issue_update: None,
                retry_limit: None,
                failure_sub_workflow: Vec::new(),
            }],
        )
        .unwrap()
        .id
    }

    #[test]
    fn prepare_next_orchestrator_subtask_fetches_origin_main_and_branches_from_origin_main() {
        let tmp = test_support::tempdir().unwrap();
        let bare = tmp.path().join("origin.git");
        let seed = tmp.path().join("seed");
        let project_repo = tmp.path().join("project-repo");
        let worktrees_root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&bare).unwrap();
        std::fs::create_dir_all(&seed).unwrap();
        std::fs::create_dir_all(&worktrees_root).unwrap();

        run_git_checked_in(&bare, &["init", "--bare", "-b", "main"]);
        init_real_git_repo(&seed);
        let remote_url = format!("file://{}", bare.display());
        run_git_checked_in(&seed, &["remote", "add", "origin", &remote_url]);
        run_git_checked_in(&seed, &["push", "-u", "origin", "main"]);

        let clone_out = git::git_command(None)
            .args([
                "clone",
                "-b",
                "main",
                &remote_url,
                project_repo.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(clone_out.status.success());

        let initial_sha = run_git_checked_in(&project_repo, &["rev-parse", "HEAD"]);

        let db_file = tmp.path().join("orch.db");
        let conn = rusqlite::Connection::open(&db_file).unwrap();
        db::init_schema(&conn).unwrap();
        let proj =
            klingkrunk_core::domains::projects::add_project(&conn, project_repo.to_str().unwrap())
                .unwrap();
        let wf_id = seed_orchestrator_workflow(&conn, proj.id);

        let orch = orchestrators::create_orchestrator(
            &conn,
            &orchestrators::NewOrchestrator {
                project_id: proj.id,
                workflow_id: wf_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                parent_issue_key: "#200",
                parent_issue_summary: "Parent",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &[
                orchestrators::NewOrchestratorSubtask {
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: "#201",
                    issue_summary: "First",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
                orchestrators::NewOrchestratorSubtask {
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: "#202",
                    issue_summary: "Second",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                },
            ],
        )
        .unwrap();
        let ordered = orchestrators::set_orchestrator_ordered_subtasks(
            &conn,
            orch.id,
            &["#201".to_string(), "#202".to_string()],
        )
        .unwrap();

        let t1 = tasks::create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#201",
                issue_summary: "First",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "201",
                worktree_path: "",
                additional_context: None,
            },
        )
        .unwrap();
        orchestrators::mark_subtask_running(&conn, ordered.subtasks[0].id, t1.id).unwrap();
        let comp = orchestrators::sync_orchestrator_for_task(
            &conn,
            t1.id,
            orchestrators::TaskExecutionState::Completed,
        )
        .unwrap()
        .unwrap();
        assert!(!comp.should_spawn_next);

        // Simulate subtask 1 PR merged into origin/main while project_repo's local main stays behind.
        std::fs::write(seed.join("from_subtask_1.txt"), "prior change\n").unwrap();
        run_git_checked_in(&seed, &["add", "from_subtask_1.txt"]);
        run_git_checked_in(&seed, &["commit", "-m", "merge subtask 1"]);
        run_git_checked_in(&seed, &["push", "origin", "main"]);
        let latest_origin_main_sha = run_git_checked_in(&seed, &["rev-parse", "HEAD"]);
        assert_ne!(latest_origin_main_sha, initial_sha);

        // Archiving t1 triggers should_spawn_next = true.
        tasks::archive_task(&conn, t1.id).unwrap();
        let arch = orchestrators::sync_orchestrator_for_task(
            &conn,
            t1.id,
            orchestrators::TaskExecutionState::Archived,
        )
        .unwrap()
        .unwrap();
        assert!(arch.should_spawn_next);

        let db_state = DbState(std::sync::Mutex::new(conn));
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let outcome = rt.block_on(prepare_next_orchestrator_subtask_core(
            &db_state,
            orch.id,
            || Ok(worktrees_root.clone()),
        ));

        let (task, updated_orch) = match outcome {
            SpawnSubtaskPrepOutcome::Spawned(prepared) => (prepared.task, prepared.orchestrator),
            SpawnSubtaskPrepOutcome::NothingPending => {
                panic!("expected Spawned, got NothingPending")
            }
            SpawnSubtaskPrepOutcome::Paused(orchestrator) => {
                panic!("expected Spawned, got Paused: {orchestrator:?}")
            }
        };

        assert_eq!(
            updated_orch.status,
            orchestrators::ORCHESTRATOR_STATUS_RUNNING
        );
        assert_eq!(
            updated_orch.subtasks[1].status,
            orchestrators::SUBTASK_STATUS_RUNNING
        );
        assert_eq!(updated_orch.subtasks[1].task_id, Some(task.id));

        // Worktree was created from fetched origin/main, not stale local main.
        let wt_path = std::path::Path::new(&task.worktree_path);
        assert!(wt_path.join("from_subtask_1.txt").is_file());
        assert_eq!(
            run_git_checked_in(wt_path, &["rev-parse", "HEAD"]),
            latest_origin_main_sha
        );
        assert_eq!(
            run_git_checked_in(&project_repo, &["rev-parse", "refs/heads/main"]),
            initial_sha
        );
        let upstream = git::git_command(Some(wt_path))
            .args(["rev-parse", "--abbrev-ref", "@{u}"])
            .output()
            .unwrap();
        assert!(
            !upstream.status.success(),
            "new subtask branch should use --no-track"
        );
    }

    #[test]
    fn prepare_next_orchestrator_subtask_pauses_and_fails_when_origin_main_fetch_or_ref_fails() {
        let tmp = test_support::tempdir().unwrap();
        let worktrees_root = tmp.path().join("worktrees");
        std::fs::create_dir_all(&worktrees_root).unwrap();

        // Case 1: local repo without origin remote -> fetch fails.
        let no_origin_repo = tmp.path().join("no-origin-repo");
        std::fs::create_dir_all(&no_origin_repo).unwrap();
        init_real_git_repo(&no_origin_repo);

        // Case 2: repo with origin remote that only has `master` (no `main`).
        let master_bare = tmp.path().join("master-only.git");
        let master_seed = tmp.path().join("master-seed");
        let master_clone = tmp.path().join("master-clone");
        std::fs::create_dir_all(&master_bare).unwrap();
        std::fs::create_dir_all(&master_seed).unwrap();
        run_git_checked_in(&master_bare, &["init", "--bare", "-b", "master"]);
        run_git_checked_in(&master_seed, &["init", "-b", "master"]);
        run_git_checked_in(&master_seed, &["config", "user.email", "test@example.com"]);
        run_git_checked_in(&master_seed, &["config", "user.name", "Test User"]);
        std::fs::write(master_seed.join("README.md"), "# master\n").unwrap();
        run_git_checked_in(&master_seed, &["add", "README.md"]);
        run_git_checked_in(&master_seed, &["commit", "-m", "init master"]);
        let master_url = format!("file://{}", master_bare.display());
        run_git_checked_in(&master_seed, &["remote", "add", "origin", &master_url]);
        run_git_checked_in(&master_seed, &["push", "-u", "origin", "master"]);
        let clone_out = git::git_command(None)
            .args([
                "clone",
                "-b",
                "master",
                &master_url,
                master_clone.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(clone_out.status.success());

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        for (idx, repo_path) in [&no_origin_repo, &master_clone].into_iter().enumerate() {
            let conn = rusqlite::Connection::open_in_memory().unwrap();
            db::init_schema(&conn).unwrap();
            let proj =
                klingkrunk_core::domains::projects::add_project(&conn, repo_path.to_str().unwrap())
                    .unwrap();
            let wf_id = seed_orchestrator_workflow(&conn, proj.id);
            let orch = orchestrators::create_orchestrator(
                &conn,
                &orchestrators::NewOrchestrator {
                    project_id: proj.id,
                    workflow_id: wf_id,
                    agent_id: "claude",
                    agent_model: "sonnet",
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    parent_issue_key: &format!("#30{idx}"),
                    parent_issue_summary: "Fail origin/main",
                    parent_issue_status: None,
                    parent_issue_priority: None,
                    parent_issue_type: None,
                    parent_issue_assignee: None,
                    parent_issue_description: "",
                    parent_issue_url: None,
                },
                &[orchestrators::NewOrchestratorSubtask {
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: &format!("#31{idx}"),
                    issue_summary: "Subtask",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                }],
            )
            .unwrap();
            orchestrators::set_orchestrator_ordered_subtasks(
                &conn,
                orch.id,
                &[format!("#31{idx}")],
            )
            .unwrap();

            let db_state = DbState(std::sync::Mutex::new(conn));
            let outcome = rt.block_on(prepare_next_orchestrator_subtask_core(
                &db_state,
                orch.id,
                || Ok(worktrees_root.clone()),
            ));

            let paused_orch = match outcome {
                SpawnSubtaskPrepOutcome::Paused(Some(orch)) => orch,
                _ => panic!("case {idx}: expected Paused(Some(orchestrator))"),
            };

            assert_eq!(
                paused_orch.status,
                orchestrators::ORCHESTRATOR_STATUS_PAUSED
            );
            assert_eq!(
                paused_orch.subtasks[0].status,
                orchestrators::SUBTASK_STATUS_FAILED
            );
            assert!(
                paused_orch.error.as_deref().is_some_and(|e| !e.is_empty()),
                "case {idx}: expected non-empty orchestrator error"
            );
            assert_eq!(paused_orch.subtasks[0].task_id, None);
            let conn = db_state.lock("verify_empty_tasks").unwrap();
            assert!(tasks::list_tasks(&conn).unwrap().is_empty());
        }
    }
}
