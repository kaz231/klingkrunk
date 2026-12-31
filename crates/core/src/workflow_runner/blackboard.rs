use super::{STEP_PROJECT_SETUP, STEP_WORKTREE_CREATED};
use crate::domains::tasks as db;
use crate::domains::workflows as workflow_spec;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::fmt;

pub const DEFAULT_STEP_KEY_PREFIX: &str = "step";
pub const STEPS_NAMESPACE_PREFIX: &str = "steps.";
pub const PR_CONFLICT_EVENT_KEY_PREFIX: &str = "pr_conflict_event";
pub const PR_MERGED_EVENT_KEY_PREFIX: &str = "pr_merged_event";
pub const PR_READY_FOR_REVIEW_EVENT_KEY_PREFIX: &str = "pr_ready_for_review_event";
pub const CODE_REVIEW_EVENT_KEY_PREFIX: &str = "code_review_event";
pub const MANUAL_EVENT_KEY_PREFIX: &str = "manual_event";
pub const FAILURE_EVENT_KEY_PREFIX: &str = "failure_event";
pub const PR_ACTION_FAILURE_EVENT_KEY_PREFIX: &str = "pr_action_failure_event";

pub const EVENT_KEY_PREFIXES: [&str; 7] = [
    PR_CONFLICT_EVENT_KEY_PREFIX,
    PR_MERGED_EVENT_KEY_PREFIX,
    PR_READY_FOR_REVIEW_EVENT_KEY_PREFIX,
    CODE_REVIEW_EVENT_KEY_PREFIX,
    MANUAL_EVENT_KEY_PREFIX,
    FAILURE_EVENT_KEY_PREFIX,
    PR_ACTION_FAILURE_EVENT_KEY_PREFIX,
];

/// Returns `true` when `key` is one of the canonical unnumbered sub-workflow event key prefixes.
pub fn is_event_key_prefix(key: &str) -> bool {
    EVENT_KEY_PREFIXES.contains(&key)
}

/// Parses the 1-based numeric ordinal from a `<prefix>_<digits>` event key.
pub fn parse_numbered_event_ordinal(key: &str, prefix: &str) -> Option<usize> {
    let suffix = key.strip_prefix(prefix)?.strip_prefix('_')?;
    if suffix.is_empty() || !suffix.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let ordinal = suffix.parse::<usize>().ok()?;
    (ordinal >= 1).then_some(ordinal)
}

/// Returns `true` when `key` matches `<prefix>_<digits>` (1-based numbered event key).
pub fn is_numbered_event_key_for_prefix(key: &str, prefix: &str) -> bool {
    parse_numbered_event_ordinal(key, prefix).is_some()
}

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
        let repository =
            crate::domains::connectors::github::detect_github_owner_repo(worktree_path)
                .or_else(|| {
                    crate::domains::connectors::github::detect_github_owner_repo(&task.project_path)
                })
                .map(|(owner, repo)| format!("{owner}/{repo}"))
                .or_else(|| {
                    crate::text::trim_non_empty_str(task.issue_repo.as_deref())
                        .map(ToString::to_string)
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
#[serde(deny_unknown_fields)]
pub struct StepRecord {
    pub name: String,
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PrConflictEventRecord {
    pub target_branch: String,
    pub status: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PrMergedEventRecord {
    #[serde(default)]
    pub source_branch: String,
    #[serde(default)]
    pub target_branch: String,
    #[serde(default)]
    pub pr_title: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PrReadyForReviewEventRecord {
    #[serde(default)]
    pub source_branch: String,
    #[serde(default)]
    pub target_branch: String,
    #[serde(default)]
    pub pr_title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct CodeReviewEventRecord {
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct ManualEventRecord {
    pub prompt: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct FailureEventRecord {
    pub output: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct PrActionFailureEventRecord {
    pub workflow: String,
    pub status: String,
    pub step: String,
    pub logs: String,
}

/// Polymorphic entry stored under `Blackboard::steps`.
/// Variant declaration order + `deny_unknown_fields` on each struct ensures
/// `{"name", "output"}` (`Step`), `{"target_branch", "status"}` (`PrConflict`),
/// `{"output"}` (`CodeReview`), `{"prompt"}` (`Manual`),
/// `{"workflow", "status", "step", "logs"}` (`PrActionFailure`), and
/// `{"source_branch", "target_branch", "pr_title"}` or legacy `{}` (`PrMerged`),
/// and `pr_ready_for_review_event_<n>` (`PrReadyForReview`). `Blackboard::steps` additionally uses
/// key-prefix disambiguation so `failure_event_<n>` (`{"output"}`) round-trips as `Failure` and
/// `pr_ready_for_review_event_<n>` round-trips as `PrReadyForReview`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(untagged)]
pub enum BlackboardStepRecord {
    Step(StepRecord),
    PrConflict(PrConflictEventRecord),
    PrActionFailure(PrActionFailureEventRecord),
    CodeReview(CodeReviewEventRecord),
    Manual(ManualEventRecord),
    Failure(FailureEventRecord),
    PrMerged(PrMergedEventRecord),
    PrReadyForReview(PrReadyForReviewEventRecord),
}

impl BlackboardStepRecord {
    pub fn as_step(&self) -> Option<&StepRecord> {
        match self {
            Self::Step(rec) => Some(rec),
            _ => None,
        }
    }

    pub fn as_pr_conflict(&self) -> Option<&PrConflictEventRecord> {
        match self {
            Self::PrConflict(rec) => Some(rec),
            _ => None,
        }
    }

    pub fn as_pr_merged(&self) -> Option<&PrMergedEventRecord> {
        match self {
            Self::PrMerged(rec) => Some(rec),
            _ => None,
        }
    }

    pub fn as_pr_ready_for_review(&self) -> Option<&PrReadyForReviewEventRecord> {
        match self {
            Self::PrReadyForReview(rec) => Some(rec),
            _ => None,
        }
    }

    pub fn as_code_review(&self) -> Option<&CodeReviewEventRecord> {
        match self {
            Self::CodeReview(rec) => Some(rec),
            _ => None,
        }
    }

    pub fn as_manual(&self) -> Option<&ManualEventRecord> {
        match self {
            Self::Manual(rec) => Some(rec),
            _ => None,
        }
    }

    pub fn as_failure(&self) -> Option<&FailureEventRecord> {
        match self {
            Self::Failure(rec) => Some(rec),
            _ => None,
        }
    }

    pub fn as_pr_action_failure(&self) -> Option<&PrActionFailureEventRecord> {
        match self {
            Self::PrActionFailure(rec) => Some(rec),
            _ => None,
        }
    }

    /// Resolves a dot-path leaf field name on this step/event record.
    pub fn resolve_field(&self, field: &str) -> Option<&str> {
        match (self, field) {
            (Self::Step(rec), "name") => Some(rec.name.as_str()),
            (Self::Step(rec), "output") => Some(rec.output.as_str()),
            (Self::PrConflict(rec), "target_branch") => Some(rec.target_branch.as_str()),
            (Self::PrConflict(rec), "status") => Some(rec.status.as_str()),
            (Self::PrActionFailure(rec), "workflow") => Some(rec.workflow.as_str()),
            (Self::PrActionFailure(rec), "status") => Some(rec.status.as_str()),
            (Self::PrActionFailure(rec), "step") => Some(rec.step.as_str()),
            (Self::PrActionFailure(rec), "logs") => Some(rec.logs.as_str()),
            (Self::PrMerged(rec), "source_branch") => Some(rec.source_branch.as_str()),
            (Self::PrMerged(rec), "target_branch") => Some(rec.target_branch.as_str()),
            (Self::PrMerged(rec), "pr_title") => Some(rec.pr_title.as_str()),
            (Self::PrReadyForReview(rec), "source_branch") => Some(rec.source_branch.as_str()),
            (Self::PrReadyForReview(rec), "target_branch") => Some(rec.target_branch.as_str()),
            (Self::PrReadyForReview(rec), "pr_title") => Some(rec.pr_title.as_str()),
            (Self::CodeReview(rec), "output") => Some(rec.output.as_str()),
            (Self::Manual(rec), "prompt") => Some(rec.prompt.as_str()),
            (Self::Failure(rec), "output") => Some(rec.output.as_str()),
            _ => None,
        }
    }

    /// Converts all fields on this record into an ordered map of field names to string values.
    pub fn to_fields_map(&self) -> BTreeMap<String, String> {
        let mut fields = BTreeMap::new();
        match self {
            Self::Step(rec) => {
                fields.insert("name".to_string(), rec.name.clone());
                fields.insert("output".to_string(), rec.output.clone());
            }
            Self::PrConflict(rec) => {
                fields.insert("target_branch".to_string(), rec.target_branch.clone());
                fields.insert("status".to_string(), rec.status.clone());
            }
            Self::PrActionFailure(rec) => {
                fields.insert("workflow".to_string(), rec.workflow.clone());
                fields.insert("status".to_string(), rec.status.clone());
                fields.insert("step".to_string(), rec.step.clone());
                fields.insert("logs".to_string(), rec.logs.clone());
            }
            Self::PrMerged(rec) => {
                fields.insert("source_branch".to_string(), rec.source_branch.clone());
                fields.insert("target_branch".to_string(), rec.target_branch.clone());
                fields.insert("pr_title".to_string(), rec.pr_title.clone());
            }
            Self::PrReadyForReview(rec) => {
                fields.insert("source_branch".to_string(), rec.source_branch.clone());
                fields.insert("target_branch".to_string(), rec.target_branch.clone());
                fields.insert("pr_title".to_string(), rec.pr_title.clone());
            }
            Self::CodeReview(rec) => {
                fields.insert("output".to_string(), rec.output.clone());
            }
            Self::Manual(rec) => {
                fields.insert("prompt".to_string(), rec.prompt.clone());
            }
            Self::Failure(rec) => {
                fields.insert("output".to_string(), rec.output.clone());
            }
        }
        fields
    }
}

impl From<StepRecord> for BlackboardStepRecord {
    fn from(value: StepRecord) -> Self {
        Self::Step(value)
    }
}

impl From<PrConflictEventRecord> for BlackboardStepRecord {
    fn from(value: PrConflictEventRecord) -> Self {
        Self::PrConflict(value)
    }
}

impl From<PrMergedEventRecord> for BlackboardStepRecord {
    fn from(value: PrMergedEventRecord) -> Self {
        Self::PrMerged(value)
    }
}

impl From<PrReadyForReviewEventRecord> for BlackboardStepRecord {
    fn from(value: PrReadyForReviewEventRecord) -> Self {
        Self::PrReadyForReview(value)
    }
}

impl From<CodeReviewEventRecord> for BlackboardStepRecord {
    fn from(value: CodeReviewEventRecord) -> Self {
        Self::CodeReview(value)
    }
}

impl From<ManualEventRecord> for BlackboardStepRecord {
    fn from(value: ManualEventRecord) -> Self {
        Self::Manual(value)
    }
}

impl From<FailureEventRecord> for BlackboardStepRecord {
    fn from(value: FailureEventRecord) -> Self {
        Self::Failure(value)
    }
}

impl From<PrActionFailureEventRecord> for BlackboardStepRecord {
    fn from(value: PrActionFailureEventRecord) -> Self {
        Self::PrActionFailure(value)
    }
}

fn deserialize_steps_map<'de, D>(
    deserializer: D,
) -> Result<BTreeMap<String, BlackboardStepRecord>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let raw: BTreeMap<String, serde_json::Value> = BTreeMap::deserialize(deserializer)?;
    let mut out = BTreeMap::new();
    for (key, value) in raw {
        let record = if is_numbered_event_key_for_prefix(&key, FAILURE_EVENT_KEY_PREFIX)
            && let Ok(failure) = serde_json::from_value::<FailureEventRecord>(value.clone())
        {
            BlackboardStepRecord::Failure(failure)
        } else if is_numbered_event_key_for_prefix(&key, PR_READY_FOR_REVIEW_EVENT_KEY_PREFIX)
            && let Ok(ready) = serde_json::from_value::<PrReadyForReviewEventRecord>(value.clone())
        {
            BlackboardStepRecord::PrReadyForReview(ready)
        } else {
            serde_json::from_value::<BlackboardStepRecord>(value)
                .map_err(serde::de::Error::custom)?
        };
        out.insert(key, record);
    }
    Ok(out)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Blackboard {
    pub workflow: WorkflowContext,
    pub task: TaskContext,
    #[serde(deserialize_with = "deserialize_steps_map")]
    pub steps: BTreeMap<String, BlackboardStepRecord>,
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

    /// Writes a step or event record at a validated `steps.<step_key>` path.
    /// Returns an error for any write outside `steps.<step_key>`.
    pub fn write_path(
        &mut self,
        path: &str,
        record: impl Into<BlackboardStepRecord>,
    ) -> Result<(), BlackboardError> {
        let validated = StepBlackboardPath::parse(path)?;
        self.steps
            .insert(validated.step_key().to_string(), record.into());
        Ok(())
    }

    fn record_entry(
        &mut self,
        key_prefix: &str,
        record: impl Into<BlackboardStepRecord>,
    ) -> Result<String, BlackboardError> {
        let key = self.next_step_key(key_prefix);
        let path = format!("{STEPS_NAMESPACE_PREFIX}{key}");
        self.write_path(&path, record)?;
        Ok(key)
    }

    /// Allocates the next 1-based step key for `step_name`, writes the step record under
    /// `steps.<step_key>`, and returns the allocated key.
    pub fn record_step_output(
        &mut self,
        step_name: &str,
        output: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        self.record_entry(
            step_name,
            StepRecord {
                name: step_name.to_string(),
                output: output.into(),
            },
        )
    }

    /// Allocates the next 1-based `pr_conflict_event_<number>` key under `steps`,
    /// writes the conflict event record, and returns the allocated key.
    pub fn record_pr_conflict_event(
        &mut self,
        target_branch: impl Into<String>,
        status: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        self.record_entry(
            PR_CONFLICT_EVENT_KEY_PREFIX,
            PrConflictEventRecord {
                target_branch: target_branch.into(),
                status: status.into(),
            },
        )
    }

    /// Allocates the next 1-based `pr_merged_event_<number>` key under `steps`,
    /// writes the merged PR event record, and returns the allocated key.
    pub fn record_pr_merged_event(
        &mut self,
        source_branch: impl Into<String>,
        target_branch: impl Into<String>,
        pr_title: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        self.record_entry(
            PR_MERGED_EVENT_KEY_PREFIX,
            PrMergedEventRecord {
                source_branch: source_branch.into(),
                target_branch: target_branch.into(),
                pr_title: pr_title.into(),
            },
        )
    }

    /// Allocates the next 1-based `pr_ready_for_review_event_<number>` key under `steps`,
    /// writes the PR ready-for-review event record, and returns the allocated key.
    pub fn record_pr_ready_for_review_event(
        &mut self,
        source_branch: impl Into<String>,
        target_branch: impl Into<String>,
        pr_title: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        self.record_entry(
            PR_READY_FOR_REVIEW_EVENT_KEY_PREFIX,
            PrReadyForReviewEventRecord {
                source_branch: source_branch.into(),
                target_branch: target_branch.into(),
                pr_title: pr_title.into(),
            },
        )
    }

    /// Allocates the next 1-based `code_review_event_<number>` key under `steps`,
    /// writes the review output record, and returns the allocated key.
    pub fn record_pr_review_event(
        &mut self,
        output: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        self.record_entry(
            CODE_REVIEW_EVENT_KEY_PREFIX,
            CodeReviewEventRecord {
                output: output.into(),
            },
        )
    }

    /// Allocates the next 1-based `manual_event_<number>` key under `steps`,
    /// writes the manual input prompt record, and returns the allocated key.
    pub fn record_manual_event(
        &mut self,
        prompt: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        self.record_entry(
            MANUAL_EVENT_KEY_PREFIX,
            ManualEventRecord {
                prompt: prompt.into(),
            },
        )
    }

    /// Allocates the next 1-based `failure_event_<number>` key under `steps`,
    /// writes the complete failure output record, and returns the allocated key.
    pub fn record_failure_event(
        &mut self,
        output: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        self.record_entry(
            FAILURE_EVENT_KEY_PREFIX,
            FailureEventRecord {
                output: output.into(),
            },
        )
    }

    /// Allocates the next 1-based `pr_action_failure_event_<number>` key under `steps`,
    /// writes the GitHub Action failure context (`workflow`, `status`, `step`, `logs`),
    /// and returns the allocated key.
    pub fn record_pr_action_failure_event(
        &mut self,
        workflow: impl Into<String>,
        status: impl Into<String>,
        step: impl Into<String>,
        logs: impl Into<String>,
    ) -> Result<String, BlackboardError> {
        self.record_entry(
            PR_ACTION_FAILURE_EVENT_KEY_PREFIX,
            PrActionFailureEventRecord {
                workflow: workflow.into(),
                status: status.into(),
                step: step.into(),
                logs: logs.into(),
            },
        )
    }

    /// Returns the highest-numbered `<prefix>_<n>` event key recorded under `steps`.
    pub fn latest_event_key(&self, prefix: &str) -> Option<&str> {
        self.steps
            .keys()
            .filter_map(|key| {
                parse_numbered_event_ordinal(key, prefix).map(|ordinal| (key.as_str(), ordinal))
            })
            .max_by_key(|(_, ordinal)| *ordinal)
            .map(|(key, _)| key)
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

/// Resolved blackboard entry mapped to a specific `task_steps.step_key`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TaskStepBlackboardContext {
    pub blackboard_key: String,
    pub fields: BTreeMap<String, String>,
}

/// Full task blackboard payload exposed to the frontend, including per-step mappings.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct TaskBlackboard {
    pub workflow: WorkflowContext,
    pub task: TaskContext,
    pub steps: BTreeMap<String, BlackboardStepRecord>,
    pub step_contexts: BTreeMap<String, TaskStepBlackboardContext>,
}

/// Returns whether a regular workflow step's output is recorded on the task blackboard upon completion.
pub fn is_step_recorded_on_blackboard(step: &db::TaskStep) -> bool {
    step.status == db::STEP_STATUS_COMPLETED
        && step.step_key != STEP_WORKTREE_CREATED
        && step.step_key != STEP_PROJECT_SETUP
        && step.step_key != super::STEP_WORKFLOW_GRAPH
        && step.step_type != super::STEP_TYPE_WORKFLOW_GRAPH
        && step.step_type != super::STEP_TYPE_LOOP_GROUP
        && step.step_type != workflow_spec::NODE_TYPE_START
        && step.step_type != workflow_spec::NODE_TYPE_END
        && step.step_type != workflow_spec::STEP_TYPE_SLACK_NOTIFICATION
        && step.step_type != workflow_spec::STEP_TYPE_FAILURE_SUB_WORKFLOW
        && sub_workflow_event_prefix_for_step_type(&step.step_type).is_none()
        && !super::engine::is_sidekick_issue_update_step(step)
}

fn parse_numbered_step_key(key: &str) -> Option<(&str, usize)> {
    let (prefix, suffix) = key.rsplit_once('_')?;
    if prefix.is_empty() || suffix.is_empty() || !suffix.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let ordinal = suffix.parse::<usize>().ok()?;
    (ordinal >= 1).then_some((prefix, ordinal))
}

fn sub_workflow_event_prefix_for_step_type(step_type: &str) -> Option<&'static str> {
    match step_type {
        workflow_spec::STEP_TYPE_PR_REVIEW => Some(CODE_REVIEW_EVENT_KEY_PREFIX),
        workflow_spec::STEP_TYPE_PR_CONFLICT => Some(PR_CONFLICT_EVENT_KEY_PREFIX),
        workflow_spec::STEP_TYPE_PR_MERGED => Some(PR_MERGED_EVENT_KEY_PREFIX),
        workflow_spec::STEP_TYPE_PR_READY_FOR_REVIEW => Some(PR_READY_FOR_REVIEW_EVENT_KEY_PREFIX),
        "pr_manual" => Some(MANUAL_EVENT_KEY_PREFIX),
        workflow_spec::STEP_TYPE_PR_ACTION_FAILURE => Some(PR_ACTION_FAILURE_EVENT_KEY_PREFIX),
        _ => None,
    }
}

fn map_sub_workflow_event_steps(
    blackboard: &Blackboard,
    task_steps: &[db::TaskStep],
    out: &mut BTreeMap<String, TaskStepBlackboardContext>,
) {
    let mut ordinals: HashMap<&'static str, usize> = HashMap::new();
    let mut failure_steps: Vec<&db::TaskStep> = Vec::new();

    for step in task_steps {
        if step.step_type == workflow_spec::STEP_TYPE_FAILURE_SUB_WORKFLOW {
            failure_steps.push(step);
            continue;
        }
        let Some(event_prefix) = sub_workflow_event_prefix_for_step_type(&step.step_type) else {
            continue;
        };
        let next_ordinal = ordinals.entry(event_prefix).or_insert(0);
        *next_ordinal += 1;
        let event_key = format!("{event_prefix}_{}", *next_ordinal);
        if let Some(record) = blackboard.steps.get(&event_key) {
            out.insert(
                step.step_key.clone(),
                TaskStepBlackboardContext {
                    blackboard_key: event_key,
                    fields: record.to_fields_map(),
                },
            );
        }
    }

    if failure_steps.is_empty() {
        return;
    }

    let mut failure_records: Vec<(&str, usize, &FailureEventRecord)> = blackboard
        .steps
        .iter()
        .filter_map(|(key, rec)| {
            let ordinal = parse_numbered_event_ordinal(key, FAILURE_EVENT_KEY_PREFIX)?;
            let failure = rec.as_failure()?;
            Some((key.as_str(), ordinal, failure))
        })
        .collect();
    failure_records.sort_by_key(|(_, ordinal, _)| *ordinal);

    if failure_records.is_empty() {
        return;
    }

    let mut used = vec![false; failure_records.len()];
    for (idx, step) in failure_steps.iter().enumerate() {
        let script_output = step
            .config_json
            .as_deref()
            .and_then(|raw| {
                serde_json::from_str::<workflow_spec::FailureSubWorkflowStepConfig>(raw).ok()
            })
            .map(|cfg| cfg.script_output);

        let matched_idx = script_output
            .as_deref()
            .and_then(|expected| {
                failure_records
                    .iter()
                    .enumerate()
                    .rev()
                    .find(|(rec_idx, (_, _, rec))| !used[*rec_idx] && rec.output == expected)
                    .map(|(rec_idx, _)| rec_idx)
            })
            .or_else(|| {
                if failure_steps.len() == 1 {
                    used.iter().rposition(|is_used| !*is_used)
                } else if idx < failure_records.len() && !used[idx] {
                    Some(idx)
                } else {
                    None
                }
            });

        if let Some(rec_idx) = matched_idx {
            used[rec_idx] = true;
            let (key, _, rec) = failure_records[rec_idx];
            out.insert(
                step.step_key.clone(),
                TaskStepBlackboardContext {
                    blackboard_key: key.to_string(),
                    fields: BlackboardStepRecord::Failure(rec.clone()).to_fields_map(),
                },
            );
        }
    }
}

fn map_regular_completed_steps(
    blackboard: &Blackboard,
    task_steps: &[db::TaskStep],
    out: &mut BTreeMap<String, TaskStepBlackboardContext>,
) {
    let mut records_by_prefix: HashMap<String, Vec<(&str, usize, &StepRecord)>> = HashMap::new();
    for (key, rec) in &blackboard.steps {
        let Some(step_rec) = rec.as_step() else {
            continue;
        };
        let Some((prefix, ordinal)) = parse_numbered_step_key(key) else {
            continue;
        };
        records_by_prefix
            .entry(prefix.to_string())
            .or_default()
            .push((key.as_str(), ordinal, step_rec));
    }
    for group in records_by_prefix.values_mut() {
        group.sort_by_key(|(_, ordinal, _)| *ordinal);
    }

    let mut steps_by_prefix: HashMap<String, Vec<&db::TaskStep>> = HashMap::new();
    for step in task_steps {
        if !is_step_recorded_on_blackboard(step) {
            continue;
        }
        steps_by_prefix
            .entry(sanitize_step_name(&step.title))
            .or_default()
            .push(step);
    }

    for (prefix, mut eligible_steps) in steps_by_prefix {
        let Some(candidates) = records_by_prefix.get(&prefix) else {
            continue;
        };
        eligible_steps.sort_by(|a, b| {
            let a_ts = a.completed_at.as_deref().unwrap_or("");
            let b_ts = b.completed_at.as_deref().unwrap_or("");
            a_ts.cmp(b_ts).then_with(|| a.id.cmp(&b.id))
        });

        if candidates.len() == eligible_steps.len() {
            for (step, (key, _, rec)) in eligible_steps.iter().zip(candidates.iter()) {
                out.insert(
                    step.step_key.clone(),
                    TaskStepBlackboardContext {
                        blackboard_key: (*key).to_string(),
                        fields: BlackboardStepRecord::Step((*rec).clone()).to_fields_map(),
                    },
                );
            }
            continue;
        }

        let mut used_candidates = vec![false; candidates.len()];
        let mut matched_steps: Vec<Option<usize>> = vec![None; eligible_steps.len()];

        // First pass (latest completed first): prefer exact title + logs match.
        for (step_idx, step) in eligible_steps.iter().enumerate().rev() {
            if let Some(cand_idx) = candidates
                .iter()
                .enumerate()
                .rev()
                .find(|(idx, (_, _, rec))| {
                    !used_candidates[*idx] && rec.name == step.title && rec.output == step.logs
                })
                .map(|(idx, _)| idx)
            {
                used_candidates[cand_idx] = true;
                matched_steps[step_idx] = Some(cand_idx);
            }
        }

        // Second pass (latest completed first): pair remaining steps with latest unused matching candidate.
        for (step_idx, step) in eligible_steps.iter().enumerate().rev() {
            if matched_steps[step_idx].is_some() {
                continue;
            }
            let cand_idx = candidates
                .iter()
                .enumerate()
                .rev()
                .find(|(idx, (_, _, rec))| !used_candidates[*idx] && rec.name == step.title)
                .or_else(|| {
                    candidates
                        .iter()
                        .enumerate()
                        .rev()
                        .find(|(idx, _)| !used_candidates[*idx])
                })
                .map(|(idx, _)| idx);
            if let Some(idx) = cand_idx {
                used_candidates[idx] = true;
                matched_steps[step_idx] = Some(idx);
            }
        }

        for (step_idx, maybe_cand_idx) in matched_steps.into_iter().enumerate() {
            if let Some(cand_idx) = maybe_cand_idx {
                let (key, _, rec) = candidates[cand_idx];
                out.insert(
                    eligible_steps[step_idx].step_key.clone(),
                    TaskStepBlackboardContext {
                        blackboard_key: key.to_string(),
                        fields: BlackboardStepRecord::Step(rec.clone()).to_fields_map(),
                    },
                );
            }
        }
    }
}

/// Maps persisted `task_steps` to their generated `Blackboard::steps` context entries.
pub fn map_task_steps_to_blackboard(
    blackboard: &Blackboard,
    task_steps: &[db::TaskStep],
) -> BTreeMap<String, TaskStepBlackboardContext> {
    let mut out = BTreeMap::new();
    map_sub_workflow_event_steps(blackboard, task_steps, &mut out);
    map_regular_completed_steps(blackboard, task_steps, &mut out);
    out
}

/// Parses raw persisted blackboard JSON and maps `task_steps` to their generated entries.
/// Logs and returns `None` when the persisted JSON is malformed.
pub fn build_task_blackboard_from_json(
    raw_json: &str,
    task_steps: &[db::TaskStep],
) -> Option<TaskBlackboard> {
    let blackboard = match Blackboard::from_json(raw_json) {
        Ok(bb) => bb,
        Err(err) => {
            crate::logging::warn(
                "workflow_runner.blackboard",
                "Failed to parse persisted task blackboard JSON",
                serde_json::json!({ "origin_error": err.to_string() }),
            );
            return None;
        }
    };
    let step_contexts = map_task_steps_to_blackboard(&blackboard, task_steps);
    Some(TaskBlackboard {
        workflow: blackboard.workflow,
        task: blackboard.task,
        steps: blackboard.steps,
        step_contexts,
    })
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

        assert_eq!(
            bb.steps["create_workflow_1"].as_step().unwrap().name,
            "Create workflow"
        );
        assert_eq!(
            bb.steps["create_workflow_1"].as_step().unwrap().output,
            "out1"
        );
        assert_eq!(
            bb.steps["create_workflow_2"].as_step().unwrap().name,
            "Create-Workflow!"
        );
        assert_eq!(
            bb.steps["create_workflow_2"].as_step().unwrap().output,
            "out2"
        );
        assert_eq!(
            bb.steps["create_workflow_3"].as_step().unwrap().name,
            "  CREATE   WORKFLOW "
        );
        assert_eq!(
            bb.steps["create_workflow_3"].as_step().unwrap().output,
            "out3"
        );
        assert_eq!(bb.steps["step_1"].as_step().unwrap().name, "!!!");
        assert_eq!(bb.steps["step_1"].as_step().unwrap().output, "fallback1");
        assert_eq!(bb.steps["step_2"].as_step().unwrap().name, "   ");
        assert_eq!(bb.steps["step_2"].as_step().unwrap().output, "fallback2");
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
        assert_eq!(
            bb.steps.get("custom_1"),
            Some(&BlackboardStepRecord::Step(rec))
        );
    }

    #[test]
    fn from_json_returns_deserialization_error_on_invalid_payload() {
        let err = Blackboard::from_json("{not valid json").unwrap_err();
        assert!(matches!(err, BlackboardError::Deserialization(_)));
    }

    #[test]
    fn pr_event_records_increment_counters_serialize_expected_shapes_and_round_trip() {
        let mut bb = Blackboard::default();

        let s1 = bb
            .record_step_output("Create Pull Request", "https://github.com/acme/web/pull/1")
            .unwrap();
        let c1 = bb
            .record_pr_conflict_event(
                "main",
                "Target branch: main\n\nConflicting files:\n- src/lib.rs",
            )
            .unwrap();
        let c2 = bb
            .record_pr_conflict_event("release/v2", "Target branch: release/v2")
            .unwrap();
        let m1 = bb
            .record_pr_merged_event("feat/gh-149", "main", "Add merged sub-workflow")
            .unwrap();
        let m2 = bb
            .record_pr_merged_event("feat/gh-150", "release/v2", "Fix release script")
            .unwrap();
        let r1 = bb
            .record_pr_review_event("Review summary by @alice:\nPlease add tests")
            .unwrap();
        let r2 = bb
            .record_pr_review_event("Review summary by @bob:\nLooks good")
            .unwrap();
        let man1 = bb.record_manual_event("Add edge-case unit tests").unwrap();
        let fail1 = bb
            .record_failure_event("error[E0308]: mismatched types\nexit 1")
            .unwrap();

        assert_eq!(s1, "create_pull_request_1");
        assert_eq!(c1, "pr_conflict_event_1");
        assert_eq!(c2, "pr_conflict_event_2");
        assert_eq!(m1, "pr_merged_event_1");
        assert_eq!(m2, "pr_merged_event_2");
        assert_eq!(r1, "code_review_event_1");
        assert_eq!(r2, "code_review_event_2");
        assert_eq!(man1, "manual_event_1");
        assert_eq!(fail1, "failure_event_1");

        let json = bb.to_json().unwrap();
        let val: serde_json::Value = serde_json::from_str(&json).unwrap();
        assert_eq!(
            val["steps"],
            serde_json::json!({
                "create_pull_request_1": {
                    "name": "Create Pull Request",
                    "output": "https://github.com/acme/web/pull/1"
                },
                "pr_conflict_event_1": {
                    "target_branch": "main",
                    "status": "Target branch: main\n\nConflicting files:\n- src/lib.rs"
                },
                "pr_conflict_event_2": {
                    "target_branch": "release/v2",
                    "status": "Target branch: release/v2"
                },
                "pr_merged_event_1": {
                    "source_branch": "feat/gh-149",
                    "target_branch": "main",
                    "pr_title": "Add merged sub-workflow"
                },
                "pr_merged_event_2": {
                    "source_branch": "feat/gh-150",
                    "target_branch": "release/v2",
                    "pr_title": "Fix release script"
                },
                "code_review_event_1": {
                    "output": "Review summary by @alice:\nPlease add tests"
                },
                "code_review_event_2": {
                    "output": "Review summary by @bob:\nLooks good"
                },
                "manual_event_1": {
                    "prompt": "Add edge-case unit tests"
                },
                "failure_event_1": {
                    "output": "error[E0308]: mismatched types\nexit 1"
                }
            })
        );

        let round_tripped = Blackboard::from_json(&json).unwrap();
        assert_eq!(round_tripped, bb);

        assert_eq!(
            round_tripped.steps["pr_conflict_event_1"].resolve_field("target_branch"),
            Some("main")
        );
        assert_eq!(
            round_tripped.steps["pr_conflict_event_1"].resolve_field("status"),
            Some("Target branch: main\n\nConflicting files:\n- src/lib.rs")
        );
        assert_eq!(
            round_tripped.steps["pr_conflict_event_1"].resolve_field("output"),
            None
        );
        assert_eq!(
            round_tripped.steps["pr_merged_event_1"].as_pr_merged(),
            Some(&PrMergedEventRecord {
                source_branch: "feat/gh-149".to_string(),
                target_branch: "main".to_string(),
                pr_title: "Add merged sub-workflow".to_string(),
            })
        );
        assert_eq!(
            round_tripped.steps["pr_merged_event_1"].resolve_field("source_branch"),
            Some("feat/gh-149")
        );
        assert_eq!(
            round_tripped.steps["pr_merged_event_1"].resolve_field("target_branch"),
            Some("main")
        );
        assert_eq!(
            round_tripped.steps["pr_merged_event_1"].resolve_field("pr_title"),
            Some("Add merged sub-workflow")
        );
        assert_eq!(
            round_tripped.steps["pr_merged_event_1"].resolve_field("output"),
            None
        );
        assert_eq!(
            round_tripped.steps["code_review_event_1"].resolve_field("output"),
            Some("Review summary by @alice:\nPlease add tests")
        );
        assert_eq!(
            round_tripped.steps["code_review_event_1"].resolve_field("name"),
            None
        );
        assert_eq!(
            round_tripped.steps["manual_event_1"].as_manual(),
            Some(&ManualEventRecord {
                prompt: "Add edge-case unit tests".to_string(),
            })
        );
        assert_eq!(
            round_tripped.steps["manual_event_1"].resolve_field("prompt"),
            Some("Add edge-case unit tests")
        );
        assert_eq!(
            round_tripped.steps["failure_event_1"].as_failure(),
            Some(&FailureEventRecord {
                output: "error[E0308]: mismatched types\nexit 1".to_string(),
            })
        );
        assert_eq!(
            round_tripped.steps["failure_event_1"].resolve_field("output"),
            Some("error[E0308]: mismatched types\nexit 1")
        );
    }

    #[test]
    fn deserializes_legacy_empty_pr_merged_event_record() {
        let legacy_json = serde_json::json!({
            "workflow": {
                "project": "p",
                "repository": "acme/web",
                "branch": "feat/x",
                "pr_url": "https://github.com/acme/web/pull/1"
            },
            "task": {
                "key": "SF-1",
                "title": "Legacy merged",
                "description": "",
                "url": "",
                "additional_context": ""
            },
            "steps": {
                "pr_merged_event_1": {}
            }
        })
        .to_string();

        let bb = Blackboard::from_json(&legacy_json).unwrap();
        let rec = bb.steps["pr_merged_event_1"].as_pr_merged().unwrap();
        assert_eq!(rec, &PrMergedEventRecord::default());
        assert_eq!(
            bb.steps["pr_merged_event_1"].resolve_field("source_branch"),
            Some("")
        );
        assert_eq!(
            bb.steps["pr_merged_event_1"].resolve_field("target_branch"),
            Some("")
        );
        assert_eq!(
            bb.steps["pr_merged_event_1"].resolve_field("pr_title"),
            Some("")
        );
        assert_eq!(bb.steps["pr_merged_event_1"].resolve_field("output"), None);
    }

    #[test]
    fn latest_event_key_selects_highest_numeric_ordinal() {
        let mut bb = Blackboard::default();
        assert_eq!(bb.latest_event_key(FAILURE_EVENT_KEY_PREFIX), None);
        assert_eq!(
            parse_numbered_event_ordinal("failure_event_0", FAILURE_EVENT_KEY_PREFIX),
            None
        );
        assert_eq!(
            parse_numbered_event_ordinal("failure_event_+1", FAILURE_EVENT_KEY_PREFIX),
            None
        );

        for i in 1..=10 {
            bb.record_failure_event(format!("failure {i}")).unwrap();
        }
        assert_eq!(
            bb.latest_event_key(FAILURE_EVENT_KEY_PREFIX),
            Some("failure_event_10")
        );
    }

    #[test]
    fn pr_action_failure_event_round_trips_and_resolves_fields() {
        let mut bb = Blackboard::default();
        let key_failed = bb
            .record_pr_action_failure_event(
                "CI",
                "failed",
                "Run tests",
                "AssertionError: expected 1 to equal 2",
            )
            .unwrap();
        assert_eq!(key_failed, "pr_action_failure_event_1");

        let key_cancelled = bb
            .record_pr_action_failure_event("Deploy", "cancelled", "Wait for approval", "")
            .unwrap();
        assert_eq!(key_cancelled, "pr_action_failure_event_2");

        let raw = bb.to_json().unwrap();
        let parsed = Blackboard::from_json(&raw).unwrap();
        assert!(is_event_key_prefix(PR_ACTION_FAILURE_EVENT_KEY_PREFIX));

        let failed_rec = parsed.steps["pr_action_failure_event_1"]
            .as_pr_action_failure()
            .expect("expected PrActionFailure variant");
        assert_eq!(
            failed_rec,
            &PrActionFailureEventRecord {
                workflow: "CI".to_string(),
                status: "failed".to_string(),
                step: "Run tests".to_string(),
                logs: "AssertionError: expected 1 to equal 2".to_string(),
            }
        );
        assert_eq!(
            parsed.steps["pr_action_failure_event_1"].resolve_field("workflow"),
            Some("CI")
        );
        assert_eq!(
            parsed.steps["pr_action_failure_event_1"].resolve_field("status"),
            Some("failed")
        );
        assert_eq!(
            parsed.steps["pr_action_failure_event_1"].resolve_field("step"),
            Some("Run tests")
        );
        assert_eq!(
            parsed.steps["pr_action_failure_event_1"].resolve_field("logs"),
            Some("AssertionError: expected 1 to equal 2")
        );
        assert_eq!(
            parsed.steps["pr_action_failure_event_1"].resolve_field("output"),
            None
        );

        assert_eq!(
            parsed.steps["pr_action_failure_event_2"].resolve_field("status"),
            Some("cancelled")
        );
        assert_eq!(
            parsed.latest_event_key(PR_ACTION_FAILURE_EVENT_KEY_PREFIX),
            Some("pr_action_failure_event_2")
        );
    }

    fn make_step(
        id: i64,
        step_key: &str,
        step_type: &str,
        title: &str,
        status: &str,
        logs: &str,
        completed_at: Option<&str>,
    ) -> db::TaskStep {
        db::TaskStep {
            id,
            task_id: 1,
            step_key: step_key.to_string(),
            step_type: step_type.to_string(),
            title: title.to_string(),
            status: status.to_string(),
            subtitle: None,
            logs: logs.to_string(),
            config_json: None,
            exit_envelope: None,
            started_at: Some("2026-12-20T10:00:00Z".to_string()),
            completed_at: completed_at.map(ToString::to_string),
            created_at: "2026-12-20T10:00:00Z".to_string(),
        }
    }

    #[test]
    fn map_task_steps_to_blackboard_maps_parent_steps_events_sub_steps_and_excludes_ineligible() {
        let mut bb = Blackboard::new(
            WorkflowContext {
                project: "KlingKrunk".to_string(),
                repository: "acme/web".to_string(),
                branch: "feat/gh-222".to_string(),
                pr_url: "https://github.com/acme/web/pull/222".to_string(),
            },
            TaskContext {
                key: "GH-222".to_string(),
                title: "Add Context tab".to_string(),
                description: "Inspect blackboard".to_string(),
                url: "https://github.com/acme/web/issues/222".to_string(),
                additional_context: "Focus on drawer".to_string(),
            },
        );
        bb.record_step_output("Implement", "parent impl logs")
            .unwrap();
        bb.record_step_output(
            "Create Pull Request",
            "https://github.com/acme/web/pull/222",
        )
        .unwrap();
        bb.record_pr_review_event("Review by @alice").unwrap();
        bb.record_step_output("Implement", "sub-workflow impl logs")
            .unwrap();
        bb.record_pr_conflict_event("main", "Conflicting files:\n- src/App.svelte")
            .unwrap();
        bb.record_pr_merged_event("feat/gh-222", "main", "Add Context tab")
            .unwrap();
        bb.record_manual_event("Address nits").unwrap();
        bb.record_pr_action_failure_event("CI", "failed", "Test", "Assertion failed")
            .unwrap();
        bb.record_failure_event("Script exited with 1").unwrap();

        let mut sidekick_issue = make_step(
            99,
            "workflow_step_1_issue_update",
            "issue_update",
            "Update Issue",
            "completed",
            "updated",
            Some("2026-12-20T10:01:05Z"),
        );
        sidekick_issue.config_json = Some(
            r#"{"parent_step_key":"workflow_step_1","condition":"always","target_status":"Done"}"#
                .to_string(),
        );

        let mut failure_entry = make_step(
            10,
            "failure_workflow_step_3_step_0",
            "failure_sub_workflow",
            "Failure Sub-Workflow",
            "completed",
            "[Try 1/2] failed",
            Some("2026-12-20T10:06:00Z"),
        );
        failure_entry.config_json = Some(
            r#"{"parent_step_key":"workflow_step_3","try_count":1,"retry_limit":2,"script_output":"Script exited with 1"}"#
                .to_string(),
        );

        let steps = vec![
            make_step(
                1,
                STEP_WORKTREE_CREATED,
                "script",
                "Worktree created",
                "completed",
                "Created worktree",
                Some("2026-12-20T10:00:01Z"),
            ),
            make_step(
                2,
                STEP_PROJECT_SETUP,
                "script",
                "Project setup",
                "completed",
                "pnpm install",
                Some("2026-12-20T10:00:02Z"),
            ),
            make_step(
                3,
                "workflow_step_1",
                "ai_agent",
                "Implement",
                "completed",
                "parent impl logs",
                Some("2026-12-20T10:01:00Z"),
            ),
            make_step(
                4,
                "workflow_step_1_notify",
                "slack_notification",
                "Slack Notification",
                "completed",
                "notified",
                Some("2026-12-20T10:01:02Z"),
            ),
            sidekick_issue,
            make_step(
                5,
                "workflow_step_2",
                "create_pull_request",
                "Create Pull Request",
                "completed",
                "https://github.com/acme/web/pull/222",
                Some("2026-12-20T10:02:00Z"),
            ),
            make_step(
                6,
                "workflow_step_3",
                "script",
                "Run Tests",
                "failed",
                "Script exited with 1",
                None,
            ),
            make_step(
                7,
                "review_101_step_0",
                "pr_review",
                "PR Review · @alice",
                "completed",
                "Review by @alice",
                Some("2026-12-20T10:03:00Z"),
            ),
            make_step(
                8,
                "review_101_step_1",
                "ai_agent",
                "Implement",
                "completed",
                "sub-workflow impl logs",
                Some("2026-12-20T10:03:30Z"),
            ),
            make_step(
                9,
                "conflict_1_step_0",
                "pr_conflict",
                "Merge Conflict · main",
                "completed",
                "conflict",
                Some("2026-12-20T10:04:00Z"),
            ),
            make_step(
                11,
                "merged_1_step_0",
                "pr_merged",
                "PR Merged · #222",
                "completed",
                "merged",
                Some("2026-12-20T10:05:00Z"),
            ),
            make_step(
                12,
                "manual_1_step_0",
                "pr_manual",
                "Manual Sub-Workflow",
                "completed",
                "Address nits",
                Some("2026-12-20T10:05:30Z"),
            ),
            make_step(
                13,
                "action_failure_1_step_0",
                "pr_action_failure",
                "Action Failed · CI",
                "completed",
                "logs",
                Some("2026-12-20T10:05:45Z"),
            ),
            failure_entry,
        ];

        let json = bb.to_json().unwrap();
        let mapped = build_task_blackboard_from_json(&json, &steps).unwrap();

        assert_eq!(mapped.workflow.branch, "feat/gh-222");
        assert_eq!(mapped.task.key, "GH-222");

        // Excluded steps have no generated context.
        assert!(!mapped.step_contexts.contains_key(STEP_WORKTREE_CREATED));
        assert!(!mapped.step_contexts.contains_key(STEP_PROJECT_SETUP));
        assert!(!mapped.step_contexts.contains_key("workflow_step_1_notify"));
        assert!(
            !mapped
                .step_contexts
                .contains_key("workflow_step_1_issue_update")
        );
        assert!(!mapped.step_contexts.contains_key("workflow_step_3"));

        // Parent + sub-workflow steps sharing the same title disambiguate chronologically.
        assert_eq!(
            mapped.step_contexts["workflow_step_1"].blackboard_key,
            "implement_1"
        );
        assert_eq!(
            mapped.step_contexts["workflow_step_1"].fields["output"],
            "parent impl logs"
        );
        assert_eq!(
            mapped.step_contexts["review_101_step_1"].blackboard_key,
            "implement_2"
        );
        assert_eq!(
            mapped.step_contexts["review_101_step_1"].fields["output"],
            "sub-workflow impl logs"
        );

        assert_eq!(
            mapped.step_contexts["workflow_step_2"].blackboard_key,
            "create_pull_request_1"
        );
        assert_eq!(
            mapped.step_contexts["review_101_step_0"].blackboard_key,
            "code_review_event_1"
        );
        assert_eq!(
            mapped.step_contexts["review_101_step_0"].fields["output"],
            "Review by @alice"
        );
        assert_eq!(
            mapped.step_contexts["conflict_1_step_0"].fields["target_branch"],
            "main"
        );
        assert_eq!(
            mapped.step_contexts["merged_1_step_0"].fields["pr_title"],
            "Add Context tab"
        );
        assert_eq!(
            mapped.step_contexts["manual_1_step_0"].fields["prompt"],
            "Address nits"
        );
        assert_eq!(
            mapped.step_contexts["action_failure_1_step_0"].fields["workflow"],
            "CI"
        );
        assert_eq!(
            mapped.step_contexts["failure_workflow_step_3_step_0"].fields["output"],
            "Script exited with 1"
        );
    }

    #[test]
    fn map_task_steps_to_blackboard_prefers_latest_matching_output_after_retries() {
        let mut bb = Blackboard::default();
        bb.record_step_output("Run", "run1-first").unwrap();
        bb.record_step_output("Run", "run2-first").unwrap();
        bb.record_step_output("Run", "run2-retried").unwrap();

        let steps = vec![
            make_step(
                1,
                "workflow_step_1",
                "script",
                "Run",
                "completed",
                "run1-first",
                Some("2026-12-20T10:01:00Z"),
            ),
            make_step(
                2,
                "workflow_step_2",
                "script",
                "Run",
                "completed",
                "run2-retried",
                Some("2026-12-20T10:03:00Z"),
            ),
        ];

        let contexts = map_task_steps_to_blackboard(&bb, &steps);
        assert_eq!(contexts["workflow_step_1"].blackboard_key, "run_1");
        assert_eq!(contexts["workflow_step_1"].fields["output"], "run1-first");
        assert_eq!(contexts["workflow_step_2"].blackboard_key, "run_3");
        assert_eq!(contexts["workflow_step_2"].fields["output"], "run2-retried");
    }

    #[test]
    fn build_task_blackboard_from_json_returns_none_for_malformed_json() {
        assert!(build_task_blackboard_from_json("{not valid json", &[]).is_none());
        assert!(build_task_blackboard_from_json("", &[]).is_none());
    }

    #[test]
    fn pr_ready_for_review_event_round_trips_and_maps_to_step_contexts() {
        let mut bb = Blackboard::default();
        let k1 = bb
            .record_pr_ready_for_review_event("feat/gh-365", "main", "Mark PR ready")
            .unwrap();
        let k2 = bb
            .record_pr_ready_for_review_event("feat/gh-365", "main", "Mark PR ready again")
            .unwrap();
        assert_eq!(k1, "pr_ready_for_review_event_1");
        assert_eq!(k2, "pr_ready_for_review_event_2");

        let json = bb.to_json().unwrap();
        let round_tripped = Blackboard::from_json(&json).unwrap();
        assert_eq!(
            round_tripped.steps["pr_ready_for_review_event_1"].as_pr_ready_for_review(),
            Some(&PrReadyForReviewEventRecord {
                source_branch: "feat/gh-365".to_string(),
                target_branch: "main".to_string(),
                pr_title: "Mark PR ready".to_string(),
            })
        );
        assert_eq!(
            round_tripped.steps["pr_ready_for_review_event_1"].resolve_field("source_branch"),
            Some("feat/gh-365")
        );
        assert_eq!(
            round_tripped.steps["pr_ready_for_review_event_1"].resolve_field("target_branch"),
            Some("main")
        );
        assert_eq!(
            round_tripped.steps["pr_ready_for_review_event_1"].resolve_field("pr_title"),
            Some("Mark PR ready")
        );

        let steps = vec![
            make_step(
                1,
                "ready_for_review_1_step_0",
                workflow_spec::STEP_TYPE_PR_READY_FOR_REVIEW,
                "PR Ready for Review · #365",
                "completed",
                "ready",
                Some("2026-12-30T10:00:00Z"),
            ),
            make_step(
                2,
                "ready_for_review_2_step_0",
                workflow_spec::STEP_TYPE_PR_READY_FOR_REVIEW,
                "PR Ready for Review · #365",
                "completed",
                "ready again",
                Some("2026-12-30T10:05:00Z"),
            ),
        ];
        let contexts = map_task_steps_to_blackboard(&round_tripped, &steps);
        assert_eq!(
            contexts["ready_for_review_1_step_0"].blackboard_key,
            "pr_ready_for_review_event_1"
        );
        assert_eq!(
            contexts["ready_for_review_1_step_0"].fields["pr_title"],
            "Mark PR ready"
        );
        assert_eq!(
            contexts["ready_for_review_2_step_0"].blackboard_key,
            "pr_ready_for_review_event_2"
        );
        assert_eq!(
            contexts["ready_for_review_2_step_0"].fields["pr_title"],
            "Mark PR ready again"
        );
    }
}
