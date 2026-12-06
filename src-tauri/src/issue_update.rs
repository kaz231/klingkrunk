use serde::Serialize;

pub const ISSUE_SOURCE_JIRA: &str = "jira";
pub const ISSUE_SOURCE_GITHUB: &str = "github";
pub const GITHUB_NATIVE_ISSUE_STATUSES: &[&str] = &["open", "closed"];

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

pub fn normalize_github_issue_status(status: &str) -> Result<String, String> {
    let normalized = status.trim().to_ascii_lowercase();
    if GITHUB_NATIVE_ISSUE_STATUSES.contains(&normalized.as_str()) {
        Ok(normalized)
    } else {
        Err(format!(
            "GitHub issue status must be 'open' or 'closed' (got '{}')",
            status.trim()
        ))
    }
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

        assert_eq!(native_github_statuses(), vec!["open", "closed"]);
        assert_eq!(normalize_github_issue_status(" OPEN ").unwrap(), "open");
        assert_eq!(normalize_github_issue_status("Closed").unwrap(), "closed");
        assert!(normalize_github_issue_status("In Progress").is_err());
    }
}
