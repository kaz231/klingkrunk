// @ts-check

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
