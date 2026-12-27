import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueDraftProgressEvent } from "./types.js";

const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import { onIssueDraftProgress } from "./subscriptions.js";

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

describe("issue-specs/subscriptions.ts", () => {
  it("subscribes to issue-draft-progress and unwraps payload", async () => {
    const unlistenSpy = vi.fn();
    let capturedCallback:
      | ((event: {
          event: string;
          id: number;
          payload: IssueDraftProgressEvent;
        }) => void)
      | null = null;
    listenMock.mockImplementationOnce(
      async (
        _name: string,
        cb: (event: {
          event: string;
          id: number;
          payload: IssueDraftProgressEvent;
        }) => void,
      ) => {
        capturedCallback = cb;
        return unlistenSpy;
      },
    );

    const handler = vi.fn();
    const unsub = onIssueDraftProgress(handler);
    expect(listenMock).toHaveBeenCalledWith(
      "issue-draft-progress",
      expect.any(Function),
    );

    const payload: IssueDraftProgressEvent = {
      request_id: "req-1",
      message: "Working",
      kind: "info",
    };
    capturedCallback!({ event: "issue-draft-progress", id: 1, payload });
    expect(handler).toHaveBeenCalledWith(payload, expect.any(Object));

    await flushMicrotasks();
    unsub();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });
});
