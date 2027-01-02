use super::engine::{SingleStepOutcome, WorkflowExecutionStep, WorkflowRunner};
use super::prompts::{
    render_pr_action_failure_placeholders, render_pr_conflict_placeholders,
    render_pr_merged_placeholders, render_pr_ready_for_review_placeholders,
    render_pr_review_placeholders,
};
use super::{
    STEP_LOOP_GROUP_PREFIX, STEP_TYPE_LOOP_GROUP, STEP_TYPE_WORKFLOW_GRAPH, STEP_WORKFLOW_GRAPH,
    STEP_WORKFLOW_PREFIX, WorkflowGraphNodeEvent,
};
use crate::domains::workflows as workflow_spec;
use crate::domains::{git, tasks};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

/// Persisted workflow graph snapshot and node-to-step key mappings stored in `task_steps`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct PersistedWorkflowGraph {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub workflow_name: Option<String>,
    pub graph: workflow_spec::WorkflowGraphInput,
    #[serde(default)]
    pub node_step_keys: HashMap<String, String>,
    #[serde(default)]
    pub step_node_keys: HashMap<String, String>,
}

/// Target node and persisted parent step key for an asynchronous PR lifecycle event.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrEventGraphTarget {
    pub parent_step_key: String,
    pub pr_node_key: String,
    pub base_branch: Option<String>,
}

/// Summary of a synchronous workflow graph traversal run.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorkflowGraphRunSummary {
    pub succeeded: bool,
    pub emitted_events: Vec<WorkflowGraphNodeEvent>,
    pub executed_step_keys: Vec<String>,
    pub reached_end_nodes: Vec<String>,
}

#[derive(Debug, Clone)]
pub(crate) enum PrEventRenderContext {
    None,
    Review(workflow_spec::PrReviewStepConfig),
    Conflict(workflow_spec::PrConflictStepConfig),
    Merged(workflow_spec::PrMergedStepConfig),
    ReadyForReview(workflow_spec::PrReadyForReviewStepConfig),
    ActionFailure(workflow_spec::PrActionFailureStepConfig),
}

impl PrEventRenderContext {
    fn render(&self, template: &str) -> String {
        match self {
            Self::None => template.to_string(),
            Self::Review(cfg) => render_pr_review_placeholders(template, cfg),
            Self::Conflict(cfg) => render_pr_conflict_placeholders(template, cfg),
            Self::Merged(cfg) => render_pr_merged_placeholders(template, cfg),
            Self::ReadyForReview(cfg) => render_pr_ready_for_review_placeholders(template, cfg),
            Self::ActionFailure(cfg) => render_pr_action_failure_placeholders(template, cfg),
        }
    }
}

/// Loads the persisted workflow graph state for a task from `task_steps`, if present.
pub(crate) fn load_persisted_workflow_graph(
    steps: &[tasks::TaskStep],
) -> Option<PersistedWorkflowGraph> {
    steps
        .iter()
        .find(|s| s.step_key == STEP_WORKFLOW_GRAPH || s.step_type == STEP_TYPE_WORKFLOW_GRAPH)
        .and_then(|s| s.config_json.as_deref())
        .and_then(|raw| serde_json::from_str::<PersistedWorkflowGraph>(raw).ok())
}

/// Extracts the non-empty workflow name from a task's persisted workflow graph step, if present.
pub fn extract_workflow_name(steps: &[tasks::TaskStep]) -> Option<String> {
    let persisted = load_persisted_workflow_graph(steps)?;
    crate::text::trim_non_empty(persisted.workflow_name.as_deref())
}

/// Finds the `create_pull_request` node and parent step key handling `event` in a task's persisted graph.
pub fn find_task_pr_event_handler(
    steps: &[tasks::TaskStep],
    event: workflow_spec::WorkflowNodeEvent,
) -> Option<PrEventGraphTarget> {
    let persisted = load_persisted_workflow_graph(steps)?;
    let pr_node = persisted.graph.nodes.iter().find(|node| {
        node.node_type == workflow_spec::STEP_TYPE_CREATE_PULL_REQUEST
            && persisted
                .graph
                .edges
                .iter()
                .any(|edge| edge.source_node_key == node.node_key && edge.event == event)
    })?;

    let parent_step_key = persisted
        .node_step_keys
        .get(&pr_node.node_key)
        .cloned()
        .or_else(|| {
            steps
                .iter()
                .find(|s| {
                    s.step_type == workflow_spec::STEP_TYPE_CREATE_PULL_REQUEST
                        && s.step_key.starts_with(STEP_WORKFLOW_PREFIX)
                })
                .map(|s| s.step_key.clone())
        })?;

    let base_branch = pr_node
        .create_pr_config
        .as_ref()
        .and_then(|cfg| cfg.base_branch.clone());

    Some(PrEventGraphTarget {
        parent_step_key,
        pr_node_key: pr_node.node_key.clone(),
        base_branch,
    })
}

fn save_persisted_workflow_graph(
    runner: &WorkflowRunner,
    task_id: i64,
    persisted: &PersistedWorkflowGraph,
) -> Result<(), String> {
    let config_json = serde_json::to_string(persisted).map_err(|e| e.to_string())?;
    let discard = [STEP_WORKFLOW_GRAPH.to_string()];
    let step = runner.discard_steps(task_id, Some(&discard), || {
        runner.repo.upsert_task_step_with_config(
            task_id,
            STEP_WORKFLOW_GRAPH,
            STEP_TYPE_WORKFLOW_GRAPH,
            "Workflow Graph",
            tasks::STEP_STATUS_COMPLETED,
            None,
            "",
            Some(&config_json),
            true,
            true,
        )
    })?;
    runner.emit_step_updated(task_id, step);
    Ok(())
}

fn next_step_index_for_prefix(steps: &[tasks::TaskStep], prefix: &str) -> usize {
    steps
        .iter()
        .filter_map(|s| s.step_key.strip_prefix(prefix))
        .filter_map(|rest| rest.parse::<usize>().ok())
        .max()
        .unwrap_or(0)
        + 1
}

fn format_loop_group_step_key(group_key: &str, count: usize) -> String {
    if count <= 1 {
        format!("{STEP_LOOP_GROUP_PREFIX}{group_key}")
    } else {
        format!("{STEP_LOOP_GROUP_PREFIX}{group_key}_{count}")
    }
}

fn loop_group_label(group: &workflow_spec::WorkflowLoopGroupInput) -> String {
    group
        .label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&group.group_key)
        .to_string()
}

/// Resolves the loop group definition matching a `loop_group_*` step key.
pub(crate) fn resolve_loop_group_for_step_key<'a>(
    graph: &'a workflow_spec::WorkflowGraphInput,
    step_key: &str,
) -> Option<&'a workflow_spec::WorkflowLoopGroupInput> {
    let rest = step_key.strip_prefix(STEP_LOOP_GROUP_PREFIX)?;
    if rest.is_empty() {
        return None;
    }
    if let Some(group) = graph.loop_groups.iter().find(|g| g.group_key == rest) {
        return Some(group);
    }
    if let Some((base, num)) = rest.rsplit_once('_')
        && num.parse::<usize>().is_ok()
    {
        return graph.loop_groups.iter().find(|g| g.group_key == base);
    }
    None
}

/// Allocates and persists the initial `in_progress` (or `pending` if limit is 0) step row
/// for retrying a loop group from iteration 1.
pub(crate) fn prepare_loop_group_retry_step(
    runner: &WorkflowRunner,
    task_id: i64,
    existing_steps: &[tasks::TaskStep],
    group: &workflow_spec::WorkflowLoopGroupInput,
) -> Result<tasks::TaskStep, String> {
    let counts = existing_loop_group_counts(existing_steps);
    let next_count = counts.get(&group.group_key).copied().unwrap_or(0) + 1;
    let step_key = format_loop_group_step_key(&group.group_key, next_count);
    let title = loop_group_label(group);
    let limit = u32::try_from(group.iteration_limit.max(0)).unwrap_or(u32::MAX);
    let (status, subtitle, started_now) = if limit == 0 {
        (tasks::STEP_STATUS_PENDING, String::new(), false)
    } else {
        (
            tasks::STEP_STATUS_IN_PROGRESS,
            format!("Iteration 1 of {limit}"),
            true,
        )
    };
    let discard = [step_key.clone()];
    let step = runner.discard_steps(task_id, Some(&discard), || {
        runner.repo.upsert_task_step_with_config(
            task_id,
            &step_key,
            STEP_TYPE_LOOP_GROUP,
            &title,
            status,
            (!subtitle.is_empty()).then_some(subtitle.as_str()),
            "",
            None,
            started_now,
            false,
        )
    })?;
    runner.emit_step_updated(task_id, step.clone());
    Ok(step)
}

fn existing_loop_group_counts(steps: &[tasks::TaskStep]) -> HashMap<String, usize> {
    let mut counts: HashMap<String, usize> = HashMap::new();
    for step in steps {
        if step.step_type != STEP_TYPE_LOOP_GROUP {
            continue;
        }
        if let Some(rest) = step.step_key.strip_prefix(STEP_LOOP_GROUP_PREFIX) {
            let group_key = rest
                .rsplit_once('_')
                .and_then(|(base, num)| num.parse::<usize>().ok().map(|_| base))
                .unwrap_or(rest);
            let entry = counts.entry(group_key.to_string()).or_insert(0);
            *entry += 1;
        }
    }
    counts
}

struct WorktreeDiffSnapshot {
    base_commit: Option<String>,
    diff: String,
}

impl WorktreeDiffSnapshot {
    fn capture(worktree_path: &str) -> Self {
        let base_commit = git::get_head_commit(worktree_path);
        let diff = git::capture_worktree_diff(worktree_path, base_commit.as_deref());
        Self { base_commit, diff }
    }

    fn is_modified_since(&self, worktree_path: &str) -> bool {
        let after_commit = git::get_head_commit(worktree_path);
        if after_commit != self.base_commit {
            return true;
        }
        let after_diff = git::capture_worktree_diff(worktree_path, self.base_commit.as_deref());
        after_diff != self.diff
    }
}

fn default_node_title(node_type: workflow_spec::WorkflowNodeType, command: &str) -> String {
    match node_type {
        workflow_spec::WorkflowNodeType::Start => "Start".to_string(),
        workflow_spec::WorkflowNodeType::End => "End".to_string(),
        workflow_spec::WorkflowNodeType::AiAgent => "AI Agent".to_string(),
        workflow_spec::WorkflowNodeType::GithubMcp => "GitHub MCP".to_string(),
        workflow_spec::WorkflowNodeType::CommitPush => "Commit & Push".to_string(),
        workflow_spec::WorkflowNodeType::CreatePullRequest => "Create Pull Request".to_string(),
        workflow_spec::WorkflowNodeType::UpdatePrDescription => "Update PR Description".to_string(),
        workflow_spec::WorkflowNodeType::JsScript => "JS Script".to_string(),
        workflow_spec::WorkflowNodeType::JsInstall => "JS Install".to_string(),
        workflow_spec::WorkflowNodeType::Makefile => "Makefile".to_string(),
        workflow_spec::WorkflowNodeType::IssueUpdate => "Issue Update".to_string(),
        workflow_spec::WorkflowNodeType::SlackNotification => "Slack Notification".to_string(),
        workflow_spec::WorkflowNodeType::Script => {
            let trimmed = command.trim();
            if trimmed.is_empty() {
                "Script".to_string()
            } else {
                trimmed.to_string()
            }
        }
    }
}

fn node_to_execution_step(
    node: &workflow_spec::WorkflowNodeInput,
    step_key: String,
    render: &PrEventRenderContext,
) -> Result<WorkflowExecutionStep, String> {
    let node_type = workflow_spec::WorkflowNodeType::parse(&node.node_type)?;
    let command = if node_type == workflow_spec::WorkflowNodeType::Script {
        render.render(&node.command)
    } else {
        node.command.clone()
    };
    let title = node
        .label
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .unwrap_or_else(|| default_node_title(node_type, &command));

    let agent_config = if node_type == workflow_spec::WorkflowNodeType::AiAgent {
        node.config.clone().map(|mut c| {
            c.prompt = render.render(&c.prompt);
            c
        })
    } else {
        None
    };
    let github_config = node.github_config.clone().map(|mut c| {
        c.title = c.title.as_deref().map(|t| render.render(t));
        c.body = c.body.as_deref().map(|b| render.render(b));
        c
    });
    let commit_push_config = node.commit_push_config.clone().map(|mut c| {
        c.message_template = render.render(&c.message_template);
        c.summary_prompt = c.summary_prompt.as_deref().map(|p| render.render(p));
        c
    });
    let js_script_config = node.js_script_config.clone().map(|mut c| {
        c.args = render.render(&c.args);
        c
    });
    let js_install_config = node.js_install_config.clone().map(|mut c| {
        c.args = render.render(&c.args);
        c
    });
    let makefile_config = node.makefile_config.clone().map(|mut c| {
        c.args = render.render(&c.args);
        c
    });
    let update_pr_description_config = node.update_pr_description_config.clone().map(|mut c| {
        c.prompt = render.render(&c.prompt);
        c
    });
    let slack_notification = node.slack_notification.clone().map(|mut n| {
        n.message_template = render.render(&n.message_template);
        n
    });

    Ok(WorkflowExecutionStep {
        step_key,
        step_type: node_type.as_str().to_string(),
        title,
        command,
        agent_config,
        github_config,
        commit_push_config,
        create_pr_config: node.create_pr_config.clone(),
        update_pr_description_config,
        js_script_config,
        js_install_config,
        makefile_config,
        mergeability_check_config: None,
        slack_notification,
        issue_update: node.issue_update.clone(),
        retry_limit: 0,
        failure_sub_workflow: Vec::new(),
    })
}

struct NodeExecOutcome {
    events: Vec<workflow_spec::WorkflowNodeEvent>,
    succeeded: bool,
    final_status: String,
}

struct LoopGroupStepPersist<'a> {
    step_key: &'a str,
    title: &'a str,
    status: &'a str,
    subtitle: &'a str,
    logs: &'a str,
    started_now: bool,
    completed_now: bool,
}

pub(crate) struct GraphPrEventRunParams<'a> {
    pub(crate) task_id: i64,
    pub(crate) worktree_path: &'a str,
    pub(crate) persisted: PersistedWorkflowGraph,
    pub(crate) pr_node_key: &'a str,
    pub(crate) event: workflow_spec::WorkflowNodeEvent,
    pub(crate) step_prefix: &'a str,
    pub(crate) render_ctx: &'a PrEventRenderContext,
}

#[derive(Default)]
struct LoopIterationState {
    exit_targets: Vec<(String, Option<String>)>,
    loop_back_fired: bool,
    loop_back_prev_status: Option<String>,
    unhandled_failure: bool,
}

struct GraphRunContext<'a> {
    runner: &'a WorkflowRunner,
    task_id: i64,
    worktree_path: &'a str,
    workflow_base_commit: Option<String>,
    nodes_by_key: HashMap<&'a str, &'a workflow_spec::WorkflowNodeInput>,
    edges_by_source: HashMap<&'a str, Vec<&'a workflow_spec::WorkflowEdgeInput>>,
    loop_groups_by_key: HashMap<&'a str, &'a workflow_spec::WorkflowLoopGroupInput>,
    persisted: PersistedWorkflowGraph,
    persist_graph_mappings: bool,
    step_prefix: String,
    next_step_index: usize,
    initial_override_step_key: Option<String>,
    initial_override_loop_step: Option<(String, String)>,
    loop_counts: HashMap<String, usize>,
    render_ctx: &'a PrEventRenderContext,
    summary: WorkflowGraphRunSummary,
}

impl<'a> GraphRunContext<'a> {
    #[allow(clippy::too_many_arguments)]
    fn new(
        runner: &'a WorkflowRunner,
        task_id: i64,
        worktree_path: &'a str,
        workflow_base_commit: Option<String>,
        graph: &'a workflow_spec::WorkflowGraphInput,
        persisted: PersistedWorkflowGraph,
        persist_graph_mappings: bool,
        step_prefix: String,
        next_step_index: usize,
        initial_override_step_key: Option<String>,
        initial_override_loop_step: Option<(String, String)>,
        loop_counts: HashMap<String, usize>,
        render_ctx: &'a PrEventRenderContext,
    ) -> Self {
        let mut nodes_by_key: HashMap<&'a str, &'a workflow_spec::WorkflowNodeInput> =
            HashMap::with_capacity(graph.nodes.len());
        for node in &graph.nodes {
            nodes_by_key.insert(node.node_key.as_str(), node);
        }
        let mut edges_by_source: HashMap<&'a str, Vec<&'a workflow_spec::WorkflowEdgeInput>> =
            HashMap::new();
        for edge in &graph.edges {
            edges_by_source
                .entry(edge.source_node_key.as_str())
                .or_default()
                .push(edge);
        }
        let mut loop_groups_by_key: HashMap<&'a str, &'a workflow_spec::WorkflowLoopGroupInput> =
            HashMap::with_capacity(graph.loop_groups.len());
        for group in &graph.loop_groups {
            loop_groups_by_key.insert(group.group_key.as_str(), group);
        }
        Self {
            runner,
            task_id,
            worktree_path,
            workflow_base_commit,
            nodes_by_key,
            edges_by_source,
            loop_groups_by_key,
            persisted,
            persist_graph_mappings,
            step_prefix,
            next_step_index,
            initial_override_step_key,
            initial_override_loop_step,
            loop_counts,
            render_ctx,
            summary: WorkflowGraphRunSummary::default(),
        }
    }

    fn allocate_step_key(&mut self) -> String {
        if let Some(override_key) = self.initial_override_step_key.take() {
            return override_key;
        }
        let key = format!("{}{}", self.step_prefix, self.next_step_index);
        self.next_step_index += 1;
        key
    }

    fn allocate_loop_step_key(&mut self, group_key: &str) -> String {
        if let Some((ref override_group, _)) = self.initial_override_loop_step
            && override_group == group_key
            && let Some((_, override_step_key)) = self.initial_override_loop_step.take()
        {
            return override_step_key;
        }
        let entry = self.loop_counts.entry(group_key.to_string()).or_insert(0);
        *entry += 1;
        format_loop_group_step_key(group_key, *entry)
    }

    fn record_event(
        &mut self,
        source_key: &str,
        is_loop_group: bool,
        event: workflow_spec::WorkflowNodeEvent,
    ) {
        let evt = WorkflowGraphNodeEvent {
            task_id: self.task_id,
            source_key: source_key.to_string(),
            is_loop_group,
            event,
        };
        self.summary.emitted_events.push(evt.clone());
        self.runner.events.on_graph_node_event(evt);
    }

    fn matching_edges(
        &self,
        source_node_key: &str,
        events: &[workflow_spec::WorkflowNodeEvent],
    ) -> Vec<workflow_spec::WorkflowEdgeInput> {
        let event_set: HashSet<workflow_spec::WorkflowNodeEvent> = events.iter().copied().collect();
        self.edges_by_source
            .get(source_node_key)
            .map(|edges| {
                edges
                    .iter()
                    .filter(|e| event_set.contains(&e.event))
                    .map(|e| (*e).clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    fn run_from_start(&mut self) -> bool {
        let Some(start_node) = self
            .nodes_by_key
            .values()
            .find(|n| n.node_type == workflow_spec::NODE_TYPE_START)
            .map(|n| n.node_key.clone())
        else {
            return false;
        };
        self.run_from_node(&start_node, None)
    }

    fn run_from_pr_event(
        &mut self,
        pr_node_key: &str,
        event: workflow_spec::WorkflowNodeEvent,
    ) -> bool {
        self.record_event(pr_node_key, false, event);
        let edges = self.matching_edges(pr_node_key, &[event]);
        if edges.is_empty() {
            return true;
        }
        let mut all_ok = true;
        for edge in edges {
            if !self.run_from_node(
                &edge.target_node_key,
                Some(tasks::STEP_STATUS_COMPLETED.to_string()),
            ) {
                all_ok = false;
            }
        }
        all_ok
    }

    fn run_from_node(&mut self, node_key: &str, prev_step_status: Option<String>) -> bool {
        let Some(node) = self.nodes_by_key.get(node_key).copied() else {
            return false;
        };
        let Ok(node_type) = workflow_spec::WorkflowNodeType::parse(&node.node_type) else {
            return false;
        };

        if let Some(ref group_key) = node.loop_group_key {
            return self.execute_loop_group(&group_key.clone(), prev_step_status);
        }

        if node_type.is_start() {
            let start_key = node.node_key.clone();
            self.record_event(
                &start_key,
                false,
                workflow_spec::WorkflowNodeEvent::Completed,
            );
            let edges =
                self.matching_edges(&start_key, &[workflow_spec::WorkflowNodeEvent::Completed]);
            let mut all_ok = true;
            for edge in edges {
                if !self.run_from_node(&edge.target_node_key, None) {
                    all_ok = false;
                }
            }
            return all_ok;
        }

        if node_type.is_end() {
            self.summary.reached_end_nodes.push(node_key.to_string());
            return true;
        }

        let node_owned = node.clone();
        let outcome = self.execute_executable_node(&node_owned, prev_step_status);
        let edges = self.matching_edges(node_key, &outcome.events);
        if edges.is_empty() {
            return outcome.succeeded;
        }
        let mut all_ok = true;
        for edge in edges {
            if !self.run_from_node(&edge.target_node_key, Some(outcome.final_status.clone())) {
                all_ok = false;
            }
        }
        all_ok
    }

    fn execute_executable_node(
        &mut self,
        node: &workflow_spec::WorkflowNodeInput,
        prev_step_status: Option<String>,
    ) -> NodeExecOutcome {
        if !matches!(self.runner.repo.get_task(self.task_id), Ok(Some(_))) {
            return NodeExecOutcome {
                events: vec![workflow_spec::WorkflowNodeEvent::Failed],
                succeeded: false,
                final_status: tasks::STEP_STATUS_FAILED.to_string(),
            };
        }

        let Ok(node_type) = workflow_spec::WorkflowNodeType::parse(&node.node_type) else {
            return NodeExecOutcome {
                events: vec![workflow_spec::WorkflowNodeEvent::Failed],
                succeeded: false,
                final_status: tasks::STEP_STATUS_FAILED.to_string(),
            };
        };

        let pre_diff = if node_type == workflow_spec::WorkflowNodeType::AiAgent {
            Some(WorktreeDiffSnapshot::capture(self.worktree_path))
        } else {
            None
        };

        let step_key = self.allocate_step_key();
        self.summary.executed_step_keys.push(step_key.clone());

        if self.persist_graph_mappings {
            self.persisted
                .node_step_keys
                .insert(node.node_key.clone(), step_key.clone());
            self.persisted
                .step_node_keys
                .insert(step_key.clone(), node.node_key.clone());
            let _ = save_persisted_workflow_graph(self.runner, self.task_id, &self.persisted);
        }

        let exec_step = match node_to_execution_step(node, step_key, self.render_ctx) {
            Ok(step) => step,
            Err(_) => {
                self.record_event(
                    &node.node_key,
                    false,
                    workflow_spec::WorkflowNodeEvent::Failed,
                );
                return NodeExecOutcome {
                    events: vec![workflow_spec::WorkflowNodeEvent::Failed],
                    succeeded: false,
                    final_status: tasks::STEP_STATUS_FAILED.to_string(),
                };
            }
        };

        let step_outcome: SingleStepOutcome = self.runner.execute_single_workflow_step(
            self.task_id,
            self.worktree_path,
            self.workflow_base_commit.as_deref(),
            prev_step_status.as_deref(),
            exec_step,
        );

        let ok = step_outcome.succeeded && step_outcome.should_continue;
        let mut events = if ok {
            let mut list = vec![workflow_spec::WorkflowNodeEvent::Completed];
            if let Some(snapshot) = pre_diff {
                let diff_event = if snapshot.is_modified_since(self.worktree_path) {
                    workflow_spec::WorkflowNodeEvent::CodeModified
                } else {
                    workflow_spec::WorkflowNodeEvent::NotModified
                };
                list.push(diff_event);
            }
            list
        } else {
            vec![workflow_spec::WorkflowNodeEvent::Failed]
        };

        // Preserve deterministic order without duplicates.
        events.dedup();
        for &ev in &events {
            self.record_event(&node.node_key, false, ev);
        }

        NodeExecOutcome {
            events,
            succeeded: ok,
            final_status: step_outcome.final_status,
        }
    }

    fn persist_loop_group_step(&self, p: LoopGroupStepPersist<'_>) {
        let discard = [p.step_key.to_string()];
        if let Ok(step) = self.runner.discard_steps(self.task_id, Some(&discard), || {
            self.runner.repo.upsert_task_step_with_config(
                self.task_id,
                p.step_key,
                STEP_TYPE_LOOP_GROUP,
                p.title,
                p.status,
                Some(p.subtitle),
                p.logs,
                None,
                p.started_now,
                p.completed_now,
            )
        }) {
            self.runner.emit_step_updated(self.task_id, step);
        }
    }

    fn execute_loop_group(&mut self, group_key: &str, initial_prev_status: Option<String>) -> bool {
        let Some(group) = self.loop_groups_by_key.get(group_key).copied() else {
            return false;
        };
        let group_label = loop_group_label(group);
        let entry_node_key = group.entry_node_key.clone();
        let limit = u32::try_from(group.iteration_limit.max(0)).unwrap_or(u32::MAX);
        let loop_step_key = self.allocate_loop_step_key(group_key);

        if limit == 0 {
            let subtitle = "Iteration limit (0) expired";
            self.persist_loop_group_step(LoopGroupStepPersist {
                step_key: &loop_step_key,
                title: &group_label,
                status: tasks::STEP_STATUS_FAILED,
                subtitle,
                logs: "Loop group iteration limit is 0; cannot execute iterations.\n",
                started_now: true,
                completed_now: true,
            });
            self.record_event(group_key, true, workflow_spec::WorkflowNodeEvent::Failed);
            return false;
        }

        let mut logs = String::new();
        self.persist_loop_group_step(LoopGroupStepPersist {
            step_key: &loop_step_key,
            title: &group_label,
            status: tasks::STEP_STATUS_IN_PROGRESS,
            subtitle: &format!("Iteration 1 of {limit}"),
            logs: &logs,
            started_now: true,
            completed_now: false,
        });

        let mut iter_prev_status = initial_prev_status;

        for iteration in 1..=limit {
            let iter_subtitle = format!("Iteration {iteration} of {limit}");
            logs.push_str(&format!(
                "[Iteration {iteration}/{limit}] Entering '{entry_node_key}'\n"
            ));
            self.persist_loop_group_step(LoopGroupStepPersist {
                step_key: &loop_step_key,
                title: &group_label,
                status: tasks::STEP_STATUS_IN_PROGRESS,
                subtitle: &iter_subtitle,
                logs: &logs,
                started_now: false,
                completed_now: false,
            });

            let mut iter_state = LoopIterationState::default();
            self.traverse_inside_loop_group(
                &entry_node_key,
                iter_prev_status.clone(),
                group_key,
                &entry_node_key,
                &mut iter_state,
            );

            if !iter_state.exit_targets.is_empty() {
                logs.push_str(&format!(
                    "[Iteration {iteration}/{limit}] Exit edge fired; loop group completed.\n"
                ));
                let exit_subtitle = format!("Exited at iteration {iteration} of {limit}");
                self.persist_loop_group_step(LoopGroupStepPersist {
                    step_key: &loop_step_key,
                    title: &group_label,
                    status: tasks::STEP_STATUS_COMPLETED,
                    subtitle: &exit_subtitle,
                    logs: &logs,
                    started_now: false,
                    completed_now: true,
                });
                self.record_event(group_key, true, workflow_spec::WorkflowNodeEvent::Completed);

                let mut all_ok = !iter_state.unhandled_failure;
                for (target_key, prev_status) in iter_state.exit_targets {
                    if !self.run_from_node(&target_key, prev_status) {
                        all_ok = false;
                    }
                }
                return all_ok;
            }

            if iter_state.loop_back_fired {
                if iteration < limit {
                    iter_prev_status = iter_state.loop_back_prev_status;
                    continue;
                }
                logs.push_str(&format!(
                    "[Iteration {iteration}/{limit}] Iteration limit expired.\n"
                ));
                let expired_subtitle = format!("Iteration limit ({limit}) expired");
                self.persist_loop_group_step(LoopGroupStepPersist {
                    step_key: &loop_step_key,
                    title: &group_label,
                    status: tasks::STEP_STATUS_FAILED,
                    subtitle: &expired_subtitle,
                    logs: &logs,
                    started_now: false,
                    completed_now: true,
                });
                self.record_event(group_key, true, workflow_spec::WorkflowNodeEvent::Failed);
                return false;
            }

            if iter_state.unhandled_failure {
                logs.push_str(&format!(
                    "[Iteration {iteration}/{limit}] Inner node failed without matching handler.\n"
                ));
                let failed_subtitle = format!("Failed at iteration {iteration} of {limit}");
                self.persist_loop_group_step(LoopGroupStepPersist {
                    step_key: &loop_step_key,
                    title: &group_label,
                    status: tasks::STEP_STATUS_FAILED,
                    subtitle: &failed_subtitle,
                    logs: &logs,
                    started_now: false,
                    completed_now: true,
                });
                self.record_event(group_key, true, workflow_spec::WorkflowNodeEvent::Failed);
                return false;
            }

            // Inner node succeeded with no outgoing edges matching the emitted event.
            logs.push_str(&format!(
                "[Iteration {iteration}/{limit}] Completed without further edges.\n"
            ));
            self.persist_loop_group_step(LoopGroupStepPersist {
                step_key: &loop_step_key,
                title: &group_label,
                status: tasks::STEP_STATUS_COMPLETED,
                subtitle: &iter_subtitle,
                logs: &logs,
                started_now: false,
                completed_now: true,
            });
            self.record_event(group_key, true, workflow_spec::WorkflowNodeEvent::Completed);
            return true;
        }

        false
    }

    fn traverse_inside_loop_group(
        &mut self,
        node_key: &str,
        prev_step_status: Option<String>,
        group_key: &str,
        entry_node_key: &str,
        iter_state: &mut LoopIterationState,
    ) {
        let Some(node) = self.nodes_by_key.get(node_key).copied() else {
            iter_state.unhandled_failure = true;
            return;
        };
        let node_owned = node.clone();
        let outcome = self.execute_executable_node(&node_owned, prev_step_status);
        let edges = self.matching_edges(node_key, &outcome.events);
        if edges.is_empty() {
            if !outcome.succeeded {
                iter_state.unhandled_failure = true;
            }
            return;
        }

        for edge in edges {
            let Some(target) = self
                .nodes_by_key
                .get(edge.target_node_key.as_str())
                .copied()
            else {
                iter_state.unhandled_failure = true;
                continue;
            };
            if target.loop_group_key.as_deref() != Some(group_key) {
                iter_state
                    .exit_targets
                    .push((edge.target_node_key, Some(outcome.final_status.clone())));
            } else if edge.target_node_key == entry_node_key {
                iter_state.loop_back_fired = true;
                iter_state.loop_back_prev_status = Some(outcome.final_status.clone());
            } else {
                self.traverse_inside_loop_group(
                    &edge.target_node_key,
                    Some(outcome.final_status.clone()),
                    group_key,
                    entry_node_key,
                    iter_state,
                );
            }
        }
    }
}

impl WorkflowRunner {
    /// Persists the workflow graph snapshot for `task_id` and executes it asynchronously
    /// starting from the graph's `start` node.
    pub fn start_workflow_graph(
        &self,
        task_id: i64,
        worktree_path: String,
        graph: workflow_spec::WorkflowGraphInput,
    ) -> Result<Vec<tasks::TaskStep>, String> {
        self.start_workflow_graph_with_name(task_id, worktree_path, graph, None)
    }

    /// Persists the workflow graph snapshot (including optional `workflow_name`) for `task_id`
    /// and executes it asynchronously starting from the graph's `start` node.
    pub fn start_workflow_graph_with_name(
        &self,
        task_id: i64,
        worktree_path: String,
        graph: workflow_spec::WorkflowGraphInput,
        workflow_name: Option<String>,
    ) -> Result<Vec<tasks::TaskStep>, String> {
        let normalized_graph = workflow_spec::validate_workflow_graph(&graph)?;
        let persisted = PersistedWorkflowGraph {
            workflow_name: crate::text::trim_non_empty(workflow_name.as_deref()),
            graph: normalized_graph,
            node_step_keys: HashMap::new(),
            step_node_keys: HashMap::new(),
        };
        save_persisted_workflow_graph(self, task_id, &persisted)?;
        let _ = self.load_or_init_blackboard(task_id, &worktree_path);

        let initial_steps = self.repo.list_task_steps(task_id)?;
        let runner = self.clone();
        let sleep_guard = self.acquire_sleep_guard();
        std::thread::spawn(move || {
            let _sleep_guard = sleep_guard;
            let summary =
                runner.execute_workflow_graph_inner(task_id, &worktree_path, persisted, None, None);
            runner
                .events
                .on_workflow_sequence_finished(task_id, summary.succeeded);
        });

        Ok(initial_steps)
    }

    /// Validates, persists, and synchronously executes a workflow graph from its `start` node.
    pub fn execute_workflow_graph(
        &self,
        task_id: i64,
        worktree_path: &str,
        graph: &workflow_spec::WorkflowGraphInput,
    ) -> Result<WorkflowGraphRunSummary, String> {
        let normalized_graph = workflow_spec::validate_workflow_graph(graph)?;
        let persisted = PersistedWorkflowGraph {
            workflow_name: None,
            graph: normalized_graph,
            node_step_keys: HashMap::new(),
            step_node_keys: HashMap::new(),
        };
        save_persisted_workflow_graph(self, task_id, &persisted)?;
        let _ = self.load_or_init_blackboard(task_id, worktree_path);

        let _sleep_guard = self.acquire_sleep_guard();
        let summary =
            self.execute_workflow_graph_inner(task_id, worktree_path, persisted, None, None);
        self.events
            .on_workflow_sequence_finished(task_id, summary.succeeded);
        Ok(summary)
    }

    pub(crate) fn execute_workflow_graph_inner(
        &self,
        task_id: i64,
        worktree_path: &str,
        persisted: PersistedWorkflowGraph,
        start_node_override: Option<&str>,
        initial_override_step_key: Option<String>,
    ) -> WorkflowGraphRunSummary {
        self.execute_workflow_graph_inner_with_base(
            task_id,
            worktree_path,
            persisted,
            start_node_override,
            initial_override_step_key,
            None,
        )
    }

    pub(crate) fn execute_workflow_graph_inner_with_base(
        &self,
        task_id: i64,
        worktree_path: &str,
        persisted: PersistedWorkflowGraph,
        start_node_override: Option<&str>,
        initial_override_step_key: Option<String>,
        base_commit_override: Option<String>,
    ) -> WorkflowGraphRunSummary {
        self.execute_workflow_graph_with_overrides(
            task_id,
            worktree_path,
            persisted,
            start_node_override,
            initial_override_step_key,
            None,
            base_commit_override,
        )
    }

    pub(crate) fn execute_workflow_graph_loop_retry(
        &self,
        task_id: i64,
        worktree_path: &str,
        persisted: PersistedWorkflowGraph,
        group_key: &str,
        entry_node_key: &str,
        loop_step_key: String,
    ) -> WorkflowGraphRunSummary {
        self.execute_workflow_graph_with_overrides(
            task_id,
            worktree_path,
            persisted,
            Some(entry_node_key),
            None,
            Some((group_key.to_string(), loop_step_key)),
            None,
        )
    }

    #[allow(clippy::too_many_arguments)]
    fn execute_workflow_graph_with_overrides(
        &self,
        task_id: i64,
        worktree_path: &str,
        persisted: PersistedWorkflowGraph,
        start_node_override: Option<&str>,
        initial_override_step_key: Option<String>,
        initial_override_loop_step: Option<(String, String)>,
        base_commit_override: Option<String>,
    ) -> WorkflowGraphRunSummary {
        let recorded_base_commit = self
            .repo
            .get_earliest_task_base_commit(task_id)
            .ok()
            .flatten();
        let workflow_base_commit = recorded_base_commit
            .or(base_commit_override)
            .or_else(|| git::get_head_commit(worktree_path));
        let _ = self.load_or_init_blackboard(task_id, worktree_path);

        let existing_steps = self.repo.list_task_steps(task_id).unwrap_or_default();
        let next_step_index = next_step_index_for_prefix(&existing_steps, STEP_WORKFLOW_PREFIX);
        let loop_counts = existing_loop_group_counts(&existing_steps);
        let graph = persisted.graph.clone();
        let render_ctx = PrEventRenderContext::None;

        let mut ctx = GraphRunContext::new(
            self,
            task_id,
            worktree_path,
            workflow_base_commit,
            &graph,
            persisted,
            true,
            STEP_WORKFLOW_PREFIX.to_string(),
            next_step_index,
            initial_override_step_key,
            initial_override_loop_step,
            loop_counts,
            &render_ctx,
        );

        let succeeded = match start_node_override {
            Some(node_key) => ctx.run_from_node(node_key, None),
            None => ctx.run_from_start(),
        };
        ctx.summary.succeeded = succeeded;
        ctx.summary
    }

    pub(crate) fn execute_graph_pr_event_inner(
        &self,
        params: GraphPrEventRunParams<'_>,
    ) -> WorkflowGraphRunSummary {
        let recorded_base_commit = self
            .repo
            .get_earliest_task_base_commit(params.task_id)
            .ok()
            .flatten();
        let workflow_base_commit =
            recorded_base_commit.or_else(|| git::get_head_commit(params.worktree_path));
        let _ = self.load_or_init_blackboard(params.task_id, params.worktree_path);

        let existing_steps = self
            .repo
            .list_task_steps(params.task_id)
            .unwrap_or_default();
        let next_step_index = next_step_index_for_prefix(&existing_steps, params.step_prefix);
        let loop_counts = existing_loop_group_counts(&existing_steps);
        let graph = params.persisted.graph.clone();

        let mut ctx = GraphRunContext::new(
            self,
            params.task_id,
            params.worktree_path,
            workflow_base_commit,
            &graph,
            params.persisted,
            false,
            params.step_prefix.to_string(),
            next_step_index,
            None,
            None,
            loop_counts,
            params.render_ctx,
        );

        let succeeded = ctx.run_from_pr_event(params.pr_node_key, params.event);
        ctx.summary.succeeded = succeeded;
        self.events
            .on_workflow_sequence_finished(params.task_id, succeeded);
        ctx.summary
    }
}

#[cfg(test)]
mod tests {
    use super::super::test_fixtures::{
        build_test_runner_harness, seed_setup_test_task, seed_setup_test_task_with_path,
    };
    use super::*;
    use crate::domains::workflows::{
        AiAgentConfig, CreatePullRequestStepConfig, PrActionFailureStepConfig,
        PrConflictStepConfig, PrMergedStepConfig, PrReadyForReviewStepConfig, PrReviewComment,
        PrReviewStepConfig, REVIEW_TYPE_REQUEST_CHANGES, STEP_TYPE_AI_AGENT,
        STEP_TYPE_CREATE_PULL_REQUEST, STEP_TYPE_PR_READY_FOR_REVIEW, WorkflowEdgeInput,
        WorkflowGraphInput, WorkflowLoopGroupInput, WorkflowNodeEvent, WorkflowNodeInput,
    };
    use crate::domains::{tasks, telemetry};
    use crate::test_support::init_real_git_repo;
    use std::fs;
    use std::os::unix::fs::PermissionsExt;
    use std::path::PathBuf;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    struct OverrideClaudeHooks {
        binary_path: PathBuf,
    }

    impl super::super::ClaudeHooksPreparer for OverrideClaudeHooks {
        fn prepare_claude_hooks(&self, _task_id: i64, _step_key: &str) -> (u16, Option<PathBuf>) {
            (0, None)
        }

        fn collect_worktree_transcripts(
            &self,
            _task_id: i64,
            _step_key: &str,
            _worktree_path: &str,
            _since: std::time::SystemTime,
        ) -> Vec<telemetry::CollectedWorktreeTranscript> {
            Vec::new()
        }

        fn resolve_agent_binary(&self, agent: &str) -> Option<PathBuf> {
            if agent == "claude" {
                Some(self.binary_path.clone())
            } else {
                None
            }
        }
    }

    struct RecordingGraphEventSink {
        inner: super::super::test_fixtures::FakeEventSink,
        graph_events: Mutex<Vec<WorkflowGraphNodeEvent>>,
        finished: Mutex<Vec<(i64, bool)>>,
    }

    impl RecordingGraphEventSink {
        fn new() -> Self {
            Self {
                inner: super::super::test_fixtures::FakeEventSink::new(),
                graph_events: Mutex::new(Vec::new()),
                finished: Mutex::new(Vec::new()),
            }
        }
    }

    impl super::super::WorkflowEventSink for RecordingGraphEventSink {
        fn emit_step_updated(&self, event: super::super::TaskStepUpdatedEvent) {
            self.inner.emit_step_updated(event);
        }

        fn emit_step_log(&self, event: super::super::TaskStepLogEvent) {
            self.inner.emit_step_log(event);
        }

        fn emit_telemetry_updated(&self, telemetry: telemetry::StepTelemetry) {
            self.inner.emit_telemetry_updated(telemetry);
        }

        fn emit_task_pr_updated(&self, event: super::super::TaskPrUpdatedEvent) {
            self.inner.emit_task_pr_updated(event);
        }

        fn emit_agent_terminal(&self, event: super::super::TaskAgentTerminalEvent) {
            self.inner.emit_agent_terminal(event);
        }

        fn on_graph_node_event(&self, event: WorkflowGraphNodeEvent) {
            self.graph_events.lock().unwrap().push(event);
        }

        fn on_workflow_sequence_finished(&self, task_id: i64, succeeded: bool) {
            self.finished.lock().unwrap().push((task_id, succeeded));
        }
    }

    fn write_fake_claude_script(path: &std::path::Path, body: &str) {
        fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
    }

    fn ai_agent_node(key: &str, prompt: &str) -> WorkflowNodeInput {
        WorkflowNodeInput {
            node_key: key.to_string(),
            node_type: STEP_TYPE_AI_AGENT.to_string(),
            label: Some(key.to_string()),
            config: Some(AiAgentConfig {
                agent: "claude".to_string(),
                model: None,
                effort: None,
                permission_mode: "default".to_string(),
                sandbox: false,
                interactive: false,
                prompt: prompt.to_string(),
            }),
            ..WorkflowNodeInput::default()
        }
    }

    fn create_pr_node(key: &str) -> WorkflowNodeInput {
        WorkflowNodeInput {
            node_key: key.to_string(),
            node_type: STEP_TYPE_CREATE_PULL_REQUEST.to_string(),
            label: Some("Open PR".to_string()),
            create_pr_config: Some(CreatePullRequestStepConfig {
                template_path: None,
                custom_template: "{summary}".to_string(),
                prompt: "Write PR".to_string(),
                agent: "codex".to_string(),
                model: None,
                effort: None,
                base_branch: Some("main".to_string()),
                draft: false,
            }),
            ..WorkflowNodeInput::default()
        }
    }

    #[test]
    fn graph_traverses_start_completed_failed_code_modified_not_modified_and_multiple_ends() {
        let tmp = crate::test_support::tempdir().unwrap();
        let repo_dir = tmp.path().join("repo");
        fs::create_dir_all(&repo_dir).unwrap();
        init_real_git_repo(&repo_dir);

        let fake_claude = tmp.path().join("fake_claude");
        let mode_file = tmp.path().join("agent_mode.txt");
        let mode_str = mode_file.to_string_lossy().to_string();
        write_fake_claude_script(
            &fake_claude,
            &format!(
                "MODE=$(cat '{mode_str}')\n\
                 if [ \"$MODE\" = \"modify\" ]; then\n\
                   echo 'updated' >> tracked.txt\n\
                 elif [ \"$MODE\" = \"fail\" ]; then\n\
                   echo 'agent boom' >&2\n\
                   exit 2\n\
                 fi\n\
                 printf '%s\\n' '{{\"type\":\"result\",\"subtype\":\"success\",\"result\":\"Done\\n<EXIT_ENVELOPE>{{\\\"requires_approval\\\":\\\"no\\\",\\\"approval_request\\\":\\\"\\\",\\\"summary\\\":\\\"Done\\\",\\\"code_was_modified\\\":\\\"no\\\"}}</EXIT_ENVELOPE>\"}}'"
            ),
        );

        let mut harness = build_test_runner_harness();
        let recording_sink = Arc::new(RecordingGraphEventSink::new());
        harness.runner.events = Arc::clone(&recording_sink) as _;
        harness.runner.hooks = Arc::new(OverrideClaudeHooks {
            binary_path: fake_claude,
        });

        let task = {
            let conn = harness.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, repo_dir.to_str().unwrap())
        };

        let check_flag = tmp.path().join("check_fail.flag");
        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                ai_agent_node("implement", "Implement {task.key}"),
                WorkflowNodeInput::script(
                    "check",
                    Some("Check"),
                    format!(
                        "if [ -f '{}' ]; then exit 1; fi; echo check_ok > check_ran.txt",
                        check_flag.display()
                    ),
                ),
                WorkflowNodeInput::script(
                    "record_unchanged",
                    Some("Unchanged"),
                    "echo unchanged > unchanged.txt",
                ),
                WorkflowNodeInput::script(
                    "record_failed",
                    Some("Failed"),
                    "echo failed > failed.txt",
                ),
                WorkflowNodeInput::end("end_modified", Some("Modified")),
                WorkflowNodeInput::end("end_unchanged", Some("Unchanged")),
                WorkflowNodeInput::end("end_failed", Some("Failed")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "implement"),
                WorkflowEdgeInput::new("implement", WorkflowNodeEvent::CodeModified, "check"),
                WorkflowEdgeInput::new(
                    "implement",
                    WorkflowNodeEvent::NotModified,
                    "record_unchanged",
                ),
                WorkflowEdgeInput::new("implement", WorkflowNodeEvent::Failed, "record_failed"),
                WorkflowEdgeInput::new("check", WorkflowNodeEvent::Completed, "end_modified"),
                WorkflowEdgeInput::new("check", WorkflowNodeEvent::Failed, "record_failed"),
                WorkflowEdgeInput::new(
                    "record_unchanged",
                    WorkflowNodeEvent::Completed,
                    "end_unchanged",
                ),
                WorkflowEdgeInput::new("record_failed", WorkflowNodeEvent::Completed, "end_failed"),
            ],
            loop_groups: Vec::new(),
        };

        // 1. NotModified path (no git worktree diff change).
        fs::write(&mode_file, "noop").unwrap();
        let summary1 = harness
            .runner
            .execute_workflow_graph(task.id, repo_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(summary1.succeeded);
        assert_eq!(summary1.reached_end_nodes, vec!["end_unchanged"]);
        assert!(
            summary1
                .emitted_events
                .iter()
                .any(|e| e.source_key == "implement" && e.event == WorkflowNodeEvent::NotModified)
        );
        assert!(!repo_dir.join("check_ran.txt").exists());
        assert!(repo_dir.join("unchanged.txt").exists());

        // 2. CodeModified path (clean baseline + agent modifies tracked file -> check succeeds).
        fs::remove_file(repo_dir.join("unchanged.txt")).unwrap();
        fs::write(&mode_file, "modify").unwrap();
        let summary2 = harness
            .runner
            .execute_workflow_graph(task.id, repo_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(summary2.succeeded);
        assert_eq!(summary2.reached_end_nodes, vec!["end_modified"]);
        assert!(
            summary2
                .emitted_events
                .iter()
                .any(|e| e.source_key == "implement" && e.event == WorkflowNodeEvent::CodeModified)
        );
        assert!(repo_dir.join("check_ran.txt").exists());

        // 3. Even when worktree is already dirty from run 2, an agent doing nothing emits NotModified!
        fs::remove_file(repo_dir.join("check_ran.txt")).unwrap();
        fs::write(&mode_file, "noop").unwrap();
        let summary3 = harness
            .runner
            .execute_workflow_graph(task.id, repo_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(summary3.succeeded);
        assert_eq!(summary3.reached_end_nodes, vec!["end_unchanged"]);
        assert!(!repo_dir.join("check_ran.txt").exists());

        // 4. Failed path (agent modifies -> check fails -> follows Failed edge to end_failed).
        fs::write(&mode_file, "modify").unwrap();
        fs::write(&check_flag, "1").unwrap();
        let summary4 = harness
            .runner
            .execute_workflow_graph(task.id, repo_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(summary4.succeeded);
        assert_eq!(summary4.reached_end_nodes, vec!["end_failed"]);
        assert!(
            summary4
                .emitted_events
                .iter()
                .any(|e| e.source_key == "check" && e.event == WorkflowNodeEvent::Failed)
        );
        assert!(repo_dir.join("failed.txt").exists());
    }

    #[test]
    fn graph_fans_out_single_event_to_independent_branches() {
        let tmp = crate::test_support::tempdir().unwrap();
        let work_dir = tmp.path().join("work");
        fs::create_dir_all(&work_dir).unwrap();

        let mut harness = build_test_runner_harness();
        let recording_sink = Arc::new(RecordingGraphEventSink::new());
        harness.runner.events = Arc::clone(&recording_sink) as _;

        let task = {
            let conn = harness.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, work_dir.to_str().unwrap())
        };

        let marker_a = work_dir.join("branch_a.txt");
        let marker_b = work_dir.join("branch_b.txt");
        let fail_a = work_dir.join("fail_a.flag");

        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::script("prep", Some("Prep"), "echo prep > prep.txt"),
                WorkflowNodeInput::script(
                    "branch_a",
                    Some("Branch A"),
                    format!(
                        "if [ -f '{}' ]; then exit 1; fi; echo a > '{}'",
                        fail_a.display(),
                        marker_a.display()
                    ),
                ),
                WorkflowNodeInput::script(
                    "branch_b",
                    Some("Branch B"),
                    format!("echo b > '{}'", marker_b.display()),
                ),
                WorkflowNodeInput::end("end_a", Some("End A")),
                WorkflowNodeInput::end("end_b", Some("End B")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "prep"),
                WorkflowEdgeInput::new("prep", WorkflowNodeEvent::Completed, "branch_a"),
                WorkflowEdgeInput::new("prep", WorkflowNodeEvent::Completed, "branch_b"),
                WorkflowEdgeInput::new("branch_a", WorkflowNodeEvent::Completed, "end_a"),
                WorkflowEdgeInput::new("branch_b", WorkflowNodeEvent::Completed, "end_b"),
            ],
            loop_groups: Vec::new(),
        };

        // Both branches execute independently and reach their respective end nodes.
        let ok_summary = harness
            .runner
            .execute_workflow_graph(task.id, work_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(ok_summary.succeeded);
        assert_eq!(ok_summary.reached_end_nodes, vec!["end_a", "end_b"]);
        assert!(marker_a.exists());
        assert!(marker_b.exists());

        // Failure in branch_a does NOT block branch_b from executing independently.
        fs::remove_file(&marker_a).unwrap();
        fs::remove_file(&marker_b).unwrap();
        fs::write(&fail_a, "1").unwrap();
        let partial_summary = harness
            .runner
            .execute_workflow_graph(task.id, work_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(!partial_summary.succeeded);
        assert_eq!(partial_summary.reached_end_nodes, vec!["end_b"]);
        assert!(!marker_a.exists());
        assert!(marker_b.exists());
    }

    #[test]
    fn graph_loop_group_repeats_until_exit_or_iteration_limit_expiry() {
        let tmp = crate::test_support::tempdir().unwrap();
        let work_dir = tmp.path().join("loop-work");
        fs::create_dir_all(&work_dir).unwrap();

        let harness = build_test_runner_harness();
        let task_ok = {
            let conn = harness.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, work_dir.to_str().unwrap())
        };

        let attempts_file = work_dir.join("attempts.txt");
        let fix_runs_file = work_dir.join("fixes.txt");
        let after_file = work_dir.join("after.txt");

        let mut test_node = WorkflowNodeInput::script(
            "test",
            Some("Test"),
            format!(
                "echo try >> '{}'; COUNT=$(wc -l < '{}'); if [ \"$COUNT\" -lt 2 ]; then exit 1; fi",
                attempts_file.display(),
                attempts_file.display()
            ),
        );
        test_node.loop_group_key = Some("fix_loop".to_string());
        let mut fix_node = WorkflowNodeInput::script(
            "fix",
            Some("Fix"),
            format!("echo fix >> '{}'", fix_runs_file.display()),
        );
        fix_node.loop_group_key = Some("fix_loop".to_string());

        let graph_ok = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                test_node,
                fix_node,
                WorkflowNodeInput::script(
                    "after_loop",
                    Some("After Loop"),
                    format!("echo ok > '{}'", after_file.display()),
                ),
                WorkflowNodeInput::end("end_ok", Some("Done")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "after_loop"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
                WorkflowEdgeInput::new("after_loop", WorkflowNodeEvent::Completed, "end_ok"),
            ],
            loop_groups: vec![WorkflowLoopGroupInput {
                group_key: "fix_loop".to_string(),
                label: Some("Fix Loop".to_string()),
                iteration_limit: 3,
                entry_node_key: "test".to_string(),
            }],
        };

        let summary_ok = harness
            .runner
            .execute_workflow_graph(task_ok.id, work_dir.to_str().unwrap(), &graph_ok)
            .unwrap();
        assert!(summary_ok.succeeded);
        assert_eq!(summary_ok.reached_end_nodes, vec!["end_ok"]);
        assert_eq!(
            fs::read_to_string(&attempts_file).unwrap().lines().count(),
            2
        );
        assert_eq!(
            fs::read_to_string(&fix_runs_file).unwrap().lines().count(),
            1
        );
        assert!(after_file.exists());
        assert!(summary_ok.emitted_events.iter().any(|e| {
            e.is_loop_group && e.source_key == "fix_loop" && e.event == WorkflowNodeEvent::Completed
        }));

        // Scenario B: iteration_limit = 2 expires when test always fails.
        let task_exp = {
            let conn = harness.conn.lock().unwrap();
            seed_setup_test_task(&conn)
        };
        let exp_attempts = work_dir.join("exp_attempts.txt");
        let exp_fixes = work_dir.join("exp_fixes.txt");
        let exp_after = work_dir.join("exp_after.txt");

        let mut exp_test = WorkflowNodeInput::script(
            "test",
            Some("Test"),
            format!("echo try >> '{}'; exit 1", exp_attempts.display()),
        );
        exp_test.loop_group_key = Some("fix_loop".to_string());
        let mut exp_fix = WorkflowNodeInput::script(
            "fix",
            Some("Fix"),
            format!("echo fix >> '{}'", exp_fixes.display()),
        );
        exp_fix.loop_group_key = Some("fix_loop".to_string());

        let graph_exp = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                exp_test,
                exp_fix,
                WorkflowNodeInput::script(
                    "after_loop",
                    Some("After Loop"),
                    format!("echo ok > '{}'", exp_after.display()),
                ),
                WorkflowNodeInput::end("end_ok", Some("Done")),
            ],
            edges: graph_ok.edges,
            loop_groups: vec![WorkflowLoopGroupInput {
                group_key: "fix_loop".to_string(),
                label: Some("Fix Loop".to_string()),
                iteration_limit: 2,
                entry_node_key: "test".to_string(),
            }],
        };

        let summary_exp = harness
            .runner
            .execute_workflow_graph(task_exp.id, work_dir.to_str().unwrap(), &graph_exp)
            .unwrap();
        assert!(!summary_exp.succeeded);
        assert!(summary_exp.reached_end_nodes.is_empty());
        assert_eq!(
            fs::read_to_string(&exp_attempts).unwrap().lines().count(),
            2
        );
        assert_eq!(fs::read_to_string(&exp_fixes).unwrap().lines().count(), 2);
        assert!(!exp_after.exists());
        assert!(summary_exp.emitted_events.iter().any(|e| {
            e.is_loop_group && e.source_key == "fix_loop" && e.event == WorkflowNodeEvent::Failed
        }));
        {
            let conn = harness.conn.lock().unwrap();
            let loop_step = tasks::get_task_step(&conn, task_exp.id, "loop_group_fix_loop")
                .unwrap()
                .unwrap();
            assert_eq!(loop_step.status, "failed");
            assert_eq!(
                loop_step.subtitle.as_deref(),
                Some("Iteration limit (2) expired")
            );
        }

        // Scenario C: iteration_limit = 0 fails immediately on entry without running inner nodes.
        let task_zero = {
            let conn = harness.conn.lock().unwrap();
            seed_setup_test_task(&conn)
        };
        let zero_marker = work_dir.join("zero_marker.txt");
        let mut zero_test = WorkflowNodeInput::script(
            "test",
            Some("Test"),
            format!("echo ran > '{}'", zero_marker.display()),
        );
        zero_test.loop_group_key = Some("zero_loop".to_string());
        let mut zero_fix = WorkflowNodeInput::script("fix", Some("Fix"), "echo fix");
        zero_fix.loop_group_key = Some("zero_loop".to_string());
        let graph_zero = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                zero_test,
                zero_fix,
                WorkflowNodeInput::end("end_ok", Some("Done")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "test"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Completed, "end_ok"),
                WorkflowEdgeInput::new("test", WorkflowNodeEvent::Failed, "fix"),
                WorkflowEdgeInput::new("fix", WorkflowNodeEvent::Completed, "test"),
            ],
            loop_groups: vec![WorkflowLoopGroupInput {
                group_key: "zero_loop".to_string(),
                label: Some("Zero Loop".to_string()),
                iteration_limit: 0,
                entry_node_key: "test".to_string(),
            }],
        };
        let summary_zero = harness
            .runner
            .execute_workflow_graph(task_zero.id, work_dir.to_str().unwrap(), &graph_zero)
            .unwrap();
        assert!(!summary_zero.succeeded);
        assert!(!zero_marker.exists());
        assert!(summary_zero.emitted_events.iter().any(|e| {
            e.is_loop_group && e.source_key == "zero_loop" && e.event == WorkflowNodeEvent::Failed
        }));
    }

    fn setup_pr_graph_repo(tmp: &std::path::Path, dir_name: &str) -> PathBuf {
        let bare = tmp.join(format!("{dir_name}-origin.git"));
        let repo_dir = tmp.join(dir_name);
        fs::create_dir_all(&bare).unwrap();
        fs::create_dir_all(&repo_dir).unwrap();

        let run_git = |dir: &std::path::Path, args: &[&str]| {
            let out = git::git_command_hermetic(Some(dir))
                .args(args)
                .output()
                .unwrap();
            assert!(
                out.status.success(),
                "git {:?} failed: {}",
                args,
                String::from_utf8_lossy(&out.stderr)
            );
        };
        run_git(&bare, &["init", "--bare"]);
        init_real_git_repo(&repo_dir);
        let bare_url = format!("file://{}", bare.display());
        run_git(
            &repo_dir,
            &["remote", "add", "origin", "https://github.com/acme/web.git"],
        );
        run_git(
            &repo_dir,
            &[
                "config",
                "--local",
                &format!("url.{bare_url}.insteadOf"),
                "https://github.com/acme/web.git",
            ],
        );
        run_git(&repo_dir, &["push", "-u", "origin", "main"]);
        run_git(&repo_dir, &["checkout", "-b", "feat/pr-graph"]);
        fs::write(repo_dir.join("feat.txt"), "feature\n").unwrap();
        run_git(&repo_dir, &["add", "feat.txt"]);
        run_git(&repo_dir, &["commit", "-m", "feat: graph PR"]);
        run_git(&repo_dir, &["push", "-u", "origin", "feat/pr-graph"]);
        repo_dir
    }

    #[cfg(unix)]
    fn write_fake_codex_pr_hooks(
        dir: &std::path::Path,
    ) -> Arc<dyn super::super::ClaudeHooksPreparer> {
        use std::os::unix::fs::PermissionsExt;
        struct StubCodexHooks {
            bin: PathBuf,
        }
        impl super::super::ClaudeHooksPreparer for StubCodexHooks {
            fn prepare_claude_hooks(
                &self,
                _task_id: i64,
                _step_key: &str,
            ) -> (u16, Option<PathBuf>) {
                (0, None)
            }
            fn collect_worktree_transcripts(
                &self,
                _task_id: i64,
                _step_key: &str,
                _worktree_path: &str,
                _since: std::time::SystemTime,
            ) -> Vec<crate::domains::telemetry::CollectedWorktreeTranscript> {
                Vec::new()
            }
            fn resolve_agent_binary(&self, agent: &str) -> Option<PathBuf> {
                (agent == "codex").then(|| self.bin.clone())
            }
        }
        let bin = dir.join("fake_codex_pr.sh");
        fs::write(
            &bin,
            concat!(
                "#!/bin/sh\n",
                "printf '%s\\n' '{\"type\":\"thread.started\",\"thread_id\":\"thr-pr\"}'\n",
                "printf '%s\\n' '{\"type\":\"item.completed\",\"item\":{\"id\":\"i1\",\"type\":\"agent_message\",\"text\":\"{\\\"title\\\":\\\"feat: PR\\\",\\\"summary\\\":\\\"Summary\\\"}\"}}'\n",
                "printf '%s\\n' '{\"type\":\"turn.completed\"}'\n",
            ),
        )
        .unwrap();
        let mut perms = fs::metadata(&bin).unwrap().permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&bin, perms).unwrap();
        Arc::new(StubCodexHooks { bin })
    }

    #[cfg(unix)]
    #[test]
    fn graph_routes_all_four_pr_lifecycle_events_into_matching_edges() {
        let tmp = crate::test_support::tempdir().unwrap();
        let repo_dir = setup_pr_graph_repo(tmp.path(), "pr-graph-repo");

        let harness = build_test_runner_harness();
        let recording_sink = Arc::new(RecordingGraphEventSink::new());
        let mut runner = harness.runner.clone();
        runner.events = Arc::clone(&recording_sink) as _;
        runner.hooks = write_fake_codex_pr_hooks(tmp.path());

        let task = {
            let conn = harness.conn.lock().unwrap();
            let t = seed_setup_test_task_with_path(&conn, repo_dir.to_str().unwrap());
            tasks::update_task_pr_url(&conn, t.id, "https://github.com/acme/web/pull/100").unwrap();
            t
        };

        let review_marker = repo_dir.join("review.txt");
        let conflict_marker = repo_dir.join("conflict.txt");
        let merged_a = repo_dir.join("merged_a.txt");
        let merged_b = repo_dir.join("merged_b.txt");
        let action_marker = repo_dir.join("action_failure.txt");

        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                create_pr_node("open_pr"),
                WorkflowNodeInput::script(
                    "handle_review",
                    Some("Handle Review"),
                    format!(
                        "printf '%s' '{{review_author}}' > '{}'",
                        review_marker.display()
                    ),
                ),
                WorkflowNodeInput::script(
                    "handle_conflict",
                    Some("Handle Conflict"),
                    format!(
                        "printf '%s' '{{conflict_context}}' > '{}'",
                        conflict_marker.display()
                    ),
                ),
                WorkflowNodeInput::script(
                    "handle_merged_a",
                    Some("Merged A"),
                    format!("printf '%s' '{{pr_url}}' > '{}'", merged_a.display()),
                ),
                WorkflowNodeInput::script(
                    "handle_merged_b",
                    Some("Merged B"),
                    format!("printf '%s' '{{pr_title}}' > '{}'", merged_b.display()),
                ),
                WorkflowNodeInput::script(
                    "handle_action_fail",
                    Some("Action Fail"),
                    format!(
                        "printf '%s' '{{workflow}}:{{status}}' > '{}'",
                        action_marker.display()
                    ),
                ),
                WorkflowNodeInput::end("end_main", Some("Main End")),
                WorkflowNodeInput::end("end_pr_event", Some("PR Event End")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "open_pr"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Completed, "end_main"),
                WorkflowEdgeInput::new(
                    "open_pr",
                    WorkflowNodeEvent::CodeReviewAssigned,
                    "handle_review",
                ),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::PrConflict, "handle_conflict"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Merged, "handle_merged_a"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Merged, "handle_merged_b"),
                WorkflowEdgeInput::new(
                    "open_pr",
                    WorkflowNodeEvent::PrActionFailed,
                    "handle_action_fail",
                ),
                WorkflowEdgeInput::new(
                    "handle_review",
                    WorkflowNodeEvent::Completed,
                    "end_pr_event",
                ),
                WorkflowEdgeInput::new(
                    "handle_conflict",
                    WorkflowNodeEvent::Completed,
                    "end_pr_event",
                ),
                WorkflowEdgeInput::new(
                    "handle_merged_a",
                    WorkflowNodeEvent::Completed,
                    "end_pr_event",
                ),
                WorkflowEdgeInput::new(
                    "handle_merged_b",
                    WorkflowNodeEvent::Completed,
                    "end_pr_event",
                ),
                WorkflowEdgeInput::new(
                    "handle_action_fail",
                    WorkflowNodeEvent::Completed,
                    "end_pr_event",
                ),
            ],
            loop_groups: Vec::new(),
        };

        let main_summary = runner
            .execute_workflow_graph(task.id, repo_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(main_summary.succeeded);
        assert_eq!(main_summary.reached_end_nodes, vec!["end_main"]);

        // Dispatch all 4 PR lifecycle events through the runner's graph handler.
        assert!(
            runner
                .start_pr_review_sub_workflow(
                    task.id,
                    PrReviewStepConfig {
                        parent_step_key: String::new(),
                        github_review_id: 501,
                        review_type: REVIEW_TYPE_REQUEST_CHANGES.to_string(),
                        reviewer_login: "alice".to_string(),
                        review_body: "Please add tests".to_string(),
                        comments: vec![PrReviewComment {
                            id: 1,
                            author: "alice".to_string(),
                            body: "Missing test".to_string(),
                            path: Some("src/lib.rs".to_string()),
                            line: Some(10),
                            diff_hunk: None,
                            created_at: None,
                            html_url: None,
                        }],
                        comment_count: 1,
                        submitted_at: None,
                        html_url: None,
                    },
                )
                .unwrap()
        );

        assert!(
            runner
                .start_pr_conflict_sub_workflow(
                    task.id,
                    PrConflictStepConfig {
                        parent_step_key: String::new(),
                        conflict_run_id: 0,
                        head_sha: "abc123456".to_string(),
                        base_branch: "main".to_string(),
                        head_branch: "feat/test".to_string(),
                        pr_url: "https://github.com/acme/web/pull/100".to_string(),
                        pr_number: 100,
                        pr_title: "feat: PR".to_string(),
                        pr_body: String::new(),
                        detected_at: None,
                    },
                )
                .unwrap()
        );

        assert!(
            runner
                .start_pr_merged_sub_workflow(
                    task.id,
                    PrMergedStepConfig {
                        parent_step_key: String::new(),
                        merged_run_id: 0,
                        pr_url: "https://github.com/acme/web/pull/100".to_string(),
                        pr_number: 100,
                        pr_title: "feat: merged PR".to_string(),
                        pr_body: String::new(),
                        base_branch: "main".to_string(),
                        head_branch: "feat/test".to_string(),
                        merged_at: None,
                    },
                )
                .unwrap()
        );

        assert!(
            runner
                .start_pr_action_failure_sub_workflow(
                    task.id,
                    PrActionFailureStepConfig {
                        parent_step_key: String::new(),
                        action_failure_run_id: 0,
                        github_run_id: 9001,
                        run_attempt: 1,
                        workflow: "CI Checks".to_string(),
                        workflow_path: ".github/workflows/ci.yml".to_string(),
                        status: "failed".to_string(),
                        step: "cargo test".to_string(),
                        logs: "failed".to_string(),
                        html_url: None,
                        completed_at: None,
                    },
                )
                .unwrap()
        );

        let deadline = std::time::Instant::now() + Duration::from_secs(15);
        while std::time::Instant::now() < deadline {
            if review_marker.exists()
                && conflict_marker.exists()
                && merged_a.exists()
                && merged_b.exists()
                && action_marker.exists()
            {
                break;
            }
            std::thread::sleep(Duration::from_millis(20));
        }

        assert_eq!(fs::read_to_string(&review_marker).unwrap(), "alice");
        assert!(
            fs::read_to_string(&conflict_marker)
                .unwrap()
                .contains("Target branch: main")
        );
        assert_eq!(
            fs::read_to_string(&merged_a).unwrap(),
            "https://github.com/acme/web/pull/100"
        );
        assert_eq!(fs::read_to_string(&merged_b).unwrap(), "feat: merged PR");
        assert_eq!(
            fs::read_to_string(&action_marker).unwrap(),
            "CI Checks:failed"
        );

        let events = recording_sink.graph_events.lock().unwrap();
        for expected_event in [
            WorkflowNodeEvent::CodeReviewAssigned,
            WorkflowNodeEvent::PrConflict,
            WorkflowNodeEvent::Merged,
            WorkflowNodeEvent::PrActionFailed,
        ] {
            assert!(
                events
                    .iter()
                    .any(|e| e.source_key == "open_pr" && e.event == expected_event),
                "missing emitted event {expected_event:?}"
            );
        }
    }

    #[test]
    fn graph_step_terminated_branch_succeeds_without_reaching_end_node() {
        let tmp = crate::test_support::tempdir().unwrap();
        let work_dir = tmp.path().join("step-term-work");
        fs::create_dir_all(&work_dir).unwrap();

        let mut harness = build_test_runner_harness();
        let recording_sink = Arc::new(RecordingGraphEventSink::new());
        harness.runner.events = Arc::clone(&recording_sink) as _;

        let task = {
            let conn = harness.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, work_dir.to_str().unwrap())
        };

        let fix_marker = work_dir.join("fix_ran.txt");
        let commit_marker = work_dir.join("commit_ran.txt");

        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::script("check", Some("Check"), "exit 1"),
                WorkflowNodeInput::script(
                    "review_fix",
                    Some("Review Fix"),
                    format!("echo fixed > '{}'", fix_marker.display()),
                ),
                WorkflowNodeInput::script(
                    "commit_fix",
                    Some("Commit Fix"),
                    format!("echo committed > '{}'", commit_marker.display()),
                ),
                WorkflowNodeInput::end("end_ok", Some("Done")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "check"),
                WorkflowEdgeInput::new("check", WorkflowNodeEvent::Completed, "end_ok"),
                WorkflowEdgeInput::new("check", WorkflowNodeEvent::Failed, "review_fix"),
                WorkflowEdgeInput::new("review_fix", WorkflowNodeEvent::Completed, "commit_fix"),
            ],
            loop_groups: Vec::new(),
        };

        let summary = harness
            .runner
            .execute_workflow_graph(task.id, work_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(summary.succeeded);
        assert!(summary.reached_end_nodes.is_empty());
        assert_eq!(summary.executed_step_keys.len(), 3);
        assert!(fix_marker.exists());
        assert!(commit_marker.exists());
        assert!(
            summary
                .emitted_events
                .iter()
                .any(|e| e.source_key == "commit_fix" && e.event == WorkflowNodeEvent::Completed)
        );
    }

    #[cfg(unix)]
    #[test]
    fn graph_pr_ready_for_review_executes_repeated_runs_and_records_blackboard_context() {
        let tmp = crate::test_support::tempdir().unwrap();
        let repo_dir = setup_pr_graph_repo(tmp.path(), "ready-repo");

        let mut harness = build_test_runner_harness();
        let recording_sink = Arc::new(RecordingGraphEventSink::new());
        harness.runner.events = Arc::clone(&recording_sink) as _;
        harness.runner.hooks = write_fake_codex_pr_hooks(tmp.path());

        let task = {
            let conn = harness.conn.lock().unwrap();
            let t = seed_setup_test_task_with_path(&conn, repo_dir.to_str().unwrap());
            tasks::update_task_pr_url(&conn, t.id, "https://github.com/acme/web/pull/365").unwrap();
            t
        };

        let ready_log = repo_dir.join("ready_runs.log");
        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                create_pr_node("open_pr"),
                WorkflowNodeInput::script(
                    "on_ready",
                    Some("Notify Ready"),
                    format!(
                        "printf '%s|%s|%s\\n' '{{head_branch}}' '{{base_branch}}' '{{pr_title}}' >> '{}'",
                        ready_log.display()
                    ),
                ),
                WorkflowNodeInput {
                    node_key: "slack_ready".to_string(),
                    node_type: workflow_spec::STEP_TYPE_SLACK_NOTIFICATION.to_string(),
                    label: Some("Slack Ready".to_string()),
                    slack_notification: Some(workflow_spec::SlackNotificationConfig {
                        channel_id: "C-READY".to_string(),
                        message_template: "{steps.pr_ready_for_review_event.source_branch}|{steps.pr_ready_for_review_event.target_branch}|{steps.pr_ready_for_review_event.pr_title}".to_string(),
                    }),
                    ..WorkflowNodeInput::default()
                },
                WorkflowNodeInput::end("end_main", Some("Main End")),
                WorkflowNodeInput::end("end_ready", Some("Ready End")),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "open_pr"),
                WorkflowEdgeInput::new("open_pr", WorkflowNodeEvent::Completed, "end_main"),
                WorkflowEdgeInput::new(
                    "open_pr",
                    WorkflowNodeEvent::PrReadyForReview,
                    "on_ready",
                ),
                WorkflowEdgeInput::new("on_ready", WorkflowNodeEvent::Completed, "slack_ready"),
                WorkflowEdgeInput::new("slack_ready", WorkflowNodeEvent::Completed, "end_ready"),
            ],
            loop_groups: Vec::new(),
        };

        let main_summary = harness
            .runner
            .execute_workflow_graph(task.id, repo_dir.to_str().unwrap(), &graph)
            .unwrap();
        assert!(main_summary.succeeded);

        let cfg_1 = PrReadyForReviewStepConfig {
            parent_step_key: String::new(),
            ready_for_review_run_id: 0,
            pr_url: "https://github.com/acme/web/pull/365".to_string(),
            pr_number: 365,
            pr_title: "Add ready for review event".to_string(),
            pr_body: String::new(),
            base_branch: "main".to_string(),
            head_branch: "feat/gh-365".to_string(),
            ready_at: Some("2026-12-30T12:00:00Z".to_string()),
        };
        let cfg_2 = PrReadyForReviewStepConfig {
            pr_title: "Add ready for review event (v2)".to_string(),
            ready_at: Some("2026-12-30T12:10:00Z".to_string()),
            ..cfg_1.clone()
        };

        assert!(
            harness
                .runner
                .start_pr_ready_for_review_sub_workflow(task.id, cfg_1)
                .unwrap()
        );
        assert!(
            harness
                .runner
                .start_pr_ready_for_review_sub_workflow(task.id, cfg_2)
                .unwrap()
        );

        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while std::time::Instant::now() < deadline {
            let conn = harness.conn.lock().unwrap();
            let s2 = tasks::get_task_step(&conn, task.id, "ready_for_review_2_step_2").unwrap();
            if s2.as_ref().is_some_and(|s| s.status == "completed") {
                break;
            }
            drop(conn);
            std::thread::sleep(Duration::from_millis(20));
        }

        let conn = harness.conn.lock().unwrap();
        let entry_1 = tasks::get_task_step(&conn, task.id, "ready_for_review_1_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(entry_1.step_type, STEP_TYPE_PR_READY_FOR_REVIEW);
        assert_eq!(entry_1.status, "completed");
        let entry_2 = tasks::get_task_step(&conn, task.id, "ready_for_review_2_step_0")
            .unwrap()
            .unwrap();
        assert_eq!(entry_2.step_type, STEP_TYPE_PR_READY_FOR_REVIEW);
        assert_eq!(entry_2.status, "completed");

        let sub_1 = tasks::get_task_step(&conn, task.id, "ready_for_review_1_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(sub_1.status, "completed");
        let sub_2 = tasks::get_task_step(&conn, task.id, "ready_for_review_2_step_2")
            .unwrap()
            .unwrap();
        assert_eq!(sub_2.status, "completed");
        drop(conn);

        let log_contents = fs::read_to_string(&ready_log).unwrap();
        assert_eq!(
            log_contents,
            "feat/gh-365|main|Add ready for review event\nfeat/gh-365|main|Add ready for review event (v2)\n"
        );
        let slack_calls = harness.mcp.slack_calls.lock().unwrap();
        assert_eq!(
            *slack_calls,
            vec![
                (
                    task.project_id,
                    "C-READY".to_string(),
                    "feat/gh-365|main|Add ready for review event".to_string(),
                ),
                (
                    task.project_id,
                    "C-READY".to_string(),
                    "feat/gh-365|main|Add ready for review event (v2)".to_string(),
                ),
            ]
        );

        let bb = harness
            .runner
            .load_or_init_blackboard(task.id, repo_dir.to_str().unwrap())
            .unwrap();
        let json_val: serde_json::Value = serde_json::from_str(&bb.to_json().unwrap()).unwrap();
        assert_eq!(
            json_val["steps"]["pr_ready_for_review_event_1"],
            serde_json::json!({
                "source_branch": "feat/gh-365",
                "target_branch": "main",
                "pr_title": "Add ready for review event"
            })
        );
        assert_eq!(
            json_val["steps"]["pr_ready_for_review_event_2"],
            serde_json::json!({
                "source_branch": "feat/gh-365",
                "target_branch": "main",
                "pr_title": "Add ready for review event (v2)"
            })
        );
    }

    #[test]
    fn start_workflow_graph_with_name_persists_workflow_name_and_handles_legacy_json() {
        let tmp = crate::test_support::tempdir().unwrap();
        let work_dir = tmp.path().join("work");
        fs::create_dir_all(&work_dir).unwrap();

        let harness = build_test_runner_harness();
        let task = {
            let conn = harness.conn.lock().unwrap();
            seed_setup_test_task_with_path(&conn, work_dir.to_str().unwrap())
        };

        let graph = WorkflowGraphInput {
            nodes: vec![
                WorkflowNodeInput::start("start"),
                WorkflowNodeInput::script("echo_step", Some("Echo"), "echo hi"),
                WorkflowNodeInput::end("end", None),
            ],
            edges: vec![
                WorkflowEdgeInput::new("start", WorkflowNodeEvent::Completed, "echo_step"),
                WorkflowEdgeInput::new("echo_step", WorkflowNodeEvent::Completed, "end"),
            ],
            loop_groups: Vec::new(),
        };

        let steps = harness
            .runner
            .start_workflow_graph_with_name(
                task.id,
                work_dir.to_str().unwrap().to_string(),
                graph.clone(),
                Some("  Feature Delivery  ".to_string()),
            )
            .unwrap();
        assert_eq!(
            extract_workflow_name(&steps).as_deref(),
            Some("Feature Delivery")
        );

        // Legacy persisted JSON without workflow_name deserializes cleanly to None.
        let legacy_json = serde_json::json!({
            "graph": graph,
            "node_step_keys": {},
            "step_node_keys": {}
        })
        .to_string();
        let legacy_parsed: PersistedWorkflowGraph = serde_json::from_str(&legacy_json).unwrap();
        assert_eq!(legacy_parsed.workflow_name, None);
    }
}
