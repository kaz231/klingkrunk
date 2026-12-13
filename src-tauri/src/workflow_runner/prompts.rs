use crate::db;

pub(crate) const DEFAULT_COMMIT_SUMMARY_PROMPT: &str = "Write a concise, single-line conventional commit summary describing the changes below. Output only the summary line, without quotes or markdown.";
pub(crate) const ADDITIONAL_CONTEXT_PLACEHOLDER: &str = "{additional_context}";
pub const MANUAL_PROMPT_PLACEHOLDER: &str = "{prompt}";
pub const SCRIPT_OUTPUT_PLACEHOLDER: &str = "{script_output}";
pub const CONFLICT_CONTEXT_PLACEHOLDER: &str = "{conflict_context}";
pub(crate) const DEFAULT_ADDITIONAL_CONTEXT: &str = "None";
pub(crate) const MAX_COMMIT_DIFF_CHARS: usize = 8000;
pub(crate) const MAX_PR_UPDATE_DIFF_CHARS: usize = 12000;
pub(crate) const MAX_COMMIT_DESC_CHARS: usize = 1500;
pub(crate) const DEFAULT_UPDATE_PR_DESCRIPTION_PROMPT: &str = "Update the existing pull request description to accurately reflect all recent commits and code changes on this branch while preserving existing structure, issue links, and relevant sections.";

fn resolve_additional_context(task: &db::Task) -> &str {
    crate::text::trim_non_empty_str(task.additional_context.as_deref())
        .unwrap_or(DEFAULT_ADDITIONAL_CONTEXT)
}

/// Renders task placeholders (`{key}`, `{title}`, `{description}`, `{url}`, `{additional_context}`) into a prompt.
pub fn render_agent_prompt(template: &str, task: &db::Task) -> String {
    template
        .replace("{key}", &task.issue_key)
        .replace("{title}", &task.issue_summary)
        .replace("{description}", &task.issue_description)
        .replace("{url}", task.issue_url.as_deref().unwrap_or(""))
        .replace(
            ADDITIONAL_CONTEXT_PLACEHOLDER,
            resolve_additional_context(task),
        )
}

pub(crate) fn render_commit_message(template: &str, task: &db::Task, ai_summary: &str) -> String {
    template
        .replace("{issue_key}", &task.issue_key)
        .replace("{key}", &task.issue_key)
        .replace("{ai_summary}", ai_summary)
        .replace("{title}", &task.issue_summary)
        .replace("{description}", &task.issue_description)
        .replace("{url}", task.issue_url.as_deref().unwrap_or(""))
        .replace(
            ADDITIONAL_CONTEXT_PLACEHOLDER,
            resolve_additional_context(task),
        )
}

pub(crate) fn build_commit_summary_user_prompt(
    custom_prompt: Option<&str>,
    task: &db::Task,
    git_status: &str,
    git_diff: &str,
) -> String {
    let base_prompt = custom_prompt
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_COMMIT_SUMMARY_PROMPT);
    let rendered_instruction =
        render_agent_prompt(base_prompt, task).replace("{issue_key}", &task.issue_key);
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
            return crate::llm::strip_think_blocks(&out).to_string();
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
    task: &db::Task,
    title: &str,
    summary: &str,
) -> String {
    let issue_url = task.issue_url.as_deref().unwrap_or("");
    template
        .replace("{issue_key}", &task.issue_key)
        .replace("{issue_url}", issue_url)
        .replace("{issue_title}", &task.issue_summary)
        .replace("{issue_description}", &task.issue_description)
        .replace("{key}", &task.issue_key)
        .replace("{url}", issue_url)
        .replace("{description}", &task.issue_description)
        .replace(
            ADDITIONAL_CONTEXT_PLACEHOLDER,
            resolve_additional_context(task),
        )
        .replace("{title}", title)
        .replace("{summary}", summary)
}

pub(crate) fn render_slack_notification_message(
    template: &str,
    task: &db::Task,
    step_label: &str,
    step_type: &str,
    step_status: &str,
    step_output: &str,
) -> String {
    let trimmed_output = step_output.trim();
    let output_excerpt = if trimmed_output.chars().count() > 800 {
        let tail: String = trimmed_output
            .chars()
            .rev()
            .take(800)
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect();
        format!("…{tail}")
    } else {
        trimmed_output.to_string()
    };

    template
        .replace("{task_title}", &task.issue_summary)
        .replace("{issue_key}", &task.issue_key)
        .replace("{branch}", &task.worktree_name)
        .replace("{project_name}", &task.project_name)
        .replace("{pr_url}", task.pr_url.as_deref().unwrap_or(""))
        .replace(
            ADDITIONAL_CONTEXT_PLACEHOLDER,
            resolve_additional_context(task),
        )
        .replace("{step_label}", step_label)
        .replace("{step_type}", step_type)
        .replace("{step_status}", step_status)
        .replace("{step_output}", &output_excerpt)
}

/// Formats a PR review and its inline comments as readable markdown for logs and prompt placeholders.
pub fn format_pr_review_comments_markdown(
    review: &crate::workflow_spec::PrReviewStepConfig,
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
    review: &crate::workflow_spec::PrReviewStepConfig,
) -> String {
    let comments_md = format_pr_review_comments_markdown(review);
    let review_type_label = crate::workflow_spec::format_review_type_label(&review.review_type);
    template
        .replace("{review_type}", review_type_label)
        .replace("{review_author}", &review.reviewer_login)
        .replace("{review_body}", review.review_body.trim())
        .replace("{review_comments}", &comments_md)
        .replace("{review_comment_count}", &review.comment_count.to_string())
        .replace("{review_url}", review.html_url.as_deref().unwrap_or(""))
}

/// Renders the manual sub-workflow `{prompt}` placeholder into a template string.
pub fn render_manual_prompt_placeholders(template: &str, prompt: &str) -> String {
    template.replace(MANUAL_PROMPT_PLACEHOLDER, prompt)
}

/// Renders the failure sub-workflow `{script_output}` placeholder into a template string.
pub fn render_script_output_placeholders(template: &str, script_output: &str) -> String {
    template.replace(SCRIPT_OUTPUT_PLACEHOLDER, script_output)
}

/// Formats target branch and PR metadata as readable context for logs and `{conflict_context}`.
pub fn format_pr_conflict_context(conflict: &crate::workflow_spec::PrConflictStepConfig) -> String {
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

/// Renders the conflict sub-workflow `{conflict_context}` placeholder into a template string.
pub fn render_pr_conflict_placeholders(
    template: &str,
    conflict: &crate::workflow_spec::PrConflictStepConfig,
) -> String {
    if !template.contains(CONFLICT_CONTEXT_PLACEHOLDER) {
        return template.to_string();
    }
    let context = format_pr_conflict_context(conflict);
    template.replace(CONFLICT_CONTEXT_PLACEHOLDER, &context)
}

/// Formats PR merge metadata into a readable log summary for the `pr_merged` timeline entry step.
pub fn format_pr_merged_context(merged: &crate::workflow_spec::PrMergedStepConfig) -> String {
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
    merged: &crate::workflow_spec::PrMergedStepConfig,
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

#[allow(clippy::too_many_arguments)]
pub(crate) fn build_update_pr_description_prompts(
    custom_prompt: &str,
    task: &db::Task,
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
    let rendered_instruction =
        render_agent_prompt(base_instruction, task).replace("{issue_key}", &task.issue_key);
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
    let cleaned = crate::llm::strip_think_blocks(raw).trim();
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
    use super::super::test_fixtures::make_test_task;
    use super::{
        DEFAULT_COMMIT_SUMMARY_PROMPT, MAX_COMMIT_DESC_CHARS, build_commit_summary_user_prompt,
        extract_json_object_from_ai_response, render_agent_prompt, render_commit_message,
        render_pr_placeholders, render_slack_notification_message,
    };

    #[test]
    fn test_render_agent_prompt_replaces_all_placeholders_and_repeats() {
        let task = make_test_task();
        let tpl = "Key={key} again={key} | Title={title} | Desc={description} | URL={url} | Unknown={issue_key}:{unknown}";
        let out = render_agent_prompt(tpl, &task);
        assert_eq!(
            out,
            "Key=SF-42 again=SF-42 | Title=Fix login timeout | Desc=Detailed issue description | URL=https://acme.atlassian.net/browse/SF-42 | Unknown={issue_key}:{unknown}"
        );
    }

    #[test]
    fn test_render_agent_prompt_missing_url_and_empty_fields() {
        let mut task = make_test_task();
        task.issue_url = None;
        task.issue_description = String::new();

        assert_eq!(render_agent_prompt("", &task), "");
        assert_eq!(
            render_agent_prompt("{key}:{description}:{url}", &task),
            "SF-42::"
        );
    }

    #[test]
    fn test_render_agent_prompt_preserves_special_chars_and_unicode() {
        let mut task = make_test_task();
        task.issue_summary = "Fix $1 \"quoted\" `cmd` 🚀 — café".to_string();
        task.issue_description = "Line1\nLine2 {unmatched}".to_string();

        let out = render_agent_prompt("[{key}] {title}\n{description}", &task);
        assert_eq!(
            out,
            "[SF-42] Fix $1 \"quoted\" `cmd` 🚀 — café\nLine1\nLine2 {unmatched}"
        );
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
    fn test_render_commit_message_substitutes_all_tokens_and_none_url() {
        let mut task = make_test_task();
        let tpl = "{issue_key} ({key}): {ai_summary}\n\n{title}\n{description}\n{url}";
        let rendered = render_commit_message(tpl, &task, "add unit tests");
        assert_eq!(
            rendered,
            "SF-42 (SF-42): add unit tests\n\nFix login timeout\nDetailed issue description\nhttps://acme.atlassian.net/browse/SF-42"
        );

        task.issue_url = None;
        let rendered_no_url = render_commit_message(tpl, &task, "add unit tests");
        assert_eq!(
            rendered_no_url,
            "SF-42 (SF-42): add unit tests\n\nFix login timeout\nDetailed issue description\n"
        );
    }

    #[test]
    fn test_build_commit_summary_user_prompt_default_and_truncation() {
        let mut task = make_test_task();
        task.issue_description = "é".repeat(1600);

        for custom in [None, Some("   ")] {
            let out = build_commit_summary_user_prompt(custom, &task, "  ", "\n\t");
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
        let out = build_commit_summary_user_prompt(
            Some("  Summarize {issue_key} / {key}: {title}  "),
            &task,
            "  M src/main.rs\n ",
            " \n+let x = 1;\n ",
        );
        assert!(out.starts_with("Summarize SF-42 / SF-42: Fix login timeout"));
        assert!(out.contains("\n\nGit Status:\nM src/main.rs"));
        assert!(out.contains("\n\nGit Diff:\n+let x = 1;"));
    }

    #[test]
    fn test_render_pr_placeholders_substitutes_all_nine_tokens() {
        let task = make_test_task();
        let tpl = "IK={issue_key};K={key};IU={issue_url};U={url};IT={issue_title};ID={issue_description};D={description};T={title};S={summary}";
        let out = render_pr_placeholders(tpl, &task, "feat: add PR", "Summary body");
        assert_eq!(
            out,
            "IK=SF-42;K=SF-42;IU=https://acme.atlassian.net/browse/SF-42;U=https://acme.atlassian.net/browse/SF-42;IT=Fix login timeout;ID=Detailed issue description;D=Detailed issue description;T=feat: add PR;S=Summary body"
        );
    }

    #[test]
    fn test_render_pr_placeholders_handles_none_url_empty_summary_and_unknown_tokens() {
        let mut task = make_test_task();
        task.issue_url = None;
        let tpl =
            "url={issue_url}|{url};sum={summary};unk={branch},{commits},{diff};special=$1 %s \"q\"";
        let out = render_pr_placeholders(tpl, &task, "PR title", "");
        assert_eq!(
            out,
            "url=|;sum=;unk={branch},{commits},{diff};special=$1 %s \"q\""
        );
    }

    #[test]
    fn test_render_pr_placeholders_sequential_order_expands_embedded_tokens() {
        let mut task = make_test_task();
        task.issue_description = "See {title} and {summary}".to_string();
        let out = render_pr_placeholders("{issue_description}", &task, "My PR", "Details");
        assert_eq!(out, "See My PR and Details");
    }

    #[test]
    fn test_render_slack_notification_message_renders_all_nine_placeholders() {
        let mut task = make_test_task();
        let tpl = "{task_title}|{issue_key}|{branch}|{project_name}|{pr_url}|{step_label}|{step_type}|{step_status}|{step_output}";
        let out = render_slack_notification_message(
            tpl,
            &task,
            "Run Tests",
            "js_script",
            "completed",
            "All passed",
        );
        assert_eq!(
            out,
            "Fix login timeout|SF-42|feat/SF-42-fix-login|klingkrunk|https://github.com/acme/web/pull/99|Run Tests|js_script|completed|All passed"
        );

        task.pr_url = None;
        let out_no_pr =
            render_slack_notification_message("{pr_url}", &task, "L", "script", "ok", "out");
        assert_eq!(out_no_pr, "");
    }

    #[test]
    fn test_render_slack_notification_message_trimming_and_exact_800_char_boundary() {
        let task = make_test_task();
        let exact_800 = format!("  \n{}\t\n", "a".repeat(800));
        let out_800 = render_slack_notification_message(
            "{step_output}",
            &task,
            "L",
            "script",
            "ok",
            &exact_800,
        );
        assert_eq!(out_800, "a".repeat(800));
        assert!(!out_800.starts_with('…'));

        let over_800 = format!("x{}", "y".repeat(800));
        let out_801 = render_slack_notification_message(
            "{step_output}",
            &task,
            "L",
            "script",
            "ok",
            &over_800,
        );
        assert_eq!(out_801.chars().count(), 801);
        assert!(out_801.starts_with('…'));
        assert_eq!(&out_801['…'.len_utf8()..], "y".repeat(800));
    }

    #[test]
    fn test_render_slack_notification_message_utf8_multibyte_boundary_no_panic() {
        let task = make_test_task();
        let prefix = "🚀中é—🚀";
        let tail: String = (0..800)
            .map(|i| match i % 3 {
                0 => '🚀',
                1 => '中',
                _ => 'é',
            })
            .collect();
        let input = format!("{prefix}{tail}");
        assert_eq!(input.chars().count(), 805);

        let out =
            render_slack_notification_message("{step_output}", &task, "L", "script", "ok", &input);
        assert_eq!(out.chars().count(), 801);
        assert_eq!(out, format!("…{tail}"));
    }

    #[test]
    fn test_render_slack_notification_message_mixed_ascii_and_multibyte_tail_boundary() {
        let task = make_test_task();
        let input = format!("{}🚀{}", "a".repeat(10), "b".repeat(799));
        assert_eq!(input.chars().count(), 810);

        let out =
            render_slack_notification_message("{step_output}", &task, "L", "script", "ok", &input);
        assert_eq!(out.chars().count(), 801);
        assert_eq!(out, format!("…🚀{}", "b".repeat(799)));
    }

    #[test]
    fn test_render_agent_prompt_additional_context_custom_empty_and_none() {
        let mut task = make_test_task();
        let tpl = "Key={key}\nAdditional context:\n{additional_context}";

        task.additional_context = None;
        assert_eq!(
            render_agent_prompt(tpl, &task),
            "Key=SF-42\nAdditional context:\nNone"
        );

        task.additional_context = Some(String::new());
        assert_eq!(
            render_agent_prompt(tpl, &task),
            "Key=SF-42\nAdditional context:\nNone"
        );

        task.additional_context = Some("   \n\t  ".to_string());
        assert_eq!(
            render_agent_prompt(tpl, &task),
            "Key=SF-42\nAdditional context:\nNone"
        );

        task.additional_context =
            Some("  Focus on OAuth retry edge cases.\nKeep API stable.  ".to_string());
        assert_eq!(
            render_agent_prompt(tpl, &task),
            "Key=SF-42\nAdditional context:\nFocus on OAuth retry edge cases.\nKeep API stable."
        );
    }

    #[test]
    fn test_other_task_prompt_templates_render_additional_context() {
        let mut task = make_test_task();

        task.additional_context = Some("Use feature flag v2".to_string());
        assert_eq!(
            render_commit_message(
                "{key}: {ai_summary}\nCtx: {additional_context}",
                &task,
                "add flag"
            ),
            "SF-42: add flag\nCtx: Use feature flag v2"
        );
        assert_eq!(
            render_pr_placeholders(
                "## {title}\nContext: {additional_context}\n{summary}",
                &task,
                "PR",
                "Body"
            ),
            "## PR\nContext: Use feature flag v2\nBody"
        );
        assert_eq!(
            render_slack_notification_message(
                "{issue_key} ({additional_context}): {step_status}",
                &task,
                "Build",
                "script",
                "completed",
                "ok"
            ),
            "SF-42 (Use feature flag v2): completed"
        );
        let summary_prompt = build_commit_summary_user_prompt(
            Some("Summarize {key} (context: {additional_context})"),
            &task,
            "",
            "",
        );
        assert!(summary_prompt.starts_with("Summarize SF-42 (context: Use feature flag v2)"));

        for empty_ctx in [None, Some(String::new()), Some("  \t ".to_string())] {
            task.additional_context = empty_ctx;
            assert_eq!(
                render_commit_message("{additional_context}", &task, "s"),
                "None"
            );
            assert_eq!(
                render_pr_placeholders("{additional_context}", &task, "t", "s"),
                "None"
            );
            assert_eq!(
                render_slack_notification_message(
                    "{additional_context}",
                    &task,
                    "L",
                    "script",
                    "ok",
                    "out"
                ),
                "None"
            );
            let fallback_summary = build_commit_summary_user_prompt(
                Some("Context={additional_context}"),
                &task,
                "",
                "",
            );
            assert!(fallback_summary.starts_with("Context=None"));
        }
    }

    #[test]
    fn test_render_manual_prompt_placeholders_replaces_all_occurrences_and_preserves_others() {
        let out = super::render_manual_prompt_placeholders(
            "Task {key}: {prompt}\nRepeat: {prompt}",
            "Add unit tests for {title} edge cases",
        );
        assert_eq!(
            out,
            "Task {key}: Add unit tests for {title} edge cases\nRepeat: Add unit tests for {title} edge cases"
        );
        assert_eq!(super::render_manual_prompt_placeholders("", "hello"), "");
        assert_eq!(
            super::render_manual_prompt_placeholders("No placeholder", "hello"),
            "No placeholder"
        );
    }

    #[test]
    fn test_build_and_sanitize_update_pr_description_prompts() {
        let task = make_test_task();
        let (sys, user) = super::build_update_pr_description_prompts(
            "",
            &task,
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
        let conflict = crate::workflow_spec::PrConflictStepConfig {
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
}
