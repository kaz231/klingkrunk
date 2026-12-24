// @ts-check
import { subscribe } from "$lib/transport/index.js";

/**
 * @template T
 * @typedef {import("$lib/transport/types.js").EventPayloadHandler<T>} EventPayloadHandler
 */

/**
 * @typedef {import("$lib/transport/types.js").SubscribeOptions} SubscribeOptions
 */

/**
 * @param {EventPayloadHandler<import("./types.js").AgentApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onAgentApprovalRequired(handler, options) {
  return subscribe("agent://approval-required", handler, options);
}

/**
 * @param {EventPayloadHandler<import("./types.js").AgentApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onAgentApprovalResolved(handler, options) {
  return subscribe("agent://approval-resolved", handler, options);
}

/**
 * @param {EventPayloadHandler<import("./types.js").LocalIpcApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLocalIpcApprovalRequired(handler, options) {
  return subscribe("local-ipc://approval-required", handler, options);
}

/**
 * @param {EventPayloadHandler<import("./types.js").LocalIpcApprovalResolvedEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLocalIpcApprovalResolved(handler, options) {
  return subscribe("local-ipc://approval-resolved", handler, options);
}
