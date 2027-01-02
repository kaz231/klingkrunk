import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  EventPayloadHandler,
  SubscribeOptions,
} from "$lib/transport/types.js";

const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import {
  onOpenTaskPr,
  onOpenTaskWorkflow,
  onPrPollStatus,
  onPrUpdated,
  onTaskAgentTerminal,
  onTaskCreated,
  onTaskPrUpdated,
  onTaskStepLog,
  onTaskStepUpdated,
  onTaskTelemetryUpdated,
} from "./subscriptions.js";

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

type ListenCallback = (event: {
  event: string;
  id: number;
  payload: unknown;
}) => void;

type SubscribeHelper = (
  handler: EventPayloadHandler<never>,
  options?: SubscribeOptions,
) => () => void;

describe("features/tasks/subscriptions.ts", () => {
  it.each<[string, SubscribeHelper, string]>([
    ["onTaskStepLog", onTaskStepLog as SubscribeHelper, "task-step-log"],
    [
      "onTaskStepUpdated",
      onTaskStepUpdated as SubscribeHelper,
      "task-step-updated",
    ],
    [
      "onTaskAgentTerminal",
      onTaskAgentTerminal as SubscribeHelper,
      "task-agent-terminal",
    ],
    [
      "onTaskTelemetryUpdated",
      onTaskTelemetryUpdated as SubscribeHelper,
      "task-telemetry-updated",
    ],
    ["onTaskPrUpdated", onTaskPrUpdated as SubscribeHelper, "task-pr-updated"],
    ["onPrUpdated", onPrUpdated as SubscribeHelper, "pr-updated"],
    ["onOpenTaskPr", onOpenTaskPr as SubscribeHelper, "open-task-pr"],
    [
      "onOpenTaskWorkflow",
      onOpenTaskWorkflow as SubscribeHelper,
      "open-task-workflow",
    ],
    ["onPrPollStatus", onPrPollStatus as SubscribeHelper, "pr-poll-status"],
    ["onTaskCreated", onTaskCreated as SubscribeHelper, "task-created"],
  ])(
    "%s subscribes to %s, unwraps payload, and unsubscribes cleanly",
    async (_label, helper, expectedChannel) => {
      const unlistenSpy = vi.fn();
      let capturedCallback: ListenCallback | null = null;
      listenMock.mockImplementationOnce(
        async (_name: string, cb: ListenCallback) => {
          capturedCallback = cb;
          return unlistenSpy;
        },
      );

      const handler = vi.fn();
      const unsub = helper(handler);
      expect(listenMock).toHaveBeenCalledWith(
        expectedChannel,
        expect.any(Function),
      );

      const samplePayload = { ok: true };
      capturedCallback!({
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
