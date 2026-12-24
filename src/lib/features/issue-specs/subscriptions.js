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
 * @param {EventPayloadHandler<import("./types.js").IssueDraftProgressEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onIssueDraftProgress(handler, options) {
  return subscribe("issue-draft-progress", handler, options);
}
