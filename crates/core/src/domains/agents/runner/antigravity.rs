use super::{
    AiAgentRunRequest, CliPromptRunner, FallbackTextUpdate, OUTPUT_FORMAT_STREAM_JSON,
    PROGRESS_FINISHED_RESPONSE, PROGRESS_GENERATING_RESPONSE, PROGRESS_KIND_STATUS,
    PROGRESS_KIND_TOOL, ParsedStreamLine, parse_json_stream_envelope,
};
use crate::domains::agents::coding_agents::{
    AgyDeniedAction, CodingAgentId, antigravity_read_only_args, format_antigravity_denied_actions,
    resolve_antigravity_binary,
};
use crate::text::trim_non_empty;
use serde::Deserialize;
use std::path::PathBuf;

#[derive(Debug, Deserialize)]
struct AgyStreamEnvelope {
    #[serde(default)]
    event: String,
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
    status: Option<String>,
    #[serde(default)]
    response: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    denied_actions: Vec<AgyDeniedAction>,
}

/// Parses one line of Antigravity CLI (`agy --output-format stream-json`) stdout.
fn parse_antigravity_stream_line(line: &str) -> ParsedStreamLine {
    let Some(envelope) =
        parse_json_stream_envelope::<AgyStreamEnvelope>(CodingAgentId::Antigravity.as_str(), line)
    else {
        return ParsedStreamLine::empty();
    };

    match envelope.event.as_str() {
        "init" => ParsedStreamLine {
            progress: Some((
                PROGRESS_KIND_STATUS.to_string(),
                "Antigravity session started".to_string(),
            )),
            fallback_text: None,
            final_result: None,
        },
        "step_update" => {
            let Some(update) = envelope.step_update else {
                return ParsedStreamLine::empty();
            };
            match update.step_type.as_str() {
                "agent_response" => {
                    let delta = update.text_delta.filter(|d| !d.is_empty());
                    let progress = delta.as_ref().map(|_| {
                        (
                            PROGRESS_KIND_STATUS.to_string(),
                            PROGRESS_GENERATING_RESPONSE.to_string(),
                        )
                    });
                    ParsedStreamLine {
                        progress,
                        fallback_text: delta.map(FallbackTextUpdate::AppendDelta),
                        final_result: None,
                    }
                }
                "" | "user_input" => ParsedStreamLine::empty(),
                other => {
                    let label = update
                        .tool_name
                        .as_deref()
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .unwrap_or(other);
                    ParsedStreamLine {
                        progress: Some((PROGRESS_KIND_TOOL.to_string(), format!("Using {label}"))),
                        fallback_text: None,
                        final_result: None,
                    }
                }
            }
        }
        "result" => {
            let Some(res) = envelope.result else {
                return ParsedStreamLine::empty();
            };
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
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            let final_result = if is_error {
                let detail = res
                    .error
                    .as_deref()
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string)
                    .or(response_text)
                    .unwrap_or_else(|| "unknown error".to_string());
                Some(Err(format!("Antigravity returned an error: {detail}")))
            } else if let Some(text) = response_text {
                Some(Ok(text))
            } else {
                format_antigravity_denied_actions(&res.denied_actions).map(|denied| {
                    Err(format!(
                        "Antigravity stopped because required actions were denied in non-interactive mode: {denied}"
                    ))
                })
            };
            ParsedStreamLine {
                progress: Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_FINISHED_RESPONSE.to_string(),
                )),
                fallback_text: None,
                final_result,
            }
        }
        _ => ParsedStreamLine::empty(),
    }
}

fn build_antigravity_prompt_args(req: &AiAgentRunRequest) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        req.prompt.clone(),
        "--output-format".to_string(),
        OUTPUT_FORMAT_STREAM_JSON.to_string(),
    ];
    if req.read_only {
        args.extend(
            antigravity_read_only_args(true)
                .into_iter()
                .map(str::to_string),
        );
    }
    if let Some(model) = trim_non_empty(req.model.as_deref()) {
        args.push("--model".to_string());
        args.push(model);
    }
    args
}

pub(crate) struct AntigravityRunner;

impl CliPromptRunner for AntigravityRunner {
    fn agent_id(&self) -> CodingAgentId {
        CodingAgentId::Antigravity
    }

    fn resolve_binary(&self) -> Option<PathBuf> {
        resolve_antigravity_binary()
    }

    fn build_prompt_args(&self, req: &AiAgentRunRequest) -> Vec<String> {
        build_antigravity_prompt_args(req)
    }

    fn parse_stream_line(&self, line: &str) -> ParsedStreamLine {
        parse_antigravity_stream_line(line)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::agents::runner::run_prompt_with_binary;
    #[cfg(unix)]
    use crate::domains::agents::runner::tests::{sample_run_request, write_mock_cli_script};
    #[cfg(unix)]
    use std::sync::atomic::AtomicBool;

    #[test]
    fn parse_antigravity_stream_line_extracts_init_delta_tool_and_result() {
        let init = r#"{"event":"init","conversation_id":"c1","init":{"cwd":"/tmp"}}"#;
        let parsed_init = parse_antigravity_stream_line(init);
        assert_eq!(
            parsed_init.progress,
            Some((
                PROGRESS_KIND_STATUS.to_string(),
                "Antigravity session started".to_string()
            ))
        );

        let delta = r#"{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"{\"title\":\"A\"}"}}"#;
        let parsed_delta = parse_antigravity_stream_line(delta);
        assert_eq!(
            parsed_delta.fallback_text,
            Some(FallbackTextUpdate::AppendDelta(
                "{\"title\":\"A\"}".to_string()
            ))
        );

        let tool = r#"{"event":"step_update","step_update":{"step_type":"tool_call","tool_name":"view_file"}}"#;
        let parsed_tool = parse_antigravity_stream_line(tool);
        assert_eq!(
            parsed_tool.progress,
            Some((
                PROGRESS_KIND_TOOL.to_string(),
                "Using view_file".to_string()
            ))
        );

        let result = r#"{"event":"result","result":{"status":"SUCCESS","response":"{\"title\":\"Hi\",\"description\":\"Body\"}"}}"#;
        let parsed_result = parse_antigravity_stream_line(result);
        assert_eq!(
            parsed_result.final_result,
            Some(Ok("{\"title\":\"Hi\",\"description\":\"Body\"}".to_string()))
        );
    }

    #[test]
    fn parse_antigravity_stream_line_handles_error_paths_and_malformed_lines() {
        let err_line = r#"{"event":"result","result":{"status":"ERROR","error":"quota exceeded"}}"#;
        let parsed_err = parse_antigravity_stream_line(err_line);
        assert_eq!(
            parsed_err.final_result,
            Some(Err(
                "Antigravity returned an error: quota exceeded".to_string()
            ))
        );

        let missing_response = r#"{"event":"result","result":{"status":"SUCCESS"}}"#;
        let parsed_missing = parse_antigravity_stream_line(missing_response);
        assert_eq!(parsed_missing.final_result, None);

        let malformed = r#"{"event":"result", broken json"#;
        let parsed_malformed = parse_antigravity_stream_line(malformed);
        assert_eq!(parsed_malformed, ParsedStreamLine::empty());

        let unknown_step = r#"{"event":"step_update","step_update":{"step_type":"custom_check"}}"#;
        let parsed_unknown = parse_antigravity_stream_line(unknown_step);
        assert_eq!(
            parsed_unknown.progress,
            Some((
                PROGRESS_KIND_TOOL.to_string(),
                "Using custom_check".to_string()
            ))
        );

        let denied_empty = r#"{"event":"result","result":{"status":"SUCCESS","response":"","denied_actions":[{"action":"command","display_name":"Bash"}]}}"#;
        let parsed_denied = parse_antigravity_stream_line(denied_empty);
        assert_eq!(
            parsed_denied.final_result,
            Some(Err(
                "Antigravity stopped because required actions were denied in non-interactive mode: Bash"
                    .to_string()
            ))
        );

        let denied_with_response = r#"{"event":"result","result":{"status":"SUCCESS","response":"{\"title\":\"Recovered\",\"description\":\"Body\"}","denied_actions":[{"action":"command","display_name":"Bash"}]}}"#;
        let parsed_recovered = parse_antigravity_stream_line(denied_with_response);
        assert_eq!(
            parsed_recovered.final_result,
            Some(Ok(
                "{\"title\":\"Recovered\",\"description\":\"Body\"}".to_string()
            ))
        );
    }

    #[test]
    fn build_antigravity_prompt_args_enables_sandbox_and_read_only_settings() {
        let req = AiAgentRunRequest {
            request_id: "req-1".to_string(),
            working_dir: "/tmp/repo".to_string(),
            working_label: "repo".to_string(),
            prompt: "Draft an issue".to_string(),
            model: Some("gemini-4-neon-medium".to_string()),
            effort: None,
            read_only: true,
        };
        let args = build_antigravity_prompt_args(&req);
        let expected_ro = antigravity_read_only_args(true);
        assert_eq!(
            args,
            vec![
                "-p",
                "Draft an issue",
                "--output-format",
                "stream-json",
                expected_ro[0],
                expected_ro[1],
                expected_ro[2],
                "--model",
                "gemini-4-neon-medium",
            ]
        );
        assert!(!args.iter().any(|arg| arg == "--mode" || arg == "plan"));

        let rw_req = AiAgentRunRequest {
            read_only: false,
            model: None,
            ..req
        };
        assert_eq!(
            build_antigravity_prompt_args(&rw_req),
            vec!["-p", "Draft an issue", "--output-format", "stream-json"]
        );
    }

    #[cfg(unix)]
    #[test]
    fn antigravity_waits_for_delayed_completion_and_rejects_invalid_stream_output() {
        let dir = tempfile::tempdir().unwrap();
        let delayed_script = write_mock_cli_script(
            dir.path(),
            "mock-agy-ok.sh",
            r#"
printf '%s\n' '{"event":"init"}'
printf '%s\n' '{"event":"step_update","step_update":{"step_type":"agent_response","text_delta":"Working..."}}'
sleep 0.25
printf '%s\n' '{"event":"result","result":{"status":"SUCCESS","response":"{\"title\":\"Delayed AGY\",\"description\":\"Full body\"}"}}'
"#,
        );
        let req = sample_run_request(dir.path());
        let cancel = AtomicBool::new(false);
        let output =
            run_prompt_with_binary(&AntigravityRunner, &delayed_script, &req, &cancel, &|_| {})
                .unwrap();
        assert_eq!(
            output,
            r#"{"title":"Delayed AGY","description":"Full body"}"#
        );

        let empty_script = write_mock_cli_script(
            dir.path(),
            "mock-agy-empty.sh",
            r#"
printf '%s\n' '{"event":"init"}'
printf '%s\n' '{"event":"result","result":{"status":"SUCCESS","response":""}}'
"#,
        );
        let err = run_prompt_with_binary(&AntigravityRunner, &empty_script, &req, &cancel, &|_| {})
            .unwrap_err();
        assert!(err.contains("unexpected or empty stream response"));
    }
}
