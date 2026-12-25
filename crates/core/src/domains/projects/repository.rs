use crate::domains::agents::{AGENT_ID_CLAUDE, CodingAgentId};
use crate::domains::connectors::get_connector;
use crate::domains::issues::{ISSUE_HOSTING_GITHUB, ISSUE_HOSTING_JIRA, IssueHosting};
use crate::domains::workflows::get_workflow;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::path::Path;

pub const DEFAULT_ORCHESTRATOR_AGENT_ID: &str = AGENT_ID_CLAUDE;
pub const DEFAULT_ORCHESTRATOR_MODEL: &str = "sonnet";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Project {
    pub id: i64,
    pub name: String,
    pub path: String,
    pub issue_source: String,
    pub jira_jql: Option<String>,
    pub github_connector_id: Option<String>,
    pub slack_connector_id: Option<String>,
    pub orchestrator_agent_id: String,
    pub orchestrator_model: String,
    pub orchestrator_workflow_id: Option<i64>,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ProjectNote {
    pub id: i64,
    pub project_id: i64,
    pub content: String,
    pub updated_at: String,
    pub created_at: String,
}

const PROJECT_COLUMNS_SQL: &str = "id, name, path, issue_source, jira_jql, github_connector_id, slack_connector_id, orchestrator_agent_id, orchestrator_model, orchestrator_workflow_id, updated_at, created_at";
const PROJECT_NOTE_COLUMNS_SQL: &str = "id, project_id, content, updated_at, created_at";

fn row_to_project_note(row: &rusqlite::Row<'_>) -> Result<ProjectNote, rusqlite::Error> {
    Ok(ProjectNote {
        id: row.get(0)?,
        project_id: row.get(1)?,
        content: row.get(2)?,
        updated_at: row.get(3)?,
        created_at: row.get(4)?,
    })
}

fn row_to_project(row: &rusqlite::Row<'_>) -> Result<Project, rusqlite::Error> {
    Ok(Project {
        id: row.get(0)?,
        name: row.get(1)?,
        path: row.get(2)?,
        issue_source: row.get(3)?,
        jira_jql: row.get(4)?,
        github_connector_id: row.get(5)?,
        slack_connector_id: row.get(6)?,
        orchestrator_agent_id: row.get(7)?,
        orchestrator_model: row.get(8)?,
        orchestrator_workflow_id: row.get(9)?,
        updated_at: row.get(10)?,
        created_at: row.get(11)?,
    })
}

/// Validated, trimmed non-empty project display name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ProjectName(String);

impl ProjectName {
    /// Trims surrounding whitespace and rejects empty or whitespace-only values.
    pub fn parse(raw: &str) -> Result<Self, String> {
        crate::text::trim_non_empty(Some(raw))
            .map(Self)
            .ok_or_else(|| "Project name cannot be empty".to_string())
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Validates that `issue_source` is either `"jira"` or `"github"`.
pub fn validate_issue_source(issue_source: &str) -> Result<IssueHosting, String> {
    match issue_source {
        ISSUE_HOSTING_JIRA => Ok(IssueHosting::Jira),
        ISSUE_HOSTING_GITHUB => Ok(IssueHosting::Github),
        _ => Err(format!(
            "Invalid issue source '{issue_source}'; expected '{ISSUE_HOSTING_JIRA}' or '{ISSUE_HOSTING_GITHUB}'"
        )),
    }
}

/// Returns all projects ordered by most recently updated first.
pub fn list_projects(conn: &Connection) -> Result<Vec<Project>, rusqlite::Error> {
    let sql =
        format!("SELECT {PROJECT_COLUMNS_SQL} FROM projects ORDER BY updated_at DESC, id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], row_to_project)?;
    rows.collect()
}

/// Validates that `folder_path` exists and is a directory without touching SQLite.
pub fn validate_project_folder(folder_path: &str) -> Result<(), String> {
    let path = Path::new(folder_path);
    if !path.exists() {
        return Err(format!("Path does not exist: {folder_path}"));
    }
    if !path.is_dir() {
        return Err(format!("Path is not a directory: {folder_path}"));
    }
    Ok(())
}

/// Inserts or updates a validated project directory in SQLite.
pub fn insert_or_update_project(conn: &Connection, folder_path: &str) -> Result<Project, String> {
    let path = Path::new(folder_path);
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(folder_path);

    let sql = format!(
        "INSERT INTO projects (name, path)
         VALUES (?1, ?2)
         ON CONFLICT(path) DO UPDATE SET
             name = excluded.name,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         RETURNING {PROJECT_COLUMNS_SQL}"
    );
    conn.query_row(&sql, params![name, folder_path], row_to_project)
        .map_err(|e| e.to_string())
}

/// Validates that `folder_path` exists and is a directory, then inserts or updates it in SQLite.
#[cfg_attr(not(test), allow(dead_code))]
pub fn add_project(conn: &Connection, folder_path: &str) -> Result<Project, String> {
    validate_project_folder(folder_path)?;
    insert_or_update_project(conn, folder_path)
}

/// Fetches a project by ID.
pub fn get_project(conn: &Connection, id: i64) -> Result<Option<Project>, rusqlite::Error> {
    let sql = format!("SELECT {PROJECT_COLUMNS_SQL} FROM projects WHERE id = ?1");
    conn.query_row(&sql, params![id], row_to_project).optional()
}

/// Trims and updates `projects.name` and `updated_at` for `project_id` without modifying disk paths.
pub fn rename_project(conn: &Connection, project_id: i64, name: &str) -> Result<Project, String> {
    let validated = ProjectName::parse(name)?;
    let changed = conn
        .execute(
            "UPDATE projects
             SET name = ?2,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![project_id, validated.as_str()],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("Project {project_id} not found"));
    }
    get_project(conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))
}

/// Validates and updates the configured issue source (`"jira"` or `"github"`) for a project.
pub fn set_project_issue_source(
    conn: &Connection,
    project_id: i64,
    issue_source: &str,
) -> Result<Project, String> {
    let validated = validate_issue_source(issue_source)?;
    let changed = conn
        .execute(
            "UPDATE projects
             SET issue_source = ?2,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![project_id, validated.as_str()],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("Project {project_id} not found"));
    }
    get_project(conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))
}

/// Normalizes and updates the configured base Jira JQL query for a project.
pub fn set_project_jira_jql(
    conn: &Connection,
    project_id: i64,
    jira_jql: Option<&str>,
) -> Result<Project, String> {
    let normalized = crate::text::trim_non_empty(jira_jql);
    let changed = conn
        .execute(
            "UPDATE projects
             SET jira_jql = ?2,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![project_id, normalized],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("Project {project_id} not found"));
    }
    get_project(conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))
}

/// Assigns (or clears) the GitHub connector ID for a project.
pub fn set_project_github_connector(
    conn: &Connection,
    project_id: i64,
    connector_id: Option<&str>,
) -> Result<Project, String> {
    if let Some(cid) = connector_id {
        let connector = get_connector(conn, cid)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("GitHub account '{cid}' not found"))?;
        if connector.provider != "github" {
            return Err(format!("Connector '{cid}' is not a GitHub account"));
        }
    }

    let changed = conn
        .execute(
            "UPDATE projects
             SET github_connector_id = ?2,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![project_id, connector_id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("Project {project_id} not found"));
    }
    get_project(conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))
}

/// Updates the persisted orchestrator AI agent, model, and workflow configuration for a project.
pub fn set_project_orchestrator_settings(
    conn: &Connection,
    project_id: i64,
    agent_id: &str,
    model: &str,
    workflow_id: Option<i64>,
) -> Result<Project, String> {
    let trimmed_agent = agent_id.trim();
    let normalized_agent = if trimmed_agent.is_empty() {
        String::new()
    } else {
        let parsed = CodingAgentId::parse(trimmed_agent)
            .ok_or_else(|| format!("Unsupported AI agent '{trimmed_agent}'"))?;
        parsed.as_str().to_string()
    };
    let normalized_model = model.trim().to_string();

    if let Some(wf_id) = workflow_id {
        let wf = get_workflow(conn, wf_id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Workflow {wf_id} not found"))?;
        if wf.project_id != project_id {
            return Err("Selected workflow does not belong to this project".to_string());
        }
    }

    let changed = conn
        .execute(
            "UPDATE projects
             SET orchestrator_agent_id = ?2,
                 orchestrator_model = ?3,
                 orchestrator_workflow_id = ?4,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![project_id, normalized_agent, normalized_model, workflow_id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("Project {project_id} not found"));
    }
    get_project(conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))
}

/// Counts how many projects currently reference the given GitHub connector ID.
pub fn count_projects_using_github_connector(
    conn: &Connection,
    connector_id: &str,
) -> Result<i64, rusqlite::Error> {
    conn.query_row(
        "SELECT COUNT(*) FROM projects WHERE github_connector_id = ?1",
        params![connector_id],
        |row| row.get(0),
    )
}

/// Clears `github_connector_id` on all projects referencing the given connector ID.
pub fn clear_github_connector_from_projects(
    conn: &Connection,
    connector_id: &str,
) -> Result<usize, rusqlite::Error> {
    conn.execute(
        "UPDATE projects
         SET github_connector_id = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE github_connector_id = ?1",
        params![connector_id],
    )
}

/// Assigns (or clears) the Slack connector ID for a project.
pub fn set_project_slack_connector(
    conn: &Connection,
    project_id: i64,
    connector_id: Option<&str>,
) -> Result<Project, String> {
    if let Some(cid) = connector_id {
        let connector = get_connector(conn, cid)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| format!("Slack workspace '{cid}' not found."))?;
        if connector.provider != "slack" {
            return Err(format!("Connector '{cid}' is not a Slack workspace."));
        }
    }

    let changed = conn
        .execute(
            "UPDATE projects
             SET slack_connector_id = ?2,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![project_id, connector_id],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("Project {project_id} not found."));
    }
    get_project(conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found."))
}

/// Counts how many projects currently reference the given Slack connector ID.
pub fn count_projects_using_slack_connector(
    conn: &Connection,
    connector_id: &str,
) -> Result<i64, rusqlite::Error> {
    conn.query_row(
        "SELECT COUNT(*) FROM projects WHERE slack_connector_id = ?1",
        params![connector_id],
        |row| row.get(0),
    )
}

/// Clears `slack_connector_id` on all projects referencing the given connector ID.
pub fn clear_slack_connector_from_projects(
    conn: &Connection,
    connector_id: &str,
) -> Result<usize, rusqlite::Error> {
    conn.execute(
        "UPDATE projects
         SET slack_connector_id = NULL,
             updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
         WHERE slack_connector_id = ?1",
        params![connector_id],
    )
}

/// Removes a project if no tasks currently reference it.
pub fn remove_project(conn: &Connection, id: i64) -> Result<(), String> {
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    let task_count: i64 = tx
        .query_row(
            "SELECT COUNT(*) FROM tasks WHERE project_id = ?1",
            params![id],
            |row| row.get(0),
        )
        .map_err(|e| e.to_string())?;
    if task_count > 0 {
        return Err(format!(
            "Cannot remove project while {task_count} task(s) still reference it. Delete those tasks first."
        ));
    }

    tx.execute(
        "DELETE FROM workflow_steps WHERE workflow_id IN (SELECT id FROM workflows WHERE project_id = ?1)",
        params![id],
    )
    .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM workflows WHERE project_id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM projects WHERE id = ?1", params![id])
        .map_err(|e| e.to_string())?;
    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

/// Lists all notes belonging to `project_id`, ordered by most recently updated first.
pub fn list_project_notes(
    conn: &Connection,
    project_id: i64,
) -> Result<Vec<ProjectNote>, rusqlite::Error> {
    let sql = format!(
        "SELECT {PROJECT_NOTE_COLUMNS_SQL}
         FROM project_notes
         WHERE project_id = ?1
         ORDER BY updated_at DESC, id DESC"
    );
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map(params![project_id], row_to_project_note)?;
    rows.collect()
}

/// Fetches a project note by ID.
pub fn get_project_note(
    conn: &Connection,
    note_id: i64,
) -> Result<Option<ProjectNote>, rusqlite::Error> {
    let sql = format!("SELECT {PROJECT_NOTE_COLUMNS_SQL} FROM project_notes WHERE id = ?1");
    conn.query_row(&sql, params![note_id], row_to_project_note)
        .optional()
}

/// Creates a plain-text Markdown note for `project_id` (empty content is allowed).
pub fn create_project_note(
    conn: &Connection,
    project_id: i64,
    content: &str,
) -> Result<ProjectNote, String> {
    get_project(conn, project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {project_id} not found"))?;
    let sql = format!(
        "WITH ts(now) AS (SELECT strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
         INSERT INTO project_notes (project_id, content, updated_at, created_at)
         SELECT ?1, ?2, ts.now, ts.now
         FROM ts
         RETURNING {PROJECT_NOTE_COLUMNS_SQL}"
    );
    conn.query_row(&sql, params![project_id, content], row_to_project_note)
        .map_err(|e| e.to_string())
}

/// Updates the content and `updated_at` timestamp of an existing project note (empty content is allowed).
pub fn update_project_note(
    conn: &Connection,
    note_id: i64,
    content: &str,
) -> Result<ProjectNote, String> {
    let sql = format!(
        "UPDATE project_notes
         SET content = ?2,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1
         RETURNING {PROJECT_NOTE_COLUMNS_SQL}"
    );
    conn.query_row(&sql, params![note_id, content], row_to_project_note)
        .optional()
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Note {note_id} not found"))
}

/// Deletes a project note by ID.
pub fn delete_project_note(conn: &Connection, note_id: i64) -> Result<(), String> {
    let deleted = conn
        .execute("DELETE FROM project_notes WHERE id = ?1", params![note_id])
        .map_err(|e| e.to_string())?;
    if deleted == 0 {
        return Err(format!("Note {note_id} not found"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::connectors::{
        ConnectorRecord, list_connectors_by_provider, upsert_connector,
    };
    use std::fs;

    fn make_connector_record(id: &str, provider: &str) -> ConnectorRecord {
        ConnectorRecord {
            id: id.to_string(),
            provider: provider.to_string(),
            endpoint: "https://example.com/mcp".to_string(),
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("tok".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: None,
            account_name: Some("Tester".to_string()),
            account_email: None,
            account_id: None,
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        }
    }

    #[test]
    fn test_add_and_list_projects() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        assert!(list_projects(&conn).unwrap().is_empty());

        let base = crate::test_support::tempdir().unwrap();
        let alpha = base.path().join("alpha-app");
        let beta = base.path().join("beta-lib");
        fs::create_dir_all(&alpha).unwrap();
        fs::create_dir_all(&beta).unwrap();

        let alpha_str = alpha.to_str().unwrap();
        let beta_str = beta.to_str().unwrap();

        let first = add_project(&conn, alpha_str).unwrap();
        assert_eq!(first.name, "alpha-app");
        assert_eq!(first.path, alpha_str);
        assert_eq!(first.issue_source, ISSUE_HOSTING_JIRA);

        let second = add_project(&conn, beta_str).unwrap();
        assert_eq!(second.name, "beta-lib");

        let list = list_projects(&conn).unwrap();
        assert_eq!(list.len(), 2);

        // Re-adding existing path updates rather than duplicating.
        let again = add_project(&conn, alpha_str).unwrap();
        assert_eq!(again.id, first.id);
        assert_eq!(list_projects(&conn).unwrap().len(), 2);
    }

    #[test]
    fn test_add_project_rejects_missing_or_non_dir_path() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let base = crate::test_support::tempdir().unwrap();
        let missing = base.path().join("does-not-exist");
        let err = add_project(&conn, missing.to_str().unwrap()).unwrap_err();
        assert!(err.contains("does not exist"));

        let file_path = base.path().join("file.txt");
        fs::write(&file_path, "hello").unwrap();
        let err = add_project(&conn, file_path.to_str().unwrap()).unwrap_err();
        assert!(err.contains("not a directory"));

        assert!(list_projects(&conn).unwrap().is_empty());
    }

    #[test]
    fn test_github_multi_account_project_assignment() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let base = crate::test_support::tempdir().unwrap();
        let repo_a = base.path().join("repo-a");
        let repo_b = base.path().join("repo-b");
        fs::create_dir_all(&repo_a).unwrap();
        fs::create_dir_all(&repo_b).unwrap();

        let proj_a = add_project(&conn, repo_a.to_str().unwrap()).unwrap();
        let proj_b = add_project(&conn, repo_b.to_str().unwrap()).unwrap();
        assert_eq!(proj_a.github_connector_id, None);

        let gh1 = ConnectorRecord {
            id: "github:101".to_string(),
            provider: "github".to_string(),
            endpoint: "https://api.githubcopilot.com/mcp/".to_string(),
            client_id: Some("cid-1".to_string()),
            client_secret: None,
            access_token: Some("tok-1".to_string()),
            refresh_token: None,
            token_expires_at: None,
            scope: Some("repo workflow".to_string()),
            account_name: Some("@alice".to_string()),
            account_email: Some("alice@example.com".to_string()),
            account_id: Some("101".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            status: "connected".to_string(),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        let mut gh2 = gh1.clone();
        gh2.id = "github:202".to_string();
        gh2.account_name = Some("@bob".to_string());
        gh2.account_id = Some("202".to_string());

        upsert_connector(&conn, &gh1).unwrap();
        upsert_connector(&conn, &gh2).unwrap();

        let gh_accounts = list_connectors_by_provider(&conn, "github").unwrap();
        assert_eq!(gh_accounts.len(), 2);

        // Assign gh1 to both projects, then switch proj_b to gh2 (1 account per project)
        let updated_a = set_project_github_connector(&conn, proj_a.id, Some("github:101")).unwrap();
        assert_eq!(updated_a.github_connector_id.as_deref(), Some("github:101"));
        set_project_github_connector(&conn, proj_b.id, Some("github:101")).unwrap();
        assert_eq!(
            count_projects_using_github_connector(&conn, "github:101").unwrap(),
            2
        );

        let updated_b = set_project_github_connector(&conn, proj_b.id, Some("github:202")).unwrap();
        assert_eq!(updated_b.github_connector_id.as_deref(), Some("github:202"));
        assert_eq!(
            count_projects_using_github_connector(&conn, "github:101").unwrap(),
            1
        );

        // Clearing gh1 only affects proj_a
        let cleared = clear_github_connector_from_projects(&conn, "github:101").unwrap();
        assert_eq!(cleared, 1);
        assert_eq!(
            get_project(&conn, proj_a.id)
                .unwrap()
                .unwrap()
                .github_connector_id,
            None
        );
        assert_eq!(
            get_project(&conn, proj_b.id)
                .unwrap()
                .unwrap()
                .github_connector_id
                .as_deref(),
            Some("github:202")
        );
    }

    #[test]
    fn set_project_github_connector_rejects_invalid_connector_or_project() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();

        upsert_connector(&conn, &make_connector_record("atlassian-1", "atlassian")).unwrap();
        upsert_connector(&conn, &make_connector_record("gh-1", "github")).unwrap();

        let err_missing =
            set_project_github_connector(&conn, proj.id, Some("missing")).unwrap_err();
        assert!(err_missing.contains("not found"));

        let err_wrong_provider =
            set_project_github_connector(&conn, proj.id, Some("atlassian-1")).unwrap_err();
        assert!(err_wrong_provider.contains("not a GitHub account"));

        let err_no_proj = set_project_github_connector(&conn, 9999, Some("gh-1")).unwrap_err();
        assert!(err_no_proj.contains("not found"));

        let assigned = set_project_github_connector(&conn, proj.id, Some("gh-1")).unwrap();
        assert_eq!(assigned.github_connector_id.as_deref(), Some("gh-1"));

        let cleared = set_project_github_connector(&conn, proj.id, None).unwrap();
        assert_eq!(cleared.github_connector_id, None);
    }

    #[test]
    fn list_connectors_by_provider_and_slack_project_helpers() {
        let base = crate::test_support::tempdir().unwrap();
        let d1 = base.path().join("p1");
        let d2 = base.path().join("p2");
        fs::create_dir_all(&d1).unwrap();
        fs::create_dir_all(&d2).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let p1 = add_project(&conn, d1.to_str().unwrap()).unwrap();
        let p2 = add_project(&conn, d2.to_str().unwrap()).unwrap();

        upsert_connector(&conn, &make_connector_record("gh-1", "github")).unwrap();
        upsert_connector(&conn, &make_connector_record("sl-1", "slack")).unwrap();
        upsert_connector(&conn, &make_connector_record("sl-2", "slack")).unwrap();

        let slack_list = list_connectors_by_provider(&conn, "slack").unwrap();
        assert_eq!(slack_list.len(), 2);
        assert!(slack_list.iter().all(|c| c.provider == "slack"));

        set_project_slack_connector(&conn, p1.id, Some("sl-1")).unwrap();
        set_project_slack_connector(&conn, p2.id, Some("sl-1")).unwrap();
        assert_eq!(
            count_projects_using_slack_connector(&conn, "sl-1").unwrap(),
            2
        );

        let cleared = clear_slack_connector_from_projects(&conn, "sl-1").unwrap();
        assert_eq!(cleared, 2);
        assert_eq!(
            count_projects_using_slack_connector(&conn, "sl-1").unwrap(),
            0
        );
        assert_eq!(
            get_project(&conn, p1.id)
                .unwrap()
                .unwrap()
                .slack_connector_id,
            None
        );
        assert_eq!(
            get_project(&conn, p2.id)
                .unwrap()
                .unwrap()
                .slack_connector_id,
            None
        );
    }

    #[test]
    fn set_project_slack_connector_rejects_invalid_connector_or_project() {
        let base = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, base.path().to_str().unwrap()).unwrap();

        upsert_connector(&conn, &make_connector_record("github:101", "github")).unwrap();
        upsert_connector(&conn, &make_connector_record("atlassian:1", "atlassian")).unwrap();
        upsert_connector(&conn, &make_connector_record("slack:T1", "slack")).unwrap();

        let err_missing =
            set_project_slack_connector(&conn, proj.id, Some("slack:missing")).unwrap_err();
        assert!(err_missing.contains("not found"));

        let err_github =
            set_project_slack_connector(&conn, proj.id, Some("github:101")).unwrap_err();
        assert!(err_github.contains("not a Slack workspace"));

        let err_atlassian =
            set_project_slack_connector(&conn, proj.id, Some("atlassian:1")).unwrap_err();
        assert!(err_atlassian.contains("not a Slack workspace"));

        let err_no_proj = set_project_slack_connector(&conn, 9999, Some("slack:T1")).unwrap_err();
        assert!(err_no_proj.contains("not found"));

        let assigned = set_project_slack_connector(&conn, proj.id, Some("slack:T1")).unwrap();
        assert_eq!(assigned.slack_connector_id.as_deref(), Some("slack:T1"));

        let cleared = set_project_slack_connector(&conn, proj.id, None).unwrap();
        assert_eq!(cleared.slack_connector_id, None);
    }

    #[test]
    fn set_project_issue_source_updates_and_validates() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("issue-src-proj");
        fs::create_dir_all(&proj_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        assert_eq!(proj.issue_source, ISSUE_HOSTING_JIRA);

        let updated_gh = set_project_issue_source(&conn, proj.id, ISSUE_HOSTING_GITHUB).unwrap();
        assert_eq!(updated_gh.issue_source, ISSUE_HOSTING_GITHUB);
        assert_eq!(
            get_project(&conn, proj.id).unwrap().unwrap().issue_source,
            ISSUE_HOSTING_GITHUB
        );

        // Re-adding the same path preserves the saved issue_source.
        let readded = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        assert_eq!(readded.issue_source, ISSUE_HOSTING_GITHUB);

        let updated_jira = set_project_issue_source(&conn, proj.id, ISSUE_HOSTING_JIRA).unwrap();
        assert_eq!(updated_jira.issue_source, ISSUE_HOSTING_JIRA);

        for invalid in ["", "gitlab", "JIRA", " github ", "linear"] {
            let err = set_project_issue_source(&conn, proj.id, invalid).unwrap_err();
            assert!(
                err.contains("Invalid issue source"),
                "unexpected error for '{invalid}': {err}"
            );
        }
        assert_eq!(
            get_project(&conn, proj.id).unwrap().unwrap().issue_source,
            ISSUE_HOSTING_JIRA
        );

        let missing_err = set_project_issue_source(&conn, 9999, ISSUE_HOSTING_GITHUB).unwrap_err();
        assert!(missing_err.contains("not found"));
    }

    #[test]
    fn set_project_jira_jql_persists_trims_and_clears() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("jira-jql-proj");
        fs::create_dir_all(&proj_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let proj = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        assert_eq!(proj.jira_jql, None);

        let updated = set_project_jira_jql(
            &conn,
            proj.id,
            Some("  project = SF AND status != Done ORDER BY updated DESC  "),
        )
        .unwrap();
        assert_eq!(
            updated.jira_jql.as_deref(),
            Some("project = SF AND status != Done ORDER BY updated DESC")
        );
        assert_eq!(
            get_project(&conn, proj.id)
                .unwrap()
                .unwrap()
                .jira_jql
                .as_deref(),
            Some("project = SF AND status != Done ORDER BY updated DESC")
        );

        // Re-adding the same path preserves the saved jira_jql.
        let readded = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        assert_eq!(
            readded.jira_jql.as_deref(),
            Some("project = SF AND status != Done ORDER BY updated DESC")
        );

        // Whitespace-only or None clears jira_jql back to None.
        let cleared_ws = set_project_jira_jql(&conn, proj.id, Some("   ")).unwrap();
        assert_eq!(cleared_ws.jira_jql, None);
        assert_eq!(get_project(&conn, proj.id).unwrap().unwrap().jira_jql, None);

        set_project_jira_jql(&conn, proj.id, Some("project = CORE")).unwrap();
        let cleared_none = set_project_jira_jql(&conn, proj.id, None).unwrap();
        assert_eq!(cleared_none.jira_jql, None);

        let missing_err = set_project_jira_jql(&conn, 9999, Some("project = SF")).unwrap_err();
        assert!(missing_err.contains("not found"));
    }

    #[test]
    fn rename_project_updates_name_trims_whitespace_and_rejects_invalid_inputs() {
        let base = crate::test_support::tempdir().unwrap();
        let proj_dir = base.path().join("original-folder");
        fs::create_dir_all(&proj_dir).unwrap();
        let proj_path = proj_dir.to_str().unwrap().to_string();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let proj = add_project(&conn, &proj_path).unwrap();
        assert_eq!(proj.name, "original-folder");
        assert_eq!(proj.path, proj_path);

        conn.execute(
            "UPDATE projects SET updated_at = '2020-01-01T00:00:00Z' WHERE id = ?1",
            params![proj.id],
        )
        .unwrap();

        let renamed = rename_project(&conn, proj.id, "  Custom Project Name \n").unwrap();
        assert_eq!(renamed.id, proj.id);
        assert_eq!(renamed.name, "Custom Project Name");
        assert_eq!(renamed.path, proj_path);
        assert_ne!(renamed.updated_at, "2020-01-01T00:00:00Z");
        assert!(proj_dir.is_dir());

        let persisted = get_project(&conn, proj.id).unwrap().unwrap();
        assert_eq!(persisted.name, "Custom Project Name");
        assert_eq!(persisted.path, proj_path);

        for empty in ["", "   ", "\t\n  "] {
            let err = rename_project(&conn, proj.id, empty).unwrap_err();
            assert!(
                err.contains("cannot be empty"),
                "unexpected error for '{empty:?}': {err}"
            );
        }
        assert_eq!(
            get_project(&conn, proj.id).unwrap().unwrap().name,
            "Custom Project Name"
        );

        let missing_err = rename_project(&conn, 9999, "Valid Name").unwrap_err();
        assert!(missing_err.contains("not found"));
    }

    #[test]
    fn project_orchestrator_settings_default_persist_and_validate() {
        use crate::domains::workflows::{WorkflowStepInput, create_workflow};

        let base = crate::test_support::tempdir().unwrap();
        let dir_a = base.path().join("orch-proj-a");
        let dir_b = base.path().join("orch-proj-b");
        fs::create_dir_all(&dir_a).unwrap();
        fs::create_dir_all(&dir_b).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let proj_a = add_project(&conn, dir_a.to_str().unwrap()).unwrap();
        let proj_b = add_project(&conn, dir_b.to_str().unwrap()).unwrap();
        assert_eq!(proj_a.orchestrator_agent_id, DEFAULT_ORCHESTRATOR_AGENT_ID);
        assert_eq!(proj_a.orchestrator_model, DEFAULT_ORCHESTRATOR_MODEL);
        assert_eq!(proj_a.orchestrator_workflow_id, None);

        let wf_a = create_workflow(
            &conn,
            proj_a.id,
            "Implement",
            true,
            "{key}",
            None,
            &[WorkflowStepInput {
                step_type: "script".to_string(),
                label: Some("Test".to_string()),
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
        .unwrap();

        let wf_b = create_workflow(
            &conn,
            proj_b.id,
            "Other",
            true,
            "{key}",
            None,
            &[WorkflowStepInput {
                step_type: "script".to_string(),
                label: Some("Test".to_string()),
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
        .unwrap();

        // Creating a default workflow auto-populates orchestrator_workflow_id when previously unset.
        let reloaded_a = get_project(&conn, proj_a.id).unwrap().unwrap();
        assert_eq!(reloaded_a.orchestrator_workflow_id, Some(wf_a.id));

        let updated =
            set_project_orchestrator_settings(&conn, proj_a.id, "claude", "opus", Some(wf_a.id))
                .unwrap();
        assert_eq!(updated.orchestrator_agent_id, "claude");
        assert_eq!(updated.orchestrator_model, "opus");
        assert_eq!(updated.orchestrator_workflow_id, Some(wf_a.id));

        // Reject cross-project workflow assignment and unknown agent.
        assert!(
            set_project_orchestrator_settings(&conn, proj_a.id, "claude", "opus", Some(wf_b.id))
                .unwrap_err()
                .contains("does not belong")
        );
        assert!(
            set_project_orchestrator_settings(&conn, proj_a.id, "unknown", "opus", Some(wf_a.id))
                .unwrap_err()
                .contains("Unsupported AI agent")
        );

        // Clearing settings persists empty/null values so invalid configs are caught on start.
        let cleared = set_project_orchestrator_settings(&conn, proj_a.id, "", "", None).unwrap();
        assert_eq!(cleared.orchestrator_agent_id, "");
        assert_eq!(cleared.orchestrator_model, "");
        assert_eq!(cleared.orchestrator_workflow_id, None);
    }

    #[test]
    fn project_notes_crud_orders_by_updated_at_desc_and_allows_empty_content() {
        let base = crate::test_support::tempdir().unwrap();
        let dir_a = base.path().join("notes-a");
        let dir_b = base.path().join("notes-b");
        fs::create_dir_all(&dir_a).unwrap();
        fs::create_dir_all(&dir_b).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();

        let proj_a = add_project(&conn, dir_a.to_str().unwrap()).unwrap();
        let proj_b = add_project(&conn, dir_b.to_str().unwrap()).unwrap();

        assert!(list_project_notes(&conn, proj_a.id).unwrap().is_empty());

        let missing_proj = create_project_note(&conn, 9999, "orphan").unwrap_err();
        assert!(missing_proj.contains("not found"));

        let empty_note = create_project_note(&conn, proj_a.id, "").unwrap();
        assert_eq!(empty_note.project_id, proj_a.id);
        assert_eq!(empty_note.content, "");
        assert!(!empty_note.updated_at.is_empty());
        assert_eq!(empty_note.updated_at, empty_note.created_at);

        let second_note = create_project_note(&conn, proj_a.id, "# Second").unwrap();
        let other_proj_note = create_project_note(&conn, proj_b.id, "Other project").unwrap();

        conn.execute(
            "UPDATE project_notes SET updated_at = '2026-01-01T00:00:00.000Z' WHERE id = ?1",
            params![empty_note.id],
        )
        .unwrap();
        conn.execute(
            "UPDATE project_notes SET updated_at = '2026-01-02T00:00:00.000Z' WHERE id = ?1",
            params![second_note.id],
        )
        .unwrap();

        let listed = list_project_notes(&conn, proj_a.id).unwrap();
        assert_eq!(listed.len(), 2);
        assert_eq!(listed[0].id, second_note.id);
        assert_eq!(listed[1].id, empty_note.id);

        // Updating the older note bumps its updated_at and moves it to the top; empty notes remain valid.
        let updated = update_project_note(&conn, empty_note.id, "## Updated body").unwrap();
        assert_eq!(updated.content, "## Updated body");
        assert_ne!(updated.updated_at, "2026-01-01T00:00:00.000Z");
        assert!(updated.updated_at.as_str() > "2026-01-02T00:00:00.000Z");

        let reordered = list_project_notes(&conn, proj_a.id).unwrap();
        assert_eq!(reordered[0].id, empty_note.id);
        assert_eq!(reordered[1].id, second_note.id);

        let cleared = update_project_note(&conn, empty_note.id, "").unwrap();
        assert_eq!(cleared.content, "");
        assert_eq!(
            get_project_note(&conn, empty_note.id)
                .unwrap()
                .unwrap()
                .content,
            ""
        );

        let missing_upd = update_project_note(&conn, 9999, "nope").unwrap_err();
        assert!(missing_upd.contains("not found"));

        delete_project_note(&conn, second_note.id).unwrap();
        assert!(get_project_note(&conn, second_note.id).unwrap().is_none());
        let missing_del = delete_project_note(&conn, second_note.id).unwrap_err();
        assert!(missing_del.contains("not found"));

        // Other project's notes are unaffected.
        let listed_b = list_project_notes(&conn, proj_b.id).unwrap();
        assert_eq!(listed_b.len(), 1);
        assert_eq!(listed_b[0].id, other_proj_note.id);
    }
}
