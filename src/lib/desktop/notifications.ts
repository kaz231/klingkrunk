import { transport } from "../transport/index.js";

export const DESKTOP_NOTIFICATION = Object.freeze({
  PR_READY: "pr_ready",
  PR_MERGED: "pr_merged",
  APPROVAL: "approval",
} as const);

export type DesktopNotification =
  (typeof DESKTOP_NOTIFICATION)[keyof typeof DESKTOP_NOTIFICATION];

export function getNotificationEnabled(
  notification: DesktopNotification,
): Promise<boolean> {
  return transport.request<boolean>("get_notification_enabled", {
    notification,
  });
}

export function setNotificationEnabled(
  notification: DesktopNotification,
  enabled: boolean,
): Promise<void> {
  return transport.request<void>("set_notification_enabled", {
    notification,
    enabled,
  });
}

export function sendTestNotification(): Promise<void> {
  return transport.request<void>("send_test_notification");
}
