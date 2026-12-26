import { afterEach, describe, expect, it, vi } from "vitest";
import {
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  createTransportError,
  getTransportErrorMessage,
  isTransportError,
  normalizeTransportError,
} from "./errors.js";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("transport/errors.ts", () => {
  it("normalizes string errors into plain JSON-serializable TransportError objects", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    const normalized = normalizeTransportError("dirty worktree", {
      kind: TRANSPORT_ERROR_KIND.COMMAND,
      defaultCode: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
      target: "archive_task",
      source: "tauri",
    });

    expect(warnSpy).not.toHaveBeenCalled();
    expect(Object.getPrototypeOf(normalized)).toBe(Object.prototype);
    expect(normalized instanceof Error).toBe(false);
    expect(isTransportError(normalized)).toBe(true);
    expect(normalized).toEqual({
      name: "TransportError",
      kind: "command",
      code: "command_failed",
      message: "dirty worktree",
      source: "tauri",
      target: "archive_task",
      rawCode: null,
      details: null,
      retryable: false,
    });

    const roundtripped = JSON.parse(JSON.stringify(normalized));
    expect(roundtripped).toEqual(normalized);
    expect(String(normalized)).toBe("dirty worktree");
  });

  it("normalizes Error instances into TransportError objects", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = new Error("listen boom");

    const normalized = normalizeTransportError(err, {
      kind: TRANSPORT_ERROR_KIND.SUBSCRIPTION,
      defaultCode: TRANSPORT_ERROR_CODE.SUBSCRIPTION_FAILED,
      target: "terminal-output-1",
      source: "tauri",
    });

    expect(warnSpy).not.toHaveBeenCalled();
    expect(normalized).toEqual({
      name: "TransportError",
      kind: "subscription",
      code: "subscription_failed",
      message: "listen boom",
      source: "tauri",
      target: "terminal-output-1",
      rawCode: null,
      details: null,
      retryable: false,
    });
  });

  it("validates and transforms the single canonical structured error shape", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const circularDetails: { nested: Record<string, unknown> } = {
      nested: {},
    };
    circularDetails.nested.self = circularDetails;
    circularDetails.nested.fn = () => {};
    circularDetails.nested.nanVal = Number.NaN;
    circularDetails.nested.big = 42n;

    const normalized = normalizeTransportError(
      {
        code: TRANSPORT_ERROR_CODE.TIMEOUT,
        message: "  Request timed out  ",
        rawCode: "ETIMEDOUT",
        details: circularDetails,
      },
      {
        kind: TRANSPORT_ERROR_KIND.COMMAND,
        defaultCode: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
        target: "fetch_project_origin",
        source: "tauri",
      },
    );

    expect(warnSpy).not.toHaveBeenCalled();
    expect(isTransportError(normalized)).toBe(true);
    expect(normalized).toEqual({
      name: "TransportError",
      kind: "command",
      code: "timeout",
      message: "Request timed out",
      source: "tauri",
      target: "fetch_project_origin",
      rawCode: "ETIMEDOUT",
      details: {
        nested: {
          self: {
            nested: "[Circular]",
          },
          nanVal: "NaN",
          big: "42",
        },
      },
      retryable: true,
    });
    expect(() => JSON.stringify(normalized)).not.toThrow();
  });

  it("logs unexpected error shapes and returns fallback TransportError", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const unexpectedInputs: unknown[] = [
      null,
      undefined,
      "",
      "   ",
      42,
      { error: "wrong field name" },
      { message: "bad payload", errorCode: "E_FAIL" },
      { message: "bad payload", code: 503 },
      { message: "bad payload", extraField: true },
    ];

    for (const input of unexpectedInputs) {
      const normalized = normalizeTransportError(input, {
        kind: TRANSPORT_ERROR_KIND.COMMAND,
        defaultCode: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
        target: "create_task",
        source: "tauri",
      });
      expect(normalized).toEqual({
        name: "TransportError",
        kind: "command",
        code: "command_failed",
        message: "Unknown transport error",
        source: "tauri",
        target: "create_task",
        rawCode: null,
        details: null,
        retryable: false,
      });
    }

    expect(warnSpy).toHaveBeenCalledTimes(unexpectedInputs.length);
    expect(warnSpy).toHaveBeenCalledWith(
      "Unexpected transport error shape:",
      expect.objectContaining({
        error: expect.anything(),
        issues: expect.any(Array),
      }),
    );
  });

  it("is idempotent when given an existing TransportError and backfills missing context", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const initial = createTransportError({
      message: "Backend rejected",
      code: TRANSPORT_ERROR_CODE.PERMISSION_DENIED,
    });

    const enriched = normalizeTransportError(initial, {
      kind: TRANSPORT_ERROR_KIND.COMMAND,
      defaultCode: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
      target: "delete_project_workflow",
      source: "tauri",
    });

    expect(warnSpy).not.toHaveBeenCalled();
    expect(enriched).toEqual({
      name: "TransportError",
      kind: "command",
      code: "permission_denied",
      message: "Backend rejected",
      source: "transport",
      target: "delete_project_workflow",
      rawCode: null,
      details: null,
      retryable: false,
    });
  });

  it("getTransportErrorMessage returns readable message across valid shapes and logs unexpected ones", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const normalized = createTransportError({
      kind: TRANSPORT_ERROR_KIND.COMMAND,
      code: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
      message: "Failed to save",
    });
    expect(getTransportErrorMessage(normalized)).toBe("Failed to save");
    expect(getTransportErrorMessage(new Error("Boom"))).toBe("Boom");
    expect(getTransportErrorMessage("raw text")).toBe("raw text");
    expect(warnSpy).not.toHaveBeenCalled();

    expect(getTransportErrorMessage(null)).toBe("Unknown transport error");
    expect(getTransportErrorMessage({ error: "unexpected" })).toBe(
      "Unknown transport error",
    );
    expect(warnSpy).toHaveBeenCalledTimes(2);
  });
});
