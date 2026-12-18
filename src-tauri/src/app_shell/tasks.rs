use crate::app_shell::orchestrators::sync_and_emit_orchestrator_for_task;
use crate::db::{ArchivedProjectTask, NewTask, StepTelemetry, Task, TaskStep, Workflow};
use crate::tauri_adapters::{StepLogState, TauriGithubEventSink, build_tauri_workflow_runner};
use crate::worktree::WorktreeInfo;
use crate::{
    DbState, HttpClientState, atlassian_mcp, db, git, github_mcp, orchestrator, paths, pr_poller,
    tauri_adapters, workflow_runner, workflow_spec, worktree,
};
use rusqlite::Connection;
use tauri::{Emitter, Manager, State};

const PR_STATE_MERGED: &str = "merged";
pub(crate) const TASK_CREATED_EVENT: &str = "task-created";

#[derive(Debug, Clone, PartialEq, Eq)]
struct GithubIssueTarget {
    owner: String,
    repo: String,
    issue_number: i64,
}

impl GithubIssueTarget {
    fn parse(repo_full: &str, issue_key: &str) -> Result<Self, String> {
        let (owner, repo) = repo_full
            .trim()
            .split_once('/')
            .map(|(o, r)| (o.trim(), r.trim()))
            .filter(|(o, r)| !o.is_empty() && !r.is_empty() && !r.contains('/'))
            .ok_or_else(|| format!("Invalid GitHub repository '{repo_full}'"))?;
        let trimmed_key = issue_key.trim();
        let issue_number = trimmed_key
            .strip_prefix('#')
            .unwrap_or(trimmed_key)
            .parse::<i64>()
            .ok()
            .filter(|n| *n > 0)
            .ok_or_else(|| format!("Invalid GitHub issue number '{issue_key}'"))?;
        Ok(Self {
            owner: owner.to_string(),
            repo: repo.to_string(),
            issue_number,
        })
    }
}

/// Lists all active (non-archived) tasks.
#[tauri::command]
pub fn list_tasks(state: State<'_, DbState>) -> Result<Vec<Task>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_tasks");
    let conn = state.lock("list_tasks")?;
    db::list_tasks(&conn).map_err(|e| e.to_string())
}

/// Lists archived tasks belonging to a project.
#[tauri::command]
pub fn list_project_archived_tasks(
    project_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<ArchivedProjectTask>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_project_archived_tasks");
    let conn = state.lock("list_project_archived_tasks")?;
    db::list_project_archived_tasks(&conn, project_id).map_err(|e| e.to_string())
}

pub(crate) fn persist_created_task_tx(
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
        db::STEP_STATUS_COMPLETED,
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

pub(crate) fn build_workflow_execution_steps(
    wf: Workflow,
) -> Vec<workflow_runner::WorkflowExecutionStep> {
    wf.steps
        .into_iter()
        .enumerate()
        .map(|(idx, step)| {
            let title = step
                .label
                .clone()
                .filter(|l| !l.trim().is_empty())
                .unwrap_or_else(|| step.command.clone());
            let agent_config = if step.step_type == workflow_spec::STEP_TYPE_AI_AGENT {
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

/// Creates a git worktree, persists the new task row, and starts the selected workflow if any.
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

    let worktrees_root = paths::app_dir(&app, super::WORKTREES_SUBDIR)?;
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

/// Flushes pending step logs and lists all steps for a task.
#[tauri::command]
pub fn list_task_steps(
    task_id: i64,
    state: State<'_, DbState>,
    log_state: State<'_, StepLogState>,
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
                db::STEP_STATUS_COMPLETED,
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

/// Re-runs the project setup step for a task worktree.
#[tauri::command]
pub fn rerun_task_setup(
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

/// Refreshes a task's issue metadata from GitHub or Jira.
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
        db::get_task(&conn, id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Task {id} not found"))?
    };

    if task.issue_provider == github_mcp::PROVIDER_ID {
        let repo_full = task
            .issue_repo
            .clone()
            .or_else(|| {
                github_mcp::detect_github_owner_repo(&task.project_path)
                    .map(|(o, r)| format!("{o}/{r}"))
            })
            .ok_or_else(|| "GitHub repository not found for this task".to_string())?;
        let target = GithubIssueTarget::parse(&repo_full, &task.issue_key)?;

        let sink = TauriGithubEventSink::new(app);
        let detail = github_mcp::get_github_issue_with_endpoints_and_sink(
            &http_state.api,
            &state.0,
            github_mcp::GithubIssueReadParams {
                owner: &target.owner,
                repo: &target.repo,
                issue_number: target.issue_number,
                connector_id: None,
                project_id: Some(task.project_id),
            },
            &github_mcp::GithubEndpoints::default(),
            Some(&sink),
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
        let detail = atlassian_mcp::get_atlassian_issue_with_endpoints(
            &http_state.api,
            &state.0,
            &task.issue_key,
            &atlassian_mcp::AtlassianEndpoints::default(),
        )
        .await?;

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
    let worktrees_root = paths::app_dir(app, super::WORKTREES_SUBDIR)?;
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

/// Deletes a task and optionally removes its git worktree.
#[tauri::command]
pub async fn delete_task(
    id: i64,
    remove_worktree: bool,
    force_worktree: Option<bool>,
    app: tauri::AppHandle,
    state: State<'_, DbState>,
    log_state: State<'_, StepLogState>,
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

    let deleted_orch = log_state.discard_steps_and_run(id, None, || -> Result<_, String> {
        let mut conn = state.lock("delete_task::delete")?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let synced = db::sync_orchestrator_for_task(&tx, id, db::TaskExecutionState::Deleted)
            .ok()
            .flatten()
            .map(|sync| sync.orchestrator);
        db::delete_task(&tx, id)?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(synced)
    })?;
    if let Some(orch) = deleted_orch {
        let _ = app.emit(orchestrator::ORCHESTRATOR_UPDATED_EVENT, &orch);
    }
    if let Some(poller) = app.try_state::<pr_poller::PrPollerState>() {
        poller.purge_pr_details(id);
    }
    Ok(())
}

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

/// Computes the git diff for an active task's pull request.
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

/// Retries a task's workflow execution starting from `step_key` (or from the beginning/failure).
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

/// Triggers a manual sub-workflow on a task step.
#[tauri::command]
pub fn trigger_manual_sub_workflow(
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

/// Lists step telemetry records for a task.
#[tauri::command]
pub fn list_task_telemetry(
    task_id: i64,
    state: State<'_, DbState>,
) -> Result<Vec<StepTelemetry>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("list_task_telemetry");
    let conn = state.lock("list_task_telemetry")?;
    db::list_task_telemetry(&conn, task_id).map_err(|e| e.to_string())
}

/// Archives a task and removes its worktree if present.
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
    sync_and_emit_orchestrator_for_task(&app, task_id, db::TaskExecutionState::Archived);
    Ok(archived)
}

/// Retries a failed Slack notification workflow step for a task.
#[tauri::command]
pub fn retry_slack_notification_step(
    app: tauri::AppHandle,
    task_id: i64,
    step_key: String,
) -> Result<TaskStep, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_slack_notification_step");
    build_tauri_workflow_runner(app).retry_slack_notification(task_id, step_key)
}

/// Retries a failed issue-update workflow step for a task.
#[tauri::command]
pub fn retry_issue_update_step(
    app: tauri::AppHandle,
    task_id: i64,
    step_key: String,
) -> Result<TaskStep, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("retry_issue_update_step");
    build_tauri_workflow_runner(app).retry_issue_update(task_id, step_key)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support;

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
        assert_eq!(steps[0].status, db::STEP_STATUS_COMPLETED);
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

    #[test]
    fn github_issue_target_parse_validates_repo_and_issue_number() {
        assert_eq!(
            GithubIssueTarget::parse("acme/web", "#42").unwrap(),
            GithubIssueTarget {
                owner: "acme".to_string(),
                repo: "web".to_string(),
                issue_number: 42,
            }
        );
        assert_eq!(
            GithubIssueTarget::parse(" acme / web ", " 108 ").unwrap(),
            GithubIssueTarget {
                owner: "acme".to_string(),
                repo: "web".to_string(),
                issue_number: 108,
            }
        );

        for invalid_repo in ["", "acme", "/web", "acme/", "acme/web/extra"] {
            assert!(
                GithubIssueTarget::parse(invalid_repo, "#1").is_err(),
                "expected invalid repo '{invalid_repo}' to fail"
            );
        }
        for invalid_key in ["", "#", "#0", "-5", "abc", "PROJ-1"] {
            assert!(
                GithubIssueTarget::parse("acme/web", invalid_key).is_err(),
                "expected invalid issue key '{invalid_key}' to fail"
            );
        }
    }
}
