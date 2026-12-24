// @ts-check
import { LOCAL_IPC_RISK_CLASS } from "./api/approvals.js";
import { BADGE_VARIANT } from "$lib/ui/components/Badge.svelte";

/**
 * @typedef {Object} RiskClassMeta
 * @property {string} label
 * @property {string} badgeVariant
 */

/** @type {Readonly<Record<string, RiskClassMeta>>} */
const RISK_CLASS_META = Object.freeze({
  [LOCAL_IPC_RISK_CLASS.READ_ONLY]: {
    label: "Read Only",
    badgeVariant: BADGE_VARIANT.NEUTRAL,
  },
  [LOCAL_IPC_RISK_CLASS.STANDARD_WRITE]: {
    label: "Standard Write",
    badgeVariant: BADGE_VARIANT.INFO,
  },
  [LOCAL_IPC_RISK_CLASS.PRIVILEGED]: {
    label: "Privileged",
    badgeVariant: BADGE_VARIANT.WARNING,
  },
  [LOCAL_IPC_RISK_CLASS.DESTRUCTIVE]: {
    label: "Destructive",
    badgeVariant: BADGE_VARIANT.DANGER,
  },
  [LOCAL_IPC_RISK_CLASS.IRREVERSIBLE]: {
    label: "Irreversible",
    badgeVariant: BADGE_VARIANT.DANGER,
  },
});

/**
 * Map a local IPC risk class string to its display label and badge variant.
 *
 * @param {string | null | undefined} riskClass
 * @returns {RiskClassMeta}
 */
export function formatRiskClassMeta(riskClass) {
  if (!riskClass) {
    return { label: "Unknown", badgeVariant: BADGE_VARIANT.WARNING };
  }
  return (
    RISK_CLASS_META[riskClass] ?? {
      label: String(riskClass),
      badgeVariant: BADGE_VARIANT.WARNING,
    }
  );
}

/**
 * Format target project and workflow IDs for display in the approval prompt.
 *
 * @param {number | null | undefined} targetProjectId
 * @param {number | null | undefined} targetWorkflowId
 * @returns {{ projectLabel: string | null, workflowLabel: string | null, hasTargets: boolean }}
 */
export function formatTargetIds(targetProjectId, targetWorkflowId) {
  const projectLabel =
    targetProjectId != null ? `Project #${targetProjectId}` : null;
  const workflowLabel =
    targetWorkflowId != null ? `Workflow #${targetWorkflowId}` : null;
  return {
    projectLabel,
    workflowLabel,
    hasTargets: projectLabel !== null || workflowLabel !== null,
  };
}

/**
 * Format authenticated local IPC client metadata (name, PID, peer UID).
 *
 * @param {{ clientName?: string | null, clientPid?: number | null, peerUid?: number | null } | null | undefined} prompt
 * @returns {{ clientLabel: string, pidLabel: string | null, uidLabel: string | null }}
 */
export function formatClientMetadata(prompt) {
  const trimmedName =
    typeof prompt?.clientName === "string" ? prompt.clientName.trim() : "";
  return {
    clientLabel: trimmedName || "Unknown MCP client",
    pidLabel: prompt?.clientPid != null ? `PID ${prompt.clientPid}` : null,
    uidLabel: prompt?.peerUid != null ? `UID ${prompt.peerUid}` : null,
  };
}
