import type { Mock } from "vitest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  isTransportError,
} from "./errors.js";
import {
  TAURI_TRANSPORT_SOURCE,
  createTauriTransport,
  type TauriTransportDeps,
} from "./tauri.js";
import type { Transport, TransportEvent } from "./types.js";

function createDeferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushMicrotasks(rounds = 6): Promise<void> {
  for (let i = 0; i < rounds; i += 1) {
    await Promise.resolve();
  }
}

describe("transport/tauri.ts", () => {
  let invokeMock: Mock;
  let listenMock: Mock;
  let transport: Transport;

  beforeEach(() => {
    invokeMock = vi.fn();
    listenMock = vi.fn();
    transport = createTauriTransport({
      invoke: invokeMock as unknown as NonNullable<
        TauriTransportDeps["invoke"]
      >,
      listen: listenMock as unknown as NonNullable<
        TauriTransportDeps["listen"]
      >,
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("request", () => {
    it("invokes command with 1 argument when args are omitted and returns result", async () => {
      const sentinel = [{ id: 1 }];
      invokeMock.mockResolvedValueOnce(sentinel);

      const result = await transport.request("list_tasks");

      expect(result).toBe(sentinel);
      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(invokeMock.mock.calls[0]).toHaveLength(1);
      expect(invokeMock).toHaveBeenCalledWith("list_tasks");
    });

    it("invokes command with 2 arguments when args object is provided", async () => {
      const sentinel = { id: 7 };
      invokeMock.mockResolvedValueOnce(sentinel);

      const result = await transport.request("add_project", {
        path: "/tmp/repo",
      });

      expect(result).toBe(sentinel);
      expect(invokeMock).toHaveBeenCalledTimes(1);
      expect(invokeMock).toHaveBeenCalledWith("add_project", {
        path: "/tmp/repo",
      });
    });

    it("normalizes string and Error rejections into JSON-serializable TransportError objects", async () => {
      invokeMock.mockRejectedValueOnce("No pending request");
      await expect(
        transport.request("resolve_local_ipc_approval", { requestId: "r-1" }),
      ).rejects.toEqual({
        name: "TransportError",
        kind: TRANSPORT_ERROR_KIND.COMMAND,
        code: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
        message: "No pending request",
        source: TAURI_TRANSPORT_SOURCE,
        target: "resolve_local_ipc_approval",
        rawCode: null,
        details: null,
        retryable: false,
      });

      invokeMock.mockRejectedValueOnce(new Error("pty write failed"));
      let caught: unknown = null;
      try {
        await transport.request("write_terminal", { id: "t-1", data: "ls" });
      } catch (err) {
        caught = err;
      }

      expect(isTransportError(caught)).toBe(true);
      expect(Object.getPrototypeOf(caught)).toBe(Object.prototype);
      expect(JSON.parse(JSON.stringify(caught))).toEqual(caught);
      expect(String(caught)).toBe("pty write failed");
      if (isTransportError(caught)) {
        expect(caught.target).toBe("write_terminal");
      }
    });

    it("normalizes synchronous throws from invoke", async () => {
      invokeMock.mockImplementationOnce(() => {
        throw new Error("Tauri runtime unavailable");
      });

      await expect(transport.request("list_projects")).rejects.toMatchObject({
        name: "TransportError",
        kind: TRANSPORT_ERROR_KIND.COMMAND,
        code: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
        message: "Tauri runtime unavailable",
        target: "list_projects",
      });
    });
  });

  describe("subscribe & subscribeWithReady", () => {
    it("unwraps event payloads and disposes cleanly after listen resolves", async () => {
      const unlistenSpy = vi.fn();
      let capturedCb: ((event: TransportEvent<unknown>) => void) | null = null;
      listenMock.mockImplementationOnce(
        async (_name: string, cb: (event: TransportEvent<unknown>) => void) => {
          capturedCb = cb;
          return unlistenSpy;
        },
      );

      const handler = vi.fn();
      const unsubscribe = transport.subscribe("task-step-log", handler);
      expect(listenMock).toHaveBeenCalledWith(
        "task-step-log",
        expect.any(Function),
      );

      const rawEvent = {
        event: "task-step-log",
        id: 7,
        payload: { task_id: 1, chunk: "line\n" },
      };
      capturedCb!(rawEvent);
      expect(handler).toHaveBeenCalledWith(rawEvent.payload, rawEvent);

      await flushMicrotasks();
      unsubscribe();
      unsubscribe();
      expect(unlistenSpy).toHaveBeenCalledTimes(1);

      capturedCb!(rawEvent);
      expect(handler).toHaveBeenCalledTimes(1);
    });

    it("immediately unlistens and suppresses events when disposed before listen resolves", async () => {
      const deferred = createDeferred<() => void>();
      const unlistenSpy = vi.fn();
      let capturedCb: ((event: TransportEvent<unknown>) => void) | null = null;
      listenMock.mockImplementationOnce(
        (_name: string, cb: (event: TransportEvent<unknown>) => void) => {
          capturedCb = cb;
          return deferred.promise;
        },
      );

      const handler = vi.fn();
      const sub = transport.subscribeWithReady("terminal-output-1", handler);
      sub.unsubscribe();

      capturedCb!({ event: "terminal-output-1", id: 1, payload: [65] });
      expect(handler).not.toHaveBeenCalled();

      deferred.resolve(unlistenSpy);
      await sub.ready;
      expect(unlistenSpy).toHaveBeenCalledTimes(1);

      capturedCb!({ event: "terminal-output-1", id: 2, payload: [66] });
      expect(handler).not.toHaveBeenCalled();
    });

    it("normalizes listen rejections for subscribe onError and subscribeWithReady ready", async () => {
      const err = new Error("ipc failed");
      const onError = vi.fn();
      listenMock.mockRejectedValueOnce(err);

      transport.subscribe("task-step-log", vi.fn(), { onError });
      await flushMicrotasks();

      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith({
        name: "TransportError",
        kind: TRANSPORT_ERROR_KIND.SUBSCRIPTION,
        code: TRANSPORT_ERROR_CODE.SUBSCRIPTION_FAILED,
        message: "ipc failed",
        source: TAURI_TRANSPORT_SOURCE,
        target: "task-step-log",
        rawCode: null,
        details: null,
        retryable: false,
      });

      listenMock.mockRejectedValueOnce("channel denied");
      const subErr = transport.subscribeWithReady("pr-updated", vi.fn());
      await expect(subErr.ready).rejects.toEqual({
        name: "TransportError",
        kind: TRANSPORT_ERROR_KIND.SUBSCRIPTION,
        code: TRANSPORT_ERROR_CODE.SUBSCRIPTION_FAILED,
        message: "channel denied",
        source: TAURI_TRANSPORT_SOURCE,
        target: "pr-updated",
        rawCode: null,
        details: null,
        retryable: false,
      });
    });

    it("suppresses onError and console.warn if unsubscribed before listen rejects", async () => {
      const deferred = createDeferred<() => void>();
      listenMock.mockReturnValueOnce(deferred.promise);
      const onError = vi.fn();
      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

      const unsubscribe = transport.subscribe("task-step-log", vi.fn(), {
        onError,
      });
      unsubscribe();

      deferred.reject(new Error("late failure"));
      await flushMicrotasks();

      expect(onError).not.toHaveBeenCalled();
      expect(warnSpy).not.toHaveBeenCalled();
    });

    it("guards sync and async unlisten failures without unhandledRejection", async () => {
      const asyncErr = new Error("async unlisten failed");
      const syncErr = new Error("sync unlisten failed");
      const asyncUnlisten = vi.fn().mockRejectedValue(asyncErr);
      const syncUnlisten = vi.fn(() => {
        throw syncErr;
      });
      listenMock
        .mockResolvedValueOnce(asyncUnlisten)
        .mockResolvedValueOnce(syncUnlisten);

      const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
      const nodeProcess = (
        globalThis as unknown as {
          process: {
            on(
              event: "unhandledRejection",
              listener: (reason: unknown) => void,
            ): void;
            off(
              event: "unhandledRejection",
              listener: (reason: unknown) => void,
            ): void;
          };
        }
      ).process;
      const unhandled: unknown[] = [];
      const onUnhandled = (reason: unknown) => unhandled.push(reason);
      nodeProcess.on("unhandledRejection", onUnhandled);

      try {
        const sub1 = transport.subscribeWithReady("e1", vi.fn());
        const sub2 = transport.subscribeWithReady("e2", vi.fn());
        await Promise.all([sub1.ready, sub2.ready]);

        expect(() => {
          sub1.unsubscribe();
          sub2.unsubscribe();
          sub1.unsubscribe();
          sub2.unsubscribe();
        }).not.toThrow();

        await flushMicrotasks();
        expect(asyncUnlisten).toHaveBeenCalledTimes(1);
        expect(syncUnlisten).toHaveBeenCalledTimes(1);
        expect(warnSpy).toHaveBeenCalledTimes(2);
        expect(unhandled).toEqual([]);
      } finally {
        nodeProcess.off("unhandledRejection", onUnhandled);
      }
    });
  });
});
