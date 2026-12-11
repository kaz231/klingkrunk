use klingkrunk_app_lib::approval::{
    ApprovalDecision, ApprovalRequest, ApprovalVerdict, DEFAULT_APPROVAL_TIMEOUT_SECS,
    ENV_APP_RUN_ID, ENV_APP_SOCK_PATH, GuardrailPolicy, HookAgent, format_hook_output,
    generate_request_id, normalize_pre_tool_use,
};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::ExitCode;
use std::time::Duration;

fn parse_agent_arg(args: &[String]) -> Result<HookAgent, String> {
    let mut iter = args.iter().skip(1);
    while let Some(arg) = iter.next() {
        if arg == "--agent" {
            let value = iter.next().ok_or_else(|| {
                "Missing value after --agent (expected `claude` or `agy`)".to_string()
            })?;
            return HookAgent::parse(value).ok_or_else(|| {
                format!("Unsupported --agent value `{value}` (expected `claude` or `agy`)")
            });
        }
        if let Some(value) = arg.strip_prefix("--agent=") {
            return HookAgent::parse(value).ok_or_else(|| {
                format!("Unsupported --agent value `{value}` (expected `claude` or `agy`)")
            });
        }
    }
    Err("Missing required `--agent <claude|agy>` argument".to_string())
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
    decision: ApprovalDecision,
    feedback: Option<&str>,
    default_reason: &str,
) -> ExitCode {
    let output = format_hook_output(agent, decision, feedback, default_reason);
    println!("{}", output.stdout_json);
    ExitCode::from(output.exit_code as u8)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().collect();
    let agent = match parse_agent_arg(&args) {
        Ok(agent) => agent,
        Err(err) => {
            eprintln!("hook-shim: {err}");
            return ExitCode::from(2);
        }
    };

    let mut raw_stdin = String::new();
    if let Err(err) = std::io::stdin().read_to_string(&mut raw_stdin) {
        return emit_and_exit(
            agent,
            ApprovalDecision::Deny,
            Some(&format!("Failed to read PreToolUse hook input: {err}")),
            "Failed to read PreToolUse hook input",
        );
    }

    let normalized = match normalize_pre_tool_use(agent, &raw_stdin) {
        Ok(call) => call,
        Err(err) => {
            return emit_and_exit(
                agent,
                ApprovalDecision::Deny,
                Some(&err),
                "Invalid PreToolUse hook payload",
            );
        }
    };

    let policy = match GuardrailPolicy::load_from_env() {
        Ok(policy) => policy,
        Err(err) => {
            return emit_and_exit(
                agent,
                ApprovalDecision::Deny,
                Some(&err),
                "Failed to load guardrail policy",
            );
        }
    };

    // Fast path: no guardrail rule matched -> allow immediately without waking the UI or broker.
    let Some(matched) = policy.evaluate(&normalized) else {
        return emit_and_exit(agent, ApprovalDecision::Allow, None, "");
    };

    let sock_path = match std::env::var(ENV_APP_SOCK_PATH) {
        Ok(val) if !val.trim().is_empty() => val.trim().to_string(),
        _ => {
            return emit_and_exit(
                agent,
                ApprovalDecision::Deny,
                Some("Approval broker socket path (APP_SOCK_PATH) is not configured"),
                &matched.reason,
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
        reason: matched.reason.clone(),
    };

    match request_broker_verdict(&sock_path, &request) {
        Ok(verdict) => emit_and_exit(
            agent,
            verdict.decision,
            verdict.feedback.as_deref(),
            &matched.reason,
        ),
        Err(err) => emit_and_exit(
            agent,
            ApprovalDecision::Deny,
            Some(&format!("Approval denied (broker unavailable): {err}")),
            &matched.reason,
        ),
    }
}
