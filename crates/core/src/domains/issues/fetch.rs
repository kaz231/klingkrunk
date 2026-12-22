use super::IssueProvider;
use crate::domains::connectors::{atlassian, github};
use std::sync::Mutex;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FetchedIssueDetails {
    pub summary: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub assignee: Option<String>,
    pub description: String,
    pub url: Option<String>,
}

/// Parses an `"owner/repo"` slug into `(owner, repo)`.
pub fn parse_github_repo_slug(repo_full: &str) -> Result<(&str, &str), String> {
    let trimmed = repo_full.trim();
    let (owner, repo) = trimmed
        .split_once('/')
        .ok_or_else(|| format!("Invalid GitHub repository '{trimmed}'"))?;
    let owner = owner.trim();
    let repo = repo.trim();
    if owner.is_empty() || repo.is_empty() || repo.contains('/') {
        return Err(format!("Invalid GitHub repository '{trimmed}'"));
    }
    Ok((owner, repo))
}

/// Parses a GitHub issue key (`"#123"` or `"123"`) into a positive issue number.
pub fn parse_github_issue_number(issue_key: &str) -> Result<i64, String> {
    let trimmed = issue_key.trim();
    let raw = trimmed.strip_prefix('#').unwrap_or(trimmed).trim();
    raw.parse::<i64>()
        .ok()
        .filter(|&num| num > 0)
        .ok_or_else(|| format!("Invalid GitHub issue number '{issue_key}'"))
}

pub struct FetchIssueDetailsParams<'a> {
    pub provider: &'a str,
    pub project_id: i64,
    pub project_path: &'a str,
    pub issue_repo: Option<&'a str>,
    pub issue_key: &'a str,
}

/// Fetches full issue details (`summary`, `description`, `status`, `priority`, `issue_type`, `assignee`, `url`)
/// from GitHub or Jira using the configured endpoints.
pub async fn fetch_issue_details_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: FetchIssueDetailsParams<'_>,
    github_endpoints: &github::GithubEndpoints,
    atlassian_endpoints: &atlassian::AtlassianEndpoints,
    github_sink: Option<&dyn github::GithubEventSink>,
) -> Result<FetchedIssueDetails, String> {
    match IssueProvider::from_issue_source(params.provider)? {
        IssueProvider::GitHub => {
            let repo_full = crate::text::trim_non_empty(params.issue_repo)
                .or_else(|| {
                    github::detect_github_owner_repo(params.project_path)
                        .map(|(o, r)| format!("{o}/{r}"))
                })
                .ok_or_else(|| "GitHub repository not found for this task".to_string())?;
            let (owner, repo) = parse_github_repo_slug(&repo_full)?;
            let issue_number = parse_github_issue_number(params.issue_key)?;
            let detail = github::get_github_issue_with_endpoints_and_sink(
                http,
                conn_mutex,
                github::GithubIssueReadParams {
                    owner,
                    repo,
                    issue_number,
                    connector_id: None,
                    project_id: Some(params.project_id),
                },
                github_endpoints,
                github_sink,
            )
            .await?;
            Ok(FetchedIssueDetails {
                summary: detail.summary,
                status: detail.status,
                priority: detail.priority,
                issue_type: detail.issue_type,
                assignee: detail.assignee,
                description: detail.description,
                url: detail.url,
            })
        }
        IssueProvider::Jira => {
            let detail = atlassian::get_atlassian_issue_with_endpoints(
                http,
                conn_mutex,
                params.issue_key,
                atlassian_endpoints,
            )
            .await?;
            Ok(FetchedIssueDetails {
                summary: detail.summary,
                status: detail.status,
                priority: detail.priority,
                issue_type: detail.issue_type,
                assignee: detail.assignee,
                description: detail.description,
                url: detail.url,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_repo_slug_and_issue_number() {
        assert_eq!(parse_github_repo_slug("acme/web").unwrap(), ("acme", "web"));
        assert_eq!(
            parse_github_repo_slug("  acme / web  ").unwrap(),
            ("acme", "web")
        );
        assert!(parse_github_repo_slug("acme").is_err());
        assert!(parse_github_repo_slug("/web").is_err());
        assert!(parse_github_repo_slug("acme/").is_err());
        assert!(parse_github_repo_slug("acme/web/extra").is_err());

        assert_eq!(parse_github_issue_number("#42").unwrap(), 42);
        assert_eq!(parse_github_issue_number(" 123 ").unwrap(), 123);
        assert!(parse_github_issue_number("#0").is_err());
        assert!(parse_github_issue_number("-5").is_err());
        assert!(parse_github_issue_number("abc").is_err());
    }
}
