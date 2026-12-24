import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

describe("connectors/subscriptions.js", () => {
  it.each([
    ["onLlmDownloadProgress", onLlmDownloadProgress, "llm-download-progress"],
    ["onLlmUsageRecorded", onLlmUsageRecorded, "llm-usage-recorded"],
    [
      "onGithubCredentialsExpired",
      onGithubCredentialsExpired,
      "github-mcp-credentials-expired",
    ],
  ])(
    "%s subscribes to %s and unwraps payload",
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
      expect(unlistenSpy).toHaveBeenCalledTimes(1);
    },
  );
});
