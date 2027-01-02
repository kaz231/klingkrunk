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
  getApprovalNotificationsEnabled,
  getPrMergedNotificationsEnabled,
  getPrReadyNotificationsEnabled,
  sendTestNotification,
  setApprovalNotificationsEnabled,
  setPrMergedNotificationsEnabled,
  setPrReadyNotificationsEnabled,
} from "./notifications.js";

describe("desktop/notifications.ts", () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("maps native notification preference and test commands accurately", async () => {
    invokeMock.mockResolvedValueOnce(true);
    await expect(getPrReadyNotificationsEnabled()).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(
      "get_pr_ready_notifications_enabled",
    );

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(
      setPrReadyNotificationsEnabled(false),
    ).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith(
      "set_pr_ready_notifications_enabled",
      { enabled: false },
    );

    invokeMock.mockResolvedValueOnce(false);
    await expect(getPrMergedNotificationsEnabled()).resolves.toBe(false);
    expect(invokeMock).toHaveBeenCalledWith(
      "get_pr_merged_notifications_enabled",
    );

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(
      setPrMergedNotificationsEnabled(true),
    ).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith(
      "set_pr_merged_notifications_enabled",
      { enabled: true },
    );

    invokeMock.mockResolvedValueOnce(true);
    await expect(getApprovalNotificationsEnabled()).resolves.toBe(true);
    expect(invokeMock).toHaveBeenCalledWith(
      "get_approval_notifications_enabled",
    );

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(
      setApprovalNotificationsEnabled(false),
    ).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith(
      "set_approval_notifications_enabled",
      { enabled: false },
    );

    invokeMock.mockResolvedValueOnce(undefined);
    await expect(sendTestNotification()).resolves.toBeUndefined();
    expect(invokeMock).toHaveBeenCalledWith("send_test_notification");
  });
});
