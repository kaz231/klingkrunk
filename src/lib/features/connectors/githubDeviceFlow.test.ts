// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  computeNextPollIntervalSecs,
  createGithubDeviceFlow,
  getPollDelayMs,
  type GithubDeviceFlowController,
  type GithubDeviceFlowPollLike,
  type GithubDeviceFlowState,
} from "./githubDeviceFlow.js";
import type { GithubDeviceFlowStart } from "./types.js";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("githubDeviceFlow", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("interval helpers", () => {
    it("computes slow_down interval with explicit server value or +5 fallback", () => {
      expect(computeNextPollIntervalSecs(5, 12)).toBe(12);
      expect(computeNextPollIntervalSecs(5, 0.5)).toBe(1);
      expect(computeNextPollIntervalSecs(5, null)).toBe(10);
      expect(computeNextPollIntervalSecs(10, 0)).toBe(15);
      expect(computeNextPollIntervalSecs(undefined, undefined)).toBe(10);
    });

    it("computes millisecond poll delay clamped to at least 1s", () => {
      expect(getPollDelayMs(5)).toBe(5000);
      expect(getPollDelayMs(0.25)).toBe(1000);
      expect(getPollDelayMs(0)).toBe(5000);
      expect(getPollDelayMs(null)).toBe(5000);
    });
  });

  describe("createGithubDeviceFlow", () => {
    it("handles start -> pending -> slow_down (fallback & explicit) -> connected and clears flow before onConnected", async () => {
      vi.useFakeTimers();
      const nowMs = 1000;
      const states: GithubDeviceFlowState[] = [];
      const order: Array<
        | { flowAtOnConnected: GithubDeviceFlowStart | null }
        | { emittedFlow: GithubDeviceFlowStart | null }
      > = [];

      const startFlow = vi.fn().mockResolvedValue({
        device_code: "dev-1",
        user_code: "ABCD-1234",
        verification_uri: "https://github.com/login/device",
        expires_in: 900,
        interval: 5,
        client_id: "cid-1",
      });
      const pollFlow = vi
        .fn()
        .mockResolvedValueOnce({ status: "pending" })
        .mockResolvedValueOnce({ status: "slow_down" })
        .mockResolvedValueOnce({ status: "slow_down", interval: 15 })
        .mockResolvedValueOnce({ status: "connected" });

      const onConnected = vi.fn(async () => {
        order.push({
          flowAtOnConnected: controller.getState().flow,
        });
      });

      const controller: GithubDeviceFlowController = createGithubDeviceFlow({
        startFlow,
        pollFlow,
        onConnected,
        onStateChange: (s) => {
          states.push(s);
          order.push({ emittedFlow: s.flow });
        },
        now: () => nowMs,
      });

      await controller.start();
      expect(controller.getState()).toMatchObject({
        starting: false,
        error: "",
        flow: { user_code: "ABCD-1234", interval: 5 },
      });

      // 5s -> pending
      await vi.advanceTimersByTimeAsync(4999);
      expect(pollFlow).toHaveBeenCalledTimes(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(pollFlow).toHaveBeenCalledTimes(1);

      // 5s -> slow_down (no explicit interval -> 5 + 5 = 10s)
      await vi.advanceTimersByTimeAsync(5000);
      expect(pollFlow).toHaveBeenCalledTimes(2);
      expect(controller.getState().flow?.interval).toBe(10);

      // Must wait full 10s (not 5s)
      await vi.advanceTimersByTimeAsync(9999);
      expect(pollFlow).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(1);
      expect(pollFlow).toHaveBeenCalledTimes(3);
      expect(controller.getState().flow?.interval).toBe(15);

      // 15s -> connected
      await vi.advanceTimersByTimeAsync(15000);
      expect(pollFlow).toHaveBeenCalledTimes(4);
      expect(onConnected).toHaveBeenCalledTimes(1);
      expect(controller.getState()).toEqual({
        starting: false,
        flow: null,
        error: "",
      });
      expect(order.find((e) => "flowAtOnConnected" in e)).toEqual({
        flowAtOnConnected: null,
      });

      // No orphan timers remain
      await vi.advanceTimersByTimeAsync(60000);
      expect(pollFlow).toHaveBeenCalledTimes(4);
      expect(states.length).toBeGreaterThan(0);
    });

    it("handles expired, denied, error, poll rejection, onConnected rejection, and client-side expiry", async () => {
      vi.useFakeTimers();
      let nowMs = 0;

      const outcomes: GithubDeviceFlowPollLike[] = [
        { status: "expired" },
        { status: "denied", error: "User denied access" },
        { status: "error", error: "Network failure" },
      ];

      for (const outcome of outcomes) {
        const controller = createGithubDeviceFlow({
          startFlow: vi.fn().mockResolvedValue({
            device_code: "dev",
            user_code: "CODE",
            verification_uri: "https://github.com/login/device",
            expires_in: 600,
            interval: 2,
            client_id: "cid",
          }),
          pollFlow: vi.fn().mockResolvedValue(outcome),
          now: () => nowMs,
        });
        await controller.start();
        await vi.advanceTimersByTimeAsync(2000);
        expect(controller.getState().flow).toBeNull();
        expect(controller.getState().error).toBe(
          outcome.error || `GitHub authorization ${outcome.status}`,
        );
      }

      // pollFlow rejection
      const rejectPoll = createGithubDeviceFlow({
        startFlow: vi.fn().mockResolvedValue({
          device_code: "dev",
          user_code: "CODE",
          verification_uri: "https://github.com/login/device",
          expires_in: 600,
          interval: 2,
          client_id: "cid",
        }),
        pollFlow: vi.fn().mockRejectedValue(new Error("offline")),
      });
      await rejectPoll.start();
      await vi.advanceTimersByTimeAsync(2000);
      expect(rejectPoll.getState().flow).toBeNull();
      expect(rejectPoll.getState().error).toContain("offline");

      // onConnected rejection
      const rejectConnected = createGithubDeviceFlow({
        startFlow: vi.fn().mockResolvedValue({
          device_code: "dev",
          user_code: "CODE",
          verification_uri: "https://github.com/login/device",
          expires_in: 600,
          interval: 2,
          client_id: "cid",
        }),
        pollFlow: vi.fn().mockResolvedValue({ status: "connected" }),
        onConnected: vi.fn().mockRejectedValue(new Error("db failed")),
      });
      await rejectConnected.start();
      await vi.advanceTimersByTimeAsync(2000);
      expect(rejectConnected.getState().flow).toBeNull();
      expect(rejectConnected.getState().error).toContain("db failed");

      // Client-side expires_in timeout
      nowMs = 10_000;
      const pollExpiry = vi.fn().mockResolvedValue({ status: "pending" });
      const expiring = createGithubDeviceFlow({
        startFlow: vi.fn().mockResolvedValue({
          device_code: "dev",
          user_code: "CODE",
          verification_uri: "https://github.com/login/device",
          expires_in: 10,
          interval: 5,
          client_id: "cid",
        }),
        pollFlow: pollExpiry,
        now: () => nowMs,
      });
      await expiring.start();
      nowMs = 20_000;
      await vi.advanceTimersByTimeAsync(5000);
      expect(expiring.getState().flow).toBeNull();
      expect(expiring.getState().error).toBe("GitHub authorization expired");
    });

    it("cancels safely before timer, mid-startFlow, mid-pollFlow (all outcomes), and on dispose()", async () => {
      vi.useFakeTimers();

      // 1) cancel() mid-startFlow prevents orphan flow/timer
      const startDef = createDeferred<GithubDeviceFlowStart>();
      const pollAfterCancel = vi.fn();
      const ctrl1 = createGithubDeviceFlow({
        startFlow: () => startDef.promise,
        pollFlow: pollAfterCancel,
      });
      const startPromise = ctrl1.start();
      expect(ctrl1.getState().starting).toBe(true);
      ctrl1.cancel();
      expect(ctrl1.getState().starting).toBe(false);
      startDef.resolve({
        device_code: "dev",
        user_code: "CODE",
        verification_uri: "https://github.com/login/device",
        expires_in: 600,
        interval: 2,
        client_id: "cid",
      });
      await startPromise;
      await vi.advanceTimersByTimeAsync(10000);
      expect(ctrl1.getState().flow).toBeNull();
      expect(pollAfterCancel).not.toHaveBeenCalled();

      // 2) cancel() mid-pollFlow suppresses pending/slow_down/connected responses
      const lateResults: GithubDeviceFlowPollLike[] = [
        { status: "pending" },
        { status: "slow_down", interval: 10 },
        { status: "connected" },
      ];
      for (const lateResult of lateResults) {
        const pollDef = createDeferred<GithubDeviceFlowPollLike>();
        const onConnected = vi.fn();
        const pollMock = vi.fn(() => pollDef.promise);
        const ctrl2 = createGithubDeviceFlow({
          startFlow: vi.fn().mockResolvedValue({
            device_code: "dev",
            user_code: "CODE",
            verification_uri: "https://github.com/login/device",
            expires_in: 600,
            interval: 2,
            client_id: "cid",
          }),
          pollFlow: pollMock,
          onConnected,
        });
        await ctrl2.start();
        await vi.advanceTimersByTimeAsync(2000);
        expect(pollMock).toHaveBeenCalledTimes(1);

        ctrl2.cancel();
        pollDef.resolve(lateResult);
        await Promise.resolve();
        await Promise.resolve();

        expect(ctrl2.getState().flow).toBeNull();
        expect(onConnected).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(20000);
        expect(pollMock).toHaveBeenCalledTimes(1);
      }

      // 3) dispose() clears timers and suppresses post-dispose emissions
      const onStateChange = vi.fn();
      const pollDispose = createDeferred<GithubDeviceFlowPollLike>();
      const ctrl3 = createGithubDeviceFlow({
        startFlow: vi.fn().mockResolvedValue({
          device_code: "dev",
          user_code: "CODE",
          verification_uri: "https://github.com/login/device",
          expires_in: 600,
          interval: 2,
          client_id: "cid",
        }),
        pollFlow: () => pollDispose.promise,
        onStateChange,
      });
      await ctrl3.start();
      await vi.advanceTimersByTimeAsync(2000);
      const callsBeforeDispose = onStateChange.mock.calls.length;
      ctrl3.dispose();
      pollDispose.resolve({ status: "connected" });
      await Promise.resolve();
      expect(onStateChange.mock.calls.length).toBe(callsBeforeDispose);
    });
  });
});
