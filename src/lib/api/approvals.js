// @ts-check
import { invoke } from "@tauri-apps/api/core";

export const APPROVAL_DECISION = Object.freeze({
  ALLOW: "allow",
  DENY: "deny",
});

export const APPROVAL_AGENT = Object.freeze({
  CLAUDE: "claude",
  AGY: "agy",
});

export const APPROVAL_TOOL = Object.freeze({
  EXIT_ENVELOPE: "Agent Approval",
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
  return invoke("resolve_approval", {
    requestId,
    decision,
    feedback: feedback && feedback.trim().length > 0 ? feedback.trim() : null,
  });
}
