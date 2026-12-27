import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import {
  onAgentApprovalRequired,
  onAgentApprovalResolved,
  onLocalIpcApprovalRequired,
  onLocalIpcApprovalResolved,
} from "./subscriptions.js";

type ListenCallback = (event: { event: string; payload: unknown }) => void;

async function flushMicrotasks(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

beforeEach(() => {
  listenMock.mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("approvals/subscriptions.ts", () => {
  it("subscribes to agent approval lifecycle events", async () => {
    const unlistenRequired = vi.fn();
    const unlistenResolved = vi.fn();
    let requiredCb: ListenCallback | null = null;
    let resolvedCb: ListenCallback | null = null;
    listenMock
      .mockImplementationOnce(async (_name: string, cb: ListenCallback) => {
        requiredCb = cb;
        return unlistenRequired;
      })
      .mockImplementationOnce(async (_name: string, cb: ListenCallback) => {
        resolvedCb = cb;
        return unlistenResolved;
      });

    const onRequired = vi.fn();
    const onResolved = vi.fn();
    const unsub1 = onAgentApprovalRequired(onRequired);
    const unsub2 = onAgentApprovalResolved(onResolved);

    expect(listenMock).toHaveBeenNthCalledWith(
      1,
      "agent://approval-required",
      expect.any(Function),
    );
    expect(listenMock).toHaveBeenNthCalledWith(
      2,
      "agent://approval-resolved",
      expect.any(Function),
    );

    const payload = { requestId: "req-1", runId: "1:step_1" };
    requiredCb!({ event: "agent://approval-required", payload });
    resolvedCb!({ event: "agent://approval-resolved", payload });

    expect(onRequired).toHaveBeenCalledWith(payload, expect.any(Object));
    expect(onResolved).toHaveBeenCalledWith(payload, expect.any(Object));

    await flushMicrotasks();
    unsub1();
    unsub2();
    expect(unlistenRequired).toHaveBeenCalledTimes(1);
    expect(unlistenResolved).toHaveBeenCalledTimes(1);
  });

  it("subscribes to local-ipc approval lifecycle events", async () => {
    const unlistenRequired = vi.fn();
    const unlistenResolved = vi.fn();
    let requiredCb: ListenCallback | null = null;
    let resolvedCb: ListenCallback | null = null;
    listenMock
      .mockImplementationOnce(async (_name: string, cb: ListenCallback) => {
        requiredCb = cb;
        return unlistenRequired;
      })
      .mockImplementationOnce(async (_name: string, cb: ListenCallback) => {
        resolvedCb = cb;
        return unlistenResolved;
      });

    const onRequired = vi.fn();
    const onResolved = vi.fn();
    const unsub1 = onLocalIpcApprovalRequired(onRequired);
    const unsub2 = onLocalIpcApprovalResolved(onResolved);

    expect(listenMock).toHaveBeenNthCalledWith(
      1,
      "local-ipc://approval-required",
      expect.any(Function),
    );
    expect(listenMock).toHaveBeenNthCalledWith(
      2,
      "local-ipc://approval-resolved",
      expect.any(Function),
    );

    const reqPayload = {
      requestId: "ipc-req-1",
      method: "update_workflow",
      riskClass: "destructive",
    };
    const resPayload = {
      requestId: "ipc-req-1",
      decision: "allow",
      reason: null,
    };
    requiredCb!({
      event: "local-ipc://approval-required",
      payload: reqPayload,
    });
    resolvedCb!({
      event: "local-ipc://approval-resolved",
      payload: resPayload,
    });

    expect(onRequired).toHaveBeenCalledWith(reqPayload, expect.any(Object));
    expect(onResolved).toHaveBeenCalledWith(resPayload, expect.any(Object));

    await flushMicrotasks();
    unsub1();
    unsub2();
    expect(unlistenRequired).toHaveBeenCalledTimes(1);
    expect(unlistenResolved).toHaveBeenCalledTimes(1);
  });
});
