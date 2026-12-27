import { transport } from "$lib/transport/index.js";
import type {
  AgentApprovalEvent,
  ApprovalDecision,
  LocalIpcApprovalResolvedEvent,
} from "./types.js";

/**
 * Resolve a pending PreToolUse approval request in the Rust UDS broker.
 */
export function resolveApproval(
  requestId: string,
  decision: ApprovalDecision,
  feedback: string | null = null,
): Promise<AgentApprovalEvent> {
  return transport.request<AgentApprovalEvent>("resolve_approval", {
    requestId,
    decision,
    feedback: feedback && feedback.trim().length > 0 ? feedback.trim() : null,
  });
}

/**
 * Resolve a pending secondary approval request for a local IPC operation.
 */
export function resolveLocalIpcApproval(
  requestId: string,
  decision: ApprovalDecision,
  reason: string | null = null,
): Promise<LocalIpcApprovalResolvedEvent> {
  return transport.request<LocalIpcApprovalResolvedEvent>(
    "resolve_local_ipc_approval",
    {
      requestId,
      decision,
      reason: reason && reason.trim().length > 0 ? reason.trim() : null,
    },
  );
}
