use super::repository::{
    NewOrchestrator, NewOrchestratorSubtask, Orchestrator, OrchestratorSubtask,
    OrderedSubtaskDependency, create_orchestrator,
};
use crate::domains::agents::{AiAgentRunRequest, AiAgentService, CANCELLED_ERROR, CodingAgentId};
use crate::domains::projects::{Project, get_project};
use crate::domains::workflows::{Workflow, get_workflow};
use crate::text::{trim_non_empty, truncate_preview};
use rusqlite::Connection;
use serde::Deserialize;
use serde_json::Value;
use std::cmp::Reverse;
use std::collections::{BinaryHeap, HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};

pub const ORCHESTRATOR_UPDATED_EVENT: &str = "orchestrator-updated";
pub const ORCHESTRATOR_BASE_BRANCH: &str = "main";
const MAX_WORKTREE_SLUG_LEN: usize = 80;

pub fn ordering_job_request_id(orchestrator_id: i64) -> String {
    format!("orchestrator-order-{orchestrator_id}")
}

#[derive(Debug, Clone, Deserialize)]
pub struct StartOrchestratorSubtaskInput {
    #[serde(default)]
    pub issue_provider: Option<String>,
    #[serde(default)]
    pub issue_repo: Option<String>,
    pub key: String,
    pub summary: String,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub issue_type: Option<String>,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct StartOrchestratorInput {
    pub project_id: i64,
    #[serde(default)]
    pub issue_provider: Option<String>,
    #[serde(default)]
    pub issue_repo: Option<String>,
    pub key: String,
    pub summary: String,
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub priority: Option<String>,
    #[serde(default)]
    pub issue_type: Option<String>,
    #[serde(default)]
    pub assignee: Option<String>,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
    pub subtasks: Vec<StartOrchestratorSubtaskInput>,
}

#[derive(Debug, Clone)]
pub struct ValidatedOrchestratorConfig {
    pub agent_id: String,
    pub model: String,
    pub workflow: Workflow,
}

/// Validates that `project` has a valid AI agent/model and workflow type configured for the orchestrator.
pub fn validate_project_orchestrator_config(
    conn: &Connection,
    project: &Project,
) -> Result<ValidatedOrchestratorConfig, String> {
    let agent = CodingAgentId::parse(&project.orchestrator_agent_id).ok_or_else(|| {
        "Project has no valid AI model configured for the orchestrator. Select an AI model in Project Settings.".to_string()
    })?;
    let model = trim_non_empty(Some(&project.orchestrator_model)).ok_or_else(|| {
        "Project has no valid AI model configured for the orchestrator. Select an AI model in Project Settings.".to_string()
    })?;

    let workflow_id = project.orchestrator_workflow_id.ok_or_else(|| {
        "Project has no valid workflow type configured for the orchestrator. Select a workflow in Project Settings.".to_string()
    })?;

    let workflow = get_workflow(conn, workflow_id)
        .map_err(|e| e.to_string())?
        .filter(|wf| wf.project_id == project.id && !wf.steps.is_empty())
        .ok_or_else(|| {
            "Project has no valid workflow type configured for the orchestrator. Select a workflow in Project Settings.".to_string()
        })?;

    Ok(ValidatedOrchestratorConfig {
        agent_id: agent.as_str().to_string(),
        model,
        workflow,
    })
}

/// Validates project config and persists the initial orchestrator + subtasks in `'ordering'` status.
pub fn initialize_orchestrator(
    conn: &Connection,
    input: &StartOrchestratorInput,
) -> Result<(Orchestrator, ValidatedOrchestratorConfig), String> {
    if input.subtasks.is_empty() {
        return Err("Cannot start orchestrator: issue has no subtasks.".to_string());
    }
    let parent_key = trim_non_empty(Some(&input.key))
        .ok_or_else(|| "Cannot start orchestrator: parent issue key is missing.".to_string())?;
    let parent_summary = trim_non_empty(Some(&input.summary)).unwrap_or_else(|| parent_key.clone());

    let project = get_project(conn, input.project_id)
        .map_err(|e| e.to_string())?
        .ok_or_else(|| format!("Project {} not found", input.project_id))?;

    let config = validate_project_orchestrator_config(conn, &project)?;

    let default_provider = project.issue_source.as_str();
    let parent_provider = input
        .issue_provider
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(default_provider);

    let new_orch = NewOrchestrator {
        project_id: project.id,
        workflow_id: config.workflow.id,
        agent_id: &config.agent_id,
        agent_model: &config.model,
        issue_provider: parent_provider,
        issue_repo: input.issue_repo.as_deref(),
        parent_issue_key: &parent_key,
        parent_issue_summary: &parent_summary,
        parent_issue_status: input.status.as_deref(),
        parent_issue_priority: input.priority.as_deref(),
        parent_issue_type: input.issue_type.as_deref(),
        parent_issue_assignee: input.assignee.as_deref(),
        parent_issue_description: input.description.as_deref().unwrap_or(""),
        parent_issue_url: input.url.as_deref(),
    };

    let mut seen_keys = HashSet::with_capacity(input.subtasks.len());
    let mut new_subtasks = Vec::with_capacity(input.subtasks.len());
    for sub in &input.subtasks {
        let key = sub.key.trim();
        if key.is_empty() {
            return Err("Subtask issue key cannot be empty.".to_string());
        }
        if !seen_keys.insert(key.to_ascii_uppercase()) {
            return Err(format!("Duplicate subtask key '{key}'."));
        }
        let sub_provider = sub
            .issue_provider
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(parent_provider);
        new_subtasks.push(NewOrchestratorSubtask {
            issue_provider: sub_provider,
            issue_repo: sub.issue_repo.as_deref().or(input.issue_repo.as_deref()),
            issue_key: key,
            issue_summary: if sub.summary.trim().is_empty() {
                key
            } else {
                sub.summary.trim()
            },
            issue_status: sub.status.as_deref(),
            issue_priority: sub.priority.as_deref(),
            issue_type: sub.issue_type.as_deref(),
            issue_assignee: sub.assignee.as_deref(),
            issue_description: sub.description.as_deref().unwrap_or(""),
            issue_url: sub.url.as_deref(),
        });
    }

    let created = create_orchestrator(conn, &new_orch, &new_subtasks)?;
    Ok((created, config))
}

/// Builds the read-only AI prompt asking the agent to plan the subtask dependency graph.
pub fn build_subtask_order_prompt(orchestrator: &Orchestrator) -> String {
    let mut lines = Vec::new();
    lines.push(format!(
        "You are an engineering orchestrator planning a dependency graph for subtasks of a parent issue in project \"{}\".",
        orchestrator.project_name
    ));
    lines.push(
        "Inspect relevant files in the current working directory in read-only mode if needed to understand technical dependencies. DO NOT modify any files."
            .to_string(),
    );
    lines.push(String::new());

    lines.push("## Parent Issue".to_string());
    lines.push(format!("- Key: {}", orchestrator.parent_issue_key));
    lines.push(format!("- Summary: {}", orchestrator.parent_issue_summary));
    if !orchestrator.parent_issue_description.trim().is_empty() {
        lines.push("- Description:".to_string());
        lines.push(orchestrator.parent_issue_description.trim().to_string());
    }
    lines.push(String::new());

    lines.push("## Subtasks to Plan".to_string());
    for (idx, sub) in orchestrator.subtasks.iter().enumerate() {
        let mut meta = Vec::new();
        if let Some(ref st) = sub.issue_status
            && !st.trim().is_empty()
        {
            meta.push(format!("status: {}", st.trim()));
        }
        if let Some(ref prio) = sub.issue_priority
            && !prio.trim().is_empty()
        {
            meta.push(format!("priority: {}", prio.trim()));
        }
        let meta_suffix = if meta.is_empty() {
            String::new()
        } else {
            format!(" ({})", meta.join(", "))
        };
        lines.push(format!(
            "{}. [{}] {}{}",
            idx + 1,
            sub.issue_key,
            sub.issue_summary,
            meta_suffix
        ));
        if !sub.issue_description.trim().is_empty() {
            lines.push(format!("   Description: {}", sub.issue_description.trim()));
        }
    }
    lines.push(String::new());

    lines.push("## Output Format".to_string());
    lines.push(
        "Determine which subtasks can run independently in parallel (depends_on: []) and which subtasks depend on another subtask's changes/PR (depends_on: [\"PARENT-KEY\"]). Respond with ONLY a valid JSON object (no surrounding prose) listing every subtask key exactly once without cycles:"
            .to_string(),
    );
    lines.push(
        "{\"subtasks\": [{\"key\": \"KEY-1\", \"depends_on\": []}, {\"key\": \"KEY-2\", \"depends_on\": [\"KEY-1\"]}]}"
            .to_string(),
    );

    lines.join("\n")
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

fn validate_order_value(
    val: &Value,
    expected_keys: &[String],
) -> Option<Result<Vec<String>, String>> {
    let obj = val.as_object()?;
    let raw_arr = obj
        .get("ordered_keys")
        .or_else(|| obj.get("order"))
        .or_else(|| obj.get("subtask_keys"))?
        .as_array();

    let Some(arr) = raw_arr else {
        return Some(Err(
            "AI agent ordering response field \"ordered_keys\" must be an array of strings."
                .to_string(),
        ));
    };

    let canonical_by_upper: HashMap<String, &str> = expected_keys
        .iter()
        .map(|k| (k.trim().to_ascii_uppercase(), k.as_str()))
        .collect();

    let mut ordered = Vec::with_capacity(expected_keys.len());
    let mut seen = HashSet::with_capacity(expected_keys.len());

    for item in arr {
        let Some(raw_key) = item.as_str() else {
            return Some(Err(
                "AI agent ordering response contains a non-string subtask key.".to_string(),
            ));
        };
        let norm = raw_key.trim().to_ascii_uppercase();
        let Some(&canonical) = canonical_by_upper.get(&norm) else {
            return Some(Err(format!(
                "AI agent ordering response returned unknown subtask key '{raw_key}'."
            )));
        };
        if !seen.insert(norm) {
            return Some(Err(format!(
                "AI agent ordering response returned duplicate subtask key '{raw_key}'."
            )));
        }
        ordered.push(canonical.to_string());
    }

    if ordered.len() != expected_keys.len() {
        return Some(Err(format!(
            "AI agent ordering response returned {} of {} expected subtask keys.",
            ordered.len(),
            expected_keys.len()
        )));
    }

    Some(Ok(ordered))
}

/// Parses `{ "ordered_keys": [...] }` from raw AI agent output (handling fenced or embedded JSON).
pub fn parse_subtask_order_json(
    raw: &str,
    expected_keys: &[String],
) -> Result<Vec<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AI agent returned an empty response while ordering subtasks.".to_string());
    }
    extract_and_validate_json(trimmed, |val| validate_order_value(val, expected_keys))
}

/// Runs the configured [`AiAgentService`] in read-only mode to order an orchestrator's subtasks.
pub fn order_subtasks_with_agent(
    agent: &dyn AiAgentService,
    orchestrator: &Orchestrator,
    cancel_flag: &AtomicBool,
) -> Result<Vec<String>, String> {
    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }
    let expected_keys: Vec<String> = orchestrator
        .subtasks
        .iter()
        .map(|s| s.issue_key.clone())
        .collect();

    let req = AiAgentRunRequest {
        request_id: format!("orchestrator-order-{}", orchestrator.id),
        working_dir: orchestrator.project_path.clone(),
        working_label: orchestrator.project_name.clone(),
        prompt: build_subtask_order_prompt(orchestrator),
        model: Some(orchestrator.agent_model.clone()),
        effort: None,
        read_only: true,
    };

    let raw_output = agent.run_prompt(&req, cancel_flag, &|_| {})?;
    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }
    parse_subtask_order_json(&raw_output, &expected_keys)
}

fn topological_sort_indices(n: usize, parents: &[Vec<usize>]) -> Result<Vec<usize>, String> {
    let mut children = vec![Vec::new(); n];
    let mut in_degree = vec![0usize; n];
    for (node, node_parents) in parents.iter().enumerate() {
        in_degree[node] = node_parents.len();
        for &p in node_parents {
            children[p].push(node);
        }
    }

    let mut ready = BinaryHeap::new();
    for (idx, &deg) in in_degree.iter().enumerate() {
        if deg == 0 {
            ready.push(Reverse(idx));
        }
    }

    let mut order = Vec::with_capacity(n);
    while let Some(Reverse(u)) = ready.pop() {
        order.push(u);
        for &v in &children[u] {
            in_degree[v] -= 1;
            if in_degree[v] == 0 {
                ready.push(Reverse(v));
            }
        }
    }

    if order.len() != n {
        return Err("AI agent dependency graph contains a dependency cycle.".to_string());
    }
    Ok(order)
}

fn collect_single_parent_ancestors(node: usize, single_parent: &[Option<usize>]) -> HashSet<usize> {
    let mut ancestors = HashSet::new();
    let mut current = Some(node);
    while let Some(curr) = current {
        if !ancestors.insert(curr) {
            break;
        }
        current = single_parent[curr];
    }
    ancestors
}

fn find_highest_non_ancestor(
    start: usize,
    blocked_ancestors: &HashSet<usize>,
    single_parent: &[Option<usize>],
) -> Option<usize> {
    let mut current = Some(start);
    let mut highest = None;
    let mut visited = HashSet::new();
    while let Some(curr) = current {
        if !visited.insert(curr) || blocked_ancestors.contains(&curr) {
            break;
        }
        highest = Some(curr);
        current = single_parent[curr];
    }
    highest
}

/// Serializes any multi-parent dependencies sequentially so every subtask has at most one direct parent branch.
fn serialize_multi_parent_dependencies(
    n: usize,
    parents: &[Vec<usize>],
    topo_order: &[usize],
) -> Vec<Option<usize>> {
    let mut topo_rank = vec![0usize; n];
    for (rank, &node) in topo_order.iter().enumerate() {
        topo_rank[node] = rank;
    }

    let mut single_parent: Vec<Option<usize>> = vec![None; n];

    for &node in topo_order {
        let mut node_parents = parents[node].clone();
        if node_parents.is_empty() {
            single_parent[node] = None;
            continue;
        }
        if node_parents.len() == 1 {
            single_parent[node] = Some(node_parents[0]);
            continue;
        }

        node_parents.sort_by_key(|&p| topo_rank[p]);

        let mut chain_tip = node_parents[0];
        for &next_parent in &node_parents[1..] {
            let tip_ancestors = collect_single_parent_ancestors(chain_tip, &single_parent);
            if tip_ancestors.contains(&next_parent) {
                continue;
            }
            let next_ancestors = collect_single_parent_ancestors(next_parent, &single_parent);
            if next_ancestors.contains(&chain_tip) {
                chain_tip = next_parent;
                continue;
            }
            if let Some(attach_node) =
                find_highest_non_ancestor(next_parent, &tip_ancestors, &single_parent)
            {
                single_parent[attach_node] = Some(chain_tip);
                chain_tip = next_parent;
            }
        }
        single_parent[node] = Some(chain_tip);
    }

    single_parent
}

fn validate_dependency_graph_value(
    val: &Value,
    expected_keys: &[String],
) -> Option<Result<Vec<OrderedSubtaskDependency>, String>> {
    let obj = val.as_object()?;
    let raw_arr = obj.get("subtasks")?.as_array();
    let Some(arr) = raw_arr else {
        return Some(Err(
            "AI agent dependency graph field \"subtasks\" must be an array of objects.".to_string(),
        ));
    };

    let canonical_by_upper: HashMap<String, &str> = expected_keys
        .iter()
        .map(|k| (k.trim().to_ascii_uppercase(), k.as_str()))
        .collect();

    let mut entries: Vec<(String, Vec<String>)> = Vec::with_capacity(arr.len());
    let mut index_by_upper: HashMap<String, usize> = HashMap::with_capacity(arr.len());

    for item in arr {
        let Some(entry_obj) = item.as_object() else {
            return Some(Err(
                "AI agent dependency graph entries must be JSON objects.".to_string(),
            ));
        };
        let Some(raw_key) = entry_obj.get("key").and_then(|v| v.as_str()) else {
            return Some(Err(
                "AI agent dependency graph entry is missing a string \"key\" field.".to_string(),
            ));
        };
        let norm = raw_key.trim().to_ascii_uppercase();
        let Some(&canonical) = canonical_by_upper.get(&norm) else {
            return Some(Err(format!(
                "AI agent dependency graph returned unknown subtask key '{raw_key}'."
            )));
        };
        if index_by_upper.contains_key(&norm) {
            return Some(Err(format!(
                "AI agent dependency graph returned duplicate subtask key '{raw_key}'."
            )));
        }

        let raw_deps = match entry_obj.get("depends_on") {
            Some(Value::Array(deps)) => deps,
            Some(_) => {
                return Some(Err(format!(
                    "AI agent dependency graph \"depends_on\" for '{canonical}' must be an array."
                )));
            }
            None => {
                return Some(Err(format!(
                    "AI agent dependency graph entry '{canonical}' is missing \"depends_on\"."
                )));
            }
        };

        let mut deps = Vec::with_capacity(raw_deps.len());
        let mut seen_deps = HashSet::with_capacity(raw_deps.len());
        for dep_val in raw_deps {
            let Some(raw_dep) = dep_val.as_str() else {
                return Some(Err(format!(
                    "AI agent dependency graph \"depends_on\" for '{canonical}' contains a non-string key."
                )));
            };
            let dep_norm = raw_dep.trim().to_ascii_uppercase();
            let Some(&dep_canonical) = canonical_by_upper.get(&dep_norm) else {
                return Some(Err(format!(
                    "AI agent dependency graph returned unknown dependency key '{raw_dep}'."
                )));
            };
            if dep_norm == norm {
                return Some(Err(format!(
                    "AI agent dependency graph contains a dependency cycle involving '{canonical}'."
                )));
            }
            if seen_deps.insert(dep_norm) {
                deps.push(dep_canonical.to_string());
            }
        }

        let idx = entries.len();
        index_by_upper.insert(norm, idx);
        entries.push((canonical.to_string(), deps));
    }

    if entries.len() != expected_keys.len() {
        return Some(Err(format!(
            "AI agent dependency graph returned {} of {} expected subtask keys.",
            entries.len(),
            expected_keys.len()
        )));
    }

    let n = entries.len();
    let parents: Vec<Vec<usize>> = entries
        .iter()
        .map(|(_, deps)| {
            deps.iter()
                .map(|d| index_by_upper[&d.trim().to_ascii_uppercase()])
                .collect()
        })
        .collect();

    let topo = match topological_sort_indices(n, &parents) {
        Ok(order) => order,
        Err(err) => return Some(Err(err)),
    };

    let serialized_parents = serialize_multi_parent_dependencies(n, &parents, &topo);
    let serialized_vec: Vec<Vec<usize>> = serialized_parents
        .iter()
        .map(|opt| opt.iter().copied().collect())
        .collect();

    let final_order = match topological_sort_indices(n, &serialized_vec) {
        Ok(order) => order,
        Err(err) => return Some(Err(err)),
    };

    let result = final_order
        .into_iter()
        .map(|idx| OrderedSubtaskDependency {
            issue_key: entries[idx].0.clone(),
            depends_on: serialized_parents[idx]
                .into_iter()
                .map(|p| entries[p].0.clone())
                .collect(),
        })
        .collect();

    Some(Ok(result))
}

fn extract_and_validate_json<T, F>(raw: &str, mut validator: F) -> Result<T, String>
where
    F: FnMut(&Value) -> Option<Result<T, String>>,
{
    let trimmed = raw.trim();
    let mut last_err: Option<String> = None;

    if let Ok(val) = serde_json::from_str::<Value>(trimmed)
        && let Some(res) = validator(&val)
    {
        match res {
            Ok(parsed) => return Ok(parsed),
            Err(err) => last_err = Some(err),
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
            && let Some(res) = validator(&val)
        {
            match res {
                Ok(parsed) => return Ok(parsed),
                Err(err) => last_err = Some(err),
            }
        }
        search_from = content_end + 3;
    }

    for (idx, _) in trimmed.rmatch_indices('{') {
        let mut de = serde_json::Deserializer::from_str(&trimmed[idx..]).into_iter::<Value>();
        if let Some(Ok(val)) = de.next()
            && let Some(res) = validator(&val)
        {
            match res {
                Ok(parsed) => return Ok(parsed),
                Err(err) => last_err = Some(err),
            }
        }
    }

    Err(last_err.unwrap_or_else(|| {
        format!(
            "Could not parse JSON subtask plan from AI agent output: {}",
            truncate_preview(trimmed, 240)
        )
    }))
}

/// Parses `{ "subtasks": [{ "key": "...", "depends_on": [...] }] }` from raw AI agent output,
/// validates keys and acyclicity, and serializes multi-parent dependencies sequentially.
pub fn parse_subtask_dependency_graph_json(
    raw: &str,
    expected_keys: &[String],
) -> Result<Vec<OrderedSubtaskDependency>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("AI agent returned an empty response while planning subtasks.".to_string());
    }
    extract_and_validate_json(trimmed, |val| {
        validate_dependency_graph_value(val, expected_keys)
    })
}

/// Runs the configured [`AiAgentService`] in read-only mode to plan an orchestrator's subtask dependency graph.
pub fn plan_subtask_dependencies_with_agent(
    agent: &dyn AiAgentService,
    orchestrator: &Orchestrator,
    cancel_flag: &AtomicBool,
) -> Result<Vec<OrderedSubtaskDependency>, String> {
    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }
    let expected_keys: Vec<String> = orchestrator
        .subtasks
        .iter()
        .map(|s| s.issue_key.clone())
        .collect();

    let req = AiAgentRunRequest {
        request_id: ordering_job_request_id(orchestrator.id),
        working_dir: orchestrator.project_path.clone(),
        working_label: orchestrator.project_name.clone(),
        prompt: build_subtask_order_prompt(orchestrator),
        model: Some(orchestrator.agent_model.clone()),
        effort: None,
        read_only: true,
    };

    let raw_output = agent.run_prompt(&req, cancel_flag, &|_| {})?;
    if cancel_flag.load(Ordering::SeqCst) {
        return Err(CANCELLED_ERROR.to_string());
    }
    parse_subtask_dependency_graph_json(&raw_output, &expected_keys)
}

fn slugify_for_branch(text: &str, max_len: usize) -> String {
    let mut slug = String::new();
    let mut current_word = String::new();

    let flush_word = |slug: &mut String, word: &mut String| {
        let trimmed = word.trim_matches(|c: char| c == '.' || c == '-');
        if trimmed.is_empty() {
            word.clear();
            return;
        }
        let candidate = if slug.is_empty() {
            trimmed.to_string()
        } else {
            format!("{slug}-{trimmed}")
        };
        if candidate.len() <= max_len {
            *slug = candidate;
        }
        word.clear();
    };

    for ch in text.chars() {
        let lower = ch.to_ascii_lowercase();
        if lower.is_ascii_alphanumeric() || lower == '_' || lower == '-' || lower == '.' {
            current_word.push(lower);
        } else {
            flush_word(&mut slug, &mut current_word);
        }
    }
    flush_word(&mut slug, &mut current_word);
    slug.trim_matches(|c: char| c == '.' || c == '-')
        .to_string()
}

/// Formats a git-safe worktree/branch name from a workflow `branch_template` and subtask metadata.
pub fn format_subtask_branch_name(branch_template: &str, subtask: &OrchestratorSubtask) -> String {
    let raw_template =
        trim_non_empty(Some(branch_template)).unwrap_or_else(|| "{key}-{title}".to_string());
    let raw_key = subtask.issue_key.trim();
    let key = if let Some(stripped) = raw_key.strip_prefix('#') {
        format!("gh-{stripped}")
    } else {
        raw_key.to_string()
    };
    let key_lowercase = key.to_lowercase();
    let title_slug = slugify_for_branch(&subtask.issue_summary, MAX_WORKTREE_SLUG_LEN);

    let mut rendered = raw_template
        .replace("{task.key.lowercase}", &key_lowercase)
        .replace("{task.key}", &key)
        .replace("{key}", &key)
        .replace("{task.title}", &title_slug)
        .replace("{title}", &title_slug)
        .replace("{ai-title}", &title_slug);

    rendered = rendered
        .chars()
        .map(|c| {
            if c.is_control()
                || matches!(
                    c,
                    ' ' | '\\'
                        | ':'
                        | '*'
                        | '?'
                        | '"'
                        | '<'
                        | '>'
                        | '|'
                        | '~'
                        | '^'
                        | '['
                        | ']'
                        | '{'
                        | '}'
                )
            {
                '-'
            } else {
                c
            }
        })
        .collect::<String>();

    while rendered.contains("--") {
        rendered = rendered.replace("--", "-");
    }
    while rendered.contains("//") {
        rendered = rendered.replace("//", "/");
    }
    let cleaned = rendered
        .trim_matches(|c: char| c == '.' || c == '-' || c == '/')
        .to_string();

    if cleaned.is_empty() || cleaned == "@" {
        slugify_for_branch(&key, MAX_WORKTREE_SLUG_LEN)
    } else {
        cleaned
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::init_schema;
    use crate::domains::agents::AiAgentProgressEvent;
    use crate::domains::projects::{add_project, set_project_orchestrator_settings};
    use crate::domains::workflows::{WorkflowStepInput, create_workflow};
    use std::fs;

    struct StubAgent {
        response: Result<String, String>,
    }

    impl AiAgentService for StubAgent {
        fn id(&self) -> &'static str {
            "claude"
        }

        fn run_prompt(
            &self,
            _req: &AiAgentRunRequest,
            _cancel_flag: &AtomicBool,
            _on_progress: &(dyn Fn(AiAgentProgressEvent) + Send + Sync),
        ) -> Result<String, String> {
            self.response.clone()
        }
    }

    fn seed_project(conn: &Connection) -> Project {
        let base = crate::test_support::tempdir().unwrap();
        let dir = base.path().join("orch-unit-proj");
        fs::create_dir_all(&dir).unwrap();
        add_project(conn, dir.to_str().unwrap()).unwrap()
    }

    fn sample_step() -> WorkflowStepInput {
        WorkflowStepInput {
            step_type: "script".to_string(),
            label: Some("Build".to_string()),
            command: "echo build".to_string(),
            config: None,
            github_config: None,
            commit_push_config: None,
            create_pr_config: None,
            update_pr_description_config: None,
            js_script_config: None,
            js_install_config: None,
            makefile_config: None,
            slack_notification: None,
            issue_update: None,
            retry_limit: None,
            failure_sub_workflow: Vec::new(),
        }
    }

    fn sample_start_input(project_id: i64) -> StartOrchestratorInput {
        StartOrchestratorInput {
            project_id,
            issue_provider: Some("jira".to_string()),
            issue_repo: None,
            key: "SF-10".to_string(),
            summary: "Implement feature".to_string(),
            status: Some("In Progress".to_string()),
            priority: None,
            issue_type: Some("Story".to_string()),
            assignee: None,
            description: Some("Parent body".to_string()),
            url: None,
            subtasks: vec![
                StartOrchestratorSubtaskInput {
                    issue_provider: None,
                    issue_repo: None,
                    key: "SF-12".to_string(),
                    summary: "Build UI".to_string(),
                    status: Some("To Do".to_string()),
                    priority: None,
                    issue_type: Some("Sub-task".to_string()),
                    assignee: None,
                    description: Some("Frontend".to_string()),
                    url: None,
                },
                StartOrchestratorSubtaskInput {
                    issue_provider: None,
                    issue_repo: None,
                    key: "SF-11".to_string(),
                    summary: "Build API".to_string(),
                    status: Some("To Do".to_string()),
                    priority: None,
                    issue_type: Some("Sub-task".to_string()),
                    assignee: None,
                    description: Some("Backend".to_string()),
                    url: None,
                },
            ],
        }
    }

    #[test]
    fn validate_and_initialize_rejects_missing_workflow_or_model() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = seed_project(&conn);

        // No workflow configured yet -> error.
        let err_no_wf = initialize_orchestrator(&conn, &sample_start_input(proj.id)).unwrap_err();
        assert!(err_no_wf.contains("workflow type"));

        let wf = create_workflow(
            &conn,
            proj.id,
            "Feature",
            true,
            "{key}-{title}",
            None,
            &[sample_step()],
        )
        .unwrap();

        // Clearing AI model -> error.
        set_project_orchestrator_settings(&conn, proj.id, "claude", "", Some(wf.id)).unwrap();
        let err_no_model =
            initialize_orchestrator(&conn, &sample_start_input(proj.id)).unwrap_err();
        assert!(err_no_model.contains("AI model"));

        // Valid model + workflow -> initializes orchestrator.
        set_project_orchestrator_settings(&conn, proj.id, "claude", "sonnet", Some(wf.id)).unwrap();
        let (orch, cfg) = initialize_orchestrator(&conn, &sample_start_input(proj.id)).unwrap();
        assert_eq!(cfg.agent_id, "claude");
        assert_eq!(cfg.model, "sonnet");
        assert_eq!(cfg.workflow.id, wf.id);
        assert_eq!(orch.parent_issue_key, "SF-10");
        assert_eq!(orch.subtasks.len(), 2);

        // Codex orchestrator agent + model -> validated and accepted.
        let updated_proj = set_project_orchestrator_settings(
            &conn,
            proj.id,
            "  CODEX ",
            "gpt-5-codex",
            Some(wf.id),
        )
        .unwrap();
        let codex_cfg = validate_project_orchestrator_config(&conn, &updated_proj).unwrap();
        assert_eq!(codex_cfg.agent_id, "codex");
        assert_eq!(codex_cfg.model, "gpt-5-codex");
        assert_eq!(codex_cfg.workflow.id, wf.id);
    }

    #[test]
    fn parse_subtask_order_json_handles_raw_fenced_and_rejects_invalid() {
        let expected = vec!["SF-11".to_string(), "SF-12".to_string()];

        assert_eq!(
            parse_subtask_order_json(r#"{"ordered_keys":["SF-12","sf-11"]}"#, &expected).unwrap(),
            vec!["SF-12", "SF-11"]
        );

        let fenced = "Here is the plan:\n```json\n{\"ordered_keys\": [\"SF-11\", \"SF-12\"]}\n```";
        assert_eq!(
            parse_subtask_order_json(fenced, &expected).unwrap(),
            vec!["SF-11", "SF-12"]
        );

        assert!(
            parse_subtask_order_json(r#"{"ordered_keys":["SF-11"]}"#, &expected)
                .unwrap_err()
                .contains("1 of 2")
        );
        assert!(
            parse_subtask_order_json(r#"{"ordered_keys":["SF-11","SF-99"]}"#, &expected)
                .unwrap_err()
                .contains("unknown subtask key")
        );
        assert!(
            parse_subtask_order_json(r#"{"ordered_keys":["SF-11","SF-11"]}"#, &expected)
                .unwrap_err()
                .contains("duplicate subtask key")
        );
    }

    #[test]
    fn order_subtasks_with_agent_runs_prompt_and_returns_canonical_order() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = seed_project(&conn);
        create_workflow(
            &conn,
            proj.id,
            "Feature",
            true,
            "{key}-{title}",
            None,
            &[sample_step()],
        )
        .unwrap();
        let (orch, _) = initialize_orchestrator(&conn, &sample_start_input(proj.id)).unwrap();
        let agent = StubAgent {
            response: Ok(r#"{"ordered_keys":["sf-11","SF-12"]}"#.to_string()),
        };
        let cancel = AtomicBool::new(false);
        let ordered = order_subtasks_with_agent(&agent, &orch, &cancel).unwrap();
        assert_eq!(ordered, vec!["SF-11", "SF-12"]);
    }

    #[test]
    fn format_subtask_branch_name_handles_jira_and_github_keys() {
        let mut sub = OrchestratorSubtask {
            id: 1,
            orchestrator_id: 1,
            position: 0,
            issue_provider: "github".to_string(),
            issue_repo: Some("org/repo".to_string()),
            issue_key: "#42".to_string(),
            issue_summary: "Add SQLite migration & tests".to_string(),
            issue_status: None,
            issue_priority: None,
            issue_type: None,
            issue_assignee: None,
            issue_description: String::new(),
            issue_url: None,
            task_id: None,
            status: "pending".to_string(),
            error: None,
            depends_on: None,
            source_branch: None,
            branch_name: None,
            pr_url: None,
            updated_at: String::new(),
            created_at: String::new(),
        };
        assert_eq!(
            format_subtask_branch_name("{key}-{title}", &sub),
            "gh-42-add-sqlite-migration-tests"
        );
        assert_eq!(
            format_subtask_branch_name("feat/{task.key.lowercase}-{task.title}", &sub),
            "feat/gh-42-add-sqlite-migration-tests"
        );

        sub.issue_provider = "jira".to_string();
        sub.issue_key = "XYZ-245".to_string();
        sub.issue_summary = "My Feature".to_string();
        assert_eq!(
            format_subtask_branch_name("{task.key}-{task.title}", &sub),
            "XYZ-245-my-feature"
        );
        assert_eq!(
            format_subtask_branch_name("{task.key.lowercase}-{task.title}", &sub),
            "xyz-245-my-feature"
        );

        sub.issue_key = String::new();
        assert_eq!(format_subtask_branch_name("{task.key.lowercase}", &sub), "");
        assert_eq!(
            format_subtask_branch_name("{task.key.lowercase}-{task.title}", &sub),
            "my-feature"
        );
    }

    #[test]
    fn parse_subtask_dependency_graph_json_parses_dag_and_rejects_invalid_and_cycles() {
        let expected = vec!["SF-11".into(), "SF-12".into(), "SF-13".into()];

        let raw = r#"{"subtasks":[{"key":"sf-12","depends_on":["SF-11"]},{"key":"SF-11","depends_on":[]},{"key":"SF-13","depends_on":[]}]}"#;
        let parsed = parse_subtask_dependency_graph_json(raw, &expected).unwrap();
        assert_eq!(
            parsed,
            vec![
                OrderedSubtaskDependency {
                    issue_key: "SF-11".into(),
                    depends_on: vec![],
                },
                OrderedSubtaskDependency {
                    issue_key: "SF-12".into(),
                    depends_on: vec!["SF-11".into()],
                },
                OrderedSubtaskDependency {
                    issue_key: "SF-13".into(),
                    depends_on: vec![],
                },
            ]
        );

        let fenced = "Plan:\n```json\n{\"subtasks\":[{\"key\":\"SF-11\",\"depends_on\":[]},{\"key\":\"SF-12\",\"depends_on\":[\"SF-11\"]},{\"key\":\"SF-13\",\"depends_on\":[\"SF-12\"]}]}\n```";
        assert_eq!(
            parse_subtask_dependency_graph_json(fenced, &expected)
                .unwrap()
                .len(),
            3
        );

        // Missing key
        assert!(
            parse_subtask_dependency_graph_json(
                r#"{"subtasks":[{"key":"SF-11","depends_on":[]},{"key":"SF-12","depends_on":[]}]}"#,
                &expected
            )
            .unwrap_err()
            .contains("2 of 3")
        );

        // Unknown key
        assert!(
            parse_subtask_dependency_graph_json(
                r#"{"subtasks":[{"key":"SF-11","depends_on":[]},{"key":"SF-12","depends_on":[]},{"key":"SF-99","depends_on":[]}]}"#,
                &expected
            )
            .unwrap_err()
            .contains("unknown subtask key")
        );

        // Unknown dependency key
        assert!(
            parse_subtask_dependency_graph_json(
                r#"{"subtasks":[{"key":"SF-11","depends_on":["SF-99"]},{"key":"SF-12","depends_on":[]},{"key":"SF-13","depends_on":[]}]}"#,
                &expected
            )
            .unwrap_err()
            .contains("unknown dependency key")
        );

        // Duplicate key
        assert!(
            parse_subtask_dependency_graph_json(
                r#"{"subtasks":[{"key":"SF-11","depends_on":[]},{"key":"sf-11","depends_on":[]},{"key":"SF-13","depends_on":[]}]}"#,
                &expected
            )
            .unwrap_err()
            .contains("duplicate subtask key")
        );

        // Self-cycle
        assert!(
            parse_subtask_dependency_graph_json(
                r#"{"subtasks":[{"key":"SF-11","depends_on":["SF-11"]},{"key":"SF-12","depends_on":[]},{"key":"SF-13","depends_on":[]}]}"#,
                &expected
            )
            .unwrap_err()
            .contains("cycle")
        );

        // Multi-node cycle
        assert!(
            parse_subtask_dependency_graph_json(
                r#"{"subtasks":[{"key":"SF-11","depends_on":["SF-13"]},{"key":"SF-12","depends_on":["SF-11"]},{"key":"SF-13","depends_on":["SF-12"]}]}"#,
                &expected
            )
            .unwrap_err()
            .contains("cycle")
        );
    }

    #[test]
    fn parse_subtask_dependency_graph_json_serializes_multi_parent_dependencies() {
        // Simple multi-parent + independent sibling D:
        // C depends on [A, B], D is independent -> A -> B -> C, and D remains independent.
        let expected = vec!["A".into(), "B".into(), "C".into(), "D".into()];
        let raw = r#"{"subtasks":[
            {"key":"A","depends_on":[]},
            {"key":"B","depends_on":[]},
            {"key":"C","depends_on":["A","B"]},
            {"key":"D","depends_on":[]}
        ]}"#;
        let parsed = parse_subtask_dependency_graph_json(raw, &expected).unwrap();
        assert!(parsed.iter().all(|n| n.depends_on.len() <= 1));
        assert_eq!(
            parsed,
            vec![
                OrderedSubtaskDependency {
                    issue_key: "A".into(),
                    depends_on: vec![],
                },
                OrderedSubtaskDependency {
                    issue_key: "B".into(),
                    depends_on: vec!["A".into()],
                },
                OrderedSubtaskDependency {
                    issue_key: "C".into(),
                    depends_on: vec!["B".into()],
                },
                OrderedSubtaskDependency {
                    issue_key: "D".into(),
                    depends_on: vec![],
                },
            ]
        );

        // Diamond multi-parent: R -> A, R -> B, C -> [A, B] => R -> A -> B -> C
        let diamond_expected = vec!["R".into(), "A".into(), "B".into(), "C".into()];
        let diamond_raw = r#"{"subtasks":[
            {"key":"R","depends_on":[]},
            {"key":"A","depends_on":["R"]},
            {"key":"B","depends_on":["R"]},
            {"key":"C","depends_on":["A","B"]}
        ]}"#;
        let diamond = parse_subtask_dependency_graph_json(diamond_raw, &diamond_expected).unwrap();
        assert_eq!(
            diamond,
            vec![
                OrderedSubtaskDependency {
                    issue_key: "R".into(),
                    depends_on: vec![],
                },
                OrderedSubtaskDependency {
                    issue_key: "A".into(),
                    depends_on: vec!["R".into()],
                },
                OrderedSubtaskDependency {
                    issue_key: "B".into(),
                    depends_on: vec!["A".into()],
                },
                OrderedSubtaskDependency {
                    issue_key: "C".into(),
                    depends_on: vec!["B".into()],
                },
            ]
        );

        // Transitive parent pruning: A -> B, C depends on [A, B] => A -> B -> C
        let trans_expected = vec!["A".into(), "B".into(), "C".into()];
        let trans_raw = r#"{"subtasks":[
            {"key":"A","depends_on":[]},
            {"key":"B","depends_on":["A"]},
            {"key":"C","depends_on":["A","B"]}
        ]}"#;
        let trans = parse_subtask_dependency_graph_json(trans_raw, &trans_expected).unwrap();
        assert_eq!(
            trans,
            vec![
                OrderedSubtaskDependency {
                    issue_key: "A".into(),
                    depends_on: vec![],
                },
                OrderedSubtaskDependency {
                    issue_key: "B".into(),
                    depends_on: vec!["A".into()],
                },
                OrderedSubtaskDependency {
                    issue_key: "C".into(),
                    depends_on: vec!["B".into()],
                },
            ]
        );
    }

    #[test]
    fn plan_subtask_dependencies_with_agent_runs_prompt_and_returns_serialized_dag() {
        let conn = Connection::open_in_memory().unwrap();
        init_schema(&conn).unwrap();
        let proj = seed_project(&conn);
        create_workflow(
            &conn,
            proj.id,
            "Feature",
            true,
            "{key}-{title}",
            None,
            &[sample_step()],
        )
        .unwrap();
        let (orch, _) = initialize_orchestrator(&conn, &sample_start_input(proj.id)).unwrap();
        let prompt = build_subtask_order_prompt(&orch);
        assert!(prompt.contains("\"subtasks\""));
        assert!(prompt.contains("\"depends_on\""));

        let agent = StubAgent {
            response: Ok(
                r#"{"subtasks":[{"key":"sf-11","depends_on":[]},{"key":"SF-12","depends_on":["SF-11"]}]}"#
                    .to_string(),
            ),
        };
        let cancel = AtomicBool::new(false);
        let planned = plan_subtask_dependencies_with_agent(&agent, &orch, &cancel).unwrap();
        assert_eq!(
            planned,
            vec![
                OrderedSubtaskDependency {
                    issue_key: "SF-11".into(),
                    depends_on: vec![],
                },
                OrderedSubtaskDependency {
                    issue_key: "SF-12".into(),
                    depends_on: vec!["SF-11".into()],
                },
            ]
        );
    }
}
