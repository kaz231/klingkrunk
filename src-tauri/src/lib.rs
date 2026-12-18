pub mod ai_agent;
pub mod approval;
pub mod atlassian_mcp;
pub mod backoff;
pub mod cli;
pub mod coding_agents;
pub mod db;
pub mod diagnostics;
pub mod exit_envelope;
pub mod git;
pub mod github_mcp;
pub mod issue_draft;
pub mod issue_update;
mod llm;
pub mod mcp_client;
pub mod notifications;
pub mod oauth_callback;
pub mod orchestrator;
pub mod os;
mod paths;
pub mod pr_poller;
pub mod process_registry;
pub mod slack_mcp;
mod tauri_adapters;
mod techs;
pub mod telemetry;
pub mod terminal;
pub mod text;
mod tray;
pub mod vscode;
mod window_state;
pub mod workflow_runner;
pub mod workflow_spec;
pub mod worktree;

use atlassian_mcp::{
    connect_atlassian_mcp, create_atlassian_issue, create_atlassian_issue_with_subtasks,
    disconnect_atlassian_mcp, get_atlassian_connector_status, get_atlassian_issue,
    list_atlassian_issue_types, list_atlassian_projects, search_atlassian_issues,
    select_atlassian_tenant,
};
use db::{
    ArchivedProjectTask, IssueSpec, IssueSpecInput, NewTask, Orchestrator, Persona, PersonaInput,
    Project, StepTelemetry, Task, TaskStep, Workflow,
};
use git::GitInfo;
use rusqlite::Connection;
use std::sync::Mutex;
use tauri::{Emitter, Manager, State};
use workflow_spec::WorkflowStepInput;
use worktree::WorktreeInfo;

pub struct DbState(pub Mutex<Connection>);

impl DbState {
    pub fn new(conn: Connection) -> Self {
        Self(Mutex::new(conn))
    }

    pub fn lock(&self, site: &'static str) -> Result<diagnostics::TimedDbGuard<'_>, String> {
        diagnostics::lock_db_mutex(&self.0, site)
    }

    pub fn lock_with_sink(
        &self,
        site: &'static str,
        sink: std::sync::Arc<dyn diagnostics::DiagnosticSink>,
    ) -> Result<diagnostics::TimedDbGuard<'_>, String> {
        diagnostics::lock_db_mutex_with(
            &self.0,
            site,
            diagnostics::DB_LOCK_WARN_THRESHOLD,
            diagnostics::DIAGNOSTICS_ENABLED,
            Some(sink),
        )
    }
}

#[derive(Clone)]
pub struct HttpClientState {
    pub api: reqwest::Client,
    pub download: reqwest::Client,
}

impl HttpClientState {
    pub fn new() -> Result<Self, String> {
        let api = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(30))
            .build()
            .map_err(|e| format!("Failed to build API HTTP client: {e}"))?;
        let download = reqwest::Client::builder()
            .connect_timeout(std::time::Duration::from_secs(30))
            .read_timeout(std::time::Duration::from_secs(60))
            .user_agent("KlingKrunk/0.1.0")
            .build()
            .map_err(|e| format!("Failed to build download HTTP client: {e}"))?;
        Ok(Self { api, download })
    }
}

#[tauri::command]
fn list_projects(state: State<'_, DbState>) -> Result<Vec<Project>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_projects");
    let conn = state.lock("list_projects")?;
    db::list_projects(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
async fn add_project(path: String, state: State<'_, DbState>) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("add_project");
    let path_for_check = path.clone();
    tauri::async_runtime::spawn_blocking(move || db::validate_project_folder(&path_for_check))
        .await
        .map_err(|e| e.to_string())??;
    let conn = state.lock("add_project")?;
    db::insert_or_update_project(&conn, &path)
}

#[tauri::command]
fn remove_project(id: i64, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("remove_project");
    let conn = state.lock("remove_project")?;
    db::remove_project(&conn, id)
}

#[tauri::command]
fn rename_project(
    project_id: i64,
    name: String,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("rename_project");
    let conn = state.lock("rename_project")?;
    db::rename_project(&conn, project_id, &name)
}

#[tauri::command]
fn set_project_issue_source(
    project_id: i64,
    issue_source: String,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_issue_source");
    let conn = state.lock("set_project_issue_source")?;
    db::set_project_issue_source(&conn, project_id, &issue_source)
}

#[tauri::command]
fn set_project_jira_jql(
    project_id: i64,
    jira_jql: Option<String>,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_jira_jql");
    let conn = state.lock("set_project_jira_jql")?;
    db::set_project_jira_jql(&conn, project_id, jira_jql.as_deref())
}

#[tauri::command]
fn set_project_orchestrator_settings(
    project_id: i64,
    agent_id: String,
    model: String,
    workflow_id: Option<i64>,
    state: State<'_, DbState>,
) -> Result<Project, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_project_orchestrator_settings");
    let conn = state.lock("set_project_orchestrator_settings")?;
    db::set_project_orchestrator_settings(&conn, project_id, &agent_id, &model, workflow_id)
}

#[tauri::command]
fn list_tasks(state: State<'_, DbState>) -> Result<Vec<Task>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_tasks");
    let conn = state.lock("list_tasks")?;
    db::list_tasks(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_project_archived_tasks(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<ArchivedProjectTask>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_archived_tasks");
    let conn = state.lock("list_project_archived_tasks")?;
    db::list_project_archived_tasks(&conn, project_id).map_err(|e| e.to_string())
}

fn persist_created_task_tx(
    conn: &mut Connection,
    new_task: &NewTask<'_>,
    wt_info: &WorktreeInfo,
) -> Result<Task, String> {
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    let created = db::create_task(&tx, new_task)?;
    let branch_label = wt_info.git.branch.as_deref().unwrap_or(&wt_info.name);
    let wt_log = format!(
        "Created git worktree '{}' (branch '{}') at {}\n",
        wt_info.name, branch_label, wt_info.path
    );
    db::upsert_task_step(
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

async fn create_task_core<P>(
    worktrees_root: std::path::PathBuf,
    project_path: String,
    worktree_name: String,
    base_branch: Option<String>,
    use_origin: bool,
    persist: P,
) -> Result<Task, String>
where
    P: FnOnce(&WorktreeInfo) -> Result<Task, String>,
{
    let wt_root_create = worktrees_root.clone();
    let proj_path_create = project_path.clone();
    let wt_info = tokio::task::spawn_blocking(move || {
        worktree::create_worktree_with_branch(
            &wt_root_create,
            &proj_path_create,
            &worktree_name,
            base_branch.as_deref(),
            use_origin,
        )
    })
    .await
    .map_err(|e| e.to_string())??;

    match persist(&wt_info) {
        Ok(task) => Ok(task),
        Err(db_err) => {
            let wt_name = wt_info.name.clone();
            let rollback_res = tokio::task::spawn_blocking(move || {
                worktree::remove_worktree_in_dir(&worktrees_root, &project_path, &wt_name, true)
            })
            .await;
            match rollback_res {
                Ok(Ok(())) => {}
                Ok(Err(rb_err)) => {
                    eprintln!(
                        "[create_task] failed to roll back worktree '{}' after DB error: {rb_err}",
                        wt_info.name
                    );
                }
                Err(join_err) => {
                    eprintln!(
                        "[create_task] rollback task panicked for worktree '{}': {join_err}",
                        wt_info.name
                    );
                }
            }
            Err(db_err)
        }
    }
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn create_task(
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
    use_origin: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Task, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_task");
    let (project_path, workflow) = {
        let conn = state.lock("create_task::load_project_and_workflow")?;
        let project = db::get_project(&conn, project_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Project {project_id} not found"))?;
        let wf = match workflow_id {
            Some(wf_id) => {
                let found = db::get_workflow(&conn, wf_id)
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

    let worktrees_root = paths::app_dir(&app, "worktrees")?;
    let base_branch = workflow.as_ref().and_then(|wf| wf.base_branch.clone());
    let use_origin = use_origin.unwrap_or(false);

    let task = create_task_core(
        worktrees_root,
        project_path,
        worktree_name,
        base_branch,
        use_origin,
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
                    additional_context: additional_context.as_deref(),
                },
                wt_info,
            )
        },
    )
    .await?;

    if let Some(wf) = workflow {
        let exec_steps = build_workflow_execution_steps(wf);
        if !exec_steps.is_empty() {
            let _ = tauri_adapters::start_workflow_steps(
                app,
                task.id,
                task.worktree_path.clone(),
                exec_steps,
            );
        }
    }

    Ok(task)
}

#[tauri::command]
fn list_task_steps(
    task_id: i64,
    state: State<'_, DbState>,
    log_state: State<'_, tauri_adapters::StepLogState>,
) -> Result<Vec<TaskStep>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_task_steps");
    log_state.flush_task_and_run(&state, task_id, |conn| {
        let mut steps = db::list_task_steps(conn, task_id).map_err(|e| e.to_string())?;
        if steps.is_empty()
            && let Some(task) = db::get_task(conn, task_id).map_err(|e| e.to_string())?
        {
            let wt_log = format!(
                "Created git worktree '{}' at {}\n",
                task.worktree_name, task.worktree_path
            );
            let step = db::upsert_task_step(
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

#[tauri::command]
fn rerun_task_setup(
    task_id: i64,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<TaskStep, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("rerun_task_setup");
    let worktree_path = {
        let conn = state.lock("rerun_task_setup")?;
        let task = db::get_task(&conn, task_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {task_id} not found"))?;
        task.worktree_path
    };
    tauri_adapters::start_project_setup(app, task_id, worktree_path)
}

#[tauri::command]
async fn refresh_task_issue(
    id: i64,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Task, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("refresh_task_issue");
    let task = {
        let conn = state.lock("refresh_task_issue::load_task")?;
        db::get_task(&conn, id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {id} not found"))?
    };

    if task.issue_provider == "github" {
        let repo_full = task
            .issue_repo
            .clone()
            .or_else(|| {
                github_mcp::detect_github_owner_repo(&task.project_path)
                    .map(|(o, r)| format!("{o}/{r}"))
            })
            .ok_or_else(|| "GitHub repository not found for this task".to_string())?;
        let (owner, repo) = repo_full
            .split_once('/')
            .ok_or_else(|| format!("Invalid GitHub repository '{repo_full}'"))?;
        let issue_number = task
            .issue_key
            .trim()
            .strip_prefix('#')
            .unwrap_or(task.issue_key.trim())
            .parse::<i64>()
            .map_err(|_| format!("Invalid GitHub issue number '{}'", task.issue_key))?;

        let detail = github_mcp::get_github_issue(
            owner.to_string(),
            repo.to_string(),
            issue_number,
            None,
            Some(task.project_id),
            app,
            state.clone(),
            http_state.clone(),
        )
        .await?;

        let conn = state.lock("refresh_task_issue::update_github")?;
        db::update_task_issue(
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
    } else {
        let detail = get_atlassian_issue(task.issue_key, state.clone(), http_state.clone()).await?;

        let conn = state.lock("refresh_task_issue::update_atlassian")?;
        db::update_task_issue(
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
}

async fn remove_task_worktree_if_present(
    app: &tauri::AppHandle,
    task: &Task,
    force: bool,
) -> Result<(), String> {
    if task.worktree_name.trim().is_empty() {
        return Ok(());
    }
    let worktrees_root = paths::app_dir(app, "worktrees")?;
    let project_path = task.project_path.clone();
    let worktree_name = task.worktree_name.clone();
    // Only error if the worktree exists and git fails to remove it (e.g. uncommitted changes);
    // if it was already deleted manually, allow proceeding cleanly.
    let wt_result = tauri::async_runtime::spawn_blocking(move || {
        worktree::remove_worktree_in_dir(&worktrees_root, &project_path, &worktree_name, force)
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

async fn ensure_tasks_worktrees_clean(
    app: &tauri::AppHandle,
    tasks: &[Task],
) -> Result<(), String> {
    let worktrees_root = paths::app_dir(app, "worktrees")?;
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
            worktree::ensure_worktree_clean_in_dir(&worktrees_root, &project_path, &worktree_name)?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn delete_task(
    id: i64,
    remove_worktree: bool,
    force_worktree: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
    log_state: State<'_, tauri_adapters::StepLogState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_task");
    let task = {
        let conn = state.lock("delete_task::load_task")?;
        db::get_task(&conn, id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {id} not found"))?
    };

    if remove_worktree {
        remove_task_worktree_if_present(&app, &task, force_worktree.unwrap_or(false)).await?;
    }

    let res = log_state.discard_steps_and_run(id, None, || {
        let conn = state.lock("delete_task::delete")?;
        if let Ok(Some(sync)) =
            db::sync_orchestrator_for_task(&conn, id, db::TaskExecutionState::Deleted)
        {
            let _ = app.emit(orchestrator::ORCHESTRATOR_UPDATED_EVENT, &sync.orchestrator);
        }
        db::delete_task(&conn, id)
    });
    if res.is_ok()
        && let Some(poller) = app.try_state::<pr_poller::PrPollerState>()
    {
        poller.purge_pr_details(id);
    }
    res
}

#[tauri::command]
async fn get_git_info(path: String) -> Result<GitInfo, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_git_info");
    tauri::async_runtime::spawn_blocking(move || git::get_git_info(&path))
        .await
        .map_err(|e| e.to_string())
}

const PR_STATE_MERGED: &str = "merged";

fn is_pr_status_merged_for_task(task: &Task, pr_status: Option<&db::PrStatusRecord>) -> bool {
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
    pr_status: Option<&db::PrStatusRecord>,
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
        let task = db::get_task(&conn, task_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {task_id} not found"))?;
        let pr_status = db::get_pr_status(&conn, task_id).map_err(|e| e.to_string())?;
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

#[tauri::command]
async fn get_task_pr_diff(
    task_id: i64,
    base_ref: Option<String>,
    head_ref: Option<String>,
    state: State<'_, DbState>,
) -> Result<String, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_task_pr_diff");
    get_task_pr_diff_core(task_id, base_ref, head_ref, &state).await
}

#[tauri::command]
async fn detect_project_technologies(path: String) -> Result<techs::ProjectTechnologies, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_project_technologies");
    tauri::async_runtime::spawn_blocking(move || techs::detect_project_technologies(&path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_worktrees(path: String, app: tauri::AppHandle) -> Result<Vec<WorktreeInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_worktrees");
    let worktrees_root = paths::app_dir(&app, "worktrees")?;

    tauri::async_runtime::spawn_blocking(move || {
        worktree::list_worktrees_in_dir(&worktrees_root, &path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn create_worktree(
    path: String,
    name: String,
    app: tauri::AppHandle,
) -> Result<WorktreeInfo, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_worktree");
    let worktrees_root = paths::app_dir(&app, "worktrees")?;

    tauri::async_runtime::spawn_blocking(move || {
        worktree::create_worktree_in_dir(&worktrees_root, &path, &name)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn remove_worktree(
    path: String,
    name: String,
    force: Option<bool>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("remove_worktree");
    let worktrees_root = paths::app_dir(&app, "worktrees")?;

    tauri::async_runtime::spawn_blocking(move || {
        worktree::remove_worktree_in_dir(&worktrees_root, &path, &name, force.unwrap_or(false))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
fn list_project_workflows(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<Workflow>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_workflows");
    let conn = state.lock("list_project_workflows")?;
    db::list_workflows_for_project(&conn, project_id).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_project_blackboard_examples(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<std::collections::BTreeMap<String, Vec<String>>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_blackboard_examples");
    let conn = state.lock("list_project_blackboard_examples")?;
    db::list_project_blackboard_examples(&conn, project_id).map_err(|e| e.to_string())
}

fn resolve_project_path(
    state: &State<'_, DbState>,
    project_id: i64,
    context: &'static str,
) -> Result<String, String> {
    let conn = state.lock(context)?;
    let project = db::get_project(&conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))?;
    Ok(project.path)
}

#[tauri::command]
async fn list_project_pr_templates(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<git::PrTemplateInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_pr_templates");
    let project_path = resolve_project_path(&state, project_id, "list_project_pr_templates")?;
    tauri::async_runtime::spawn_blocking(move || git::list_pr_templates(&project_path))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_project_github_workflows(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<git::GithubWorkflowInfo>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_github_workflows");
    let project_path = resolve_project_path(&state, project_id, "list_project_github_workflows")?;
    tauri::async_runtime::spawn_blocking(move || git::list_github_workflows(&project_path))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn fetch_project_origin(project_id: i64, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("fetch_project_origin");
    let project_path = resolve_project_path(&state, project_id, "fetch_project_origin")?;
    tauri::async_runtime::spawn_blocking(move || git::fetch_origin(&project_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn list_project_remote_branches(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<String>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_remote_branches");
    let project_path = resolve_project_path(&state, project_id, "list_project_remote_branches")?;
    tauri::async_runtime::spawn_blocking(move || git::list_remote_branches(&project_path))
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn list_project_local_branches(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<String>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_local_branches");
    let project_path = resolve_project_path(&state, project_id, "list_project_local_branches")?;
    tauri::async_runtime::spawn_blocking(move || git::list_local_branches(&project_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn get_project_pull_status(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<git::PullStatus, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_project_pull_status");
    let project_path = resolve_project_path(&state, project_id, "get_project_pull_status")?;
    tauri::async_runtime::spawn_blocking(move || git::get_pull_status(&project_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn switch_project_branch(
    project_id: i64,
    branch: String,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("switch_project_branch");
    let project_path = resolve_project_path(&state, project_id, "switch_project_branch")?;
    tauri::async_runtime::spawn_blocking(move || git::switch_local_branch(&project_path, &branch))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pull_project_branch(project_id: i64, state: State<'_, DbState>) -> Result<String, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("pull_project_branch");
    let project_path = resolve_project_path(&state, project_id, "pull_project_branch")?;
    tauri::async_runtime::spawn_blocking(move || git::pull_current_branch(&project_path))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn create_project_workflow(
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

#[tauri::command]
fn update_project_workflow(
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

#[tauri::command]
fn delete_project_workflow(workflow_id: i64, state: State<'_, DbState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_project_workflow");
    let conn = state.lock("delete_project_workflow")?;
    db::delete_workflow(&conn, workflow_id)
}

#[tauri::command]
fn retry_task_workflow(
    task_id: i64,
    step_key: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Vec<TaskStep>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_task_workflow");
    let worktree_path = {
        let conn = state.lock("retry_task_workflow")?;
        let task = db::get_task(&conn, task_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {task_id} not found"))?;
        task.worktree_path
    };
    let steps =
        tauri_adapters::retry_workflow_steps(app.clone(), task_id, worktree_path, step_key)?;
    if !steps.is_empty() {
        sync_and_emit_orchestrator_for_task(&app, task_id, db::TaskExecutionState::Running);
    }
    Ok(steps)
}

#[tauri::command]
fn trigger_manual_sub_workflow(
    task_id: i64,
    step_key: String,
    sub_workflow_id: String,
    prompt: String,
    app: tauri::AppHandle,
) -> Result<Vec<TaskStep>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("trigger_manual_sub_workflow");
    let steps = tauri_adapters::trigger_manual_sub_workflow(
        app.clone(),
        task_id,
        step_key,
        sub_workflow_id,
        prompt,
    )?;
    if !steps.is_empty() {
        sync_and_emit_orchestrator_for_task(&app, task_id, db::TaskExecutionState::Running);
    }
    Ok(steps)
}

#[tauri::command]
fn detect_coding_agents() -> Vec<coding_agents::DetectedCodingAgent> {
    let _ipc_guard = crate::diagnostics::ipc_guard("detect_coding_agents");
    coding_agents::CodingAgentsDetector::new().detect_available()
}

#[tauri::command]
async fn list_coding_agent_models(
    agent_id: String,
) -> Result<Vec<coding_agents::CodingAgentModel>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_coding_agent_models");
    tauri::async_runtime::spawn_blocking(move || {
        match coding_agents::resolve_coding_agent(&agent_id) {
            Some(agent) => agent.list_models(),
            None => Ok(Vec::new()),
        }
    })
    .await
    .map_err(|e| format!("Failed to list coding agent models: {e}"))?
}

#[tauri::command]
fn list_task_telemetry(
    task_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<StepTelemetry>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_task_telemetry");
    let conn = state.lock("list_task_telemetry")?;
    db::list_task_telemetry(&conn, task_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn archive_task(
    task_id: i64,
    force_worktree: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Task, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("archive_task");
    let task = {
        let conn = state.lock("archive_task::load_task")?;
        db::get_task(&conn, task_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {task_id} not found"))?
    };

    remove_task_worktree_if_present(&app, &task, force_worktree.unwrap_or(false)).await?;

    let archived = {
        let conn = state.lock("archive_task::archive")?;
        db::archive_task(&conn, task_id)?
    };
    if let Some(poller) = app.try_state::<pr_poller::PrPollerState>() {
        poller.purge_pr_details(task_id);
    }
    sync_emit_and_spawn_next_orchestrator_subtask(&app, task_id, db::TaskExecutionState::Archived);
    Ok(archived)
}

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

fn sync_and_emit_orchestrator_for_task(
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

fn build_workflow_execution_steps(wf: Workflow) -> Vec<workflow_runner::WorkflowExecutionStep> {
    wf.steps
        .into_iter()
        .enumerate()
        .map(|(idx, step)| {
            let title = step
                .label
                .clone()
                .filter(|l| !l.trim().is_empty())
                .unwrap_or_else(|| step.command.clone());
            let agent_config = if step.step_type == "ai_agent" {
                step.config
            } else {
                None
            };
            workflow_runner::WorkflowExecutionStep {
                step_key: format!("{}{}", workflow_runner::STEP_WORKFLOW_PREFIX, idx + 1),
                step_type: step.step_type,
                title,
                command: step.command,
                agent_config,
                github_config: step.github_config,
                commit_push_config: step.commit_push_config,
                create_pr_config: step.create_pr_config,
                update_pr_description_config: step.update_pr_description_config,
                js_script_config: step.js_script_config,
                js_install_config: step.js_install_config,
                makefile_config: step.makefile_config,
                mergeability_check_config: None,
                slack_notification: step.slack_notification,
                issue_update: step.issue_update,
                retry_limit: step
                    .retry_limit
                    .unwrap_or(workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT),
                failure_sub_workflow: step.failure_sub_workflow,
            }
        })
        .collect()
}

fn sync_emit_and_spawn_next_orchestrator_subtask(
    app: &tauri::AppHandle,
    task_id: i64,
    exec_state: db::TaskExecutionState,
) {
    if let Some(orchestrator_id) = sync_and_emit_orchestrator_for_task(app, task_id, exec_state) {
        let app_handle = app.clone();
        tauri::async_runtime::spawn(async move {
            spawn_next_orchestrator_subtask(app_handle, orchestrator_id).await;
        });
    }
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
    db::mark_subtask_failed_and_pause(&conn, subtask_id, err).ok()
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
        let Ok(Some(subtask)) = db::find_next_pending_subtask(&conn, orchestrator_id) else {
            return SpawnSubtaskPrepOutcome::NothingPending;
        };
        let Ok(Some(orch)) = db::get_orchestrator(&conn, orchestrator_id) else {
            return SpawnSubtaskPrepOutcome::NothingPending;
        };
        let workflow = orch
            .workflow_id
            .and_then(|wf_id| db::get_workflow(&conn, wf_id).ok().flatten());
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

    let branch_name = orchestrator::format_subtask_branch_name(&workflow.branch_template, &subtask);
    let project_id = orch.project_id;
    let project_path = orch.project_path.clone();

    let fetch_path = project_path.clone();
    let fetch_res = tokio::task::spawn_blocking(move || {
        git::fetch_origin_branch(&fetch_path, orchestrator::ORCHESTRATOR_BASE_BRANCH)
    })
    .await
    .map_err(|e| {
        format!(
            "Failed to fetch origin/{}: {e}",
            orchestrator::ORCHESTRATOR_BASE_BRANCH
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
        Some(orchestrator::ORCHESTRATOR_BASE_BRANCH.to_string()),
        true,
        |wt_info| {
            let mut conn = db_state.lock("spawn_next_orchestrator_subtask::persist_task")?;
            let current = db::get_orchestrator(&conn, orchestrator_id)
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
        match db::mark_subtask_running(&conn, subtask.id, task.id) {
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
        paths::app_dir(&app, "worktrees")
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
        tauri_adapters::start_workflow_steps(app.clone(), task.id, task.worktree_path, exec_steps)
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

#[tauri::command]
fn list_orchestrators(
    include_archived: Option<bool>,
    state: State<'_, DbState>,
) -> Result<Vec<Orchestrator>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_orchestrators");
    let conn = state.lock("list_orchestrators")?;
    db::list_orchestrators(&conn, include_archived.unwrap_or(false)).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_orchestrator(
    orchestrator_id: i64,
    state: State<'_, DbState>,
) -> Result<Option<Orchestrator>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_orchestrator");
    let conn = state.lock("get_orchestrator")?;
    db::get_orchestrator(&conn, orchestrator_id).map_err(|e| e.to_string())
}

#[tauri::command]
async fn start_orchestrator(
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
        let job_request_id = orchestrator::ordering_job_request_id(orch_id);
        let job_registry = app_handle
            .try_state::<std::sync::Arc<ai_agent::AiAgentJobRegistry>>()
            .map(|s| std::sync::Arc::clone(s.inner()));
        let cancel_flag = job_registry
            .as_ref()
            .map(|reg| reg.register(&job_request_id))
            .unwrap_or_else(|| std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false)));

        let order_res = tauri::async_runtime::spawn_blocking(move || {
            let agent = ai_agent::resolve_ai_agent(&agent_id)?;
            orchestrator::order_subtasks_with_agent(agent.as_ref(), &orch_for_agent, &cancel_flag)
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
            let Ok(conn) = db_state.lock("start_orchestrator::check_archived") else {
                return;
            };
            db::get_orchestrator(&conn, orch_id)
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

#[tauri::command]
async fn archive_orchestrator(
    orchestrator_id: i64,
    force_worktree: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
) -> Result<Orchestrator, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("archive_orchestrator");
    let force = force_worktree.unwrap_or(false);

    let linked_tasks: Vec<Task> = {
        let conn = state.lock("archive_orchestrator::load")?;
        let orch = db::get_orchestrator(&conn, orchestrator_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Orchestrator {orchestrator_id} not found"))?;
        orch.subtasks
            .iter()
            .filter_map(|sub| sub.task_id)
            .filter_map(|tid| db::get_task(&conn, tid).ok().flatten())
            .collect()
    };

    if !force {
        ensure_tasks_worktrees_clean(&app, &linked_tasks).await?;
    }

    for task in &linked_tasks {
        remove_task_worktree_if_present(&app, task, force).await?;
    }

    if let Some(job_registry) = app.try_state::<std::sync::Arc<ai_agent::AiAgentJobRegistry>>() {
        job_registry.cancel(&orchestrator::ordering_job_request_id(orchestrator_id));
    }

    let archived = {
        let conn = state.lock("archive_orchestrator::archive")?;
        db::archive_orchestrator(&conn, orchestrator_id)?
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

#[tauri::command]
async fn retry_orchestrator_subtask(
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
        if orch.is_archived() {
            return Err("Cannot retry subtask on an archived orchestrator.".to_string());
        }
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

#[tauri::command]
fn open_project_folder(path: String, app: tauri::AppHandle) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_project_folder");
    let dir = std::path::Path::new(&path);
    if !dir.is_dir() {
        return Err(format!("Folder does not exist: {path}"));
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_path(&path, None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn is_vscode_available() -> bool {
    let _ipc_guard = crate::diagnostics::ipc_guard("is_vscode_available");
    vscode::is_vscode_available()
}

#[tauri::command]
async fn open_project_in_vscode(path: String) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_project_in_vscode");
    tauri::async_runtime::spawn_blocking(move || vscode::open_project_in_vscode(&path))
        .await
        .map_err(|e| format!("Failed to launch VS Code: {e}"))?
}

#[tauri::command]
fn open_external_url(url: String, app: tauri::AppHandle) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("open_external_url");
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed).map_err(|e| format!("Invalid URL: {e}"))?;
    if parsed.scheme() != "http" && parsed.scheme() != "https" {
        return Err("Only http and https URLs can be opened externally".to_string());
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(parsed.as_str(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn get_pr_ready_notifications_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_ready_notifications_enabled");
    let conn = state.lock("get_pr_ready_notifications_enabled")?;
    db::is_pr_ready_notifications_enabled(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_pr_ready_notifications_enabled(
    enabled: bool,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_pr_ready_notifications_enabled");
    let conn = state.lock("set_pr_ready_notifications_enabled")?;
    db::set_pr_ready_notifications_enabled(&conn, enabled).map_err(|e| e.to_string())
}

#[tauri::command]
fn get_pr_merged_notifications_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_merged_notifications_enabled");
    let conn = state.lock("get_pr_merged_notifications_enabled")?;
    db::is_pr_merged_notifications_enabled(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_pr_merged_notifications_enabled(
    enabled: bool,
    state: State<'_, DbState>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_pr_merged_notifications_enabled");
    let conn = state.lock("set_pr_merged_notifications_enabled")?;
    db::set_pr_merged_notifications_enabled(&conn, enabled).map_err(|e| e.to_string())
}

#[tauri::command]
async fn send_test_notification(
    os: State<'_, std::sync::Arc<os::OsAdapters>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("send_test_notification");
    notifications::send_test_notification(os.notifications.as_ref()).await
}

#[tauri::command]
fn get_prevent_system_sleep_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_prevent_system_sleep_enabled");
    let conn = state.lock("get_prevent_system_sleep_enabled")?;
    db::is_prevent_system_sleep_enabled(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_prevent_system_sleep_enabled(
    enabled: bool,
    state: State<'_, DbState>,
    sleep_inhibitor: State<'_, std::sync::Arc<os::SleepInhibitor>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_prevent_system_sleep_enabled");
    {
        let conn = state.lock("set_prevent_system_sleep_enabled")?;
        db::set_prevent_system_sleep_enabled(&conn, enabled).map_err(|e| e.to_string())?;
    }
    sleep_inhibitor.set_prevent_system_sleep(enabled);
    Ok(())
}

#[tauri::command]
fn get_prevent_display_sleep_enabled(state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_prevent_display_sleep_enabled");
    let conn = state.lock("get_prevent_display_sleep_enabled")?;
    db::is_prevent_display_sleep_enabled(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_prevent_display_sleep_enabled(
    enabled: bool,
    state: State<'_, DbState>,
    sleep_inhibitor: State<'_, std::sync::Arc<os::SleepInhibitor>>,
) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("set_prevent_display_sleep_enabled");
    {
        let conn = state.lock("set_prevent_display_sleep_enabled")?;
        db::set_prevent_display_sleep_enabled(&conn, enabled).map_err(|e| e.to_string())?;
    }
    sleep_inhibitor.set_prevent_display_sleep(enabled);
    Ok(())
}

#[tauri::command]
async fn list_project_issue_statuses(
    project_id: i64,
    state: State<'_, DbState>,
    http_state: State<'_, HttpClientState>,
) -> Result<Vec<String>, String> {
    let _ipc_guard = diagnostics::ipc_guard("list_project_issue_statuses");
    let issue_source = {
        let conn = state.lock("list_project_issue_statuses")?;
        let project = db::get_project(&conn, project_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Project {project_id} not found"))?;
        project.issue_source
    };
    match issue_update::IssueProvider::from_issue_source(&issue_source)? {
        issue_update::IssueProvider::GitHub => Ok(issue_update::native_github_statuses()),
        issue_update::IssueProvider::Jira => {
            atlassian_mcp::list_atlassian_statuses_with_endpoints(
                &http_state.api,
                &state.0,
                &atlassian_mcp::AtlassianEndpoints::default(),
            )
            .await
        }
    }
}

#[tauri::command]
fn list_issue_specs(state: State<'_, DbState>) -> Result<Vec<IssueSpec>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_issue_specs");
    let conn = state.lock("list_issue_specs")?;
    db::list_issue_specs(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_issue_spec(
    input: IssueSpecInput,
    state: State<'_, DbState>,
) -> Result<IssueSpec, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_issue_spec");
    let conn = state.lock("create_issue_spec")?;
    db::create_issue_spec(&conn, &input)
}

#[tauri::command]
fn update_issue_spec(
    id: i64,
    input: IssueSpecInput,
    state: State<'_, DbState>,
) -> Result<IssueSpec, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_issue_spec");
    let conn = state.lock("update_issue_spec")?;
    db::update_issue_spec(&conn, id, &input)
}

#[tauri::command]
fn delete_issue_spec(id: i64, state: State<'_, DbState>) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("delete_issue_spec");
    let conn = state.lock("delete_issue_spec")?;
    db::delete_issue_spec(&conn, id).map_err(|e| e.to_string())
}

#[tauri::command]
fn list_personas(state: State<'_, DbState>) -> Result<Vec<Persona>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_personas");
    let conn = state.lock("list_personas")?;
    db::list_personas(&conn).map_err(|e| e.to_string())
}

#[tauri::command]
fn create_persona(input: PersonaInput, state: State<'_, DbState>) -> Result<Persona, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("create_persona");
    let conn = state.lock("create_persona")?;
    db::create_persona(&conn, &input)
}

#[tauri::command]
fn update_persona(
    id: i64,
    input: PersonaInput,
    state: State<'_, DbState>,
) -> Result<Persona, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("update_persona");
    let conn = state.lock("update_persona")?;
    db::update_persona(&conn, id, &input)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn generate_issue_draft(
    request_id: String,
    spec_id: i64,
    user_description: String,
    previous_draft: Option<issue_draft::GeneratedIssueDraft>,
    feedback: Option<String>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
    jobs: State<'_, std::sync::Arc<ai_agent::AiAgentJobRegistry>>,
) -> Result<issue_draft::GeneratedIssueDraft, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("generate_issue_draft");
    let trimmed_desc = user_description.trim().to_string();
    if trimmed_desc.is_empty() {
        return Err("Task description cannot be empty.".to_string());
    }

    let spec = {
        let conn = state.lock("generate_issue_draft")?;
        db::get_issue_spec(&conn, spec_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Issue spec {spec_id} not found"))?
    };

    let agent = ai_agent::resolve_ai_agent(&spec.agent_id)?;
    let jobs_arc = std::sync::Arc::clone(&jobs);
    let cancel_flag = jobs_arc.register(&request_id);
    let req_id_for_cleanup = request_id.clone();

    let req = issue_draft::IssueDraftRequest {
        request_id,
        spec,
        user_description: trimmed_desc,
        previous_draft,
        feedback,
    };

    tauri::async_runtime::spawn_blocking(move || {
        let on_progress = |ev: ai_agent::AiAgentProgressEvent| {
            let _ = app.emit(issue_draft::ISSUE_DRAFT_PROGRESS_EVENT, ev);
        };
        let res =
            issue_draft::generate_issue_draft(agent.as_ref(), &req, &cancel_flag, &on_progress);
        jobs_arc.unregister(&req_id_for_cleanup);
        res
    })
    .await
    .map_err(|e| format!("Issue draft task failed: {e}"))?
}

#[tauri::command]
fn cancel_issue_draft(
    request_id: String,
    jobs: State<'_, std::sync::Arc<ai_agent::AiAgentJobRegistry>>,
) -> Result<bool, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("cancel_issue_draft");
    Ok(jobs.cancel(&request_id))
}

const DATA_DIR_ENV: &str = "KLINGKRUNK_DATA_DIR";
const DB_FILENAME: &str = "klingkrunk.db";
const LEGACY_DB_FILENAME: &str = "softwarefactory.db";
const APP_IDENTIFIER: &str = "com.klingkrunk.app";
const LEGACY_APP_IDENTIFIER: &str = "com.softwarefactory.app";

fn resolve_data_dir_with<E, F>(
    override_dir: Option<&std::ffi::OsStr>,
    default_fn: F,
) -> Result<std::path::PathBuf, E>
where
    F: FnOnce() -> Result<std::path::PathBuf, E>,
{
    paths::resolve_dir_with(override_dir, default_fn)
}

fn resolve_data_dir(app: &tauri::App) -> Result<std::path::PathBuf, tauri::Error> {
    let env_override = std::env::var_os(DATA_DIR_ENV);
    resolve_data_dir_with(env_override.as_deref(), || app.path().app_data_dir())
}

fn copy_sqlite_with_sidecars(
    src_db: &std::path::Path,
    dst_db: &std::path::Path,
) -> std::io::Result<()> {
    std::fs::copy(src_db, dst_db)?;
    for suffix in ["-wal", "-shm"] {
        let mut src_sidecar = src_db.as_os_str().to_os_string();
        src_sidecar.push(suffix);
        let src_sidecar_path = std::path::PathBuf::from(src_sidecar);
        if src_sidecar_path.is_file() {
            let mut dst_sidecar = dst_db.as_os_str().to_os_string();
            dst_sidecar.push(suffix);
            std::fs::copy(&src_sidecar_path, std::path::PathBuf::from(dst_sidecar))?;
        }
    }
    Ok(())
}

fn resolve_and_migrate_db_path(data_dir: &std::path::Path) -> std::io::Result<std::path::PathBuf> {
    let db_path = data_dir.join(DB_FILENAME);
    if db_path.exists() {
        return Ok(db_path);
    }

    let same_dir_legacy = data_dir.join(LEGACY_DB_FILENAME);
    if same_dir_legacy.is_file() {
        copy_sqlite_with_sidecars(&same_dir_legacy, &db_path)?;
        return Ok(db_path);
    }

    if data_dir.file_name().and_then(|n| n.to_str()) == Some(APP_IDENTIFIER)
        && let Some(parent) = data_dir.parent()
    {
        let sibling_legacy = parent.join(LEGACY_APP_IDENTIFIER).join(LEGACY_DB_FILENAME);
        if sibling_legacy.is_file() {
            copy_sqlite_with_sidecars(&sibling_legacy, &db_path)?;
        }
    }

    Ok(db_path)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let data_dir = resolve_data_dir(app)?;
            std::fs::create_dir_all(&data_dir)?;
            let db_path = resolve_and_migrate_db_path(&data_dir)?;
            let mut conn = Connection::open(db_path)?;
            db::configure_connection(&conn)?;
            db::init_schema(&conn)?;
            db::reconcile_interrupted_task_steps(&mut conn).map_err(std::io::Error::other)?;
            db::reconcile_interrupted_orchestrators(&mut conn).map_err(std::io::Error::other)?;
            let saved_window_state = window_state::load_window_state(&conn);
            let initial_sleep_settings = os::SleepSettings {
                prevent_system_sleep: db::is_prevent_system_sleep_enabled(&conn).unwrap_or(false),
                prevent_display_sleep: db::is_prevent_display_sleep_enabled(&conn).unwrap_or(false),
            };
            app.manage(DbState(Mutex::new(conn)));
            app.manage(window_state::WindowStateTracker::new(saved_window_state));
            window_state::restore_main_window(app.handle(), saved_window_state);
            let os_adapters = std::sync::Arc::new(os::OsAdapters::native());
            let sleep_inhibitor = std::sync::Arc::new(os::SleepInhibitor::new(
                std::sync::Arc::clone(&os_adapters.sleep_lock),
                initial_sleep_settings,
            ));
            #[cfg(target_os = "macos")]
            if let Some(main_window) = app.get_webview_window("main")
                && let Ok(ns_window) = main_window.ns_window()
            {
                unsafe {
                    os_adapters
                        .title_bar
                        .attach_window(ns_window, os::TITLE_BAR_HEIGHT_PX);
                }
            }
            app.manage(std::sync::Arc::clone(&os_adapters));
            app.manage(sleep_inhibitor);
            app.manage(std::sync::Arc::new(
                terminal::TerminalState::with_shell_adapter(std::sync::Arc::clone(
                    &os_adapters.shell,
                )),
            ));
            app.manage(std::sync::Arc::new(process_registry::ProcessRegistry::new()));
            app.manage(std::sync::Arc::new(llm::LlmState::new()));
            app.manage(std::sync::Arc::new(ai_agent::AiAgentJobRegistry::default()));
            app.manage(HttpClientState::new().map_err(std::io::Error::other)?);
            app.manage(tauri_adapters::StepLogState::new(app.handle().clone()));
            app.manage(tauri_adapters::ReviewQueueState::new());
            let telemetry_state = tauri_adapters::start_telemetry_server(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(telemetry_state);
            let approval_broker_state = tauri_adapters::start_approval_broker(app.handle().clone())
                .map_err(std::io::Error::other)?;
            app.manage(approval_broker_state);
            let pr_poller_state = tauri_adapters::start_pr_poller(app.handle().clone());
            app.manage(pr_poller_state);
            notifications::init(
                app.handle().clone(),
                std::sync::Arc::clone(&os_adapters.notifications),
                std::sync::Arc::clone(&os_adapters.window_focus),
            );
            tray::init(app.handle(), os_adapters.tray.as_ref())?;
            Ok(())
        })
        .on_window_event(|window, event| {
            window_state::handle_window_event(window, event);
            #[cfg(target_os = "macos")]
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::Resized(_)
                        | tauri::WindowEvent::Moved(_)
                        | tauri::WindowEvent::ScaleFactorChanged { .. }
                        | tauri::WindowEvent::Focused(_)
                )
                && let Some(os) = window
                    .app_handle()
                    .try_state::<std::sync::Arc<os::OsAdapters>>()
                && let Ok(ns_window) = window.ns_window()
            {
                unsafe {
                    os.title_bar.refresh_window(ns_window);
                }
            }
            if window.label() == "main"
                && let tauri::WindowEvent::CloseRequested { api, .. } = event
                && window
                    .app_handle()
                    .try_state::<std::sync::Arc<os::OsAdapters>>()
                    .is_some_and(|os| os.window_focus.hide_on_close_requested())
            {
                api.prevent_close();
                let _ = window.hide();
            }
        })
        .invoke_handler(tauri::generate_handler![
            list_projects,
            add_project,
            remove_project,
            rename_project,
            set_project_issue_source,
            set_project_jira_jql,
            set_project_orchestrator_settings,
            list_orchestrators,
            get_orchestrator,
            start_orchestrator,
            archive_orchestrator,
            retry_orchestrator_subtask,
            list_tasks,
            list_project_archived_tasks,
            create_task,
            refresh_task_issue,
            delete_task,
            archive_task,
            list_task_steps,
            list_task_telemetry,
            rerun_task_setup,
            retry_task_workflow,
            trigger_manual_sub_workflow,
            list_project_workflows,
            list_project_blackboard_examples,
            list_project_pr_templates,
            list_project_github_workflows,
            fetch_project_origin,
            list_project_remote_branches,
            list_project_local_branches,
            get_project_pull_status,
            switch_project_branch,
            pull_project_branch,
            create_project_workflow,
            update_project_workflow,
            delete_project_workflow,
            detect_coding_agents,
            list_coding_agent_models,
            detect_project_technologies,
            get_git_info,
            list_worktrees,
            create_worktree,
            remove_worktree,
            open_project_folder,
            is_vscode_available,
            open_project_in_vscode,
            open_external_url,
            tauri_adapters::spawn_terminal,
            tauri_adapters::attach_terminal,
            tauri_adapters::write_terminal,
            tauri_adapters::resize_terminal,
            tauri_adapters::close_terminal,
            get_atlassian_connector_status,
            connect_atlassian_mcp,
            select_atlassian_tenant,
            disconnect_atlassian_mcp,
            search_atlassian_issues,
            get_atlassian_issue,
            list_atlassian_projects,
            list_atlassian_issue_types,
            create_atlassian_issue,
            create_atlassian_issue_with_subtasks,
            list_project_issue_statuses,
            github_mcp::get_github_default_client_id,
            github_mcp::list_github_accounts,
            github_mcp::start_github_device_flow,
            github_mcp::poll_github_device_flow,
            github_mcp::disconnect_github_account,
            github_mcp::set_project_github_account,
            github_mcp::detect_project_github_repo,
            github_mcp::list_project_github_repos,
            github_mcp::search_github_issues,
            github_mcp::get_github_issue,
            github_mcp::create_github_issue,
            github_mcp::create_github_issue_with_subtasks,
            github_mcp::call_github_mcp_tool,
            list_issue_specs,
            create_issue_spec,
            update_issue_spec,
            delete_issue_spec,
            list_personas,
            create_persona,
            update_persona,
            generate_issue_draft,
            cancel_issue_draft,
            github_mcp::get_task_pr_details,
            get_task_pr_diff,
            tauri_adapters::get_tracked_pr_statuses,
            tauri_adapters::refresh_tracked_prs,
            tauri_adapters::get_pr_poll_status,
            slack_mcp::get_slack_default_client_id,
            slack_mcp::list_slack_accounts,
            slack_mcp::connect_slack_mcp,
            slack_mcp::disconnect_slack_account,
            slack_mcp::set_project_slack_account,
            tauri_adapters::retry_slack_notification_step,
            tauri_adapters::retry_issue_update_step,
            tauri_adapters::resolve_approval,
            tauri_adapters::list_llm_models,
            tauri_adapters::download_llm_model,
            tauri_adapters::cancel_llm_download,
            tauri_adapters::delete_llm_model,
            tauri_adapters::generate_branch_title,
            tauri_adapters::list_llm_usage_logs,
            tauri_adapters::clear_llm_usage_logs,
            get_pr_ready_notifications_enabled,
            set_pr_ready_notifications_enabled,
            get_pr_merged_notifications_enabled,
            set_pr_merged_notifications_enabled,
            send_test_notification,
            get_prevent_system_sleep_enabled,
            set_prevent_system_sleep_enabled,
            get_prevent_display_sleep_enabled,
            set_prevent_display_sleep_enabled
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                tauri_adapters::shutdown_app_resources(app_handle);
                window_state::flush(app_handle);
            }
        });
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::ops::Deref;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};

    static TEMP_DIR_SEQ: AtomicU64 = AtomicU64::new(0);

    #[derive(Debug)]
    pub(crate) struct TempDir {
        path: PathBuf,
    }

    impl TempDir {
        pub(crate) fn new() -> std::io::Result<Self> {
            let base = std::env::temp_dir();
            std::fs::create_dir_all(&base)?;
            let pid = std::process::id();
            loop {
                let seq = TEMP_DIR_SEQ.fetch_add(1, Ordering::Relaxed);
                let candidate = base.join(format!("sf_test_{pid}_{seq}"));
                match std::fs::create_dir(&candidate) {
                    Ok(()) => return Ok(Self { path: candidate }),
                    Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
                    Err(e) => return Err(e),
                }
            }
        }

        pub fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Deref for TempDir {
        type Target = Path;

        fn deref(&self) -> &Self::Target {
            &self.path
        }
    }

    impl AsRef<Path> for TempDir {
        fn as_ref(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    pub(crate) fn tempdir() -> std::io::Result<TempDir> {
        TempDir::new()
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn test_tempdir_uniqueness_traits_and_drop_cleanup() {
            let d1 = tempdir().expect("first tempdir should be created");
            let d2 = tempdir().expect("second tempdir should be created");
            assert_ne!(d1.path(), d2.path());
            assert!(d1.path().is_dir());
            assert!(d2.path().is_dir());

            let as_deref: &Path = &d1;
            let as_ref: &Path = d1.as_ref();
            assert_eq!(as_deref, d1.path());
            assert_eq!(as_ref, d1.path());

            let p1 = d1.path().to_path_buf();
            std::fs::write(p1.join("nested.txt"), "hello").unwrap();
            drop(d1);
            assert!(
                !p1.exists(),
                "dropped TempDir should remove directory and contents"
            );
            assert!(d2.path().exists(), "other TempDir should remain intact");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::ffi::OsStr;
    use std::path::PathBuf;

    #[test]
    fn test_resolve_data_dir_with_override_and_fallback() {
        let custom = resolve_data_dir_with(Some(OsStr::new("/tmp/custom-data")), || {
            Err::<PathBuf, _>("default should not be called")
        })
        .unwrap();
        assert_eq!(custom, PathBuf::from("/tmp/custom-data"));

        let trimmed = resolve_data_dir_with(Some(OsStr::new("  /tmp/trimmed-data\t")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(trimmed, PathBuf::from("/tmp/trimmed-data"));

        let none_fallback = resolve_data_dir_with(None, || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(none_fallback, PathBuf::from("/tmp/default-data"));

        let empty_fallback = resolve_data_dir_with(Some(OsStr::new("")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(empty_fallback, PathBuf::from("/tmp/default-data"));

        let whitespace_fallback = resolve_data_dir_with(Some(OsStr::new("   \t")), || {
            Ok::<PathBuf, String>(PathBuf::from("/tmp/default-data"))
        })
        .unwrap();
        assert_eq!(whitespace_fallback, PathBuf::from("/tmp/default-data"));

        let err =
            resolve_data_dir_with(None, || Err::<PathBuf, _>("data dir missing")).unwrap_err();
        assert_eq!(err, "data dir missing");
    }

    fn init_real_git_repo(dir: &std::path::Path) {
        let run = |args: &[&str]| {
            let out = git::git_command(Some(dir)).args(args).output().unwrap();
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
        };
        run(&["init", "-b", "main"]);
        run(&["config", "user.email", "test@example.com"]);
        run(&["config", "user.name", "Test User"]);
        std::fs::write(dir.join("README.md"), "# Test\n").unwrap();
        run(&["add", "README.md"]);
        run(&["commit", "-m", "initial"]);
    }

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
        let proj = db::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();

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
                false,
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
            db::list_tasks(&conn).unwrap().is_empty(),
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
        let proj = db::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();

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
                false,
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
                            additional_context: None,
                        },
                        wt_info,
                    )
                },
            ))
            .unwrap();

        assert_eq!(created.worktree_name, "feat-SF-100-ok");
        assert!(std::path::Path::new(&created.worktree_path).is_dir());

        let steps = db::list_task_steps(&conn, created.id).unwrap();
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0].step_key, workflow_runner::STEP_WORKTREE_CREATED);
        assert_eq!(steps[0].status, "completed");
        assert_eq!(steps[0].subtitle.as_deref(), Some("feat/SF-100-ok"));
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
                false,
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
    fn create_task_core_errors_when_use_origin_ref_is_missing() {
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
                worktrees_root.clone(),
                repo_dir.to_string_lossy().into_owned(),
                "feat/SF-102-missing-origin".to_string(),
                Some("main".to_string()),
                true,
                |_wt_info| unreachable!("persist should not be called when origin ref is missing"),
            ))
            .unwrap_err();

        assert!(err.contains("origin/main"), "unexpected err: {err}");
        assert!(
            !worktrees_root
                .join("demo-repo")
                .join("feat-SF-102-missing-origin")
                .exists()
        );
    }

    #[test]
    fn resolve_and_migrate_db_path_copies_legacy_sibling_and_sidecars() {
        let tmp = test_support::tempdir().unwrap();
        let legacy_dir = tmp.path().join(LEGACY_APP_IDENTIFIER);
        let new_dir = tmp.path().join(APP_IDENTIFIER);
        std::fs::create_dir_all(&legacy_dir).unwrap();
        std::fs::create_dir_all(&new_dir).unwrap();

        let legacy_db = legacy_dir.join(LEGACY_DB_FILENAME);
        std::fs::write(&legacy_db, b"legacy-sqlite-data").unwrap();
        std::fs::write(legacy_dir.join("softwarefactory.db-wal"), b"wal-bytes").unwrap();

        let resolved = resolve_and_migrate_db_path(&new_dir).unwrap();
        assert_eq!(resolved, new_dir.join(DB_FILENAME));
        assert_eq!(std::fs::read(&resolved).unwrap(), b"legacy-sqlite-data");
        assert_eq!(
            std::fs::read(new_dir.join("klingkrunk.db-wal")).unwrap(),
            b"wal-bytes"
        );

        // Existing klingkrunk.db is never overwritten on subsequent runs.
        std::fs::write(&resolved, b"updated-data").unwrap();
        let resolved_again = resolve_and_migrate_db_path(&new_dir).unwrap();
        assert_eq!(std::fs::read(&resolved_again).unwrap(), b"updated-data");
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
            additional_context: None,
            pr_url: Some("https://github.com/acme/demo/pull/1".to_string()),
            archived_at: None,
            updated_at: String::new(),
            created_at: String::new(),
            has_in_progress_step: false,
            latest_execution_at: None,
        };

        let make_pr_status = |pr_url: &str, pr_state: &str, merged: bool| db::PrStatusRecord {
            task_id: base_task.id,
            pr_url: pr_url.to_string(),
            pr_state: pr_state.to_string(),
            merged,
            draft: false,
            mergeable: None,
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

        let wt_info = worktree::create_worktree_in_dir(
            &worktrees_root,
            repo_dir.to_str().unwrap(),
            "feat-sf-71",
        )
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
        let proj = db::add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let task_without_pr = db::create_task(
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
                additional_context: None,
            },
        )
        .unwrap();

        let task_with_pr = db::create_task(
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
                additional_context: None,
            },
        )
        .unwrap();
        db::update_task_pr_url(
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
            db::upsert_pr_status_cache(
                &conn,
                &db::PrStatusRecord {
                    task_id: task_with_pr.id,
                    pr_url: "https://github.com/acme/demo/pull/72".to_string(),
                    pr_state: PR_STATE_MERGED.to_string(),
                    merged: true,
                    draft: false,
                    mergeable: None,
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
            db::archive_task(&conn, task_with_pr.id).unwrap();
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
        db::create_workflow(
            conn,
            project_id,
            "Orch Flow",
            true,
            "{key}",
            Some("local-only-other-branch"),
            &[workflow_spec::WorkflowStepInput {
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
        let proj = db::add_project(&conn, project_repo.to_str().unwrap()).unwrap();
        let wf_id = seed_orchestrator_workflow(&conn, proj.id);

        let orch = db::create_orchestrator(
            &conn,
            &db::NewOrchestrator {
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
                db::NewOrchestratorSubtask {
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
                db::NewOrchestratorSubtask {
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
        let ordered = db::set_orchestrator_ordered_subtasks(
            &conn,
            orch.id,
            &["#201".to_string(), "#202".to_string()],
        )
        .unwrap();

        let t1 = db::create_task(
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
        db::mark_subtask_running(&conn, ordered.subtasks[0].id, t1.id).unwrap();
        let comp = db::sync_orchestrator_for_task(&conn, t1.id, db::TaskExecutionState::Completed)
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
        db::archive_task(&conn, t1.id).unwrap();
        let arch = db::sync_orchestrator_for_task(&conn, t1.id, db::TaskExecutionState::Archived)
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

        assert_eq!(updated_orch.status, db::ORCHESTRATOR_STATUS_RUNNING);
        assert_eq!(updated_orch.subtasks[1].status, db::SUBTASK_STATUS_RUNNING);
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
            let proj = db::add_project(&conn, repo_path.to_str().unwrap()).unwrap();
            let wf_id = seed_orchestrator_workflow(&conn, proj.id);
            let orch = db::create_orchestrator(
                &conn,
                &db::NewOrchestrator {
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
                &[db::NewOrchestratorSubtask {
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
            db::set_orchestrator_ordered_subtasks(&conn, orch.id, &[format!("#31{idx}")]).unwrap();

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

            assert_eq!(paused_orch.status, db::ORCHESTRATOR_STATUS_PAUSED);
            assert_eq!(paused_orch.subtasks[0].status, db::SUBTASK_STATUS_FAILED);
            assert!(
                paused_orch.error.as_deref().is_some_and(|e| !e.is_empty()),
                "case {idx}: expected non-empty orchestrator error"
            );
            assert_eq!(paused_orch.subtasks[0].task_id, None);
            let conn = db_state.lock("verify_empty_tasks").unwrap();
            assert!(db::list_tasks(&conn).unwrap().is_empty());
        }
    }
}
