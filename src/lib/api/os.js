// @ts-check
import { invoke } from "@tauri-apps/api/core";

/**
 * @returns {Promise<boolean>}
 */
export function getPreventSystemSleepEnabled() {
  return invoke("get_prevent_system_sleep_enabled");
}

/**
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export function setPreventSystemSleepEnabled(enabled) {
  return invoke("set_prevent_system_sleep_enabled", { enabled });
}

/**
 * @returns {Promise<boolean>}
 */
export function getPreventDisplaySleepEnabled() {
  return invoke("get_prevent_display_sleep_enabled");
}

/**
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export function setPreventDisplaySleepEnabled(enabled) {
  return invoke("set_prevent_display_sleep_enabled", { enabled });
}
