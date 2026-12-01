use crate::ai_agent::{AiAgentProgressEvent, AiAgentRunRequest, AiAgentService};
use crate::db::{IssueHosting, IssueSpec};
use crate::text::{trim_non_empty, truncate_preview};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::sync::atomic::AtomicBool;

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
        "You have read-only access to the project repository in the current working directory. Inspect relevant files if helpful to make the issue accurate and concrete using built-in file read/search tools only — DO NOT run shell/terminal commands, modify any files, or perform write operations."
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

/// Extracts `{ "title", "description" }` from raw model text (handles fenced JSON or embedded JSON).
pub fn parse_issue_draft_json(raw: &str) -> Result<GeneratedIssueDraft, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AI agent returned an empty response.".to_string());
    }

    if let Some(draft) = try_parse_draft_value(trimmed) {
        return Ok(draft);
    }

    for fence in ["```json", "```JSON", "```"] {
        if let Some(start_idx) = trimmed.find(fence) {
            let after_fence = &trimmed[start_idx + fence.len()..];
            if let Some(end_idx) = after_fence.find("```") {
                let candidate = after_fence[..end_idx].trim();
                if let Some(draft) = try_parse_draft_value(candidate) {
                    return Ok(draft);
                }
            }
        }
    }

    if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}'))
        && start < end
        && let Some(draft) = try_parse_draft_value(&trimmed[start..=end])
    {
        return Ok(draft);
    }

    Err(format!(
        "Could not parse JSON draft with \"title\" and \"description\" from agent output: {}",
        truncate_preview(trimmed, 240)
    ))
}

fn try_parse_draft_value(candidate: &str) -> Option<GeneratedIssueDraft> {
    let val = serde_json::from_str::<Value>(candidate).ok()?;
    let obj = val.as_object()?;
    let title = obj
        .get("title")
        .or_else(|| obj.get("summary"))
        .and_then(|v| v.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())?
        .to_string();
    let description = obj
        .get("description")
        .or_else(|| obj.get("body"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    Some(GeneratedIssueDraft { title, description })
}

/// Runs the given [`AiAgentService`] in read-only mode to produce a structured [`GeneratedIssueDraft`].
pub fn generate_issue_draft(
    agent: &dyn AiAgentService,
    req: &IssueDraftRequest,
    cancel_flag: &AtomicBool,
    on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
) -> Result<GeneratedIssueDraft, String> {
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
}
