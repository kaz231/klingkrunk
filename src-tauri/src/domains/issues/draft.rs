use super::specs_repository::{IssueHosting, IssueSpec};
use crate::domains::agents::{
    AiAgentProgressEvent, AiAgentRunRequest, AiAgentService, CANCELLED_ERROR,
};
use crate::paths::relative_path_segments;
use crate::text::{trim_non_empty, truncate_preview};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

pub const ISSUE_DRAFT_PROGRESS_EVENT: &str = "issue-draft-progress";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SubtaskDraft {
    pub title: String,
    pub description: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct FailedSubtaskCreation {
    pub index: usize,
    pub title: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DraftMentionedFile {
    pub name: String,
    pub path: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lines: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GeneratedIssueDraft {
    pub title: String,
    pub description: String,
    #[serde(default)]
    pub subtasks: Vec<SubtaskDraft>,
    #[serde(default)]
    pub files: Vec<DraftMentionedFile>,
}

#[derive(Debug, Clone)]
pub struct IssueDraftRequest {
    pub request_id: String,
    pub spec: IssueSpec,
    pub user_description: String,
    pub previous_draft: Option<GeneratedIssueDraft>,
    pub feedback: Option<String>,
}

/// Builds the issue-draft prompt combining spec instructions, target metadata,
/// user task description, and optional regeneration feedback.
pub fn build_issue_draft_prompt(req: &IssueDraftRequest) -> String {
    let spec = &req.spec;
    let hosting_label = spec.hosting().map_or(
        IssueHosting::Github.display_name(),
        IssueHosting::display_name,
    );

    let mut lines = Vec::new();
    lines.push(format!(
        "You are drafting a {hosting_label} issue for the project \"{}\".",
        spec.project_name
    ));
    lines.push(
        "You have read-only access to the project repository in the current working directory. Inspect relevant files and run read-only scripts or commands (such as version checks or inspection tools) if helpful to make the issue accurate and concrete — DO NOT modify any files or perform write operations."
            .to_string(),
    );
    lines.push(String::new());

    lines.push("## Target Issue Metadata".to_string());
    lines.push(format!("- Issue Hosting: {hosting_label}"));
    if spec.is_jira_issue() {
        if let Some(proj) = spec.jira_project_key.as_deref() {
            lines.push(format!("- Jira Project: {proj}"));
        }
        if let Some(issue_type) = spec.jira_issue_type.as_deref() {
            lines.push(format!("- Jira Issue Type: {issue_type}"));
        }
    } else if let Some(repo) = spec.github_repo.as_deref() {
        lines.push(format!("- GitHub Repository: {repo}"));
    }
    if !spec.labels.is_empty() {
        lines.push(format!("- Labels: {}", spec.labels.join(", ")));
    }
    lines.push(String::new());

    if !spec.title_spec.trim().is_empty() {
        lines.push("## Title Specification".to_string());
        lines.push(spec.title_spec.trim().to_string());
        lines.push(String::new());
    }

    if !spec.description_spec.trim().is_empty() {
        lines.push("## Description Specification".to_string());
        lines.push(spec.description_spec.trim().to_string());
        lines.push(String::new());
    }

    if spec.split_subtasks && !spec.split_prompt.trim().is_empty() {
        lines.push("## Sub-task Split Instructions".to_string());
        lines.push(spec.split_prompt.trim().to_string());
        lines.push(String::new());
    }

    lines.push("## User Task Description".to_string());
    lines.push(req.user_description.trim().to_string());
    lines.push(String::new());

    if let Some(prev) = &req.previous_draft {
        lines.push("## Previous Draft".to_string());
        lines.push(format!("Title: {}", prev.title));
        lines.push("Description:".to_string());
        lines.push(prev.description.clone());
        if !prev.subtasks.is_empty() {
            lines.push("Sub-tasks:".to_string());
            for (idx, sub) in prev.subtasks.iter().enumerate() {
                lines.push(format!("{}. {}", idx + 1, sub.title));
                if !sub.description.trim().is_empty() {
                    lines.push(sub.description.clone());
                }
            }
        }
        if !prev.files.is_empty() {
            lines.push("Mentioned files:".to_string());
            for file in &prev.files {
                match file.lines.as_deref() {
                    Some(file_lines) => {
                        lines.push(format!(
                            "- {} ({}, lines {})",
                            file.name, file.path, file_lines
                        ));
                    }
                    None => {
                        lines.push(format!("- {} ({})", file.name, file.path));
                    }
                }
            }
        }
        lines.push(String::new());
    }

    if let Some(feedback) = trim_non_empty(req.feedback.as_deref()) {
        lines.push("## Requested Revisions / Feedback".to_string());
        lines.push(feedback);
        lines.push(String::new());
    }

    lines.push("## Output Format".to_string());
    if spec.split_subtasks {
        lines.push(
            "Respond with ONLY a valid JSON object (no surrounding prose) representing the main story, a non-empty list of sub-tasks, and \"files\" (all repository files mentioned anywhere in the draft; omit \"lines\" or set it to null when no specific lines are referenced):"
                .to_string(),
        );
        lines.push(
            "{\"title\": \"<main story title>\", \"description\": \"<markdown main story description>\", \"subtasks\": [{\"title\": \"<sub-task title>\", \"description\": \"<markdown sub-task description>\"}], \"files\": [{\"name\": \"<filename.ext>\", \"path\": \"<project-relative path>\", \"lines\": \"<optional line or range, e.g. 42 or 42-58>\"}]}"
                .to_string(),
        );
    } else {
        lines.push(
            "Respond with ONLY a valid JSON object (no surrounding prose) with \"title\", \"description\", and \"files\" (all repository files mentioned in the draft; omit \"lines\" or set it to null when no specific lines are referenced):"
                .to_string(),
        );
        lines.push(
            "{\"title\": \"<concise issue title>\", \"description\": \"<markdown issue description>\", \"files\": [{\"name\": \"<filename.ext>\", \"path\": \"<project-relative path>\", \"lines\": \"<optional line or range, e.g. 42 or 42-58>\"}]}"
                .to_string(),
        );
    }

    lines.join("\n")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MissingDraftField {
    Title,
    Description,
    TitleAndDescription,
    Subtasks,
    InvalidSubtask(usize),
}

impl MissingDraftField {
    fn specificity(self) -> u8 {
        match self {
            Self::TitleAndDescription => 0,
            Self::Title | Self::Description => 1,
            Self::Subtasks => 2,
            Self::InvalidSubtask(_) => 3,
        }
    }

    fn merge(existing: Option<Self>, candidate: Self) -> Self {
        match existing {
            Some(prev) if prev.specificity() >= candidate.specificity() => prev,
            _ => candidate,
        }
    }

    fn format_error(self, preview_src: &str) -> String {
        let preview = truncate_preview(preview_src, 240);
        match self {
            Self::Title => {
                format!("AI agent draft output is missing a valid \"title\" field: {preview}")
            }
            Self::Description => {
                format!("AI agent draft output is missing a valid \"description\" field: {preview}")
            }
            Self::TitleAndDescription => format!(
                "Could not parse JSON draft with \"title\" and \"description\" from agent output: {preview}"
            ),
            Self::Subtasks => format!(
                "AI agent draft output is missing a valid non-empty \"subtasks\" array: {preview}"
            ),
            Self::InvalidSubtask(idx) => format!(
                "AI agent draft output has an invalid sub-task at index {idx} (must include non-empty \"title\" and \"description\"): {preview}"
            ),
        }
    }
}

fn extract_non_empty_text<'a>(
    obj: &'a serde_json::Map<String, Value>,
    keys: &[&str],
) -> Option<&'a str> {
    keys.iter()
        .find_map(|key| obj.get(*key))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
}

fn normalize_draft_lines_str(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.eq_ignore_ascii_case("null")
        || trimmed.eq_ignore_ascii_case("none")
    {
        return None;
    }

    let stripped = trimmed.trim_start_matches('#');
    if let Some(after_l) = stripped
        .strip_prefix('L')
        .or_else(|| stripped.strip_prefix('l'))
        && after_l.chars().next().is_some_and(|c| c.is_ascii_digit())
    {
        let normalized = after_l.replace("-L", "-").replace("-l", "-");
        return Some(normalized);
    }

    Some(trimmed.to_string())
}

fn parse_draft_lines_value(val: &Value) -> Option<String> {
    match val {
        Value::String(s) => normalize_draft_lines_str(s),
        Value::Number(n) => n.as_u64().filter(|&v| v > 0).map(|v| v.to_string()),
        Value::Array(items) => {
            let nums: Vec<u64> = items
                .iter()
                .filter_map(|item| item.as_u64().filter(|&v| v > 0))
                .collect();
            match nums.as_slice() {
                [single] => Some(single.to_string()),
                [start, end] if end >= start => Some(format!("{start}-{end}")),
                [start, end] => Some(format!("{end}-{start}")),
                _ => None,
            }
        }
        _ => None,
    }
}

fn split_path_and_line_suffix(raw_path: &str) -> (&str, Option<String>) {
    if let Some(hash_idx) = raw_path.rfind("#L").or_else(|| raw_path.rfind("#l")) {
        let suffix = &raw_path[hash_idx + 2..];
        if !suffix.is_empty()
            && suffix
                .chars()
                .all(|c| c.is_ascii_digit() || c == '-' || c == 'L' || c == 'l')
        {
            return (
                &raw_path[..hash_idx],
                normalize_draft_lines_str(&raw_path[hash_idx..]),
            );
        }
    }
    if let Some(colon_idx) = raw_path.rfind(':') {
        let suffix = &raw_path[colon_idx + 1..];
        if !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit() || c == '-') {
            let prefix = &raw_path[..colon_idx];
            // Handle `path:line:col` by stripping `:col` when preceded by `:line`
            if let Some(prev_colon) = prefix.rfind(':') {
                let line_part = &prefix[prev_colon + 1..];
                if !line_part.is_empty() && line_part.chars().all(|c| c.is_ascii_digit()) {
                    return (&prefix[..prev_colon], Some(line_part.to_string()));
                }
            }
            return (prefix, Some(suffix.to_string()));
        }
    }
    (raw_path, None)
}

fn normalize_relative_draft_path(raw_path: &str) -> Option<(String, Option<String>)> {
    let trimmed = raw_path.trim();
    if trimmed.is_empty()
        || trimmed.contains('\\')
        || trimmed.chars().any(char::is_whitespace)
        || trimmed.starts_with('~')
    {
        return None;
    }

    let (without_suffix, suffix_lines) = split_path_and_line_suffix(trimmed);
    if without_suffix.contains("://") || without_suffix.starts_with("mailto:") {
        return None;
    }

    let segments = relative_path_segments(without_suffix).ok()?;
    Some((segments.join("/"), suffix_lines))
}

impl DraftMentionedFile {
    /// Parses and normalizes a `{ name, path, lines? }` object from draft JSON output.
    pub fn from_json_value(val: &Value) -> Option<Self> {
        let obj = val.as_object()?;
        let raw_path = extract_non_empty_text(obj, &["path", "file_path", "filePath"])?;
        let (path, suffix_lines) = normalize_relative_draft_path(raw_path)?;

        let derived_name = Path::new(&path)
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&path);
        let name = extract_non_empty_text(obj, &["name", "filename", "fileName"])
            .and_then(|raw_name| Path::new(raw_name).file_name().and_then(|n| n.to_str()))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(derived_name)
            .to_string();

        let explicit_lines = obj.get("lines").and_then(parse_draft_lines_value);
        let lines = explicit_lines.or(suffix_lines);

        Some(Self { name, path, lines })
    }
}

fn parse_draft_files(obj: &serde_json::Map<String, Value>) -> Vec<DraftMentionedFile> {
    let Some(raw_files) = obj
        .get("files")
        .or_else(|| obj.get("mentioned_files"))
        .and_then(|v| v.as_array())
    else {
        return Vec::new();
    };

    let mut files: Vec<DraftMentionedFile> = Vec::with_capacity(raw_files.len());
    for item in raw_files {
        let Some(parsed) = DraftMentionedFile::from_json_value(item) else {
            continue;
        };
        if let Some(existing) = files.iter_mut().find(|f| f.path == parsed.path) {
            if existing.lines.is_none() && parsed.lines.is_some() {
                existing.lines = parsed.lines;
            }
            continue;
        }
        files.push(parsed);
    }
    files
}

fn parse_subtask_value(val: &Value, index: usize) -> Result<SubtaskDraft, MissingDraftField> {
    let obj = val
        .as_object()
        .ok_or(MissingDraftField::InvalidSubtask(index))?;
    let title = extract_non_empty_text(obj, &["title", "summary"])
        .ok_or(MissingDraftField::InvalidSubtask(index))?;
    let description = extract_non_empty_text(obj, &["description", "body"])
        .ok_or(MissingDraftField::InvalidSubtask(index))?;
    Ok(SubtaskDraft {
        title: title.to_string(),
        description: description.to_string(),
    })
}

fn validate_draft_value(
    val: &Value,
    require_subtasks: bool,
) -> Option<Result<GeneratedIssueDraft, MissingDraftField>> {
    let obj = val.as_object()?;
    let title = extract_non_empty_text(obj, &["title", "summary"]);
    let description = extract_non_empty_text(obj, &["description", "body"]);

    let (title, description) = match (title, description) {
        (Some(t), Some(d)) => (t.to_string(), d.to_string()),
        (None, Some(_)) => return Some(Err(MissingDraftField::Title)),
        (Some(_), None) => return Some(Err(MissingDraftField::Description)),
        (None, None) => return Some(Err(MissingDraftField::TitleAndDescription)),
    };

    let files = parse_draft_files(obj);

    if !require_subtasks {
        return Some(Ok(GeneratedIssueDraft {
            title,
            description,
            subtasks: Vec::new(),
            files,
        }));
    }

    let Some(raw_subtasks) = obj
        .get("subtasks")
        .or_else(|| obj.get("sub_tasks"))
        .and_then(|v| v.as_array())
    else {
        return Some(Err(MissingDraftField::Subtasks));
    };

    if raw_subtasks.is_empty() {
        return Some(Err(MissingDraftField::Subtasks));
    }

    let mut subtasks = Vec::with_capacity(raw_subtasks.len());
    for (idx, item) in raw_subtasks.iter().enumerate() {
        match parse_subtask_value(item, idx) {
            Ok(subtask) => subtasks.push(subtask),
            Err(err) => return Some(Err(err)),
        }
    }

    Some(Ok(GeneratedIssueDraft {
        title,
        description,
        subtasks,
        files,
    }))
}

fn strip_fence_language_tag(block: &str) -> &str {
    let trimmed = block.trim_start();
    if let Some(newline_idx) = trimmed.find('\n') {
        let first_line = trimmed[..newline_idx].trim();
        if !first_line.is_empty() && !first_line.starts_with('{') {
            return trimmed[newline_idx + 1..].trim();
        }
    }
    block.trim()
}

/// Extracts `{ "title", "description" }` from raw model text (handles fenced JSON or embedded JSON).
pub fn parse_issue_draft_json(raw: &str) -> Result<GeneratedIssueDraft, String> {
    parse_issue_draft_json_for_spec(raw, false)
}

/// Extracts a generated issue draft from raw model text, optionally requiring valid non-empty `subtasks`.
pub fn parse_issue_draft_json_for_spec(
    raw: &str,
    require_subtasks: bool,
) -> Result<GeneratedIssueDraft, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AI agent returned an empty response.".to_string());
    }

    let mut last_validation_issue: Option<MissingDraftField> = None;

    if let Ok(val) = serde_json::from_str::<Value>(trimmed)
        && let Some(res) = validate_draft_value(&val, require_subtasks)
    {
        match res {
            Ok(draft) => return Ok(draft),
            Err(issue) => last_validation_issue = Some(issue),
        }
    }

    let mut search_from = 0;
    while let Some(rel_start) = trimmed[search_from..].find("```") {
        let content_start = search_from + rel_start + 3;
        let Some(rel_end) = trimmed[content_start..].find("```") else {
            break;
        };
        let content_end = content_start + rel_end;
        let candidate = strip_fence_language_tag(&trimmed[content_start..content_end]);
        if let Ok(val) = serde_json::from_str::<Value>(candidate)
            && let Some(res) = validate_draft_value(&val, require_subtasks)
        {
            match res {
                Ok(draft) => return Ok(draft),
                Err(issue) => last_validation_issue = Some(issue),
            }
        }
        search_from = content_end + 3;
    }

    for (idx, _) in trimmed.rmatch_indices('{') {
        let mut de = serde_json::Deserializer::from_str(&trimmed[idx..]).into_iter::<Value>();
        if let Some(Ok(val)) = de.next()
            && let Some(res) = validate_draft_value(&val, require_subtasks)
        {
            match res {
                Ok(draft) => return Ok(draft),
                Err(issue) => {
                    last_validation_issue =
                        Some(MissingDraftField::merge(last_validation_issue, issue));
                }
            }
        }
    }

    let issue = last_validation_issue.unwrap_or(MissingDraftField::TitleAndDescription);
    Err(issue.format_error(trimmed))
}

/// Runs the given [`AiAgentService`] in read-only mode to produce a structured [`GeneratedIssueDraft`].
pub fn generate_issue_draft(
    agent: &dyn AiAgentService,
    req: &IssueDraftRequest,
    cancel_flag: &AtomicBool,
    on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
) -> Result<GeneratedIssueDraft, String> {
    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }

    let run_req = AiAgentRunRequest {
        request_id: req.request_id.clone(),
        working_dir: req.spec.project_path.clone(),
        working_label: req.spec.project_name.clone(),
        prompt: build_issue_draft_prompt(req),
        model: req.spec.agent_model.clone(),
        effort: req.spec.agent_effort.clone(),
        read_only: true,
    };

    let raw_output = agent.run_prompt(&run_req, cancel_flag, on_progress)?;
    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }
    parse_issue_draft_json_for_spec(&raw_output, req.spec.split_subtasks)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domains::issues::{AGENT_ID_CLAUDE, ISSUE_HOSTING_JIRA};

    fn sample_spec() -> IssueSpec {
        IssueSpec {
            id: 1,
            title: "Backend Story".to_string(),
            project_id: 10,
            project_name: "klingkrunk".to_string(),
            project_path: "/tmp/klingkrunk".to_string(),
            issue_hosting: ISSUE_HOSTING_JIRA.to_string(),
            jira_project_key: Some("ENG".to_string()),
            jira_issue_type: Some("Story".to_string()),
            github_repo: None,
            labels: vec!["backend".to_string(), "api".to_string()],
            title_spec: "Use imperative mood, max 70 chars".to_string(),
            description_spec: "Include Context, Approach, and Acceptance Criteria".to_string(),
            split_subtasks: false,
            split_prompt: String::new(),
            agent_id: AGENT_ID_CLAUDE.to_string(),
            agent_model: Some("sonnet".to_string()),
            agent_effort: Some("medium".to_string()),
            updated_at: String::new(),
            created_at: String::new(),
        }
    }

    #[test]
    fn build_prompt_includes_spec_metadata_and_feedback() {
        let req = IssueDraftRequest {
            request_id: "req-1".to_string(),
            spec: sample_spec(),
            user_description: "Add rate limiting to login endpoint".to_string(),
            previous_draft: Some(GeneratedIssueDraft {
                title: "Old title".to_string(),
                description: "Old body".to_string(),
                subtasks: Vec::new(),
                files: Vec::new(),
            }),
            feedback: Some("Add Redis fallback note".to_string()),
        };

        let prompt = build_issue_draft_prompt(&req);
        assert!(prompt.contains("Inspect relevant files and run read-only scripts or commands"));
        assert!(prompt.contains("DO NOT modify any files or perform write operations"));
        assert!(!prompt.contains("DO NOT run shell/terminal commands"));
        assert!(prompt.contains("Jira Project: ENG"));
        assert!(prompt.contains("Jira Issue Type: Story"));
        assert!(prompt.contains("Labels: backend, api"));
        assert!(prompt.contains("Use imperative mood, max 70 chars"));
        assert!(prompt.contains("Include Context, Approach, and Acceptance Criteria"));
        assert!(prompt.contains("Add rate limiting to login endpoint"));
        assert!(prompt.contains("Old title"));
        assert!(prompt.contains("Add Redis fallback note"));
    }

    #[test]
    fn parse_issue_draft_json_handles_raw_fenced_and_embedded() {
        let raw = r###"{"title":"Add rate limiting","description":"## Context\nProtect login."}"###;
        let parsed = parse_issue_draft_json(raw).unwrap();
        assert_eq!(parsed.title, "Add rate limiting");
        assert_eq!(parsed.description, "## Context\nProtect login.");

        let fenced = "Here is the draft:\n```json\n{\"title\":\"Fix crash\",\"description\":\"Steps to reproduce\"}\n```";
        let parsed2 = parse_issue_draft_json(fenced).unwrap();
        assert_eq!(parsed2.title, "Fix crash");
        assert_eq!(parsed2.description, "Steps to reproduce");

        let embedded = "Sure! {\"title\":\"Refactor auth\",\"description\":\"Details\"} Done.";
        let parsed3 = parse_issue_draft_json(embedded).unwrap();
        assert_eq!(parsed3.title, "Refactor auth");

        assert!(parse_issue_draft_json("not json at all").is_err());
    }

    #[test]
    fn generate_issue_draft_delegates_to_ai_agent_service_in_read_only_mode() {
        struct MockAgent;
        impl AiAgentService for MockAgent {
            fn id(&self) -> &'static str {
                "mock"
            }

            fn run_prompt(
                &self,
                req: &AiAgentRunRequest,
                _cancel_flag: &AtomicBool,
                _on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
            ) -> Result<String, String> {
                assert!(req.read_only);
                assert_eq!(req.working_dir, "/tmp/klingkrunk");
                assert_eq!(req.model.as_deref(), Some("sonnet"));
                Ok(r#"{"title":"Add rate limiting","description":"Details"}"#.to_string())
            }
        }

        let req = IssueDraftRequest {
            request_id: "req-9".to_string(),
            spec: sample_spec(),
            user_description: "Protect login".to_string(),
            previous_draft: None,
            feedback: None,
        };
        let cancel = AtomicBool::new(false);
        let draft = generate_issue_draft(&MockAgent, &req, &cancel, &|_| {}).unwrap();
        assert_eq!(draft.title, "Add rate limiting");
        assert_eq!(draft.description, "Details");
    }

    #[test]
    fn parse_issue_draft_json_rejects_missing_or_blank_title_or_description() {
        let missing_desc = parse_issue_draft_json(r#"{"title":"Only title"}"#).unwrap_err();
        assert!(missing_desc.contains("description"));

        let blank_desc =
            parse_issue_draft_json(r#"{"title":"Only title","description":"   "}"#).unwrap_err();
        assert!(blank_desc.contains("description"));

        let missing_title = parse_issue_draft_json(r#"{"description":"Only body"}"#).unwrap_err();
        assert!(missing_title.contains("title"));

        let blank_title =
            parse_issue_draft_json(r#"{"title":"  ","description":"Only body"}"#).unwrap_err();
        assert!(blank_title.contains("title"));

        let empty_err = parse_issue_draft_json("   ").unwrap_err();
        assert!(empty_err.contains("empty"));

        let trailing_braces_err =
            parse_issue_draft_json(r#"{"title":"Only title"} Note: {}"#).unwrap_err();
        assert!(trailing_braces_err.contains("description"));

        let non_string_title_err =
            parse_issue_draft_json(r#"{"title":123,"description":"Valid body"}"#).unwrap_err();
        assert!(non_string_title_err.contains("title"));
    }

    #[test]
    fn parse_issue_draft_json_handles_multiple_fences_and_extra_braces_in_prose() {
        let multi_fenced = "Example `{old}`:\n```json\n{\"foo\":1}\n```\nFinal:\n```json\n{\"title\":\"Final\",\"description\":\"Body\"}\n```";
        let parsed = parse_issue_draft_json(multi_fenced).unwrap();
        assert_eq!(parsed.title, "Final");
        assert_eq!(parsed.description, "Body");

        let prose_with_braces =
            "Checked src/{app}.rs.\n{\"title\":\"Embedded\",\"description\":\"Works\"}\nDone.";
        let parsed2 = parse_issue_draft_json(prose_with_braces).unwrap();
        assert_eq!(parsed2.title, "Embedded");
        assert_eq!(parsed2.description, "Works");
    }

    fn sample_request(request_id: &str) -> IssueDraftRequest {
        IssueDraftRequest {
            request_id: request_id.to_string(),
            spec: sample_spec(),
            user_description: "Protect login".to_string(),
            previous_draft: None,
            feedback: None,
        }
    }

    #[test]
    fn generate_issue_draft_waits_for_delayed_agent_completion_before_parsing() {
        use std::sync::{Arc, Mutex};
        use std::time::Duration;

        struct DelayedAgent {
            completed: Arc<AtomicBool>,
            result: Result<String, String>,
        }

        impl AiAgentService for DelayedAgent {
            fn id(&self) -> &'static str {
                "delayed-mock"
            }

            fn run_prompt(
                &self,
                req: &AiAgentRunRequest,
                _cancel_flag: &AtomicBool,
                on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
            ) -> Result<String, String> {
                on_progress(AiAgentProgressEvent {
                    request_id: req.request_id.clone(),
                    message: "Inspecting repository...".to_string(),
                    kind: crate::domains::agents::PROGRESS_KIND_STATUS.to_string(),
                });
                std::thread::sleep(Duration::from_millis(80));
                self.completed.store(true, Ordering::SeqCst);
                self.result.clone()
            }
        }

        let completed = Arc::new(AtomicBool::new(false));
        let agent = DelayedAgent {
            completed: Arc::clone(&completed),
            result: Ok(r#"{"title":"Delayed title","description":"Delayed body"}"#.to_string()),
        };
        let cancel = AtomicBool::new(false);
        let progress_messages = Mutex::new(Vec::new());

        let draft = generate_issue_draft(&agent, &sample_request("req-delay"), &cancel, &|ev| {
            progress_messages.lock().unwrap().push(ev.message);
        })
        .unwrap();

        assert!(completed.load(Ordering::SeqCst));
        assert_eq!(draft.title, "Delayed title");
        assert_eq!(draft.description, "Delayed body");
        assert_eq!(
            progress_messages.lock().unwrap().as_slice(),
            &["Inspecting repository..."]
        );

        let invalid_completed = Arc::new(AtomicBool::new(false));
        let invalid_agent = DelayedAgent {
            completed: Arc::clone(&invalid_completed),
            result: Ok(r#"{"title":"Missing body only"}"#.to_string()),
        };
        let err = generate_issue_draft(
            &invalid_agent,
            &sample_request("req-invalid"),
            &cancel,
            &|_| {},
        )
        .unwrap_err();
        assert!(invalid_completed.load(Ordering::SeqCst));
        assert!(err.contains("description"));
    }

    #[test]
    fn generate_issue_draft_preserves_cancellation_while_waiting() {
        use crate::domains::agents::AiAgentJobRegistry;
        use std::sync::Arc;
        use std::time::Duration;

        struct CancellableDelayedAgent;

        impl AiAgentService for CancellableDelayedAgent {
            fn id(&self) -> &'static str {
                "cancellable-mock"
            }

            fn run_prompt(
                &self,
                _req: &AiAgentRunRequest,
                cancel_flag: &AtomicBool,
                _on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
            ) -> Result<String, String> {
                for _ in 0..50 {
                    if cancel_flag.load(Ordering::SeqCst) {
                        return Err(CANCELLED_ERROR.to_string());
                    }
                    std::thread::sleep(Duration::from_millis(20));
                }
                Ok(r#"{"title":"Late","description":"Late"}"#.to_string())
            }
        }

        let registry = Arc::new(AiAgentJobRegistry::default());
        let cancel_flag = registry.register("req-cancel-draft");
        let reg_for_thread = Arc::clone(&registry);
        let canceller = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(50));
            assert!(reg_for_thread.cancel("req-cancel-draft"));
        });

        let res = generate_issue_draft(
            &CancellableDelayedAgent,
            &sample_request("req-cancel-draft"),
            &cancel_flag,
            &|_| {},
        );
        canceller.join().unwrap();
        registry.unregister("req-cancel-draft");

        assert_eq!(res.unwrap_err(), CANCELLED_ERROR);
    }

    #[test]
    fn build_prompt_includes_split_instructions_only_when_split_subtasks_enabled() {
        let mut split_spec = sample_spec();
        split_spec.split_subtasks = true;
        split_spec.split_prompt = "Split into API, DB, and UI sub-tasks".to_string();

        let split_req = IssueDraftRequest {
            request_id: "req-split".to_string(),
            spec: split_spec,
            user_description: "Implement user profile".to_string(),
            previous_draft: Some(GeneratedIssueDraft {
                title: "Main Profile Story".to_string(),
                description: "Overview".to_string(),
                subtasks: vec![SubtaskDraft {
                    title: "Profile API".to_string(),
                    description: "Add endpoint".to_string(),
                }],
                files: Vec::new(),
            }),
            feedback: Some("Add tests sub-task".to_string()),
        };

        let split_prompt = build_issue_draft_prompt(&split_req);
        assert!(split_prompt.contains("Sub-task Split Instructions"));
        assert!(split_prompt.contains("Split into API, DB, and UI sub-tasks"));
        assert!(split_prompt.contains("\"subtasks\""));
        assert!(split_prompt.contains("Profile API"));

        let normal_prompt = build_issue_draft_prompt(&sample_request("req-normal"));
        assert!(!normal_prompt.contains("Sub-task Split Instructions"));
        assert!(!normal_prompt.contains("\"subtasks\""));
    }

    #[test]
    fn parse_issue_draft_json_for_spec_validates_and_parses_subtasks() {
        let valid = r#"{
            "title": "Main Story",
            "description": "Story body",
            "subtasks": [
                {"title": "Backend API", "description": "Implement route"},
                {"title": "Frontend UI", "description": "Add form"}
            ]
        }"#;
        let parsed = parse_issue_draft_json_for_spec(valid, true).unwrap();
        assert_eq!(parsed.title, "Main Story");
        assert_eq!(parsed.description, "Story body");
        assert_eq!(parsed.subtasks.len(), 2);
        assert_eq!(parsed.subtasks[0].title, "Backend API");
        assert_eq!(parsed.subtasks[1].description, "Add form");

        // Single-issue mode ignores subtasks even if returned
        let single = parse_issue_draft_json_for_spec(valid, false).unwrap();
        assert!(single.subtasks.is_empty());

        // Missing subtasks fails clearly
        let missing_err =
            parse_issue_draft_json_for_spec(r#"{"title":"Main","description":"Body"}"#, true)
                .unwrap_err();
        assert!(missing_err.contains("subtasks"));

        // Empty subtasks fails clearly
        let empty_err = parse_issue_draft_json_for_spec(
            r#"{"title":"Main","description":"Body","subtasks":[]}"#,
            true,
        )
        .unwrap_err();
        assert!(empty_err.contains("subtasks"));

        // Invalid subtask item fails clearly with index
        let bad_item_err = parse_issue_draft_json_for_spec(
            r#"{"title":"Main","description":"Body","subtasks":[{"title":"OK","description":"Desc"},{"title":"  ","description":"Missing title"}]}"#,
            true,
        )
        .unwrap_err();
        assert!(bad_item_err.contains("index 1"));
    }

    #[test]
    fn generate_issue_draft_requires_subtasks_when_split_enabled() {
        struct SplitMockAgent {
            output: String,
        }
        impl AiAgentService for SplitMockAgent {
            fn id(&self) -> &'static str {
                "split-mock"
            }

            fn run_prompt(
                &self,
                req: &AiAgentRunRequest,
                _cancel_flag: &AtomicBool,
                _on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
            ) -> Result<String, String> {
                assert!(req.prompt.contains("Break by layer"));
                Ok(self.output.clone())
            }
        }

        let mut spec = sample_spec();
        spec.split_subtasks = true;
        spec.split_prompt = "Break by layer".to_string();

        let req = IssueDraftRequest {
            request_id: "req-split-gen".to_string(),
            spec,
            user_description: "Build feature".to_string(),
            previous_draft: None,
            feedback: None,
        };
        let cancel = AtomicBool::new(false);

        let err = generate_issue_draft(
            &SplitMockAgent {
                output: r#"{"title":"Main","description":"Body"}"#.to_string(),
            },
            &req,
            &cancel,
            &|_| {},
        )
        .unwrap_err();
        assert!(err.contains("subtasks"));

        let ok = generate_issue_draft(
            &SplitMockAgent {
                output: r#"```json
                {"title":"Main","description":"Body","subtasks":[{"title":"Sub 1","description":"Sub 1 body"}]}
                ```"#
                    .to_string(),
            },
            &req,
            &cancel,
            &|_| {},
        )
        .unwrap();
        assert_eq!(ok.subtasks.len(), 1);
        assert_eq!(ok.subtasks[0].title, "Sub 1");
    }

    #[test]
    fn build_prompt_mentions_files_output_schema_and_previous_draft_files() {
        let mut req = sample_request("req-files-prompt");
        req.previous_draft = Some(GeneratedIssueDraft {
            title: "Prev".to_string(),
            description: "Body".to_string(),
            subtasks: Vec::new(),
            files: vec![
                DraftMentionedFile {
                    name: "draft.rs".to_string(),
                    path: "src-tauri/src/domains/issues/draft.rs".to_string(),
                    lines: Some("42-58".to_string()),
                },
                DraftMentionedFile {
                    name: "markdown.js".to_string(),
                    path: "src/lib/markdown.js".to_string(),
                    lines: None,
                },
            ],
        });

        let prompt = build_issue_draft_prompt(&req);
        assert!(prompt.contains("\"files\""));
        assert!(prompt.contains("\"name\""));
        assert!(prompt.contains("\"path\""));
        assert!(prompt.contains("\"lines\""));
        assert!(prompt.contains("draft.rs (src-tauri/src/domains/issues/draft.rs, lines 42-58)"));
        assert!(prompt.contains("markdown.js (src/lib/markdown.js)"));
    }

    #[test]
    fn parse_issue_draft_json_parses_normalizes_and_filters_mentioned_files() {
        let raw = r#"{
            "title": "Link draft files",
            "description": "See draft.rs and markdown.js",
            "files": [
                {"name": "draft.rs", "path": "./src-tauri/src/domains/issues/draft.rs", "lines": "L42-L58"},
                {"name": "src/lib/markdown.js", "path": "src/lib/./markdown.js/:120"},
                {"name": "IssueSpecRunner.svelte", "path": "src/lib/issueSpecs/IssueSpecRunner.svelte", "lines": [10, 25]},
                {"name": "app.rs", "path": "src-tauri/src/app/mod.rs", "lines": 250},
                {"name": "..", "path": "src-tauri/src/lib.rs"},
                {"name": "bad", "path": "../outside.txt"},
                {"name": "nested-bad", "path": "src/../outside.txt"},
                {"name": "abs", "path": "/etc/passwd"},
                {"name": "url", "path": "https://example.com/foo.js"},
                {"name": "dup.rs", "path": "src-tauri/src/domains/issues/draft.rs", "lines": "99"}
            ]
        }"#;
        let parsed = parse_issue_draft_json(raw).unwrap();
        assert_eq!(
            parsed.files,
            vec![
                DraftMentionedFile {
                    name: "draft.rs".to_string(),
                    path: "src-tauri/src/domains/issues/draft.rs".to_string(),
                    lines: Some("42-58".to_string()),
                },
                DraftMentionedFile {
                    name: "markdown.js".to_string(),
                    path: "src/lib/markdown.js".to_string(),
                    lines: Some("120".to_string()),
                },
                DraftMentionedFile {
                    name: "IssueSpecRunner.svelte".to_string(),
                    path: "src/lib/issueSpecs/IssueSpecRunner.svelte".to_string(),
                    lines: Some("10-25".to_string()),
                },
                DraftMentionedFile {
                    name: "app.rs".to_string(),
                    path: "src-tauri/src/app/mod.rs".to_string(),
                    lines: Some("250".to_string()),
                },
                DraftMentionedFile {
                    name: "lib.rs".to_string(),
                    path: "src-tauri/src/lib.rs".to_string(),
                    lines: None,
                },
            ]
        );
    }
}
