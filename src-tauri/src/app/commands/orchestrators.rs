use super::tasks::{
    build_workflow_execution_steps, create_task_core, ensure_tasks_worktrees_clean,
    persist_created_task_tx, remove_task_worktree_if_present,
};
use crate::app;
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::agents;
use klingkrunk_core::domains::connectors::{atlassian as atlassian_mcp, github as github_mcp};
use klingkrunk_core::domains::git;
use klingkrunk_core::domains::issues;
use klingkrunk_core::domains::orchestrators::{self, Orchestrator};
use klingkrunk_core::domains::pull_requests as pr_poller;
use klingkrunk_core::domains::tasks::{self, NewTask, Task};
use klingkrunk_core::domains::workflows;
use klingkrunk_core::http::HttpClientState;
use klingkrunk_core::workflow_runner;
use rusqlite::Connection;
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex as StdMutex, OnceLock};
use tauri::{Emitter, Manager, State};

static IN_FLIGHT_SUBTASK_SPAWNS: OnceLock<StdMutex<HashMap<i64, HashSet<i64>>>> = OnceLock::new();
static REPO_GIT_LOCKS: OnceLock<StdMutex<HashMap<String, Arc<tokio::sync::Mutex<()>>>>> =
    OnceLock::new();

fn in_flight_spawns() -> &'static StdMutex<HashMap<i64, HashSet<i64>>> {
    IN_FLIGHT_SUBTASK_SPAWNS.get_or_init(|| StdMutex::new(HashMap::new()))
}

fn repo_git_lock(project_path: &str) -> Arc<tokio::sync::Mutex<()>> {
    let locks = REPO_GIT_LOCKS.get_or_init(|| StdMutex::new(HashMap::new()));
    let mut guard = locks.lock().unwrap_or_else(|e| e.into_inner());
    Arc::clone(
        guard
            .entry(project_path.to_string())
            .or_insert_with(|| Arc::new(tokio::sync::Mutex::new(()))),
    )
}

struct InFlightSubtaskGuard {
    orchestrator_id: i64,
    subtask_id: i64,
}

impl Drop for InFlightSubtaskGuard {
    fn drop(&mut self) {
        let mut map = in_flight_spawns().lock().unwrap_or_else(|e| e.into_inner());
        if let Some(set) = map.get_mut(&self.orchestrator_id) {
            set.remove(&self.subtask_id);
            if set.is_empty() {
                map.remove(&self.orchestrator_id);
            }
        }
    }
}

fn claim_ready_subtasks_for_spawn(
    db_state: &DbState,
    orchestrator_id: i64,
) -> Vec<InFlightSubtaskGuard> {
    let (ready, running_count) = {
        let Ok(conn) = db_state.lock("claim_ready_subtasks_for_spawn") else {
            return Vec::new();
        };
        let Ok(Some(orch)) = orchestrators::get_orchestrator(&conn, orchestrator_id) else {
            return Vec::new();
        };
        let running = orch
            .subtasks
            .iter()
            .filter(|s| s.status == orchestrators::SUBTASK_STATUS_RUNNING)
            .count();
        let ready =
            orchestrators::find_ready_pending_subtasks(&conn, orchestrator_id).unwrap_or_default();
        (ready, running)
    };
    if ready.is_empty() {
        return Vec::new();
    }

    let mut map = in_flight_spawns().lock().unwrap_or_else(|e| e.into_inner());
    let entry = map.entry(orchestrator_id).or_default();
    let in_flight_count = entry.len();
    let slots = orchestrators::MAX_PARALLEL_ORCHESTRATOR_SUBTASKS
        .saturating_sub(running_count + in_flight_count);
    if slots == 0 {
        return Vec::new();
    }

    let mut guards = Vec::new();
    for sub in ready {
        if guards.len() >= slots {
            break;
        }
        if entry.insert(sub.id) {
            guards.push(InFlightSubtaskGuard {
                orchestrator_id,
                subtask_id: sub.id,
            });
        }
    }
    guards
}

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
            spawn_ready_orchestrator_subtasks(app_handle, orchestrator_id).await;
        });
    }
}

/// Syncs orchestrator state when a task creates or updates its pull request and spawns
/// any dependent subtasks that become ready.
pub(crate) fn on_task_pr_updated(app: &tauri::AppHandle, task_id: i64, pr_url: &str) {
    let Some(db_state) = app.try_state::<DbState>() else {
        return;
    };
    let sync = {
        let Ok(conn) = db_state.lock("on_task_pr_updated") else {
            return;
        };
        orchestrators::sync_orchestrator_pr_created(&conn, task_id, pr_url)
            .ok()
            .flatten()
    };
    if let Some(res) = sync {
        emit_orchestrator_updated(app, &res.orchestrator);
        if res.should_spawn_next {
            let app_handle = app.clone();
            let orchestrator_id = res.orchestrator.id;
            tauri::async_runtime::spawn(async move {
                spawn_ready_orchestrator_subtasks(app_handle, orchestrator_id).await;
            });
        }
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

async fn prepare_subtask_core<F, I, Fut>(
    db_state: &DbState,
    orchestrator_id: i64,
    target_subtask_id: Option<i64>,
    resolve_worktrees_root: F,
    fetch_issue_details: I,
) -> SpawnSubtaskPrepOutcome
where
    F: FnOnce() -> Result<std::path::PathBuf, String>,
    I: FnOnce(&Orchestrator, &orchestrators::OrchestratorSubtask) -> Fut,
    Fut: std::future::Future<Output = Result<issues::FetchedIssueDetails, String>>,
{
    let loaded = {
        let Ok(conn) = db_state.lock("spawn_next_orchestrator_subtask::load") else {
            return SpawnSubtaskPrepOutcome::NothingPending;
        };
        let Ok(Some(orch)) = orchestrators::get_orchestrator(&conn, orchestrator_id) else {
            return SpawnSubtaskPrepOutcome::NothingPending;
        };
        if orch.is_archived() || orch.status != orchestrators::ORCHESTRATOR_STATUS_RUNNING {
            return SpawnSubtaskPrepOutcome::NothingPending;
        }
        let maybe_subtask = match target_subtask_id {
            Some(sub_id) => orch
                .subtasks
                .iter()
                .find(|s| s.id == sub_id && s.status == orchestrators::SUBTASK_STATUS_PENDING)
                .cloned(),
            None => orchestrators::find_next_pending_subtask(&conn, orchestrator_id)
                .ok()
                .flatten(),
        };
        let Some(subtask) = maybe_subtask else {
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

    let has_parent_dependency = subtask
        .depends_on
        .as_ref()
        .is_some_and(|deps| !deps.is_empty());
    let resolved_source_branch = subtask
        .source_branch
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let source_branch = match (has_parent_dependency, resolved_source_branch) {
        (true, None) => {
            let orchestrator = pause_subtask_on_spawn_error(
                db_state,
                "spawn_next_orchestrator_subtask::missing_parent_branch",
                subtask.id,
                "Dependent subtask cannot start because its parent branch is unknown.",
            );
            return SpawnSubtaskPrepOutcome::Paused(orchestrator.map(Box::new));
        }
        (_, Some(branch)) => branch,
        (false, None) => orchestrators::ORCHESTRATOR_BASE_BRANCH.to_string(),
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

    let fetched_details = match fetch_issue_details(&orch, &subtask).await {
        Ok(details) => details,
        Err(err) => {
            let orchestrator = pause_subtask_on_spawn_error(
                db_state,
                "spawn_next_orchestrator_subtask::fetch_issue_err",
                subtask.id,
                &err,
            );
            return SpawnSubtaskPrepOutcome::Paused(orchestrator.map(Box::new));
        }
    };

    let resolved_summary = klingkrunk_core::text::trim_non_empty(Some(&fetched_details.summary))
        .unwrap_or_else(|| subtask.issue_summary.clone());
    let mut subtask_for_branch = subtask.clone();
    subtask_for_branch.issue_summary = resolved_summary.clone();
    let branch_name =
        orchestrators::format_subtask_branch_name(&workflow.branch_template, &subtask_for_branch);
    let resolved_issue_repo = subtask
        .issue_repo
        .clone()
        .or_else(|| orch.issue_repo.clone());
    let project_id = orch.project_id;
    let project_path = orch.project_path.clone();

    let git_lock = repo_git_lock(&project_path);
    let _git_guard = git_lock.lock().await;

    let fetch_path = project_path.clone();
    let fetch_branch = source_branch.clone();
    let fetch_res =
        tokio::task::spawn_blocking(move || git::fetch_origin_branch(&fetch_path, &fetch_branch))
            .await
            .map_err(|e| format!("Failed to fetch origin/{source_branch}: {e}"))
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

    let origin_base_branch = format!(
        "origin/{}",
        source_branch
            .strip_prefix("origin/")
            .unwrap_or(&source_branch)
    );
    let created_task = create_task_core(
        worktrees_root,
        project_path,
        branch_name.clone(),
        Some(origin_base_branch),
        |wt_info| {
            let mut conn = db_state.lock("spawn_next_orchestrator_subtask::persist_task")?;
            let current = orchestrators::get_orchestrator(&conn, orchestrator_id)
                .map_err(|e| e.to_string())?
                .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
            if current.is_archived() {
                return Err(format!("Orchestrator {orchestrator_id} is archived"));
            }
            orchestrators::update_subtask_issue_details(
                &conn,
                subtask.id,
                &orchestrators::SubtaskIssueDetails {
                    summary: &resolved_summary,
                    status: fetched_details.status.as_deref(),
                    priority: fetched_details.priority.as_deref(),
                    issue_type: fetched_details.issue_type.as_deref(),
                    assignee: fetched_details.assignee.as_deref(),
                    description: &fetched_details.description,
                    url: fetched_details.url.as_deref(),
                },
            )?;
            persist_created_task_tx(
                &mut conn,
                &NewTask {
                    project_id,
                    issue_provider: &subtask.issue_provider,
                    issue_repo: resolved_issue_repo.as_deref(),
                    issue_key: &subtask.issue_key,
                    issue_summary: &resolved_summary,
                    issue_status: fetched_details.status.as_deref(),
                    issue_priority: fetched_details.priority.as_deref(),
                    issue_type: fetched_details.issue_type.as_deref(),
                    issue_assignee: fetched_details.assignee.as_deref(),
                    issue_description: &fetched_details.description,
                    issue_url: fetched_details.url.as_deref(),
                    worktree_name: &wt_info.name,
                    worktree_path: &wt_info.path,
                    additional_context: None,
                },
                wt_info,
            )
        },
    )
    .await;

    drop(_git_guard);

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
        match orchestrators::mark_subtask_running_with_branch(
            &conn,
            subtask.id,
            task.id,
            Some(&branch_name),
        ) {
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

#[allow(dead_code)]
async fn prepare_next_orchestrator_subtask_core<F, I, Fut>(
    db_state: &DbState,
    orchestrator_id: i64,
    resolve_worktrees_root: F,
    fetch_issue_details: I,
) -> SpawnSubtaskPrepOutcome
where
    F: FnOnce() -> Result<std::path::PathBuf, String>,
    I: FnOnce(&Orchestrator, &orchestrators::OrchestratorSubtask) -> Fut,
    Fut: std::future::Future<Output = Result<issues::FetchedIssueDetails, String>>,
{
    prepare_subtask_core(
        db_state,
        orchestrator_id,
        None,
        resolve_worktrees_root,
        fetch_issue_details,
    )
    .await
}

struct IssueFetchContext<'a> {
    http: &'a reqwest::Client,
    github_endpoints: &'a github_mcp::GithubEndpoints,
    atlassian_endpoints: &'a atlassian_mcp::AtlassianEndpoints,
    github_sink: Option<&'a dyn github_mcp::GithubEventSink>,
}

async fn prepare_subtask_with_endpoints<F>(
    db_state: &DbState,
    orchestrator_id: i64,
    target_subtask_id: Option<i64>,
    issue_ctx: IssueFetchContext<'_>,
    resolve_worktrees_root: F,
) -> SpawnSubtaskPrepOutcome
where
    F: FnOnce() -> Result<std::path::PathBuf, String>,
{
    prepare_subtask_core(
        db_state,
        orchestrator_id,
        target_subtask_id,
        resolve_worktrees_root,
        |orch, subtask| {
            let provider = subtask.issue_provider.clone();
            let project_id = orch.project_id;
            let project_path = orch.project_path.clone();
            let issue_repo = subtask
                .issue_repo
                .clone()
                .or_else(|| orch.issue_repo.clone());
            let issue_key = subtask.issue_key.clone();
            async move {
                issues::fetch_issue_details_with_endpoints(
                    issue_ctx.http,
                    &db_state.0,
                    issues::FetchIssueDetailsParams {
                        provider: &provider,
                        project_id,
                        project_path: &project_path,
                        issue_repo: issue_repo.as_deref(),
                        issue_key: &issue_key,
                    },
                    issue_ctx.github_endpoints,
                    issue_ctx.atlassian_endpoints,
                    issue_ctx.github_sink,
                )
                .await
            }
        },
    )
    .await
}

#[allow(dead_code)]
async fn prepare_next_orchestrator_subtask_with_endpoints<F>(
    db_state: &DbState,
    http: &reqwest::Client,
    orchestrator_id: i64,
    github_endpoints: &github_mcp::GithubEndpoints,
    atlassian_endpoints: &atlassian_mcp::AtlassianEndpoints,
    github_sink: Option<&dyn github_mcp::GithubEventSink>,
    resolve_worktrees_root: F,
) -> SpawnSubtaskPrepOutcome
where
    F: FnOnce() -> Result<std::path::PathBuf, String>,
{
    prepare_subtask_with_endpoints(
        db_state,
        orchestrator_id,
        None,
        IssueFetchContext {
            http,
            github_endpoints,
            atlassian_endpoints,
            github_sink,
        },
        resolve_worktrees_root,
    )
    .await
}

async fn spawn_claimed_subtask(app: tauri::AppHandle, guard: InFlightSubtaskGuard) -> bool {
    let orchestrator_id = guard.orchestrator_id;
    let subtask_id = guard.subtask_id;
    let Some(db_state) = app.try_state::<DbState>() else {
        return false;
    };
    let Some(http_state) = app.try_state::<HttpClientState>() else {
        return false;
    };
    let github_endpoints = github_mcp::GithubEndpoints::default();
    let atlassian_endpoints = atlassian_mcp::AtlassianEndpoints::default();
    let github_sink = app::adapters::TauriGithubEventSink::new(app.clone());

    let outcome = prepare_subtask_with_endpoints(
        db_state.inner(),
        orchestrator_id,
        Some(subtask_id),
        IssueFetchContext {
            http: &http_state.api,
            github_endpoints: &github_endpoints,
            atlassian_endpoints: &atlassian_endpoints,
            github_sink: Some(&github_sink),
        },
        || app::paths::app_dir(&app, "worktrees"),
    )
    .await;
    drop(guard);

    let PreparedSubtaskSpawn {
        task,
        exec_steps,
        orchestrator: updated_orch,
    } = match outcome {
        SpawnSubtaskPrepOutcome::NothingPending => return false,
        SpawnSubtaskPrepOutcome::Paused(orchestrator) => {
            if let Some(updated) = orchestrator {
                let keep_scheduling = updated.uses_dependency_graph()
                    && updated.status == orchestrators::ORCHESTRATOR_STATUS_RUNNING;
                emit_orchestrator_updated(&app, &updated);
                return keep_scheduling;
            }
            return false;
        }
        SpawnSubtaskPrepOutcome::Spawned(prepared) => *prepared,
    };

    let _ = app.emit("task-created", &task);
    emit_orchestrator_updated(&app, &updated_orch);

    if exec_steps.is_empty() {
        if let Some(updated) = pause_subtask_on_spawn_error(
            db_state.inner(),
            "spawn_next_orchestrator_subtask::empty_steps",
            subtask_id,
            "Configured workflow has no executable steps.",
        ) {
            let keep_scheduling = updated.uses_dependency_graph()
                && updated.status == orchestrators::ORCHESTRATOR_STATUS_RUNNING;
            emit_orchestrator_updated(&app, &updated);
            return keep_scheduling;
        }
        return false;
    }

    if let Err(err) =
        app::adapters::start_workflow_steps(app.clone(), task.id, task.worktree_path, exec_steps)
        && let Some(updated) = pause_subtask_on_spawn_error(
            db_state.inner(),
            "spawn_next_orchestrator_subtask::start_err",
            subtask_id,
            &err,
        )
    {
        let keep_scheduling = updated.uses_dependency_graph()
            && updated.status == orchestrators::ORCHESTRATOR_STATUS_RUNNING;
        emit_orchestrator_updated(&app, &updated);
        return keep_scheduling;
    }
    false
}

async fn spawn_ready_orchestrator_subtasks(app: tauri::AppHandle, orchestrator_id: i64) {
    loop {
        let Some(db_state) = app.try_state::<DbState>() else {
            return;
        };
        let guards = claim_ready_subtasks_for_spawn(db_state.inner(), orchestrator_id);
        if guards.is_empty() {
            return;
        }

        let mut join_set = tokio::task::JoinSet::new();
        for guard in guards {
            let app_clone = app.clone();
            join_set.spawn(async move { spawn_claimed_subtask(app_clone, guard).await });
        }

        let mut should_rescan = false;
        while let Some(res) = join_set.join_next().await {
            if matches!(res, Ok(true)) {
                should_rescan = true;
            }
        }
        if !should_rescan {
            return;
        }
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
            orchestrators::plan_subtask_dependencies_with_agent(
                agent.as_ref(),
                &orch_for_agent,
                &cancel_flag,
            )
        })
        .await
        .map_err(|e| format!("Subtask planning task panicked: {e}"))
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
            Ok(planned_graph) => {
                let updated = {
                    let Ok(conn) = db_state.lock("start_orchestrators::save_order") else {
                        return;
                    };
                    orchestrators::set_orchestrator_subtask_graph(&conn, orch_id, &planned_graph)
                };
                match updated {
                    Ok(orch) => {
                        emit_orchestrator_updated(&app_handle, &orch);
                        spawn_ready_orchestrator_subtasks(app_handle, orch.id).await;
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
    let (updated, task_to_retry, should_spawn_ready) = {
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
            (
                sync.orchestrator,
                Some((tid, task.worktree_path)),
                sync.should_spawn_next,
            )
        } else {
            let refreshed =
                orchestrators::reset_failed_subtask_for_retry(&conn, orchestrator_id, subtask_id)?;
            (refreshed, None, true)
        }
    };

    emit_orchestrator_updated(&app, &updated);
    if let Some((tid, worktree_path)) = task_to_retry {
        app::adapters::retry_workflow_steps(app.clone(), tid, worktree_path, None)?;
        if should_spawn_ready {
            let app_handle = app;
            tauri::async_runtime::spawn(async move {
                spawn_ready_orchestrator_subtasks(app_handle, orchestrator_id).await;
            });
        }
    } else if should_spawn_ready {
        let app_handle = app;
        tauri::async_runtime::spawn(async move {
            spawn_ready_orchestrator_subtasks(app_handle, orchestrator_id).await;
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
            |_, sub| {
                let summary = sub.issue_summary.clone();
                async move {
                    Ok(issues::FetchedIssueDetails {
                        summary,
                        status: Some("Open".to_string()),
                        priority: None,
                        issue_type: None,
                        assignee: None,
                        description: "Fetched body".to_string(),
                        url: None,
                    })
                }
            },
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
                |_, sub| {
                    let summary = sub.issue_summary.clone();
                    async move {
                        Ok(issues::FetchedIssueDetails {
                            summary,
                            status: None,
                            priority: None,
                            issue_type: None,
                            assignee: None,
                            description: "Fetched body".to_string(),
                            url: None,
                        })
                    }
                },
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

    fn setup_origin_backed_repo(tmp: &std::path::Path) -> (std::path::PathBuf, std::path::PathBuf) {
        let bare = tmp.join("origin.git");
        let seed = tmp.join("seed");
        let project_repo = tmp.join("project-repo");
        let worktrees_root = tmp.join("worktrees");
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
        (project_repo, worktrees_root)
    }

    fn seed_github_connector(conn: &rusqlite::Connection, project_id: i64) {
        use klingkrunk_core::domains::connectors::{ConnectorRecord, upsert_connector};
        use klingkrunk_core::domains::projects::set_project_github_connector;

        let rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: "github".to_string(),
            endpoint: github_mcp::MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(conn, &rec).unwrap();
        set_project_github_connector(conn, project_id, Some(&rec.id)).unwrap();
    }

    fn seed_atlassian_connector(conn: &rusqlite::Connection) {
        use klingkrunk_core::domains::connectors::{ConnectorRecord, upsert_connector};

        let rec = ConnectorRecord {
            id: "atlassian-mcp-v2".to_string(),
            provider: "atlassian".to_string(),
            endpoint: "https://mcp.atlassian.com/v2/mcp".to_string(),
            status: "connected".to_string(),
            account_name: Some("Alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("acct-123".to_string()),
            scope: Some("read:jira-work".to_string()),
            tenant_id: Some("cloud-1".to_string()),
            tenant_name: Some("Acme".to_string()),
            tenant_url: Some("https://acme.atlassian.net".to_string()),
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("atl_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(conn, &rec).unwrap();
    }

    fn build_test_workflow_runner(
        conn: std::sync::Arc<std::sync::Mutex<rusqlite::Connection>>,
    ) -> workflow_runner::WorkflowRunner {
        use klingkrunk_core::workflow_runner::*;
        use std::sync::Arc;

        struct NoopSink;
        impl WorkflowEventSink for NoopSink {
            fn emit_step_updated(&self, _: TaskStepUpdatedEvent) {}
            fn emit_step_log(&self, _: TaskStepLogEvent) {}
            fn emit_telemetry_updated(
                &self,
                _: klingkrunk_core::domains::telemetry::StepTelemetry,
            ) {
            }
            fn emit_task_pr_updated(&self, _: TaskPrUpdatedEvent) {}
            fn emit_agent_terminal(&self, _: TaskAgentTerminalEvent) {}
            fn on_workflow_sequence_finished(&self, _: i64, _: bool) {}
        }
        struct NoopTerm;
        impl TerminalSpawner for NoopTerm {
            fn spawn_pty(
                &self,
                _: String,
                _: Option<String>,
                _: &str,
                _: &[String],
                _: &[(&str, String)],
                _: u16,
                _: u16,
                _: Option<std::sync::mpsc::Sender<bool>>,
            ) -> Result<(), String> {
                Ok(())
            }
        }
        struct NoopLlm;
        impl LlmCompleter for NoopLlm {
            fn generate_commit_summary(
                &self,
                _: Option<&str>,
                _: &str,
                _: &str,
            ) -> Result<String, String> {
                Err("unused".to_string())
            }
            fn generate_raw_completion(
                &self,
                _: Option<&str>,
                _: &str,
                _: &str,
                _: &str,
            ) -> Result<String, String> {
                Err("unused".to_string())
            }
        }
        struct NoopPr;
        impl PrRefreshTrigger for NoopPr {
            fn trigger_refresh(&self) {}
        }
        struct NoopMcp;
        impl WorkflowMcpBridge for NoopMcp {
            fn call_github_tool(
                &self,
                _: i64,
                _: &str,
                _: serde_json::Value,
            ) -> Result<serde_json::Value, String> {
                Err("unused".to_string())
            }
            fn find_or_create_pull_request(
                &self,
                _: i64,
                _: &str,
                _: &str,
                _: &str,
                _: &str,
                _: &str,
                _: &str,
                _: bool,
            ) -> Result<CreatePrOutcome, String> {
                Err("unused".to_string())
            }
            fn get_pull_request_metadata(
                &self,
                _: i64,
                _: &str,
                _: &str,
                _: u64,
            ) -> Result<klingkrunk_core::domains::pull_requests::GithubPullRequestMetadata, String>
            {
                Err("unused".to_string())
            }
            fn update_pull_request_body(
                &self,
                _: i64,
                _: &str,
                _: &str,
                _: u64,
                _: &str,
            ) -> Result<String, String> {
                Err("unused".to_string())
            }
            fn send_slack_message(
                &self,
                _: i64,
                _: &str,
                _: &str,
            ) -> Result<(String, String), String> {
                Err("unused".to_string())
            }
            fn update_issue(
                &self,
                _: i64,
                _: &str,
                _: &str,
                _: Option<&str>,
                _: &str,
                _: bool,
            ) -> Result<issues::IssueUpdateOutcome, String> {
                Err("unused".to_string())
            }
        }
        struct NoopHooks;
        impl ClaudeHooksPreparer for NoopHooks {
            fn prepare_claude_hooks(&self, _: i64, _: &str) -> (u16, Option<std::path::PathBuf>) {
                (0, None)
            }
            fn collect_worktree_transcripts(
                &self,
                _: i64,
                _: &str,
                _: &str,
                _: std::time::SystemTime,
            ) -> Vec<klingkrunk_core::domains::telemetry::CollectedWorktreeTranscript> {
                Vec::new()
            }
        }

        let repo: Arc<dyn WorkflowRepo> = Arc::new(SqliteWorkflowRepo::new(conn));
        let flusher = Arc::new(StepLogFlusher::new(Arc::clone(&repo)));
        WorkflowRunner {
            repo,
            events: Arc::new(NoopSink),
            log_flusher: Some(flusher),
            terminal: Arc::new(NoopTerm),
            llm: Arc::new(NoopLlm),
            pr_refresh: Arc::new(NoopPr),
            mcp: Arc::new(NoopMcp),
            hooks: Arc::new(NoopHooks),
            review_queue: Arc::new(ReviewExecutionQueue::new()),
            process_registry: Arc::new(klingkrunk_core::process_registry::ProcessRegistry::new()),
            sleep_inhibitor: None,
        }
    }

    fn start_mock_mcp_http<H>(
        status_code: u16,
        handler: H,
    ) -> (
        String,
        klingkrunk_core::domains::connectors::mcp::HttpFallbackTransport,
    )
    where
        H: Fn(serde_json::Value) -> serde_json::Value + Send + Sync + 'static,
    {
        use klingkrunk_core::domains::connectors::mcp::{HttpFallbackTransport, HttpResponseData};
        use std::io::{Read, Write};
        use std::sync::Arc;

        let handler = Arc::new(handler);
        let base_url = match std::net::TcpListener::bind("127.0.0.1:0") {
            Ok(listener) => {
                let port = listener.local_addr().unwrap().port();
                let handler_tcp = Arc::clone(&handler);
                std::thread::spawn(move || {
                    for mut stream in listener.incoming().flatten() {
                        let mut buf = vec![0u8; 32768];
                        let n = match stream.read(&mut buf) {
                            Ok(n) if n > 0 => n,
                            _ => continue,
                        };
                        let raw = String::from_utf8_lossy(&buf[..n]);
                        let body_str = raw.split("\r\n\r\n").nth(1).unwrap_or("{}");
                        let rpc: serde_json::Value =
                            serde_json::from_str(body_str).unwrap_or(serde_json::json!({}));
                        let resp_bytes = if status_code == 200 {
                            handler_tcp(rpc).to_string().into_bytes()
                        } else {
                            b"upstream issue read error".to_vec()
                        };
                        let head = format!(
                            "HTTP/1.1 {status_code} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                            if status_code == 200 {
                                "OK"
                            } else {
                                "Bad Gateway"
                            },
                            resp_bytes.len()
                        );
                        let _ = stream.write_all(head.as_bytes());
                        let _ = stream.write_all(&resp_bytes);
                        let _ = stream.flush();
                    }
                });
                format!("http://127.0.0.1:{port}")
            }
            Err(_) => "http://127.0.0.1:1".to_string(),
        };

        let status = reqwest::StatusCode::from_u16(status_code).unwrap();
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let handler_fb = Arc::clone(&handler);
            Box::pin(async move {
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: serde_json::Value =
                    serde_json::from_slice(body_bytes).unwrap_or(serde_json::json!({}));
                let body = if status_code == 200 {
                    handler_fb(rpc).to_string().into_bytes()
                } else {
                    b"upstream issue read error".to_vec()
                };
                Ok(HttpResponseData {
                    status,
                    headers: Default::default(),
                    body,
                })
            })
        }));

        (base_url, transport)
    }

    #[test]
    fn prepare_next_orchestrator_subtask_populates_github_issue_details_and_blackboard_before_step_one()
     {
        use serde_json::json;

        let tmp = test_support::tempdir().unwrap();
        let (project_repo, worktrees_root) = setup_origin_backed_repo(tmp.path());
        let db_file = tmp.path().join("gh-orch.db");
        let conn = rusqlite::Connection::open(&db_file).unwrap();
        db::init_schema(&conn).unwrap();
        let proj =
            klingkrunk_core::domains::projects::add_project(&conn, project_repo.to_str().unwrap())
                .unwrap();
        seed_github_connector(&conn, proj.id);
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
            &[orchestrators::NewOrchestratorSubtask {
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#201",
                issue_summary: "Initial summary",
                issue_status: Some("open"),
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
            }],
        )
        .unwrap();
        orchestrators::set_orchestrator_ordered_subtasks(&conn, orch.id, &["#201".to_string()])
            .unwrap();

        let (base_url, transport) = start_mock_mcp_http(200, |rpc| {
            let id = rpc.get("id").cloned().unwrap_or(json!(1));
            let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
            match method {
                "initialize" => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                }),
                "tools/call" => {
                    let tool = rpc["params"]["name"].as_str().unwrap_or("");
                    let payload = if tool == "issue_read" {
                        let issue_method =
                            rpc["params"]["arguments"]["method"].as_str().unwrap_or("");
                        if issue_method == "get_comments" {
                            json!([])
                        } else {
                            json!({
                                "number": 201,
                                "title": "Fetched GitHub Subtask Title",
                                "state": "OPEN",
                                "status": "Todo",
                                "type": { "name": "Task" },
                                "body": "Full GitHub subtask description from API",
                                "assignee": { "login": "octocat" },
                                "labels": [{ "name": "enhancement" }],
                                "html_url": "https://github.com/acme/web/issues/201"
                            })
                        }
                    } else {
                        json!({})
                    };
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{ "type": "text", "text": payload.to_string() }]
                        }
                    })
                }
                _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            }
        });

        let mut gh_endpoints =
            github_mcp::GithubEndpoints::default().with_http_fallback(Some(transport));
        gh_endpoints.mcp_endpoint = format!("{base_url}/mcp");
        gh_endpoints.api_base_url = base_url;
        let atl_endpoints = atlassian_mcp::AtlassianEndpoints::default();
        let http = reqwest::Client::new();
        let db_state = DbState(std::sync::Mutex::new(conn));
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let outcome = rt.block_on(prepare_next_orchestrator_subtask_with_endpoints(
            &db_state,
            &http,
            orch.id,
            &gh_endpoints,
            &atl_endpoints,
            None,
            || Ok(worktrees_root.clone()),
        ));

        let prepared = match outcome {
            SpawnSubtaskPrepOutcome::Spawned(p) => p,
            SpawnSubtaskPrepOutcome::NothingPending => {
                panic!("expected Spawned, got NothingPending")
            }
            SpawnSubtaskPrepOutcome::Paused(orch) => {
                panic!("expected Spawned, got Paused: {orch:?}")
            }
        };

        assert_eq!(prepared.task.issue_summary, "Fetched GitHub Subtask Title");
        assert_eq!(
            prepared.task.issue_description,
            "Full GitHub subtask description from API"
        );
        assert_eq!(prepared.task.issue_status.as_deref(), Some("Todo"));
        assert_eq!(prepared.task.issue_type.as_deref(), Some("Task"));
        assert_eq!(prepared.task.issue_assignee.as_deref(), Some("octocat"));
        assert_eq!(
            prepared.task.issue_url.as_deref(),
            Some("https://github.com/acme/web/issues/201")
        );
        assert_eq!(
            prepared.orchestrator.subtasks[0].issue_description,
            "Full GitHub subtask description from API"
        );

        let conn_for_runner = std::sync::Arc::new(std::sync::Mutex::new(
            rusqlite::Connection::open(&db_file).unwrap(),
        ));
        let runner = build_test_workflow_runner(std::sync::Arc::clone(&conn_for_runner));
        let step_one = workflow_runner::WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "script".to_string(),
            title: "Check blackboard".to_string(),
            command: "touch step_one_done.txt".to_string(),
            agent_config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: 0,
            failure_sub_workflow: Vec::new(),
        };
        runner
            .start_workflow_steps(
                prepared.task.id,
                prepared.task.worktree_path.clone(),
                vec![step_one],
            )
            .unwrap();
        let persisted_bb_json = {
            let conn_guard = conn_for_runner.lock().unwrap();
            tasks::get_task_blackboard(&conn_guard, prepared.task.id)
                .unwrap()
                .expect("blackboard should be initialized and persisted before step one runs")
        };
        let persisted_bb = workflow_runner::Blackboard::from_json(&persisted_bb_json).unwrap();
        assert_eq!(persisted_bb.task.key, "#201");
        assert_eq!(persisted_bb.task.title, "Fetched GitHub Subtask Title");
        assert_eq!(
            persisted_bb.task.description,
            "Full GitHub subtask description from API"
        );
        assert_eq!(
            persisted_bb.task.url,
            "https://github.com/acme/web/issues/201"
        );

        let bb = runner
            .load_or_init_blackboard(prepared.task.id, &prepared.task.worktree_path)
            .unwrap();
        assert_eq!(bb.task.key, "#201");
        assert_eq!(bb.task.title, "Fetched GitHub Subtask Title");
        assert_eq!(
            bb.task.description,
            "Full GitHub subtask description from API"
        );
        assert_eq!(bb.task.url, "https://github.com/acme/web/issues/201");

        let done_file =
            std::path::Path::new(&prepared.task.worktree_path).join("step_one_done.txt");
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(5);
        while !done_file.is_file() && std::time::Instant::now() < deadline {
            std::thread::sleep(std::time::Duration::from_millis(25));
        }
        assert!(
            done_file.is_file(),
            "expected step one script to complete cleanly"
        );
    }

    #[test]
    fn prepare_next_orchestrator_subtask_populates_jira_issue_details_and_blackboard_before_step_one()
     {
        use serde_json::json;

        let tmp = test_support::tempdir().unwrap();
        let (project_repo, worktrees_root) = setup_origin_backed_repo(tmp.path());
        let db_file = tmp.path().join("jira-orch.db");
        let conn = rusqlite::Connection::open(&db_file).unwrap();
        db::init_schema(&conn).unwrap();
        let proj =
            klingkrunk_core::domains::projects::add_project(&conn, project_repo.to_str().unwrap())
                .unwrap();
        seed_atlassian_connector(&conn);
        let wf_id = seed_orchestrator_workflow(&conn, proj.id);

        let orch = orchestrators::create_orchestrator(
            &conn,
            &orchestrators::NewOrchestrator {
                project_id: proj.id,
                workflow_id: wf_id,
                agent_id: "claude",
                agent_model: "sonnet",
                issue_provider: "jira",
                issue_repo: None,
                parent_issue_key: "SF-500",
                parent_issue_summary: "Parent Story",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &[orchestrators::NewOrchestratorSubtask {
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-501",
                issue_summary: "Summary only",
                issue_status: Some("To Do"),
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
            }],
        )
        .unwrap();
        orchestrators::set_orchestrator_ordered_subtasks(&conn, orch.id, &["SF-501".to_string()])
            .unwrap();

        let (base_url, transport) = start_mock_mcp_http(200, |rpc| {
            let id = rpc.get("id").cloned().unwrap_or(json!(1));
            let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
            match method {
                "initialize" => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                }),
                "tools/list" => json!({
                    "jsonrpc": "2.0",
                    "id": id,
                    "result": { "tools": [{ "name": "getJiraIssue" }] }
                }),
                "tools/call" => {
                    let jira_payload = json!({
                        "key": "SF-501",
                        "fields": {
                            "summary": "Fetched Jira Subtask Title",
                            "status": { "name": "In Progress" },
                            "priority": { "name": "High" },
                            "issuetype": { "name": "Sub-task" },
                            "assignee": { "displayName": "Alice" },
                            "description": "Full Jira subtask description from MCP"
                        }
                    });
                    json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [{ "type": "text", "text": jira_payload.to_string() }]
                        }
                    })
                }
                _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
            }
        });

        let gh_endpoints = github_mcp::GithubEndpoints::default();
        let mut atl_endpoints =
            atlassian_mcp::AtlassianEndpoints::default().with_http_fallback(Some(transport));
        atl_endpoints.mcp_endpoint = format!("{base_url}/mcp");
        atl_endpoints.mcp_endpoint_all_tools = format!("{base_url}/mcp?tools=all");
        let http = reqwest::Client::new();
        let db_state = DbState(std::sync::Mutex::new(conn));
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let outcome = rt.block_on(prepare_next_orchestrator_subtask_with_endpoints(
            &db_state,
            &http,
            orch.id,
            &gh_endpoints,
            &atl_endpoints,
            None,
            || Ok(worktrees_root.clone()),
        ));

        let prepared = match outcome {
            SpawnSubtaskPrepOutcome::Spawned(p) => p,
            SpawnSubtaskPrepOutcome::NothingPending => {
                panic!("expected Spawned, got NothingPending")
            }
            SpawnSubtaskPrepOutcome::Paused(orch) => {
                panic!("expected Spawned, got Paused: {orch:?}")
            }
        };

        assert_eq!(prepared.task.issue_summary, "Fetched Jira Subtask Title");
        assert_eq!(
            prepared.task.issue_description,
            "Full Jira subtask description from MCP"
        );
        assert_eq!(prepared.task.issue_status.as_deref(), Some("In Progress"));
        assert_eq!(prepared.task.issue_priority.as_deref(), Some("High"));
        assert_eq!(prepared.task.issue_type.as_deref(), Some("Sub-task"));
        assert_eq!(prepared.task.issue_assignee.as_deref(), Some("Alice"));
        assert_eq!(
            prepared.task.issue_url.as_deref(),
            Some("https://acme.atlassian.net/browse/SF-501")
        );

        let conn_for_runner = std::sync::Arc::new(std::sync::Mutex::new(
            rusqlite::Connection::open(&db_file).unwrap(),
        ));
        let runner = build_test_workflow_runner(conn_for_runner);
        let bb = runner
            .load_or_init_blackboard(prepared.task.id, &prepared.task.worktree_path)
            .unwrap();
        assert_eq!(bb.task.key, "SF-501");
        assert_eq!(bb.task.title, "Fetched Jira Subtask Title");
        assert_eq!(
            bb.task.description,
            "Full Jira subtask description from MCP"
        );
        assert_eq!(bb.task.url, "https://acme.atlassian.net/browse/SF-501");
    }

    #[test]
    fn prepare_next_orchestrator_subtask_pauses_on_issue_fetch_failure() {
        let tmp = test_support::tempdir().unwrap();
        let (project_repo, worktrees_root) = setup_origin_backed_repo(tmp.path());
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let proj =
            klingkrunk_core::domains::projects::add_project(&conn, project_repo.to_str().unwrap())
                .unwrap();
        seed_github_connector(&conn, proj.id);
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
                parent_issue_key: "#600",
                parent_issue_summary: "Parent",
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
                issue_key: "#601",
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
        orchestrators::set_orchestrator_ordered_subtasks(&conn, orch.id, &["#601".to_string()])
            .unwrap();

        let (base_url, failing_transport) = start_mock_mcp_http(502, |_| serde_json::json!({}));

        let mut gh_endpoints =
            github_mcp::GithubEndpoints::default().with_http_fallback(Some(failing_transport));
        gh_endpoints.mcp_endpoint = format!("{base_url}/mcp");
        gh_endpoints.api_base_url = base_url;
        let atl_endpoints = atlassian_mcp::AtlassianEndpoints::default();
        let http = reqwest::Client::new();
        let db_state = DbState(std::sync::Mutex::new(conn));
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let outcome = rt.block_on(prepare_next_orchestrator_subtask_with_endpoints(
            &db_state,
            &http,
            orch.id,
            &gh_endpoints,
            &atl_endpoints,
            None,
            || Ok(worktrees_root.clone()),
        ));

        let paused_orch = match outcome {
            SpawnSubtaskPrepOutcome::Paused(Some(orch)) => orch,
            _ => panic!("expected Paused(Some(orchestrator))"),
        };

        assert_eq!(
            paused_orch.status,
            orchestrators::ORCHESTRATOR_STATUS_PAUSED
        );
        assert_eq!(
            paused_orch.subtasks[0].status,
            orchestrators::SUBTASK_STATUS_FAILED
        );
        assert_eq!(paused_orch.subtasks[0].task_id, None);
        assert!(
            paused_orch
                .error
                .as_deref()
                .is_some_and(|e| !e.trim().is_empty()),
            "expected non-empty error on paused orchestrator"
        );
        assert!(
            paused_orch.subtasks[0]
                .error
                .as_deref()
                .is_some_and(|e| !e.trim().is_empty()),
            "expected non-empty error on failed subtask"
        );

        let conn = db_state.lock("verify_no_tasks_created").unwrap();
        assert!(tasks::list_tasks(&conn).unwrap().is_empty());
    }

    #[test]
    fn prepare_subtask_core_stacks_worktree_from_origin_parent_branch_and_enforces_5_claim_limit() {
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
        let main_sha = run_git_checked_in(&seed, &["rev-parse", "HEAD"]);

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

        // Simulate subtask A pushing branch `gh-201-parent` to origin (without updating main).
        run_git_checked_in(&seed, &["checkout", "-b", "gh-201-parent"]);
        std::fs::write(seed.join("parent_only.txt"), "from parent A\n").unwrap();
        run_git_checked_in(&seed, &["add", "parent_only.txt"]);
        run_git_checked_in(&seed, &["commit", "-m", "parent A commit"]);
        run_git_checked_in(&seed, &["push", "-u", "origin", "gh-201-parent"]);
        let parent_branch_sha = run_git_checked_in(&seed, &["rev-parse", "HEAD"]);
        assert_ne!(parent_branch_sha, main_sha);

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let proj =
            klingkrunk_core::domains::projects::add_project(&conn, project_repo.to_str().unwrap())
                .unwrap();
        let wf_id = workflows::create_workflow(
            &conn,
            proj.id,
            "Orch Stacked",
            true,
            "gh-{key}",
            None,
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
        .id;

        let subtasks: Vec<orchestrators::NewOrchestratorSubtask<'_>> = [
            ("#201", "Parent"),
            ("#202", "Stacked Child"),
            ("#203", "Indep 3"),
            ("#204", "Indep 4"),
            ("#205", "Indep 5"),
            ("#206", "Indep 6"),
            ("#207", "Indep 7"),
            ("#208", "Indep 8"),
        ]
        .into_iter()
        .map(|(k, s)| orchestrators::NewOrchestratorSubtask {
            issue_provider: "github",
            issue_repo: Some("acme/web"),
            issue_key: k,
            issue_summary: s,
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: "",
            issue_url: None,
        })
        .collect();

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
                parent_issue_summary: "Stacked epic",
                parent_issue_status: None,
                parent_issue_priority: None,
                parent_issue_type: None,
                parent_issue_assignee: None,
                parent_issue_description: "",
                parent_issue_url: None,
            },
            &subtasks,
        )
        .unwrap();

        let graph = vec![
            orchestrators::OrderedSubtaskDependency {
                issue_key: "#201".into(),
                depends_on: vec![],
            },
            orchestrators::OrderedSubtaskDependency {
                issue_key: "#203".into(),
                depends_on: vec![],
            },
            orchestrators::OrderedSubtaskDependency {
                issue_key: "#204".into(),
                depends_on: vec![],
            },
            orchestrators::OrderedSubtaskDependency {
                issue_key: "#205".into(),
                depends_on: vec![],
            },
            orchestrators::OrderedSubtaskDependency {
                issue_key: "#206".into(),
                depends_on: vec![],
            },
            orchestrators::OrderedSubtaskDependency {
                issue_key: "#207".into(),
                depends_on: vec![],
            },
            orchestrators::OrderedSubtaskDependency {
                issue_key: "#208".into(),
                depends_on: vec![],
            },
            orchestrators::OrderedSubtaskDependency {
                issue_key: "#202".into(),
                depends_on: vec!["#201".into()],
            },
        ];
        let graphed =
            orchestrators::set_orchestrator_subtask_graph(&conn, orch.id, &graph).unwrap();

        let db_state = DbState(std::sync::Mutex::new(conn));
        // Claiming ready subtasks enforces max 5 limit and blocks duplicate claims.
        let guards_batch_1 = claim_ready_subtasks_for_spawn(&db_state, orch.id);
        assert_eq!(guards_batch_1.len(), 5);
        assert!(claim_ready_subtasks_for_spawn(&db_state, orch.id).is_empty());
        drop(guards_batch_1);

        // Mark #201 running and simulate PR creation -> #202 gets source_branch `gh-201-parent`.
        let sub_201_id = graphed.subtasks[0].id;
        let sub_202_id = graphed.subtasks[7].id;
        {
            let conn = db_state.lock("seed_201_pr").unwrap();
            let t201 = tasks::create_task(
                &conn,
                &NewTask {
                    project_id: proj.id,
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: "#201",
                    issue_summary: "Parent",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: "gh-201-parent",
                    worktree_path: "",
                    additional_context: None,
                },
            )
            .unwrap();
            orchestrators::mark_subtask_running_with_branch(
                &conn,
                sub_201_id,
                t201.id,
                Some("gh-201-parent"),
            )
            .unwrap();
            orchestrators::sync_orchestrator_pr_created(
                &conn,
                t201.id,
                "https://github.com/acme/web/pull/201",
            )
            .unwrap();
        }

        // Prepare stacked child #202 -> fetches origin/gh-201-parent and branches from it.
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let outcome = rt.block_on(prepare_subtask_core(
            &db_state,
            orch.id,
            Some(sub_202_id),
            || Ok(worktrees_root.clone()),
            |_, sub| {
                let summary = sub.issue_summary.clone();
                async move {
                    Ok(issues::FetchedIssueDetails {
                        summary,
                        status: Some("Open".to_string()),
                        priority: None,
                        issue_type: None,
                        assignee: None,
                        description: "Child body".to_string(),
                        url: None,
                    })
                }
            },
        ));

        let prepared = match outcome {
            SpawnSubtaskPrepOutcome::Spawned(p) => p,
            other => panic!(
                "expected Spawned for stacked child, got {:?}",
                match other {
                    SpawnSubtaskPrepOutcome::NothingPending => "NothingPending",
                    SpawnSubtaskPrepOutcome::Paused(_) => "Paused",
                    SpawnSubtaskPrepOutcome::Spawned(_) => "Spawned",
                }
            ),
        };

        let child_wt = std::path::Path::new(&prepared.task.worktree_path);
        assert!(child_wt.join("parent_only.txt").is_file());
        assert_eq!(
            run_git_checked_in(child_wt, &["rev-parse", "HEAD"]),
            parent_branch_sha
        );
    }
}
