import { resolveLocalIpcApproval as apiResolveLocalIpcApproval } from "../api.js";
import {
  onLocalIpcApprovalRequired,
  onLocalIpcApprovalResolved,
} from "../subscriptions.js";
import type {
  ApprovalDecision,
  LocalIpcApprovalEvent,
  LocalIpcApprovalResolvedEvent,
} from "../types.js";

export interface LocalIpcApprovalsStore {
  readonly queue: LocalIpcApprovalEvent[];
  readonly current: LocalIpcApprovalEvent | null;
  readonly submitting: boolean;
  readonly submitError: string;
  init: () => () => void;
  enqueue: (payload: LocalIpcApprovalEvent) => void;
  remove: (requestId: string | null | undefined) => void;
  resolve: (
    requestId: string,
    decision: ApprovalDecision,
    reason?: string | null,
  ) => Promise<LocalIpcApprovalResolvedEvent | null>;
}

/**
 * Creates a Svelte 5 reactive store queuing pending host secondary approval prompts
 * for local IPC requests in FIFO order.
 */
export function createLocalIpcApprovalsStore(): LocalIpcApprovalsStore {
  let queue = $state<LocalIpcApprovalEvent[]>([]);
  let submitting = $state(false);
  let submitError = $state("");

  function enqueue(payload: LocalIpcApprovalEvent): void {
    if (!payload?.requestId || !payload?.method) return;
    const existingIdx = queue.findIndex(
      (item) => item.requestId === payload.requestId,
    );
    if (existingIdx >= 0) {
      queue = queue.map((item, idx) => (idx === existingIdx ? payload : item));
      return;
    }
    queue = [...queue, payload];
  }

  function remove(requestId: string | null | undefined): void {
    if (!requestId) return;
    const prevHeadId = queue[0]?.requestId ?? null;
    const filtered = queue.filter((item) => item.requestId !== requestId);
    if (filtered.length !== queue.length) {
      queue = filtered;
      if ((filtered[0]?.requestId ?? null) !== prevHeadId) {
        submitError = "";
      }
    }
  }

  function init(): () => void {
    const unsubRequired = onLocalIpcApprovalRequired((payload) => {
      enqueue(payload);
    });
    const unsubResolved = onLocalIpcApprovalResolved((payload) => {
      remove(payload?.requestId);
    });

    return () => {
      unsubRequired();
      unsubResolved();
    };
  }

  async function resolve(
    requestId: string,
    decision: ApprovalDecision,
    reason: string | null = null,
  ): Promise<LocalIpcApprovalResolvedEvent | null> {
    if (!requestId || submitting) return null;
    submitting = true;
    submitError = "";
    try {
      const resolved = await apiResolveLocalIpcApproval(
        requestId,
        decision,
        reason,
      );
      remove(requestId);
      return resolved;
    } catch (err) {
      submitError = err instanceof Error ? err.message : String(err);
      return null;
    } finally {
      submitting = false;
    }
  }

  return {
    get queue() {
      return queue;
    },
    get current() {
      return queue[0] ?? null;
    },
    get submitting() {
      return submitting;
    },
    get submitError() {
      return submitError;
    },
    init,
    enqueue,
    remove,
    resolve,
  };
}
