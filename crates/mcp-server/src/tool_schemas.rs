use crate::tool_views::{DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT};
use klingkrunk_core::domains::agents::{
    AGENT_ID_LOCAL, CodingAgentId, PERMISSION_MODE_ACCEPT_EDITS, PERMISSION_MODE_ACCEPT_EDITS_CLI,
    PERMISSION_MODE_BYPASS, PERMISSION_MODE_DEFAULT, PERMISSION_MODE_PLAN,
    PERMISSION_MODE_SKIP_PERMISSIONS_CLI,
};
use klingkrunk_core::domains::connectors::github::ALLOWED_TOOLS as ALLOWED_GITHUB_MCP_TOOLS;
use klingkrunk_core::domains::issues::{ISSUE_HOSTING_GITHUB, ISSUE_HOSTING_JIRA};
use klingkrunk_core::domains::projects::PackageManager;
use klingkrunk_core::domains::workflows::{
    STEP_TYPE_SCRIPT, VALID_ISSUE_UPDATE_CONDITIONS, WorkflowNodeEvent, WorkflowNodeType,
};
use serde_json::{Map, Value, json};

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

fn workflow_node_type_values() -> Vec<&'static str> {
    WorkflowNodeType::ALL.iter().map(|t| t.as_str()).collect()
}

fn workflow_node_event_values() -> Vec<&'static str> {
    WorkflowNodeEvent::ALL.iter().map(|e| e.as_str()).collect()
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

/// Converts a nullable config input schema into an output schema where all serialized
/// struct fields are present and input-only constraints (`default`, string `enum`) are omitted.
fn to_output_config_schema(mut schema: Value) -> Value {
    if let Some(obj) = schema.as_object_mut()
        && let Some(props) = obj.get_mut("properties").and_then(Value::as_object_mut)
    {
        let required: Vec<Value> = props.keys().cloned().map(Value::String).collect();
        for prop_schema in props.values_mut() {
            if let Some(prop_obj) = prop_schema.as_object_mut() {
                prop_obj.remove("default");
                prop_obj.remove("enum");
            }
        }
        obj.insert("required".to_string(), Value::Array(required));
    }
    schema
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

pub(crate) fn workflow_node_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "node_key": {
                "type": "string",
                "description": "Unique identifier for this node within the workflow graph (for example: \"run_tests\")."
            },
            "node_type": {
                "type": "string",
                "enum": workflow_node_type_values(),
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

pub(crate) fn workflow_edge_input_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "source_node_key": {
                "type": "string",
                "description": "Key of the source node emitting the transition event (for example: \"test\")."
            },
            "event": {
                "type": "string",
                "enum": workflow_node_event_values(),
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

pub(crate) fn workflow_loop_group_input_schema() -> Value {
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

pub(crate) fn project_id_input_schema() -> Value {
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

pub(crate) fn projects_list_input_schema() -> Value {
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

pub(crate) fn workflows_list_input_schema() -> Value {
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

pub(crate) fn workflow_id_input_schema() -> Value {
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

pub(crate) fn workflow_mutation_input_schema(
    id_field: &str,
    id_description: &str,
    node_schema: &Value,
    edge_schema: &Value,
    loop_group_schema: &Value,
) -> Value {
    let mut properties = Map::new();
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

fn paginated_list_output_schema(
    items_key: &str,
    items_description: &str,
    item_schema: Value,
) -> Value {
    let mut properties = Map::new();
    properties.insert(
        items_key.to_string(),
        json!({
            "type": "array",
            "items": item_schema,
            "description": items_description
        }),
    );
    properties.insert(
        "total_count".to_string(),
        json!({
            "type": "integer",
            "minimum": 0,
            "description": "Total number of matching entries before applying `limit` (for example: 25)."
        }),
    );
    properties.insert(
        "returned_count".to_string(),
        json!({
            "type": "integer",
            "minimum": 0,
            "description": "Number of entries included in this response page (for example: 20)."
        }),
    );
    properties.insert(
        "truncated".to_string(),
        json!({
            "type": "boolean",
            "description": "Whether additional matching entries were omitted due to `limit` (for example: true)."
        }),
    );

    json!({
        "type": "object",
        "properties": Value::Object(properties),
        "required": [items_key, "total_count", "returned_count", "truncated"],
        "additionalProperties": false
    })
}

pub(crate) fn projects_list_output_schema() -> Value {
    let item_schema = json!({
        "type": "object",
        "properties": {
            "id": {
                "type": "integer",
                "description": "Numeric project identifier (for example: 1)."
            },
            "name": {
                "type": "string",
                "description": "Project display name (for example: \"klingkrunk\")."
            },
            "path": {
                "type": "string",
                "description": "Filesystem path to the project repository (for example: \"/Users/dev/klingkrunk\")."
            },
            "issue_source": {
                "type": "string",
                "description": "Configured issue tracker provider (for example: \"github\")."
            },
            "orchestrator_model": {
                "type": "string",
                "description": "Default orchestrator model identifier (for example: \"sonnet\")."
            }
        },
        "required": ["id", "name", "path", "issue_source", "orchestrator_model"],
        "additionalProperties": false
    });

    paginated_list_output_schema(
        "projects",
        "Filtered and capped list of concise project summaries (for example: [{\"id\": 1, \"name\": \"klingkrunk\", \"path\": \"/Users/dev/klingkrunk\", \"issue_source\": \"github\", \"orchestrator_model\": \"sonnet\"}]).",
        item_schema,
    )
}

pub(crate) fn projects_get_output_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "project": {
                "type": "object",
                "description": "Full project configuration record (for example: {\"id\": 1, \"name\": \"klingkrunk\", \"path\": \"/Users/dev/klingkrunk\", \"issue_source\": \"github\", \"jira_jql\": null, \"github_connector_id\": null, \"slack_connector_id\": null, \"orchestrator_agent_id\": \"claude\", \"orchestrator_model\": \"sonnet\", \"orchestrator_workflow_id\": null, \"updated_at\": \"2026-12-29T00:00:00Z\", \"created_at\": \"2026-12-29T00:00:00Z\"}).",
                "properties": {
                    "id": {
                        "type": "integer",
                        "description": "Numeric project identifier (for example: 1)."
                    },
                    "name": {
                        "type": "string",
                        "description": "Project display name (for example: \"klingkrunk\")."
                    },
                    "path": {
                        "type": "string",
                        "description": "Filesystem path to the project repository (for example: \"/Users/dev/klingkrunk\")."
                    },
                    "issue_source": {
                        "type": "string",
                        "description": "Configured issue tracker provider (for example: \"github\")."
                    },
                    "jira_jql": {
                        "type": ["string", "null"],
                        "description": "Optional Jira JQL query filter, or null when unset (for example: \"project = KK\" or null)."
                    },
                    "github_connector_id": {
                        "type": ["string", "null"],
                        "description": "Optional GitHub connector identifier, or null when unset (for example: \"gh-1\" or null)."
                    },
                    "slack_connector_id": {
                        "type": ["string", "null"],
                        "description": "Optional Slack connector identifier, or null when unset (for example: \"sl-1\" or null)."
                    },
                    "orchestrator_agent_id": {
                        "type": "string",
                        "description": "Configured orchestrator coding agent identifier (for example: \"claude\")."
                    },
                    "orchestrator_model": {
                        "type": "string",
                        "description": "Configured orchestrator model identifier (for example: \"sonnet\")."
                    },
                    "orchestrator_workflow_id": {
                        "type": ["integer", "null"],
                        "description": "Optional default orchestrator workflow ID, or null when unset (for example: 42 or null)."
                    },
                    "updated_at": {
                        "type": "string",
                        "description": "UTC timestamp when the project record was last updated (for example: \"2026-12-29T00:00:00Z\")."
                    },
                    "created_at": {
                        "type": "string",
                        "description": "UTC timestamp when the project record was created (for example: \"2026-12-29T00:00:00Z\")."
                    }
                },
                "required": [
                    "id",
                    "name",
                    "path",
                    "issue_source",
                    "jira_jql",
                    "github_connector_id",
                    "slack_connector_id",
                    "orchestrator_agent_id",
                    "orchestrator_model",
                    "orchestrator_workflow_id",
                    "updated_at",
                    "created_at"
                ],
                "additionalProperties": false
            }
        },
        "required": ["project"],
        "additionalProperties": false
    })
}

pub(crate) fn workflows_list_output_schema() -> Value {
    let item_schema = json!({
        "type": "object",
        "properties": {
            "id": {
                "type": "integer",
                "description": "Numeric workflow identifier (for example: 42)."
            },
            "project_id": {
                "type": "integer",
                "description": "Owning numeric project identifier (for example: 1)."
            },
            "name": {
                "type": "string",
                "description": "Workflow display name (for example: \"CI & Review\")."
            },
            "is_default": {
                "type": "boolean",
                "description": "Whether this workflow is the project's default pipeline (for example: true)."
            },
            "branch_template": {
                "type": "string",
                "description": "Git branch template with placeholders (for example: \"feat/{key}\")."
            },
            "base_branch": {
                "type": ["string", "null"],
                "description": "Optional base branch override, or null for the project default (for example: \"main\" or null)."
            },
            "node_count": {
                "type": "integer",
                "minimum": 0,
                "description": "Number of nodes in the workflow graph (for example: 3)."
            },
            "edge_count": {
                "type": "integer",
                "minimum": 0,
                "description": "Number of directed edges in the workflow graph (for example: 2)."
            },
            "loop_group_count": {
                "type": "integer",
                "minimum": 0,
                "description": "Number of bounded loop groups in the workflow graph (for example: 0)."
            },
            "updated_at": {
                "type": "string",
                "description": "UTC timestamp when the workflow was last updated (for example: \"2026-12-29T00:00:00Z\")."
            }
        },
        "required": [
            "id",
            "project_id",
            "name",
            "is_default",
            "branch_template",
            "base_branch",
            "node_count",
            "edge_count",
            "loop_group_count",
            "updated_at"
        ],
        "additionalProperties": false
    });

    paginated_list_output_schema(
        "workflows",
        "Filtered and capped list of concise workflow summaries (for example: [{\"id\": 42, \"project_id\": 1, \"name\": \"CI & Review\", \"is_default\": false, \"branch_template\": \"feat/{key}\", \"base_branch\": \"main\", \"node_count\": 3, \"edge_count\": 2, \"loop_group_count\": 0, \"updated_at\": \"2026-12-29T00:00:00Z\"}]).",
        item_schema,
    )
}

fn workflow_node_output_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {
                "type": "integer",
                "description": "Persisted numeric node identifier (for example: 101)."
            },
            "workflow_id": {
                "type": "integer",
                "description": "Owning workflow identifier (for example: 42)."
            },
            "node_key": {
                "type": "string",
                "description": "Unique identifier for this node within the workflow graph (for example: \"run_tests\")."
            },
            "node_type": {
                "type": "string",
                "enum": workflow_node_type_values(),
                "description": "Workflow node type (for example: \"script\")."
            },
            "label": {
                "type": ["string", "null"],
                "description": "Optional display label for the workflow node, or null when unset (for example: \"Run Unit Tests\" or null)."
            },
            "command": {
                "type": "string",
                "description": "Shell command or generated summary string for the node (for example: \"cargo test\")."
            },
            "loop_group_key": {
                "type": ["string", "null"],
                "description": "Optional loop group key when this node belongs to a loop group, or null (for example: \"fix_loop\" or null)."
            },
            "start_config": empty_nullable_config_schema("Configuration object for 'start' nodes, or null (for example: {} or null)."),
            "end_config": empty_nullable_config_schema("Configuration object for 'end' nodes, or null (for example: {} or null)."),
            "config": to_output_config_schema(ai_agent_config_schema()),
            "github_config": to_output_config_schema(github_config_schema()),
            "commit_push_config": to_output_config_schema(commit_push_config_schema()),
            "create_pr_config": to_output_config_schema(create_pr_config_schema()),
            "update_pr_description_config": to_output_config_schema(update_pr_description_config_schema()),
            "js_script_config": to_output_config_schema(js_script_config_schema()),
            "js_install_config": to_output_config_schema(js_install_config_schema()),
            "makefile_config": to_output_config_schema(makefile_config_schema()),
            "slack_notification": to_output_config_schema(slack_notification_config_schema()),
            "issue_update": to_output_config_schema(issue_update_config_schema()),
            "retry_limit": {
                "type": ["integer", "null"],
                "minimum": 0,
                "description": "Configured retry limit for script-based nodes, or null (for example: 3 or null)."
            }
        },
        "required": [
            "id",
            "workflow_id",
            "node_key",
            "node_type",
            "label",
            "command",
            "loop_group_key",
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
            "retry_limit"
        ],
        "additionalProperties": false
    })
}

fn workflow_edge_output_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {
                "type": "integer",
                "description": "Persisted numeric edge identifier (for example: 201)."
            },
            "workflow_id": {
                "type": "integer",
                "description": "Owning workflow identifier (for example: 42)."
            },
            "source_node_key": {
                "type": "string",
                "description": "Key of the source node emitting the transition event (for example: \"start\")."
            },
            "event": {
                "type": "string",
                "enum": workflow_node_event_values(),
                "description": "Transition event emitted by the source node (for example: \"completed\")."
            },
            "target_node_key": {
                "type": "string",
                "description": "Key of the destination node to transition to (for example: \"end\")."
            },
            "edge_order": {
                "type": "integer",
                "description": "Zero- or one-based edge ordering index within the workflow (for example: 1)."
            }
        },
        "required": [
            "id",
            "workflow_id",
            "source_node_key",
            "event",
            "target_node_key",
            "edge_order"
        ],
        "additionalProperties": false
    })
}

fn workflow_loop_group_output_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "id": {
                "type": "integer",
                "description": "Persisted numeric loop group identifier (for example: 301)."
            },
            "workflow_id": {
                "type": "integer",
                "description": "Owning workflow identifier (for example: 42)."
            },
            "group_key": {
                "type": "string",
                "description": "Unique identifier for the loop group (for example: \"fix_loop\")."
            },
            "label": {
                "type": ["string", "null"],
                "description": "Optional display label for the loop group, or null when unset (for example: \"Test & Fix Loop\" or null)."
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
        "required": [
            "id",
            "workflow_id",
            "group_key",
            "label",
            "iteration_limit",
            "entry_node_key"
        ],
        "additionalProperties": false
    })
}

pub(crate) fn workflow_response_output_schema() -> Value {
    json!({
        "type": "object",
        "properties": {
            "workflow": {
                "type": "object",
                "description": "Persisted workflow record including full nodes, edges, and loop_groups arrays (for example: {\"id\": 42, \"project_id\": 1, \"name\": \"CI\", \"is_default\": false, \"branch_template\": \"feat/{key}\", \"base_branch\": \"main\", \"nodes\": [], \"edges\": [], \"loop_groups\": [], \"updated_at\": \"2026-12-29T00:00:00Z\", \"created_at\": \"2026-12-29T00:00:00Z\"}).",
                "properties": {
                    "id": {
                        "type": "integer",
                        "description": "Numeric workflow identifier (for example: 42)."
                    },
                    "project_id": {
                        "type": "integer",
                        "description": "Owning numeric project identifier (for example: 1)."
                    },
                    "name": {
                        "type": "string",
                        "description": "Workflow display name (for example: \"CI & Review\")."
                    },
                    "is_default": {
                        "type": "boolean",
                        "description": "Whether this workflow is the project's default pipeline (for example: false)."
                    },
                    "branch_template": {
                        "type": "string",
                        "description": "Git branch template with placeholders (for example: \"feat/{key}\")."
                    },
                    "base_branch": {
                        "type": ["string", "null"],
                        "description": "Optional base branch override, or null for the project default (for example: \"main\" or null)."
                    },
                    "nodes": {
                        "type": "array",
                        "items": workflow_node_output_schema(),
                        "description": "Ordered list of persisted workflow graph nodes (for example: [{\"id\": 1, \"workflow_id\": 42, \"node_key\": \"start\", \"node_type\": \"start\", \"label\": null, \"command\": \"\", \"loop_group_key\": null, \"start_config\": {}, \"end_config\": null, \"config\": null, \"github_config\": null, \"commit_push_config\": null, \"create_pr_config\": null, \"update_pr_description_config\": null, \"js_script_config\": null, \"js_install_config\": null, \"makefile_config\": null, \"slack_notification\": null, \"issue_update\": null, \"retry_limit\": null}])."
                    },
                    "edges": {
                        "type": "array",
                        "items": workflow_edge_output_schema(),
                        "description": "Ordered list of persisted directed event-labeled graph edges (for example: [{\"id\": 1, \"workflow_id\": 42, \"source_node_key\": \"start\", \"event\": \"completed\", \"target_node_key\": \"end\", \"edge_order\": 1}])."
                    },
                    "loop_groups": {
                        "type": "array",
                        "items": workflow_loop_group_output_schema(),
                        "description": "List of persisted bounded loop groups in the workflow graph (for example: [{\"id\": 1, \"workflow_id\": 42, \"group_key\": \"fix_loop\", \"label\": null, \"iteration_limit\": 3, \"entry_node_key\": \"run_tests\"}])."
                    },
                    "updated_at": {
                        "type": "string",
                        "description": "UTC timestamp when the workflow was last updated (for example: \"2026-12-29T00:00:00Z\")."
                    },
                    "created_at": {
                        "type": "string",
                        "description": "UTC timestamp when the workflow was created (for example: \"2026-12-29T00:00:00Z\")."
                    }
                },
                "required": [
                    "id",
                    "project_id",
                    "name",
                    "is_default",
                    "branch_template",
                    "base_branch",
                    "nodes",
                    "edges",
                    "loop_groups",
                    "updated_at",
                    "created_at"
                ],
                "additionalProperties": false
            }
        },
        "required": ["workflow"],
        "additionalProperties": false
    })
}
