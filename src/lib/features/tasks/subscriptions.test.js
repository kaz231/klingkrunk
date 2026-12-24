import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import {
  onOpenTaskPr,
  onPrPollStatus,
  onPrUpdated,
  onTaskAgentTerminal,
  onTaskCreated,
  onTaskPrUpdated,
  onTaskStepLog,
  onTaskStepUpdated,
  onTaskTelemetryUpdated,
} from "./subscriptions.js";

async function flushMicrotasks(rounds = 4) {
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

describe("features/tasks/subscriptions.js", () => {
  it.each([
    ["onTaskStepLog", onTaskStepLog, "task-step-log"],
    ["onTaskStepUpdated", onTaskStepUpdated, "task-step-updated"],
    ["onTaskAgentTerminal", onTaskAgentTerminal, "task-agent-terminal"],
    [
      "onTaskTelemetryUpdated",
      onTaskTelemetryUpdated,
      "task-telemetry-updated",
    ],
    ["onTaskPrUpdated", onTaskPrUpdated, "task-pr-updated"],
    ["onPrUpdated", onPrUpdated, "pr-updated"],
    ["onOpenTaskPr", onOpenTaskPr, "open-task-pr"],
    ["onPrPollStatus", onPrPollStatus, "pr-poll-status"],
    ["onTaskCreated", onTaskCreated, "task-created"],
  ])(
    "%s subscribes to %s, unwraps payload, and unsubscribes cleanly",
    async (_label, helper, expectedChannel) => {
      const unlistenSpy = vi.fn();
      let capturedCallback = null;
      listenMock.mockImplementationOnce(async (_name, cb) => {
        capturedCallback = cb;
        return unlistenSpy;
      });

      const handler = vi.fn();
      const unsub = helper(handler);
      expect(listenMock).toHaveBeenCalledWith(
        expectedChannel,
        expect.any(Function),
      );

      const samplePayload = { ok: true };
      capturedCallback({
        event: expectedChannel,
        id: 1,
        payload: samplePayload,
      });
      expect(handler).toHaveBeenCalledWith(samplePayload, expect.any(Object));

      await flushMicrotasks();
      unsub();
      unsub();
      expect(unlistenSpy).toHaveBeenCalledTimes(1);
    },
  );
});
