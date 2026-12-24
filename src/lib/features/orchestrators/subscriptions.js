// @ts-check
import { subscribe } from "../../transport/index.js";

/**
 * @template T
 * @typedef {import("../../transport/types.js").EventPayloadHandler<T>} EventPayloadHandler
 */

/**
 * @typedef {import("../../transport/types.js").SubscribeOptions} SubscribeOptions
 */

/**
 * Subscribe to `orchestrator-updated` events and return an explicit unsubscribe function.
 *
 * @param {EventPayloadHandler<import("./types.js").Orchestrator>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onOrchestratorUpdated(handler, options) {
  return subscribe("orchestrator-updated", handler, options);
}
