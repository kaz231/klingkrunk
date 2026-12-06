use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct Task {
    pub id: i64,
    pub project_id: i64,
    pub project_name: String,
    pub project_path: String,
    pub issue_provider: String,
    pub issue_repo: Option<String>,
    pub issue_key: String,
    pub issue_summary: String,
    pub issue_status: Option<String>,
    pub issue_priority: Option<String>,
    pub issue_type: Option<String>,
    pub issue_assignee: Option<String>,
    pub issue_description: String,
    pub issue_url: Option<String>,
    pub worktree_name: String,
    pub worktree_path: String,
    pub additional_context: Option<String>,
    pub pr_url: Option<String>,
    pub archived_at: Option<String>,
    pub updated_at: String,
    pub created_at: String,
    pub has_in_progress_step: bool,
}

#[derive(Debug, Clone)]
pub struct NewTask<'a> {
    pub project_id: i64,
    pub issue_provider: &'a str,
    pub issue_repo: Option<&'a str>,
    pub issue_key: &'a str,
    pub issue_summary: &'a str,
    pub issue_status: Option<&'a str>,
    pub issue_priority: Option<&'a str>,
    pub issue_type: Option<&'a str>,
    pub issue_assignee: Option<&'a str>,
    pub issue_description: &'a str,
    pub issue_url: Option<&'a str>,
    pub worktree_name: &'a str,
    pub worktree_path: &'a str,
    pub additional_context: Option<&'a str>,
}

fn row_to_task(row: &rusqlite::Row<'_>) -> Result<Task, rusqlite::Error> {
    Ok(Task {
        id: row.get(0)?,
        project_id: row.get(1)?,
        project_name: row.get(2)?,
        project_path: row.get(3)?,
        issue_provider: row.get(4)?,
        issue_repo: row.get(5)?,
        issue_key: row.get(6)?,
        issue_summary: row.get(7)?,
        issue_status: row.get(8)?,
        issue_priority: row.get(9)?,
        issue_type: row.get(10)?,
        issue_assignee: row.get(11)?,
        issue_description: row.get(12)?,
        issue_url: row.get(13)?,
        worktree_name: row.get(14)?,
        worktree_path: row.get(15)?,
        additional_context: row.get(16)?,
        pr_url: row.get(17)?,
        archived_at: row.get(18)?,
        updated_at: row.get(19)?,
        created_at: row.get(20)?,
        has_in_progress_step: row.get(21)?,
    })
}

const TASK_SELECT_SQL: &str = "SELECT t.id, t.project_id, p.name, p.path,
            t.issue_provider, t.issue_repo, t.issue_key, t.issue_summary, t.issue_status, t.issue_priority,
            t.issue_type, t.issue_assignee, t.issue_description, t.issue_url,
            t.worktree_name, t.worktree_path, t.additional_context, t.pr_url, t.archived_at, t.updated_at, t.created_at,
            EXISTS(SELECT 1 FROM task_steps ts WHERE ts.task_id = t.id AND ts.status = 'in_progress')
     FROM tasks t
     JOIN projects p ON p.id = t.project_id";

/// Returns all tasks ordered by most recently updated first.
pub fn list_tasks(conn: &Connection) -> Result<Vec<Task>, rusqlite::Error> {
    let sql = format!("{TASK_SELECT_SQL} ORDER BY t.updated_at DESC, t.id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], row_to_task)?;
    rows.collect()
}

/// Fetches a single task by ID.
pub fn get_task(conn: &Connection, id: i64) -> Result<Option<Task>, rusqlite::Error> {
    let sql = format!("{TASK_SELECT_SQL} WHERE t.id = ?1");
    conn.query_row(&sql, params![id], row_to_task).optional()
}

/// Inserts a new task and returns the hydrated Task record.
pub fn create_task(conn: &Connection, input: &NewTask<'_>) -> Result<Task, String> {
    let additional_context = crate::text::trim_non_empty(input.additional_context);
    conn.execute(
        "INSERT INTO tasks (
            project_id, issue_provider, issue_repo, issue_key, issue_summary, issue_status, issue_priority,
            issue_type, issue_assignee, issue_description, issue_url,
            worktree_name, worktree_path, additional_context
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            input.project_id,
            input.issue_provider,
            input.issue_repo,
            input.issue_key,
            input.issue_summary,
            input.issue_status,
            input.issue_priority,
            input.issue_type,
            input.issue_assignee,
            input.issue_description,
            input.issue_url,
            input.worktree_name,
            input.worktree_path,
            additional_context.as_deref(),
        ],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    get_task(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "Inserted task not found".to_string())
}

/// Updates cached issue metadata for an existing task.
#[allow(clippy::too_many_arguments)]
pub fn update_task_issue(
    conn: &Connection,
    id: i64,
    issue_summary: &str,
    issue_status: Option<&str>,
    issue_priority: Option<&str>,
    issue_type: Option<&str>,
    issue_assignee: Option<&str>,
    issue_description: &str,
    issue_url: Option<&str>,
) -> Result<Task, String> {
    let affected = conn
        .execute(
            "UPDATE tasks
             SET issue_summary = ?2,
                 issue_status = ?3,
                 issue_priority = ?4,
                 issue_type = ?5,
                 issue_assignee = ?6,
                 issue_description = ?7,
                 issue_url = ?8,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![
                id,
                issue_summary,
                issue_status,
                issue_priority,
                issue_type,
                issue_assignee,
                issue_description,
                issue_url,
            ],
        )
        .map_err(|e| e.to_string())?;

    if affected == 0 {
        return Err(format!("Task {id} not found"));
    }

    get_task(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Task {id} not found"))
}

/// Saves the linked Pull Request URL on a task.
pub fn update_task_pr_url(conn: &Connection, id: i64, pr_url: &str) -> Result<Task, String> {
    let affected = conn
        .execute(
            "UPDATE tasks
             SET pr_url = ?2,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![id, pr_url],
        )
        .map_err(|e| e.to_string())?;

    if affected == 0 {
        return Err(format!("Task {id} not found"));
    }

    get_task(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Task {id} not found"))
}

/// Archives a task by ID (irreversible) and clears its worktree metadata.
pub fn archive_task(conn: &Connection, id: i64) -> Result<Task, String> {
    let affected = conn
        .execute(
            "UPDATE tasks
             SET archived_at = COALESCE(archived_at, strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
                 worktree_name = '',
                 worktree_path = '',
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![id],
        )
        .map_err(|e| e.to_string())?;

    if affected == 0 {
        return Err(format!("Task {id} not found"));
    }

    get_task(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Task {id} not found"))
}

/// Deletes a task by ID (including its execution steps, telemetry, and PR status cache).
pub fn delete_task(conn: &Connection, id: i64) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM pr_status_cache WHERE task_id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM step_telemetry WHERE task_id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM task_steps WHERE task_id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM tasks WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{
        CreatePullRequestStepConfig, WorkflowStepInput, add_project, create_workflow, init_schema,
        list_projects, remove_project,
    };
    use std::fs;

    #[test]
    fn test_task_crud_and_project_remove_guard() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("my-repo");
        fs::create_dir_all(&repo).unwrap();
        let project = add_project(&conn, repo.to_str().unwrap()).unwrap();

        let task = create_task(
            &conn,
            &NewTask {
                project_id: project.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-42",
                issue_summary: "Make app task-centered",
                issue_status: Some("In Progress"),
                issue_priority: Some("High"),
                issue_type: Some("Story"),
                issue_assignee: Some("Ada"),
                issue_description: "Full description",
                issue_url: Some("https://acme.atlassian.net/browse/SF-42"),
                worktree_name: "SF-42-make-app-task-centered",
                worktree_path: "/tmp/worktrees/my-repo/SF-42-make-app-task-centered",
                additional_context: None,
            },
        )
        .unwrap();

        assert_eq!(task.issue_key, "SF-42");
        assert_eq!(task.project_name, "my-repo");
        assert!(task.additional_context.is_none());
        assert_eq!(list_tasks(&conn).unwrap().len(), 1);

        // Cannot remove project while a task references it.
        let err = remove_project(&conn, project.id).unwrap_err();
        assert!(err.contains("task(s)"));

        let updated = update_task_issue(
            &conn,
            task.id,
            "Make app task-centered (updated)",
            Some("Done"),
            Some("Medium"),
            Some("Story"),
            Some("Ada"),
            "Updated description",
            Some("https://acme.atlassian.net/browse/SF-42"),
        )
        .unwrap();
        assert_eq!(updated.issue_status.as_deref(), Some("Done"));

        delete_task(&conn, task.id).unwrap();
        assert!(list_tasks(&conn).unwrap().is_empty());

        remove_project(&conn, project.id).unwrap();
        assert!(list_projects(&conn).unwrap().is_empty());
    }

    #[test]
    fn test_create_pull_request_step_and_task_pr_url() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("repo");
        fs::create_dir_all(&proj_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let project = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        let wf = create_workflow(
            &conn,
            project.id,
            "PR Flow",
            true,
            "feat/{key}-{title}",
            Some("main"),
            &[WorkflowStepInput {
                step_type: "create_pull_request".to_string(),
                label: Some("Open PR".to_string()),
                command: String::new(),
                config: None,
                github_config: None,
                commit_push_config: None,
                create_pr_config: Some(CreatePullRequestStepConfig {
                    template_path: None,
                    custom_template: "## Summary\n{summary}\n{issue_key}".to_string(),
                    prompt: "Write PR".to_string(),
                    agent: "local".to_string(),
                    model: Some("qwen3-4b-instruct-2507".to_string()),
                    effort: None,
                    base_branch: Some("main".to_string()),
                    draft: true,
                    review_sub_workflow: Vec::new(),
                }),
                js_script_config: None,
                js_install_config: None,
                slack_notification: None,
                issue_update: None,
            }],
        )
        .unwrap();

        assert_eq!(wf.steps.len(), 1);
        assert_eq!(wf.steps[0].step_type, "create_pull_request");
        let cfg = wf.steps[0].create_pr_config.as_ref().unwrap();
        assert!(cfg.draft);
        assert_eq!(cfg.base_branch.as_deref(), Some("main"));
        assert!(cfg.template_path.is_none());

        let task = create_task(
            &conn,
            &NewTask {
                project_id: project.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-99",
                issue_summary: "Add PR step",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: Some("https://example.atlassian.net/browse/SF-99"),
                worktree_name: "sf-99",
                worktree_path: "/tmp/wt/sf-99",
                additional_context: None,
            },
        )
        .unwrap();
        assert!(task.pr_url.is_none());

        let updated =
            update_task_pr_url(&conn, task.id, "https://github.com/org/repo/pull/42").unwrap();
        assert_eq!(
            updated.pr_url.as_deref(),
            Some("https://github.com/org/repo/pull/42")
        );
    }

    #[test]
    fn test_create_task_persists_and_normalizes_additional_context() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("repo");
        fs::create_dir_all(&proj_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();

        let make_task = |key: &str, wt: &str, ctx: Option<&str>| {
            create_task(
                &conn,
                &NewTask {
                    project_id: project.id,
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: key,
                    issue_summary: "Context test",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: wt,
                    worktree_path: "/tmp/wt",
                    additional_context: ctx,
                },
            )
            .unwrap()
        };

        let with_ctx = make_task(
            "SF-1",
            "wt-1",
            Some("  Use feature flag X\nKeep tests green  "),
        );
        assert_eq!(
            with_ctx.additional_context.as_deref(),
            Some("Use feature flag X\nKeep tests green")
        );
        let reloaded = get_task(&conn, with_ctx.id).unwrap().unwrap();
        assert_eq!(
            reloaded.additional_context.as_deref(),
            Some("Use feature flag X\nKeep tests green")
        );

        let with_blank = make_task("SF-2", "wt-2", Some("   \n\t  "));
        assert!(with_blank.additional_context.is_none());

        let with_none = make_task("SF-3", "wt-3", None);
        assert!(with_none.additional_context.is_none());
    }
}
