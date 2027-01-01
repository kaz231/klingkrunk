use super::github::{ActionRunFailureSummary, ActionRunSummaryRequest};
use super::state::{
    BASE_POLL_INTERVAL, GithubApiConfig, MAX_RATE_LIMIT_BACKOFF, PrNotificationSink, PrPollerRepo,
    PrPollerState, RunnerAcquisitionBackoffState, github_api_request, send_github_request,
};
use crate::domains::workflows::{
    ACTION_FAILURE_STATUS_CANCELLED, ACTION_FAILURE_STATUS_FAILED, PrActionFailureStepConfig,
    PrConflictStepConfig, PrMergedStepConfig, PrReadyForReviewStepConfig, PrReviewComment,
    PrReviewStepConfig, REVIEW_TYPE_COMMENTS, REVIEW_TYPE_REQUEST_CHANGES,
    STEP_TYPE_PR_ACTION_FAILURE, STEP_TYPE_PR_CONFLICT, STEP_TYPE_PR_MERGED, WorkflowNodeEvent,
};
use crate::workflow_runner::{
    find_task_pr_event_handler, find_task_pr_step_action_failure_sub_workflow,
    find_task_pr_step_conflict_sub_workflow, find_task_pr_step_merged_sub_workflow,
    find_task_pr_step_sub_workflow, review_step_key,
};
use serde::Deserialize;
use serde_json::Value;
use std::collections::HashSet;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const RUNNER_ACQUISITION_FAILURE_MESSAGE: &str =
    "The job was not acquired by Runner of type hosted even after multiple attempts";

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
                crate::logging::warn(
                    "pull_requests.triggers",
                    "Unexpected GitHub PR review payload",
                    serde_json::json!({
                        "origin_error": err.to_string(),
                        "response": snippet,
                    }),
                );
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Unexpected GitHub review comments payload",
                serde_json::json!({
                    "owner": owner,
                    "repo": repo,
                    "pull_number": pull_number,
                    "review_id": review_id,
                    "origin_error": err.to_string(),
                    "response": snippet,
                }),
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
pub(super) async fn detect_and_trigger_pr_review_sub_workflows(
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to list task steps during PR trigger evaluation",
                serde_json::json!({ "task_id": task_id, "origin_error": err }),
            );
            return;
        }
    };
    let parent_step_key = if let Some(target) =
        find_task_pr_event_handler(&existing_steps, WorkflowNodeEvent::CodeReviewAssigned)
    {
        target.parent_step_key
    } else if let Some((parent_step_key, _sub_steps)) =
        find_task_pr_step_sub_workflow(&existing_steps)
    {
        parent_step_key
    } else {
        return;
    };

    let processed_keys: HashSet<&str> =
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
                crate::logging::warn(
                    "pull_requests.triggers",
                    "Failed to fetch GitHub PR review comments",
                    serde_json::json!({
                        "task_id": task_id,
                        "review_id": dto.id,
                        "origin_error": err,
                    }),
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to trigger PR review sub-workflow",
                serde_json::json!({
                    "task_id": task_id,
                    "review_id": dto.id,
                    "origin_error": err,
                }),
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn detect_and_trigger_pr_conflict_sub_workflow(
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to list task steps during PR trigger evaluation",
                serde_json::json!({ "task_id": task_id, "origin_error": err }),
            );
            return;
        }
    };
    let (parent_step_key, configured_base) = if let Some(target) =
        find_task_pr_event_handler(&existing_steps, WorkflowNodeEvent::PrConflict)
    {
        (target.parent_step_key, target.base_branch)
    } else if let Some((parent_step_key, configured_base, _sub_steps)) =
        find_task_pr_step_conflict_sub_workflow(&existing_steps)
    {
        (parent_step_key, configured_base)
    } else {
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to trigger PR conflict sub-workflow",
                serde_json::json!({
                    "task_id": task_id,
                    "head_sha": trimmed_sha,
                    "origin_error": err,
                }),
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn detect_and_trigger_pr_merged_sub_workflow(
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to list task steps during PR trigger evaluation",
                serde_json::json!({ "task_id": task_id, "origin_error": err }),
            );
            return;
        }
    };
    let (parent_step_key, configured_base) = if let Some(target) =
        find_task_pr_event_handler(&existing_steps, WorkflowNodeEvent::Merged)
    {
        (target.parent_step_key, target.base_branch)
    } else if let Some((parent_step_key, configured_base, _sub_steps)) =
        find_task_pr_step_merged_sub_workflow(&existing_steps)
    {
        (parent_step_key, configured_base)
    } else {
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to trigger PR merged sub-workflow",
                serde_json::json!({
                    "task_id": task_id,
                    "pr_url": trimmed_url,
                    "origin_error": err,
                }),
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) fn detect_and_trigger_pr_ready_for_review_sub_workflow(
    repo_store: &dyn PrPollerRepo,
    sink: &dyn PrNotificationSink,
    task_id: i64,
    pr_url: &str,
    pull_number: u64,
    base_branch: Option<&str>,
    head_branch: Option<&str>,
    pr_title: Option<&str>,
    pr_body: Option<&str>,
    ready_at: Option<&str>,
) {
    let existing_steps = match repo_store.list_task_steps(task_id) {
        Ok(steps) => steps,
        Err(err) => {
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to list task steps during PR trigger evaluation",
                serde_json::json!({ "task_id": task_id, "origin_error": err }),
            );
            return;
        }
    };
    let Some(target) =
        find_task_pr_event_handler(&existing_steps, WorkflowNodeEvent::PrReadyForReview)
    else {
        return;
    };

    let resolved_base = base_branch
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            target
                .base_branch
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
        })
        .unwrap_or("main")
        .to_string();

    let ready_cfg = PrReadyForReviewStepConfig {
        parent_step_key: target.parent_step_key,
        ready_for_review_run_id: 0,
        pr_url: pr_url.trim().to_string(),
        pr_number: pull_number,
        pr_title: pr_title.unwrap_or("").trim().to_string(),
        pr_body: pr_body.unwrap_or("").to_string(),
        base_branch: resolved_base,
        head_branch: head_branch.unwrap_or("").trim().to_string(),
        ready_at: ready_at
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string),
    };

    if let Err(err) = sink.trigger_pr_ready_for_review_sub_workflow(task_id, ready_cfg) {
        crate::logging::warn(
            "pull_requests.triggers",
            "Failed to trigger PR ready-for-review sub-workflow",
            serde_json::json!({
                "task_id": task_id,
                "pr_url": pr_url.trim(),
                "origin_error": err,
            }),
        );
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Unexpected GitHub actions jobs payload",
                serde_json::json!({
                    "run_id": run_id,
                    "origin_error": err.to_string(),
                    "response": snippet,
                }),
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
        crate::logging::warn(
            "pull_requests.triggers",
            "Unexpected GitHub check-run annotations payload",
            serde_json::json!({
                "check_run_id": check_run_id,
                "origin_error": err.to_string(),
                "response": snippet,
            }),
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to fetch workflow jobs while inspecting empty logs",
                serde_json::json!({
                    "run_id": run_id,
                    "origin_error": err,
                }),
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
                crate::logging::warn(
                    "pull_requests.triggers",
                    "Failed to fetch GitHub check-run annotations",
                    serde_json::json!({
                        "run_id": run_id,
                        "check_run_id": check_run_id,
                        "origin_error": err,
                    }),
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
    summary: &ActionRunFailureSummary,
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Unexpected GitHub actions runs payload",
                serde_json::json!({
                    "origin_error": err.to_string(),
                    "response": snippet,
                }),
            );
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to re-run GitHub Action after runner acquisition failure",
                serde_json::json!({
                    "task_id": task_id,
                    "run_id": run_id,
                    "origin_error": err,
                }),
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
) -> ActionRunFailureSummary {
    match repo_store
        .fetch_action_run_failure_summary(
            http,
            project_id,
            ActionRunSummaryRequest {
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to fetch GitHub MCP failure summary",
                serde_json::json!({
                    "task_id": task_id,
                    "run_id": run_id,
                    "origin_error": err,
                }),
            );
            ActionRunFailureSummary {
                step: String::new(),
                logs: String::new(),
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(super) async fn detect_and_trigger_pr_action_failure_sub_workflows(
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
pub(super) async fn detect_and_trigger_pr_action_failure_sub_workflows_at(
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
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to list task steps during PR trigger evaluation",
                serde_json::json!({ "task_id": task_id, "origin_error": err }),
            );
            return;
        }
    };
    let (parent_step_key, watched_workflows, auto_retry) = if let Some(target) =
        find_task_pr_event_handler(&existing_steps, WorkflowNodeEvent::PrActionFailed)
    {
        (target.parent_step_key, None, false)
    } else if let Some((parent_step_key, af_cfg)) =
        find_task_pr_step_action_failure_sub_workflow(&existing_steps)
    {
        (
            parent_step_key,
            Some(af_cfg.watched_workflows),
            af_cfg.auto_retry,
        )
    } else {
        return;
    };

    let runs = match fetch_action_workflow_runs(http, config, token, owner, repo, trimmed_sha).await
    {
        Ok(list) => list,
        Err(err) => {
            crate::logging::warn(
                "pull_requests.triggers",
                "Failed to fetch GitHub Actions runs",
                serde_json::json!({
                    "task_id": task_id,
                    "head_sha": trimmed_sha,
                    "origin_error": err,
                }),
            );
            return;
        }
    };

    let matches_filter = |run: &GithubActionWorkflowRunDto| -> bool {
        match watched_workflows.as_deref() {
            Some(list) => matches_watched_workflow(run.path.as_deref(), run.name.as_deref(), list),
            None => true,
        }
    };

    for run in &runs {
        if matches_filter(run)
            && is_action_run_succeeded(run.status.as_deref(), run.conclusion.as_deref())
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
            if !matches_filter(&run) {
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

        if existing_backoff.is_none() && auto_retry {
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
                        crate::logging::warn(
                            "pull_requests.triggers",
                            "Failed to re-run GitHub Action",
                            serde_json::json!({
                                "task_id": task_id,
                                "run_id": run.id,
                                "origin_error": err,
                            }),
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
                crate::logging::warn(
                    "pull_requests.triggers",
                    "Failed to trigger action failure sub-workflow",
                    serde_json::json!({
                        "task_id": task_id,
                        "run_id": run.id,
                        "origin_error": err,
                    }),
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    mod db {
        pub use crate::db::init_schema;
        pub use crate::domains::projects::{Project, add_project};
        pub use crate::domains::pull_requests::{list_tracked_open_prs, upsert_pr_status_cache};
        pub use crate::domains::tasks::{
            NewTask, Task, TaskStep, create_task, get_task, list_task_steps, update_task_pr_url,
            upsert_task_step_with_config,
        };
    }
    use crate::domains::pull_requests::repository::{PrStatusRecord, TrackedPrTarget};
    use crate::domains::pull_requests::state::{
        LocalHttpResponse, LocalHttpSender, PollerBoxFuture, PrPollStatusPayload, PrUpdatedPayload,
    };
    use reqwest::StatusCode;
    use reqwest::header::HeaderMap;
    use serde_json::json;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    type TestSummaryMap = HashMap<i64, Result<ActionRunFailureSummary, String>>;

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
            request: ActionRunSummaryRequest<'a>,
            _: &'a GithubApiConfig,
        ) -> PollerBoxFuture<'a, Result<ActionRunFailureSummary, String>> {
            let res = self
                .summaries_by_run
                .lock()
                .unwrap()
                .get(&request.run_id)
                .cloned()
                .unwrap_or_else(|| {
                    Ok(ActionRunFailureSummary {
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

    fn json_response(status: StatusCode, body: Value) -> LocalHttpResponse {
        LocalHttpResponse {
            status,
            headers: HeaderMap::new(),
            body: serde_json::to_vec(&body).unwrap(),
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
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        db::update_task_pr_url(&conn, task.id, pr_url).unwrap();

        let pr_cfg = crate::workflow_runner::LegacyTaskPrStepConfig {
            base: crate::domains::workflows::CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "Body".to_string(),
                prompt: "Write PR".to_string(),
                agent: "claude".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
            },
            action_failure_sub_workflow: Some(
                crate::workflow_runner::LegacyActionFailureSubWorkflowConfig {
                    watched_workflows,
                    auto_retry,
                    steps: vec![crate::workflow_runner::LegacyExecutionStepInput {
                        step_type: "script".to_string(),
                        label: Some("Handle Failure".to_string()),
                        command: "echo fix".to_string(),
                        ..Default::default()
                    }],
                },
            ),
            ..Default::default()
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
                return Ok(json_response(StatusCode::CREATED, json!({})));
            }
            if path.ends_with("/actions/runs") {
                let (conclusion, attempt) = match current_phase {
                    Phase::Attempt1Failure => ("failure", 1),
                    Phase::Attempt2Failure => ("failure", 2),
                    Phase::Attempt2Success => ("success", 2),
                };
                return Ok(json_response(
                    StatusCode::OK,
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
                    Ok(ActionRunFailureSummary {
                        step: "Run tests".to_string(),
                        logs: "FAIL tests/unit.test.js\nExpected 2 to equal 1".to_string(),
                    }),
                ),
                (
                    702,
                    Ok(ActionRunFailureSummary {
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
    fn triggers_route_all_four_pr_events_from_persisted_workflow_graph_edges() {
        use crate::domains::workflows::{
            CreatePullRequestStepConfig, STEP_TYPE_CREATE_PULL_REQUEST, WorkflowEdgeInput,
            WorkflowGraphInput, WorkflowNodeEvent, WorkflowNodeInput,
        };
        use crate::workflow_runner::{
            PersistedWorkflowGraph, STEP_TYPE_WORKFLOW_GRAPH, STEP_WORKFLOW_GRAPH,
        };
        use std::collections::HashMap;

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
                issue_key: "#304",
                issue_summary: "Graph PR trigger routing",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "gh-304",
                worktree_path: dir.path().to_str().unwrap(),
                base_branch: None,
                additional_context: None,
            },
        )
        .unwrap();
        db::update_task_pr_url(&conn, task.id, "https://github.com/acme/web/pull/304").unwrap();

        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput {
                    node_key: "open_pr".to_string(),
                    node_type: STEP_TYPE_CREATE_PULL_REQUEST.to_string(),
                    label: Some("Open PR".to_string()),
                    create_pr_config: Some(CreatePullRequestStepConfig {
                        base_branch: Some("develop".to_string()),
                        agent: "claude".to_string(),
                        ..Default::default()
                    }),
                    ..WorkflowNodeInput::default()
                },
                WorkflowNodeInput::script("on_review", None, "echo review"),
                WorkflowNodeInput::script("on_conflict", None, "echo conflict"),
                WorkflowNodeInput::script("on_merged", None, "echo merged"),
                WorkflowNodeInput::script("on_ready", None, "echo ready"),
                WorkflowNodeInput::script("on_action_fail", None, "echo action"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "open_pr"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new(
                    "open_pr",
                    WorkflowNodeEvent::CodeReviewAssigned,
                    "on_review",
                ),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::PrConflict, "on_conflict"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Merged, "on_merged"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::PrReadyForReview, "on_ready"),
                WorkflowEdgeInput::new(
                    "open_pr",
                    WorkflowNodeEvent::PrActionFailed,
                    "on_action_fail",
                ),
                WorkflowEdgeInput::new("on_review", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("on_conflict", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("on_merged", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("on_ready", WorkflowNodeEvent::Completed, "end"),
                WorkflowEdgeInput::new("on_action_fail", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };

        let persisted = PersistedWorkflowGraph {
            workflow_name: None,
            graph,
            node_step_keys: HashMap::from([("open_pr".to_string(), "workflow_step_1".to_string())]),
            step_node_keys: HashMap::from([("workflow_step_1".to_string(), "open_pr".to_string())]),
        };

        db::upsert_task_step_with_config(
            &conn,
            task.id,
            STEP_WORKFLOW_GRAPH,
            STEP_TYPE_WORKFLOW_GRAPH,
            "Workflow Graph",
            "completed",
            None,
            "",
            Some(&serde_json::to_string(&persisted).unwrap()),
            true,
            true,
        )
        .unwrap();
        db::upsert_task_step_with_config(
            &conn,
            task.id,
            "workflow_step_1",
            "create_pull_request",
            "Open PR",
            "completed",
            None,
            "",
            Some(r#"{"agent":"claude","base_branch":"develop"}"#),
            true,
            true,
        )
        .unwrap();

        #[derive(Default)]
        struct GraphTriggerSink {
            reviews: Mutex<Vec<PrReviewStepConfig>>,
            conflicts: Mutex<Vec<PrConflictStepConfig>>,
            merged: Mutex<Vec<PrMergedStepConfig>>,
            ready_for_review: Mutex<Vec<PrReadyForReviewStepConfig>>,
            action_failures: Mutex<Vec<PrActionFailureStepConfig>>,
        }
        impl PrNotificationSink for GraphTriggerSink {
            fn emit_poll_status(&self, _: &PrPollStatusPayload) {}
            fn emit_pr_updated(&self, _: &PrUpdatedPayload) {}
            fn notify_pr_ready(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
            fn notify_pr_merged(&self, _: i64, _: &str, _: &str, _: &str, _: &str) {}
            fn trigger_pr_review_sub_workflow(
                &self,
                _task_id: i64,
                review: PrReviewStepConfig,
            ) -> Result<bool, String> {
                self.reviews.lock().unwrap().push(review);
                Ok(true)
            }
            fn trigger_pr_conflict_sub_workflow(
                &self,
                _task_id: i64,
                conflict: PrConflictStepConfig,
            ) -> Result<bool, String> {
                self.conflicts.lock().unwrap().push(conflict);
                Ok(true)
            }
            fn trigger_pr_merged_sub_workflow(
                &self,
                _task_id: i64,
                merged: PrMergedStepConfig,
            ) -> Result<bool, String> {
                self.merged.lock().unwrap().push(merged);
                Ok(true)
            }
            fn trigger_pr_ready_for_review_sub_workflow(
                &self,
                _task_id: i64,
                ready: PrReadyForReviewStepConfig,
            ) -> Result<bool, String> {
                self.ready_for_review.lock().unwrap().push(ready);
                Ok(true)
            }
            fn trigger_pr_action_failure_sub_workflow(
                &self,
                _task_id: i64,
                action_failure: PrActionFailureStepConfig,
            ) -> Result<bool, String> {
                self.action_failures.lock().unwrap().push(action_failure);
                Ok(true)
            }
        }

        let conn_arc = Arc::new(Mutex::new(conn));
        let local_sender: LocalHttpSender = Arc::new(|req| {
            let path = req.url().path().to_string();
            if path.ends_with("/reviews/88/comments") {
                return Ok(json_response(StatusCode::OK, json!([])));
            }
            if path.ends_with("/actions/runs") {
                return Ok(json_response(
                    StatusCode::OK,
                    json!({
                        "workflow_runs": [{
                            "id": 999,
                            "name": "Build",
                            "path": ".github/workflows/build.yml",
                            "status": "completed",
                            "conclusion": "failure",
                            "run_attempt": 1
                        }]
                    }),
                ));
            }
            panic!("unexpected request: {path}");
        });

        let repo = TestActionFailureRepo {
            conn: conn_arc,
            summaries_by_run: Arc::new(Mutex::new(HashMap::from([(
                999,
                Ok(ActionRunFailureSummary {
                    step: "Test".to_string(),
                    logs: "boom".to_string(),
                }),
            )]))),
        };
        let sink = GraphTriggerSink::default();
        let poller = PrPollerState::new();
        let http = reqwest::Client::new();
        let config = GithubApiConfig::with_local_sender("http://mock.github.local", local_sender);
        let rt = tokio::runtime::Runtime::new().unwrap();

        detect_and_trigger_pr_conflict_sub_workflow(
            &repo,
            &poller,
            &sink,
            task.id,
            "https://github.com/acme/web/pull/304",
            304,
            "deadbeef",
            None,
            Some("gh-304"),
            Some("Graph PR"),
            None,
        );
        detect_and_trigger_pr_merged_sub_workflow(
            &repo,
            &poller,
            &sink,
            task.id,
            "https://github.com/acme/web/pull/304",
            304,
            None,
            Some("gh-304"),
            Some("Graph PR"),
            None,
            None,
        );
        detect_and_trigger_pr_ready_for_review_sub_workflow(
            &repo,
            &sink,
            task.id,
            "https://github.com/acme/web/pull/304",
            304,
            None,
            Some("gh-304"),
            Some("Graph PR"),
            None,
            Some("2026-12-30T12:00:00Z"),
        );
        rt.block_on(async {
            detect_and_trigger_pr_review_sub_workflows(
                &repo,
                &http,
                &config,
                &sink,
                "ghu_test",
                task.id,
                "acme",
                "web",
                304,
                &[json!({
                    "id": 88,
                    "state": "CHANGES_REQUESTED",
                    "body": "Fix lint",
                    "submitted_at": "2026-12-01T00:00:00Z",
                    "user": { "login": "bob" }
                })],
            )
            .await;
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
                "deadbeef",
                UNIX_EPOCH + Duration::from_secs(1_700_000_000),
            )
            .await;
        });

        let conflicts = sink.conflicts.lock().unwrap();
        assert_eq!(conflicts.len(), 1);
        assert_eq!(conflicts[0].parent_step_key, "workflow_step_1");
        assert_eq!(conflicts[0].base_branch, "develop");

        let merged = sink.merged.lock().unwrap();
        assert_eq!(merged.len(), 1);
        assert_eq!(merged[0].parent_step_key, "workflow_step_1");
        assert_eq!(merged[0].base_branch, "develop");

        let ready = sink.ready_for_review.lock().unwrap();
        assert_eq!(ready.len(), 1);
        assert_eq!(ready[0].parent_step_key, "workflow_step_1");
        assert_eq!(ready[0].base_branch, "develop");
        assert_eq!(ready[0].head_branch, "gh-304");
        assert_eq!(ready[0].pr_title, "Graph PR");

        let reviews = sink.reviews.lock().unwrap();
        assert_eq!(reviews.len(), 1);
        assert_eq!(reviews[0].parent_step_key, "workflow_step_1");
        assert_eq!(reviews[0].github_review_id, 88);

        let actions = sink.action_failures.lock().unwrap();
        assert_eq!(actions.len(), 1);
        assert_eq!(actions[0].parent_step_key, "workflow_step_1");
        assert_eq!(actions[0].github_run_id, 999);
    }
}
