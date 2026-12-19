use super::text::{normalize_labels, parse_labels_json};
use crate::text::trim_non_empty;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};

pub const ISSUE_HOSTING_JIRA: &str = "jira";
pub const ISSUE_HOSTING_GITHUB: &str = "github";
pub use crate::domains::agents::{AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IssueHosting {
    Jira,
    Github,
}

impl IssueHosting {
    pub fn parse(raw: &str) -> Result<Self, String> {
        match raw.trim().to_ascii_lowercase().as_str() {
            ISSUE_HOSTING_JIRA => Ok(Self::Jira),
            ISSUE_HOSTING_GITHUB => Ok(Self::Github),
            _ => Err(format!(
                "Unsupported issue hosting '{raw}'; expected '{ISSUE_HOSTING_JIRA}' or '{ISSUE_HOSTING_GITHUB}'"
            )),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Jira => ISSUE_HOSTING_JIRA,
            Self::Github => ISSUE_HOSTING_GITHUB,
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Jira => "Jira",
            Self::Github => "GitHub",
        }
    }

    pub fn is_jira(self) -> bool {
        matches!(self, Self::Jira)
    }

    pub fn is_github(self) -> bool {
        matches!(self, Self::Github)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct IssueSpec {
    pub id: i64,
    pub title: String,
    pub project_id: i64,
    pub project_name: String,
    pub project_path: String,
    pub issue_hosting: String,
    pub jira_project_key: Option<String>,
    pub jira_issue_type: Option<String>,
    pub github_repo: Option<String>,
    pub labels: Vec<String>,
    pub title_spec: String,
    pub description_spec: String,
    pub split_subtasks: bool,
    pub split_prompt: String,
    pub agent_id: String,
    pub agent_model: Option<String>,
    pub agent_effort: Option<String>,
    pub updated_at: String,
    pub created_at: String,
}

impl IssueSpec {
    pub fn hosting(&self) -> Option<IssueHosting> {
        IssueHosting::parse(&self.issue_hosting).ok()
    }

    pub fn is_jira_issue(&self) -> bool {
        self.hosting().is_some_and(IssueHosting::is_jira)
    }

    #[allow(dead_code)]
    pub fn is_github_issue(&self) -> bool {
        self.hosting().is_some_and(IssueHosting::is_github)
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct IssueSpecInput {
    pub title: String,
    pub project_id: i64,
    pub issue_hosting: String,
    #[serde(default)]
    pub jira_project_key: Option<String>,
    #[serde(default)]
    pub jira_issue_type: Option<String>,
    #[serde(default)]
    pub github_repo: Option<String>,
    #[serde(default)]
    pub labels: Vec<String>,
    #[serde(default)]
    pub title_spec: String,
    #[serde(default)]
    pub description_spec: String,
    #[serde(default)]
    pub split_subtasks: bool,
    #[serde(default)]
    pub split_prompt: String,
    pub agent_id: String,
    #[serde(default)]
    pub agent_model: Option<String>,
    #[serde(default)]
    pub agent_effort: Option<String>,
}

const SELECT_ISSUE_SPEC_COLUMNS: &str = "SELECT
    s.id, s.title, s.project_id, p.name, p.path,
    s.issue_hosting, s.jira_project_key, s.jira_issue_type, s.github_repo,
    s.labels_json, s.title_spec, s.description_spec,
    s.split_subtasks, s.split_prompt,
    s.agent_id, s.agent_model, s.agent_effort,
    s.updated_at, s.created_at
 FROM issue_specs s
 INNER JOIN projects p ON p.id = s.project_id";

fn validate_issue_spec_input(input: &IssueSpecInput) -> Result<NormalizedInput, String> {
    let title = input.title.trim();
    if title.is_empty() {
        return Err("Spec title cannot be empty".to_string());
    }

    let hosting = IssueHosting::parse(&input.issue_hosting)?;

    let agent_id = input.agent_id.trim();
    if agent_id.is_empty() {
        return Err("AI agent cannot be empty".to_string());
    }

    let jira_project_key = if hosting.is_jira() {
        let key = trim_non_empty(input.jira_project_key.as_deref())
            .ok_or_else(|| "Jira project key is required for Jira specs".to_string())?;
        Some(key)
    } else {
        None
    };

    let jira_issue_type = if hosting.is_jira() {
        let issue_type = trim_non_empty(input.jira_issue_type.as_deref())
            .ok_or_else(|| "Jira issue type is required for Jira specs".to_string())?;
        Some(issue_type)
    } else {
        None
    };

    let github_repo = if hosting.is_github() {
        trim_non_empty(input.github_repo.as_deref())
    } else {
        None
    };

    let labels = normalize_labels(&input.labels);
    let labels_json = serde_json::to_string(&labels).map_err(|e| e.to_string())?;

    let split_prompt = if input.split_subtasks {
        trim_non_empty(Some(input.split_prompt.as_str()))
            .ok_or_else(|| "Split prompt is required when splitting into sub-tasks".to_string())?
    } else {
        String::new()
    };

    Ok(NormalizedInput {
        title: title.to_string(),
        project_id: input.project_id,
        issue_hosting: hosting.as_str().to_string(),
        jira_project_key,
        jira_issue_type,
        github_repo,
        labels_json,
        title_spec: input.title_spec.trim().to_string(),
        description_spec: input.description_spec.trim().to_string(),
        split_subtasks: input.split_subtasks,
        split_prompt,
        agent_id: agent_id.to_string(),
        agent_model: trim_non_empty(input.agent_model.as_deref()),
        agent_effort: trim_non_empty(input.agent_effort.as_deref()),
    })
}

struct NormalizedInput {
    title: String,
    project_id: i64,
    issue_hosting: String,
    jira_project_key: Option<String>,
    jira_issue_type: Option<String>,
    github_repo: Option<String>,
    labels_json: String,
    title_spec: String,
    description_spec: String,
    split_subtasks: bool,
    split_prompt: String,
    agent_id: String,
    agent_model: Option<String>,
    agent_effort: Option<String>,
}

fn row_to_issue_spec(row: &rusqlite::Row<'_>) -> Result<IssueSpec, rusqlite::Error> {
    let labels_raw: String = row.get(9)?;
    let split_subtasks_int: i64 = row.get(12)?;
    Ok(IssueSpec {
        id: row.get(0)?,
        title: row.get(1)?,
        project_id: row.get(2)?,
        project_name: row.get(3)?,
        project_path: row.get(4)?,
        issue_hosting: row.get(5)?,
        jira_project_key: row.get(6)?,
        jira_issue_type: row.get(7)?,
        github_repo: row.get(8)?,
        labels: parse_labels_json(&labels_raw),
        title_spec: row.get(10)?,
        description_spec: row.get(11)?,
        split_subtasks: split_subtasks_int != 0,
        split_prompt: row.get(13)?,
        agent_id: row.get(14)?,
        agent_model: row.get(15)?,
        agent_effort: row.get(16)?,
        updated_at: row.get(17)?,
        created_at: row.get(18)?,
    })
}

/// Lists all issue specs ordered by most recently updated first.
pub fn list_issue_specs(conn: &Connection) -> Result<Vec<IssueSpec>, rusqlite::Error> {
    let sql = format!("{SELECT_ISSUE_SPEC_COLUMNS} ORDER BY s.updated_at DESC, s.id DESC");
    let mut stmt = conn.prepare(&sql)?;
    let rows = stmt.query_map([], row_to_issue_spec)?;
    rows.collect()
}

/// Fetches a single issue spec by ID.
pub fn get_issue_spec(conn: &Connection, id: i64) -> Result<Option<IssueSpec>, rusqlite::Error> {
    let sql = format!("{SELECT_ISSUE_SPEC_COLUMNS} WHERE s.id = ?1");
    conn.query_row(&sql, params![id], row_to_issue_spec)
        .optional()
}

/// Creates a new issue spec template.
pub fn create_issue_spec(conn: &Connection, input: &IssueSpecInput) -> Result<IssueSpec, String> {
    let norm = validate_issue_spec_input(input)?;
    conn.execute(
        "INSERT INTO issue_specs (
            title, project_id, issue_hosting,
            jira_project_key, jira_issue_type, github_repo,
            labels_json, title_spec, description_spec,
            split_subtasks, split_prompt,
            agent_id, agent_model, agent_effort
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)",
        params![
            norm.title,
            norm.project_id,
            norm.issue_hosting,
            norm.jira_project_key,
            norm.jira_issue_type,
            norm.github_repo,
            norm.labels_json,
            norm.title_spec,
            norm.description_spec,
            i64::from(norm.split_subtasks),
            norm.split_prompt,
            norm.agent_id,
            norm.agent_model,
            norm.agent_effort,
        ],
    )
    .map_err(|e| e.to_string())?;

    let id = conn.last_insert_rowid();
    get_issue_spec(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Issue spec {id} not found after insert"))
}

/// Updates an existing issue spec template.
pub fn update_issue_spec(
    conn: &Connection,
    id: i64,
    input: &IssueSpecInput,
) -> Result<IssueSpec, String> {
    let norm = validate_issue_spec_input(input)?;
    let changed = conn
        .execute(
            "UPDATE issue_specs
             SET title = ?2,
                 project_id = ?3,
                 issue_hosting = ?4,
                 jira_project_key = ?5,
                 jira_issue_type = ?6,
                 github_repo = ?7,
                 labels_json = ?8,
                 title_spec = ?9,
                 description_spec = ?10,
                 split_subtasks = ?11,
                 split_prompt = ?12,
                 agent_id = ?13,
                 agent_model = ?14,
                 agent_effort = ?15,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')
             WHERE id = ?1",
            params![
                id,
                norm.title,
                norm.project_id,
                norm.issue_hosting,
                norm.jira_project_key,
                norm.jira_issue_type,
                norm.github_repo,
                norm.labels_json,
                norm.title_spec,
                norm.description_spec,
                i64::from(norm.split_subtasks),
                norm.split_prompt,
                norm.agent_id,
                norm.agent_model,
                norm.agent_effort,
            ],
        )
        .map_err(|e| e.to_string())?;
    if changed == 0 {
        return Err(format!("Issue spec {id} not found"));
    }
    get_issue_spec(conn, id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Issue spec {id} not found"))
}

/// Deletes an issue spec template by ID.
pub fn delete_issue_spec(conn: &Connection, id: i64) -> Result<bool, rusqlite::Error> {
    let changed = conn.execute("DELETE FROM issue_specs WHERE id = ?1", params![id])?;
    Ok(changed > 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::projects::{add_project, remove_project};
    use std::fs;

    fn setup_db() -> (Connection, crate::test_support::TempDir, i64) {
        let dir = crate::test_support::tempdir().unwrap();
        let proj_dir = dir.path().join("demo-app");
        fs::create_dir_all(&proj_dir).unwrap();
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        (conn, dir, project.id)
    }

    #[test]
    fn issue_specs_crud_and_validation_work() {
        let (conn, _dir, project_id) = setup_db();

        // Validation: empty title fails
        let bad_title = create_issue_spec(
            &conn,
            &IssueSpecInput {
                title: "   ".to_string(),
                project_id,
                issue_hosting: "github".to_string(),
                jira_project_key: None,
                jira_issue_type: None,
                github_repo: Some("acme/demo".to_string()),
                labels: vec![],
                title_spec: "".to_string(),
                description_spec: "".to_string(),
                split_subtasks: false,
                split_prompt: "".to_string(),
                agent_id: "claude".to_string(),
                agent_model: None,
                agent_effort: None,
            },
        );
        assert!(bad_title.is_err());

        // Validation: Jira requires project key and issue type
        let bad_jira = create_issue_spec(
            &conn,
            &IssueSpecInput {
                title: "Jira Bug".to_string(),
                project_id,
                issue_hosting: "jira".to_string(),
                jira_project_key: None,
                jira_issue_type: Some("Bug".to_string()),
                github_repo: None,
                labels: vec![],
                title_spec: "".to_string(),
                description_spec: "".to_string(),
                split_subtasks: false,
                split_prompt: "".to_string(),
                agent_id: "claude".to_string(),
                agent_model: None,
                agent_effort: None,
            },
        );
        assert!(bad_jira.is_err());

        // Create Jira spec
        let created = create_issue_spec(
            &conn,
            &IssueSpecInput {
                title: "Backend Story".to_string(),
                project_id,
                issue_hosting: "jira".to_string(),
                jira_project_key: Some(" ENG ".to_string()),
                jira_issue_type: Some(" Story ".to_string()),
                github_repo: Some("ignored/for-jira".to_string()),
                labels: vec![
                    "backend".to_string(),
                    " ".to_string(),
                    "backend".to_string(),
                    "api".to_string(),
                ],
                title_spec: "Use imperative mood".to_string(),
                description_spec: "Include Context and Acceptance Criteria".to_string(),
                split_subtasks: true,
                split_prompt: "  Split by backend vs frontend  ".to_string(),
                agent_id: "claude".to_string(),
                agent_model: Some("sonnet".to_string()),
                agent_effort: Some("high".to_string()),
            },
        )
        .unwrap();

        assert_eq!(created.title, "Backend Story");
        assert_eq!(created.project_name, "demo-app");
        assert_eq!(created.issue_hosting, "jira");
        assert_eq!(created.jira_project_key.as_deref(), Some("ENG"));
        assert_eq!(created.jira_issue_type.as_deref(), Some("Story"));
        assert_eq!(created.github_repo, None);
        assert_eq!(created.labels, vec!["backend", "api"]);
        assert!(created.split_subtasks);
        assert_eq!(created.split_prompt, "Split by backend vs frontend");
        assert_eq!(created.agent_model.as_deref(), Some("sonnet"));
        assert_eq!(created.agent_effort.as_deref(), Some("high"));

        // Update to GitHub spec
        let updated = update_issue_spec(
            &conn,
            created.id,
            &IssueSpecInput {
                title: "GitHub Bug Report".to_string(),
                project_id,
                issue_hosting: "github".to_string(),
                jira_project_key: Some("ENG".to_string()),
                jira_issue_type: Some("Bug".to_string()),
                github_repo: Some("acme/demo-app".to_string()),
                labels: vec!["bug".to_string()],
                title_spec: "Prefix with [Bug]".to_string(),
                description_spec: "Include repro steps".to_string(),
                split_subtasks: false,
                split_prompt: "ignored when disabled".to_string(),
                agent_id: "claude".to_string(),
                agent_model: None,
                agent_effort: None,
            },
        )
        .unwrap();

        assert_eq!(updated.issue_hosting, "github");
        assert_eq!(updated.jira_project_key, None);
        assert_eq!(updated.jira_issue_type, None);
        assert_eq!(updated.github_repo.as_deref(), Some("acme/demo-app"));
        assert_eq!(updated.labels, vec!["bug"]);
        assert!(!updated.split_subtasks);
        assert_eq!(updated.split_prompt, "");

        // List & get
        let listed = list_issue_specs(&conn).unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, created.id);
        assert_eq!(get_issue_spec(&conn, created.id).unwrap(), Some(updated));

        // Delete
        assert!(delete_issue_spec(&conn, created.id).unwrap());
        assert!(!delete_issue_spec(&conn, created.id).unwrap());
        assert!(list_issue_specs(&conn).unwrap().is_empty());
    }

    #[test]
    fn deleting_project_cascades_to_issue_specs() {
        let (conn, _dir, project_id) = setup_db();
        let spec = create_issue_spec(
            &conn,
            &IssueSpecInput {
                title: "Cascade Spec".to_string(),
                project_id,
                issue_hosting: "github".to_string(),
                jira_project_key: None,
                jira_issue_type: None,
                github_repo: Some("acme/demo".to_string()),
                labels: vec![],
                title_spec: "".to_string(),
                description_spec: "".to_string(),
                split_subtasks: false,
                split_prompt: "".to_string(),
                agent_id: "claude".to_string(),
                agent_model: None,
                agent_effort: None,
            },
        )
        .unwrap();

        assert!(get_issue_spec(&conn, spec.id).unwrap().is_some());
        remove_project(&conn, project_id).unwrap();
        assert!(get_issue_spec(&conn, spec.id).unwrap().is_none());
    }

    #[test]
    fn split_subtasks_requires_non_empty_split_prompt() {
        let (conn, _dir, project_id) = setup_db();

        let err = create_issue_spec(
            &conn,
            &IssueSpecInput {
                title: "Split Spec".to_string(),
                project_id,
                issue_hosting: "github".to_string(),
                jira_project_key: None,
                jira_issue_type: None,
                github_repo: Some("acme/demo".to_string()),
                labels: vec![],
                title_spec: "".to_string(),
                description_spec: "".to_string(),
                split_subtasks: true,
                split_prompt: "   ".to_string(),
                agent_id: "claude".to_string(),
                agent_model: None,
                agent_effort: None,
            },
        )
        .unwrap_err();
        assert!(err.contains("Split prompt"));

        let created = create_issue_spec(
            &conn,
            &IssueSpecInput {
                title: "Valid Split Spec".to_string(),
                project_id,
                issue_hosting: "github".to_string(),
                jira_project_key: None,
                jira_issue_type: None,
                github_repo: Some("acme/demo".to_string()),
                labels: vec![],
                title_spec: "".to_string(),
                description_spec: "".to_string(),
                split_subtasks: true,
                split_prompt: "Break down by API, DB, and UI".to_string(),
                agent_id: "claude".to_string(),
                agent_model: None,
                agent_effort: None,
            },
        )
        .unwrap();
        assert!(created.split_subtasks);
        assert_eq!(created.split_prompt, "Break down by API, DB, and UI");

        let update_err = update_issue_spec(
            &conn,
            created.id,
            &IssueSpecInput {
                title: "Valid Split Spec".to_string(),
                project_id,
                issue_hosting: "github".to_string(),
                jira_project_key: None,
                jira_issue_type: None,
                github_repo: Some("acme/demo".to_string()),
                labels: vec![],
                title_spec: "".to_string(),
                description_spec: "".to_string(),
                split_subtasks: true,
                split_prompt: "".to_string(),
                agent_id: "claude".to_string(),
                agent_model: None,
                agent_effort: None,
            },
        )
        .unwrap_err();
        assert!(update_err.contains("Split prompt"));
    }
}
