use super::blackboard::{Blackboard, is_event_key_prefix, is_numbered_event_key_for_prefix};
use crate::domains::tasks as db;
use std::borrow::Cow;

pub(crate) const DEFAULT_COMMIT_SUMMARY_PROMPT: &str = "Write a concise, single-line conventional commit summary describing the changes below. Output only the summary line, without quotes or markdown.";
pub const SCRIPT_OUTPUT_PLACEHOLDER: &str = "{script_output}";
pub const CONFLICT_CONTEXT_PLACEHOLDER: &str = "{conflict_context}";
pub(crate) const MAX_COMMIT_DIFF_CHARS: usize = 8000;
pub(crate) const MAX_PR_UPDATE_DIFF_CHARS: usize = 12000;
pub(crate) const MAX_COMMIT_DESC_CHARS: usize = 1500;
pub(crate) const DEFAULT_UPDATE_PR_DESCRIPTION_PROMPT: &str = "Update the existing pull request description to accurately reflect all recent commits and code changes on this branch while preserving existing structure, issue links, and relevant sections.";

/// Controls which blackboard namespaces are accessible during placeholder resolution.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BlackboardScope {
    /// Main workflow: `workflow`, `task`, and all recorded `steps.*` entries.
    Full,
    /// Sub-workflow: `workflow`, `task`, and only the specified parent/triggering step namespaces under `steps.*`.
    SubWorkflow { parent_step_keys: Vec<String> },
}

impl BlackboardScope {
    pub fn sub_workflow<I, S>(parent_step_keys: I) -> Self
    where
        I: IntoIterator<Item = S>,
        S: Into<String>,
    {
        Self::SubWorkflow {
            parent_step_keys: parent_step_keys.into_iter().map(Into::into).collect(),
        }
    }
}

fn resolve_blackboard_path<'a>(
    blackboard: &'a Blackboard,
    path: &str,
    scope: &BlackboardScope,
) -> Option<Cow<'a, str>> {
    let mut parts = path.split('.');
    let root = parts.next()?;
    match root {
        "workflow" => {
            let field = parts.next()?;
            if parts.next().is_some() {
                return None;
            }
            match field {
                "project" => Some(Cow::Borrowed(blackboard.workflow.project.as_str())),
                "repository" => Some(Cow::Borrowed(blackboard.workflow.repository.as_str())),
                "branch" => Some(Cow::Borrowed(blackboard.workflow.branch.as_str())),
                "pr_url" => Some(Cow::Borrowed(blackboard.workflow.pr_url.as_str())),
                _ => None,
            }
        }
        "task" => {
            let field = parts.next()?;
            let sub_field = parts.next();
            if parts.next().is_some() {
                return None;
            }
            match (field, sub_field) {
                ("key", None) => Some(Cow::Borrowed(blackboard.task.key.as_str())),
                ("key", Some("lowercase")) => Some(Cow::Owned(blackboard.task.key.to_lowercase())),
                ("title", None) => Some(Cow::Borrowed(blackboard.task.title.as_str())),
                ("description", None) => Some(Cow::Borrowed(blackboard.task.description.as_str())),
                ("url", None) => Some(Cow::Borrowed(blackboard.task.url.as_str())),
                ("additional_context", None) => {
                    Some(Cow::Borrowed(blackboard.task.additional_context.as_str()))
                }
                _ => None,
            }
        }
        "steps" => {
            let step_key = parts.next()?;
            let field = parts.next()?;
            if step_key.is_empty() || parts.next().is_some() {
                return None;
            }
            let resolved_key = match scope {
                BlackboardScope::Full => step_key,
                BlackboardScope::SubWorkflow { parent_step_keys } => {
                    if parent_step_keys.iter().any(|key| key == step_key) {
                        step_key
                    } else if is_event_key_prefix(step_key) {
                        parent_step_keys
                            .iter()
                            .rfind(|key| is_numbered_event_key_for_prefix(key, step_key))
                            .map(String::as_str)?
                    } else {
                        return None;
                    }
                }
            };
            let record = blackboard.steps.get(resolved_key)?;
            record.resolve_field(field).map(Cow::Borrowed)
        }
        _ => None,
    }
}

fn render_template_with_extras(
    template: &str,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
    extras: &[(&str, &str)],
) -> String {
    let mut out = String::with_capacity(template.len());
    let mut rest = template;

    while let Some(open_idx) = rest.find('{') {
        out.push_str(&rest[..open_idx]);
        let after_open = &rest[open_idx + 1..];
        if let Some(close_idx) = after_open.find('}') {
            let candidate = &after_open[..close_idx];
            if !candidate.is_empty()
                && !candidate.contains('{')
                && !candidate.chars().any(char::is_whitespace)
            {
                if let Some(value) = resolve_blackboard_path(blackboard, candidate, scope) {
                    out.push_str(&value);
                    rest = &after_open[close_idx + 1..];
                    continue;
                }
                if let Some((_, value)) = extras.iter().find(|(k, _)| *k == candidate) {
                    out.push_str(value);
                    rest = &after_open[close_idx + 1..];
                    continue;
                }
            }
        }
        out.push('{');
        rest = after_open;
    }

    out.push_str(rest);
    out
}

/// Resolves single-brace dot-separated blackboard placeholders (`{workflow.*}`, `{task.*}`,
/// `{steps.<step_key>.*}`) against `blackboard` within `scope`.
/// Missing, unresolved, or out-of-scope placeholders are skipped and left unchanged.
pub fn render_blackboard_placeholders(
    template: &str,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
) -> String {
    render_template_with_extras(template, blackboard, scope, &[])
}

/// Renders blackboard placeholders into an agent prompt.
pub fn render_agent_prompt(
    template: &str,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
) -> String {
    render_blackboard_placeholders(template, blackboard, scope)
}

pub(crate) fn render_commit_message(
    template: &str,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
    ai_summary: &str,
) -> String {
    render_template_with_extras(template, blackboard, scope, &[("ai_summary", ai_summary)])
}

pub(crate) fn build_commit_summary_user_prompt(
    custom_prompt: Option<&str>,
    task: &db::Task,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
    git_status: &str,
    git_diff: &str,
) -> String {
    let base_prompt = custom_prompt
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_COMMIT_SUMMARY_PROMPT);
    let rendered_instruction = render_blackboard_placeholders(base_prompt, blackboard, scope);
    let trimmed_desc: String = task
        .issue_description
        .trim()
        .chars()
        .take(MAX_COMMIT_DESC_CHARS)
        .collect();

    let mut out = format!(
        "{rendered_instruction}\n\nIssue: {} - {}",
        task.issue_key, task.issue_summary
    );
    if !trimmed_desc.is_empty() {
        out.push_str(&format!("\nIssue Description:\n{trimmed_desc}"));
    }
    if !git_status.trim().is_empty() {
        out.push_str(&format!("\n\nGit Status:\n{}", git_status.trim()));
    }
    if !git_diff.trim().is_empty() {
        out.push_str(&format!("\n\nGit Diff:\n{}", git_diff.trim()));
    }
    out
}

const MAX_JSON_ERROR_PREVIEW_CHARS: usize = 1000;
const THINK_OPEN_TAG: &str = "<think>";
const THINK_CLOSE_TAG: &str = "</think>";

fn strip_think_sections(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut rest = raw;
    while let Some(start) = rest.find(THINK_OPEN_TAG) {
        out.push_str(&rest[..start]);
        let after_open = &rest[start + THINK_OPEN_TAG.len()..];
        if let Some(end) = after_open.find(THINK_CLOSE_TAG) {
            rest = &after_open[end + THINK_CLOSE_TAG.len()..];
        } else {
            rest = &rest[start..];
            break;
        }
    }
    out.push_str(rest);

    // Handle responses where the chat template prefilled `<think>` so only `</think>` appears before JSON.
    let first_brace = out.find('{');
    if let Some(close_idx) = out.find(THINK_CLOSE_TAG) {
        let after_close = &out[close_idx + THINK_CLOSE_TAG.len()..];
        if first_brace.is_none_or(|brace_idx| close_idx < brace_idx) || after_close.contains('{') {
            return crate::domains::agents::strip_think_blocks(&out).to_string();
        }
    }
    out
}

fn strip_markdown_fences(trimmed: &str) -> String {
    if !trimmed.starts_with("```") {
        return trimmed.to_string();
    }
    let mut lines = trimmed.lines();
    let _first = lines.next();
    let collected: Vec<&str> = lines.collect();
    let body = if collected.last().is_some_and(|l| l.trim() == "```") {
        &collected[..collected.len() - 1]
    } else {
        &collected[..]
    };
    body.join("\n")
}

fn escape_control_chars_in_json_strings(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 16);
    let mut chars = input.chars().peekable();
    let mut in_string = false;
    let mut escaped = false;

    while let Some(ch) = chars.next() {
        if !in_string {
            if ch == '"' {
                in_string = true;
            }
            out.push(ch);
            continue;
        }

        if escaped {
            out.push(ch);
            escaped = false;
            continue;
        }

        match ch {
            '\\' => {
                out.push(ch);
                escaped = true;
            }
            '"' => {
                in_string = false;
                out.push(ch);
            }
            '\n' => out.push_str("\\n"),
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                    out.push_str("\\n");
                } else {
                    out.push_str("\\r");
                }
            }
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                out.push_str(&format!("\\u{:04x}", c as u32));
            }
            c => out.push(c),
        }
    }

    out
}

fn find_balanced_json_object_end(slice_from_open_brace: &str) -> Option<usize> {
    let mut depth = 0usize;
    let mut in_string = false;
    let mut escaped = false;

    for (idx, ch) in slice_from_open_brace.char_indices() {
        if in_string {
            if escaped {
                escaped = false;
            } else if ch == '\\' {
                escaped = true;
            } else if ch == '"' {
                in_string = false;
            }
            continue;
        }

        match ch {
            '"' => in_string = true,
            '{' => depth += 1,
            '}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(idx);
                }
            }
            _ => {}
        }
    }

    None
}

fn try_parse_json_object(candidate: &str) -> Result<serde_json::Value, serde_json::Error> {
    match serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(candidate) {
        Ok(map) => Ok(serde_json::Value::Object(map)),
        Err(first_err) => {
            let repaired = escape_control_chars_in_json_strings(candidate);
            if repaired != candidate {
                serde_json::from_str::<serde_json::Map<String, serde_json::Value>>(&repaired)
                    .map(serde_json::Value::Object)
            } else {
                Err(first_err)
            }
        }
    }
}

fn format_response_preview(raw: &str) -> String {
    let trimmed = raw.trim();
    let total_chars = trimmed.chars().count();
    if total_chars <= MAX_JSON_ERROR_PREVIEW_CHARS {
        return trimmed.to_string();
    }
    let head_len = MAX_JSON_ERROR_PREVIEW_CHARS / 2;
    let tail_len = MAX_JSON_ERROR_PREVIEW_CHARS - head_len;
    let head: String = trimmed.chars().take(head_len).collect();
    let tail: String = trimmed
        .chars()
        .rev()
        .take(tail_len)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .collect();
    format!(
        "{head}\n...[truncated {} chars]...\n{tail}",
        total_chars - MAX_JSON_ERROR_PREVIEW_CHARS
    )
}

pub(crate) fn extract_json_object_from_ai_response(raw: &str) -> Result<serde_json::Value, String> {
    let response_len = raw.chars().count();

    // Try parsing the response before stripping `<think>` tags so valid JSON strings that
    // legitimately mention `<think>...</think>` are preserved intact.
    let raw_without_fences = strip_markdown_fences(raw.trim());
    if let Ok(val) = try_parse_json_object(raw_without_fences.trim()) {
        return Ok(val);
    }

    let without_think = strip_think_sections(raw);
    let trimmed = without_think.trim();
    let without_fences = strip_markdown_fences(trimmed);
    let candidate_whole = without_fences.trim();

    let whole_err = match try_parse_json_object(candidate_whole) {
        Ok(val) => return Ok(val),
        Err(err) => err,
    };

    let parse_err = if let Some(start) = without_fences.find('{') {
        let from_brace = &without_fences[start..];
        if let Some(end_offset) = find_balanced_json_object_end(from_brace) {
            let balanced = &from_brace[..=end_offset];
            let trailing = from_brace[end_offset + 1..].trim();
            let prefix = without_fences[..start].trim();
            let has_multiple_objects =
                trailing.starts_with('{') || (prefix.ends_with('[') && trailing.starts_with(','));

            if has_multiple_objects {
                try_parse_json_object(from_brace.trim())
                    .err()
                    .unwrap_or(whole_err)
            } else {
                match try_parse_json_object(balanced) {
                    Ok(val) => return Ok(val),
                    Err(err) => err,
                }
            }
        } else {
            try_parse_json_object(from_brace.trim())
                .err()
                .unwrap_or(whole_err)
        }
    } else {
        whole_err
    };

    Err(format!(
        "AI response was not a valid JSON object: {parse_err} (response length: {response_len} chars): {}",
        format_response_preview(raw)
    ))
}

pub(crate) fn render_pr_placeholders(
    template: &str,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
    title: &str,
    summary: &str,
) -> String {
    render_template_with_extras(
        template,
        blackboard,
        scope,
        &[("title", title), ("summary", summary)],
    )
}

pub(crate) fn render_slack_notification_message(
    template: &str,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
) -> String {
    render_blackboard_placeholders(template, blackboard, scope)
}

/// Formats a PR review and its inline comments as readable markdown for logs and prompt placeholders.
pub fn format_pr_review_comments_markdown(
    review: &crate::domains::workflows::PrReviewStepConfig,
) -> String {
    let mut sections: Vec<String> = Vec::new();
    let trimmed_body = review.review_body.trim();
    if !trimmed_body.is_empty() {
        sections.push(format!(
            "Review summary by @{}:\n{}",
            review.reviewer_login, trimmed_body
        ));
    }
    for comment in &review.comments {
        let location = match (comment.path.as_deref(), comment.line) {
            (Some(path), Some(line)) => format!("{path}:{line}"),
            (Some(path), None) => path.to_string(),
            _ => "PR".to_string(),
        };
        sections.push(format!(
            "- [{}] @{}: {}",
            location,
            comment.author,
            comment.body.trim()
        ));
    }
    sections.join("\n\n")
}

/// Renders PR review placeholders (`{review_type}`, `{review_author}`, `{review_body}`,
/// `{review_comments}`, `{review_comment_count}`, `{review_url}`) into a template string.
pub fn render_pr_review_placeholders(
    template: &str,
    review: &crate::domains::workflows::PrReviewStepConfig,
) -> String {
    let comments_md = format_pr_review_comments_markdown(review);
    let review_type_label =
        crate::domains::workflows::format_review_type_label(&review.review_type);
    template
        .replace("{review_type}", review_type_label)
        .replace("{review_author}", &review.reviewer_login)
        .replace("{review_body}", review.review_body.trim())
        .replace("{review_comments}", &comments_md)
        .replace("{review_comment_count}", &review.comment_count.to_string())
        .replace("{review_url}", review.html_url.as_deref().unwrap_or(""))
}

/// Renders the failure sub-workflow `{script_output}` placeholder into a template string.
pub fn render_script_output_placeholders(template: &str, script_output: &str) -> String {
    template.replace(SCRIPT_OUTPUT_PLACEHOLDER, script_output)
}

/// Formats target branch and PR metadata as readable context for logs and `{conflict_context}`.
pub fn format_pr_conflict_context(
    conflict: &crate::domains::workflows::PrConflictStepConfig,
) -> String {
    let target_branch = if conflict.base_branch.trim().is_empty() {
        "main"
    } else {
        conflict.base_branch.trim()
    };
    let mut lines = vec![format!("Target branch: {target_branch}")];
    if !conflict.head_branch.trim().is_empty() {
        lines.push(format!("Source branch: {}", conflict.head_branch.trim()));
    }
    if !conflict.head_sha.trim().is_empty() {
        lines.push(format!("Head commit: {}", conflict.head_sha.trim()));
    }
    if conflict.pr_number > 0 {
        if !conflict.pr_title.trim().is_empty() {
            lines.push(format!(
                "Pull request: #{} - {}",
                conflict.pr_number,
                conflict.pr_title.trim()
            ));
        } else {
            lines.push(format!("Pull request: #{}", conflict.pr_number));
        }
    } else if !conflict.pr_title.trim().is_empty() {
        lines.push(format!("Pull request: {}", conflict.pr_title.trim()));
    }
    if !conflict.pr_url.trim().is_empty() {
        lines.push(format!("PR URL: {}", conflict.pr_url.trim()));
    }
    let body = conflict.pr_body.trim();
    if !body.is_empty() {
        let truncated =
            crate::text::truncate_with_notice(body, 2000, "\n... [PR description truncated]");
        lines.push(format!("PR description:\n{truncated}"));
    }
    lines.join("\n")
}

/// Formats PR conflict context together with any detected conflicting file paths.
pub fn format_pr_conflict_status(
    conflict: &crate::domains::workflows::PrConflictStepConfig,
    conflicting_files: &[String],
) -> String {
    let context = format_pr_conflict_context(conflict);
    if conflicting_files.is_empty() {
        return context;
    }
    let files_list = conflicting_files
        .iter()
        .map(|file| format!("- {file}"))
        .collect::<Vec<_>>()
        .join("\n");
    format!("{context}\n\nConflicting files:\n{files_list}")
}

/// Renders the conflict sub-workflow `{conflict_context}` placeholder into a template string.
pub fn render_pr_conflict_placeholders(
    template: &str,
    conflict: &crate::domains::workflows::PrConflictStepConfig,
) -> String {
    if !template.contains(CONFLICT_CONTEXT_PLACEHOLDER) {
        return template.to_string();
    }
    let context = format_pr_conflict_context(conflict);
    template.replace(CONFLICT_CONTEXT_PLACEHOLDER, &context)
}

/// Formats PR merge metadata into a readable log summary for the `pr_merged` timeline entry step.
pub fn format_pr_merged_context(merged: &crate::domains::workflows::PrMergedStepConfig) -> String {
    let mut lines = Vec::new();
    if merged.pr_number > 0 {
        if !merged.pr_title.trim().is_empty() {
            lines.push(format!(
                "Pull request: #{} - {}",
                merged.pr_number,
                merged.pr_title.trim()
            ));
        } else {
            lines.push(format!("Pull request: #{}", merged.pr_number));
        }
    } else if !merged.pr_title.trim().is_empty() {
        lines.push(format!("Pull request: {}", merged.pr_title.trim()));
    }
    if !merged.pr_url.trim().is_empty() {
        lines.push(format!("PR URL: {}", merged.pr_url.trim()));
    }
    if !merged.base_branch.trim().is_empty() {
        lines.push(format!("Target branch: {}", merged.base_branch.trim()));
    }
    if !merged.head_branch.trim().is_empty() {
        lines.push(format!("Source branch: {}", merged.head_branch.trim()));
    }
    if let Some(ref merged_at) = merged.merged_at
        && !merged_at.trim().is_empty()
    {
        lines.push(format!("Merged at: {}", merged_at.trim()));
    }
    if lines.is_empty() {
        "Pull request merged.".to_string()
    } else {
        lines.join("\n")
    }
}

/// Renders PR merge placeholders into a merged sub-workflow template string.
pub fn render_pr_merged_placeholders(
    template: &str,
    merged: &crate::domains::workflows::PrMergedStepConfig,
) -> String {
    let pr_number = if merged.pr_number > 0 {
        merged.pr_number.to_string()
    } else {
        String::new()
    };
    template
        .replace("{pr_url}", merged.pr_url.trim())
        .replace("{pr_number}", &pr_number)
        .replace("{pr_title}", merged.pr_title.trim())
        .replace("{pr_body}", merged.pr_body.trim())
        .replace("{base_branch}", merged.base_branch.trim())
        .replace("{head_branch}", merged.head_branch.trim())
}

/// Formats PR ready-for-review metadata into a readable log summary for the `pr_ready_for_review` timeline entry step.
pub fn format_pr_ready_for_review_context(
    ready: &crate::domains::workflows::PrReadyForReviewStepConfig,
) -> String {
    let mut lines = Vec::new();
    if ready.pr_number > 0 {
        if !ready.pr_title.trim().is_empty() {
            lines.push(format!(
                "Pull request: #{} - {}",
                ready.pr_number,
                ready.pr_title.trim()
            ));
        } else {
            lines.push(format!("Pull request: #{}", ready.pr_number));
        }
    } else if !ready.pr_title.trim().is_empty() {
        lines.push(format!("Pull request: {}", ready.pr_title.trim()));
    }
    if !ready.pr_url.trim().is_empty() {
        lines.push(format!("PR URL: {}", ready.pr_url.trim()));
    }
    if !ready.base_branch.trim().is_empty() {
        lines.push(format!("Target branch: {}", ready.base_branch.trim()));
    }
    if !ready.head_branch.trim().is_empty() {
        lines.push(format!("Source branch: {}", ready.head_branch.trim()));
    }
    if let Some(ref ready_at) = ready.ready_at
        && !ready_at.trim().is_empty()
    {
        lines.push(format!("Ready for review at: {}", ready_at.trim()));
    }
    if lines.is_empty() {
        "Pull request marked ready for review.".to_string()
    } else {
        lines.join("\n")
    }
}

/// Renders PR ready-for-review placeholders into a ready-for-review sub-workflow template string.
pub fn render_pr_ready_for_review_placeholders(
    template: &str,
    ready: &crate::domains::workflows::PrReadyForReviewStepConfig,
) -> String {
    let pr_number = if ready.pr_number > 0 {
        ready.pr_number.to_string()
    } else {
        String::new()
    };
    template
        .replace("{pr_url}", ready.pr_url.trim())
        .replace("{pr_number}", &pr_number)
        .replace("{pr_title}", ready.pr_title.trim())
        .replace("{pr_body}", ready.pr_body.trim())
        .replace("{base_branch}", ready.base_branch.trim())
        .replace("{head_branch}", ready.head_branch.trim())
}

/// Formats human-readable entry-step logs for a `pr_action_failure` sub-workflow step.
pub fn format_pr_action_failure_context(
    af: &crate::domains::workflows::PrActionFailureStepConfig,
) -> String {
    let mut lines = Vec::new();
    if !af.workflow.trim().is_empty() {
        lines.push(format!("Workflow: {}", af.workflow.trim()));
    }
    if !af.workflow_path.trim().is_empty() {
        lines.push(format!("File: {}", af.workflow_path.trim()));
    }
    if !af.status.trim().is_empty() {
        lines.push(format!("Status: {}", af.status.trim()));
    }
    if !af.step.trim().is_empty() {
        lines.push(format!("Step: {}", af.step.trim()));
    }
    if let Some(ref url) = af.html_url
        && !url.trim().is_empty()
    {
        lines.push(format!("Run URL: {}", url.trim()));
    }
    if !af.logs.trim().is_empty() {
        lines.push(String::new());
        lines.push("Logs:".to_string());
        lines.push(af.logs.trim().to_string());
    }
    if lines.is_empty() {
        "GitHub Action workflow failed.".to_string()
    } else {
        lines.join("\n")
    }
}

/// Renders GitHub Action failure placeholders into an action-failure sub-workflow template string.
pub fn render_pr_action_failure_placeholders(
    template: &str,
    af: &crate::domains::workflows::PrActionFailureStepConfig,
) -> String {
    template
        .replace("{workflow}", af.workflow.trim())
        .replace("{status}", af.status.trim())
        .replace("{step}", af.step.trim())
        .replace("{logs}", af.logs.trim())
}

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_update_pr_description_prompts(
    custom_prompt: &str,
    task: &db::Task,
    blackboard: &Blackboard,
    scope: &BlackboardScope,
    pr_title: &str,
    existing_body: &str,
    base_branch: &str,
    head_branch: &str,
    commit_log: &str,
    branch_diff: &str,
) -> (&'static str, String) {
    let base_instruction = if custom_prompt.trim().is_empty() {
        DEFAULT_UPDATE_PR_DESCRIPTION_PROMPT
    } else {
        custom_prompt.trim()
    };
    let rendered_instruction = render_blackboard_placeholders(base_instruction, blackboard, scope);
    let issue_url = task.issue_url.as_deref().unwrap_or("");
    let existing = if existing_body.trim().is_empty() {
        "(empty)"
    } else {
        existing_body.trim()
    };
    let commits = if commit_log.trim().is_empty() {
        "(no commits ahead of base)"
    } else {
        commit_log.trim()
    };
    let diff = if branch_diff.trim().is_empty() {
        "(no diff ahead of base)"
    } else {
        branch_diff.trim()
    };

    let system_prompt = "You update GitHub Pull Request descriptions based on the current PR description, recent commits, and branch diff. Output ONLY the updated PR description in Markdown without surrounding code fences or commentary.";
    let user_prompt = format!(
        "Instructions: {rendered_instruction}\n\nIssue Key: {key}\nIssue URL: {url}\nIssue Title: {summary}\nIssue Description:\n{desc}\n\nPull Request Title: {pr_title}\nBranch: {head_branch} -> {base_branch}\n\nCurrent PR Description:\n```markdown\n{existing}\n```\n\nCommits ({base_branch}..HEAD):\n{commits}\n\nBranch Diff ({base_branch}...HEAD):\n```diff\n{diff}\n```\n\nOutput only the complete updated PR description in Markdown.",
        key = task.issue_key,
        url = issue_url,
        summary = task.issue_summary,
        desc = task.issue_description,
    );
    (system_prompt, user_prompt)
}

pub(crate) fn sanitize_pr_description_response(raw: &str) -> Result<String, String> {
    let cleaned = crate::domains::agents::strip_think_blocks(raw).trim();
    let unwrapped = if cleaned.starts_with("```") {
        let mut lines = cleaned.lines();
        let first = lines.next().unwrap_or("");
        let rest: Vec<&str> = lines.collect();
        if first.starts_with("```") && rest.last().is_some_and(|l| l.trim() == "```") {
            rest[..rest.len() - 1].join("\n")
        } else {
            cleaned.to_string()
        }
    } else {
        cleaned.to_string()
    };
    let trimmed = unwrapped.trim();
    if trimmed.is_empty() {
        return Err("AI returned an empty PR description.".to_string());
    }
    Ok(trimmed.to_string())
}

#[cfg(test)]
mod tests {
    use super::super::blackboard::{
        Blackboard, CodeReviewEventRecord, FailureEventRecord, ManualEventRecord,
        PrConflictEventRecord, PrMergedEventRecord, PrReadyForReviewEventRecord, StepRecord,
        TaskContext, WorkflowContext,
    };
    use super::super::test_fixtures::make_test_task;
    use super::{
        BlackboardScope, DEFAULT_COMMIT_SUMMARY_PROMPT, MAX_COMMIT_DESC_CHARS,
        build_commit_summary_user_prompt, extract_json_object_from_ai_response,
        render_agent_prompt, render_blackboard_placeholders, render_commit_message,
        render_pr_placeholders, render_slack_notification_message,
    };

    fn make_test_blackboard() -> Blackboard {
        let mut bb = Blackboard::new(
            WorkflowContext {
                project: "klingkrunk".to_string(),
                repository: "acme/web".to_string(),
                branch: "feat/SF-42-fix-login".to_string(),
                pr_url: "https://github.com/acme/web/pull/99".to_string(),
            },
            TaskContext {
                key: "SF-42".to_string(),
                title: "Fix login timeout".to_string(),
                description: "Detailed issue description".to_string(),
                url: "https://acme.atlassian.net/browse/SF-42".to_string(),
                additional_context: "Focus on OAuth retry edge cases.".to_string(),
            },
        );
        bb.write_path(
            "steps.implement_1",
            StepRecord {
                name: "Implement".to_string(),
                output: "Implemented retry logic".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.run_tests_1",
            StepRecord {
                name: "Run Tests".to_string(),
                output: "42 passed".to_string(),
            },
        )
        .unwrap();
        bb
    }

    #[test]
    fn test_render_blackboard_placeholders_resolves_workflow_task_and_steps() {
        let bb = make_test_blackboard();
        let tpl = concat!(
            "P={workflow.project}|R={workflow.repository}|B={workflow.branch}|PR={workflow.pr_url}\n",
            "K={task.key}|KL={task.key.lowercase}|T={task.title}|D={task.description}|U={task.url}|C={task.additional_context}\n",
            "S1={steps.implement_1.name}:{steps.implement_1.output}\n",
            "S2={steps.run_tests_1.name}:{steps.run_tests_1.output}"
        );
        let out = render_blackboard_placeholders(tpl, &bb, &BlackboardScope::Full);
        assert_eq!(
            out,
            concat!(
                "P=klingkrunk|R=acme/web|B=feat/SF-42-fix-login|PR=https://github.com/acme/web/pull/99\n",
                "K=SF-42|KL=sf-42|T=Fix login timeout|D=Detailed issue description|U=https://acme.atlassian.net/browse/SF-42|C=Focus on OAuth retry edge cases.\n",
                "S1=Implement:Implemented retry logic\n",
                "S2=Run Tests:42 passed"
            )
        );
    }

    #[test]
    fn test_render_blackboard_placeholders_resolves_task_key_lowercase_and_empty_key() {
        let mut bb = make_test_blackboard();
        bb.task.key = "XYZ-245".to_string();
        assert_eq!(
            render_blackboard_placeholders(
                "feat/{task.key.lowercase}-my-feature ({task.key})",
                &bb,
                &BlackboardScope::Full,
            ),
            "feat/xyz-245-my-feature (XYZ-245)"
        );

        let sub_scope = BlackboardScope::sub_workflow(["run_tests_1"]);
        assert_eq!(
            render_blackboard_placeholders("{task.key.lowercase}", &bb, &sub_scope),
            "xyz-245"
        );

        bb.task.key = String::new();
        assert_eq!(
            render_blackboard_placeholders(
                "prefix:{task.key.lowercase}:suffix",
                &bb,
                &BlackboardScope::Full,
            ),
            "prefix::suffix"
        );

        // Deserialized legacy TaskContext JSON without any lowercase field still resolves {task.key.lowercase}.
        let legacy_json = r#"{"workflow":{"project":"p","repository":"r","branch":"b","pr_url":""},"task":{"key":"ABC-9","title":"T","description":"","url":"","additional_context":""},"steps":{}}"#;
        let deserialized = Blackboard::from_json(legacy_json).unwrap();
        assert_eq!(
            render_blackboard_placeholders(
                "{task.key}/{task.key.lowercase}",
                &deserialized,
                &BlackboardScope::Full,
            ),
            "ABC-9/abc-9"
        );
    }

    #[test]
    fn test_render_blackboard_placeholders_restricts_sub_workflow_to_workflow_task_and_parent_steps()
     {
        let bb = make_test_blackboard();
        let scope = BlackboardScope::sub_workflow(["run_tests_1"]);
        let tpl = "Proj={workflow.project}|Key={task.key}|Parent={steps.run_tests_1.output}|Other={steps.implement_1.output}";
        let out = render_blackboard_placeholders(tpl, &bb, &scope);
        assert_eq!(
            out,
            "Proj=klingkrunk|Key=SF-42|Parent=42 passed|Other={steps.implement_1.output}"
        );

        let empty_parent_scope = BlackboardScope::sub_workflow(Vec::<String>::new());
        let out_empty = render_blackboard_placeholders(tpl, &bb, &empty_parent_scope);
        assert_eq!(
            out_empty,
            "Proj=klingkrunk|Key=SF-42|Parent={steps.run_tests_1.output}|Other={steps.implement_1.output}"
        );
    }

    #[test]
    fn test_render_blackboard_placeholders_skips_missing_legacy_and_malformed_paths() {
        let bb = make_test_blackboard();
        let tpl = concat!(
            "legacy={key}:{title} ",
            "missing={steps.missing_1.output}:{workflow.unknown}:{task.nope}:{other.field} ",
            "nonleaf={task}:{workflow}:{steps}:{steps.implement_1} ",
            "extra={task.key.extra}:{task.key.lowercase.extra}:{task.title.lowercase}:{task.key.}:{steps.implement_1.output.extra} ",
            "json={\"a\": 1} ",
            "nested={{task.key}} ",
            "unclosed={bad {task.key} ",
            "empty={}"
        );
        let out = render_blackboard_placeholders(tpl, &bb, &BlackboardScope::Full);
        assert_eq!(
            out,
            concat!(
                "legacy={key}:{title} ",
                "missing={steps.missing_1.output}:{workflow.unknown}:{task.nope}:{other.field} ",
                "nonleaf={task}:{workflow}:{steps}:{steps.implement_1} ",
                "extra={task.key.extra}:{task.key.lowercase.extra}:{task.title.lowercase}:{task.key.}:{steps.implement_1.output.extra} ",
                "json={\"a\": 1} ",
                "nested={SF-42} ",
                "unclosed={bad SF-42 ",
                "empty={}"
            )
        );
    }

    #[test]
    fn test_render_blackboard_placeholders_single_pass_no_double_expansion_and_unicode() {
        let mut bb = make_test_blackboard();
        bb.task.title = "Fix $1 \"quoted\" `cmd` 🚀 — café {task.key}".to_string();
        bb.task.description = "Line1\nLine2 {steps.implement_1.output}".to_string();

        let out = render_agent_prompt(
            "[{task.key}] {task.title}\n{task.description}",
            &bb,
            &BlackboardScope::Full,
        );
        assert_eq!(
            out,
            "[SF-42] Fix $1 \"quoted\" `cmd` 🚀 — café {task.key}\nLine1\nLine2 {steps.implement_1.output}"
        );
        assert_eq!(render_agent_prompt("", &bb, &BlackboardScope::Full), "");
    }

    #[test]
    fn test_extract_json_object_plain_and_fenced_variants() {
        let plain = extract_json_object_from_ai_response(r#"{"title":"feat: x","summary":"body"}"#)
            .unwrap();
        assert_eq!(plain["title"], "feat: x");
        assert_eq!(plain["summary"], "body");

        let empty = extract_json_object_from_ai_response("{}").unwrap();
        assert!(empty.as_object().unwrap().is_empty());

        let fenced_json =
            extract_json_object_from_ai_response("```json\n{\"title\":\"fenced\"}\n```").unwrap();
        assert_eq!(fenced_json["title"], "fenced");

        let fenced_bare =
            extract_json_object_from_ai_response("```\n{\"title\":\"bare\"}\n```").unwrap();
        assert_eq!(fenced_bare["title"], "bare");

        let inline_close =
            extract_json_object_from_ai_response("```json\n{\"title\":\"inline\"}```").unwrap();
        assert_eq!(inline_close["title"], "inline");
    }

    #[test]
    fn test_extract_json_object_prose_nested_braces_and_array_wrapping() {
        let nested = r#"Sure, here is the PR payload:
{"meta":{"nested":{"ok":true}},"title":"fix \"quoted {braces}\""}
Hope this helps!"#;
        let parsed = extract_json_object_from_ai_response(nested).unwrap();
        assert_eq!(parsed["meta"]["nested"]["ok"], true);
        assert_eq!(parsed["title"], "fix \"quoted {braces}\"");

        let prose_then_fence = "Here is the JSON:\n```json\n{\"title\":\"t\"}\n```";
        assert_eq!(
            extract_json_object_from_ai_response(prose_then_fence).unwrap()["title"],
            "t"
        );

        let arr = r#"[{"title":"t","summary":"s"}]"#;
        let arr_parsed = extract_json_object_from_ai_response(arr).unwrap();
        assert_eq!(arr_parsed["title"], "t");
        assert_eq!(arr_parsed["summary"], "s");
    }

    #[test]
    fn test_extract_json_object_invalid_unbalanced_and_brace_prose_return_err() {
        let invalid_cases = [
            "",
            "[1, 2]",
            "{\"title\":\"x\"",
            "} {",
            "{\"a\":1} {\"b\":2}",
            "See {key} for {\"title\":\"x\"}",
            "```json {\"title\":\"t\"}```",
        ];
        for case in invalid_cases {
            let err = extract_json_object_from_ai_response(case).unwrap_err();
            assert!(
                err.starts_with("AI response was not a valid JSON object:"),
                "unexpected err for {case:?}: {err}"
            );
            assert!(
                err.contains(&format!("response length: {} chars", case.chars().count())),
                "missing response length for {case:?}: {err}"
            );
        }
    }

    #[test]
    fn test_extract_json_object_strips_think_blocks_and_handles_multiline_and_trailing_prose() {
        let with_think_and_braces = "<think>\nDrafting {not: valid json}\n</think>\n{\"title\":\"feat: strip think\",\"summary\":\"ok\"}";
        let parsed = extract_json_object_from_ai_response(with_think_and_braces).unwrap();
        assert_eq!(parsed["title"], "feat: strip think");
        assert_eq!(parsed["summary"], "ok");

        let prefilled_think = "internal reasoning\n</think>\n```json\n{\"title\":\"feat: prefilled\",\"body\":\"done\"}\n```";
        let parsed = extract_json_object_from_ai_response(prefilled_think).unwrap();
        assert_eq!(parsed["title"], "feat: prefilled");
        assert_eq!(parsed["body"], "done");

        let unescaped_multiline = concat!(
            "Here is the PR JSON:\n```json\n{\n",
            "  \"title\": \"feat: handle multiline markdown\",\n",
            "  \"summary\": \"## Summary\n- Item 1\n- Item 2\tindented\r\n\n```rust\nlet x = { 1 };\n```\"\n",
            "}\n```\nHope this {helps}!"
        );
        let parsed = extract_json_object_from_ai_response(unescaped_multiline).unwrap();
        assert_eq!(parsed["title"], "feat: handle multiline markdown");
        assert_eq!(
            parsed["summary"],
            "## Summary\n- Item 1\n- Item 2\tindented\n\n```rust\nlet x = { 1 };\n```"
        );

        let raw_with_trailing_fence_and_prose =
            "```json\n{\"title\":\"feat: x\",\"body\":\"## Body\nLine 2\"}\n```\nDone! {extra}";
        let parsed =
            extract_json_object_from_ai_response(raw_with_trailing_fence_and_prose).unwrap();
        assert_eq!(parsed["title"], "feat: x");
        assert_eq!(parsed["body"], "## Body\nLine 2");

        let mentions_think_close = r#"{"title":"fix: handle </think> literal","summary":"ok"}"#;
        let parsed = extract_json_object_from_ai_response(mentions_think_close).unwrap();
        assert_eq!(parsed["title"], "fix: handle </think> literal");

        let mentions_think_pair = r#"{"title":"fix: strip <think>...</think> blocks","summary":"preserves <think>tag</think> in valid JSON"}"#;
        let parsed = extract_json_object_from_ai_response(mentions_think_pair).unwrap();
        assert_eq!(parsed["title"], "fix: strip <think>...</think> blocks");
        assert_eq!(
            parsed["summary"],
            "preserves <think>tag</think> in valid JSON"
        );

        let prefilled_think_with_braces = "Drafting {not: valid json}\n</think>\n{\"title\":\"feat: prefilled braces\",\"summary\":\"ok\"}";
        let parsed = extract_json_object_from_ai_response(prefilled_think_with_braces).unwrap();
        assert_eq!(parsed["title"], "feat: prefilled braces");
        assert_eq!(parsed["summary"], "ok");
    }

    #[test]
    fn test_extract_json_object_error_includes_parse_error_length_and_tail_preview() {
        let long_body = "x".repeat(1200);
        let truncated = format!(r#"{{"title":"feat: long","summary":"{long_body}"#);
        let err = extract_json_object_from_ai_response(&truncated).unwrap_err();
        assert!(err.starts_with("AI response was not a valid JSON object:"));
        assert!(err.contains("EOF while parsing"));
        assert!(err.contains(&format!(
            "response length: {} chars",
            truncated.chars().count()
        )));
        assert!(err.contains("...[truncated "));
        assert!(err.ends_with(&"x".repeat(500)));

        let bad_syntax = r#"{"title": unquoted}"#;
        let syntax_err = extract_json_object_from_ai_response(bad_syntax).unwrap_err();
        assert!(syntax_err.contains("expected value"));
        assert!(syntax_err.contains("response length: 19 chars"));
        assert!(syntax_err.contains(bad_syntax));
    }

    #[test]
    fn test_render_commit_message_substitutes_blackboard_and_ai_summary() {
        let mut bb = make_test_blackboard();
        let tpl = "{task.key}: {ai_summary}\n\n{task.title}\n{task.description}\n{task.url}\n{steps.implement_1.output}\nlegacy={key}";
        let rendered = render_commit_message(tpl, &bb, &BlackboardScope::Full, "add unit tests");
        assert_eq!(
            rendered,
            "SF-42: add unit tests\n\nFix login timeout\nDetailed issue description\nhttps://acme.atlassian.net/browse/SF-42\nImplemented retry logic\nlegacy={key}"
        );

        bb.task.url = String::new();
        let rendered_no_url =
            render_commit_message("{task.key}:{task.url}", &bb, &BlackboardScope::Full, "s");
        assert_eq!(rendered_no_url, "SF-42:");
    }

    #[test]
    fn test_build_commit_summary_user_prompt_default_and_truncation() {
        let mut task = make_test_task();
        task.issue_description = "é".repeat(1600);
        let bb = make_test_blackboard();

        for custom in [None, Some("   ")] {
            let out = build_commit_summary_user_prompt(
                custom,
                &task,
                &bb,
                &BlackboardScope::Full,
                "  ",
                "\n\t",
            );
            assert!(out.starts_with(DEFAULT_COMMIT_SUMMARY_PROMPT));
            assert!(out.contains("Issue: SF-42 - Fix login timeout"));
            assert!(!out.contains("Git Status:"));
            assert!(!out.contains("Git Diff:"));

            let desc_section = out.split("Issue Description:\n").nth(1).unwrap();
            assert_eq!(desc_section.chars().count(), MAX_COMMIT_DESC_CHARS);
        }
    }

    #[test]
    fn test_build_commit_summary_user_prompt_custom_template_and_git_sections() {
        let task = make_test_task();
        let bb = make_test_blackboard();
        let out = build_commit_summary_user_prompt(
            Some("  Summarize {task.key} / {workflow.branch}: {task.title}  "),
            &task,
            &bb,
            &BlackboardScope::Full,
            "  M src/main.rs\n ",
            " \n+let x = 1;\n ",
        );
        assert!(out.starts_with("Summarize SF-42 / feat/SF-42-fix-login: Fix login timeout"));
        assert!(out.contains("\n\nGit Status:\nM src/main.rs"));
        assert!(out.contains("\n\nGit Diff:\n+let x = 1;"));
    }

    #[test]
    fn test_render_pr_placeholders_substitutes_blackboard_and_generated_pr_fields() {
        let bb = make_test_blackboard();
        let tpl = "K={task.key};U={task.url};IT={task.title};ID={task.description};B={workflow.branch};S1={steps.implement_1.output};T={title};S={summary};L={issue_key}";
        let out = render_pr_placeholders(
            tpl,
            &bb,
            &BlackboardScope::Full,
            "feat: add PR",
            "Summary body",
        );
        assert_eq!(
            out,
            "K=SF-42;U=https://acme.atlassian.net/browse/SF-42;IT=Fix login timeout;ID=Detailed issue description;B=feat/SF-42-fix-login;S1=Implemented retry logic;T=feat: add PR;S=Summary body;L={issue_key}"
        );
    }

    #[test]
    fn test_render_slack_notification_message_renders_blackboard_placeholders() {
        let bb = make_test_blackboard();
        let tpl = "{task.title}|{task.key}|{workflow.branch}|{workflow.project}|{workflow.pr_url}|{steps.run_tests_1.name}|{steps.run_tests_1.output}|legacy={issue_key}";
        let out = render_slack_notification_message(tpl, &bb, &BlackboardScope::Full);
        assert_eq!(
            out,
            "Fix login timeout|SF-42|feat/SF-42-fix-login|klingkrunk|https://github.com/acme/web/pull/99|Run Tests|42 passed|legacy={issue_key}"
        );
    }

    #[test]
    fn test_build_and_sanitize_update_pr_description_prompts() {
        let task = make_test_task();
        let bb = make_test_blackboard();
        let (sys, user) = super::build_update_pr_description_prompts(
            "",
            &task,
            &bb,
            &BlackboardScope::Full,
            "Fix login timeout",
            "## Summary\nInitial PR",
            "main",
            "feat/login",
            "abc1234 fix: handle timeout",
            "src/auth.rs | 4 ++--\n+timeout_ms = 5000",
        );
        assert!(sys.contains("update GitHub Pull Request descriptions"));
        assert!(user.contains("## Summary\nInitial PR"));
        assert!(user.contains("abc1234 fix: handle timeout"));
        assert!(user.contains("+timeout_ms = 5000"));
        assert!(user.contains("feat/login -> main"));

        let sanitized = super::sanitize_pr_description_response(
            "<think>reasoning</think>\n```markdown\n## Summary\nUpdated PR body\n\n- Added timeout\n```",
        )
        .unwrap();
        assert_eq!(sanitized, "## Summary\nUpdated PR body\n\n- Added timeout");

        let plain = super::sanitize_pr_description_response("## Summary\nPlain body").unwrap();
        assert_eq!(plain, "## Summary\nPlain body");

        assert_eq!(
            super::sanitize_pr_description_response("<think>only thinking</think>   \n")
                .unwrap_err(),
            "AI returned an empty PR description."
        );
    }

    #[test]
    fn test_render_script_output_placeholders_replaces_output_and_preserves_other_tokens() {
        let out = super::render_script_output_placeholders(
            "Error in {key}:\n{script_output}\nAgain:\n{script_output}",
            "error[E0308]: mismatched types\nexpected `{title}`, found `()`",
        );
        assert_eq!(
            out,
            "Error in {key}:\nerror[E0308]: mismatched types\nexpected `{title}`, found `()`\nAgain:\nerror[E0308]: mismatched types\nexpected `{title}`, found `()`"
        );
        assert_eq!(super::render_script_output_placeholders("", "err"), "");
        assert_eq!(
            super::render_script_output_placeholders("Fix {script_output}", ""),
            "Fix "
        );
        assert_eq!(
            super::render_script_output_placeholders("Static prompt", "err"),
            "Static prompt"
        );
    }

    #[test]
    fn test_render_pr_conflict_placeholders_formats_target_branch_and_pr_metadata() {
        let conflict = crate::domains::workflows::PrConflictStepConfig {
            parent_step_key: "workflow_step_1".to_string(),
            conflict_run_id: 2,
            head_sha: "abc123def456".to_string(),
            base_branch: "release/v2".to_string(),
            head_branch: "feat/login".to_string(),
            pr_url: "https://github.com/acme/web/pull/42".to_string(),
            pr_number: 42,
            pr_title: "Add SSO login".to_string(),
            pr_body: "Implements OAuth2 SSO flow.".to_string(),
            detected_at: None,
        };

        let rendered = super::render_pr_conflict_placeholders(
            "Resolve conflicts:\n{conflict_context}",
            &conflict,
        );
        assert!(rendered.contains("Target branch: release/v2"));
        assert!(rendered.contains("Source branch: feat/login"));
        assert!(rendered.contains("Head commit: abc123def456"));
        assert!(rendered.contains("Pull request: #42 - Add SSO login"));
        assert!(rendered.contains("PR URL: https://github.com/acme/web/pull/42"));
        assert!(rendered.contains("PR description:\nImplements OAuth2 SSO flow."));

        assert_eq!(
            super::render_pr_conflict_placeholders("No placeholder", &conflict),
            "No placeholder"
        );
    }

    #[test]
    fn test_render_blackboard_placeholders_resolves_pr_event_fields_and_respects_sub_workflow_scope()
     {
        let mut bb = make_test_blackboard();
        bb.write_path(
            "steps.create_pull_request_1",
            StepRecord {
                name: "Create Pull Request".to_string(),
                output: "https://github.com/acme/web/pull/99".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.pr_conflict_event_1",
            PrConflictEventRecord {
                target_branch: "main".to_string(),
                status: "Target branch: main\n\nConflicting files:\n- src/auth.rs".to_string(),
            },
        )
        .unwrap();
        bb.write_path("steps.pr_merged_event_1", PrMergedEventRecord::default())
            .unwrap();
        bb.write_path(
            "steps.code_review_event_1",
            CodeReviewEventRecord {
                output: "Review summary by @alice:\nPlease add tests".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.code_review_event_2",
            CodeReviewEventRecord {
                output: "Review summary by @bob:\nLGTM".to_string(),
            },
        )
        .unwrap();

        let full_tpl = concat!(
            "Target={steps.pr_conflict_event_1.target_branch}\n",
            "Status={steps.pr_conflict_event_1.status}\n",
            "Review={steps.code_review_event_1.output}\n",
            "MergedMissing={steps.pr_merged_event_1.output}\n",
            "ConflictMissing={steps.pr_conflict_event_1.output}\n",
            "ReviewMissingName={steps.code_review_event_1.name}"
        );
        let full_out = render_blackboard_placeholders(full_tpl, &bb, &BlackboardScope::Full);
        assert_eq!(
            full_out,
            concat!(
                "Target=main\n",
                "Status=Target branch: main\n\nConflicting files:\n- src/auth.rs\n",
                "Review=Review summary by @alice:\nPlease add tests\n",
                "MergedMissing={steps.pr_merged_event_1.output}\n",
                "ConflictMissing={steps.pr_conflict_event_1.output}\n",
                "ReviewMissingName={steps.code_review_event_1.name}"
            )
        );

        let conflict_scope =
            BlackboardScope::sub_workflow(["create_pull_request_1", "pr_conflict_event_1"]);
        let conflict_tpl = "{workflow.pr_url}|{task.key}|{steps.create_pull_request_1.output}|{steps.pr_conflict_event_1.target_branch}|{steps.pr_conflict_event_1.status}|{steps.code_review_event_1.output}|{steps.implement_1.output}";
        assert_eq!(
            render_blackboard_placeholders(conflict_tpl, &bb, &conflict_scope),
            "https://github.com/acme/web/pull/99|SF-42|https://github.com/acme/web/pull/99|main|Target branch: main\n\nConflicting files:\n- src/auth.rs|{steps.code_review_event_1.output}|{steps.implement_1.output}"
        );

        let review_scope =
            BlackboardScope::sub_workflow(["create_pull_request_1", "code_review_event_1"]);
        let review_tpl = "{steps.create_pull_request_1.name}|{steps.code_review_event_1.output}|{steps.code_review_event_2.output}";
        assert_eq!(
            render_blackboard_placeholders(review_tpl, &bb, &review_scope),
            "Create Pull Request|Review summary by @alice:\nPlease add tests|{steps.code_review_event_2.output}"
        );
    }

    #[test]
    fn test_render_blackboard_placeholders_resolves_unnumbered_event_paths_in_sub_workflow_scope() {
        let mut bb = make_test_blackboard();
        bb.write_path(
            "steps.create_pull_request_1",
            StepRecord {
                name: "Create Pull Request".to_string(),
                output: "https://github.com/acme/web/pull/99".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.code_review_event_1",
            CodeReviewEventRecord {
                output: "Review 1".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.code_review_event_2",
            CodeReviewEventRecord {
                output: "Review 2".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.pr_conflict_event_1",
            PrConflictEventRecord {
                target_branch: "main".to_string(),
                status: "Conflict on src/lib.rs".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.pr_merged_event_1",
            PrMergedEventRecord {
                source_branch: "feat/SF-42-fix-login".to_string(),
                target_branch: "main".to_string(),
                pr_title: "Fix login timeout".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.pr_ready_for_review_event_1",
            PrReadyForReviewEventRecord {
                source_branch: "feat/SF-42-fix-login".to_string(),
                target_branch: "main".to_string(),
                pr_title: "Fix login timeout".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.manual_event_1",
            ManualEventRecord {
                prompt: "Add regression test".to_string(),
            },
        )
        .unwrap();
        bb.write_path(
            "steps.failure_event_1",
            FailureEventRecord {
                output: "cargo test failed: exit 101".to_string(),
            },
        )
        .unwrap();

        // Main workflow scope does NOT alias unnumbered event keys, while numbered keys resolve.
        assert_eq!(
            render_blackboard_placeholders(
                "{steps.code_review_event.output}|{steps.code_review_event_2.output}",
                &bb,
                &BlackboardScope::Full
            ),
            "{steps.code_review_event.output}|Review 2"
        );

        // Review sub-workflow resolves unnumbered + matching numbered, rejects wrong event & regular unnumbered step.
        let review_scope =
            BlackboardScope::sub_workflow(["create_pull_request_1", "code_review_event_2"]);
        assert_eq!(
            render_blackboard_placeholders(
                "{steps.code_review_event.output}|{steps.code_review_event_2.output}|{steps.code_review_event_1.output}|{steps.pr_conflict_event.status}|{steps.implement.output}",
                &bb,
                &review_scope
            ),
            "Review 2|Review 2|{steps.code_review_event_1.output}|{steps.pr_conflict_event.status}|{steps.implement.output}"
        );

        let conflict_scope =
            BlackboardScope::sub_workflow(["create_pull_request_1", "pr_conflict_event_1"]);
        assert_eq!(
            render_blackboard_placeholders(
                "{steps.pr_conflict_event.target_branch}|{steps.pr_conflict_event.status}",
                &bb,
                &conflict_scope
            ),
            "main|Conflict on src/lib.rs"
        );

        let merged_scope =
            BlackboardScope::sub_workflow(["create_pull_request_1", "pr_merged_event_1"]);
        assert_eq!(
            render_blackboard_placeholders(
                "{steps.pr_merged_event.source_branch}|{steps.pr_merged_event.target_branch}|{steps.pr_merged_event.pr_title}",
                &bb,
                &merged_scope
            ),
            "feat/SF-42-fix-login|main|Fix login timeout"
        );

        let ready_scope =
            BlackboardScope::sub_workflow(["create_pull_request_1", "pr_ready_for_review_event_1"]);
        assert_eq!(
            render_blackboard_placeholders(
                "{steps.pr_ready_for_review_event.source_branch}|{steps.pr_ready_for_review_event.target_branch}|{steps.pr_ready_for_review_event.pr_title}",
                &bb,
                &ready_scope
            ),
            "feat/SF-42-fix-login|main|Fix login timeout"
        );

        let manual_scope =
            BlackboardScope::sub_workflow(["create_pull_request_1", "manual_event_1"]);
        assert_eq!(
            render_blackboard_placeholders("{steps.manual_event.prompt}", &bb, &manual_scope),
            "Add regression test"
        );

        let failure_scope = BlackboardScope::sub_workflow(["run_tests_1", "failure_event_1"]);
        assert_eq!(
            render_blackboard_placeholders("{steps.failure_event.output}", &bb, &failure_scope),
            "cargo test failed: exit 101"
        );
    }
}
