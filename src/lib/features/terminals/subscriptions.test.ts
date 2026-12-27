import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import {
  onTerminalExit,
  onTerminalExitWithReady,
  onTerminalOutput,
  onTerminalOutputWithReady,
} from "./subscriptions.js";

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

describe("features/terminals/subscriptions.ts", () => {
  it("typed terminal helpers subscribe to terminal-output-<id> and terminal-exit-<id> and clean up on unsubscribe", async () => {
    const unlistenOut = vi.fn();
    const unlistenExit = vi.fn();
    const unlistenOutReady = vi.fn();
    const unlistenExitReady = vi.fn();
    listenMock
      .mockResolvedValueOnce(unlistenOut)
      .mockResolvedValueOnce(unlistenExit)
      .mockResolvedValueOnce(unlistenOutReady)
      .mockResolvedValueOnce(unlistenExitReady);

    const outHandler = vi.fn();
    const exitHandler = vi.fn();
    const unsubOut = onTerminalOutput("abc", outHandler);
    const unsubExit = onTerminalExit("abc", exitHandler);

    expect(listenMock).toHaveBeenNthCalledWith(
      1,
      "terminal-output-abc",
      expect.any(Function),
    );
    expect(listenMock).toHaveBeenNthCalledWith(
      2,
      "terminal-exit-abc",
      expect.any(Function),
    );

    const outReady = onTerminalOutputWithReady("xyz", outHandler);
    const exitReady = onTerminalExitWithReady("xyz", exitHandler);
    await Promise.all([outReady.ready, exitReady.ready]);

    expect(listenMock).toHaveBeenNthCalledWith(
      3,
      "terminal-output-xyz",
      expect.any(Function),
    );
    expect(listenMock).toHaveBeenNthCalledWith(
      4,
      "terminal-exit-xyz",
      expect.any(Function),
    );

    await flushMicrotasks();
    unsubOut();
    unsubExit();
    outReady.unsubscribe();
    exitReady.unsubscribe();

    expect(unlistenOut).toHaveBeenCalledTimes(1);
    expect(unlistenExit).toHaveBeenCalledTimes(1);
    expect(unlistenOutReady).toHaveBeenCalledTimes(1);
    expect(unlistenExitReady).toHaveBeenCalledTimes(1);
  });
});
