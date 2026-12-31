import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

import * as tasksApi from "./api.js";
import type { CreateTaskParams } from "./types.js";

beforeEach(() => {
  invokeMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("features/tasks/api.ts", () => {
  const createTaskPayload: CreateTaskParams = {
    projectId: 1,
    issueProvider: "github",
    issueRepo: "org/repo",
    issueKey: "GH-12",
    issueSummary: "Fix bug",
    issueStatus: "open",
    issuePriority: "high",
    issueType: "bug",
    issueAssignee: "alice",
    issueDescription: "Details",
    issueUrl: "https://github.com/org/repo/issues/12",
    worktreeName: "gh-12-fix-bug",
    additionalContext: "Check OAuth timeout",
    workflowId: 3,
    baseBranch: null,
  };

  it.each<
    [
      string,
      () => Promise<unknown>,
      string,
      Record<string, unknown> | CreateTaskParams | undefined,
    ]
  >([
    ["listTasks", () => tasksApi.listTasks(), "list_tasks", undefined],
    [
      "listProjectArchivedTasks",
      () => tasksApi.listProjectArchivedTasks(4),
      "list_project_archived_tasks",
      { projectId: 4 },
    ],
    [
      "createTask",
      () => tasksApi.createTask(createTaskPayload),
      "create_task",
      createTaskPayload,
    ],
    [
      "createTask (null additionalContext)",
      () =>
        tasksApi.createTask({
          ...createTaskPayload,
          additionalContext: undefined,
          baseBranch: undefined,
        }),
      "create_task",
      { ...createTaskPayload, additionalContext: null, baseBranch: null },
    ],
    [
      "createTask (with baseBranch)",
      () =>
        tasksApi.createTask({
          ...createTaskPayload,
          baseBranch: "origin/develop",
        }),
      "create_task",
      { ...createTaskPayload, baseBranch: "origin/develop" },
    ],
    [
      "deleteTask",
      () =>
        tasksApi.deleteTask({
          id: 9,
          removeWorktree: true,
          forceWorktree: true,
        }),
      "delete_task",
      { id: 9, removeWorktree: true, forceWorktree: true },
    ],
    [
      "archiveTask (default)",
      () => tasksApi.archiveTask(9),
      "archive_task",
      { taskId: 9, forceWorktree: false },
    ],
    [
      "archiveTask (force)",
      () => tasksApi.archiveTask(9, true),
      "archive_task",
      { taskId: 9, forceWorktree: true },
    ],
    [
      "refreshTaskIssue",
      () => tasksApi.refreshTaskIssue(9),
      "refresh_task_issue",
      { id: 9 },
    ],
    [
      "listTaskSteps",
      () => tasksApi.listTaskSteps(9),
      "list_task_steps",
      { taskId: 9 },
    ],
    [
      "listTaskTelemetry",
      () => tasksApi.listTaskTelemetry(9),
      "list_task_telemetry",
      { taskId: 9 },
    ],
    [
      "getTaskBlackboard",
      () => tasksApi.getTaskBlackboard(9),
      "get_task_blackboard",
      { taskId: 9 },
    ],
    [
      "getTaskExportFilename",
      () => tasksApi.getTaskExportFilename(9),
      "get_task_export_filename",
      { taskId: 9 },
    ],
    [
      "exportTaskExecution",
      () => tasksApi.exportTaskExecution(9, "/tmp/export.json"),
      "export_task_execution",
      { taskId: 9, outputPath: "/tmp/export.json" },
    ],
    [
      "rerunTaskSetup",
      () => tasksApi.rerunTaskSetup(9),
      "rerun_task_setup",
      { taskId: 9 },
    ],
    [
      "retryTaskWorkflow (default)",
      () => tasksApi.retryTaskWorkflow(9),
      "retry_task_workflow",
      { taskId: 9, stepKey: null },
    ],
    [
      "retryTaskWorkflow (step)",
      () => tasksApi.retryTaskWorkflow(9, "step_2"),
      "retry_task_workflow",
      { taskId: 9, stepKey: "step_2" },
    ],
    [
      "retrySlackNotificationStep",
      () => tasksApi.retrySlackNotificationStep(9, "step_2"),
      "retry_slack_notification_step",
      { taskId: 9, stepKey: "step_2" },
    ],
    [
      "retryIssueUpdateStep",
      () => tasksApi.retryIssueUpdateStep(9, "step_2"),
      "retry_issue_update_step",
      { taskId: 9, stepKey: "step_2" },
    ],
    [
      "getTaskPrDetails",
      () => tasksApi.getTaskPrDetails(1, "https://github.com/org/repo/pull/5"),
      "get_task_pr_details",
      { projectId: 1, prUrl: "https://github.com/org/repo/pull/5" },
    ],
    [
      "getTaskPrDetails (forceRefresh)",
      () =>
        tasksApi.getTaskPrDetails(1, "https://github.com/org/repo/pull/5", {
          forceRefresh: true,
        }),
      "get_task_pr_details",
      {
        projectId: 1,
        prUrl: "https://github.com/org/repo/pull/5",
        forceRefresh: true,
      },
    ],
    [
      "getTrackedPrStatuses",
      () => tasksApi.getTrackedPrStatuses(),
      "get_tracked_pr_statuses",
      undefined,
    ],
    [
      "getTaskPrDiff",
      () => tasksApi.getTaskPrDiff(4, "main", "feat/x"),
      "get_task_pr_diff",
      { taskId: 4, baseRef: "main", headRef: "feat/x" },
    ],
    [
      "getPrPollStatus",
      () => tasksApi.getPrPollStatus(),
      "get_pr_poll_status",
      undefined,
    ],
    [
      "refreshTrackedPrs",
      () => tasksApi.refreshTrackedPrs(),
      "refresh_tracked_prs",
      undefined,
    ],
  ])("%s invokes %s with exact args", async (_label, callFn, cmd, args) => {
    const sentinel = { ok: cmd };
    invokeMock.mockResolvedValueOnce(sentinel);

    const res = await callFn();
    expect(res).toBe(sentinel);
    expect(invokeMock).toHaveBeenCalledTimes(1);

    if (args === undefined) {
      expect(invokeMock.mock.calls[0]).toHaveLength(1);
      expect(invokeMock).toHaveBeenCalledWith(cmd);
    } else {
      expect(invokeMock).toHaveBeenCalledWith(cmd, args);
    }
  });

  it("does not expose legacy triggerManualSubWorkflow endpoint", () => {
    expect("triggerManualSubWorkflow" in tasksApi).toBe(false);
  });
});
