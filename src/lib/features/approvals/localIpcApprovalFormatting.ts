import {
  BADGE_VARIANT,
  type BadgeVariant,
} from "$lib/ui/components/Badge.svelte";
import { LOCAL_IPC_RISK_CLASS } from "./types.js";

export interface RiskClassMeta {
  label: string;
  badgeVariant: BadgeVariant;
}

export interface FormattedTargetIds {
  projectLabel: string | null;
  workflowLabel: string | null;
  hasTargets: boolean;
}

export interface FormattedClientMetadata {
  clientLabel: string;
  pidLabel: string | null;
  uidLabel: string | null;
}

export interface ClientMetadataInput {
  clientName?: string | null;
  clientPid?: number | null;
  peerUid?: number | null;
}

const RISK_CLASS_META: Readonly<Record<string, RiskClassMeta>> = Object.freeze({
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
 */
export function formatRiskClassMeta(
  riskClass: string | null | undefined,
): RiskClassMeta {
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
 */
export function formatTargetIds(
  targetProjectId: number | null | undefined,
  targetWorkflowId: number | null | undefined,
): FormattedTargetIds {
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
 */
export function formatClientMetadata(
  prompt: ClientMetadataInput | null | undefined,
): FormattedClientMetadata {
  const trimmedName =
    typeof prompt?.clientName === "string" ? prompt.clientName.trim() : "";
  return {
    clientLabel: trimmedName || "Unknown MCP client",
    pidLabel: prompt?.clientPid != null ? `PID ${prompt.clientPid}` : null,
    uidLabel: prompt?.peerUid != null ? `UID ${prompt.peerUid}` : null,
  };
}
