// @ts-check
import { transport } from "$lib/transport/index.js";

/**
 * Resolve a pending PreToolUse approval request in the Rust UDS broker.
 *
 * @param {string} requestId
 * @param {"allow" | "deny"} decision
 * @param {string | null} [feedback]
 * @returns {Promise<import("./types.js").AgentApprovalEvent>}
 */
export function resolveApproval(requestId, decision, feedback = null) {
  return transport.request("resolve_approval", {
    requestId,
    decision,
    feedback: feedback && feedback.trim().length > 0 ? feedback.trim() : null,
  });
}

/**
 * Resolve a pending secondary approval request for a local IPC operation.
 *
 * @param {string} requestId
 * @param {"allow" | "deny"} decision
 * @param {string | null} [reason]
 * @returns {Promise<import("./types.js").LocalIpcApprovalResolvedEvent>}
 */
export function resolveLocalIpcApproval(requestId, decision, reason = null) {
  return transport.request("resolve_local_ipc_approval", {
    requestId,
    decision,
    reason: reason && reason.trim().length > 0 ? reason.trim() : null,
  });
}
