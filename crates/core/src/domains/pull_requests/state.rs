use super::github::{
    ActionRunFailureSummary, ActionRunSummaryRequest, AggregateChecksOutcome, PullRequestDetails,
    parse_pr_url,
};
use super::repository::{
    PrStatusRecord, TrackedPrTarget, list_tracked_open_prs, upsert_pr_status_cache,
};
use crate::domains::connectors::github::{
    GITHUB_REST_LOG_LABEL, GithubCredentialsExpiredPayload, GithubEndpoints,
    get_project_github_token_with_endpoints, mark_project_github_credentials_expired,
};
use crate::domains::connectors::mcp::{
    HttpFallbackTransport, HttpRequestLogSnapshot, HttpResponseData, log_http_exchange,
    send_built_reqwest,
};
use crate::domains::settings::{
    is_pr_merged_notifications_enabled, is_pr_ready_notifications_enabled,
};
use crate::domains::tasks::{Task, TaskStep, get_task, list_task_steps};
use crate::domains::workflows::{
    PrActionFailureStepConfig, PrConflictStepConfig, PrMergedStepConfig,
    PrReadyForReviewStepConfig, PrReviewStepConfig,
};
use reqwest::StatusCode;
use reqwest::header::{ACCEPT, AUTHORIZATION, HeaderMap, USER_AGENT};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::future::Future;
use std::pin::Pin;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::Notify;

pub(super) const BASE_POLL_INTERVAL: Duration = Duration::from_secs(30);
pub(super) const MAX_RATE_LIMIT_BACKOFF: Duration = Duration::from_secs(15 * 60);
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
    pub http_fallback: Option<HttpFallbackTransport>,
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

    pub fn with_http_fallback(mut self, fallback: Option<HttpFallbackTransport>) -> Self {
        self.http_fallback = fallback;
        self
    }

    pub fn base_url(&self) -> &str {
        self.api_base_url.trim_end_matches('/')
    }
}

pub fn github_endpoints_from_config(config: &GithubApiConfig) -> GithubEndpoints {
    GithubEndpoints {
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
    fn trigger_pr_ready_for_review_sub_workflow(
        &self,
        _task_id: i64,
        _ready: PrReadyForReviewStepConfig,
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
    fn emit_github_credentials_expired(&self, _payload: &GithubCredentialsExpiredPayload) {}
}

pub type PollerBoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

pub trait PrPollerRepo: Send + Sync {
    fn list_tracked_open_prs(&self) -> Result<Vec<TrackedPrTarget>, String>;
    fn upsert_pr_status_cache(&self, record: &PrStatusRecord) -> Result<PrStatusRecord, String>;
    fn get_task(&self, task_id: i64) -> Result<Option<Task>, String>;
    fn list_task_steps(&self, _task_id: i64) -> Result<Vec<TaskStep>, String> {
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
    ) -> Option<GithubCredentialsExpiredPayload> {
        None
    }
    fn fetch_full_pr_details<'a>(
        &'a self,
        _http: &'a reqwest::Client,
        _project_id: i64,
        _pr_url: &'a str,
        _config: &'a GithubApiConfig,
    ) -> PollerBoxFuture<'a, Option<PullRequestDetails>> {
        Box::pin(async { None })
    }
    fn fetch_action_run_failure_summary<'a>(
        &'a self,
        _http: &'a reqwest::Client,
        _project_id: i64,
        _request: ActionRunSummaryRequest<'a>,
        _config: &'a GithubApiConfig,
    ) -> PollerBoxFuture<'a, Result<ActionRunFailureSummary, String>> {
        Box::pin(async {
            Ok(ActionRunFailureSummary {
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
        is_pr_merged_notifications_enabled(conn).unwrap_or(true)
    } else {
        is_pr_ready_notifications_enabled(conn).unwrap_or(true)
    };
    let summary = get_task(conn, task_id)
        .ok()
        .flatten()
        .map(|t| format!("{} — {}", t.issue_key, t.issue_summary));
    Some((enabled, summary))
}

pub struct SqlitePrPollerRepo(pub Arc<Mutex<rusqlite::Connection>>);

impl PrPollerRepo for SqlitePrPollerRepo {
    fn list_tracked_open_prs(&self) -> Result<Vec<TrackedPrTarget>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        list_tracked_open_prs(&conn).map_err(|e| e.to_string())
    }

    fn upsert_pr_status_cache(&self, record: &PrStatusRecord) -> Result<PrStatusRecord, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        upsert_pr_status_cache(&conn, record)
    }

    fn get_task(&self, task_id: i64) -> Result<Option<Task>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        get_task(&conn, task_id).map_err(|e| e.to_string())
    }

    fn list_task_steps(&self, task_id: i64) -> Result<Vec<TaskStep>, String> {
        let conn = self.0.lock().map_err(|e| e.to_string())?;
        list_task_steps(&conn, task_id).map_err(|e| e.to_string())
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
            get_project_github_token_with_endpoints(http, &self.0, project_id, &endpoints).await
        })
    }

    fn mark_project_github_credentials_expired(
        &self,
        project_id: i64,
        err: &str,
    ) -> Option<GithubCredentialsExpiredPayload> {
        mark_project_github_credentials_expired(&self.0, project_id, err)
    }
}

pub(super) struct PollerHttpResponse {
    pub status: StatusCode,
    pub headers: HeaderMap,
    pub body: Vec<u8>,
}

pub(super) const PR_POLLER_LOG_TARGET: &str = "pull_requests.poller";

pub(super) async fn send_github_request(
    http: &reqwest::Client,
    config: &GithubApiConfig,
    req_builder: reqwest::RequestBuilder,
) -> Result<PollerHttpResponse, String> {
    let req = match req_builder.build() {
        Ok(req) => req,
        Err(e) => {
            let err = e.to_string();
            crate::logging::debug(
                PR_POLLER_LOG_TARGET,
                "GitHub REST request build failed",
                serde_json::json!({
                    "origin_error": crate::logging::redact_string(&err),
                }),
            );
            return Err(err);
        }
    };
    let snapshot = HttpRequestLogSnapshot::from_request(&req);
    let started_at = std::time::Instant::now();

    #[cfg(test)]
    let result: Result<HttpResponseData, String> = if let Some(ref sender) = config.local_sender {
        sender(req).map(|resp| HttpResponseData {
            status: resp.status,
            headers: resp.headers,
            body: resp.body,
        })
    } else {
        send_built_reqwest(http, req, config.http_fallback.as_ref()).await
    };

    #[cfg(not(test))]
    let result: Result<HttpResponseData, String> =
        send_built_reqwest(http, req, config.http_fallback.as_ref()).await;

    let duration_ms = started_at.elapsed().as_millis() as u64;
    log_http_exchange(
        PR_POLLER_LOG_TARGET,
        GITHUB_REST_LOG_LABEL,
        &snapshot,
        duration_ms,
        &result,
    );

    result.map(|resp| PollerHttpResponse {
        status: resp.status,
        headers: resp.headers,
        body: resp.body,
    })
}

pub(super) fn github_api_request(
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
    pub details: PullRequestDetails,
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

    pub(super) fn notify_handle(&self) -> Arc<Notify> {
        Arc::clone(&self.notify)
    }

    pub fn current_status(&self) -> PrPollStatusPayload {
        self.status
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    pub fn get_pr_details(&self, task_id: i64, pr_url: &str) -> Option<PullRequestDetails> {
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
    ) -> Option<PullRequestDetails> {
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
        details: PullRequestDetails,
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

    pub(super) fn update_and_emit(
        &self,
        sink: &dyn PrNotificationSink,
        payload: PrPollStatusPayload,
    ) {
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
    let mut seen_tasks = HashSet::with_capacity(records.len());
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
            mergeable_state: None,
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
        "failure" | "failed" => AggregateChecksOutcome::Failed.as_mcp_str(),
        "pending" | "running" => AggregateChecksOutcome::Running.as_mcp_str(),
        "success" | "passed" => AggregateChecksOutcome::Passed.as_mcp_str(),
        _ => AggregateChecksOutcome::None.as_mcp_str(),
    }
    .to_string()
}

pub(super) fn system_time_to_ms(t: SystemTime) -> Option<u64> {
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
    pub mergeable_state: Option<String>,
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
    pub details: Option<PullRequestDetails>,
}

impl PrUpdatedPayload {
    pub fn with_details(mut self, details: PullRequestDetails) -> Self {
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
            pr_number: parse_pr_url(&r.pr_url).map(|(_, _, n)| n),
            pr_state: r.pr_state.clone(),
            merged: r.merged,
            draft: r.draft,
            mergeable: r.mergeable,
            mergeable_state: r.mergeable_state.clone(),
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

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

        let rec = PrStatusRecord {
            task_id: 1,
            pr_url: "https://github.com/org/repo/pull/42".to_string(),
            pr_state: "open".to_string(),
            merged: false,
            draft: false,
            mergeable: Some(true),
            mergeable_state: Some("clean".to_string()),
            head_sha: Some("abc".to_string()),
            review_status: Some("approved".to_string()),
            ci_status: Some("success".to_string()),
            requested_reviewers: vec!["alice".to_string(), "bob".to_string()],
            pr_etag: None,
            pr_last_modified: None,
            checks_etag: None,
            github_updated_at: Some("2026-11-28T09:00:00Z".to_string()),
            last_checked_at: None,
            last_error: Some("temporary".to_string()),
            updated_at: String::new(),
        };
        let updated = PrUpdatedPayload::from(&rec);
        let updated_json = serde_json::to_value(&updated).unwrap();
        assert_eq!(updated_json["task_id"], 1);
        assert_eq!(updated_json["pr_url"], rec.pr_url);
        assert_eq!(updated_json["pr_state"], "open");
        assert_eq!(updated_json["merged"], false);
        assert_eq!(updated_json["draft"], false);
        assert_eq!(updated_json["mergeable"], true);
        assert_eq!(updated_json["mergeable_state"], "clean");
        assert_eq!(updated_json["head_sha"], "abc");
        assert_eq!(updated_json["review_status"], "approved");
        assert_eq!(updated_json["ci_status"], "success");
        assert_eq!(updated_json["requested_reviewers"], json!(["alice", "bob"]));
        assert_eq!(updated_json["github_updated_at"], "2026-11-28T09:00:00Z");
        assert_eq!(updated_json["last_error"], "temporary");
    }
}
