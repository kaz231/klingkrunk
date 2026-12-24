// @ts-check
import { transport } from "../transport/index.js";

/**
 * @typedef {Object} Task
 * @property {number} id
 * @property {number} project_id
 * @property {string} project_name
 * @property {string} project_path
 * @property {string} issue_provider
 * @property {string | null} issue_repo
 * @property {string} issue_key
 * @property {string} issue_summary
 * @property {string | null} issue_status
 * @property {string | null} issue_priority
 * @property {string | null} issue_type
 * @property {string | null} issue_assignee
 * @property {string} issue_description
 * @property {string | null} issue_url
 * @property {string} worktree_name
 * @property {string} worktree_path
 * @property {string | null} additional_context
 * @property {string | null} pr_url
 * @property {string | null} archived_at
 * @property {string} updated_at
 * @property {string} created_at
 * @property {boolean} has_in_progress_step
 * @property {string | null} [latest_execution_at]
 */

/**
 * @typedef {Object} ArchivedProjectTask
 * @property {number} id
 * @property {number} project_id
 * @property {string} issue_provider
 * @property {string} issue_key
 * @property {string} issue_summary
 * @property {string | null} issue_url
 * @property {string | null} pr_url
 * @property {string} archived_at
 * @property {number | null} elapsed_seconds
 * @property {number} total_cost_usd
 */

/**
 * @typedef {Object} CreateTaskParams
 * @property {number} projectId
 * @property {string} issueProvider
 * @property {string | null} [issueRepo]
 * @property {string} issueKey
 * @property {string} issueSummary
 * @property {string | null} [issueStatus]
 * @property {string | null} [issuePriority]
 * @property {string | null} [issueType]
 * @property {string | null} [issueAssignee]
 * @property {string} issueDescription
 * @property {string | null} [issueUrl]
 * @property {string} worktreeName
 * @property {string | null} [additionalContext]
 * @property {number | null} [workflowId]
 * @property {string | null} [baseBranch]
 */

/**
 * @typedef {Object} AgentExitEnvelope
 * @property {"yes" | "no"} requires_approval
 * @property {string} approval_request
 * @property {string} summary
 * @property {"yes" | "no"} code_was_modified
 */

/**
 * @typedef {Object} TaskStep
 * @property {number} id
 * @property {number} task_id
 * @property {string} step_key
 * @property {string} step_type
 * @property {string} title
 * @property {string} status
 * @property {string | null} subtitle
 * @property {string} logs
 * @property {string | null} config_json
 * @property {AgentExitEnvelope | null} [exit_envelope]
 * @property {string | null} started_at
 * @property {string | null} completed_at
 * @property {string} created_at
 */

/**
 * @typedef {Object} SkillUsage
 * @property {string} name
 * @property {string} trigger
 * @property {boolean} failed
 */

/**
 * @typedef {Object} StepTelemetry
 * @property {number} id
 * @property {number} task_id
 * @property {string} step_key
 * @property {string | null} claude_session_id
 * @property {number} cost_usd
 * @property {SkillUsage[]} skills
 * @property {boolean} mcp_used
 * @property {string | null} base_commit
 * @property {string} diff_snapshot
 * @property {string} updated_at
 * @property {string} created_at
 */

/**
 * @typedef {Object} TaskBlackboardWorkflowContext
 * @property {string} project
 * @property {string} repository
 * @property {string} branch
 * @property {string} pr_url
 */

/**
 * @typedef {Object} TaskBlackboardTaskContext
 * @property {string} key
 * @property {string} title
 * @property {string} description
 * @property {string} url
 * @property {string} additional_context
 */

/**
 * @typedef {Object} TaskStepBlackboardContext
 * @property {string} blackboard_key
 * @property {Record<string, string>} fields
 */

/**
 * @typedef {Object} TaskBlackboard
 * @property {TaskBlackboardWorkflowContext} workflow
 * @property {TaskBlackboardTaskContext} task
 * @property {Record<string, Record<string, string>>} steps
 * @property {Record<string, TaskStepBlackboardContext>} [step_contexts]
 */

/**
 * @typedef {Object} PrCheckItem
 * @property {string} name
 * @property {string} status
 * @property {string} raw_status
 * @property {string | null} conclusion
 * @property {string | null} details_url
 */

/**
 * @typedef {Object} PrReviewItem
 * @property {number | null} id
 * @property {string} author
 * @property {string} state
 * @property {string | null} body
 * @property {string | null} submitted_at
 * @property {string | null} html_url
 */

/**
 * @typedef {Object} PrCommentItem
 * @property {number | null} id
 * @property {string} author
 * @property {string} body
 * @property {string | null} created_at
 * @property {string | null} html_url
 * @property {string | null} path
 * @property {number | null} line
 * @property {string} kind
 * @property {boolean | null} [is_resolved]
 */

/**
 * @typedef {Object} PullRequestDetails
 * @property {number} number
 * @property {string} title
 * @property {string} url
 * @property {string} state
 * @property {string | null} author
 * @property {string | null} head_ref
 * @property {string | null} base_ref
 * @property {string} checks_status
 * @property {PrCheckItem[]} checks
 * @property {string} review_status
 * @property {number} approvals_count
 * @property {number} changes_requested_count
 * @property {PrReviewItem[]} reviews
 * @property {number} comments_count
 * @property {number | null} [resolved_comments_count]
 * @property {number | null} [review_threads_count]
 * @property {PrCommentItem[]} comments
 */

/**
 * @typedef {Object} PrPollStatusPayload
 * @property {string} status
 * @property {number} completed
 * @property {number} total
 * @property {number | null} lastPolledAtMs
 * @property {number | null} rateLimitedUntilMs
 */

/**
 * @returns {Promise<Task[]>}
 */
export function listTasks() {
  return transport.request("list_tasks");
}

/**
 * @param {number} projectId
 * @returns {Promise<ArchivedProjectTask[]>}
 */
export function listProjectArchivedTasks(projectId) {
  return transport.request("list_project_archived_tasks", { projectId });
}

/**
 * @param {CreateTaskParams} params
 * @returns {Promise<Task>}
 */
export function createTask(params) {
  return transport.request("create_task", {
    projectId: params.projectId,
    issueProvider: params.issueProvider,
    issueRepo: params.issueRepo ?? null,
    issueKey: params.issueKey,
    issueSummary: params.issueSummary,
    issueStatus: params.issueStatus ?? null,
    issuePriority: params.issuePriority ?? null,
    issueType: params.issueType ?? null,
    issueAssignee: params.issueAssignee ?? null,
    issueDescription: params.issueDescription,
    issueUrl: params.issueUrl ?? null,
    worktreeName: params.worktreeName,
    additionalContext: params.additionalContext ?? null,
    workflowId: params.workflowId ?? null,
    baseBranch: params.baseBranch ?? null,
  });
}

/**
 * @param {{ id: number, removeWorktree: boolean, forceWorktree?: boolean | null }} params
 * @returns {Promise<void>}
 */
export function deleteTask({ id, removeWorktree, forceWorktree = false }) {
  return transport.request("delete_task", {
    id,
    removeWorktree,
    forceWorktree,
  });
}

/**
 * @param {number} taskId
 * @param {boolean | null} [forceWorktree=false]
 * @returns {Promise<Task>}
 */
export function archiveTask(taskId, forceWorktree = false) {
  return transport.request("archive_task", { taskId, forceWorktree });
}

/**
 * @param {number} id
 * @returns {Promise<Task>}
 */
export function refreshTaskIssue(id) {
  return transport.request("refresh_task_issue", { id });
}

/**
 * @param {number} taskId
 * @returns {Promise<TaskStep[]>}
 */
export function listTaskSteps(taskId) {
  return transport.request("list_task_steps", { taskId });
}

/**
 * @param {number} taskId
 * @returns {Promise<StepTelemetry[]>}
 */
export function listTaskTelemetry(taskId) {
  return transport.request("list_task_telemetry", { taskId });
}

/**
 * @param {number} taskId
 * @returns {Promise<TaskBlackboard | null>}
 */
export function getTaskBlackboard(taskId) {
  return transport.request("get_task_blackboard", { taskId });
}

/**
 * @param {number} taskId
 * @returns {Promise<TaskStep>}
 */
export function rerunTaskSetup(taskId) {
  return transport.request("rerun_task_setup", { taskId });
}

/**
 * @param {number} taskId
 * @param {string | null} [stepKey=null]
 * @returns {Promise<TaskStep[]>}
 */
export function retryTaskWorkflow(taskId, stepKey = null) {
  return transport.request("retry_task_workflow", { taskId, stepKey });
}

/**
 * @param {number} taskId
 * @param {string} stepKey
 * @param {string} subWorkflowId
 * @param {string} prompt
 * @returns {Promise<TaskStep[]>}
 */
export function triggerManualSubWorkflow(
  taskId,
  stepKey,
  subWorkflowId,
  prompt,
) {
  return transport.request("trigger_manual_sub_workflow", {
    taskId,
    stepKey,
    subWorkflowId,
    prompt,
  });
}

/**
 * @param {number} taskId
 * @param {string} stepKey
 * @returns {Promise<TaskStep>}
 */
export function retrySlackNotificationStep(taskId, stepKey) {
  return transport.request("retry_slack_notification_step", {
    taskId,
    stepKey,
  });
}

/**
 * @param {number} taskId
 * @param {string} stepKey
 * @returns {Promise<TaskStep>}
 */
export function retryIssueUpdateStep(taskId, stepKey) {
  return transport.request("retry_issue_update_step", { taskId, stepKey });
}

/**
 * @param {number} projectId
 * @param {string} prUrl
 * @param {{ forceRefresh?: boolean }} [options]
 * @returns {Promise<PullRequestDetails>}
 */
export function getTaskPrDetails(
  projectId,
  prUrl,
  { forceRefresh = false } = {},
) {
  const payload = forceRefresh
    ? { projectId, prUrl, forceRefresh: true }
    : { projectId, prUrl };
  return transport.request("get_task_pr_details", payload);
}

/**
 * @returns {Promise<import("./events.js").PrUpdatedEvent[]>}
 */
export function getTrackedPrStatuses() {
  return transport.request("get_tracked_pr_statuses");
}

/**
 * @param {number} taskId
 * @param {string | null} [baseRef=null]
 * @param {string | null} [headRef=null]
 * @returns {Promise<string>}
 */
export function getTaskPrDiff(taskId, baseRef = null, headRef = null) {
  return transport.request("get_task_pr_diff", { taskId, baseRef, headRef });
}

/**
 * @returns {Promise<PrPollStatusPayload>}
 */
export function getPrPollStatus() {
  return transport.request("get_pr_poll_status");
}

/**
 * @returns {Promise<void>}
 */
export function refreshTrackedPrs() {
  return transport.request("refresh_tracked_prs");
}
