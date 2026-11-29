// @ts-check
import { invoke } from "@tauri-apps/api/core";

/**
 * @returns {Promise<boolean>}
 */
export function getPrReadyNotificationsEnabled() {
  return invoke("get_pr_ready_notifications_enabled");
}

/**
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export function setPrReadyNotificationsEnabled(enabled) {
  return invoke("set_pr_ready_notifications_enabled", { enabled });
}

/**
 * @returns {Promise<boolean>}
 */
export function getPrMergedNotificationsEnabled() {
  return invoke("get_pr_merged_notifications_enabled");
}

/**
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export function setPrMergedNotificationsEnabled(enabled) {
  return invoke("set_pr_merged_notifications_enabled", { enabled });
}

/**
 * @returns {Promise<void>}
 */
export function sendTestNotification() {
  return invoke("send_test_notification");
}
