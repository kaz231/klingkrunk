import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(),
}));

import { getDebugLogsEnabled, setDebugLogsEnabled } from "./logs.js";

describe("desktop/logs.ts", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps debug log preference commands accurately", async () => {
    invokeMock.mockResolvedValueOnce(false);
    await expect(getDebugLogsEnabled()).resolves.toBe(false);
    expect(invokeMock).toHaveBeenCalledWith("get_debug_logs_enabled");

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(setDebugLogsEnabled(true)).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("set_debug_logs_enabled", {
      enabled: true,
    });
  });
});
