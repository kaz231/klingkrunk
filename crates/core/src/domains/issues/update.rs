use serde::Serialize;

pub const ISSUE_SOURCE_JIRA: &str = "jira";
pub const ISSUE_SOURCE_GITHUB: &str = "github";
pub const GITHUB_ISSUE_STATUS_BACKLOG: &str = "Backlog";
pub const GITHUB_ISSUE_STATUS_TODO: &str = "Todo";
pub const GITHUB_ISSUE_STATUS_IN_PROGRESS: &str = "In progress";
pub const GITHUB_ISSUE_STATUS_IN_REVIEW: &str = "In review";
pub const GITHUB_ISSUE_STATUS_DONE: &str = "Done";

pub const GITHUB_NATIVE_ISSUE_STATUSES: &[&str] = &[
    GITHUB_ISSUE_STATUS_BACKLOG,
    GITHUB_ISSUE_STATUS_TODO,
    GITHUB_ISSUE_STATUS_IN_PROGRESS,
    GITHUB_ISSUE_STATUS_IN_REVIEW,
    GITHUB_ISSUE_STATUS_DONE,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IssueProvider {
    Jira,
    GitHub,
}

impl IssueProvider {
    pub fn from_issue_source(source: &str) -> Result<Self, String> {
        match source.trim().to_ascii_lowercase().as_str() {
            ISSUE_SOURCE_JIRA => Ok(Self::Jira),
            ISSUE_SOURCE_GITHUB => Ok(Self::GitHub),
            other => Err(format!("Unsupported project issue source: '{other}'")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Jira => ISSUE_SOURCE_JIRA,
            Self::GitHub => ISSUE_SOURCE_GITHUB,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct IssueUpdateRequest<'a> {
    pub project_id: i64,
    pub issue_source: &'a str,
    pub issue_key: &'a str,
    pub issue_url: Option<&'a str>,
    pub target_status: &'a str,
    pub assign_to_me: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct IssueUpdateOutcome {
    pub provider: String,
    pub issue_key: String,
    pub status: String,
    pub assigned_user: Option<String>,
    pub details: String,
}

pub fn native_github_statuses() -> Vec<String> {
    GITHUB_NATIVE_ISSUE_STATUSES
        .iter()
        .map(|s| (*s).to_string())
        .collect()
}

/// Resolves a GitHub issue status case-insensitively into its canonical planning status.
pub fn resolve_github_issue_status(status: &str) -> Result<&'static str, String> {
    let trimmed = status.trim();
    GITHUB_NATIVE_ISSUE_STATUSES
        .iter()
        .copied()
        .find(|allowed| allowed.eq_ignore_ascii_case(trimmed))
        .ok_or_else(|| {
            let allowed = GITHUB_NATIVE_ISSUE_STATUSES
                .iter()
                .map(|s| format!("'{s}'"))
                .collect::<Vec<_>>()
                .join(", ");
            format!("GitHub issue status must be one of {allowed} (got '{trimmed}')")
        })
}

pub fn normalize_github_issue_status(status: &str) -> Result<String, String> {
    resolve_github_issue_status(status).map(ToString::to_string)
}

/// Shared abstraction for updating issues and listing statuses across providers.
pub trait IssueUpdater: Send + Sync {
    fn list_statuses(&self, project_id: i64, issue_source: &str) -> Result<Vec<String>, String>;
    fn update_issue(&self, req: &IssueUpdateRequest<'_>) -> Result<IssueUpdateOutcome, String>;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn provider_parsing_and_github_status_normalization() {
        assert_eq!(
            IssueProvider::from_issue_source("jira").unwrap(),
            IssueProvider::Jira
        );
        assert_eq!(
            IssueProvider::from_issue_source("GitHub").unwrap(),
            IssueProvider::GitHub
        );
        assert!(IssueProvider::from_issue_source("linear").is_err());

        assert_eq!(
            native_github_statuses(),
            vec!["Backlog", "Todo", "In progress", "In review", "Done"]
        );

        for (raw, expected) in [
            (" BACKLOG ", "Backlog"),
            ("todo", "Todo"),
            ("  IN PROGRESS ", "In progress"),
            ("in review", "In review"),
            ("Done", "Done"),
        ] {
            assert_eq!(resolve_github_issue_status(raw).unwrap(), expected);
            assert_eq!(normalize_github_issue_status(raw).unwrap(), expected);
        }

        for invalid in [
            "",
            "   ",
            "open",
            "closed",
            "reopened",
            "completed",
            "not_planned",
            "duplicate",
            "in_progress",
            "wontfix",
        ] {
            let err = resolve_github_issue_status(invalid).unwrap_err();
            assert!(err.contains("GitHub issue status must be one of"));
            for expected in [
                "'Backlog'",
                "'Todo'",
                "'In progress'",
                "'In review'",
                "'Done'",
            ] {
                assert!(err.contains(expected), "missing {expected} in {err}");
            }
            assert_eq!(normalize_github_issue_status(invalid).unwrap_err(), err);
        }
    }
}
