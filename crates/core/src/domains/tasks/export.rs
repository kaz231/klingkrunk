use super::repository::Task;
use super::steps_repository::TaskStep;
use crate::exit_envelope::AgentExitEnvelope;
use crate::logging::{format_utc_iso8601_millis, redact_json_with_secrets};
use crate::text::trim_non_empty;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::time::SystemTime;

pub const WORKFLOW_EXECUTION_EXPORT_SCHEMA_VERSION: u32 = 1;
pub const DEFAULT_EXPORT_NAME_FALLBACK: &str = "unknown";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ExportedExecutionMetadata {
    pub id: i64,
    pub workflow_name: Option<String>,
    pub project_id: i64,
    pub project_name: String,
    pub issue_provider: String,
    pub issue_repo: Option<String>,
    pub issue_key: String,
    pub issue_summary: String,
    pub issue_status: Option<String>,
    pub issue_url: Option<String>,
    pub worktree_name: String,
    pub base_branch: Option<String>,
    pub pr_url: Option<String>,
    pub archived_at: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ExportedExecutionNode {
    pub id: i64,
    pub step_key: String,
    pub step_type: String,
    pub title: String,
    pub status: String,
    pub subtitle: Option<String>,
    pub logs: String,
    pub config: Option<Value>,
    pub exit_envelope: Option<AgentExitEnvelope>,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct WorkflowExecutionExport {
    pub schema_version: u32,
    pub exported_at: String,
    pub execution: ExportedExecutionMetadata,
    pub nodes: Vec<ExportedExecutionNode>,
    pub blackboard: Option<Value>,
}

/// Sanitizes a workflow name or issue key into a filesystem-safe ASCII filename segment.
pub fn sanitize_export_filename_segment(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_sep = false;

    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            prev_sep = false;
        } else if ch == '-' {
            if !out.is_empty() && !prev_sep {
                out.push('-');
                prev_sep = true;
            }
        } else if !out.is_empty() && !prev_sep {
            out.push('_');
            prev_sep = true;
        }
    }

    while out.ends_with(['_', '-']) {
        out.pop();
    }
    out
}

/// Builds the default export filename `workflow_execution_<name>_<id>.json`.
/// Falls back to a sanitized `issue_key` or `"unknown"` when `workflow_name` is missing/empty.
pub fn build_export_filename(task_id: i64, workflow_name: Option<&str>, issue_key: &str) -> String {
    let segment = workflow_name
        .map(sanitize_export_filename_segment)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let key = sanitize_export_filename_segment(issue_key);
            (!key.is_empty()).then_some(key)
        })
        .unwrap_or_else(|| DEFAULT_EXPORT_NAME_FALLBACK.to_string());

    format!("workflow_execution_{segment}_{task_id}.json")
}

fn parse_optional_json_value(raw: Option<&str>) -> Option<Value> {
    let trimmed = raw.map(str::trim).filter(|s| !s.is_empty())?;
    Some(
        serde_json::from_str::<Value>(trimmed)
            .unwrap_or_else(|_| Value::String(trimmed.to_string())),
    )
}

/// Assembles the unredacted `WorkflowExecutionExport` payload from task, steps, and blackboard data,
/// omitting local filesystem path fields (`project_path`, `worktree_path`).
pub fn build_task_execution_export(
    task: &Task,
    steps: &[TaskStep],
    blackboard_json: Option<&str>,
    workflow_name: Option<&str>,
    exported_at: String,
) -> WorkflowExecutionExport {
    let execution = ExportedExecutionMetadata {
        id: task.id,
        workflow_name: trim_non_empty(workflow_name),
        project_id: task.project_id,
        project_name: task.project_name.clone(),
        issue_provider: task.issue_provider.clone(),
        issue_repo: task.issue_repo.clone(),
        issue_key: task.issue_key.clone(),
        issue_summary: task.issue_summary.clone(),
        issue_status: task.issue_status.clone(),
        issue_url: task.issue_url.clone(),
        worktree_name: task.worktree_name.clone(),
        base_branch: task.base_branch.clone(),
        pr_url: task.pr_url.clone(),
        archived_at: task.archived_at.clone(),
        created_at: task.created_at.clone(),
        updated_at: task.updated_at.clone(),
    };

    let nodes = steps
        .iter()
        .map(|step| ExportedExecutionNode {
            id: step.id,
            step_key: step.step_key.clone(),
            step_type: step.step_type.clone(),
            title: step.title.clone(),
            status: step.status.clone(),
            subtitle: step.subtitle.clone(),
            logs: step.logs.clone(),
            config: parse_optional_json_value(step.config_json.as_deref()),
            exit_envelope: step.exit_envelope.clone(),
            started_at: step.started_at.clone(),
            completed_at: step.completed_at.clone(),
            created_at: step.created_at.clone(),
        })
        .collect();

    WorkflowExecutionExport {
        schema_version: WORKFLOW_EXECUTION_EXPORT_SCHEMA_VERSION,
        exported_at,
        execution,
        nodes,
        blackboard: parse_optional_json_value(blackboard_json),
    }
}

/// Redacts sensitive keys, credential patterns, and local filesystem paths across the export payload.
pub fn redact_task_execution_export(
    export: &WorkflowExecutionExport,
    local_paths: &[&str],
) -> Result<Value, String> {
    let raw_value = serde_json::to_value(export).map_err(|e| e.to_string())?;
    let mut filtered_paths: Vec<&str> = local_paths
        .iter()
        .map(|p| p.trim())
        .filter(|p| p.len() > 1 && Path::new(p).is_absolute())
        .collect();
    filtered_paths.sort_by_key(|p| std::cmp::Reverse(p.len()));
    filtered_paths.dedup();
    Ok(redact_json_with_secrets(raw_value, &filtered_paths))
}

/// Builds, redacts, and pretty-prints the schema v1 JSON export for a workflow execution.
pub fn build_redacted_task_execution_export_json(
    task: &Task,
    steps: &[TaskStep],
    blackboard_json: Option<&str>,
    workflow_name: Option<&str>,
) -> Result<String, String> {
    let exported_at = format_utc_iso8601_millis(SystemTime::now());
    let export =
        build_task_execution_export(task, steps, blackboard_json, workflow_name, exported_at);
    let redacted =
        redact_task_execution_export(&export, &[&task.worktree_path, &task.project_path])?;
    serde_json::to_string_pretty(&redacted).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::exit_envelope::YesNo;
    use crate::logging::REDACTED_VALUE;

    fn sample_task() -> Task {
        Task {
            id: 42,
            project_id: 1,
            project_name: "klingkrunk".to_string(),
            project_path: "/Users/alice/code/klingkrunk".to_string(),
            issue_provider: "github".to_string(),
            issue_repo: Some("kaz231/klinkkrunk".to_string()),
            issue_key: "#123".to_string(),
            issue_summary: "Add export option".to_string(),
            issue_status: Some("open".to_string()),
            issue_priority: Some("High".to_string()),
            issue_type: Some("Story".to_string()),
            issue_assignee: Some("alice".to_string()),
            issue_description: "Full description".to_string(),
            issue_url: Some("https://github.com/kaz231/klinkkrunk/issues/123".to_string()),
            worktree_name: "feat-123".to_string(),
            worktree_path: "/Users/alice/.sfapp/worktrees/klingkrunk/feat-123".to_string(),
            base_branch: Some("main".to_string()),
            additional_context: Some("Extra".to_string()),
            pr_url: Some("https://github.com/kaz231/klinkkrunk/pull/124".to_string()),
            archived_at: None,
            updated_at: "2026-12-31T09:45:00Z".to_string(),
            created_at: "2026-12-31T09:00:00Z".to_string(),
            has_in_progress_step: false,
            latest_execution_at: Some("2026-12-31T09:10:00Z".to_string()),
        }
    }

    fn sample_steps() -> Vec<TaskStep> {
        vec![
            TaskStep {
                id: 100,
                task_id: 42,
                step_key: "worktree_created".to_string(),
                step_type: "script".to_string(),
                title: "Worktree created".to_string(),
                status: "completed".to_string(),
                subtitle: Some("feat-123".to_string()),
                logs: "Created git worktree 'feat-123' at /Users/alice/.sfapp/worktrees/klingkrunk/feat-123\n".to_string(),
                config_json: None,
                exit_envelope: None,
                started_at: Some("2026-12-31T09:00:00Z".to_string()),
                completed_at: Some("2026-12-31T09:00:01Z".to_string()),
                created_at: "2026-12-31T09:00:00Z".to_string(),
            },
            TaskStep {
                id: 101,
                task_id: 42,
                step_key: "workflow_step_1".to_string(),
                step_type: "ai_agent".to_string(),
                title: "Implement feature".to_string(),
                status: "completed".to_string(),
                subtitle: Some("claude".to_string()),
                logs: "Authorization: Bearer super-secret-jwt\nhttps://example.test?access_token=abc123&ok=1".to_string(),
                config_json: Some(
                    r#"{"agent":"claude","api_key":"sk-live-secret","extra":{"refresh_token":"rt-999"}}"#
                        .to_string(),
                ),
                exit_envelope: Some(AgentExitEnvelope {
                    requires_approval: YesNo::No,
                    approval_request: String::new(),
                    summary: "Implemented export action with token=secret-tok".to_string(),
                    code_was_modified: YesNo::Yes,
                }),
                started_at: Some("2026-12-31T09:01:00Z".to_string()),
                completed_at: Some("2026-12-31T09:10:00Z".to_string()),
                created_at: "2026-12-31T09:01:00Z".to_string(),
            },
        ]
    }

    #[test]
    fn build_export_filename_sanitizes_workflow_name_and_falls_back_to_issue_key_or_unknown() {
        assert_eq!(
            build_export_filename(42, Some("Feature Delivery"), "#123"),
            "workflow_execution_feature_delivery_42.json"
        );
        assert_eq!(
            build_export_filename(42, Some("  CI/CD: Build & Test!  "), "#123"),
            "workflow_execution_ci_cd_build_test_42.json"
        );
        assert_eq!(
            build_export_filename(42, Some("../../etc/passwd"), "#123"),
            "workflow_execution_etc_passwd_42.json"
        );
        assert_eq!(
            build_export_filename(42, None, "SF-101"),
            "workflow_execution_sf-101_42.json"
        );
        assert_eq!(
            build_export_filename(42, Some("   ---   "), "#123"),
            "workflow_execution_123_42.json"
        );
        assert_eq!(
            build_export_filename(42, None, "###"),
            "workflow_execution_unknown_42.json"
        );
        assert_eq!(
            build_export_filename(42, Some("!!!"), "   "),
            "workflow_execution_unknown_42.json"
        );
    }

    #[test]
    fn build_task_execution_export_assembles_schema_v1_omits_paths_and_handles_missing_blackboard()
    {
        let task = sample_task();
        let steps = sample_steps();
        let exported = build_task_execution_export(
            &task,
            &steps,
            None,
            Some("Feature Delivery"),
            "2026-12-31T10:00:00.000Z".to_string(),
        );

        let val = serde_json::to_value(&exported).unwrap();
        assert_eq!(val["schema_version"], 1);
        assert_eq!(val["exported_at"], "2026-12-31T10:00:00.000Z");
        assert_eq!(val["execution"]["id"], 42);
        assert_eq!(val["execution"]["workflow_name"], "Feature Delivery");
        assert_eq!(val["execution"]["project_id"], 1);
        assert_eq!(val["execution"]["project_name"], "klingkrunk");
        assert_eq!(val["execution"]["issue_provider"], "github");
        assert_eq!(val["execution"]["issue_repo"], "kaz231/klinkkrunk");
        assert_eq!(val["execution"]["issue_key"], "#123");
        assert_eq!(val["execution"]["issue_summary"], "Add export option");
        assert_eq!(val["execution"]["issue_status"], "open");
        assert_eq!(
            val["execution"]["issue_url"],
            "https://github.com/kaz231/klinkkrunk/issues/123"
        );
        assert_eq!(val["execution"]["worktree_name"], "feat-123");
        assert_eq!(val["execution"]["base_branch"], "main");
        assert_eq!(
            val["execution"]["pr_url"],
            "https://github.com/kaz231/klinkkrunk/pull/124"
        );
        assert!(val["execution"]["archived_at"].is_null());
        assert_eq!(val["execution"]["created_at"], "2026-12-31T09:00:00Z");
        assert_eq!(val["execution"]["updated_at"], "2026-12-31T09:45:00Z");

        // Local filesystem paths must be omitted from execution metadata.
        assert!(val["execution"].get("project_path").is_none());
        assert!(val["execution"].get("worktree_path").is_none());

        assert_eq!(val["nodes"].as_array().unwrap().len(), 2);
        assert!(val["nodes"][0]["config"].is_null());
        assert!(val["nodes"][0]["exit_envelope"].is_null());
        assert_eq!(val["nodes"][1]["config"]["agent"], "claude");
        assert_eq!(val["nodes"][1]["exit_envelope"]["code_was_modified"], "yes");

        // Missing blackboard must serialize explicitly as null.
        assert!(val.get("blackboard").is_some());
        assert!(val["blackboard"].is_null());

        // Whitespace-only blackboard also produces null.
        let whitespace_bb = build_task_execution_export(
            &task,
            &steps,
            Some("   \n  "),
            None,
            "2026-12-31T10:00:00.000Z".to_string(),
        );
        assert!(whitespace_bb.blackboard.is_none());
        assert!(whitespace_bb.execution.workflow_name.is_none());
    }

    #[test]
    fn build_redacted_task_execution_export_json_redacts_secrets_paths_and_blackboard() {
        let task = sample_task();
        let steps = sample_steps();
        let blackboard_json = r##"{
            "workflow": {
                "project": "klingkrunk",
                "repository": "kaz231/klinkkrunk",
                "branch": "feat-123",
                "pr_url": "https://github.com/kaz231/klinkkrunk/pull/124"
            },
            "task": {
                "key": "#123",
                "title": "Add export option",
                "description": "Call with Basic dXNlcjpwYXNz and api_key=my-secret-key",
                "url": "https://github.com/kaz231/klinkkrunk/issues/123",
                "additional_context": ""
            },
            "steps": {
                "implement_feature": {
                    "name": "Implement feature",
                    "output": "Done",
                    "auth_token": "tok_secret123"
                }
            }
        }"##;

        let pretty = build_redacted_task_execution_export_json(
            &task,
            &steps,
            Some(blackboard_json),
            Some("Feature Delivery"),
        )
        .unwrap();

        // Output is pretty-printed JSON.
        assert!(pretty.contains('\n'));
        assert!(pretty.contains("  \"schema_version\": 1"));

        // Local filesystem paths do not leak into the export.
        assert!(!pretty.contains(&task.project_path));
        assert!(!pretty.contains(&task.worktree_path));

        // Secrets are redacted across nodes and blackboard.
        assert!(!pretty.contains("super-secret-jwt"));
        assert!(!pretty.contains("abc123"));
        assert!(!pretty.contains("sk-live-secret"));
        assert!(!pretty.contains("rt-999"));
        assert!(!pretty.contains("secret-tok"));
        assert!(!pretty.contains("dXNlcjpwYXNz"));
        assert!(!pretty.contains("my-secret-key"));
        assert!(!pretty.contains("tok_secret123"));

        let parsed: Value = serde_json::from_str(&pretty).unwrap();
        assert_eq!(parsed["nodes"][1]["config"]["api_key"], REDACTED_VALUE);
        assert_eq!(
            parsed["nodes"][1]["config"]["extra"]["refresh_token"],
            REDACTED_VALUE
        );
        assert_eq!(
            parsed["nodes"][1]["logs"],
            "Authorization: Bearer [REDACTED]\nhttps://example.test?access_token=[REDACTED]&ok=1"
        );
        assert_eq!(
            parsed["nodes"][1]["exit_envelope"]["summary"],
            "Implemented export action with token=[REDACTED]"
        );
        assert_eq!(
            parsed["blackboard"]["task"]["description"],
            "Call with Basic [REDACTED] and api_key=[REDACTED]"
        );
        assert_eq!(
            parsed["blackboard"]["steps"]["implement_feature"]["output"],
            "Done"
        );
    }
}
