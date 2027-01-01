use super::claude::{STEP_STATUS_FAILED, run_interactive_agent_pty};
use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use super::exit_envelope::{
    AgentTurnOutput, append_exit_envelope_instruction, run_agent_session_loop, stream_agent_command,
};
use crate::domains::agents::{
    AGENT_ID_CODEX, APPROVAL_AGENT_CODEX, CodexJsonlEvent, CodexReasoningEffort, CodexSandboxMode,
    CodexStreamToolKind, CodingAgentId, PERMISSION_MODE_ACCEPT_EDITS,
    PERMISSION_MODE_ACCEPT_EDITS_CLI, PERMISSION_MODE_BYPASS, PERMISSION_MODE_PLAN,
    PERMISSION_MODE_SKIP_PERMISSIONS_CLI, augmented_path_env, build_approval_env_vars,
    parse_codex_jsonl_line, resolve_codex_binary, write_codex_workspace_configs,
};
use crate::domains::workflows as workflow_spec;
use crate::text::trim_non_empty;
use std::path::Path;
use std::process::{Command, Stdio};

const CODEX_SKIP_GIT_REPO_CHECK_FLAG: &str = "--skip-git-repo-check";
const CODEX_BYPASS_ALL_FLAG: &str = "--dangerously-bypass-approvals-and-sandbox";
const CODEX_APPROVAL_POLICY_NEVER_OVERRIDE: &str = "approval_policy=\"never\"";

fn push_codex_model_and_effort_args(
    args: &mut Vec<String>,
    model: Option<&str>,
    effort: Option<&str>,
) {
    if let Some(m) = trim_non_empty(model) {
        args.push("--model".to_string());
        args.push(m);
    }
    if let Some(parsed_effort) = effort.and_then(CodexReasoningEffort::parse) {
        args.push("-c".to_string());
        args.push(parsed_effort.to_config_override());
    }
}

fn push_sandbox_flag(args: &mut Vec<String>, mode: CodexSandboxMode, is_resume: bool) {
    if is_resume {
        args.push("-c".to_string());
        args.push(mode.to_config_override());
    } else {
        args.push("-s".to_string());
        args.push(mode.as_str().to_string());
    }
}

fn push_codex_exec_permission_args(
    args: &mut Vec<String>,
    permission_mode: &str,
    sandbox: bool,
    is_resume: bool,
) {
    match permission_mode.trim() {
        PERMISSION_MODE_PLAN => {
            push_sandbox_flag(args, CodexSandboxMode::ReadOnly, is_resume);
        }
        PERMISSION_MODE_BYPASS | PERMISSION_MODE_SKIP_PERMISSIONS_CLI => {
            if sandbox {
                push_sandbox_flag(args, CodexSandboxMode::WorkspaceWrite, is_resume);
                args.push("-c".to_string());
                args.push(CODEX_APPROVAL_POLICY_NEVER_OVERRIDE.to_string());
            } else {
                args.push(CODEX_BYPASS_ALL_FLAG.to_string());
            }
        }
        PERMISSION_MODE_ACCEPT_EDITS | PERMISSION_MODE_ACCEPT_EDITS_CLI => {
            push_sandbox_flag(args, CodexSandboxMode::WorkspaceWrite, is_resume);
            args.push("-c".to_string());
            args.push(CODEX_APPROVAL_POLICY_NEVER_OVERRIDE.to_string());
        }
        _ => {
            push_sandbox_flag(args, CodexSandboxMode::WorkspaceWrite, is_resume);
        }
    }
}

fn push_codex_interactive_permission_args(
    args: &mut Vec<String>,
    permission_mode: &str,
    sandbox: bool,
) {
    match permission_mode.trim() {
        PERMISSION_MODE_PLAN => {
            push_sandbox_flag(args, CodexSandboxMode::ReadOnly, false);
        }
        PERMISSION_MODE_BYPASS | PERMISSION_MODE_SKIP_PERMISSIONS_CLI => {
            if sandbox {
                push_sandbox_flag(args, CodexSandboxMode::WorkspaceWrite, false);
                args.push("-a".to_string());
                args.push("never".to_string());
            } else {
                args.push(CODEX_BYPASS_ALL_FLAG.to_string());
            }
        }
        PERMISSION_MODE_ACCEPT_EDITS | PERMISSION_MODE_ACCEPT_EDITS_CLI => {
            push_sandbox_flag(args, CodexSandboxMode::WorkspaceWrite, false);
        }
        _ => {
            if sandbox {
                push_sandbox_flag(args, CodexSandboxMode::WorkspaceWrite, false);
            }
        }
    }
}

pub(crate) fn build_codex_turn_args(
    config: &workflow_spec::AiAgentConfig,
    prompt: &str,
    session_id: Option<&str>,
    is_followup: bool,
) -> Vec<String> {
    let trimmed_sid = trim_non_empty(session_id);
    let is_resume = is_followup || trimmed_sid.is_some();

    let mut args = vec!["exec".to_string()];
    if is_resume {
        args.push("resume".to_string());
    }
    args.push("--json".to_string());
    args.push(CODEX_SKIP_GIT_REPO_CHECK_FLAG.to_string());

    if is_resume {
        push_codex_model_and_effort_args(
            &mut args,
            config.model.as_deref(),
            config.effort.as_deref(),
        );
        push_codex_exec_permission_args(&mut args, &config.permission_mode, config.sandbox, true);
        if let Some(sid) = trimmed_sid {
            args.push("--".to_string());
            args.push(sid);
            args.push(prompt.to_string());
        } else {
            args.push("--last".to_string());
            args.push("--".to_string());
            args.push(prompt.to_string());
        }
    } else {
        push_codex_exec_permission_args(&mut args, &config.permission_mode, config.sandbox, false);
        push_codex_model_and_effort_args(
            &mut args,
            config.model.as_deref(),
            config.effort.as_deref(),
        );
        args.push("--".to_string());
        args.push(prompt.to_string());
    }
    args
}

pub(crate) fn build_codex_args(
    config: &workflow_spec::AiAgentConfig,
    headless: bool,
) -> Vec<String> {
    if headless {
        let prompt = append_exit_envelope_instruction(&config.prompt);
        return build_codex_turn_args(config, &prompt, None, false);
    }
    let mut args = Vec::new();
    push_codex_model_and_effort_args(&mut args, config.model.as_deref(), config.effort.as_deref());
    push_codex_interactive_permission_args(&mut args, &config.permission_mode, config.sandbox);
    if !config.prompt.trim().is_empty() {
        args.push("--".to_string());
        args.push(config.prompt.clone());
    }
    args
}

pub(crate) fn build_codex_oneshot_args(
    prompt: &str,
    model: Option<&str>,
    effort: Option<&str>,
) -> Vec<String> {
    let mut args = vec![
        "exec".to_string(),
        "--json".to_string(),
        CODEX_SKIP_GIT_REPO_CHECK_FLAG.to_string(),
        "-s".to_string(),
        CodexSandboxMode::ReadOnly.as_str().to_string(),
    ];
    push_codex_model_and_effort_args(&mut args, model, effort);
    args.push("--".to_string());
    args.push(prompt.to_string());
    args
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) struct CodexOneshotResponse {
    pub(crate) text: String,
    pub(crate) session_id: Option<String>,
}

pub(crate) fn parse_codex_oneshot_output(stdout: &str) -> Result<CodexOneshotResponse, String> {
    let mut session_id: Option<String> = None;
    let mut last_agent_message: Option<String> = None;

    for line in stdout.lines() {
        match parse_codex_jsonl_line(line) {
            CodexJsonlEvent::ThreadStarted {
                thread_id: Some(tid),
            } => {
                session_id = Some(tid);
            }
            CodexJsonlEvent::AgentMessage { text } => {
                last_agent_message = Some(text);
            }
            CodexJsonlEvent::Error { message, .. } => {
                return Err(format!("Codex CLI returned an error: {message}"));
            }
            _ => {}
        }
    }

    let Some(text) = last_agent_message else {
        return Err("Codex CLI returned an empty response".to_string());
    };

    Ok(CodexOneshotResponse { text, session_id })
}

fn record_codex_session_telemetry(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    session_id: &str,
) {
    if let Ok(Some(telemetry)) =
        runner
            .repo
            .record_claude_oneshot_telemetry(task_id, step_key, Some(session_id), None)
    {
        runner.events.emit_telemetry_updated(telemetry);
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn run_codex_oneshot_prompt_with_binary(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    model: Option<&str>,
    effort: Option<&str>,
    prompt: &str,
    binary: &Path,
) -> Result<String, String> {
    let path_env = augmented_path_env(binary);
    let mut cmd = Command::new(binary);
    cmd.current_dir(worktree_path)
        .env("PATH", path_env)
        .args(build_codex_oneshot_args(prompt, model, effort))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    crate::process_registry::configure_process_group(&mut cmd);
    let child = cmd
        .spawn()
        .map_err(|e| format!("Failed to execute Codex CLI: {e}"))?;
    let _process_guard = runner.process_registry.register(child.id());
    let output = child
        .wait_with_output()
        .map_err(|e| format!("Failed to execute Codex CLI: {e}"))?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        if let Err(jsonl_err) = parse_codex_oneshot_output(&stdout)
            && jsonl_err.starts_with("Codex CLI returned an error:")
        {
            return Err(jsonl_err);
        }
        let detail = if !stderr.is_empty() {
            stderr
        } else {
            format!("exit code {:?}", output.status.code())
        };
        return Err(format!("Codex CLI failed: {detail}"));
    }

    let parsed = parse_codex_oneshot_output(&stdout)?;
    if let Some(ref sid) = parsed.session_id {
        record_codex_session_telemetry(runner, task_id, step_key, sid);
    }
    Ok(parsed.text)
}

pub(crate) fn run_codex_oneshot_prompt(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    model: Option<&str>,
    effort: Option<&str>,
    prompt: &str,
) -> Result<String, String> {
    let binary = runner
        .hooks
        .resolve_agent_binary(AGENT_ID_CODEX)
        .or_else(resolve_codex_binary)
        .ok_or_else(|| {
            "Codex CLI (`codex`) was not found in PATH or standard install directories.".to_string()
        })?;
    run_codex_oneshot_prompt_with_binary(
        runner,
        task_id,
        step_key,
        worktree_path,
        model,
        effort,
        prompt,
        &binary,
    )
}

fn format_tool_log_line(tool: CodexStreamToolKind) -> String {
    match tool {
        CodexStreamToolKind::Shell(cmd) => {
            let detail = cmd.map(|c| format!(" ({c})")).unwrap_or_default();
            format!("\n[Tool: shell{detail}]\n")
        }
        CodexStreamToolKind::McpTool(label) => format!("\n[Tool: {label}]\n"),
        CodexStreamToolKind::FileChange => "\n[Tool: file_change]\n".to_string(),
        CodexStreamToolKind::WebSearch(query) => {
            let detail = query.map(|q| format!(" ({q})")).unwrap_or_default();
            format!("\n[Tool: web_search{detail}]\n")
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn run_codex_headless_turn(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
    binary: &Path,
    path_env: &str,
    approval_vars: &[(&'static str, String)],
    prompt: &str,
    session_id: Option<&str>,
    is_followup: bool,
) -> Result<AgentTurnOutput, String> {
    let args = build_codex_turn_args(config, prompt, session_id, is_followup);
    let mut command = Command::new(binary);
    command
        .args(&args)
        .current_dir(worktree_path)
        .env("PATH", path_env)
        .envs(approval_vars.iter().map(|(k, v)| (*k, v.as_str())))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    let mut captured_session_id = trim_non_empty(session_id);
    let mut last_agent_message: Option<String> = None;
    let mut plain_text_output = String::new();
    let mut cli_error: Option<String> = None;

    let raw_output = match stream_agent_command(
        runner,
        task_id,
        &item.step_key,
        &item.command,
        command,
        |line| match parse_codex_jsonl_line(line) {
            CodexJsonlEvent::NonJson => {
                if !plain_text_output.is_empty() {
                    plain_text_output.push('\n');
                }
                plain_text_output.push_str(line);
                runner.emit_and_append_log(task_id, &item.step_key, &format!("{line}\n"));
            }
            CodexJsonlEvent::Ignored | CodexJsonlEvent::TurnCompleted => {}
            CodexJsonlEvent::ThreadStarted {
                thread_id: Some(tid),
            } => {
                captured_session_id = Some(tid.clone());
                record_codex_session_telemetry(runner, task_id, &item.step_key, &tid);
            }
            CodexJsonlEvent::ThreadStarted { thread_id: None } => {}
            CodexJsonlEvent::ItemStarted { tool: Some(tool) } => {
                runner.emit_and_append_log(task_id, &item.step_key, &format_tool_log_line(tool));
            }
            CodexJsonlEvent::ItemStarted { tool: None } => {}
            CodexJsonlEvent::AgentMessage { text } => {
                runner.emit_and_append_log(task_id, &item.step_key, &format!("{text}\n"));
                last_agent_message = Some(text);
            }
            CodexJsonlEvent::ItemError { message } => {
                runner.emit_and_append_log(
                    task_id,
                    &item.step_key,
                    &format!("\n[Codex warning]: {message}\n"),
                );
            }
            CodexJsonlEvent::Error { message, .. } => {
                cli_error = Some(format!("Codex CLI returned an error: {message}"));
            }
        },
    ) {
        Ok(output) => output,
        Err(err) => return Err(cli_error.unwrap_or(err)),
    };

    if let Some(err) = cli_error {
        return Err(err);
    }

    let response_text = last_agent_message.unwrap_or(plain_text_output);

    Ok(AgentTurnOutput {
        response_text,
        raw_output,
        session_id: captured_session_id,
    })
}

pub fn run_codex_step_with_binary(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
    binary: &Path,
) -> bool {
    let path_env = augmented_path_env(binary);
    let approval_env = runner.hooks.approval_hook_env();
    let _ = write_codex_workspace_configs(
        Path::new(worktree_path),
        approval_env.hook_shim_path.as_deref(),
    );
    let approval_vars = build_approval_env_vars(task_id, &item.step_key, &approval_env);

    if config.interactive {
        let args = build_codex_args(config, false);
        let mut extra_env = vec![("PATH", path_env)];
        extra_env.extend(approval_vars);
        return run_interactive_agent_pty(
            runner,
            task_id,
            item,
            worktree_path,
            CodingAgentId::Codex.display_name(),
            binary,
            &args,
            &extra_env,
        );
    }

    run_agent_session_loop(
        runner,
        task_id,
        item,
        APPROVAL_AGENT_CODEX,
        &config.prompt,
        |prompt, session_id, is_followup| {
            run_codex_headless_turn(
                runner,
                task_id,
                item,
                worktree_path,
                config,
                binary,
                &path_env,
                &approval_vars,
                prompt,
                session_id,
                is_followup,
            )
        },
    )
}

pub(crate) fn run_codex_step(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
) -> bool {
    let Some(binary) = resolve_codex_binary() else {
        runner.emit_and_append_log(
            task_id,
            &item.step_key,
            "Codex CLI (`codex`) was not found in PATH or standard install directories.\n",
        );
        runner.finish_step(
            task_id,
            &item.step_key,
            STEP_STATUS_FAILED,
            Some(&item.command),
        );
        return false;
    };

    run_codex_step_with_binary(runner, task_id, item, worktree_path, config, &binary)
}

#[cfg(test)]
mod tests {
    use super::super::engine::WorkflowExecutionStep;
    use super::super::exit_envelope::EXIT_ENVELOPE_RETRY_PROMPT;
    use super::super::test_fixtures::{build_test_runner_harness, seed_setup_test_task};
    use super::{
        build_codex_args, build_codex_oneshot_args, build_codex_turn_args,
        parse_codex_oneshot_output, run_codex_oneshot_prompt_with_binary,
        run_codex_step_with_binary,
    };
    use crate::domains::agents::{
        AGENT_ID_CODEX, CodexReasoningEffort, PERMISSION_MODE_ACCEPT_EDITS,
        PERMISSION_MODE_ACCEPT_EDITS_CLI, PERMISSION_MODE_BYPASS, PERMISSION_MODE_DEFAULT,
        PERMISSION_MODE_PLAN, PERMISSION_MODE_SKIP_PERMISSIONS_CLI,
    };
    use crate::domains::tasks as db;
    use crate::domains::telemetry;
    use crate::domains::workflows as workflow_spec;

    fn make_codex_step(cfg: workflow_spec::AiAgentConfig) -> WorkflowExecutionStep {
        WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "ai_agent".to_string(),
            title: "Implement".to_string(),
            command: "Codex".to_string(),
            agent_config: Some(cfg),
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
        }
    }

    #[test]
    fn build_codex_args_headless_passes_model_effort_sandbox_and_exit_envelope() {
        for effort in CodexReasoningEffort::ALL {
            let cfg = workflow_spec::AiAgentConfig {
                agent: AGENT_ID_CODEX.to_string(),
                model: Some(" gpt-5-codex ".to_string()),
                effort: Some(effort.as_str().to_string()),
                permission_mode: PERMISSION_MODE_ACCEPT_EDITS.to_string(),
                sandbox: false,
                interactive: false,
                prompt: "- Fix bug".to_string(),
            };
            let args = build_codex_args(&cfg, true);
            assert_eq!(
                &args[..args.len() - 1],
                &[
                    "exec",
                    "--json",
                    "--skip-git-repo-check",
                    "-s",
                    "workspace-write",
                    "-c",
                    "approval_policy=\"never\"",
                    "--model",
                    "gpt-5-codex",
                    "-c",
                    &format!("model_reasoning_effort=\"{}\"", effort.as_str()),
                    "--",
                ]
            );
            let prompt_arg = args.last().unwrap();
            assert!(prompt_arg.starts_with("- Fix bug"));
            assert!(prompt_arg.contains("MANDATORY EXIT ENVELOPE:"));
        }
    }

    #[test]
    fn build_codex_turn_args_handles_permission_modes_and_resume_turns() {
        let plan_cfg = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_CODEX.to_string(),
            model: None,
            effort: Some("  XHIGH  ".to_string()),
            permission_mode: PERMISSION_MODE_PLAN.to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Inspect code".to_string(),
        };
        assert_eq!(
            build_codex_turn_args(&plan_cfg, "Inspect code", None, false),
            vec![
                "exec",
                "--json",
                "--skip-git-repo-check",
                "-s",
                "read-only",
                "-c",
                "model_reasoning_effort=\"xhigh\"",
                "--",
                "Inspect code",
            ]
        );
        // Resume uses `-c sandbox_mode="read-only"` instead of `-s` (not supported on `exec resume`).
        let resume_args = build_codex_turn_args(&plan_cfg, "Retry", Some("thr-abc"), true);
        assert_eq!(
            resume_args,
            vec![
                "exec",
                "resume",
                "--json",
                "--skip-git-repo-check",
                "-c",
                "model_reasoning_effort=\"xhigh\"",
                "-c",
                "sandbox_mode=\"read-only\"",
                "--",
                "thr-abc",
                "Retry",
            ]
        );
        assert!(!resume_args.iter().any(|a| a == "-s"));

        // Follow-up without session_id falls back to `--last`.
        assert_eq!(
            build_codex_turn_args(&plan_cfg, "Retry", None, true),
            vec![
                "exec",
                "resume",
                "--json",
                "--skip-git-repo-check",
                "-c",
                "model_reasoning_effort=\"xhigh\"",
                "-c",
                "sandbox_mode=\"read-only\"",
                "--last",
                "--",
                "Retry",
            ]
        );

        let bypass_unsandboxed = workflow_spec::AiAgentConfig {
            permission_mode: PERMISSION_MODE_BYPASS.to_string(),
            sandbox: false,
            effort: None,
            ..plan_cfg.clone()
        };
        assert_eq!(
            build_codex_turn_args(&bypass_unsandboxed, "Run", None, false),
            vec![
                "exec",
                "--json",
                "--skip-git-repo-check",
                "--dangerously-bypass-approvals-and-sandbox",
                "--",
                "Run",
            ]
        );

        let bypass_sandboxed = workflow_spec::AiAgentConfig {
            permission_mode: PERMISSION_MODE_SKIP_PERMISSIONS_CLI.to_string(),
            sandbox: true,
            effort: None,
            ..plan_cfg
        };
        assert_eq!(
            build_codex_turn_args(&bypass_sandboxed, "Run", None, false),
            vec![
                "exec",
                "--json",
                "--skip-git-repo-check",
                "-s",
                "workspace-write",
                "-c",
                "approval_policy=\"never\"",
                "--",
                "Run",
            ]
        );
    }

    #[test]
    fn build_codex_args_interactive_passes_model_effort_permissions_and_omits_defaults() {
        let minimal = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_CODEX.to_string(),
            model: None,
            effort: Some("   ".to_string()),
            permission_mode: PERMISSION_MODE_DEFAULT.to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Review PR".to_string(),
        };
        assert_eq!(build_codex_args(&minimal, false), vec!["--", "Review PR"]);

        let full = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_CODEX.to_string(),
            model: Some("gpt-5-codex".to_string()),
            effort: Some("ultra".to_string()),
            permission_mode: PERMISSION_MODE_ACCEPT_EDITS_CLI.to_string(),
            sandbox: true,
            interactive: true,
            prompt: "Build feature".to_string(),
        };
        assert_eq!(
            build_codex_args(&full, false),
            vec![
                "--model",
                "gpt-5-codex",
                "-c",
                "model_reasoning_effort=\"ultra\"",
                "-s",
                "workspace-write",
                "--",
                "Build feature",
            ]
        );

        let blank_prompt_plan = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_CODEX.to_string(),
            model: None,
            effort: Some("max".to_string()),
            permission_mode: PERMISSION_MODE_PLAN.to_string(),
            sandbox: false,
            interactive: true,
            prompt: "   ".to_string(),
        };
        assert_eq!(
            build_codex_args(&blank_prompt_plan, false),
            vec!["-c", "model_reasoning_effort=\"max\"", "-s", "read-only"]
        );
    }

    #[test]
    fn build_codex_oneshot_args_enforces_read_only_and_parses_jsonl_output() {
        assert_eq!(
            build_codex_oneshot_args("Summarize diff", Some("gpt-5-codex"), Some("high")),
            vec![
                "exec",
                "--json",
                "--skip-git-repo-check",
                "-s",
                "read-only",
                "--model",
                "gpt-5-codex",
                "-c",
                "model_reasoning_effort=\"high\"",
                "--",
                "Summarize diff",
            ]
        );

        let ok_stdout = r#"{"type":"thread.started","thread_id":"thr-oneshot-1"}
{"type":"item.completed","item":{"id":"i1","type":"agent_message","text":"draft"}}
{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"feat: add codex"}}
{"type":"turn.completed"}"#;
        let parsed = parse_codex_oneshot_output(ok_stdout).unwrap();
        assert_eq!(parsed.text, "feat: add codex");
        assert_eq!(parsed.session_id.as_deref(), Some("thr-oneshot-1"));

        let failed_stdout = r#"{"type":"thread.started","thread_id":"thr-err"}
{"type":"turn.failed","error":{"message":"rate limit exceeded"}}"#;
        assert_eq!(
            parse_codex_oneshot_output(failed_stdout).unwrap_err(),
            "Codex CLI returned an error: rate limit exceeded"
        );

        assert_eq!(
            parse_codex_oneshot_output(r#"{"type":"turn.completed"}"#).unwrap_err(),
            "Codex CLI returned an empty response"
        );
    }

    #[cfg(unix)]
    fn write_stub_codex(dir: &std::path::Path, name: &str, body: &str) -> std::path::PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let path = dir.join(name);
        std::fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
        let mut perms = std::fs::metadata(&path).unwrap().permissions();
        perms.set_mode(0o755);
        std::fs::set_permissions(&path, perms).unwrap();
        path
    }

    #[cfg(unix)]
    #[test]
    fn headless_codex_step_captures_session_retries_exit_envelope_and_records_telemetry() {
        let dir = crate::test_support::tempdir().unwrap();
        let args_log = dir.path().join("codex-args.log");
        let count_file = dir.path().join("turn-count.txt");
        let stub = write_stub_codex(
            dir.path(),
            "codex",
            &format!(
                r#"
printf '%s\n' "---TURN---" >> "{args_log}"
printf '%s\n' "$@" >> "{args_log}"
count=0
if [ -f "{count_file}" ]; then
  count=$(cat "{count_file}")
fi
count=$((count + 1))
printf '%s' "$count" > "{count_file}"
if [ "$count" -eq 1 ]; then
  printf '%s\n' '{{"type":"thread.started","thread_id":"thr-session-99"}}'
  printf '%s\n' '{{"type":"item.started","item":{{"id":"i1","type":"command_execution","command":"cargo test"}}}}'
  printf '%s\n' '{{"type":"item.completed","item":{{"id":"i2","type":"agent_message","text":"Implemented changes without envelope"}}}}'
  printf '%s\n' '{{"type":"turn.completed"}}'
  exit 0
fi
printf '%s\n' '{{"type":"thread.started","thread_id":"thr-session-99"}}'
printf '%s\n' '{{"type":"item.completed","item":{{"id":"i3","type":"agent_message","text":"<EXIT_ENVELOPE>{{\"requires_approval\":\"no\",\"approval_request\":\"\",\"summary\":\"Done\",\"code_was_modified\":\"yes\"}}</EXIT_ENVELOPE>"}}}}'
printf '%s\n' '{{"type":"turn.completed"}}'
"#,
                args_log = args_log.display(),
                count_file = count_file.display()
            ),
        );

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
                Some("Codex"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_CODEX.to_string(),
            model: Some("gpt-5-codex".to_string()),
            effort: Some("high".to_string()),
            permission_mode: PERMISSION_MODE_ACCEPT_EDITS.to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Build feature".to_string(),
        };
        let step = make_codex_step(cfg.clone());

        let ok = run_codex_step_with_binary(
            &h.runner,
            task_id,
            &step,
            dir.path().to_str().unwrap(),
            &cfg,
            &stub,
        );
        assert!(ok);

        let logged_args = std::fs::read_to_string(&args_log).unwrap();
        let turns: Vec<&str> = logged_args.split("---TURN---\n").skip(1).collect();
        assert_eq!(turns.len(), 2);
        let turn1: Vec<&str> = turns[0].lines().collect();
        assert_eq!(
            turn1[0..5],
            [
                "exec",
                "--json",
                "--skip-git-repo-check",
                "-s",
                "workspace-write"
            ]
        );
        assert!(turn1.contains(&"--model"));
        assert!(turn1.contains(&"gpt-5-codex"));
        assert!(turn1.contains(&"model_reasoning_effort=\"high\""));

        let turn2: Vec<&str> = turns[1].lines().collect();
        assert_eq!(
            turn2[0..4],
            ["exec", "resume", "--json", "--skip-git-repo-check"]
        );
        assert!(!turn2.contains(&"-s"));
        assert!(turn2.contains(&"thr-session-99"));
        assert!(turn2.contains(&EXIT_ENVELOPE_RETRY_PROMPT.lines().next().unwrap()));

        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, "completed");
        assert!(persisted.logs.contains("[Tool: shell (cargo test)]"));
        assert!(
            persisted
                .logs
                .contains("Requesting exit envelope in the same session")
        );
        let tel = telemetry::get_step_telemetry(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(tel.claude_session_id.as_deref(), Some("thr-session-99"));
    }

    #[cfg(unix)]
    #[test]
    fn headless_codex_step_fails_on_turn_failed_or_nonzero_exit() {
        let dir = crate::test_support::tempdir().unwrap();
        let fail_stub = write_stub_codex(
            dir.path(),
            "codex-fail",
            r#"
printf '%s\n' '{"type":"thread.started","thread_id":"thr-err"}'
printf '%s\n' '{"type":"turn.failed","error":{"message":"model overloaded"}}'
exit 1
"#,
        );
        let crash_stub = write_stub_codex(
            dir.path(),
            "codex-crash",
            r#"
printf '%s\n' 'fatal stderr message' >&2
exit 2
"#,
        );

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
                Some("Codex"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_CODEX.to_string(),
            model: None,
            effort: Some("medium".to_string()),
            permission_mode: PERMISSION_MODE_DEFAULT.to_string(),
            sandbox: false,
            interactive: false,
            prompt: "Fix".to_string(),
        };
        let step = make_codex_step(cfg.clone());

        let ok = run_codex_step_with_binary(
            &h.runner,
            task_id,
            &step,
            dir.path().to_str().unwrap(),
            &cfg,
            &fail_stub,
        );
        assert!(!ok);

        {
            let conn = h.conn.lock().unwrap();
            let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
                .unwrap()
                .unwrap();
            assert_eq!(persisted.status, "failed");
            assert!(
                persisted
                    .logs
                    .contains("Codex CLI returned an error: model overloaded")
            );
        }

        let crash_ok = run_codex_step_with_binary(
            &h.runner,
            task_id,
            &step,
            dir.path().to_str().unwrap(),
            &cfg,
            &crash_stub,
        );
        assert!(!crash_ok);

        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, "failed");
        assert!(persisted.logs.contains("Codex failed with exit code 2."));
    }

    #[test]
    fn interactive_codex_step_spawns_pty_with_model_and_effort_and_completes() {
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
                Some("Codex"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let cfg = workflow_spec::AiAgentConfig {
            agent: AGENT_ID_CODEX.to_string(),
            model: Some("gpt-5-codex".to_string()),
            effort: Some("xhigh".to_string()),
            permission_mode: PERMISSION_MODE_DEFAULT.to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Build feature".to_string(),
        };
        let step = make_codex_step(cfg.clone());

        let ok = run_codex_step_with_binary(
            &h.runner,
            task_id,
            &step,
            "/tmp/wt",
            &cfg,
            std::path::Path::new("/opt/homebrew/bin/codex"),
        );
        assert!(ok);

        let pty_calls = h.terminal.calls.lock().unwrap();
        assert_eq!(pty_calls.len(), 1);
        assert_eq!(pty_calls[0].program, "/opt/homebrew/bin/codex");
        assert_eq!(pty_calls[0].cwd.as_deref(), Some("/tmp/wt"));
        assert_eq!(
            pty_calls[0].args,
            vec![
                "--model",
                "gpt-5-codex",
                "-c",
                "model_reasoning_effort=\"xhigh\"",
                "--",
                "Build feature",
            ]
        );

        let term_events = h.events.agent_terminals.lock().unwrap();
        assert_eq!(term_events.len(), 1);
        assert_eq!(term_events[0].terminal_id, pty_calls[0].id);

        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, "completed");
        assert!(
            persisted
                .logs
                .contains("Interactive Codex session completed")
        );
    }

    #[cfg(unix)]
    #[test]
    fn run_codex_oneshot_prompt_records_telemetry_and_returns_last_message() {
        let dir = crate::test_support::tempdir().unwrap();
        let args_log = dir.path().join("oneshot-args.log");
        let stub = write_stub_codex(
            dir.path(),
            "codex",
            &format!(
                r#"
printf '%s\n' "$@" > "{args_log}"
printf '%s\n' '{{"type":"thread.started","thread_id":"thr-oneshot-9"}}'
printf '%s\n' '{{"type":"item.completed","item":{{"id":"i1","type":"agent_message","text":"feat: oneshot codex"}}}}'
printf '%s\n' '{{"type":"turn.completed"}}'
"#,
                args_log = args_log.display()
            ),
        );

        let h = build_test_runner_harness();
        let task_id = {
            let conn = h.conn.lock().unwrap();
            let task = seed_setup_test_task(&conn);
            db::upsert_task_step(
                &conn,
                task.id,
                "workflow_step_1",
                "Commit",
                "in_progress",
                Some("commit_push"),
                "",
                true,
                false,
            )
            .unwrap();
            task.id
        };

        let result = run_codex_oneshot_prompt_with_binary(
            &h.runner,
            task_id,
            "workflow_step_1",
            dir.path().to_str().unwrap(),
            Some("gpt-5-codex"),
            Some("ultra"),
            "Summarize diff",
            &stub,
        )
        .unwrap();
        assert_eq!(result, "feat: oneshot codex");

        let recorded_args: Vec<String> = std::fs::read_to_string(&args_log)
            .unwrap()
            .lines()
            .map(ToString::to_string)
            .collect();
        assert_eq!(
            recorded_args,
            vec![
                "exec",
                "--json",
                "--skip-git-repo-check",
                "-s",
                "read-only",
                "--model",
                "gpt-5-codex",
                "-c",
                "model_reasoning_effort=\"ultra\"",
                "--",
                "Summarize diff",
            ]
        );

        let conn = h.conn.lock().unwrap();
        let tel = telemetry::get_step_telemetry(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(tel.claude_session_id.as_deref(), Some("thr-oneshot-9"));
    }
}
