import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import { onIssueDraftProgress } from "./subscriptions.js";

async function flushMicrotasks(rounds = 6) {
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

describe("issue-specs/subscriptions.js", () => {
  it("subscribes to issue-draft-progress and unwraps payload", async () => {
    const unlistenSpy = vi.fn();
    let capturedCallback = null;
    listenMock.mockImplementationOnce(async (_name, cb) => {
      capturedCallback = cb;
      return unlistenSpy;
    });

    const handler = vi.fn();
    const unsub = onIssueDraftProgress(handler);
    expect(listenMock).toHaveBeenCalledWith(
      "issue-draft-progress",
      expect.any(Function),
    );

    const payload = { request_id: "req-1", message: "Working", kind: "info" };
    capturedCallback({ event: "issue-draft-progress", id: 1, payload });
    expect(handler).toHaveBeenCalledWith(payload, expect.any(Object));

    await flushMicrotasks();
    unsub();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });
});
