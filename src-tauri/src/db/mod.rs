mod orchestrators;
mod schema;
pub mod state;

#[allow(unused_imports)]
pub use crate::domains::agents::personas_repository::{
    Persona, PersonaInput, PersonaName, PersonaPrompt, create_persona, get_persona, list_personas,
    update_persona,
};
pub use crate::domains::connectors::repository::{
    ConnectorRecord, delete_connector, get_connector, list_connectors_by_provider,
    list_github_connectors_with_project_counts, list_slack_connectors_with_project_counts,
    update_connector_tenant, upsert_connector,
};
pub use crate::domains::issues::specs_repository::{
    AGENT_ID_ANTIGRAVITY, AGENT_ID_CLAUDE, ISSUE_HOSTING_GITHUB, ISSUE_HOSTING_JIRA, IssueHosting,
    IssueSpec, IssueSpecInput, create_issue_spec, delete_issue_spec, get_issue_spec,
    list_issue_specs, update_issue_spec,
};
#[cfg_attr(not(test), allow(unused_imports))]
pub use crate::domains::projects::repository::add_project;
pub use crate::domains::projects::repository::{
    DEFAULT_ORCHESTRATOR_AGENT_ID, DEFAULT_ORCHESTRATOR_MODEL, Project,
    clear_github_connector_from_projects, clear_slack_connector_from_projects,
    count_projects_using_github_connector, count_projects_using_slack_connector, get_project,
    insert_or_update_project, list_projects, remove_project, rename_project,
    set_project_github_connector, set_project_issue_source, set_project_jira_jql,
    set_project_orchestrator_settings, set_project_slack_connector, validate_project_folder,
};
#[cfg_attr(not(test), allow(unused_imports))]
pub use crate::domains::pull_requests::repository::get_pr_status;
pub use crate::domains::pull_requests::repository::{
    PrStatusRecord, TrackedPrTarget, list_pr_statuses, list_tracked_open_prs,
    upsert_pr_status_cache,
};
#[allow(unused_imports)]
pub use crate::domains::settings::repository::{
    PR_MERGED_NOTIFICATIONS_SETTING_KEY, PR_READY_NOTIFICATIONS_SETTING_KEY,
    PREVENT_DISPLAY_SLEEP_SETTING_KEY, PREVENT_SYSTEM_SLEEP_SETTING_KEY,
};
pub use crate::domains::settings::repository::{
    get_app_setting, is_pr_merged_notifications_enabled, is_pr_ready_notifications_enabled,
    is_prevent_display_sleep_enabled, is_prevent_system_sleep_enabled, set_app_setting,
    set_pr_merged_notifications_enabled, set_pr_ready_notifications_enabled,
    set_prevent_display_sleep_enabled, set_prevent_system_sleep_enabled,
};
pub use crate::domains::tasks::blackboard_repository::{
    get_task_blackboard, list_project_blackboard_examples, upsert_task_blackboard,
};
pub use crate::domains::tasks::repository::{
    ArchivedProjectTask, NewTask, Task, archive_task, create_task, delete_task, get_task,
    list_project_archived_tasks, list_tasks, update_task_issue, update_task_pr_url,
};
#[cfg_attr(not(test), allow(unused_imports))]
pub use crate::domains::tasks::steps_repository::get_task_step;
pub use crate::domains::tasks::steps_repository::{
    INTERRUPTED_QUEUED_LOG_LINE, INTERRUPTED_QUEUED_SUBTITLE, INTERRUPTED_STEP_LOG_LINE,
    INTERRUPTED_STEP_SUBTITLE, STEP_STATUS_COMPLETED, STEP_STATUS_FAILED, STEP_STATUS_IN_PROGRESS,
    STEP_STATUS_INTERRUPTED, STEP_STATUS_PENDING, STEP_STATUS_SKIPPED,
    StartupReconciliationSummary, TaskStep, append_task_step_log, append_task_step_logs_batch,
    finish_task_step, list_task_steps, reconcile_interrupted_task_steps,
    try_insert_pr_action_failure_step, try_insert_pr_conflict_step, try_insert_pr_merged_step,
    try_insert_pr_review_step, upsert_task_step, upsert_task_step_with_config,
};
pub use crate::domains::telemetry::repository::{
    LlmUsageLog, StepTelemetry, clear_llm_usage_logs, get_earliest_task_base_commit,
    get_step_telemetry, list_llm_usage_logs, list_task_telemetry, mark_step_mcp_used,
    record_step_skill, reset_steps_telemetry, set_step_base_commit, set_step_diff_snapshot,
    update_step_cost, upsert_step_session,
};
pub use crate::domains::telemetry::repository::{NewLlmUsageLog, insert_llm_usage_log};
#[allow(unused_imports)]
pub use crate::domains::telemetry::repository::{SkillUsage, reset_task_telemetry};
#[allow(unused_imports)]
pub use crate::domains::workflows::repository::WorkflowStep;
pub use crate::domains::workflows::repository::{
    Workflow, create_workflow, delete_workflow, get_workflow, list_workflows_for_project,
    update_workflow,
};
#[allow(unused_imports)]
pub use orchestrators::{
    NewOrchestrator, NewOrchestratorSubtask, ORCHESTRATOR_STATUS_ARCHIVED,
    ORCHESTRATOR_STATUS_COMPLETED, ORCHESTRATOR_STATUS_FAILED, ORCHESTRATOR_STATUS_ORDERING,
    ORCHESTRATOR_STATUS_PAUSED, ORCHESTRATOR_STATUS_RUNNING, Orchestrator, OrchestratorStatus,
    OrchestratorSubtask, OrchestratorSubtaskStatus, OrchestratorSyncResult,
    SUBTASK_STATUS_ARCHIVED, SUBTASK_STATUS_COMPLETED, SUBTASK_STATUS_FAILED,
    SUBTASK_STATUS_PENDING, SUBTASK_STATUS_RUNNING, TaskExecutionState, archive_orchestrator,
    create_orchestrator, find_next_pending_subtask, get_orchestrator, list_orchestrators,
    mark_orchestrator_ordering_failed, mark_subtask_failed_and_pause, mark_subtask_running,
    reconcile_interrupted_orchestrators, reset_failed_subtask_for_retry,
    set_orchestrator_ordered_subtasks, sync_orchestrator_for_task,
};
pub use schema::{configure_connection, init_schema};
pub use state::DbState;

// Compatibility re-exports for pure workflow_spec symbols previously exposed via `db::`.
#[allow(unused_imports)]
pub use crate::domains::workflows::{
    AiAgentConfig, CommitPushStepConfig, CreatePullRequestStepConfig, GithubMcpStepConfig,
    JsInstallStepConfig, JsScriptStepConfig, MakefileStepConfig, SlackNotificationConfig,
    SlackNotificationTaskConfig, UpdatePrDescriptionStepConfig, WorkflowStepInput,
    build_js_install_shell_command, build_js_script_shell_command, build_makefile_shell_command,
    format_ai_agent_summary, format_commit_push_summary, format_create_pr_summary,
    format_github_mcp_summary, format_js_install_summary, format_js_script_summary,
    format_makefile_summary, format_update_pr_description_summary,
};

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;
    use std::fs;

    fn make_script_step_input(label: Option<&str>, command: &str) -> WorkflowStepInput {
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: label.map(ToString::to_string),
            command: command.to_string(),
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
        }
    }

    #[test]
    fn transactions_roll_back_atomically_on_mid_flight_errors() {
        let base = crate::test_support::tempdir().unwrap();
        let p_dir = base.path().join("tx-proj");
        fs::create_dir_all(&p_dir).unwrap();

        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = add_project(&conn, p_dir.to_str().unwrap()).unwrap();

        // 1. create_workflow rollback when workflow_steps insert fails
        let wf_default = create_workflow(
            &conn,
            proj.id,
            "Default WF",
            true,
            "{key}",
            None,
            &[make_script_step_input(Some("S1"), "echo 1")],
        )
        .unwrap();
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_wf_step_insert BEFORE INSERT ON workflow_steps
             WHEN NEW.command = 'echo fail'
             BEGIN SELECT RAISE(ABORT, 'injected_step_fail'); END;",
        )
        .unwrap();
        let err = create_workflow(
            &conn,
            proj.id,
            "Aborted WF",
            true,
            "{key}",
            None,
            &[make_script_step_input(Some("Fail"), "echo fail")],
        )
        .unwrap_err();
        assert!(err.contains("injected_step_fail"));
        assert_eq!(list_workflows_for_project(&conn, proj.id).unwrap().len(), 1);
        assert!(
            get_workflow(&conn, wf_default.id)
                .unwrap()
                .unwrap()
                .is_default
        );

        // 2. update_workflow rollback when workflow_steps replacement fails
        let wf_second = create_workflow(
            &conn,
            proj.id,
            "Second WF",
            false,
            "{key}",
            None,
            &[make_script_step_input(Some("Orig"), "echo orig")],
        )
        .unwrap();
        let upd_err = update_workflow(
            &conn,
            wf_second.id,
            "Renamed WF",
            true,
            "feat/{key}",
            Some("main"),
            &[make_script_step_input(Some("Fail"), "echo fail")],
        )
        .unwrap_err();
        assert!(upd_err.contains("injected_step_fail"));
        let after_upd_fail = get_workflow(&conn, wf_second.id).unwrap().unwrap();
        assert_eq!(after_upd_fail.name, "Second WF");
        assert!(!after_upd_fail.is_default);
        assert_eq!(after_upd_fail.steps.len(), 1);
        assert_eq!(after_upd_fail.steps[0].command, "echo orig");
        assert!(
            get_workflow(&conn, wf_default.id)
                .unwrap()
                .unwrap()
                .is_default
        );
        conn.execute_batch("DROP TRIGGER fail_wf_step_insert;")
            .unwrap();

        // 3. delete_workflow rollback when workflows delete fails
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_wf_delete BEFORE DELETE ON workflows
             BEGIN SELECT RAISE(ABORT, 'injected_wf_del_fail'); END;",
        )
        .unwrap();
        let del_wf_err = delete_workflow(&conn, wf_second.id).unwrap_err();
        assert!(del_wf_err.contains("injected_wf_del_fail"));
        assert_eq!(
            get_workflow(&conn, wf_second.id)
                .unwrap()
                .unwrap()
                .steps
                .len(),
            1
        );
        conn.execute_batch("DROP TRIGGER fail_wf_delete;").unwrap();

        // 4. remove_project rollback when projects delete fails
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_proj_delete BEFORE DELETE ON projects
             BEGIN SELECT RAISE(ABORT, 'injected_proj_del_fail'); END;",
        )
        .unwrap();
        let rem_err = remove_project(&conn, proj.id).unwrap_err();
        assert!(rem_err.contains("injected_proj_del_fail"));
        assert_eq!(list_projects(&conn).unwrap().len(), 1);
        assert_eq!(list_workflows_for_project(&conn, proj.id).unwrap().len(), 2);
        assert_eq!(
            get_workflow(&conn, wf_default.id)
                .unwrap()
                .unwrap()
                .steps
                .len(),
            1
        );
        conn.execute_batch("DROP TRIGGER fail_proj_delete;")
            .unwrap();

        // 5. delete_task cleans pr_status_cache and rolls back atomically on failure
        let task = create_task(
            &conn,
            &NewTask {
                project_id: proj.id,
                issue_provider: "github",
                issue_repo: Some("acme/web"),
                issue_key: "#77",
                issue_summary: "Delete tx",
                issue_status: None,
                issue_priority: None,
                issue_type: None,
                issue_assignee: None,
                issue_description: "",
                issue_url: None,
                worktree_name: "wt-77",
                worktree_path: p_dir.to_str().unwrap(),
                additional_context: None,
            },
        )
        .unwrap();
        upsert_task_step(
            &conn,
            task.id,
            "workflow_step_1",
            "Step 1",
            "failed",
            None,
            "err",
            false,
            false,
        )
        .unwrap();
        upsert_step_session(&conn, task.id, "workflow_step_1", "sess-77").unwrap();
        upsert_step_session(&conn, task.id, "workflow_step_2", "sess-78").unwrap();
        upsert_pr_status_cache(
            &conn,
            &PrStatusRecord {
                task_id: task.id,
                pr_url: "https://github.com/acme/web/pull/77".to_string(),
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
            },
        )
        .unwrap();

        // reset_steps_telemetry edge cases: empty is no-op, targeted deletes only specified keys
        reset_steps_telemetry(&conn, task.id, &[]).unwrap();
        assert_eq!(list_task_telemetry(&conn, task.id).unwrap().len(), 2);
        reset_steps_telemetry(&conn, task.id, &["workflow_step_2".to_string()]).unwrap();
        let remaining_tel = list_task_telemetry(&conn, task.id).unwrap();
        assert_eq!(remaining_tel.len(), 1);
        assert_eq!(remaining_tel[0].step_key, "workflow_step_1");

        // >500 keys savepoint path works cleanly standalone and inside outer tx
        let many_keys: Vec<String> = (0..505).map(|i| format!("k_{i}")).collect();
        reset_steps_telemetry(&conn, task.id, &many_keys).unwrap();
        assert_eq!(list_task_telemetry(&conn, task.id).unwrap().len(), 1);

        // delete_task rollback when tasks DELETE aborts
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_task_delete BEFORE DELETE ON tasks
             BEGIN SELECT RAISE(ABORT, 'injected_task_del_fail'); END;",
        )
        .unwrap();
        let del_task_err = delete_task(&conn, task.id).unwrap_err();
        assert!(del_task_err.contains("injected_task_del_fail"));
        assert!(get_pr_status(&conn, task.id).unwrap().is_some());
        assert_eq!(list_task_telemetry(&conn, task.id).unwrap().len(), 1);
        assert_eq!(list_task_steps(&conn, task.id).unwrap().len(), 1);
        conn.execute_batch("DROP TRIGGER fail_task_delete;")
            .unwrap();

        // Happy-path delete_task removes pr_status_cache too
        delete_task(&conn, task.id).unwrap();
        assert!(get_task(&conn, task.id).unwrap().is_none());
        assert!(get_pr_status(&conn, task.id).unwrap().is_none());
        assert!(list_task_telemetry(&conn, task.id).unwrap().is_empty());
        assert!(list_task_steps(&conn, task.id).unwrap().is_empty());
    }
}
