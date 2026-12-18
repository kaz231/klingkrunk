import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";

const orchestratorsApiMock = vi.hoisted(() => ({
  ORCHESTRATOR_STATUS: {
    ORDERING: "ordering",
    RUNNING: "running",
    PAUSED: "paused",
    FAILED: "failed",
    COMPLETED: "completed",
    ARCHIVED: "archived",
  },
  isOrchestratorArchived: (orch) =>
    Boolean(orch && (orch.archived_at || orch.status === "archived")),
  getOrchestrator: vi.fn(),
  listOrchestrators: vi.fn(),
  retryOrchestratorSubtask: vi.fn(),
  startOrchestrator: vi.fn(),
  archiveOrchestrator: vi.fn(),
}));

const eventsApiMock = vi.hoisted(() => {
  let handler = null;
  const unsub = vi.fn();
  return {
    onOrchestratorUpdated: vi.fn((cb) => {
      handler = cb;
      return unsub;
    }),
    emit(payload) {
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

vi.mock("../api/orchestrators.js", () => orchestratorsApiMock);
vi.mock("../api/events.js", () => eventsApiMock);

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
    };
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
    };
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

    const archived = {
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
      subtasks: [{ id: 3, task_id: 202, status: "archived" }],
    });
    expect(onOrchestratorArchived).toHaveBeenCalledTimes(2);

    dispose();
  });
});
