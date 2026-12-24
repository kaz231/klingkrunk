// @ts-check
import { subscribe, subscribeWithReady } from "../../transport/index.js";

/**
 * @template T
 * @typedef {import("../../transport/types.js").EventPayloadHandler<T>} EventPayloadHandler
 */

/**
 * @typedef {import("../../transport/types.js").SubscribeOptions} SubscribeOptions
 */

/**
 * @typedef {import("../../transport/types.js").SubscriptionHandle} SubscriptionHandle
 */

/**
 * @param {string} id
 * @param {EventPayloadHandler<number[]>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTerminalOutput(id, handler, options) {
  return subscribe(`terminal-output-${id}`, handler, options);
}

/**
 * @param {string} id
 * @param {EventPayloadHandler<null>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onTerminalExit(id, handler, options) {
  return subscribe(`terminal-exit-${id}`, handler, options);
}

/**
 * @param {string} id
 * @param {EventPayloadHandler<number[]>} handler
 * @returns {SubscriptionHandle}
 */
export function onTerminalOutputWithReady(id, handler) {
  return subscribeWithReady(`terminal-output-${id}`, handler);
}

/**
 * @param {string} id
 * @param {EventPayloadHandler<null>} handler
 * @returns {SubscriptionHandle}
 */
export function onTerminalExitWithReady(id, handler) {
  return subscribeWithReady(`terminal-exit-${id}`, handler);
}
