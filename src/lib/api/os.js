// @ts-check
import { transport } from "../transport/index.js";

/**
 * @returns {Promise<boolean>}
 */
export function getPreventSystemSleepEnabled() {
  return transport.request("get_prevent_system_sleep_enabled");
}

/**
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export function setPreventSystemSleepEnabled(enabled) {
  return transport.request("set_prevent_system_sleep_enabled", { enabled });
}

/**
 * @returns {Promise<boolean>}
 */
export function getPreventDisplaySleepEnabled() {
  return transport.request("get_prevent_display_sleep_enabled");
}

/**
 * @param {boolean} enabled
 * @returns {Promise<void>}
 */
export function setPreventDisplaySleepEnabled(enabled) {
  return transport.request("set_prevent_display_sleep_enabled", { enabled });
}
