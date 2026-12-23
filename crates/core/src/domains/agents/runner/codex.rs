use super::{
    AiAgentRunRequest, CliPromptRunner, FallbackTextUpdate, PROGRESS_FINISHED_RESPONSE,
    PROGRESS_GENERATING_RESPONSE, PROGRESS_KIND_STATUS, PROGRESS_KIND_TOOL, ParsedStreamLine,
};
use crate::domains::agents::coding_agents::{
    CodexJsonlEvent, CodexReasoningEffort, CodexSandboxMode, CodexStreamToolKind, CodingAgentId,
    parse_codex_jsonl_line, resolve_codex_binary,
};
use crate::text::{trim_non_empty, truncate_preview};
use std::path::PathBuf;

fn format_codex_tool_progress(tool: CodexStreamToolKind) -> (String, String) {
    let message = match tool {
        CodexStreamToolKind::Shell(cmd) => {
            let detail = cmd
                .map(|c| format!(" ({})", truncate_preview(&c, 80)))
                .unwrap_or_default();
            format!("Using shell{detail}")
        }
        CodexStreamToolKind::McpTool(label) => format!("Using {label}"),
        CodexStreamToolKind::FileChange => "Editing files".to_string(),
        CodexStreamToolKind::WebSearch(query) => {
            let detail = query
                .map(|q| format!(" ({})", truncate_preview(&q, 80)))
                .unwrap_or_default();
            format!("Searching web{detail}")
        }
    };
    (PROGRESS_KIND_TOOL.to_string(), message)
}

/// Parses one JSONL line of Codex CLI (`codex exec --json`) stdout.
fn parse_codex_stream_line(line: &str) -> ParsedStreamLine {
    match parse_codex_jsonl_line(line) {
        CodexJsonlEvent::NonJson | CodexJsonlEvent::Ignored => ParsedStreamLine::empty(),
        CodexJsonlEvent::ThreadStarted { .. } => ParsedStreamLine {
            progress: Some((
                PROGRESS_KIND_STATUS.to_string(),
                "Codex session started".to_string(),
            )),
            fallback_text: None,
            final_result: None,
        },
        CodexJsonlEvent::ItemStarted { tool } => ParsedStreamLine {
            progress: tool.map(format_codex_tool_progress),
            fallback_text: None,
            final_result: None,
        },
        CodexJsonlEvent::AgentMessage { text } => ParsedStreamLine {
            progress: Some((
                PROGRESS_KIND_STATUS.to_string(),
                PROGRESS_GENERATING_RESPONSE.to_string(),
            )),
            fallback_text: Some(FallbackTextUpdate::Replace(text)),
            final_result: None,
        },
        CodexJsonlEvent::ItemError { message } => ParsedStreamLine {
            progress: Some((PROGRESS_KIND_STATUS.to_string(), message)),
            fallback_text: None,
            final_result: None,
        },
        CodexJsonlEvent::TurnCompleted => ParsedStreamLine {
            progress: Some((
                PROGRESS_KIND_STATUS.to_string(),
                PROGRESS_FINISHED_RESPONSE.to_string(),
            )),
            fallback_text: None,
            final_result: None,
        },
        CodexJsonlEvent::Error {
            message,
            is_turn_failed,
        } => ParsedStreamLine {
            progress: is_turn_failed.then(|| {
                (
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_FINISHED_RESPONSE.to_string(),
                )
            }),
            fallback_text: None,
            final_result: Some(Err(format!("Codex returned an error: {message}"))),
        },
    }
}

fn build_codex_prompt_args(req: &AiAgentRunRequest) -> Vec<String> {
    let mut args = vec![
        "exec".to_string(),
        "--json".to_string(),
        "--skip-git-repo-check".to_string(),
    ];
    if req.read_only {
        args.push("-s".to_string());
        args.push(CodexSandboxMode::ReadOnly.as_str().to_string());
    }
    if let Some(model) = trim_non_empty(req.model.as_deref()) {
        args.push("--model".to_string());
        args.push(model);
    }
    if let Some(effort) = trim_non_empty(req.effort.as_deref()) {
        let config_arg = CodexReasoningEffort::parse(&effort)
            .map(CodexReasoningEffort::to_config_override)
            .unwrap_or_else(|| {
                let toml_value = serde_json::to_string(&effort).unwrap_or(effort);
                format!("model_reasoning_effort={toml_value}")
            });
        args.push("-c".to_string());
        args.push(config_arg);
    }
    args.push("--".to_string());
    args.push(req.prompt.clone());
    args
}

pub(crate) struct CodexRunner;

impl CliPromptRunner for CodexRunner {
    fn agent_id(&self) -> CodingAgentId {
        CodingAgentId::Codex
    }

    fn resolve_binary(&self) -> Option<PathBuf> {
        resolve_codex_binary()
    }

    fn build_prompt_args(&self, req: &AiAgentRunRequest) -> Vec<String> {
        build_codex_prompt_args(req)
    }

    fn parse_stream_line(&self, line: &str) -> ParsedStreamLine {
        parse_codex_stream_line(line)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::agents::runner::CANCELLED_ERROR;
    #[cfg(unix)]
    use crate::domains::agents::runner::tests::{sample_run_request, write_mock_cli_script};
    use crate::domains::agents::runner::{AiAgentJobRegistry, run_prompt_with_binary};
    #[cfg(unix)]
    use std::sync::{Arc, Mutex, atomic::AtomicBool};
    #[cfg(unix)]
    use std::thread;
    #[cfg(unix)]
    use std::time::Duration;

    #[test]
    fn build_codex_prompt_args_sets_exec_json_sandbox_model_and_effort() {
        let req = AiAgentRunRequest {
            request_id: "req-codex-1".to_string(),
            working_dir: "/tmp/repo".to_string(),
            working_label: "repo".to_string(),
            prompt: "- Draft an issue".to_string(),
            model: Some("gpt-5-codex".to_string()),
            effort: Some("high".to_string()),
            read_only: true,
        };
        assert_eq!(
            build_codex_prompt_args(&req),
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
                "- Draft an issue",
            ]
        );

        let rw_req = AiAgentRunRequest {
            read_only: false,
            model: Some("   ".to_string()),
            effort: None,
            ..req
        };
        assert_eq!(
            build_codex_prompt_args(&rw_req),
            vec![
                "exec",
                "--json",
                "--skip-git-repo-check",
                "--",
                "- Draft an issue",
            ]
        );
    }

    #[test]
    fn parse_codex_stream_line_extracts_session_tools_agent_message_and_completion() {
        let started =
            r#"{"type":"thread.started","thread_id":"0199a213-81c0-7800-8aa1-bbab2a035a53"}"#;
        assert_eq!(
            parse_codex_stream_line(started),
            ParsedStreamLine {
                progress: Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    "Codex session started".to_string(),
                )),
                fallback_text: None,
                final_result: None,
            }
        );

        let cmd = r#"{"type":"item.started","item":{"id":"i1","type":"command_execution","command":"git status","status":"in_progress"}}"#;
        assert_eq!(
            parse_codex_stream_line(cmd),
            ParsedStreamLine {
                progress: Some((
                    PROGRESS_KIND_TOOL.to_string(),
                    "Using shell (git status)".to_string(),
                )),
                fallback_text: None,
                final_result: None,
            }
        );

        let mcp = r#"{"type":"item.started","item":{"id":"i2","type":"mcp_tool_call","server":"github","tool":"get_issue"}}"#;
        assert_eq!(
            parse_codex_stream_line(mcp),
            ParsedStreamLine {
                progress: Some((
                    PROGRESS_KIND_TOOL.to_string(),
                    "Using github/get_issue".to_string(),
                )),
                fallback_text: None,
                final_result: None,
            }
        );

        let msg = r#"{"type":"item.completed","item":{"id":"i3","type":"agent_message","text":"{\"title\":\"Codex\",\"description\":\"Done\"}"}}"#;
        assert_eq!(
            parse_codex_stream_line(msg),
            ParsedStreamLine {
                progress: Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_GENERATING_RESPONSE.to_string(),
                )),
                fallback_text: Some(FallbackTextUpdate::Replace(
                    "{\"title\":\"Codex\",\"description\":\"Done\"}".to_string()
                )),
                final_result: None,
            }
        );

        let completed =
            r#"{"type":"turn.completed","usage":{"input_tokens":100,"output_tokens":20}}"#;
        assert_eq!(
            parse_codex_stream_line(completed),
            ParsedStreamLine {
                progress: Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_FINISHED_RESPONSE.to_string(),
                )),
                fallback_text: None,
                final_result: None,
            }
        );
    }

    #[test]
    fn parse_codex_stream_line_handles_errors_and_malformed_lines() {
        let turn_failed = r#"{"type":"turn.failed","error":{"message":"rate limit exceeded"}}"#;
        assert_eq!(
            parse_codex_stream_line(turn_failed),
            ParsedStreamLine {
                progress: Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_FINISHED_RESPONSE.to_string(),
                )),
                fallback_text: None,
                final_result: Some(Err(
                    "Codex returned an error: rate limit exceeded".to_string()
                )),
            }
        );

        let stream_error = r#"{"type":"error","message":"authentication failed"}"#;
        assert_eq!(
            parse_codex_stream_line(stream_error),
            ParsedStreamLine {
                progress: None,
                fallback_text: None,
                final_result: Some(Err(
                    "Codex returned an error: authentication failed".to_string()
                )),
            }
        );

        let malformed = r#"{"type":"item.completed", invalid json"#;
        assert_eq!(
            parse_codex_stream_line(malformed),
            ParsedStreamLine::empty()
        );

        assert_eq!(
            parse_codex_stream_line("not json at all"),
            ParsedStreamLine::empty()
        );
    }

    #[cfg(unix)]
    #[test]
    fn codex_streams_last_agent_message_handles_errors_and_cancels() {
        let dir = tempfile::tempdir().unwrap();
        let ok_script = write_mock_cli_script(
            dir.path(),
            "mock-codex-ok.sh",
            r#"
printf '%s\n' '{"type":"thread.started","thread_id":"t1"}'
printf '%s\n' '{"type":"turn.started"}'
printf '%s\n' '{"type":"item.started","item":{"id":"i1","type":"command_execution","command":"ls"}}'
printf '%s\n' '{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"Checking repo..."}}'
sleep 0.1
printf '%s\n' '{"type":"item.completed","item":{"id":"i3","type":"agent_message","text":"{\"title\":\"Codex title\",\"description\":\"Codex body\"}"}}'
printf '%s\n' '{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":5}}'
"#,
        );
        let req = sample_run_request(dir.path());
        let cancel = AtomicBool::new(false);
        let events = Mutex::new(Vec::new());

        let output = run_prompt_with_binary(&CodexRunner, &ok_script, &req, &cancel, &|ev| {
            events.lock().unwrap().push(ev);
        })
        .unwrap();
        assert_eq!(
            output,
            r#"{"title":"Codex title","description":"Codex body"}"#
        );
        let recorded = events.lock().unwrap();
        assert!(
            recorded
                .iter()
                .any(|e| e.kind == PROGRESS_KIND_TOOL && e.message == "Using shell (ls)")
        );
        assert!(
            recorded
                .iter()
                .any(|e| e.message == PROGRESS_FINISHED_RESPONSE)
        );

        let empty_script = write_mock_cli_script(
            dir.path(),
            "mock-codex-empty.sh",
            r#"
printf '%s\n' '{"type":"thread.started","thread_id":"t1"}'
printf '%s\n' '{"type":"turn.completed"}'
"#,
        );
        let empty_err = run_prompt_with_binary(&CodexRunner, &empty_script, &req, &cancel, &|_| {})
            .unwrap_err();
        assert!(empty_err.contains("unexpected or empty stream response"));

        let failed_script = write_mock_cli_script(
            dir.path(),
            "mock-codex-failed.sh",
            r#"
printf '%s\n' '{"type":"thread.started","thread_id":"t1"}'
printf '%s\n' '{"type":"turn.failed","error":{"message":"model unavailable"}}'
"#,
        );
        let failed_err =
            run_prompt_with_binary(&CodexRunner, &failed_script, &req, &cancel, &|_| {})
                .unwrap_err();
        assert_eq!(failed_err, "Codex returned an error: model unavailable");

        let exit_err_script = write_mock_cli_script(
            dir.path(),
            "mock-codex-exit-err.sh",
            r#"
echo "bad flag" >&2
exit 2
"#,
        );
        let exit_err =
            run_prompt_with_binary(&CodexRunner, &exit_err_script, &req, &cancel, &|_| {})
                .unwrap_err();
        assert!(exit_err.contains("Codex failed: bad flag"));

        let slow_script = write_mock_cli_script(
            dir.path(),
            "mock-codex-slow.sh",
            r#"
printf '%s\n' '{"type":"thread.started","thread_id":"t1"}'
exec sleep 5
"#,
        );
        let registry = Arc::new(AiAgentJobRegistry::default());
        let cancel_flag = registry.register("req-codex-cancel");
        let reg_for_thread = Arc::clone(&registry);
        let canceller = thread::spawn(move || {
            thread::sleep(Duration::from_millis(80));
            assert!(reg_for_thread.cancel("req-codex-cancel"));
        });
        let cancel_req = AiAgentRunRequest {
            request_id: "req-codex-cancel".to_string(),
            ..sample_run_request(dir.path())
        };
        let cancel_err = run_prompt_with_binary(
            &CodexRunner,
            &slow_script,
            &cancel_req,
            &cancel_flag,
            &|_| {},
        )
        .unwrap_err();
        canceller.join().unwrap();
        registry.unregister("req-codex-cancel");
        assert_eq!(cancel_err, CANCELLED_ERROR);
    }
}
