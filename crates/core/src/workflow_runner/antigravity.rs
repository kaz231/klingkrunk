use super::claude::{STEP_STATUS_FAILED, run_interactive_agent_pty};
use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use super::exit_envelope::{
    AgentTurnOutput, append_exit_envelope_instruction, run_agent_session_loop, stream_agent_command,
};
use crate::domains::agents::{
    AGENT_ID_ANTIGRAVITY, APPROVAL_AGENT_AGY, AgyDeniedAction, CodingAgentId,
    PERMISSION_MODE_ACCEPT_EDITS, PERMISSION_MODE_ACCEPT_EDITS_CLI, PERMISSION_MODE_PLAN,
    antigravity_read_only_args, augmented_path_env, build_approval_env_vars,
    format_antigravity_denied_actions, resolve_antigravity_binary, write_agy_workspace_configs,
};
use crate::domains::workflows as workflow_spec;
use serde::Deserialize;
use std::path::Path;
use std::process::{Command, Stdio};

pub(crate) fn build_antigravity_turn_args(
    config: &workflow_spec::AiAgentConfig,
    prompt: &str,
    conversation_id: Option<&str>,
    is_followup: bool,
) -> Vec<String> {
    let mut args = Vec::new();
    if let Some(ref model) = config.model {
        let m = model.trim();
        if !m.is_empty() {
            args.push("--model".to_string());
            args.push(m.to_string());
        }
    }
    match config.permission_mode.trim() {
        PERMISSION_MODE_ACCEPT_EDITS_CLI | PERMISSION_MODE_ACCEPT_EDITS => {
            args.push("--mode".to_string());
            args.push(PERMISSION_MODE_ACCEPT_EDITS_CLI.to_string());
        }
        PERMISSION_MODE_PLAN => {
            args.push("--mode".to_string());
            args.push(PERMISSION_MODE_PLAN.to_string());
        }
        _ => {}
    }
    if config.sandbox {
        args.push("--sandbox".to_string());
    }
    args.push("--output-format".to_string());
    args.push("stream-json".to_string());
    if let Some(cid) = conversation_id.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--conversation".to_string());
        args.push(cid.to_string());
    } else if is_followup {
        args.push("--continue".to_string());
    }
    args.push("-p".to_string());
    args.push(prompt.to_string());
    args
}

pub(crate) fn build_antigravity_args(
    config: &workflow_spec::AiAgentConfig,
    headless: bool,
) -> Vec<String> {
    if headless {
        let prompt = append_exit_envelope_instruction(&config.prompt);
        return build_antigravity_turn_args(config, &prompt, None, false);
    }
    let mut args = Vec::new();
    if let Some(ref model) = config.model {
        let m = model.trim();
        if !m.is_empty() {
            args.push("--model".to_string());
            args.push(m.to_string());
        }
    }
    match config.permission_mode.trim() {
        PERMISSION_MODE_ACCEPT_EDITS_CLI | PERMISSION_MODE_ACCEPT_EDITS => {
            args.push("--mode".to_string());
            args.push(PERMISSION_MODE_ACCEPT_EDITS_CLI.to_string());
        }
        PERMISSION_MODE_PLAN => {
            args.push("--mode".to_string());
            args.push(PERMISSION_MODE_PLAN.to_string());
        }
        _ => {}
    }
    if config.sandbox {
        args.push("--sandbox".to_string());
    }
    if !config.prompt.trim().is_empty() {
        args.push("-i".to_string());
        args.push(config.prompt.clone());
    }
    args
}

#[derive(Debug, Deserialize)]
struct AgyOneshotPayload {
    #[serde(default)]
    conversation_id: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    response: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    denied_actions: Vec<AgyDeniedAction>,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct AntigravityOneshotResponse {
    pub(crate) text: String,
    pub(crate) conversation_id: Option<String>,
}

pub(crate) fn parse_antigravity_oneshot_output(
    stdout: &str,
) -> Result<AntigravityOneshotResponse, String> {
    let trimmed = stdout.trim();
    if trimmed.is_empty() {
        return Err("Antigravity CLI returned an empty response".to_string());
    }

    let json_candidate = trimmed
        .lines()
        .rev()
        .map(str::trim)
        .find(|line| line.starts_with('{') && line.ends_with('}'))
        .unwrap_or(trimmed);

    let payload: AgyOneshotPayload = serde_json::from_str(json_candidate).map_err(|err| {
        crate::logging::warn(
            "workflow_runner.antigravity",
            "Unexpected Antigravity CLI JSON output",
            serde_json::json!({
                "origin_error": err.to_string(),
                "response": trimmed,
            }),
        );
        format!("Antigravity CLI returned unexpected JSON output: {err}")
    })?;

    let status_is_error = payload
        .status
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .is_some_and(|s| !s.eq_ignore_ascii_case("SUCCESS"));

    let response_text = payload
        .response
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string();

    if status_is_error {
        let detail = payload
            .error
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .or(if response_text.is_empty() {
                None
            } else {
                Some(response_text)
            })
            .unwrap_or_else(|| {
                payload
                    .status
                    .clone()
                    .unwrap_or_else(|| "unknown error".to_string())
            });
        return Err(format!("Antigravity CLI returned an error: {detail}"));
    }

    if response_text.is_empty() {
        if let Some(denied) = format_antigravity_denied_actions(&payload.denied_actions) {
            return Err(format!(
                "Antigravity CLI stopped because required actions were denied in non-interactive mode: {denied}"
            ));
        }
        return Err("Antigravity CLI returned an empty response".to_string());
    }

    let conversation_id = payload
        .conversation_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string);

    Ok(AntigravityOneshotResponse {
        text: response_text,
        conversation_id,
    })
}

pub(crate) fn build_antigravity_oneshot_args(prompt: &str, model: Option<&str>) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        prompt.to_string(),
        "--output-format".to_string(),
        "json".to_string(),
    ];
    // Non-interactive `-p` oneshot runs fail with `denied_actions: [Bash]` when
    // `toolPermission` is `"request-review"`, so run inside `--sandbox` with
    // `"proceed-in-sandbox"` while keeping `write_file(*)` denied.
    args.extend(
        antigravity_read_only_args(true)
            .into_iter()
            .map(str::to_string),
    );
    if let Some(trimmed) = model.map(str::trim).filter(|s| !s.is_empty()) {
        args.push("--model".to_string());
        args.push(trimmed.to_string());
    }
    args
}

pub(crate) fn run_antigravity_oneshot_prompt_with_binary(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    model: Option<&str>,
    prompt: &str,
    binary: &Path,
) -> Result<String, String> {
    let path_env = augmented_path_env(binary);

    let mut cmd = Command::new(binary);
    cmd.current_dir(worktree_path)
        .env("PATH", path_env)
        .args(build_antigravity_oneshot_args(prompt, model))
        .stdin(Stdio::null());

    cmd.stdout(Stdio::piped()).stderr(Stdio::piped());
    crate::process_registry::configure_process_group(&mut cmd);
    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to execute Antigravity CLI: {e}"))?;
    let _process_guard = runner.process_registry.register(child.id());
    let output = child
        .wait_with_output()
        .map_err(|e| format!("Failed to execute Antigravity CLI: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let detail = if !stderr.is_empty() {
            stderr
        } else {
            format!("exit code {:?}", output.status.code())
        };
        return Err(format!("Antigravity CLI failed: {detail}"));
    }

    let parsed = parse_antigravity_oneshot_output(&stdout)?;
    if let Some(ref conv_id) = parsed.conversation_id
        && let Ok(Some(telemetry)) =
            runner
                .repo
                .record_claude_oneshot_telemetry(task_id, step_key, Some(conv_id), None)
    {
        runner.events.emit_telemetry_updated(telemetry);
    }
    Ok(parsed.text)
}

pub(crate) fn run_antigravity_oneshot_prompt(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    model: Option<&str>,
    prompt: &str,
) -> Result<String, String> {
    let binary = runner
        .hooks
        .resolve_agent_binary(AGENT_ID_ANTIGRAVITY)
        .or_else(resolve_antigravity_binary)
        .ok_or_else(|| {
            "Antigravity CLI (`agy`) was not found in PATH or standard install directories."
                .to_string()
        })?;
    run_antigravity_oneshot_prompt_with_binary(
        runner,
        task_id,
        step_key,
        worktree_path,
        model,
        prompt,
        &binary,
    )
}

#[derive(Debug, Deserialize)]
struct AgyStreamLine {
    #[serde(default)]
    event: String,
    #[serde(default)]
    conversation_id: Option<String>,
    #[serde(default)]
    step_update: Option<AgyStreamStepUpdate>,
    #[serde(default)]
    result: Option<AgyStreamResult>,
}

#[derive(Debug, Deserialize)]
struct AgyStreamStepUpdate {
    #[serde(default)]
    step_type: String,
    #[serde(default)]
    text_delta: Option<String>,
    #[serde(default)]
    tool_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct AgyStreamResult {
    #[serde(default)]
    conversation_id: Option<String>,
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    response: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    denied_actions: Vec<AgyDeniedAction>,
}

#[allow(clippy::too_many_arguments)]
fn run_antigravity_headless_turn(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
    binary: &Path,
    path_env: &str,
    approval_vars: &[(&str, String)],
    prompt: &str,
    conversation_id: Option<&str>,
    is_followup: bool,
) -> Result<AgentTurnOutput, String> {
    let args = build_antigravity_turn_args(config, prompt, conversation_id, is_followup);
    let mut command = Command::new(binary);
    command
        .args(&args)
        .current_dir(worktree_path)
        .env("PATH", path_env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    for (k, v) in approval_vars {
        command.env(k, v);
    }

    let mut captured_conv_id = conversation_id.map(ToString::to_string);
    let mut streamed_response = String::new();
    let mut final_result_text: Option<String> = None;
    let mut plain_text_output = String::new();
    let mut cli_error: Option<String> = None;

    let raw_output = stream_agent_command(
        runner,
        task_id,
        &item.step_key,
        &item.command,
        command,
        |line| {
            let trimmed = line.trim();
            if trimmed.starts_with('{')
                && let Ok(env) = serde_json::from_str::<AgyStreamLine>(trimmed)
                && !env.event.is_empty()
            {
                if let Some(cid) = env
                    .conversation_id
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    captured_conv_id = Some(cid.to_string());
                }

                match env.event.as_str() {
                    "step_update" => {
                        if let Some(update) = env.step_update {
                            match update.step_type.as_str() {
                                "agent_response" => {
                                    if let Some(delta) = update.text_delta
                                        && !delta.is_empty()
                                    {
                                        streamed_response.push_str(&delta);
                                        runner.emit_and_append_log(task_id, &item.step_key, &delta);
                                    }
                                }
                                "" | "user_input" => {}
                                other => {
                                    let label = update
                                        .tool_name
                                        .as_deref()
                                        .map(str::trim)
                                        .filter(|s| !s.is_empty())
                                        .unwrap_or(other);
                                    runner.emit_and_append_log(
                                        task_id,
                                        &item.step_key,
                                        &format!("\n[Tool: {label}]\n"),
                                    );
                                }
                            }
                        }
                    }
                    "result" => {
                        if let Some(res) = env.result {
                            if let Some(cid) = res
                                .conversation_id
                                .as_deref()
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                            {
                                captured_conv_id = Some(cid.to_string());
                            }
                            if let Some(ref cid) = captured_conv_id
                                && let Ok(Some(telemetry)) =
                                    runner.repo.record_claude_oneshot_telemetry(
                                        task_id,
                                        &item.step_key,
                                        Some(cid),
                                        None,
                                    )
                            {
                                runner.events.emit_telemetry_updated(telemetry);
                            }

                            let is_error = res
                                .status
                                .as_deref()
                                .map(str::trim)
                                .filter(|s| !s.is_empty())
                                .is_some_and(|s| !s.eq_ignore_ascii_case("SUCCESS"));

                            let response_text = res
                                .response
                                .as_deref()
                                .map(str::trim)
                                .unwrap_or("")
                                .to_string();

                            if is_error {
                                let detail = res
                                    .error
                                    .as_deref()
                                    .map(str::trim)
                                    .filter(|s| !s.is_empty())
                                    .map(ToString::to_string)
                                    .or(if response_text.is_empty() {
                                        None
                                    } else {
                                        Some(response_text)
                                    })
                                    .unwrap_or_else(|| {
                                        res.status
                                            .clone()
                                            .unwrap_or_else(|| "unknown error".to_string())
                                    });
                                cli_error =
                                    Some(format!("Antigravity CLI returned an error: {detail}"));
                            } else if !response_text.is_empty() {
                                if !streamed_response.trim().ends_with(&response_text) {
                                    if !streamed_response.is_empty()
                                        && !streamed_response.ends_with('\n')
                                    {
                                        runner.emit_and_append_log(task_id, &item.step_key, "\n");
                                    }
                                    runner.emit_and_append_log(
                                        task_id,
                                        &item.step_key,
                                        &format!("{response_text}\n"),
                                    );
                                }
                                final_result_text = Some(response_text);
                            } else if let Some(denied) =
                                format_antigravity_denied_actions(&res.denied_actions)
                            {
                                cli_error = Some(format!(
                                    "Antigravity CLI stopped because required actions were denied in non-interactive mode: {denied}"
                                ));
                            }
                        }
                    }
                    _ => {}
                }
                return;
            }

            if !plain_text_output.is_empty() {
                plain_text_output.push('\n');
            }
            plain_text_output.push_str(line);
            runner.emit_and_append_log(task_id, &item.step_key, &format!("{line}\n"));
        },
    )?;

    if let Some(err) = cli_error {
        return Err(err);
    }

    let response_text = final_result_text
        .or_else(|| {
            if streamed_response.trim().is_empty() {
                None
            } else {
                Some(streamed_response)
            }
        })
        .unwrap_or(plain_text_output);

    Ok(AgentTurnOutput {
        response_text,
        raw_output,
        session_id: captured_conv_id,
    })
}

pub fn run_antigravity_step_with_binary(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
    binary: &Path,
) -> bool {
    let path_env = augmented_path_env(binary);
    let approval_env = runner.hooks.approval_hook_env();
    let _ = write_agy_workspace_configs(
        Path::new(worktree_path),
        approval_env.hook_shim_path.as_deref(),
    );
    let approval_vars = build_approval_env_vars(task_id, &item.step_key, &approval_env);

    if config.interactive {
        let args = build_antigravity_args(config, false);
        let mut extra_env = vec![("PATH", path_env)];
        extra_env.extend(approval_vars);
        return run_interactive_agent_pty(
            runner,
            task_id,
            item,
            worktree_path,
            CodingAgentId::Antigravity.display_name(),
            binary,
            &args,
            &extra_env,
        );
    }

    run_agent_session_loop(
        runner,
        task_id,
        item,
        APPROVAL_AGENT_AGY,
        &config.prompt,
        |prompt, conv_id, is_followup| {
            run_antigravity_headless_turn(
                runner,
                task_id,
                item,
                worktree_path,
                config,
                binary,
                &path_env,
                &approval_vars,
                prompt,
                conv_id,
                is_followup,
            )
        },
    )
}

pub(crate) fn run_antigravity_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
) -> bool {
    let Some(binary) = resolve_antigravity_binary() else {
        runner.emit_and_append_log(
            task_id,
            &item.step_key,
            "Antigravity CLI (`agy`) was not found in PATH or standard install directories.\n",
        );
        runner.finish_step(
            task_id,
            &item.step_key,
            STEP_STATUS_FAILED,
            Some(&item.command),
        );
        return false;
    };

    run_antigravity_step_with_binary(runner, task_id, item, worktree_path, config, &binary)
}

#[cfg(test)]
mod tests {
    use super::super::engine::WorkflowExecutionStep;
    use super::super::test_fixtures::{build_test_runner_harness, seed_setup_test_task};
    use super::{
        build_antigravity_args, build_antigravity_oneshot_args, parse_antigravity_oneshot_output,
        run_antigravity_step_with_binary,
    };
    use crate::domains::agents::{
        AGENT_ID_ANTIGRAVITY, PERMISSION_MODE_ACCEPT_EDITS_CLI, PERMISSION_MODE_BYPASS,
        PERMISSION_MODE_PLAN, antigravity_read_only_args,
    };
    use crate::domains::tasks as db;
    use crate::domains::workflows as workflow_spec;
    use std::path::Path;

    #[test]
    fn build_antigravity_args_headless_maps_mode_sandbox_and_model() {
        let cfg = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_ANTIGRAVITY.to_string(),
            model: Some("gemini-4-neon-high".to_string()),
            effort: None,
            permission_mode: PERMISSION_MODE_ACCEPT_EDITS_CLI.to_string(),
            sandbox: true,
            interactive: false,
            prompt: "Fix bug".to_string(),
        };
        let args = build_antigravity_args(&cfg, true);
        assert_eq!(
            &args[..args.len() - 1],
            &[
                "--model",
                "gemini-4-neon-high",
                "--mode",
                "accept-edits",
                "--sandbox",
                "--output-format",
                "stream-json",
                "-p",
            ]
        );
        let prompt_arg = args.last().unwrap();
        assert!(prompt_arg.starts_with("Fix bug"));
        assert!(prompt_arg.contains("MANDATORY EXIT ENVELOPE:"));
        assert!(prompt_arg.contains("requires_approval"));
        assert!(prompt_arg.contains("code_was_modified"));
    }

    #[test]
    fn build_antigravity_args_maps_bypass_and_plan_and_interactive() {
        let bypass_cfg = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_ANTIGRAVITY.to_string(),
            model: None,
            effort: None,
            permission_mode: PERMISSION_MODE_BYPASS.to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Review PR".to_string(),
        };
        assert_eq!(
            build_antigravity_args(&bypass_cfg, false),
            vec!["-i", "Review PR"]
        );

        let plan_cfg = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_ANTIGRAVITY.to_string(),
            model: None,
            effort: None,
            permission_mode: PERMISSION_MODE_PLAN.to_string(),
            sandbox: false,
            interactive: true,
            prompt: "   ".to_string(),
        };
        assert_eq!(
            build_antigravity_args(&plan_cfg, false),
            vec!["--mode", "plan"]
        );
    }

    #[test]
    fn build_antigravity_oneshot_args_allows_sandboxed_scripts_and_denies_writes() {
        let expected_ro = antigravity_read_only_args(true);
        let args = build_antigravity_oneshot_args("Summarize diff", Some("gemini-4-neon-medium"));
        assert_eq!(
            args,
            vec![
                "-p",
                "Summarize diff",
                "--output-format",
                "json",
                expected_ro[0],
                expected_ro[1],
                expected_ro[2],
                "--model",
                "gemini-4-neon-medium",
            ]
        );
        assert!(args.iter().any(|a| a == "--sandbox"));
        let settings_idx = args.iter().position(|a| a == "--settings").unwrap();
        let settings: serde_json::Value = serde_json::from_str(&args[settings_idx + 1]).unwrap();
        assert_eq!(settings["toolPermission"], "proceed-in-sandbox");
        assert_eq!(
            settings["permissions"]["allow"],
            serde_json::json!(["read_file(*)"])
        );
        assert_eq!(
            settings["permissions"]["deny"],
            serde_json::json!(["write_file(*)"])
        );

        assert_eq!(
            build_antigravity_oneshot_args("Summarize diff", Some("   ")),
            vec![
                "-p",
                "Summarize diff",
                "--output-format",
                "json",
                expected_ro[0],
                expected_ro[1],
                expected_ro[2],
            ]
        );
    }

    #[cfg(unix)]
    #[test]
    fn run_antigravity_oneshot_prompt_passes_sandboxed_args_and_reports_denied_actions() {
        use std::os::unix::fs::PermissionsExt;

        let dir = crate::test_support::tempdir().unwrap();
        let script_path = dir.path().join("mock-agy.sh");
        let args_log = dir.path().join("args.txt");
        let script = format!(
            r#"#!/bin/sh
printf '%s\n' "$@" > "{args_log}"
printf '%s\n' '{{"conversation_id":"conv-ok","status":"SUCCESS","response":"feat: ok"}}'
"#,
            args_log = args_log.display()
        );
        std::fs::write(&script_path, script).unwrap();
        let mut perms = std::fs::metadata(&script_path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&script_path, perms).unwrap();

        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            seed_setup_test_task(&conn).id
        };

        let result = super::run_antigravity_oneshot_prompt_with_binary(
            &h.runner,
            task_id,
            "workflow_step_1",
            dir.path().to_str().unwrap(),
            Some("gemini-4-neon-medium"),
            "Summarize PR",
            &script_path,
        )
        .unwrap();
        assert_eq!(result, "feat: ok");

        let recorded = std::fs::read_to_string(&args_log).unwrap();
        let lines: Vec<&str> = recorded.lines().collect();
        assert_eq!(
            lines[0..4],
            ["-p", "Summarize PR", "--output-format", "json"]
        );
        assert_eq!(lines[4], "--sandbox");
        assert_eq!(lines[5], "--settings");
        let settings: serde_json::Value = serde_json::from_str(lines[6]).unwrap();
        assert_eq!(settings["toolPermission"], "proceed-in-sandbox");
        assert_eq!(
            settings["permissions"]["deny"],
            serde_json::json!(["write_file(*)"])
        );
        assert_eq!(lines[7..9], ["--model", "gemini-4-neon-medium"]);

        let denied_script_path = dir.path().join("mock-agy-denied.sh");
        let denied_script = r#"#!/bin/sh
printf '%s\n' '{"conversation_id":"conv-denied","status":"SUCCESS","response":"","denied_actions":[{"action":"write_file","display_name":"Write File"}]}'
"#;
        std::fs::write(&denied_script_path, denied_script).unwrap();
        let mut denied_perms = std::fs::metadata(&denied_script_path)
            .unwrap()
            .permissions();
        denied_perms.set_mode(0o755);
        std::fs::set_permissions(&denied_script_path, denied_perms).unwrap();

        let err = super::run_antigravity_oneshot_prompt_with_binary(
            &h.runner,
            task_id,
            "workflow_step_1",
            dir.path().to_str().unwrap(),
            Some("gemini-4-neon-medium"),
            "Summarize PR",
            &denied_script_path,
        )
        .unwrap_err();
        assert!(err.contains("denied in non-interactive mode: Write File"));
    }

    #[test]
    fn parse_antigravity_oneshot_output_parses_success_with_leading_warning() {
        let raw = "warning: minor notice\n{\"conversation_id\":\"conv-123\",\"status\":\"SUCCESS\",\"response\":\"feat: add agy\\n\",\"num_turns\":1}";
        let parsed = parse_antigravity_oneshot_output(raw).unwrap();
        assert_eq!(parsed.text, "feat: add agy");
        assert_eq!(parsed.conversation_id.as_deref(), Some("conv-123"));
    }

    #[test]
    fn parse_antigravity_oneshot_output_rejects_errors_and_invalid_json() {
        let err_raw = r#"{"status":"ERROR","error":"quota exceeded","response":""}"#;
        let err = parse_antigravity_oneshot_output(err_raw).unwrap_err();
        assert!(err.contains("quota exceeded"));

        let empty_raw = r#"{"status":"SUCCESS","response":"   "}"#;
        assert!(parse_antigravity_oneshot_output(empty_raw).is_err());

        let denied_raw = r#"{"status":"SUCCESS","response":"","denied_actions":[{"action":"command","display_name":"Bash"}]}"#;
        let denied_err = parse_antigravity_oneshot_output(denied_raw).unwrap_err();
        assert!(denied_err.contains("denied in non-interactive mode: Bash"));

        assert!(parse_antigravity_oneshot_output("not json at all").is_err());
    }

    #[test]
    fn interactive_antigravity_step_spawns_pty_and_completes() {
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
                Some("Antigravity"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_ANTIGRAVITY.to_string(),
            model: Some("gemini-4-neon-medium".to_string()),
            effort: None,
            permission_mode: PERMISSION_MODE_ACCEPT_EDITS_CLI.to_string(),
            sandbox: true,
            interactive: true,
            prompt: "Build feature".to_string(),
        };
        let step = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "ai_agent".to_string(),
            title: "Implement".to_string(),
            command: "Antigravity".to_string(),
            agent_config: Some(cfg.clone()),
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            mergeability_check_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: workflow_spec::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        };

        let ok = run_antigravity_step_with_binary(
            &h.runner,
            task_id,
            &step,
            "/tmp/wt",
            &cfg,
            Path::new("/opt/homebrew/bin/agy"),
        );
        assert!(ok);

        let pty_calls = h.terminal.calls.lock().unwrap();
        assert_eq!(pty_calls.len(), 1);
        assert_eq!(pty_calls[0].program, "/opt/homebrew/bin/agy");
        assert_eq!(
            pty_calls[0].args,
            vec![
                "--model",
                "gemini-4-neon-medium",
                "--mode",
                "accept-edits",
                "--sandbox",
                "-i",
                "Build feature",
            ]
        );

        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, "completed");
        assert!(
            persisted
                .logs
                .contains("Interactive Antigravity session completed")
        );
    }
}
