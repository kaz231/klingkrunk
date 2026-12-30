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
    pub base_branch: Option<String>,
    pub additional_context: Option<String>,
    pub pr_url: Option<String>,
    pub archived_at: Option<String>,
    pub updated_at: String,
    pub created_at: String,
    pub has_in_progress_step: bool,
    pub latest_execution_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ArchivedProjectTask {
    pub id: i64,
    pub project_id: i64,
    pub issue_provider: String,
    pub issue_key: String,
    pub issue_summary: String,
    pub issue_url: Option<String>,
    pub pr_url: Option<String>,
    pub archived_at: String,
    pub elapsed_seconds: Option<i64>,
    pub total_cost_usd: f64,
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
    pub base_branch: Option<&'a str>,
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
        base_branch: row.get(16)?,
        additional_context: row.get(17)?,
        pr_url: row.get(18)?,
        archived_at: row.get(19)?,
        updated_at: row.get(20)?,
        created_at: row.get(21)?,
        has_in_progress_step: row.get(22)?,
        latest_execution_at: row.get(23)?,
    })
}

const TASK_SELECT_SQL: &str = "SELECT t.id, t.project_id, p.name, p.path,
            t.issue_provider, t.issue_repo, t.issue_key, t.issue_summary, t.issue_status, t.issue_priority,
            t.issue_type, t.issue_assignee, t.issue_description, t.issue_url,
            t.worktree_name, t.worktree_path, t.base_branch, t.additional_context, t.pr_url, t.archived_at, t.updated_at, t.created_at,
            EXISTS(SELECT 1 FROM task_steps ts WHERE ts.task_id = t.id AND ts.status = 'in_progress'),
            (SELECT MAX(COALESCE(ts.completed_at, ts.started_at, ts.created_at)) FROM task_steps ts WHERE ts.task_id = t.id)
     FROM tasks t
     JOIN projects p ON p.id = t.project_id";

/// Returns all tasks ordered by most recently updated first.
pub fn list_tasks(conn: &Connection) -> Result<Vec<Task>, rusqlite::Error> {
    let sql = format!("{TASK_SELECT_SQL} ORDER BY t.updated_at DESC, t.id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], row_to_task)?;
    rows.collect()
}

fn map_archived_project_task_row(
    row: &rusqlite::Row<'_>,
) -> Result<ArchivedProjectTask, rusqlite::Error> {
    Ok(ArchivedProjectTask {
        id: row.get(0)?,
        project_id: row.get(1)?,
        issue_provider: row.get(2)?,
        issue_key: row.get(3)?,
        issue_summary: row.get(4)?,
        issue_url: row.get(5)?,
        pr_url: row.get(6)?,
        archived_at: row.get(7)?,
        elapsed_seconds: row.get(8)?,
        total_cost_usd: row.get(9)?,
    })
}

/// Returns archived tasks for a project ordered newest-to-oldest by `archived_at`,
/// aggregating step duration sums and total `step_telemetry.cost_usd`.
pub fn list_project_archived_tasks(
    conn: &Connection,
    project_id: i64,
) -> Result<Vec<ArchivedProjectTask>, rusqlite::Error> {
    let mut stmt = conn.prepare(
        "SELECT
             t.id,
             t.project_id,
             t.issue_provider,
             t.issue_key,
             t.issue_summary,
             t.issue_url,
             t.pr_url,
             t.archived_at,
             (
                 SELECT SUM(
                     CASE
                         WHEN ts.started_at IS NOT NULL
                          AND ts.completed_at IS NOT NULL
                          AND unixepoch(ts.started_at) IS NOT NULL
                          AND unixepoch(ts.completed_at) IS NOT NULL
                         THEN MAX(0, CAST(ROUND((julianday(ts.completed_at) - julianday(ts.started_at)) * 86400.0) AS INTEGER))
                         ELSE NULL
                     END
                 )
                 FROM task_steps ts
                 WHERE ts.task_id = t.id
             ) AS elapsed_seconds,
             COALESCE(
                 (
                     SELECT SUM(CASE WHEN st.cost_usd > 0 THEN st.cost_usd ELSE 0.0 END)
                     FROM step_telemetry st
                     WHERE st.task_id = t.id
                 ),
                 0.0
             ) AS total_cost_usd
         FROM tasks t
         WHERE t.project_id = ?1
           AND t.archived_at IS NOT NULL
           AND TRIM(t.archived_at) != ''
         ORDER BY COALESCE(julianday(t.archived_at), 0.0) DESC, t.archived_at DESC, t.id DESC",
    )?;
    let rows = stmt.query_map(params![project_id], map_archived_project_task_row)?;
    rows.collect()
}

/// Fetches a single task by ID.
pub fn get_task(conn: &Connection, id: i64) -> Result<Option<Task>, rusqlite::Error> {
    let sql = format!("{TASK_SELECT_SQL} WHERE t.id = ?1");
    conn.query_row(&sql, params![id], row_to_task).optional()
}

/// Inserts a new task and returns the hydrated Task record.
pub fn create_task(conn: &Connection, input: &NewTask<'_>) -> Result<Task, String> {
    let base_branch = crate::text::trim_non_empty(input.base_branch);
    let additional_context = crate::text::trim_non_empty(input.additional_context);
    conn.execute(
        "INSERT INTO tasks (
            project_id, issue_provider, issue_repo, issue_key, issue_summary, issue_status, issue_priority,
            issue_type, issue_assignee, issue_description, issue_url,
            worktree_name, worktree_path, base_branch, additional_context
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)",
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
            base_branch.as_deref(),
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

/// Deletes a task by ID (including its blackboard, execution steps, telemetry, and PR status cache).
pub fn delete_task(conn: &Connection, id: i64) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "DELETE FROM task_blackboards WHERE task_id = ?1",
        params![id],
    )
    .map_err(|e| e.to_string())?;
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
    use crate::db::init_schema;
    use crate::domains::projects::{add_project, list_projects, remove_project};
    use crate::domains::workflows::{
        CreatePullRequestStepConfig, STEP_TYPE_CREATE_PULL_REQUEST, WorkflowGraphInput,
        WorkflowNodeInput, WorkflowNodeType, create_workflow,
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
                base_branch: None,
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
            &WorkflowGraphInput::from_linear_nodes(vec![WorkflowNodeInput {
                node_key: "open_pr".to_string(),
                node_type: STEP_TYPE_CREATE_PULL_REQUEST.to_string(),
                label: Some("Open PR".to_string()),
                create_pr_config: Some(CreatePullRequestStepConfig {
                    template_path: None,
                    custom_template: "## Summary\n{summary}\n{issue_key}".to_string(),
                    prompt: "Write PR".to_string(),
                    agent: "local".to_string(),
                    model: Some("qwen3-4b-instruct-2507".to_string()),
                    effort: None,
                    base_branch: Some("main".to_string()),
                    draft: true,
                }),
                ..WorkflowNodeInput::default()
            }]),
        )
        .unwrap();

        assert_eq!(wf.nodes.len(), 3);
        assert_eq!(wf.nodes[1].node_type, WorkflowNodeType::CreatePullRequest);
        let cfg = wf.nodes[1].create_pr_config.as_ref().unwrap();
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
                base_branch: None,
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
                    base_branch: None,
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

    #[test]
    fn test_list_project_archived_tasks_filters_sorts_and_aggregates() {
        let base = crate::test_support::tempdir().unwrap();
        let repo_a = base.path().join("repo-a");
        let repo_b = base.path().join("repo-b");
        fs::create_dir_all(&repo_a).unwrap();
        fs::create_dir_all(&repo_b).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let project_a = add_project(&conn, repo_a.to_str().unwrap()).unwrap();
        let project_b = add_project(&conn, repo_b.to_str().unwrap()).unwrap();

        assert!(
            list_project_archived_tasks(&conn, project_a.id)
                .unwrap()
                .is_empty()
        );

        let create = |project_id: i64,
                      key: &str,
                      summary: &str,
                      issue_url: Option<&str>,
                      pr_url: Option<&str>| {
            let task = create_task(
                &conn,
                &NewTask {
                    project_id,
                    issue_provider: "jira",
                    issue_repo: None,
                    issue_key: key,
                    issue_summary: summary,
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url,
                    worktree_name: &format!("wt-{key}"),
                    worktree_path: &format!("/tmp/wt/{key}"),
                    base_branch: None,
                    additional_context: None,
                },
            )
            .unwrap();
            if let Some(pr) = pr_url {
                update_task_pr_url(&conn, task.id, pr).unwrap()
            } else {
                task
            }
        };

        // Active task in project A must be excluded
        let _active_a = create(
            project_a.id,
            "SF-ACTIVE",
            "Active task",
            Some("https://acme.atlassian.net/browse/SF-ACTIVE"),
            None,
        );

        // Archived task in project B must be excluded from project A query
        let archived_b = create(
            project_b.id,
            "OTHER-1",
            "Other project archived task",
            None,
            None,
        );
        archive_task(&conn, archived_b.id).unwrap();

        // Older archived task in project A: multiple steps + multiple telemetry rows (checks no join multiplication)
        let older = create(
            project_a.id,
            "SF-10",
            "Older archived issue",
            Some("https://acme.atlassian.net/browse/SF-10"),
            Some("https://github.com/acme/repo-a/pull/10"),
        );
        archive_task(&conn, older.id).unwrap();
        conn.execute(
            "UPDATE tasks SET archived_at = ?2 WHERE id = ?1",
            params![older.id, "2026-11-28T08:00:00Z"],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO task_steps (task_id, step_key, step_type, title, status, started_at, completed_at)
             VALUES (?1, 's1', 'script', 'Setup', 'completed', '2026-11-28T07:00:00Z', '2026-11-28T07:00:45Z'),
                    (?1, 's2', 'ai_agent', 'Implement', 'completed', '2026-11-28T07:01:00Z', '2026-11-28T07:02:15Z'),
                    (?1, 's3', 'script', 'Skipped', 'skipped', NULL, NULL),
                    (?1, 's4', 'script', 'Skewed', 'completed', '2026-11-28T07:05:00Z', '2026-11-28T07:04:00Z')",
            params![older.id],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO step_telemetry (task_id, step_key, cost_usd)
             VALUES (?1, 's1', 0.125),
                    (?1, 's2', 0.375),
                    (?1, 's3', -1.0)",
            params![older.id],
        )
        .unwrap();

        // Newer archived task in project A: missing optional fields, zero cost, missing step timestamps
        let newer = create(project_a.id, "SF-20", "Newer archived issue", None, None);
        archive_task(&conn, newer.id).unwrap();
        conn.execute(
            "UPDATE tasks SET archived_at = ?2 WHERE id = ?1",
            params![newer.id, "2026-11-28T11:30:00Z"],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO task_steps (task_id, step_key, step_type, title, status, started_at, completed_at)
             VALUES (?1, 's1', 'script', 'Pending', 'pending', '2026-11-28T11:00:00Z', NULL)",
            params![newer.id],
        )
        .unwrap();

        let results = list_project_archived_tasks(&conn, project_a.id).unwrap();
        assert_eq!(results.len(), 2);

        assert_eq!(results[0].id, newer.id);
        assert_eq!(results[0].issue_key, "SF-20");
        assert_eq!(results[0].issue_summary, "Newer archived issue");
        assert!(results[0].issue_url.is_none());
        assert!(results[0].pr_url.is_none());
        assert_eq!(results[0].archived_at, "2026-11-28T11:30:00Z");
        assert_eq!(results[0].elapsed_seconds, None);
        assert!((results[0].total_cost_usd - 0.0).abs() < f64::EPSILON);

        assert_eq!(results[1].id, older.id);
        assert_eq!(results[1].issue_key, "SF-10");
        assert_eq!(
            results[1].issue_url.as_deref(),
            Some("https://acme.atlassian.net/browse/SF-10")
        );
        assert_eq!(
            results[1].pr_url.as_deref(),
            Some("https://github.com/acme/repo-a/pull/10")
        );
        assert_eq!(results[1].archived_at, "2026-11-28T08:00:00Z");
        assert_eq!(results[1].elapsed_seconds, Some(120));
        assert!((results[1].total_cost_usd - 0.5).abs() < 1e-9);

        let project_b_results = list_project_archived_tasks(&conn, project_b.id).unwrap();
        assert_eq!(project_b_results.len(), 1);
        assert_eq!(project_b_results[0].id, archived_b.id);
    }

    #[test]
    fn test_task_latest_execution_at_tracks_steps() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let base = crate::test_support::tempdir().unwrap();
        let repo = base.path().join("exec-repo");
        fs::create_dir_all(&repo).unwrap();
        let project = add_project(&conn, repo.to_str().unwrap()).unwrap();

        let task = create_task(
            &conn,
            &NewTask {
                project_id: project.id,
                issue_provider: "jira",
                issue_repo: None,
                issue_key: "SF-50",
                issue_summary: "Track execution timestamp",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "feat-sf-50",
                worktree_path: "/tmp/wt-sf-50",
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        assert_eq!(task.latest_execution_at, None);

        conn.execute(
            "INSERT INTO task_steps (task_id, step_key, step_type, title, status, started_at, completed_at, created_at)
             VALUES (?1, 's1', 'script', 'Setup', 'completed', '2026-11-28T10:00:00Z', '2026-11-28T10:01:00Z', '2026-11-28T09:59:00Z'),
                    (?1, 's2', 'ai_agent', 'Implement', 'in_progress', '2026-11-28T10:05:00Z', NULL, '2026-11-28T10:01:00Z')",
            params![task.id],
        )
        .unwrap();

        let loaded = get_task(&conn, task.id).unwrap().unwrap();
        assert_eq!(
            loaded.latest_execution_at.as_deref(),
            Some("2026-11-28T10:05:00Z")
        );
    }

    #[test]
    fn test_create_task_persists_and_normalizes_base_branch_and_reads_legacy_null() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("repo-base");
        fs::create_dir_all(&proj_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();

        let make_task = |key: &str, wt: &str, base_branch: Option<&str>| {
            create_task(
                &conn,
                &NewTask {
                    project_id: project.id,
                    issue_provider: "github",
                    issue_repo: Some("acme/web"),
                    issue_key: key,
                    issue_summary: "Base branch test",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: wt,
                    worktree_path: "/tmp/wt",
                    base_branch,
                    additional_context: None,
                },
            )
            .unwrap()
        };

        let with_origin = make_task("#1", "wt-1", Some("  origin/release/v1  "));
        assert_eq!(
            with_origin.base_branch.as_deref(),
            Some("origin/release/v1")
        );
        let reloaded = get_task(&conn, with_origin.id).unwrap().unwrap();
        assert_eq!(reloaded.base_branch.as_deref(), Some("origin/release/v1"));

        let with_blank = make_task("#2", "wt-2", Some("   \t  "));
        assert!(with_blank.base_branch.is_none());

        let with_none = make_task("#3", "wt-3", None);
        assert!(with_none.base_branch.is_none());

        // Legacy row inserted without base_branch reads back with None.
        conn.execute(
            "INSERT INTO tasks (project_id, issue_provider, issue_key, issue_summary, worktree_name, worktree_path)
             VALUES (?1, 'jira', 'LEG-99', 'Legacy row', 'wt-leg', '/tmp/wt-leg')",
            params![project.id],
        )
        .unwrap();
        let legacy_id = conn.last_insert_rowid();
        let legacy = get_task(&conn, legacy_id).unwrap().unwrap();
        assert!(legacy.base_branch.is_none());
    }
}
