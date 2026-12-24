// @ts-check
import { transport } from "../transport/index.js";

/**
 * @returns {Promise<boolean>}
 */
export function getPrReadyNotificationsEnabled() {
  return transport.request("get_pr_ready_notifications_enabled");
}

/**
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export function setPrReadyNotificationsEnabled(enabled) {
  return transport.request("set_pr_ready_notifications_enabled", { enabled });
}

/**
 * @returns {Promise<boolean>}
 */
export function getPrMergedNotificationsEnabled() {
  return transport.request("get_pr_merged_notifications_enabled");
}

/**
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export function setPrMergedNotificationsEnabled(enabled) {
  return transport.request("set_pr_merged_notifications_enabled", { enabled });
}

/**
 * @returns {Promise<void>}
 */
export function sendTestNotification() {
  return transport.request("send_test_notification");
}
