use super::engine::WorkflowRunner;
use crate::domains::issues::ISSUE_SOURCE_JIRA;
use crate::domains::tasks::{
    self as db, STEP_STATUS_COMPLETED, STEP_STATUS_FAILED, STEP_STATUS_IN_PROGRESS,
    STEP_STATUS_SKIPPED,
};
use crate::domains::workflows as workflow_spec;

pub(crate) fn should_run_issue_update(status_condition: &str, parent_status: &str) -> bool {
    let trimmed = status_condition.trim();
    trimmed.is_empty() || trimmed.eq_ignore_ascii_case(parent_status.trim())
}

pub(crate) struct IssueUpdateRunOutcome {
    pub(crate) succeeded: bool,
    pub(crate) should_continue: bool,
    pub(crate) final_status: &'static str,
}

pub(crate) enum PreparedIssueUpdateRetry {
    Sidekick {
        issue_update_step: db::TaskStep,
        parent_step: Box<db::TaskStep>,
        config: workflow_spec::IssueUpdateConfig,
    },
    Standalone {
        issue_update_step: db::TaskStep,
        reference_status: String,
        config: workflow_spec::IssueUpdateConfig,
    },
}

struct PersistIssueUpdateParams<'a> {
    task_id: i64,
    sub_key: &'a str,
    title: &'a str,
    status: &'a str,
    subtitle: Option<&'a str>,
    logs: &'a str,
    cfg: &'a workflow_spec::IssueUpdateTaskConfig,
    mark_started: bool,
    mark_completed: bool,
}

fn persist_issue_update_step(runner: &WorkflowRunner, p: PersistIssueUpdateParams<'_>) {
    let cfg_json = serde_json::to_string(p.cfg).ok();
    let discard = [p.sub_key.to_string()];
    if let Ok(step) = runner.discard_steps(p.task_id, Some(&discard), || {
        runner.repo.upsert_task_step_with_config(
            p.task_id,
            p.sub_key,
            workflow_spec::STEP_TYPE_ISSUE_UPDATE,
            p.title,
            p.status,
            p.subtitle,
            p.logs,
            cfg_json.as_deref(),
            p.mark_started,
            p.mark_completed,
        )
    }) {
        runner.emit_step_updated(p.task_id, step);
    }
}

struct ExecuteIssueUpdateParams<'a> {
    task_id: i64,
    step_key: &'a str,
    title: &'a str,
    parent_step_key: &'a str,
    reference_status: &'a str,
    cfg: &'a workflow_spec::IssueUpdateConfig,
    is_standalone: bool,
}

fn execute_issue_update_step(
    runner: &WorkflowRunner,
    p: ExecuteIssueUpdateParams<'_>,
) -> IssueUpdateRunOutcome {
    let ExecuteIssueUpdateParams {
        task_id,
        step_key,
        title,
        parent_step_key,
        reference_status,
        cfg,
        is_standalone,
    } = p;
    let normalized_cfg = match workflow_spec::validate_issue_update_config(cfg, "Issue update") {
        Ok(c) => c,
        Err(err) => {
            let task_cfg = workflow_spec::IssueUpdateTaskConfig {
                status: cfg.status.clone(),
                assign_to_me: cfg.assign_to_me,
                skip_if_failed: cfg.skip_if_failed,
                status_condition: cfg.status_condition.clone(),
                parent_step_key: parent_step_key.to_string(),
                provider: None,
                issue_key: None,
                assigned_user: None,
                error: Some(err.clone()),
            };
            persist_issue_update_step(
                runner,
                PersistIssueUpdateParams {
                    task_id,
                    sub_key: step_key,
                    title,
                    status: STEP_STATUS_FAILED,
                    subtitle: Some(&err),
                    logs: &format!("Validation failed: {err}\n"),
                    cfg: &task_cfg,
                    mark_started: true,
                    mark_completed: true,
                },
            );
            runner.finish_step(task_id, step_key, STEP_STATUS_FAILED, Some(&err));
            return IssueUpdateRunOutcome {
                succeeded: false,
                should_continue: cfg.skip_if_failed,
                final_status: STEP_STATUS_FAILED,
            };
        }
    };

    let Ok(Some(task)) = runner.repo.get_task(task_id) else {
        return IssueUpdateRunOutcome {
            succeeded: true,
            should_continue: true,
            final_status: STEP_STATUS_COMPLETED,
        };
    };
    let issue_source = runner
        .repo
        .get_project(task.project_id)
        .ok()
        .flatten()
        .map(|p| p.issue_source)
        .unwrap_or_else(|| ISSUE_SOURCE_JIRA.to_string());

    let mut task_cfg = workflow_spec::IssueUpdateTaskConfig {
        status: normalized_cfg.status.clone(),
        assign_to_me: normalized_cfg.assign_to_me,
        skip_if_failed: normalized_cfg.skip_if_failed,
        status_condition: normalized_cfg.status_condition.clone(),
        parent_step_key: parent_step_key.to_string(),
        provider: Some(issue_source.clone()),
        issue_key: Some(task.issue_key.clone()),
        assigned_user: None,
        error: None,
    };

    if !should_run_issue_update(&normalized_cfg.status_condition, reference_status) {
        let scope = if is_standalone { "previous" } else { "parent" };
        let subtitle = format!("Skipped ({scope} {reference_status})");
        let log_line = format!(
            "Skipped issue update: {scope} step status '{reference_status}' does not match condition '{}'.\n",
            normalized_cfg.status_condition
        );
        persist_issue_update_step(
            runner,
            PersistIssueUpdateParams {
                task_id,
                sub_key: step_key,
                title,
                status: STEP_STATUS_SKIPPED,
                subtitle: Some(&subtitle),
                logs: &log_line,
                cfg: &task_cfg,
                mark_started: true,
                mark_completed: true,
            },
        );
        runner.finish_step(task_id, step_key, STEP_STATUS_SKIPPED, Some(&subtitle));
        return IssueUpdateRunOutcome {
            succeeded: true,
            should_continue: true,
            final_status: STEP_STATUS_SKIPPED,
        };
    }

    let start_log = format!(
        "Updating {issue_source} issue {} to '{}'{}...\n",
        task.issue_key,
        normalized_cfg.status,
        if normalized_cfg.assign_to_me {
            " and assigning to me"
        } else {
            ""
        }
    );
    persist_issue_update_step(
        runner,
        PersistIssueUpdateParams {
            task_id,
            sub_key: step_key,
            title,
            status: STEP_STATUS_IN_PROGRESS,
            subtitle: Some(&normalized_cfg.status),
            logs: &start_log,
            cfg: &task_cfg,
            mark_started: true,
            mark_completed: false,
        },
    );

    match runner.mcp.update_issue(
        task.project_id,
        &issue_source,
        &task.issue_key,
        task.issue_url.as_deref(),
        &normalized_cfg.status,
        normalized_cfg.assign_to_me,
    ) {
        Ok(outcome) => {
            task_cfg.provider = Some(outcome.provider.clone());
            task_cfg.issue_key = Some(outcome.issue_key.clone());
            task_cfg.assigned_user = outcome.assigned_user.clone();
            task_cfg.error = None;
            let subtitle = match outcome.assigned_user.as_deref() {
                Some(user) => format!("{} · {}", outcome.status, user),
                None => outcome.status.clone(),
            };
            persist_issue_update_step(
                runner,
                PersistIssueUpdateParams {
                    task_id,
                    sub_key: step_key,
                    title,
                    status: STEP_STATUS_COMPLETED,
                    subtitle: Some(&subtitle),
                    logs: &format!("{}\n", outcome.details),
                    cfg: &task_cfg,
                    mark_started: false,
                    mark_completed: true,
                },
            );
            runner.finish_step(task_id, step_key, STEP_STATUS_COMPLETED, Some(&subtitle));
            IssueUpdateRunOutcome {
                succeeded: true,
                should_continue: true,
                final_status: STEP_STATUS_COMPLETED,
            }
        }
        Err(err) => {
            task_cfg.error = Some(err.clone());
            persist_issue_update_step(
                runner,
                PersistIssueUpdateParams {
                    task_id,
                    sub_key: step_key,
                    title,
                    status: STEP_STATUS_FAILED,
                    subtitle: Some(&err),
                    logs: &format!("Failed: {err}\n"),
                    cfg: &task_cfg,
                    mark_started: false,
                    mark_completed: true,
                },
            );
            runner.finish_step(task_id, step_key, STEP_STATUS_FAILED, Some(&err));
            IssueUpdateRunOutcome {
                succeeded: false,
                should_continue: normalized_cfg.skip_if_failed,
                final_status: STEP_STATUS_FAILED,
            }
        }
    }
}

/// Executes an issue update sub-step linked to `parent_step_key`.
/// Returns `true` if the parent workflow may continue, `false` if it must stop.
pub(crate) fn run_issue_update_sidekick(
    runner: &WorkflowRunner,
    task_id: i64,
    parent_step_key: &str,
    parent_status: &str,
    cfg: &workflow_spec::IssueUpdateConfig,
) -> bool {
    let sub_key = format!("{parent_step_key}_issue_update");
    let title = workflow_spec::format_issue_update_summary(cfg);
    execute_issue_update_step(
        runner,
        ExecuteIssueUpdateParams {
            task_id,
            step_key: &sub_key,
            title: &title,
            parent_step_key,
            reference_status: parent_status,
            cfg,
            is_standalone: false,
        },
    )
    .should_continue
}

/// Executes a standalone `issue_update` main workflow step.
pub(crate) fn run_standalone_issue_update_step(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    title: &str,
    reference_status: &str,
    cfg: &workflow_spec::IssueUpdateConfig,
) -> IssueUpdateRunOutcome {
    let resolved_title = if title.trim().is_empty() {
        workflow_spec::format_issue_update_summary(cfg)
    } else {
        title.to_string()
    };
    execute_issue_update_step(
        runner,
        ExecuteIssueUpdateParams {
            task_id,
            step_key,
            title: &resolved_title,
            parent_step_key: "",
            reference_status,
            cfg,
            is_standalone: true,
        },
    )
}

pub(crate) fn resolve_standalone_reference_status(
    steps: &[db::TaskStep],
    target_step_key: &str,
) -> String {
    let mut last_main_status: Option<&str> = None;
    for step in steps {
        if step.step_key == target_step_key {
            break;
        }
        if step.step_key.starts_with(super::STEP_WORKFLOW_PREFIX)
            && step.step_type != "slack_notification"
            && !super::engine::is_sidekick_issue_update_step(step)
        {
            last_main_status = Some(step.status.as_str());
        }
    }
    last_main_status
        .unwrap_or(STEP_STATUS_COMPLETED)
        .to_string()
}

pub(crate) fn prepare_issue_update_retry(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
) -> Result<PreparedIssueUpdateRetry, String> {
    let steps = runner.repo.list_task_steps(task_id)?;
    let issue_update = steps
        .iter()
        .find(|s| s.step_key == step_key && s.step_type == workflow_spec::STEP_TYPE_ISSUE_UPDATE)
        .cloned()
        .ok_or_else(|| format!("Issue update step '{step_key}' not found."))?;
    let cfg: workflow_spec::IssueUpdateTaskConfig = issue_update
        .config_json
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok())
        .ok_or_else(|| "Issue update step configuration missing.".to_string())?;
    let retry_cfg = workflow_spec::IssueUpdateConfig {
        status: cfg.status,
        assign_to_me: cfg.assign_to_me,
        skip_if_failed: cfg.skip_if_failed,
        status_condition: cfg.status_condition,
    };
    if cfg.parent_step_key.trim().is_empty() && !issue_update.step_key.ends_with("_issue_update") {
        let reference_status = resolve_standalone_reference_status(&steps, &issue_update.step_key);
        return Ok(PreparedIssueUpdateRetry::Standalone {
            issue_update_step: issue_update,
            reference_status,
            config: retry_cfg,
        });
    }
    let parent_step = steps
        .into_iter()
        .find(|s| s.step_key == cfg.parent_step_key)
        .ok_or_else(|| format!("Parent step '{}' not found.", cfg.parent_step_key))?;
    Ok(PreparedIssueUpdateRetry::Sidekick {
        issue_update_step: issue_update,
        parent_step: Box::new(parent_step),
        config: retry_cfg,
    })
}

#[cfg(test)]
mod tests {
    use super::super::test_fixtures::{build_test_runner_harness, seed_setup_test_task};
    use super::{run_issue_update_sidekick, should_run_issue_update};
    use crate::domains::tasks as db;
    use crate::domains::workflows as workflow_spec;

    #[test]
    fn condition_checks_empty_matching_and_mismatched() {
        assert!(should_run_issue_update("", "completed"));
        assert!(should_run_issue_update("  ", "failed"));
        assert!(should_run_issue_update("completed", "completed"));
        assert!(should_run_issue_update("FAILED", "failed"));
        assert!(!should_run_issue_update("completed", "failed"));
        assert!(!should_run_issue_update("failed", "completed"));
    }

    #[test]
    fn issue_update_sidekick_handles_validation_skip_and_failure_policies() {
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task(&conn).id
        };

        // 1. Invalid config fails validation before calling MCP bridge.
        let invalid = workflow_spec::IssueUpdateConfig {
            status: "   ".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: String::new(),
        };
        assert!(!run_issue_update_sidekick(
            &h.runner,
            task_id,
            "workflow_step_1",
            "completed",
            &invalid,
        ));
        assert!(h.mcp.issue_update_calls.lock().unwrap().is_empty());

        // 2. Non-matching condition skips without calling MCP and continues workflow.
        let cond_mismatch = workflow_spec::IssueUpdateConfig {
            status: "Done".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: "failed".to_string(),
        };
        assert!(run_issue_update_sidekick(
            &h.runner,
            task_id,
            "workflow_step_1",
            "completed",
            &cond_mismatch,
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "workflow_step_1_issue_update")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "skipped");
        }

        // 3. Matching condition runs and forwards assign_to_me.
        let valid = workflow_spec::IssueUpdateConfig {
            status: "In Progress".to_string(),
            assign_to_me: true,
            skip_if_failed: false,
            status_condition: "completed".to_string(),
        };
        assert!(run_issue_update_sidekick(
            &h.runner,
            task_id,
            "workflow_step_1",
            "completed",
            &valid,
        ));
        {
            let calls = h.mcp.issue_update_calls.lock().unwrap();
            assert_eq!(calls.len(), 1);
            assert_eq!(calls[0].target_status, "In Progress");
            assert!(calls[0].assign_to_me);
        }

        // 4. Failure with skip_if_failed = true marks sub-step failed with error details and continues.
        *h.mcp.issue_update_result.lock().unwrap() = Err("Jira 403 Forbidden".to_string());
        let skip_on_fail = workflow_spec::IssueUpdateConfig {
            status: "Done".to_string(),
            assign_to_me: false,
            skip_if_failed: true,
            status_condition: String::new(),
        };
        assert!(run_issue_update_sidekick(
            &h.runner,
            task_id,
            "workflow_step_1",
            "completed",
            &skip_on_fail,
        ));
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "workflow_step_1_issue_update")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "failed");
            assert!(step.logs.contains("Jira 403 Forbidden"));
            let task_cfg: workflow_spec::IssueUpdateTaskConfig =
                serde_json::from_str(step.config_json.as_deref().unwrap()).unwrap();
            assert_eq!(task_cfg.error.as_deref(), Some("Jira 403 Forbidden"));
        }

        // 5. Failure with skip_if_failed = false stops workflow.
        let stop_on_fail = workflow_spec::IssueUpdateConfig {
            status: "Done".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: String::new(),
        };
        assert!(!run_issue_update_sidekick(
            &h.runner,
            task_id,
            "workflow_step_1",
            "completed",
            &stop_on_fail,
        ));
    }

    #[test]
    fn standalone_issue_update_step_handles_condition_skip_and_failure_policies() {
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task(&conn).id
        };

        // 1. Mismatched status_condition skips and logs cleanly.
        let cond_mismatch = workflow_spec::IssueUpdateConfig {
            status: "Done".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: "failed".to_string(),
        };
        let out_skip = super::run_standalone_issue_update_step(
            &h.runner,
            task_id,
            "workflow_step_1",
            "Issue → Done",
            "completed",
            &cond_mismatch,
        );
        assert!(out_skip.succeeded);
        assert!(out_skip.should_continue);
        assert_eq!(out_skip.final_status, "skipped");
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "workflow_step_1")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "skipped");
            assert!(step.logs.contains("previous step status 'completed'"));
        }

        // 2. Failure with skip_if_failed = true fails step, logs error, and continues.
        *h.mcp.issue_update_result.lock().unwrap() = Err("Jira 403 Forbidden".to_string());
        let skip_on_fail = workflow_spec::IssueUpdateConfig {
            status: "In Progress".to_string(),
            assign_to_me: true,
            skip_if_failed: true,
            status_condition: "completed".to_string(),
        };
        let out_cont = super::run_standalone_issue_update_step(
            &h.runner,
            task_id,
            "workflow_step_2",
            "Issue → In Progress",
            "completed",
            &skip_on_fail,
        );
        assert!(!out_cont.succeeded);
        assert!(out_cont.should_continue);
        assert_eq!(out_cont.final_status, "failed");

        // 3. Failure with skip_if_failed = false fails step and stops workflow.
        let stop_on_fail = workflow_spec::IssueUpdateConfig {
            status: "Done".to_string(),
            assign_to_me: false,
            skip_if_failed: false,
            status_condition: String::new(),
        };
        let out_stop = super::run_standalone_issue_update_step(
            &h.runner,
            task_id,
            "workflow_step_3",
            "Issue → Done",
            "completed",
            &stop_on_fail,
        );
        assert!(!out_stop.succeeded);
        assert!(!out_stop.should_continue);
        assert_eq!(out_stop.final_status, "failed");

        // 4. Retry succeeds when MCP recovers.
        *h.mcp.issue_update_result.lock().unwrap() =
            Ok(crate::domains::issues::IssueUpdateOutcome {
                provider: "jira".to_string(),
                issue_key: "SF-42".to_string(),
                status: "Done".to_string(),
                assigned_user: Some("alice".to_string()),
                details: "Updated SF-42 to Done".to_string(),
            });
        match super::prepare_issue_update_retry(&h.runner, task_id, "workflow_step_3").unwrap() {
            super::PreparedIssueUpdateRetry::Standalone {
                issue_update_step,
                reference_status,
                config,
            } => {
                assert_eq!(issue_update_step.step_key, "workflow_step_3");
                assert_eq!(reference_status, "failed");
                let retried = super::run_standalone_issue_update_step(
                    &h.runner,
                    task_id,
                    &issue_update_step.step_key,
                    &issue_update_step.title,
                    &reference_status,
                    &config,
                );
                assert!(retried.succeeded);
                assert!(retried.should_continue);
                assert_eq!(retried.final_status, "completed");
            }
            super::PreparedIssueUpdateRetry::Sidekick { .. } => {
                panic!("expected standalone retry variant");
            }
        }
    }
}
