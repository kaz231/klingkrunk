use super::claude::{STEP_STATUS_COMPLETED, STEP_STATUS_FAILED};
use super::engine::{WorkflowExecutionStep, WorkflowRunner};
use super::shell::spawn_stream_reader;
use crate::domains::agents::{
    ApprovalDecision, ApprovalRequest, format_run_id, generate_request_id,
};
use crate::exit_envelope::parse_exit_envelope;
use std::io::{BufRead, BufReader};
use std::process::Command;
use std::sync::mpsc;

pub(crate) const APPROVAL_CONTINUE_PROMPT: &str = "approval";
pub(crate) const APPROVAL_TOOL_EXIT_ENVELOPE: &str = "Agent Approval";
pub(crate) const EXIT_ENVELOPE_MARKER: &str = "MANDATORY EXIT ENVELOPE:";

pub(crate) const EXIT_ENVELOPE_INSTRUCTION: &str = r#"

---
MANDATORY EXIT ENVELOPE:
You MUST end your final response with an <EXIT_ENVELOPE> block containing a valid JSON object with exactly these keys:
<EXIT_ENVELOPE>
{
  "requires_approval": "yes" or "no",
  "approval_request": "Clear explanation of what needs user approval, or empty string if requires_approval is \"no\"",
  "summary": "Concise summary of what was done or why approval is needed",
  "code_was_modified": "yes" or "no"
}
</EXIT_ENVELOPE>
The values for "requires_approval" and "code_was_modified" MUST be the lowercase string "yes" or "no"."#;

pub(crate) const EXIT_ENVELOPE_RETRY_PROMPT: &str = r#"Your previous response did not end with a valid <EXIT_ENVELOPE> JSON exit envelope.
Reply now with ONLY a single <EXIT_ENVELOPE> block (no surrounding commentary) containing a valid JSON object with these required fields:
<EXIT_ENVELOPE>
{
  "requires_approval": "yes" or "no",
  "approval_request": "Clear explanation of what needs user approval, or empty string if requires_approval is \"no\"",
  "summary": "Concise summary of what was done or why approval is needed",
  "code_was_modified": "yes" or "no"
}
</EXIT_ENVELOPE>
Use lowercase "yes" or "no" for "requires_approval" and "code_was_modified"."#;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AgentTurnOutput {
    pub(crate) response_text: String,
    pub(crate) raw_output: String,
    pub(crate) session_id: Option<String>,
}

/// Appends the mandatory JSON exit envelope instruction to an agent prompt.
/// Idempotent if the instruction marker is already present.
pub fn append_exit_envelope_instruction(prompt: &str) -> String {
    if prompt.contains(EXIT_ENVELOPE_MARKER) {
        return prompt.to_string();
    }
    let trimmed = prompt.trim_end();
    if trimmed.is_empty() {
        EXIT_ENVELOPE_INSTRUCTION.trim_start().to_string()
    } else {
        format!("{trimmed}{EXIT_ENVELOPE_INSTRUCTION}")
    }
}

enum StreamChunk {
    StdoutLine(String),
    Stderr(String),
}

/// Spawns a coding agent CLI command, streams stdout line-by-line to `on_stdout_line` and stderr
/// chunks directly to the step log, and waits for process completion.
pub(crate) fn stream_agent_command<F>(
    runner: &WorkflowRunner,
    task_id: i64,
    step_key: &str,
    cmd_label: &str,
    mut command: Command,
    mut on_stdout_line: F,
) -> Result<String, String>
where
    F: FnMut(&str),
{
    crate::process_registry::configure_process_group(&mut command);
    let mut child = command
        .spawn()
        .map_err(|err| format!("Failed to start {cmd_label}: {err}"))?;
    let _process_guard = runner.process_registry.register(child.id());

    let (tx, rx) = mpsc::channel::<StreamChunk>();

    if let Some(stdout) = child.stdout.take() {
        let tx_out = tx.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut line = String::new();
            loop {
                line.clear();
                match reader.read_line(&mut line) {
                    Ok(0) => break,
                    Ok(_) => {
                        let clean = line.trim_end_matches(['\r', '\n']).to_string();
                        if tx_out.send(StreamChunk::StdoutLine(clean)).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });
    }

    if let Some(stderr) = child.stderr.take() {
        let (err_tx, err_rx) = mpsc::channel::<String>();
        spawn_stream_reader(stderr, err_tx);
        let tx_err = tx.clone();
        std::thread::spawn(move || {
            while let Ok(chunk) = err_rx.recv() {
                if tx_err.send(StreamChunk::Stderr(chunk)).is_err() {
                    break;
                }
            }
        });
    }
    drop(tx);

    let mut raw_output = String::new();
    while let Ok(chunk) = rx.recv() {
        match chunk {
            StreamChunk::StdoutLine(line) => {
                if !raw_output.is_empty() {
                    raw_output.push('\n');
                }
                raw_output.push_str(&line);
                on_stdout_line(&line);
            }
            StreamChunk::Stderr(text) => {
                if !raw_output.is_empty() && !raw_output.ends_with('\n') {
                    raw_output.push('\n');
                }
                raw_output.push_str(&text);
                runner.emit_and_append_log(task_id, step_key, &text);
            }
        }
    }

    match child.wait() {
        Ok(status) if status.success() => Ok(raw_output),
        Ok(status) => {
            let code = status
                .code()
                .map(|c| c.to_string())
                .unwrap_or_else(|| "signal".to_string());
            Err(format!("{cmd_label} failed with exit code {code}."))
        }
        Err(err) => Err(format!("Failed waiting for {cmd_label}: {err}")),
    }
}

/// Runs a headless coding agent step with mandatory JSON exit envelope enforcement, single-retry
/// fallback in the same session, and approval / custom-prompt continuation.
pub(crate) fn run_agent_session_loop<F>(
    runner: &WorkflowRunner,
    task_id: i64,
    item: &WorkflowExecutionStep,
    approval_agent_id: &str,
    initial_prompt: &str,
    mut run_turn: F,
) -> bool
where
    F: FnMut(&str, Option<&str>, bool) -> Result<AgentTurnOutput, String>,
{
    let mut session_id: Option<String> = None;
    let mut prompt = append_exit_envelope_instruction(initial_prompt);
    let mut is_followup = false;

    loop {
        let turn = match run_turn(&prompt, session_id.as_deref(), is_followup) {
            Ok(t) => t,
            Err(err) => {
                runner.emit_and_append_log(task_id, &item.step_key, &format!("\n{err}\n"));
                runner.finish_step(
                    task_id,
                    &item.step_key,
                    STEP_STATUS_FAILED,
                    Some(&item.command),
                );
                return false;
            }
        };

        if turn.session_id.is_some() {
            session_id = turn.session_id;
        }

        let envelope = match parse_exit_envelope(&turn.response_text) {
            Ok(env) => env,
            Err(first_err) => {
                runner.emit_and_append_log(
                    task_id,
                    &item.step_key,
                    &format!(
                        "\n[Exit envelope missing or invalid ({first_err}). Requesting exit envelope in the same session...]\n"
                    ),
                );
                let retry_turn =
                    match run_turn(EXIT_ENVELOPE_RETRY_PROMPT, session_id.as_deref(), true) {
                        Ok(t) => t,
                        Err(err) => {
                            runner.emit_and_append_log(
                                task_id,
                                &item.step_key,
                                &format!("\nExit envelope retry failed: {err}\n"),
                            );
                            runner.finish_step(
                                task_id,
                                &item.step_key,
                                STEP_STATUS_FAILED,
                                Some(&item.command),
                            );
                            return false;
                        }
                    };
                if retry_turn.session_id.is_some() {
                    session_id = retry_turn.session_id;
                }
                match parse_exit_envelope(&retry_turn.response_text) {
                    Ok(env) => env,
                    Err(retry_err) => {
                        runner.emit_and_append_log(
                            task_id,
                            &item.step_key,
                            &format!(
                                "\nExit envelope retry still invalid ({retry_err}).\nRaw output:\n{}\n",
                                retry_turn.raw_output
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
                }
            }
        };

        if !envelope.requires_approval.is_yes() {
            runner.emit_and_append_log(
                task_id,
                &item.step_key,
                &format!("\nCompleted {} (exit 0).\n", item.command),
            );
            runner.finish_step(
                task_id,
                &item.step_key,
                STEP_STATUS_COMPLETED,
                Some(&item.command),
            );
            return true;
        }

        runner.emit_and_append_log(
            task_id,
            &item.step_key,
            &format!(
                "\n[Approval requested]: {}\nWaiting for user decision...\n",
                envelope.approval_request.trim()
            ),
        );
        if let Some(ref flusher) = runner.log_flusher {
            let _ = flusher.flush_step(task_id, &item.step_key);
        }
        if let Ok(steps) = runner.repo.list_task_steps(task_id)
            && let Some(step) = steps.into_iter().find(|s| s.step_key == item.step_key)
        {
            runner.emit_step_updated(task_id, step);
        }

        let request = ApprovalRequest {
            request_id: generate_request_id(),
            run_id: format_run_id(task_id, &item.step_key),
            agent: approval_agent_id.to_string(),
            tool_name: APPROVAL_TOOL_EXIT_ENVELOPE.to_string(),
            target: item.title.clone(),
            preview: envelope.approval_request.clone(),
            reason: if envelope.summary.trim().is_empty() {
                "Agent requested approval before continuing.".to_string()
            } else {
                envelope.summary
            },
        };

        match runner.hooks.request_approval(request) {
            Ok(verdict) => match verdict.decision {
                ApprovalDecision::Allow => {
                    runner.emit_and_append_log(
                        task_id,
                        &item.step_key,
                        "\n[User approved request. Continuing session...]\n",
                    );
                    prompt = APPROVAL_CONTINUE_PROMPT.to_string();
                    is_followup = true;
                }
                ApprovalDecision::Deny => {
                    if let Some(custom_prompt) = verdict.feedback.filter(|s| !s.trim().is_empty()) {
                        runner.emit_and_append_log(
                            task_id,
                            &item.step_key,
                            &format!(
                                "\n[User sent custom prompt. Continuing session...]\n> {custom_prompt}\n"
                            ),
                        );
                        prompt = custom_prompt;
                        is_followup = true;
                    } else {
                        runner.emit_and_append_log(
                            task_id,
                            &item.step_key,
                            "\n[User rejected approval request. Failing step.]\n",
                        );
                        runner.finish_step(
                            task_id,
                            &item.step_key,
                            STEP_STATUS_FAILED,
                            Some(&item.command),
                        );
                        return false;
                    }
                }
            },
            Err(err) => {
                runner.emit_and_append_log(
                    task_id,
                    &item.step_key,
                    &format!("\nFailed to obtain user approval: {err}\n"),
                );
                runner.finish_step(
                    task_id,
                    &item.step_key,
                    STEP_STATUS_FAILED,
                    Some(&item.command),
                );
                return false;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::super::engine::WorkflowExecutionStep;
    use super::super::test_fixtures::{build_test_runner_harness, seed_setup_test_task};
    use super::{
        APPROVAL_CONTINUE_PROMPT, AgentTurnOutput, EXIT_ENVELOPE_RETRY_PROMPT,
        append_exit_envelope_instruction, run_agent_session_loop,
    };
    use crate::domains::agents::APPROVAL_AGENT_CLAUDE;
    use crate::domains::tasks as db;
    use crate::exit_envelope::{EXIT_ENVELOPE_CLOSE_TAG, EXIT_ENVELOPE_OPEN_TAG};

    fn seed_step(
        h: &super::super::test_fixtures::TestRunnerHarness,
    ) -> (i64, WorkflowExecutionStep) {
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
        let step = WorkflowExecutionStep {
            step_key: "workflow_step_1".to_string(),
            step_type: "ai_agent".to_string(),
            title: "Implement".to_string(),
            command: "Claude Code".to_string(),
            agent_config: None,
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
            retry_limit: crate::domains::workflows::DEFAULT_SCRIPT_RETRY_LIMIT,
            failure_sub_workflow: Vec::new(),
        };
        (task_id, step)
    }

    #[test]
    fn append_exit_envelope_instruction_appends_once_and_mentions_all_fields() {
        let augmented = append_exit_envelope_instruction("Implement feature X");
        assert!(augmented.starts_with("Implement feature X"));
        assert!(augmented.contains(EXIT_ENVELOPE_OPEN_TAG));
        assert!(augmented.contains(EXIT_ENVELOPE_CLOSE_TAG));
        assert!(augmented.contains("requires_approval"));
        assert!(augmented.contains("approval_request"));
        assert!(augmented.contains("summary"));
        assert!(augmented.contains("code_was_modified"));
        assert!(!augmented.contains("AGENTS.md"));

        assert_eq!(append_exit_envelope_instruction(&augmented), augmented);
    }

    #[test]
    fn run_agent_session_loop_retries_in_same_session_when_envelope_missing() {
        let h = build_test_runner_harness();
        let (task_id, step) = seed_step(&h);
        let mut calls: Vec<(String, Option<String>, bool)> = Vec::new();

        let ok = run_agent_session_loop(
            &h.runner,
            task_id,
            &step,
            APPROVAL_AGENT_CLAUDE,
            "Build feature",
            |prompt, session_id, is_followup| {
                calls.push((
                    prompt.to_string(),
                    session_id.map(ToString::to_string),
                    is_followup,
                ));
                if calls.len() == 1 {
                    Ok(AgentTurnOutput {
                        response_text: "Finished without envelope".to_string(),
                        raw_output: "Finished without envelope".to_string(),
                        session_id: Some("sess-42".to_string()),
                    })
                } else {
                    let payload = "<EXIT_ENVELOPE>\n{\"requires_approval\":\"no\",\"approval_request\":\"\",\"summary\":\"Recovered\",\"code_was_modified\":\"yes\"}\n</EXIT_ENVELOPE>";
                    Ok(AgentTurnOutput {
                        response_text: payload.to_string(),
                        raw_output: payload.to_string(),
                        session_id: Some("sess-42".to_string()),
                    })
                }
            },
        );

        assert!(ok);
        assert_eq!(calls.len(), 2);
        assert!(calls[0].0.contains("Build feature"));
        assert!(calls[0].0.contains("MANDATORY EXIT ENVELOPE:"));
        assert_eq!(calls[0].1, None);
        assert!(!calls[0].2);
        assert_eq!(calls[1].0, EXIT_ENVELOPE_RETRY_PROMPT);
        assert_eq!(calls[1].1.as_deref(), Some("sess-42"));
        assert!(calls[1].2);

        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, "completed");
        assert!(
            persisted
                .logs
                .contains("Requesting exit envelope in the same session")
        );
    }

    #[test]
    fn run_agent_session_loop_logs_raw_output_and_fails_when_retry_still_invalid() {
        let h = build_test_runner_harness();
        let (task_id, step) = seed_step(&h);
        let mut turn_num = 0usize;

        let ok = run_agent_session_loop(
            &h.runner,
            task_id,
            &step,
            APPROVAL_AGENT_CLAUDE,
            "Build feature",
            |_prompt, _session_id, _is_followup| {
                turn_num += 1;
                if turn_num == 1 {
                    Ok(AgentTurnOutput {
                        response_text: "No JSON here".to_string(),
                        raw_output: "No JSON here".to_string(),
                        session_id: Some("sess-99".to_string()),
                    })
                } else {
                    Ok(AgentTurnOutput {
                        response_text: "Still malformed output!".to_string(),
                        raw_output: "RAW_RETRY_PAYLOAD_12345".to_string(),
                        session_id: Some("sess-99".to_string()),
                    })
                }
            },
        );

        assert!(!ok);
        assert_eq!(turn_num, 2);

        let conn = h.conn.lock().unwrap();
        let persisted = db::get_task_step(&conn, task_id, "workflow_step_1")
            .unwrap()
            .unwrap();
        assert_eq!(persisted.status, "failed");
        assert!(persisted.logs.contains("RAW_RETRY_PAYLOAD_12345"));
        assert!(persisted.logs.contains("Exit envelope retry still invalid"));
    }

    #[test]
    fn approval_continue_prompt_is_literal_approval() {
        assert_eq!(APPROVAL_CONTINUE_PROMPT, "approval");
    }
}
