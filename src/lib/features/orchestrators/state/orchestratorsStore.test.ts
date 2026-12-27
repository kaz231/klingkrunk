import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";
import type { Orchestrator } from "../types.js";

const orchestratorsApiMock = vi.hoisted(() => ({
  ORCHESTRATOR_STATUS: {
    ORDERING: "ordering",
    RUNNING: "running",
    PAUSED: "paused",
    FAILED: "failed",
    COMPLETED: "completed",
    ARCHIVED: "archived",
  },
  ORCHESTRATOR_SUBTASK_STATUS: {
    PENDING: "pending",
    RUNNING: "running",
    FAILED: "failed",
    COMPLETED: "completed",
    ARCHIVED: "archived",
  },
  isOrchestratorArchived: (
    orch: Pick<Orchestrator, "archived_at" | "status"> | null | undefined,
  ) => Boolean(orch && (orch.archived_at || orch.status === "archived")),
  getOrchestrator: vi.fn(),
  listOrchestrators: vi.fn(),
  retryOrchestratorSubtask: vi.fn(),
  startOrchestrator: vi.fn(),
  archiveOrchestrator: vi.fn(),
}));

const eventsApiMock = vi.hoisted(() => {
  let handler: ((payload: Orchestrator, event: unknown) => void) | null = null;
  const unsub = vi.fn();
  return {
    onOrchestratorUpdated: vi.fn(
      (cb: (payload: Orchestrator, event: unknown) => void) => {
        handler = cb;
        return unsub;
      },
    ),
    emit(payload: Orchestrator) {
      handler?.(payload, { event: "orchestrator-updated", id: 1, payload });
    },
    reset() {
      handler = null;
      unsub.mockClear();
      this.onOrchestratorUpdated.mockClear();
    },
    unsub,
  };
});

vi.mock("../api.js", () => orchestratorsApiMock);
vi.mock("../subscriptions.js", () => eventsApiMock);

import { createOrchestratorsStore } from "./orchestratorsStore.svelte.js";

describe("orchestratorsStore", () => {
  beforeEach(() => {
    orchestratorsApiMock.listOrchestrators.mockReset();
    orchestratorsApiMock.getOrchestrator.mockReset();
    orchestratorsApiMock.startOrchestrator.mockReset();
    orchestratorsApiMock.retryOrchestratorSubtask.mockReset();
    orchestratorsApiMock.archiveOrchestrator.mockReset();
    eventsApiMock.reset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads active orchestrators, starts new ones, and drops archived orchestrators from activeOrchestrators", async () => {
    orchestratorsApiMock.listOrchestrators.mockResolvedValue([]);
    const store = createOrchestratorsStore();
    const dispose = store.init();
    await Promise.resolve();
    await Promise.resolve();

    expect(orchestratorsApiMock.listOrchestrators).toHaveBeenCalledWith(false);
    expect(store.activeOrchestrators).toEqual([]);

    const created = {
      id: 7,
      project_id: 1,
      parent_issue_key: "SF-50",
      parent_issue_summary: "Parent",
      status: "ordering",
      archived_at: null,
      subtasks: [],
    } as unknown as Orchestrator;
    orchestratorsApiMock.startOrchestrator.mockResolvedValue(created);
    await store.start({
      project_id: 1,
      key: "SF-50",
      summary: "Parent",
      subtasks: [],
    });
    flushSync();

    expect(store.selectedOrchestratorId).toBe(7);
    expect(store.activeOrchestrators).toHaveLength(1);

    eventsApiMock.emit({
      ...created,
      status: "archived",
      archived_at: "2026-12-17T12:00:00Z",
    });
    flushSync();

    expect(store.activeOrchestrators).toHaveLength(0);
    expect(store.selectedOrchestrator?.status).toBe("archived");

    dispose();
    expect(eventsApiMock.unsub).toHaveBeenCalledTimes(1);
  });

  it("archives an orchestrator, notifies onOrchestratorArchived, and propagates errors without archiving", async () => {
    const active = {
      id: 9,
      project_id: 1,
      parent_issue_key: "SF-90",
      parent_issue_summary: "Active Orch",
      status: "running",
      archived_at: null,
      subtasks: [
        { id: 1, task_id: 101, status: "running" },
        { id: 2, task_id: null, status: "pending" },
      ],
    } as unknown as Orchestrator;
    orchestratorsApiMock.listOrchestrators.mockResolvedValue([active]);
    const onOrchestratorArchived = vi.fn();
    const store = createOrchestratorsStore({ onOrchestratorArchived });
    const dispose = store.init();
    await Promise.resolve();
    await Promise.resolve();

    expect(store.activeOrchestrators).toHaveLength(1);

    orchestratorsApiMock.archiveOrchestrator.mockRejectedValueOnce(
      "Worktree 'wt-101' contains modified or untracked files",
    );
    await expect(store.archive(9, false)).rejects.toBe(
      "Worktree 'wt-101' contains modified or untracked files",
    );
    expect(store.archivingOrchestratorId).toBeNull();
    expect(store.activeOrchestrators).toHaveLength(1);
    expect(onOrchestratorArchived).not.toHaveBeenCalled();

    const archived: Orchestrator = {
      ...active,
      status: "archived",
      archived_at: "2026-12-18T12:00:00Z",
      subtasks: active.subtasks.map((s) => ({ ...s, status: "archived" })),
    };
    orchestratorsApiMock.archiveOrchestrator.mockResolvedValueOnce(archived);
    const res = await store.archive(9, true);
    flushSync();

    expect(orchestratorsApiMock.archiveOrchestrator).toHaveBeenLastCalledWith(
      9,
      true,
    );
    expect(res).toEqual(archived);
    expect(store.archivingOrchestratorId).toBeNull();
    expect(store.activeOrchestrators).toHaveLength(0);
    expect(store.selectedOrchestrator).toBeNull();
    expect(onOrchestratorArchived).toHaveBeenCalledTimes(1);
    expect(onOrchestratorArchived).toHaveBeenCalledWith(archived);

    // orchestrator-updated with archived payload also triggers onOrchestratorArchived
    eventsApiMock.emit({
      ...archived,
      id: 10,
      subtasks: [
        { id: 3, task_id: 202, status: "archived" },
      ] as Orchestrator["subtasks"],
    });
    expect(onOrchestratorArchived).toHaveBeenCalledTimes(2);

    dispose();
  });

  it("shows an error toast when a subtask workflow fails to start and handles retrySubtask success/error", async () => {
    const initial = {
      id: 15,
      project_id: 1,
      parent_issue_key: "#200",
      parent_issue_summary: "Parent",
      status: "running",
      error: null,
      archived_at: null,
      subtasks: [
        {
          id: 55,
          orchestrator_id: 15,
          issue_key: "#201",
          status: "pending",
          error: null,
          task_id: null,
        },
      ],
    } as unknown as Orchestrator;
    orchestratorsApiMock.listOrchestrators.mockResolvedValue([initial]);
    const onToast = vi.fn();
    const store = createOrchestratorsStore({ onToast });
    const dispose = store.init();
    await Promise.resolve();
    await Promise.resolve();

    const failedPayload: Orchestrator = {
      ...initial,
      status: "paused",
      error: "GitHub REST issue failed (HTTP 502)",
      subtasks: [
        {
          ...initial.subtasks[0],
          status: "failed",
          error: "GitHub REST issue failed (HTTP 502)",
        },
      ],
    };
    eventsApiMock.emit(failedPayload);
    flushSync();

    expect(onToast).toHaveBeenCalledTimes(1);
    expect(onToast).toHaveBeenCalledWith(
      "Running workflow failed for #201: GitHub REST issue failed (HTTP 502)",
      "error",
    );

    // Re-emitting the already-failed subtask state does not duplicate the toast.
    eventsApiMock.emit(failedPayload);
    expect(onToast).toHaveBeenCalledTimes(1);

    // Failed retrySubtask sets errorMsg and triggers error toast.
    orchestratorsApiMock.retryOrchestratorSubtask.mockRejectedValueOnce(
      new Error("Retry IPC failed"),
    );
    const failedRetryRes = await store.retrySubtask(15, 55);
    expect(failedRetryRes).toBeNull();
    expect(store.errorMsg).toBe("Retry IPC failed");
    expect(onToast).toHaveBeenCalledTimes(2);
    expect(onToast).toHaveBeenLastCalledWith(
      "Running workflow failed for #201: Retry IPC failed",
      "error",
    );

    // Successful retrySubtask clears errorMsg and updates the orchestrator.
    const retried: Orchestrator = {
      ...initial,
      status: "running",
      error: null,
      subtasks: [{ ...initial.subtasks[0], status: "pending", error: null }],
    };
    orchestratorsApiMock.retryOrchestratorSubtask.mockResolvedValueOnce(
      retried,
    );
    const okRetryRes = await store.retrySubtask(15, 55);
    expect(okRetryRes).toEqual(retried);
    expect(store.errorMsg).toBe("");

    dispose();
  });
});
