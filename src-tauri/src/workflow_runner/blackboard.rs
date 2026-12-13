use crate::db;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fmt;

pub const DEFAULT_STEP_KEY_PREFIX: &str = "step";
pub const STEPS_NAMESPACE_PREFIX: &str = "steps.";

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BlackboardError {
    InvalidWritePath(String),
    Serialization(String),
    Deserialization(String),
}

impl fmt::Display for BlackboardError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidWritePath(path) => write!(
                f,
                "Invalid blackboard write path '{path}': writes are only permitted under 'steps.<step_key>'"
            ),
            Self::Serialization(err) => write!(f, "Failed to serialize blackboard: {err}"),
            Self::Deserialization(err) => write!(f, "Failed to deserialize blackboard: {err}"),
        }
    }
}

impl std::error::Error for BlackboardError {}

/// Validated write target restricted strictly to `steps.<step_key>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StepBlackboardPath(String);

impl StepBlackboardPath {
    /// Parses and validates a write path, accepting only `steps.<step_key>`.
    pub fn parse(path: &str) -> Result<Self, BlackboardError> {
        let Some(step_key) = path.strip_prefix(STEPS_NAMESPACE_PREFIX) else {
            return Err(BlackboardError::InvalidWritePath(path.to_string()));
        };
        if step_key.is_empty()
            || step_key.contains('.')
            || step_key.chars().any(char::is_whitespace)
        {
            return Err(BlackboardError::InvalidWritePath(path.to_string()));
        }
        Ok(Self(step_key.to_string()))
    }

    pub fn step_key(&self) -> &str {
        &self.0
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkflowContext {
    pub project: String,
    pub repository: String,
    pub branch: String,
    pub pr_url: String,
}

impl WorkflowContext {
    pub fn from_task_and_worktree(task: &db::Task, worktree_path: &str) -> Self {
        let repository = crate::github_mcp::detect_github_owner_repo(worktree_path)
            .or_else(|| crate::github_mcp::detect_github_owner_repo(&task.project_path))
            .map(|(owner, repo)| format!("{owner}/{repo}"))
            .or_else(|| {
                crate::text::trim_non_empty_str(task.issue_repo.as_deref()).map(ToString::to_string)
            })
            .unwrap_or_default();
        let branch = super::github_step::detect_current_git_branch(worktree_path)
            .unwrap_or_else(|| task.worktree_name.clone());
        Self {
            project: task.project_name.clone(),
            repository,
            branch,
            pr_url: task.pr_url.clone().unwrap_or_default(),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct TaskContext {
    pub key: String,
    pub title: String,
    pub description: String,
    pub url: String,
    pub additional_context: String,
}

impl TaskContext {
    pub fn from_task(task: &db::Task) -> Self {
        Self {
            key: task.issue_key.clone(),
            title: task.issue_summary.clone(),
            description: task.issue_description.clone(),
            url: task.issue_url.clone().unwrap_or_default(),
            additional_context: task.additional_context.clone().unwrap_or_default(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct StepRecord {
    pub name: String,
    pub output: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Blackboard {
    pub workflow: WorkflowContext,
    pub task: TaskContext,
    pub steps: BTreeMap<String, StepRecord>,
}

/// Sanitizes a step name to lowercase snake_case:
/// replaces non-alphanumeric characters with underscores, collapses repeated underscores,
/// trims leading/trailing underscores, and falls back to `step` when empty.
pub fn sanitize_step_name(name: &str) -> String {
    let mut sanitized = String::with_capacity(name.len());
    let mut prev_underscore = false;

    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            sanitized.push(ch.to_ascii_lowercase());
            prev_underscore = false;
        } else if !prev_underscore && !sanitized.is_empty() {
            sanitized.push('_');
            prev_underscore = true;
        }
    }

    while sanitized.ends_with('_') {
        sanitized.pop();
    }

    if sanitized.is_empty() {
        DEFAULT_STEP_KEY_PREFIX.to_string()
    } else {
        sanitized
    }
}

impl Blackboard {
    pub fn new(workflow: WorkflowContext, task: TaskContext) -> Self {
        Self {
            workflow,
            task,
            steps: BTreeMap::new(),
        }
    }

    pub fn from_task(task: &db::Task, workflow: WorkflowContext) -> Self {
        Self::new(workflow, TaskContext::from_task(task))
    }

    pub fn to_json(&self) -> Result<String, BlackboardError> {
        serde_json::to_string(self).map_err(|e| BlackboardError::Serialization(e.to_string()))
    }

    pub fn from_json(raw: &str) -> Result<Self, BlackboardError> {
        serde_json::from_str(raw).map_err(|e| BlackboardError::Deserialization(e.to_string()))
    }

    /// Computes the next available 1-based key `<sanitized_name>_<counter>` under `steps`.
    pub fn next_step_key(&self, step_name: &str) -> String {
        let prefix = sanitize_step_name(step_name);
        let mut counter: usize = 1;
        loop {
            let candidate = format!("{prefix}_{counter}");
            if !self.steps.contains_key(&candidate) {
                return candidate;
            }
            counter += 1;
        }
    }

    /// Writes a step record at a validated `steps.<step_key>` path.
    /// Returns an error for any write outside `steps.<step_key>`.
    pub fn write_path(&mut self, path: &str, record: StepRecord) -> Result<(), BlackboardError> {
        let validated = StepBlackboardPath::parse(path)?;
        self.steps.insert(validated.step_key().to_string(), record);
        Ok(())
    }

    /// Allocates the next 1-based step key for `step_name`, writes the step record under
    /// `steps.<step_key>`, and returns the allocated key.
    pub fn record_step_output(
        &mut self,
        step_name: &str,
        output: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        let key = self.next_step_key(step_name);
        let path = format!("{STEPS_NAMESPACE_PREFIX}{key}");
        self.write_path(
            &path,
            StepRecord {
                name: step_name.to_string(),
                output: output.into(),
            },
        )?;
        Ok(key)
    }

    /// Updates `workflow.pr_url` (internal workflow-runner transition when a PR is created/updated).
    pub fn set_pr_url(&mut self, pr_url: impl Into<String>) {
        self.workflow.pr_url = pr_url.into();
    }

    /// Fills any empty `workflow` fields from a freshly resolved `WorkflowContext` without
    /// clobbering already-persisted values.
    pub fn merge_workflow_defaults(&mut self, fresh: &WorkflowContext) {
        if self.workflow.project.is_empty() {
            self.workflow.project = fresh.project.clone();
        }
        if self.workflow.repository.is_empty() {
            self.workflow.repository = fresh.repository.clone();
        }
        if self.workflow.branch.is_empty() {
            self.workflow.branch = fresh.branch.clone();
        }
        if self.workflow.pr_url.is_empty() && !fresh.pr_url.is_empty() {
            self.workflow.pr_url = fresh.pr_url.clone();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workflow_runner::test_fixtures::make_test_task;

    #[test]
    fn initializes_from_task_and_serializes_expected_top_level_shape() {
        let mut task = make_test_task();
        task.issue_key = "SF-42".to_string();
        task.issue_summary = "Fix login timeout".to_string();
        task.issue_description = "Detailed issue description".to_string();
        task.issue_url = Some("https://acme.atlassian.net/browse/SF-42".to_string());
        task.additional_context = None;

        let mut bb = Blackboard::from_task(
            &task,
            WorkflowContext {
                project: "xyz".to_string(),
                repository: "owner/repo".to_string(),
                branch: "feat/SF-42".to_string(),
                pr_url: String::new(),
            },
        );
        let k1 = bb.record_step_output("Create workflow", "xyz").unwrap();
        let k2 = bb.record_step_output("Create workflow", "xyz").unwrap();
        assert_eq!(k1, "create_workflow_1");
        assert_eq!(k2, "create_workflow_2");

        let json = bb.to_json().unwrap();
        let val: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(
            val,
            serde_json::json!({
                "workflow": {
                    "project": "xyz",
                    "repository": "owner/repo",
                    "branch": "feat/SF-42",
                    "pr_url": ""
                },
                "task": {
                    "key": "SF-42",
                    "title": "Fix login timeout",
                    "description": "Detailed issue description",
                    "url": "https://acme.atlassian.net/browse/SF-42",
                    "additional_context": ""
                },
                "steps": {
                    "create_workflow_1": {
                        "name": "Create workflow",
                        "output": "xyz"
                    },
                    "create_workflow_2": {
                        "name": "Create workflow",
                        "output": "xyz"
                    }
                }
            })
        );

        let round_tripped = Blackboard::from_json(&json).unwrap();
        assert_eq!(round_tripped, bb);
    }

    #[test]
    fn sanitize_step_name_handles_punctuation_repeated_underscores_and_empty_fallback() {
        assert_eq!(sanitize_step_name("Create workflow"), "create_workflow");
        assert_eq!(
            sanitize_step_name("  Build & Test (v2)!  "),
            "build_test_v2"
        );
        assert_eq!(
            sanitize_step_name("___Run---Unit___Tests___"),
            "run_unit_tests"
        );
        assert_eq!(sanitize_step_name("A/B:C"), "a_b_c");
        assert_eq!(sanitize_step_name("123"), "123");
        assert_eq!(sanitize_step_name(""), DEFAULT_STEP_KEY_PREFIX);
        assert_eq!(sanitize_step_name("   "), DEFAULT_STEP_KEY_PREFIX);
        assert_eq!(sanitize_step_name("!!!---___"), DEFAULT_STEP_KEY_PREFIX);
    }

    #[test]
    fn counters_increment_on_sanitized_key_collisions_and_preserve_original_name() {
        let mut bb = Blackboard::default();

        let k1 = bb.record_step_output("Create workflow", "out1").unwrap();
        let k2 = bb.record_step_output("Create-Workflow!", "out2").unwrap();
        let k3 = bb
            .record_step_output("  CREATE   WORKFLOW ", "out3")
            .unwrap();
        let k4 = bb.record_step_output("!!!", "fallback1").unwrap();
        let k5 = bb.record_step_output("   ", "fallback2").unwrap();

        assert_eq!(k1, "create_workflow_1");
        assert_eq!(k2, "create_workflow_2");
        assert_eq!(k3, "create_workflow_3");
        assert_eq!(k4, "step_1");
        assert_eq!(k5, "step_2");

        assert_eq!(bb.steps["create_workflow_1"].name, "Create workflow");
        assert_eq!(bb.steps["create_workflow_1"].output, "out1");
        assert_eq!(bb.steps["create_workflow_2"].name, "Create-Workflow!");
        assert_eq!(bb.steps["create_workflow_2"].output, "out2");
        assert_eq!(bb.steps["create_workflow_3"].name, "  CREATE   WORKFLOW ");
        assert_eq!(bb.steps["create_workflow_3"].output, "out3");
        assert_eq!(bb.steps["step_1"].name, "!!!");
        assert_eq!(bb.steps["step_1"].output, "fallback1");
        assert_eq!(bb.steps["step_2"].name, "   ");
        assert_eq!(bb.steps["step_2"].output, "fallback2");
    }

    #[test]
    fn write_path_rejects_writes_outside_steps_namespace_and_malformed_paths() {
        let mut bb = Blackboard::default();
        let rec = StepRecord {
            name: "Demo".to_string(),
            output: "ok".to_string(),
        };

        let invalid_paths = [
            "",
            "workflow",
            "workflow.project",
            "workflow.pr_url",
            "task",
            "task.title",
            "task.key",
            "steps",
            "steps.",
            "steps.create_workflow_1.output",
            "steps.a.b",
            "steps.has space",
            "other.step_1",
        ];

        for path in invalid_paths {
            let err = bb.write_path(path, rec.clone()).unwrap_err();
            assert_eq!(err, BlackboardError::InvalidWritePath(path.to_string()));
        }
        assert!(bb.steps.is_empty());

        bb.write_path("steps.custom_1", rec.clone()).unwrap();
        assert_eq!(bb.steps.get("custom_1"), Some(&rec));
    }

    #[test]
    fn from_json_returns_deserialization_error_on_invalid_payload() {
        let err = Blackboard::from_json("{not valid json").unwrap_err();
        assert!(matches!(err, BlackboardError::Deserialization(_)));
    }
}
