use super::TaskAgentTerminalEvent;
use super::claude::{augmented_path_env, is_executable_file};
use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use super::shell::stream_command_for_step;
use crate::workflow_spec;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Mutex, OnceLock, mpsc};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CodingAgentModel {
    pub id: String,
    pub label: String,
}

static ANTIGRAVITY_MODELS_CACHE: OnceLock<Mutex<Option<Vec<CodingAgentModel>>>> = OnceLock::new();

fn models_cache() -> &'static Mutex<Option<Vec<CodingAgentModel>>> {
    ANTIGRAVITY_MODELS_CACHE.get_or_init(|| Mutex::new(None))
}

/// Resolves the `agy` CLI binary from PATH or common macOS install directories.
pub fn resolve_antigravity_binary() -> Option<PathBuf> {
    if let Ok(path_var) = std::env::var("PATH") {
        for dir in std::env::split_paths(&path_var) {
            let candidate = dir.join("agy");
            if is_executable_file(&candidate) {
                return Some(candidate);
            }
        }
    }

    let mut fallback_candidates = Vec::new();
    if let Ok(home) = std::env::var("HOME") {
        fallback_candidates.push(PathBuf::from(home).join(".local/bin/agy"));
    }
    fallback_candidates.push(PathBuf::from("/opt/homebrew/bin/agy"));
    fallback_candidates.push(PathBuf::from("/usr/local/bin/agy"));

    fallback_candidates
        .into_iter()
        .find(|p| is_executable_file(p))
}

/// Parses `agy models` stdout lines (`<id>   <Display Label>`), stripping any `\r` spinner prefixes.
pub fn parse_antigravity_models_output(raw: &str) -> Vec<CodingAgentModel> {
    let mut models = Vec::new();
    for line in raw.lines() {
        let cleaned = line.rsplit('\r').next().unwrap_or(line).trim();
        if cleaned.is_empty()
            || cleaned.starts_with("warning:")
            || cleaned.starts_with("Fetching ")
            || cleaned.contains("Fetching available models")
        {
            continue;
        }
        let mut parts = cleaned.splitn(2, char::is_whitespace);
        let Some(id) = parts.next().map(str::trim).filter(|s| !s.is_empty()) else {
            continue;
        };
        if !id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '/' | ':'))
        {
            continue;
        }
        let label = parts
            .next()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(id);
        if !models.iter().any(|m: &CodingAgentModel| m.id == id) {
            models.push(CodingAgentModel {
                id: id.to_string(),
                label: label.to_string(),
            });
        }
    }
    models
}

/// Queries available models from `agy models`, caching non-empty results in memory.
pub fn list_antigravity_models() -> Result<Vec<CodingAgentModel>, String> {
    if let Ok(guard) = models_cache().lock()
        && let Some(cached) = guard.as_ref()
    {
        return Ok(cached.clone());
    }

    let binary = resolve_antigravity_binary().ok_or_else(|| {
        "Antigravity CLI (`agy`) was not found in PATH or standard install directories.".to_string()
    })?;
    let path_env = augmented_path_env(&binary);

    let output = Command::new(&binary)
        .arg("models")
        .env("PATH", path_env)
        .stdin(Stdio::null())
        .output()
        .map_err(|e| format!("Failed to execute `agy models`: {e}"))?;

    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if !output.status.success() {
        let detail = if !stderr.is_empty() {
            stderr
        } else {
            format!("exit code {:?}", output.status.code())
        };
        return Err(format!("`agy models` failed: {detail}"));
    }

    let parsed = parse_antigravity_models_output(&stdout);
    if !parsed.is_empty()
        && let Ok(mut guard) = models_cache().lock()
    {
        *guard = Some(parsed.clone());
    }
    Ok(parsed)
}

pub(crate) fn build_antigravity_args(
    config: &workflow_spec::AiAgentConfig,
    headless: bool,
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
        "accept-edits" | "acceptEdits" => {
            args.push("--mode".to_string());
            args.push("accept-edits".to_string());
        }
        "plan" => {
            args.push("--mode".to_string());
            args.push("plan".to_string());
        }
        "bypassPermissions" | "dangerously-skip-permissions" => {
            args.push("--dangerously-skip-permissions".to_string());
        }
        _ => {}
    }
    if config.sandbox {
        args.push("--sandbox".to_string());
    }
    if headless {
        args.push("-p".to_string());
        args.push(config.prompt.clone());
    } else if !config.prompt.trim().is_empty() {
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
        eprintln!("[antigravity] Unexpected JSON output: {trimmed}");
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

pub(crate) fn run_antigravity_oneshot_prompt(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    worktree_path: &str,
    model: Option<&str>,
    prompt: &str,
) -> Result<String, String> {
    let binary = resolve_antigravity_binary().ok_or_else(|| {
        "Antigravity CLI (`agy`) was not found in PATH or standard install directories.".to_string()
    })?;
    let path_env = augmented_path_env(&binary);

    let mut cmd = Command::new(&binary);
    cmd.current_dir(worktree_path)
        .env("PATH", path_env)
        .arg("-p")
        .arg(prompt)
        .arg("--output-format")
        .arg("json")
        .arg("--mode")
        .arg("plan")
        .stdin(Stdio::null());

    if let Some(model) = model {
        let trimmed = model.trim();
        if !trimmed.is_empty() {
            cmd.arg("--model").arg(trimmed);
        }
    }

    let output = cmd
        .output()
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

pub(crate) fn run_antigravity_step_with_binary(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    worktree_path: &str,
    config: &workflow_spec::AiAgentConfig,
    binary: &Path,
) -> bool {
    let path_env = augmented_path_env(binary);

    if config.interactive {
        let args = build_antigravity_args(config, false);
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
            &args,
            &[("PATH", path_env)],
            120,
            32,
            Some(tx),
        ) {
            runner.emit_and_append_log(
                task_id,
                &item.step_key,
                &format!("Failed to start interactive Antigravity session: {err}\n"),
            );
            runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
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
                "Started interactive Antigravity session ({terminal_id}). Waiting for session to exit...\n"
            ),
        );

        let succeeded = rx.recv().unwrap_or(false);
        if succeeded {
            runner.emit_and_append_log(
                task_id,
                &item.step_key,
                "\nInteractive Antigravity session completed (exit 0).\n",
            );
            runner.finish_step(task_id, &item.step_key, "completed", Some(&item.command));
        } else {
            runner.emit_and_append_log(
                task_id,
                &item.step_key,
                "\nInteractive Antigravity session exited with non-zero status.\n",
            );
            runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
        }
        return succeeded;
    }

    let args = build_antigravity_args(config, true);
    let mut command = Command::new(binary);
    command
        .args(&args)
        .current_dir(worktree_path)
        .env("PATH", path_env)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

    stream_command_for_step(runner, task_id, &item.step_key, &item.command, command)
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
        runner.finish_step(task_id, &item.step_key, "failed", Some(&item.command));
        return false;
    };

    run_antigravity_step_with_binary(runner, task_id, item, worktree_path, config, &binary)
}

#[cfg(test)]
mod tests {
    use super::super::engine::WorkflowExecutionStep;
    use super::super::test_fixtures::{build_test_runner_harness, seed_setup_test_task};
    use super::{
        CodingAgentModel, build_antigravity_args, parse_antigravity_models_output,
        parse_antigravity_oneshot_output, run_antigravity_step_with_binary,
    };
    use crate::{db, workflow_spec};
    use std::path::Path;

    #[test]
    fn parse_antigravity_models_output_strips_spinner_and_parses_pairs() {
        let raw = "\r⠋ Fetching available models...\r⠙ Fetching available models...\rgemini-4-neon-high        Gemini 4 Neon (High)\nclaude-sonnet-5-5-medium  Claude Sonnet 5.5 (Medium)\n\nwarning: ignored\ngemini-4-neon-high        Duplicate Ignored\n";
        let models = parse_antigravity_models_output(raw);
        assert_eq!(
            models,
            vec![
                CodingAgentModel {
                    id: "gemini-4-neon-high".to_string(),
                    label: "Gemini 4 Neon (High)".to_string(),
                },
                CodingAgentModel {
                    id: "claude-sonnet-5-5-medium".to_string(),
                    label: "Claude Sonnet 5.5 (Medium)".to_string(),
                },
            ]
        );
    }

    #[test]
    fn build_antigravity_args_headless_maps_mode_sandbox_and_model() {
        let cfg = workflow_spec::AiAgentConfig {
            agent: "antigravity".to_string(),
            model: Some("gemini-4-neon-high".to_string()),
            effort: None,
            permission_mode: "accept-edits".to_string(),
            sandbox: true,
            interactive: false,
            prompt: "Fix bug".to_string(),
        };
        assert_eq!(
            build_antigravity_args(&cfg, true),
            vec![
                "--model",
                "gemini-4-neon-high",
                "--mode",
                "accept-edits",
                "--sandbox",
                "-p",
                "Fix bug",
            ]
        );
    }

    #[test]
    fn build_antigravity_args_maps_bypass_and_plan_and_interactive() {
        let bypass_cfg = workflow_spec::AiAgentConfig {
            agent: "antigravity".to_string(),
            model: None,
            effort: None,
            permission_mode: "bypassPermissions".to_string(),
            sandbox: false,
            interactive: true,
            prompt: "Review PR".to_string(),
        };
        assert_eq!(
            build_antigravity_args(&bypass_cfg, false),
            vec!["--dangerously-skip-permissions", "-i", "Review PR"]
        );

        let plan_cfg = workflow_spec::AiAgentConfig {
            agent: "antigravity".to_string(),
            model: None,
            effort: None,
            permission_mode: "plan".to_string(),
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
            agent: "antigravity".to_string(),
            model: Some("gemini-4-neon-medium".to_string()),
            effort: None,
            permission_mode: "accept-edits".to_string(),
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
            js_script_config: None,
            js_install_config: None,
            slack_notification: None,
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
