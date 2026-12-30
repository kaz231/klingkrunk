use crate::ipc_client::IpcClient;
use crate::protocol::{CallToolParams, CallToolResult, ToolDefinition};
use crate::tool_errors::{invalid_arguments_result, map_ipc_error, not_found_result};
use crate::tool_views::{
    DEFAULT_LIST_LIMIT, ListLimit, MAX_LIST_LIMIT, PositiveId, ProjectsFilter, SearchQuery,
    WorkflowsFilter, build_projects_list_result, build_workflows_list_result,
};
use klingkrunk_core::domains::agents::{
    AGENT_ID_LOCAL, CodingAgentId, PERMISSION_MODE_ACCEPT_EDITS, PERMISSION_MODE_ACCEPT_EDITS_CLI,
    PERMISSION_MODE_BYPASS, PERMISSION_MODE_DEFAULT, PERMISSION_MODE_PLAN,
    PERMISSION_MODE_SKIP_PERMISSIONS_CLI,
};
use klingkrunk_core::domains::connectors::github::ALLOWED_TOOLS as ALLOWED_GITHUB_MCP_TOOLS;
use klingkrunk_core::domains::issues::{ISSUE_HOSTING_GITHUB, ISSUE_HOSTING_JIRA, IssueHosting};
use klingkrunk_core::domains::projects::PackageManager;
use klingkrunk_core::domains::workflows::{
    STEP_TYPE_SCRIPT, VALID_ISSUE_UPDATE_CONDITIONS, WorkflowNodeEvent, WorkflowNodeType,
};
use klingkrunk_core::local_ipc::{
    CreateWorkflowRequest, GetProjectRequest, GetWorkflowRequest, IpcRequestPayload,
    IpcResponseData, ListProjectsRequest, ListWorkflowsRequest, UpdateWorkflowRequest,
};
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

pub const TOOL_PROJECTS_LIST: &str = "projects_list";
pub const TOOL_PROJECTS_GET: &str = "projects_get";
pub const TOOL_WORKFLOWS_LIST: &str = "workflows_list";
pub const TOOL_WORKFLOWS_GET: &str = "workflows_get";
pub const TOOL_WORKFLOWS_CREATE: &str = "workflows_create";
pub const TOOL_WORKFLOWS_UPDATE: &str = "workflows_update";

pub const ALL_TOOL_NAMES: &[&str] = &[
    TOOL_PROJECTS_LIST,
    TOOL_PROJECTS_GET,
    TOOL_WORKFLOWS_LIST,
    TOOL_WORKFLOWS_GET,
    TOOL_WORKFLOWS_CREATE,
    TOOL_WORKFLOWS_UPDATE,
];

/// Errors raised before executing a tool against the local IPC host.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ToolDispatchError {
    UnknownTool(String),
}

fn coding_agent_ids() -> Vec<&'static str> {
    CodingAgentId::ALL.iter().map(|id| id.as_str()).collect()
}

fn step_agent_ids() -> Vec<&'static str> {
    let mut ids = coding_agent_ids();
    ids.push(AGENT_ID_LOCAL);
    ids
}

fn permission_mode_values() -> [&'static str; 6] {
    [
        PERMISSION_MODE_DEFAULT,
        PERMISSION_MODE_ACCEPT_EDITS,
        PERMISSION_MODE_ACCEPT_EDITS_CLI,
        PERMISSION_MODE_PLAN,
        PERMISSION_MODE_BYPASS,
        PERMISSION_MODE_SKIP_PERMISSIONS_CLI,
    ]
}

fn package_manager_values() -> [&'static str; 2] {
    [PackageManager::Npm.as_str(), PackageManager::Pnpm.as_str()]
}

fn empty_nullable_config_schema(description: &str) -> Value {
    json!({
        "type": ["object", "null"],
        "description": description,
        "properties": {},
        "required": [],
        "additionalProperties": false
    })
}

fn ai_agent_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "AI agent configuration; required when node_type is 'ai_agent' (for example: {\"agent\": \"claude\", \"model\": \"sonnet\", \"effort\": \"medium\", \"permission_mode\": \"acceptEdits\", \"sandbox\": false, \"interactive\": false, \"prompt\": \"Fix failing tests.\"}).",
        "properties": {
            "agent": {
                "type": "string",
                "enum": coding_agent_ids(),
                "description": "Coding agent CLI identifier (for example: \"claude\")."
            },
            "model": {
                "type": ["string", "null"],
                "description": "Optional model identifier for the selected agent, or null for the agent default (for example: \"sonnet\" or null)."
            },
            "effort": {
                "type": ["string", "null"],
                "description": "Optional reasoning effort level ('low', 'medium', 'high', 'xhigh', 'max', 'ultra'), or null for default (for example: \"medium\" or null)."
            },
            "permission_mode": {
                "type": "string",
                "enum": permission_mode_values(),
                "description": "Permission mode controlling file edits and tool approvals (for example: \"acceptEdits\")."
            },
            "sandbox": {
                "type": "boolean",
                "default": false,
                "description": "Whether to run the agent inside a sandbox when supported (for example: false)."
            },
            "interactive": {
                "type": "boolean",
                "description": "Whether the agent runs interactively in a PTY rather than headless (for example: false)."
            },
            "prompt": {
                "type": "string",
                "description": "Prompt template sent to the AI agent; supports workflow placeholders (for example: \"Implement {task.title} and add unit tests.\")."
            }
        },
        "required": ["agent", "model", "effort", "permission_mode", "interactive", "prompt"],
        "additionalProperties": false
    })
}

fn github_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "GitHub MCP tool configuration; required when node_type is 'github_mcp' (for example: {\"tool\": \"add_issue_comment\", \"issue_number\": 42, \"body\": \"CI passed.\"}).",
        "properties": {
            "tool": {
                "type": "string",
                "enum": ALLOWED_GITHUB_MCP_TOOLS,
                "description": "Allowed GitHub MCP tool name to invoke (for example: \"create_pull_request\")."
            },
            "owner": {
                "type": ["string", "null"],
                "description": "Optional repository owner override; defaults to the project's GitHub owner when null (for example: \"octocat\" or null)."
            },
            "repo": {
                "type": ["string", "null"],
                "description": "Optional repository name override; defaults to the project's GitHub repo when null (for example: \"hello-world\" or null)."
            },
            "title": {
                "type": ["string", "null"],
                "description": "Pull request title template for 'create_pull_request' (for example: \"{task.key}: {task.title}\" or null)."
            },
            "body": {
                "type": ["string", "null"],
                "description": "Markdown body template for PR creation, issue comments, or PR reviews (for example: \"Automated checks passed.\" or null)."
            },
            "head": {
                "type": ["string", "null"],
                "description": "Head branch name for 'create_pull_request'; defaults to current branch when null (for example: \"feat/GH-42\" or null)."
            },
            "base": {
                "type": ["string", "null"],
                "description": "Target base branch name for 'create_pull_request'; defaults to 'main' when null (for example: \"main\" or null)."
            },
            "draft": {
                "type": ["boolean", "null"],
                "description": "Whether to open the pull request as a draft (for example: false or null)."
            },
            "pull_number": {
                "type": ["integer", "null"],
                "description": "Pull request number for PR read/review tools (for example: 42 or null)."
            },
            "issue_number": {
                "type": ["integer", "null"],
                "description": "Issue number for 'add_issue_comment' (for example: 101 or null)."
            },
            "event": {
                "type": ["string", "null"],
                "description": "Review action for 'pull_request_review_write', such as 'COMMENT', 'APPROVE', 'REQUEST_CHANGES', or 'PENDING' (for example: \"COMMENT\" or null)."
            },
            "workflow_id": {
                "type": ["string", "null"],
                "description": "GitHub Actions workflow filename or ID for 'actions_list' or 'actions_run_trigger' (for example: \"ci.yml\" or null)."
            },
            "ref_name": {
                "type": ["string", "null"],
                "description": "Git ref (branch or tag) for 'actions_run_trigger' (for example: \"main\" or null)."
            },
            "run_id": {
                "type": ["integer", "null"],
                "description": "GitHub Actions workflow run ID for 'actions_get' or 'get_job_logs' (for example: 987654321 or null)."
            },
            "job_id": {
                "type": ["integer", "null"],
                "description": "GitHub Actions job ID for 'get_job_logs' (for example: 123456789 or null)."
            },
            "extra_args_json": {
                "type": ["string", "null"],
                "description": "Optional JSON-encoded object string of extra arguments merged into the GitHub MCP call (for example: \"{\\\"state\\\":\\\"open\\\"}\" or null)."
            }
        },
        "required": ["tool"],
        "additionalProperties": false
    })
}

fn commit_push_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "Git commit and push step configuration; required when node_type is 'commit_push' (for example: {\"message_template\": \"{task.key}: {ai_summary}\", \"agent\": \"local\"}).",
        "properties": {
            "message_template": {
                "type": "string",
                "description": "Commit message template; supports '{task.key}' and '{ai_summary}' placeholders (for example: \"{task.key}: {ai_summary}\")."
            },
            "summary_prompt": {
                "type": ["string", "null"],
                "description": "Optional prompt used when generating '{ai_summary}' from git diff (for example: \"Write a single-line conventional commit summary.\" or null)."
            },
            "agent": {
                "type": "string",
                "enum": step_agent_ids(),
                "description": "Agent or 'local' LLM used to generate '{ai_summary}'; use 'local' for static or local-LLM summaries (for example: \"local\")."
            },
            "model": {
                "type": ["string", "null"],
                "description": "Optional model override for the selected agent, or null for default (for example: \"sonnet\" or null)."
            },
            "effort": {
                "type": ["string", "null"],
                "description": "Optional reasoning effort level for supported agents, or null for default (for example: \"low\" or null)."
            }
        },
        "required": ["message_template", "agent"],
        "additionalProperties": false
    })
}

fn create_pr_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "Create pull request step configuration; required when node_type is 'create_pull_request' (for example: {\"custom_template\": \"## Summary\\n{summary}\", \"agent\": \"local\", \"draft\": false}).",
        "properties": {
            "template_path": {
                "type": ["string", "null"],
                "description": "Optional repo-relative PR template file path; required if custom_template is empty (for example: \".github/pull_request_template.md\" or null)."
            },
            "custom_template": {
                "type": "string",
                "default": "",
                "description": "Inline PR body template used when template_path is null (for example: \"## Summary\\n{summary}\\n\\n[{task.key}]({task.url})\")."
            },
            "prompt": {
                "type": "string",
                "default": "",
                "description": "Instructions guiding how the PR title and summary are generated (for example: \"Summarize the commits and test results concisely.\")."
            },
            "agent": {
                "type": "string",
                "enum": step_agent_ids(),
                "description": "Agent or 'local' LLM used to generate the PR title and body (for example: \"local\")."
            },
            "model": {
                "type": ["string", "null"],
                "description": "Optional model override for the selected agent, or null for default (for example: \"sonnet\" or null)."
            },
            "effort": {
                "type": ["string", "null"],
                "description": "Optional reasoning effort level for supported agents, or null for default (for example: \"medium\" or null)."
            },
            "base_branch": {
                "type": ["string", "null"],
                "description": "Optional target base branch override; defaults to the workflow base branch when null (for example: \"main\" or null)."
            },
            "draft": {
                "type": "boolean",
                "default": false,
                "description": "Whether to open the pull request as a draft (for example: false)."
            }
        },
        "required": ["agent"],
        "additionalProperties": false
    })
}

fn update_pr_description_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "Update PR description step configuration; required when node_type is 'update_pr_description' (for example: {\"agent\": \"local\", \"prompt\": \"Update the PR description to reflect recent commits.\"}).",
        "properties": {
            "prompt": {
                "type": "string",
                "default": "",
                "description": "Instructions guiding how the existing PR description should be updated (for example: \"Reflect all recent commits while keeping issue links intact.\")."
            },
            "agent": {
                "type": "string",
                "enum": step_agent_ids(),
                "description": "Agent or 'local' LLM used to rewrite the PR description (for example: \"local\")."
            },
            "model": {
                "type": ["string", "null"],
                "description": "Optional model override for the selected agent, or null for default (for example: \"sonnet\" or null)."
            },
            "effort": {
                "type": ["string", "null"],
                "description": "Optional reasoning effort level for supported agents, or null for default (for example: \"low\" or null)."
            },
            "base_branch": {
                "type": ["string", "null"],
                "description": "Optional base branch used when computing the diff against HEAD (for example: \"main\" or null)."
            }
        },
        "required": ["agent"],
        "additionalProperties": false
    })
}

fn js_script_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "JavaScript package script step configuration; required when node_type is 'js_script' (for example: {\"package_manager\": \"pnpm\", \"script\": \"test\", \"cwd\": \".\", \"args\": \"\"}).",
        "properties": {
            "package_manager": {
                "type": "string",
                "enum": package_manager_values(),
                "description": "JavaScript package manager used to invoke the script (for example: \"pnpm\")."
            },
            "script": {
                "type": "string",
                "description": "Script name defined in package.json (for example: \"test\")."
            },
            "cwd": {
                "type": "string",
                "default": ".",
                "description": "Repo-relative working directory containing package.json (for example: \".\" or \"apps/web\")."
            },
            "args": {
                "type": "string",
                "default": "",
                "description": "Extra CLI arguments appended after the script name (for example: \"--run\")."
            }
        },
        "required": ["package_manager", "script"],
        "additionalProperties": false
    })
}

fn js_install_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "JavaScript dependency install step configuration; required when node_type is 'js_install' (for example: {\"package_manager\": \"pnpm\", \"cwd\": \".\", \"args\": \"--frozen-lockfile\"}).",
        "properties": {
            "package_manager": {
                "type": "string",
                "enum": package_manager_values(),
                "description": "JavaScript package manager used to install dependencies (for example: \"pnpm\")."
            },
            "cwd": {
                "type": "string",
                "default": ".",
                "description": "Repo-relative working directory containing package.json (for example: \".\" or \"apps/web\")."
            },
            "args": {
                "type": "string",
                "default": "",
                "description": "Extra CLI flags passed to the install command (for example: \"--frozen-lockfile\")."
            }
        },
        "required": ["package_manager"],
        "additionalProperties": false
    })
}

fn makefile_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "Makefile target step configuration; required when node_type is 'makefile' (for example: {\"makefile_path\": \"Makefile\", \"target\": \"test\", \"args\": \"\"}).",
        "properties": {
            "makefile_path": {
                "type": "string",
                "default": "Makefile",
                "description": "Repo-relative path to the Makefile (for example: \"Makefile\" or \"infra/Makefile\")."
            },
            "target": {
                "type": "string",
                "description": "Makefile target name to run (for example: \"test\")."
            },
            "args": {
                "type": "string",
                "default": "",
                "description": "Extra arguments or variable assignments passed to make (for example: \"JOBS=4\")."
            }
        },
        "required": ["target"],
        "additionalProperties": false
    })
}

fn slack_notification_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "Slack notification configuration; required for 'slack_notification' nodes and optional as a sidekick notification on step nodes (for example: {\"channel_id\": \"C0123456789\", \"message_template\": \"Step finished for {task.key}\"}).",
        "properties": {
            "channel_id": {
                "type": "string",
                "description": "Slack channel ID to send the notification to (for example: \"C0123456789\")."
            },
            "message_template": {
                "type": "string",
                "description": "Slack message template supporting workflow placeholders (for example: \"✅ Step completed for {task.key} on {workflow.branch}\")."
            }
        },
        "required": ["channel_id", "message_template"],
        "additionalProperties": false
    })
}

fn issue_update_config_schema() -> Value {
    json!({
        "type": ["object", "null"],
        "description": "Issue tracker update configuration; required for 'issue_update' nodes and optional as a sidekick update on step nodes (for example: {\"status\": \"In review\", \"assign_to_me\": true, \"skip_if_failed\": false, \"status_condition\": \"completed\"}).",
        "properties": {
            "status": {
                "type": "string",
                "description": "Target issue status name in Jira or GitHub (for example: \"In review\")."
            },
            "assign_to_me": {
                "type": "boolean",
                "default": false,
                "description": "Whether to assign the issue to the configured connector user (for example: true)."
            },
            "skip_if_failed": {
                "type": "boolean",
                "default": false,
                "description": "Whether to skip this issue update when the workflow or parent step failed (for example: false)."
            },
            "status_condition": {
                "type": "string",
                "enum": VALID_ISSUE_UPDATE_CONDITIONS,
                "default": "",
                "description": "Condition controlling when status updates apply: '' (always), 'completed', or 'failed' (for example: \"completed\")."
            }
        },
        "required": ["status"],
        "additionalProperties": false
    })
}

fn workflow_node_input_schema() -> Value {
    let node_types: Vec<&'static str> = WorkflowNodeType::ALL.iter().map(|t| t.as_str()).collect();
    json!({
        "type": "object",
        "properties": {
            "node_key": {
                "type": "string",
                "description": "Unique identifier for this node within the workflow graph (for example: \"run_tests\")."
            },
            "node_type": {
                "type": "string",
                "enum": node_types,
                "default": STEP_TYPE_SCRIPT,
                "description": "Workflow node type (for example: \"script\")."
            },
            "label": {
                "type": ["string", "null"],
                "description": "Optional display label for the workflow node (for example: \"Run Unit Tests\" or null)."
            },
            "command": {
                "type": "string",
                "default": "",
                "description": "Shell command executed when node_type is 'script' (for example: \"cargo test\")."
            },
            "loop_group_key": {
                "type": ["string", "null"],
                "description": "Optional loop group key when this node belongs to a loop group (for example: \"fix_loop\" or null)."
            },
            "start_config": empty_nullable_config_schema("Optional configuration object for 'start' nodes; empty object or null (for example: {} or null)."),
            "end_config": empty_nullable_config_schema("Optional configuration object for 'end' nodes; empty object or null (for example: {} or null)."),
            "config": ai_agent_config_schema(),
            "github_config": github_config_schema(),
            "commit_push_config": commit_push_config_schema(),
            "create_pr_config": create_pr_config_schema(),
            "update_pr_description_config": update_pr_description_config_schema(),
            "js_script_config": js_script_config_schema(),
            "js_install_config": js_install_config_schema(),
            "makefile_config": makefile_config_schema(),
            "slack_notification": slack_notification_config_schema(),
            "issue_update": issue_update_config_schema(),
            "retry_limit": {
                "type": ["integer", "null"],
                "minimum": 0,
                "description": "Optional retry limit for script-based nodes ('script', 'js_script', 'makefile'); defaults to 3 when null or omitted (for example: 3)."
            }
        },
        "required": ["node_key"],
        "additionalProperties": false
    })
}

fn workflow_edge_input_schema() -> Value {
    let events: Vec<&'static str> = WorkflowNodeEvent::ALL.iter().map(|e| e.as_str()).collect();
    json!({
        "type": "object",
        "properties": {
            "source_node_key": {
                "type": "string",
                "description": "Key of the source node emitting the transition event (for example: \"test\")."
            },
            "event": {
                "type": "string",
                "enum": events,
                "description": "Transition event emitted by the source node (for example: \"completed\")."
            },
            "target_node_key": {
                "type": "string",
                "description": "Key of the destination node to transition to (for example: \"end\")."
            }
        },
        "required": ["source_node_key", "event", "target_node_key"],
        "additionalProperties": false
    })
}

fn workflow_loop_group_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "group_key": {
                "type": "string",
                "description": "Unique identifier for the loop group (for example: \"fix_loop\")."
            },
            "label": {
                "type": ["string", "null"],
                "description": "Optional display label for the loop group (for example: \"Test & Fix Loop\" or null)."
            },
            "iteration_limit": {
                "type": "integer",
                "minimum": 0,
                "description": "Maximum number of loop iterations allowed (for example: 3)."
            },
            "entry_node_key": {
                "type": "string",
                "description": "Key of the entry node inside this loop group (for example: \"run_tests\")."
            }
        },
        "required": ["group_key", "iteration_limit", "entry_node_key"],
        "additionalProperties": false
    })
}

fn project_id_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "project_id": {
                "type": "integer",
                "minimum": 1,
                "description": "Numeric project identifier (for example: 1)."
            }
        },
        "required": ["project_id"],
        "additionalProperties": false
    })
}

fn projects_list_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "limit": {
                "type": "integer",
                "minimum": 1,
                "maximum": MAX_LIST_LIMIT,
                "default": DEFAULT_LIST_LIMIT,
                "description": "Maximum number of project summaries to return, between 1 and 100; defaults to 20 (for example: 20)."
            },
            "query": {
                "type": "string",
                "description": "Optional case-insensitive substring filter matched against project name or path (for example: \"klingkrunk\")."
            },
            "issue_source": {
                "type": "string",
                "enum": [ISSUE_HOSTING_GITHUB, ISSUE_HOSTING_JIRA],
                "description": "Optional issue tracker provider filter restricting results to one source (for example: \"github\")."
            }
        },
        "required": [],
        "additionalProperties": false
    })
}

fn workflows_list_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "project_id": {
                "type": "integer",
                "minimum": 1,
                "description": "Numeric project identifier owning the workflows (for example: 1)."
            },
            "limit": {
                "type": "integer",
                "minimum": 1,
                "maximum": MAX_LIST_LIMIT,
                "default": DEFAULT_LIST_LIMIT,
                "description": "Maximum number of workflow summaries to return, between 1 and 100; defaults to 20 (for example: 20)."
            },
            "query": {
                "type": "string",
                "description": "Optional case-insensitive substring filter matched against workflow name or branch_template (for example: \"ci\")."
            },
            "is_default": {
                "type": "boolean",
                "description": "Optional filter matching only default or non-default pipelines (for example: true)."
            }
        },
        "required": ["project_id"],
        "additionalProperties": false
    })
}

fn workflow_id_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "workflow_id": {
                "type": "integer",
                "minimum": 1,
                "description": "Numeric workflow identifier (for example: 42)."
            }
        },
        "required": ["workflow_id"],
        "additionalProperties": false
    })
}

fn workflow_mutation_input_schema(
    id_field: &str,
    id_description: &str,
    node_schema: &Value,
    edge_schema: &Value,
    loop_group_schema: &Value,
) -> Value {
    let mut properties = serde_json::Map::new();
    properties.insert(
        id_field.to_string(),
        json!({
            "type": "integer",
            "minimum": 1,
            "description": id_description
        }),
    );
    properties.insert(
        "name".to_string(),
        json!({
            "type": "string",
            "description": "Workflow name (for example: \"CI & Review\")."
        }),
    );
    properties.insert(
        "is_default".to_string(),
        json!({
            "type": "boolean",
            "default": false,
            "description": "Whether this workflow becomes the project's default (for example: false)."
        }),
    );
    properties.insert(
        "branch_template".to_string(),
        json!({
            "type": "string",
            "description": "Git branch template with placeholders (for example: \"feat/{key}\")."
        }),
    );
    properties.insert(
        "base_branch".to_string(),
        json!({
            "type": ["string", "null"],
            "description": "Optional base branch override, or null for the project default (for example: \"main\" or null)."
        }),
    );
    properties.insert(
        "nodes".to_string(),
        json!({
            "type": "array",
            "items": node_schema,
            "default": [],
            "description": "Workflow graph nodes; must include one start node and at least one end node (for example: [{\"node_key\": \"start\", \"node_type\": \"start\"}, {\"node_key\": \"end\", \"node_type\": \"end\"}])."
        }),
    );
    properties.insert(
        "edges".to_string(),
        json!({
            "type": "array",
            "items": edge_schema,
            "default": [],
            "description": "Directed event-labeled graph edges (for example: [{\"source_node_key\": \"start\", \"event\": \"completed\", \"target_node_key\": \"end\"}])."
        }),
    );
    properties.insert(
        "loop_groups".to_string(),
        json!({
            "type": "array",
            "items": loop_group_schema,
            "default": [],
            "description": "Bounded loop groups in the workflow graph (for example: [{\"group_key\": \"fix_loop\", \"iteration_limit\": 3, \"entry_node_key\": \"test\"}])."
        }),
    );

    json!({
        "type": "object",
        "properties": Value::Object(properties),
        "required": [id_field, "name", "branch_template"],
        "additionalProperties": false
    })
}

/// Returns the static catalog of MCP tools exposed by the KlingKrunk server.
pub fn list_tool_definitions() -> Vec<ToolDefinition> {
    let node_schema = workflow_node_input_schema();
    let edge_schema = workflow_edge_input_schema();
    let loop_group_schema = workflow_loop_group_input_schema();
    vec![
        ToolDefinition {
            name: TOOL_PROJECTS_LIST.to_string(),
            description: "Lists registered repositories with optional query or issue_source filters, returning concise summary fields (id, name, path, issue_source, orchestrator_model) capped at 20 results by default (max 100) alongside total_count and truncated flags. Call projects_get for full repository configuration."
                .to_string(),
            input_schema: projects_list_input_schema(),
        },
        ToolDefinition {
            name: TOOL_PROJECTS_GET.to_string(),
            description: "Fetches full configuration metadata for one repository looked up by project_id, including jira_jql, github_connector_id, slack_connector_id, orchestrator_agent_id, and orchestrator_workflow_id. Returns an actionable error when absent; call projects_list first to discover valid repository IDs."
                .to_string(),
            input_schema: project_id_input_schema(),
        },
        ToolDefinition {
            name: TOOL_WORKFLOWS_LIST.to_string(),
            description: "Enumerates automation pipelines under one project_id with optional query and is_default filters, returning concise summaries (node_count, edge_count, loop_group_count without graph arrays) capped at 20 entries by default (max 100). Call workflows_get with a workflow_id to inspect full graph details."
                .to_string(),
            input_schema: workflows_list_input_schema(),
        },
        ToolDefinition {
            name: TOOL_WORKFLOWS_GET.to_string(),
            description: "Loads the complete graph definition for one workflow_id including all nodes, edges, loop_groups, and step configs. Prefer workflows_list for browsing summaries first, or workflows_update after reading to submit graph revisions."
                .to_string(),
            input_schema: workflow_id_input_schema(),
        },
        ToolDefinition {
            name: TOOL_WORKFLOWS_CREATE.to_string(),
            description: "Adds a brand-new CI/task flow onto a target project_id (governed by host scope and secondary approval policy). Returns the newly persisted workflow with assigned id, branch settings, and graph components. Switch to workflows_update when editing an existing workflow_id."
                .to_string(),
            input_schema: workflow_mutation_input_schema(
                "project_id",
                "Target project ID (for example: 1).",
                &node_schema,
                &edge_schema,
                &loop_group_schema,
            ),
        },
        ToolDefinition {
            name: TOOL_WORKFLOWS_UPDATE.to_string(),
            description: "Replaces the name, branch_template, base_branch, nodes, edges, or loop_groups of an existing pipeline by workflow_id (requires host confirmation). Yields the saved record including updated_at. Choose workflows_create to insert a fresh automation, or workflows_get to inspect current definitions first."
                .to_string(),
            input_schema: workflow_mutation_input_schema(
                "workflow_id",
                "Existing workflow ID to update (for example: 42).",
                &node_schema,
                &edge_schema,
                &loop_group_schema,
            ),
        },
    ]
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectsListArgs {
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    issue_source: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct ProjectsGetArgs {
    project_id: i64,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowsListArgs {
    project_id: i64,
    #[serde(default)]
    limit: Option<i64>,
    #[serde(default)]
    query: Option<String>,
    #[serde(default)]
    is_default: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct WorkflowsGetArgs {
    workflow_id: i64,
}

enum ToolView {
    ProjectsList(ProjectsFilter),
    ProjectsGet { project_id: i64 },
    WorkflowsList(WorkflowsFilter),
    WorkflowsGet { workflow_id: i64 },
    Passthrough,
}

struct PreparedToolCall {
    payload: IpcRequestPayload,
    view: ToolView,
}

/// Validates tool arguments and executes the corresponding local IPC call.
pub async fn dispatch_tool_call(
    ipc_client: &dyn IpcClient,
    params: CallToolParams,
) -> Result<CallToolResult, ToolDispatchError> {
    if !is_known_tool(&params.name) {
        return Err(ToolDispatchError::UnknownTool(params.name));
    }

    let prepared = match prepare_tool_call(&params.name, params.arguments) {
        Ok(prepared) => prepared,
        Err(detail) => return Ok(invalid_arguments_result(&params.name, &detail)),
    };

    match ipc_client.call(prepared.payload).await {
        Ok(data) => Ok(map_ipc_success(data, prepared.view)),
        Err(err) => Ok(map_ipc_error(&params.name, err)),
    }
}

fn is_known_tool(name: &str) -> bool {
    ALL_TOOL_NAMES.contains(&name)
}

#[cfg(test)]
fn build_ipc_payload(name: &str, arguments: Option<Value>) -> Result<IpcRequestPayload, String> {
    if !is_known_tool(name) {
        return Err(format!("Unknown tool: {name}"));
    }
    prepare_tool_call(name, arguments).map(|prepared| prepared.payload)
}

fn prepare_tool_call(name: &str, arguments: Option<Value>) -> Result<PreparedToolCall, String> {
    let args_value = normalize_tool_arguments(arguments)?;

    match name {
        TOOL_PROJECTS_LIST => {
            let args: ProjectsListArgs = parse_args(args_value)?;
            let filter = ProjectsFilter {
                limit: ListLimit::parse(args.limit)?,
                query: SearchQuery::from_optional(args.query),
                issue_source: args
                    .issue_source
                    .as_deref()
                    .map(IssueHosting::parse)
                    .transpose()?,
            };
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::ListProjects(ListProjectsRequest {}),
                view: ToolView::ProjectsList(filter),
            })
        }
        TOOL_PROJECTS_GET => {
            let args: ProjectsGetArgs = parse_args(args_value)?;
            let project_id = PositiveId::parse("project_id", args.project_id)?.get();
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::GetProject(GetProjectRequest { project_id }),
                view: ToolView::ProjectsGet { project_id },
            })
        }
        TOOL_WORKFLOWS_LIST => {
            let args: WorkflowsListArgs = parse_args(args_value)?;
            let project_id = PositiveId::parse("project_id", args.project_id)?.get();
            let filter = WorkflowsFilter {
                limit: ListLimit::parse(args.limit)?,
                query: SearchQuery::from_optional(args.query),
                is_default: args.is_default,
            };
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::ListWorkflows(ListWorkflowsRequest { project_id }),
                view: ToolView::WorkflowsList(filter),
            })
        }
        TOOL_WORKFLOWS_GET => {
            let args: WorkflowsGetArgs = parse_args(args_value)?;
            let workflow_id = PositiveId::parse("workflow_id", args.workflow_id)?.get();
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::GetWorkflow(GetWorkflowRequest { workflow_id }),
                view: ToolView::WorkflowsGet { workflow_id },
            })
        }
        TOOL_WORKFLOWS_CREATE => {
            let mut normalized = args_value;
            normalize_workflow_graph_fields(&mut normalized);
            let req: CreateWorkflowRequest = parse_args(normalized)?;
            PositiveId::parse("project_id", req.project_id)?;
            validate_non_empty_field("name", &req.name)?;
            validate_non_empty_field("branch_template", &req.branch_template)?;
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::CreateWorkflow(req),
                view: ToolView::Passthrough,
            })
        }
        TOOL_WORKFLOWS_UPDATE => {
            let mut normalized = args_value;
            normalize_workflow_graph_fields(&mut normalized);
            let req: UpdateWorkflowRequest = parse_args(normalized)?;
            PositiveId::parse("workflow_id", req.workflow_id)?;
            validate_non_empty_field("name", &req.name)?;
            validate_non_empty_field("branch_template", &req.branch_template)?;
            Ok(PreparedToolCall {
                payload: IpcRequestPayload::UpdateWorkflow(req),
                view: ToolView::Passthrough,
            })
        }
        other => Err(format!("Unknown tool: {other}")),
    }
}

fn normalize_tool_arguments(arguments: Option<Value>) -> Result<Value, String> {
    match arguments {
        None | Some(Value::Null) => Ok(Value::Object(Default::default())),
        Some(val @ Value::Object(_)) => Ok(val),
        Some(_) => Err("Tool `arguments` must be a JSON object".to_string()),
    }
}

fn validate_non_empty_field(field: &str, value: &str) -> Result<(), String> {
    if value.trim().is_empty() {
        return Err(format!("`{field}` must be a non-empty string"));
    }
    Ok(())
}

fn parse_args<T: DeserializeOwned>(value: Value) -> Result<T, String> {
    serde_json::from_value(value).map_err(|err| err.to_string())
}

/// Ensures optional `label` fields on `WorkflowNodeInput` and `WorkflowLoopGroupInput`
/// default to `null` when omitted by an MCP caller.
fn normalize_workflow_graph_fields(args: &mut Value) {
    let Some(obj) = args.as_object_mut() else {
        return;
    };
    if let Some(items) = obj.get_mut("nodes").and_then(Value::as_array_mut) {
        for item in items {
            if let Some(node) = item.as_object_mut() {
                node.entry("label").or_insert(Value::Null);
            }
        }
    }
    if let Some(items) = obj.get_mut("loop_groups").and_then(Value::as_array_mut) {
        for item in items {
            if let Some(group) = item.as_object_mut() {
                group.entry("label").or_insert(Value::Null);
            }
        }
    }
}

fn map_ipc_success(data: IpcResponseData, view: ToolView) -> CallToolResult {
    match (data, view) {
        (IpcResponseData::ListProjects(resp), ToolView::ProjectsList(filter)) => {
            to_tool_result(&build_projects_list_result(resp.projects, &filter))
        }
        (IpcResponseData::GetProject(resp), ToolView::ProjectsGet { project_id }) => {
            match resp.project {
                Some(project) => to_tool_result(&json!({ "project": project })),
                None => not_found_result(TOOL_PROJECTS_GET, project_id),
            }
        }
        (IpcResponseData::ListWorkflows(resp), ToolView::WorkflowsList(filter)) => {
            to_tool_result(&build_workflows_list_result(resp.workflows, &filter))
        }
        (IpcResponseData::GetWorkflow(resp), ToolView::WorkflowsGet { workflow_id }) => {
            match resp.workflow {
                Some(workflow) => to_tool_result(&json!({ "workflow": workflow })),
                None => not_found_result(TOOL_WORKFLOWS_GET, workflow_id),
            }
        }
        (IpcResponseData::ListProjects(resp), _) => to_tool_result(&resp),
        (IpcResponseData::GetProject(resp), _) => to_tool_result(&resp),
        (IpcResponseData::ListWorkflows(resp), _) => to_tool_result(&resp),
        (IpcResponseData::GetWorkflow(resp), _) => to_tool_result(&resp),
        (IpcResponseData::CreateWorkflow(resp), _) => to_tool_result(&resp),
        (IpcResponseData::UpdateWorkflow(resp), _) => to_tool_result(&resp),
        (IpcResponseData::Authenticate(resp), _) => to_tool_result(&resp),
    }
}

fn to_tool_result<T: Serialize>(value: &T) -> CallToolResult {
    match serde_json::to_value(value)
        .and_then(|v| CallToolResult::success_json(v).map_err(serde::ser::Error::custom))
    {
        Ok(result) => result,
        Err(err) => CallToolResult::error_text(format!("Failed to encode tool result: {err}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ipc_client::IpcClientError;
    use crate::protocol::ToolContent;
    use klingkrunk_core::domains::projects::Project;
    use klingkrunk_core::domains::workflows::Workflow;
    use klingkrunk_core::local_ipc::{
        GetProjectResponse, GetWorkflowResponse, IpcError, IpcErrorCode, ListProjectsResponse,
        ListWorkflowsResponse,
    };
    use std::future::Future;
    use std::pin::Pin;
    use std::sync::Mutex;

    struct FakeIpcClient {
        calls: Mutex<Vec<IpcRequestPayload>>,
        next_result: Mutex<Result<IpcResponseData, IpcClientError>>,
    }

    impl FakeIpcClient {
        fn returning(result: Result<IpcResponseData, IpcClientError>) -> Self {
            Self {
                calls: Mutex::new(Vec::new()),
                next_result: Mutex::new(result),
            }
        }
    }

    impl IpcClient for FakeIpcClient {
        fn call<'a>(
            &'a self,
            payload: IpcRequestPayload,
        ) -> Pin<Box<dyn Future<Output = Result<IpcResponseData, IpcClientError>> + Send + 'a>>
        {
            self.calls.lock().unwrap().push(payload);
            let res = self.next_result.lock().unwrap().clone();
            Box::pin(async move { res })
        }
    }

    #[test]
    fn exposes_all_expected_tool_definitions() {
        let names: Vec<String> = list_tool_definitions()
            .into_iter()
            .map(|t| t.name)
            .collect();
        assert_eq!(
            names,
            vec![
                "projects_list",
                "projects_get",
                "workflows_list",
                "workflows_get",
                "workflows_create",
                "workflows_update",
            ]
        );
    }

    #[test]
    fn tool_descriptions_meet_length_and_distinctness_requirements() {
        use std::collections::HashSet;

        fn tokenize(text: &str) -> Vec<String> {
            text.split(|c: char| !c.is_alphanumeric() && c != '_')
                .filter(|w| !w.is_empty())
                .map(str::to_lowercase)
                .collect()
        }

        let tools = list_tool_definitions();
        for tool in &tools {
            let words = tokenize(&tool.description);
            assert!(
                words.len() >= 8,
                "tool {} description too short: {} words",
                tool.name,
                words.len()
            );
        }

        for i in 0..tools.len() {
            let words_a: HashSet<String> = tokenize(&tools[i].description).into_iter().collect();
            for j in (i + 1)..tools.len() {
                let words_b: HashSet<String> =
                    tokenize(&tools[j].description).into_iter().collect();
                let shared = words_a.intersection(&words_b).count();
                let min_len = words_a.len().min(words_b.len());
                let ratio = shared as f64 / min_len as f64;
                assert!(
                    ratio < 0.5,
                    "tools {} and {} share {:.1}% of words ({shared}/{min_len})",
                    tools[i].name,
                    tools[j].name,
                    ratio * 100.0
                );
            }
        }
    }

    #[test]
    fn maps_object_first_tool_names_to_ipc_payloads_and_rejects_legacy_names() {
        assert!(matches!(
            build_ipc_payload(
                TOOL_PROJECTS_LIST,
                Some(json!({ "limit": 5, "query": "demo", "issue_source": "github" }))
            ),
            Ok(IpcRequestPayload::ListProjects(_))
        ));
        assert!(matches!(
            build_ipc_payload(TOOL_PROJECTS_GET, Some(json!({ "project_id": 7 }))),
            Ok(IpcRequestPayload::GetProject(GetProjectRequest {
                project_id: 7
            }))
        ));
        assert!(matches!(
            build_ipc_payload(
                TOOL_WORKFLOWS_LIST,
                Some(json!({ "project_id": 7, "limit": 10, "is_default": true }))
            ),
            Ok(IpcRequestPayload::ListWorkflows(ListWorkflowsRequest {
                project_id: 7
            }))
        ));
        assert!(matches!(
            build_ipc_payload(TOOL_WORKFLOWS_GET, Some(json!({ "workflow_id": 9 }))),
            Ok(IpcRequestPayload::GetWorkflow(GetWorkflowRequest {
                workflow_id: 9
            }))
        ));
        assert!(matches!(
            build_ipc_payload(
                TOOL_WORKFLOWS_CREATE,
                Some(json!({
                    "project_id": 7,
                    "name": "Flow",
                    "branch_template": "feat/{key}"
                }))
            ),
            Ok(IpcRequestPayload::CreateWorkflow(_))
        ));
        assert!(matches!(
            build_ipc_payload(
                TOOL_WORKFLOWS_UPDATE,
                Some(json!({
                    "workflow_id": 9,
                    "name": "Flow v2",
                    "branch_template": "feat/{key}"
                }))
            ),
            Ok(IpcRequestPayload::UpdateWorkflow(_))
        ));

        for legacy in [
            "list_projects",
            "get_project",
            "list_workflows",
            "get_workflow",
            "create_workflow",
            "update_workflow",
        ] {
            assert_eq!(
                build_ipc_payload(legacy, None).unwrap_err(),
                format!("Unknown tool: {legacy}")
            );
        }
    }

    #[tokio::test]
    async fn rejects_unknown_tools_and_returns_actionable_is_error_for_invalid_arguments() {
        let client =
            FakeIpcClient::returning(Ok(IpcResponseData::ListProjects(ListProjectsResponse {
                projects: Vec::new(),
            })));

        let unknown = dispatch_tool_call(
            &client,
            CallToolParams {
                name: "delete_everything".to_string(),
                arguments: None,
            },
        )
        .await
        .unwrap_err();
        assert_eq!(
            unknown,
            ToolDispatchError::UnknownTool("delete_everything".to_string())
        );

        let invalid_cases = vec![
            (
                TOOL_PROJECTS_LIST,
                Some(json!({"unexpected": 1})),
                "Example:",
            ),
            (TOOL_PROJECTS_LIST, Some(json!({"limit": 0})), "1 and 100"),
            (TOOL_PROJECTS_LIST, Some(json!({"limit": 101})), "1 and 100"),
            (
                TOOL_PROJECTS_LIST,
                Some(json!({"issue_source": "linear"})),
                "github",
            ),
            (TOOL_PROJECTS_GET, Some(json!({})), "projects_list"),
            (
                TOOL_PROJECTS_GET,
                Some(json!({"project_id": 0})),
                "Example:",
            ),
            (
                TOOL_WORKFLOWS_LIST,
                Some(json!({"project_id": -1})),
                "Example:",
            ),
            (
                TOOL_WORKFLOWS_GET,
                Some(json!({"workflow_id": 0})),
                "workflows_list",
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                Some(json!({"project_id": 1, "name": "   ", "branch_template": "feat/{key}"})),
                "Example:",
            ),
            (TOOL_PROJECTS_GET, Some(json!(["bad"])), "JSON object"),
        ];

        for (tool_name, args, expected_snippet) in invalid_cases {
            let res = dispatch_tool_call(
                &client,
                CallToolParams {
                    name: tool_name.to_string(),
                    arguments: args,
                },
            )
            .await
            .expect("validation error should return CallToolResult with isError: true");
            assert!(res.is_error, "expected is_error for {tool_name}");
            let ToolContent::Text { text } = &res.content[0];
            assert!(
                text.contains(expected_snippet),
                "expected `{expected_snippet}` in `{text}`"
            );
            assert!(text.contains("Example:"), "expected example in `{text}`");
        }
        assert!(client.calls.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn returns_actionable_is_error_when_project_or_workflow_not_found() {
        let missing_project_client =
            FakeIpcClient::returning(Ok(IpcResponseData::GetProject(GetProjectResponse {
                project: None,
            })));
        let proj_res = dispatch_tool_call(
            &missing_project_client,
            CallToolParams {
                name: TOOL_PROJECTS_GET.to_string(),
                arguments: Some(json!({ "project_id": 404 })),
            },
        )
        .await
        .unwrap();
        assert!(proj_res.is_error);
        let ToolContent::Text { text: proj_text } = &proj_res.content[0];
        assert!(proj_text.contains("404"));
        assert!(proj_text.contains("projects_list"));
        assert!(proj_text.contains("project_id"));

        let missing_wf_client =
            FakeIpcClient::returning(Ok(IpcResponseData::GetWorkflow(GetWorkflowResponse {
                workflow: None,
            })));
        let wf_res = dispatch_tool_call(
            &missing_wf_client,
            CallToolParams {
                name: TOOL_WORKFLOWS_GET.to_string(),
                arguments: Some(json!({ "workflow_id": 999 })),
            },
        )
        .await
        .unwrap();
        assert!(wf_res.is_error);
        let ToolContent::Text { text: wf_text } = &wf_res.content[0];
        assert!(wf_text.contains("999"));
        assert!(wf_text.contains("workflows_list"));
    }

    #[tokio::test]
    async fn maps_all_ipc_client_error_variants_to_actionable_messages() {
        let cases = vec![
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::HostUnavailable("socket missing".to_string()),
                "Start the KlingKrunk desktop app",
            ),
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::SessionInvalid("bad perms".to_string()),
                "mcp-session.json",
            ),
            (
                TOOL_WORKFLOWS_LIST,
                IpcClientError::Transport("timeout".to_string()),
                "limit",
            ),
            (
                TOOL_WORKFLOWS_LIST,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::NotFound,
                    "Project 77 not found",
                )),
                "projects_list",
            ),
            (
                TOOL_WORKFLOWS_UPDATE,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::NotFound,
                    "Workflow 88 not found",
                )),
                "workflows_list",
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::ApprovalRequired,
                    "Secondary host approval denied",
                )),
                "Avoid privileged",
            ),
            (
                TOOL_PROJECTS_GET,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::Forbidden,
                    "Outside allowed root",
                )),
                "projects_list",
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::InvalidInput,
                    "Missing end node",
                )),
                "Example:",
            ),
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::RateLimited,
                    "Too many requests",
                )),
                "Wait briefly",
            ),
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::HostError(IpcError::new(IpcErrorCode::Unauthorized, "Bad token")),
                "reconnects",
            ),
            (
                TOOL_PROJECTS_LIST,
                IpcClientError::HostError(IpcError::new(
                    IpcErrorCode::ProtocolVersionMismatch,
                    "Version 99",
                )),
                "matching builds",
            ),
            (
                TOOL_WORKFLOWS_CREATE,
                IpcClientError::HostError(IpcError::new(IpcErrorCode::FrameTooLarge, "Too big")),
                "Reduce the request payload size",
            ),
            (
                TOOL_PROJECTS_GET,
                IpcClientError::HostError(IpcError::new(IpcErrorCode::InternalError, "DB busy")),
                "KlingKrunk desktop app",
            ),
        ];

        for (tool_name, err, expected_guidance) in cases {
            let client = FakeIpcClient::returning(Err(err));
            let args = match tool_name {
                TOOL_PROJECTS_LIST => Some(json!({})),
                TOOL_PROJECTS_GET | TOOL_WORKFLOWS_LIST => Some(json!({ "project_id": 1 })),
                TOOL_WORKFLOWS_CREATE => Some(json!({
                    "project_id": 1,
                    "name": "CI",
                    "branch_template": "feat/{key}"
                })),
                TOOL_WORKFLOWS_UPDATE => Some(json!({
                    "workflow_id": 1,
                    "name": "CI",
                    "branch_template": "feat/{key}"
                })),
                _ => unreachable!(),
            };
            let res = dispatch_tool_call(
                &client,
                CallToolParams {
                    name: tool_name.to_string(),
                    arguments: args,
                },
            )
            .await
            .unwrap();
            assert!(res.is_error);
            let ToolContent::Text { text } = &res.content[0];
            assert!(
                text.to_lowercase()
                    .contains(&expected_guidance.to_lowercase()),
                "expected `{expected_guidance}` in `{text}`"
            );
        }
    }

    #[tokio::test]
    async fn workflows_list_caps_and_summarizes_while_workflows_get_returns_full_graph() {
        let workflows: Vec<Workflow> = (1..=25)
            .map(|id| Workflow {
                id,
                project_id: 1,
                name: format!("Workflow {id}"),
                is_default: id == 1,
                branch_template: "feat/{key}".to_string(),
                base_branch: Some("main".to_string()),
                nodes: Vec::new(),
                edges: Vec::new(),
                loop_groups: Vec::new(),
                updated_at: "2026-12-29T00:00:00Z".to_string(),
                created_at: "2026-12-29T00:00:00Z".to_string(),
            })
            .collect();

        let list_client =
            FakeIpcClient::returning(Ok(IpcResponseData::ListWorkflows(ListWorkflowsResponse {
                workflows: workflows.clone(),
            })));
        let list_res = dispatch_tool_call(
            &list_client,
            CallToolParams {
                name: TOOL_WORKFLOWS_LIST.to_string(),
                arguments: Some(json!({ "project_id": 1 })),
            },
        )
        .await
        .unwrap();
        assert!(!list_res.is_error);
        let structured = list_res.structured_content.unwrap();
        assert_eq!(structured["total_count"], 25);
        assert_eq!(structured["returned_count"], 20);
        assert_eq!(structured["truncated"], true);
        assert!(structured["workflows"][0].get("nodes").is_none());
        assert_eq!(structured["workflows"][0]["node_count"], 0);

        let get_client =
            FakeIpcClient::returning(Ok(IpcResponseData::GetWorkflow(GetWorkflowResponse {
                workflow: Some(workflows[0].clone()),
            })));
        let get_res = dispatch_tool_call(
            &get_client,
            CallToolParams {
                name: TOOL_WORKFLOWS_GET.to_string(),
                arguments: Some(json!({ "workflow_id": 1 })),
            },
        )
        .await
        .unwrap();
        assert!(!get_res.is_error);
        let wf = &get_res.structured_content.unwrap()["workflow"];
        assert!(wf.get("nodes").is_some());
        assert!(wf.get("edges").is_some());
        assert!(wf.get("loop_groups").is_some());
    }

    #[tokio::test]
    async fn projects_list_caps_filters_and_returns_concise_summaries() {
        let projects: Vec<Project> = (1..=25)
            .map(|id| Project {
                id,
                name: format!("Repo {id:02}"),
                path: format!("/tmp/repo-{id:02}"),
                issue_source: if id % 2 == 0 {
                    ISSUE_HOSTING_JIRA.to_string()
                } else {
                    ISSUE_HOSTING_GITHUB.to_string()
                },
                jira_jql: Some("project = KK".to_string()),
                github_connector_id: Some("gh-1".to_string()),
                slack_connector_id: Some("sl-1".to_string()),
                orchestrator_agent_id: "claude".to_string(),
                orchestrator_model: "sonnet".to_string(),
                orchestrator_workflow_id: Some(1),
                updated_at: "2026-12-29T00:00:00Z".to_string(),
                created_at: "2026-12-29T00:00:00Z".to_string(),
            })
            .collect();

        let client =
            FakeIpcClient::returning(Ok(IpcResponseData::ListProjects(ListProjectsResponse {
                projects,
            })));

        let default_res = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_PROJECTS_LIST.to_string(),
                arguments: Some(json!({})),
            },
        )
        .await
        .unwrap();
        assert!(!default_res.is_error);
        let structured = default_res.structured_content.unwrap();
        assert_eq!(structured["total_count"], 25);
        assert_eq!(structured["returned_count"], DEFAULT_LIST_LIMIT);
        assert_eq!(structured["truncated"], true);
        assert!(structured["projects"][0].get("jira_jql").is_none());

        let filtered_res = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_PROJECTS_LIST.to_string(),
                arguments: Some(json!({
                    "issue_source": ISSUE_HOSTING_JIRA,
                    "query": "repo 0",
                    "limit": 2
                })),
            },
        )
        .await
        .unwrap();
        assert!(!filtered_res.is_error);
        let filtered = filtered_res.structured_content.unwrap();
        assert_eq!(filtered["total_count"], 4);
        assert_eq!(filtered["returned_count"], 2);
        assert_eq!(filtered["truncated"], true);
    }

    #[tokio::test]
    async fn normalizes_omitted_step_labels_and_maps_ipc_errors_to_is_error() {
        let client = FakeIpcClient::returning(Err(IpcClientError::HostError(IpcError::new(
            IpcErrorCode::ApprovalRequired,
            "Secondary host approval denied",
        ))));

        let result = dispatch_tool_call(
            &client,
            CallToolParams {
                name: TOOL_WORKFLOWS_CREATE.to_string(),
                arguments: Some(json!({
                    "project_id": 1,
                    "name": "CI",
                    "branch_template": "feat/{key}",
                    "nodes": [
                        { "node_key": "start", "node_type": "start" },
                        { "node_key": "test", "node_type": "script", "command": "cargo test" },
                        { "node_key": "end", "node_type": "end" }
                    ],
                    "edges": [
                        { "source_node_key": "start", "event": "completed", "target_node_key": "test" },
                        { "source_node_key": "test", "event": "completed", "target_node_key": "end" }
                    ]
                })),
            },
        )
        .await
        .unwrap();

        assert!(result.is_error);
        match &result.content[0] {
            ToolContent::Text { text } => {
                assert!(text.contains("ApprovalRequired"));
                assert!(text.contains("Secondary host approval denied"));
            }
        }
        assert_eq!(client.calls.lock().unwrap().len(), 1);
    }

    fn schema_includes_type(schema: &Value, expected: &str) -> bool {
        match schema.get("type") {
            Some(Value::String(ty)) => ty == expected,
            Some(Value::Array(types)) => types.iter().any(|ty| ty.as_str() == Some(expected)),
            _ => false,
        }
    }

    fn assert_strict_schema_node(schema: &Value, path: &str) {
        if schema_includes_type(schema, "object") {
            let props = schema
                .get("properties")
                .and_then(Value::as_object)
                .unwrap_or_else(|| panic!("object schema at {path} is missing `properties`"));

            assert_eq!(
                schema.get("additionalProperties"),
                Some(&Value::Bool(false)),
                "object schema at {path} must set `additionalProperties: false`"
            );

            let required = schema
                .get("required")
                .and_then(Value::as_array)
                .unwrap_or_else(|| panic!("object schema at {path} is missing `required` array"));
            for req in required {
                let req_name = req
                    .as_str()
                    .unwrap_or_else(|| panic!("non-string required entry at {path}: {req}"));
                assert!(
                    props.contains_key(req_name),
                    "required field `{req_name}` at {path} is absent from `properties`"
                );
            }

            for (prop_name, prop_schema) in props {
                let prop_path = format!("{path}.{prop_name}");
                let desc = prop_schema
                    .get("description")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .unwrap_or("");
                assert!(
                    !desc.is_empty(),
                    "property `{prop_path}` is missing a non-empty `description`"
                );
                assert!(
                    desc.contains("for example:"),
                    "property `{prop_path}` description should include an example value: {desc}"
                );
                assert_strict_schema_node(prop_schema, &prop_path);
            }
        }

        if schema_includes_type(schema, "array") {
            let items = schema
                .get("items")
                .unwrap_or_else(|| panic!("array schema at {path} is missing `items`"));
            assert_strict_schema_node(items, &format!("{path}[]"));
        }
    }

    #[test]
    fn all_tool_schemas_enforce_strict_objects_properties_and_descriptions() {
        for tool in list_tool_definitions() {
            assert_strict_schema_node(&tool.input_schema, &tool.name);
        }
    }

    #[test]
    fn workflow_node_schema_lists_all_node_types_events_and_twelve_configs() {
        let node_schema = workflow_node_input_schema();
        let node_props = node_schema["properties"].as_object().unwrap();

        let schema_node_types: Vec<&str> = node_props["node_type"]["enum"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        let expected_node_types: Vec<&str> =
            WorkflowNodeType::ALL.iter().map(|t| t.as_str()).collect();
        assert_eq!(schema_node_types, expected_node_types);

        let expected_configs = [
            "start_config",
            "end_config",
            "config",
            "github_config",
            "commit_push_config",
            "create_pr_config",
            "update_pr_description_config",
            "js_script_config",
            "js_install_config",
            "makefile_config",
            "slack_notification",
            "issue_update",
        ];
        for cfg_key in expected_configs {
            let cfg_schema = &node_props[cfg_key];
            assert_strict_schema_node(cfg_schema, &format!("node.{cfg_key}"));
        }

        let schema_github_tools: Vec<&str> =
            node_props["github_config"]["properties"]["tool"]["enum"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap())
                .collect();
        assert_eq!(schema_github_tools, ALLOWED_GITHUB_MCP_TOOLS);

        let schema_issue_conditions: Vec<&str> =
            node_props["issue_update"]["properties"]["status_condition"]["enum"]
                .as_array()
                .unwrap()
                .iter()
                .map(|v| v.as_str().unwrap())
                .collect();
        assert_eq!(schema_issue_conditions, VALID_ISSUE_UPDATE_CONDITIONS);

        let edge_schema = workflow_edge_input_schema();
        let schema_events: Vec<&str> = edge_schema["properties"]["event"]["enum"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        let expected_events: Vec<&str> =
            WorkflowNodeEvent::ALL.iter().map(|e| e.as_str()).collect();
        assert_eq!(schema_events, expected_events);

        assert_strict_schema_node(&edge_schema, "edge");
        assert_strict_schema_node(&workflow_loop_group_input_schema(), "loop_group");
    }

    #[test]
    fn all_documented_node_configs_deserialize_and_validate() {
        use klingkrunk_core::domains::workflows::validate_workflow_inputs;

        let payload = json!({
            "project_id": 1,
            "name": "Full Coverage Workflow",
            "branch_template": "feat/{key}",
            "nodes": [
                { "node_key": "start", "node_type": "start", "start_config": {} },
                { "node_key": "install", "node_type": "js_install", "js_install_config": { "package_manager": "pnpm" } },
                { "node_key": "js_test", "node_type": "js_script", "js_script_config": { "package_manager": "npm", "script": "test" } },
                { "node_key": "make_lint", "node_type": "makefile", "makefile_config": { "target": "lint" } },
                { "node_key": "script_check", "node_type": "script", "command": "cargo test", "loop_group_key": "fix_loop" },
                {
                    "node_key": "agent_fix",
                    "node_type": "ai_agent",
                    "loop_group_key": "fix_loop",
                    "config": {
                        "agent": "claude",
                        "model": "sonnet",
                        "effort": "medium",
                        "permission_mode": "acceptEdits",
                        "interactive": false,
                        "prompt": "Fix any failing checks."
                    }
                },
                {
                    "node_key": "commit",
                    "node_type": "commit_push",
                    "commit_push_config": {
                        "message_template": "{task.key}: {ai_summary}",
                        "agent": "local"
                    }
                },
                {
                    "node_key": "create_pr",
                    "node_type": "create_pull_request",
                    "create_pr_config": {
                        "custom_template": "## Summary\n{summary}",
                        "agent": "local"
                    }
                },
                {
                    "node_key": "update_pr",
                    "node_type": "update_pr_description",
                    "update_pr_description_config": {
                        "agent": "local"
                    }
                },
                {
                    "node_key": "gh_comment",
                    "node_type": "github_mcp",
                    "github_config": {
                        "tool": "add_issue_comment",
                        "issue_number": 42,
                        "body": "Automated checks complete."
                    }
                },
                {
                    "node_key": "mark_review",
                    "node_type": "issue_update",
                    "issue_update": {
                        "status": "In review"
                    }
                },
                {
                    "node_key": "notify",
                    "node_type": "slack_notification",
                    "slack_notification": {
                        "channel_id": "C0123456789",
                        "message_template": "Done for {task.key}"
                    }
                },
                { "node_key": "end", "node_type": "end", "end_config": {} }
            ],
            "edges": [
                { "source_node_key": "start", "event": "completed", "target_node_key": "install" },
                { "source_node_key": "install", "event": "completed", "target_node_key": "js_test" },
                { "source_node_key": "js_test", "event": "completed", "target_node_key": "make_lint" },
                { "source_node_key": "make_lint", "event": "completed", "target_node_key": "script_check" },
                { "source_node_key": "script_check", "event": "failed", "target_node_key": "agent_fix" },
                { "source_node_key": "agent_fix", "event": "completed", "target_node_key": "script_check" },
                { "source_node_key": "script_check", "event": "completed", "target_node_key": "commit" },
                { "source_node_key": "commit", "event": "completed", "target_node_key": "create_pr" },
                { "source_node_key": "create_pr", "event": "completed", "target_node_key": "update_pr" },
                { "source_node_key": "update_pr", "event": "completed", "target_node_key": "gh_comment" },
                { "source_node_key": "gh_comment", "event": "completed", "target_node_key": "mark_review" },
                { "source_node_key": "mark_review", "event": "completed", "target_node_key": "notify" },
                { "source_node_key": "notify", "event": "completed", "target_node_key": "end" }
            ],
            "loop_groups": [
                {
                    "group_key": "fix_loop",
                    "iteration_limit": 2,
                    "entry_node_key": "script_check"
                }
            ]
        });

        let ipc_payload = build_ipc_payload(TOOL_WORKFLOWS_CREATE, Some(payload)).unwrap();
        let IpcRequestPayload::CreateWorkflow(req) = ipc_payload else {
            panic!("expected CreateWorkflow payload");
        };
        validate_workflow_inputs(&req.name, &req.branch_template, &req.graph())
            .expect("workflow with all 13 node types and 12 configs should validate");
    }
}
