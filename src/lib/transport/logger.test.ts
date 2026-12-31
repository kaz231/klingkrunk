import { afterEach, describe, expect, it, vi } from "vitest";
import {
  FRONTEND_LOG_COMMAND,
  LOG_LEVEL,
  LOG_SOURCE,
  REDACTED_LOG_VALUE,
  buildFrontendLogEntry,
  createFrontendLogger,
} from "./logger.js";

describe("transport/logger.ts", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("builds entries matching the Canonical JSON Log Schema with redacted secrets", () => {
    const fixedDate = new Date("2026-01-15T12:34:56.789Z");
    const err = new Error("Bearer secret-jwt-token failed");
    const entry = buildFrontendLogEntry(
      LOG_LEVEL.ERROR,
      "features.issues",
      "Issue list could not be loaded due to error",
      {
        project_id: 7,
        access_token: "raw-token-value",
        request: {
          headers: { Authorization: "Bearer my-token" },
        },
      },
      err,
      () => fixedDate,
    );

    expect(entry.timestamp).toBe("2026-01-15T12:34:56.789Z");
    expect(entry.level).toBe("error");
    expect(entry.source).toBe(LOG_SOURCE.FRONTEND);
    expect(entry.target).toBe("features.issues");
    expect(entry.message).toBe("Issue list could not be loaded due to error");
    expect(entry.context.project_id).toBe(7);
    expect(entry.context.access_token).toBe(REDACTED_LOG_VALUE);
    expect(
      (entry.context.request as { headers: Record<string, unknown> }).headers
        .Authorization,
    ).toBe(REDACTED_LOG_VALUE);
    expect(entry.context.origin_error).toBe(
      `Bearer ${REDACTED_LOG_VALUE} failed`,
    );
    expect(typeof entry.context.stack_trace).toBe("string");
  });

  it("sends debug, info, warn, and error entries over IPC and swallows IPC failures", async () => {
    const invokeMock = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("ipc offline"));

    const fixedDate = new Date("2026-01-15T12:34:56.789Z");
    const testLogger = createFrontendLogger({
      invoke: invokeMock as unknown as NonNullable<
        Parameters<typeof createFrontendLogger>[0]
      >["invoke"],
      now: () => fixedDate,
    });

    testLogger.debug("features.issues", "Debug message", { project_id: 1 });
    testLogger.info("features.issues", "Info message", { project_id: 2 });
    testLogger.warn("features.issues", "Warn message", { project_id: 3 });
    testLogger.error(
      "features.issues",
      "Error message",
      { project_id: 4 },
      new Error("boom"),
    );

    await Promise.resolve();

    expect(invokeMock).toHaveBeenCalledTimes(4);
    expect(invokeMock).toHaveBeenNthCalledWith(1, FRONTEND_LOG_COMMAND, {
      level: "debug",
      target: "features.issues",
      message: "Debug message",
      context: { project_id: 1 },
      timestamp: "2026-01-15T12:34:56.789Z",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, FRONTEND_LOG_COMMAND, {
      level: "info",
      target: "features.issues",
      message: "Info message",
      context: { project_id: 2 },
      timestamp: "2026-01-15T12:34:56.789Z",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(3, FRONTEND_LOG_COMMAND, {
      level: "warn",
      target: "features.issues",
      message: "Warn message",
      context: { project_id: 3 },
      timestamp: "2026-01-15T12:34:56.789Z",
    });
    expect(invokeMock).toHaveBeenNthCalledWith(
      4,
      FRONTEND_LOG_COMMAND,
      expect.objectContaining({
        level: "error",
        target: "features.issues",
        message: "Error message",
        timestamp: "2026-01-15T12:34:56.789Z",
        context: expect.objectContaining({
          project_id: 4,
          origin_error: "boom",
          stack_trace: expect.any(String),
        }),
      }),
    );
  });

  it("falls back to console methods when Tauri IPC is unavailable", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const testLogger = createFrontendLogger({
      hasIpc: () => false,
    });

    testLogger.warn(
      "transport.tauri",
      "Failed to unlisten Tauri event",
      { event_name: "task-step-log" },
      new Error("unlisten failed"),
    );

    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(warnSpy).toHaveBeenCalledWith(
      "Failed to unlisten Tauri event",
      expect.objectContaining({
        event_name: "task-step-log",
        origin_error: "unlisten failed",
        stack_trace: expect.any(String),
      }),
    );
  });
});
