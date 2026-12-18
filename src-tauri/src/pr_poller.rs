use crate::db::{self, PrStatusRecord, TrackedPrTarget};
use crate::github_mcp;
use crate::workflow_runner::{
    find_task_pr_step_action_failure_sub_workflow, find_task_pr_step_conflict_sub_workflow,
    find_task_pr_step_merged_sub_workflow, find_task_pr_step_sub_workflow, review_step_key,
};
use crate::workflow_spec::{
    ACTION_FAILURE_STATUS_CANCELLED, ACTION_FAILURE_STATUS_FAILED, PrActionFailureStepConfig,
    PrConflictStepConfig, PrMergedStepConfig, PrReviewComment, PrReviewStepConfig,
    REVIEW_TYPE_COMMENTS, REVIEW_TYPE_REQUEST_CHANGES, STEP_TYPE_PR_ACTION_FAILURE,
    STEP_TYPE_PR_CONFLICT, STEP_TYPE_PR_MERGED,
};
use reqwest::StatusCode;
use reqwest::header::{
    ACCEPT, AUTHORIZATION, ETAG, HeaderMap, IF_MODIFIED_SINCE, IF_NONE_MATCH, LAST_MODIFIED,
    RETRY_AFTER, USER_AGENT,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Notify;

const BASE_POLL_INTERVAL: Duration = Duration::from_secs(30);
const PER_PR_STAGGER: Duration = Duration::from_millis(150);
const MAX_RATE_LIMIT_BACKOFF: Duration = Duration::from_secs(15 * 60);
const RUNNER_ACQUISITION_FAILURE_MESSAGE: &str =
    "The job was not acquired by Runner of type hosted even after multiple attempts";
const NETWORK_PROBE_URL: &str = "https://1.1.1.1:443";
const NETWORK_PROBE_CONNECT_TIMEOUT_SECS: &str = "2";
const NETWORK_PROBE_MAX_TIME_SECS: &str = "3";
const NETWORK_PROBE_TASK_TIMEOUT: Duration = Duration::from_secs(4);
const OFFLINE_PROBE_BASE_DELAY: Duration = Duration::from_secs(2);
const OFFLINE_PROBE_MAX_DELAY: Duration = Duration::from_secs(30);
const OFFLINE_PROBE_JITTER_RATIO: f64 = 0.20;
pub const PR_POLL_STATUS_IDLE: &str = "idle";
pub const PR_POLL_STATUS_POLLING: &str = "polling";
pub const PR_POLL_STATUS_RATE_LIMITED: &str = "rate_limited";
pub const PR_POLL_STATUS_OFFLINE: &str = "offline";
pub const GITHUB_API_BASE_URL: &str = "https://api.github.com";
pub const PR_UPDATED_EVENT: &str = "pr-updated";
pub const PR_POLL_STATUS_EVENT: &str = "pr-poll-status";

#[cfg(test)]
pub(crate) struct LocalHttpResponse {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

#[cfg(test)]
pub(crate) type LocalHttpSender =
    Arc<dyn Fn(reqwest::Request) -> Result<LocalHttpResponse, String> + Send + Sync>;

#[derive(Clone)]
pub struct GithubApiConfig {
    pub api_base_url: String,
    #[doc(hidden)]
    pub http_fallback: Option<crate::mcp::client::HttpFallbackTransport>,
    #[cfg(test)]
    pub(crate) local_sender: Option<LocalHttpSender>,
}

impl std::fmt::Debug for GithubApiConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("GithubApiConfig")
            .field("api_base_url", &self.api_base_url)
            .finish()
    }
}

impl Default for GithubApiConfig {
    fn default() -> Self {
        Self {
            api_base_url: GITHUB_API_BASE_URL.to_string(),
            http_fallback: None,
            #[cfg(test)]
            local_sender: None,
        }
    }
}

impl GithubApiConfig {
    #[cfg(test)]
    pub(crate) fn with_local_sender(
        api_base_url: impl Into<String>,
        local_sender: LocalHttpSender,
    ) -> Self {
        Self {
            api_base_url: api_base_url.into(),
            http_fallback: None,
            local_sender: Some(local_sender),
        }
    }

    pub fn with_http_fallback(
        mut self,
        fallback: Option<crate::mcp::client::HttpFallbackTransport>,
    ) -> Self {
        self.http_fallback = fallback;
        self
    }

    pub fn base_url(&self) -> &str {
        self.api_base_url.trim_end_matches('/')
    }
}

pub fn github_endpoints_from_config(config: &GithubApiConfig) -> github_mcp::GithubEndpoints {
    github_mcp::GithubEndpoints {
        api_base_url: config.base_url().to_string(),
        http_fallback: config.http_fallback.clone(),
        ..Default::default()
    }
}

pub trait PrNotificationSink: Send + Sync {
    fn emit_poll_status(&self, payload: &PrPollStatusPayload);
    fn emit_pr_updated(&self, payload: &PrUpdatedPayload);
    fn notify_pr_ready(&self, task_id: i64, title: &str, subtitle: &str, body: &str, pr_url: &str);
    fn notify_pr_merged(&self, task_id: i64, title: &str, subtitle: &str, body: &str, pr_url: &str);
    fn trigger_pr_review_sub_workflow(
        &self,
        _task_id: i64,
        _review: PrReviewStepConfig,
    ) -> Result<bool, String> {
        Ok(false)
    }
    fn trigger_pr_conflict_sub_workflow(
        &self,
        _task_id: i64,
        _conflict: PrConflictStepConfig,
    ) -> Result<bool, String> {
        Ok(false)
    }
    fn trigger_pr_merged_sub_workflow(
        &self,
        _task_id: i64,
        _merged: PrMergedStepConfig,
    ) -> Result<bool, String> {
        Ok(false)
    }
    fn trigger_pr_action_failure_sub_workflow(
        &self,
        _task_id: i64,
        _action_failure: PrActionFailureStepConfig,
    ) -> Result<bool, String> {
        Ok(false)
    }
    fn emit_github_credentials_expired(
        &self,
        _payload: &github_mcp::GithubCredentialsExpiredPayload,
    ) {
    }
}

pub type PollerBoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub trait PrPollerRepo: Send + Sync {
    fn list_tracked_open_prs(&self) -> Result<Vec<TrackedPrTarget>, String>;
    fn upsert_pr_status_cache(&self, record: &PrStatusRecord) -> Result<PrStatusRecord, String>;
    fn get_task(&self, task_id: i64) -> Result<Option<db::Task>, String>;
    fn list_task_steps(&self, _task_id: i64) -> Result<Vec<db::TaskStep>, String> {
        Ok(Vec::new())
    }
    fn get_notification_context(
        &self,
        task_id: i64,
        for_merged: bool,
    ) -> Option<(bool, Option<String>)>;
    fn get_project_github_token<'a>(
        &'a self,
        http: &'a reqwest::Client,
        project_id: i64,
        config: &'a GithubApiConfig,
    ) -> PollerBoxFuture<'a, Result<Option<String>, String>>;
    fn mark_project_github_credentials_expired(
        &self,
        _project_id: i64,
        _err: &str,
    ) -> Option<github_mcp::GithubCredentialsExpiredPayload> {
        None
    }
    fn fetch_full_pr_details<'a>(
        &'a self,
        _http: &'a reqwest::Client,
        _project_id: i64,
        _pr_url: &'a str,
        _config: &'a GithubApiConfig,
    ) -> PollerBoxFuture<'a, Option<github_mcp::PullRequestDetails>> {
        Box::pin(async { None })
    }
    fn fetch_action_run_failure_summary<'a>(
        &'a self,
        _http: &'a reqwest::Client,
        _project_id: i64,
        _request: github_mcp::ActionRunSummaryRequest<'a>,
        _config: &'a GithubApiConfig,
    ) -> PollerBoxFuture<'a, Result<github_mcp::ActionRunFailureSummary, String>> {
        Box::pin(async {
            Ok(github_mcp::ActionRunFailureSummary {
                step: String::new(),
                logs: String::new(),
            })
        })
    }
}

pub fn get_notification_context_with_conn(
    conn: &rusqlite::Connection,
    task_id: i64,
    for_merged: bool,
) -> Option<(bool, Option<String>)> {
    let enabled = if for_merged {
        db::is_pr_merged_notifications_enabled(conn).unwrap_or(true)
    } else {
        db::is_pr_ready_notifications_enabled(conn).unwrap_or(true)
    };
    let summary = db::get_task(conn, task_id)
        .ok()
        .flatten()
        .map(|t| format!("{} — {}", t.issue_key, t.issue_summary));
    Some((enabled, summary))
}

pub struct SqlitePrPollerRepo(pub Arc<Mutex<rusqlite::Connection>>);

impl PrPollerRepo for SqlitePrPollerRepo {
    fn list_tracked_open_prs(&self) -> Result<Vec<TrackedPrTarget>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        db::list_tracked_open_prs(&conn).map_err(|e| e.to_string())
    }

    fn upsert_pr_status_cache(&self, record: &PrStatusRecord) -> Result<PrStatusRecord, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        db::upsert_pr_status_cache(&conn, record)
    }

    fn get_task(&self, task_id: i64) -> Result<Option<db::Task>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        db::get_task(&conn, task_id).map_err(|e| e.to_string())
    }

    fn list_task_steps(&self, task_id: i64) -> Result<Vec<db::TaskStep>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        db::list_task_steps(&conn, task_id).map_err(|e| e.to_string())
    }

    fn get_notification_context(
        &self,
        task_id: i64,
        for_merged: bool,
    ) -> Option<(bool, Option<String>)> {
        let conn = self.0.lock().ok()?;
        get_notification_context_with_conn(&conn, task_id, for_merged)
    }

    fn get_project_github_token<'a>(
        &'a self,
        http: &'a reqwest::Client,
        project_id: i64,
        config: &'a GithubApiConfig,
    ) -> PollerBoxFuture<'a, Result<Option<String>, String>> {
        let endpoints = github_endpoints_from_config(config);
        Box::pin(async move {
            github_mcp::get_project_github_token_with_endpoints(
                http, &self.0, project_id, &endpoints,
            )
            .await
        })
    }

    fn mark_project_github_credentials_expired(
        &self,
        project_id: i64,
        err: &str,
    ) -> Option<github_mcp::GithubCredentialsExpiredPayload> {
        github_mcp::mark_project_github_credentials_expired(&self.0, project_id, err)
    }
}

struct PollerHttpResponse {
    status: StatusCode,
    headers: HeaderMap,
    body: Vec<u8>,
}

async fn send_github_request(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    req_builder: reqwest::RequestBuilder,
) -> Result<PollerHttpResponse, String> {
    #[cfg(test)]
    if let Some(ref sender) = config.local_sender {
        let req = req_builder.build().map_err(|e| e.to_string())?;
        let resp = sender(req)?;
        return Ok(PollerHttpResponse {
            status: resp.status,
            headers: resp.headers,
            body: resp.body,
        });
    }

    let resp =
        crate::mcp::client::send_reqwest(http, req_builder, config.http_fallback.as_ref()).await?;
    Ok(PollerHttpResponse {
        status: resp.status,
        headers: resp.headers,
        body: resp.body,
    })
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrPollStatusPayload {
    pub status: String,
    pub completed: usize,
    pub total: usize,
    pub last_polled_at_ms: Option<u64>,
    pub rate_limited_until_ms: Option<u64>,
}

impl Default for PrPollStatusPayload {
    fn default() -> Self {
        Self {
            status: PR_POLL_STATUS_IDLE.to_string(),
            completed: 0,
            total: 0,
            last_polled_at_ms: None,
            rate_limited_until_ms: None,
        }
    }
}

#[derive(Debug, Clone)]
pub struct CachedPrDetails {
    pub task_id: i64,
    pub project_id: i64,
    pub pr_url: String,
    pub details: github_mcp::PullRequestDetails,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunnerAcquisitionBackoffState {
    /// Number of retry/backoff cycles scheduled for this run.
    pub retry_count: u32,
    /// The `run_attempt` for which `rerun_failed_workflow_jobs` last succeeded.
    pub last_rerun_attempt: Option<u64>,
    /// Highest `run_attempt` confirmed to be a runner acquisition failure.
    pub confirmed_failure_attempt: u64,
    /// Earliest timestamp when the next `rerun_failed_workflow_jobs` call is allowed.
    pub next_retry_at: SystemTime,
}

#[derive(Clone)]
pub struct PrPollerState {
    notify: Arc<Notify>,
    status: Arc<Mutex<PrPollStatusPayload>>,
    details_cache: Arc<Mutex<HashMap<i64, CachedPrDetails>>>,
    latest_head_sha_by_task: Arc<Mutex<HashMap<i64, String>>>,
    triggered_conflict_sha_by_task: Arc<Mutex<HashMap<i64, String>>>,
    triggered_merged_pr_by_task: Arc<Mutex<HashMap<i64, String>>>,
    retried_action_runs_by_task: Arc<Mutex<HashMap<i64, HashMap<i64, u64>>>>,
    triggered_action_runs_by_task: Arc<Mutex<HashMap<i64, HashSet<i64>>>>,
    runner_acquisition_backoff_by_task:
        Arc<Mutex<HashMap<i64, HashMap<i64, RunnerAcquisitionBackoffState>>>>,
}

impl Default for PrPollerState {
    fn default() -> Self {
        Self::new()
    }
}

impl PrPollerState {
    pub fn new() -> Self {
        Self {
            notify: Arc::new(Notify::new()),
            status: Arc::new(Mutex::new(PrPollStatusPayload::default())),
            details_cache: Arc::new(Mutex::new(HashMap::new())),
            latest_head_sha_by_task: Arc::new(Mutex::new(HashMap::new())),
            triggered_conflict_sha_by_task: Arc::new(Mutex::new(HashMap::new())),
            triggered_merged_pr_by_task: Arc::new(Mutex::new(HashMap::new())),
            retried_action_runs_by_task: Arc::new(Mutex::new(HashMap::new())),
            triggered_action_runs_by_task: Arc::new(Mutex::new(HashMap::new())),
            runner_acquisition_backoff_by_task: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn retried_action_run_attempt(&self, task_id: i64, run_id: i64) -> Option<u64> {
        self.retried_action_runs_by_task
            .lock()
            .ok()
            .and_then(|guard| {
                guard
                    .get(&task_id)
                    .and_then(|runs| runs.get(&run_id).copied())
            })
    }

    pub fn record_retried_action_run(&self, task_id: i64, run_id: i64, run_attempt: u64) {
        if let Ok(mut guard) = self.retried_action_runs_by_task.lock() {
            guard
                .entry(task_id)
                .or_default()
                .insert(run_id, run_attempt);
        }
    }

    pub fn has_triggered_action_run(&self, task_id: i64, run_id: i64) -> bool {
        self.triggered_action_runs_by_task
            .lock()
            .ok()
            .is_some_and(|guard| {
                guard
                    .get(&task_id)
                    .is_some_and(|runs| runs.contains(&run_id))
            })
    }

    pub fn record_triggered_action_run(&self, task_id: i64, run_id: i64) {
        if let Ok(mut guard) = self.triggered_action_runs_by_task.lock() {
            guard.entry(task_id).or_default().insert(run_id);
        }
    }

    /// Returns the active runner acquisition backoff state for `(task_id, run_id)`, if any.
    pub fn runner_acquisition_backoff(
        &self,
        task_id: i64,
        run_id: i64,
    ) -> Option<RunnerAcquisitionBackoffState> {
        self.runner_acquisition_backoff_by_task
            .lock()
            .ok()
            .and_then(|guard| {
                guard
                    .get(&task_id)
                    .and_then(|runs| runs.get(&run_id).cloned())
            })
    }

    /// Stores or updates runner acquisition backoff state for `(task_id, run_id)`.
    pub fn record_runner_acquisition_backoff(
        &self,
        task_id: i64,
        run_id: i64,
        state: RunnerAcquisitionBackoffState,
    ) {
        if let Ok(mut guard) = self.runner_acquisition_backoff_by_task.lock() {
            guard.entry(task_id).or_default().insert(run_id, state);
        }
    }

    /// Clears runner acquisition backoff state for a single workflow run.
    pub fn clear_runner_acquisition_backoff(&self, task_id: i64, run_id: i64) {
        if let Ok(mut guard) = self.runner_acquisition_backoff_by_task.lock()
            && let Some(runs) = guard.get_mut(&task_id)
        {
            runs.remove(&run_id);
            if runs.is_empty() {
                guard.remove(&task_id);
            }
        }
    }

    /// Clears all runner acquisition backoff entries associated with `task_id`.
    pub fn clear_runner_acquisition_backoff_for_task(&self, task_id: i64) {
        if let Ok(mut guard) = self.runner_acquisition_backoff_by_task.lock() {
            guard.remove(&task_id);
        }
    }

    /// Drops runner acquisition backoff state for tasks no longer tracked by the PR poller.
    pub fn retain_runner_acquisition_backoff_tasks(&self, active_task_ids: &HashSet<i64>) {
        if let Ok(mut guard) = self.runner_acquisition_backoff_by_task.lock() {
            guard.retain(|task_id, _| active_task_ids.contains(task_id));
        }
    }

    pub fn has_triggered_merged_pr(&self, task_id: i64, pr_url: &str) -> bool {
        let trimmed = pr_url.trim();
        self.triggered_merged_pr_by_task
            .lock()
            .ok()
            .and_then(|guard| guard.get(&task_id).cloned())
            .is_some_and(|recorded| recorded.eq_ignore_ascii_case(trimmed))
    }

    pub fn record_triggered_merged_pr(&self, task_id: i64, pr_url: &str) {
        let trimmed = pr_url.trim();
        if let Ok(mut guard) = self.triggered_merged_pr_by_task.lock() {
            guard.insert(task_id, trimmed.to_string());
        }
    }

    pub fn record_latest_head_sha(&self, task_id: i64, head_sha: &str) {
        let trimmed = head_sha.trim();
        if trimmed.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.latest_head_sha_by_task.lock() {
            guard.insert(task_id, trimmed.to_string());
        }
    }

    pub fn latest_head_sha(&self, task_id: i64) -> Option<String> {
        self.latest_head_sha_by_task
            .lock()
            .ok()
            .and_then(|guard| guard.get(&task_id).cloned())
    }

    pub fn triggered_conflict_head_sha(&self, task_id: i64) -> Option<String> {
        self.triggered_conflict_sha_by_task
            .lock()
            .ok()
            .and_then(|guard| guard.get(&task_id).cloned())
    }

    pub fn record_triggered_conflict_head_sha(&self, task_id: i64, head_sha: &str) {
        let trimmed = head_sha.trim();
        if trimmed.is_empty() {
            return;
        }
        if let Ok(mut guard) = self.triggered_conflict_sha_by_task.lock() {
            guard.insert(task_id, trimmed.to_string());
        }
    }

    pub fn trigger_refresh(&self) {
        self.notify.notify_one();
    }

    pub fn notified(&self) -> tokio::sync::futures::Notified<'_> {
        self.notify.notified()
    }

    pub fn current_status(&self) -> PrPollStatusPayload {
        self.status
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    pub fn get_pr_details(
        &self,
        task_id: i64,
        pr_url: &str,
    ) -> Option<github_mcp::PullRequestDetails> {
        let guard = self.details_cache.lock().ok()?;
        let entry = guard.get(&task_id)?;
        if entry.pr_url == pr_url && entry.details.state != "merged" {
            Some(entry.details.clone())
        } else {
            None
        }
    }

    pub fn get_pr_details_by_url(
        &self,
        project_id: i64,
        pr_url: &str,
    ) -> Option<github_mcp::PullRequestDetails> {
        let guard = self.details_cache.lock().ok()?;
        guard
            .values()
            .find(|entry| {
                entry.project_id == project_id
                    && entry.pr_url == pr_url
                    && entry.details.state != "merged"
            })
            .map(|entry| entry.details.clone())
    }

    pub fn has_pr_details(&self, task_id: i64, pr_url: &str) -> bool {
        self.get_pr_details(task_id, pr_url).is_some()
    }

    pub fn set_pr_details(
        &self,
        task_id: i64,
        project_id: i64,
        pr_url: &str,
        details: github_mcp::PullRequestDetails,
    ) {
        if details.state == "merged" {
            self.purge_pr_details(task_id);
            return;
        }
        if let Ok(mut guard) = self.details_cache.lock() {
            guard.insert(
                task_id,
                CachedPrDetails {
                    task_id,
                    project_id,
                    pr_url: pr_url.to_string(),
                    details,
                },
            );
        }
    }

    pub fn purge_pr_details(&self, task_id: i64) {
        if let Ok(mut guard) = self.details_cache.lock() {
            guard.remove(&task_id);
        }
        self.clear_runner_acquisition_backoff_for_task(task_id);
    }

    pub fn purge_pr_details_by_url(&self, project_id: i64, pr_url: &str) {
        let mut removed_task_ids = Vec::new();
        if let Ok(mut guard) = self.details_cache.lock() {
            guard.retain(|task_id, entry| {
                let remove = entry.project_id == project_id && entry.pr_url == pr_url;
                if remove {
                    removed_task_ids.push(*task_id);
                }
                !remove
            });
        }
        for task_id in removed_task_ids {
            self.clear_runner_acquisition_backoff_for_task(task_id);
        }
    }

    pub fn list_cached_pr_details(&self) -> Vec<CachedPrDetails> {
        self.details_cache
            .lock()
            .map(|guard| guard.values().cloned().collect())
            .unwrap_or_default()
    }

    fn update_and_emit(&self, sink: &dyn PrNotificationSink, payload: PrPollStatusPayload) {
        if let Ok(mut guard) = self.status.lock() {
            *guard = payload.clone();
        }
        sink.emit_poll_status(&payload);
    }
}

pub fn hydrate_tracked_pr_statuses(
    records: &[PrStatusRecord],
    poller: &PrPollerState,
) -> Vec<PrUpdatedPayload> {
    let mut seen_tasks = std::collections::HashSet::with_capacity(records.len());
    let mut out = Vec::with_capacity(records.len());
    for rec in records {
        seen_tasks.insert(rec.task_id);
        let mut payload = PrUpdatedPayload::from(rec);
        let is_merged = rec.merged || rec.pr_state.eq_ignore_ascii_case("merged");
        if !is_merged && let Some(details) = poller.get_pr_details(rec.task_id, &rec.pr_url) {
            payload = payload.with_details(details);
        }
        out.push(payload);
    }
    for entry in poller.list_cached_pr_details() {
        if seen_tasks.contains(&entry.task_id) || entry.details.state == "merged" {
            continue;
        }
        let d = entry.details;
        out.push(PrUpdatedPayload {
            task_id: entry.task_id,
            pr_url: entry.pr_url,
            pr_number: Some(d.number),
            pr_state: d.state.clone(),
            merged: false,
            draft: d.state == "draft",
            mergeable: None,
            head_sha: None,
            review_status: Some(d.review_status.clone()),
            approvals_count: Some(d.approvals_count),
            changes_requested_count: Some(d.changes_requested_count),
            ci_status: None,
            checks_status: Some(d.checks_status.clone()),
            comments_count: Some(d.comments_count),
            resolved_comments_count: d.resolved_comments_count,
            review_threads_count: d.review_threads_count,
            requested_reviewers: Vec::new(),
            github_updated_at: None,
            last_error: None,
            details: Some(d),
        });
    }
    out
}

pub(crate) fn poller_ci_to_mcp_checks_status(ci_status: Option<&str>) -> String {
    match ci_status.map(str::trim).unwrap_or("") {
        "failure" | "failed" => github_mcp::AggregateChecksOutcome::Failed.as_mcp_str(),
        "pending" | "running" => github_mcp::AggregateChecksOutcome::Running.as_mcp_str(),
        "success" | "passed" => github_mcp::AggregateChecksOutcome::Passed.as_mcp_str(),
        _ => github_mcp::AggregateChecksOutcome::None.as_mcp_str(),
    }
    .to_string()
}

fn system_time_to_ms(t: SystemTime) -> Option<u64> {
    t.duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
}

#[derive(Debug, Clone, Serialize)]
pub struct PrUpdatedPayload {
    pub task_id: i64,
    pub pr_url: String,
    pub pr_number: Option<u64>,
    pub pr_state: String,
    pub merged: bool,
    pub draft: bool,
    pub mergeable: Option<bool>,
    pub head_sha: Option<String>,
    pub review_status: Option<String>,
    pub approvals_count: Option<usize>,
    pub changes_requested_count: Option<usize>,
    pub ci_status: Option<String>,
    pub checks_status: Option<String>,
    pub comments_count: Option<usize>,
    pub resolved_comments_count: Option<usize>,
    pub review_threads_count: Option<usize>,
    pub requested_reviewers: Vec<String>,
    pub github_updated_at: Option<String>,
    pub last_error: Option<String>,
    pub details: Option<github_mcp::PullRequestDetails>,
}

impl PrUpdatedPayload {
    pub fn with_details(mut self, details: github_mcp::PullRequestDetails) -> Self {
        self.pr_number = Some(details.number);
        self.review_status = Some(details.review_status.clone());
        self.approvals_count = Some(details.approvals_count);
        self.changes_requested_count = Some(details.changes_requested_count);
        self.checks_status = Some(details.checks_status.clone());
        self.comments_count = Some(details.comments_count);
        self.resolved_comments_count = details.resolved_comments_count;
        self.review_threads_count = details.review_threads_count;
        self.details = Some(details);
        self
    }
}

impl From<&PrStatusRecord> for PrUpdatedPayload {
    fn from(r: &PrStatusRecord) -> Self {
        Self {
            task_id: r.task_id,
            pr_url: r.pr_url.clone(),
            pr_number: github_mcp::parse_pr_url(&r.pr_url).map(|(_, _, n)| n),
            pr_state: r.pr_state.clone(),
            merged: r.merged,
            draft: r.draft,
            mergeable: r.mergeable,
            head_sha: r.head_sha.clone(),
            review_status: r.review_status.clone(),
            approvals_count: None,
            changes_requested_count: None,
            ci_status: r.ci_status.clone(),
            checks_status: r
                .ci_status
                .as_deref()
                .map(|s| poller_ci_to_mcp_checks_status(Some(s))),
            comments_count: None,
            resolved_comments_count: None,
            review_threads_count: None,
            requested_reviewers: r.requested_reviewers.clone(),
            github_updated_at: r.github_updated_at.clone(),
            last_error: r.last_error.clone(),
            details: None,
        }
    }
}

/// Returns `true` when an error message indicates a transport/network failure
/// rather than an HTTP response, authentication, or payload error.
pub fn is_network_error(err: &str) -> bool {
    let lower = err.to_ascii_lowercase();
    if lower.contains("returned http ")
        || lower.contains("invalid github pr url")
        || lower.contains("invalid pr json")
        || lower.contains("was not found")
        || lower.contains("has no access token")
        || lower.contains("please reconnect")
    {
        return false;
    }

    const NETWORK_ERROR_PATTERNS: &[&str] = &[
        "error sending request",
        "error trying to connect",
        "operation timed out",
        "timed out",
        "connection refused",
        "connection reset",
        "connection aborted",
        "connection closed",
        "broken pipe",
        "not connected",
        "network is unreachable",
        "network unreachable",
        "host is unreachable",
        "no route to host",
        "failed to lookup address",
        "dns error",
        "name or service not known",
        "nodename nor servname provided",
        "temporary failure in name resolution",
        "could not resolve host",
        "failed to connect",
        "tcp connect error",
        "tls handshake",
        "unexpected eof",
        "network error",
        "offline",
    ];
    NETWORK_ERROR_PATTERNS
        .iter()
        .any(|pattern| lower.contains(pattern))
}

fn build_network_probe_command() -> Command {
    let mut cmd = Command::new("curl");
    cmd.args([
        "-s",
        "-o",
        "/dev/null",
        "--connect-timeout",
        NETWORK_PROBE_CONNECT_TIMEOUT_SECS,
        "--max-time",
        NETWORK_PROBE_MAX_TIME_SECS,
        NETWORK_PROBE_URL,
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::null())
    .stderr(Stdio::null());
    cmd
}

/// Probes `1.1.1.1:443` with `curl` (2s connect timeout, 3s max time) to check
/// whether outbound internet connectivity is available.
pub async fn probe_network_connectivity() -> bool {
    let handle = tokio::task::spawn_blocking(|| {
        build_network_probe_command()
            .status()
            .is_ok_and(|status| status.success())
    });
    match tokio::time::timeout(NETWORK_PROBE_TASK_TIMEOUT, handle).await {
        Ok(Ok(reachable)) => reachable,
        _ => false,
    }
}

#[cfg(test)]
pub(crate) fn compute_offline_probe_delay_with_unit_random(
    attempt: u32,
    unit_random: f64,
) -> Duration {
    crate::backoff::exponential_backoff_with_unit_random(
        OFFLINE_PROBE_BASE_DELAY,
        OFFLINE_PROBE_MAX_DELAY,
        OFFLINE_PROBE_JITTER_RATIO,
        attempt,
        unit_random,
    )
}

fn next_offline_probe_delay(attempt: u32) -> Duration {
    crate::backoff::exponential_backoff_with_jitter(
        OFFLINE_PROBE_BASE_DELAY,
        OFFLINE_PROBE_MAX_DELAY,
        OFFLINE_PROBE_JITTER_RATIO,
        attempt,
    )
}

pub(crate) type NetworkProbeFn = Arc<dyn Fn() -> PollerBoxFuture<'static, bool> + Send + Sync>;
pub(crate) type OfflineDelayFn = Arc<dyn Fn(u32) -> Duration + Send + Sync>;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PollSinglePrOutcome {
    Ok,
    RateLimited(SystemTime),
    NetworkError,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum PollCycleOutcome {
    Completed,
    RateLimited(SystemTime),
    Offline,
}

/// Runs the global PR poller background loop against injected repository, HTTP client,
/// GitHub API configuration, and notification sink dependencies.
pub async fn run_pr_poller_loop(
    poller_state: PrPollerState,
    repo: Arc<dyn PrPollerRepo>,
    http: reqwest::Client,
    config: GithubApiConfig,
    sink: Arc<dyn PrNotificationSink>,
) {
    let probe: NetworkProbeFn = Arc::new(|| Box::pin(probe_network_connectivity()));
    let delay_fn: OfflineDelayFn = Arc::new(next_offline_probe_delay);
    run_pr_poller_loop_with_hooks(
        poller_state,
        repo,
        http,
        config,
        sink,
        probe,
        delay_fn,
        BASE_POLL_INTERVAL,
        PER_PR_STAGGER,
    )
    .await;
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn run_pr_poller_loop_with_hooks(
    poller_state: PrPollerState,
    repo: Arc<dyn PrPollerRepo>,
    http: reqwest::Client,
    config: GithubApiConfig,
    sink: Arc<dyn PrNotificationSink>,
    probe: NetworkProbeFn,
    delay_fn: OfflineDelayFn,
    poll_interval: Duration,
    stagger: Duration,
) {
    let notify = Arc::clone(&poller_state.notify);
    let mut rate_limited_until: Option<SystemTime> = None;
    let mut last_polled_at_ms: Option<u64> = None;

    loop {
        if let Some(until) = rate_limited_until {
            if let Ok(wait_dur) = until.duration_since(SystemTime::now()) {
                let capped = wait_dur.min(MAX_RATE_LIMIT_BACKOFF);
                let prev = poller_state.current_status();
                poller_state.update_and_emit(
                    &*sink,
                    PrPollStatusPayload {
                        status: PR_POLL_STATUS_RATE_LIMITED.to_string(),
                        completed: prev.completed,
                        total: prev.total,
                        last_polled_at_ms,
                        rate_limited_until_ms: system_time_to_ms(SystemTime::now() + capped),
                    },
                );
                tokio::select! {
                    _ = tokio::time::sleep(capped) => {}
                    _ = notify.notified() => {}
                }
            }
            rate_limited_until = None;
        }

        match poll_cycle_internal(
            &*repo,
            &http,
            &config,
            &poller_state,
            &*sink,
            &mut last_polled_at_ms,
            stagger,
            Some(probe.as_ref()),
        )
        .await
        {
            PollCycleOutcome::Completed => {}
            PollCycleOutcome::RateLimited(backoff_until) => {
                rate_limited_until = Some(backoff_until);
                continue;
            }
            PollCycleOutcome::Offline => {
                let prev = poller_state.current_status();
                poller_state.update_and_emit(
                    &*sink,
                    PrPollStatusPayload {
                        status: PR_POLL_STATUS_OFFLINE.to_string(),
                        completed: prev.completed,
                        total: prev.total,
                        last_polled_at_ms,
                        rate_limited_until_ms: None,
                    },
                );

                let mut attempt: u32 = 0;
                loop {
                    let wait_dur = delay_fn(attempt);
                    tokio::select! {
                        _ = tokio::time::sleep(wait_dur) => {}
                        _ = notify.notified() => {}
                    }
                    if probe().await {
                        break;
                    }
                    attempt = attempt.saturating_add(1);
                }
                continue;
            }
        }

        tokio::select! {
            _ = tokio::time::sleep(poll_interval) => {}
            _ = notify.notified() => {}
        }
    }
}

pub async fn poll_cycle(
    repo: &dyn PrPollerRepo,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    poller_state: &PrPollerState,
    sink: &dyn PrNotificationSink,
    last_polled_at_ms: &mut Option<u64>,
) -> Option<SystemTime> {
    poll_cycle_with_stagger(
        repo,
        http,
        config,
        poller_state,
        sink,
        last_polled_at_ms,
        PER_PR_STAGGER,
    )
    .await
}

pub async fn poll_cycle_with_stagger(
    repo: &dyn PrPollerRepo,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    poller_state: &PrPollerState,
    sink: &dyn PrNotificationSink,
    last_polled_at_ms: &mut Option<u64>,
    stagger: Duration,
) -> Option<SystemTime> {
    match poll_cycle_internal(
        repo,
        http,
        config,
        poller_state,
        sink,
        last_polled_at_ms,
        stagger,
        None,
    )
    .await
    {
        PollCycleOutcome::RateLimited(until) => Some(until),
        PollCycleOutcome::Completed | PollCycleOutcome::Offline => None,
    }
}

#[allow(clippy::too_many_arguments)]
async fn poll_cycle_internal(
    repo: &dyn PrPollerRepo,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    poller_state: &PrPollerState,
    sink: &dyn PrNotificationSink,
    last_polled_at_ms: &mut Option<u64>,
    stagger: Duration,
    probe: Option<&(dyn Fn() -> PollerBoxFuture<'static, bool> + Send + Sync)>,
) -> PollCycleOutcome {
    let targets = match repo.list_tracked_open_prs() {
        Ok(list) => list,
        Err(err) => {
            eprintln!("[pr_poller] failed to list tracked PRs: {err}");
            return PollCycleOutcome::Completed;
        }
    };

    let active_task_ids: HashSet<i64> = targets.iter().map(|t| t.task_id).collect();
    poller_state.retain_runner_acquisition_backoff_tasks(&active_task_ids);

    let total = targets.len();
    if total == 0 {
        *last_polled_at_ms = system_time_to_ms(SystemTime::now());
        poller_state.update_and_emit(
            sink,
            PrPollStatusPayload {
                status: PR_POLL_STATUS_IDLE.to_string(),
                completed: 0,
                total: 0,
                last_polled_at_ms: *last_polled_at_ms,
                rate_limited_until_ms: None,
            },
        );
        return PollCycleOutcome::Completed;
    }

    poller_state.update_and_emit(
        sink,
        PrPollStatusPayload {
            status: PR_POLL_STATUS_POLLING.to_string(),
            completed: 0,
            total,
            last_polled_at_ms: *last_polled_at_ms,
            rate_limited_until_ms: None,
        },
    );

    for (idx, target) in targets.into_iter().enumerate() {
        if idx > 0 && !stagger.is_zero() {
            tokio::time::sleep(stagger).await;
        }
        match poll_single_pr_outcome(repo, http, config, poller_state, sink, target).await {
            PollSinglePrOutcome::Ok => {}
            PollSinglePrOutcome::RateLimited(until) => {
                return PollCycleOutcome::RateLimited(until);
            }
            PollSinglePrOutcome::NetworkError => {
                if let Some(probe_fn) = probe
                    && !probe_fn().await
                {
                    return PollCycleOutcome::Offline;
                }
            }
        }
        poller_state.update_and_emit(
            sink,
            PrPollStatusPayload {
                status: PR_POLL_STATUS_POLLING.to_string(),
                completed: idx + 1,
                total,
                last_polled_at_ms: *last_polled_at_ms,
                rate_limited_until_ms: None,
            },
        );
    }

    *last_polled_at_ms = system_time_to_ms(SystemTime::now());
    poller_state.update_and_emit(
        sink,
        PrPollStatusPayload {
            status: PR_POLL_STATUS_IDLE.to_string(),
            completed: total,
            total,
            last_polled_at_ms: *last_polled_at_ms,
            rate_limited_until_ms: None,
        },
    );

    PollCycleOutcome::Completed
}

pub async fn poll_single_pr(
    repo_store: &dyn PrPollerRepo,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    poller_state: &PrPollerState,
    sink: &dyn PrNotificationSink,
    target: TrackedPrTarget,
) -> Option<SystemTime> {
    match poll_single_pr_outcome(repo_store, http, config, poller_state, sink, target).await {
        PollSinglePrOutcome::RateLimited(until) => Some(until),
        PollSinglePrOutcome::Ok | PollSinglePrOutcome::NetworkError => None,
    }
}

async fn poll_single_pr_outcome(
    repo_store: &dyn PrPollerRepo,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    poller_state: &PrPollerState,
    sink: &dyn PrNotificationSink,
    target: TrackedPrTarget,
) -> PollSinglePrOutcome {
    let Some((owner, repo, pull_number)) = github_mcp::parse_pr_url(&target.pr_url) else {
        save_error_if_changed(
            repo_store,
            sink,
            &target,
            format!("Invalid GitHub PR URL: {}", target.pr_url),
        );
        return PollSinglePrOutcome::Ok;
    };

    let token = match repo_store
        .get_project_github_token(http, target.project_id, config)
        .await
    {
        Ok(Some(t)) => t,
        Ok(None) => return PollSinglePrOutcome::Ok, // Project has no github_connector_id assigned; skip.
        Err(err) => {
            let network_err = is_network_error(&err);
            let changed = save_error_if_changed(repo_store, sink, &target, err.clone());
            if !network_err && changed && github_mcp::is_github_credentials_expired_error(&err) {
                let payload = repo_store
                    .mark_project_github_credentials_expired(target.project_id, &err)
                    .unwrap_or(github_mcp::GithubCredentialsExpiredPayload {
                        connector_id: None,
                        account_name: None,
                        error: err,
                    });
                sink.emit_github_credentials_expired(&payload);
            }
            return if network_err {
                PollSinglePrOutcome::NetworkError
            } else {
                PollSinglePrOutcome::Ok
            };
        }
    };

    let pr_api_url = format!(
        "{}/repos/{owner}/{repo}/pulls/{pull_number}",
        config.base_url()
    );
    let mut req = http
        .get(&pr_api_url)
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, "KlingKrunk")
        .header("X-GitHub-Api-Version", "2022-11-28");

    if let Some(cached) = &target.cached {
        if let Some(etag) = cached.pr_etag.as_deref().filter(|s| !s.is_empty()) {
            req = req.header(IF_NONE_MATCH, etag);
        }
        if let Some(lm) = cached.pr_last_modified.as_deref().filter(|s| !s.is_empty()) {
            req = req.header(IF_MODIFIED_SINCE, lm);
        }
    }

    let resp = match send_github_request(http, config, req).await {
        Ok(r) => r,
        Err(err) => {
            let network_err = is_network_error(&err);
            save_error_if_changed(repo_store, sink, &target, format!("Request failed: {err}"));
            return if network_err {
                PollSinglePrOutcome::NetworkError
            } else {
                PollSinglePrOutcome::Ok
            };
        }
    };

    if let Some(until) = parse_rate_limit_backoff(resp.status, &resp.headers) {
        return PollSinglePrOutcome::RateLimited(until);
    }

    let status = resp.status;
    if status == StatusCode::NOT_MODIFIED {
        // PR metadata unchanged; still check pending CI check-runs if applicable.
        if let Some(mut cached) = target.cached.clone() {
            let had_error = cached.last_error.is_some();
            if cached.ci_status.as_deref() == Some("pending")
                && let Some(sha) = cached.head_sha.clone()
                && let Some((new_ci, checks_json, new_checks_etag, backoff)) = fetch_check_runs(
                    http,
                    config,
                    &token,
                    &owner,
                    &repo,
                    &sha,
                    cached.checks_etag.as_deref(),
                )
                .await
            {
                if let Some(until) = backoff {
                    return PollSinglePrOutcome::RateLimited(until);
                }
                let ci_changed = cached.ci_status != Some(new_ci.clone());
                let changed = ci_changed || had_error;
                cached.ci_status = Some(new_ci);
                if new_checks_etag.is_some() {
                    cached.checks_etag = new_checks_etag;
                }
                cached.last_error = None;
                let details_for_event = if cached.merged || cached.pr_state == "merged" {
                    poller_state.purge_pr_details(target.task_id);
                    None
                } else if ci_changed {
                    let details = match repo_store
                        .fetch_full_pr_details(http, target.project_id, &target.pr_url, config)
                        .await
                    {
                        Some(full) => full,
                        None => update_or_build_pr_details_on_check_change(
                            poller_state.get_pr_details(target.task_id, &target.pr_url),
                            &cached,
                            pull_number,
                            &checks_json,
                        ),
                    };
                    if details.state == "merged" {
                        poller_state.purge_pr_details(target.task_id);
                        None
                    } else {
                        poller_state.set_pr_details(
                            target.task_id,
                            target.project_id,
                            &target.pr_url,
                            details.clone(),
                        );
                        Some(details)
                    }
                } else {
                    poller_state.get_pr_details(target.task_id, &target.pr_url)
                };
                persist_and_maybe_emit_with_details(
                    repo_store,
                    sink,
                    &cached,
                    changed,
                    details_for_event,
                );
                maybe_notify_pr_ready(repo_store, sink, target.cached.as_ref(), &cached, None);
            } else {
                // Touch last_checked_at; emit if clearing a prior error.
                cached.last_error = None;
                let details_for_event = if cached.merged || cached.pr_state == "merged" {
                    poller_state.purge_pr_details(target.task_id);
                    None
                } else if had_error {
                    poller_state.get_pr_details(target.task_id, &target.pr_url)
                } else {
                    None
                };
                persist_and_maybe_emit_with_details(
                    repo_store,
                    sink,
                    &cached,
                    had_error,
                    details_for_event,
                );
            }

            if cached.pr_state == "open" && !cached.merged {
                if let Some(sha) = cached.head_sha.as_deref() {
                    poller_state.record_latest_head_sha(target.task_id, sha);
                    if cached.mergeable == Some(false) {
                        let cached_details =
                            poller_state.get_pr_details(target.task_id, &target.pr_url);
                        detect_and_trigger_pr_conflict_sub_workflow(
                            repo_store,
                            poller_state,
                            sink,
                            target.task_id,
                            &target.pr_url,
                            pull_number,
                            sha,
                            cached_details.as_ref().and_then(|d| d.base_ref.as_deref()),
                            cached_details.as_ref().and_then(|d| d.head_ref.as_deref()),
                            cached_details.as_ref().map(|d| d.title.as_str()),
                            None,
                        );
                    }
                }
                if let Ok(existing_steps) = repo_store.list_task_steps(target.task_id) {
                    if find_task_pr_step_sub_workflow(&existing_steps).is_some()
                        && let Ok(reviews_raw) =
                            fetch_reviews(http, config, &token, &owner, &repo, pull_number).await
                    {
                        detect_and_trigger_pr_review_sub_workflows(
                            repo_store,
                            http,
                            config,
                            sink,
                            &token,
                            target.task_id,
                            &owner,
                            &repo,
                            pull_number,
                            &reviews_raw,
                        )
                        .await;
                    }
                    if let Some(sha) = cached.head_sha.as_deref()
                        && find_task_pr_step_action_failure_sub_workflow(&existing_steps).is_some()
                    {
                        detect_and_trigger_pr_action_failure_sub_workflows(
                            repo_store,
                            poller_state,
                            http,
                            config,
                            sink,
                            &token,
                            target.task_id,
                            target.project_id,
                            &owner,
                            &repo,
                            sha,
                        )
                        .await;
                    }
                }
            } else {
                poller_state.clear_runner_acquisition_backoff_for_task(target.task_id);
            }
        }
        return PollSinglePrOutcome::Ok;
    }

    if !status.is_success() {
        let err = format!("GitHub API returned HTTP {}", status.as_u16());
        let changed = save_error_if_changed(repo_store, sink, &target, err.clone());
        if changed && status == StatusCode::UNAUTHORIZED {
            let payload = repo_store
                .mark_project_github_credentials_expired(target.project_id, &err)
                .unwrap_or(github_mcp::GithubCredentialsExpiredPayload {
                    connector_id: None,
                    account_name: None,
                    error: err,
                });
            sink.emit_github_credentials_expired(&payload);
        }
        return PollSinglePrOutcome::Ok;
    }

    let pr_etag = header_str(&resp.headers, ETAG);
    let pr_last_modified = header_str(&resp.headers, LAST_MODIFIED);

    let pr_json: Value = match serde_json::from_slice(&resp.body) {
        Ok(v) => v,
        Err(err) => {
            save_error_if_changed(repo_store, sink, &target, format!("Invalid PR JSON: {err}"));
            return PollSinglePrOutcome::Ok;
        }
    };

    let merged_at = pr_json
        .get("merged_at")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);
    let merged = pr_json
        .get("merged")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || merged_at.is_some();
    let raw_state = pr_json
        .get("state")
        .and_then(|v| v.as_str())
        .unwrap_or("open")
        .to_ascii_lowercase();
    let pr_state = if merged {
        "merged".to_string()
    } else if raw_state == "closed" {
        "closed".to_string()
    } else {
        "open".to_string()
    };
    let pr_title = pr_json
        .get("title")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let draft = pr_json
        .get("draft")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let mergeable = pr_json.get("mergeable").and_then(|v| v.as_bool());
    let head_sha = pr_json
        .get("head")
        .and_then(|h| h.get("sha"))
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let base_branch = pr_json
        .get("base")
        .and_then(|b| b.get("ref"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let head_branch = pr_json
        .get("head")
        .and_then(|h| h.get("ref"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());
    let pr_body = pr_json
        .get("body")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let github_updated_at = pr_json
        .get("updated_at")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    let requested_reviewers = pr_json
        .get("requested_reviewers")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|u| {
                    u.get("login")
                        .and_then(|l| l.as_str())
                        .map(|s| s.to_string())
                })
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    let fetched_reviews = fetch_reviews(http, config, &token, &owner, &repo, pull_number).await;
    let review_status = match &fetched_reviews {
        Ok(reviews) => Some(summarize_reviews(reviews, &requested_reviewers)),
        Err(_) => target.cached.as_ref().and_then(|c| c.review_status.clone()),
    };

    let (ci_status, check_runs_json, checks_etag) = if let Some(sha) = head_sha.as_deref() {
        let prev_etag = target
            .cached
            .as_ref()
            .filter(|c| c.head_sha.as_deref() == Some(sha))
            .and_then(|c| c.checks_etag.as_deref());
        match fetch_check_runs(http, config, &token, &owner, &repo, sha, prev_etag).await {
            Some((ci, runs_json, etag, backoff)) => {
                if let Some(until) = backoff {
                    return PollSinglePrOutcome::RateLimited(until);
                }
                (
                    Some(ci),
                    Some(runs_json),
                    etag.or_else(|| prev_etag.map(|s| s.to_string())),
                )
            }
            None => (
                target.cached.as_ref().and_then(|c| c.ci_status.clone()),
                None,
                prev_etag.map(|s| s.to_string()),
            ),
        }
    } else {
        (None, None, None)
    };

    let next_record = PrStatusRecord {
        task_id: target.task_id,
        pr_url: target.pr_url.clone(),
        pr_state,
        merged,
        draft,
        mergeable,
        head_sha,
        review_status,
        ci_status,
        requested_reviewers,
        pr_etag: pr_etag.or_else(|| target.cached.as_ref().and_then(|c| c.pr_etag.clone())),
        pr_last_modified: pr_last_modified.or_else(|| {
            target
                .cached
                .as_ref()
                .and_then(|c| c.pr_last_modified.clone())
        }),
        checks_etag,
        github_updated_at,
        last_checked_at: None,
        last_error: None,
        updated_at: String::new(),
    };

    let changed = target
        .cached
        .as_ref()
        .map(|prev| snapshot_changed(prev, &next_record))
        .unwrap_or(true);

    let is_merged = next_record.merged || next_record.pr_state.eq_ignore_ascii_case("merged");
    let details_for_event = if is_merged {
        poller_state.purge_pr_details(target.task_id);
        None
    } else if changed || !poller_state.has_pr_details(target.task_id, &target.pr_url) {
        let fetched_full = if changed {
            repo_store
                .fetch_full_pr_details(http, target.project_id, &target.pr_url, config)
                .await
        } else {
            None
        };
        let details = fetched_full.unwrap_or_else(|| {
            build_rest_pr_details(
                &pr_json,
                fetched_reviews.as_deref().ok(),
                check_runs_json.as_ref(),
                pull_number,
                &next_record,
                poller_state.get_pr_details(target.task_id, &target.pr_url),
            )
        });
        if details.state == "merged" {
            poller_state.purge_pr_details(target.task_id);
            None
        } else {
            poller_state.set_pr_details(
                target.task_id,
                target.project_id,
                &target.pr_url,
                details.clone(),
            );
            Some(details)
        }
    } else {
        poller_state.get_pr_details(target.task_id, &target.pr_url)
    };

    persist_and_maybe_emit_with_details(repo_store, sink, &next_record, changed, details_for_event);
    maybe_notify_pr_ready(
        repo_store,
        sink,
        target.cached.as_ref(),
        &next_record,
        pr_title.as_deref(),
    );
    maybe_notify_pr_merged(
        repo_store,
        sink,
        target.cached.as_ref(),
        &next_record,
        pr_title.as_deref(),
    );

    if is_merged {
        detect_and_trigger_pr_merged_sub_workflow(
            repo_store,
            poller_state,
            sink,
            target.task_id,
            &target.pr_url,
            pull_number,
            base_branch.as_deref(),
            head_branch.as_deref(),
            pr_title.as_deref(),
            pr_body.as_deref(),
            merged_at.as_deref(),
        );
    }

    if next_record.pr_state == "open" && !next_record.merged {
        if let Some(sha) = next_record.head_sha.as_deref() {
            if poller_state
                .latest_head_sha(target.task_id)
                .is_some_and(|prev| !prev.is_empty() && prev != sha.trim())
            {
                poller_state.clear_runner_acquisition_backoff_for_task(target.task_id);
            }
            poller_state.record_latest_head_sha(target.task_id, sha);
            if next_record.mergeable == Some(false) {
                detect_and_trigger_pr_conflict_sub_workflow(
                    repo_store,
                    poller_state,
                    sink,
                    target.task_id,
                    &target.pr_url,
                    pull_number,
                    sha,
                    base_branch.as_deref(),
                    head_branch.as_deref(),
                    pr_title.as_deref(),
                    pr_body.as_deref(),
                );
            }
        }
        if let Ok(reviews_raw) = fetched_reviews {
            detect_and_trigger_pr_review_sub_workflows(
                repo_store,
                http,
                config,
                sink,
                &token,
                target.task_id,
                &owner,
                &repo,
                pull_number,
                &reviews_raw,
            )
            .await;
        }
        if let Some(sha) = next_record.head_sha.as_deref() {
            detect_and_trigger_pr_action_failure_sub_workflows(
                repo_store,
                poller_state,
                http,
                config,
                sink,
                &token,
                target.task_id,
                target.project_id,
                &owner,
                &repo,
                sha,
            )
            .await;
        }
    } else {
        poller_state.clear_runner_acquisition_backoff_for_task(target.task_id);
    }

    PollSinglePrOutcome::Ok
}

#[derive(Debug, Deserialize)]
struct GithubReviewUserDto {
    login: String,
}

#[derive(Debug, Deserialize)]
struct GithubPrReviewDto {
    id: i64,
    state: String,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    submitted_at: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    user: Option<GithubReviewUserDto>,
}

#[derive(Debug, Deserialize)]
struct GithubPrReviewCommentDto {
    id: i64,
    #[serde(default)]
    body: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    line: Option<i64>,
    #[serde(default)]
    original_line: Option<i64>,
    #[serde(default)]
    diff_hunk: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    user: Option<GithubReviewUserDto>,
}

fn parse_github_reviews_dtos(reviews_raw: &[Value]) -> Result<Vec<GithubPrReviewDto>, String> {
    reviews_raw
        .iter()
        .map(|val| {
            serde_json::from_value::<GithubPrReviewDto>(val.clone()).map_err(|err| {
                let snippet: String = val.to_string().chars().take(240).collect();
                eprintln!("[pr_poller] unexpected GitHub PR review payload: {err}; raw={snippet}");
                format!("Invalid GitHub PR review payload: {err}")
            })
        })
        .collect()
}

fn classify_triggerable_review_type(state: &str) -> Option<&'static str> {
    match state.trim().to_ascii_uppercase().as_str() {
        "CHANGES_REQUESTED" => Some(REVIEW_TYPE_REQUEST_CHANGES),
        "COMMENTED" => Some(REVIEW_TYPE_COMMENTS),
        _ => None,
    }
}

async fn fetch_review_comments(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    pull_number: u64,
    review_id: i64,
) -> Result<Vec<PrReviewComment>, String> {
    let url = format!(
        "{}/repos/{owner}/{repo}/pulls/{pull_number}/reviews/{review_id}/comments?per_page=100",
        config.base_url()
    );
    let req = github_api_request(http, reqwest::Method::GET, &url, token);
    let resp = send_github_request(http, config, req).await?;
    if !resp.status.is_success() {
        return Err(format!("HTTP {}", resp.status.as_u16()));
    }
    let dtos: Vec<GithubPrReviewCommentDto> =
        serde_json::from_slice(&resp.body).map_err(|err| {
            let snippet: String = String::from_utf8_lossy(&resp.body)
                .chars()
                .take(240)
                .collect();
            eprintln!(
                "[pr_poller] unexpected GitHub review comments payload: {err}; raw={snippet}"
            );
            format!("Invalid GitHub review comments payload: {err}")
        })?;
    Ok(dtos
        .into_iter()
        .map(|c| PrReviewComment {
            id: c.id,
            author: c
                .user
                .map(|u| u.login)
                .unwrap_or_else(|| "unknown".to_string()),
            body: c.body.unwrap_or_default(),
            path: c.path,
            line: c.line.or(c.original_line),
            diff_hunk: c.diff_hunk,
            created_at: c.created_at,
            html_url: c.html_url,
        })
        .collect())
}

#[allow(clippy::too_many_arguments)]
async fn detect_and_trigger_pr_review_sub_workflows(
    repo_store: &dyn PrPollerRepo,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    sink: &dyn PrNotificationSink,
    token: &str,
    task_id: i64,
    owner: &str,
    repo: &str,
    pull_number: u64,
    reviews_raw: &[Value],
) {
    let existing_steps = match repo_store.list_task_steps(task_id) {
        Ok(steps) => steps,
        Err(err) => {
            eprintln!("[pr_poller] failed to list task steps for task {task_id}: {err}");
            return;
        }
    };
    let Some((parent_step_key, _sub_steps)) = find_task_pr_step_sub_workflow(&existing_steps)
    else {
        return;
    };

    let processed_keys: std::collections::HashSet<&str> =
        existing_steps.iter().map(|s| s.step_key.as_str()).collect();

    let Ok(dtos) = parse_github_reviews_dtos(reviews_raw) else {
        return;
    };

    // Filter to unprocessed candidate reviews (COMMENTED or CHANGES_REQUESTED) and order chronologically.
    let mut candidates: Vec<(GithubPrReviewDto, &'static str)> = dtos
        .into_iter()
        .filter_map(|dto| {
            let review_type = classify_triggerable_review_type(&dto.state)?;
            let key = review_step_key(dto.id, 0);
            if processed_keys.contains(key.as_str()) {
                return None;
            }
            Some((dto, review_type))
        })
        .collect();

    candidates.sort_by(|(a, _), (b, _)| {
        let a_ts = a.submitted_at.as_deref().unwrap_or("");
        let b_ts = b.submitted_at.as_deref().unwrap_or("");
        a_ts.cmp(b_ts).then_with(|| a.id.cmp(&b.id))
    });

    for (dto, review_type) in candidates {
        let comments = match fetch_review_comments(
            http,
            config,
            token,
            owner,
            repo,
            pull_number,
            dto.id,
        )
        .await
        {
            Ok(list) => list,
            Err(err) => {
                eprintln!(
                    "[pr_poller] failed to fetch review comments for task {task_id} review {}: {err}",
                    dto.id
                );
                continue;
            }
        };

        let review_body = dto.body.unwrap_or_default();
        let has_body = !review_body.trim().is_empty();
        // COMMENTED reviews with neither body nor inline comments are not actionable.
        if review_type == REVIEW_TYPE_COMMENTS && !has_body && comments.is_empty() {
            continue;
        }
        let comment_count = comments.len() + usize::from(has_body);
        let reviewer_login = dto
            .user
            .map(|u| u.login)
            .unwrap_or_else(|| "unknown".to_string());

        let review_cfg = PrReviewStepConfig {
            parent_step_key: parent_step_key.clone(),
            github_review_id: dto.id,
            review_type: review_type.to_string(),
            reviewer_login,
            review_body,
            comments,
            comment_count,
            submitted_at: dto.submitted_at,
            html_url: dto.html_url,
        };

        if let Err(err) = sink.trigger_pr_review_sub_workflow(task_id, review_cfg) {
            eprintln!(
                "[pr_poller] failed to trigger review sub-workflow for task {task_id} review {}: {err}",
                dto.id
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn detect_and_trigger_pr_conflict_sub_workflow(
    repo_store: &dyn PrPollerRepo,
    poller_state: &PrPollerState,
    sink: &dyn PrNotificationSink,
    task_id: i64,
    pr_url: &str,
    pull_number: u64,
    head_sha: &str,
    base_branch: Option<&str>,
    head_branch: Option<&str>,
    pr_title: Option<&str>,
    pr_body: Option<&str>,
) {
    let trimmed_sha = head_sha.trim();
    if trimmed_sha.is_empty() {
        return;
    }
    if poller_state.triggered_conflict_head_sha(task_id).as_deref() == Some(trimmed_sha) {
        return;
    }

    let existing_steps = match repo_store.list_task_steps(task_id) {
        Ok(steps) => steps,
        Err(err) => {
            eprintln!("[pr_poller] failed to list task steps for task {task_id}: {err}");
            return;
        }
    };
    let Some((parent_step_key, configured_base, _sub_steps)) =
        find_task_pr_step_conflict_sub_workflow(&existing_steps)
    else {
        return;
    };

    let already_recorded = existing_steps.iter().any(|step| {
        step.step_type == STEP_TYPE_PR_CONFLICT
            && step
                .config_json
                .as_deref()
                .and_then(|raw| serde_json::from_str::<PrConflictStepConfig>(raw).ok())
                .is_some_and(|cfg| cfg.head_sha.trim() == trimmed_sha)
    });
    if already_recorded {
        poller_state.record_triggered_conflict_head_sha(task_id, trimmed_sha);
        return;
    }

    let resolved_base = base_branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            configured_base
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("main")
        .to_string();

    let conflict_cfg = PrConflictStepConfig {
        parent_step_key,
        conflict_run_id: 0,
        head_sha: trimmed_sha.to_string(),
        base_branch: resolved_base,
        head_branch: head_branch.unwrap_or("").trim().to_string(),
        pr_url: pr_url.to_string(),
        pr_number: pull_number,
        pr_title: pr_title.unwrap_or("").trim().to_string(),
        pr_body: pr_body.unwrap_or("").to_string(),
        detected_at: None,
    };

    match sink.trigger_pr_conflict_sub_workflow(task_id, conflict_cfg) {
        Ok(true) => {
            poller_state.record_triggered_conflict_head_sha(task_id, trimmed_sha);
        }
        Ok(false) => {}
        Err(err) => {
            eprintln!(
                "[pr_poller] failed to trigger conflict sub-workflow for task {task_id} sha {trimmed_sha}: {err}"
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn detect_and_trigger_pr_merged_sub_workflow(
    repo_store: &dyn PrPollerRepo,
    poller_state: &PrPollerState,
    sink: &dyn PrNotificationSink,
    task_id: i64,
    pr_url: &str,
    pull_number: u64,
    base_branch: Option<&str>,
    head_branch: Option<&str>,
    pr_title: Option<&str>,
    pr_body: Option<&str>,
    merged_at: Option<&str>,
) {
    let trimmed_url = pr_url.trim();
    if poller_state.has_triggered_merged_pr(task_id, trimmed_url) {
        return;
    }

    let existing_steps = match repo_store.list_task_steps(task_id) {
        Ok(steps) => steps,
        Err(err) => {
            eprintln!("[pr_poller] failed to list task steps for task {task_id}: {err}");
            return;
        }
    };
    let Some((parent_step_key, configured_base, _sub_steps)) =
        find_task_pr_step_merged_sub_workflow(&existing_steps)
    else {
        return;
    };

    let already_recorded = existing_steps.iter().any(|step| {
        if step.step_type != STEP_TYPE_PR_MERGED {
            return false;
        }
        if trimmed_url.is_empty() {
            return true;
        }
        step.config_json
            .as_deref()
            .and_then(|raw| serde_json::from_str::<PrMergedStepConfig>(raw).ok())
            .is_none_or(|cfg| {
                cfg.pr_url.trim().is_empty() || cfg.pr_url.trim().eq_ignore_ascii_case(trimmed_url)
            })
    });
    if already_recorded {
        poller_state.record_triggered_merged_pr(task_id, trimmed_url);
        return;
    }

    let resolved_base = base_branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            configured_base
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("main")
        .to_string();

    let merged_cfg = PrMergedStepConfig {
        parent_step_key,
        merged_run_id: 0,
        pr_url: trimmed_url.to_string(),
        pr_number: pull_number,
        pr_title: pr_title.unwrap_or("").trim().to_string(),
        pr_body: pr_body.unwrap_or("").to_string(),
        base_branch: resolved_base,
        head_branch: head_branch.unwrap_or("").trim().to_string(),
        merged_at: merged_at
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string),
    };

    match sink.trigger_pr_merged_sub_workflow(task_id, merged_cfg) {
        Ok(true) => {
            poller_state.record_triggered_merged_pr(task_id, trimmed_url);
        }
        Ok(false) => {}
        Err(err) => {
            eprintln!(
                "[pr_poller] failed to trigger merged sub-workflow for task {task_id} pr {trimmed_url}: {err}"
            );
        }
    }
}

#[derive(Debug, Deserialize)]
struct GithubActionWorkflowRunsResponseDto {
    workflow_runs: Vec<GithubActionWorkflowRunDto>,
}

#[derive(Debug, Clone, Deserialize)]
struct GithubActionWorkflowRunDto {
    id: i64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    run_attempt: Option<u64>,
    #[serde(default)]
    html_url: Option<String>,
    #[serde(default)]
    updated_at: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubActionWorkflowJobsResponseDto {
    #[serde(default)]
    jobs: Vec<GithubActionWorkflowJobDto>,
}

#[derive(Debug, Deserialize)]
struct GithubActionWorkflowJobDto {
    id: i64,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    conclusion: Option<String>,
    #[serde(default)]
    check_run_url: Option<String>,
    #[serde(default)]
    steps: Vec<GithubActionWorkflowJobStepDto>,
}

#[derive(Debug, Deserialize)]
struct GithubActionWorkflowJobStepDto {
    #[serde(default)]
    name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct GithubCheckRunAnnotationDto {
    #[serde(default)]
    message: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    raw_details: Option<String>,
}

fn classify_action_run_failure_status(
    status: Option<&str>,
    conclusion: Option<&str>,
) -> Option<&'static str> {
    let is_completed = status
        .map(str::trim)
        .is_some_and(|s| s.eq_ignore_ascii_case("completed"));
    if !is_completed {
        return None;
    }
    match conclusion
        .map(str::trim)
        .map(str::to_ascii_lowercase)
        .as_deref()
    {
        Some("failure") => Some(ACTION_FAILURE_STATUS_FAILED),
        Some("cancelled") => Some(ACTION_FAILURE_STATUS_CANCELLED),
        _ => None,
    }
}

/// Returns `true` when a GitHub Actions workflow run completed without failure or cancellation.
fn is_action_run_succeeded(status: Option<&str>, conclusion: Option<&str>) -> bool {
    let is_completed = status
        .map(str::trim)
        .is_some_and(|s| s.eq_ignore_ascii_case("completed"));
    if !is_completed {
        return false;
    }
    matches!(
        conclusion
            .map(str::trim)
            .map(str::to_ascii_lowercase)
            .as_deref(),
        Some("success" | "neutral" | "skipped")
    )
}

/// Returns `true` when `text` contains the GitHub Actions hosted-runner acquisition failure error.
fn contains_runner_acquisition_failure(text: &str) -> bool {
    let needle = RUNNER_ACQUISITION_FAILURE_MESSAGE.as_bytes();
    text.as_bytes()
        .windows(needle.len())
        .any(|window| window.eq_ignore_ascii_case(needle))
}

/// Extracts a GitHub check-run ID from a REST `check_run_url` like `.../check-runs/12345`.
fn parse_check_run_id_from_url(raw_url: &str) -> Option<i64> {
    let parsed = url::Url::parse(raw_url.trim()).ok()?;
    let mut segments = parsed.path_segments()?;
    let last = segments.next_back()?.trim();
    if last.is_empty() || segments.next_back()? != "check-runs" {
        return None;
    }
    last.parse::<i64>().ok()
}

/// Computes the exponential backoff delay with jitter for runner acquisition retries.
///
/// Starts at `BASE_POLL_INTERVAL` (30s), doubles per retry attempt, adds up to 25% positive
/// jitter from `random_sample`, and caps the resulting delay at `MAX_RATE_LIMIT_BACKOFF` (15m).
pub(crate) fn compute_runner_acquisition_backoff_delay_with_sample(
    retry_count: u32,
    random_sample: u64,
) -> Duration {
    let shift = retry_count.saturating_sub(1).min(16);
    let factor = 1u32 << shift;
    let base = BASE_POLL_INTERVAL
        .saturating_mul(factor)
        .min(MAX_RATE_LIMIT_BACKOFF);
    let max_jitter_ms = u64::try_from((base / 4).as_millis()).unwrap_or(u64::MAX);
    let jitter_ms = if max_jitter_ms == 0 {
        0
    } else {
        random_sample % (max_jitter_ms + 1)
    };
    base.saturating_add(Duration::from_millis(jitter_ms))
        .min(MAX_RATE_LIMIT_BACKOFF)
}

fn random_jitter_sample() -> u64 {
    let mut bytes = [0u8; 8];
    if getrandom::fill(&mut bytes).is_err() {
        return SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| u64::from(d.subsec_nanos()))
            .unwrap_or(0);
    }
    u64::from_le_bytes(bytes)
}

/// Computes a jittered exponential backoff delay using OS randomness.
fn compute_runner_acquisition_backoff_delay(retry_count: u32) -> Duration {
    compute_runner_acquisition_backoff_delay_with_sample(retry_count, random_jitter_sample())
}

fn github_api_request(
    http: &reqwest::Client,
    method: reqwest::Method,
    url: &str,
    token: &str,
) -> reqwest::RequestBuilder {
    http.request(method, url)
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, "KlingKrunk")
        .header("X-GitHub-Api-Version", "2022-11-28")
}

/// Fetches workflow jobs for a GitHub Actions `run_id`.
async fn fetch_action_run_jobs(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    run_id: i64,
) -> Result<Vec<GithubActionWorkflowJobDto>, String> {
    let url = format!(
        "{}/repos/{owner}/{repo}/actions/runs/{run_id}/jobs?per_page=100",
        config.base_url()
    );
    let req = github_api_request(http, reqwest::Method::GET, &url, token);
    let resp = send_github_request(http, config, req).await?;
    if !resp.status.is_success() {
        return Err(format!("HTTP {}", resp.status.as_u16()));
    }
    let parsed: GithubActionWorkflowJobsResponseDto =
        serde_json::from_slice(&resp.body).map_err(|err| {
            let snippet: String = String::from_utf8_lossy(&resp.body)
                .chars()
                .take(240)
                .collect();
            eprintln!(
                "[pr_poller] unexpected GitHub actions/runs/{run_id}/jobs payload: {err}; raw={snippet}"
            );
            format!("Invalid GitHub actions jobs payload: {err}")
        })?;
    Ok(parsed.jobs)
}

/// Fetches annotations for a GitHub check-run.
async fn fetch_check_run_annotations(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    check_run_id: i64,
) -> Result<Vec<GithubCheckRunAnnotationDto>, String> {
    let url = format!(
        "{}/repos/{owner}/{repo}/check-runs/{check_run_id}/annotations?per_page=100",
        config.base_url()
    );
    let req = github_api_request(http, reqwest::Method::GET, &url, token);
    let resp = send_github_request(http, config, req).await?;
    if !resp.status.is_success() {
        return Err(format!("HTTP {}", resp.status.as_u16()));
    }
    serde_json::from_slice(&resp.body).map_err(|err| {
        let snippet: String = String::from_utf8_lossy(&resp.body)
            .chars()
            .take(240)
            .collect();
        eprintln!(
            "[pr_poller] unexpected GitHub check-runs/{check_run_id}/annotations payload: {err}; raw={snippet}"
        );
        format!("Invalid GitHub check-run annotations payload: {err}")
    })
}

/// Inspects GitHub job details and check-run annotations to detect runner acquisition failures
/// when job logs are empty.
async fn detect_runner_acquisition_failure_from_github(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    run_id: i64,
) -> bool {
    let jobs = match fetch_action_run_jobs(http, config, token, owner, repo, run_id).await {
        Ok(list) => list,
        Err(err) => {
            eprintln!(
                "[pr_poller] failed to fetch workflow jobs for run {run_id} while inspecting empty logs: {err}"
            );
            return false;
        }
    };

    let failed_jobs: Vec<&GithubActionWorkflowJobDto> = jobs
        .iter()
        .filter(|job| {
            job.conclusion
                .as_deref()
                .map(str::trim)
                .is_some_and(|c| c.eq_ignore_ascii_case("failure"))
        })
        .collect();
    let target_jobs: Vec<&GithubActionWorkflowJobDto> = if failed_jobs.is_empty() {
        jobs.iter().collect()
    } else {
        failed_jobs
    };

    for job in target_jobs {
        if job
            .name
            .as_deref()
            .is_some_and(contains_runner_acquisition_failure)
            || job.steps.iter().any(|step| {
                step.name
                    .as_deref()
                    .is_some_and(contains_runner_acquisition_failure)
            })
        {
            return true;
        }

        let check_run_id = job
            .check_run_url
            .as_deref()
            .and_then(parse_check_run_id_from_url)
            .unwrap_or(job.id);
        match fetch_check_run_annotations(http, config, token, owner, repo, check_run_id).await {
            Ok(annotations) => {
                if annotations.iter().any(|ann| {
                    ann.message
                        .as_deref()
                        .is_some_and(contains_runner_acquisition_failure)
                        || ann
                            .title
                            .as_deref()
                            .is_some_and(contains_runner_acquisition_failure)
                        || ann
                            .raw_details
                            .as_deref()
                            .is_some_and(contains_runner_acquisition_failure)
                }) {
                    return true;
                }
            }
            Err(err) => {
                eprintln!(
                    "[pr_poller] failed to fetch check-run {check_run_id} annotations for run {run_id}: {err}"
                );
            }
        }
    }

    false
}

/// Checks whether a failed workflow run failed due to hosted runner acquisition exhaustion.
async fn is_runner_acquisition_failure(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    run_id: i64,
    summary: &github_mcp::ActionRunFailureSummary,
) -> bool {
    if contains_runner_acquisition_failure(&summary.logs)
        || contains_runner_acquisition_failure(&summary.step)
    {
        return true;
    }
    if !summary.logs.trim().is_empty() {
        return false;
    }
    detect_runner_acquisition_failure_from_github(http, config, token, owner, repo, run_id).await
}

fn matches_watched_workflow(
    run_path: Option<&str>,
    run_name: Option<&str>,
    watched_workflows: &[String],
) -> bool {
    let normalized_path = run_path
        .map(|p| p.trim().replace('\\', "/"))
        .filter(|p| !p.is_empty());
    let path_filename = normalized_path
        .as_deref()
        .and_then(|p| p.rsplit('/').next())
        .filter(|s| !s.is_empty());
    let normalized_name = run_name.map(str::trim).filter(|s| !s.is_empty());

    watched_workflows.iter().any(|raw_watched| {
        let watched = raw_watched.trim().replace('\\', "/");
        if watched.is_empty() {
            return false;
        }
        if let Some(ref rp) = normalized_path
            && rp.eq_ignore_ascii_case(&watched)
        {
            return true;
        }
        if !watched.contains('/')
            && let Some(fname) = path_filename
            && fname.eq_ignore_ascii_case(&watched)
        {
            return true;
        }
        if let Some(rn) = normalized_name
            && rn.eq_ignore_ascii_case(&watched)
        {
            return true;
        }
        false
    })
}

async fn fetch_action_workflow_runs(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    head_sha: &str,
) -> Result<Vec<GithubActionWorkflowRunDto>, String> {
    let url = format!(
        "{}/repos/{owner}/{repo}/actions/runs?head_sha={head_sha}&per_page=100",
        config.base_url()
    );
    let req = github_api_request(http, reqwest::Method::GET, &url, token);
    let resp = send_github_request(http, config, req).await?;
    if !resp.status.is_success() {
        return Err(format!("HTTP {}", resp.status.as_u16()));
    }
    let parsed: GithubActionWorkflowRunsResponseDto =
        serde_json::from_slice(&resp.body).map_err(|err| {
            let snippet: String = String::from_utf8_lossy(&resp.body)
                .chars()
                .take(240)
                .collect();
            eprintln!("[pr_poller] unexpected GitHub actions/runs payload: {err}; raw={snippet}");
            format!("Invalid GitHub actions/runs payload: {err}")
        })?;
    Ok(parsed.workflow_runs)
}

async fn rerun_failed_workflow_jobs(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    run_id: i64,
) -> Result<(), String> {
    let url = format!(
        "{}/repos/{owner}/{repo}/actions/runs/{run_id}/rerun-failed-jobs",
        config.base_url()
    );
    let req = github_api_request(http, reqwest::Method::POST, &url, token);
    let resp = send_github_request(http, config, req).await?;
    if !resp.status.is_success() {
        return Err(format!("HTTP {}", resp.status.as_u16()));
    }
    Ok(())
}

fn record_runner_acquisition_backoff_step(
    poller_state: &PrPollerState,
    task_id: i64,
    run_id: i64,
    run_attempt: u64,
    existing: Option<&RunnerAcquisitionBackoffState>,
    rerun_succeeded: bool,
    now: SystemTime,
) {
    let next_retry_count = existing.map_or(1, |b| b.retry_count.saturating_add(1));
    let delay = compute_runner_acquisition_backoff_delay(next_retry_count);
    let last_rerun_attempt = if rerun_succeeded {
        Some(run_attempt)
    } else {
        existing.and_then(|b| b.last_rerun_attempt)
    };
    poller_state.record_runner_acquisition_backoff(
        task_id,
        run_id,
        RunnerAcquisitionBackoffState {
            retry_count: next_retry_count,
            last_rerun_attempt,
            confirmed_failure_attempt: run_attempt,
            next_retry_at: now + delay,
        },
    );
}

#[allow(clippy::too_many_arguments)]
async fn retry_runner_acquisition_failure(
    poller_state: &PrPollerState,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    task_id: i64,
    owner: &str,
    repo: &str,
    run_id: i64,
    run_attempt: u64,
    existing: Option<&RunnerAcquisitionBackoffState>,
    now: SystemTime,
) {
    match rerun_failed_workflow_jobs(http, config, token, owner, repo, run_id).await {
        Ok(()) => {
            record_runner_acquisition_backoff_step(
                poller_state,
                task_id,
                run_id,
                run_attempt,
                existing,
                true,
                now,
            );
        }
        Err(err) => {
            eprintln!(
                "[pr_poller] failed to re-run GitHub Action run {run_id} for task {task_id} after runner acquisition failure: {err}"
            );
            record_runner_acquisition_backoff_step(
                poller_state,
                task_id,
                run_id,
                run_attempt,
                existing,
                false,
                now,
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn fetch_failure_summary_or_empty(
    repo_store: &dyn PrPollerRepo,
    http: &reqwest::Client,
    project_id: i64,
    owner: &str,
    repo: &str,
    run_id: i64,
    failure_status: &str,
    config: &GithubApiConfig,
    task_id: i64,
) -> github_mcp::ActionRunFailureSummary {
    match repo_store
        .fetch_action_run_failure_summary(
            http,
            project_id,
            github_mcp::ActionRunSummaryRequest {
                owner,
                repo,
                run_id,
                run_status: failure_status,
            },
            config,
        )
        .await
    {
        Ok(summary) => summary,
        Err(err) => {
            eprintln!(
                "[pr_poller] failed to fetch GitHub MCP failure summary for task {task_id} run {run_id}: {err}"
            );
            github_mcp::ActionRunFailureSummary {
                step: String::new(),
                logs: String::new(),
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
async fn detect_and_trigger_pr_action_failure_sub_workflows(
    repo_store: &dyn PrPollerRepo,
    poller_state: &PrPollerState,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    sink: &dyn PrNotificationSink,
    token: &str,
    task_id: i64,
    project_id: i64,
    owner: &str,
    repo: &str,
    head_sha: &str,
) {
    detect_and_trigger_pr_action_failure_sub_workflows_at(
        repo_store,
        poller_state,
        http,
        config,
        sink,
        token,
        task_id,
        project_id,
        owner,
        repo,
        head_sha,
        SystemTime::now(),
    )
    .await;
}

#[allow(clippy::too_many_arguments)]
async fn detect_and_trigger_pr_action_failure_sub_workflows_at(
    repo_store: &dyn PrPollerRepo,
    poller_state: &PrPollerState,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    sink: &dyn PrNotificationSink,
    token: &str,
    task_id: i64,
    project_id: i64,
    owner: &str,
    repo: &str,
    head_sha: &str,
    now: SystemTime,
) {
    let trimmed_sha = head_sha.trim();
    if trimmed_sha.is_empty() {
        return;
    }

    let existing_steps = match repo_store.list_task_steps(task_id) {
        Ok(steps) => steps,
        Err(err) => {
            eprintln!("[pr_poller] failed to list task steps for task {task_id}: {err}");
            return;
        }
    };
    let Some((parent_step_key, af_cfg)) =
        find_task_pr_step_action_failure_sub_workflow(&existing_steps)
    else {
        return;
    };

    let runs = match fetch_action_workflow_runs(http, config, token, owner, repo, trimmed_sha).await
    {
        Ok(list) => list,
        Err(err) => {
            eprintln!(
                "[pr_poller] failed to fetch GitHub Actions runs for task {task_id} sha {trimmed_sha}: {err}"
            );
            return;
        }
    };

    for run in &runs {
        if matches_watched_workflow(
            run.path.as_deref(),
            run.name.as_deref(),
            &af_cfg.watched_workflows,
        ) && is_action_run_succeeded(run.status.as_deref(), run.conclusion.as_deref())
        {
            poller_state.clear_runner_acquisition_backoff(task_id, run.id);
        }
    }

    let recorded_run_ids: HashSet<i64> = existing_steps
        .iter()
        .filter(|s| s.step_type == STEP_TYPE_PR_ACTION_FAILURE)
        .filter_map(|s| s.config_json.as_deref())
        .filter_map(|raw| serde_json::from_str::<PrActionFailureStepConfig>(raw).ok())
        .map(|cfg| cfg.github_run_id)
        .collect();

    let mut candidates: Vec<(GithubActionWorkflowRunDto, &'static str)> = runs
        .into_iter()
        .filter_map(|run| {
            let status = classify_action_run_failure_status(
                run.status.as_deref(),
                run.conclusion.as_deref(),
            )?;
            if !matches_watched_workflow(
                run.path.as_deref(),
                run.name.as_deref(),
                &af_cfg.watched_workflows,
            ) {
                return None;
            }
            if recorded_run_ids.contains(&run.id)
                || poller_state.has_triggered_action_run(task_id, run.id)
            {
                poller_state.record_triggered_action_run(task_id, run.id);
                return None;
            }
            Some((run, status))
        })
        .collect();

    candidates.sort_by_key(|(run, _)| run.id);

    for (run, failure_status) in candidates {
        let run_attempt = run.run_attempt.unwrap_or(1).max(1);
        let existing_backoff = poller_state.runner_acquisition_backoff(task_id, run.id);

        if failure_status == ACTION_FAILURE_STATUS_FAILED
            && let Some(ref bo) = existing_backoff
        {
            if bo
                .last_rerun_attempt
                .is_some_and(|prev| run_attempt <= prev)
            {
                // Still observing the pre-retry completed run before GitHub updates run_attempt.
                continue;
            }
            if run_attempt <= bo.confirmed_failure_attempt {
                if now >= bo.next_retry_at {
                    retry_runner_acquisition_failure(
                        poller_state,
                        http,
                        config,
                        token,
                        task_id,
                        owner,
                        repo,
                        run.id,
                        run_attempt,
                        Some(bo),
                        now,
                    )
                    .await;
                }
                continue;
            }
        }

        if existing_backoff.is_none() && af_cfg.auto_retry {
            if let Some(prev_attempt) = poller_state.retried_action_run_attempt(task_id, run.id) {
                if run_attempt <= prev_attempt {
                    // Still observing the pre-retry completed run before GitHub updates run_attempt.
                    continue;
                }
            } else if failure_status == ACTION_FAILURE_STATUS_FAILED && run_attempt <= 1 {
                match rerun_failed_workflow_jobs(http, config, token, owner, repo, run.id).await {
                    Ok(()) => {
                        poller_state.record_retried_action_run(task_id, run.id, run_attempt);
                        continue;
                    }
                    Err(err) => {
                        eprintln!(
                            "[pr_poller] failed to re-run GitHub Action run {} for task {task_id}: {err}",
                            run.id
                        );
                        let summary = fetch_failure_summary_or_empty(
                            repo_store,
                            http,
                            project_id,
                            owner,
                            repo,
                            run.id,
                            failure_status,
                            config,
                            task_id,
                        )
                        .await;
                        if is_runner_acquisition_failure(
                            http, config, token, owner, repo, run.id, &summary,
                        )
                        .await
                        {
                            record_runner_acquisition_backoff_step(
                                poller_state,
                                task_id,
                                run.id,
                                run_attempt,
                                None,
                                false,
                                now,
                            );
                        }
                        continue;
                    }
                }
            }
        }

        let summary = fetch_failure_summary_or_empty(
            repo_store,
            http,
            project_id,
            owner,
            repo,
            run.id,
            failure_status,
            config,
            task_id,
        )
        .await;

        if failure_status == ACTION_FAILURE_STATUS_FAILED
            && is_runner_acquisition_failure(http, config, token, owner, repo, run.id, &summary)
                .await
        {
            if let Some(ref bo) = existing_backoff
                && now < bo.next_retry_at
            {
                let mut updated = bo.clone();
                updated.confirmed_failure_attempt = run_attempt;
                poller_state.record_runner_acquisition_backoff(task_id, run.id, updated);
                continue;
            }
            retry_runner_acquisition_failure(
                poller_state,
                http,
                config,
                token,
                task_id,
                owner,
                repo,
                run.id,
                run_attempt,
                existing_backoff.as_ref(),
                now,
            )
            .await;
            continue;
        }

        poller_state.clear_runner_acquisition_backoff(task_id, run.id);

        let workflow_path = run.path.unwrap_or_default().trim().to_string();
        let workflow_name = run
            .name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| {
                workflow_path
                    .rsplit('/')
                    .next()
                    .unwrap_or("Workflow")
                    .to_string()
            });

        let cfg = PrActionFailureStepConfig {
            parent_step_key: parent_step_key.clone(),
            action_failure_run_id: 0,
            github_run_id: run.id,
            run_attempt,
            workflow: workflow_name,
            workflow_path,
            status: failure_status.to_string(),
            step: summary.step,
            logs: summary.logs,
            html_url: run.html_url,
            completed_at: run.updated_at,
        };

        match sink.trigger_pr_action_failure_sub_workflow(task_id, cfg) {
            Ok(true) => {
                poller_state.record_triggered_action_run(task_id, run.id);
            }
            Ok(false) => {}
            Err(err) => {
                eprintln!(
                    "[pr_poller] failed to trigger action failure sub-workflow for task {task_id} run {}: {err}",
                    run.id
                );
            }
        }
    }
}

async fn fetch_reviews(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    pull_number: u64,
) -> Result<Vec<Value>, String> {
    let url = format!(
        "{}/repos/{owner}/{repo}/pulls/{pull_number}/reviews?per_page=100",
        config.base_url()
    );
    let req = github_api_request(http, reqwest::Method::GET, &url, token);
    let resp = send_github_request(http, config, req).await?;
    if !resp.status.is_success() {
        return Err(format!("HTTP {}", resp.status.as_u16()));
    }
    serde_json::from_slice::<Vec<Value>>(&resp.body).map_err(|e| e.to_string())
}

async fn fetch_check_runs(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    token: &str,
    owner: &str,
    repo: &str,
    sha: &str,
    prev_etag: Option<&str>,
) -> Option<(String, Value, Option<String>, Option<SystemTime>)> {
    let url = format!(
        "{}/repos/{owner}/{repo}/commits/{sha}/check-runs?per_page=100",
        config.base_url()
    );
    let mut req = http
        .get(&url)
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, "KlingKrunk")
        .header("X-GitHub-Api-Version", "2022-11-28");

    if let Some(etag) = prev_etag.filter(|s| !s.is_empty()) {
        req = req.header(IF_NONE_MATCH, etag);
    }

    let resp = send_github_request(http, config, req).await.ok()?;
    if let Some(until) = parse_rate_limit_backoff(resp.status, &resp.headers) {
        return Some(("pending".to_string(), Value::Null, None, Some(until)));
    }
    if resp.status == StatusCode::NOT_MODIFIED || !resp.status.is_success() {
        return None;
    }

    let new_etag = header_str(&resp.headers, ETAG);
    let json = serde_json::from_slice::<Value>(&resp.body).ok()?;
    let runs = json
        .get("check_runs")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    Some((summarize_check_runs(&runs), json, new_etag, None))
}

fn canonical_pr_state_for_details(record: &PrStatusRecord) -> String {
    if record.merged || record.pr_state.eq_ignore_ascii_case("merged") {
        "merged".to_string()
    } else if record.pr_state.eq_ignore_ascii_case("closed") {
        "closed".to_string()
    } else if record.draft {
        "draft".to_string()
    } else {
        "open".to_string()
    }
}

fn update_or_build_pr_details_on_check_change(
    existing: Option<github_mcp::PullRequestDetails>,
    record: &PrStatusRecord,
    pull_number: u64,
    checks_json: &Value,
) -> github_mcp::PullRequestDetails {
    let checks_status = poller_ci_to_mcp_checks_status(record.ci_status.as_deref());
    let checks = github_mcp::parse_checks_from_value(checks_json);
    if let Some(mut prev) = existing {
        prev.state = canonical_pr_state_for_details(record);
        prev.checks_status = checks_status;
        if !checks.is_empty() || prev.checks.is_empty() {
            prev.checks = checks;
        }
        return prev;
    }
    github_mcp::PullRequestDetails {
        number: pull_number,
        title: "Pull Request".to_string(),
        url: record.pr_url.clone(),
        state: canonical_pr_state_for_details(record),
        author: None,
        head_ref: None,
        base_ref: None,
        checks_status,
        checks,
        review_status: record
            .review_status
            .clone()
            .unwrap_or_else(|| "none".to_string()),
        approvals_count: 0,
        changes_requested_count: 0,
        reviews: Vec::new(),
        comments_count: 0,
        resolved_comments_count: None,
        review_threads_count: None,
        comments: Vec::new(),
    }
}

fn build_rest_pr_details(
    pr_json: &Value,
    reviews_raw: Option<&[Value]>,
    check_runs_json: Option<&Value>,
    pull_number: u64,
    record: &PrStatusRecord,
    prev_details: Option<github_mcp::PullRequestDetails>,
) -> github_mcp::PullRequestDetails {
    let title = pr_json
        .get("title")
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .or_else(|| prev_details.as_ref().map(|d| d.title.clone()))
        .unwrap_or_else(|| "Pull Request".to_string());
    let url = pr_json
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or(&record.pr_url)
        .to_string();
    let author = pr_json
        .get("user")
        .and_then(|u| u.get("login"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .or_else(|| prev_details.as_ref().and_then(|d| d.author.clone()));
    let head_ref = pr_json
        .get("head")
        .and_then(|h| h.get("ref"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .or_else(|| prev_details.as_ref().and_then(|d| d.head_ref.clone()));
    let base_ref = pr_json
        .get("base")
        .and_then(|b| b.get("ref"))
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .or_else(|| prev_details.as_ref().and_then(|d| d.base_ref.clone()));

    let checks = match check_runs_json {
        Some(json) => github_mcp::parse_checks_from_value(json),
        None => prev_details
            .as_ref()
            .map(|d| d.checks.clone())
            .unwrap_or_default(),
    };
    let checks_status = poller_ci_to_mcp_checks_status(record.ci_status.as_deref());

    let (reviews, review_status, approvals_count, changes_requested_count) = match reviews_raw {
        Some(raw) => {
            let parsed_reviews = github_mcp::parse_reviews_from_value(&Value::Array(raw.to_vec()));
            let agg = github_mcp::aggregate_review_states(
                parsed_reviews
                    .iter()
                    .map(|r| (r.author.as_str(), r.state.as_str())),
                &record.requested_reviewers,
            );
            (
                parsed_reviews,
                agg.status,
                agg.approvals_count,
                agg.changes_requested_count,
            )
        }
        None => (
            prev_details
                .as_ref()
                .map(|d| d.reviews.clone())
                .unwrap_or_default(),
            record
                .review_status
                .clone()
                .unwrap_or_else(|| "none".to_string()),
            prev_details
                .as_ref()
                .map(|d| d.approvals_count)
                .unwrap_or(0),
            prev_details
                .as_ref()
                .map(|d| d.changes_requested_count)
                .unwrap_or(0),
        ),
    };

    let issue_comments = pr_json.get("comments").and_then(|v| v.as_u64());
    let review_comments = pr_json.get("review_comments").and_then(|v| v.as_u64());
    let comments_count = match (issue_comments, review_comments) {
        (Some(a), Some(b)) => (a + b) as usize,
        (Some(a), None) => a as usize,
        (None, Some(b)) => b as usize,
        (None, None) => prev_details.as_ref().map(|d| d.comments_count).unwrap_or(0),
    };

    github_mcp::PullRequestDetails {
        number: pull_number,
        title,
        url,
        state: canonical_pr_state_for_details(record),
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
        resolved_comments_count: prev_details
            .as_ref()
            .and_then(|d| d.resolved_comments_count),
        review_threads_count: prev_details.as_ref().and_then(|d| d.review_threads_count),
        comments: prev_details.map(|d| d.comments).unwrap_or_default(),
    }
}

fn summarize_reviews(reviews: &[Value], requested_reviewers: &[String]) -> String {
    github_mcp::aggregate_review_states(
        reviews.iter().filter_map(|review| {
            let login = review
                .get("user")
                .and_then(|u| u.get("login"))
                .and_then(|v| v.as_str())?;
            let state = review.get("state").and_then(|v| v.as_str())?;
            Some((login, state))
        }),
        requested_reviewers,
    )
    .status
}

fn summarize_check_runs(runs: &[Value]) -> String {
    github_mcp::aggregate_check_outcomes(runs.iter().map(|run| {
        github_mcp::classify_check_run(
            run.get("status").and_then(|v| v.as_str()),
            run.get("conclusion").and_then(|v| v.as_str()),
            github_mcp::CheckRunPolicy::POLLER_SUMMARY,
        )
    }))
    .as_poller_str()
    .to_string()
}

fn snapshot_changed(prev: &PrStatusRecord, next: &PrStatusRecord) -> bool {
    prev.pr_state != next.pr_state
        || prev.merged != next.merged
        || prev.draft != next.draft
        || prev.mergeable != next.mergeable
        || prev.head_sha != next.head_sha
        || prev.review_status != next.review_status
        || prev.ci_status != next.ci_status
        || prev.requested_reviewers != next.requested_reviewers
        || prev.github_updated_at != next.github_updated_at
        || prev.last_error != next.last_error
}

fn persist_and_maybe_emit(
    repo_store: &dyn PrPollerRepo,
    sink: &dyn PrNotificationSink,
    record: &PrStatusRecord,
    emit: bool,
) {
    persist_and_maybe_emit_with_details(repo_store, sink, record, emit, None);
}

fn persist_and_maybe_emit_with_details(
    repo_store: &dyn PrPollerRepo,
    sink: &dyn PrNotificationSink,
    record: &PrStatusRecord,
    emit: bool,
    details: Option<github_mcp::PullRequestDetails>,
) {
    let saved = match repo_store.upsert_pr_status_cache(record) {
        Ok(s) => s,
        Err(err) => {
            eprintln!(
                "[pr_poller] failed to save PR cache for task {}: {err}",
                record.task_id
            );
            return;
        }
    };

    if emit {
        let mut payload = PrUpdatedPayload::from(&saved);
        if let Some(d) = details {
            payload = payload.with_details(d);
        }
        sink.emit_pr_updated(&payload);
    }
}

pub fn is_pr_ready_for_merge(record: &PrStatusRecord) -> bool {
    record.pr_state == "open"
        && !record.merged
        && !record.draft
        && record.mergeable == Some(true)
        && matches!(record.ci_status.as_deref(), Some("success") | Some("none"))
        && matches!(
            record.review_status.as_deref(),
            Some("approved") | Some("none")
        )
        && record.requested_reviewers.is_empty()
}

pub fn is_pr_merged_transition(prev: Option<&PrStatusRecord>, next: &PrStatusRecord) -> bool {
    next.merged && !prev.map(|p| p.merged).unwrap_or(false)
}

fn format_pr_notification_content(
    record: &PrStatusRecord,
    pr_title: Option<&str>,
    status_label: &str,
    notifications_enabled: bool,
    task_summary: Option<String>,
) -> Option<(String, String, String)> {
    if !notifications_enabled {
        return None;
    }

    let (title, subtitle) = match github_mcp::parse_pr_url(&record.pr_url) {
        Some((owner, repo, pull_number)) => (
            format!("PR #{pull_number} {status_label}"),
            format!("{owner}/{repo}"),
        ),
        None => (format!("PR {status_label}"), String::new()),
    };

    let body = pr_title
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or(task_summary)
        .unwrap_or_else(|| record.pr_url.clone());

    Some((title, subtitle, body))
}

#[cfg(test)]
fn build_pr_notification_content_with_conn(
    conn_mutex: &Mutex<rusqlite::Connection>,
    record: &PrStatusRecord,
    pr_title: Option<&str>,
    status_label: &str,
    check_enabled: impl FnOnce(&rusqlite::Connection) -> Result<bool, rusqlite::Error>,
) -> Option<(String, String, String)> {
    let (notifications_enabled, task_summary) = {
        let Ok(conn) = conn_mutex.lock() else {
            return None;
        };
        let enabled = check_enabled(&conn).unwrap_or(true);
        let summary = db::get_task(&conn, record.task_id)
            .ok()
            .flatten()
            .map(|t| format!("{} — {}", t.issue_key, t.issue_summary));
        (enabled, summary)
    };
    format_pr_notification_content(
        record,
        pr_title,
        status_label,
        notifications_enabled,
        task_summary,
    )
}

fn maybe_notify_pr_ready(
    repo_store: &dyn PrPollerRepo,
    sink: &dyn PrNotificationSink,
    prev: Option<&PrStatusRecord>,
    next: &PrStatusRecord,
    pr_title: Option<&str>,
) {
    let was_ready = prev.map(is_pr_ready_for_merge).unwrap_or(false);
    if was_ready || !is_pr_ready_for_merge(next) {
        return;
    }

    let Some((enabled, task_summary)) = repo_store.get_notification_context(next.task_id, false)
    else {
        return;
    };
    let Some((title, subtitle, body)) =
        format_pr_notification_content(next, pr_title, "Ready to Merge", enabled, task_summary)
    else {
        return;
    };

    sink.notify_pr_ready(next.task_id, &title, &subtitle, &body, &next.pr_url);
}

fn maybe_notify_pr_merged(
    repo_store: &dyn PrPollerRepo,
    sink: &dyn PrNotificationSink,
    prev: Option<&PrStatusRecord>,
    next: &PrStatusRecord,
    pr_title: Option<&str>,
) {
    if !is_pr_merged_transition(prev, next) {
        return;
    }

    let Some((enabled, task_summary)) = repo_store.get_notification_context(next.task_id, true)
    else {
        return;
    };
    let Some((title, subtitle, body)) =
        format_pr_notification_content(next, pr_title, "Merged", enabled, task_summary)
    else {
        return;
    };

    sink.notify_pr_merged(next.task_id, &title, &subtitle, &body, &next.pr_url);
}

pub async fn squash_merge_task_pr(
    repo_store: &dyn PrPollerRepo,
    http: &reqwest::Client,
    config: &GithubApiConfig,
    poller: &PrPollerState,
    task_id: i64,
) -> Result<(), String> {
    let task = repo_store
        .get_task(task_id)?
        .ok_or_else(|| format!("Task {task_id} not found"))?;
    let pr_url = task
        .pr_url
        .map(|u| u.trim().to_string())
        .filter(|u| !u.is_empty())
        .ok_or_else(|| "Task has no associated PR URL".to_string())?;
    let project_id = task.project_id;

    let (owner, repo, pull_number) = github_mcp::parse_pr_url(&pr_url)
        .ok_or_else(|| format!("Invalid GitHub PR URL: {pr_url}"))?;

    let token = repo_store
        .get_project_github_token(http, project_id, config)
        .await?
        .ok_or_else(|| "Project has no GitHub account configured".to_string())?;

    let merge_url = format!(
        "{}/repos/{owner}/{repo}/pulls/{pull_number}/merge",
        config.base_url()
    );

    let req = http
        .put(&merge_url)
        .header(AUTHORIZATION, format!("Bearer {token}"))
        .header(ACCEPT, "application/vnd.github+json")
        .header(USER_AGENT, "KlingKrunk")
        .header("X-GitHub-Api-Version", "2022-11-28")
        .json(&serde_json::json!({ "merge_method": "squash" }));

    let resp = send_github_request(http, config, req)
        .await
        .map_err(|e| format!("GitHub merge request failed: {e}"))?;

    let status = resp.status;
    if !status.is_success() {
        let body: Value = serde_json::from_slice(&resp.body).unwrap_or(Value::Null);
        let msg = body
            .get("message")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("GitHub API returned HTTP {}", status.as_u16()));
        if status == StatusCode::UNAUTHORIZED {
            return Err(format!("PR #{pull_number}: HTTP 401 Unauthorized: {msg}"));
        }
        return Err(format!("PR #{pull_number}: {msg}"));
    }

    poller.purge_pr_details(task_id);
    poller.trigger_refresh();
    Ok(())
}

fn save_error_if_changed(
    repo_store: &dyn PrPollerRepo,
    sink: &dyn PrNotificationSink,
    target: &TrackedPrTarget,
    error: String,
) -> bool {
    let mut record = target.cached.clone().unwrap_or_else(|| PrStatusRecord {
        task_id: target.task_id,
        pr_url: target.pr_url.clone(),
        pr_state: "open".to_string(),
        merged: false,
        draft: false,
        mergeable: None,
        head_sha: None,
        review_status: None,
        ci_status: None,
        requested_reviewers: Vec::new(),
        pr_etag: None,
        pr_last_modified: None,
        checks_etag: None,
        github_updated_at: None,
        last_checked_at: None,
        last_error: None,
        updated_at: String::new(),
    });
    let changed = record.last_error.as_deref() != Some(error.as_str());
    record.last_error = Some(error);
    persist_and_maybe_emit(repo_store, sink, &record, changed);
    changed
}

fn header_str(
    headers: &reqwest::header::HeaderMap,
    name: reqwest::header::HeaderName,
) -> Option<String> {
    headers
        .get(name)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn parse_rate_limit_backoff(
    status: StatusCode,
    headers: &reqwest::header::HeaderMap,
) -> Option<SystemTime> {
    parse_rate_limit_backoff_at(status, headers, SystemTime::now())
}

fn parse_rate_limit_backoff_at(
    status: StatusCode,
    headers: &reqwest::header::HeaderMap,
    now: SystemTime,
) -> Option<SystemTime> {
    if (status == StatusCode::TOO_MANY_REQUESTS || status == StatusCode::FORBIDDEN)
        && let Some(retry_after) =
            header_str(headers, RETRY_AFTER).and_then(|s| s.parse::<u64>().ok())
    {
        return Some(now + Duration::from_secs(retry_after.max(5)).min(MAX_RATE_LIMIT_BACKOFF));
    }

    let remaining = headers
        .get("x-ratelimit-remaining")
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok());

    let is_rate_limited_status = status == StatusCode::TOO_MANY_REQUESTS
        || (status == StatusCode::FORBIDDEN && remaining.is_none());

    if remaining == Some(0) || is_rate_limited_status {
        if let Some(reset_epoch) = headers
            .get("x-ratelimit-reset")
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            && let Some(reset_time) = UNIX_EPOCH.checked_add(Duration::from_secs(reset_epoch))
            && reset_time > now
        {
            return Some(reset_time);
        }
        if status == StatusCode::TOO_MANY_REQUESTS {
            return Some(now + Duration::from_secs(60));
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn summarize_reviews_folds_latest_per_reviewer() {
        let reviews = vec![
            json!({ "user": { "login": "alice" }, "state": "APPROVED" }),
            json!({ "user": { "login": "alice" }, "state": "COMMENTED" }),
        ];
        assert_eq!(summarize_reviews(&reviews, &[]), "approved");

        let reviews = vec![
            json!({ "user": { "login": "alice" }, "state": "APPROVED" }),
            json!({ "user": { "login": "bob" }, "state": "CHANGES_REQUESTED" }),
        ];
        assert_eq!(summarize_reviews(&reviews, &[]), "changes_requested");

        let reviews = vec![
            json!({ "user": { "login": "alice" }, "state": "APPROVED" }),
            json!({ "user": { "login": "alice" }, "state": "DISMISSED" }),
        ];
        assert_eq!(
            summarize_reviews(&reviews, &["alice".to_string()]),
            "review_required"
        );
    }

    #[test]
    fn summarize_check_runs_handles_states() {
        assert_eq!(summarize_check_runs(&[]), "none");
        assert_eq!(
            summarize_check_runs(&[
                json!({ "status": "completed", "conclusion": "success" }),
                json!({ "status": "in_progress", "conclusion": null }),
            ]),
            "pending"
        );
        assert_eq!(
            summarize_check_runs(&[
                json!({ "status": "in_progress", "conclusion": null }),
                json!({ "status": "completed", "conclusion": "failure" }),
            ]),
            "failure"
        );
        assert_eq!(
            summarize_check_runs(&[
                json!({ "status": "completed", "conclusion": "success" }),
                json!({ "status": "completed", "conclusion": "neutral" }),
            ]),
            "success"
        );
    }

    #[test]
    fn snapshot_changed_ignores_etag_only_updates() {
        let base = PrStatusRecord {
            task_id: 1,
            pr_url: "https://github.com/org/repo/pull/1".to_string(),
            pr_state: "open".to_string(),
            merged: false,
            draft: false,
            mergeable: Some(true),
            head_sha: Some("abc".to_string()),
            review_status: Some("review_required".to_string()),
            ci_status: Some("pending".to_string()),
            requested_reviewers: vec!["alice".to_string()],
            pr_etag: Some("\"etag-1\"".to_string()),
            pr_last_modified: None,
            checks_etag: None,
            github_updated_at: Some("2026-11-24T10:00:00Z".to_string()),
            last_checked_at: None,
            last_error: None,
            updated_at: String::new(),
        };
        let mut same = base.clone();
        same.pr_etag = Some("\"etag-2\"".to_string());
        assert!(!snapshot_changed(&base, &same));

        let mut changed = base.clone();
        changed.ci_status = Some("success".to_string());
        assert!(snapshot_changed(&base, &changed));
    }

    #[test]
    fn pr_readiness_requires_open_non_draft_mergeable_ci_and_review() {
        let mut record = PrStatusRecord {
            task_id: 1,
            pr_url: "https://github.com/org/repo/pull/42".to_string(),
            pr_state: "open".to_string(),
            merged: false,
            draft: false,
            mergeable: Some(true),
            head_sha: Some("abc".to_string()),
            review_status: Some("approved".to_string()),
            ci_status: Some("success".to_string()),
            requested_reviewers: Vec::new(),
            pr_etag: None,
            pr_last_modified: None,
            checks_etag: None,
            github_updated_at: None,
            last_checked_at: None,
            last_error: None,
            updated_at: String::new(),
        };
        assert!(is_pr_ready_for_merge(&record));

        record.ci_status = Some("none".to_string());
        record.review_status = Some("none".to_string());
        assert!(is_pr_ready_for_merge(&record));

        record.draft = true;
        assert!(!is_pr_ready_for_merge(&record));
        record.draft = false;

        record.mergeable = Some(false);
        assert!(!is_pr_ready_for_merge(&record));
        record.mergeable = None;
        assert!(!is_pr_ready_for_merge(&record));
        record.mergeable = Some(true);

        record.ci_status = Some("pending".to_string());
        assert!(!is_pr_ready_for_merge(&record));
        record.ci_status = Some("failure".to_string());
        assert!(!is_pr_ready_for_merge(&record));
        record.ci_status = Some("success".to_string());

        record.review_status = Some("changes_requested".to_string());
        assert!(!is_pr_ready_for_merge(&record));
        record.review_status = Some("review_required".to_string());
        assert!(!is_pr_ready_for_merge(&record));
        record.review_status = Some("approved".to_string());

        record.requested_reviewers = vec!["alice".to_string()];
        assert!(!is_pr_ready_for_merge(&record));
        record.requested_reviewers.clear();

        record.merged = true;
        assert!(!is_pr_ready_for_merge(&record));
    }

    #[test]
    fn pr_merged_transition_only_fires_when_newly_merged() {
        let open_record = PrStatusRecord {
            task_id: 1,
            pr_url: "https://github.com/org/repo/pull/42".to_string(),
            pr_state: "open".to_string(),
            merged: false,
            draft: false,
            mergeable: Some(true),
            head_sha: Some("abc".to_string()),
            review_status: Some("approved".to_string()),
            ci_status: Some("success".to_string()),
            requested_reviewers: Vec::new(),
            pr_etag: None,
            pr_last_modified: None,
            checks_etag: None,
            github_updated_at: None,
            last_checked_at: None,
            last_error: None,
            updated_at: String::new(),
        };
        let mut merged_record = open_record.clone();
        merged_record.pr_state = "merged".to_string();
        merged_record.merged = true;

        assert!(!is_pr_merged_transition(None, &open_record));
        assert!(!is_pr_merged_transition(Some(&open_record), &open_record));
        assert!(is_pr_merged_transition(None, &merged_record));
        assert!(is_pr_merged_transition(Some(&open_record), &merged_record));
        assert!(!is_pr_merged_transition(
            Some(&merged_record),
            &merged_record
        ));
    }

    fn make_record() -> PrStatusRecord {
        PrStatusRecord {
            task_id: 1,
            pr_url: "https://github.com/org/repo/pull/42".to_string(),
            pr_state: "open".to_string(),
            merged: false,
            draft: false,
            mergeable: Some(true),
            head_sha: Some("abc".to_string()),
            review_status: Some("approved".to_string()),
            ci_status: Some("success".to_string()),
            requested_reviewers: Vec::new(),
            pr_etag: None,
            pr_last_modified: None,
            checks_etag: None,
            github_updated_at: None,
            last_checked_at: None,
            last_error: None,
            updated_at: String::new(),
        }
    }

    #[test]
    fn parse_rate_limit_backoff_retry_after_clamps_floor_and_cap() {
        use reqwest::header::{HeaderMap, HeaderValue, RETRY_AFTER};

        let now = UNIX_EPOCH + Duration::from_secs(1_700_000_000);

        let mut h_zero = HeaderMap::new();
        h_zero.insert(RETRY_AFTER, HeaderValue::from_static("0"));
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::TOO_MANY_REQUESTS, &h_zero, now),
            Some(now + Duration::from_secs(5))
        );

        let mut h_small = HeaderMap::new();
        h_small.insert(RETRY_AFTER, HeaderValue::from_static("2"));
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::FORBIDDEN, &h_small, now),
            Some(now + Duration::from_secs(5))
        );

        let mut h_mid = HeaderMap::new();
        h_mid.insert(RETRY_AFTER, HeaderValue::from_static(" 45 "));
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::TOO_MANY_REQUESTS, &h_mid, now),
            Some(now + Duration::from_secs(45))
        );

        let mut h_huge = HeaderMap::new();
        h_huge.insert(RETRY_AFTER, HeaderValue::from_static("3600"));
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::FORBIDDEN, &h_huge, now),
            Some(now + Duration::from_secs(900))
        );

        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::OK, &h_mid, now),
            None
        );
    }

    #[test]
    fn parse_rate_limit_backoff_handles_mixed_case_headers_and_remaining_zero() {
        use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

        let now_secs = 1_700_000_000u64;
        let now = UNIX_EPOCH + Duration::from_secs(now_secs);
        let reset_secs = now_secs + 180;

        let mut h_zero = HeaderMap::new();
        h_zero.insert(
            HeaderName::from_static("x-ratelimit-remaining"),
            HeaderValue::from_static("0"),
        );
        h_zero.insert(
            HeaderName::from_static("x-ratelimit-reset"),
            HeaderValue::from_str(&reset_secs.to_string()).unwrap(),
        );
        // HeaderMap preserves case-insensitive lookup even if inserted with mixed-case name
        let mut h_mixed = HeaderMap::new();
        h_mixed.insert(
            HeaderName::from_bytes(b"X-RateLimit-Remaining").unwrap(),
            HeaderValue::from_static("0"),
        );
        h_mixed.insert(
            HeaderName::from_bytes(b"X-RateLimit-Reset").unwrap(),
            HeaderValue::from_str(&reset_secs.to_string()).unwrap(),
        );

        for headers in [&h_zero, &h_mixed] {
            for status in [
                StatusCode::OK,
                StatusCode::FORBIDDEN,
                StatusCode::TOO_MANY_REQUESTS,
            ] {
                assert_eq!(
                    parse_rate_limit_backoff_at(status, headers, now),
                    Some(UNIX_EPOCH + Duration::from_secs(reset_secs))
                );
            }
        }

        let mut h_nonzero = HeaderMap::new();
        h_nonzero.insert(
            HeaderName::from_static("x-ratelimit-remaining"),
            HeaderValue::from_static("10"),
        );
        h_nonzero.insert(
            HeaderName::from_static("x-ratelimit-reset"),
            HeaderValue::from_str(&reset_secs.to_string()).unwrap(),
        );
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::OK, &h_nonzero, now),
            None
        );
    }

    #[test]
    fn parse_rate_limit_backoff_handles_past_reset_and_429_fallback() {
        use reqwest::header::{HeaderMap, HeaderName, HeaderValue, RETRY_AFTER};

        let now_secs = 1_700_000_000u64;
        let now = UNIX_EPOCH + Duration::from_secs(now_secs);

        for reset_val in ["0", &(now_secs - 60).to_string()] {
            let mut h = HeaderMap::new();
            h.insert(
                HeaderName::from_static("x-ratelimit-remaining"),
                HeaderValue::from_static("0"),
            );
            h.insert(
                HeaderName::from_static("x-ratelimit-reset"),
                HeaderValue::from_str(reset_val).unwrap(),
            );
            assert_eq!(parse_rate_limit_backoff_at(StatusCode::OK, &h, now), None);
            assert_eq!(
                parse_rate_limit_backoff_at(StatusCode::FORBIDDEN, &h, now),
                None
            );
            assert_eq!(
                parse_rate_limit_backoff_at(StatusCode::TOO_MANY_REQUESTS, &h, now),
                Some(now + Duration::from_secs(60))
            );
        }

        let mut h_date = HeaderMap::new();
        h_date.insert(
            RETRY_AFTER,
            HeaderValue::from_static("Wed, 21 Oct 2015 07:28:00 GMT"),
        );
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::TOO_MANY_REQUESTS, &h_date, now),
            Some(now + Duration::from_secs(60))
        );
    }

    #[test]
    fn parse_rate_limit_backoff_ignores_403_with_nonzero_remaining_and_overflow_reset() {
        use reqwest::header::{HeaderMap, HeaderName, HeaderValue};

        let now_secs = 1_700_000_000u64;
        let now = UNIX_EPOCH + Duration::from_secs(now_secs);
        let future_reset = (now_secs + 300).to_string();

        // 403 permission/SSO error with plenty of remaining quota should NOT sleep
        let mut h_perm_403 = HeaderMap::new();
        h_perm_403.insert(
            HeaderName::from_static("x-ratelimit-remaining"),
            HeaderValue::from_static("4999"),
        );
        h_perm_403.insert(
            HeaderName::from_static("x-ratelimit-reset"),
            HeaderValue::from_str(&future_reset).unwrap(),
        );
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::FORBIDDEN, &h_perm_403, now),
            None
        );

        // 403 with omitted x-ratelimit-remaining and future x-ratelimit-reset still backs off
        let mut h_omitted_remaining = HeaderMap::new();
        h_omitted_remaining.insert(
            HeaderName::from_static("x-ratelimit-reset"),
            HeaderValue::from_str(&future_reset).unwrap(),
        );
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::FORBIDDEN, &h_omitted_remaining, now),
            Some(UNIX_EPOCH + Duration::from_secs(now_secs + 300))
        );

        // Huge x-ratelimit-reset (u64::MAX) must not panic on SystemTime addition
        let mut h_overflow = HeaderMap::new();
        h_overflow.insert(
            HeaderName::from_static("x-ratelimit-remaining"),
            HeaderValue::from_static("0"),
        );
        h_overflow.insert(
            HeaderName::from_static("x-ratelimit-reset"),
            HeaderValue::from_str(&u64::MAX.to_string()).unwrap(),
        );
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::OK, &h_overflow, now),
            None
        );
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::FORBIDDEN, &h_overflow, now),
            None
        );
        assert_eq!(
            parse_rate_limit_backoff_at(StatusCode::TOO_MANY_REQUESTS, &h_overflow, now),
            Some(now + Duration::from_secs(60))
        );
    }

    #[test]
    fn summarize_reviews_handles_empty_malformed_case_and_state_overrides() {
        assert_eq!(summarize_reviews(&[], &[]), "none");
        assert_eq!(
            summarize_reviews(&[], &["bob".to_string()]),
            "review_required"
        );

        let reviews = vec![
            json!({ "user": null, "state": "CHANGES_REQUESTED" }),
            json!({ "user": { "id": 1 }, "state": "CHANGES_REQUESTED" }),
            json!({ "user": { "login": "ghost" } }),
            json!({ "user": { "login": "ghost" }, "state": 123 }),
            json!({ "user": { "login": "alice" }, "state": "changes_requested" }),
            json!({ "user": { "login": "alice" }, "state": "approved" }),
            json!({ "user": { "login": "alice" }, "state": "PENDING" }),
        ];
        assert_eq!(summarize_reviews(&reviews, &[]), "approved");

        let override_back = vec![
            json!({ "user": { "login": "alice" }, "state": "APPROVED" }),
            json!({ "user": { "login": "alice" }, "state": "CHANGES_REQUESTED" }),
        ];
        assert_eq!(summarize_reviews(&override_back, &[]), "changes_requested");

        let dismissed_blocker = vec![
            json!({ "user": { "login": "bob" }, "state": "APPROVED" }),
            json!({ "user": { "login": "alice" }, "state": "CHANGES_REQUESTED" }),
            json!({ "user": { "login": "alice" }, "state": "DISMISSED" }),
        ];
        assert_eq!(summarize_reviews(&dismissed_blocker, &[]), "approved");
    }

    #[test]
    fn summarize_check_runs_covers_all_conclusions_and_pending_statuses() {
        for failure in [
            "timed_out",
            "action_required",
            "cancelled",
            "startup_failure",
            "FAILURE",
        ] {
            assert_eq!(
                summarize_check_runs(&[json!({ "status": "completed", "conclusion": failure })]),
                "failure",
                "expected failure for conclusion {failure}"
            );
        }

        for pending in ["queued", "waiting", "requested", "pending"] {
            assert_eq!(
                summarize_check_runs(&[json!({ "status": pending, "conclusion": null })]),
                "pending",
                "expected pending for status {pending}"
            );
        }
        assert_eq!(
            summarize_check_runs(&[json!({ "conclusion": "success" })]),
            "pending"
        );

        assert_eq!(
            summarize_check_runs(&[
                json!({ "status": "completed", "conclusion": "skipped" }),
                json!({ "status": "completed", "conclusion": "stale" }),
                json!({ "status": "completed", "conclusion": null }),
            ]),
            "success"
        );

        // Precedence: failure > pending > success
        assert_eq!(
            summarize_check_runs(&[
                json!({ "status": "completed", "conclusion": "success" }),
                json!({ "status": "queued", "conclusion": null }),
                json!({ "status": "completed", "conclusion": "timed_out" }),
            ]),
            "failure"
        );
    }

    #[test]
    fn snapshot_changed_checks_all_semantic_fields_and_ignores_cache_metadata() {
        let base = make_record();

        // Non-semantic cache metadata changes must not trigger snapshot_changed
        let mut meta = base.clone();
        meta.pr_last_modified = Some("Mon, 01 Jan 2026 00:00:00 GMT".to_string());
        meta.checks_etag = Some("\"chk-1\"".to_string());
        meta.last_checked_at = Some("2026-11-28T00:00:00Z".to_string());
        meta.updated_at = "2026-11-28T00:00:00Z".to_string();
        assert!(!snapshot_changed(&base, &meta));

        // Each semantic field mutation must return true
        let mut s = base.clone();
        s.pr_state = "closed".to_string();
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.merged = true;
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.draft = true;
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.mergeable = Some(false);
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.head_sha = Some("def".to_string());
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.review_status = Some("changes_requested".to_string());
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.ci_status = Some("failure".to_string());
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.requested_reviewers = vec!["bob".to_string()];
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.github_updated_at = Some("2026-11-28T01:00:00Z".to_string());
        assert!(snapshot_changed(&base, &s));

        let mut s = base.clone();
        s.last_error = Some("rate limit".to_string());
        assert!(snapshot_changed(&base, &s));
    }

    #[test]
    fn is_pr_ready_for_merge_rejects_closed_and_missing_status_fields() {
        let mut rec = make_record();
        rec.pr_state = "closed".to_string();
        assert!(!is_pr_ready_for_merge(&rec));

        rec.pr_state = "merged".to_string();
        assert!(!is_pr_ready_for_merge(&rec));

        rec.pr_state = "open".to_string();
        rec.ci_status = None;
        assert!(!is_pr_ready_for_merge(&rec));

        rec.ci_status = Some("unknown".to_string());
        assert!(!is_pr_ready_for_merge(&rec));

        rec.ci_status = Some("success".to_string());
        rec.review_status = None;
        assert!(!is_pr_ready_for_merge(&rec));

        rec.review_status = Some("commented".to_string());
        assert!(!is_pr_ready_for_merge(&rec));
    }

    #[test]
    fn is_pr_merged_transition_handles_closed_and_reopened_edges() {
        let mut closed_unmerged = make_record();
        closed_unmerged.pr_state = "closed".to_string();
        closed_unmerged.merged = false;

        let mut merged = make_record();
        merged.pr_state = "merged".to_string();
        merged.merged = true;

        let open_unmerged = make_record();

        assert!(is_pr_merged_transition(Some(&closed_unmerged), &merged));
        assert!(!is_pr_merged_transition(Some(&merged), &open_unmerged));
    }

    #[test]
    fn build_pr_notification_content_handles_toggles_fallbacks_and_urls() {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();

        let tmp = crate::test_support::tempdir().unwrap();
        let proj_dir = tmp.path().join("proj");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let proj = db::add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        let task = db::create_task(
            &conn,
            &db::NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("org/repo"),
                issue_key: "GH-42",
                issue_summary: "Fix polling",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-42",
                worktree_path: "/tmp/gh-42",
                additional_context: None,
            },
        )
        .unwrap();

        let conn_mutex = Mutex::new(conn);
        let mut rec = make_record();
        rec.task_id = task.id;

        // Disabled check returns None
        assert_eq!(
            build_pr_notification_content_with_conn(
                &conn_mutex,
                &rec,
                Some("Title"),
                "Merged",
                |_| Ok(false)
            ),
            None
        );

        // Error in check_enabled defaults to enabled
        let from_err = build_pr_notification_content_with_conn(
            &conn_mutex,
            &rec,
            Some("  Trimmed PR Title  "),
            "Ready to Merge",
            |_| Err(rusqlite::Error::InvalidQuery),
        )
        .unwrap();
        assert_eq!(
            from_err,
            (
                "PR #42 Ready to Merge".to_string(),
                "org/repo".to_string(),
                "Trimmed PR Title".to_string(),
            )
        );

        // Blank pr_title falls back to "{issue_key} — {issue_summary}"
        let fallback_task = build_pr_notification_content_with_conn(
            &conn_mutex,
            &rec,
            Some("   "),
            "Merged",
            |_| Ok(true),
        )
        .unwrap();
        assert_eq!(
            fallback_task,
            (
                "PR #42 Merged".to_string(),
                "org/repo".to_string(),
                "GH-42 — Fix polling".to_string(),
            )
        );

        // Missing task + invalid PR URL falls back to pr_url body and generic title
        let mut missing_rec = make_record();
        missing_rec.task_id = 9999;
        missing_rec.pr_url = "https://example.com/not-a-github-pr".to_string();
        let fallback_url = build_pr_notification_content_with_conn(
            &conn_mutex,
            &missing_rec,
            None,
            "Merged",
            |_| Ok(true),
        )
        .unwrap();
        assert_eq!(
            fallback_url,
            (
                "PR Merged".to_string(),
                String::new(),
                "https://example.com/not-a-github-pr".to_string(),
            )
        );
    }

    #[test]
    fn header_str_trims_and_rejects_empty_missing_and_invalid_utf8() {
        use reqwest::header::{ETAG, HeaderMap, HeaderName, HeaderValue};

        let mut headers = HeaderMap::new();
        headers.insert(ETAG, HeaderValue::from_static("  \"v1\"  "));
        headers.insert(
            HeaderName::from_static("x-empty"),
            HeaderValue::from_static(""),
        );
        headers.insert(
            HeaderName::from_static("x-spaces"),
            HeaderValue::from_static("   \t "),
        );
        headers.insert(
            HeaderName::from_static("x-bad-utf8"),
            HeaderValue::from_bytes(b"\xff\xfe").unwrap(),
        );

        assert_eq!(header_str(&headers, ETAG).as_deref(), Some("\"v1\""));
        assert_eq!(
            header_str(&headers, HeaderName::from_static("x-empty")),
            None
        );
        assert_eq!(
            header_str(&headers, HeaderName::from_static("x-spaces")),
            None
        );
        assert_eq!(
            header_str(&headers, HeaderName::from_static("x-missing")),
            None
        );
        assert_eq!(
            header_str(&headers, HeaderName::from_static("x-bad-utf8")),
            None
        );
    }

    #[test]
    fn system_time_to_ms_handles_epoch_future_and_pre_epoch() {
        assert_eq!(system_time_to_ms(UNIX_EPOCH), Some(0));
        assert_eq!(
            system_time_to_ms(UNIX_EPOCH + Duration::from_millis(1234)),
            Some(1234)
        );
        assert_eq!(system_time_to_ms(UNIX_EPOCH - Duration::from_secs(1)), None);
    }

    #[test]
    fn payload_conversions_and_serde_casing_match_frontend_contracts() {
        let state = PrPollerState::new();
        let status = state.current_status();
        assert_eq!(status.status, "idle");
        assert_eq!(status.completed, 0);
        assert_eq!(status.total, 0);
        assert_eq!(status.last_polled_at_ms, None);
        assert_eq!(status.rate_limited_until_ms, None);

        let status_json = serde_json::to_value(&status).unwrap();
        let status_obj = status_json.as_object().unwrap();
        assert!(status_obj.contains_key("lastPolledAtMs"));
        assert!(status_obj.contains_key("rateLimitedUntilMs"));
        assert!(!status_obj.contains_key("last_polled_at_ms"));

        let mut rec = make_record();
        rec.requested_reviewers = vec!["alice".to_string(), "bob".to_string()];
        rec.github_updated_at = Some("2026-11-28T09:00:00Z".to_string());
        rec.last_error = Some("temporary".to_string());
        let updated = PrUpdatedPayload::from(&rec);
        let updated_json = serde_json::to_value(&updated).unwrap();
        assert_eq!(updated_json["task_id"], 1);
        assert_eq!(updated_json["pr_url"], rec.pr_url);
        assert_eq!(updated_json["pr_state"], "open");
        assert_eq!(updated_json["merged"], false);
        assert_eq!(updated_json["draft"], false);
        assert_eq!(updated_json["mergeable"], true);
        assert_eq!(updated_json["head_sha"], "abc");
        assert_eq!(updated_json["review_status"], "approved");
        assert_eq!(updated_json["ci_status"], "success");
        assert_eq!(updated_json["requested_reviewers"], json!(["alice", "bob"]));
        assert_eq!(updated_json["github_updated_at"], "2026-11-28T09:00:00Z");
        assert_eq!(updated_json["last_error"], "temporary");
    }

    #[derive(Clone)]
    struct RecordedNotification {
        title: String,
    }

    #[derive(Default)]
    struct FakePrNotificationSink {
        poll_statuses: Mutex<Vec<PrPollStatusPayload>>,
        pr_updates: Mutex<Vec<PrUpdatedPayload>>,
        ready_notifications: Mutex<Vec<RecordedNotification>>,
        merged_notifications: Mutex<Vec<RecordedNotification>>,
    }

    impl PrNotificationSink for FakePrNotificationSink {
        fn emit_poll_status(&self, payload: &PrPollStatusPayload) {
            self.poll_statuses.lock().unwrap().push(payload.clone());
        }

        fn emit_pr_updated(&self, payload: &PrUpdatedPayload) {
            self.pr_updates.lock().unwrap().push(payload.clone());
        }

        fn notify_pr_ready(
            &self,
            _task_id: i64,
            title: &str,
            _subtitle: &str,
            _body: &str,
            _pr_url: &str,
        ) {
            self.ready_notifications
                .lock()
                .unwrap()
                .push(RecordedNotification {
                    title: title.to_string(),
                });
        }

        fn notify_pr_merged(
            &self,
            _task_id: i64,
            title: &str,
            _subtitle: &str,
            _body: &str,
            _pr_url: &str,
        ) {
            self.merged_notifications
                .lock()
                .unwrap()
                .push(RecordedNotification {
                    title: title.to_string(),
                });
        }
    }

    fn seed_poller_repo_with_task(
        pr_url: &str,
    ) -> (
        crate::test_support::TempDir,
        Arc<Mutex<rusqlite::Connection>>,
        i64,
    ) {
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let tmp = crate::test_support::tempdir().unwrap();
        let proj_dir = tmp.path().join("proj");
        std::fs::create_dir_all(&proj_dir).unwrap();
        let proj = db::add_project(&conn, proj_dir.to_str().unwrap()).unwrap();
        db::upsert_connector(
            &conn,
            &db::ConnectorRecord {
                id: "gh-test-1".to_string(),
                provider: "github".to_string(),
                endpoint: "https://api.github.com".to_string(),
                client_id: None,
                client_secret: None,
                access_token: Some("gho_test_token".to_string()),
                refresh_token: None,
                token_expires_at: None,
                scope: Some("repo".to_string()),
                account_name: Some("octocat".to_string()),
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
            },
        )
        .unwrap();
        db::set_project_github_connector(&conn, proj.id, Some("gh-test-1")).unwrap();
        let task = db::create_task(
            &conn,
            &db::NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("org/repo"),
                issue_key: "GH-42",
                issue_summary: "Fix polling",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-42",
                worktree_path: "/tmp/gh-42",
                additional_context: None,
            },
        )
        .unwrap();
        db::update_task_pr_url(&conn, task.id, pr_url).unwrap();
        (tmp, Arc::new(Mutex::new(conn)), task.id)
    }

    fn json_response(
        status: StatusCode,
        headers: Vec<(&str, &str)>,
        body: Value,
    ) -> LocalHttpResponse {
        let mut header_map = HeaderMap::new();
        for (k, v) in headers {
            header_map.insert(
                reqwest::header::HeaderName::from_bytes(k.as_bytes()).unwrap(),
                reqwest::header::HeaderValue::from_str(v).unwrap(),
            );
        }
        LocalHttpResponse {
            status,
            headers: header_map,
            body: serde_json::to_vec(&body).unwrap(),
        }
    }

    fn empty_response(status: StatusCode, headers: Vec<(&str, &str)>) -> LocalHttpResponse {
        let mut header_map = HeaderMap::new();
        for (k, v) in headers {
            header_map.insert(
                reqwest::header::HeaderName::from_bytes(k.as_bytes()).unwrap(),
                reqwest::header::HeaderValue::from_str(v).unwrap(),
            );
        }
        LocalHttpResponse {
            status,
            headers: header_map,
            body: Vec::new(),
        }
    }

    #[test]
    fn poll_cycle_state_machine_200_etag_304_pending_to_ready_to_merged() {
        let (_tmp, conn, task_id) =
            seed_poller_repo_with_task("https://github.com/org/repo/pull/42");
        let repo = SqlitePrPollerRepo(Arc::clone(&conn));
        let sink = FakePrNotificationSink::default();
        let poller = PrPollerState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();

        let cycle = Arc::new(Mutex::new(1usize));
        let seen_requests = Arc::new(Mutex::new(
            Vec::<(String, Option<String>, Option<String>)>::new(),
        ));

        let cycle_c = Arc::clone(&cycle);
        let reqs_c = Arc::clone(&seen_requests);
        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local/",
            Arc::new(move |req| {
                let url = req.url().to_string();
                let if_none_match = req
                    .headers()
                    .get(IF_NONE_MATCH)
                    .and_then(|v| v.to_str().ok())
                    .map(ToString::to_string);
                let if_mod_since = req
                    .headers()
                    .get(IF_MODIFIED_SINCE)
                    .and_then(|v| v.to_str().ok())
                    .map(ToString::to_string);
                assert_eq!(
                    req.headers()
                        .get(AUTHORIZATION)
                        .and_then(|v| v.to_str().ok()),
                    Some("Bearer gho_test_token")
                );
                reqs_c
                    .lock()
                    .unwrap()
                    .push((url, if_none_match, if_mod_since));

                let c = *cycle_c.lock().unwrap();
                match (c, req.url().path()) {
                    (1, "/repos/org/repo/pulls/42") => Ok(json_response(
                        StatusCode::OK,
                        vec![
                            ("etag", "\"pr-v1\""),
                            ("last-modified", "Sat, 28 Nov 2026 10:00:00 GMT"),
                        ],
                        json!({
                            "state": "open",
                            "merged": false,
                            "title": "Fix PR poller",
                            "draft": false,
                            "mergeable": true,
                            "head": { "sha": "sha-1" },
                            "updated_at": "2026-11-28T10:00:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    (1, "/repos/org/repo/pulls/42/reviews") => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!([{ "user": { "login": "alice" }, "state": "APPROVED" }]),
                    )),
                    (1, "/repos/org/repo/commits/sha-1/check-runs") => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"chk-v1\"")],
                        json!({ "check_runs": [{ "status": "in_progress", "conclusion": null }] }),
                    )),
                    (2, "/repos/org/repo/pulls/42") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    (2, "/repos/org/repo/commits/sha-1/check-runs") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    (3, "/repos/org/repo/pulls/42") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    (3, "/repos/org/repo/commits/sha-1/check-runs") => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"chk-v2\"")],
                        json!({ "check_runs": [{ "status": "completed", "conclusion": "success" }] }),
                    )),
                    (4, "/repos/org/repo/pulls/42") => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"pr-v2\"")],
                        json!({
                            "state": "open",
                            "merged": false,
                            "title": "Fix PR poller",
                            "draft": false,
                            "mergeable": true,
                            "head": { "sha": "sha-1" },
                            "updated_at": "2026-11-28T10:00:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    (4, "/repos/org/repo/pulls/42/reviews") => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!([{ "user": { "login": "alice" }, "state": "APPROVED" }]),
                    )),
                    (4, "/repos/org/repo/commits/sha-1/check-runs") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    (5, "/repos/org/repo/pulls/42") => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"pr-v3\"")],
                        json!({
                            "state": "closed",
                            "merged": true,
                            "title": "Fix PR poller",
                            "draft": false,
                            "mergeable": null,
                            "head": { "sha": "sha-1" },
                            "updated_at": "2026-11-28T10:05:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    (5, "/repos/org/repo/pulls/42/reviews") => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!([{ "user": { "login": "alice" }, "state": "APPROVED" }]),
                    )),
                    (5, "/repos/org/repo/commits/sha-1/check-runs") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    other => panic!(
                        "unexpected mock request: cycle={} path={}",
                        other.0, other.1
                    ),
                }
            }),
        );

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let mut last_polled_at_ms = None;

        rt.block_on(async {
            // Cycle 1: 200 OK with pending CI -> emits pr-updated, caches ETags, no desktop notif
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 1);
            assert_eq!(
                sink.pr_updates.lock().unwrap()[0].ci_status.as_deref(),
                Some("pending")
            );
            assert!(sink.ready_notifications.lock().unwrap().is_empty());
            {
                let statuses = sink.poll_statuses.lock().unwrap();
                assert_eq!(statuses.len(), 3);
                assert_eq!(
                    (
                        statuses[0].status.as_str(),
                        statuses[0].completed,
                        statuses[0].total
                    ),
                    ("polling", 0, 1)
                );
                assert_eq!(
                    (
                        statuses[1].status.as_str(),
                        statuses[1].completed,
                        statuses[1].total
                    ),
                    ("polling", 1, 1)
                );
                assert_eq!(
                    (
                        statuses[2].status.as_str(),
                        statuses[2].completed,
                        statuses[2].total
                    ),
                    ("idle", 1, 1)
                );
            }
            {
                let c_guard = conn.lock().unwrap();
                let cached = db::get_pr_status(&c_guard, task_id).unwrap().unwrap();
                assert_eq!(cached.pr_etag.as_deref(), Some("\"pr-v1\""));
                assert_eq!(cached.checks_etag.as_deref(), Some("\"chk-v1\""));
            }

            // Cycle 2: 304 Not Modified on PR + 304 on pending check-runs -> no duplicate emit
            *cycle.lock().unwrap() = 2;
            seen_requests.lock().unwrap().clear();
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            {
                let reqs = seen_requests.lock().unwrap();
                assert_eq!(reqs.len(), 2);
                assert_eq!(
                    reqs[0].0,
                    "http://mock.github.local/repos/org/repo/pulls/42"
                );
                assert_eq!(reqs[0].1.as_deref(), Some("\"pr-v1\""));
                assert_eq!(reqs[0].2.as_deref(), Some("Sat, 28 Nov 2026 10:00:00 GMT"));
                assert_eq!(
                    reqs[1].0,
                    "http://mock.github.local/repos/org/repo/commits/sha-1/check-runs?per_page=100"
                );
                assert_eq!(reqs[1].1.as_deref(), Some("\"chk-v1\""));
            }
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 1);
            assert!(sink.ready_notifications.lock().unwrap().is_empty());

            // Cycle 3: 304 on PR + 200 on check-runs (success) -> emits pr-updated + ready notification
            *cycle.lock().unwrap() = 3;
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 2);
            assert_eq!(
                sink.pr_updates.lock().unwrap()[1].ci_status.as_deref(),
                Some("success")
            );
            assert_eq!(sink.ready_notifications.lock().unwrap().len(), 1);
            assert_eq!(
                sink.ready_notifications.lock().unwrap()[0].title,
                "PR #42 Ready to Merge"
            );
            {
                let c_guard = conn.lock().unwrap();
                let cached = db::get_pr_status(&c_guard, task_id).unwrap().unwrap();
                assert_eq!(cached.checks_etag.as_deref(), Some("\"chk-v2\""));
            }

            // Cycle 4: still ready -> was_ready prevents duplicate ready notification
            *cycle.lock().unwrap() = 4;
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.ready_notifications.lock().unwrap().len(), 1);

            // Cycle 5: merged -> emits merged update + merged notification
            *cycle.lock().unwrap() = 5;
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            {
                let updates = sink.pr_updates.lock().unwrap();
                let last = updates.last().unwrap();
                assert!(last.merged);
                assert_eq!(last.pr_state, "merged");
            }
            assert_eq!(sink.merged_notifications.lock().unwrap().len(), 1);
            assert_eq!(
                sink.merged_notifications.lock().unwrap()[0].title,
                "PR #42 Merged"
            );

            // Cycle 6: merged PR is excluded from tracked open PRs -> 0 HTTP requests
            *cycle.lock().unwrap() = 6;
            seen_requests.lock().unwrap().clear();
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert!(seen_requests.lock().unwrap().is_empty());
            assert_eq!(poller.current_status().total, 0);
            assert_eq!(poller.current_status().status, "idle");
        });
    }

    #[test]
    fn poll_cycle_403_and_429_backoff_and_permission_403_handling() {
        let (_tmp, conn, task_id) =
            seed_poller_repo_with_task("https://github.com/org/repo/pull/42");
        let repo = SqlitePrPollerRepo(Arc::clone(&conn));
        let sink = FakePrNotificationSink::default();
        let poller = PrPollerState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let mode = Arc::new(Mutex::new("429_retry_after"));
        let mode_c = Arc::clone(&mode);

        let future_reset = (SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs()
            + 300)
            .to_string();

        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local",
            Arc::new(move |req| {
                let m = *mode_c.lock().unwrap();
                match (m, req.url().path()) {
                    ("429_retry_after", "/repos/org/repo/pulls/42") => Ok(empty_response(
                        StatusCode::TOO_MANY_REQUESTS,
                        vec![("retry-after", "12")],
                    )),
                    ("304_pr_429_checks", "/repos/org/repo/pulls/42") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    ("304_pr_429_checks", "/repos/org/repo/commits/sha-1/check-runs") => Ok(
                        empty_response(StatusCode::TOO_MANY_REQUESTS, vec![("retry-after", "20")]),
                    ),
                    ("403_zero_remaining", "/repos/org/repo/pulls/42") => Ok(empty_response(
                        StatusCode::FORBIDDEN,
                        vec![
                            ("x-ratelimit-remaining", "0"),
                            ("x-ratelimit-reset", &future_reset),
                        ],
                    )),
                    ("403_permission", "/repos/org/repo/pulls/42") => Ok(empty_response(
                        StatusCode::FORBIDDEN,
                        vec![("x-ratelimit-remaining", "4999")],
                    )),
                    other => panic!("unexpected mode/path: {:?}", other),
                }
            }),
        );

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let mut last_polled_at_ms = None;

        rt.block_on(async {
            // 429 Retry-After: 12 -> backoff ~12s, no last_error persisted
            let until = poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled_at_ms,
                Duration::ZERO,
            )
            .await
            .expect("expected backoff on 429");
            assert!(until > SystemTime::now());
            assert!(sink.pr_updates.lock().unwrap().is_empty());

            // Seed cached pending checks, then 304 on PR + 429 on check-runs -> propagates backoff
            {
                let c_guard = conn.lock().unwrap();
                let mut rec = make_record();
                rec.task_id = task_id;
                rec.head_sha = Some("sha-1".to_string());
                rec.ci_status = Some("pending".to_string());
                db::upsert_pr_status_cache(&c_guard, &rec).unwrap();
            }
            *mode.lock().unwrap() = "304_pr_429_checks";
            let until2 = poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled_at_ms,
                Duration::ZERO,
            )
            .await
            .expect("expected backoff from check-runs 429");
            assert!(until2 > SystemTime::now());

            // 403 with x-ratelimit-remaining: 0 -> returns reset backoff
            *mode.lock().unwrap() = "403_zero_remaining";
            let until3 = poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled_at_ms,
                Duration::ZERO,
            )
            .await
            .expect("expected backoff on 403 remaining=0");
            assert!(until3 > SystemTime::now());

            // 403 permission error (remaining=4999) -> returns None, persists last_error, emits once
            *mode.lock().unwrap() = "403_permission";
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 1);
            assert_eq!(
                sink.pr_updates.lock().unwrap()[0].last_error.as_deref(),
                Some("GitHub API returned HTTP 403")
            );
            // Repeat 403 permission error -> deduped (still 1 emit)
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 1);
        });
    }

    #[test]
    fn squash_merge_task_pr_uses_configured_base_url_and_triggers_refresh() {
        let (_tmp, conn, task_id) =
            seed_poller_repo_with_task("https://github.com/org/repo/pull/42");
        let repo = SqlitePrPollerRepo(Arc::clone(&conn));
        let poller = PrPollerState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let fail_merge = Arc::new(Mutex::new(false));
        let fail_merge_c = Arc::clone(&fail_merge);
        let captured = Arc::new(Mutex::new(Vec::<(String, String, Value)>::new()));
        let captured_c = Arc::clone(&captured);

        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local/",
            Arc::new(move |req| {
                let method = req.method().to_string();
                let url = req.url().to_string();
                assert_eq!(
                    req.headers()
                        .get(AUTHORIZATION)
                        .and_then(|v| v.to_str().ok()),
                    Some("Bearer gho_test_token")
                );
                let body: Value = req
                    .body()
                    .and_then(|b| b.as_bytes())
                    .and_then(|bytes| serde_json::from_slice(bytes).ok())
                    .unwrap_or(Value::Null);
                captured_c.lock().unwrap().push((method, url, body));

                if *fail_merge_c.lock().unwrap() {
                    Ok(json_response(
                        StatusCode::METHOD_NOT_ALLOWED,
                        vec![],
                        json!({ "message": "Pull Request is not mergeable" }),
                    ))
                } else {
                    Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!({ "merged": true }),
                    ))
                }
            }),
        );

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let notified = poller.notify.notified();
            squash_merge_task_pr(&repo, &http, &config, &poller, task_id)
                .await
                .unwrap();
            // trigger_refresh stored a permit so notified() completes immediately without sleep
            notified.await;

            {
                let reqs = captured.lock().unwrap();
                assert_eq!(reqs.len(), 1);
                assert_eq!(reqs[0].0, "PUT");
                assert_eq!(
                    reqs[0].1,
                    "http://mock.github.local/repos/org/repo/pulls/42/merge"
                );
                assert_eq!(reqs[0].2, json!({ "merge_method": "squash" }));
            }

            *fail_merge.lock().unwrap() = true;
            let err = squash_merge_task_pr(&repo, &http, &config, &poller, task_id)
                .await
                .unwrap_err();
            assert_eq!(err, "PR #42: Pull Request is not mergeable");
        });
    }

    #[test]
    fn poll_cycle_304_emits_pr_updated_when_clearing_prior_last_error() {
        let (_tmp, conn, task_id) =
            seed_poller_repo_with_task("https://github.com/org/repo/pull/42");
        {
            let guard = conn.lock().unwrap();
            let mut rec = make_record();
            rec.task_id = task_id;
            rec.ci_status = Some("success".to_string());
            rec.last_error = Some("GitHub API returned HTTP 403".to_string());
            db::upsert_pr_status_cache(&guard, &rec).unwrap();
        }

        let repo = SqlitePrPollerRepo(Arc::clone(&conn));
        let sink = FakePrNotificationSink::default();
        let poller = PrPollerState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();

        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local",
            Arc::new(move |req| match req.url().path() {
                "/repos/org/repo/pulls/42" => Ok(empty_response(StatusCode::NOT_MODIFIED, vec![])),
                "/repos/org/repo/commits/sha-1/check-runs" => Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({ "check_runs": [{ "status": "in_progress", "conclusion": null }] }),
                )),
                other => panic!("unexpected path: {other}"),
            }),
        );

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let mut last_polled_at_ms = None;

        rt.block_on(async {
            // 1. Non-pending 304 clearing last_error -> emits pr-updated with last_error == None
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 1);
            assert_eq!(sink.pr_updates.lock().unwrap()[0].last_error, None);

            // 2. Subsequent 304 with no prior error -> does NOT emit duplicate event
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 1);

            // 3. Pending checks unchanged (still pending) while clearing prior last_error -> emits!
            {
                let guard = conn.lock().unwrap();
                let mut rec = make_record();
                rec.task_id = task_id;
                rec.head_sha = Some("sha-1".to_string());
                rec.ci_status = Some("pending".to_string());
                rec.last_error = Some("temporary 502".to_string());
                db::upsert_pr_status_cache(&guard, &rec).unwrap();
            }
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 2);
            assert_eq!(sink.pr_updates.lock().unwrap()[1].last_error, None);
            assert_eq!(
                sink.pr_updates.lock().unwrap()[1].ci_status.as_deref(),
                Some("pending")
            );
        });
    }

    #[test]
    fn poller_detects_new_reviews_fetches_comments_orders_chronologically_and_deduplicates() {
        struct ReviewRecordingSink {
            triggered: Mutex<Vec<(i64, PrReviewStepConfig)>>,
            conn: Arc<Mutex<rusqlite::Connection>>,
        }
        impl PrNotificationSink for ReviewRecordingSink {
            fn emit_poll_status(&self, _payload: &PrPollStatusPayload) {}
            fn emit_pr_updated(&self, _payload: &PrUpdatedPayload) {}
            fn notify_pr_ready(
                &self,
                _task_id: i64,
                _title: &str,
                _subtitle: &str,
                _body: &str,
                _pr_url: &str,
            ) {
            }
            fn notify_pr_merged(
                &self,
                _task_id: i64,
                _title: &str,
                _subtitle: &str,
                _body: &str,
                _pr_url: &str,
            ) {
            }
            fn trigger_pr_review_sub_workflow(
                &self,
                task_id: i64,
                review: PrReviewStepConfig,
            ) -> Result<bool, String> {
                let conn = self.conn.lock().unwrap();
                let key = review_step_key(review.github_review_id, 0);
                let inserted = db::try_insert_pr_review_step(
                    &conn,
                    task_id,
                    &key,
                    "Review",
                    None,
                    "",
                    &serde_json::to_string(&review).unwrap(),
                    review.submitted_at.as_deref(),
                )?;
                if inserted.is_some() {
                    self.triggered.lock().unwrap().push((task_id, review));
                    Ok(true)
                } else {
                    Ok(false)
                }
            }
        }

        let dir = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let project = db::add_project(&conn, dir.path().to_str().unwrap()).unwrap();
        db::upsert_connector(
            &conn,
            &db::ConnectorRecord {
                id: "gh-1".to_string(),
                provider: "github".to_string(),
                endpoint: "https://api.github.com".to_string(),
                client_id: None,
                client_secret: None,
                access_token: Some("tok-review".to_string()),
                refresh_token: None,
                token_expires_at: None,
                scope: Some("repo".to_string()),
                account_name: Some("octocat".to_string()),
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
            },
        )
        .unwrap();
        db::set_project_github_connector(&conn, project.id, Some("gh-1")).unwrap();
        let task = db::create_task(
            &conn,
            &db::NewTask {
                project_id: project.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#77",
                issue_summary: "Sub-workflow review test",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-77",
                worktree_path: dir.path().to_str().unwrap(),
                additional_context: None,
            },
        )
        .unwrap();
        db::update_task_pr_url(&conn, task.id, "https://github.com/acme/web/pull/77").unwrap();

        let pr_cfg = crate::workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "Body".to_string(),
            prompt: "Write PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: vec![crate::workflow_spec::WorkflowStepInput {
                step_type: "script".to_string(),
                label: Some("Fix review".to_string()),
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
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        };
        db::upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1",
            "create_pull_request",
            "Create PR",
            "completed",
            Some("https://github.com/acme/web/pull/77"),
            "",
            Some(&serde_json::to_string(&pr_cfg).unwrap()),
            true,
            true,
        )
        .unwrap();

        let shared_conn = Arc::new(Mutex::new(conn));
        let repo = SqlitePrPollerRepo(Arc::clone(&shared_conn));
        let sink = ReviewRecordingSink {
            triggered: Mutex::new(Vec::new()),
            conn: Arc::clone(&shared_conn),
        };
        let comment_fetches = Arc::new(Mutex::new(Vec::<String>::new()));
        let comment_fetches_clone = Arc::clone(&comment_fetches);

        let sender: LocalHttpSender = Arc::new(move |req: reqwest::Request| {
            let path = req.url().path().to_string();
            if path.ends_with("/pulls/77") {
                return Ok(LocalHttpResponse {
                    status: StatusCode::OK,
                    headers: HeaderMap::new(),
                    body: serde_json::json!({
                        "state": "open",
                        "merged": false,
                        "draft": false,
                        "mergeable": true,
                        "title": "PR 77",
                        "head": { "sha": "abc123" },
                        "updated_at": "2026-12-01T12:05:00Z",
                        "requested_reviewers": []
                    })
                    .to_string()
                    .into_bytes(),
                });
            }
            if path.ends_with("/pulls/77/reviews") {
                // Intentionally unsorted order + APPROVED + empty COMMENTED.
                return Ok(LocalHttpResponse {
                    status: StatusCode::OK,
                    headers: HeaderMap::new(),
                    body: serde_json::json!([
                        {
                            "id": 202,
                            "state": "CHANGES_REQUESTED",
                            "body": "Fix null check",
                            "submitted_at": "2026-12-01T12:02:00Z",
                            "html_url": "https://github.com/acme/web/pull/77#pullrequestreview-202",
                            "user": { "login": "bob" }
                        },
                        {
                            "id": 201,
                            "state": "COMMENTED",
                            "body": "",
                            "submitted_at": "2026-12-01T12:01:00Z",
                            "html_url": "https://github.com/acme/web/pull/77#pullrequestreview-201",
                            "user": { "login": "alice" }
                        },
                        {
                            "id": 203,
                            "state": "APPROVED",
                            "body": "LGTM",
                            "submitted_at": "2026-12-01T12:03:00Z",
                            "user": { "login": "carol" }
                        },
                        {
                            "id": 204,
                            "state": "COMMENTED",
                            "body": "   ",
                            "submitted_at": "2026-12-01T12:04:00Z",
                            "user": { "login": "dave" }
                        }
                    ])
                    .to_string()
                    .into_bytes(),
                });
            }
            if path.contains("/reviews/201/comments") {
                comment_fetches_clone.lock().unwrap().push(path);
                return Ok(LocalHttpResponse {
                    status: StatusCode::OK,
                    headers: HeaderMap::new(),
                    body: serde_json::json!([
                        {
                            "id": 5001,
                            "body": "Nit: rename variable",
                            "path": "src/app.rs",
                            "line": 12,
                            "user": { "login": "alice" }
                        },
                        {
                            "id": 5002,
                            "body": "Add unit test",
                            "path": "src/app.rs",
                            "line": 44,
                            "user": { "login": "alice" }
                        }
                    ])
                    .to_string()
                    .into_bytes(),
                });
            }
            if path.contains("/reviews/202/comments") {
                comment_fetches_clone.lock().unwrap().push(path);
                return Ok(LocalHttpResponse {
                    status: StatusCode::OK,
                    headers: HeaderMap::new(),
                    body: serde_json::json!([
                        {
                            "id": 5003,
                            "body": "Unwrap panics here",
                            "path": "src/lib.rs",
                            "line": 88,
                            "user": { "login": "bob" }
                        }
                    ])
                    .to_string()
                    .into_bytes(),
                });
            }
            if path.contains("/reviews/204/comments") {
                comment_fetches_clone.lock().unwrap().push(path);
                return Ok(LocalHttpResponse {
                    status: StatusCode::OK,
                    headers: HeaderMap::new(),
                    body: b"[]".to_vec(),
                });
            }
            if path.contains("/check-runs") {
                return Ok(LocalHttpResponse {
                    status: StatusCode::OK,
                    headers: HeaderMap::new(),
                    body: serde_json::json!({ "check_runs": [] })
                        .to_string()
                        .into_bytes(),
                });
            }
            Err(format!("unexpected path: {path}"))
        });

        let config = GithubApiConfig::with_local_sender("https://api.github.test", sender);
        let http = reqwest::Client::new();
        let poller = PrPollerState::new();
        let mut last_polled_at_ms = None;

        let rt = tokio::runtime::Runtime::new().unwrap();
        rt.block_on(async {
            // Poll 1: triggers review 201 (alice, 2 inline comments) then 202 (bob, body + 1 inline = 2 comments).
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );

            {
                let triggered = sink.triggered.lock().unwrap();
                assert_eq!(triggered.len(), 2);
                assert_eq!(triggered[0].1.github_review_id, 201);
                assert_eq!(triggered[0].1.review_type, REVIEW_TYPE_COMMENTS);
                assert_eq!(triggered[0].1.comment_count, 2);
                assert_eq!(triggered[0].1.comments.len(), 2);
                assert_eq!(triggered[1].1.github_review_id, 202);
                assert_eq!(triggered[1].1.review_type, REVIEW_TYPE_REQUEST_CHANGES);
                assert_eq!(triggered[1].1.comment_count, 2);
                assert_eq!(triggered[1].1.comments.len(), 1);
            }

            // Poll 2: reviews 201 and 202 are already processed and must be skipped (and not re-fetched).
            comment_fetches.lock().unwrap().clear();
            assert!(
                poll_cycle_with_stagger(
                    &repo,
                    &http,
                    &config,
                    &poller,
                    &sink,
                    &mut last_polled_at_ms,
                    Duration::ZERO,
                )
                .await
                .is_none()
            );
            assert_eq!(sink.triggered.lock().unwrap().len(), 2);
            let second_fetches = comment_fetches.lock().unwrap();
            assert!(
                !second_fetches
                    .iter()
                    .any(|p| p.contains("201") || p.contains("202")),
                "already processed reviews should not re-fetch comments: {second_fetches:?}"
            );
        });
    }

    #[test]
    fn poller_caches_multi_task_pr_details_on_change_hydrates_and_purges_on_merge() {
        let tmp = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let project = db::add_project(&conn, tmp.path().to_str().unwrap()).unwrap();
        db::upsert_connector(
            &conn,
            &db::ConnectorRecord {
                id: "gh-1".to_string(),
                provider: "github".to_string(),
                endpoint: "https://api.githubcopilot.com/mcp/".to_string(),
                client_id: Some("cid".to_string()),
                client_secret: None,
                access_token: Some("gho_test_token".to_string()),
                refresh_token: None,
                token_expires_at: None,
                scope: Some("repo".to_string()),
                account_name: Some("Tester".to_string()),
                account_email: None,
                account_id: Some("1".to_string()),
                tenant_id: None,
                tenant_name: None,
                tenant_url: None,
                sites_json: None,
                status: "connected".to_string(),
                last_error: None,
                updated_at: String::new(),
                created_at: String::new(),
            },
        )
        .unwrap();
        db::set_project_github_connector(&conn, project.id, Some("gh-1")).unwrap();

        let make_task = |key: &str, pr_url: &str| {
            let t = db::create_task(
                &conn,
                &db::NewTask {
                    project_id: project.id,
                    issue_provider: "github",
                    issue_repo: Some("org/repo"),
                    issue_key: key,
                    issue_summary: key,
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: key,
                    worktree_path: tmp.path().to_str().unwrap(),
                    additional_context: None,
                },
            )
            .unwrap();
            db::update_task_pr_url(&conn, t.id, pr_url).unwrap();
            t
        };

        let pr_url_1 = "https://github.com/org/repo/pull/11";
        let pr_url_2 = "https://github.com/org/repo/pull/22";
        let t1 = make_task("GH-11", pr_url_1);
        let t2 = make_task("GH-22", pr_url_2);

        let conn_arc = Arc::new(Mutex::new(conn));
        let repo = SqlitePrPollerRepo(Arc::clone(&conn_arc));
        let sink = FakePrNotificationSink::default();
        let poller = PrPollerState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let cycle = Arc::new(Mutex::new(1u8));
        let cycle_c = Arc::clone(&cycle);

        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local",
            Arc::new(move |req| {
                let c = *cycle_c.lock().unwrap();
                match (c, req.url().path()) {
                    (1, "/repos/org/repo/pulls/11") => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"p1-v1\"")],
                        json!({
                            "state": "open",
                            "merged": false,
                            "title": "PR Eleven",
                            "draft": false,
                            "mergeable": true,
                            "user": { "login": "dev1" },
                            "head": { "sha": "sha-11", "ref": "feat/11" },
                            "base": { "ref": "main" },
                            "comments": 2,
                            "review_comments": 3,
                            "updated_at": "2026-12-01T10:00:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    (1, "/repos/org/repo/pulls/11/reviews") => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!([{ "id": 1, "user": { "login": "alice" }, "state": "APPROVED" }]),
                    )),
                    (1, "/repos/org/repo/commits/sha-11/check-runs") => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!({ "check_runs": [{ "name": "CI", "status": "completed", "conclusion": "success" }] }),
                    )),
                    (1, "/repos/org/repo/pulls/22") => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"p2-v1\"")],
                        json!({
                            "state": "open",
                            "merged": false,
                            "title": "PR Twenty Two",
                            "draft": true,
                            "mergeable": true,
                            "user": { "login": "dev2" },
                            "head": { "sha": "sha-22", "ref": "feat/22" },
                            "base": { "ref": "main" },
                            "comments": 1,
                            "review_comments": 0,
                            "updated_at": "2026-12-01T10:00:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    (1, "/repos/org/repo/pulls/22/reviews") => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!([{ "id": 2, "user": { "login": "bob" }, "state": "CHANGES_REQUESTED" }]),
                    )),
                    (1, "/repos/org/repo/commits/sha-22/check-runs") => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!({ "check_runs": [{ "name": "Lint", "status": "completed", "conclusion": "failure" }] }),
                    )),
                    (2, "/repos/org/repo/pulls/11") | (2, "/repos/org/repo/pulls/22") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    (3, "/repos/org/repo/pulls/11") => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"p1-v2\"")],
                        json!({
                            "state": "closed",
                            "merged": true,
                            "title": "PR Eleven",
                            "draft": false,
                            "mergeable": null,
                            "head": { "sha": "sha-11", "ref": "feat/11" },
                            "base": { "ref": "main" },
                            "updated_at": "2026-12-01T10:05:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    (3, "/repos/org/repo/pulls/11/reviews") => {
                        Ok(json_response(StatusCode::OK, vec![], json!([])))
                    }
                    (3, "/repos/org/repo/commits/sha-11/check-runs") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    (3, "/repos/org/repo/pulls/22") => {
                        Ok(empty_response(StatusCode::NOT_MODIFIED, vec![]))
                    }
                    other => panic!(
                        "unexpected mock request: cycle={} path={}",
                        other.0, other.1
                    ),
                }
            }),
        );

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        let mut last_polled_at_ms = None;

        rt.block_on(async {
            // Cycle 1: both PRs populate in-memory cache and emit enriched pr-updated events
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled_at_ms,
                Duration::ZERO,
            )
            .await;

            let d1 = poller.get_pr_details(t1.id, pr_url_1).unwrap();
            assert_eq!(d1.number, 11);
            assert_eq!(d1.state, "open");
            assert_eq!(d1.checks_status, "passed");
            assert_eq!(d1.review_status, "approved");
            assert_eq!(d1.approvals_count, 1);
            assert_eq!(d1.comments_count, 5);

            let d2 = poller.get_pr_details(t2.id, pr_url_2).unwrap();
            assert_eq!(d2.number, 22);
            assert_eq!(d2.state, "draft");
            assert_eq!(d2.checks_status, "failed");
            assert_eq!(d2.review_status, "changes_requested");
            assert_eq!(d2.changes_requested_count, 1);
            assert_eq!(d2.comments_count, 1);

            let updates = sink.pr_updates.lock().unwrap().clone();
            assert_eq!(updates.len(), 2);
            assert_eq!(updates[0].pr_number, Some(11));
            assert_eq!(updates[0].comments_count, Some(5));
            assert_eq!(updates[0].approvals_count, Some(1));
            assert!(updates[0].details.is_some());
            assert_eq!(updates[1].pr_number, Some(22));
            assert_eq!(updates[1].checks_status.as_deref(), Some("failed"));
            assert!(updates[1].details.is_some());

            // Hydrate tracked PR statuses from DB + memory
            let db_records = {
                let guard = conn_arc.lock().unwrap();
                db::list_pr_statuses(&guard).unwrap()
            };
            let hydrated = hydrate_tracked_pr_statuses(&db_records, &poller);
            assert_eq!(hydrated.len(), 2);
            assert!(hydrated[0].details.is_some());
            assert!(hydrated[1].details.is_some());

            // Cycle 2: 304 retains memory cache and emits no duplicates
            *cycle.lock().unwrap() = 2;
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled_at_ms,
                Duration::ZERO,
            )
            .await;
            assert_eq!(sink.pr_updates.lock().unwrap().len(), 2);
            assert!(poller.get_pr_details(t1.id, pr_url_1).is_some());
            assert!(poller.get_pr_details(t2.id, pr_url_2).is_some());

            // Cycle 3: PR 11 merges -> immediately purged from memory while PR 22 stays cached
            *cycle.lock().unwrap() = 3;
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled_at_ms,
                Duration::ZERO,
            )
            .await;
            assert!(poller.get_pr_details(t1.id, pr_url_1).is_none());
            assert!(poller.get_pr_details_by_url(project.id, pr_url_1).is_none());
            assert!(poller.get_pr_details(t2.id, pr_url_2).is_some());

            let updates_after = sink.pr_updates.lock().unwrap().clone();
            assert_eq!(updates_after.len(), 3);
            assert!(updates_after[2].merged);
            assert!(updates_after[2].details.is_none());

            let db_records_after = {
                let guard = conn_arc.lock().unwrap();
                db::list_pr_statuses(&guard).unwrap()
            };
            let hydrated_after = hydrate_tracked_pr_statuses(&db_records_after, &poller);
            assert_eq!(hydrated_after.len(), 2);
            assert!(hydrated_after[0].merged);
            assert!(hydrated_after[0].details.is_none());
            assert!(hydrated_after[1].details.is_some());
        });
    }

    #[test]
    fn squash_merge_immediately_purges_cached_pr_details() {
        let (_tmp, conn, task_id) =
            seed_poller_repo_with_task("https://github.com/org/repo/pull/42");
        let project_id = {
            let guard = conn.lock().unwrap();
            db::get_task(&guard, task_id).unwrap().unwrap().project_id
        };
        let repo = SqlitePrPollerRepo(Arc::clone(&conn));
        let poller = PrPollerState::new();
        poller.set_pr_details(
            task_id,
            project_id,
            "https://github.com/org/repo/pull/42",
            github_mcp::PullRequestDetails {
                number: 42,
                title: "Cached".to_string(),
                url: "https://github.com/org/repo/pull/42".to_string(),
                state: "open".to_string(),
                author: None,
                head_ref: None,
                base_ref: None,
                checks_status: "passed".to_string(),
                checks: vec![],
                review_status: "approved".to_string(),
                approvals_count: 1,
                changes_requested_count: 0,
                reviews: vec![],
                comments_count: 0,
                resolved_comments_count: None,
                review_threads_count: None,
                comments: vec![],
            },
        );
        assert!(
            poller
                .get_pr_details(task_id, "https://github.com/org/repo/pull/42")
                .is_some()
        );

        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local",
            Arc::new(|_req| {
                Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({ "merged": true }),
                ))
            }),
        );

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();
        rt.block_on(async {
            squash_merge_task_pr(&repo, &http, &config, &poller, task_id)
                .await
                .unwrap();
        });

        assert!(
            poller
                .get_pr_details(task_id, "https://github.com/org/repo/pull/42")
                .is_none()
        );
    }

    #[test]
    fn poll_cycle_detects_merge_conflicts_deduplicates_head_sha_and_skips_closed_or_merged() {
        struct ConflictRecordingSink {
            triggered: Mutex<Vec<(i64, PrConflictStepConfig)>>,
            conn: Arc<Mutex<rusqlite::Connection>>,
        }

        impl PrNotificationSink for ConflictRecordingSink {
            fn emit_poll_status(&self, _payload: &PrPollStatusPayload) {}
            fn emit_pr_updated(&self, _payload: &PrUpdatedPayload) {}
            fn notify_pr_ready(
                &self,
                _task_id: i64,
                _title: &str,
                _subtitle: &str,
                _body: &str,
                _pr_url: &str,
            ) {
            }
            fn notify_pr_merged(
                &self,
                _task_id: i64,
                _title: &str,
                _subtitle: &str,
                _body: &str,
                _pr_url: &str,
            ) {
            }
            fn trigger_pr_conflict_sub_workflow(
                &self,
                task_id: i64,
                conflict: PrConflictStepConfig,
            ) -> Result<bool, String> {
                let guard = self.conn.lock().unwrap();
                let inserted = db::try_insert_pr_conflict_step(
                    &guard,
                    task_id,
                    conflict.clone(),
                    "Merge Conflict",
                    None,
                    "",
                )?;
                if inserted.is_some() {
                    self.triggered.lock().unwrap().push((task_id, conflict));
                    Ok(true)
                } else {
                    Ok(false)
                }
            }
        }

        let dir = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let project = db::add_project(&conn, dir.path().to_str().unwrap()).unwrap();
        db::upsert_connector(
            &conn,
            &db::ConnectorRecord {
                id: "gh-1".to_string(),
                provider: "github".to_string(),
                endpoint: "https://api.github.com".to_string(),
                client_id: None,
                client_secret: None,
                access_token: Some("tok-conflict".to_string()),
                refresh_token: None,
                token_expires_at: None,
                scope: Some("repo".to_string()),
                account_name: Some("octocat".to_string()),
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
            },
        )
        .unwrap();
        db::set_project_github_connector(&conn, project.id, Some("gh-1")).unwrap();
        let task = db::create_task(
            &conn,
            &db::NewTask {
                project_id: project.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#88",
                issue_summary: "Resolve merge conflicts",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "feat/conflict",
                worktree_path: dir.path().to_str().unwrap(),
                additional_context: None,
            },
        )
        .unwrap();
        db::update_task_pr_url(&conn, task.id, "https://github.com/acme/web/pull/88").unwrap();

        let pr_cfg = crate::workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "Body".to_string(),
            prompt: "Write PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: vec![crate::workflow_spec::WorkflowStepInput {
                step_type: "script".to_string(),
                label: Some("Resolve".to_string()),
                command: "echo resolve".to_string(),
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
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: None,
        };
        db::upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1",
            "create_pull_request",
            "Create PR",
            "completed",
            Some("https://github.com/acme/web/pull/88"),
            "",
            Some(&serde_json::to_string(&pr_cfg).unwrap()),
            true,
            true,
        )
        .unwrap();

        let shared_conn = Arc::new(Mutex::new(conn));
        let repo = SqlitePrPollerRepo(Arc::clone(&shared_conn));
        let sink = ConflictRecordingSink {
            triggered: Mutex::new(Vec::new()),
            conn: Arc::clone(&shared_conn),
        };
        let poller = PrPollerState::new();

        #[derive(Clone, Copy)]
        enum Phase {
            OpenNullMergeable,
            OpenConflictSha1,
            OpenConflictSha1NotModified,
            OpenConflictSha2,
            ClosedConflictSha3,
            MergedConflictSha4,
        }
        let phase = Arc::new(Mutex::new(Phase::OpenNullMergeable));
        let phase_c = Arc::clone(&phase);

        let sender: LocalHttpSender = Arc::new(move |req: reqwest::Request| {
            let path = req.url().path().to_string();
            if path.ends_with("/pulls/88") {
                let p = *phase_c.lock().unwrap();
                return match p {
                    Phase::OpenNullMergeable => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"v1\"")],
                        json!({
                            "state": "open",
                            "merged": false,
                            "draft": false,
                            "mergeable": null,
                            "title": "PR 88",
                            "body": "PR description",
                            "base": { "ref": "release/v1" },
                            "head": { "sha": "sha-1", "ref": "feat/conflict" },
                            "updated_at": "2026-12-01T12:00:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    Phase::OpenConflictSha1 => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"v2\"")],
                        json!({
                            "state": "open",
                            "merged": false,
                            "draft": false,
                            "mergeable": false,
                            "title": "PR 88",
                            "body": "PR description",
                            "base": { "ref": "release/v1" },
                            "head": { "sha": "sha-1", "ref": "feat/conflict" },
                            "updated_at": "2026-12-01T12:01:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    Phase::OpenConflictSha1NotModified => Ok(LocalHttpResponse {
                        status: StatusCode::NOT_MODIFIED,
                        headers: HeaderMap::new(),
                        body: Vec::new(),
                    }),
                    Phase::OpenConflictSha2 => Ok(json_response(
                        StatusCode::OK,
                        vec![("etag", "\"v3\"")],
                        json!({
                            "state": "open",
                            "merged": false,
                            "draft": false,
                            "mergeable": false,
                            "title": "PR 88 updated",
                            "body": "PR description",
                            "base": { "ref": "release/v1" },
                            "head": { "sha": "sha-2", "ref": "feat/conflict" },
                            "updated_at": "2026-12-01T12:02:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    Phase::ClosedConflictSha3 => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!({
                            "state": "closed",
                            "merged": false,
                            "draft": false,
                            "mergeable": false,
                            "title": "PR 88 closed",
                            "base": { "ref": "release/v1" },
                            "head": { "sha": "sha-3", "ref": "feat/conflict" },
                            "updated_at": "2026-12-01T12:03:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                    Phase::MergedConflictSha4 => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!({
                            "state": "closed",
                            "merged": true,
                            "draft": false,
                            "mergeable": false,
                            "title": "PR 88 merged",
                            "base": { "ref": "release/v1" },
                            "head": { "sha": "sha-4", "ref": "feat/conflict" },
                            "updated_at": "2026-12-01T12:04:00Z",
                            "requested_reviewers": []
                        }),
                    )),
                };
            }
            if path.ends_with("/reviews") {
                return Ok(json_response(StatusCode::OK, vec![], json!([])));
            }
            Ok(json_response(
                StatusCode::OK,
                vec![],
                json!({ "check_runs": [] }),
            ))
        });

        let http = reqwest::Client::builder().no_proxy().build().unwrap();
        let config = GithubApiConfig::with_local_sender("http://mock.github.local", sender);
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        let mut last_polled = None;
        rt.block_on(async {
            // 1. mergeable: null -> no trigger, head_sha tracked.
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(poller.latest_head_sha(task.id).as_deref(), Some("sha-1"));
            assert_eq!(sink.triggered.lock().unwrap().len(), 0);

            // 2. mergeable: false on sha-1 -> triggers once.
            *phase.lock().unwrap() = Phase::OpenConflictSha1;
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(sink.triggered.lock().unwrap().len(), 1);
            assert_eq!(sink.triggered.lock().unwrap()[0].1.head_sha, "sha-1");
            assert_eq!(
                sink.triggered.lock().unwrap()[0].1.base_branch,
                "release/v1"
            );
            assert_eq!(sink.triggered.lock().unwrap()[0].1.pr_number, 88);

            // 3. 304 Not Modified on sha-1 -> deduplicated.
            *phase.lock().unwrap() = Phase::OpenConflictSha1NotModified;
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(sink.triggered.lock().unwrap().len(), 1);

            // 4. Fresh PrPollerState (restart) + 304 Not Modified on sha-1 -> still deduplicated via DB.
            let fresh_poller = PrPollerState::new();
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &fresh_poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(sink.triggered.lock().unwrap().len(), 1);

            // 5. New head_sha sha-2 with mergeable: false -> triggers second run.
            *phase.lock().unwrap() = Phase::OpenConflictSha2;
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(sink.triggered.lock().unwrap().len(), 2);
            assert_eq!(sink.triggered.lock().unwrap()[1].1.head_sha, "sha-2");
            assert_eq!(poller.latest_head_sha(task.id).as_deref(), Some("sha-2"));

            // 6. Closed PR with mergeable: false -> skipped.
            *phase.lock().unwrap() = Phase::ClosedConflictSha3;
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(sink.triggered.lock().unwrap().len(), 2);
        });

        // 7. Merged PR with mergeable: false (even if polled directly) -> skipped.
        *phase.lock().unwrap() = Phase::MergedConflictSha4;
        rt.block_on(async {
            poll_single_pr(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                TrackedPrTarget {
                    task_id: task.id,
                    project_id: project.id,
                    pr_url: "https://github.com/acme/web/pull/88".to_string(),
                    cached: None,
                },
            )
            .await;
        });
        assert_eq!(sink.triggered.lock().unwrap().len(), 2);
    }

    #[test]
    fn watched_workflow_filtering_matches_path_filename_or_name_case_insensitively() {
        let watched = vec![
            ".github/workflows/ci.yml".to_string(),
            "lint.yaml".to_string(),
            "Deploy Preview".to_string(),
        ];
        assert!(matches_watched_workflow(
            Some(".github/workflows/CI.yml"),
            Some("CI"),
            &watched
        ));
        assert!(matches_watched_workflow(
            Some(".github/workflows/lint.yaml"),
            Some("Lint"),
            &watched
        ));
        assert!(matches_watched_workflow(
            Some(".github/workflows/deploy.yml"),
            Some("Deploy Preview"),
            &watched
        ));
        assert!(!matches_watched_workflow(
            Some(".github/workflows/release.yml"),
            Some("Release"),
            &watched
        ));
        assert_eq!(
            classify_action_run_failure_status(Some("completed"), Some("failure")),
            Some("failed")
        );
        assert_eq!(
            classify_action_run_failure_status(Some("completed"), Some("cancelled")),
            Some("cancelled")
        );
        assert_eq!(
            classify_action_run_failure_status(Some("in_progress"), Some("failure")),
            None
        );
        assert_eq!(
            classify_action_run_failure_status(Some("completed"), Some("success")),
            None
        );
    }

    #[test]
    fn pr_action_failure_poller_filters_auto_retries_once_and_triggers_sub_workflow() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        #[derive(Clone, Copy)]
        enum Mode {
            InitialFailures,
            AfterRerunCompletedFailure,
        }

        struct ActionFailurePollerRepo {
            conn: Arc<Mutex<rusqlite::Connection>>,
            summary_calls: Arc<AtomicUsize>,
        }

        impl PrPollerRepo for ActionFailurePollerRepo {
            fn list_tracked_open_prs(&self) -> Result<Vec<TrackedPrTarget>, String> {
                let conn = self.conn.lock().unwrap();
                db::list_tracked_open_prs(&conn).map_err(|e| e.to_string())
            }
            fn upsert_pr_status_cache(
                &self,
                record: &PrStatusRecord,
            ) -> Result<PrStatusRecord, String> {
                let conn = self.conn.lock().unwrap();
                db::upsert_pr_status_cache(&conn, record)
            }
            fn get_task(&self, task_id: i64) -> Result<Option<db::Task>, String> {
                let conn = self.conn.lock().unwrap();
                db::get_task(&conn, task_id).map_err(|e| e.to_string())
            }
            fn list_task_steps(&self, task_id: i64) -> Result<Vec<db::TaskStep>, String> {
                let conn = self.conn.lock().unwrap();
                db::list_task_steps(&conn, task_id).map_err(|e| e.to_string())
            }
            fn get_notification_context(
                &self,
                _task_id: i64,
                _for_merged: bool,
            ) -> Option<(bool, Option<String>)> {
                Some((false, None))
            }
            fn get_project_github_token<'a>(
                &'a self,
                _http: &'a reqwest::Client,
                _project_id: i64,
                _config: &'a GithubApiConfig,
            ) -> PollerBoxFuture<'a, Result<Option<String>, String>> {
                Box::pin(async { Ok(Some("ghu_test".to_string())) })
            }
            fn fetch_action_run_failure_summary<'a>(
                &'a self,
                _http: &'a reqwest::Client,
                _project_id: i64,
                request: github_mcp::ActionRunSummaryRequest<'a>,
                _config: &'a GithubApiConfig,
            ) -> PollerBoxFuture<'a, Result<github_mcp::ActionRunFailureSummary, String>>
            {
                self.summary_calls.fetch_add(1, Ordering::SeqCst);
                let run_id = request.run_id;
                let step = if request.run_status == "cancelled" {
                    "Wait for approval".to_string()
                } else {
                    format!("Run tests ({run_id})")
                };
                Box::pin(async move {
                    Ok(github_mcp::ActionRunFailureSummary {
                        step,
                        logs: format!("logs for {run_id}"),
                    })
                })
            }
        }

        struct ActionFailureSink {
            triggered: Mutex<Vec<(i64, PrActionFailureStepConfig)>>,
        }

        impl PrNotificationSink for ActionFailureSink {
            fn emit_poll_status(&self, _payload: &PrPollStatusPayload) {}
            fn emit_pr_updated(&self, _payload: &PrUpdatedPayload) {}
            fn notify_pr_ready(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
            fn notify_pr_merged(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
            fn trigger_pr_action_failure_sub_workflow(
                &self,
                task_id: i64,
                action_failure: PrActionFailureStepConfig,
            ) -> Result<bool, String> {
                self.triggered
                    .lock()
                    .unwrap()
                    .push((task_id, action_failure));
                Ok(true)
            }
        }

        let dir = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let project = db::add_project(&conn, dir.path().to_str().unwrap()).unwrap();
        let task = db::create_task(
            &conn,
            &db::NewTask {
                project_id: project.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "GH-173",
                issue_summary: "Action failure test",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-173",
                worktree_path: dir.path().to_str().unwrap(),
                additional_context: None,
            },
        )
        .unwrap();
        db::update_task_pr_url(&conn, task.id, "https://github.com/acme/web/pull/173").unwrap();

        let seed_pr_step = |conn: &rusqlite::Connection, auto_retry: bool| {
            let pr_cfg = crate::workflow_spec::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "Body".to_string(),
                prompt: "Write PR".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: Some(
                    crate::workflow_spec::ActionFailureSubWorkflowConfig {
                        watched_workflows: vec![".github/workflows/ci.yml".to_string()],
                        auto_retry,
                        steps: vec![crate::workflow_spec::WorkflowStepInput {
                            step_type: "script".to_string(),
                            label: Some("Handle Failure".to_string()),
                            command: "echo fix".to_string(),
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
                    },
                ),
            };
            db::upsert_task_step_with_config(
                conn,
                task.id,
                "workflow_step_1",
                "create_pull_request",
                "Create PR",
                "completed",
                Some("https://github.com/acme/web/pull/173"),
                "",
                Some(&serde_json::to_string(&pr_cfg).unwrap()),
                true,
                true,
            )
            .unwrap();
        };

        seed_pr_step(&conn, true);

        let mode = Arc::new(Mutex::new(Mode::InitialFailures));
        let rerun_calls = Arc::new(Mutex::new(Vec::<i64>::new()));
        let mode_ref = mode.clone();
        let rerun_calls_ref = rerun_calls.clone();

        let local_sender: LocalHttpSender = Arc::new(move |req: reqwest::Request| {
            let path = req.url().path().to_string();
            let method = req.method().clone();
            let current_mode = *mode_ref.lock().unwrap();
            if method == reqwest::Method::POST && path.ends_with("/rerun-failed-jobs") {
                let run_id: i64 = path
                    .split('/')
                    .rev()
                    .nth(1)
                    .and_then(|s| s.parse().ok())
                    .unwrap();
                rerun_calls_ref.lock().unwrap().push(run_id);
                return Ok(json_response(StatusCode::CREATED, vec![], json!({})));
            }
            if path.ends_with("/pulls/173") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({
                        "state": "open",
                        "merged": false,
                        "draft": false,
                        "mergeable": true,
                        "title": "PR 173",
                        "head": { "sha": "sha-173", "ref": "gh-173" },
                        "base": { "ref": "main" },
                        "requested_reviewers": []
                    }),
                ));
            }
            if path.ends_with("/pulls/173/reviews") {
                return Ok(json_response(StatusCode::OK, vec![], json!([])));
            }
            if path.ends_with("/check-runs") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({ "check_runs": [] }),
                ));
            }
            if path.ends_with("/actions/runs") {
                let runs = match current_mode {
                    Mode::InitialFailures => json!({
                        "workflow_runs": [
                            {
                                "id": 100,
                                "name": "CI",
                                "path": ".github/workflows/ci.yml",
                                "status": "completed",
                                "conclusion": "failure",
                                "run_attempt": 1,
                                "html_url": "https://github.com/acme/web/actions/runs/100"
                            },
                            {
                                "id": 101,
                                "name": "Unwatched Lint",
                                "path": ".github/workflows/lint.yml",
                                "status": "completed",
                                "conclusion": "failure",
                                "run_attempt": 1
                            },
                            {
                                "id": 102,
                                "name": "CI",
                                "path": ".github/workflows/ci.yml",
                                "status": "completed",
                                "conclusion": "cancelled",
                                "run_attempt": 1,
                                "html_url": "https://github.com/acme/web/actions/runs/102"
                            }
                        ]
                    }),
                    Mode::AfterRerunCompletedFailure => json!({
                        "workflow_runs": [
                            {
                                "id": 100,
                                "name": "CI",
                                "path": ".github/workflows/ci.yml",
                                "status": "completed",
                                "conclusion": "failure",
                                "run_attempt": 2,
                                "html_url": "https://github.com/acme/web/actions/runs/100"
                            },
                            {
                                "id": 102,
                                "name": "CI",
                                "path": ".github/workflows/ci.yml",
                                "status": "completed",
                                "conclusion": "cancelled",
                                "run_attempt": 1
                            }
                        ]
                    }),
                };
                return Ok(json_response(StatusCode::OK, vec![], runs));
            }
            panic!("unexpected request: {method} {path}");
        });

        let summary_calls = Arc::new(AtomicUsize::new(0));
        let repo = ActionFailurePollerRepo {
            conn: Arc::new(Mutex::new(conn)),
            summary_calls,
        };
        let sink = ActionFailureSink {
            triggered: Mutex::new(Vec::new()),
        };
        let poller = PrPollerState::new();
        let http = reqwest::Client::new();
        let config = GithubApiConfig::with_local_sender("http://mock.github.local", local_sender);
        let rt = tokio::runtime::Runtime::new().unwrap();
        let mut last_polled: Option<u64> = None;

        rt.block_on(async {
            // 1. Auto-retry = true: failed watched run 100 is re-run once (and NOT triggered yet);
            //    unwatched run 101 is ignored; cancelled watched run 102 triggers immediately.
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;

            assert_eq!(*rerun_calls.lock().unwrap(), vec![100]);
            {
                let triggered = sink.triggered.lock().unwrap();
                assert_eq!(triggered.len(), 1);
                assert_eq!(triggered[0].1.github_run_id, 102);
                assert_eq!(triggered[0].1.status, "cancelled");
                assert_eq!(triggered[0].1.step, "Wait for approval");
            }

            // 2. While run 100 still shows run_attempt = 1 (pre-retry state), do NOT re-run again or trigger.
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(*rerun_calls.lock().unwrap(), vec![100]);
            assert_eq!(sink.triggered.lock().unwrap().len(), 1);

            // 3. Re-run finishes with run_attempt = 2 and conclusion = failure -> triggers sub-workflow once.
            *mode.lock().unwrap() = Mode::AfterRerunCompletedFailure;
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(*rerun_calls.lock().unwrap(), vec![100]);
            {
                let triggered = sink.triggered.lock().unwrap();
                assert_eq!(triggered.len(), 2);
                assert_eq!(triggered[1].1.github_run_id, 100);
                assert_eq!(triggered[1].1.workflow, "CI");
                assert_eq!(triggered[1].1.status, "failed");
                assert_eq!(triggered[1].1.step, "Run tests (100)");
                assert_eq!(triggered[1].1.logs, "logs for 100");
            }

            // 4. Subsequent poll for same run 100 does not trigger again.
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert_eq!(sink.triggered.lock().unwrap().len(), 2);
        });

        // 5. Auto-retry = false skips rerun-failed-jobs and triggers immediately on first failure.
        {
            let guard = repo.conn.lock().unwrap();
            seed_pr_step(&guard, false);
        }
        *mode.lock().unwrap() = Mode::InitialFailures;
        rerun_calls.lock().unwrap().clear();
        sink.triggered.lock().unwrap().clear();
        let poller_no_retry = PrPollerState::new();
        rt.block_on(poll_cycle_with_stagger(
            &repo,
            &http,
            &config,
            &poller_no_retry,
            &sink,
            &mut last_polled,
            Duration::ZERO,
        ));
        assert!(rerun_calls.lock().unwrap().is_empty());
        assert_eq!(sink.triggered.lock().unwrap().len(), 2);
        assert_eq!(sink.triggered.lock().unwrap()[0].1.github_run_id, 100);
        assert_eq!(sink.triggered.lock().unwrap()[1].1.github_run_id, 102);
    }

    #[test]
    fn runner_acquisition_detection_helpers_parse_urls_and_match_messages() {
        assert!(contains_runner_acquisition_failure(
            "The job was not acquired by Runner of type hosted even after multiple attempts"
        ));
        assert!(contains_runner_acquisition_failure(
            "Error: the job was not acquired by runner of type hosted even after multiple attempts."
        ));
        assert!(!contains_runner_acquisition_failure(
            "Process completed with exit code 1."
        ));

        assert_eq!(
            parse_check_run_id_from_url("https://api.github.com/repos/acme/web/check-runs/9001"),
            Some(9001)
        );
        assert_eq!(
            parse_check_run_id_from_url("https://api.github.com/repos/acme/web/jobs/9001"),
            None
        );
        assert_eq!(parse_check_run_id_from_url("not-a-url"), None);

        assert!(is_action_run_succeeded(Some("completed"), Some("success")));
        assert!(is_action_run_succeeded(Some("COMPLETED"), Some("neutral")));
        assert!(!is_action_run_succeeded(
            Some("in_progress"),
            Some("success")
        ));
        assert!(!is_action_run_succeeded(Some("completed"), Some("failure")));
        assert!(!is_action_run_succeeded(
            Some("completed"),
            Some("cancelled")
        ));
    }

    #[test]
    fn runner_acquisition_backoff_starts_at_base_doubles_with_jitter_and_caps_at_max() {
        let expected_bases = [
            Duration::from_secs(30),
            Duration::from_secs(60),
            Duration::from_secs(120),
            Duration::from_secs(240),
            Duration::from_secs(480),
            MAX_RATE_LIMIT_BACKOFF,
            MAX_RATE_LIMIT_BACKOFF,
        ];
        for (idx, expected) in expected_bases.iter().enumerate() {
            let attempt = u32::try_from(idx + 1).unwrap();
            assert_eq!(
                compute_runner_acquisition_backoff_delay_with_sample(attempt, 0),
                *expected,
                "zero-jitter base mismatch for attempt {attempt}"
            );

            let jittered = compute_runner_acquisition_backoff_delay_with_sample(attempt, u64::MAX);
            assert!(
                jittered >= *expected,
                "jittered delay {jittered:?} below base {expected:?} for attempt {attempt}"
            );
            assert!(
                jittered <= MAX_RATE_LIMIT_BACKOFF,
                "jittered delay {jittered:?} exceeded cap for attempt {attempt}"
            );
            if *expected < MAX_RATE_LIMIT_BACKOFF {
                assert!(
                    jittered > *expected,
                    "expected positive jitter for attempt {attempt} with max sample"
                );
                assert!(jittered <= *expected + (*expected / 4));
            }
        }

        for _ in 0..32 {
            let d1 = compute_runner_acquisition_backoff_delay(1);
            assert!(d1 >= BASE_POLL_INTERVAL);
            assert!(d1 <= BASE_POLL_INTERVAL + (BASE_POLL_INTERVAL / 4));
            let d_cap = compute_runner_acquisition_backoff_delay(10);
            assert_eq!(d_cap, MAX_RATE_LIMIT_BACKOFF);
        }
    }

    type TestSummaryMap = HashMap<i64, Result<github_mcp::ActionRunFailureSummary, String>>;

    struct TestActionFailureRepo {
        conn: Arc<Mutex<rusqlite::Connection>>,
        summaries_by_run: Arc<Mutex<TestSummaryMap>>,
    }

    impl PrPollerRepo for TestActionFailureRepo {
        fn list_tracked_open_prs(&self) -> Result<Vec<TrackedPrTarget>, String> {
            let conn = self.conn.lock().unwrap();
            db::list_tracked_open_prs(&conn).map_err(|e| e.to_string())
        }
        fn upsert_pr_status_cache(
            &self,
            record: &PrStatusRecord,
        ) -> Result<PrStatusRecord, String> {
            let conn = self.conn.lock().unwrap();
            db::upsert_pr_status_cache(&conn, record)
        }
        fn get_task(&self, task_id: i64) -> Result<Option<db::Task>, String> {
            let conn = self.conn.lock().unwrap();
            db::get_task(&conn, task_id).map_err(|e| e.to_string())
        }
        fn list_task_steps(&self, task_id: i64) -> Result<Vec<db::TaskStep>, String> {
            let conn = self.conn.lock().unwrap();
            db::list_task_steps(&conn, task_id).map_err(|e| e.to_string())
        }
        fn get_notification_context(&self, _: i64, _: bool) -> Option<(bool, Option<String>)> {
            Some((false, None))
        }
        fn get_project_github_token<'a>(
            &'a self,
            _: &'a reqwest::Client,
            _: i64,
            _: &'a GithubApiConfig,
        ) -> PollerBoxFuture<'a, Result<Option<String>, String>> {
            Box::pin(async { Ok(Some("ghu_test".to_string())) })
        }
        fn fetch_action_run_failure_summary<'a>(
            &'a self,
            _: &'a reqwest::Client,
            _: i64,
            request: github_mcp::ActionRunSummaryRequest<'a>,
            _: &'a GithubApiConfig,
        ) -> PollerBoxFuture<'a, Result<github_mcp::ActionRunFailureSummary, String>> {
            let res = self
                .summaries_by_run
                .lock()
                .unwrap()
                .get(&request.run_id)
                .cloned()
                .unwrap_or_else(|| {
                    Ok(github_mcp::ActionRunFailureSummary {
                        step: String::new(),
                        logs: String::new(),
                    })
                });
            Box::pin(async move { res })
        }
    }

    struct TestActionFailureSink {
        triggered: Mutex<Vec<(i64, PrActionFailureStepConfig)>>,
    }

    impl TestActionFailureSink {
        fn new() -> Self {
            Self {
                triggered: Mutex::new(Vec::new()),
            }
        }
    }

    impl PrNotificationSink for TestActionFailureSink {
        fn emit_poll_status(&self, _: &PrPollStatusPayload) {}
        fn emit_pr_updated(&self, _: &PrUpdatedPayload) {}
        fn notify_pr_ready(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
        fn notify_pr_merged(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
        fn trigger_pr_action_failure_sub_workflow(
            &self,
            task_id: i64,
            action_failure: PrActionFailureStepConfig,
        ) -> Result<bool, String> {
            self.triggered
                .lock()
                .unwrap()
                .push((task_id, action_failure));
            Ok(true)
        }
    }

    fn setup_action_failure_test_task(
        issue_key: &str,
        pr_url: &str,
        watched_workflows: Vec<String>,
        auto_retry: bool,
    ) -> (
        crate::test_support::TempDir,
        Arc<Mutex<rusqlite::Connection>>,
        db::Project,
        db::Task,
    ) {
        let dir = crate::test_support::tempdir().unwrap();
        let conn = rusqlite::Connection::open_in_memory().unwrap();
        db::init_schema(&conn).unwrap();
        let project = db::add_project(&conn, dir.path().to_str().unwrap()).unwrap();
        let task = db::create_task(
            &conn,
            &db::NewTask {
                project_id: project.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key,
                issue_summary: "Runner acquisition failure test",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: issue_key,
                worktree_path: dir.path().to_str().unwrap(),
                additional_context: None,
            },
        )
        .unwrap();
        db::update_task_pr_url(&conn, task.id, pr_url).unwrap();

        let pr_cfg = crate::workflow_spec::CreatePullRequestStepConfig {
            template_path: None,
            custom_template: "Body".to_string(),
            prompt: "Write PR".to_string(),
            agent: "local".to_string(),
            model: None,
            effort: None,
            base_branch: Some("main".to_string()),
            draft: false,
            review_sub_workflow: Vec::new(),
            manual_sub_workflows: Vec::new(),
            conflict_sub_workflow: Vec::new(),
            merged_sub_workflow: Vec::new(),
            action_failure_sub_workflow: Some(
                crate::workflow_spec::ActionFailureSubWorkflowConfig {
                    watched_workflows,
                    auto_retry,
                    steps: vec![crate::workflow_spec::WorkflowStepInput {
                        step_type: "script".to_string(),
                        label: Some("Handle Failure".to_string()),
                        command: "echo fix".to_string(),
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
                },
            ),
        };
        db::upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1",
            "create_pull_request",
            "Create PR",
            "completed",
            Some(pr_url),
            "",
            Some(&serde_json::to_string(&pr_cfg).unwrap()),
            true,
            true,
        )
        .unwrap();

        (dir, Arc::new(Mutex::new(conn)), project, task)
    }

    #[test]
    fn pr_action_failure_runner_acquisition_reruns_with_auto_retry_false_backs_off_and_clears_on_success()
     {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let (_dir, conn, project, task) = setup_action_failure_test_task(
            "GH-185",
            "https://github.com/acme/web/pull/185",
            vec![".github/workflows/ci.yml".to_string()],
            false,
        );

        #[derive(Clone, Copy)]
        enum Phase {
            Attempt1Failure,
            Attempt2Failure,
            Attempt2Success,
        }

        let phase = Arc::new(Mutex::new(Phase::Attempt1Failure));
        let rerun_calls = Arc::new(Mutex::new(Vec::<i64>::new()));
        let annotation_calls = Arc::new(AtomicUsize::new(0));
        let phase_ref = phase.clone();
        let rerun_ref = rerun_calls.clone();
        let ann_ref = annotation_calls.clone();

        let local_sender: LocalHttpSender = Arc::new(move |req: reqwest::Request| {
            let path = req.url().path().to_string();
            let method = req.method().clone();
            let current_phase = *phase_ref.lock().unwrap();

            if method == reqwest::Method::POST
                && path.ends_with("/actions/runs/500/rerun-failed-jobs")
            {
                rerun_ref.lock().unwrap().push(500);
                return Ok(json_response(StatusCode::CREATED, vec![], json!({})));
            }
            if path.ends_with("/actions/runs") {
                let (conclusion, attempt) = match current_phase {
                    Phase::Attempt1Failure => ("failure", 1),
                    Phase::Attempt2Failure => ("failure", 2),
                    Phase::Attempt2Success => ("success", 2),
                };
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({
                        "workflow_runs": [{
                            "id": 500,
                            "name": "CI",
                            "path": ".github/workflows/ci.yml",
                            "status": "completed",
                            "conclusion": conclusion,
                            "run_attempt": attempt,
                            "html_url": "https://github.com/acme/web/actions/runs/500"
                        }]
                    }),
                ));
            }
            if path.ends_with("/actions/runs/500/jobs") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({
                        "jobs": [{
                            "id": 9001,
                            "name": "build",
                            "conclusion": "failure",
                            "check_run_url": "https://api.github.com/repos/acme/web/check-runs/9001",
                            "steps": []
                        }]
                    }),
                ));
            }
            if path.ends_with("/check-runs/9001/annotations") {
                ann_ref.fetch_add(1, Ordering::SeqCst);
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!([{
                        "path": ".github",
                        "start_line": 1,
                        "end_line": 1,
                        "annotation_level": "failure",
                        "message": "The job was not acquired by Runner of type hosted even after multiple attempts"
                    }]),
                ));
            }
            panic!("unexpected request: {method} {path}");
        });

        let repo = TestActionFailureRepo {
            conn,
            summaries_by_run: Arc::new(Mutex::new(HashMap::new())),
        };
        let sink = TestActionFailureSink::new();
        let poller = PrPollerState::new();
        let http = reqwest::Client::new();
        let config = GithubApiConfig::with_local_sender("http://mock.github.local", local_sender);
        let rt = tokio::runtime::Runtime::new().unwrap();
        let t0 = UNIX_EPOCH + Duration::from_secs(1_700_000_000);

        rt.block_on(async {
            // 1. Even with auto_retry = false, runner acquisition failure reruns attempt 1 and skips AI agent.
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo, &poller, &http, &config, &sink, "ghu_test", task.id, project.id, "acme",
                "web", "sha-185", t0,
            )
            .await;

            assert_eq!(*rerun_calls.lock().unwrap(), vec![500]);
            assert!(sink.triggered.lock().unwrap().is_empty());
            assert_eq!(annotation_calls.load(Ordering::SeqCst), 1);

            let bo1 = poller.runner_acquisition_backoff(task.id, 500).unwrap();
            assert_eq!(bo1.retry_count, 1);
            assert_eq!(bo1.last_rerun_attempt, Some(1));
            let delay1 = bo1.next_retry_at.duration_since(t0).unwrap();
            assert!(delay1 >= BASE_POLL_INTERVAL);
            assert!(delay1 <= BASE_POLL_INTERVAL + (BASE_POLL_INTERVAL / 4));

            // 2. While run_attempt is still 1, do not rerun again even after next_retry_at.
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo,
                &poller,
                &http,
                &config,
                &sink,
                "ghu_test",
                task.id,
                project.id,
                "acme",
                "web",
                "sha-185",
                bo1.next_retry_at + Duration::from_secs(5),
            )
            .await;
            assert_eq!(*rerun_calls.lock().unwrap(), vec![500]);

            // 3. Attempt 2 fails BEFORE next_retry_at -> backoff prevents immediate rerun and AI trigger.
            *phase.lock().unwrap() = Phase::Attempt2Failure;
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo,
                &poller,
                &http,
                &config,
                &sink,
                "ghu_test",
                task.id,
                project.id,
                "acme",
                "web",
                "sha-185",
                t0 + Duration::from_secs(10),
            )
            .await;
            assert_eq!(*rerun_calls.lock().unwrap(), vec![500]);
            assert!(sink.triggered.lock().unwrap().is_empty());

            // 4. Attempt 2 polled again AT next_retry_at -> reruns and doubles backoff to >= 60s.
            let t_retry2 = bo1.next_retry_at;
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo, &poller, &http, &config, &sink, "ghu_test", task.id, project.id, "acme",
                "web", "sha-185", t_retry2,
            )
            .await;
            assert_eq!(*rerun_calls.lock().unwrap(), vec![500, 500]);
            assert!(sink.triggered.lock().unwrap().is_empty());

            let bo2 = poller.runner_acquisition_backoff(task.id, 500).unwrap();
            assert_eq!(bo2.retry_count, 2);
            assert_eq!(bo2.last_rerun_attempt, Some(2));
            let delay2 = bo2.next_retry_at.duration_since(t_retry2).unwrap();
            assert!(delay2 >= Duration::from_secs(60));
            assert!(delay2 <= Duration::from_secs(75));

            // 5. Workflow run succeeds -> backoff state is cleared.
            *phase.lock().unwrap() = Phase::Attempt2Success;
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo,
                &poller,
                &http,
                &config,
                &sink,
                "ghu_test",
                task.id,
                project.id,
                "acme",
                "web",
                "sha-185",
                t_retry2 + Duration::from_secs(10),
            )
            .await;
            assert!(poller.runner_acquisition_backoff(task.id, 500).is_none());
            assert!(sink.triggered.lock().unwrap().is_empty());
        });
    }

    #[test]
    fn is_network_error_distinguishes_transport_errors_from_http_and_auth_errors() {
        assert!(is_network_error(
            "error sending request for url (https://api.github.com/repos/org/repo/pulls/1)"
        ));
        assert!(is_network_error(
            "Failed refreshing github token: connection refused"
        ));
        assert!(is_network_error("operation timed out"));
        assert!(is_network_error(
            "dns error: failed to lookup address information"
        ));
        assert!(is_network_error("Network is unreachable (os error 101)"));

        assert!(!is_network_error("GitHub API returned HTTP 403"));
        assert!(!is_network_error("Token endpoint returned HTTP 401"));
        assert!(!is_network_error(
            "Invalid GitHub PR URL: https://example.com"
        ));
        assert!(!is_network_error(
            "Assigned GitHub account 'gh-1' was not found. Reassign it in Projects."
        ));
        assert!(!is_network_error("Invalid PR JSON: EOF while parsing"));
    }

    #[test]
    fn build_network_probe_command_targets_1_1_1_1_443_with_curl_timeout() {
        let cmd = build_network_probe_command();
        assert_eq!(cmd.get_program(), "curl");
        let args: Vec<&str> = cmd
            .get_args()
            .map(|a| a.to_str().expect("utf8 curl arg"))
            .collect();
        assert_eq!(
            args,
            vec![
                "-s",
                "-o",
                "/dev/null",
                "--connect-timeout",
                "2",
                "--max-time",
                "3",
                "https://1.1.1.1:443",
            ]
        );
    }

    #[test]
    fn offline_probe_backoff_grows_exponentially_caps_at_30s_and_applies_jitter() {
        // Attempt 0: 2s base +/- 20% => [1600ms, 2400ms]
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(0, 0.0),
            Duration::from_millis(1600)
        );
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(0, 0.5),
            Duration::from_millis(2000)
        );
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(0, 1.0),
            Duration::from_millis(2400)
        );

        // Attempt 1: 4s, Attempt 2: 8s, Attempt 3: 16s, Attempt 4+: capped at 30s
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(1, 0.5),
            Duration::from_secs(4)
        );
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(2, 0.5),
            Duration::from_secs(8)
        );
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(3, 0.5),
            Duration::from_secs(16)
        );
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(4, 0.5),
            Duration::from_secs(30)
        );
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(10, 0.0),
            Duration::from_secs(24)
        );
        assert_eq!(
            compute_offline_probe_delay_with_unit_random(10, 1.0),
            Duration::from_secs(36)
        );
    }

    fn seed_two_pr_repo() -> (
        crate::test_support::TempDir,
        Arc<Mutex<rusqlite::Connection>>,
    ) {
        let (tmp, conn, _task1) = seed_poller_repo_with_task("https://github.com/org/repo/pull/42");
        {
            let guard = conn.lock().unwrap();
            let projects = db::list_projects(&guard).unwrap();
            let task2 = db::create_task(
                &guard,
                &db::NewTask {
                    project_id: projects[0].id,
                    issue_provider: "github",
                    issue_repo: Some("org/repo"),
                    issue_key: "GH-43",
                    issue_summary: "Second PR",
                    issue_status: None,
                    issue_priority: None,
                    issue_type: None,
                    issue_assignee: None,
                    issue_description: "",
                    issue_url: None,
                    worktree_name: "gh-43",
                    worktree_path: "/tmp/gh-43",
                    additional_context: None,
                },
            )
            .unwrap();
            db::update_task_pr_url(&guard, task2.id, "https://github.com/org/repo/pull/43")
                .unwrap();
        }
        (tmp, conn)
    }

    async fn wait_until<F>(mut cond: F)
    where
        F: FnMut() -> bool,
    {
        for _ in 0..200 {
            if cond() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        panic!("timed out waiting for condition");
    }

    #[test]
    fn run_pr_poller_loop_pauses_offline_retries_with_backoff_and_resets_on_recovery() {
        let (_tmp, conn) = seed_two_pr_repo();
        let repo: Arc<dyn PrPollerRepo> = Arc::new(SqlitePrPollerRepo(Arc::clone(&conn)));
        let sink = Arc::new(FakePrNotificationSink::default());
        let sink_dyn: Arc<dyn PrNotificationSink> = sink;
        let poller = PrPollerState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();

        let github_online = Arc::new(Mutex::new(false));
        let github_online_c = Arc::clone(&github_online);
        let github_requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let github_requests_c = Arc::clone(&github_requests);

        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local",
            Arc::new(move |req| {
                let path = req.url().path().to_string();
                github_requests_c.lock().unwrap().push(path.clone());
                if !*github_online_c.lock().unwrap() {
                    return Err(
                        "error sending request for url (https://api.github.com/repos/org/repo/pulls/42)"
                            .to_string(),
                    );
                }
                match path.as_str() {
                    "/repos/org/repo/pulls/42" | "/repos/org/repo/pulls/43" => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!({
                            "state": "open",
                            "merged": false,
                            "draft": false,
                            "mergeable": true,
                            "head": { "sha": "sha-1" },
                            "requested_reviewers": []
                        }),
                    )),
                    _ => Ok(json_response(StatusCode::OK, vec![], json!([]))),
                }
            }),
        );

        let probe_online = Arc::new(Mutex::new(false));
        let probe_online_c = Arc::clone(&probe_online);
        let probe_calls = Arc::new(Mutex::new(0usize));
        let probe_calls_c = Arc::clone(&probe_calls);
        let probe: NetworkProbeFn = Arc::new(move || {
            let count_c = Arc::clone(&probe_calls_c);
            let online_c = Arc::clone(&probe_online_c);
            Box::pin(async move {
                *count_c.lock().unwrap() += 1;
                *online_c.lock().unwrap()
            })
        });

        let recorded_attempts = Arc::new(Mutex::new(Vec::<u32>::new()));
        let recorded_attempts_c = Arc::clone(&recorded_attempts);
        let delay_fn: OfflineDelayFn = Arc::new(move |attempt| {
            recorded_attempts_c.lock().unwrap().push(attempt);
            Duration::from_millis(10)
        });

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let handle = tokio::spawn(run_pr_poller_loop_with_hooks(
                poller.clone(),
                repo,
                http,
                config,
                sink_dyn,
                probe,
                delay_fn,
                Duration::from_secs(60),
                Duration::ZERO,
            ));

            // 1. First PR fails with network error + probe fails -> pauses in offline state
            //    and skips second PR in the same cycle.
            wait_until(|| *probe_calls.lock().unwrap() >= 3).await;
            assert_eq!(poller.current_status().status, PR_POLL_STATUS_OFFLINE);
            assert_eq!(
                github_requests.lock().unwrap().as_slice(),
                &["/repos/org/repo/pulls/42"]
            );
            assert!(recorded_attempts.lock().unwrap().starts_with(&[0, 1, 2]));

            // 2. Recover network and probe -> resumes polling, clears offline status, polls both PRs.
            *github_online.lock().unwrap() = true;
            *probe_online.lock().unwrap() = true;
            wait_until(|| poller.current_status().status == PR_POLL_STATUS_IDLE).await;
            {
                let reqs = github_requests.lock().unwrap();
                assert!(reqs.iter().any(|p| p == "/repos/org/repo/pulls/43"));
            }

            // 3. Drop offline a second time -> backoff attempt resets to 0.
            let attempts_before_second_drop = recorded_attempts.lock().unwrap().len();
            *github_online.lock().unwrap() = false;
            *probe_online.lock().unwrap() = false;
            poller.trigger_refresh();
            wait_until(|| recorded_attempts.lock().unwrap().len() > attempts_before_second_drop)
                .await;
            assert_eq!(
                recorded_attempts.lock().unwrap()[attempts_before_second_drop],
                0
            );
            assert_eq!(poller.current_status().status, PR_POLL_STATUS_OFFLINE);

            handle.abort();
        });
    }

    #[test]
    fn pr_action_failure_runner_acquisition_http_error_retries_with_backoff_and_clears_on_untrack()
    {
        let (_dir, conn, project, task) = setup_action_failure_test_task(
            "GH-185B",
            "https://github.com/acme/web/pull/186",
            vec!["ci.yml".to_string()],
            false,
        );

        let rerun_fail = Arc::new(Mutex::new(true));
        let rerun_attempts = Arc::new(Mutex::new(Vec::<StatusCode>::new()));
        let pr_closed = Arc::new(Mutex::new(false));
        let rerun_fail_ref = rerun_fail.clone();
        let rerun_attempts_ref = rerun_attempts.clone();
        let pr_closed_ref = pr_closed.clone();

        let local_sender: LocalHttpSender = Arc::new(move |req: reqwest::Request| {
            let path = req.url().path().to_string();
            let method = req.method().clone();
            if method == reqwest::Method::POST
                && path.ends_with("/actions/runs/600/rerun-failed-jobs")
            {
                if *rerun_fail_ref.lock().unwrap() {
                    rerun_attempts_ref
                        .lock()
                        .unwrap()
                        .push(StatusCode::INTERNAL_SERVER_ERROR);
                    return Ok(json_response(
                        StatusCode::INTERNAL_SERVER_ERROR,
                        vec![],
                        json!({ "message": "Internal Error" }),
                    ));
                }
                rerun_attempts_ref.lock().unwrap().push(StatusCode::CREATED);
                return Ok(json_response(StatusCode::CREATED, vec![], json!({})));
            }
            if path.ends_with("/pulls/186") {
                let state = if *pr_closed_ref.lock().unwrap() {
                    "closed"
                } else {
                    "open"
                };
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({
                        "state": state,
                        "merged": false,
                        "draft": false,
                        "mergeable": true,
                        "head": { "sha": "sha-186", "ref": "gh-185b" },
                        "base": { "ref": "main" },
                        "requested_reviewers": []
                    }),
                ));
            }
            if path.ends_with("/pulls/186/reviews") {
                return Ok(json_response(StatusCode::OK, vec![], json!([])));
            }
            if path.ends_with("/check-runs") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({ "check_runs": [] }),
                ));
            }
            if path.ends_with("/actions/runs") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({
                        "workflow_runs": [{
                            "id": 600,
                            "name": "CI",
                            "path": ".github/workflows/ci.yml",
                            "status": "completed",
                            "conclusion": "failure",
                            "run_attempt": 1
                        }]
                    }),
                ));
            }
            if path.ends_with("/actions/runs/600/jobs") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({
                        "jobs": [{
                            "id": 9100,
                            "conclusion": "failure",
                            "steps": []
                        }]
                    }),
                ));
            }
            if path.ends_with("/check-runs/9100/annotations") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!([{
                        "message": "The job was not acquired by Runner of type hosted even after multiple attempts"
                    }]),
                ));
            }
            panic!("unexpected request: {method} {path}");
        });

        let repo = TestActionFailureRepo {
            conn,
            summaries_by_run: Arc::new(Mutex::new(HashMap::from([(
                600,
                Err("HTTP 404: logs not found".to_string()),
            )]))),
        };
        let sink = TestActionFailureSink::new();
        let poller = PrPollerState::new();
        let http = reqwest::Client::new();
        let config = GithubApiConfig::with_local_sender("http://mock.github.local", local_sender);
        let rt = tokio::runtime::Runtime::new().unwrap();
        let t0 = UNIX_EPOCH + Duration::from_secs(1_700_000_000);

        rt.block_on(async {
            // 1. rerun-failed-jobs returns HTTP 500 -> schedules backoff, does NOT set last_rerun_attempt.
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo, &poller, &http, &config, &sink, "ghu_test", task.id, project.id, "acme",
                "web", "sha-186", t0,
            )
            .await;
            assert_eq!(
                *rerun_attempts.lock().unwrap(),
                vec![StatusCode::INTERNAL_SERVER_ERROR]
            );
            assert!(sink.triggered.lock().unwrap().is_empty());
            let bo1 = poller.runner_acquisition_backoff(task.id, 600).unwrap();
            assert_eq!(bo1.retry_count, 1);
            assert_eq!(bo1.last_rerun_attempt, None);
            assert_eq!(bo1.confirmed_failure_attempt, 1);

            // 2. Poll before next_retry_at -> skips rerun.
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo,
                &poller,
                &http,
                &config,
                &sink,
                "ghu_test",
                task.id,
                project.id,
                "acme",
                "web",
                "sha-186",
                t0 + Duration::from_secs(5),
            )
            .await;
            assert_eq!(rerun_attempts.lock().unwrap().len(), 1);

            // 3. Poll at next_retry_at when GitHub recovers -> retries same attempt 1 and succeeds.
            *rerun_fail.lock().unwrap() = false;
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo,
                &poller,
                &http,
                &config,
                &sink,
                "ghu_test",
                task.id,
                project.id,
                "acme",
                "web",
                "sha-186",
                bo1.next_retry_at,
            )
            .await;
            assert_eq!(
                *rerun_attempts.lock().unwrap(),
                vec![StatusCode::INTERNAL_SERVER_ERROR, StatusCode::CREATED]
            );
            let bo2 = poller.runner_acquisition_backoff(task.id, 600).unwrap();
            assert_eq!(bo2.retry_count, 2);
            assert_eq!(bo2.last_rerun_attempt, Some(1));

            // 4. PR closes -> poll_single_pr clears backoff state when PR stops tracking.
            *pr_closed.lock().unwrap() = true;
            let mut last_polled: Option<u64> = None;
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert!(poller.runner_acquisition_backoff(task.id, 600).is_none());

            // 5. Also verify poll_cycle_with_stagger clears backoff if task is archived/untracked.
            poller.record_runner_acquisition_backoff(task.id, 600, bo2);
            assert!(poller.runner_acquisition_backoff(task.id, 600).is_some());
            poll_cycle_with_stagger(
                &repo,
                &http,
                &config,
                &poller,
                &sink,
                &mut last_polled,
                Duration::ZERO,
            )
            .await;
            assert!(poller.runner_acquisition_backoff(task.id, 600).is_none());
        });
    }

    #[test]
    fn pr_action_failure_real_ci_failures_with_or_without_logs_still_trigger_ai_agent() {
        let (_dir, conn, project, task) = setup_action_failure_test_task(
            "GH-185C",
            "https://github.com/acme/web/pull/187",
            vec!["ci.yml".to_string()],
            false,
        );

        let local_sender: LocalHttpSender = Arc::new(move |req: reqwest::Request| {
            let path = req.url().path().to_string();
            let method = req.method().clone();
            if path.ends_with("/actions/runs") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({
                        "workflow_runs": [
                            {
                                "id": 701,
                                "name": "CI",
                                "path": ".github/workflows/ci.yml",
                                "status": "completed",
                                "conclusion": "failure",
                                "run_attempt": 1
                            },
                            {
                                "id": 702,
                                "name": "CI",
                                "path": ".github/workflows/ci.yml",
                                "status": "completed",
                                "conclusion": "failure",
                                "run_attempt": 1
                            }
                        ]
                    }),
                ));
            }
            if path.ends_with("/actions/runs/702/jobs") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!({
                        "jobs": [{
                            "id": 9202,
                            "conclusion": "failure",
                            "steps": [{ "name": "Run tests" }]
                        }]
                    }),
                ));
            }
            if path.ends_with("/check-runs/9202/annotations") {
                return Ok(json_response(
                    StatusCode::OK,
                    vec![],
                    json!([{
                        "message": "Process completed with exit code 1."
                    }]),
                ));
            }
            panic!("unexpected request: {method} {path}");
        });

        let repo = TestActionFailureRepo {
            conn,
            summaries_by_run: Arc::new(Mutex::new(HashMap::from([
                (
                    701,
                    Ok(github_mcp::ActionRunFailureSummary {
                        step: "Run tests".to_string(),
                        logs: "FAIL tests/unit.test.js\nExpected 2 to equal 1".to_string(),
                    }),
                ),
                (
                    702,
                    Ok(github_mcp::ActionRunFailureSummary {
                        step: "Run tests".to_string(),
                        logs: String::new(),
                    }),
                ),
            ]))),
        };
        let sink = TestActionFailureSink::new();
        let poller = PrPollerState::new();
        let t0 = UNIX_EPOCH + Duration::from_secs(1_700_000_000);
        // Seed prior runner acquisition backoff on 701 to confirm a real CI failure clears it.
        poller.record_runner_acquisition_backoff(
            task.id,
            701,
            RunnerAcquisitionBackoffState {
                retry_count: 1,
                last_rerun_attempt: Some(0),
                confirmed_failure_attempt: 0,
                next_retry_at: t0 + Duration::from_secs(30),
            },
        );
        let http = reqwest::Client::new();
        let config = GithubApiConfig::with_local_sender("http://mock.github.local", local_sender);
        let rt = tokio::runtime::Runtime::new().unwrap();

        rt.block_on(async {
            detect_and_trigger_pr_action_failure_sub_workflows_at(
                &repo, &poller, &http, &config, &sink, "ghu_test", task.id, project.id, "acme",
                "web", "sha-187", t0,
            )
            .await;
        });

        let triggered = sink.triggered.lock().unwrap();
        assert_eq!(triggered.len(), 2);
        assert_eq!(triggered[0].1.github_run_id, 701);
        assert_eq!(
            triggered[0].1.logs,
            "FAIL tests/unit.test.js\nExpected 2 to equal 1"
        );
        assert_eq!(triggered[1].1.github_run_id, 702);
        assert_eq!(triggered[1].1.logs, "");
        assert!(poller.runner_acquisition_backoff(task.id, 701).is_none());
        assert!(poller.runner_acquisition_backoff(task.id, 702).is_none());
    }

    #[test]
    fn run_pr_poller_loop_manual_refresh_immediately_probes_while_offline() {
        let (_tmp, conn, _task_id) =
            seed_poller_repo_with_task("https://github.com/org/repo/pull/42");
        let repo: Arc<dyn PrPollerRepo> = Arc::new(SqlitePrPollerRepo(Arc::clone(&conn)));
        let sink = Arc::new(FakePrNotificationSink::default());
        let sink_dyn: Arc<dyn PrNotificationSink> = sink;
        let poller = PrPollerState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();

        let github_online = Arc::new(Mutex::new(false));
        let github_online_c = Arc::clone(&github_online);
        let github_calls = Arc::new(Mutex::new(0usize));
        let github_calls_c = Arc::clone(&github_calls);

        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local",
            Arc::new(move |req| {
                *github_calls_c.lock().unwrap() += 1;
                if !*github_online_c.lock().unwrap() {
                    return Err("connection refused".to_string());
                }
                match req.url().path() {
                    "/repos/org/repo/pulls/42" => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!({
                            "state": "open",
                            "merged": false,
                            "draft": false,
                            "mergeable": true,
                            "head": { "sha": "sha-1" },
                            "requested_reviewers": []
                        }),
                    )),
                    _ => Ok(json_response(StatusCode::OK, vec![], json!([]))),
                }
            }),
        );

        let probe_online = Arc::new(Mutex::new(false));
        let probe_online_c = Arc::clone(&probe_online);
        let probe_calls = Arc::new(Mutex::new(0usize));
        let probe_calls_c = Arc::clone(&probe_calls);
        let probe: NetworkProbeFn = Arc::new(move || {
            let count_c = Arc::clone(&probe_calls_c);
            let online_c = Arc::clone(&probe_online_c);
            Box::pin(async move {
                *count_c.lock().unwrap() += 1;
                *online_c.lock().unwrap()
            })
        });

        // Large backoff delay ensures timer cannot fire during test unless trigger_refresh wakes it.
        let delay_fn: OfflineDelayFn = Arc::new(|_| Duration::from_secs(30));

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let handle = tokio::spawn(run_pr_poller_loop_with_hooks(
                poller.clone(),
                repo,
                http,
                config,
                sink_dyn,
                probe,
                delay_fn,
                Duration::from_secs(60),
                Duration::ZERO,
            ));

            wait_until(|| poller.current_status().status == PR_POLL_STATUS_OFFLINE).await;
            let initial_probes = *probe_calls.lock().unwrap();
            let initial_github_calls = *github_calls.lock().unwrap();
            assert_eq!(initial_probes, 1);
            assert_eq!(initial_github_calls, 1);

            // Manual trigger while still offline runs probe immediately without touching GitHub.
            poller.trigger_refresh();
            wait_until(|| *probe_calls.lock().unwrap() == 2).await;
            assert_eq!(*github_calls.lock().unwrap(), initial_github_calls);
            assert_eq!(poller.current_status().status, PR_POLL_STATUS_OFFLINE);

            // Manual trigger after network returns runs probe immediately and resumes polling.
            *github_online.lock().unwrap() = true;
            *probe_online.lock().unwrap() = true;
            poller.trigger_refresh();
            wait_until(|| poller.current_status().status == PR_POLL_STATUS_IDLE).await;
            assert_eq!(*probe_calls.lock().unwrap(), 3);
            assert!(*github_calls.lock().unwrap() > initial_github_calls);

            handle.abort();
        });
    }

    #[test]
    fn run_pr_poller_loop_ignores_non_network_errors_and_stays_online_when_probe_succeeds() {
        let (_tmp, conn) = seed_two_pr_repo();
        let repo: Arc<dyn PrPollerRepo> = Arc::new(SqlitePrPollerRepo(Arc::clone(&conn)));
        let sink = Arc::new(FakePrNotificationSink::default());
        let sink_dyn: Arc<dyn PrNotificationSink> = sink.clone();
        let poller = PrPollerState::new();
        let http = reqwest::Client::builder().no_proxy().build().unwrap();

        let mode = Arc::new(Mutex::new("http_403"));
        let mode_c = Arc::clone(&mode);
        let github_requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let github_requests_c = Arc::clone(&github_requests);

        let config = GithubApiConfig::with_local_sender(
            "http://mock.github.local",
            Arc::new(move |req| {
                let path = req.url().path().to_string();
                github_requests_c.lock().unwrap().push(path.clone());
                match *mode_c.lock().unwrap() {
                    "http_403" => Ok(empty_response(
                        StatusCode::FORBIDDEN,
                        vec![("x-ratelimit-remaining", "4999")],
                    )),
                    "network_err_pr1" if path == "/repos/org/repo/pulls/42" => {
                        Err("error sending request for url (https://api.github.com)".to_string())
                    }
                    _ => Ok(json_response(
                        StatusCode::OK,
                        vec![],
                        json!({
                            "state": "open",
                            "merged": false,
                            "draft": false,
                            "mergeable": true,
                            "head": { "sha": "sha-1" },
                            "requested_reviewers": []
                        }),
                    )),
                }
            }),
        );

        let probe_calls = Arc::new(Mutex::new(0usize));
        let probe_calls_c = Arc::clone(&probe_calls);
        let probe: NetworkProbeFn = Arc::new(move || {
            let count_c = Arc::clone(&probe_calls_c);
            Box::pin(async move {
                *count_c.lock().unwrap() += 1;
                true
            })
        });
        let delay_fn: OfflineDelayFn = Arc::new(|_| Duration::from_millis(10));

        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap();

        rt.block_on(async {
            let handle = tokio::spawn(run_pr_poller_loop_with_hooks(
                poller.clone(),
                repo,
                http,
                config,
                sink_dyn,
                probe,
                delay_fn,
                Duration::from_secs(60),
                Duration::ZERO,
            ));

            // HTTP 403 does not trigger probe or offline status.
            wait_until(|| {
                github_requests.lock().unwrap().len() >= 2
                    && poller.current_status().status == PR_POLL_STATUS_IDLE
            })
            .await;
            assert_eq!(*probe_calls.lock().unwrap(), 0);
            assert!(
                !sink
                    .poll_statuses
                    .lock()
                    .unwrap()
                    .iter()
                    .any(|s| s.status == PR_POLL_STATUS_OFFLINE)
            );

            // Network error when probe succeeds runs probe once, continues polling PR #43, stays online.
            *mode.lock().unwrap() = "network_err_pr1";
            github_requests.lock().unwrap().clear();
            poller.trigger_refresh();
            wait_until(|| {
                *probe_calls.lock().unwrap() == 1
                    && poller.current_status().status == PR_POLL_STATUS_IDLE
                    && github_requests
                        .lock()
                        .unwrap()
                        .iter()
                        .any(|p| p == "/repos/org/repo/pulls/43")
            })
            .await;
            assert!(
                !sink
                    .poll_statuses
                    .lock()
                    .unwrap()
                    .iter()
                    .any(|s| s.status == PR_POLL_STATUS_OFFLINE)
            );

            handle.abort();
        });
    }
}
