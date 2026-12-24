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

import {
  getPreventDisplaySleepEnabled,
  getPreventSystemSleepEnabled,
  setPreventDisplaySleepEnabled,
  setPreventSystemSleepEnabled,
} from "./os.js";

describe("desktop/os.js", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps OS sleep preference commands accurately", async () => {
    invokeMock.mockResolvedValueOnce(true);
    await expect(getPreventSystemSleepEnabled()).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("get_prevent_system_sleep_enabled");

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(setPreventSystemSleepEnabled(true)).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith(
      "set_prevent_system_sleep_enabled",
      { enabled: true },
    );

    invokeMock.mockResolvedValueOnce(false);
    await expect(getPreventDisplaySleepEnabled()).resolves.toBe(false);
    expect(invokeMock).toHaveBeenCalledWith(
      "get_prevent_display_sleep_enabled",
    );

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(setPreventDisplaySleepEnabled(false)).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith(
      "set_prevent_display_sleep_enabled",
      { enabled: false },
    );
  });
});
