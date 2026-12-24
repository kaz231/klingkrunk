import { describe, expect, it } from "vitest";
import {
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  createTransportError,
  getTransportErrorMessage,
  isTransportError,
  normalizeTransportError,
} from "./errors.js";

describe("transport/errors.js", () => {
  it("normalizes string errors into plain JSON-serializable TransportError objects", () => {
    const normalized = normalizeTransportError("dirty worktree", {
      kind: TRANSPORT_ERROR_KIND.COMMAND,
      defaultCode: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
      target: "archive_task",
      source: "tauri",
    });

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

  it("normalizes Error instances and preserves structured error codes", () => {
    const err = new Error("listen boom");
    const normalized = normalizeTransportError(err, {
      kind: TRANSPORT_ERROR_KIND.SUBSCRIPTION,
      defaultCode: TRANSPORT_ERROR_CODE.SUBSCRIPTION_FAILED,
      target: "terminal-output-1",
      source: "tauri",
    });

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

    const errWithCode = Object.assign(new Error("Request timed out"), {
      code: "timeout",
    });
    const normalizedTimeout = normalizeTransportError(errWithCode, {
      kind: TRANSPORT_ERROR_KIND.COMMAND,
      defaultCode: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
      target: "fetch_project_origin",
      source: "tauri",
    });
    expect(normalizedTimeout.code).toBe(TRANSPORT_ERROR_CODE.TIMEOUT);
    expect(normalizedTimeout.rawCode).toBe("timeout");
    expect(normalizedTimeout.retryable).toBe(true);
  });

  it("normalizes structured objects, circular references, and non-JSON values safely", () => {
    const circular = { message: "bad payload", code: 503, nested: {} };
    circular.nested.self = circular;
    circular.nested.fn = () => {};
    circular.nested.nanVal = Number.NaN;
    circular.nested.big = 42n;

    const normalized = normalizeTransportError(circular, {
      kind: TRANSPORT_ERROR_KIND.COMMAND,
      defaultCode: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
      target: "create_task",
      source: "tauri",
    });

    expect(normalized.message).toBe("bad payload");
    expect(normalized.code).toBe("command_failed");
    expect(normalized.rawCode).toBe("503");
    expect(normalized.details).toEqual({
      nested: {
        self: {
          code: 503,
          message: "bad payload",
          nested: "[Circular]",
        },
        nanVal: "NaN",
        big: "42",
      },
    });
    expect(() => JSON.stringify(normalized)).not.toThrow();
  });

  it("normalizes null, undefined, and empty strings to fallback message", () => {
    for (const input of [null, undefined, "", "   "]) {
      const normalized = normalizeTransportError(input);
      expect(normalized).toEqual({
        name: "TransportError",
        kind: "unknown",
        code: "unknown",
        message: "Unknown transport error",
        source: "transport",
        target: null,
        rawCode: null,
        details: null,
        retryable: false,
      });
    }
  });

  it("is idempotent when given an existing TransportError and backfills missing context", () => {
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

  it("getTransportErrorMessage returns readable message across all error shapes", () => {
    const normalized = createTransportError({
      kind: TRANSPORT_ERROR_KIND.COMMAND,
      code: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
      message: "Failed to save",
    });
    expect(getTransportErrorMessage(normalized)).toBe("Failed to save");
    expect(getTransportErrorMessage(new Error("Boom"))).toBe("Boom");
    expect(getTransportErrorMessage("raw text")).toBe("raw text");
    expect(getTransportErrorMessage(null)).toBe("Unknown transport error");
  });
});
