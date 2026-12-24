// @ts-check
import { transport } from "../transport/index.js";

/**
 * @typedef {Object} LlmDownloadProgressEvent
 * @property {string} modelId
 * @property {string} modelName
 * @property {"downloading" | "verifying" | "completed" | "cancelled" | "error" | string} status
 * @property {number} downloadedBytes
 * @property {number} totalBytes
 * @property {string | null} error
 */

/**
 * @template T
 * @typedef {import("../transport/types.js").TransportEvent<T>} TransportEvent
 */

/**
 * @template T
 * @typedef {import("../transport/types.js").EventPayloadHandler<T>} EventPayloadHandler
 */

/**
 * @typedef {import("../transport/types.js").SubscribeOptions} SubscribeOptions
 */

/**
 * @typedef {import("../transport/types.js").SubscriptionHandle} SubscriptionHandle
 */

/**
 * Subscribe to a backend event and return both an idempotent synchronous
 * `unsubscribe()` handle and a `ready` promise that settles once subscription
 * setup completes (or rejects with a normalized `TransportError`).
 *
 * @template T
 * @param {string} eventName
 * @param {EventPayloadHandler<T>} handler
 * @returns {SubscriptionHandle}
 */
export function subscribeWithReady(eventName, handler) {
  return transport.subscribeWithReady(eventName, handler);
}

/**
 * Subscribe to a backend event and synchronously return an idempotent
 * `unsubscribe()` function.
 *
 * @template T
 * @param {string} eventName
 * @param {EventPayloadHandler<T>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function subscribe(eventName, handler, options = {}) {
  return transport.subscribe(eventName, handler, options);
}

/**
 * @param {EventPayloadHandler<LlmDownloadProgressEvent>} handler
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
 * @typedef {Object} IssueDraftProgressEvent
 * @property {string} request_id
 * @property {string} message
 * @property {string} kind
 */

/**
 * @param {EventPayloadHandler<IssueDraftProgressEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onIssueDraftProgress(handler, options) {
  return subscribe("issue-draft-progress", handler, options);
}

/**
 * @typedef {Object} GithubCredentialsExpiredEvent
 * @property {string | null} connectorId
 * @property {string | null} accountName
 * @property {string} error
 */

/**
 * @param {EventPayloadHandler<GithubCredentialsExpiredEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onGithubCredentialsExpired(handler, options) {
  return subscribe("github-mcp-credentials-expired", handler, options);
}

/**
 * @typedef {Object} AgentApprovalEvent
 * @property {string} requestId
 * @property {string} runId
 * @property {string} agent
 * @property {string} toolName
 * @property {string} target
 * @property {string} preview
 * @property {string} reason
 */

/**
 * @param {EventPayloadHandler<AgentApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onAgentApprovalRequired(handler, options) {
  return subscribe("agent://approval-required", handler, options);
}

/**
 * @param {EventPayloadHandler<AgentApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onAgentApprovalResolved(handler, options) {
  return subscribe("agent://approval-resolved", handler, options);
}

/**
 * @typedef {"read_only" | "standard_write" | "privileged" | "destructive" | "irreversible"} LocalIpcActionRiskClass
 */

/**
 * @typedef {Object} LocalIpcApprovalEvent
 * @property {string} requestId
 * @property {string} method
 * @property {LocalIpcActionRiskClass | string} riskClass
 * @property {number | null} targetProjectId
 * @property {number | null} targetWorkflowId
 * @property {string} summary
 * @property {string[]} reasons
 * @property {number} peerUid
 * @property {number | null} clientPid
 * @property {string | null} clientName
 */

/**
 * @typedef {Object} LocalIpcApprovalResolvedEvent
 * @property {string} requestId
 * @property {"allow" | "deny" | string} decision
 * @property {string | null} [reason]
 */

/**
 * @param {EventPayloadHandler<LocalIpcApprovalEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLocalIpcApprovalRequired(handler, options) {
  return subscribe("local-ipc://approval-required", handler, options);
}

/**
 * @param {EventPayloadHandler<LocalIpcApprovalResolvedEvent>} handler
 * @param {SubscribeOptions} [options]
 * @returns {() => void}
 */
export function onLocalIpcApprovalResolved(handler, options) {
  return subscribe("local-ipc://approval-resolved", handler, options);
}
