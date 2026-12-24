import process from "node:process";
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
  onLocalIpcApprovalRequired,
  onLocalIpcApprovalResolved,
  onOpenTaskPr,
  onPrPollStatus,
  onPrUpdated,
  onTaskAgentTerminal,
  onTaskPrUpdated,
  onTaskStepLog,
  onTaskStepUpdated,
  onTaskTelemetryUpdated,
  onTerminalExit,
  onTerminalExitWithReady,
  onTerminalOutput,
  onTerminalOutputWithReady,
  subscribe,
  subscribeWithReady,
} from "./events.js";

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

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

describe("events.js subscribe & subscribeWithReady", () => {
  it("delivers unwrapped event.payload (and event) to handler", async () => {
    const unlistenSpy = vi.fn();
    let capturedCallback = null;
    listenMock.mockImplementationOnce(async (_name, cb) => {
      capturedCallback = cb;
      return unlistenSpy;
    });

    const handler = vi.fn();
    const unsubscribe = subscribe("task-step-log", handler);

    expect(typeof unsubscribe).toBe("function");
    expect(listenMock).toHaveBeenCalledTimes(1);
    expect(listenMock).toHaveBeenCalledWith(
      "task-step-log",
      expect.any(Function),
    );

    const payload = { task_id: 1, step_key: "s1", chunk: "hello\n" };
    const rawEvent = { event: "task-step-log", id: 42, payload };
    capturedCallback(rawEvent);

    expect(handler).toHaveBeenCalledTimes(1);
    expect(handler).toHaveBeenCalledWith(payload, rawEvent);

    await flushMicrotasks();
    unsubscribe();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);
  });

  it("stops delivering events and is idempotent when unsubscribe() is called after resolution", async () => {
    const unlistenSpy = vi.fn();
    let capturedCallback = null;
    listenMock.mockImplementationOnce(async (_name, cb) => {
      capturedCallback = cb;
      return unlistenSpy;
    });

    const handler = vi.fn();
    const unsubscribe = subscribe("pr-updated", handler);
    await flushMicrotasks();

    capturedCallback({ event: "pr-updated", id: 1, payload: { task_id: 1 } });
    expect(handler).toHaveBeenCalledTimes(1);

    unsubscribe();
    unsubscribe();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);

    capturedCallback({ event: "pr-updated", id: 2, payload: { task_id: 2 } });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it("immediately invokes unlisten and suppresses events if unsubscribed while listen() is pending", async () => {
    const deferred = createDeferred();
    const unlistenSpy = vi.fn();
    let capturedCallback = null;
    listenMock.mockImplementationOnce((_name, cb) => {
      capturedCallback = cb;
      return deferred.promise;
    });

    const handler = vi.fn();
    const unsubscribe = subscribe("terminal-output-1", handler);

    // Unsubscribe before listen() settles
    unsubscribe();
    expect(unlistenSpy).not.toHaveBeenCalled();

    // Even if an event fires before or after unlisten, handler must not run
    capturedCallback({
      event: "terminal-output-1",
      id: 1,
      payload: [65, 66],
    });
    expect(handler).not.toHaveBeenCalled();

    deferred.resolve(unlistenSpy);
    await flushMicrotasks();

    expect(unlistenSpy).toHaveBeenCalledTimes(1);
    capturedCallback({ event: "terminal-output-1", id: 2, payload: [67] });
    expect(handler).not.toHaveBeenCalled();
  });

  it("handles listen() rejections before dispose via onError or console.warn without unhandled rejections", async () => {
    const err = new Error("ipc failed");
    const onError = vi.fn();
    listenMock.mockRejectedValueOnce(err);

    subscribe("task-step-log", vi.fn(), { onError });
    await flushMicrotasks();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError).toHaveBeenCalledWith({
      name: "TransportError",
      kind: "subscription",
      code: "subscription_failed",
      message: "ipc failed",
      source: "tauri",
      target: "task-step-log",
      rawCode: null,
      details: null,
      retryable: false,
    });

    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err2 = new Error("fallback warn");
    listenMock.mockRejectedValueOnce(err2);

    subscribe("pr-poll-status", vi.fn());
    await flushMicrotasks();
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      "Failed to subscribe to pr-poll-status:",
      {
        name: "TransportError",
        kind: "subscription",
        code: "subscription_failed",
        message: "fallback warn",
        source: "tauri",
        target: "pr-poll-status",
        rawCode: null,
        details: null,
        retryable: false,
      },
    );
  });

  it("suppresses onError and console.warn if unsubscribed before listen() rejects", async () => {
    const deferred = createDeferred();
    listenMock.mockReturnValueOnce(deferred.promise);
    const onError = vi.fn();
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const unsubscribe = subscribe("task-step-log", vi.fn(), { onError });
    unsubscribe();

    deferred.reject(new Error("late failure"));
    await flushMicrotasks();

    expect(onError).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
  });

  it("subscribeWithReady resolves ready after listen() settles, rejects on failure, and handles pending unsubscribe", async () => {
    const deferred = createDeferred();
    const unlistenSpy = vi.fn();
    let capturedCallback = null;
    listenMock.mockImplementationOnce((_name, cb) => {
      capturedCallback = cb;
      return deferred.promise;
    });

    const handler = vi.fn();
    const sub = subscribeWithReady("terminal-output-9", handler);

    let settled = false;
    sub.ready.then(() => {
      settled = true;
    });
    await flushMicrotasks();
    expect(settled).toBe(false);

    deferred.resolve(unlistenSpy);
    await sub.ready;
    expect(settled).toBe(true);

    capturedCallback({ event: "terminal-output-9", id: 1, payload: [72, 105] });
    expect(handler).toHaveBeenCalledWith([72, 105], expect.any(Object));

    sub.unsubscribe();
    sub.unsubscribe();
    expect(unlistenSpy).toHaveBeenCalledTimes(1);

    // Unmount while pending
    const deferredPending = createDeferred();
    const unlistenPendingSpy = vi.fn();
    listenMock.mockReturnValueOnce(deferredPending.promise);
    const subPending = subscribeWithReady("terminal-exit-9", vi.fn());
    subPending.unsubscribe();
    deferredPending.resolve(unlistenPendingSpy);
    await flushMicrotasks();
    expect(unlistenPendingSpy).toHaveBeenCalledTimes(1);

    // Rejection propagates on await sub.ready
    const boom = new Error("listen boom");
    listenMock.mockRejectedValueOnce(boom);
    const subErr = subscribeWithReady("terminal-output-bad", vi.fn());
    await expect(subErr.ready).rejects.toThrow("listen boom");
  });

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
    ["onLlmDownloadProgress", onLlmDownloadProgress, "llm-download-progress"],
    ["onPrPollStatus", onPrPollStatus, "pr-poll-status"],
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

  it("typed terminal helpers subscribe to terminal-output-<id> and terminal-exit-<id>", async () => {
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

  describe.each([
    [
      "subscribe",
      (channel, handler) => {
        const unsubscribe = subscribe(channel, handler);
        return { unsubscribe, ready: null };
      },
    ],
    [
      "subscribeWithReady",
      (channel, handler) => subscribeWithReady(channel, handler),
    ],
  ])("%s guards failing unlisten callbacks", (_label, createSub) => {
    it("guards pending-unmount when async unlisten rejects without unhandledRejection and stays idempotent", async () => {
      const deferred = createDeferred();
      const unlistenErr = new Error("tauri plugin:event|unlisten rejected");
      const unlistenSpy = vi.fn().mockRejectedValue(unlistenErr);
      listenMock.mockReturnValueOnce(deferred.promise);

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);

      try {
        const sub = createSub("task-step-log", vi.fn());
        sub.unsubscribe();
        sub.unsubscribe();

        deferred.resolve(unlistenSpy);
        await flushMicrotasks();

        sub.unsubscribe();
        expect(unlistenSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith(
          "Failed to unlisten Tauri event:",
          unlistenErr,
        );
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });

    it("guards post-resolve unsubscribe() when async unlisten rejects without unhandledRejection and stays idempotent", async () => {
      const unlistenErr = new Error("post-resolve async unlisten failed");
      const unlistenSpy = vi.fn().mockRejectedValue(unlistenErr);
      listenMock.mockResolvedValueOnce(unlistenSpy);

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);

      try {
        const sub = createSub("pr-updated", vi.fn());
        if (sub.ready) {
          await sub.ready;
        } else {
          await flushMicrotasks();
        }

        expect(() => sub.unsubscribe()).not.toThrow();
        expect(() => sub.unsubscribe()).not.toThrow();
        await flushMicrotasks();

        expect(unlistenSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith(
          "Failed to unlisten Tauri event:",
          unlistenErr,
        );
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });

    it("guards pending-unmount when unlisten throws synchronously without unhandledRejection and stays idempotent", async () => {
      const deferred = createDeferred();
      const syncErr = new Error("pending sync unlisten boom");
      const unlistenSpy = vi.fn(() => {
        throw syncErr;
      });
      listenMock.mockReturnValueOnce(deferred.promise);

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);

      try {
        const sub = createSub("terminal-output-1", vi.fn());
        sub.unsubscribe();

        deferred.resolve(unlistenSpy);
        await flushMicrotasks();

        sub.unsubscribe();
        expect(unlistenSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith(
          "Failed to unlisten Tauri event:",
          syncErr,
        );
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });

    it("guards post-resolve unsubscribe() when unlisten throws synchronously so sibling cleanup continues", async () => {
      const syncErr = new Error("post-resolve sync unlisten boom");
      const throwingUnlisten = vi.fn(() => {
        throw syncErr;
      });
      const siblingUnlisten = vi.fn();
      listenMock
        .mockResolvedValueOnce(throwingUnlisten)
        .mockResolvedValueOnce(siblingUnlisten);

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const unhandled = [];
      const onUnhandled = (reason) => unhandled.push(reason);
      process.on("unhandledRejection", onUnhandled);

      try {
        const sub1 = createSub("task-step-log", vi.fn());
        const sub2 = createSub("task-step-updated", vi.fn());
        if (sub1.ready && sub2.ready) {
          await Promise.all([sub1.ready, sub2.ready]);
        } else {
          await flushMicrotasks();
        }

        expect(() => {
          sub1.unsubscribe();
          sub2.unsubscribe();
        }).not.toThrow();

        // Idempotent on repeat call
        expect(() => sub1.unsubscribe()).not.toThrow();
        await flushMicrotasks();

        expect(throwingUnlisten).toHaveBeenCalledTimes(1);
        expect(siblingUnlisten).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledWith(
          "Failed to unlisten Tauri event:",
          syncErr,
        );
        expect(unhandled).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    });
  });

  it("subscribes to local-ipc approval lifecycle events", async () => {
    const unlistenRequired = vi.fn();
    const unlistenResolved = vi.fn();
    let requiredCb = null;
    let resolvedCb = null;
    listenMock
      .mockImplementationOnce(async (_name, cb) => {
        requiredCb = cb;
        return unlistenRequired;
      })
      .mockImplementationOnce(async (_name, cb) => {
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
    requiredCb({ event: "local-ipc://approval-required", payload: reqPayload });
    resolvedCb({ event: "local-ipc://approval-resolved", payload: resPayload });

    expect(onRequired).toHaveBeenCalledWith(reqPayload, expect.any(Object));
    expect(onResolved).toHaveBeenCalledWith(resPayload, expect.any(Object));

    await flushMicrotasks();
    unsub1();
    unsub2();
    expect(unlistenRequired).toHaveBeenCalledTimes(1);
    expect(unlistenResolved).toHaveBeenCalledTimes(1);
  });
});
