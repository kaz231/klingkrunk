// @ts-check
/**
 * @typedef {import("./types.js").AgentApprovalEvent} AgentApprovalEvent
 * @typedef {import("./types.js").LocalIpcActionRiskClass} LocalIpcActionRiskClass
 * @typedef {import("./types.js").LocalIpcApprovalEvent} LocalIpcApprovalEvent
 * @typedef {import("./types.js").LocalIpcApprovalResolvedEvent} LocalIpcApprovalResolvedEvent
 */
export {
  APPROVAL_DECISION,
  APPROVAL_AGENT,
  APPROVAL_TOOL,
  LOCAL_IPC_RISK_CLASS,
} from "./types.js";
export { resolveApproval, resolveLocalIpcApproval } from "./api.js";
export {
  onAgentApprovalRequired,
  onAgentApprovalResolved,
  onLocalIpcApprovalRequired,
  onLocalIpcApprovalResolved,
} from "./subscriptions.js";
export {
  createApprovalsStore,
  formatStepRunId,
} from "./state/approvalsStore.svelte.js";
export { createLocalIpcApprovalsStore } from "./state/localIpcApprovalsStore.svelte.js";
export {
  formatRiskClassMeta,
  formatTargetIds,
  formatClientMetadata,
} from "./localIpcApprovalFormatting.js";
export { default as LocalIpcApprovalDialog } from "./components/LocalIpcApprovalDialog.svelte";
