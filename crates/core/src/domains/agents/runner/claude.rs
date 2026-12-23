use super::{
    AiAgentRunRequest, CliPromptRunner, FallbackTextUpdate, OUTPUT_FORMAT_STREAM_JSON,
    PROGRESS_FINISHED_RESPONSE, PROGRESS_GENERATING_RESPONSE, PROGRESS_KIND_STATUS,
    PROGRESS_KIND_TOOL, ParsedStreamLine, parse_json_stream_envelope,
};
use crate::domains::agents::coding_agents::{
    CodingAgentId, PERMISSION_MODE_PLAN, resolve_claude_binary,
};
use crate::text::{trim_non_empty, truncate_preview};
use serde::Deserialize;
use std::path::PathBuf;

const CLAUDE_READ_ONLY_ALLOWED_TOOLS: &str = "Read,Glob,Grep,Bash";
const CLAUDE_READ_ONLY_DISALLOWED_TOOLS: &str = "Edit,Write,NotebookEdit";

#[derive(Debug, Deserialize)]
struct ClaudeStreamEnvelope {
    #[serde(rename = "type", default)]
    event_type: String,
    #[serde(default)]
    subtype: Option<String>,
    #[serde(default)]
    message: Option<ClaudeAssistantMessage>,
    #[serde(default)]
    is_error: bool,
    #[serde(default)]
    result: Option<String>,
    #[serde(default)]
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ClaudeAssistantMessage {
    #[serde(default)]
    content: Vec<ClaudeContentBlock>,
}

#[derive(Debug, Deserialize)]
struct ClaudeContentBlock {
    #[serde(rename = "type", default)]
    block_type: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    input: Option<ClaudeToolInput>,
    #[serde(default)]
    text: Option<String>,
}

#[derive(Debug, Deserialize)]
struct ClaudeToolInput {
    #[serde(default)]
    file_path: Option<String>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    pattern: Option<String>,
}

impl ClaudeToolInput {
    fn detail_target(&self) -> Option<&str> {
        self.file_path
            .as_deref()
            .or(self.path.as_deref())
            .or(self.pattern.as_deref())
    }
}

/// Parses one line of Claude CLI (`claude --output-format stream-json`) stdout.
fn parse_claude_stream_line(line: &str) -> ParsedStreamLine {
    let Some(envelope) =
        parse_json_stream_envelope::<ClaudeStreamEnvelope>(CodingAgentId::Claude.as_str(), line)
    else {
        return ParsedStreamLine::empty();
    };

    match envelope.event_type.as_str() {
        "system" => {
            if envelope.subtype.as_deref() == Some("init") {
                return ParsedStreamLine {
                    progress: Some((
                        PROGRESS_KIND_STATUS.to_string(),
                        "Claude Code session started".to_string(),
                    )),
                    fallback_text: None,
                    final_result: None,
                };
            }
            ParsedStreamLine::empty()
        }
        "assistant" => {
            let Some(message) = envelope.message else {
                return ParsedStreamLine::empty();
            };
            let mut progress = None;
            let mut text_parts = Vec::new();
            for block in &message.content {
                match block.block_type.as_str() {
                    "tool_use" => {
                        let name = block.name.as_deref().unwrap_or(PROGRESS_KIND_TOOL);
                        let detail = block
                            .input
                            .as_ref()
                            .and_then(ClaudeToolInput::detail_target)
                            .map(|d| format!(" ({})", truncate_preview(d, 80)))
                            .unwrap_or_default();
                        progress = Some((
                            PROGRESS_KIND_TOOL.to_string(),
                            format!("Using {name}{detail}"),
                        ));
                    }
                    "text" => {
                        if let Some(t) = trim_non_empty(block.text.as_deref()) {
                            text_parts.push(t);
                        }
                    }
                    _ => {}
                }
            }
            let combined_text = (!text_parts.is_empty()).then(|| text_parts.join("\n"));
            if progress.is_none() && combined_text.is_some() {
                progress = Some((
                    PROGRESS_KIND_STATUS.to_string(),
                    PROGRESS_GENERATING_RESPONSE.to_string(),
                ));
            }
            ParsedStreamLine {
                progress,
                fallback_text: combined_text.map(FallbackTextUpdate::Replace),
                final_result: None,
            }
        }
        "result" => {
            let result_text = trim_non_empty(envelope.result.as_deref());
            let final_result = if envelope.is_error {
                let detail = result_text
                    .or_else(|| trim_non_empty(envelope.error.as_deref()))
                    .unwrap_or_else(|| "unknown error".to_string());
                Some(Err(format!("Claude Code returned an error: {detail}")))
            } else {
                result_text.map(Ok)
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

fn build_claude_prompt_args(req: &AiAgentRunRequest) -> Vec<String> {
    let mut args = vec![
        "-p".to_string(),
        req.prompt.clone(),
        "--output-format".to_string(),
        OUTPUT_FORMAT_STREAM_JSON.to_string(),
        "--verbose".to_string(),
        "--no-session-persistence".to_string(),
    ];
    if req.read_only {
        args.push("--permission-mode".to_string());
        args.push(PERMISSION_MODE_PLAN.to_string());
        args.push("--allowedTools".to_string());
        args.push(CLAUDE_READ_ONLY_ALLOWED_TOOLS.to_string());
        args.push("--disallowedTools".to_string());
        args.push(CLAUDE_READ_ONLY_DISALLOWED_TOOLS.to_string());
    }
    if let Some(model) = trim_non_empty(req.model.as_deref()) {
        args.push("--model".to_string());
        args.push(model);
    }
    if let Some(effort) = trim_non_empty(req.effort.as_deref()) {
        args.push("--effort".to_string());
        args.push(effort);
    }
    args
}

pub(crate) struct ClaudeRunner;

impl CliPromptRunner for ClaudeRunner {
    fn agent_id(&self) -> CodingAgentId {
        CodingAgentId::Claude
    }

    fn resolve_binary(&self) -> Option<PathBuf> {
        resolve_claude_binary()
    }

    fn build_prompt_args(&self, req: &AiAgentRunRequest) -> Vec<String> {
        build_claude_prompt_args(req)
    }

    fn parse_stream_line(&self, line: &str) -> ParsedStreamLine {
        parse_claude_stream_line(line)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::agents::runner::run_prompt_with_binary;
    #[cfg(unix)]
    use crate::domains::agents::runner::tests::{sample_run_request, write_mock_cli_script};
    #[cfg(unix)]
    use std::sync::{Mutex, atomic::AtomicBool};

    #[test]
    fn parse_claude_stream_line_extracts_tool_progress_and_result() {
        let tool_line = r#"{"type":"assistant","message":{"content":[{"type":"tool_use","name":"Read","input":{"file_path":"src/App.svelte"}}]}}"#;
        let parsed = parse_claude_stream_line(tool_line);
        assert_eq!(
            parsed.progress,
            Some((
                PROGRESS_KIND_TOOL.to_string(),
                "Using Read (src/App.svelte)".to_string()
            ))
        );
        assert!(parsed.fallback_text.is_none());
        assert!(parsed.final_result.is_none());

        let result_line =
            r#"{"type":"result","result":"{\"title\":\"Hi\",\"description\":\"Body\"}"}"#;
        let parsed2 = parse_claude_stream_line(result_line);
        assert_eq!(
            parsed2.progress,
            Some((
                PROGRESS_KIND_STATUS.to_string(),
                PROGRESS_FINISHED_RESPONSE.to_string()
            ))
        );
        assert_eq!(
            parsed2.final_result,
            Some(Ok("{\"title\":\"Hi\",\"description\":\"Body\"}".to_string()))
        );
    }

    #[test]
    fn parse_claude_stream_line_reports_is_error_results() {
        let err_line = r#"{"type":"result","is_error":true,"result":"API rate limit reached"}"#;
        let parsed = parse_claude_stream_line(err_line);
        assert_eq!(
            parsed.final_result,
            Some(Err(
                "Claude Code returned an error: API rate limit reached".to_string()
            ))
        );
    }

    #[test]
    fn build_claude_prompt_args_permits_bash_and_blocks_edits_in_read_only() {
        let req = AiAgentRunRequest {
            request_id: "req-2".to_string(),
            working_dir: "/tmp/repo".to_string(),
            working_label: "repo".to_string(),
            prompt: "Draft an issue".to_string(),
            model: Some("sonnet".to_string()),
            effort: Some("medium".to_string()),
            read_only: true,
        };
        assert_eq!(
            build_claude_prompt_args(&req),
            vec![
                "-p",
                "Draft an issue",
                "--output-format",
                "stream-json",
                "--verbose",
                "--no-session-persistence",
                "--permission-mode",
                "plan",
                "--allowedTools",
                "Read,Glob,Grep,Bash",
                "--disallowedTools",
                "Edit,Write,NotebookEdit",
                "--model",
                "sonnet",
                "--effort",
                "medium",
            ]
        );

        let rw_req = AiAgentRunRequest {
            read_only: false,
            model: None,
            effort: None,
            ..req
        };
        assert_eq!(
            build_claude_prompt_args(&rw_req),
            vec![
                "-p",
                "Draft an issue",
                "--output-format",
                "stream-json",
                "--verbose",
                "--no-session-persistence",
            ]
        );
    }

    #[cfg(unix)]
    #[test]
    fn claude_waits_for_delayed_completion_and_rejects_empty_stream_output() {
        let dir = tempfile::tempdir().unwrap();
        let done_marker = dir.path().join("claude-exited");
        let script = write_mock_cli_script(
            dir.path(),
            "mock-claude.sh",
            &format!(
                r#"
printf '%s\n' '{{"type":"system","subtype":"init"}}'
printf '%s\n' '{{"type":"assistant","message":{{"content":[{{"type":"text","text":"Checking repo..."}}]}}}}'
sleep 0.2
printf '%s\n' '{{"type":"result","result":"{{\"title\":\"Final title\",\"description\":\"Final body\"}}"}}'
sleep 0.1
touch '{}'
"#,
                done_marker.display()
            ),
        );
        let req = sample_run_request(dir.path());
        let cancel = AtomicBool::new(false);
        let events = Mutex::new(Vec::new());

        let output = run_prompt_with_binary(&ClaudeRunner, &script, &req, &cancel, &|ev| {
            events.lock().unwrap().push(ev);
        })
        .unwrap();

        assert!(done_marker.exists());
        assert_eq!(
            output,
            r#"{"title":"Final title","description":"Final body"}"#
        );
        let recorded = events.lock().unwrap();
        assert!(
            recorded
                .iter()
                .any(|e| e.message == PROGRESS_FINISHED_RESPONSE)
        );

        let empty_script = write_mock_cli_script(
            dir.path(),
            "mock-claude-empty.sh",
            r#"
printf '%s\n' '{"type":"system","subtype":"init"}'
printf '%s\n' '{"type":"result","result":""}'
"#,
        );
        let err = run_prompt_with_binary(&ClaudeRunner, &empty_script, &req, &cancel, &|_| {})
            .unwrap_err();
        assert!(err.contains("unexpected or empty stream response"));
    }
}
