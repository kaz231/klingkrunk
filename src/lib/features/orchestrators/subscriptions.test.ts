import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import { onOrchestratorUpdated } from "./subscriptions.js";

type ListenCallback = (event: {
  event: string;
  id: number;
  payload: unknown;
}) => void;

async function flushMicrotasks(rounds = 4): Promise<void> {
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

describe("features/orchestrators/subscriptions.ts", () => {
  it("onOrchestratorUpdated subscribes, unwraps payload, and unsubscribes idempotently", async () => {
    const unlistenSpy = vi.fn();
    let capturedCallback: ListenCallback | null = null;
    listenMock.mockImplementationOnce(
      async (_name: string, cb: ListenCallback) => {
        capturedCallback = cb;
        return unlistenSpy;
      },
    );

    const handler = vi.fn();
    const unsub = onOrchestratorUpdated(handler);
    expect(listenMock).toHaveBeenCalledWith(
      "orchestrator-updated",
      expect.any(Function),
    );

    const payload = { id: 42, status: "running" };
    capturedCallback!({
      event: "orchestrator-updated",
      id: 1,
      payload,
    });
    expect(handler).toHaveBeenCalledWith(payload, expect.any(Object));

    await flushMicrotasks();
    unsub();
    unsub();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });
});
