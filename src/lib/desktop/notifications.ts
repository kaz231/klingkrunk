import { transport } from "../transport/index.js";

export function getPrReadyNotificationsEnabled(): Promise<boolean> {
  return transport.request<boolean>("get_pr_ready_notifications_enabled");
}

export function setPrReadyNotificationsEnabled(
  enabled: boolean,
): Promise<void> {
  return transport.request<void>("set_pr_ready_notifications_enabled", {
    enabled,
  });
}

export function getPrMergedNotificationsEnabled(): Promise<boolean> {
  return transport.request<boolean>("get_pr_merged_notifications_enabled");
}

export function setPrMergedNotificationsEnabled(
  enabled: boolean,
): Promise<void> {
  return transport.request<void>("set_pr_merged_notifications_enabled", {
    enabled,
  });
}

export function getApprovalNotificationsEnabled(): Promise<boolean> {
  return transport.request<boolean>("get_approval_notifications_enabled");
}

export function setApprovalNotificationsEnabled(
  enabled: boolean,
): Promise<void> {
  return transport.request<void>("set_approval_notifications_enabled", {
    enabled,
  });
}

export function sendTestNotification(): Promise<void> {
  return transport.request<void>("send_test_notification");
}
