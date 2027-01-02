use super::auth::{
    extract_github_login_from_account_name, fetch_github_user,
    refresh_github_token_if_needed_with_sink, resolve_context_github_connector,
};
use super::mcp::{
    DEFAULT_OPEN_ISSUES_QUERY, ISSUE_READ_METHOD_GET, ISSUE_READ_METHOD_GET_COMMENTS,
    ISSUE_READ_METHOD_GET_SUB_ISSUES, NO_PARENT_ISSUE_QUALIFIER, TOOL_CREATE_ISSUE,
    TOOL_ISSUE_READ, TOOL_ISSUE_WRITE, TOOL_SEARCH_ISSUES, TOOL_UPDATE_ISSUE_STATUS,
    decode_github_mcp_json, run_with_github_mcp_session,
};
use super::repos::detect_github_owner_repo;
use super::{
    GITHUB_REST_LOG_LABEL, GithubEndpoints, GithubEventSink, is_github_credentials_expired_error,
};
use crate::domains::connectors::mcp::{McpClient, send_logged_reqwest};
use crate::domains::connectors::repository::ConnectorRecord;

const GITHUB_ISSUES_LOG_TARGET: &str = "connectors.github.issues";
use reqwest::header::{ACCEPT, AUTHORIZATION, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::Mutex;

pub struct GithubIssueSearchParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub query: &'a str,
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
    pub max_results: Option<u32>,
}

pub struct GithubIssueReadParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub issue_number: i64,
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
}

pub struct GithubIssueCreateParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub labels: &'a [String],
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
}

pub struct GithubIssueContentUpdateParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub issue_number: i64,
    pub title: &'a str,
    pub body: &'a str,
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
}

pub struct GithubIssueWithSubtasksCreateParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub labels: &'a [String],
    pub subtasks: &'a [crate::domains::issues::SubtaskDraft],
    pub connector_id: Option<&'a str>,
    pub project_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedGithubIssue {
    #[serde(default)]
    pub id: Option<u64>,
    pub number: i64,
    pub key: String,
    pub repo: String,
    pub title: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CreatedGithubIssueWithSubtasks {
    pub main_issue: CreatedGithubIssue,
    pub subtasks: Vec<CreatedGithubIssue>,
    pub failed_subtasks: Vec<crate::domains::issues::FailedSubtaskCreation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct UpdatedGithubIssue {
    pub number: i64,
    pub key: String,
    pub repo: String,
    pub title: String,
    pub url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubSubIssuesSummary {
    #[serde(default)]
    pub total: u32,
    #[serde(default)]
    pub completed: u32,
    #[serde(default)]
    pub percent_completed: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubIssueSummary {
    pub key: String,
    pub number: i64,
    pub repo: String,
    pub summary: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub assignee: Option<String>,
    pub labels: Vec<String>,
    pub updated: Option<String>,
    pub url: Option<String>,
    #[serde(default)]
    pub parent_key: Option<String>,
    #[serde(default)]
    pub parent_number: Option<i64>,
    #[serde(default)]
    pub sub_issues_summary: Option<GithubSubIssuesSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubComment {
    pub author: Option<String>,
    pub created: Option<String>,
    pub body: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubIssueDetail {
    pub key: String,
    pub number: i64,
    pub repo: String,
    pub summary: String,
    pub status: Option<String>,
    pub priority: Option<String>,
    pub issue_type: Option<String>,
    pub assignee: Option<String>,
    pub reporter: Option<String>,
    pub labels: Vec<String>,
    pub created: Option<String>,
    pub updated: Option<String>,
    pub description: String,
    pub comments: Vec<GithubComment>,
    pub url: Option<String>,
    #[serde(default)]
    pub parent_key: Option<String>,
    #[serde(default)]
    pub parent_number: Option<i64>,
    #[serde(default)]
    pub sub_issues_summary: Option<GithubSubIssuesSummary>,
}

fn is_default_open_issues_query(trimmed_query: &str) -> bool {
    trimmed_query.is_empty() || trimmed_query.eq_ignore_ascii_case(DEFAULT_OPEN_ISSUES_QUERY)
}

pub async fn search_github_issues_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueSearchParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<Vec<GithubIssueSummary>, String> {
    search_github_issues_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None).await
}

pub async fn search_github_issues_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueSearchParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<Vec<GithubIssueSummary>, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let trimmed = params.query.trim().to_string();
    let per_page = params.max_results.unwrap_or(25).clamp(1, 100);
    let repo_full = format!("{owner}/{repo}");

    run_with_github_mcp_session(http, conn_mutex, record, endpoints, sink, |mut session| {
        async move {
            // Direct issue number lookup (#123 or 123)
            let bare_num = trimmed.strip_prefix('#').unwrap_or(&trimmed);
            if !bare_num.is_empty()
                && bare_num.chars().all(|c| c.is_ascii_digit())
                && let Ok(issue_number) = bare_num.parse::<i64>()
            {
                let detail =
                    fetch_github_issue_detail(&mut session, &owner, &repo, issue_number, false)
                        .await?;
                return Ok(vec![GithubIssueSummary {
                    key: detail.key,
                    number: detail.number,
                    repo: detail.repo,
                    summary: detail.summary,
                    status: detail.status,
                    priority: detail.priority,
                    issue_type: detail.issue_type,
                    assignee: detail.assignee,
                    labels: detail.labels,
                    updated: detail.updated,
                    url: detail.url,
                    parent_key: detail.parent_key,
                    parent_number: detail.parent_number,
                    sub_issues_summary: detail.sub_issues_summary,
                }]);
            }

            if is_default_open_issues_query(&trimmed) {
                let search_args = json!({
                    "query": format!(
                        "repo:{repo_full} is:issue {DEFAULT_OPEN_ISSUES_QUERY} {NO_PARENT_ISSUE_QUALIFIER}"
                    ),
                    "perPage": per_page,
                    "page": 1,
                });
                let val = session.call_tool(TOOL_SEARCH_ISSUES, search_args).await?;
                return Ok(parse_github_issue_list(&val, &repo_full));
            }

            let search_query = if trimmed.contains("repo:") {
                if trimmed.contains("is:issue") || trimmed.contains("is:pr") {
                    trimmed
                } else {
                    format!("{trimmed} is:issue")
                }
            } else if trimmed.contains("is:issue") || trimmed.contains("is:pr") {
                format!("repo:{repo_full} {trimmed}")
            } else {
                format!("repo:{repo_full} is:issue {trimmed}")
            };

            let search_args = json!({
                "query": search_query,
                "perPage": per_page,
                "page": 1,
            });
            let val = session.call_tool(TOOL_SEARCH_ISSUES, search_args).await?;
            Ok(parse_github_issue_list(&val, &repo_full))
        }
    })
    .await
}

/// Fetches child sub-issues for a parent GitHub issue using MCP `issue_read` (`get_sub_issues`)
/// with a REST `/repos/{owner}/{repo}/issues/{issue_number}/sub_issues` fallback.
pub async fn get_github_issue_subtasks_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueReadParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<Vec<GithubIssueSummary>, String> {
    get_github_issue_subtasks_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None)
        .await
}

/// Fetches child sub-issues for a parent GitHub issue and emits expiry events to `sink` on 401.
pub async fn get_github_issue_subtasks_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueReadParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<Vec<GithubIssueSummary>, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }
    if params.issue_number <= 0 {
        return Err("GitHub issue number must be greater than zero.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let issue_number = params.issue_number;
    let repo_full = format!("{owner}/{repo}");

    run_with_github_mcp_session(http, conn_mutex, record, endpoints, sink, |mut session| {
        async move {
            let read_args = json!({
                "method": ISSUE_READ_METHOD_GET_SUB_ISSUES,
                "owner": owner,
                "repo": repo,
                "issue_number": issue_number,
                "perPage": 100,
                "page": 1,
            });
            let val = match session.call_tool(TOOL_ISSUE_READ, read_args).await {
                Ok(v) => v,
                Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                Err(mcp_err) => fetch_github_sub_issues_via_rest(
                    session.http(),
                    session.access_token(),
                    &owner,
                    &repo,
                    issue_number,
                    endpoints,
                )
                .await
                .map_err(|rest_err| {
                    if is_github_credentials_expired_error(&rest_err) {
                        rest_err
                    } else {
                        format!(
                            "Failed to load sub-issues via {TOOL_ISSUE_READ} ({mcp_err}); REST fallback failed ({rest_err})"
                        )
                    }
                })?,
            };

            let mut summaries = parse_github_issue_list(&val, &repo_full);
            let parent_key = format!("#{issue_number}");
            for summary in &mut summaries {
                if summary.parent_number.is_none() {
                    summary.parent_number = Some(issue_number);
                    summary.parent_key = Some(parent_key.clone());
                }
            }
            Ok(summaries)
        }
    })
    .await
}

async fn fetch_github_sub_issues_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    issue_number: i64,
    endpoints: &GithubEndpoints,
) -> Result<Value, String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{issue_number}/sub_issues?per_page=100");
    let resp = send_logged_reqwest(
        http,
        http.get(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        endpoints.http_fallback.as_ref(),
        GITHUB_ISSUES_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .map_err(|err| format!("GitHub REST sub-issues request failed: {err}"))?;

    if !resp.status.is_success() {
        return Err(format!(
            "GitHub REST sub-issues failed (HTTP {}): {}",
            resp.status,
            resp.text().trim()
        ));
    }
    resp.json::<Value>().map_err(|err| {
        crate::logging::warn(
            "connectors.github.issues",
            "Unexpected GitHub REST sub-issues payload",
            serde_json::json!({
                "owner": owner,
                "repo": repo,
                "issue_number": issue_number,
                "origin_error": err.to_string(),
                "response": resp.text(),
            }),
        );
        format!("Unexpected GitHub REST sub-issues response: {err}")
    })
}

pub async fn get_github_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueReadParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<GithubIssueDetail, String> {
    get_github_issue_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None).await
}

pub async fn get_github_issue_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueReadParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<GithubIssueDetail, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let issue_number = params.issue_number;
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            fetch_github_issue_detail(&mut session, &owner, &repo, issue_number, true).await
        },
    )
    .await
}

#[derive(Debug, Deserialize)]
struct GithubMcpCreatedIssueResponse {
    #[serde(default)]
    id: Option<Value>,
    #[serde(default)]
    number: Option<i64>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    url: Option<String>,
}

fn parse_optional_u64_id(val: Option<&Value>) -> Option<u64> {
    match val? {
        Value::Number(n) => n.as_u64().filter(|&id| id > 0),
        Value::String(s) => s.trim().parse::<u64>().ok().filter(|&id| id > 0),
        _ => None,
    }
}

#[derive(Debug, Deserialize)]
struct GithubRestIssueIdDto {
    id: u64,
}

fn parse_issue_ref_from_url(raw_url: &str) -> Option<(String, String, i64)> {
    let parsed = url::Url::parse(raw_url.trim()).ok()?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return None;
    }
    let segments: Vec<&str> = parsed
        .path_segments()?
        .filter(|segment| !segment.is_empty())
        .collect();
    let (owner, repo, number_seg) = match segments.as_slice() {
        [owner, repo, "issues", num]
        | ["repos", owner, repo, "issues", num]
        | ["api", "v3", "repos", owner, repo, "issues", num] => (*owner, *repo, *num),
        _ => return None,
    };
    let num = number_seg.parse::<i64>().ok().filter(|&n| n > 0)?;
    Some((owner.to_string(), repo.to_string(), num))
}

fn parse_issue_number_from_url(raw_url: &str) -> Option<i64> {
    parse_issue_ref_from_url(raw_url).map(|(_, _, num)| num)
}

pub(crate) fn resolve_github_issue_target(
    issue_key: &str,
    issue_url: Option<&str>,
    repo_path: Option<&str>,
) -> Result<(String, String, i64), String> {
    if let Some(url) = issue_url
        && let Some(parsed) = parse_issue_ref_from_url(url)
    {
        return Ok(parsed);
    }
    let trimmed_key = issue_key.trim().trim_start_matches('#');
    let issue_number = trimmed_key
        .parse::<i64>()
        .ok()
        .filter(|&n| n > 0)
        .ok_or_else(|| {
            format!(
                "Could not determine GitHub issue number from '{issue_key}'. Expected #<number> or a GitHub issue URL."
            )
        })?;
    let (owner, repo) = repo_path
        .and_then(detect_github_owner_repo)
        .ok_or_else(|| {
            format!(
                "Could not determine GitHub owner/repo for issue '{issue_key}'. Set a GitHub issue URL or configure the git 'origin' remote."
            )
        })?;
    Ok((owner, repo, issue_number))
}

pub(crate) fn parse_created_github_issue(
    val: &Value,
    owner: &str,
    repo: &str,
    fallback_title: &str,
) -> Result<CreatedGithubIssue, String> {
    let parsed: GithubMcpCreatedIssueResponse = decode_github_mcp_json(val, "create issue")?;
    let html_url = crate::text::trim_non_empty(parsed.html_url.as_deref());
    let raw_url = crate::text::trim_non_empty(parsed.url.as_deref());
    let number = parsed
        .number
        .filter(|&n| n > 0)
        .or_else(|| html_url.as_deref().and_then(parse_issue_number_from_url))
        .or_else(|| raw_url.as_deref().and_then(parse_issue_number_from_url))
        .ok_or_else(|| {
            crate::logging::warn(
                "connectors.github.issues",
                "GitHub MCP create issue response missing issue number",
                serde_json::json!({ "response": val }),
            );
            "Unexpected GitHub MCP create issue response: missing field `number` and no valid issue URL"
                .to_string()
        })?;
    let title = crate::text::trim_non_empty(parsed.title.as_deref())
        .unwrap_or_else(|| fallback_title.to_string());
    let repo_full = format!("{owner}/{repo}");
    let url = html_url
        .or(raw_url)
        .or_else(|| Some(format!("https://github.com/{repo_full}/issues/{number}")));

    Ok(CreatedGithubIssue {
        id: parse_optional_u64_id(parsed.id.as_ref()),
        number,
        key: format!("#{number}"),
        repo: repo_full,
        title,
        url,
    })
}

pub async fn create_github_issue_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueCreateParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<CreatedGithubIssue, String> {
    create_github_issue_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None).await
}

async fn call_create_github_issue_in_session(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    title: &str,
    body: &str,
    labels: &[String],
) -> Result<CreatedGithubIssue, String> {
    let mut write_args = json!({
        "method": "create",
        "owner": owner,
        "repo": repo,
        "title": title,
        "body": body,
    });
    if !labels.is_empty()
        && let Some(obj) = write_args.as_object_mut()
    {
        obj.insert("labels".to_string(), json!(labels));
    }

    let val = match session.call_tool(TOOL_ISSUE_WRITE, write_args).await {
        Ok(v) => v,
        Err(first_err) if is_github_credentials_expired_error(&first_err) => {
            return Err(first_err);
        }
        Err(first_err) => {
            let mut fallback_args = json!({
                "owner": owner,
                "repo": repo,
                "title": title,
                "body": body,
            });
            if !labels.is_empty()
                && let Some(obj) = fallback_args.as_object_mut()
            {
                obj.insert("labels".to_string(), json!(labels));
            }
            session
                .call_tool(TOOL_CREATE_ISSUE, fallback_args)
                .await
                .map_err(|_| first_err)?
        }
    };

    parse_created_github_issue(&val, owner, repo, title)
}

pub async fn create_github_issue_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueCreateParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<CreatedGithubIssue, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    let title = params.title.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }
    if title.is_empty() {
        return Err("Issue title is required.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let body = params.body.to_string();
    let labels = params.labels.to_vec();

    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            call_create_github_issue_in_session(&mut session, &owner, &repo, &title, &body, &labels)
                .await
        },
    )
    .await
}

enum SubIssueLinkOutcome {
    LinkedViaApi,
    ApiUnavailable,
}

async fn resolve_github_issue_id(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    issue_number: i64,
    known_id: Option<u64>,
    endpoints: &GithubEndpoints,
) -> Result<Option<u64>, String> {
    if let Some(id) = known_id.filter(|&id| id > 0) {
        return Ok(Some(id));
    }
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{issue_number}");
    let resp = send_logged_reqwest(
        http,
        http.get(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        endpoints.http_fallback.as_ref(),
        GITHUB_ISSUES_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .map_err(|err| format!("GitHub API fetch issue ID failed: {err}"))?;

    if !resp.status.is_success() {
        return Ok(None);
    }
    let dto = resp.json::<GithubRestIssueIdDto>().map_err(|err| {
        crate::logging::warn(
            "connectors.github.issues",
            "Unexpected GitHub issue payload while resolving ID",
            serde_json::json!({
                "owner": owner,
                "repo": repo,
                "issue_number": issue_number,
                "origin_error": err.to_string(),
                "response": resp.text(),
            }),
        );
        format!("Unexpected GitHub issue payload while resolving issue ID: {err}")
    })?;
    Ok(Some(dto.id))
}

fn is_sub_issues_api_unavailable_status(status: reqwest::StatusCode) -> bool {
    matches!(
        status,
        reqwest::StatusCode::NOT_FOUND
            | reqwest::StatusCode::FORBIDDEN
            | reqwest::StatusCode::GONE
            | reqwest::StatusCode::UNPROCESSABLE_ENTITY
            | reqwest::StatusCode::NOT_IMPLEMENTED
            | reqwest::StatusCode::BAD_REQUEST
    )
}

async fn try_link_github_sub_issue_via_api(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    main_number: i64,
    sub_issue: &CreatedGithubIssue,
    endpoints: &GithubEndpoints,
) -> Result<SubIssueLinkOutcome, String> {
    let sub_id = resolve_github_issue_id(
        http,
        access_token,
        owner,
        repo,
        sub_issue.number,
        sub_issue.id,
        endpoints,
    )
    .await?;

    let Some(sub_issue_id) = sub_id else {
        return Ok(SubIssueLinkOutcome::ApiUnavailable);
    };

    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{main_number}/sub_issues");
    let resp = send_logged_reqwest(
        http,
        http.post(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .json(&json!({ "sub_issue_id": sub_issue_id })),
        endpoints.http_fallback.as_ref(),
        GITHUB_ISSUES_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .map_err(|err| format!("GitHub sub-issues API request failed: {err}"))?;

    if resp.status.is_success() {
        return Ok(SubIssueLinkOutcome::LinkedViaApi);
    }

    if is_sub_issues_api_unavailable_status(resp.status) {
        return Ok(SubIssueLinkOutcome::ApiUnavailable);
    }

    Err(format!(
        "GitHub sub-issues API failed (HTTP {}): {}",
        resp.status,
        resp.text().trim()
    ))
}

async fn post_github_issue_comment_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    issue_number: i64,
    comment_body: &str,
    endpoints: &GithubEndpoints,
) -> Result<(), String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{issue_number}/comments");
    let resp = send_logged_reqwest(
        http,
        http.post(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .json(&json!({ "body": comment_body })),
        endpoints.http_fallback.as_ref(),
        GITHUB_ISSUES_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .map_err(|err| format!("GitHub API create comment request failed: {err}"))?;

    if !resp.status.is_success() {
        return Err(format!(
            "GitHub API create comment failed (HTTP {}): {}",
            resp.status,
            resp.text().trim()
        ));
    }
    Ok(())
}

struct GithubCrossRefTarget<'a> {
    owner: &'a str,
    repo: &'a str,
    main_number: i64,
    main_body: &'a str,
}

async fn add_github_subtask_cross_references(
    http: &reqwest::Client,
    access_token: &str,
    target: GithubCrossRefTarget<'_>,
    subtasks: &[(usize, CreatedGithubIssue)],
    endpoints: &GithubEndpoints,
) -> Vec<crate::domains::issues::FailedSubtaskCreation> {
    let mut failures = Vec::new();
    let mut checklist_lines = Vec::with_capacity(subtasks.len());

    for (idx, sub) in subtasks {
        let parent_ref = format!("Parent issue: #{}", target.main_number);
        if let Err(err) = post_github_issue_comment_via_rest(
            http,
            access_token,
            target.owner,
            target.repo,
            sub.number,
            &parent_ref,
            endpoints,
        )
        .await
        {
            failures.push(crate::domains::issues::FailedSubtaskCreation {
                index: *idx,
                title: sub.title.clone(),
                error: format!(
                    "Sub-task {} created, but cross-reference linking failed: {err}",
                    sub.key
                ),
            });
        }
        checklist_lines.push(format!("- [ ] {} {}", sub.key, sub.title));
    }

    if !checklist_lines.is_empty() {
        let section = format!("## Sub-tasks\n{}", checklist_lines.join("\n"));
        let updated_body = if target.main_body.trim().is_empty() {
            section.clone()
        } else {
            format!("{}\n\n{section}", target.main_body.trim_end())
        };
        if patch_github_issue_via_rest(
            http,
            access_token,
            target.owner,
            target.repo,
            target.main_number,
            &json!({ "body": updated_body }),
            endpoints,
        )
        .await
        .is_err()
        {
            let _ = post_github_issue_comment_via_rest(
                http,
                access_token,
                target.owner,
                target.repo,
                target.main_number,
                &section,
                endpoints,
            )
            .await;
        }
    }

    failures
}

pub async fn create_github_issue_with_subtasks_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueWithSubtasksCreateParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<CreatedGithubIssueWithSubtasks, String> {
    create_github_issue_with_subtasks_with_endpoints_and_sink(
        http, conn_mutex, params, endpoints, None,
    )
    .await
}

pub async fn create_github_issue_with_subtasks_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueWithSubtasksCreateParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<CreatedGithubIssueWithSubtasks, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    let title = params.title.trim().to_string();
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }
    if title.is_empty() {
        return Err("Issue title is required.".to_string());
    }
    for (idx, sub) in params.subtasks.iter().enumerate() {
        if sub.title.trim().is_empty() {
            return Err(format!("Sub-task {} title cannot be empty.", idx + 1));
        }
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    let main_body = params.body.to_string();
    let labels = params.labels.to_vec();
    let subtask_inputs = params.subtasks.to_vec();

    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            let main_issue = call_create_github_issue_in_session(
                &mut session,
                &owner,
                &repo,
                &title,
                &main_body,
                &labels,
            )
            .await?;

            let mut created_subtasks = Vec::with_capacity(subtask_inputs.len());
            let mut failed_subtasks = Vec::new();
            let mut fallback_subtasks = Vec::new();

            for (index, sub) in subtask_inputs.iter().enumerate() {
                let sub_title = sub.title.trim();
                let created_sub = match call_create_github_issue_in_session(
                    &mut session,
                    &owner,
                    &repo,
                    sub_title,
                    &sub.description,
                    &labels,
                )
                .await
                {
                    Ok(issue) => issue,
                    Err(err) => {
                        failed_subtasks.push(crate::domains::issues::FailedSubtaskCreation {
                            index,
                            title: sub_title.to_string(),
                            error: err,
                        });
                        continue;
                    }
                };

                match try_link_github_sub_issue_via_api(
                    session.http(),
                    session.access_token(),
                    &owner,
                    &repo,
                    main_issue.number,
                    &created_sub,
                    endpoints,
                )
                .await
                {
                    Ok(SubIssueLinkOutcome::LinkedViaApi) => {}
                    Ok(SubIssueLinkOutcome::ApiUnavailable) => {
                        fallback_subtasks.push((index, created_sub.clone()));
                    }
                    Err(link_err) => {
                        failed_subtasks.push(crate::domains::issues::FailedSubtaskCreation {
                            index,
                            title: sub_title.to_string(),
                            error: format!(
                                "Created {}, but linking to {} failed: {link_err}",
                                created_sub.key, main_issue.key
                            ),
                        });
                    }
                }
                created_subtasks.push(created_sub);
            }

            if !fallback_subtasks.is_empty() {
                let fallback_failures = add_github_subtask_cross_references(
                    session.http(),
                    session.access_token(),
                    GithubCrossRefTarget {
                        owner: &owner,
                        repo: &repo,
                        main_number: main_issue.number,
                        main_body: &main_body,
                    },
                    &fallback_subtasks,
                    endpoints,
                )
                .await;
                failed_subtasks.extend(fallback_failures);
            }

            Ok(CreatedGithubIssueWithSubtasks {
                main_issue,
                subtasks: created_subtasks,
                failed_subtasks,
            })
        },
    )
    .await
}

async fn resolve_github_assignee_login(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    record: &mut ConnectorRecord,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<String, String> {
    if let Some(login) = extract_github_login_from_account_name(record.account_name.as_deref()) {
        return Ok(login);
    }

    let refreshed =
        refresh_github_token_if_needed_with_sink(http, conn_mutex, record.clone(), endpoints, sink)
            .await?;
    *record = refreshed;
    let token = record.access_token.as_deref().unwrap_or("");
    let profile = fetch_github_user(http, token, endpoints).await?;
    Ok(profile.login)
}

fn is_missing_mcp_tool_error(err: &str, tool_name: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    let tool_lower = tool_name.to_ascii_lowercase();
    lower.contains("error (-32601)")
        || lower.contains("unknown tool")
        || lower.contains("tool not found")
        || lower.contains("no such tool")
        || lower.contains("unsupported tool")
        || lower.contains("method not found")
        || (lower.contains(&tool_lower)
            && (lower.contains("not found")
                || lower.contains("not exposed")
                || lower.contains("not supported")
                || lower.contains("not enabled")
                || lower.contains("not available")
                || lower.contains("unknown")))
}

async fn patch_github_issue_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    issue_number: i64,
    body: &Value,
    endpoints: &GithubEndpoints,
) -> Result<(), String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/issues/{issue_number}");
    let resp = send_logged_reqwest(
        http,
        http.patch(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28")
            .json(body),
        endpoints.http_fallback.as_ref(),
        GITHUB_ISSUES_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .map_err(|err| format!("GitHub API update issue request failed: {err}"))?;

    if !resp.status.is_success() {
        let body_text = resp.text();
        let mut err = format!(
            "GitHub API update issue failed (HTTP {}): {}",
            resp.status,
            body_text.trim()
        );
        if resp.status == reqwest::StatusCode::NOT_FOUND {
            err.push_str(&format!(
                "\nHint: GitHub returned 404 for '{owner}/{repo}#{issue_number}'. Check that the issue exists and the assigned GitHub account has access."
            ));
        } else if resp.status == reqwest::StatusCode::FORBIDDEN {
            err.push_str(&format!(
                "\nHint: GitHub returned 403 Forbidden for '{owner}/{repo}#{issue_number}'. Check that the assigned GitHub account has write access (repo scope)."
            ));
        }
        return Err(err);
    }

    Ok(())
}

fn has_github_repo_write_scope(scope: Option<&str>) -> bool {
    match scope.map(str::trim).filter(|s| !s.is_empty()) {
        None => true,
        Some(raw) => raw
            .split(|c: char| c.is_whitespace() || c == ',')
            .any(|token| matches!(token.trim(), "repo" | "public_repo")),
    }
}

fn map_github_write_error(err: String) -> String {
    let lower = err.to_ascii_lowercase();
    if lower.contains("forbidden")
        || lower.contains("http 403")
        || lower.contains("resource not accessible")
        || lower.contains("scope")
    {
        format!(
            "{err}. Check that your GitHub account has repository write access (repo scope) or reconnect in Settings → Connectors."
        )
    } else {
        err
    }
}

fn parse_updated_github_issue(
    val: &Value,
    owner: &str,
    repo: &str,
    issue_number: i64,
    fallback_title: &str,
) -> Result<UpdatedGithubIssue, String> {
    let parsed: GithubMcpCreatedIssueResponse = decode_github_mcp_json(val, "update issue")?;
    let html_url = crate::text::trim_non_empty(parsed.html_url.as_deref());
    let raw_url = crate::text::trim_non_empty(parsed.url.as_deref());
    let number = parsed
        .number
        .filter(|&n| n > 0)
        .or_else(|| html_url.as_deref().and_then(parse_issue_number_from_url))
        .or_else(|| raw_url.as_deref().and_then(parse_issue_number_from_url))
        .unwrap_or(issue_number);
    let title = crate::text::trim_non_empty(parsed.title.as_deref())
        .unwrap_or_else(|| fallback_title.to_string());
    let repo_full = format!("{owner}/{repo}");
    let url = html_url
        .or(raw_url)
        .or_else(|| Some(format!("https://github.com/{repo_full}/issues/{number}")));

    Ok(UpdatedGithubIssue {
        number,
        key: format!("#{number}"),
        repo: repo_full,
        title,
        url,
    })
}

#[allow(dead_code)]
pub async fn update_github_issue_content_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueContentUpdateParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<UpdatedGithubIssue, String> {
    update_github_issue_content_with_endpoints_and_sink(http, conn_mutex, params, endpoints, None)
        .await
}

pub async fn update_github_issue_content_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    params: GithubIssueContentUpdateParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<UpdatedGithubIssue, String> {
    let owner = params.owner.trim().to_string();
    let repo = params.repo.trim().to_string();
    let title = params.title.trim().to_string();
    let issue_number = params.issue_number;
    if owner.is_empty() || repo.is_empty() {
        return Err("GitHub owner and repo are required.".to_string());
    }
    if issue_number <= 0 {
        return Err("GitHub issue number must be a positive integer.".to_string());
    }
    if title.is_empty() {
        return Err("Issue title is required.".to_string());
    }

    let record =
        resolve_context_github_connector(conn_mutex, params.connector_id, params.project_id)?;
    if !has_github_repo_write_scope(record.scope.as_deref()) {
        return Err(
            "GitHub account does not have repository write permission (repo scope). Reconnect GitHub in Settings → Connectors to grant write access."
                .to_string(),
        );
    }

    let body = params.body.to_string();
    let owner_for_call = owner.clone();
    let repo_for_call = repo.clone();
    let title_for_call = title.clone();
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            let tools = match session.list_tools().await {
                Ok(t) => t,
                Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                Err(_) => std::collections::HashSet::new(),
            };
            if tools.is_empty() || tools.contains(TOOL_ISSUE_WRITE) {
                let write_args = json!({
                    "method": "update",
                    "owner": owner_for_call,
                    "repo": repo_for_call,
                    "issue_number": issue_number,
                    "title": title_for_call,
                    "body": body,
                });
                match session.call_tool(TOOL_ISSUE_WRITE, write_args).await {
                    Ok(val) => {
                        return parse_updated_github_issue(
                            &val,
                            &owner_for_call,
                            &repo_for_call,
                            issue_number,
                            &title_for_call,
                        );
                    }
                    Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                    Err(err) if is_missing_mcp_tool_error(&err, TOOL_ISSUE_WRITE) => {}
                    Err(err) => return Err(map_github_write_error(err)),
                }
            }

            let rest_body = json!({
                "title": title_for_call,
                "body": body,
            });
            patch_github_issue_via_rest(
                session.http(),
                session.access_token(),
                &owner_for_call,
                &repo_for_call,
                issue_number,
                &rest_body,
                endpoints,
            )
            .await
            .map_err(map_github_write_error)?;

            let repo_full = format!("{owner_for_call}/{repo_for_call}");
            Ok(UpdatedGithubIssue {
                number: issue_number,
                key: format!("#{issue_number}"),
                repo: repo_full.clone(),
                title: title_for_call,
                url: Some(format!(
                    "https://github.com/{repo_full}/issues/{issue_number}"
                )),
            })
        },
    )
    .await
}

async fn assign_github_issue_via_mcp_or_rest(
    session: &mut McpClient,
    tools: &std::collections::HashSet<String>,
    owner: &str,
    repo: &str,
    issue_number: i64,
    login: &str,
    endpoints: &GithubEndpoints,
) -> Result<(), String> {
    if tools.is_empty() || tools.contains(TOOL_ISSUE_WRITE) {
        let assign_args = json!({
            "method": "update",
            "owner": owner,
            "repo": repo,
            "issue_number": issue_number,
            "assignees": [login],
        });
        match session.call_tool(TOOL_ISSUE_WRITE, assign_args).await {
            Ok(_) => return Ok(()),
            Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
            Err(err) if is_missing_mcp_tool_error(&err, TOOL_ISSUE_WRITE) => {}
            Err(err) => return Err(err),
        }
    }

    let body = json!({ "assignees": [login] });
    patch_github_issue_via_rest(
        session.http(),
        session.access_token(),
        owner,
        repo,
        issue_number,
        &body,
        endpoints,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_github_issue_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    issue_key: &str,
    issue_url: Option<&str>,
    target_status: &str,
    assign_to_me: bool,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<crate::domains::issues::IssueUpdateOutcome, String> {
    let normalized_status =
        crate::domains::issues::resolve_github_issue_status(target_status)?.to_string();
    let repo_path = {
        let conn = crate::diagnostics::lock_db_mutex(
            conn_mutex,
            "github_mcp::update_github_issue_repo_path",
        )?;
        crate::domains::projects::get_project(&conn, project_id)
            .map_err(|e| e.to_string())?
            .map(|p| p.path)
    };
    let (owner, repo, issue_number) =
        resolve_github_issue_target(issue_key, issue_url, repo_path.as_deref())?;

    let mut record = resolve_context_github_connector(conn_mutex, None, Some(project_id))?;
    let assigned_user = if assign_to_me {
        Some(resolve_github_assignee_login(http, conn_mutex, &mut record, endpoints, sink).await?)
    } else {
        None
    };

    let assigned_for_call = assigned_user.clone();
    let owner_for_call = owner.clone();
    let repo_for_call = repo.clone();
    let status_for_call = normalized_status.clone();
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            let tools = match session.list_tools().await {
                Ok(t) => t,
                Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                Err(_) => std::collections::HashSet::new(),
            };
            let mcp_has_status_tool = tools.is_empty() || tools.contains(TOOL_UPDATE_ISSUE_STATUS);

            if mcp_has_status_tool {
                let status_args = json!({
                    "owner": owner_for_call,
                    "repo": repo_for_call,
                    "issue_number": issue_number,
                    "status": status_for_call,
                });
                match session
                    .call_tool(TOOL_UPDATE_ISSUE_STATUS, status_args)
                    .await
                {
                    Ok(_) => {
                        if let Some(ref login) = assigned_for_call {
                            assign_github_issue_via_mcp_or_rest(
                                &mut session,
                                &tools,
                                &owner_for_call,
                                &repo_for_call,
                                issue_number,
                                login,
                                endpoints,
                            )
                            .await?;
                        }
                        return Ok(());
                    }
                    Err(err) if is_github_credentials_expired_error(&err) => return Err(err),
                    Err(err) if is_missing_mcp_tool_error(&err, TOOL_UPDATE_ISSUE_STATUS) => {}
                    Err(err) => return Err(err),
                }
            }

            let mut rest_body = json!({
                "status": status_for_call,
            });
            if let Some(ref login) = assigned_for_call
                && let Some(obj) = rest_body.as_object_mut()
            {
                obj.insert("assignees".to_string(), json!([login]));
            }
            patch_github_issue_via_rest(
                session.http(),
                session.access_token(),
                &owner_for_call,
                &repo_for_call,
                issue_number,
                &rest_body,
                endpoints,
            )
            .await
        },
    )
    .await?;

    let formatted_key = format!("#{issue_number}");
    let details = match assigned_user.as_deref() {
        Some(login) => format!(
            "Updated GitHub issue {owner}/{repo}{formatted_key} to '{normalized_status}' and assigned to {login}"
        ),
        None => {
            format!("Updated GitHub issue {owner}/{repo}{formatted_key} to '{normalized_status}'")
        }
    };
    Ok(crate::domains::issues::IssueUpdateOutcome {
        provider: crate::domains::issues::ISSUE_SOURCE_GITHUB.to_string(),
        issue_key: formatted_key,
        status: normalized_status,
        assigned_user,
        details,
    })
}

async fn fetch_github_issue_detail(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    issue_number: i64,
    include_comments: bool,
) -> Result<GithubIssueDetail, String> {
    let read_args = json!({
        "method": ISSUE_READ_METHOD_GET,
        "owner": owner,
        "repo": repo,
        "issue_number": issue_number,
    });
    let val = session.call_tool(TOOL_ISSUE_READ, read_args).await?;
    let repo_full = format!("{owner}/{repo}");
    let mut detail =
        parse_github_issue_detail(&val, &repo_full, issue_number).ok_or_else(|| {
            format!("Unexpected GitHub MCP issue_read response for {repo_full}#{issue_number}")
        })?;

    if include_comments && detail.comments.is_empty() {
        let comments_args = json!({
            "method": ISSUE_READ_METHOD_GET_COMMENTS,
            "owner": owner,
            "repo": repo,
            "issue_number": issue_number,
        });
        if let Ok(comments_val) = session.call_tool(TOOL_ISSUE_READ, comments_args).await {
            detail.comments = parse_github_comments(&comments_val);
        }
    }

    Ok(detail)
}

fn non_empty_str(val: Option<&Value>) -> Option<String> {
    val.and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(String::from)
}

fn extract_issue_array(val: &Value) -> Vec<Value> {
    if let Some(arr) = val.as_array() {
        return arr.clone();
    }
    for key in ["items", "issues", "sub_issues", "nodes", "results", "data"] {
        if let Some(arr) = val.get(key).and_then(|v| v.as_array()) {
            return arr.clone();
        }
    }
    Vec::new()
}

fn extract_labels(item: &Value) -> Vec<String> {
    item.get("labels")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|label| {
                    label
                        .as_str()
                        .map(String::from)
                        .or_else(|| non_empty_str(label.get("name")))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn extract_assignee(item: &Value) -> Option<String> {
    if let Some(arr) = item.get("assignees").and_then(|v| v.as_array()) {
        let names: Vec<String> = arr
            .iter()
            .filter_map(|a| non_empty_str(a.get("login")).or_else(|| non_empty_str(a.get("name"))))
            .collect();
        if !names.is_empty() {
            return Some(names.join(", "));
        }
    }
    if let Some(login) = item
        .get("assignee")
        .and_then(|a| non_empty_str(a.get("login")).or_else(|| non_empty_str(a.get("name"))))
    {
        return Some(login);
    }
    None
}

#[derive(Debug, Deserialize)]
struct GithubMcpParentIssueDto {
    #[serde(default)]
    number: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct GithubMcpIssueParentFieldsDto {
    #[serde(default)]
    has_parent: Option<bool>,
    #[serde(default)]
    parent: Option<GithubMcpParentIssueDto>,
    #[serde(default)]
    parent_issue_url: Option<String>,
}

impl GithubMcpIssueParentFieldsDto {
    fn into_parent_link(self) -> (Option<i64>, Option<String>) {
        if self.has_parent == Some(false) {
            return (None, None);
        }
        let parent_number = self
            .parent
            .and_then(|parent| parent.number)
            .filter(|&num| num > 0)
            .or_else(|| {
                crate::text::trim_non_empty(self.parent_issue_url.as_deref())
                    .and_then(|parent_url| parse_issue_number_from_url(&parent_url))
            });
        let parent_key = parent_number.map(|num| format!("#{num}"));
        (parent_number, parent_key)
    }
}

fn parse_github_parent_link(item: &Value) -> (Option<i64>, Option<String>) {
    match serde_json::from_value::<GithubMcpIssueParentFieldsDto>(item.clone()) {
        Ok(fields) => fields.into_parent_link(),
        Err(err) => {
            crate::logging::warn(
                "connectors.github.issues",
                "Unexpected GitHub MCP parent link fields",
                serde_json::json!({
                    "origin_error": err.to_string(),
                    "response": item,
                }),
            );
            (None, None)
        }
    }
}

fn parse_sub_issues_summary(item: &Value) -> Option<GithubSubIssuesSummary> {
    let raw = item.get("sub_issues_summary").filter(|v| !v.is_null())?;
    match serde_json::from_value::<GithubSubIssuesSummary>(raw.clone()) {
        Ok(summary) => Some(summary),
        Err(err) => {
            crate::logging::warn(
                "connectors.github.issues",
                "Unexpected GitHub sub_issues_summary payload",
                serde_json::json!({
                    "origin_error": err.to_string(),
                    "response": raw,
                }),
            );
            None
        }
    }
}

const GITHUB_ISSUE_STATUS_UNKNOWN: &str = "unknown";

fn parse_planning_status_candidate(val: Option<&Value>) -> Option<String> {
    let raw = val?;
    if let Some(s) = raw.as_str() {
        return crate::domains::issues::resolve_github_issue_status(s)
            .ok()
            .map(ToString::to_string);
    }
    for key in ["name", "value", "title", "label"] {
        if let Some(s) = raw.get(key).and_then(|v| v.as_str())
            && let Ok(resolved) = crate::domains::issues::resolve_github_issue_status(s)
        {
            return Some(resolved.to_string());
        }
    }
    None
}

fn extract_project_item_planning_status(project_item: &Value) -> Option<String> {
    for key in ["status", "planning_status", "planningStatus"] {
        if let Some(resolved) = parse_planning_status_candidate(project_item.get(key)) {
            return Some(resolved);
        }
    }
    for key in ["fieldValueByName", "field_value_by_name"] {
        if let Some(resolved) = parse_planning_status_candidate(project_item.get(key)) {
            return Some(resolved);
        }
    }
    for key in ["field_values", "fieldValues"] {
        if let Some(container) = project_item.get(key) {
            for field_val in extract_issue_array(container) {
                let is_status_field = field_val
                    .get("field")
                    .and_then(|f| f.get("name"))
                    .and_then(|n| n.as_str())
                    .is_none_or(|n| n.trim().eq_ignore_ascii_case("status"));
                if is_status_field
                    && let Some(resolved) = parse_planning_status_candidate(Some(&field_val))
                {
                    return Some(resolved);
                }
            }
        }
    }
    None
}

fn parse_github_planning_status(item: &Value) -> String {
    for key in [
        "status",
        "planning_status",
        "planningStatus",
        "project_status",
        "projectStatus",
    ] {
        if let Some(resolved) = parse_planning_status_candidate(item.get(key)) {
            return resolved;
        }
    }
    for key in ["project_items", "projectItems", "projects"] {
        if let Some(container) = item.get(key) {
            for project_item in extract_issue_array(container) {
                if let Some(resolved) = extract_project_item_planning_status(&project_item) {
                    return resolved;
                }
            }
        }
    }
    GITHUB_ISSUE_STATUS_UNKNOWN.to_string()
}

fn parse_github_issue_summary(item: &Value, default_repo: &str) -> Option<GithubIssueSummary> {
    // Filter out pull requests returned by GitHub's search/list issues endpoints
    if item.get("pull_request").is_some_and(|v| !v.is_null()) {
        return None;
    }

    let number = item.get("number").and_then(|v| v.as_i64())?;
    let summary = non_empty_str(item.get("title"))
        .or_else(|| non_empty_str(item.get("summary")))
        .unwrap_or_else(|| format!("Issue #{number}"));
    let url = non_empty_str(item.get("html_url")).or_else(|| non_empty_str(item.get("url")));
    let labels = extract_labels(item);
    let issue_type = item
        .get("type")
        .and_then(|t| non_empty_str(t.get("name")).or_else(|| t.as_str().map(String::from)))
        .or_else(|| labels.first().cloned());
    let (parent_number, parent_key) = parse_github_parent_link(item);
    let sub_issues_summary = parse_sub_issues_summary(item);

    Some(GithubIssueSummary {
        key: format!("#{number}"),
        number,
        repo: default_repo.to_string(),
        summary,
        status: Some(parse_github_planning_status(item)),
        priority: None,
        issue_type,
        assignee: extract_assignee(item),
        labels,
        updated: non_empty_str(item.get("updated_at"))
            .or_else(|| non_empty_str(item.get("updatedAt"))),
        url,
        parent_key,
        parent_number,
        sub_issues_summary,
    })
}

fn parse_github_issue_list(val: &Value, default_repo: &str) -> Vec<GithubIssueSummary> {
    extract_issue_array(val)
        .iter()
        .filter_map(|item| parse_github_issue_summary(item, default_repo))
        .collect()
}

fn parse_github_issue_detail(
    val: &Value,
    default_repo: &str,
    fallback_number: i64,
) -> Option<GithubIssueDetail> {
    let item = val.get("issue").unwrap_or(val);
    let number = item
        .get("number")
        .and_then(|v| v.as_i64())
        .unwrap_or(fallback_number);
    let summary = non_empty_str(item.get("title"))
        .or_else(|| non_empty_str(item.get("summary")))
        .unwrap_or_else(|| format!("Issue #{number}"));
    let labels = extract_labels(item);
    let issue_type = item
        .get("type")
        .and_then(|t| non_empty_str(t.get("name")).or_else(|| t.as_str().map(String::from)))
        .or_else(|| labels.first().cloned());
    let (parent_number, parent_key) = parse_github_parent_link(item);
    let sub_issues_summary = parse_sub_issues_summary(item);

    Some(GithubIssueDetail {
        key: format!("#{number}"),
        number,
        repo: default_repo.to_string(),
        summary,
        status: Some(parse_github_planning_status(item)),
        priority: None,
        issue_type,
        assignee: extract_assignee(item),
        reporter: item
            .get("user")
            .or_else(|| item.get("author"))
            .and_then(|u| non_empty_str(u.get("login")).or_else(|| non_empty_str(u.get("name")))),
        labels,
        created: non_empty_str(item.get("created_at"))
            .or_else(|| non_empty_str(item.get("createdAt"))),
        updated: non_empty_str(item.get("updated_at"))
            .or_else(|| non_empty_str(item.get("updatedAt"))),
        description: item
            .get("body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        comments: Vec::new(),
        url: non_empty_str(item.get("html_url")).or_else(|| non_empty_str(item.get("url"))),
        parent_key,
        parent_number,
        sub_issues_summary,
    })
}

fn parse_github_comments(val: &Value) -> Vec<GithubComment> {
    let arr = if let Some(a) = val.as_array() {
        a.clone()
    } else if let Some(a) = val.get("comments").and_then(|v| v.as_array()) {
        a.clone()
    } else if let Some(a) = val.get("items").and_then(|v| v.as_array()) {
        a.clone()
    } else {
        Vec::new()
    };

    arr.iter()
        .filter_map(|c| {
            let body = c.get("body").and_then(|v| v.as_str())?.trim().to_string();
            if body.is_empty() {
                return None;
            }
            let author = c.get("user").or_else(|| c.get("author")).and_then(|u| {
                non_empty_str(u.get("login")).or_else(|| non_empty_str(u.get("name")))
            });
            let created =
                non_empty_str(c.get("created_at")).or_else(|| non_empty_str(c.get("createdAt")));
            Some(GithubComment {
                author,
                created,
                body,
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::connectors::github::{GITHUB_API_BASE_URL, MCP_ENDPOINT, PROVIDER_ID};
    use crate::domains::connectors::mcp::{HttpFallbackTransport, HttpResponseData};
    use crate::domains::connectors::repository::{get_connector, upsert_connector};
    use crate::domains::projects::set_project_github_connector;

    #[test]
    fn parses_github_issue_list_and_filters_pull_requests() {
        let payload = json!({
            "items": [
                {
                    "number": 42,
                    "title": "Fix OAuth redirect",
                    "state": "open",
                    "html_url": "https://github.com/acme/app/issues/42",
                    "assignee": { "login": "alice" },
                    "labels": [{ "name": "bug" }, { "name": "auth" }],
                    "updated_at": "2026-11-23T10:00:00Z"
                },
                {
                    "number": 43,
                    "title": "PR disguised as issue",
                    "state": "open",
                    "pull_request": { "url": "https://api.github.com/repos/acme/app/pulls/43" }
                }
            ]
        });

        let parsed = parse_github_issue_list(&payload, "acme/app");
        assert_eq!(parsed.len(), 1);
        assert_eq!(parsed[0].key, "#42");
        assert_eq!(parsed[0].number, 42);
        assert_eq!(parsed[0].repo, "acme/app");
        assert_eq!(parsed[0].summary, "Fix OAuth redirect");
        assert_eq!(parsed[0].status.as_deref(), Some("unknown"));
        assert_eq!(parsed[0].assignee.as_deref(), Some("alice"));
        assert_eq!(parsed[0].labels, vec!["bug", "auth"]);
        assert_eq!(parsed[0].issue_type.as_deref(), Some("bug"));

        let multi_assignee_payload = json!({
            "items": [
                {
                    "number": 55,
                    "title": "Shared issue",
                    "state": "open",
                    "assignee": { "login": "alice" },
                    "assignees": [{ "login": "alice" }, { "login": "octocat" }],
                    "html_url": "https://github.com/acme/app/issues/55"
                }
            ]
        });
        let multi = parse_github_issue_list(&multi_assignee_payload, "acme/app");
        assert_eq!(multi.len(), 1);
        assert_eq!(multi[0].assignee.as_deref(), Some("alice, octocat"));
    }

    #[test]
    fn parses_github_issue_parent_subtask_and_backward_compat_deserialization() {
        let payload = json!({
            "items": [
                {
                    "number": 10,
                    "title": "Parent issue",
                    "state": "open"
                },
                {
                    "number": 11,
                    "title": "Sub-issue with parent object",
                    "state": "open",
                    "parent": { "number": 10, "title": "Parent issue" }
                },
                {
                    "number": 12,
                    "title": "Sub-issue with parent_issue_url only",
                    "state": "open",
                    "parent_issue_url": "https://api.github.com/repos/acme/app/issues/10"
                },
                {
                    "number": 13,
                    "title": "Sub-issue with web parent_issue_url and invalid parent number",
                    "state": "open",
                    "parent": { "number": 0 },
                    "parent_issue_url": "https://github.com/acme/app/issues/42"
                }
            ]
        });

        let parsed = parse_github_issue_list(&payload, "acme/app");
        assert_eq!(parsed.len(), 4);

        assert_eq!(parsed[0].parent_number, None);
        assert_eq!(parsed[0].parent_key, None);

        assert_eq!(parsed[1].parent_number, Some(10));
        assert_eq!(parsed[1].parent_key.as_deref(), Some("#10"));

        assert_eq!(parsed[2].parent_number, Some(10));
        assert_eq!(parsed[2].parent_key.as_deref(), Some("#10"));

        assert_eq!(parsed[3].parent_number, Some(42));
        assert_eq!(parsed[3].parent_key.as_deref(), Some("#42"));

        // Existing serialized payload without parent_key / parent_number / sub_issues_summary deserializes with defaults
        let legacy_json = r##"{
            "key": "#99",
            "number": 99,
            "repo": "acme/app",
            "summary": "Legacy issue",
            "status": "open",
            "priority": null,
            "issue_type": null,
            "assignee": null,
            "labels": [],
            "updated": null,
            "url": null
        }"##;
        let deserialized: GithubIssueSummary = serde_json::from_str(legacy_json).unwrap();
        assert_eq!(deserialized.number, 99);
        assert_eq!(deserialized.parent_key, None);
        assert_eq!(deserialized.parent_number, None);
        assert_eq!(deserialized.sub_issues_summary, None);
    }

    #[test]
    fn parses_sub_issues_summary_into_summary_and_detail() {
        let payload = json!({
            "items": [
                {
                    "number": 220,
                    "title": "Parent issue with sub-tasks",
                    "state": "OPEN",
                    "sub_issues_summary": {
                        "total": 3,
                        "completed": 1,
                        "percent_completed": 33
                    },
                    "html_url": "https://github.com/acme/app/issues/220"
                },
                {
                    "number": 221,
                    "title": "Issue with zero sub-tasks",
                    "state": "OPEN",
                    "sub_issues_summary": {
                        "total": 0,
                        "completed": 0,
                        "percent_completed": 0
                    }
                },
                {
                    "number": 222,
                    "title": "Issue with null sub_issues_summary",
                    "state": "OPEN",
                    "sub_issues_summary": null
                }
            ]
        });

        let parsed = parse_github_issue_list(&payload, "acme/app");
        assert_eq!(parsed.len(), 3);
        assert_eq!(
            parsed[0].sub_issues_summary,
            Some(GithubSubIssuesSummary {
                total: 3,
                completed: 1,
                percent_completed: 33,
            })
        );
        assert_eq!(
            parsed[1].sub_issues_summary,
            Some(GithubSubIssuesSummary {
                total: 0,
                completed: 0,
                percent_completed: 0,
            })
        );
        assert_eq!(parsed[2].sub_issues_summary, None);
    }

    #[test]
    fn parses_issue_read_parent_fields_with_has_parent_true_and_false() {
        let parent_payload = json!({
            "number": 187,
            "title": "Parent issue",
            "state": "OPEN",
            "has_parent": false,
            "has_children": true,
            "sub_issues_summary": {
                "total": 2,
                "completed": 0,
                "percent_completed": 0
            },
            "html_url": "https://github.com/kaz231/klingkrunk/issues/187"
        });
        let parent_detail =
            parse_github_issue_detail(&parent_payload, "kaz231/klingkrunk", 187).unwrap();
        assert_eq!(parent_detail.parent_number, None);
        assert_eq!(parent_detail.parent_key, None);
        assert_eq!(
            parent_detail.sub_issues_summary,
            Some(GithubSubIssuesSummary {
                total: 2,
                completed: 0,
                percent_completed: 0,
            })
        );

        let subtask_payload = json!({
            "number": 188,
            "title": "Sub-task issue",
            "state": "OPEN",
            "has_parent": true,
            "has_children": false,
            "parent": {
                "number": 187,
                "title": "Parent issue",
                "state": "OPEN",
                "url": "https://github.com/kaz231/klingkrunk/issues/187",
                "repository": "kaz231/klingkrunk"
            },
            "html_url": "https://github.com/kaz231/klingkrunk/issues/188"
        });
        let subtask_detail =
            parse_github_issue_detail(&subtask_payload, "kaz231/klingkrunk", 188).unwrap();
        assert_eq!(subtask_detail.parent_number, Some(187));
        assert_eq!(subtask_detail.parent_key.as_deref(), Some("#187"));

        let has_parent_without_parent = json!({
            "number": 189,
            "title": "Missing parent object",
            "state": "OPEN",
            "has_parent": true
        });
        assert_eq!(
            parse_github_parent_link(&has_parent_without_parent),
            (None, None)
        );

        let has_parent_false_ignores_parent = json!({
            "number": 190,
            "title": "Explicitly no parent",
            "state": "OPEN",
            "has_parent": false,
            "parent": { "number": 187 }
        });
        assert_eq!(
            parse_github_parent_link(&has_parent_false_ignores_parent),
            (None, None)
        );
    }

    #[test]
    fn parses_github_issue_detail_and_comments() {
        let detail_payload = json!({
            "number": 17,
            "title": "Add GitHub Issues support",
            "state": "open",
            "body": "Detailed markdown body",
            "user": { "login": "kamil" },
            "assignees": [{ "login": "alice" }, { "login": "bob" }],
            "labels": ["enhancement"],
            "created_at": "2026-11-20T08:00:00Z",
            "updated_at": "2026-11-23T09:00:00Z",
            "html_url": "https://github.com/acme/app/issues/17"
        });

        let detail = parse_github_issue_detail(&detail_payload, "acme/app", 17).unwrap();
        assert_eq!(detail.key, "#17");
        assert_eq!(detail.status.as_deref(), Some("unknown"));
        assert_eq!(detail.reporter.as_deref(), Some("kamil"));
        assert_eq!(detail.assignee.as_deref(), Some("alice, bob"));
        assert_eq!(detail.description, "Detailed markdown body");

        let comments_payload = json!([
            {
                "user": { "login": "alice" },
                "created_at": "2026-11-21T12:00:00Z",
                "body": "Looks good!"
            },
            {
                "user": { "login": "bob" },
                "body": "   "
            }
        ]);
        let comments = parse_github_comments(&comments_payload);
        assert_eq!(comments.len(), 1);
        assert_eq!(comments[0].author.as_deref(), Some("alice"));
        assert_eq!(comments[0].body, "Looks good!");
    }

    #[test]
    fn parses_github_planning_statuses_and_unknown_fallback() {
        let summary_payload = json!({
            "items": [
                { "number": 1, "title": "Backlog item", "state": "open", "status": " backlog " },
                { "number": 2, "title": "Todo item", "state": "open", "status": { "name": "TODO" } },
                { "number": 3, "title": "In progress item", "state": "open", "planning_status": "in progress" },
                {
                    "number": 4,
                    "title": "In review item",
                    "state": "open",
                    "projectItems": {
                        "nodes": [
                            { "fieldValueByName": { "name": "IN REVIEW" } }
                        ]
                    }
                },
                {
                    "number": 5,
                    "title": "Done item",
                    "state": "closed",
                    "project_items": [
                        {
                            "field_values": [
                                { "field": { "name": "Priority" }, "name": "High" },
                                { "field": { "name": "Status" }, "name": "done" }
                            ]
                        }
                    ]
                },
                { "number": 6, "title": "State only open", "state": "open" },
                { "number": 7, "title": "State only closed", "state": "closed", "status": "closed" },
                { "number": 8, "title": "Unrecognized status", "state": "open", "status": "blocked" }
            ]
        });

        let parsed = parse_github_issue_list(&summary_payload, "acme/app");
        assert_eq!(parsed.len(), 8);
        assert_eq!(parsed[0].status.as_deref(), Some("Backlog"));
        assert_eq!(parsed[1].status.as_deref(), Some("Todo"));
        assert_eq!(parsed[2].status.as_deref(), Some("In progress"));
        assert_eq!(parsed[3].status.as_deref(), Some("In review"));
        assert_eq!(parsed[4].status.as_deref(), Some("Done"));
        assert_eq!(parsed[5].status.as_deref(), Some("unknown"));
        assert_eq!(parsed[6].status.as_deref(), Some("unknown"));
        assert_eq!(parsed[7].status.as_deref(), Some("unknown"));

        let detail_with_status = json!({
            "number": 42,
            "title": "Detail with planning status",
            "state": "open",
            "status": "in progress"
        });
        let detail = parse_github_issue_detail(&detail_with_status, "acme/app", 42).unwrap();
        assert_eq!(detail.status.as_deref(), Some("In progress"));

        let detail_without_status = json!({
            "number": 43,
            "title": "Detail without planning status",
            "state": "open"
        });
        let detail_unknown =
            parse_github_issue_detail(&detail_without_status, "acme/app", 43).unwrap();
        assert_eq!(detail_unknown.status.as_deref(), Some("unknown"));
    }

    #[test]
    fn test_parse_created_github_issue() {
        let payload = json!({
            "number": 128,
            "title": "Add dark mode toggle",
            "html_url": "https://github.com/acme/web/issues/128"
        });
        let created = parse_created_github_issue(&payload, "acme", "web", "Fallback").unwrap();
        assert_eq!(created.number, 128);
        assert_eq!(created.key, "#128");
        assert_eq!(created.repo, "acme/web");
        assert_eq!(created.title, "Add dark mode toggle");
        assert_eq!(
            created.url.as_deref(),
            Some("https://github.com/acme/web/issues/128")
        );

        let string_payload = json!(r#"{"number": 99}"#);
        let created2 =
            parse_created_github_issue(&string_payload, "acme", "web", "Fallback").unwrap();
        assert_eq!(created2.number, 99);
        assert_eq!(created2.title, "Fallback");
        assert_eq!(
            created2.url.as_deref(),
            Some("https://github.com/acme/web/issues/99")
        );

        // GitHub MCP `issue_write` returns MinimalResponse `{ id, url }` without `number`.
        let minimal_payload = json!({
            "id": "2841928374",
            "url": "https://github.com/acme/web/issues/42"
        });
        let created_minimal =
            parse_created_github_issue(&minimal_payload, "acme", "web", "Minimal Title").unwrap();
        assert_eq!(created_minimal.number, 42);
        assert_eq!(created_minimal.key, "#42");
        assert_eq!(created_minimal.repo, "acme/web");
        assert_eq!(created_minimal.title, "Minimal Title");
        assert_eq!(
            created_minimal.url.as_deref(),
            Some("https://github.com/acme/web/issues/42")
        );

        let minimal_string = json!(
            r#"{"id": "2841928374", "url": "https://ghe.example.com/acme/web/issues/7/?foo=1"}"#
        );
        let created_ghe =
            parse_created_github_issue(&minimal_string, "acme", "web", "GHE Title").unwrap();
        assert_eq!(created_ghe.number, 7);
        assert_eq!(created_ghe.key, "#7");
        assert_eq!(
            created_ghe.url.as_deref(),
            Some("https://ghe.example.com/acme/web/issues/7/?foo=1")
        );

        let api_url_payload = json!({
            "url": "https://api.github.com/repos/acme/web/issues/77"
        });
        let created_api =
            parse_created_github_issue(&api_url_payload, "acme", "web", "API Title").unwrap();
        assert_eq!(created_api.number, 77);
        assert_eq!(created_api.key, "#77");

        assert!(
            parse_created_github_issue(
                &json!({"url": "missing-number"}),
                "acme",
                "web",
                "Fallback"
            )
            .is_err()
        );
        assert!(
            parse_created_github_issue(
                &json!({"url": "https://github.com/acme/web/pull/42"}),
                "acme",
                "web",
                "Fallback"
            )
            .is_err()
        );
        assert!(
            parse_created_github_issue(&json!({"number": 0}), "acme", "web", "Fallback").is_err()
        );
    }

    #[test]
    fn test_resolve_github_issue_target_and_update_issue() {
        use crate::db::init_schema;
        use crate::domains::projects::{add_project, set_project_issue_source};
        use std::sync::{Arc, Mutex as StdMutex};

        assert_eq!(
            resolve_github_issue_target(
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                None,
            )
            .unwrap(),
            ("acme".to_string(), "web".to_string(), 43)
        );
        assert!(resolve_github_issue_target("invalid", None, None).is_err());

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        set_project_issue_source(&conn, project.id, "github").unwrap();
        let conn_rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: "github".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &conn_rec).unwrap();
        set_project_github_connector(&conn, project.id, Some(&conn_rec.id)).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let mcp_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let rest_calls: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let advertised_tools: Arc<StdMutex<Vec<&'static str>>> = Arc::new(StdMutex::new(vec![
            TOOL_UPDATE_ISSUE_STATUS,
            TOOL_ISSUE_WRITE,
        ]));
        let mcp_status_error: Arc<StdMutex<Option<Value>>> = Arc::new(StdMutex::new(None));
        let rest_response_status: Arc<StdMutex<reqwest::StatusCode>> =
            Arc::new(StdMutex::new(reqwest::StatusCode::OK));

        let mcp_calls_ref = mcp_calls.clone();
        let rest_calls_ref = rest_calls.clone();
        let advertised_tools_ref = advertised_tools.clone();
        let mcp_status_error_ref = mcp_status_error.clone();
        let rest_response_status_ref = rest_response_status.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let mcp_calls_ref = mcp_calls_ref.clone();
            let rest_calls_ref = rest_calls_ref.clone();
            let advertised_tools_ref = advertised_tools_ref.clone();
            let mcp_status_error_ref = mcp_status_error_ref.clone();
            let rest_response_status_ref = rest_response_status_ref.clone();
            Box::pin(async move {
                if *req.method() == reqwest::Method::PATCH {
                    let body_val: Value = req
                        .body()
                        .and_then(|b| b.as_bytes())
                        .and_then(|bytes| serde_json::from_slice(bytes).ok())
                        .unwrap_or(Value::Null);
                    rest_calls_ref.lock().unwrap().push((
                        req.method().as_str().to_string(),
                        req.url().to_string(),
                        body_val,
                    ));
                    let status = *rest_response_status_ref.lock().unwrap();
                    let body = if status.is_success() {
                        json!({ "number": 43, "status": "In progress" })
                    } else {
                        json!({ "message": "REST update failed" })
                    };
                    return Ok(HttpResponseData {
                        status,
                        headers: Default::default(),
                        body: body.to_string().into_bytes(),
                    });
                }
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/list" => {
                        let tools: Vec<Value> = advertised_tools_ref
                            .lock()
                            .unwrap()
                            .iter()
                            .map(|name| json!({ "name": name }))
                            .collect();
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "tools": tools }
                        })
                    }
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        mcp_calls_ref.lock().unwrap().push((tool.clone(), args));
                        if tool == TOOL_UPDATE_ISSUE_STATUS
                            && let Some(err_val) = mcp_status_error_ref.lock().unwrap().clone()
                        {
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "error": err_val
                            })
                        } else {
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{ "type": "text", "text": "{\"id\":1,\"url\":\"https://github.com/acme/web/issues/43\"}" }]
                                }
                            })
                        }
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. MCP priority: update_issue_status first, plus issue_write when assign_to_me = true
        let outcome = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "in review",
                true,
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(outcome.provider, "github");
        assert_eq!(outcome.status, "In review");
        assert_eq!(outcome.assigned_user.as_deref(), Some("octocat"));
        {
            let mut recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            assert_eq!(
                recorded[0].1,
                json!({
                    "owner": "acme",
                    "repo": "web",
                    "issue_number": 43,
                    "status": "In review",
                })
            );
            assert_eq!(recorded[1].0, TOOL_ISSUE_WRITE);
            assert_eq!(recorded[1].1["method"], "update");
            assert_eq!(recorded[1].1["assignees"], json!(["octocat"]));
            recorded.clear();
        }
        assert!(rest_calls.lock().unwrap().is_empty());

        // 2. assign_to_me = false calls only update_issue_status across all five statuses
        for (input_status, expected_status) in [
            (" BACKLOG ", "Backlog"),
            ("todo", "Todo"),
            ("In Progress", "In progress"),
            ("IN REVIEW", "In review"),
            ("done", "Done"),
        ] {
            let status_outcome = rt
                .block_on(update_github_issue_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "#43",
                    Some("https://github.com/acme/web/issues/43"),
                    input_status,
                    false,
                    &endpoints,
                    None,
                ))
                .unwrap();
            assert_eq!(status_outcome.status, expected_status);
            let mut recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            assert_eq!(recorded[0].1["status"], expected_status);
            recorded.clear();
            assert!(rest_calls.lock().unwrap().is_empty());
        }

        // 3. Fallback to REST PATCH when tools/list omits update_issue_status (preserving assign_to_me)
        *advertised_tools.lock().unwrap() = vec![TOOL_ISSUE_WRITE];
        let rest_outcome = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "in progress",
                true,
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(rest_outcome.status, "In progress");
        assert_eq!(rest_outcome.assigned_user.as_deref(), Some("octocat"));
        assert!(mcp_calls.lock().unwrap().is_empty());
        {
            let mut recorded_rest = rest_calls.lock().unwrap();
            assert_eq!(recorded_rest.len(), 1);
            assert_eq!(recorded_rest[0].0, "PATCH");
            assert!(recorded_rest[0].1.ends_with("/repos/acme/web/issues/43"));
            assert_eq!(
                recorded_rest[0].2,
                json!({
                    "status": "In progress",
                    "assignees": ["octocat"],
                })
            );
            recorded_rest.clear();
        }

        // 4. Fallback to REST PATCH when update_issue_status call returns unknown/missing tool (-32601)
        *advertised_tools.lock().unwrap() = vec![TOOL_UPDATE_ISSUE_STATUS, TOOL_ISSUE_WRITE];
        *mcp_status_error.lock().unwrap() = Some(json!({
            "code": -32601,
            "message": "Tool update_issue_status not found"
        }));
        let fallback_outcome = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "Done",
                false,
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(fallback_outcome.status, "Done");
        {
            let mut recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            recorded.clear();
        }
        {
            let mut recorded_rest = rest_calls.lock().unwrap();
            assert_eq!(recorded_rest.len(), 1);
            assert_eq!(recorded_rest[0].2, json!({ "status": "Done" }));
            recorded_rest.clear();
        }

        // 5. Non-missing MCP errors do NOT fall back to REST
        *mcp_status_error.lock().unwrap() = Some(json!({
            "code": -32602,
            "message": "422 Validation Failed: invalid status transition"
        }));
        let mcp_err = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "Todo",
                false,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(mcp_err.contains("422 Validation Failed"));
        mcp_calls.lock().unwrap().clear();
        assert!(rest_calls.lock().unwrap().is_empty());

        // 6. REST fallback errors propagate clearly and 401 marks connector expired
        *mcp_status_error.lock().unwrap() = None;
        *advertised_tools.lock().unwrap() = vec![TOOL_ISSUE_WRITE];
        *rest_response_status.lock().unwrap() = reqwest::StatusCode::INTERNAL_SERVER_ERROR;
        let rest_err = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "Backlog",
                false,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(rest_err.contains("GitHub API update issue failed"));
        assert!(rest_err.contains("500"));
        rest_calls.lock().unwrap().clear();

        *rest_response_status.lock().unwrap() = reqwest::StatusCode::UNAUTHORIZED;
        let unauth_err = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "Backlog",
                false,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(unauth_err.contains("401"));
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:1").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }
        rest_calls.lock().unwrap().clear();

        // 7. Invalid or removed GitHub statuses fail before any MCP or REST call
        for invalid in [
            "open",
            "closed",
            "reopened",
            "completed",
            "not_planned",
            "duplicate",
            "Unknown",
        ] {
            let err = rt
                .block_on(update_github_issue_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "#43",
                    Some("https://github.com/acme/web/issues/43"),
                    invalid,
                    false,
                    &endpoints,
                    None,
                ))
                .unwrap_err();
            assert!(err.contains("GitHub issue status must be one of"));
            assert!(err.contains("'Backlog'"));
            assert!(err.contains("'Done'"));
        }
        assert!(mcp_calls.lock().unwrap().is_empty());
        assert!(rest_calls.lock().unwrap().is_empty());
    }

    #[test]
    fn test_update_github_issue_assignee_login_resolution() {
        use crate::db::init_schema;
        use crate::domains::projects::{add_project, set_project_issue_source};
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        set_project_issue_source(
            &conn,
            project.id,
            crate::domains::issues::ISSUE_SOURCE_GITHUB,
        )
        .unwrap();
        let conn_mutex = StdMutex::new(conn);

        let tool_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let user_response: Arc<StdMutex<Option<Value>>> = Arc::new(StdMutex::new(None));
        let user_hits: Arc<StdMutex<usize>> = Arc::new(StdMutex::new(0));

        let tool_calls_ref = tool_calls.clone();
        let user_response_ref = user_response.clone();
        let user_hits_ref = user_hits.clone();
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tool_calls_ref = tool_calls_ref.clone();
            let user_response_ref = user_response_ref.clone();
            let user_hits_ref = user_hits_ref.clone();
            Box::pin(async move {
                let path = req.url().path().to_string();
                if *req.method() == reqwest::Method::GET && path == "/user" {
                    *user_hits_ref.lock().unwrap() += 1;
                    let body = user_response_ref
                        .lock()
                        .unwrap()
                        .clone()
                        .unwrap_or_else(|| json!({ "id": 999999, "login": "" }));
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: body.to_string().into_bytes(),
                    });
                }
                if *req.method() == reqwest::Method::GET && path == "/user/emails" {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: b"[]".to_vec(),
                    });
                }
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                let resp_body = match rpc_method {
                    "initialize" => json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        tool_calls_ref.lock().unwrap().push((tool, args));
                        json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [{ "type": "text", "text": "{\"id\":1,\"url\":\"https://github.com/acme/web/issues/43\"}" }]
                            }
                        })
                    }
                    _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: resp_body.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let set_account_name = |account_name: Option<&str>| {
            let conn = conn_mutex.lock().unwrap();
            let rec = ConnectorRecord {
                id: "github:1".to_string(),
                provider: PROVIDER_ID.to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: account_name.map(ToString::to_string),
                account_email: None,
                account_id: Some("1".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("ghu_valid".to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&conn, &rec).unwrap();
            set_project_github_connector(&conn, project.id, Some(&rec.id)).unwrap();
        };

        // Stored account_name formats should resolve bare login without hitting /user
        for (stored, expected_login) in [
            (Some("The Octocat (@octocat)"), "octocat"),
            (Some("@hubot"), "hubot"),
            (Some("monalisa"), "monalisa"),
        ] {
            set_account_name(stored);
            let outcome = rt
                .block_on(update_github_issue_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "#43",
                    Some("https://github.com/acme/web/issues/43"),
                    "In progress",
                    true,
                    &endpoints,
                    None,
                ))
                .unwrap();
            assert_eq!(outcome.assigned_user.as_deref(), Some(expected_login));
            let mut recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            assert_eq!(recorded[0].1["status"], "In progress");
            assert_eq!(recorded[1].0, TOOL_ISSUE_WRITE);
            assert_eq!(recorded[1].1["assignees"], json!([expected_login]));
            recorded.clear();
            assert_eq!(*user_hits.lock().unwrap(), 0);
        }

        // Empty account_name falls back to /user and uses login (not numeric user.id)
        *user_response.lock().unwrap() = Some(json!({
            "id": 999999,
            "login": "fallback-octocat",
            "name": "Fallback User"
        }));
        for empty_name in [Some(""), None] {
            set_account_name(empty_name);
            *user_hits.lock().unwrap() = 0;
            let outcome = rt
                .block_on(update_github_issue_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "#43",
                    Some("https://github.com/acme/web/issues/43"),
                    "In progress",
                    true,
                    &endpoints,
                    None,
                ))
                .unwrap();
            assert_eq!(outcome.assigned_user.as_deref(), Some("fallback-octocat"));
            assert_eq!(*user_hits.lock().unwrap(), 1);
            let mut recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0].0, TOOL_UPDATE_ISSUE_STATUS);
            assert_eq!(recorded[1].0, TOOL_ISSUE_WRITE);
            assert_eq!(recorded[1].1["assignees"], json!(["fallback-octocat"]));
            recorded.clear();
        }

        // Unresolvable / empty login returns an explicit error before calling update_issue_status
        *user_response.lock().unwrap() = Some(json!({
            "id": 999999,
            "login": "   ",
            "name": "Blank Login"
        }));
        set_account_name(Some("Name (@)"));
        let err = rt
            .block_on(update_github_issue_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "#43",
                Some("https://github.com/acme/web/issues/43"),
                "In progress",
                true,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(err.contains("valid non-empty login username"));
        assert!(tool_calls.lock().unwrap().is_empty());
    }

    #[test]
    fn search_github_issues_routes_open_queries_to_search_issues_without_fields_or_issue_read() {
        use crate::db::init_schema;
        use crate::domains::projects::add_project;
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-issues-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let seed_connected = || {
            let guard = conn_mutex.lock().unwrap();
            let rec = ConnectorRecord {
                id: "github:1".to_string(),
                provider: PROVIDER_ID.to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: Some("octocat".to_string()),
                account_email: None,
                account_id: Some("1".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("ghu_valid".to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&guard, &rec).unwrap();
            set_project_github_connector(&guard, project.id, Some(&rec.id)).unwrap();
        };
        seed_connected();

        type ToolOutcome = Result<Value, (reqwest::StatusCode, String)>;
        let tool_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let search_outcome: Arc<StdMutex<ToolOutcome>> = Arc::new(StdMutex::new(Ok(json!({
            "items": [
                {
                    "number": 101,
                    "title": "Parent issue via search_issues",
                    "state": "open",
                    "assignee": { "login": "octocat" },
                    "labels": [{ "name": "bug" }],
                    "html_url": "https://github.com/acme/app/issues/101",
                    "sub_issues_summary": {
                        "total": 2,
                        "completed": 1,
                        "percent_completed": 50
                    }
                }
            ]
        }))));

        let tool_calls_ref = tool_calls.clone();
        let search_outcome_ref = search_outcome.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tool_calls_ref = tool_calls_ref.clone();
            let search_outcome_ref = search_outcome_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        tool_calls_ref.lock().unwrap().push((tool.clone(), args));

                        let outcome = if tool == TOOL_SEARCH_ISSUES {
                            search_outcome_ref.lock().unwrap().clone()
                        } else {
                            Err((
                                reqwest::StatusCode::INTERNAL_SERVER_ERROR,
                                format!("Unexpected tool call: {tool}"),
                            ))
                        };

                        match outcome {
                            Ok(payload) => Ok(HttpResponseData {
                                status: reqwest::StatusCode::OK,
                                headers: Default::default(),
                                body: json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "content": [{ "type": "text", "text": payload.to_string() }]
                                    }
                                })
                                .to_string()
                                .into_bytes(),
                            }),
                            Err((status, message)) => {
                                if status == reqwest::StatusCode::OK {
                                    Ok(HttpResponseData {
                                        status,
                                        headers: Default::default(),
                                        body: json!({
                                            "jsonrpc": "2.0",
                                            "id": id,
                                            "result": {
                                                "isError": true,
                                                "content": [{ "type": "text", "text": message }]
                                            }
                                        })
                                        .to_string()
                                        .into_bytes(),
                                    })
                                } else {
                                    Ok(HttpResponseData {
                                        status,
                                        headers: Default::default(),
                                        body: message.into_bytes(),
                                    })
                                }
                            }
                        }
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. Default open queries route to search_issues with no:parent-issue, omit `fields`,
        //    and do not perform sequential issue_read calls
        for query in ["", "is:open", "  IS:OPEN  "] {
            tool_calls.lock().unwrap().clear();
            let issues = rt
                .block_on(search_github_issues_with_endpoints(
                    &http,
                    &conn_mutex,
                    GithubIssueSearchParams {
                        owner: "acme",
                        repo: "app",
                        query,
                        connector_id: Some("github:1"),
                        project_id: Some(project.id),
                        max_results: Some(100),
                    },
                    &endpoints,
                ))
                .unwrap();
            assert_eq!(issues.len(), 1);
            assert_eq!(issues[0].key, "#101");
            assert_eq!(issues[0].summary, "Parent issue via search_issues");
            assert_eq!(
                issues[0].sub_issues_summary,
                Some(GithubSubIssuesSummary {
                    total: 2,
                    completed: 1,
                    percent_completed: 50,
                })
            );

            let recorded = tool_calls.lock().unwrap();
            assert_eq!(
                recorded.len(),
                1,
                "query {query:?} must only call search_issues once without sequential issue_read calls"
            );
            assert_eq!(recorded[0].0, TOOL_SEARCH_ISSUES);
            assert_eq!(
                recorded[0].1,
                json!({
                    "query": "repo:acme/app is:issue is:open no:parent-issue",
                    "perPage": 100,
                    "page": 1,
                })
            );
            assert!(recorded[0].1.get("fields").is_none());
        }

        // 2. Non-default query routes to search_issues without fields or sequential issue_read,
        //    and surfaces failures clearly
        tool_calls.lock().unwrap().clear();
        *search_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::UNPROCESSABLE_ENTITY,
            "422 Validation Failed".to_string(),
        ));
        let search_only_err = rt
            .block_on(search_github_issues_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "acme",
                    repo: "app",
                    query: "oauth bug",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(search_only_err.contains("422 Validation Failed"));
        {
            let recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_SEARCH_ISSUES);
            assert_eq!(
                recorded[0].1,
                json!({
                    "query": "repo:acme/app is:issue oauth bug",
                    "perPage": 25,
                    "page": 1,
                })
            );
            assert!(recorded[0].1.get("fields").is_none());
        }

        // 3. Credentials expired on search_issues marks connector status as error
        seed_connected();
        tool_calls.lock().unwrap().clear();
        *search_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::UNAUTHORIZED,
            "401 Unauthorized".to_string(),
        ));
        let search_401 = rt
            .block_on(search_github_issues_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "acme",
                    repo: "app",
                    query: "is:open",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(search_401.contains("401 Unauthorized"));
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:1").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }
    }

    #[test]
    fn search_github_issues_parses_parent_url_and_direct_lookup_without_sequential_reads() {
        use crate::db::init_schema;
        use crate::domains::projects::add_project;
        use std::collections::HashMap;
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-parent-links-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let guard = conn_mutex.lock().unwrap();
        let rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: PROVIDER_ID.to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&guard, &rec).unwrap();
        set_project_github_connector(&guard, project.id, Some(&rec.id)).unwrap();
        drop(guard);

        type ToolOutcome = Result<Value, (reqwest::StatusCode, String)>;
        let tool_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let search_payload: Arc<StdMutex<Value>> = Arc::new(StdMutex::new(json!({
            "items": [
                {
                    "number": 188,
                    "title": "Sub-task issue",
                    "state": "OPEN",
                    "parent_issue_url": "https://api.github.com/repos/kaz231/klingkrunk/issues/187",
                    "html_url": "https://github.com/kaz231/klingkrunk/issues/188"
                }
            ]
        })));
        let issue_read_outcomes: Arc<StdMutex<HashMap<i64, ToolOutcome>>> =
            Arc::new(StdMutex::new(HashMap::from([
                (
                    187,
                    Ok(json!({
                        "number": 187,
                        "title": "Parent issue",
                        "state": "OPEN",
                        "has_parent": false,
                        "has_children": true,
                        "sub_issues_summary": {
                            "total": 1,
                            "completed": 0,
                            "percent_completed": 0
                        },
                        "html_url": "https://github.com/kaz231/klingkrunk/issues/187"
                    })),
                ),
                (
                    188,
                    Ok(json!({
                        "number": 188,
                        "title": "Sub-task issue",
                        "state": "OPEN",
                        "has_parent": true,
                        "has_children": false,
                        "parent": {
                            "number": 187,
                            "title": "Parent issue",
                            "state": "OPEN",
                            "url": "https://github.com/kaz231/klingkrunk/issues/187",
                            "repository": "kaz231/klingkrunk"
                        },
                        "html_url": "https://github.com/kaz231/klingkrunk/issues/188"
                    })),
                ),
            ])));

        let tool_calls_ref = tool_calls.clone();
        let search_payload_ref = search_payload;
        let issue_read_outcomes_ref = issue_read_outcomes;

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tool_calls_ref = tool_calls_ref.clone();
            let search_payload_ref = search_payload_ref.clone();
            let issue_read_outcomes_ref = issue_read_outcomes_ref.clone();
            Box::pin(async move {
                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        tool_calls_ref
                            .lock()
                            .unwrap()
                            .push((tool.clone(), args.clone()));

                        let outcome: ToolOutcome = if tool == TOOL_SEARCH_ISSUES {
                            Ok(search_payload_ref.lock().unwrap().clone())
                        } else if tool == TOOL_ISSUE_READ {
                            let issue_num = args
                                .get("issue_number")
                                .and_then(|v| v.as_i64())
                                .unwrap_or(0);
                            issue_read_outcomes_ref
                                .lock()
                                .unwrap()
                                .get(&issue_num)
                                .cloned()
                                .unwrap_or_else(|| {
                                    Err((
                                        reqwest::StatusCode::NOT_FOUND,
                                        format!("Issue #{issue_num} not found"),
                                    ))
                                })
                        } else {
                            Ok(json!({}))
                        };

                        match outcome {
                            Ok(payload) => Ok(HttpResponseData {
                                status: reqwest::StatusCode::OK,
                                headers: Default::default(),
                                body: json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "content": [{ "type": "text", "text": payload.to_string() }]
                                    }
                                })
                                .to_string()
                                .into_bytes(),
                            }),
                            Err((status, message)) => Ok(HttpResponseData {
                                status,
                                headers: Default::default(),
                                body: message.into_bytes(),
                            }),
                        }
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. search_issues parses parent_issue_url directly without calling issue_read
        let searched = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "sub-task",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(searched.len(), 1);
        assert_eq!(searched[0].number, 188);
        assert_eq!(searched[0].parent_number, Some(187));
        assert_eq!(searched[0].parent_key.as_deref(), Some("#187"));
        {
            let recorded = tool_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_SEARCH_ISSUES);
        }

        // 2. Direct issue lookups (#188 and 187) populate parent link and sub_issues_summary
        tool_calls.lock().unwrap().clear();
        let direct_sub = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "#188",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(direct_sub.len(), 1);
        assert_eq!(direct_sub[0].parent_number, Some(187));
        assert_eq!(direct_sub[0].parent_key.as_deref(), Some("#187"));

        let direct_parent = rt
            .block_on(search_github_issues_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                GithubIssueSearchParams {
                    owner: "kaz231",
                    repo: "klingkrunk",
                    query: "187",
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                    max_results: Some(25),
                },
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(direct_parent.len(), 1);
        assert_eq!(direct_parent[0].parent_number, None);
        assert_eq!(direct_parent[0].parent_key, None);
        assert_eq!(
            direct_parent[0].sub_issues_summary,
            Some(GithubSubIssuesSummary {
                total: 1,
                completed: 0,
                percent_completed: 0,
            })
        );
    }

    #[test]
    fn get_github_issue_subtasks_fetches_via_mcp_and_falls_back_to_rest() {
        use crate::db::init_schema;
        use crate::domains::projects::add_project;
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-subtasks-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let seed_connected = || {
            let guard = conn_mutex.lock().unwrap();
            let rec = ConnectorRecord {
                id: "github:1".to_string(),
                provider: PROVIDER_ID.to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: Some("octocat".to_string()),
                account_email: None,
                account_id: Some("1".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("ghu_valid".to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&guard, &rec).unwrap();
            set_project_github_connector(&guard, project.id, Some(&rec.id)).unwrap();
        };
        seed_connected();

        type Outcome = Result<Value, (reqwest::StatusCode, String)>;
        let mcp_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let rest_calls: Arc<StdMutex<Vec<String>>> = Arc::new(StdMutex::new(Vec::new()));
        let mcp_outcome: Arc<StdMutex<Outcome>> = Arc::new(StdMutex::new(Ok(json!([
            {
                "number": 221,
                "title": "First sub-task",
                "state": "OPEN",
                "assignee": { "login": "octocat" },
                "html_url": "https://github.com/acme/app/issues/221"
            },
            {
                "number": 222,
                "title": "Second sub-task",
                "state": "CLOSED",
                "html_url": "https://github.com/acme/app/issues/222"
            }
        ]))));
        let rest_outcome: Arc<StdMutex<Outcome>> = Arc::new(StdMutex::new(Ok(json!([
            {
                "number": 223,
                "title": "REST fallback sub-task",
                "state": "open",
                "html_url": "https://github.com/acme/app/issues/223"
            }
        ]))));

        let mcp_calls_ref = mcp_calls.clone();
        let rest_calls_ref = rest_calls.clone();
        let mcp_outcome_ref = mcp_outcome.clone();
        let rest_outcome_ref = rest_outcome.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let mcp_calls_ref = mcp_calls_ref.clone();
            let rest_calls_ref = rest_calls_ref.clone();
            let mcp_outcome_ref = mcp_outcome_ref.clone();
            let rest_outcome_ref = rest_outcome_ref.clone();
            Box::pin(async move {
                let url = req.url().to_string();
                if url.starts_with(GITHUB_API_BASE_URL) {
                    rest_calls_ref.lock().unwrap().push(url);
                    return match rest_outcome_ref.lock().unwrap().clone() {
                        Ok(payload) => Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: payload.to_string().into_bytes(),
                        }),
                        Err((status, message)) => Ok(HttpResponseData {
                            status,
                            headers: Default::default(),
                            body: message.into_bytes(),
                        }),
                    };
                }

                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }

                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                let rpc_method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                let id = rpc.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let params = rpc.get("params").cloned().unwrap_or(json!({}));
                        let tool = params
                            .get("name")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        let args = params.get("arguments").cloned().unwrap_or(json!({}));
                        mcp_calls_ref.lock().unwrap().push((tool, args));

                        match mcp_outcome_ref.lock().unwrap().clone() {
                            Ok(payload) => Ok(HttpResponseData {
                                status: reqwest::StatusCode::OK,
                                headers: Default::default(),
                                body: json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "content": [{ "type": "text", "text": payload.to_string() }]
                                    }
                                })
                                .to_string()
                                .into_bytes(),
                            }),
                            Err((status, message)) => Ok(HttpResponseData {
                                status,
                                headers: Default::default(),
                                body: message.into_bytes(),
                            }),
                        }
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. Primary path: MCP issue_read(get_sub_issues) succeeds and sets parent_key / parent_number
        let subtasks = rt
            .block_on(get_github_issue_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueReadParams {
                    owner: "acme",
                    repo: "app",
                    issue_number: 220,
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(subtasks.len(), 2);
        assert_eq!(subtasks[0].key, "#221");
        assert_eq!(subtasks[0].parent_number, Some(220));
        assert_eq!(subtasks[0].parent_key.as_deref(), Some("#220"));
        assert_eq!(subtasks[1].key, "#222");
        assert_eq!(subtasks[1].parent_number, Some(220));
        {
            let recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_ISSUE_READ);
            assert_eq!(
                recorded[0].1,
                json!({
                    "method": "get_sub_issues",
                    "owner": "acme",
                    "repo": "app",
                    "issue_number": 220,
                    "perPage": 100,
                    "page": 1,
                })
            );
            assert!(rest_calls.lock().unwrap().is_empty());
        }

        // 2. Fallback path: non-auth MCP error falls back to REST /sub_issues
        mcp_calls.lock().unwrap().clear();
        rest_calls.lock().unwrap().clear();
        *mcp_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::UNPROCESSABLE_ENTITY,
            "invalid method get_sub_issues".to_string(),
        ));
        let rest_subtasks = rt
            .block_on(get_github_issue_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueReadParams {
                    owner: "acme",
                    repo: "app",
                    issue_number: 220,
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(rest_subtasks.len(), 1);
        assert_eq!(rest_subtasks[0].key, "#223");
        assert_eq!(rest_subtasks[0].parent_number, Some(220));
        assert_eq!(
            rest_calls.lock().unwrap().as_slice(),
            &["https://api.github.com/repos/acme/app/issues/220/sub_issues?per_page=100"]
        );

        // 3. Invalid inputs return validation error
        let invalid_err = rt
            .block_on(get_github_issue_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueReadParams {
                    owner: "acme",
                    repo: "app",
                    issue_number: 0,
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(invalid_err.contains("greater than zero"));

        // 4. 401 from REST fallback marks connector credentials expired
        *rest_outcome.lock().unwrap() = Err((
            reqwest::StatusCode::UNAUTHORIZED,
            "401 Unauthorized".to_string(),
        ));
        let auth_err = rt
            .block_on(get_github_issue_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueReadParams {
                    owner: "acme",
                    repo: "app",
                    issue_number: 220,
                    connector_id: Some("github:1"),
                    project_id: Some(project.id),
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(auth_err.contains("401 Unauthorized"));
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:1").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }
    }

    #[test]
    fn test_create_github_issue_with_subtasks_links_via_sub_issues_api() {
        use crate::db::init_schema;
        use crate::domains::projects::add_project;
        use std::sync::{
            Arc, Mutex as StdMutex,
            atomic::{AtomicI64, Ordering},
        };

        let tmp = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, tmp.path().to_str().unwrap()).unwrap();
        let rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: "github".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        set_project_github_connector(&conn, proj.id, Some(&rec.id)).unwrap();
        let conn_mutex = Mutex::new(conn);

        let rest_calls: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let rest_calls_ref = rest_calls.clone();
        let next_num = Arc::new(AtomicI64::new(10));
        let next_num_ref = next_num;

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let rest_calls_ref = rest_calls_ref.clone();
            let next_num_ref = next_num_ref.clone();
            Box::pin(async move {
                let url = req.url().to_string();
                let method = req.method().as_str().to_string();
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let body_val: Value = serde_json::from_slice(body_bytes).unwrap_or(json!({}));

                if url.starts_with(GITHUB_API_BASE_URL) {
                    let path = req.url().path().to_string();
                    rest_calls_ref
                        .lock()
                        .unwrap()
                        .push((method, path, body_val));
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::CREATED,
                        headers: Default::default(),
                        body: b"{}".to_vec(),
                    });
                }

                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }

                let rpc_method = body_val
                    .get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let id = body_val.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let args = &body_val["params"]["arguments"];
                        let num = next_num_ref.fetch_add(1, Ordering::SeqCst);
                        let db_id = 1000 + num;
                        let issue_title = args["title"].as_str().unwrap_or("");
                        Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{
                                        "type": "text",
                                        "text": json!({
                                            "id": db_id,
                                            "number": num,
                                            "title": issue_title,
                                            "html_url": format!("https://github.com/acme/web/issues/{num}")
                                        }).to_string()
                                    }]
                                }
                            })
                            .to_string()
                            .into_bytes(),
                        })
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let labels = vec!["feature".to_string()];
        let subtasks = vec![
            crate::domains::issues::SubtaskDraft {
                title: "Sub A".to_string(),
                description: "Desc A".to_string(),
            },
            crate::domains::issues::SubtaskDraft {
                title: "Sub B".to_string(),
                description: "Desc B".to_string(),
            },
        ];

        let res = rt
            .block_on(create_github_issue_with_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueWithSubtasksCreateParams {
                    owner: "acme",
                    repo: "web",
                    title: "Main Feature",
                    body: "Main Body",
                    labels: &labels,
                    subtasks: &subtasks,
                    connector_id: None,
                    project_id: Some(proj.id),
                },
                &endpoints,
            ))
            .unwrap();

        assert_eq!(res.main_issue.number, 10);
        assert_eq!(res.main_issue.key, "#10");
        assert_eq!(res.subtasks.len(), 2);
        assert_eq!(res.subtasks[0].number, 11);
        assert_eq!(res.subtasks[1].number, 12);
        assert!(res.failed_subtasks.is_empty());

        let rest = rest_calls.lock().unwrap();
        assert_eq!(rest.len(), 2);
        assert_eq!(rest[0].0, "POST");
        assert_eq!(rest[0].1, "/repos/acme/web/issues/10/sub_issues");
        assert_eq!(rest[0].2, json!({ "sub_issue_id": 1011 }));
        assert_eq!(rest[1].1, "/repos/acme/web/issues/10/sub_issues");
        assert_eq!(rest[1].2, json!({ "sub_issue_id": 1012 }));
    }

    #[test]
    fn test_create_github_issue_with_subtasks_cross_ref_fallback_and_partial_failures() {
        use crate::db::init_schema;
        use crate::domains::projects::add_project;
        use std::sync::{
            Arc, Mutex as StdMutex,
            atomic::{AtomicI64, Ordering},
        };

        let tmp = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, tmp.path().to_str().unwrap()).unwrap();
        let rec = ConnectorRecord {
            id: "github:1".to_string(),
            provider: "github".to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("octocat".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some("repo".to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("ghu_valid".to_string()),
            refresh_token: None,
            token_expires_at: Some(9_999_999_999),
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &rec).unwrap();
        set_project_github_connector(&conn, proj.id, Some(&rec.id)).unwrap();
        let conn_mutex = Mutex::new(conn);

        let rest_calls: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let rest_calls_ref = rest_calls.clone();
        let next_num = Arc::new(AtomicI64::new(50));
        let next_num_ref = next_num;

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let rest_calls_ref = rest_calls_ref.clone();
            let next_num_ref = next_num_ref.clone();
            Box::pin(async move {
                let url = req.url().to_string();
                let method = req.method().as_str().to_string();
                let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                let body_val: Value = serde_json::from_slice(body_bytes).unwrap_or(json!({}));

                if url.starts_with(GITHUB_API_BASE_URL) {
                    let path = req.url().path().to_string();
                    rest_calls_ref
                        .lock()
                        .unwrap()
                        .push((method.clone(), path.clone(), body_val));
                    if path.ends_with("/sub_issues") {
                        return Ok(HttpResponseData {
                            status: reqwest::StatusCode::NOT_FOUND,
                            headers: Default::default(),
                            body: b"Not Found".to_vec(),
                        });
                    }
                    if method == "GET" && path == "/repos/acme/web/issues/51" {
                        return Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: json!({ "id": 5051 }).to_string().into_bytes(),
                        });
                    }
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: b"{}".to_vec(),
                    });
                }

                if *req.method() != reqwest::Method::POST {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: Vec::new(),
                    });
                }

                let rpc_method = body_val
                    .get("method")
                    .and_then(|v| v.as_str())
                    .unwrap_or("");
                let id = body_val.get("id").cloned().unwrap_or(json!(1));
                match rpc_method {
                    "initialize" => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        })
                        .to_string()
                        .into_bytes(),
                    }),
                    "tools/call" => {
                        let args = &body_val["params"]["arguments"];
                        let issue_title = args["title"].as_str().unwrap_or("");
                        if issue_title == "Broken Subtask" {
                            return Ok(HttpResponseData {
                                status: reqwest::StatusCode::OK,
                                headers: Default::default(),
                                body: json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "isError": true,
                                        "content": [{ "type": "text", "text": "Validation failed" }]
                                    }
                                })
                                .to_string()
                                .into_bytes(),
                            });
                        }
                        let num = next_num_ref.fetch_add(1, Ordering::SeqCst);
                        Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{
                                        "type": "text",
                                        "text": json!({
                                            "number": num,
                                            "title": issue_title,
                                            "html_url": format!("https://github.com/acme/web/issues/{num}")
                                        }).to_string()
                                    }]
                                }
                            })
                            .to_string()
                            .into_bytes(),
                        })
                    }
                    _ => Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: json!({ "jsonrpc": "2.0", "id": id, "result": {} })
                            .to_string()
                            .into_bytes(),
                    }),
                }
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Runtime::new().unwrap();
        let labels = vec!["bug".to_string()];
        let subtasks = vec![
            crate::domains::issues::SubtaskDraft {
                title: "Working Subtask".to_string(),
                description: "Sub desc".to_string(),
            },
            crate::domains::issues::SubtaskDraft {
                title: "Broken Subtask".to_string(),
                description: "Broken desc".to_string(),
            },
        ];

        let res = rt
            .block_on(create_github_issue_with_subtasks_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueWithSubtasksCreateParams {
                    owner: "acme",
                    repo: "web",
                    title: "Main Issue",
                    body: "Main body",
                    labels: &labels,
                    subtasks: &subtasks,
                    connector_id: None,
                    project_id: Some(proj.id),
                },
                &endpoints,
            ))
            .unwrap();

        assert_eq!(res.main_issue.key, "#50");
        assert_eq!(res.subtasks.len(), 1);
        assert_eq!(res.subtasks[0].key, "#51");
        assert_eq!(res.failed_subtasks.len(), 1);
        assert_eq!(res.failed_subtasks[0].title, "Broken Subtask");
        assert!(res.failed_subtasks[0].error.contains("Validation failed"));

        let rest = rest_calls.lock().unwrap();
        assert!(
            rest.iter()
                .any(|(m, p, _)| m == "GET" && p == "/repos/acme/web/issues/51")
        );
        assert!(
            rest.iter()
                .any(|(m, p, _)| m == "POST" && p == "/repos/acme/web/issues/50/sub_issues")
        );
        assert!(rest.iter().any(|(m, p, b)| {
            m == "POST"
                && p == "/repos/acme/web/issues/51/comments"
                && b["body"].as_str().is_some_and(|s| s.contains("#50"))
        }));
        assert!(rest.iter().any(|(m, p, b)| {
            m == "PATCH"
                && p == "/repos/acme/web/issues/50"
                && b["body"]
                    .as_str()
                    .is_some_and(|s| s.contains("- [ ] #51 Working Subtask"))
        }));
    }

    #[test]
    fn update_github_issue_content_via_mcp_rest_fallback_and_errors() {
        use crate::domains::connectors::github::{MCP_ENDPOINT, PROVIDER_ID};
        use crate::domains::connectors::mcp::HttpResponseData;
        use crate::domains::connectors::repository::upsert_connector;
        use std::sync::{Arc, Mutex as StdMutex};

        let conn = rusqlite::Connection::open_in_memory().unwrap();
        crate::db::init_schema(&conn).unwrap();
        let make_rec = |scope: &str| ConnectorRecord {
            id: "gh-upd-1".to_string(),
            provider: PROVIDER_ID.to_string(),
            endpoint: MCP_ENDPOINT.to_string(),
            status: "connected".to_string(),
            account_name: Some("Octocat (@octocat)".to_string()),
            account_email: None,
            account_id: Some("1".to_string()),
            scope: Some(scope.to_string()),
            tenant_id: None,
            tenant_name: None,
            tenant_url: None,
            sites_json: None,
            client_id: Some("cid".to_string()),
            client_secret: None,
            access_token: Some("gho_upd".to_string()),
            refresh_token: None,
            token_expires_at: None,
            last_error: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        upsert_connector(&conn, &make_rec("repo")).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let advertised_tools: Arc<StdMutex<Vec<&'static str>>> =
            Arc::new(StdMutex::new(vec![TOOL_ISSUE_WRITE]));
        let mcp_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let rest_calls: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let rest_status: Arc<StdMutex<reqwest::StatusCode>> =
            Arc::new(StdMutex::new(reqwest::StatusCode::OK));

        let tools_ref = advertised_tools.clone();
        let mcp_ref = mcp_calls.clone();
        let rest_ref = rest_calls.clone();
        let status_ref = rest_status.clone();
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tools_ref = tools_ref.clone();
            let mcp_ref = mcp_ref.clone();
            let rest_ref = rest_ref.clone();
            let status_ref = status_ref.clone();
            Box::pin(async move {
                let path = req.url().path().to_string();
                if path == "/mcp" {
                    let body_bytes = req.body().and_then(|b| b.as_bytes()).unwrap_or(b"{}");
                    let rpc: Value = serde_json::from_slice(body_bytes).unwrap();
                    let method = rpc.get("method").and_then(|v| v.as_str()).unwrap_or("");
                    let id = rpc.get("id").cloned().unwrap_or(json!(1));
                    let resp_body = match method {
                        "initialize" => json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": { "protocolVersion": "2024-11-05", "capabilities": {} }
                        }),
                        "tools/list" => {
                            let list: Vec<Value> = tools_ref
                                .lock()
                                .unwrap()
                                .iter()
                                .map(|name| json!({ "name": name }))
                                .collect();
                            json!({ "jsonrpc": "2.0", "id": id, "result": { "tools": list } })
                        }
                        "tools/call" => {
                            let params = rpc.get("params").cloned().unwrap_or(json!({}));
                            let tool = params["name"].as_str().unwrap_or("").to_string();
                            let args = params.get("arguments").cloned().unwrap_or(json!({}));
                            mcp_ref.lock().unwrap().push((tool, args.clone()));
                            let content = json!({
                                "number": args["issue_number"],
                                "title": args["title"],
                                "html_url": format!(
                                    "https://github.com/{}/{}/issues/{}",
                                    args["owner"].as_str().unwrap_or("acme"),
                                    args["repo"].as_str().unwrap_or("web"),
                                    args["issue_number"]
                                )
                            });
                            json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": { "content": [{ "type": "text", "text": content.to_string() }] }
                            })
                        }
                        _ => json!({ "jsonrpc": "2.0", "id": id, "result": {} }),
                    };
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: resp_body.to_string().into_bytes(),
                    });
                }

                let body_val: Value = req
                    .body()
                    .and_then(|b| b.as_bytes())
                    .and_then(|b| serde_json::from_slice(b).ok())
                    .unwrap_or(Value::Null);
                rest_ref
                    .lock()
                    .unwrap()
                    .push((req.method().to_string(), path, body_val));
                let status = *status_ref.lock().unwrap();
                Ok(HttpResponseData {
                    status,
                    headers: Default::default(),
                    body: if status.is_success() {
                        json!({ "ok": true }).to_string().into_bytes()
                    } else {
                        b"Forbidden".to_vec()
                    },
                })
            })
        }));

        let endpoints = GithubEndpoints {
            mcp_endpoint: "https://api.githubcopilot.com/mcp".to_string(),
            api_base_url: "https://api.github.com".to_string(),
            ..GithubEndpoints::default()
        }
        .with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        // 1. Updates via MCP issue_write tool
        let updated = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 42,
                    title: "Updated title",
                    body: "Updated body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(updated.key, "#42");
        assert_eq!(updated.title, "Updated title");
        assert_eq!(
            updated.url.as_deref(),
            Some("https://github.com/acme/web/issues/42")
        );
        {
            let recorded = mcp_calls.lock().unwrap();
            assert_eq!(recorded.len(), 1);
            assert_eq!(recorded[0].0, TOOL_ISSUE_WRITE);
            assert_eq!(recorded[0].1["method"], "update");
            assert_eq!(recorded[0].1["issue_number"], 42);
            assert_eq!(recorded[0].1["title"], "Updated title");
            assert_eq!(recorded[0].1["body"], "Updated body");
        }

        // 2. Falls back to REST PATCH when issue_write is omitted from tools/list
        *advertised_tools.lock().unwrap() = vec![TOOL_ISSUE_READ];
        let updated_rest = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 43,
                    title: "REST title",
                    body: "REST body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(updated_rest.key, "#43");
        {
            let rest = rest_calls.lock().unwrap();
            assert_eq!(rest.len(), 1);
            assert_eq!(rest[0].0, "PATCH");
            assert_eq!(rest[0].1, "/repos/acme/web/issues/43");
            assert_eq!(rest[0].2["title"], "REST title");
            assert_eq!(rest[0].2["body"], "REST body");
        }

        // 3. HTTP 403 surfaces clear write access hint
        *rest_status.lock().unwrap() = reqwest::StatusCode::FORBIDDEN;
        let forbidden_err = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 43,
                    title: "REST title",
                    body: "REST body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(forbidden_err.contains("write access"));

        // 4. Read-only OAuth scope is rejected clearly before calling MCP
        {
            let conn = conn_mutex.lock().unwrap();
            upsert_connector(&conn, &make_rec("read:user")).unwrap();
        }
        let scope_err = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 43,
                    title: "Title",
                    body: "Body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(scope_err.contains("write permission"));

        // 5. Rejects empty title
        let empty_title_err = rt
            .block_on(update_github_issue_content_with_endpoints(
                &http,
                &conn_mutex,
                GithubIssueContentUpdateParams {
                    owner: "acme",
                    repo: "web",
                    issue_number: 43,
                    title: "  ",
                    body: "Body",
                    connector_id: Some("gh-upd-1"),
                    project_id: None,
                },
                &endpoints,
            ))
            .unwrap_err();
        assert!(empty_title_err.contains("Issue title is required"));
    }

    #[test]
    fn github_issues_rest_helpers_emit_redacted_bounded_debug_logs() {
        use std::sync::Arc;
        let secret_token = "ghu_issues_rest_secret_777";
        let long_title = "t".repeat(5_000);
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let long_title = long_title.clone();
            Box::pin(async move {
                let method = req.method().clone();
                let path = req.url().path().to_string();
                let body = if method == reqwest::Method::GET && path.ends_with("/sub_issues") {
                    json!([{
                        "number": 101,
                        "title": long_title,
                        "state": "open",
                        "token": "ghs_nested_sub_issue_secret",
                        "body": format!("Bearer {secret_token}"),
                    }])
                    .to_string()
                    .into_bytes()
                } else {
                    json!({ "id": 999, "number": 43 }).to_string().into_bytes()
                };
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body,
                })
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));
        let http = reqwest::Client::new();
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let (_, logs) = rt.block_on(crate::logging::with_scoped_debug_logs_async(
            true,
            crate::logging::capture_logs_async(async {
                let sub_issues = fetch_github_sub_issues_via_rest(
                    &http,
                    secret_token,
                    "acme",
                    "web",
                    10,
                    &endpoints,
                )
                .await
                .unwrap();
                assert!(sub_issues.is_array());

                patch_github_issue_via_rest(
                    &http,
                    secret_token,
                    "acme",
                    "web",
                    43,
                    &json!({ "title": "Updated", "access_token": secret_token }),
                    &endpoints,
                )
                .await
                .unwrap();
            }),
        ));

        let issue_logs: Vec<_> = logs
            .iter()
            .filter(|e| e.target == "connectors.github.issues")
            .collect();
        assert_eq!(issue_logs.len(), 2);

        // GET sub_issues truncated at 4,096 chars
        assert_eq!(issue_logs[0].level, crate::logging::LogLevel::Debug);
        assert_eq!(issue_logs[0].context["method"], "GET");
        assert_eq!(issue_logs[0].context["status"], 200);
        assert!(issue_logs[0].context["duration_ms"].is_u64());
        assert_eq!(
            issue_logs[0].context["request"]["headers"]["authorization"],
            crate::logging::REDACTED_VALUE
        );
        assert_eq!(issue_logs[0].context["response"]["truncated"], true);
        assert!(
            issue_logs[0].context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 5_000
        );
        assert_eq!(
            issue_logs[0].context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );

        // PATCH issue logs redacted request body and non-truncated response
        assert_eq!(issue_logs[1].context["method"], "PATCH");
        assert_eq!(issue_logs[1].context["status"], 200);
        assert_eq!(issue_logs[1].context["response"]["truncated"], false);
        assert!(
            issue_logs[1].context["request"]["body"]["body_preview"]
                .as_str()
                .unwrap()
                .contains(crate::logging::REDACTED_VALUE)
        );

        let serialized = serde_json::to_string(&logs).unwrap();
        assert!(!serialized.contains(secret_token));
        assert!(!serialized.contains("ghs_nested_sub_issue_secret"));
    }
}
