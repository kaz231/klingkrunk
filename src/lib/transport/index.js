// @ts-check
import { createTauriTransport } from "./tauri.js";

/**
 * Default platform transport instance backed by Tauri v2 IPC and events.
 *
 * @type {import("./types.js").Transport}
 */
export const transport = createTauriTransport();

/**
 * @template [TResult=unknown]
 * @param {string} command
 * @param {Record<string, unknown>} [args]
 * @returns {Promise<TResult>}
 */
export function request(command, args) {
  return transport.request(command, args);
}

/**
 * @template [TPayload=unknown]
 * @param {string} eventName
 * @param {import("./types.js").EventPayloadHandler<TPayload>} handler
 * @param {import("./types.js").SubscribeOptions} [options]
 * @returns {() => void}
 */
export function subscribe(eventName, handler, options) {
  return transport.subscribe(eventName, handler, options);
}

/**
 * @template [TPayload=unknown]
 * @param {string} eventName
 * @param {import("./types.js").EventPayloadHandler<TPayload>} handler
 * @returns {import("./types.js").SubscriptionHandle}
 */
export function subscribeWithReady(eventName, handler) {
  return transport.subscribeWithReady(eventName, handler);
}

export { createTauriTransport, TAURI_TRANSPORT_SOURCE } from "./tauri.js";
export {
  DEFAULT_TRANSPORT_SOURCE,
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  TRANSPORT_ERROR_NAME,
  createTransportError,
  getTransportErrorMessage,
  isTransportError,
  normalizeTransportError,
} from "./errors.js";
