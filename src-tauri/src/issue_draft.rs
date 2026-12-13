use crate::ai_agent::{AiAgentProgressEvent, AiAgentRunRequest, AiAgentService, CANCELLED_ERROR};
use crate::db::{IssueHosting, IssueSpec};
use crate::text::{trim_non_empty, truncate_preview};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::atomic::{AtomicBool, Ordering};

pub const ISSUE_DRAFT_PROGRESS_EVENT: &str = "issue-draft-progress";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct GeneratedIssueDraft {
    pub title: String,
    pub description: String,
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

    lines.push("## User Task Description".to_string());
    lines.push(req.user_description.trim().to_string());
    lines.push(String::new());

    if let Some(prev) = &req.previous_draft {
        lines.push("## Previous Draft".to_string());
        lines.push(format!("Title: {}", prev.title));
        lines.push("Description:".to_string());
        lines.push(prev.description.clone());
        lines.push(String::new());
    }

    if let Some(feedback) = trim_non_empty(req.feedback.as_deref()) {
        lines.push("## Requested Revisions / Feedback".to_string());
        lines.push(feedback);
        lines.push(String::new());
    }

    lines.push("## Output Format".to_string());
    lines.push(
        "Respond with ONLY a valid JSON object (no surrounding prose) with exactly two string fields:"
            .to_string(),
    );
    lines.push(
        "{\"title\": \"<concise issue title>\", \"description\": \"<markdown issue description>\"}"
            .to_string(),
    );

    lines.join("\n")
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MissingDraftField {
    Title,
    Description,
    TitleAndDescription,
}

impl MissingDraftField {
    fn merge(existing: Option<Self>, candidate: Self) -> Self {
        match existing {
            Some(prev @ (Self::Title | Self::Description)) => prev,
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
        }
    }
}

fn validate_draft_value(val: &Value) -> Option<Result<GeneratedIssueDraft, MissingDraftField>> {
    let obj = val.as_object()?;
    let title = obj
        .get("title")
        .or_else(|| obj.get("summary"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let description = obj
        .get("description")
        .or_else(|| obj.get("body"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty());

    match (title, description) {
        (Some(t), Some(d)) => Some(Ok(GeneratedIssueDraft {
            title: t.to_string(),
            description: d.to_string(),
        })),
        (None, Some(_)) => Some(Err(MissingDraftField::Title)),
        (Some(_), None) => Some(Err(MissingDraftField::Description)),
        (None, None) => Some(Err(MissingDraftField::TitleAndDescription)),
    }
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
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AI agent returned an empty response.".to_string());
    }

    let mut last_validation_issue: Option<MissingDraftField> = None;

    if let Ok(val) = serde_json::from_str::<Value>(trimmed)
        && let Some(res) = validate_draft_value(&val)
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
            && let Some(res) = validate_draft_value(&val)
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
            && let Some(res) = validate_draft_value(&val)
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
    parse_issue_draft_json(&raw_output)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{AGENT_ID_CLAUDE, ISSUE_HOSTING_JIRA};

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
                    kind: crate::ai_agent::PROGRESS_KIND_STATUS.to_string(),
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
        use crate::ai_agent::AiAgentJobRegistry;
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
}
