// @ts-check
import { transport } from "../../transport/index.js";

/**
 * @typedef {import("./types.js").Task} Task
 * @typedef {import("./types.js").ArchivedProjectTask} ArchivedProjectTask
 * @typedef {import("./types.js").CreateTaskParams} CreateTaskParams
 * @typedef {import("./types.js").AgentExitEnvelope} AgentExitEnvelope
 * @typedef {import("./types.js").TaskStep} TaskStep
 * @typedef {import("./types.js").SkillUsage} SkillUsage
 * @typedef {import("./types.js").StepTelemetry} StepTelemetry
 * @typedef {import("./types.js").TaskBlackboardWorkflowContext} TaskBlackboardWorkflowContext
 * @typedef {import("./types.js").TaskBlackboardTaskContext} TaskBlackboardTaskContext
 * @typedef {import("./types.js").TaskStepBlackboardContext} TaskStepBlackboardContext
 * @typedef {import("./types.js").TaskBlackboard} TaskBlackboard
 * @typedef {import("./types.js").PrCheckItem} PrCheckItem
 * @typedef {import("./types.js").PrReviewItem} PrReviewItem
 * @typedef {import("./types.js").PrCommentItem} PrCommentItem
 * @typedef {import("./types.js").PullRequestDetails} PullRequestDetails
 * @typedef {import("./types.js").PrPollStatusPayload} PrPollStatusPayload
 * @typedef {import("./types.js").PrUpdatedEvent} PrUpdatedEvent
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
 * @returns {Promise<PrUpdatedEvent[]>}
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
