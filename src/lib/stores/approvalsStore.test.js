import { beforeEach, describe, expect, it, vi } from "vitest";

const listeners = new Map();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn((eventName, handler) => {
    listeners.set(eventName, handler);
    return Promise.resolve(() => {
      listeners.delete(eventName);
    });
  }),
}));

import { APPROVAL_DECISION } from "../api/index.js";
import {
  createApprovalsStore,
  formatStepRunId,
} from "./approvalsStore.svelte.js";

describe("approvalsStore", () => {
  beforeEach(() => {
    listeners.clear();
    mockInvoke.mockReset();
  });

  it("formats canonical runId from taskId and stepKey", () => {
    expect(formatStepRunId(42, "workflow_step_1")).toBe("42:workflow_step_1");
    expect(formatStepRunId(null, "workflow_step_1")).toBe("");
    expect(formatStepRunId(42, "")).toBe("");
  });

  it("tracks pending approvals on agent://approval-required and clears on agent://approval-resolved", () => {
    const store = createApprovalsStore();
    const dispose = store.init();

    const payload = {
      requestId: "req-1",
      runId: "7:workflow_step_1",
      agent: "claude",
      toolName: "Edit",
      target: "db/migrations/001_init.sql",
      preview: "DROP TABLE users;",
      reason: "Editing protected schema/migration path",
    };

    listeners.get("agent://approval-required")?.({ payload });
    expect(store.getPendingForStep(7, "workflow_step_1")).toEqual(payload);
    expect(store.getPendingForStep(7, "workflow_step_2")).toBeNull();

    listeners.get("agent://approval-resolved")?.({ payload });
    expect(store.getPendingForStep(7, "workflow_step_1")).toBeNull();

    dispose();
  });

  it("invokes resolve_approval through src/lib/api and removes pending entry", async () => {
    const store = createApprovalsStore();
    const dispose = store.init();

    const payload = {
      requestId: "req-2",
      runId: "9:workflow_step_0",
      agent: "agy",
      toolName: "write_file",
      target: "prisma/schema.prisma",
      preview: "model User {}",
      reason: "Protected schema",
    };
    mockInvoke.mockResolvedValue(payload);

    listeners.get("agent://approval-required")?.({ payload });
    await store.resolve(
      "req-2",
      APPROVAL_DECISION.DENY,
      "Use a nullable column instead",
    );

    expect(mockInvoke).toHaveBeenCalledWith("resolve_approval", {
      requestId: "req-2",
      decision: "deny",
      feedback: "Use a nullable column instead",
    });
    expect(store.getPendingForStep(9, "workflow_step_0")).toBeNull();

    dispose();
  });

  it("tracks Stop hard-stop approvals and resolves plain deny without feedback", async () => {
    const store = createApprovalsStore();
    const dispose = store.init();

    const stopPayload = {
      requestId: "req-stop-1",
      runId: "11:workflow_step_1",
      agent: "claude",
      toolName: "Stop",
      target: "Agent stopped for approval",
      preview:
        "Hard stop: AGENTS.md prohibits modifying src-tauri/src/db/schema.rs.",
      reason: "Coding agent stopped and requested approval",
    };
    mockInvoke.mockResolvedValue(stopPayload);

    listeners.get("agent://approval-required")?.({ payload: stopPayload });
    expect(store.getPendingForStep(11, "workflow_step_1")).toEqual(stopPayload);

    await store.resolve("req-stop-1", APPROVAL_DECISION.DENY);
    expect(mockInvoke).toHaveBeenCalledWith("resolve_approval", {
      requestId: "req-stop-1",
      decision: "deny",
      feedback: null,
    });
    expect(store.getPendingForStep(11, "workflow_step_1")).toBeNull();

    dispose();
  });
});
