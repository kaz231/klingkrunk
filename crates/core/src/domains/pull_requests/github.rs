use crate::domains::connectors::ConnectorRecord;
use crate::domains::connectors::github::{
    GITHUB_REST_LOG_LABEL, GithubEndpoints, GithubEventSink, call_github_tool_checked,
    github_rest_get_json, is_github_credentials_expired_error, notify_github_credentials_expired,
    resolve_project_github_connector, resolve_project_github_token_strict,
    run_with_github_mcp_session,
};
use crate::domains::connectors::mcp::{McpClient, send_logged_reqwest};

const PR_GITHUB_LOG_TARGET: &str = "pull_requests.github";
use reqwest::header::{ACCEPT, AUTHORIZATION, USER_AGENT};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::sync::Mutex;

pub struct CreatePullRequestParams<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub head: &'a str,
    pub base: &'a str,
    pub title: &'a str,
    pub body: &'a str,
    pub draft: bool,
}

#[derive(Debug, Clone)]
pub struct CreatePrOutcome {
    pub url: String,
    pub created: bool,
    pub diff: Option<String>,
}

fn extract_first_pr_url(value: &Value) -> Option<String> {
    match value {
        Value::Object(map) => {
            if let Some(url) = map.get("html_url").and_then(|v| v.as_str())
                && !url.trim().is_empty()
            {
                return Some(url.trim().to_string());
            }
            if let Some(url) = map.get("url").and_then(|v| v.as_str()) {
                let trimmed = url.trim();
                if !trimmed.is_empty()
                    && !trimmed.contains("api.github.com/")
                    && !trimmed.contains("/repos/")
                {
                    return Some(trimmed.to_string());
                }
            }
            for v in map.values() {
                if let Some(found) = extract_first_pr_url(v) {
                    return Some(found);
                }
            }
            None
        }
        Value::Array(arr) => arr.iter().find_map(extract_first_pr_url),
        Value::String(s) => {
            let trimmed = s.trim();
            if let Ok(parsed) = serde_json::from_str::<Value>(trimmed) {
                extract_first_pr_url(&parsed)
            } else {
                None
            }
        }
        _ => None,
    }
}

fn is_pr_already_exists_error(err: &str) -> bool {
    err.to_ascii_lowercase()
        .contains("pull request already exists")
}

async fn find_existing_pr_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    head: &str,
    endpoints: &GithubEndpoints,
) -> Option<String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/pulls");
    let head_filter = format!("{owner}:{head}");
    let resp = send_logged_reqwest(
        http,
        http.get(&url)
            .query(&[("head", head_filter.as_str()), ("state", "open")])
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        endpoints.http_fallback.as_ref(),
        PR_GITHUB_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .ok()?;
    if !resp.status.is_success() {
        return None;
    }
    let val: Value = resp.json().ok()?;
    extract_first_pr_url(&val)
}

fn extract_pr_number_from_url(url: &str) -> Option<u64> {
    let trimmed = url.trim().trim_end_matches('/');
    let (_, tail) = trimmed.rsplit_once("/pull/")?;
    let digits: String = tail.chars().take_while(|c| c.is_ascii_digit()).collect();
    if digits.is_empty() {
        None
    } else {
        digits.parse::<u64>().ok()
    }
}

pub fn parse_pr_url(url: &str) -> Option<(String, String, u64)> {
    let trimmed = url.trim().trim_end_matches('/');
    let without_query = trimmed.split(['?', '#']).next().unwrap_or(trimmed);
    let after_host = without_query
        .strip_prefix("https://")
        .or_else(|| without_query.strip_prefix("http://"))?;
    let mut parts = after_host.split('/');
    let _host = parts.next()?;
    let owner = parts.next()?.trim();
    let repo = parts.next()?.trim();
    let pull_seg = parts.next()?.trim();
    let number_seg = parts.next()?.trim();
    if owner.is_empty() || repo.is_empty() || pull_seg != "pull" {
        return None;
    }
    let number = number_seg.parse::<u64>().ok()?;
    Some((owner.to_string(), repo.to_string(), number))
}

fn extract_diff_text(value: &Value) -> Option<String> {
    match value {
        Value::String(s) if !s.trim().is_empty() => Some(s.clone()),
        Value::Object(map) => {
            for key in ["diff", "patch", "body", "text"] {
                if let Some(s) = map.get(key).and_then(|v| v.as_str())
                    && !s.trim().is_empty()
                {
                    return Some(s.to_string());
                }
            }
            None
        }
        _ => None,
    }
}

async fn fetch_pr_diff_via_rest(
    http: &reqwest::Client,
    access_token: &str,
    owner: &str,
    repo: &str,
    pull_number: u64,
    endpoints: &GithubEndpoints,
) -> Option<String> {
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/pulls/{pull_number}");
    let resp = send_logged_reqwest(
        http,
        http.get(&url)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github.v3.diff")
            .header(USER_AGENT, "KlingKrunk")
            .header("X-GitHub-Api-Version", "2022-11-28"),
        endpoints.http_fallback.as_ref(),
        PR_GITHUB_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .ok()?;
    if !resp.status.is_success() {
        return None;
    }
    let text = resp.text();
    if text.trim().is_empty() {
        None
    } else {
        Some(text)
    }
}

async fn fetch_existing_pr_diff(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    pr_url: &str,
    endpoints: &GithubEndpoints,
) -> Option<String> {
    let pull_number = extract_pr_number_from_url(pr_url)?;
    let read_args = json!({
        "method": "get_diff",
        "owner": owner,
        "repo": repo,
        "pullNumber": pull_number,
    });
    if let Ok(val) = call_github_tool_checked(session, "pull_request_read", read_args).await
        && let Some(diff) = extract_diff_text(&val)
    {
        return Some(diff);
    }
    fetch_pr_diff_via_rest(
        session.http(),
        session.access_token(),
        owner,
        repo,
        pull_number,
        endpoints,
    )
    .await
}

/// Checks if an open PR already exists for `owner:head` via GitHub MCP `list_pull_requests`;
/// if found, returns its URL and imports its diff without modifying the PR. Otherwise creates a new PR via `create_pull_request`.
/// If `create_pull_request` reports that a PR already exists, falls back to the GitHub REST API
/// to look up and link the existing PR (and import its diff).
#[allow(clippy::too_many_arguments)]
pub async fn find_or_create_pull_request(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    head: &str,
    base: &str,
    title: &str,
    body: &str,
    draft: bool,
) -> Result<CreatePrOutcome, String> {
    find_or_create_pull_request_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        CreatePullRequestParams {
            owner,
            repo,
            head,
            base,
            title,
            body,
            draft,
        },
        &GithubEndpoints::default(),
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn find_or_create_pull_request_with_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    head: &str,
    base: &str,
    title: &str,
    body: &str,
    draft: bool,
    sink: Option<&dyn GithubEventSink>,
) -> Result<CreatePrOutcome, String> {
    find_or_create_pull_request_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        CreatePullRequestParams {
            owner,
            repo,
            head,
            base,
            title,
            body,
            draft,
        },
        &GithubEndpoints::default(),
        sink,
    )
    .await
}

pub async fn find_or_create_pull_request_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    params: CreatePullRequestParams<'_>,
    endpoints: &GithubEndpoints,
) -> Result<CreatePrOutcome, String> {
    find_or_create_pull_request_with_endpoints_and_sink(
        http, conn_mutex, project_id, params, endpoints, None,
    )
    .await
}

pub async fn find_or_create_pull_request_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    params: CreatePullRequestParams<'_>,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<CreatePrOutcome, String> {
    let record = resolve_project_github_connector(conn_mutex, project_id)?;
    let CreatePullRequestParams {
        owner,
        repo,
        head,
        base,
        title,
        body,
        draft,
    } = params;

    run_with_github_mcp_session(http, conn_mutex, record, endpoints, sink, |mut session| {
        async move {
            let list_args = json!({
                "owner": owner,
                "repo": repo,
                "head": format!("{owner}:{head}"),
                "state": "open",
            });
            if let Ok(existing_val) = session.call_tool("list_pull_requests", list_args).await
                && let Some(existing_url) = extract_first_pr_url(&existing_val)
            {
                let diff =
                    fetch_existing_pr_diff(&mut session, owner, repo, &existing_url, endpoints)
                        .await;
                return Ok(CreatePrOutcome {
                    url: existing_url,
                    created: false,
                    diff,
                });
            }

            let create_args = json!({
                "owner": owner,
                "repo": repo,
                "head": head,
                "base": base,
                "title": title,
                "body": body,
                "draft": draft,
            });
            let created_val = match call_github_tool_checked(
                &mut session,
                "create_pull_request",
                create_args,
            )
            .await
            {
                Ok(val) => val,
                Err(err) => {
                    if is_pr_already_exists_error(&err)
                        && let Some(existing_url) = find_existing_pr_via_rest(
                            session.http(),
                            session.access_token(),
                            owner,
                            repo,
                            head,
                            endpoints,
                        )
                        .await
                    {
                        let diff = fetch_existing_pr_diff(
                            &mut session,
                            owner,
                            repo,
                            &existing_url,
                            endpoints,
                        )
                        .await;
                        return Ok(CreatePrOutcome {
                            url: existing_url,
                            created: false,
                            diff,
                        });
                    }
                    if err.contains("404 Not Found") {
                        return Err(format!(
                            "{err}\nHint: GitHub returned 404 for '{owner}/{repo}'. Check that:\n\
                                 1) The correct GitHub account (with access to '{owner}') is assigned to this project in Projects.\n\
                                 2) If '{owner}' is a GitHub organization, the OAuth/GitHub App is authorized for '{owner}' (and SAML SSO is authorized if enabled)."
                        ));
                    }
                    return Err(err);
                }
            };
            let url = extract_first_pr_url(&created_val).ok_or_else(|| {
                format!("GitHub MCP create_pull_request succeeded but did not return a PR html_url: {created_val}")
            })?;
            Ok(CreatePrOutcome {
                url,
                created: true,
                diff: None,
            })
        }
    })
    .await
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GithubPullRequestMetadata {
    pub html_url: String,
    pub title: String,
    pub body: String,
    pub base_ref: String,
    pub head_ref: String,
    pub state: String,
}

#[derive(Debug, Deserialize)]
struct GithubPrBranchRefDto {
    #[serde(rename = "ref")]
    ref_name: String,
}

#[derive(Debug, Deserialize)]
struct GithubPullRequestDto {
    html_url: String,
    title: String,
    #[serde(default)]
    body: Option<String>,
    state: String,
    base: GithubPrBranchRefDto,
    head: GithubPrBranchRefDto,
}

impl From<GithubPullRequestDto> for GithubPullRequestMetadata {
    fn from(dto: GithubPullRequestDto) -> Self {
        Self {
            html_url: dto.html_url,
            title: dto.title,
            body: dto.body.unwrap_or_default(),
            base_ref: dto.base.ref_name,
            head_ref: dto.head.ref_name,
            state: dto.state,
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn send_github_pr_rest_request(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    record: &ConnectorRecord,
    builder: reqwest::RequestBuilder,
    action: &str,
    owner: &str,
    repo: &str,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<GithubPullRequestMetadata, String> {
    let resp = send_logged_reqwest(
        http,
        builder,
        endpoints.http_fallback.as_ref(),
        PR_GITHUB_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
    )
    .await
    .map_err(|err| format!("GitHub API {action} request failed: {err}"))?;

    if !resp.status.is_success() {
        let body_text = resp.text();
        let mut err = format!(
            "GitHub API {action} failed (HTTP {}): {}",
            resp.status,
            body_text.trim()
        );
        if resp.status == reqwest::StatusCode::NOT_FOUND {
            err.push_str(&format!(
                "\nHint: GitHub returned 404 for '{owner}/{repo}'. Check that the linked PR exists and the assigned GitHub account has access."
            ));
        }
        if resp.status == reqwest::StatusCode::UNAUTHORIZED
            || is_github_credentials_expired_error(&err)
        {
            notify_github_credentials_expired(conn_mutex, record, &err, sink);
        }
        return Err(err);
    }

    let raw = resp.text();
    let dto: GithubPullRequestDto = serde_json::from_str(&raw).map_err(|e| {
        crate::logging::warn(
            "pull_requests.github",
            "Unexpected GitHub PR API response payload",
            serde_json::json!({
                "action": action,
                "origin_error": e.to_string(),
                "response": raw,
            }),
        );
        format!("GitHub API {action} returned unexpected JSON payload: {e}")
    })?;
    Ok(GithubPullRequestMetadata::from(dto))
}

pub async fn fetch_pull_request_metadata(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
) -> Result<GithubPullRequestMetadata, String> {
    fetch_pull_request_metadata_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        owner,
        repo,
        pull_number,
        &GithubEndpoints::default(),
        None,
    )
    .await
}

pub async fn fetch_pull_request_metadata_with_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    sink: Option<&dyn GithubEventSink>,
) -> Result<GithubPullRequestMetadata, String> {
    fetch_pull_request_metadata_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        owner,
        repo,
        pull_number,
        &GithubEndpoints::default(),
        sink,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn fetch_pull_request_metadata_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<GithubPullRequestMetadata, String> {
    let (record, access_token) =
        resolve_project_github_token_strict(http, conn_mutex, project_id, endpoints, sink).await?;
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/pulls/{pull_number}");
    let builder = http
        .get(&url)
        .header(AUTHORIZATION, format!("Bearer {access_token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, "KlingKrunk")
        .header("X-GitHub-Api-Version", "2022-11-28");

    send_github_pr_rest_request(
        http,
        conn_mutex,
        &record,
        builder,
        "fetch pull request",
        owner,
        repo,
        endpoints,
        sink,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_pull_request_body(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    body: &str,
) -> Result<String, String> {
    update_pull_request_body_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        owner,
        repo,
        pull_number,
        body,
        &GithubEndpoints::default(),
        None,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_pull_request_body_with_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    body: &str,
    sink: Option<&dyn GithubEventSink>,
) -> Result<String, String> {
    update_pull_request_body_with_endpoints_and_sink(
        http,
        conn_mutex,
        project_id,
        owner,
        repo,
        pull_number,
        body,
        &GithubEndpoints::default(),
        sink,
    )
    .await
}

#[allow(clippy::too_many_arguments)]
pub async fn update_pull_request_body_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    body: &str,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<String, String> {
    let (record, access_token) =
        resolve_project_github_token_strict(http, conn_mutex, project_id, endpoints, sink).await?;
    let base = endpoints.api_base_url.trim_end_matches('/');
    let url = format!("{base}/repos/{owner}/{repo}/pulls/{pull_number}");
    let builder = http
        .patch(&url)
        .header(AUTHORIZATION, format!("Bearer {access_token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, "KlingKrunk")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .json(&json!({ "body": body }));

    let updated = send_github_pr_rest_request(
        http,
        conn_mutex,
        &record,
        builder,
        "update pull request",
        owner,
        repo,
        endpoints,
        sink,
    )
    .await?;
    Ok(updated.html_url)
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrCheckItem {
    pub name: String,
    pub status: String,
    pub raw_status: String,
    pub conclusion: Option<String>,
    pub details_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrReviewItem {
    pub id: Option<i64>,
    pub author: String,
    pub state: String,
    pub body: Option<String>,
    pub submitted_at: Option<String>,
    pub html_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PrCommentItem {
    pub id: Option<i64>,
    pub author: String,
    pub body: String,
    pub created_at: Option<String>,
    pub html_url: Option<String>,
    pub path: Option<String>,
    pub line: Option<i64>,
    pub kind: String,
    pub is_resolved: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
pub struct PullRequestDetails {
    pub number: u64,
    pub title: String,
    pub url: String,
    pub state: String,
    pub author: Option<String>,
    pub head_ref: Option<String>,
    pub base_ref: Option<String>,
    pub checks_status: String,
    pub checks: Vec<PrCheckItem>,
    pub review_status: String,
    pub approvals_count: usize,
    pub changes_requested_count: usize,
    pub reviews: Vec<PrReviewItem>,
    pub comments_count: usize,
    pub resolved_comments_count: Option<usize>,
    pub review_threads_count: Option<usize>,
    pub comments: Vec<PrCommentItem>,
}

fn unwrap_json_value(value: Value) -> Value {
    if let Value::String(ref s) = value
        && let Ok(parsed) = serde_json::from_str::<Value>(s.trim())
    {
        return parsed;
    }
    value
}

fn extract_json_array<'a>(value: &'a Value, candidate_keys: &[&str]) -> &'a [Value] {
    match value {
        Value::Array(arr) => arr.as_slice(),
        Value::Object(map) => {
            for key in candidate_keys {
                if let Some(Value::Array(arr)) = map.get(*key) {
                    return arr.as_slice();
                }
            }
            &[]
        }
        _ => &[],
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum CheckOutcome {
    Passed,
    Neutral,
    Running,
    Failed,
}

impl CheckOutcome {
    pub(crate) fn as_pr_check_status(self) -> &'static str {
        match self {
            Self::Passed => "passed",
            Self::Neutral => "neutral",
            Self::Running => "running",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AggregateChecksOutcome {
    None,
    Failed,
    Running,
    Passed,
}

impl AggregateChecksOutcome {
    pub(crate) fn as_mcp_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Failed => "failed",
            Self::Running => "running",
            Self::Passed => "passed",
        }
    }

    pub(crate) fn as_poller_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Failed => "failure",
            Self::Running => "pending",
            Self::Passed => "success",
        }
    }
}

#[derive(Debug, Clone, Copy)]
pub(crate) struct CheckRunPolicy {
    pub missing_status_is_completed: bool,
    pub strict_known_failures_only: bool,
}

impl CheckRunPolicy {
    pub(crate) const MCP_DETAILS: Self = Self {
        missing_status_is_completed: true,
        strict_known_failures_only: false,
    };

    pub(crate) const POLLER_SUMMARY: Self = Self {
        missing_status_is_completed: false,
        strict_known_failures_only: true,
    };
}

pub(crate) fn classify_check_run(
    raw_status: Option<&str>,
    conclusion: Option<&str>,
    policy: CheckRunPolicy,
) -> CheckOutcome {
    let status_completed = match raw_status {
        Some(s) => s.trim().eq_ignore_ascii_case("completed"),
        None => policy.missing_status_is_completed,
    };
    if !status_completed {
        return CheckOutcome::Running;
    }

    match conclusion
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase()
        .as_str()
    {
        "success" => CheckOutcome::Passed,
        "neutral" | "skipped" => CheckOutcome::Neutral,
        "failure" | "timed_out" | "action_required" | "cancelled" | "startup_failure" => {
            CheckOutcome::Failed
        }
        _ => {
            if policy.strict_known_failures_only {
                CheckOutcome::Neutral
            } else {
                CheckOutcome::Failed
            }
        }
    }
}

pub(crate) fn classify_commit_status(state: &str) -> CheckOutcome {
    match state.trim().to_ascii_lowercase().as_str() {
        "success" => CheckOutcome::Passed,
        "pending" => CheckOutcome::Running,
        _ => CheckOutcome::Failed,
    }
}

pub(crate) fn aggregate_check_outcomes(
    outcomes: impl IntoIterator<Item = CheckOutcome>,
) -> AggregateChecksOutcome {
    let mut any = false;
    let mut any_running = false;
    for outcome in outcomes {
        any = true;
        match outcome {
            CheckOutcome::Failed => return AggregateChecksOutcome::Failed,
            CheckOutcome::Running => any_running = true,
            CheckOutcome::Passed | CheckOutcome::Neutral => {}
        }
    }
    if !any {
        AggregateChecksOutcome::None
    } else if any_running {
        AggregateChecksOutcome::Running
    } else {
        AggregateChecksOutcome::Passed
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ReviewAggregation {
    pub status: String,
    pub approvals_count: usize,
    pub changes_requested_count: usize,
}

pub(crate) fn aggregate_review_states<'a, I>(
    reviews: I,
    requested_reviewers: &[String],
) -> ReviewAggregation
where
    I: IntoIterator<Item = (&'a str, &'a str)>,
{
    let mut latest_decisive: HashMap<&'a str, &'static str> = HashMap::new();
    for (author, raw_state) in reviews {
        if raw_state.eq_ignore_ascii_case("APPROVED") {
            latest_decisive.insert(author, "APPROVED");
        } else if raw_state.eq_ignore_ascii_case("CHANGES_REQUESTED") {
            latest_decisive.insert(author, "CHANGES_REQUESTED");
        } else if raw_state.eq_ignore_ascii_case("DISMISSED") {
            latest_decisive.remove(author);
        }
    }

    let approvals_count = latest_decisive
        .values()
        .filter(|&&s| s == "APPROVED")
        .count();
    let changes_requested_count = latest_decisive
        .values()
        .filter(|&&s| s == "CHANGES_REQUESTED")
        .count();

    let status = if changes_requested_count > 0 {
        "changes_requested"
    } else if approvals_count > 0 {
        "approved"
    } else if !requested_reviewers.is_empty() {
        "review_required"
    } else {
        "none"
    }
    .to_string();

    ReviewAggregation {
        status,
        approvals_count,
        changes_requested_count,
    }
}

fn normalize_check_run_status(raw_status: &str, conclusion: Option<&str>) -> String {
    classify_check_run(Some(raw_status), conclusion, CheckRunPolicy::MCP_DETAILS)
        .as_pr_check_status()
        .to_string()
}

fn normalize_commit_status_state(state: &str) -> String {
    classify_commit_status(state)
        .as_pr_check_status()
        .to_string()
}

fn aggregate_checks_status(checks: &[PrCheckItem]) -> String {
    aggregate_check_outcomes(checks.iter().map(|c| match c.status.as_str() {
        "failed" => CheckOutcome::Failed,
        "running" => CheckOutcome::Running,
        "neutral" => CheckOutcome::Neutral,
        _ => CheckOutcome::Passed,
    }))
    .as_mcp_str()
    .to_string()
}

pub(crate) fn parse_checks_from_value(value: &Value) -> Vec<PrCheckItem> {
    let mut items = Vec::new();
    let check_runs = extract_json_array(value, &["check_runs", "items", "runs"]);
    for run in check_runs {
        let Some(name) = run.get("name").and_then(|v| v.as_str()) else {
            continue;
        };
        let raw_status = run
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("completed")
            .to_string();
        let conclusion = run
            .get("conclusion")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let status = normalize_check_run_status(&raw_status, conclusion.as_deref());
        let details_url = run
            .get("html_url")
            .or_else(|| run.get("details_url"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        items.push(PrCheckItem {
            name: name.to_string(),
            status,
            raw_status,
            conclusion,
            details_url,
        });
    }

    let statuses = extract_json_array(value, &["statuses"]);
    for st in statuses {
        let Some(context) = st.get("context").and_then(|v| v.as_str()) else {
            continue;
        };
        if items.iter().any(|c| c.name == context) {
            continue;
        }
        let raw_state = st
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("pending")
            .to_string();
        let status = normalize_commit_status_state(&raw_state);
        let details_url = st
            .get("target_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        items.push(PrCheckItem {
            name: context.to_string(),
            status,
            raw_status: raw_state.clone(),
            conclusion: Some(raw_state),
            details_url,
        });
    }

    items
}

pub(crate) fn parse_reviews_from_value(value: &Value) -> Vec<PrReviewItem> {
    let arr = extract_json_array(value, &["reviews", "items"]);
    let mut reviews = Vec::new();
    for item in arr {
        let author = item
            .get("user")
            .and_then(|u| u.get("login"))
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        let state = item
            .get("state")
            .and_then(|v| v.as_str())
            .unwrap_or("COMMENTED")
            .to_ascii_uppercase();
        if state == "PENDING" {
            continue;
        }
        let body = item
            .get("body")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let submitted_at = item
            .get("submitted_at")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let html_url = item
            .get("html_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let id = item.get("id").and_then(|v| v.as_i64());
        reviews.push(PrReviewItem {
            id,
            author,
            state,
            body,
            submitted_at,
            html_url,
        });
    }
    reviews
}

/// Computes `(review_status, approvals_count, changes_requested_count)` using each reviewer's
/// latest decisive state (`APPROVED`, `CHANGES_REQUESTED`, `DISMISSED`). `COMMENTED` reviews do
/// not overwrite a reviewer's earlier decisive state.
fn aggregate_reviews(reviews: &[PrReviewItem]) -> (String, usize, usize) {
    let agg = aggregate_review_states(
        reviews
            .iter()
            .map(|r| (r.author.as_str(), r.state.as_str())),
        &[],
    );
    (agg.status, agg.approvals_count, agg.changes_requested_count)
}

#[derive(Debug, Deserialize)]
struct GithubMcpReviewThreadsResponseDto {
    review_threads: Vec<GithubMcpReviewThreadDto>,
}

#[derive(Debug, Deserialize)]
struct GithubMcpReviewThreadDto {
    #[serde(default, alias = "isResolved")]
    is_resolved: Option<bool>,
    #[serde(default)]
    comments: Vec<GithubMcpReviewCommentDto>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ParsedMcpReviewComments {
    comments: Vec<PrCommentItem>,
    resolved_comments_count: Option<usize>,
    review_threads_count: Option<usize>,
}

#[derive(Debug, Deserialize)]
struct GithubMcpReviewCommentDto {
    #[serde(default)]
    id: Option<i64>,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    line: Option<i64>,
    #[serde(default)]
    original_line: Option<i64>,
    #[serde(default)]
    author: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
}

/// Parses GitHub MCP `pull_request_read` (`method: "get_review_comments"`) responses,
/// which return `MinimalReviewThreadsResponse` (`{ review_threads: [{ is_resolved, comments: [...] }] }`).
fn parse_mcp_review_comments(value: &Value) -> Result<ParsedMcpReviewComments, String> {
    let parsed: GithubMcpReviewThreadsResponseDto =
        serde_json::from_value(value.clone()).map_err(|err| {
            let snippet: String = value.to_string().chars().take(240).collect();
            crate::logging::warn(
                "pull_requests.github",
                "Unexpected GitHub MCP review comments payload",
                serde_json::json!({
                    "origin_error": err.to_string(),
                    "response": snippet,
                }),
            );
            format!("Invalid GitHub MCP review comments payload: {err}")
        })?;

    let mut comments = Vec::new();
    let mut resolved_threads = 0usize;
    let mut total_threads = 0usize;
    let mut missing_resolution = false;

    for thread in parsed.review_threads {
        match thread.is_resolved {
            Some(true) => {
                total_threads += 1;
                resolved_threads += 1;
            }
            Some(false) => {
                total_threads += 1;
            }
            None => {
                missing_resolution = true;
            }
        }

        for item in thread.comments {
            let body = item.body.unwrap_or_default().trim().to_string();
            if body.is_empty() {
                continue;
            }
            let author = item
                .author
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("unknown")
                .to_string();
            comments.push(PrCommentItem {
                id: item.id,
                author,
                body,
                created_at: item.created_at,
                html_url: item.html_url,
                path: item.path,
                line: item.line.or(item.original_line),
                kind: "review".to_string(),
                is_resolved: thread.is_resolved,
            });
        }
    }

    let (resolved_comments_count, review_threads_count) = if missing_resolution {
        (None, None)
    } else {
        (Some(resolved_threads), Some(total_threads))
    };

    Ok(ParsedMcpReviewComments {
        comments,
        resolved_comments_count,
        review_threads_count,
    })
}

fn parse_comments_from_value(value: &Value, kind: &str) -> Vec<PrCommentItem> {
    let arr = extract_json_array(value, &["comments", "items"]);
    let mut comments = Vec::new();
    for item in arr {
        let body = item
            .get("body")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if body.is_empty() {
            continue;
        }
        let author = item
            .get("user")
            .and_then(|u| u.get("login"))
            .and_then(|v| v.as_str())
            .unwrap_or("unknown")
            .to_string();
        let created_at = item
            .get("created_at")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let html_url = item
            .get("html_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let path = item
            .get("path")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let line = item
            .get("line")
            .or_else(|| item.get("original_line"))
            .and_then(|v| v.as_i64());
        let id = item.get("id").and_then(|v| v.as_i64());
        comments.push(PrCommentItem {
            id,
            author,
            body,
            created_at,
            html_url,
            path,
            line,
            kind: kind.to_string(),
            is_resolved: None,
        });
    }
    comments
}

pub async fn get_task_pr_details_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    pr_url: &str,
    endpoints: &GithubEndpoints,
) -> Result<PullRequestDetails, String> {
    get_task_pr_details_with_endpoints_and_sink(
        http, conn_mutex, project_id, pr_url, endpoints, None,
    )
    .await
}

pub async fn get_task_pr_details_with_endpoints_and_sink(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    pr_url: &str,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<PullRequestDetails, String> {
    let (owner, repo, pull_number) =
        parse_pr_url(pr_url).ok_or_else(|| format!("Invalid GitHub pull request URL: {pr_url}"))?;

    let record = resolve_project_github_connector(conn_mutex, project_id)?;
    let pr_url_owned = pr_url.to_string();
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        sink,
        |mut session| async move {
            fetch_task_pr_details_with_session(
                &mut session,
                &owner,
                &repo,
                pull_number,
                &pr_url_owned,
                endpoints,
            )
            .await
        },
    )
    .await
}

async fn fetch_task_pr_details_with_session(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    pull_number: u64,
    pr_url: &str,
    endpoints: &GithubEndpoints,
) -> Result<PullRequestDetails, String> {
    let pr_raw = call_github_tool_checked(
        session,
        "pull_request_read",
        json!({
            "method": "get",
            "owner": owner,
            "repo": repo,
            "pullNumber": pull_number,
        }),
    )
    .await?;
    let pr_val = unwrap_json_value(pr_raw);

    let title = pr_val
        .get("title")
        .and_then(|v| v.as_str())
        .unwrap_or("Pull Request")
        .to_string();
    let html_url = pr_val
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or(pr_url)
        .to_string();
    let is_merged = pr_val
        .get("merged")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || pr_val
            .get("merged_at")
            .map(|v| !v.is_null())
            .unwrap_or(false);
    let is_draft = pr_val
        .get("draft")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let raw_state = pr_val
        .get("state")
        .and_then(|v| v.as_str())
        .unwrap_or("open")
        .to_ascii_lowercase();
    let pr_state = if is_merged {
        "merged".to_string()
    } else if raw_state == "closed" {
        "closed".to_string()
    } else if is_draft {
        "draft".to_string()
    } else {
        "open".to_string()
    };

    let author = pr_val
        .get("user")
        .and_then(|u| u.get("login"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let head = pr_val.get("head");
    let head_ref = head
        .and_then(|h| h.get("ref"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let head_sha = head
        .and_then(|h| h.get("sha"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let base_ref = pr_val
        .get("base")
        .and_then(|b| b.get("ref"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());

    let api_base = endpoints.api_base_url.trim_end_matches('/');

    // Fetch checks via MCP get_status, and supplement with REST check-runs if needed.
    let mut checks = Vec::new();
    if let Ok(status_raw) = call_github_tool_checked(
        session,
        "pull_request_read",
        json!({
            "method": "get_status",
            "owner": owner,
            "repo": repo,
            "pullNumber": pull_number,
        }),
    )
    .await
    {
        let status_val = unwrap_json_value(status_raw);
        checks = parse_checks_from_value(&status_val);
    }

    if let Some(sha) = head_sha.as_deref() {
        let check_runs_url =
            format!("{api_base}/repos/{owner}/{repo}/commits/{sha}/check-runs?per_page=100");
        if let Some(runs_val) = github_rest_get_json(
            session.http(),
            session.access_token(),
            &check_runs_url,
            endpoints.http_fallback.as_ref(),
        )
        .await
        {
            for item in parse_checks_from_value(&runs_val) {
                if !checks.iter().any(|c| c.name == item.name) {
                    checks.push(item);
                }
            }
        }
    }
    let checks_status = aggregate_checks_status(&checks);

    // Fetch reviews via MCP get_reviews.
    let reviews = match call_github_tool_checked(
        session,
        "pull_request_read",
        json!({
            "method": "get_reviews",
            "owner": owner,
            "repo": repo,
            "pullNumber": pull_number,
        }),
    )
    .await
    {
        Ok(val) => parse_reviews_from_value(&unwrap_json_value(val)),
        Err(_) => Vec::new(),
    };
    let (review_status, approvals_count, changes_requested_count) = aggregate_reviews(&reviews);

    // Fetch general PR comments + inline review comments via MCP, with REST fallback.
    let issue_comments = match call_github_tool_checked(
        session,
        "pull_request_read",
        json!({
            "method": "get_comments",
            "owner": owner,
            "repo": repo,
            "pullNumber": pull_number,
        }),
    )
    .await
    {
        Ok(val) => parse_comments_from_value(&unwrap_json_value(val), "issue"),
        Err(_) => {
            let url = format!(
                "{api_base}/repos/{owner}/{repo}/issues/{pull_number}/comments?per_page=100"
            );
            github_rest_get_json(
                session.http(),
                session.access_token(),
                &url,
                endpoints.http_fallback.as_ref(),
            )
            .await
            .map(|v| parse_comments_from_value(&v, "issue"))
            .unwrap_or_default()
        }
    };

    let (review_comments, resolved_comments_count, review_threads_count) =
        match call_github_tool_checked(
            session,
            "pull_request_read",
            json!({
                "method": "get_review_comments",
                "owner": owner,
                "repo": repo,
                "pullNumber": pull_number,
                "perPage": 100,
            }),
        )
        .await
        .and_then(|val| parse_mcp_review_comments(&unwrap_json_value(val)))
        {
            Ok(parsed) => (
                parsed.comments,
                parsed.resolved_comments_count,
                parsed.review_threads_count,
            ),
            Err(_) => {
                let url = format!(
                    "{api_base}/repos/{owner}/{repo}/pulls/{pull_number}/comments?per_page=100"
                );
                let fallback_comments = github_rest_get_json(
                    session.http(),
                    session.access_token(),
                    &url,
                    endpoints.http_fallback.as_ref(),
                )
                .await
                .map(|v| parse_comments_from_value(&v, "review"))
                .unwrap_or_default();
                (fallback_comments, None, None)
            }
        };

    let mut comments = Vec::with_capacity(issue_comments.len() + review_comments.len());
    comments.extend(issue_comments);
    comments.extend(review_comments);
    comments.sort_by(|a, b| a.created_at.cmp(&b.created_at));
    let comments_count = comments.len();

    Ok(PullRequestDetails {
        number: pull_number,
        title,
        url: html_url,
        state: pr_state,
        author,
        head_ref,
        base_ref,
        checks_status,
        checks,
        review_status,
        approvals_count,
        changes_requested_count,
        reviews,
        comments_count,
        resolved_comments_count,
        review_threads_count,
        comments,
    })
}

#[allow(clippy::too_many_arguments)]
pub async fn get_or_fetch_task_pr_details_with_cache(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    poller: &super::state::PrPollerState,
    project_id: i64,
    pr_url: &str,
    force_refresh: bool,
    endpoints: &GithubEndpoints,
    sink: Option<&dyn GithubEventSink>,
) -> Result<PullRequestDetails, String> {
    if !force_refresh && let Some(cached) = poller.get_pr_details_by_url(project_id, pr_url) {
        return Ok(cached);
    }

    let details = get_task_pr_details_with_endpoints_and_sink(
        http, conn_mutex, project_id, pr_url, endpoints, sink,
    )
    .await?;

    if details.state == "merged" {
        poller.purge_pr_details_by_url(project_id, pr_url);
    } else {
        let matching_task_ids: Vec<i64> = conn_mutex
            .lock()
            .ok()
            .and_then(|conn| crate::domains::tasks::list_tasks(&conn).ok())
            .map(|tasks| {
                tasks
                    .into_iter()
                    .filter(|task| {
                        task.project_id == project_id
                            && task.archived_at.is_none()
                            && task.pr_url.as_deref() == Some(pr_url)
                    })
                    .map(|task| task.id)
                    .collect()
            })
            .unwrap_or_default();
        for task_id in matching_task_ids {
            poller.set_pr_details(task_id, project_id, pr_url, details.clone());
        }
    }

    Ok(details)
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ActionRunFailureSummary {
    pub step: String,
    pub logs: String,
}

const MAX_ACTION_FAILURE_LOG_CHARS: usize = 16_000;

#[derive(Debug, Deserialize)]
struct GithubMcpWorkflowStepDto {
    #[serde(default)]
    name: String,
    #[serde(default)]
    conclusion: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubMcpWorkflowJobDto {
    #[serde(default)]
    id: Option<i64>,
    #[serde(default)]
    name: String,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    steps: Vec<GithubMcpWorkflowStepDto>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum GithubMcpWorkflowJobsPayload {
    Wrapped { jobs: Vec<GithubMcpWorkflowJobDto> },
    Array(Vec<GithubMcpWorkflowJobDto>),
}

#[derive(Debug, Deserialize)]
struct GithubMcpJobLogEntryDto {
    #[serde(default)]
    logs: Option<String>,
    #[serde(default)]
    content: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum GithubMcpJobLogsPayload {
    Text(String),
    Object(GithubMcpJobLogEntryDto),
    Array(Vec<GithubMcpJobLogEntryDto>),
}

fn truncate_tail_chars(input: &str, max_chars: usize) -> String {
    let total = input.chars().count();
    if total <= max_chars {
        return input.to_string();
    }
    let skip = total - max_chars;
    let byte_idx = input
        .char_indices()
        .nth(skip)
        .map(|(idx, _)| idx)
        .unwrap_or(0);
    format!("...[truncated]\n{}", &input[byte_idx..])
}

fn parse_mcp_workflow_jobs(value: &Value) -> Result<Vec<GithubMcpWorkflowJobDto>, String> {
    let parsed: GithubMcpWorkflowJobsPayload =
        serde_json::from_value(value.clone()).map_err(|err| {
            let snippet: String = value.to_string().chars().take(240).collect();
            crate::logging::warn(
                "pull_requests.github",
                "Unexpected GitHub MCP workflow jobs payload",
                serde_json::json!({
                    "origin_error": err.to_string(),
                    "response": snippet,
                }),
            );
            format!("Invalid GitHub MCP workflow jobs payload: {err}")
        })?;
    Ok(match parsed {
        GithubMcpWorkflowJobsPayload::Wrapped { jobs } => jobs,
        GithubMcpWorkflowJobsPayload::Array(jobs) => jobs,
    })
}

fn parse_mcp_job_logs(value: &Value) -> Result<String, String> {
    let parsed: GithubMcpJobLogsPayload = serde_json::from_value(value.clone()).map_err(|err| {
        let snippet: String = value.to_string().chars().take(240).collect();
        crate::logging::warn(
            "pull_requests.github",
            "Unexpected GitHub MCP job logs payload",
            serde_json::json!({
                "origin_error": err.to_string(),
                "response": snippet,
            }),
        );
        format!("Invalid GitHub MCP job logs payload: {err}")
    })?;
    let raw_logs = match parsed {
        GithubMcpJobLogsPayload::Text(text) => text,
        GithubMcpJobLogsPayload::Object(obj) => obj.logs.or(obj.content).unwrap_or_default(),
        GithubMcpJobLogsPayload::Array(items) => items
            .into_iter()
            .filter_map(|item| item.logs.or(item.content))
            .map(|s| s.trim_end().to_string())
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n"),
    };
    Ok(truncate_tail_chars(
        raw_logs.trim(),
        MAX_ACTION_FAILURE_LOG_CHARS,
    ))
}

fn select_failed_job_and_step(
    jobs: &[GithubMcpWorkflowJobDto],
    target_status: &str,
) -> (Option<i64>, String) {
    let preferred_conclusion = if target_status
        .eq_ignore_ascii_case(crate::domains::workflows::ACTION_FAILURE_STATUS_CANCELLED)
    {
        "cancelled"
    } else {
        "failure"
    };
    let is_failure_conclusion = |c: Option<&str>| {
        c.is_some_and(|val| {
            val.eq_ignore_ascii_case("failure") || val.eq_ignore_ascii_case("cancelled")
        })
    };

    let matched_job = jobs
        .iter()
        .find(|job| {
            job.conclusion
                .as_deref()
                .is_some_and(|c| c.eq_ignore_ascii_case(preferred_conclusion))
        })
        .or_else(|| {
            jobs.iter()
                .find(|job| is_failure_conclusion(job.conclusion.as_deref()))
        })
        .or_else(|| {
            jobs.iter().find(|job| {
                job.steps
                    .iter()
                    .any(|step| is_failure_conclusion(step.conclusion.as_deref()))
            })
        });

    let Some(job) = matched_job else {
        return (None, String::new());
    };

    let matched_step = job
        .steps
        .iter()
        .find(|step| {
            step.conclusion
                .as_deref()
                .is_some_and(|c| c.eq_ignore_ascii_case(preferred_conclusion))
        })
        .or_else(|| {
            job.steps
                .iter()
                .find(|step| is_failure_conclusion(step.conclusion.as_deref()))
        });

    let step_name = matched_step
        .map(|s| s.name.trim())
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let job_name = job.name.trim();
            (!job_name.is_empty()).then_some(job_name)
        })
        .unwrap_or("")
        .to_string();

    (job.id, step_name)
}

#[derive(Debug, Clone, Copy)]
pub struct ActionRunSummaryRequest<'a> {
    pub owner: &'a str,
    pub repo: &'a str,
    pub run_id: i64,
    pub run_status: &'a str,
}

pub async fn fetch_action_run_failure_summary_with_endpoints(
    http: &reqwest::Client,
    conn_mutex: &Mutex<rusqlite::Connection>,
    project_id: i64,
    request: ActionRunSummaryRequest<'_>,
    endpoints: &GithubEndpoints,
) -> Result<ActionRunFailureSummary, String> {
    let record = resolve_project_github_connector(conn_mutex, project_id)?;
    let owner = request.owner.to_string();
    let repo = request.repo.to_string();
    let run_id = request.run_id;
    let run_status = request.run_status.to_string();
    run_with_github_mcp_session(
        http,
        conn_mutex,
        record,
        endpoints,
        None,
        |mut session| async move {
            fetch_action_run_failure_summary_with_session(
                &mut session,
                &owner,
                &repo,
                run_id,
                &run_status,
            )
            .await
        },
    )
    .await
}

async fn fetch_action_run_failure_summary_with_session(
    session: &mut McpClient,
    owner: &str,
    repo: &str,
    run_id: i64,
    run_status: &str,
) -> Result<ActionRunFailureSummary, String> {
    let jobs_raw = call_github_tool_checked(
        session,
        "actions_list",
        json!({
            "method": "list_workflow_jobs",
            "owner": owner,
            "repo": repo,
            "resource_id": run_id.to_string(),
        }),
    )
    .await?;
    let jobs_val = unwrap_json_value(jobs_raw);
    let jobs = parse_mcp_workflow_jobs(&jobs_val)?;
    let (failed_job_id, step) = select_failed_job_and_step(&jobs, run_status);

    let log_args = if run_status
        .eq_ignore_ascii_case(crate::domains::workflows::ACTION_FAILURE_STATUS_CANCELLED)
    {
        if let Some(job_id) = failed_job_id {
            json!({
                "owner": owner,
                "repo": repo,
                "job_id": job_id,
                "return_content": true,
                "tail_lines": 200,
            })
        } else {
            json!({
                "owner": owner,
                "repo": repo,
                "run_id": run_id,
                "return_content": true,
                "tail_lines": 200,
            })
        }
    } else {
        json!({
            "owner": owner,
            "repo": repo,
            "run_id": run_id,
            "failed_only": true,
            "return_content": true,
            "tail_lines": 200,
        })
    };

    let logs_raw = call_github_tool_checked(session, "get_job_logs", log_args).await?;
    let logs_val = unwrap_json_value(logs_raw);
    let logs = parse_mcp_job_logs(&logs_val)?;

    Ok(ActionRunFailureSummary { step, logs })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::connectors::github::MCP_ENDPOINT;
    use crate::domains::connectors::mcp::{HttpFallbackTransport, HttpResponseData};
    use crate::domains::connectors::{get_connector, upsert_connector};
    use crate::domains::projects::set_project_github_connector;

    #[test]
    fn detects_pr_already_exists_error() {
        let err = "failed to create pull request: Validation Failed\nPullRequest (custom): A pull request already exists for livechat:SEL-2886-fix-store-not-found-logging.";
        assert!(is_pr_already_exists_error(err));
        assert!(!is_pr_already_exists_error("404 Not Found"));
    }

    #[test]
    fn extracts_pr_url_from_list_response() {
        let list_response = json!([
            {
                "number": 42,
                "url": "https://api.github.com/repos/livechat/bigcommerce/pulls/42",
                "html_url": "https://github.com/livechat/bigcommerce/pull/42"
            }
        ]);
        assert_eq!(
            extract_first_pr_url(&list_response),
            Some("https://github.com/livechat/bigcommerce/pull/42".to_string())
        );
    }

    #[test]
    fn extracts_pr_number_and_diff_text() {
        assert_eq!(
            extract_pr_number_from_url("https://github.com/livechat/bigcommerce/pull/42"),
            Some(42)
        );
        assert_eq!(
            extract_pr_number_from_url("https://github.com/livechat/bigcommerce/pull/123/files"),
            Some(123)
        );
        assert_eq!(
            extract_pr_number_from_url("https://github.com/livechat/bigcommerce"),
            None
        );

        let raw_diff =
            "diff --git a/foo.rs b/foo.rs\n--- a/foo.rs\n+++ b/foo.rs\n@@ -1 +1 @@\n-old\n+new\n";
        assert_eq!(
            extract_diff_text(&json!(raw_diff)),
            Some(raw_diff.to_string())
        );
        assert_eq!(extract_diff_text(&json!("   ")), None);
        assert_eq!(
            extract_diff_text(&json!({ "diff": raw_diff })),
            Some(raw_diff.to_string())
        );
    }

    #[test]
    fn parses_pr_url_owner_repo_and_number() {
        assert_eq!(
            parse_pr_url("https://github.com/livechat/bigcommerce/pull/42"),
            Some(("livechat".to_string(), "bigcommerce".to_string(), 42))
        );
        assert_eq!(
            parse_pr_url("https://github.com/octocat/hello-world/pull/123/files?w=1"),
            Some(("octocat".to_string(), "hello-world".to_string(), 123))
        );
        assert_eq!(parse_pr_url("https://github.com/octocat/hello-world"), None);
    }

    #[test]
    fn aggregates_checks_with_failed_over_running_over_passed() {
        assert_eq!(aggregate_checks_status(&[]), "none");

        let passed = PrCheckItem {
            name: "build".into(),
            status: "passed".into(),
            raw_status: "completed".into(),
            conclusion: Some("success".into()),
            details_url: None,
        };
        let running = PrCheckItem {
            name: "test".into(),
            status: "running".into(),
            raw_status: "in_progress".into(),
            conclusion: None,
            details_url: None,
        };
        let failed = PrCheckItem {
            name: "lint".into(),
            status: "failed".into(),
            raw_status: "completed".into(),
            conclusion: Some("failure".into()),
            details_url: None,
        };

        assert_eq!(
            aggregate_checks_status(std::slice::from_ref(&passed)),
            "passed"
        );
        assert_eq!(
            aggregate_checks_status(&[passed.clone(), running.clone()]),
            "running"
        );
        assert_eq!(
            aggregate_checks_status(&[passed, running, failed]),
            "failed"
        );
    }

    #[test]
    fn aggregates_reviews_using_latest_decisive_state_per_author() {
        let reviews = vec![
            PrReviewItem {
                id: Some(1),
                author: "alice".into(),
                state: "CHANGES_REQUESTED".into(),
                body: Some("Fix typo".into()),
                submitted_at: Some("2026-11-22T10:00:00Z".into()),
                html_url: None,
            },
            PrReviewItem {
                id: Some(2),
                author: "alice".into(),
                state: "APPROVED".into(),
                body: None,
                submitted_at: Some("2026-11-22T11:00:00Z".into()),
                html_url: None,
            },
            PrReviewItem {
                id: Some(3),
                author: "alice".into(),
                state: "COMMENTED".into(),
                body: Some("Nice!".into()),
                submitted_at: Some("2026-11-22T11:05:00Z".into()),
                html_url: None,
            },
            PrReviewItem {
                id: Some(4),
                author: "bob".into(),
                state: "APPROVED".into(),
                body: None,
                submitted_at: Some("2026-11-22T12:00:00Z".into()),
                html_url: None,
            },
        ];

        assert_eq!(aggregate_reviews(&reviews), ("approved".to_string(), 2, 0));

        let with_cr = vec![
            reviews[1].clone(),
            PrReviewItem {
                id: Some(5),
                author: "carol".into(),
                state: "CHANGES_REQUESTED".into(),
                body: Some("Needs tests".into()),
                submitted_at: Some("2026-11-22T13:00:00Z".into()),
                html_url: None,
            },
        ];
        assert_eq!(
            aggregate_reviews(&with_cr),
            ("changes_requested".to_string(), 1, 1)
        );

        assert_eq!(aggregate_reviews(&[]), ("none".to_string(), 0, 0));
    }

    #[test]
    fn canonical_check_and_review_aggregation_preserves_mcp_and_poller_policies() {
        assert_eq!(
            classify_check_run(None, Some("success"), CheckRunPolicy::MCP_DETAILS),
            CheckOutcome::Passed
        );
        assert_eq!(
            classify_check_run(None, Some("success"), CheckRunPolicy::POLLER_SUMMARY),
            CheckOutcome::Running
        );
        assert_eq!(
            classify_check_run(
                Some("completed"),
                Some("stale"),
                CheckRunPolicy::MCP_DETAILS
            ),
            CheckOutcome::Failed
        );
        assert_eq!(
            classify_check_run(
                Some("completed"),
                Some("stale"),
                CheckRunPolicy::POLLER_SUMMARY
            ),
            CheckOutcome::Neutral
        );
        assert_eq!(
            classify_commit_status("pending").as_pr_check_status(),
            "running"
        );
        assert_eq!(
            aggregate_check_outcomes([CheckOutcome::Neutral, CheckOutcome::Passed]).as_poller_str(),
            "success"
        );
        assert_eq!(
            aggregate_check_outcomes([CheckOutcome::Neutral, CheckOutcome::Running]).as_mcp_str(),
            "running"
        );

        let requested = vec!["alice".to_string()];
        let review_agg =
            aggregate_review_states([("alice", "APPROVED"), ("alice", "DISMISSED")], &requested);
        assert_eq!(review_agg.status, "review_required");
        assert_eq!(review_agg.approvals_count, 0);
        assert_eq!(review_agg.changes_requested_count, 0);
    }

    #[test]
    fn parses_github_mcp_review_threads_comments() {
        let payload = json!({
            "review_threads": [
                {
                    "id": "PRRT_1",
                    "is_resolved": false,
                    "is_outdated": false,
                    "is_collapsed": false,
                    "comments": [
                        {
                            "body": "Consider retrying on 429.",
                            "path": "shopify/client.go",
                            "line": 70,
                            "original_line": 70,
                            "author": "Copilot",
                            "created_at": "2026-12-01T23:21:23Z",
                            "html_url": "https://github.com/livechat/api/pull/7694#discussion_r1"
                        },
                        {
                            "body": "   ",
                            "path": "shopify/client.go",
                            "line": 70,
                            "author": "alice"
                        }
                    ],
                    "total_count": 2
                },
                {
                    "id": "PRRT_2",
                    "is_resolved": false,
                    "is_outdated": true,
                    "is_collapsed": false,
                    "comments": [
                        {
                            "body": "Please rename this helper.",
                            "path": "shopify/client.go",
                            "original_line": 408,
                            "author": "kaz231",
                            "created_at": "2026-12-01T23:22:44Z",
                            "html_url": "https://github.com/livechat/api/pull/7694#discussion_r2"
                        },
                        {
                            "body": "Anonymous note.",
                            "path": "shopify/client.go"
                        }
                    ],
                    "total_count": 2
                }
            ],
            "totalCount": 2,
            "pageInfo": {
                "hasNextPage": false,
                "hasPreviousPage": false
            }
        });

        let parsed = parse_mcp_review_comments(&payload).unwrap();
        assert_eq!(parsed.resolved_comments_count, Some(0));
        assert_eq!(parsed.review_threads_count, Some(2));
        let comments = parsed.comments;
        assert_eq!(comments.len(), 3);

        assert_eq!(comments[0].author, "Copilot");
        assert_eq!(comments[0].body, "Consider retrying on 429.");
        assert_eq!(comments[0].path.as_deref(), Some("shopify/client.go"));
        assert_eq!(comments[0].line, Some(70));
        assert_eq!(comments[0].kind, "review");
        assert_eq!(comments[0].is_resolved, Some(false));
        assert_eq!(
            comments[0].html_url.as_deref(),
            Some("https://github.com/livechat/api/pull/7694#discussion_r1")
        );

        assert_eq!(comments[1].author, "kaz231");
        assert_eq!(comments[1].line, Some(408));
        assert_eq!(comments[1].is_resolved, Some(false));

        assert_eq!(comments[2].author, "unknown");
        assert_eq!(comments[2].line, None);
        assert_eq!(comments[2].is_resolved, Some(false));

        let empty = parse_mcp_review_comments(&json!({ "review_threads": [] })).unwrap();
        assert!(empty.comments.is_empty());
        assert_eq!(empty.resolved_comments_count, Some(0));
        assert_eq!(empty.review_threads_count, Some(0));

        assert!(parse_mcp_review_comments(&json!({ "comments": [] })).is_err());
        assert!(parse_mcp_review_comments(&json!([])).is_err());
    }

    #[test]
    fn parses_resolved_review_threads_counts_and_missing_metadata() {
        let mixed = json!({
            "review_threads": [
                {
                    "id": "PRRT_1",
                    "is_resolved": true,
                    "comments": [
                        { "id": 101, "body": "Fix typo", "author": "alice", "path": "a.rs", "line": 10 },
                        { "id": 102, "body": "Done", "author": "bob", "path": "a.rs", "line": 10 }
                    ]
                },
                {
                    "id": "PRRT_2",
                    "isResolved": false,
                    "comments": [
                        { "id": 103, "body": "Add test", "author": "alice", "path": "b.rs", "line": 20 }
                    ]
                },
                {
                    "id": "PRRT_3",
                    "is_resolved": true,
                    "comments": [
                        { "id": 104, "body": "Nit resolved", "author": "carol", "path": "c.rs", "line": 5 }
                    ]
                }
            ]
        });

        let parsed = parse_mcp_review_comments(&mixed).unwrap();
        // 2 of 3 review threads resolved (even though 4 total comments exist across threads)
        assert_eq!(parsed.resolved_comments_count, Some(2));
        assert_eq!(parsed.review_threads_count, Some(3));
        assert_eq!(parsed.comments.len(), 4);
        assert_eq!(parsed.comments[0].is_resolved, Some(true));
        assert_eq!(parsed.comments[1].is_resolved, Some(true));
        assert_eq!(parsed.comments[2].is_resolved, Some(false));
        assert_eq!(parsed.comments[3].is_resolved, Some(true));

        let all_resolved = json!({
            "review_threads": [
                {
                    "id": "PRRT_1",
                    "is_resolved": true,
                    "comments": [{ "body": "Fixed", "author": "bob" }]
                },
                {
                    "id": "PRRT_2",
                    "is_resolved": true,
                    "comments": [{ "body": "LGTM", "author": "alice" }]
                }
            ]
        });
        let parsed_all = parse_mcp_review_comments(&all_resolved).unwrap();
        assert_eq!(parsed_all.resolved_comments_count, Some(2));
        assert_eq!(parsed_all.review_threads_count, Some(2));
        assert!(
            parsed_all
                .comments
                .iter()
                .all(|c| c.is_resolved == Some(true))
        );

        // Missing is_resolved metadata degrades gracefully to None counts
        let missing_meta = json!({
            "review_threads": [
                {
                    "id": "PRRT_1",
                    "comments": [{ "body": "Legacy thread", "author": "alice" }]
                }
            ]
        });
        let parsed_missing = parse_mcp_review_comments(&missing_meta).unwrap();
        assert_eq!(parsed_missing.resolved_comments_count, None);
        assert_eq!(parsed_missing.review_threads_count, None);
        assert_eq!(parsed_missing.comments.len(), 1);
        assert_eq!(parsed_missing.comments[0].is_resolved, None);

        // REST fallback parser leaves is_resolved as None
        let rest_payload = json!([
            {
                "id": 500,
                "user": { "login": "alice" },
                "body": "REST comment",
                "path": "src/main.rs",
                "line": 12
            }
        ]);
        let rest_comments = parse_comments_from_value(&rest_payload, "review");
        assert_eq!(rest_comments.len(), 1);
        assert_eq!(rest_comments[0].is_resolved, None);
    }

    #[test]
    fn fetch_and_update_pull_request_body_via_rest_and_error_paths() {
        use crate::db::init_schema;
        use crate::domains::projects::add_project;
        use std::sync::{Arc, Mutex as StdMutex};

        let base = crate::test_support::tempdir().unwrap();
        let repo_dir = base.path().join("gh-pr-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let http = reqwest::Client::new();

        // Missing connector assigned to project -> clear error
        let missing_conn_err = rt
            .block_on(fetch_pull_request_metadata(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
            ))
            .unwrap_err();
        assert!(missing_conn_err.contains("no GitHub account assigned"));

        // Assign connected GitHub account
        {
            let guard = conn_mutex.lock().unwrap();
            let conn_rec = ConnectorRecord {
                id: "github:99".to_string(),
                provider: "github".to_string(),
                endpoint: MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: Some("octocat".to_string()),
                account_email: None,
                account_id: Some("99".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("ghu_pr_token".to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&guard, &conn_rec).unwrap();
            set_project_github_connector(&guard, project.id, Some(&conn_rec.id)).unwrap();
        }

        let requests: Arc<StdMutex<Vec<(String, String, Value)>>> =
            Arc::new(StdMutex::new(Vec::new()));
        let next_status: Arc<StdMutex<reqwest::StatusCode>> =
            Arc::new(StdMutex::new(reqwest::StatusCode::OK));
        let requests_ref = requests.clone();
        let status_ref = next_status.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let requests_ref = requests_ref.clone();
            let status_ref = status_ref.clone();
            Box::pin(async move {
                let method = req.method().as_str().to_string();
                let url = req.url().to_string();
                let body_val: Value = req
                    .body()
                    .and_then(|b| b.as_bytes())
                    .and_then(|bytes| serde_json::from_slice(bytes).ok())
                    .unwrap_or(Value::Null);
                requests_ref.lock().unwrap().push((method, url, body_val));
                let status = *status_ref.lock().unwrap();
                if !status.is_success() {
                    return Ok(HttpResponseData {
                        status,
                        headers: Default::default(),
                        body: json!({ "message": "Boom" }).to_string().into_bytes(),
                    });
                }
                let payload = json!({
                    "html_url": "https://github.com/acme/web/pull/12",
                    "title": "feat: login",
                    "body": "## Old Summary",
                    "state": "open",
                    "base": { "ref": "main" },
                    "head": { "ref": "feat/login" }
                });
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: payload.to_string().into_bytes(),
                })
            })
        }));

        let endpoints = GithubEndpoints::default().with_http_fallback(Some(transport));

        let meta = rt
            .block_on(fetch_pull_request_metadata_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(meta.html_url, "https://github.com/acme/web/pull/12");
        assert_eq!(meta.body, "## Old Summary");
        assert_eq!(meta.base_ref, "main");
        assert_eq!(meta.head_ref, "feat/login");

        let updated_url = rt
            .block_on(update_pull_request_body_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
                "## Updated Summary\n- Added tests",
                &endpoints,
                None,
            ))
            .unwrap();
        assert_eq!(updated_url, "https://github.com/acme/web/pull/12");

        {
            let recorded = requests.lock().unwrap();
            assert_eq!(recorded.len(), 2);
            assert_eq!(recorded[0].0, "GET");
            assert!(recorded[0].1.ends_with("/repos/acme/web/pulls/12"));
            assert_eq!(recorded[1].0, "PATCH");
            assert!(recorded[1].1.ends_with("/repos/acme/web/pulls/12"));
            assert_eq!(
                recorded[1].2,
                json!({ "body": "## Updated Summary\n- Added tests" })
            );
        }

        // HTTP 500 error returns clear error
        *next_status.lock().unwrap() = reqwest::StatusCode::INTERNAL_SERVER_ERROR;
        let api_err = rt
            .block_on(update_pull_request_body_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
                "body",
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(api_err.contains("GitHub API update pull request failed"));
        assert!(api_err.contains("500"));

        // HTTP 401 marks connector credentials expired
        *next_status.lock().unwrap() = reqwest::StatusCode::UNAUTHORIZED;
        let unauth_err = rt
            .block_on(fetch_pull_request_metadata_with_endpoints_and_sink(
                &http,
                &conn_mutex,
                project.id,
                "acme",
                "web",
                12,
                &endpoints,
                None,
            ))
            .unwrap_err();
        assert!(unauth_err.contains("401"));
        {
            let guard = conn_mutex.lock().unwrap();
            let rec = get_connector(&guard, "github:99").unwrap().unwrap();
            assert_eq!(rec.status, "error");
        }
    }

    #[test]
    fn fetch_action_run_failure_summary_queries_github_mcp_jobs_and_logs() {
        use crate::db::init_schema;
        use crate::domains::projects::add_project;
        use rusqlite::Connection;
        use std::sync::{Arc, Mutex as StdMutex};

        let tmp = crate::test_support::tempdir().unwrap();
        let conn = Connection::open_in_memory().unwrap();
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

        let tool_calls: Arc<StdMutex<Vec<(String, Value)>>> = Arc::new(StdMutex::new(Vec::new()));
        let tool_calls_ref = tool_calls.clone();

        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let tool_calls_ref = tool_calls_ref.clone();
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
                        let text = match tool.as_str() {
                            "actions_list" => json!({
                                "jobs": [{
                                    "id": 701,
                                    "name": "test",
                                    "conclusion": "failure",
                                    "steps": [
                                        { "name": "Checkout", "conclusion": "success" },
                                        { "name": "Run vitest", "conclusion": "failure" }
                                    ]
                                }]
                            })
                            .to_string(),
                            "get_job_logs" => {
                                "FAIL src/app.test.js\nAssertionError: expected true".to_string()
                            }
                            other => panic!("unexpected MCP tool: {other}"),
                        };
                        Ok(HttpResponseData {
                            status: reqwest::StatusCode::OK,
                            headers: Default::default(),
                            body: json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [{ "type": "text", "text": text }]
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
        let summary = rt
            .block_on(fetch_action_run_failure_summary_with_endpoints(
                &http,
                &conn_mutex,
                proj.id,
                ActionRunSummaryRequest {
                    owner: "acme",
                    repo: "web",
                    run_id: 555,
                    run_status: "failed",
                },
                &endpoints,
            ))
            .unwrap();
        assert_eq!(summary.step, "Run vitest");
        assert_eq!(
            summary.logs,
            "FAIL src/app.test.js\nAssertionError: expected true"
        );

        let recorded = tool_calls.lock().unwrap();
        assert_eq!(recorded.len(), 2);
        assert_eq!(recorded[0].0, "actions_list");
        assert_eq!(recorded[0].1["method"], "list_workflow_jobs");
        assert_eq!(recorded[0].1["resource_id"], "555");
        assert_eq!(recorded[1].0, "get_job_logs");
        assert_eq!(recorded[1].1["run_id"], 555);
        assert_eq!(recorded[1].1["failed_only"], true);
    }

    #[test]
    fn github_pr_rest_helpers_emit_redacted_bounded_debug_logs() {
        use crate::db::init_schema;
        use crate::domains::connectors::upsert_connector;
        use crate::domains::projects::{add_project, set_project_github_connector};
        use std::sync::{Arc, Mutex as StdMutex};

        let _tmp = crate::test_support::tempdir().unwrap();
        let repo_dir = _tmp.path().join("gh-pr-log-repo");
        std::fs::create_dir_all(&repo_dir).unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let project = add_project(&conn, repo_dir.to_str().unwrap()).unwrap();
        let conn_mutex = StdMutex::new(conn);

        let secret_token = "ghu_pr_rest_secret_888";
        {
            let guard = conn_mutex.lock().unwrap();
            let conn_rec = ConnectorRecord {
                id: "github:100".to_string(),
                provider: "github".to_string(),
                endpoint: crate::domains::connectors::github::MCP_ENDPOINT.to_string(),
                status: "connected".to_string(),
                account_name: Some("octocat".to_string()),
                account_email: None,
                account_id: Some("100".to_string()),
                scope: Some("repo".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some(secret_token.to_string()),
                refresh_token: None,
                token_expires_at: Some(9_999_999_999),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            };
            upsert_connector(&guard, &conn_rec).unwrap();
            set_project_github_connector(&guard, project.id, Some(&conn_rec.id)).unwrap();
        }

        let large_diff = format!(
            "diff --git a/f.rs b/f.rs\n+Bearer {secret_token}\n{}",
            "+x".repeat(2_600)
        );
        let transport = HttpFallbackTransport(Arc::new(move |req: reqwest::Request| {
            let large_diff = large_diff.clone();
            Box::pin(async move {
                let accept = req
                    .headers()
                    .get(reqwest::header::ACCEPT)
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("");
                if accept.contains("diff") {
                    return Ok(HttpResponseData {
                        status: reqwest::StatusCode::OK,
                        headers: Default::default(),
                        body: large_diff.into_bytes(),
                    });
                }
                let payload = json!({
                    "html_url": "https://github.com/acme/web/pull/12",
                    "title": "feat: bounded logs",
                    "body": format!("token={secret_token}"),
                    "state": "open",
                    "base": { "ref": "main" },
                    "head": { "ref": "feat/logs" }
                });
                Ok(HttpResponseData {
                    status: reqwest::StatusCode::OK,
                    headers: Default::default(),
                    body: payload.to_string().into_bytes(),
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
                let meta = fetch_pull_request_metadata_with_endpoints_and_sink(
                    &http,
                    &conn_mutex,
                    project.id,
                    "acme",
                    "web",
                    12,
                    &endpoints,
                    None,
                )
                .await
                .unwrap();
                assert_eq!(meta.title, "feat: bounded logs");

                let diff =
                    fetch_pr_diff_via_rest(&http, secret_token, "acme", "web", 12, &endpoints)
                        .await
                        .unwrap();
                assert!(diff.len() > 5_000);
            }),
        ));

        let pr_rest_logs: Vec<_> = logs
            .iter()
            .filter(|e| e.target == "pull_requests.github")
            .collect();
        assert_eq!(pr_rest_logs.len(), 2);

        // 1. Metadata GET (not truncated)
        assert_eq!(pr_rest_logs[0].level, crate::logging::LogLevel::Debug);
        assert_eq!(pr_rest_logs[0].context["method"], "GET");
        assert_eq!(pr_rest_logs[0].context["status"], 200);
        assert!(pr_rest_logs[0].context["duration_ms"].is_u64());
        assert_eq!(pr_rest_logs[0].context["response"]["truncated"], false);
        assert_eq!(
            pr_rest_logs[0].context["request"]["headers"]["authorization"],
            crate::logging::REDACTED_VALUE
        );

        // 2. Diff GET (truncated at 4,096 chars with full body_bytes)
        assert_eq!(pr_rest_logs[1].context["method"], "GET");
        assert_eq!(pr_rest_logs[1].context["status"], 200);
        assert_eq!(pr_rest_logs[1].context["response"]["truncated"], true);
        assert!(
            pr_rest_logs[1].context["response"]["body_bytes"]
                .as_u64()
                .unwrap()
                > 5_000
        );
        assert_eq!(
            pr_rest_logs[1].context["response"]["body_preview"]
                .as_str()
                .unwrap()
                .chars()
                .count(),
            crate::logging::MAX_LOG_PAYLOAD_CHARS
        );

        let serialized = serde_json::to_string(&logs).unwrap();
        assert!(!serialized.contains(secret_token));
    }
}
