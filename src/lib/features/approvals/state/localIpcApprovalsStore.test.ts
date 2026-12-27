import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalIpcApprovalEvent } from "../types.js";

const listeners = new Map<string, (event: { payload: unknown }) => void>();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(
    (eventName: string, handler: (event: { payload: unknown }) => void) => {
      listeners.set(eventName, handler);
      return Promise.resolve(() => {
        listeners.delete(eventName);
      });
    },
  ),
}));

import { APPROVAL_DECISION } from "../types.js";
import { createLocalIpcApprovalsStore } from "./localIpcApprovalsStore.svelte.js";

function makePrompt(
  overrides: Partial<LocalIpcApprovalEvent> = {},
): LocalIpcApprovalEvent {
  return {
    requestId: "ipc-req-1",
    method: "update_workflow",
    riskClass: "destructive",
    targetProjectId: 4,
    targetWorkflowId: 12,
    summary: "Update workflow 12 ('CI') on project 'Repo' (/tmp/repo)",
    reasons: ["Replaces existing workflow 12 configuration and steps"],
    peerUid: 501,
    clientPid: 4321,
    clientName: "antigravity",
    ...overrides,
  };
}

describe("localIpcApprovalsStore", () => {
  beforeEach(() => {
    listeners.clear();
    mockInvoke.mockReset();
  });

  it("queues incoming local-ipc://approval-required events in FIFO order and clears on resolved", () => {
    const store = createLocalIpcApprovalsStore();
    const dispose = store.init();

    const first = makePrompt({ requestId: "ipc-req-1" });
    const second = makePrompt({
      requestId: "ipc-req-2",
      targetWorkflowId: 19,
      summary: "Update workflow 19",
    });

    listeners.get("local-ipc://approval-required")?.({ payload: first });
    listeners.get("local-ipc://approval-required")?.({ payload: second });

    expect(store.queue).toEqual([first, second]);
    expect(store.current).toEqual(first);

    // Timeout / external resolution clears the matching item and advances queue
    listeners.get("local-ipc://approval-resolved")?.({
      payload: {
        requestId: "ipc-req-1",
        decision: "deny",
        reason: "Timed out",
      },
    });

    expect(store.queue).toEqual([second]);
    expect(store.current).toEqual(second);

    dispose();
  });

  it("invokes resolve_local_ipc_approval and advances queue on success", async () => {
    const store = createLocalIpcApprovalsStore();
    const dispose = store.init();

    const first = makePrompt({ requestId: "ipc-req-10" });
    const second = makePrompt({ requestId: "ipc-req-11" });
    listeners.get("local-ipc://approval-required")?.({ payload: first });
    listeners.get("local-ipc://approval-required")?.({ payload: second });

    mockInvoke.mockResolvedValueOnce({
      requestId: "ipc-req-10",
      decision: "allow",
      reason: null,
    });

    const result = await store.resolve("ipc-req-10", APPROVAL_DECISION.ALLOW);

    expect(mockInvoke).toHaveBeenCalledWith("resolve_local_ipc_approval", {
      requestId: "ipc-req-10",
      decision: "allow",
      reason: null,
    });
    expect(result).toEqual({
      requestId: "ipc-req-10",
      decision: "allow",
      reason: null,
    });
    expect(store.current).toEqual(second);
    expect(store.submitError).toBe("");
    expect(store.submitting).toBe(false);

    dispose();
  });

  it("captures submitError and retains item when resolve_local_ipc_approval fails", async () => {
    const store = createLocalIpcApprovalsStore();
    const dispose = store.init();

    const item = makePrompt({ requestId: "ipc-req-err" });
    listeners.get("local-ipc://approval-required")?.({ payload: item });

    mockInvoke.mockRejectedValueOnce("No pending request");

    const result = await store.resolve(
      "ipc-req-err",
      APPROVAL_DECISION.DENY,
      "User denied",
    );

    expect(result).toBeNull();
    expect(store.submitError).toBe("No pending request");
    expect(store.current).toEqual(item);
    expect(store.submitting).toBe(false);

    dispose();
  });
});
