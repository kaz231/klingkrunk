import { describe, expect, it, vi } from "vitest";
import {
  createGuardedAction,
  isFailedActionResult,
  resolveActionErrorMessage,
} from "./asyncAction.js";

function createDeferred<T = unknown>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("asyncAction", () => {
  it("resolves human-readable error messages and failure results", () => {
    expect(resolveActionErrorMessage(new Error("Boom"))).toBe("Boom");
    expect(resolveActionErrorMessage({ ok: false, error: "Store error" })).toBe(
      "Store error",
    );
    expect(resolveActionErrorMessage("", "Fallback")).toBe("Fallback");
    expect(isFailedActionResult(false)).toBe(true);
    expect(isFailedActionResult({ ok: false })).toBe(true);
    expect(isFailedActionResult({ ok: true })).toBe(false);
    expect(isFailedActionResult(undefined)).toBe(false);
  });

  it("manages busy and error state around successful and failing actions", async () => {
    let busy = false;
    let error = "stale";
    const action = createGuardedAction({
      setBusy: (v) => {
        busy = v;
      },
      setError: (msg) => {
        error = msg;
      },
      fallbackError: "Fallback message",
      checkResultFailure: true,
    });

    const okResult = await action.run(async () => "done");
    expect(okResult).toBe("done");
    expect(busy).toBe(false);
    expect(error).toBe("");

    await action.run(async () => ({ ok: false, error: "Denied" }));
    expect(busy).toBe(false);
    expect(error).toBe("Denied");

    await action.run(async () => false);
    expect(error).toBe("Fallback message");

    await action.run(async () => {
      throw new Error("Network failure");
    });
    expect(busy).toBe(false);
    expect(error).toBe("Network failure");
  });

  it("ignores stale completions when scope changes, reset is called, or component disposes", async () => {
    let disposed = false;
    let scopeKey = 1;
    let busy = false;
    let error = "";
    const action = createGuardedAction({
      isDisposed: () => disposed,
      getScopeKey: () => scopeKey,
      setBusy: (v) => {
        busy = v;
      },
      setError: (msg) => {
        error = msg;
      },
    });

    // Scope changes while in flight -> error ignored, busy still cleared for latest seq
    const d1 = createDeferred();
    const p1 = action.run(() => d1.promise);
    expect(busy).toBe(true);
    scopeKey = 2;
    d1.reject(new Error("Stale scope error"));
    await p1;
    expect(error).toBe("");
    expect(busy).toBe(false);

    // Reset invalidates in-flight call
    const d2 = createDeferred();
    const p2 = action.run(() => d2.promise);
    expect(busy).toBe(true);
    action.reset();
    expect(busy).toBe(false);
    d2.reject(new Error("Reset error"));
    await p2;
    expect(error).toBe("");

    // Disposed ignores error and does not mutate busy after disposal
    const setBusySpy = vi.fn();
    const d3 = createDeferred();
    const p3 = action.run(() => d3.promise, { setBusy: setBusySpy });
    expect(setBusySpy).toHaveBeenCalledWith(true);
    disposed = true;
    d3.reject(new Error("Disposed error"));
    await p3;
    expect(error).toBe("");
    expect(setBusySpy).toHaveBeenCalledTimes(1);
  });
});
