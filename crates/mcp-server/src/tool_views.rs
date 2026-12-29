use klingkrunk_core::domains::issues::IssueHosting;
use klingkrunk_core::domains::projects::Project;
use klingkrunk_core::domains::workflows::Workflow;
use serde::Serialize;

/// Default maximum number of items returned by MCP list tools.
pub const DEFAULT_LIST_LIMIT: usize = 20;

/// Hard upper bound on items returned by a single MCP list tool call.
pub const MAX_LIST_LIMIT: usize = 100;

/// Validated list page limit bounded to `1..=MAX_LIST_LIMIT` (default `DEFAULT_LIST_LIMIT`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ListLimit(usize);

impl Default for ListLimit {
    fn default() -> Self {
        Self(DEFAULT_LIST_LIMIT)
    }
}

impl ListLimit {
    /// Parses an optional integer limit into a bounded [`ListLimit`].
    pub fn parse(raw: Option<i64>) -> Result<Self, String> {
        let Some(value) = raw else {
            return Ok(Self::default());
        };
        if value < 1 || value > MAX_LIST_LIMIT as i64 {
            return Err(format!(
                "`limit` must be an integer between 1 and {MAX_LIST_LIMIT} (got {value}); omit it for the default cap of {DEFAULT_LIST_LIMIT}"
            ));
        }
        Ok(Self(value as usize))
    }

    pub const fn get(self) -> usize {
        self.0
    }
}

/// Validated positive integer identifier (`>= 1`) for MCP project/workflow arguments.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PositiveId(i64);

impl PositiveId {
    /// Validates that `raw` is a positive (`>= 1`) identifier for `field`.
    pub fn parse(field: &str, raw: i64) -> Result<Self, String> {
        if raw < 1 {
            return Err(format!(
                "`{field}` must be a positive integer >= 1 (got {raw})"
            ));
        }
        Ok(Self(raw))
    }

    pub const fn get(self) -> i64 {
        self.0
    }
}

/// Trimmed, lowercase search query used for case-insensitive substring filtering.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchQuery(String);

impl SearchQuery {
    /// Trims `raw` and returns `None` when absent or whitespace-only.
    pub fn from_optional(raw: Option<String>) -> Option<Self> {
        raw.and_then(|value| {
            let trimmed = value.trim();
            if trimmed.is_empty() {
                None
            } else {
                Some(Self(trimmed.to_lowercase()))
            }
        })
    }

    /// Returns `true` when `haystack` contains the normalized search query.
    pub fn matches(&self, haystack: &str) -> bool {
        haystack.to_lowercase().contains(&self.0)
    }
}

/// Filter and cap configuration for `projects_list`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ProjectsFilter {
    pub limit: ListLimit,
    pub query: Option<SearchQuery>,
    pub issue_source: Option<IssueHosting>,
}

/// Filter and cap configuration for `workflows_list`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct WorkflowsFilter {
    pub limit: ListLimit,
    pub query: Option<SearchQuery>,
    pub is_default: Option<bool>,
}

/// Concise summary representation of a project returned by `projects_list`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ProjectSummary {
    pub id: i64,
    pub name: String,
    pub path: String,
    pub issue_source: String,
    pub orchestrator_model: String,
}

impl From<Project> for ProjectSummary {
    fn from(project: Project) -> Self {
        Self {
            id: project.id,
            name: project.name,
            path: project.path,
            issue_source: project.issue_source,
            orchestrator_model: project.orchestrator_model,
        }
    }
}

/// Capped and filtered response payload for `projects_list`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct ProjectsListResult {
    pub projects: Vec<ProjectSummary>,
    pub total_count: usize,
    pub returned_count: usize,
    pub truncated: bool,
}

/// Concise summary representation of a workflow returned by `workflows_list` without full graph arrays.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct WorkflowSummary {
    pub id: i64,
    pub project_id: i64,
    pub name: String,
    pub is_default: bool,
    pub branch_template: String,
    pub base_branch: Option<String>,
    pub node_count: usize,
    pub edge_count: usize,
    pub loop_group_count: usize,
    pub updated_at: String,
}

impl From<Workflow> for WorkflowSummary {
    fn from(workflow: Workflow) -> Self {
        Self {
            id: workflow.id,
            project_id: workflow.project_id,
            name: workflow.name,
            is_default: workflow.is_default,
            branch_template: workflow.branch_template,
            base_branch: workflow.base_branch,
            node_count: workflow.nodes.len(),
            edge_count: workflow.edges.len(),
            loop_group_count: workflow.loop_groups.len(),
            updated_at: workflow.updated_at,
        }
    }
}

/// Capped and filtered response payload for `workflows_list`.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct WorkflowsListResult {
    pub workflows: Vec<WorkflowSummary>,
    pub total_count: usize,
    pub returned_count: usize,
    pub truncated: bool,
}

/// Filters, summarizes, and caps `projects` according to `filter`.
pub fn build_projects_list_result(
    projects: Vec<Project>,
    filter: &ProjectsFilter,
) -> ProjectsListResult {
    let matched: Vec<ProjectSummary> = projects
        .into_iter()
        .filter(|project| {
            filter
                .issue_source
                .is_none_or(|source| project.issue_source == source.as_str())
        })
        .filter(|project| {
            filter
                .query
                .as_ref()
                .is_none_or(|q| q.matches(&project.name) || q.matches(&project.path))
        })
        .map(ProjectSummary::from)
        .collect();

    let total_count = matched.len();
    let limit = filter.limit.get();
    let projects: Vec<ProjectSummary> = matched.into_iter().take(limit).collect();
    let returned_count = projects.len();

    ProjectsListResult {
        projects,
        total_count,
        returned_count,
        truncated: total_count > returned_count,
    }
}

/// Filters, summarizes, and caps `workflows` according to `filter`.
pub fn build_workflows_list_result(
    workflows: Vec<Workflow>,
    filter: &WorkflowsFilter,
) -> WorkflowsListResult {
    let matched: Vec<WorkflowSummary> = workflows
        .into_iter()
        .filter(|workflow| {
            filter
                .is_default
                .is_none_or(|expected| workflow.is_default == expected)
        })
        .filter(|workflow| {
            filter
                .query
                .as_ref()
                .is_none_or(|q| q.matches(&workflow.name) || q.matches(&workflow.branch_template))
        })
        .map(WorkflowSummary::from)
        .collect();

    let total_count = matched.len();
    let limit = filter.limit.get();
    let workflows: Vec<WorkflowSummary> = matched.into_iter().take(limit).collect();
    let returned_count = workflows.len();

    WorkflowsListResult {
        workflows,
        total_count,
        returned_count,
        truncated: total_count > returned_count,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use klingkrunk_core::domains::workflows::{
        WorkflowEdge, WorkflowLoopGroup, WorkflowNode, WorkflowNodeEvent, WorkflowNodeType,
    };

    fn sample_project(id: i64, name: &str, issue_source: &str) -> Project {
        Project {
            id,
            name: name.to_string(),
            path: format!("/workspaces/{name}"),
            issue_source: issue_source.to_string(),
            jira_jql: Some("project = KK".to_string()),
            github_connector_id: Some("gh-1".to_string()),
            slack_connector_id: Some("sl-1".to_string()),
            orchestrator_agent_id: "claude".to_string(),
            orchestrator_model: "sonnet".to_string(),
            orchestrator_workflow_id: Some(10),
            updated_at: "2026-12-29T00:00:00Z".to_string(),
            created_at: "2026-12-28T00:00:00Z".to_string(),
        }
    }

    fn sample_workflow(id: i64, name: &str, is_default: bool) -> Workflow {
        Workflow {
            id,
            project_id: 1,
            name: name.to_string(),
            is_default,
            branch_template: "feat/{key}".to_string(),
            base_branch: Some("main".to_string()),
            nodes: vec![
                WorkflowNode {
                    id: 1,
                    workflow_id: id,
                    node_key: "start".to_string(),
                    node_type: WorkflowNodeType::Start,
                    label: None,
                    command: String::new(),
                    loop_group_key: None,
                    start_config: Some(Default::default()),
                    end_config: None,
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
                },
                WorkflowNode {
                    id: 2,
                    workflow_id: id,
                    node_key: "end".to_string(),
                    node_type: WorkflowNodeType::End,
                    label: None,
                    command: String::new(),
                    loop_group_key: None,
                    start_config: None,
                    end_config: Some(Default::default()),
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
                },
            ],
            edges: vec![WorkflowEdge {
                id: 1,
                workflow_id: id,
                source_node_key: "start".to_string(),
                event: WorkflowNodeEvent::Completed,
                target_node_key: "end".to_string(),
                edge_order: 1,
            }],
            loop_groups: vec![WorkflowLoopGroup {
                id: 1,
                workflow_id: id,
                group_key: "retry".to_string(),
                label: None,
                iteration_limit: 2,
                entry_node_key: "start".to_string(),
            }],
            updated_at: "2026-12-29T00:00:00Z".to_string(),
            created_at: "2026-12-28T00:00:00Z".to_string(),
        }
    }

    #[test]
    fn list_limit_and_positive_id_enforce_bounds() {
        assert_eq!(ListLimit::parse(None).unwrap().get(), DEFAULT_LIST_LIMIT);
        assert_eq!(ListLimit::parse(Some(1)).unwrap().get(), 1);
        assert_eq!(
            ListLimit::parse(Some(MAX_LIST_LIMIT as i64)).unwrap().get(),
            MAX_LIST_LIMIT
        );
        assert!(ListLimit::parse(Some(0)).is_err());
        assert!(ListLimit::parse(Some(-5)).is_err());
        assert!(ListLimit::parse(Some(MAX_LIST_LIMIT as i64 + 1)).is_err());

        assert_eq!(PositiveId::parse("project_id", 1).unwrap().get(), 1);
        assert!(PositiveId::parse("project_id", 0).is_err());
        assert!(PositiveId::parse("workflow_id", -3).is_err());
    }

    #[test]
    fn build_projects_list_result_filters_summarizes_and_caps() {
        let projects: Vec<Project> = (1..=25)
            .map(|i| {
                let source = if i % 2 == 0 { "jira" } else { "github" };
                sample_project(i, &format!("repo-{i:02}"), source)
            })
            .collect();

        let default_res = build_projects_list_result(projects.clone(), &ProjectsFilter::default());
        assert_eq!(default_res.total_count, 25);
        assert_eq!(default_res.returned_count, DEFAULT_LIST_LIMIT);
        assert!(default_res.truncated);

        let serialized = serde_json::to_value(&default_res.projects[0]).unwrap();
        let obj = serialized.as_object().unwrap();
        assert_eq!(obj.len(), 5);
        assert!(obj.contains_key("id"));
        assert!(obj.contains_key("name"));
        assert!(obj.contains_key("path"));
        assert!(obj.contains_key("issue_source"));
        assert!(obj.contains_key("orchestrator_model"));
        assert!(!obj.contains_key("jira_jql"));
        assert!(!obj.contains_key("github_connector_id"));

        let filtered = build_projects_list_result(
            projects,
            &ProjectsFilter {
                limit: ListLimit::parse(Some(5)).unwrap(),
                query: SearchQuery::from_optional(Some("REPO-1".to_string())),
                issue_source: Some(IssueHosting::Jira),
            },
        );
        // Matching jira projects with "repo-1" in name/path: 10, 12, 14, 16, 18 (total 5)
        assert_eq!(filtered.total_count, 5);
        assert_eq!(filtered.returned_count, 5);
        assert!(!filtered.truncated);
        assert!(
            filtered
                .projects
                .iter()
                .all(|p| p.issue_source == "jira" && p.name.contains("repo-1"))
        );
    }

    #[test]
    fn build_workflows_list_result_omits_graph_arrays_and_applies_filters_and_cap() {
        let workflows: Vec<Workflow> = (1..=25)
            .map(|i| sample_workflow(i, &format!("flow-{i:02}"), i == 2))
            .collect();

        let default_res =
            build_workflows_list_result(workflows.clone(), &WorkflowsFilter::default());
        assert_eq!(default_res.total_count, 25);
        assert_eq!(default_res.returned_count, DEFAULT_LIST_LIMIT);
        assert!(default_res.truncated);

        let first = serde_json::to_value(&default_res.workflows[0]).unwrap();
        let obj = first.as_object().unwrap();
        assert!(!obj.contains_key("nodes"));
        assert!(!obj.contains_key("edges"));
        assert!(!obj.contains_key("loop_groups"));
        assert_eq!(obj["node_count"], 2);
        assert_eq!(obj["edge_count"], 1);
        assert_eq!(obj["loop_group_count"], 1);

        let filtered = build_workflows_list_result(
            workflows,
            &WorkflowsFilter {
                limit: ListLimit::parse(Some(10)).unwrap(),
                query: SearchQuery::from_optional(Some("flow-02".to_string())),
                is_default: Some(true),
            },
        );
        assert_eq!(filtered.total_count, 1);
        assert_eq!(filtered.returned_count, 1);
        assert!(!filtered.truncated);
        assert_eq!(filtered.workflows[0].id, 2);
    }
}
