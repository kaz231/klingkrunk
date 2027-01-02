import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";
import type { Project } from "$lib/features/projects";
import type { Task, TaskStep } from "../types.js";

const tasksApiMock = vi.hoisted(() => ({
  archiveTask: vi.fn(),
  exportTaskExecution: vi.fn(),
  getPrPollStatus: vi.fn(),
  getTaskBlackboard: vi.fn(),
  getTaskExportFilename: vi.fn(),
  getTaskPrDetails: vi.fn(),
  getTrackedPrStatuses: vi.fn(),
  listTasks: vi.fn(),
  listTaskSteps: vi.fn(),
  listTaskTelemetry: vi.fn(),
  refreshTaskIssue: vi.fn(),
  refreshTrackedPrs: vi.fn(),
  rerunTaskSetup: vi.fn(),
  retrySlackNotificationStep: vi.fn(),
  retryTaskWorkflow: vi.fn(),
}));

const eventsApiMock = vi.hoisted(() => {
  const handlers = new Map<
    string,
    (
      payload: unknown,
      event: { event: string; id: number; payload: unknown },
    ) => void
  >();
  const unsubs: Array<ReturnType<typeof vi.fn>> = [];
  const register = (name: string) =>
    vi.fn((handler: (payload: unknown, event: unknown) => void) => {
      handlers.set(name, handler);
      const unsub = vi.fn(() => {
        if (handlers.get(name) === handler) {
          handlers.delete(name);
        }
      });
      unsubs.push(unsub);
      return unsub;
    });

  return {
    handlers,
    unsubs,
    onOpenTaskPr: register("open-task-pr"),
    onOpenTaskWorkflow: register("open-task-workflow"),
    onPrPollStatus: register("pr-poll-status"),
    onPrUpdated: register("pr-updated"),
    onTaskAgentTerminal: register("task-agent-terminal"),
    onTaskCreated: register("task-created"),
    onTaskPrUpdated: register("task-pr-updated"),
    onTaskStepLog: register("task-step-log"),
    onTaskStepUpdated: register("task-step-updated"),
    onTaskTelemetryUpdated: register("task-telemetry-updated"),
    emit(name: string, payload: unknown) {
      handlers.get(name)?.(payload, { event: name, id: 1, payload });
    },
    reset() {
      handlers.clear();
      unsubs.length = 0;
    },
  };
});

vi.mock("../api.js", () => tasksApiMock);
vi.mock("../subscriptions.js", () => ({
  onOpenTaskPr: eventsApiMock.onOpenTaskPr,
  onOpenTaskWorkflow: eventsApiMock.onOpenTaskWorkflow,
  onPrPollStatus: eventsApiMock.onPrPollStatus,
  onPrUpdated: eventsApiMock.onPrUpdated,
  onTaskAgentTerminal: eventsApiMock.onTaskAgentTerminal,
  onTaskCreated: eventsApiMock.onTaskCreated,
  onTaskPrUpdated: eventsApiMock.onTaskPrUpdated,
  onTaskStepLog: eventsApiMock.onTaskStepLog,
  onTaskStepUpdated: eventsApiMock.onTaskStepUpdated,
  onTaskTelemetryUpdated: eventsApiMock.onTaskTelemetryUpdated,
}));

import { PR_POLL_STATUS } from "../prStatus.js";
import { createTasksStore } from "./tasksStore.svelte.js";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 1,
    project_id: 10,
    project_name: "KlingKrunk",
    project_path: "/tmp/repo",
    issue_provider: "jira",
    issue_repo: null,
    issue_key: "SF-1",
    issue_summary: "Fix perf",
    issue_status: null,
    issue_priority: null,
    issue_type: null,
    issue_assignee: null,
    issue_description: "",
    issue_url: null,
    worktree_name: "sf-1",
    worktree_path: "/tmp/wt-1",
    additional_context: null,
    pr_url: "https://github.com/org/repo/pull/1",
    archived_at: null,
    updated_at: "2026-11-28T10:00:00Z",
    created_at: "2026-11-28T10:00:00Z",
    has_in_progress_step: true,
    ...overrides,
  };
}

function makeStep(
  overrides: Omit<Partial<TaskStep>, "logs"> & { logs?: string | null } = {},
): TaskStep {
  return {
    id: 100,
    task_id: 1,
    step_key: "step_1",
    step_type: "ai_agent",
    title: "Agent",
    status: "in_progress",
    subtitle: null,
    config_json: null,
    started_at: null,
    completed_at: null,
    created_at: "2026-11-28T10:00:00Z",
    ...overrides,
    logs: (overrides.logs === undefined ? "init\n" : overrides.logs) as string,
  };
}

function installManualRaf() {
  let nextId = 1;
  const queue = new Map<number, FrameRequestCallback>();
  const rafSpy = vi
    .spyOn(window, "requestAnimationFrame")
    .mockImplementation((cb) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    });
  const cafSpy = vi
    .spyOn(window, "cancelAnimationFrame")
    .mockImplementation((id) => {
      queue.delete(id);
    });
  return {
    rafSpy,
    cafSpy,
    pendingCount: () => queue.size,
    flushAll() {
      for (const [id, cb] of Array.from(queue.entries())) {
        queue.delete(id);
        cb(16);
      }
    },
  };
}

function deferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("tasksStore", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    eventsApiMock.reset();
    tasksApiMock.listTasks.mockResolvedValue([]);
    tasksApiMock.listTaskSteps.mockResolvedValue([]);
    tasksApiMock.listTaskTelemetry.mockResolvedValue([]);
    tasksApiMock.getTaskBlackboard.mockResolvedValue(null);
    tasksApiMock.getPrPollStatus.mockResolvedValue({
      status: "idle",
      completed: 0,
      total: 0,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    tasksApiMock.getTaskPrDetails.mockResolvedValue({
      number: 1,
      state: "open",
    });
    tasksApiMock.getTrackedPrStatuses.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("initializes selected task effects once, runs git poll <= 1 across 60 log events, and disposes cleanly", async () => {
    const raf = installManualRaf();
    const task = makeTask();
    const step = makeStep();
    tasksApiMock.listTasks.mockResolvedValue([task]);
    tasksApiMock.listTaskSteps.mockResolvedValue([step]);

    const onRefreshTaskGitInfo = vi.fn();
    const onLoadProjects = vi
      .fn()
      .mockResolvedValue([{ id: 10 } as unknown as Project]);
    const onRefreshProjectsMeta = vi.fn().mockResolvedValue(undefined);

    const store = createTasksStore({
      onLoadProjects,
      onRefreshProjectsMeta,
      onRefreshTaskGitInfo,
    });

    const dispose = store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTask?.id).toBe(1);
      expect(store.selectedTaskSteps).toHaveLength(1);
      expect(tasksApiMock.getTaskPrDetails).toHaveBeenCalledTimes(1);
    });
    expect(onRefreshTaskGitInfo).toHaveBeenCalledTimes(1);
    expect(onRefreshProjectsMeta).toHaveBeenCalledWith([{ id: 10 }]);

    for (let i = 0; i < 60; i += 1) {
      eventsApiMock.emit("task-step-log", {
        task_id: 1,
        step_key: "step_1",
        chunk: `line-${i}\n`,
      });
    }
    raf.flushAll();
    eventsApiMock.emit("pr-updated", {
      task_id: 1,
      pr_state: "open",
      draft: false,
      merged: false,
    });
    eventsApiMock.emit("task-step-updated", {
      task_id: 1,
      step: { ...step, status: "completed", logs: `${step.logs}done\n` },
    });
    flushSync();

    expect(onRefreshTaskGitInfo).toHaveBeenCalledTimes(1);

    // Window focus triggers refresh while active, stops after dispose
    window.dispatchEvent(new Event("focus"));
    expect(onRefreshTaskGitInfo).toHaveBeenCalledTimes(2);

    dispose();
    expect(eventsApiMock.unsubs).toHaveLength(10);
    for (const unsub of eventsApiMock.unsubs) {
      expect(unsub).toHaveBeenCalledTimes(1);
    }

    window.dispatchEvent(new Event("focus"));
    expect(onRefreshTaskGitInfo).toHaveBeenCalledTimes(2);
  });

  it("batches step logs into one rAF and flushes selectively before task-step-updated", async () => {
    const raf = installManualRaf();
    const task1 = makeTask({ id: 1, pr_url: null });
    const task2 = makeTask({ id: 2, pr_url: null });
    tasksApiMock.listTasks.mockResolvedValue([task1, task2]);
    tasksApiMock.listTaskSteps.mockImplementation(async (id: number) =>
      id === 1
        ? [
            makeStep({ task_id: 1, step_key: "s1", logs: "a\n" }),
            makeStep({ task_id: 1, step_key: "s2", logs: "b\n" }),
          ]
        : [makeStep({ task_id: 2, step_key: "s1", logs: "c\n" })],
    );

    const store = createTasksStore();
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskSteps).toHaveLength(2);
    });
    await store.loadTaskSteps(2);

    // Ignores empty chunk and unknown task
    eventsApiMock.emit("task-step-log", {
      task_id: 1,
      step_key: "s1",
      chunk: "",
    });
    eventsApiMock.emit("task-step-log", {
      task_id: 999,
      step_key: "s1",
      chunk: "nope",
    });
    expect(raf.rafSpy).not.toHaveBeenCalled();

    for (let i = 0; i < 50; i += 1) {
      eventsApiMock.emit("task-step-log", {
        task_id: 1,
        step_key: "s1",
        chunk: `c-${i}\n`,
      });
    }
    expect(raf.rafSpy).toHaveBeenCalledTimes(1);
    expect(store.stepsByTask[1][0].logs).toBe("a\n");

    raf.flushAll();
    expect(store.stepsByTask[1][0].logs).toContain("c-0\nc-1\n");
    expect(store.stepsByTask[1][0].logs).toContain("c-49\n");

    // Buffer logs for both (1, s1) and (1, s2), then selectively update (1, s1)
    eventsApiMock.emit("task-step-log", {
      task_id: 1,
      step_key: "s1",
      chunk: "tail-1\n",
    });
    eventsApiMock.emit("task-step-log", {
      task_id: 1,
      step_key: "s2",
      chunk: "other-step\n",
    });
    expect(raf.pendingCount()).toBe(1);

    eventsApiMock.emit("task-step-updated", {
      task_id: 1,
      step: makeStep({
        task_id: 1,
        step_key: "s1",
        status: "completed",
        logs: "",
      }),
    });
    // Preserves flushed logs when non-reset status has empty logs, leaves s2 buffered
    expect(store.stepsByTask[1][0].logs).toContain("tail-1\n");
    expect(store.stepsByTask[1][1].logs).toBe("b\n");
    expect(raf.pendingCount()).toBe(1);

    // Completing s2 empties pendingStepLogs and cancels rAF
    eventsApiMock.emit("task-step-updated", {
      task_id: 1,
      step: makeStep({
        task_id: 1,
        step_key: "s2",
        status: "completed",
        logs: "",
      }),
    });
    expect(store.stepsByTask[1][1].logs).toBe("b\nother-step\n");
    expect(raf.cafSpy).toHaveBeenCalled();
    expect(raf.pendingCount()).toBe(0);

    // Reset status (pending/in_progress) clears old logs when step.logs is ""
    eventsApiMock.emit("task-step-updated", {
      task_id: 1,
      step: makeStep({
        task_id: 1,
        step_key: "s1",
        status: "in_progress",
        logs: "",
      }),
    });
    expect(store.stepsByTask[1][0].logs).toBe("");

    // Dispose cancels any pending rAF and clears buffered chunks
    eventsApiMock.emit("task-step-log", {
      task_id: 2,
      step_key: "s1",
      chunk: "orphan\n",
    });
    expect(raf.pendingCount()).toBe(1);
    store.dispose();
    expect(raf.pendingCount()).toBe(0);
  });

  it("handles PR events, telemetry, terminal routing, and archive/retry/delete flows", async () => {
    const raf = installManualRaf();
    const task1 = makeTask({ id: 1, pr_url: null });
    const task2 = makeTask({
      id: 2,
      pr_url: "https://github.com/org/repo/pull/2",
      has_in_progress_step: false,
    });
    tasksApiMock.listTasks.mockResolvedValue([task1, task2]);
    tasksApiMock.listTaskSteps.mockImplementation(async (id: number) =>
      id === 1
        ? [makeStep({ task_id: 1, step_key: "setup", status: "failed" })]
        : [makeStep({ task_id: 2, step_key: "setup", status: "completed" })],
    );
    tasksApiMock.listTaskTelemetry.mockResolvedValue([
      { task_id: 1, step_key: "setup", cost_usd: 0.25 },
    ]);

    const onClearTaskTabs = vi.fn();
    const onClearTaskGitInfo = vi.fn();
    const onTaskAgentTerminal = vi.fn();
    const onOpenTaskView = vi.fn();
    const onOpenSidebar = vi.fn();
    const onCloseSidebar = vi.fn();

    const store = createTasksStore({
      onClearTaskTabs,
      onClearTaskGitInfo,
      onTaskAgentTerminal,
      onOpenTaskView,
      onOpenSidebar,
      onCloseSidebar,
    });
    store.init();

    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskSteps).toHaveLength(1);
    });

    // Derived inProgressTaskIds prefers loaded steps over has_in_progress_step
    expect(store.inProgressTaskIds.has(1)).toBe(false);
    expect(store.inProgressTaskIds.has(2)).toBe(false);

    // Telemetry event
    eventsApiMock.emit("task-telemetry-updated", {
      task_id: 1,
      step_key: "setup",
      cost_usd: 0.5,
    });
    expect(store.selectedTaskTelemetryByStep.setup.cost_usd).toBe(0.5);

    // Agent terminal event forwards task object
    eventsApiMock.emit("task-agent-terminal", {
      task_id: 1,
      terminal_id: "t-1",
      title: "Agent",
    });
    expect(onTaskAgentTerminal).toHaveBeenCalledWith(
      { task_id: 1, terminal_id: "t-1", title: "Agent" },
      expect.objectContaining({ id: 1 }),
    );

    // task-pr-updated updates task.pr_url and loads PR details for selected task
    eventsApiMock.emit("task-pr-updated", {
      taskId: 1,
      prUrl: "https://github.com/org/repo/pull/99",
    });
    await vi.waitFor(() => {
      expect(tasksApiMock.getTaskPrDetails).toHaveBeenCalledWith(
        10,
        "https://github.com/org/repo/pull/99",
      );
      expect(store.prDetailsByTask[1]?.state).toBe("open");
    });

    // pr-updated patches selected task PR state
    eventsApiMock.emit("pr-updated", {
      task_id: 1,
      pr_state: "merged",
      merged: true,
      draft: false,
    });
    expect(store.prDetailsByTask[1].state).toBe("merged");

    // open-task-pr switches view, selects task 2, and opens PR sidebar
    eventsApiMock.emit("open-task-pr", { taskId: 2 });
    expect(onOpenTaskView).toHaveBeenCalled();
    expect(store.selectedTaskId).toBe(2);
    expect(onOpenSidebar).toHaveBeenCalledWith({ type: "pr" });

    // open-task-workflow switches view and selects task 1 without opening PR sidebar
    onOpenTaskView.mockClear();
    onOpenSidebar.mockClear();
    eventsApiMock.emit("open-task-workflow", { taskId: 1 });
    expect(onOpenTaskView).toHaveBeenCalledTimes(1);
    expect(store.selectedTaskId).toBe(1);
    expect(onOpenSidebar).not.toHaveBeenCalled();

    // open-task-workflow ignores invalid or unknown taskIds without navigating
    onOpenTaskView.mockClear();
    const workflowWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});
    eventsApiMock.emit("open-task-workflow", { taskId: 0 });
    eventsApiMock.emit("open-task-workflow", { taskId: -5 });
    eventsApiMock.emit("open-task-workflow", { taskId: 999 });
    eventsApiMock.emit("open-task-workflow", {});
    expect(store.selectedTaskId).toBe(1);
    expect(onOpenTaskView).not.toHaveBeenCalled();
    expect(onOpenSidebar).not.toHaveBeenCalled();
    expect(workflowWarnSpy).toHaveBeenCalledTimes(4);
    workflowWarnSpy.mockRestore();

    // pr-updated on non-selected task updates its cached PR details without deleting them
    eventsApiMock.emit("pr-updated", {
      task_id: 1,
      pr_state: "closed",
      merged: false,
      draft: false,
    });
    expect(store.prDetailsByTask[1]?.state).toBe("closed");

    // pr-poll-status updates footer status
    eventsApiMock.emit("pr-poll-status", {
      status: "rate_limited",
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: 999999,
    });
    expect(store.prPollStatus.status).toBe("rate_limited");

    // pr-poll-status offline -> refreshTrackedPrs -> recovery
    eventsApiMock.emit("pr-poll-status", {
      status: PR_POLL_STATUS.OFFLINE,
      completed: 0,
      total: 2,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    expect(store.prPollStatus.status).toBe(PR_POLL_STATUS.OFFLINE);

    tasksApiMock.refreshTrackedPrs.mockResolvedValueOnce(undefined);
    await store.refreshTrackedPrs();
    expect(tasksApiMock.refreshTrackedPrs).toHaveBeenCalledTimes(1);

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    tasksApiMock.refreshTrackedPrs.mockRejectedValueOnce(
      new Error("poller unavailable"),
    );
    await expect(store.refreshTrackedPrs()).resolves.toBeUndefined();
    expect(warnSpy).toHaveBeenCalledWith(
      "Failed to refresh tracked PRs",
      expect.objectContaining({
        origin_error: "poller unavailable",
        stack_trace: expect.any(String),
      }),
    );
    warnSpy.mockRestore();

    eventsApiMock.emit("pr-poll-status", {
      status: PR_POLL_STATUS.IDLE,
      completed: 2,
      total: 2,
      lastPolledAtMs: 1_000_500,
      rateLimitedUntilMs: null,
    });
    expect(store.prPollStatus.status).toBe(PR_POLL_STATUS.IDLE);

    // Rerun setup and retry workflow clear pending logs & reset telemetry
    store.selectTask(1);
    flushSync();
    eventsApiMock.emit("task-step-log", {
      task_id: 1,
      step_key: "setup",
      chunk: "stale\n",
    });
    tasksApiMock.rerunTaskSetup.mockResolvedValueOnce(
      makeStep({
        task_id: 1,
        step_key: "setup",
        status: "in_progress",
        logs: "",
      }),
    );
    await store.handleRerunSetup(store.selectedTask);
    expect(raf.pendingCount()).toBe(0);
    expect(onOpenSidebar).toHaveBeenLastCalledWith({
      type: "logs",
      stepKey: "setup",
    });

    tasksApiMock.retryTaskWorkflow.mockResolvedValueOnce([
      makeStep({ task_id: 1, step_key: "setup", status: "pending", logs: "" }),
    ]);
    await store.handleRetryWorkflow(store.selectedTask, "setup");
    expect(store.selectedTaskTelemetryByStep.setup).toBeUndefined();

    // Archive failure prompts force dialog; force failure sets errorMsg; success clears tabs/git
    tasksApiMock.archiveTask.mockRejectedValueOnce("dirty worktree");
    await store.handleArchiveTask(store.selectedTask, false);
    expect(store.archiveForcePrompt).toEqual({
      task: expect.objectContaining({ id: 1 }),
      error: "dirty worktree",
    });

    tasksApiMock.archiveTask.mockRejectedValueOnce("force failed");
    await store.handleArchiveTask(store.selectedTask, true);
    expect(store.archiveForcePrompt).toBeNull();
    expect(store.errorMsg).toBe("force failed");

    tasksApiMock.archiveTask.mockResolvedValueOnce({
      ...task1,
      archived_at: "2026-11-28T12:00:00Z",
    });
    await store.handleArchiveTask(store.selectedTask, true);
    expect(onClearTaskTabs).toHaveBeenCalledWith(1, { resetActive: true });
    expect(onClearTaskGitInfo).toHaveBeenCalledWith(1);

    // Delete active task shifts selection and closes sidebar
    store.handleTaskDeleted({ id: 1 } as Task);
    expect(store.selectedTaskId).toBe(2);
    expect(onCloseSidebar).toHaveBeenCalled();

    store.dispose();
  });

  it("resets logs on pending/in_progress task-step-updated even when step.logs is null", async () => {
    installManualRaf();
    const task = makeTask({ id: 1, pr_url: null });
    tasksApiMock.listTasks.mockResolvedValue([task]);
    tasksApiMock.listTaskSteps.mockResolvedValue([
      makeStep({
        task_id: 1,
        step_key: "s1",
        status: "completed",
        logs: "keep1\n",
      }),
    ]);

    const store = createTasksStore();
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.stepsByTask[1]).toHaveLength(1);
    });

    eventsApiMock.emit("task-step-log", {
      task_id: 1,
      step_key: "s1",
      chunk: "keep2\n",
    });
    eventsApiMock.emit("task-step-updated", {
      task_id: 1,
      step: makeStep({
        task_id: 1,
        step_key: "s1",
        status: "completed",
        logs: null,
      }),
    });
    expect(store.stepsByTask[1][0].logs).toBe("keep1\nkeep2\n");

    eventsApiMock.emit("task-step-updated", {
      task_id: 1,
      step: makeStep({
        task_id: 1,
        step_key: "s1",
        status: "pending",
        logs: null,
      }),
    });
    expect(store.stepsByTask[1][0].logs).toBe("");

    eventsApiMock.emit("task-step-updated", {
      task_id: 1,
      step: makeStep({
        task_id: 1,
        step_key: "s1",
        status: "completed",
        logs: "after\n",
      }),
    });
    eventsApiMock.emit("task-step-updated", {
      task_id: 1,
      step: makeStep({
        task_id: 1,
        step_key: "s1",
        status: "in_progress",
        logs: null,
      }),
    });
    expect(store.stepsByTask[1][0].logs).toBe("");

    store.dispose();
  });

  it("blocks post-dispose async state mutations and stale init() overwrites", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    // 1) loadInitialData resolve & reject after dispose
    const listDef1 = deferred<Task[]>();
    const pollDef1 = deferred();
    const onRefreshProjectsMeta = vi.fn();
    tasksApiMock.listTasks.mockReturnValueOnce(listDef1.promise);
    tasksApiMock.getPrPollStatus.mockReturnValueOnce(pollDef1.promise);

    const store1 = createTasksStore({ onRefreshProjectsMeta });
    store1.init();
    store1.dispose();

    listDef1.resolve([makeTask({ id: 1 })]);
    pollDef1.resolve({ status: "polling", completed: 1, total: 1 });
    await Promise.resolve();
    await Promise.resolve();

    expect(store1.tasks).toEqual([]);
    expect(store1.selectedTaskId).toBeNull();
    expect(store1.prPollStatus.status).toBe("idle");
    expect(onRefreshProjectsMeta).not.toHaveBeenCalled();

    const listDefErr = deferred<Task[]>();
    tasksApiMock.listTasks.mockReturnValueOnce(listDefErr.promise);
    tasksApiMock.getPrPollStatus.mockResolvedValueOnce({ status: "idle" });
    const storeErr = createTasksStore();
    storeErr.init();
    storeErr.dispose();

    listDefErr.reject(new Error("tasks boom"));
    await Promise.resolve();
    await Promise.resolve();
    expect(storeErr.errorMsg).toBe("");

    // 2) loadTaskSteps & loadTaskPrDetails resolve/reject after dispose
    const stepsDef = deferred<TaskStep[]>();
    const telDef = deferred();
    const prDef = deferred();
    tasksApiMock.listTaskSteps.mockReturnValueOnce(stepsDef.promise);
    tasksApiMock.listTaskTelemetry.mockReturnValueOnce(telDef.promise);
    tasksApiMock.getTaskPrDetails.mockReturnValueOnce(prDef.promise);

    const store2 = createTasksStore();
    const stepsPromise = store2.loadTaskSteps(1);
    const prPromise = store2.loadTaskPrDetails(makeTask({ id: 1 }));
    store2.dispose();

    stepsDef.resolve([makeStep({ task_id: 1 })]);
    telDef.resolve([{ step_key: "step_1", cost_usd: 1 }]);
    prDef.resolve({ number: 1, state: "open" });
    await Promise.all([stepsPromise, prPromise]);

    expect(store2.stepsByTask).toEqual({});
    expect(store2.telemetryByTask).toEqual({});
    expect(store2.prDetailsByTask).toEqual({});
    expect(store2.prLoadingByTask).toEqual({ 1: true });
    expect(store2.prErrorByTask).toEqual({ 1: null });

    const prErrDef = deferred();
    tasksApiMock.getTaskPrDetails.mockReturnValueOnce(prErrDef.promise);
    const store2Err = createTasksStore();
    const prErrPromise = store2Err.loadTaskPrDetails(makeTask({ id: 2 }));
    store2Err.dispose();
    prErrDef.reject(new Error("pr boom"));
    await prErrPromise;
    expect(store2Err.prErrorByTask).toEqual({ 2: null });

    // 3) init() -> dispose() -> init() out-of-order listTasks preserves newer cycle
    const oldListDef = deferred<Task[]>();
    const newListDef = deferred<Task[]>();
    const onRefreshMeta3 = vi.fn();
    tasksApiMock.listTasks
      .mockReturnValueOnce(oldListDef.promise)
      .mockReturnValueOnce(newListDef.promise);
    tasksApiMock.listTaskSteps.mockResolvedValue([]);
    tasksApiMock.listTaskTelemetry.mockResolvedValue([]);
    tasksApiMock.getTaskBlackboard.mockResolvedValue(null);
    tasksApiMock.getTaskPrDetails.mockResolvedValue({
      number: 2,
      state: "open",
    });

    const store3 = createTasksStore({ onRefreshProjectsMeta: onRefreshMeta3 });
    store3.init();
    store3.dispose();
    store3.init();

    newListDef.resolve([makeTask({ id: 2, pr_url: null })]);
    await vi.waitFor(() => {
      expect(store3.tasks.map((t) => t.id)).toEqual([2]);
      expect(store3.loading).toBe(false);
    });

    oldListDef.resolve([makeTask({ id: 1, pr_url: null })]);
    await Promise.resolve();
    await Promise.resolve();
    expect(store3.tasks.map((t) => t.id)).toEqual([2]);
    expect(store3.selectedTaskId).toBe(2);
    expect(onRefreshMeta3).toHaveBeenCalledTimes(1);

    // 4) Out-of-order concurrent loadTaskSteps / loadTaskPrDetails for same taskId
    const s1 = deferred<TaskStep[]>();
    const s2 = deferred<TaskStep[]>();
    tasksApiMock.listTaskSteps
      .mockReturnValueOnce(s1.promise)
      .mockReturnValueOnce(s2.promise);
    tasksApiMock.listTaskTelemetry.mockResolvedValue([]);
    const pS1 = store3.loadTaskSteps(2);
    const pS2 = store3.loadTaskSteps(2);
    s2.resolve([makeStep({ task_id: 2, step_key: "new_step" })]);
    await pS2;
    s1.resolve([makeStep({ task_id: 2, step_key: "old_step" })]);
    await pS1;
    expect(store3.stepsByTask[2].map((s) => s.step_key)).toEqual(["new_step"]);

    const pr1 = deferred();
    const pr2 = deferred();
    tasksApiMock.getTaskPrDetails
      .mockReturnValueOnce(pr1.promise)
      .mockReturnValueOnce(pr2.promise);
    const taskWithPr = makeTask({ id: 2 });
    const pPr1 = store3.loadTaskPrDetails(taskWithPr);
    const pPr2 = store3.loadTaskPrDetails(taskWithPr);
    pr1.resolve({ number: 100, state: "closed" });
    await pPr1;
    // Stale first response must not clear loading or write stale details while newer call is pending
    expect(store3.prLoadingByTask[2]).toBe(true);
    expect(store3.prDetailsByTask[2]).toBeUndefined();

    pr2.resolve({ number: 200, state: "open" });
    await pPr2;
    expect(store3.prLoadingByTask[2]).toBe(false);
    expect(store3.prDetailsByTask[2]).toEqual({ number: 200, state: "open" });

    store3.dispose();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("resets transient in-flight locks on init() after dispose() and blocks post-dispose synchronous mutators", async () => {
    const task = makeTask({
      id: 1,
      pr_url: "https://github.com/org/repo/pull/1",
    });
    tasksApiMock.listTasks.mockResolvedValue([task]);
    tasksApiMock.listTaskSteps.mockResolvedValue([]);
    tasksApiMock.listTaskTelemetry.mockResolvedValue([]);
    tasksApiMock.getTaskBlackboard.mockResolvedValue(null);

    const pr1 = deferred();
    const pr2 = deferred();
    const archive1 = deferred();
    const archive2 = deferred();
    const rerun1 = deferred();
    const rerun2 = deferred();
    const retry1 = deferred();
    const retry2 = deferred();
    const jira1 = deferred();
    const jira2 = deferred();

    tasksApiMock.getTaskPrDetails
      .mockReturnValueOnce(pr1.promise)
      .mockReturnValueOnce(pr2.promise);
    tasksApiMock.archiveTask
      .mockReturnValueOnce(archive1.promise)
      .mockReturnValueOnce(archive2.promise);
    tasksApiMock.rerunTaskSetup
      .mockReturnValueOnce(rerun1.promise)
      .mockReturnValueOnce(rerun2.promise);
    tasksApiMock.retryTaskWorkflow
      .mockReturnValueOnce(retry2.promise)
      .mockReturnValueOnce(retry1.promise);
    tasksApiMock.refreshTaskIssue
      .mockReturnValueOnce(jira1.promise)
      .mockReturnValueOnce(jira2.promise);

    const onOpenTaskView = vi.fn();
    const onClearTaskTabs = vi.fn();
    const onCloseSidebar = vi.fn();
    const store = createTasksStore({
      onOpenTaskView,
      onClearTaskTabs,
      onCloseSidebar,
    });

    // Cycle 1: start operations while pending, then dispose mid-flight
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(tasksApiMock.getTaskPrDetails).toHaveBeenCalledTimes(1);
    });
    expect(store.prLoadingByTask[1]).toBe(true);

    const pArch1 = store.handleArchiveTask(task, false);
    const pRerun1 = store.handleRerunSetup(task);
    const pJira1 = store.handleRefreshTaskIssue(task);
    expect(store.archivingTaskId).toBe(1);
    expect(store.rerunningSetup).toBe(true);
    expect(store.refreshingJira).toBe(true);

    store.dispose();

    // Post-dispose synchronous mutators must be no-ops
    store.setErrorMsg("post-dispose error");
    store.selectTask(999);
    store.handleTaskCreated(makeTask({ id: 99 }));
    store.handleTaskDeleted({ id: 1 } as Task);
    expect(store.errorMsg).toBe("");
    expect(store.selectedTaskId).toBe(1);
    expect(store.tasks.map((t) => t.id)).toEqual([1]);
    expect(onOpenTaskView).not.toHaveBeenCalled();
    expect(onClearTaskTabs).not.toHaveBeenCalled();
    expect(onCloseSidebar).not.toHaveBeenCalled();

    // Cycle 2: init() resets abandoned transient lock/loading flags
    store.init();
    expect(store.prLoadingByTask).toEqual({});
    expect(store.archivingTaskId).toBeNull();
    expect(store.rerunningSetup).toBe(false);
    expect(store.refreshingJira).toBe(false);

    // Cycle 2 triggers getTaskPrDetails again cleanly
    await vi.waitFor(() => {
      flushSync();
      expect(tasksApiMock.getTaskPrDetails).toHaveBeenCalledTimes(2);
    });

    // Resolve epoch-1 calls while Cycle 2 is active — must not clear Cycle 2 state or mutate tasks
    pr1.resolve({ number: 1, state: "closed" });
    archive1.reject(new Error("epoch 1 archive error"));
    rerun1.reject(new Error("epoch 1 rerun error"));
    jira1.reject(new Error("epoch 1 jira error"));
    await Promise.all([pArch1, pRerun1, pJira1]);
    expect(store.prLoadingByTask[1]).toBe(true);
    expect(store.errorMsg).toBe("");

    // Cycle 2 operations succeed without deadlock
    pr2.resolve({ number: 2, state: "open" });
    await vi.waitFor(() => {
      expect(store.prLoadingByTask[1]).toBe(false);
      expect(store.prDetailsByTask[1]).toEqual({ number: 2, state: "open" });
    });

    const pRerun2 = store.handleRerunSetup(task);
    rerun2.resolve(
      makeStep({ task_id: 1, step_key: "setup", status: "in_progress" }),
    );
    await pRerun2;
    expect(tasksApiMock.rerunTaskSetup).toHaveBeenCalledTimes(2);
    expect(store.rerunningSetup).toBe(false);

    const pRetry2 = store.handleRetryWorkflow(task, "setup");
    retry2.resolve([]);
    await pRetry2;
    expect(tasksApiMock.retryTaskWorkflow).toHaveBeenCalledTimes(1);
    expect(store.rerunningSetup).toBe(false);

    const pJira2 = store.handleRefreshTaskIssue(task);
    jira2.resolve({ ...task, issue_summary: "Updated" });
    await pJira2;
    expect(tasksApiMock.refreshTaskIssue).toHaveBeenCalledTimes(2);
    expect(store.refreshingJira).toBe(false);
    expect(store.selectedTask?.issue_summary).toBe("Updated");

    const pArch2 = store.handleArchiveTask(task, false);
    archive2.resolve({ ...task, archived_at: "2026-11-28T15:00:00Z" });
    await pArch2;
    expect(tasksApiMock.archiveTask).toHaveBeenCalledTimes(2);
    expect(store.archivingTaskId).toBeNull();

    // Test dismissArchiveForcePrompt post-dispose guard and retryTaskWorkflow lock reset across dispose -> init
    tasksApiMock.archiveTask.mockRejectedValueOnce("dirty worktree");
    await store.handleArchiveTask(task, false);
    expect(store.archiveForcePrompt).not.toBeNull();

    const pRetry1 = store.handleRetryWorkflow(task, "setup");
    expect(store.rerunningSetup).toBe(true);
    store.dispose();
    store.dismissArchiveForcePrompt();
    expect(store.archiveForcePrompt).not.toBeNull();
    store.init();
    expect(store.rerunningSetup).toBe(false);
    store.dismissArchiveForcePrompt();
    expect(store.archiveForcePrompt).toBeNull();
    retry1.reject(new Error("epoch 2 retry aborted"));
    await pRetry1;

    store.dispose();
  });

  it("handleTaskDeleted invalidates in-flight loadTaskSteps and loadTaskPrDetails and cleans per-task state", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const raf = installManualRaf();
    const task1 = makeTask({
      id: 1,
      pr_url: "https://github.com/org/repo/pull/1",
    });
    const task2 = makeTask({
      id: 2,
      pr_url: "https://github.com/org/repo/pull/2",
    });

    tasksApiMock.listTasks.mockResolvedValue([task1, task2]);
    const steps1Def = deferred<TaskStep[]>();
    const tel1Def = deferred();
    const pr1Def = deferred();
    tasksApiMock.listTaskSteps.mockImplementation((id: number) =>
      id === 1 ? steps1Def.promise : Promise.resolve([]),
    );
    tasksApiMock.listTaskTelemetry.mockImplementation((id: number) =>
      id === 1 ? tel1Def.promise : Promise.resolve([]),
    );
    tasksApiMock.getTaskPrDetails.mockImplementation(
      (_projId: number, url: string) =>
        url.endsWith("/1")
          ? pr1Def.promise
          : Promise.resolve({ number: 2, state: "open" }),
    );

    const store = createTasksStore();
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskId).toBe(1);
      expect(tasksApiMock.listTaskSteps).toHaveBeenCalledWith(1);
      expect(tasksApiMock.getTaskPrDetails).toHaveBeenCalledWith(
        10,
        "https://github.com/org/repo/pull/1",
      );
    });
    expect(store.prLoadingByTask[1]).toBe(true);

    // Delete task 1 while its loadTaskSteps and loadTaskPrDetails are still in flight
    store.handleTaskDeleted({ id: 1 } as Task);
    expect(store.selectedTaskId).toBe(2);
    expect(store.stepsByTask[1]).toBeUndefined();
    expect(store.prLoadingByTask[1]).toBeUndefined();

    // Settling deleted task 1's in-flight requests must NOT repopulate any state
    steps1Def.resolve([makeStep({ task_id: 1, step_key: "ghost" })]);
    tel1Def.resolve([{ task_id: 1, step_key: "ghost", cost_usd: 1.5 }]);
    pr1Def.resolve({ number: 1, state: "open" });
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(store.stepsByTask[1]).toBeUndefined();
    expect(store.telemetryByTask[1]).toBeUndefined();
    expect(store.prDetailsByTask[1]).toBeUndefined();
    expect(store.prLoadingByTask[1]).toBeUndefined();
    expect(store.prErrorByTask[1]).toBeUndefined();

    // Also test rejection path + pendingStepLogs cleanup for a second deleted task
    const steps3Def = deferred<TaskStep[]>();
    const tel3Def = deferred();
    const pr3Def = deferred();
    const task3 = makeTask({
      id: 3,
      pr_url: "https://github.com/org/repo/pull/3",
    });
    store.handleTaskCreated(task3);
    // Seed existing steps briefly so task-step-log buffers, then trigger reload + delete mid-flight
    eventsApiMock.emit("task-step-updated", {
      task_id: 3,
      step: makeStep({ task_id: 3, step_key: "s1", status: "in_progress" }),
    });
    eventsApiMock.emit("task-step-log", {
      task_id: 3,
      step_key: "s1",
      chunk: "buffered\n",
    });
    expect(raf.pendingCount()).toBe(1);

    tasksApiMock.listTaskSteps.mockReturnValueOnce(steps3Def.promise);
    tasksApiMock.listTaskTelemetry.mockReturnValueOnce(tel3Def.promise);
    tasksApiMock.getTaskPrDetails.mockReturnValueOnce(pr3Def.promise);
    const pSteps3 = store.loadTaskSteps(3);
    const pPr3 = store.loadTaskPrDetails(task3);

    store.handleTaskDeleted({ id: 3 } as Task);
    expect(raf.pendingCount()).toBe(0);
    expect(store.stepsByTask[3]).toBeUndefined();
    expect(store.prLoadingByTask[3]).toBeUndefined();

    steps3Def.reject(new Error("deleted task steps aborted"));
    tel3Def.resolve([]);
    pr3Def.reject(new Error("deleted task pr aborted"));
    await Promise.all([pSteps3, pPr3]);

    expect(store.stepsByTask[3]).toBeUndefined();
    expect(store.telemetryByTask[3]).toBeUndefined();
    expect(store.prDetailsByTask[3]).toBeUndefined();
    expect(store.prLoadingByTask[3]).toBeUndefined();
    expect(store.prErrorByTask[3]).toBeUndefined();
    expect(warnSpy).not.toHaveBeenCalled();

    store.dispose();
  });

  it("handleTaskDeleted clears task git info, dismisses matching archiveForcePrompt, and ignores late task-agent-terminal for deleted or archived tasks", async () => {
    const task1 = makeTask({ id: 1, pr_url: null });
    const task2 = makeTask({ id: 2, pr_url: null });
    const archivedTask = makeTask({
      id: 3,
      pr_url: null,
      archived_at: "2026-11-28T12:00:00Z",
    });
    tasksApiMock.listTasks.mockResolvedValue([task1, task2, archivedTask]);

    const onClearTaskGitInfo = vi.fn();
    const onTaskAgentTerminal = vi.fn();
    const store = createTasksStore({
      onClearTaskGitInfo,
      onTaskAgentTerminal,
    });
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.tasks).toHaveLength(3);
    });

    // Open archiveForcePrompt for task 1, then delete unrelated task 2 -> prompt remains
    tasksApiMock.archiveTask.mockRejectedValueOnce("dirty worktree");
    await store.handleArchiveTask(task1, false);
    expect(store.archiveForcePrompt?.task?.id).toBe(1);

    store.handleTaskDeleted({ id: 2 } as Task);
    expect(onClearTaskGitInfo).toHaveBeenCalledWith(2);
    expect(store.archiveForcePrompt?.task?.id).toBe(1);

    // Deleting task 1 calls onClearTaskGitInfo(1) and clears matching archiveForcePrompt
    store.handleTaskDeleted({ id: 1 } as Task);
    expect(onClearTaskGitInfo).toHaveBeenCalledWith(1);
    expect(store.archiveForcePrompt).toBeNull();

    // Late task-agent-terminal for deleted task 1 or archived task 3 must NOT invoke callback
    eventsApiMock.emit("task-agent-terminal", {
      task_id: 1,
      terminal_id: "term-deleted",
      title: "Agent",
    });
    eventsApiMock.emit("task-agent-terminal", {
      task_id: 3,
      terminal_id: "term-archived",
      title: "Agent",
    });
    expect(onTaskAgentTerminal).not.toHaveBeenCalled();

    // Active non-deleted task still forwards task-agent-terminal
    const activeTask = makeTask({ id: 4, pr_url: null });
    store.handleTaskCreated(activeTask);
    eventsApiMock.emit("task-agent-terminal", {
      task_id: 4,
      terminal_id: "term-active",
      title: "Agent 4",
    });
    expect(onTaskAgentTerminal).toHaveBeenCalledTimes(1);
    expect(onTaskAgentTerminal).toHaveBeenCalledWith(
      { task_id: 4, terminal_id: "term-active", title: "Agent 4" },
      expect.objectContaining({ id: 4 }),
    );

    store.dispose();
  });

  it("handleTaskDeleted invalidates in-flight rerun, retry, archive, slack retry, and issue refresh while resetting transient locks in finally", async () => {
    const task1 = makeTask({ id: 1, pr_url: null });
    const task2 = makeTask({ id: 2, pr_url: null });
    tasksApiMock.listTasks.mockResolvedValue([task1, task2]);

    const onOpenSidebar = vi.fn();
    const onClearTaskTabs = vi.fn();
    const onClearTaskGitInfo = vi.fn();
    const store = createTasksStore({
      onOpenSidebar,
      onClearTaskTabs,
      onClearTaskGitInfo,
    });
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskId).toBe(1);
    });

    // 1) In-flight handleRerunSetup + handleArchiveTask(false -> reject) + handleRefreshTaskIssue(reject)
    const rerunDef = deferred();
    const archRejectDef = deferred();
    const jiraRejectDef = deferred();
    const slackRejectDef = deferred();
    tasksApiMock.rerunTaskSetup.mockReturnValueOnce(rerunDef.promise);
    tasksApiMock.archiveTask.mockReturnValueOnce(archRejectDef.promise);
    tasksApiMock.refreshTaskIssue.mockReturnValueOnce(jiraRejectDef.promise);
    tasksApiMock.retrySlackNotificationStep.mockReturnValueOnce(
      slackRejectDef.promise,
    );

    const pRerun = store.handleRerunSetup(task1);
    const pArchRej = store.handleArchiveTask(task1, false);
    const pJiraRej = store.handleRefreshTaskIssue(task1);
    const pSlackRej = store.handleRetrySlackNotification(task1, "slack_step");

    expect(store.rerunningSetup).toBe(true);
    expect(store.archivingTaskId).toBe(1);
    expect(store.refreshingJira).toBe(true);

    // Delete task 1 while all four requests are in flight
    store.handleTaskDeleted({ id: 1 } as Task);
    onClearTaskTabs.mockClear();
    onClearTaskGitInfo.mockClear();
    onOpenSidebar.mockClear();

    rerunDef.resolve(
      makeStep({ task_id: 1, step_key: "setup", status: "in_progress" }),
    );
    archRejectDef.reject(new Error("dirty worktree"));
    jiraRejectDef.reject(new Error("jira unavailable"));
    slackRejectDef.reject(new Error("slack unavailable"));
    await Promise.all([pRerun, pArchRej, pJiraRej, pSlackRej]);

    expect(store.stepsByTask[1]).toBeUndefined();
    expect(onOpenSidebar).not.toHaveBeenCalled();
    expect(store.archiveForcePrompt).toBeNull();
    expect(store.errorMsg).toBe("");
    expect(store.rerunningSetup).toBe(false);
    expect(store.archivingTaskId).toBeNull();
    expect(store.refreshingJira).toBe(false);

    // 2) In-flight handleRetryWorkflow + handleArchiveTask(true -> resolve) + handleRefreshTaskIssue(resolve)
    // Even if a task with the same ID is re-created before settlement, taskActionSeqById still blocks stale responses
    const task3 = makeTask({ id: 3, pr_url: null, issue_summary: "Original" });
    store.handleTaskCreated(task3);

    const retryDef = deferred();
    const archResDef = deferred();
    const jiraResDef = deferred();
    tasksApiMock.retryTaskWorkflow.mockReturnValueOnce(retryDef.promise);
    tasksApiMock.archiveTask.mockReturnValueOnce(archResDef.promise);
    tasksApiMock.refreshTaskIssue.mockReturnValueOnce(jiraResDef.promise);

    const pRetry = store.handleRetryWorkflow(task3, "setup");
    const pArchRes = store.handleArchiveTask(task3, true);
    const pJiraRes = store.handleRefreshTaskIssue(task3);

    expect(store.rerunningSetup).toBe(true);
    expect(store.archivingTaskId).toBe(3);
    expect(store.refreshingJira).toBe(true);

    store.handleTaskDeleted({ id: 3 } as Task);
    // Re-create task 3 to verify sequence-based invalidation (not just tasks.some)
    tasksApiMock.listTaskSteps.mockResolvedValueOnce([
      makeStep({ task_id: 3, step_key: "fresh_recreated", status: "pending" }),
    ]);
    store.handleTaskCreated(
      makeTask({ id: 3, pr_url: null, issue_summary: "Recreated" }),
    );
    onClearTaskTabs.mockClear();
    onClearTaskGitInfo.mockClear();
    onOpenSidebar.mockClear();

    retryDef.resolve([
      makeStep({ task_id: 3, step_key: "setup", status: "pending" }),
    ]);
    archResDef.resolve({
      ...task3,
      archived_at: "2026-11-28T13:00:00Z",
    });
    jiraResDef.resolve({
      ...task3,
      issue_summary: "Stale Jira Update",
    });
    await Promise.all([pRetry, pArchRes, pJiraRes]);

    await vi.waitFor(() => {
      flushSync();
      expect(store.stepsByTask[3]?.map((s) => s.step_key)).toEqual([
        "fresh_recreated",
      ]);
    });
    expect(onOpenSidebar).not.toHaveBeenCalled();
    expect(onClearTaskTabs).not.toHaveBeenCalled();
    expect(onClearTaskGitInfo).not.toHaveBeenCalled();
    expect(store.tasks.find((t) => t.id === 3)?.archived_at).toBeNull();
    expect(store.tasks.find((t) => t.id === 3)?.issue_summary).toBe(
      "Recreated",
    );
    expect(store.rerunningSetup).toBe(false);
    expect(store.archivingTaskId).toBeNull();
    expect(store.refreshingJira).toBe(false);

    // 3) Rejection path for handleRetryWorkflow and handleArchiveTask(force=true) after delete
    const retryErrDef = deferred();
    const archForceErrDef = deferred();
    tasksApiMock.retryTaskWorkflow.mockReturnValueOnce(retryErrDef.promise);
    tasksApiMock.archiveTask.mockReturnValueOnce(archForceErrDef.promise);

    const pRetryErr = store.handleRetryWorkflow(task2, "setup");
    const pArchForceErr = store.handleArchiveTask(task2, true);
    store.handleTaskDeleted({ id: 2 } as Task);

    retryErrDef.reject(new Error("stale retry failed"));
    archForceErrDef.reject(new Error("stale force archive failed"));
    await Promise.all([pRetryErr, pArchForceErr]);

    expect(store.errorMsg).toBe("");
    expect(store.rerunningSetup).toBe(false);
    expect(store.archivingTaskId).toBeNull();

    store.dispose();
  });

  it("still runs listTaskSteps and listTaskTelemetry after background task-step-updated on unselected task and merges streamed updates", async () => {
    const raf = installManualRaf();
    const task1 = makeTask({ id: 1, pr_url: null });
    const task2 = makeTask({ id: 2, pr_url: null });
    tasksApiMock.listTasks.mockResolvedValue([task1, task2]);

    const task2StepsDef = deferred<TaskStep[]>();
    const task2TelDef = deferred();
    tasksApiMock.listTaskSteps.mockImplementation((id: number) =>
      id === 1
        ? Promise.resolve([makeStep({ task_id: 1, step_key: "setup" })])
        : task2StepsDef.promise,
    );
    tasksApiMock.listTaskTelemetry.mockImplementation((id: number) =>
      id === 1 ? Promise.resolve([]) : task2TelDef.promise,
    );

    const store = createTasksStore();
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskId).toBe(1);
      expect(tasksApiMock.listTaskSteps).toHaveBeenCalledWith(1);
    });

    // Background step & log events arrive for unselected task 2 before it is ever selected
    eventsApiMock.emit("task-step-updated", {
      task_id: 2,
      step: makeStep({
        task_id: 2,
        step_key: "workflow_step_1",
        status: "in_progress",
        logs: "boot\n",
      }),
    });
    eventsApiMock.emit("task-step-log", {
      task_id: 2,
      step_key: "workflow_step_1",
      chunk: "streamed-before-select\n",
    });
    raf.flushAll();
    expect(store.stepsByTask[2]?.map((s) => s.step_key)).toEqual([
      "workflow_step_1",
    ]);

    // Selecting task 2 must still trigger full listTaskSteps(2) + listTaskTelemetry(2)
    store.selectTask(2);
    flushSync();
    await vi.waitFor(() => {
      expect(tasksApiMock.listTaskSteps).toHaveBeenCalledWith(2);
      expect(tasksApiMock.listTaskTelemetry).toHaveBeenCalledWith(2);
    });

    // Simulate a live step & telemetry event arriving while loadTaskSteps(2) is in flight
    eventsApiMock.emit("task-step-log", {
      task_id: 2,
      step_key: "workflow_step_1",
      chunk: "streamed-during-load\n",
    });
    eventsApiMock.emit("task-step-updated", {
      task_id: 2,
      step: makeStep({
        task_id: 2,
        step_key: "workflow_step_1",
        status: "completed",
        logs: "",
      }),
    });
    eventsApiMock.emit("task-telemetry-updated", {
      task_id: 2,
      step_key: "workflow_step_1",
      cost_usd: 0.75,
    });

    // Resolve with older DB snapshot: missing in-flight completion & streamed log tail
    task2StepsDef.resolve([
      makeStep({
        task_id: 2,
        step_key: "worktree_created",
        status: "completed",
        logs: "",
      }),
      makeStep({
        task_id: 2,
        step_key: "workflow_step_1",
        status: "in_progress",
        logs: "boot\n",
      }),
    ]);
    task2TelDef.resolve([
      { task_id: 2, step_key: "workflow_step_1", cost_usd: 0.25 },
      { task_id: 2, step_key: "worktree_created", cost_usd: 0.01 },
    ]);
    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskSteps.map((s) => s.step_key)).toEqual([
        "worktree_created",
        "workflow_step_1",
      ]);
    });
    const wfStep = store.selectedTaskSteps.find(
      (s) => s.step_key === "workflow_step_1",
    );
    expect(wfStep?.status).toBe("completed");
    expect(wfStep?.logs).toBe(
      "boot\nstreamed-before-select\nstreamed-during-load\n",
    );
    expect(store.selectedTaskTelemetryByStep.worktree_created?.cost_usd).toBe(
      0.01,
    );
    expect(store.selectedTaskTelemetryByStep.workflow_step_1?.cost_usd).toBe(
      0.75,
    );

    // Switching away and back to task 2 uses completed cache without re-fetching
    const stepCallsAfterFirstLoad =
      tasksApiMock.listTaskSteps.mock.calls.length;
    store.selectTask(1);
    flushSync();
    store.selectTask(2);
    flushSync();
    await Promise.resolve();
    expect(tasksApiMock.listTaskSteps).toHaveBeenCalledTimes(
      stepCallsAfterFirstLoad,
    );

    store.dispose();
  });

  it("retains rAF-flushed task-step-log chunks emitted after task-step-updated during an in-flight loadTaskSteps", async () => {
    const raf = installManualRaf();
    const task1 = makeTask({ id: 1, pr_url: null });
    const task2 = makeTask({ id: 2, pr_url: null });
    tasksApiMock.listTasks.mockResolvedValue([task1, task2]);

    const task2StepsDef = deferred<TaskStep[]>();
    const task2TelDef = deferred();
    tasksApiMock.listTaskSteps.mockImplementation((id: number) =>
      id === 1
        ? Promise.resolve([makeStep({ task_id: 1, step_key: "setup" })])
        : task2StepsDef.promise,
    );
    tasksApiMock.listTaskTelemetry.mockImplementation((id: number) =>
      id === 1 ? Promise.resolve([]) : task2TelDef.promise,
    );

    const store = createTasksStore();
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskId).toBe(1);
      expect(tasksApiMock.listTaskSteps).toHaveBeenCalledWith(1);
    });

    // Select task 2 -> listTaskSteps(2) is pending
    store.selectTask(2);
    flushSync();
    await vi.waitFor(() => {
      expect(tasksApiMock.listTaskSteps).toHaveBeenCalledWith(2);
    });

    // Normal execute_workflow_sequence ordering while loadTaskSteps(2) is still in flight:
    // 1) task-step-updated (in_progress) with initial command header
    eventsApiMock.emit("task-step-updated", {
      task_id: 2,
      step: makeStep({
        task_id: 2,
        step_key: "workflow_step_1",
        status: "in_progress",
        logs: "$ npm test\n",
      }),
    });
    // 2) task-step-log arrives and is flushed by rAF before listTaskSteps resolves
    eventsApiMock.emit("task-step-log", {
      task_id: 2,
      step_key: "workflow_step_1",
      chunk: "PASS suite-a\n",
    });
    raf.flushAll();
    expect(
      store.selectedTaskSteps.find((s) => s.step_key === "workflow_step_1")
        ?.logs,
    ).toBe("$ npm test\nPASS suite-a\n");

    // 3) listTaskSteps(2) resolves with older DB snapshot lacking rAF-flushed log
    task2StepsDef.resolve([
      makeStep({
        task_id: 2,
        step_key: "workflow_step_1",
        status: "in_progress",
        logs: "$ npm test\n",
      }),
    ]);
    task2TelDef.resolve([]);

    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskSteps).toHaveLength(1);
    });
    expect(
      store.selectedTaskSteps.find((s) => s.step_key === "workflow_step_1")
        ?.logs,
    ).toBe("$ npm test\nPASS suite-a\n");

    store.dispose();
  });

  it("hydrates PR details for all tasks on startup and keeps unselected task PR status updated across pr-updated events", async () => {
    installManualRaf();
    const task1 = makeTask({
      id: 1,
      project_id: 10,
      pr_url: "https://github.com/org/repo/pull/101",
    });
    const task2 = makeTask({
      id: 2,
      project_id: 10,
      pr_url: "https://github.com/org/repo/pull/102",
    });
    const task3 = makeTask({
      id: 3,
      project_id: 10,
      pr_url: "https://github.com/org/repo/pull/103",
    });

    const fullDetails1 = {
      number: 101,
      title: "Task 1 PR",
      url: task1.pr_url,
      state: "open",
      author: "alice",
      head_ref: "feat/101",
      base_ref: "main",
      checks_status: "passed",
      checks: [{ name: "CI", status: "passed" }],
      review_status: "approved",
      approvals_count: 1,
      changes_requested_count: 0,
      reviews: [],
      comments_count: 2,
      resolved_comments_count: 1,
      review_threads_count: 1,
      comments: [],
    };

    tasksApiMock.listTasks.mockResolvedValue([task1, task2, task3]);
    tasksApiMock.listTaskSteps.mockResolvedValue([]);
    tasksApiMock.listTaskTelemetry.mockResolvedValue([]);
    tasksApiMock.getTaskBlackboard.mockResolvedValue(null);
    tasksApiMock.getTrackedPrStatuses.mockResolvedValue([
      {
        task_id: 1,
        pr_url: task1.pr_url,
        pr_number: 101,
        pr_state: "open",
        merged: false,
        draft: false,
        ci_status: "success",
        checks_status: "passed",
        review_status: "approved",
        last_error: null,
        details: fullDetails1,
      },
      {
        task_id: 2,
        pr_url: task2.pr_url,
        pr_number: 102,
        pr_state: "open",
        merged: false,
        draft: true,
        ci_status: "pending",
        checks_status: "running",
        review_status: "none",
        comments_count: 4,
        last_error: null,
        details: null,
      },
      {
        task_id: 3,
        pr_url: task3.pr_url,
        pr_number: 103,
        pr_state: "open",
        merged: false,
        draft: false,
        last_error: "GitHub 502 Bad Gateway",
        details: null,
      },
    ]);

    const store = createTasksStore();
    store.init();

    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskId).toBe(1);
      expect(store.prDetailsByTask[1]).toEqual(fullDetails1);
      expect(store.prDetailsByTask[2]).toMatchObject({
        number: 102,
        state: "draft",
        checks_status: "running",
        comments_count: 4,
      });
      expect(store.prDetailsByTask[3]).toBeUndefined();
      expect(store.prErrorByTask[3]).toBe("GitHub 502 Bad Gateway");
    });

    // Full cached details for selected task 1 should avoid redundant getTaskPrDetails IPC call on startup
    expect(tasksApiMock.getTaskPrDetails).not.toHaveBeenCalled();
    expect(store.selectedTaskPrLoading).toBe(false);

    // Unselected task 2 receives pr-updated with full details -> updates prDetailsByTask[2] without deleting it
    const updatedDetails2 = {
      ...fullDetails1,
      number: 102,
      title: "Task 2 PR",
      url: task2.pr_url,
      state: "open",
      checks_status: "passed",
      review_status: "approved",
      approvals_count: 2,
      comments_count: 5,
    };
    eventsApiMock.emit("pr-updated", {
      task_id: 2,
      pr_url: task2.pr_url,
      pr_number: 102,
      pr_state: "open",
      merged: false,
      draft: false,
      details: updatedDetails2,
      last_error: null,
    });
    flushSync();
    expect(store.prDetailsByTask[2]).toEqual(updatedDetails2);

    // Switching to task 2 shows cached details immediately with no loader or extra IPC call
    store.selectTask(2);
    flushSync();
    expect(store.selectedTaskPrDetails).toEqual(updatedDetails2);
    expect(store.selectedTaskPrLoading).toBe(false);
    expect(tasksApiMock.getTaskPrDetails).not.toHaveBeenCalled();

    // Switching to task 3 preserves startup error state without flashing loader
    store.selectTask(3);
    flushSync();
    expect(store.selectedTaskPrDetails).toBeNull();
    expect(store.selectedTaskPrError).toBe("GitHub 502 Bad Gateway");
    expect(store.selectedTaskPrLoading).toBe(false);

    // Selected task receiving a pr-updated error preserves error state without triggering redundant fetch
    eventsApiMock.emit("pr-updated", {
      task_id: 3,
      pr_url: task3.pr_url,
      pr_state: "open",
      merged: false,
      draft: false,
      last_error: "GitHub 503 Service Unavailable",
      details: null,
    });
    flushSync();
    expect(store.selectedTaskPrError).toBe("GitHub 503 Service Unavailable");
    expect(store.selectedTaskPrLoading).toBe(false);
    expect(tasksApiMock.getTaskPrDetails).not.toHaveBeenCalled();

    // Manual refresh forces fresh fetch on demand
    const freshTask2 = { ...updatedDetails2, comments_count: 9 };
    tasksApiMock.getTaskPrDetails.mockResolvedValueOnce(freshTask2);
    await store.loadTaskPrDetails(task2, { forceRefresh: true });
    expect(tasksApiMock.getTaskPrDetails).toHaveBeenCalledWith(
      10,
      task2.pr_url,
      { forceRefresh: true },
    );
    expect(store.prDetailsByTask[2]).toEqual(freshTask2);

    store.dispose();
  });

  it("marks linked tasks archived and clears tabs/git info when handleOrchestratorArchived runs", async () => {
    const task1 = makeTask({
      id: 11,
      worktree_name: "wt-11",
      worktree_path: "/tmp/wt-11",
      archived_at: null,
      has_in_progress_step: true,
    });
    const task2 = makeTask({
      id: 12,
      worktree_name: "wt-12",
      worktree_path: "/tmp/wt-12",
      archived_at: null,
      has_in_progress_step: false,
    });
    const unrelated = makeTask({
      id: 13,
      worktree_name: "wt-13",
      worktree_path: "/tmp/wt-13",
      archived_at: null,
    });
    tasksApiMock.listTasks.mockResolvedValue([task1, task2, unrelated]);

    const onClearTaskTabs = vi.fn();
    const onClearTaskGitInfo = vi.fn();
    const store = createTasksStore({ onClearTaskTabs, onClearTaskGitInfo });
    store.init();
    await vi.waitFor(() => {
      flushSync();
      expect(store.tasks).toHaveLength(3);
    });

    store.handleOrchestratorArchived({
      archived_at: "2026-12-18T12:00:00Z",
      subtasks: [{ task_id: 11 }, { task_id: 12 }, { task_id: null }],
    });
    flushSync();

    const byId = Object.fromEntries(store.tasks.map((t) => [t.id, t]));
    expect(byId[11].archived_at).toBe("2026-12-18T12:00:00Z");
    expect(byId[11].worktree_name).toBe("");
    expect(byId[11].worktree_path).toBe("");
    expect(byId[11].has_in_progress_step).toBe(false);
    expect(byId[12].archived_at).toBe("2026-12-18T12:00:00Z");
    expect(byId[13].archived_at).toBeNull();

    expect(onClearTaskTabs).toHaveBeenCalledWith(11, { resetActive: true });
    expect(onClearTaskTabs).toHaveBeenCalledWith(12, { resetActive: true });
    expect(onClearTaskTabs).not.toHaveBeenCalledWith(13, expect.anything());
    expect(onClearTaskGitInfo).toHaveBeenCalledWith(11);
    expect(onClearTaskGitInfo).toHaveBeenCalledWith(12);

    store.dispose();
  });

  it("loads selectedTaskBlackboard on selection, refreshes on completed step / event update, and cleans up on delete", async () => {
    const task = makeTask({ id: 77, issue_key: "SF-77" });
    const initialBlackboard = {
      workflow: {
        project: "Demo",
        repository: "acme/demo",
        branch: "feat/SF-77",
        pr_url: "",
      },
      task: {
        key: "SF-77",
        title: "Blackboard test",
        description: "",
        url: "",
        additional_context: "",
      },
      steps: {},
      step_contexts: {},
    };
    const updatedBlackboard = {
      ...initialBlackboard,
      step_contexts: {
        workflow_step_1: {
          blackboard_key: "implement_1",
          fields: { name: "Implement", output: "done" },
        },
      },
    };

    tasksApiMock.listTasks.mockResolvedValue([task]);
    tasksApiMock.getTaskBlackboard
      .mockResolvedValueOnce(initialBlackboard)
      .mockResolvedValueOnce(updatedBlackboard);

    const store = createTasksStore();
    store.init();

    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskBlackboard).toEqual(initialBlackboard);
    });
    expect(tasksApiMock.getTaskBlackboard).toHaveBeenCalledWith(77);

    // Step completion triggers blackboard refresh
    eventsApiMock.emit("task-step-updated", {
      task_id: 77,
      step: {
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        title: "Implement",
        status: "completed",
        logs: "done",
      },
    });

    await vi.waitFor(() => {
      flushSync();
      expect(store.selectedTaskBlackboard).toEqual(updatedBlackboard);
    });

    // Deleting the task removes cached blackboard state
    store.handleTaskDeleted(77);
    flushSync();
    expect(store.blackboardByTask[77]).toBeUndefined();
    expect(store.selectedTaskBlackboard).toBeNull();

    store.dispose();
  });

  it("derives mergeReadyTaskIds on getTrackedPrStatuses load and updates reactively on pr-updated events", async () => {
    const taskReadyNoApprovals = makeTask({
      id: 1,
      project_id: 10,
      issue_key: "SF-501",
      pr_url: "https://github.com/org/repo/pull/501",
    });
    const taskBlockedRuleset = makeTask({
      id: 2,
      project_id: 10,
      issue_key: "SF-502",
      pr_url: "https://github.com/org/repo/pull/502",
    });
    const taskDraft = makeTask({
      id: 3,
      project_id: 10,
      issue_key: "SF-503",
      pr_url: "https://github.com/org/repo/pull/503",
    });
    const taskPendingChecks = makeTask({
      id: 4,
      project_id: 10,
      issue_key: "SF-504",
      pr_url: "https://github.com/org/repo/pull/504",
    });
    const taskNoPr = makeTask({
      id: 5,
      project_id: 10,
      issue_key: "SF-505",
      pr_url: null,
    });

    tasksApiMock.listTasks.mockResolvedValue([
      taskReadyNoApprovals,
      taskBlockedRuleset,
      taskDraft,
      taskPendingChecks,
      taskNoPr,
    ]);
    tasksApiMock.listTaskSteps.mockResolvedValue([]);
    tasksApiMock.listTaskTelemetry.mockResolvedValue([]);
    tasksApiMock.getTaskBlackboard.mockResolvedValue(null);
    tasksApiMock.getTrackedPrStatuses.mockResolvedValue([
      {
        task_id: 1,
        pr_url: taskReadyNoApprovals.pr_url,
        pr_state: "open",
        merged: false,
        draft: false,
        mergeable: true,
        mergeable_state: "clean",
        ci_status: "success",
        checks_status: "passed",
        review_status: "none",
        requested_reviewers: [],
        last_error: null,
      },
      {
        task_id: 2,
        pr_url: taskBlockedRuleset.pr_url,
        pr_state: "open",
        merged: false,
        draft: false,
        mergeable: true,
        mergeable_state: "blocked",
        ci_status: "success",
        checks_status: "passed",
        review_status: "none",
        requested_reviewers: [],
        last_error: null,
      },
      {
        task_id: 3,
        pr_url: taskDraft.pr_url,
        pr_state: "open",
        merged: false,
        draft: true,
        mergeable: true,
        mergeable_state: "clean",
        ci_status: "success",
        checks_status: "passed",
        review_status: "approved",
        requested_reviewers: [],
        last_error: null,
      },
      {
        task_id: 4,
        pr_url: taskPendingChecks.pr_url,
        pr_state: "open",
        merged: false,
        draft: false,
        mergeable: true,
        mergeable_state: "clean",
        ci_status: "pending",
        checks_status: "running",
        review_status: "approved",
        requested_reviewers: [],
        last_error: null,
      },
    ]);

    const store = createTasksStore();
    store.init();

    await vi.waitFor(() => {
      flushSync();
      expect(store.tasks).toHaveLength(5);
      expect(Array.from(store.mergeReadyTaskIds)).toEqual([1]);
    });

    // pr-updated clears blocked ruleset -> task 2 becomes merge-ready
    eventsApiMock.emit("pr-updated", {
      task_id: 2,
      pr_url: taskBlockedRuleset.pr_url,
      pr_state: "open",
      merged: false,
      draft: false,
      mergeable: true,
      mergeable_state: "clean",
      ci_status: "success",
      checks_status: "passed",
      review_status: "approved",
      requested_reviewers: [],
      last_error: null,
    });
    flushSync();
    expect(Array.from(store.mergeReadyTaskIds)).toEqual([1, 2]);

    // pr-updated closes task 1 -> task 1 is no longer merge-ready
    eventsApiMock.emit("pr-updated", {
      task_id: 1,
      pr_url: taskReadyNoApprovals.pr_url,
      pr_state: "closed",
      merged: false,
      draft: false,
      mergeable: false,
      mergeable_state: "dirty",
      ci_status: "success",
      checks_status: "passed",
      review_status: "none",
      requested_reviewers: [],
      last_error: null,
    });
    flushSync();
    expect(Array.from(store.mergeReadyTaskIds)).toEqual([2]);

    // task-pr-updated changing URL clears readiness until new PR status arrives
    eventsApiMock.emit("task-pr-updated", {
      taskId: 2,
      prUrl: "https://github.com/org/repo/pull/999",
    });
    flushSync();
    expect(Array.from(store.mergeReadyTaskIds)).toEqual([]);

    store.dispose();
  });

  it("handleExportTask handles success, cancel, duplicate guard, and failure logging", async () => {
    const activeTask = makeTask({ id: 1, pr_url: null });
    const archivedTask = makeTask({
      id: 2,
      pr_url: null,
      archived_at: "2026-11-29T00:00:00Z",
    });
    tasksApiMock.listTasks.mockResolvedValue([activeTask, archivedTask]);
    tasksApiMock.listTaskSteps.mockResolvedValue([]);
    tasksApiMock.listTaskTelemetry.mockResolvedValue([]);
    tasksApiMock.getTaskBlackboard.mockResolvedValue(null);
    tasksApiMock.getPrPollStatus.mockResolvedValue({
      status: PR_POLL_STATUS.IDLE,
      completed: 0,
      total: 0,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    });
    tasksApiMock.getTrackedPrStatuses.mockResolvedValue([]);

    const onToast = vi.fn();
    const saveFileDialog = vi.fn();
    const store = createTasksStore({ onToast, saveFileDialog });
    store.init();

    await vi.waitFor(() => {
      flushSync();
      expect(store.tasks).toHaveLength(2);
    });

    // 1) Success path (also verifies exportingTaskId busy state + duplicate call guard)
    let resolveSave!: (value: string | null) => void;
    saveFileDialog.mockImplementationOnce(
      () =>
        new Promise<string | null>((resolve) => {
          resolveSave = resolve;
        }),
    );
    tasksApiMock.getTaskExportFilename.mockResolvedValueOnce(
      "workflow_execution_feature_delivery_1.json",
    );
    tasksApiMock.exportTaskExecution.mockResolvedValueOnce(undefined);

    const exportPromise = store.handleExportTask(activeTask);
    await vi.waitFor(() => {
      expect(store.exportingTaskId).toBe(1);
    });
    // Duplicate invocation while already exporting task 1 is ignored
    await store.handleExportTask(activeTask);
    expect(tasksApiMock.getTaskExportFilename).toHaveBeenCalledTimes(1);

    resolveSave("/tmp/workflow_execution_feature_delivery_1.json");
    await exportPromise;

    expect(saveFileDialog).toHaveBeenCalledWith({
      title: "Export Workflow Execution",
      defaultPath: "workflow_execution_feature_delivery_1.json",
      filters: [{ name: "JSON", extensions: ["json"] }],
    });
    expect(tasksApiMock.exportTaskExecution).toHaveBeenCalledWith(
      1,
      "/tmp/workflow_execution_feature_delivery_1.json",
    );
    expect(onToast).toHaveBeenCalledWith(
      "Workflow execution exported.",
      "success",
    );
    expect(store.exportingTaskId).toBeNull();
    expect(store.errorMsg).toBe("");

    // 2) Cancel path (works on archived tasks too, does not write or set error)
    tasksApiMock.getTaskExportFilename.mockResolvedValueOnce(
      "workflow_execution_sf-1_2.json",
    );
    saveFileDialog.mockResolvedValueOnce(null);
    await store.handleExportTask(archivedTask);
    expect(tasksApiMock.exportTaskExecution).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledTimes(1);
    expect(store.exportingTaskId).toBeNull();
    expect(store.errorMsg).toBe("");

    // 3) Error path sets errorMsg and logs failure
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    tasksApiMock.getTaskExportFilename.mockResolvedValueOnce(
      "workflow_execution_feature_delivery_1.json",
    );
    saveFileDialog.mockResolvedValueOnce("/tmp/fail.json");
    tasksApiMock.exportTaskExecution.mockRejectedValueOnce(
      new Error("permission denied"),
    );

    await store.handleExportTask(activeTask);
    expect(store.exportingTaskId).toBeNull();
    expect(store.errorMsg).toContain("permission denied");
    expect(errorSpy).toHaveBeenCalledWith(
      "Failed to export workflow execution",
      expect.objectContaining({
        task_id: 1,
        origin_error: "permission denied",
        stack_trace: expect.any(String),
      }),
    );
    errorSpy.mockRestore();

    store.dispose();
  });
});
