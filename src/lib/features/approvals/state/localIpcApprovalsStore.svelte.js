// @ts-check
import { resolveLocalIpcApproval as apiResolveLocalIpcApproval } from "../api.js";
import {
  onLocalIpcApprovalRequired,
  onLocalIpcApprovalResolved,
} from "../subscriptions.js";

/**
 * Creates a Svelte 5 reactive store queuing pending host secondary approval prompts
 * for local IPC requests in FIFO order.
 */
export function createLocalIpcApprovalsStore() {
  /** @type {import("../types.js").LocalIpcApprovalEvent[]} */
  let queue = $state([]);
  let submitting = $state(false);
  let submitError = $state("");

  /**
   * @param {import("../types.js").LocalIpcApprovalEvent} payload
   */
  function enqueue(payload) {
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

  /**
   * @param {string | null | undefined} requestId
   */
  function remove(requestId) {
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

  function init() {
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

  /**
   * @param {string} requestId
   * @param {"allow" | "deny"} decision
   * @param {string | null} [reason]
   * @returns {Promise<import("../types.js").LocalIpcApprovalResolvedEvent | null>}
   */
  async function resolve(requestId, decision, reason = null) {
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
