// @ts-check
import { transport } from "../transport/index.js";

/**
 * @typedef {Object} AiAgentConfig
 * @property {string} agent
 * @property {string | null} model
 * @property {string | null} effort
 * @property {string} permission_mode
 * @property {boolean} [sandbox]
 * @property {boolean} interactive
 * @property {string} prompt
 */

/**
 * @typedef {Object} GithubMcpStepConfig
 * @property {string} tool
 * @property {string | null} [owner]
 * @property {string | null} [repo]
 * @property {string | null} [title]
 * @property {string | null} [body]
 * @property {string | null} [head]
 * @property {string | null} [base]
 * @property {boolean | null} [draft]
 * @property {number | null} [pull_number]
 * @property {number | null} [issue_number]
 * @property {string | null} [event]
 * @property {string | null} [workflow_id]
 * @property {string | null} [ref_name]
 * @property {number | null} [run_id]
 * @property {number | null} [job_id]
 * @property {string | null} [extra_args_json]
 */

/**
 * @typedef {Object} CommitPushStepConfig
 * @property {string} message_template
 * @property {string | null} [summary_prompt]
 * @property {string} agent
 * @property {string | null} [model]
 * @property {string | null} [effort]
 */

/**
 * @typedef {Object} ManualSubWorkflowConfig
 * @property {string} [id]
 * @property {string} [name]
 * @property {WorkflowStepInput[]} [steps]
 */

/**
 * @typedef {Object} ActionFailureSubWorkflowConfig
 * @property {string[]} [watched_workflows]
 * @property {boolean} [auto_retry]
 * @property {WorkflowStepInput[]} [steps]
 */

/**
 * @typedef {Object} CreatePullRequestStepConfig
 * @property {string | null} [template_path]
 * @property {string} [custom_template]
 * @property {string} [prompt]
 * @property {string} agent
 * @property {string | null} [model]
 * @property {string | null} [effort]
 * @property {string | null} [base_branch]
 * @property {boolean} [draft]
 * @property {WorkflowStepInput[]} [review_sub_workflow]
 * @property {ManualSubWorkflowConfig[]} [manual_sub_workflows]
 * @property {WorkflowStepInput[]} [conflict_sub_workflow]
 * @property {WorkflowStepInput[]} [merged_sub_workflow]
 * @property {ActionFailureSubWorkflowConfig | null} [action_failure_sub_workflow]
 */

/**
 * @typedef {Object} UpdatePrDescriptionStepConfig
 * @property {string} [prompt]
 * @property {string} agent
 * @property {string | null} [model]
 * @property {string | null} [effort]
 * @property {string | null} [base_branch]
 */

/**
 * @typedef {Object} JsScriptStepConfig
 * @property {string} package_manager
 * @property {string} script
 * @property {string} [cwd]
 * @property {string} [args]
 */

/**
 * @typedef {Object} JsInstallStepConfig
 * @property {string} package_manager
 * @property {string} [cwd]
 * @property {string} [args]
 */

/**
 * @typedef {Object} MakefileStepConfig
 * @property {string} [makefile_path]
 * @property {string} target
 * @property {string} [args]
 */

/**
 * @typedef {Object} SlackNotificationConfig
 * @property {string} channel_id
 * @property {string} message_template
 */

/**
 * @typedef {Object} IssueUpdateConfig
 * @property {string} status
 * @property {boolean} assign_to_me
 * @property {boolean} skip_if_failed
 * @property {string} status_condition
 */

/**
 * @typedef {Object} WorkflowStepInput
 * @property {string} [step_type]
 * @property {string | null} [label]
 * @property {string} [command]
 * @property {AiAgentConfig | null} [config]
 * @property {GithubMcpStepConfig | null} [github_config]
 * @property {CommitPushStepConfig | null} [commit_push_config]
 * @property {CreatePullRequestStepConfig | null} [create_pr_config]
 * @property {UpdatePrDescriptionStepConfig | null} [update_pr_description_config]
 * @property {JsScriptStepConfig | null} [js_script_config]
 * @property {JsInstallStepConfig | null} [js_install_config]
 * @property {MakefileStepConfig | null} [makefile_config]
 * @property {SlackNotificationConfig | null} [slack_notification]
 * @property {IssueUpdateConfig | null} [issue_update]
 * @property {number | null} [retry_limit]
 * @property {WorkflowStepInput[]} [failure_sub_workflow]
 */

/**
 * @typedef {Object} WorkflowStep
 * @property {number} id
 * @property {number} workflow_id
 * @property {number} step_order
 * @property {string} step_type
 * @property {string | null} label
 * @property {string} command
 * @property {AiAgentConfig | null} config
 * @property {GithubMcpStepConfig | null} github_config
 * @property {CommitPushStepConfig | null} commit_push_config
 * @property {CreatePullRequestStepConfig | null} create_pr_config
 * @property {UpdatePrDescriptionStepConfig | null} [update_pr_description_config]
 * @property {JsScriptStepConfig | null} js_script_config
 * @property {JsInstallStepConfig | null} js_install_config
 * @property {MakefileStepConfig | null} [makefile_config]
 * @property {SlackNotificationConfig | null} slack_notification
 * @property {IssueUpdateConfig | null} [issue_update]
 * @property {number | null} [retry_limit]
 * @property {WorkflowStepInput[]} [failure_sub_workflow]
 */

/**
 * @typedef {Object} Workflow
 * @property {number} id
 * @property {number} project_id
 * @property {string} name
 * @property {boolean} is_default
 * @property {string} branch_template
 * @property {string | null} base_branch
 * @property {WorkflowStep[]} steps
 * @property {string} updated_at
 * @property {string} created_at
 */

/**
 * @typedef {Object} DetectedCodingAgent
 * @property {string} id
 * @property {string} name
 * @property {string} path
 */

/**
 * @param {number} projectId
 * @returns {Promise<Workflow[]>}
 */
export function listProjectWorkflows(projectId) {
  return transport.request("list_project_workflows", { projectId });
}

/**
 * @param {{ projectId: number, name: string, isDefault: boolean, branchTemplate: string, baseBranch?: string | null, steps: WorkflowStepInput[] }} params
 * @returns {Promise<Workflow>}
 */
export function createProjectWorkflow({
  projectId,
  name,
  isDefault,
  branchTemplate,
  baseBranch = null,
  steps,
}) {
  return transport.request("create_project_workflow", {
    projectId,
    name,
    isDefault,
    branchTemplate,
    baseBranch,
    steps,
  });
}

/**
 * @param {{ workflowId: number, name: string, isDefault: boolean, branchTemplate: string, baseBranch?: string | null, steps: WorkflowStepInput[] }} params
 * @returns {Promise<Workflow>}
 */
export function updateProjectWorkflow({
  workflowId,
  name,
  isDefault,
  branchTemplate,
  baseBranch = null,
  steps,
}) {
  return transport.request("update_project_workflow", {
    workflowId,
    name,
    isDefault,
    branchTemplate,
    baseBranch,
    steps,
  });
}

/**
 * @param {number} workflowId
 * @returns {Promise<void>}
 */
export function deleteProjectWorkflow(workflowId) {
  return transport.request("delete_project_workflow", { workflowId });
}

/**
 * @typedef {Object} CodingAgentModel
 * @property {string} id
 * @property {string} label
 */

/**
 * @returns {Promise<DetectedCodingAgent[]>}
 */
export function detectCodingAgents() {
  return transport.request("detect_coding_agents");
}

/**
 * @param {string} agentId
 * @returns {Promise<CodingAgentModel[]>}
 */
export function listCodingAgentModels(agentId) {
  return transport.request("list_coding_agent_models", { agentId });
}

/**
 * @param {number} projectId
 * @returns {Promise<Record<string, string[]>>}
 */
export function listProjectBlackboardExamples(projectId) {
  return transport.request("list_project_blackboard_examples", { projectId });
}
