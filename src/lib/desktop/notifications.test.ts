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
  DESKTOP_NOTIFICATION,
  getNotificationEnabled,
  sendTestNotification,
  setNotificationEnabled,
} from "./notifications.js";

describe("desktop/notifications.ts", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps notification-agnostic preference and test commands accurately", async () => {
    invokeMock.mockResolvedValueOnce(true);
    await expect(
      getNotificationEnabled(DESKTOP_NOTIFICATION.PR_READY),
    ).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("get_notification_enabled", {
      notification: "pr_ready",
    });

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(
      setNotificationEnabled(DESKTOP_NOTIFICATION.PR_READY, false),
    ).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("set_notification_enabled", {
      notification: "pr_ready",
      enabled: false,
    });

    invokeMock.mockResolvedValueOnce(false);
    await expect(
      getNotificationEnabled(DESKTOP_NOTIFICATION.PR_MERGED),
    ).resolves.toBe(false);
    expect(invokeMock).toHaveBeenCalledWith("get_notification_enabled", {
      notification: "pr_merged",
    });

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(
      setNotificationEnabled(DESKTOP_NOTIFICATION.PR_MERGED, true),
    ).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("set_notification_enabled", {
      notification: "pr_merged",
      enabled: true,
    });

    invokeMock.mockResolvedValueOnce(true);
    await expect(
      getNotificationEnabled(DESKTOP_NOTIFICATION.APPROVAL),
    ).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith("get_notification_enabled", {
      notification: "approval",
    });

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(
      setNotificationEnabled(DESKTOP_NOTIFICATION.APPROVAL, false),
    ).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("set_notification_enabled", {
      notification: "approval",
      enabled: false,
    });

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(sendTestNotification()).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("send_test_notification");
  });
});
