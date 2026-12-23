use super::types::{
    AiAgentConfig, CommitPushStepConfig, CreatePullRequestStepConfig, GithubMcpStepConfig,
    IssueUpdateConfig, JsInstallStepConfig, JsScriptStepConfig, MakefileStepConfig,
    SlackNotificationConfig, UpdatePrDescriptionStepConfig,
};
use crate::domains::agents::format_agent_display_name;

/// Formats a concise display summary for a GitHub MCP workflow step.
pub fn format_github_mcp_summary(config: &GithubMcpStepConfig) -> String {
    let tool_label = match config.tool.as_str() {
        "create_pull_request" => "Create Pull Request",
        "pull_request_read" => "Read Pull Request",
        "add_issue_comment" => "Add Issue Comment",
        "pull_request_review_write" => "Write PR Review",
        "add_comment_to_pending_review" => "Add Pending Review Comment",
        "actions_list" => "List GitHub Actions",
        "actions_get" => "Get GitHub Action",
        "get_job_logs" => "Get Job Logs",
        "actions_run_trigger" => "Trigger GitHub Action",
        other => other,
    };
    match (
        config
            .owner
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
        config
            .repo
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty()),
    ) {
        (Some(o), Some(r)) => format!("GitHub MCP: {tool_label} ({o}/{r})"),
        _ => format!("GitHub MCP: {tool_label}"),
    }
}

/// Formats a concise display summary for an AI agent workflow step.
pub fn format_ai_agent_summary(config: &AiAgentConfig) -> String {
    let agent_name = format_agent_display_name(&config.agent);
    let mut meta = Vec::new();
    if let Some(ref model) = config.model
        && !model.trim().is_empty()
    {
        meta.push(model.trim().to_string());
    }
    if let Some(ref effort) = config.effort
        && !effort.trim().is_empty()
    {
        meta.push(format!("{} effort", effort.trim()));
    }
    if config.sandbox {
        meta.push("sandbox".to_string());
    }
    if config.interactive {
        meta.push("interactive".to_string());
    }
    if meta.is_empty() {
        agent_name.to_string()
    } else {
        format!("{agent_name} ({})", meta.join(", "))
    }
}

fn format_agent_with_meta(
    prefix: &str,
    agent: &str,
    model: Option<&str>,
    effort: Option<&str>,
) -> String {
    let agent_name = format_agent_display_name(agent);
    let mut meta = vec![agent_name.to_string()];
    if let Some(m) = model.map(str::trim).filter(|s| !s.is_empty()) {
        meta.push(m.to_string());
    }
    if let Some(e) = effort.map(str::trim).filter(|s| !s.is_empty()) {
        meta.push(format!("{e} effort"));
    }
    format!("{prefix} ({})", meta.join(", "))
}

/// Formats a concise display summary for a commit-and-push workflow step.
pub fn format_commit_push_summary(config: &CommitPushStepConfig) -> String {
    if !config.message_template.contains("{ai_summary}") {
        return "Commit & Push (static message)".to_string();
    }
    format_agent_with_meta(
        "Commit & Push",
        &config.agent,
        config.model.as_deref(),
        config.effort.as_deref(),
    )
}

/// Formats a concise display summary for a create-pull-request workflow step.
pub fn format_create_pr_summary(config: &CreatePullRequestStepConfig) -> String {
    let agent_name = format_agent_display_name(&config.agent);
    let state_label = if config.draft { "Draft" } else { "Open" };
    let base = config
        .base_branch
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("main");
    format!("Create PR ({state_label} -> {base}, {agent_name})")
}

/// Formats a concise display summary for an update-PR-description step.
pub fn format_update_pr_description_summary(config: &UpdatePrDescriptionStepConfig) -> String {
    format_agent_with_meta(
        "Update PR Description",
        &config.agent,
        config.model.as_deref(),
        config.effort.as_deref(),
    )
}

/// Formats a concise display summary for an issue update step.
pub fn format_issue_update_summary(config: &IssueUpdateConfig) -> String {
    format!("Issue → {}", config.status.trim())
}

/// Formats a concise display summary for a Slack notification step.
pub fn format_slack_notification_summary(config: &SlackNotificationConfig) -> String {
    format!("Slack → {}", config.channel_id.trim())
}

fn format_command_with_cwd(cmd: String, cwd: &str) -> String {
    let trimmed = cwd.trim();
    if trimmed.is_empty() || trimmed == "." {
        cmd
    } else {
        format!("{cmd} (in {trimmed})")
    }
}

/// Escapes a shell argument token with POSIX single quotes when needed.
pub fn shell_escape_token(value: &str) -> String {
    if value
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.'))
    {
        value.to_string()
    } else {
        format!("'{}'", value.replace('\'', "'\\''"))
    }
}

/// Builds the shell command string for running a configured JS package script.
pub fn build_js_script_shell_command(config: &JsScriptStepConfig) -> String {
    let pm = if config.package_manager.trim() == "pnpm" {
        "pnpm"
    } else {
        "npm"
    };
    let script = config.script.trim();
    let escaped_script = shell_escape_token(script);
    let args = config.args.trim();
    if args.is_empty() {
        format!("{pm} run {escaped_script}")
    } else if pm == "npm" {
        format!("{pm} run {escaped_script} -- {args}")
    } else {
        format!("{pm} run {escaped_script} {args}")
    }
}

/// Formats a display summary for a JS script workflow step.
pub fn format_js_script_summary(config: &JsScriptStepConfig) -> String {
    format_command_with_cwd(build_js_script_shell_command(config), &config.cwd)
}

/// Builds the shell command string for installing JS dependencies.
pub fn build_js_install_shell_command(config: &JsInstallStepConfig) -> String {
    let pm = if config.package_manager.trim() == "pnpm" {
        "pnpm"
    } else {
        "npm"
    };
    let args = config.args.trim();
    if args.is_empty() {
        format!("{pm} install")
    } else {
        format!("{pm} install {args}")
    }
}

/// Formats a display summary for a JS install workflow step.
pub fn format_js_install_summary(config: &JsInstallStepConfig) -> String {
    format_command_with_cwd(build_js_install_shell_command(config), &config.cwd)
}

/// Splits a relative Makefile path into `(directory, filename)`.
pub fn split_makefile_path(makefile_path: &str) -> (&str, &str) {
    match makefile_path.trim().rsplit_once('/') {
        Some((dir, file)) if !dir.is_empty() => (dir, file),
        _ => (".", makefile_path.trim()),
    }
}

/// Builds the display shell command string for a Makefile workflow step.
pub fn build_makefile_shell_command(config: &MakefileStepConfig) -> String {
    let (_, raw_filename) = split_makefile_path(&config.makefile_path);
    let filename = if raw_filename.is_empty() {
        "Makefile"
    } else {
        raw_filename
    };
    let escaped_target = shell_escape_token(config.target.trim());
    let args = config.args.trim();
    let base = if filename == "Makefile" {
        format!("make {escaped_target}")
    } else {
        let escaped_file = shell_escape_token(filename);
        format!("make -f {escaped_file} {escaped_target}")
    };
    if args.is_empty() {
        base
    } else {
        format!("{base} {args}")
    }
}

/// Builds the execution command string for a Makefile workflow step (always specifying `-f`).
pub fn build_makefile_exec_command(config: &MakefileStepConfig) -> String {
    let (_, raw_filename) = split_makefile_path(&config.makefile_path);
    let filename = if raw_filename.is_empty() {
        "Makefile"
    } else {
        raw_filename
    };
    let escaped_file = shell_escape_token(filename);
    let escaped_target = shell_escape_token(config.target.trim());
    let args = config.args.trim();
    if args.is_empty() {
        format!("make -f {escaped_file} {escaped_target}")
    } else {
        format!("make -f {escaped_file} {escaped_target} {args}")
    }
}

/// Formats a display summary for a Makefile workflow step.
pub fn format_makefile_summary(config: &MakefileStepConfig) -> String {
    let (cwd, _) = split_makefile_path(&config.makefile_path);
    format_command_with_cwd(build_makefile_shell_command(config), cwd)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn build_js_script_shell_command_escaping_and_pm_flags() {
        let npm_cmd = build_js_script_shell_command(&JsScriptStepConfig {
            package_manager: "npm".to_string(),
            script: "dev".to_string(),
            cwd: ".".to_string(),
            args: " --port 3000 ".to_string(),
        });
        assert_eq!(npm_cmd, "npm run dev -- --port 3000");

        let pnpm_cmd = build_js_script_shell_command(&JsScriptStepConfig {
            package_manager: "pnpm".to_string(),
            script: "build:prod".to_string(),
            cwd: ".".to_string(),
            args: " --filter web ".to_string(),
        });
        assert_eq!(pnpm_cmd, "pnpm run build:prod --filter web");

        let unknown_pm = build_js_script_shell_command(&JsScriptStepConfig {
            package_manager: "yarn".to_string(),
            script: "test_1.2".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        assert_eq!(unknown_pm, "npm run test_1.2");

        let quote_cases = [
            ("my script", "npm run 'my script'"),
            ("it's", "npm run 'it'\\''s'"),
            ("$HOME", "npm run '$HOME'"),
            ("$(whoami)", "npm run '$(whoami)'"),
            ("a\"b", "npm run 'a\"b'"),
            ("`id`", "npm run '`id`'"),
            ("a\\b", "npm run 'a\\b'"),
            ("a\nb", "npm run 'a\nb'"),
        ];
        for (script, expected) in quote_cases {
            let actual = build_js_script_shell_command(&JsScriptStepConfig {
                package_manager: "npm".to_string(),
                script: script.to_string(),
                cwd: ".".to_string(),
                args: String::new(),
            });
            assert_eq!(actual, expected);
        }

        // Single-quote escaping combined with trimmed args on both npm and trimmed pnpm.
        assert_eq!(
            build_js_script_shell_command(&JsScriptStepConfig {
                package_manager: "npm".to_string(),
                script: "it's".to_string(),
                cwd: ".".to_string(),
                args: " --watch ".to_string(),
            }),
            "npm run 'it'\\''s' -- --watch"
        );
        assert_eq!(
            build_js_script_shell_command(&JsScriptStepConfig {
                package_manager: " pnpm ".to_string(),
                script: "it's".to_string(),
                cwd: ".".to_string(),
                args: " --watch ".to_string(),
            }),
            "pnpm run 'it'\\''s' --watch"
        );

        // Direct call with empty script hits vacuous chars().all(...) branch.
        let empty = build_js_script_shell_command(&JsScriptStepConfig {
            package_manager: "npm".to_string(),
            script: "   ".to_string(),
            cwd: ".".to_string(),
            args: String::new(),
        });
        assert_eq!(empty, "npm run ");
    }

    #[test]
    fn build_js_install_shell_command_and_js_summaries() {
        assert_eq!(
            build_js_install_shell_command(&JsInstallStepConfig {
                package_manager: "npm".to_string(),
                cwd: ".".to_string(),
                args: String::new(),
            }),
            "npm install"
        );
        assert_eq!(
            build_js_install_shell_command(&JsInstallStepConfig {
                package_manager: "pnpm".to_string(),
                cwd: ".".to_string(),
                args: " --frozen-lockfile ".to_string(),
            }),
            "pnpm install --frozen-lockfile"
        );
        assert_eq!(
            build_js_install_shell_command(&JsInstallStepConfig {
                package_manager: "yarn".to_string(),
                cwd: ".".to_string(),
                args: String::new(),
            }),
            "npm install"
        );

        assert_eq!(
            format_js_script_summary(&JsScriptStepConfig {
                package_manager: "npm".to_string(),
                script: "lint".to_string(),
                cwd: " ".to_string(),
                args: String::new(),
            }),
            "npm run lint"
        );
        assert_eq!(
            format_js_script_summary(&JsScriptStepConfig {
                package_manager: "pnpm".to_string(),
                script: "lint".to_string(),
                cwd: "packages/ui".to_string(),
                args: "--fix".to_string(),
            }),
            "pnpm run lint --fix (in packages/ui)"
        );

        assert_eq!(
            format_js_install_summary(&JsInstallStepConfig {
                package_manager: "pnpm".to_string(),
                cwd: ".".to_string(),
                args: String::new(),
            }),
            "pnpm install"
        );
        assert_eq!(
            format_js_install_summary(&JsInstallStepConfig {
                package_manager: "npm".to_string(),
                cwd: "packages/ui".to_string(),
                args: "--ci".to_string(),
            }),
            "npm install --ci (in packages/ui)"
        );
    }

    #[test]
    fn makefile_command_builders_and_summary() {
        assert_eq!(
            build_makefile_shell_command(&MakefileStepConfig {
                makefile_path: "Makefile".to_string(),
                target: "test".to_string(),
                args: String::new(),
            }),
            "make test"
        );
        assert_eq!(
            build_makefile_shell_command(&MakefileStepConfig {
                makefile_path: "services/api/makefile".to_string(),
                target: "build-all".to_string(),
                args: "-j4 VERBOSE=1".to_string(),
            }),
            "make -f makefile build-all -j4 VERBOSE=1"
        );
        assert_eq!(
            build_makefile_exec_command(&MakefileStepConfig {
                makefile_path: "services/api/Makefile".to_string(),
                target: "it's".to_string(),
                args: "--always-make".to_string(),
            }),
            "make -f Makefile 'it'\\''s' --always-make"
        );
        assert_eq!(
            format_makefile_summary(&MakefileStepConfig {
                makefile_path: "services/api/Makefile".to_string(),
                target: "test".to_string(),
                args: "-race".to_string(),
            }),
            "make test -race (in services/api)"
        );
        assert_eq!(
            format_update_pr_description_summary(&UpdatePrDescriptionStepConfig {
                prompt: String::new(),
                agent: "claude".to_string(),
                model: Some("claude-sonnet-4-5".to_string()),
                effort: Some("high".to_string()),
                base_branch: None,
            }),
            "Update PR Description (Claude Code, claude-sonnet-4-5, high effort)"
        );
    }

    #[test]
    fn format_step_summaries_cover_all_step_configs() {
        let base_gh = GithubMcpStepConfig {
            tool: "create_pull_request".to_string(),
            owner: Some(" acme ".to_string()),
            repo: Some(" web ".to_string()),
            title: None,
            body: None,
            head: None,
            base: None,
            draft: None,
            pull_number: None,
            issue_number: None,
            event: None,
            workflow_id: None,
            ref_name: None,
            run_id: None,
            job_id: None,
            extra_args_json: None,
        };
        assert_eq!(
            format_github_mcp_summary(&base_gh),
            "GitHub MCP: Create Pull Request (acme/web)"
        );
        assert_eq!(
            format_github_mcp_summary(&GithubMcpStepConfig {
                tool: "get_job_logs".to_string(),
                repo: Some("  ".to_string()),
                ..base_gh.clone()
            }),
            "GitHub MCP: Get Job Logs"
        );
        assert_eq!(
            format_github_mcp_summary(&GithubMcpStepConfig {
                tool: "actions_run_trigger".to_string(),
                owner: None,
                repo: None,
                ..base_gh.clone()
            }),
            "GitHub MCP: Trigger GitHub Action"
        );
        assert_eq!(
            format_github_mcp_summary(&GithubMcpStepConfig {
                tool: "custom_tool".to_string(),
                owner: None,
                repo: None,
                ..base_gh.clone()
            }),
            "GitHub MCP: custom_tool"
        );

        let tool_labels = [
            ("create_pull_request", "Create Pull Request"),
            ("pull_request_read", "Read Pull Request"),
            ("add_issue_comment", "Add Issue Comment"),
            ("pull_request_review_write", "Write PR Review"),
            (
                "add_comment_to_pending_review",
                "Add Pending Review Comment",
            ),
            ("actions_list", "List GitHub Actions"),
            ("actions_get", "Get GitHub Action"),
            ("get_job_logs", "Get Job Logs"),
            ("actions_run_trigger", "Trigger GitHub Action"),
        ];
        for (tool, expected_label) in tool_labels {
            assert_eq!(
                format_github_mcp_summary(&GithubMcpStepConfig {
                    tool: tool.to_string(),
                    owner: None,
                    repo: Some("only-repo".to_string()),
                    ..base_gh.clone()
                }),
                format!("GitHub MCP: {expected_label}")
            );
            assert_eq!(
                format_github_mcp_summary(&GithubMcpStepConfig {
                    tool: tool.to_string(),
                    owner: Some("only-owner".to_string()),
                    repo: None,
                    ..base_gh.clone()
                }),
                format!("GitHub MCP: {expected_label}")
            );
        }

        assert_eq!(
            format_ai_agent_summary(&AiAgentConfig {
                agent: "claude".to_string(),
                model: Some(" sonnet ".to_string()),
                effort: Some(" high ".to_string()),
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: true,
                prompt: "p".to_string(),
            }),
            "Claude Code (sonnet, high effort, interactive)"
        );
        assert_eq!(
            format_ai_agent_summary(&AiAgentConfig {
                agent: "codex".to_string(),
                model: None,
                effort: Some("  ".to_string()),
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "p".to_string(),
            }),
            "Codex"
        );
        assert_eq!(
            format_ai_agent_summary(&AiAgentConfig {
                agent: "custom-agent".to_string(),
                model: None,
                effort: Some("  ".to_string()),
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "p".to_string(),
            }),
            "custom-agent"
        );
        assert_eq!(
            format_ai_agent_summary(&AiAgentConfig {
                agent: "claude".to_string(),
                model: Some(" opus ".to_string()),
                effort: Some("   ".to_string()),
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "p".to_string(),
            }),
            "Claude Code (opus)"
        );
        assert_eq!(
            format_ai_agent_summary(&AiAgentConfig {
                agent: "claude".to_string(),
                model: Some("   ".to_string()),
                effort: Some(" low ".to_string()),
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: "p".to_string(),
            }),
            "Claude Code (low effort)"
        );
        assert_eq!(
            format_ai_agent_summary(&AiAgentConfig {
                agent: "antigravity".to_string(),
                model: Some("gemini-4-neon-high".to_string()),
                effort: None,
                permission_mode: "accept-edits".to_string(),
                sandbox: true,
                interactive: true,
                prompt: "p".to_string(),
            }),
            "Antigravity (gemini-4-neon-high, sandbox, interactive)"
        );
        assert_eq!(
            format_commit_push_summary(&CommitPushStepConfig {
                message_template: "{key}: {ai_summary}".to_string(),
                summary_prompt: None,
                agent: "antigravity".to_string(),
                model: Some("gemini-4-neon-medium".to_string()),
                effort: None,
            }),
            "Commit & Push (Antigravity, gemini-4-neon-medium)"
        );
        assert_eq!(
            format_create_pr_summary(&CreatePullRequestStepConfig {
                template_path: None,
                custom_template: String::new(),
                prompt: String::new(),
                agent: "antigravity".to_string(),
                model: None,
                effort: None,
                base_branch: Some("develop".to_string()),
                draft: true,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            }),
            "Create PR (Draft -> develop, Antigravity)"
        );
        assert_eq!(
            format_ai_agent_summary(&AiAgentConfig {
                agent: crate::domains::agents::AGENT_ID_CODEX.to_string(),
                model: Some("gpt-5-codex".to_string()),
                effort: Some("xhigh".to_string()),
                permission_mode: "accept-edits".to_string(),
                sandbox: true,
                interactive: false,
                prompt: "p".to_string(),
            }),
            "Codex (gpt-5-codex, xhigh effort, sandbox)"
        );
        assert_eq!(
            format_commit_push_summary(&CommitPushStepConfig {
                message_template: "{key}: {ai_summary}".to_string(),
                summary_prompt: None,
                agent: crate::domains::agents::AGENT_ID_CODEX.to_string(),
                model: Some("gpt-5-codex".to_string()),
                effort: Some("xhigh".to_string()),
            }),
            "Commit & Push (Codex, gpt-5-codex, xhigh effort)"
        );
        assert_eq!(
            format_create_pr_summary(&CreatePullRequestStepConfig {
                template_path: None,
                custom_template: String::new(),
                prompt: String::new(),
                agent: crate::domains::agents::AGENT_ID_CODEX.to_string(),
                model: None,
                effort: None,
                base_branch: None,
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            }),
            "Create PR (Open -> main, Codex)"
        );
        assert_eq!(
            format_update_pr_description_summary(&UpdatePrDescriptionStepConfig {
                prompt: "Update".to_string(),
                agent: crate::domains::agents::AGENT_ID_CODEX.to_string(),
                model: Some("gpt-5-codex".to_string()),
                effort: Some("high".to_string()),
                base_branch: None,
            }),
            "Update PR Description (Codex, gpt-5-codex, high effort)"
        );

        assert_eq!(
            format_commit_push_summary(&CommitPushStepConfig {
                message_template: "chore: static".to_string(),
                summary_prompt: None,
                agent: "claude".to_string(),
                model: None,
                effort: None,
            }),
            "Commit & Push (static message)"
        );
        assert_eq!(
            format_commit_push_summary(&CommitPushStepConfig {
                message_template: "{key}: {ai_summary}".to_string(),
                summary_prompt: None,
                agent: "local".to_string(),
                model: None,
                effort: None,
            }),
            "Commit & Push (Local LLM)"
        );
        assert_eq!(
            format_commit_push_summary(&CommitPushStepConfig {
                message_template: "{key}: {ai_summary}".to_string(),
                summary_prompt: None,
                agent: "claude".to_string(),
                model: Some(" haiku ".to_string()),
                effort: Some(" low ".to_string()),
            }),
            "Commit & Push (Claude Code, haiku, low effort)"
        );
        assert_eq!(
            format_commit_push_summary(&CommitPushStepConfig {
                message_template: "{ai_summary}".to_string(),
                summary_prompt: None,
                agent: "custom-llm".to_string(),
                model: None,
                effort: None,
            }),
            "Commit & Push (custom-llm)"
        );
        assert_eq!(
            format_commit_push_summary(&CommitPushStepConfig {
                message_template: "{ai_summary}".to_string(),
                summary_prompt: None,
                agent: "claude".to_string(),
                model: Some(" sonnet ".to_string()),
                effort: Some("   ".to_string()),
            }),
            "Commit & Push (Claude Code, sonnet)"
        );
        assert_eq!(
            format_commit_push_summary(&CommitPushStepConfig {
                message_template: "{ai_summary}".to_string(),
                summary_prompt: None,
                agent: "claude".to_string(),
                model: Some("   ".to_string()),
                effort: Some(" medium ".to_string()),
            }),
            "Commit & Push (Claude Code, medium effort)"
        );

        assert_eq!(
            format_create_pr_summary(&CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "t".to_string(),
                prompt: "p".to_string(),
                agent: "local".to_string(),
                model: None,
                effort: None,
                base_branch: None,
                draft: true,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            }),
            "Create PR (Draft -> main, Local LLM)"
        );
        assert_eq!(
            format_create_pr_summary(&CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "t".to_string(),
                prompt: "p".to_string(),
                agent: "claude".to_string(),
                model: None,
                effort: None,
                base_branch: Some(" develop ".to_string()),
                draft: false,
                review_sub_workflow: Vec::new(),
                manual_sub_workflows: Vec::new(),
                conflict_sub_workflow: Vec::new(),
                merged_sub_workflow: Vec::new(),
                action_failure_sub_workflow: None,
            }),
            "Create PR (Open -> develop, Claude Code)"
        );

        assert_eq!(
            format_slack_notification_summary(&SlackNotificationConfig {
                channel_id: " C12345 ".to_string(),
                message_template: "Merged!".to_string(),
            }),
            "Slack → C12345"
        );
        assert_eq!(
            format_issue_update_summary(&IssueUpdateConfig {
                status: " Done ".to_string(),
                assign_to_me: false,
                skip_if_failed: false,
                status_condition: String::new(),
            }),
            "Issue → Done"
        );
    }
}
