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
 * @param {EventPayloadHandler<import("./types.js").LlmDownloadProgressEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLlmDownloadProgress(handler, options) {
  return subscribe("llm-download-progress", handler, options);
}

/**
 * @param {EventPayloadHandler<null>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLlmUsageRecorded(handler, options) {
  return subscribe("llm-usage-recorded", handler, options);
}

/**
 * @param {EventPayloadHandler<import("./types.js").GithubCredentialsExpiredEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onGithubCredentialsExpired(handler, options) {
  return subscribe("github-mcp-credentials-expired", handler, options);
}
