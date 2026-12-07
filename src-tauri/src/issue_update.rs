use serde::Serialize;

pub const ISSUE_SOURCE_JIRA: &str = "jira";
pub const ISSUE_SOURCE_GITHUB: &str = "github";
pub const GITHUB_ISSUE_STATE_OPEN: &str = "open";
pub const GITHUB_ISSUE_STATE_CLOSED: &str = "closed";
pub const GITHUB_ISSUE_STATE_REASON_REOPENED: &str = "reopened";
pub const GITHUB_ISSUE_STATE_REASON_COMPLETED: &str = "completed";
pub const GITHUB_ISSUE_STATE_REASON_NOT_PLANNED: &str = "not_planned";
pub const GITHUB_ISSUE_STATE_REASON_DUPLICATE: &str = "duplicate";

pub const GITHUB_NATIVE_ISSUE_STATUSES: &[&str] = &[
    GITHUB_ISSUE_STATE_OPEN,
    GITHUB_ISSUE_STATE_CLOSED,
    GITHUB_ISSUE_STATE_REASON_REOPENED,
    GITHUB_ISSUE_STATE_REASON_COMPLETED,
    GITHUB_ISSUE_STATE_REASON_NOT_PLANNED,
    GITHUB_ISSUE_STATE_REASON_DUPLICATE,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct GitHubIssueStatusMapping {
    pub status: &'static str,
    pub state: &'static str,
    pub state_reason: Option<&'static str>,
}

pub const GITHUB_ISSUE_STATUS_MAPPINGS: &[GitHubIssueStatusMapping] = &[
    GitHubIssueStatusMapping {
        status: GITHUB_ISSUE_STATE_OPEN,
        state: GITHUB_ISSUE_STATE_OPEN,
        state_reason: None,
    },
    GitHubIssueStatusMapping {
        status: GITHUB_ISSUE_STATE_CLOSED,
        state: GITHUB_ISSUE_STATE_CLOSED,
        state_reason: None,
    },
    GitHubIssueStatusMapping {
        status: GITHUB_ISSUE_STATE_REASON_REOPENED,
        state: GITHUB_ISSUE_STATE_OPEN,
        state_reason: Some(GITHUB_ISSUE_STATE_REASON_REOPENED),
    },
    GitHubIssueStatusMapping {
        status: GITHUB_ISSUE_STATE_REASON_COMPLETED,
        state: GITHUB_ISSUE_STATE_CLOSED,
        state_reason: Some(GITHUB_ISSUE_STATE_REASON_COMPLETED),
    },
    GitHubIssueStatusMapping {
        status: GITHUB_ISSUE_STATE_REASON_NOT_PLANNED,
        state: GITHUB_ISSUE_STATE_CLOSED,
        state_reason: Some(GITHUB_ISSUE_STATE_REASON_NOT_PLANNED),
    },
    GitHubIssueStatusMapping {
        status: GITHUB_ISSUE_STATE_REASON_DUPLICATE,
        state: GITHUB_ISSUE_STATE_CLOSED,
        state_reason: Some(GITHUB_ISSUE_STATE_REASON_DUPLICATE),
    },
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

/// Resolves a GitHub issue status or state reason into its canonical status,
/// parent issue `state`, and optional `state_reason`.
pub fn resolve_github_issue_status(status: &str) -> Result<GitHubIssueStatusMapping, String> {
    let normalized = status.trim().to_ascii_lowercase();
    GITHUB_ISSUE_STATUS_MAPPINGS
        .iter()
        .find(|mapping| mapping.status == normalized)
        .copied()
        .ok_or_else(|| {
            let allowed = GITHUB_NATIVE_ISSUE_STATUSES
                .iter()
                .map(|s| format!("'{s}'"))
                .collect::<Vec<_>>()
                .join(", ");
            format!(
                "GitHub issue status must be one of {allowed} (got '{}')",
                status.trim()
            )
        })
}

pub fn normalize_github_issue_status(status: &str) -> Result<String, String> {
    resolve_github_issue_status(status).map(|mapping| mapping.status.to_string())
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
            vec![
                "open",
                "closed",
                "reopened",
                "completed",
                "not_planned",
                "duplicate",
            ]
        );
        let mapped_statuses: Vec<&str> = GITHUB_ISSUE_STATUS_MAPPINGS
            .iter()
            .map(|mapping| mapping.status)
            .collect();
        assert_eq!(mapped_statuses, GITHUB_NATIVE_ISSUE_STATUSES);

        for (raw, expected) in [
            (" OPEN ", "open"),
            ("Closed", "closed"),
            ("REOPENED", "reopened"),
            ("  completed ", "completed"),
            ("NOT_PLANNED", "not_planned"),
            ("Duplicate", "duplicate"),
        ] {
            assert_eq!(normalize_github_issue_status(raw).unwrap(), expected);
        }

        for invalid in ["", "   ", "In Progress", "not planned", "wontfix"] {
            let err = normalize_github_issue_status(invalid).unwrap_err();
            assert!(err.contains("GitHub issue status must be one of"));
            assert!(err.contains("'not_planned'"));
            assert!(err.contains("'duplicate'"));
        }
    }

    #[test]
    fn github_status_mapping_resolves_parent_state_and_reason() {
        assert_eq!(
            resolve_github_issue_status("open").unwrap(),
            GitHubIssueStatusMapping {
                status: "open",
                state: "open",
                state_reason: None,
            }
        );
        assert_eq!(
            resolve_github_issue_status("closed").unwrap(),
            GitHubIssueStatusMapping {
                status: "closed",
                state: "closed",
                state_reason: None,
            }
        );
        assert_eq!(
            resolve_github_issue_status("REOPENED").unwrap(),
            GitHubIssueStatusMapping {
                status: "reopened",
                state: "open",
                state_reason: Some("reopened"),
            }
        );
        assert_eq!(
            resolve_github_issue_status("Completed").unwrap(),
            GitHubIssueStatusMapping {
                status: "completed",
                state: "closed",
                state_reason: Some("completed"),
            }
        );
        assert_eq!(
            resolve_github_issue_status("not_planned").unwrap(),
            GitHubIssueStatusMapping {
                status: "not_planned",
                state: "closed",
                state_reason: Some("not_planned"),
            }
        );
        assert_eq!(
            resolve_github_issue_status("DUPLICATE").unwrap(),
            GitHubIssueStatusMapping {
                status: "duplicate",
                state: "closed",
                state_reason: Some("duplicate"),
            }
        );
    }
}
