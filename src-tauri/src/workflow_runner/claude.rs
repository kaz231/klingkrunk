use super::TaskAgentTerminalEvent;
use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use super::shell::stream_command_for_step;
use crate::coding_agents::{
    CodingAgentId, PERMISSION_MODE_DEFAULT, augmented_path_env, resolve_claude_binary,
};
use crate::workflow_spec;
use std::path::Path;
use std::process::{Command, Stdio};
use std::sync::mpsc;

pub(crate) const STEP_STATUS_COMPLETED: &str = "completed";
pub(crate) const STEP_STATUS_FAILED: &str = "failed";

#[allow(clippy::too_many_arguments)]
pub(crate) fn run_interactive_agent_pty(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    agent_display_name: &str,
    binary: &Path,
    args: &[String],
    extra_env: &[(&str, String)],
) -> bool {
    let ts = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let terminal_id = format!("agent-{}-{}-{}", task_id, item.step_key, ts);
    let (tx, rx) = mpsc::channel::<bool>();

    if let Err(err) = runner.terminal.spawn_pty(
        terminal_id.clone(),
        Some(worktree_path.to_string()),
        &binary.to_string_lossy(),
        args,
        extra_env,
        120,
        32,
        Some(tx),
    ) {
        runner.emit_and_append_log(
            task_id,
            &item.step_key,
            &format!("Failed to start interactive {agent_display_name} session: {err}\n"),
        );
        runner.finish_step(
            task_id,
            &item.step_key,
            STEP_STATUS_FAILED,
            Some(&item.command),
        );
        return false;
    }

    runner.events.emit_agent_terminal(TaskAgentTerminalEvent {
        task_id,
        step_key: item.step_key.clone(),
        terminal_id: terminal_id.clone(),
        title: item.title.clone(),
    });

    runner.emit_and_append_log(
        task_id,
        &item.step_key,
        &format!(
            "Started interactive {agent_display_name} session ({terminal_id}). Waiting for session to exit...\n"
        ),
    );

    let succeeded = rx.recv().unwrap_or(false);
    let blocked_reason = runner
        .hooks
        .take_step_approval_block(task_id, &item.step_key);
    if succeeded {
        if let Some(reason) = blocked_reason {
            runner.emit_and_append_log(
                task_id,
                &item.step_key,
                &format!(
                    "\nInteractive {agent_display_name} session blocked from completion: {reason}\n"
                ),
            );
            runner.finish_step(
                task_id,
                &item.step_key,
                STEP_STATUS_FAILED,
                Some(&item.command),
            );
            return false;
        }
        runner.emit_and_append_log(
            task_id,
            &item.step_key,
            &format!("\nInteractive {agent_display_name} session completed (exit 0).\n"),
        );
        runner.finish_step(
            task_id,
            &item.step_key,
            STEP_STATUS_COMPLETED,
            Some(&item.command),
        );
    } else {
        runner.emit_and_append_log(
            task_id,
            &item.step_key,
            &format!("\nInteractive {agent_display_name} session exited with non-zero status.\n"),
        );
        runner.finish_step(
            task_id,
            &item.step_key,
            STEP_STATUS_FAILED,
            Some(&item.command),
        );
    }
    succeeded
}

pub(crate) fn build_claude_args(
    config: &workflow_spec::AiAgentConfig,
    headless: bool,
    settings_path: Option<&Path>,
) -> Vec<String> {
    let mut args = Vec::new();
    if headless {
        args.push("-p".to_string());
    }
    if let Some(path) = settings_path {
        args.push("--settings".to_string());
        args.push(path.to_string_lossy().into_owned());
    }
    if let Some(ref model) = config.model {
        let m = model.trim();
        if !m.is_empty() {
            args.push("--model".to_string());
            args.push(m.to_string());
        }
    }
    if let Some(ref effort) = config.effort {
        let e = effort.trim();
        if !e.is_empty() {
            args.push("--effort".to_string());
            args.push(e.to_string());
        }
    }
    let perm = config.permission_mode.trim();
    if !perm.is_empty() && perm != PERMISSION_MODE_DEFAULT {
        args.push("--permission-mode".to_string());
        args.push(perm.to_string());
    }
    args.push(config.prompt.clone());
    args
}

#[derive(Debug, PartialEq)]
pub(crate) struct ClaudeOneshotResponse {
    pub(crate) text: String,
    pub(crate) cost_usd: Option<f64>,
    pub(crate) session_id: Option<String>,
}

pub(crate) fn parse_claude_oneshot_object(
    obj: &serde_json::Map<String, serde_json::Value>,
) -> Result<ClaudeOneshotResponse, String> {
    let is_error = obj
        .get("is_error")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let result_text = obj
        .get("result")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");

    if is_error {
        let detail = if !result_text.is_empty() {
            result_text.to_string()
        } else if let Some(err) = obj
            .get("error")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            err.to_string()
        } else {
            "unknown error".to_string()
        };
        return Err(format!("Claude Code CLI returned an error: {detail}"));
    }

    if result_text.is_empty() {
        return Err("Claude Code CLI returned an empty response".to_string());
    }

    let cost_usd = obj
        .get("total_cost_usd")
        .or_else(|| obj.get("cost_usd"))
        .and_then(|v| v.as_f64())
        .filter(|c| *c > 0.0 && c.is_finite());

    let session_id = obj
        .get("session_id")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    Ok(ClaudeOneshotResponse {
        text: result_text.to_string(),
        cost_usd,
        session_id,
    })
}

pub(crate) fn parse_claude_oneshot_output(stdout: &str) -> Result<ClaudeOneshotResponse, String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Err("Claude Code CLI returned an empty response".to_string());
    }

    if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if let Some(obj) = val.as_object() {
            return parse_claude_oneshot_object(obj);
        }
        if let Some(arr) = val.as_array()
            && let Some(obj) = arr.iter().rev().filter_map(|v| v.as_object()).find(|o| {
                o.get("type").and_then(|t| t.as_str()) == Some("result") || o.contains_key("result")
            })
        {
            return parse_claude_oneshot_object(obj);
        }
    }

    Ok(ClaudeOneshotResponse {
        text: trimmed.to_string(),
        cost_usd: None,
        session_id: None,
    })
}

pub(crate) fn record_claude_oneshot_telemetry(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    response: &ClaudeOneshotResponse,
) {
    if response.cost_usd.is_none() && response.session_id.is_none() {
        return;
    }
    if let Ok(Some(telemetry)) = runner.repo.record_claude_oneshot_telemetry(
        task_id,
        step_key,
        response.session_id.as_deref(),
        response.cost_usd,
    ) {
        runner.events.emit_telemetry_updated(telemetry);
    }
}

pub(crate) fn run_claude_oneshot_prompt(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    model: Option<&str>,
    effort: Option<&str>,
    prompt: &str,
) -> Result<String, String> {
    let binary = resolve_claude_binary().ok_or_else(|| {
        "Claude Code CLI (`claude`) was not found in PATH or standard install directories."
            .to_string()
    })?;
    let path_env = augmented_path_env(&binary);

    let mut cmd = Command::new(&binary);
    cmd.current_dir(worktree_path)
        .env("PATH", path_env)
        .arg("-p")
        .arg(prompt)
        .arg("--output-format")
        .arg("json")
        .arg("--no-session-persistence")
        .arg("--tools")
        .arg("");

    if let Some(model) = model {
        let trimmed = model.trim();
        if !trimmed.is_empty() {
            cmd.arg("--model").arg(trimmed);
        }
    }
    if let Some(effort) = effort {
        let trimmed = effort.trim();
        if !trimmed.is_empty() {
            cmd.arg("--effort").arg(trimmed);
        }
    }

    let output = cmd
        .output()
        .map_err(|e| format!("Failed to execute Claude Code CLI: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let detail = if !stderr.is_empty() {
            stderr
        } else {
            format!("exit code {:?}", output.status.code())
        };
        return Err(format!("Claude Code CLI failed: {detail}"));
    }

    let parsed = parse_claude_oneshot_output(&stdout)?;
    record_claude_oneshot_telemetry(runner, task_id, step_key, &parsed);
    Ok(parsed.text)
}

pub(crate) fn run_ai_agent_step_with_binary(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
    binary: &Path,
) -> bool {
    let path_env = augmented_path_env(binary);
    runner
        .hooks
        .clear_step_approval_block(task_id, &item.step_key);
    let (telemetry_port, settings_path) =
        runner.hooks.prepare_claude_hooks(task_id, &item.step_key);
    let approval_env = runner.hooks.approval_hook_env();
    let approval_vars =
        crate::approval::build_approval_env_vars(task_id, &item.step_key, &approval_env);
    let otel_endpoint = format!("http://127.0.0.1:{telemetry_port}");
    let otel_attrs = format!("sf.task_id={task_id},sf.step_key={}", item.step_key);

    if config.interactive {
        let args = build_claude_args(config, false, settings_path.as_deref());
        let mut extra_env = vec![
            ("PATH", path_env),
            ("CLAUDE_CODE_ENABLE_TELEMETRY", "1".to_string()),
            ("OTEL_METRICS_EXPORTER", "otlp".to_string()),
            ("OTEL_LOGS_EXPORTER", "otlp".to_string()),
            ("OTEL_EXPORTER_OTLP_PROTOCOL", "http/json".to_string()),
            ("OTEL_EXPORTER_OTLP_ENDPOINT", otel_endpoint),
            ("OTEL_METRIC_EXPORT_INTERVAL", "5000".to_string()),
            ("OTEL_RESOURCE_ATTRIBUTES", otel_attrs),
        ];
        extra_env.extend(approval_vars);
        return run_interactive_agent_pty(
            runner,
            task_id,
            item,
            worktree_path,
            CodingAgentId::Claude.display_name(),
            binary,
            &args,
            &extra_env,
        );
    }

    let args = build_claude_args(config, true, settings_path.as_deref());
    let mut command = Command::new(binary);
    command
        .args(&args)
        .current_dir(worktree_path)
        .env("PATH", path_env)
        .env("CLAUDE_CODE_ENABLE_TELEMETRY", "1")
        .env("OTEL_METRICS_EXPORTER", "otlp")
        .env("OTEL_LOGS_EXPORTER", "otlp")
        .env("OTEL_EXPORTER_OTLP_PROTOCOL", "http/json")
        .env("OTEL_EXPORTER_OTLP_ENDPOINT", otel_endpoint)
        .env("OTEL_METRIC_EXPORT_INTERVAL", "5000")
        .env("OTEL_RESOURCE_ATTRIBUTES", otel_attrs)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in approval_vars {
        command.env(k, v);
    }

    stream_command_for_step(runner, task_id, &item.step_key, &item.command, command)
}

pub(crate) fn run_ai_agent_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
) -> bool {
    match CodingAgentId::parse(&config.agent) {
        Some(CodingAgentId::Claude) => {
            let Some(binary) = resolve_claude_binary() else {
                runner.emit_and_append_log(
                    task_id,
                    &item.step_key,
                    "Claude Code CLI (`claude`) was not found in PATH or standard install directories.\n",
                );
                runner.finish_step(
                    task_id,
                    &item.step_key,
                    STEP_STATUS_FAILED,
                    Some(&item.command),
                );
                return false;
            };
            run_ai_agent_step_with_binary(runner, task_id, item, worktree_path, config, &binary)
        }
        Some(CodingAgentId::Antigravity) => {
            super::antigravity::run_antigravity_step(runner, task_id, item, worktree_path, config)
        }
        None => {
            runner.emit_and_append_log(
                task_id,
                &item.step_key,
                &format!("Unsupported coding agent: {}\n", config.agent),
            );
            runner.finish_step(
                task_id,
                &item.step_key,
                STEP_STATUS_FAILED,
                Some(&item.command),
            );
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::engine::WorkflowExecutionStep;
    use super::super::test_fixtures::{build_test_runner_harness, seed_setup_test_task};
    use super::{
        build_claude_args, parse_claude_oneshot_object, parse_claude_oneshot_output,
        run_ai_agent_step_with_binary,
    };
    use crate::coding_agents::is_executable_file;
    use crate::{db, workflow_spec};
    use std::path::Path;

    #[test]
    fn test_parse_claude_oneshot_output_single_json_object() {
        let raw = r#"{"type":"result","subtype":"success","is_error":false,"result":"feat: add telemetry","session_id":"sess-abc","total_cost_usd":0.0125}"#;
        let parsed = parse_claude_oneshot_output(raw).unwrap();
        assert_eq!(parsed.text, "feat: add telemetry");
        assert_eq!(parsed.cost_usd, Some(0.0125));
        assert_eq!(parsed.session_id.as_deref(), Some("sess-abc"));
    }

    #[test]
    fn test_parse_claude_oneshot_output_json_array() {
        let raw = r#"[{"type":"assistant","message":{}},{"type":"result","is_error":false,"result":"fix: save cost","session_id":"sess-xyz","total_cost_usd":0.0042}]"#;
        let parsed = parse_claude_oneshot_output(raw).unwrap();
        assert_eq!(parsed.text, "fix: save cost");
        assert_eq!(parsed.cost_usd, Some(0.0042));
        assert_eq!(parsed.session_id.as_deref(), Some("sess-xyz"));
    }

    #[test]
    fn test_parse_claude_oneshot_output_error_and_fallback() {
        let err_raw = r#"{"type":"result","is_error":true,"result":"rate limited"}"#;
        let err = parse_claude_oneshot_output(err_raw).unwrap_err();
        assert!(err.contains("rate limited"));

        let plain = parse_claude_oneshot_output("chore: update docs").unwrap();
        assert_eq!(plain.text, "chore: update docs");
        assert_eq!(plain.cost_usd, None);
        assert_eq!(plain.session_id, None);
    }

    #[test]
    fn test_build_claude_args_headless_full_flags_and_ordering() {
        let cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: Some("claude-sonnet-4-5".to_string()),
            effort: Some("high".to_string()),
            permission_mode: "acceptEdits".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Fix bug".to_string(),
        };
        let args = build_claude_args(&cfg, true, Some(Path::new("/tmp/settings.json")));
        assert_eq!(
            args,
            vec![
                "-p",
                "--settings",
                "/tmp/settings.json",
                "--model",
                "claude-sonnet-4-5",
                "--effort",
                "high",
                "--permission-mode",
                "acceptEdits",
                "Fix bug",
            ]
        );
    }

    #[test]
    fn test_build_claude_args_interactive_minimal_and_default_permission_omitted() {
        let cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: "default".to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Review PR".to_string(),
        };
        let args = build_claude_args(&cfg, false, None);
        assert_eq!(args, vec!["Review PR"]);
    }

    #[test]
    fn test_build_claude_args_trims_flags_and_skips_blank_values() {
        let cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: Some("  ".to_string()),
            effort: Some("  medium  ".to_string()),
            permission_mode: "  default  ".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "  keep leading spaces  ".to_string(),
        };
        let args = build_claude_args(&cfg, false, None);
        assert_eq!(args, vec!["--effort", "medium", "  keep leading spaces  "]);
    }

    #[test]
    fn test_parse_claude_oneshot_object_cost_and_session_edge_cases() {
        let fallback_cost = serde_json::json!({
            "is_error": false,
            "result": "  done  ",
            "cost_usd": 0.05,
            "session_id": "  sess-1  "
        });
        let parsed = parse_claude_oneshot_object(fallback_cost.as_object().unwrap()).unwrap();
        assert_eq!(parsed.text, "done");
        assert_eq!(parsed.cost_usd, Some(0.05));
        assert_eq!(parsed.session_id.as_deref(), Some("sess-1"));

        let shadowed_null = serde_json::json!({
            "result": "ok",
            "total_cost_usd": null,
            "cost_usd": 0.05,
            "session_id": "   "
        });
        let parsed_null = parse_claude_oneshot_object(shadowed_null.as_object().unwrap()).unwrap();
        assert_eq!(parsed_null.cost_usd, None);
        assert_eq!(parsed_null.session_id, None);

        let zero_cost = serde_json::json!({
            "result": "ok",
            "total_cost_usd": 0.0,
            "cost_usd": 0.05
        });
        assert_eq!(
            parse_claude_oneshot_object(zero_cost.as_object().unwrap())
                .unwrap()
                .cost_usd,
            None
        );

        let negative_cost = serde_json::json!({
            "result": "ok",
            "total_cost_usd": -0.1
        });
        assert_eq!(
            parse_claude_oneshot_object(negative_cost.as_object().unwrap())
                .unwrap()
                .cost_usd,
            None
        );
    }

    #[test]
    fn test_parse_claude_oneshot_object_errors_and_empty_result() {
        let err_with_msg = serde_json::json!({
            "is_error": true,
            "result": "  ",
            "error": "  bad token  "
        });
        assert_eq!(
            parse_claude_oneshot_object(err_with_msg.as_object().unwrap()).unwrap_err(),
            "Claude Code CLI returned an error: bad token"
        );

        let err_unknown = serde_json::json!({
            "is_error": true,
            "error": 500
        });
        assert_eq!(
            parse_claude_oneshot_object(err_unknown.as_object().unwrap()).unwrap_err(),
            "Claude Code CLI returned an error: unknown error"
        );

        for empty_case in [
            serde_json::json!({"is_error": false}),
            serde_json::json!({"is_error": false, "result": "   "}),
        ] {
            assert_eq!(
                parse_claude_oneshot_object(empty_case.as_object().unwrap()).unwrap_err(),
                "Claude Code CLI returned an empty response"
            );
        }
    }

    #[test]
    fn test_parse_claude_oneshot_output_whitespace_and_empty_error() {
        assert_eq!(
            parse_claude_oneshot_output("").unwrap_err(),
            "Claude Code CLI returned an empty response"
        );
        assert_eq!(
            parse_claude_oneshot_output("   \n\t  ").unwrap_err(),
            "Claude Code CLI returned an empty response"
        );
    }

    #[test]
    fn test_parse_claude_oneshot_output_array_selection_and_non_object_fallback() {
        let multi = r#"[
            {"type":"result","is_error":false,"result":"first","total_cost_usd":0.01},
            {"type":"assistant","message":{}},
            {"type":"result","is_error":false,"result":"second","total_cost_usd":0.02,"session_id":"s2"}
        ]"#;
        let parsed = parse_claude_oneshot_output(multi).unwrap();
        assert_eq!(parsed.text, "second");
        assert_eq!(parsed.cost_usd, Some(0.02));
        assert_eq!(parsed.session_id.as_deref(), Some("s2"));

        let no_result_arr = r#"[{"type":"assistant"}]"#;
        let fallback_arr = parse_claude_oneshot_output(no_result_arr).unwrap();
        assert_eq!(fallback_arr.text, no_result_arr);
        assert_eq!(fallback_arr.cost_usd, None);
        assert_eq!(fallback_arr.session_id, None);

        let scalar = parse_claude_oneshot_output("123").unwrap();
        assert_eq!(scalar.text, "123");
        assert_eq!(scalar.cost_usd, None);
        assert_eq!(scalar.session_id, None);
    }

    #[test]
    fn test_is_executable_file_checks_existence_and_permissions() {
        let empty_dir = crate::test_support::tempdir().unwrap();
        assert!(!is_executable_file(empty_dir.path()));
        assert!(!is_executable_file(&empty_dir.path().join("missing")));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;

            let non_exec = empty_dir.path().join("non_exec.sh");
            std::fs::write(&non_exec, "#!/bin/sh\n").unwrap();
            std::fs::set_permissions(&non_exec, std::fs::Permissions::from_mode(0o644)).unwrap();
            assert!(!is_executable_file(&non_exec));

            let exec = empty_dir.path().join("exec.sh");
            std::fs::write(&exec, "#!/bin/sh\n").unwrap();
            std::fs::set_permissions(&exec, std::fs::Permissions::from_mode(0o755)).unwrap();
            assert!(is_executable_file(&exec));
        }
    }

    #[test]
    fn interactive_ai_agent_step_spawns_pty_via_trait_emits_terminal_event_and_waits_for_exit() {
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task(&conn);
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Implement",
                "in_progress",
                Some("Claude Code"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: Some("sonnet".to_string()),
            effort: None,
            permission_mode: "acceptEdits".to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Build feature".to_string(),
        };
        let step = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "ai_agent".to_string(),
            title: "Implement".to_string(),
            command: "Claude Code".to_string(),
            agent_config: Some(cfg.clone()),
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
        };

        let ok = run_ai_agent_step_with_binary(
            &h.runner,
            task_id,
            &step,
            "/tmp/wt",
            &cfg,
            Path::new("/usr/local/bin/claude"),
        );
        assert!(ok);

        let pty_calls = h.terminal.calls.lock().unwrap();
        assert_eq!(pty_calls.len(), 1);
        assert_eq!(pty_calls[0].program, "/usr/local/bin/claude");
        assert_eq!(pty_calls[0].cwd.as_deref(), Some("/tmp/wt"));
        assert!(pty_calls[0].args.contains(&"Build feature".to_string()));

        let term_events = h.events.agent_terminals.lock().unwrap();
        assert_eq!(term_events.len(), 1);
        assert_eq!(term_events[0].task_id, task_id);
        assert_eq!(term_events[0].step_key, "workflow_step_1");
        assert_eq!(term_events[0].terminal_id, pty_calls[0].id);
        assert_eq!(term_events[0].title, "Implement");

        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, "completed");
        assert!(
            persisted
                .logs
                .contains("Interactive Claude Code session completed")
        );
    }

    #[test]
    fn interactive_ai_agent_step_blocks_completion_when_stop_approval_denied() {
        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task(&conn);
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Implement",
                "in_progress",
                Some("Claude Code"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: "acceptEdits".to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Build feature".to_string(),
        };
        let step = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "ai_agent".to_string(),
            title: "Implement".to_string(),
            command: "Claude Code".to_string(),
            agent_config: Some(cfg),
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
        };

        let run_id = crate::approval::format_run_id(task_id, "workflow_step_1");
        h.hooks.blocked_stops.lock().unwrap().insert(
            run_id,
            "Approval denied by user without alternative instructions.".to_string(),
        );

        let ok = super::run_interactive_agent_pty(
            &h.runner,
            task_id,
            &step,
            "/tmp/wt",
            "Claude Code",
            Path::new("/usr/local/bin/claude"),
            &["Build feature".to_string()],
            &[],
        );
        assert!(!ok);

        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, super::STEP_STATUS_FAILED);
        assert!(persisted.logs.contains("blocked from completion"));
        assert!(persisted.logs.contains("Approval denied by user"));
    }

    #[cfg(unix)]
    #[test]
    fn headless_ai_agent_step_waits_and_blocks_completion_when_stop_approval_denied() {
        use std::os::unix::fs::PermissionsExt;

        let dir = crate::test_support::tempdir().unwrap();
        let started_flag = dir.path().join("started.flag");
        let resume_flag = dir.path().join("resume.flag");
        let fake_claude = dir.path().join("fake-claude.sh");
        let script = format!(
            "#!/bin/sh\ntouch '{}'\nwhile [ ! -f '{}' ]; do sleep 0.01; done\necho 'Hard stop: AGENTS.md prohibits modifying schema.rs'\nexit 0\n",
            started_flag.display(),
            resume_flag.display(),
        );
        std::fs::write(&fake_claude, script).unwrap();
        std::fs::set_permissions(&fake_claude, std::fs::Permissions::from_mode(0o755)).unwrap();

        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task(&conn);
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Implement",
                "in_progress",
                Some("Claude Code"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::AiAgentConfig {
            agent: "claude".to_string(),
            model: None,
            effort: None,
            permission_mode: "acceptEdits".to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Build feature".to_string(),
        };
        let step = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "ai_agent".to_string(),
            title: "Implement".to_string(),
            command: "Claude Code".to_string(),
            agent_config: Some(cfg.clone()),
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
        };

        let hooks = std::sync::Arc::clone(&h.hooks);
        let conn_check = std::sync::Arc::clone(&h.conn);
        let run_id = crate::approval::format_run_id(task_id, "workflow_step_1");
        let controller = std::thread::spawn(move || {
            for _ in 0..200 {
                if started_flag.exists() {
                    break;
                }
                std::thread::sleep(std::time::Duration::from_millis(10));
            }
            assert!(started_flag.exists(), "fake agent did not start");

            // Step must remain in_progress while waiting for approval decision
            {
                let conn = conn_check.lock().unwrap();
                let current = db::get_task_step(&conn, task_id, "workflow_step_1")
                    .unwrap()
                    .unwrap();
                assert_eq!(current.status, "in_progress");
            }

            hooks.blocked_stops.lock().unwrap().insert(
                run_id,
                "Approval denied by user without alternative instructions.".to_string(),
            );
            std::fs::write(&resume_flag, "done").unwrap();
        });

        let ok = run_ai_agent_step_with_binary(
            &h.runner,
            task_id,
            &step,
            dir.path().to_str().unwrap(),
            &cfg,
            &fake_claude,
        );
        controller.join().unwrap();

        assert!(
            !ok,
            "Headless agent step must not return success when stop approval is denied without instructions"
        );
        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, super::STEP_STATUS_FAILED);
        assert!(persisted.logs.contains("blocked from completion"));
    }
}
