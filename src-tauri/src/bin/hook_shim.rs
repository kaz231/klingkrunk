use klingkrunk_core::domains::agents::{
    ApprovalDecision, ApprovalRequest, ApprovalVerdict, DEFAULT_APPROVAL_TIMEOUT_SECS,
    ENV_APP_RUN_ID, ENV_APP_SOCK_PATH, HookAgent, HookEvent, format_hook_output,
    generate_request_id, normalize_hook_stdin,
};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::ExitCode;
use std::time::Duration;

fn parse_cli_args(args: &[String]) -> Result<(HookAgent, Option<HookEvent>), String> {
    let mut agent: Option<HookAgent> = None;
    let mut event: Option<HookEvent> = None;

    let mut iter = args.iter().skip(1);
    while let Some(arg) = iter.next() {
        if arg == "--agent" {
            let value = iter.next().ok_or_else(|| {
                "Missing value after --agent (expected `claude`, `agy`, or `codex`)".to_string()
            })?;
            agent = Some(HookAgent::parse(value).ok_or_else(|| {
                format!(
                    "Unsupported --agent value `{value}` (expected `claude`, `agy`, or `codex`)"
                )
            })?);
            continue;
        }
        if let Some(value) = arg.strip_prefix("--agent=") {
            agent = Some(HookAgent::parse(value).ok_or_else(|| {
                format!(
                    "Unsupported --agent value `{value}` (expected `claude`, `agy`, or `codex`)"
                )
            })?);
            continue;
        }
        if arg == "--event" {
            let value = iter.next().ok_or_else(|| {
                "Missing value after --event (expected `stop` or `pre-tool-use`)".to_string()
            })?;
            event = Some(HookEvent::parse(value).ok_or_else(|| {
                format!("Unsupported --event value `{value}` (expected `stop` or `pre-tool-use`)")
            })?);
            continue;
        }
        if let Some(value) = arg.strip_prefix("--event=") {
            event = Some(HookEvent::parse(value).ok_or_else(|| {
                format!("Unsupported --event value `{value}` (expected `stop` or `pre-tool-use`)")
            })?);
        }
    }

    let agent = agent
        .ok_or_else(|| "Missing required `--agent <claude|agy|codex>` argument".to_string())?;
    Ok((agent, event))
}

#[cfg(unix)]
fn request_broker_verdict(
    sock_path: &str,
    request: &ApprovalRequest,
) -> Result<ApprovalVerdict, String> {
    use std::os::unix::net::UnixStream;

    let mut stream = UnixStream::connect(sock_path)
        .map_err(|e| format!("Failed to connect to approval broker at {sock_path}: {e}"))?;
    let timeout = Duration::from_secs(DEFAULT_APPROVAL_TIMEOUT_SECS + 15);
    let _ = stream.set_read_timeout(Some(timeout));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let mut encoded = serde_json::to_string(request)
        .map_err(|e| format!("Failed to serialize approval request: {e}"))?;
    encoded.push('\n');
    stream
        .write_all(encoded.as_bytes())
        .and_then(|_| stream.flush())
        .map_err(|e| format!("Failed to send approval request: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    let bytes = reader
        .read_line(&mut line)
        .map_err(|e| format!("Failed reading approval verdict: {e}"))?;
    if bytes == 0 {
        return Err("Approval broker closed connection before sending a verdict".to_string());
    }

    serde_json::from_str::<ApprovalVerdict>(line.trim())
        .map_err(|e| format!("Invalid approval verdict JSON from broker: {e}"))
}

#[cfg(not(unix))]
fn request_broker_verdict(
    _sock_path: &str,
    _request: &ApprovalRequest,
) -> Result<ApprovalVerdict, String> {
    Err("Unix domain sockets are not supported on this platform".to_string())
}

fn emit_and_exit(
    agent: HookAgent,
    event: HookEvent,
    decision: ApprovalDecision,
    feedback: Option<&str>,
    default_reason: &str,
) -> ExitCode {
    let output = format_hook_output(agent, event, decision, feedback, default_reason);
    println!("{}", output.stdout_json);
    ExitCode::from(output.exit_code as u8)
}

fn emit_passthrough_stop() -> ExitCode {
    println!("{{}}");
    ExitCode::from(0)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    let (agent, event_hint) = match parse_cli_args(&args) {
        Ok(parsed) => parsed,
        Err(err) => {
            eprintln!("hook-shim: {err}");
            return ExitCode::from(2);
        }
    };

    let fallback_event = event_hint.unwrap_or(HookEvent::Stop);

    let mut raw_stdin = String::new();
    if let Err(err) = std::io::stdin().read_to_string(&mut raw_stdin) {
        return emit_and_exit(
            agent,
            fallback_event,
            ApprovalDecision::Deny,
            Some(&format!("Failed to read hook input: {err}")),
            "Failed to read hook input",
        );
    }

    let normalized = match normalize_hook_stdin(agent, event_hint, &raw_stdin) {
        Ok(trigger) => trigger,
        Err(err) => {
            return emit_and_exit(
                agent,
                fallback_event,
                ApprovalDecision::Deny,
                Some(&err),
                "Invalid hook payload",
            );
        }
    };

    // Fast path: normal tool calls and normal task-completion stops do not wake the broker.
    if !normalized.requires_approval {
        return match normalized.event {
            HookEvent::Stop => emit_passthrough_stop(),
            HookEvent::PreToolUse => {
                emit_and_exit(agent, normalized.event, ApprovalDecision::Allow, None, "")
            }
        };
    }

    let sock_path = match std::env::var(ENV_APP_SOCK_PATH) {
        Ok(val) if !val.trim().is_empty() => val.trim().to_string(),
        _ => {
            return emit_and_exit(
                agent,
                normalized.event,
                ApprovalDecision::Deny,
                Some("Approval broker socket path (APP_SOCK_PATH) is not configured"),
                &normalized.reason,
            );
        }
    };

    let run_id = std::env::var(ENV_APP_RUN_ID).unwrap_or_default();
    let request = ApprovalRequest {
        request_id: generate_request_id(),
        run_id,
        agent: agent.as_str().to_string(),
        tool_name: normalized.tool_name,
        target: normalized.target,
        preview: normalized.preview,
        reason: normalized.reason.clone(),
    };

    match request_broker_verdict(&sock_path, &request) {
        Ok(verdict) => emit_and_exit(
            agent,
            normalized.event,
            verdict.decision,
            verdict.feedback.as_deref(),
            &normalized.reason,
        ),
        Err(err) => emit_and_exit(
            agent,
            normalized.event,
            ApprovalDecision::Deny,
            Some(&format!("Approval denied (broker unavailable): {err}")),
            &normalized.reason,
        ),
    }
}
