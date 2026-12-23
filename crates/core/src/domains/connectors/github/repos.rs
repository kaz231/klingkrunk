use crate::domains::git::git_command;
use crate::domains::projects::Project;
use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ProjectGithubRepo {
    pub project_id: i64,
    pub project_name: String,
    pub owner: String,
    pub repo: String,
    pub full_name: String,
    pub github_connector_id: Option<String>,
}

/// Parses `owner` and `repo` from a GitHub HTTPS or SSH remote URL.
pub fn parse_github_owner_repo(remote_url: &str) -> Option<(String, String)> {
    let trimmed = remote_url.trim().trim_end_matches('/');
    let path_part = if let Some(rest) = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"))
    {
        let (host_part, path) = rest.split_once('/')?;
        let host = host_part.rsplit('@').next().unwrap_or(host_part);
        if !host.eq_ignore_ascii_case("github.com") {
            return None;
        }
        path
    } else if let Some(rest) = trimmed.strip_prefix("ssh://") {
        let (host_part, path) = rest.split_once('/')?;
        let host_no_user = host_part.rsplit('@').next().unwrap_or(host_part);
        let host = host_no_user.split(':').next().unwrap_or(host_no_user);
        if !host.to_ascii_lowercase().contains("github") {
            return None;
        }
        path
    } else if !trimmed.contains("://") {
        // SCP-style SSH remote, including SSH config host aliases (e.g. `github-livechat:org/repo.git` or `git@github.com:org/repo.git`)
        let (host_part, path) = trimmed.split_once(':')?;
        let host = host_part.rsplit('@').next().unwrap_or(host_part);
        if !host.to_ascii_lowercase().contains("github") {
            return None;
        }
        path
    } else {
        return None;
    };

    let clean = path_part.strip_suffix(".git").unwrap_or(path_part);
    let mut parts = clean.split('/');
    let owner = parts.next()?.trim();
    let repo = parts.next()?.trim();
    if owner.is_empty() || repo.is_empty() || parts.next().is_some() {
        return None;
    }
    Some((owner.to_string(), repo.to_string()))
}

/// Detects `(owner, repo)` from `git remote get-url origin` in `repo_path`
/// (falling back to raw `remote.origin.url` if `insteadOf` rewrote the URL).
pub fn detect_github_owner_repo(repo_path: &str) -> Option<(String, String)> {
    let dir = std::path::Path::new(repo_path);
    let output = git_command(Some(dir))
        .args(["remote", "get-url", "origin"])
        .output()
        .ok()?;
    if output.status.success() {
        let url = String::from_utf8_lossy(&output.stdout);
        if let Some(parsed) = parse_github_owner_repo(&url) {
            return Some(parsed);
        }
    }
    let raw_output = git_command(Some(dir))
        .args(["config", "--get", "remote.origin.url"])
        .output()
        .ok()?;
    if !raw_output.status.success() {
        return None;
    }
    let raw_url = String::from_utf8_lossy(&raw_output.stdout);
    parse_github_owner_repo(&raw_url)
}

/// Resolves detectable GitHub `(owner, repo)` metadata across registered projects.
pub fn build_project_github_repos(projects: Vec<Project>) -> Vec<ProjectGithubRepo> {
    let mut repos = Vec::new();
    for project in projects {
        if let Some((owner, repo)) = detect_github_owner_repo(&project.path) {
            repos.push(ProjectGithubRepo {
                project_id: project.id,
                project_name: project.name,
                full_name: format!("{owner}/{repo}"),
                owner,
                repo,
                github_connector_id: project.github_connector_id,
            });
        }
    }
    repos
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_github_remotes() {
        assert_eq!(
            parse_github_owner_repo("git@github.com:octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("https://github.com/octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("https://github.com/octocat/hello-world/"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("ssh://git@github.com/octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("github-livechat:livechat/bigcommerce.git"),
            Some(("livechat".to_string(), "bigcommerce".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("git@github-work:octocat/hello-world.git"),
            Some(("octocat".to_string(), "hello-world".to_string()))
        );
        assert_eq!(
            parse_github_owner_repo("https://gitlab.com/octocat/hello-world.git"),
            None
        );
    }
}
