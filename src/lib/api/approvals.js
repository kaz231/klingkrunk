// @ts-check
import { transport } from "../transport/index.js";

export const APPROVAL_DECISION = Object.freeze({
  ALLOW: "allow",
  DENY: "deny",
});

export const APPROVAL_AGENT = Object.freeze({
  CLAUDE: "claude",
  AGY: "agy",
  CODEX: "codex",
});

export const APPROVAL_TOOL = Object.freeze({
  EXIT_ENVELOPE: "Agent Approval",
});

export const LOCAL_IPC_RISK_CLASS = Object.freeze({
  READ_ONLY: "read_only",
  STANDARD_WRITE: "standard_write",
  PRIVILEGED: "privileged",
  DESTRUCTIVE: "destructive",
  IRREVERSIBLE: "irreversible",
});

/**
 * Resolve a pending PreToolUse approval request in the Rust UDS broker.
 *
 * @param {string} requestId
 * @param {"allow" | "deny"} decision
 * @param {string | null} [feedback]
 * @returns {Promise<import("./events.js").AgentApprovalEvent>}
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
 * @returns {Promise<import("./events.js").LocalIpcApprovalResolvedEvent>}
 */
export function resolveLocalIpcApproval(requestId, decision, reason = null) {
  return transport.request("resolve_local_ipc_approval", {
    requestId,
    decision,
    reason: reason && reason.trim().length > 0 ? reason.trim() : null,
  });
}
