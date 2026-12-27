import { resolveApproval as apiResolveApproval } from "../api.js";
import {
  onAgentApprovalRequired,
  onAgentApprovalResolved,
} from "../subscriptions.js";
import type { AgentApprovalEvent, ApprovalDecision } from "../types.js";

export interface ApprovalsStore {
  readonly pendingByRunId: Record<string, AgentApprovalEvent[]>;
  init: () => () => void;
  addPending: (payload: AgentApprovalEvent) => void;
  removePending: (requestId: string) => void;
  getPendingForStep: (
    taskId: number | string | null | undefined,
    stepKey: string | null | undefined,
  ) => AgentApprovalEvent | null;
  resolve: (
    requestId: string,
    decision: ApprovalDecision,
    feedback?: string | null,
  ) => Promise<AgentApprovalEvent>;
}

/**
 * Formats the canonical runId matching the Rust spawner's `APP_RUN_ID`.
 */
export function formatStepRunId(
  taskId: number | string | null | undefined,
  stepKey: string | null | undefined,
): string {
  if (taskId == null || !stepKey) return "";
  return `${taskId}:${stepKey}`;
}

/**
 * Creates a Svelte 5 reactive store tracking pending PreToolUse approval requests by `runId`.
 */
export function createApprovalsStore(): ApprovalsStore {
  let pendingByRunId = $state<Record<string, AgentApprovalEvent[]>>({});

  function addPending(payload: AgentApprovalEvent): void {
    if (!payload?.requestId || !payload?.runId) return;
    const existing = pendingByRunId[payload.runId] ?? [];
    const filtered = existing.filter(
      (item) => item.requestId !== payload.requestId,
    );
    pendingByRunId = {
      ...pendingByRunId,
      [payload.runId]: [...filtered, payload],
    };
  }

  function removePending(requestId: string): void {
    if (!requestId) return;
    const next: Record<string, AgentApprovalEvent[]> = {};
    let changed = false;
    for (const [runId, list] of Object.entries(pendingByRunId)) {
      const filtered = list.filter((item) => item.requestId !== requestId);
      if (filtered.length !== list.length) {
        changed = true;
      }
      if (filtered.length > 0) {
        next[runId] = filtered;
      }
    }
    if (changed) {
      pendingByRunId = next;
    }
  }

  function init(): () => void {
    const unsubRequired = onAgentApprovalRequired((payload) => {
      addPending(payload);
    });
    const unsubResolved = onAgentApprovalResolved((payload) => {
      removePending(payload?.requestId);
    });

    return () => {
      unsubRequired();
      unsubResolved();
    };
  }

  function getPendingForStep(
    taskId: number | string | null | undefined,
    stepKey: string | null | undefined,
  ): AgentApprovalEvent | null {
    const runId = formatStepRunId(taskId, stepKey);
    if (!runId) return null;
    const list = pendingByRunId[runId];
    return list && list.length > 0 ? list[0] : null;
  }

  async function resolve(
    requestId: string,
    decision: ApprovalDecision,
    feedback: string | null = null,
  ): Promise<AgentApprovalEvent> {
    const resolved = await apiResolveApproval(requestId, decision, feedback);
    removePending(requestId);
    return resolved;
  }

  return {
    get pendingByRunId() {
      return pendingByRunId;
    },
    init,
    addPending,
    removePending,
    getPendingForStep,
    resolve,
  };
}
