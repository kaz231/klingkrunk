import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventPayloadHandler } from "$lib/transport/types.js";

const { listenMock } = vi.hoisted(() => ({
  listenMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import {
  onGithubCredentialsExpired,
  onLlmDownloadProgress,
  onLlmUsageRecorded,
} from "./subscriptions.js";

type ListenCallback = (event: {
  event: string;
  id: number;
  payload: unknown;
}) => void;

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

describe("connectors/subscriptions.ts", () => {
  it.each([
    [
      "onLlmDownloadProgress",
      onLlmDownloadProgress as (
        handler: EventPayloadHandler<unknown>,
      ) => () => void,
      "llm-download-progress",
    ],
    [
      "onLlmUsageRecorded",
      onLlmUsageRecorded as (
        handler: EventPayloadHandler<unknown>,
      ) => () => void,
      "llm-usage-recorded",
    ],
    [
      "onGithubCredentialsExpired",
      onGithubCredentialsExpired as (
        handler: EventPayloadHandler<unknown>,
      ) => () => void,
      "github-mcp-credentials-expired",
    ],
  ])(
    "%s subscribes to %s and unwraps payload",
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
      expect(unlistenSpy).toHaveBeenCalledTimes(1);
    },
  );
});
