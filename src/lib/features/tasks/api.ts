import { transport } from "../../transport/index.js";
import type {
  ArchivedProjectTask,
  CreateTaskParams,
  PrPollStatusPayload,
  PrUpdatedEvent,
  PullRequestDetails,
  StepTelemetry,
  Task,
  TaskBlackboard,
  TaskStep,
} from "./types.js";

export interface DeleteTaskParams {
  id: number;
  removeWorktree: boolean;
  forceWorktree?: boolean | null;
}

export interface GetTaskPrDetailsOptions {
  forceRefresh?: boolean;
}

export function listTasks(): Promise<Task[]> {
  return transport.request<Task[]>("list_tasks");
}

export function listProjectArchivedTasks(
  projectId: number,
): Promise<ArchivedProjectTask[]> {
  return transport.request<ArchivedProjectTask[]>(
    "list_project_archived_tasks",
    {
      projectId,
    },
  );
}

export function createTask(params: CreateTaskParams): Promise<Task> {
  return transport.request<Task>("create_task", {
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

export function deleteTask({
  id,
  removeWorktree,
  forceWorktree = false,
}: DeleteTaskParams): Promise<void> {
  return transport.request<void>("delete_task", {
    id,
    removeWorktree,
    forceWorktree,
  });
}

export function archiveTask(
  taskId: number,
  forceWorktree: boolean | null = false,
): Promise<Task> {
  return transport.request<Task>("archive_task", { taskId, forceWorktree });
}

export function refreshTaskIssue(id: number): Promise<Task> {
  return transport.request<Task>("refresh_task_issue", { id });
}

export function listTaskSteps(taskId: number): Promise<TaskStep[]> {
  return transport.request<TaskStep[]>("list_task_steps", { taskId });
}

export function listTaskTelemetry(taskId: number): Promise<StepTelemetry[]> {
  return transport.request<StepTelemetry[]>("list_task_telemetry", { taskId });
}

export function getTaskBlackboard(
  taskId: number,
): Promise<TaskBlackboard | null> {
  return transport.request<TaskBlackboard | null>("get_task_blackboard", {
    taskId,
  });
}

export function getTaskExportFilename(taskId: number): Promise<string> {
  return transport.request<string>("get_task_export_filename", { taskId });
}

export function exportTaskExecution(
  taskId: number,
  outputPath: string,
): Promise<void> {
  return transport.request<void>("export_task_execution", {
    taskId,
    outputPath,
  });
}

export function rerunTaskSetup(taskId: number): Promise<TaskStep> {
  return transport.request<TaskStep>("rerun_task_setup", { taskId });
}

export function retryTaskWorkflow(
  taskId: number,
  stepKey: string | null = null,
): Promise<TaskStep[]> {
  return transport.request<TaskStep[]>("retry_task_workflow", {
    taskId,
    stepKey,
  });
}

export function retrySlackNotificationStep(
  taskId: number,
  stepKey: string,
): Promise<TaskStep> {
  return transport.request<TaskStep>("retry_slack_notification_step", {
    taskId,
    stepKey,
  });
}

export function retryIssueUpdateStep(
  taskId: number,
  stepKey: string,
): Promise<TaskStep> {
  return transport.request<TaskStep>("retry_issue_update_step", {
    taskId,
    stepKey,
  });
}

export function getTaskPrDetails(
  projectId: number,
  prUrl: string,
  { forceRefresh = false }: GetTaskPrDetailsOptions = {},
): Promise<PullRequestDetails> {
  const payload = forceRefresh
    ? { projectId, prUrl, forceRefresh: true }
    : { projectId, prUrl };
  return transport.request<PullRequestDetails>("get_task_pr_details", payload);
}

export function getTrackedPrStatuses(): Promise<PrUpdatedEvent[]> {
  return transport.request<PrUpdatedEvent[]>("get_tracked_pr_statuses");
}

export function getTaskPrDiff(
  taskId: number,
  baseRef: string | null = null,
  headRef: string | null = null,
): Promise<string> {
  return transport.request<string>("get_task_pr_diff", {
    taskId,
    baseRef,
    headRef,
  });
}

export function getPrPollStatus(): Promise<PrPollStatusPayload> {
  return transport.request<PrPollStatusPayload>("get_pr_poll_status");
}

export function refreshTrackedPrs(): Promise<void> {
  return transport.request<void>("refresh_tracked_prs");
}
