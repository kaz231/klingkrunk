use super::workflow::build_tauri_workflow_runner;
use crate::app;
use klingkrunk_core::db::DbState;
use klingkrunk_core::domains::connectors::github as github_mcp;
use klingkrunk_core::domains::pull_requests as pr_poller;
use klingkrunk_core::domains::tasks;
use klingkrunk_core::http::HttpClientState;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

/// Emits GitHub credential expiration events to the Tauri frontend.
pub struct TauriGithubEventSink {
    app: AppHandle,
}

impl TauriGithubEventSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl github_mcp::GithubEventSink for TauriGithubEventSink {
    fn emit_credentials_expired(&self, payload: &github_mcp::GithubCredentialsExpiredPayload) {
        if let Err(err) = self
            .app
            .emit(github_mcp::GITHUB_CREDENTIALS_EXPIRED_EVENT, payload)
        {
            klingkrunk_core::logging::warn(
                "app.adapters.pr_poller",
                "Failed to emit GitHub credentials expired event",
                serde_json::json!({
                    "event": github_mcp::GITHUB_CREDENTIALS_EXPIRED_EVENT,
                    "origin_error": err.to_string(),
                }),
            );
        }
    }
}

/// Routes PR poller events, desktop notifications, and PR-driven sub-workflows through Tauri.
pub struct TauriPrNotificationSink {
    app: AppHandle,
}

impl TauriPrNotificationSink {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl pr_poller::PrNotificationSink for TauriPrNotificationSink {
    fn emit_poll_status(&self, payload: &pr_poller::PrPollStatusPayload) {
        if let Err(err) = self.app.emit(pr_poller::PR_POLL_STATUS_EVENT, payload) {
            klingkrunk_core::logging::warn(
                "app.adapters.pr_poller",
                "Failed to emit PR poll status event",
                serde_json::json!({
                    "event": pr_poller::PR_POLL_STATUS_EVENT,
                    "origin_error": err.to_string(),
                }),
            );
        }
    }

    fn emit_pr_updated(&self, payload: &pr_poller::PrUpdatedPayload) {
        if let Err(err) = self.app.emit(pr_poller::PR_UPDATED_EVENT, payload) {
            klingkrunk_core::logging::warn(
                "app.adapters.pr_poller",
                "Failed to emit PR updated event",
                serde_json::json!({
                    "event": pr_poller::PR_UPDATED_EVENT,
                    "origin_error": err.to_string(),
                }),
            );
        }
    }

    fn notify_pr_ready(&self, task_id: i64, title: &str, subtitle: &str, body: &str, pr_url: &str) {
        let os = self.app.state::<Arc<crate::os::OsAdapters>>();
        let notification = crate::os::PrNotification {
            task_id,
            title,
            subtitle,
            body,
            pr_url,
        };
        app::notifications::send_pr_ready_notification(
            &self.app,
            os.notifications.as_ref(),
            &notification,
        );
    }

    fn notify_pr_merged(
        &self,
        task_id: i64,
        title: &str,
        subtitle: &str,
        body: &str,
        pr_url: &str,
    ) {
        let os = self.app.state::<Arc<crate::os::OsAdapters>>();
        let notification = crate::os::PrNotification {
            task_id,
            title,
            subtitle,
            body,
            pr_url,
        };
        app::notifications::send_pr_merged_notification(
            &self.app,
            os.notifications.as_ref(),
            &notification,
        );
    }

    fn trigger_pr_review_sub_workflow(
        &self,
        task_id: i64,
        review: klingkrunk_core::domains::workflows::PrReviewStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone()).start_pr_review_sub_workflow(task_id, review)
    }

    fn trigger_pr_conflict_sub_workflow(
        &self,
        task_id: i64,
        conflict: klingkrunk_core::domains::workflows::PrConflictStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone())
            .start_pr_conflict_sub_workflow(task_id, conflict)
    }

    fn trigger_pr_merged_sub_workflow(
        &self,
        task_id: i64,
        merged: klingkrunk_core::domains::workflows::PrMergedStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone()).start_pr_merged_sub_workflow(task_id, merged)
    }

    fn trigger_pr_ready_for_review_sub_workflow(
        &self,
        task_id: i64,
        ready: klingkrunk_core::domains::workflows::PrReadyForReviewStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone())
            .start_pr_ready_for_review_sub_workflow(task_id, ready)
    }

    fn trigger_pr_action_failure_sub_workflow(
        &self,
        task_id: i64,
        action_failure: klingkrunk_core::domains::workflows::PrActionFailureStepConfig,
    ) -> Result<bool, String> {
        build_tauri_workflow_runner(self.app.clone())
            .start_pr_action_failure_sub_workflow(task_id, action_failure)
    }

    fn emit_github_credentials_expired(
        &self,
        payload: &github_mcp::GithubCredentialsExpiredPayload,
    ) {
        use github_mcp::GithubEventSink;
        TauriGithubEventSink::new(self.app.clone()).emit_credentials_expired(payload);
    }
}

/// Implements `PrPollerRepo` against Tauri-managed `DbState`.
pub struct TauriPrPollerRepo {
    app: AppHandle,
}

impl TauriPrPollerRepo {
    pub fn new(app: AppHandle) -> Self {
        Self { app }
    }
}

impl pr_poller::PrPollerRepo for TauriPrPollerRepo {
    fn list_tracked_open_prs(&self) -> Result<Vec<pr_poller::TrackedPrTarget>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriPrPollerRepo::list_tracked_open_prs")?;
        pr_poller::list_tracked_open_prs(&conn).map_err(|e| e.to_string())
    }

    fn upsert_pr_status_cache(
        &self,
        record: &pr_poller::PrStatusRecord,
    ) -> Result<pr_poller::PrStatusRecord, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriPrPollerRepo::upsert_pr_status_cache")?;
        pr_poller::upsert_pr_status_cache(&conn, record)
    }

    fn get_task(&self, task_id: i64) -> Result<Option<tasks::Task>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriPrPollerRepo::get_task")?;
        tasks::get_task(&conn, task_id).map_err(|e| e.to_string())
    }

    fn list_task_steps(&self, task_id: i64) -> Result<Vec<tasks::TaskStep>, String> {
        let state = self.app.state::<DbState>();
        let conn = state.lock("TauriPrPollerRepo::list_task_steps")?;
        tasks::list_task_steps(&conn, task_id).map_err(|e| e.to_string())
    }

    fn get_notification_context(
        &self,
        task_id: i64,
        for_merged: bool,
    ) -> Option<(bool, Option<String>)> {
        let state = self.app.state::<DbState>();
        let conn = state
            .lock("TauriPrPollerRepo::get_notification_context")
            .ok()?;
        pr_poller::get_notification_context_with_conn(&conn, task_id, for_merged)
    }

    fn get_project_github_token<'a>(
        &'a self,
        http: &'a reqwest::Client,
        project_id: i64,
        config: &'a pr_poller::GithubApiConfig,
    ) -> pr_poller::PollerBoxFuture<'a, Result<Option<String>, String>> {
        let base_url = config.base_url().to_string();
        Box::pin(async move {
            let db_state = self.app.state::<DbState>();
            if base_url == pr_poller::GITHUB_API_BASE_URL {
                github_mcp::get_project_github_token(http, &db_state.0, project_id).await
            } else {
                let endpoints = github_mcp::GithubEndpoints {
                    api_base_url: base_url,
                    ..Default::default()
                };
                github_mcp::get_project_github_token_with_endpoints(
                    http,
                    &db_state.0,
                    project_id,
                    &endpoints,
                )
                .await
            }
        })
    }

    fn mark_project_github_credentials_expired(
        &self,
        project_id: i64,
        err: &str,
    ) -> Option<github_mcp::GithubCredentialsExpiredPayload> {
        let db_state = self.app.state::<DbState>();
        github_mcp::mark_project_github_credentials_expired(&db_state.0, project_id, err)
    }

    fn fetch_full_pr_details<'a>(
        &'a self,
        http: &'a reqwest::Client,
        project_id: i64,
        pr_url: &'a str,
        config: &'a pr_poller::GithubApiConfig,
    ) -> pr_poller::PollerBoxFuture<'a, Option<pr_poller::PullRequestDetails>> {
        let endpoints = pr_poller::github_endpoints_from_config(config);
        let pr_url_owned = pr_url.to_string();
        Box::pin(async move {
            let db_state = self.app.state::<DbState>();
            pr_poller::get_task_pr_details_with_endpoints(
                http,
                &db_state.0,
                project_id,
                &pr_url_owned,
                &endpoints,
            )
            .await
            .ok()
        })
    }

    fn fetch_action_run_failure_summary<'a>(
        &'a self,
        http: &'a reqwest::Client,
        project_id: i64,
        request: pr_poller::ActionRunSummaryRequest<'a>,
        config: &'a pr_poller::GithubApiConfig,
    ) -> pr_poller::PollerBoxFuture<'a, Result<pr_poller::ActionRunFailureSummary, String>> {
        let endpoints = pr_poller::github_endpoints_from_config(config);
        let owner = request.owner.to_string();
        let repo = request.repo.to_string();
        let run_id = request.run_id;
        let run_status = request.run_status.to_string();
        Box::pin(async move {
            let db_state = self.app.state::<DbState>();
            pr_poller::fetch_action_run_failure_summary_with_endpoints(
                http,
                &db_state.0,
                project_id,
                pr_poller::ActionRunSummaryRequest {
                    owner: &owner,
                    repo: &repo,
                    run_id,
                    run_status: &run_status,
                },
                &endpoints,
            )
            .await
        })
    }
}

/// Spawns the background PR status poller loop and returns its state handle.
pub fn start_pr_poller(app: AppHandle) -> pr_poller::PrPollerState {
    let state = pr_poller::PrPollerState::new();
    let http = app.state::<HttpClientState>().api.clone();
    let repo: Arc<dyn pr_poller::PrPollerRepo> = Arc::new(TauriPrPollerRepo::new(app.clone()));
    let sink: Arc<dyn pr_poller::PrNotificationSink> = Arc::new(TauriPrNotificationSink::new(app));
    tauri::async_runtime::spawn(pr_poller::run_pr_poller_loop(
        state.clone(),
        repo,
        http,
        pr_poller::GithubApiConfig::default(),
        sink,
    ));
    state
}

/// Squash-merges a task's PR and emits a credential-expired event if authentication fails.
pub async fn squash_merge_task_pr(app: &AppHandle, task_id: i64) -> Result<(), String> {
    let repo = TauriPrPollerRepo::new(app.clone());
    let http = app.state::<HttpClientState>().api.clone();
    let poller = app.state::<pr_poller::PrPollerState>();
    let res = pr_poller::squash_merge_task_pr(
        &repo,
        &http,
        &pr_poller::GithubApiConfig::default(),
        &poller,
        task_id,
    )
    .await;
    if let Err(ref err) = res
        && github_mcp::is_github_credentials_expired_error(err)
    {
        use github_mcp::GithubEventSink;
        use pr_poller::PrPollerRepo;
        let payload = repo
            .get_task(task_id)
            .ok()
            .flatten()
            .and_then(|task| repo.mark_project_github_credentials_expired(task.project_id, err))
            .unwrap_or(github_mcp::GithubCredentialsExpiredPayload {
                connector_id: None,
                account_name: None,
                error: err.clone(),
            });
        TauriGithubEventSink::new(app.clone()).emit_credentials_expired(&payload);
    }
    res
}

#[tauri::command]
pub fn get_tracked_pr_statuses(
    state: State<'_, DbState>,
    poller: State<'_, pr_poller::PrPollerState>,
) -> Result<Vec<pr_poller::PrUpdatedPayload>, String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_tracked_pr_statuses");
    let records = {
        let conn = state.lock("get_tracked_pr_statuses")?;
        pr_poller::list_pr_statuses(&conn).map_err(|e| e.to_string())?
    };
    Ok(pr_poller::hydrate_tracked_pr_statuses(&records, &poller))
}

#[tauri::command]
pub fn refresh_tracked_prs(poller: State<'_, pr_poller::PrPollerState>) -> Result<(), String> {
    let _ipc_guard = crate::diagnostics::ipc_guard("refresh_tracked_prs");
    poller.trigger_refresh();
    Ok(())
}

#[tauri::command]
pub fn get_pr_poll_status(
    poller: State<'_, pr_poller::PrPollerState>,
) -> pr_poller::PrPollStatusPayload {
    let _ipc_guard = crate::diagnostics::ipc_guard("get_pr_poll_status");
    poller.current_status()
}
