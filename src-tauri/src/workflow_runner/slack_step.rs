use super::engine::WorkflowRunner;
use super::prompts::render_slack_notification_message;
use crate::domains::tasks as db;
use crate::domains::workflows as workflow_spec;

pub(crate) fn run_slack_notification_sidekick(
    runner: &WorkflowRunner,
    task_id: i64,
    parent_step_key: &str,
    _parent_step_type: &str,
    _parent_step_title: &str,
    notif: &workflow_spec::SlackNotificationConfig,
) {
    let notify_key = format!("{parent_step_key}_notify");
    let title = format!("Slack → {}", notif.channel_id);

    let Ok(Some(task)) = runner.repo.get_task(task_id) else {
        return;
    };
    let (blackboard, scope) =
        runner.load_blackboard_and_scope(task_id, &task.worktree_path, parent_step_key);

    let rendered_message =
        render_slack_notification_message(&notif.message_template, &blackboard, &scope);

    let initial_cfg = workflow_spec::SlackNotificationTaskConfig {
        channel_id: notif.channel_id.clone(),
        message_template: notif.message_template.clone(),
        parent_step_key: parent_step_key.to_string(),
        sent_message: Some(rendered_message.clone()),
        workspace_name: None,
    };
    let initial_cfg_json = serde_json::to_string(&initial_cfg).ok();

    let notify_discard = [notify_key.clone()];
    if let Ok(step) = runner.discard_steps(task_id, Some(&notify_discard), || {
        runner.repo.upsert_task_step_with_config(
            task_id,
            &notify_key,
            "slack_notification",
            &title,
            "in_progress",
            Some(&notif.channel_id),
            &format!("Sending Slack notification to {}...\n", notif.channel_id),
            initial_cfg_json.as_deref(),
            true,
            false,
        )
    }) {
        runner.emit_step_updated(task_id, step);
    }

    let send_result =
        runner
            .mcp
            .send_slack_message(task.project_id, &notif.channel_id, &rendered_message);

    match send_result {
        Ok((workspace_name, mcp_output)) => {
            let final_cfg = workflow_spec::SlackNotificationTaskConfig {
                channel_id: notif.channel_id.clone(),
                message_template: notif.message_template.clone(),
                parent_step_key: parent_step_key.to_string(),
                sent_message: Some(rendered_message),
                workspace_name: Some(workspace_name.clone()),
            };
            let final_cfg_json = serde_json::to_string(&final_cfg).ok();
            let subtitle = format!("{} · {}", workspace_name, notif.channel_id);
            runner.discard_steps(task_id, Some(&notify_discard), || {
                let _ = runner.repo.upsert_task_step_with_config(
                    task_id,
                    &notify_key,
                    "slack_notification",
                    &title,
                    "completed",
                    Some(&subtitle),
                    &format!(
                        "Sent to {} ({})\n{}\n",
                        notif.channel_id, workspace_name, mcp_output
                    ),
                    final_cfg_json.as_deref(),
                    false,
                    true,
                );
            });
            runner.finish_step(task_id, &notify_key, "completed", Some(&subtitle));
        }
        Err(err) => {
            runner.emit_and_append_log(task_id, &notify_key, &format!("Failed: {err}\n"));
            runner.finish_step(task_id, &notify_key, "failed", Some(&notif.channel_id));
        }
    }
}

pub(crate) fn run_standalone_slack_notification_step(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    step_title: &str,
    notif: &workflow_spec::SlackNotificationConfig,
) -> bool {
    let Ok(Some(task)) = runner.repo.get_task(task_id) else {
        return false;
    };

    let (blackboard, scope) =
        runner.load_blackboard_and_scope(task_id, &task.worktree_path, step_key);
    let rendered_message =
        render_slack_notification_message(&notif.message_template, &blackboard, &scope);

    let initial_cfg = workflow_spec::SlackNotificationTaskConfig {
        channel_id: notif.channel_id.clone(),
        message_template: notif.message_template.clone(),
        parent_step_key: String::new(),
        sent_message: Some(rendered_message.clone()),
        workspace_name: None,
    };
    let initial_cfg_json = serde_json::to_string(&initial_cfg).ok();

    let step_discard = [step_key.to_string()];
    if let Ok(step) = runner.discard_steps(task_id, Some(&step_discard), || {
        runner.repo.upsert_task_step_with_config(
            task_id,
            step_key,
            workflow_spec::STEP_TYPE_SLACK_NOTIFICATION,
            step_title,
            "in_progress",
            Some(&notif.channel_id),
            &format!("Sending Slack notification to {}...\n", notif.channel_id),
            initial_cfg_json.as_deref(),
            true,
            false,
        )
    }) {
        runner.emit_step_updated(task_id, step);
    }

    let send_result =
        runner
            .mcp
            .send_slack_message(task.project_id, &notif.channel_id, &rendered_message);

    match send_result {
        Ok((workspace_name, mcp_output)) => {
            let final_cfg = workflow_spec::SlackNotificationTaskConfig {
                channel_id: notif.channel_id.clone(),
                message_template: notif.message_template.clone(),
                parent_step_key: String::new(),
                sent_message: Some(rendered_message),
                workspace_name: Some(workspace_name.clone()),
            };
            let final_cfg_json = serde_json::to_string(&final_cfg).ok();
            let subtitle = format!("{} · {}", workspace_name, notif.channel_id);
            runner.discard_steps(task_id, Some(&step_discard), || {
                let _ = runner.repo.upsert_task_step_with_config(
                    task_id,
                    step_key,
                    workflow_spec::STEP_TYPE_SLACK_NOTIFICATION,
                    step_title,
                    "completed",
                    Some(&subtitle),
                    &format!(
                        "Sent to {} ({})\n{}\n",
                        notif.channel_id, workspace_name, mcp_output
                    ),
                    final_cfg_json.as_deref(),
                    false,
                    true,
                );
            });
            runner.finish_step(task_id, step_key, "completed", Some(&subtitle));
            true
        }
        Err(err) => {
            runner.emit_and_append_log(task_id, step_key, &format!("Failed: {err}\n"));
            runner.finish_step(task_id, step_key, "failed", Some(&notif.channel_id));
            false
        }
    }
}

pub(crate) fn prepare_slack_notification_retry(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
) -> Result<
    (
        db::TaskStep,
        db::TaskStep,
        workflow_spec::SlackNotificationConfig,
    ),
    String,
> {
    let steps = runner.repo.list_task_steps(task_id)?;
    let notify = steps
        .iter()
        .find(|s| s.step_key == step_key && s.step_type == "slack_notification")
        .cloned()
        .ok_or_else(|| format!("Slack notification step '{step_key}' not found."))?;
    let cfg: workflow_spec::SlackNotificationTaskConfig = notify
        .config_json
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok())
        .ok_or_else(|| "Slack notification step configuration missing.".to_string())?;
    let parent = steps
        .into_iter()
        .find(|s| s.step_key == cfg.parent_step_key)
        .ok_or_else(|| format!("Parent step '{}' not found.", cfg.parent_step_key))?;
    let notif = workflow_spec::SlackNotificationConfig {
        channel_id: cfg.channel_id,
        message_template: cfg.message_template,
    };
    Ok((notify, parent, notif))
}

#[cfg(test)]
mod tests {
    use super::super::test_fixtures::{build_test_runner_harness, seed_setup_test_task};
    use super::{prepare_slack_notification_retry, run_slack_notification_sidekick};
    use crate::domains::tasks as db;
    use crate::domains::workflows as workflow_spec;

    #[test]
    fn slack_sidekick_persists_workspace_subtitle_and_survives_bridge_error() {
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task(&conn);
            db::upsert_task_step_with_config(
                &conn,
                task.id,
                "workflow_step_1",
                "script",
                "Build",
                "completed",
                Some("pnpm build"),
                "Build succeeded",
                None,
                true,
                true,
            )
            .unwrap();
            task.id
        };
        let mut bb = h
            .runner
            .load_or_init_blackboard(
                task_id,
                &h.runner
                    .repo
                    .get_task(task_id)
                    .unwrap()
                    .unwrap()
                    .worktree_path,
            )
            .unwrap();
        bb.record_step_output("Build", "Build succeeded").unwrap();
        h.runner.save_blackboard(task_id, &bb).unwrap();

        let notif = workflow_spec::SlackNotificationConfig {
            channel_id: "C123".to_string(),
            message_template: "{task.key}: {steps.build_1.name} -> {steps.build_1.output}"
                .to_string(),
        };

        run_slack_notification_sidekick(
            &h.runner,
            task_id,
            "workflow_step_1",
            "script",
            "Build",
            &notif,
        );

        {
            let calls = h.mcp.slack_calls.lock().unwrap();
            assert_eq!(calls.len(), 1);
            assert_eq!(calls[0].1, "C123");
            assert_eq!(calls[0].2, "#101: Build -> Build succeeded");
        }
        {
            let conn = h.conn.lock().unwrap();
            let step = db::get_task_step(&conn, task_id, "workflow_step_1_notify")
                .unwrap()
                .unwrap();
            assert_eq!(step.status, "completed");
            assert_eq!(step.subtitle.as_deref(), Some("Acme · C123"));
            let cfg: workflow_spec::SlackNotificationTaskConfig =
                serde_json::from_str(step.config_json.as_deref().unwrap()).unwrap();
            assert_eq!(cfg.workspace_name.as_deref(), Some("Acme"));
            assert_eq!(
                cfg.sent_message.as_deref(),
                Some("#101: Build -> Build succeeded")
            );
        }

        // Verify prepare_slack_notification_retry finds notify + parent step cleanly.
        let (notify_step, parent_step, retry_cfg) =
            prepare_slack_notification_retry(&h.runner, task_id, "workflow_step_1_notify").unwrap();
        assert_eq!(notify_step.step_key, "workflow_step_1_notify");
        assert_eq!(parent_step.step_key, "workflow_step_1");
        assert_eq!(retry_cfg.channel_id, "C123");

        // Now simulate Slack MCP failure -> notify step fails cleanly.
        *h.mcp.slack_result.lock().unwrap() = Err("slack down".to_string());
        run_slack_notification_sidekick(
            &h.runner,
            task_id,
            "workflow_step_1",
            "script",
            "Build",
            &notif,
        );
        let conn = h.conn.lock().unwrap();
        let failed = db::get_task_step(&conn, task_id, "workflow_step_1_notify")
            .unwrap()
            .unwrap();
        assert_eq!(failed.status, "failed");
        assert!(failed.logs.contains("Failed: slack down"));
    }
}
