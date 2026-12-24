// @ts-check
import { resolveApproval as apiResolveApproval } from "../api.js";
import {
  onAgentApprovalRequired,
  onAgentApprovalResolved,
} from "../subscriptions.js";

/**
 * Formats the canonical runId matching the Rust spawner's `APP_RUN_ID`.
 *
 * @param {number | string | null | undefined} taskId
 * @param {string | null | undefined} stepKey
 * @returns {string}
 */
export function formatStepRunId(taskId, stepKey) {
  if (taskId == null || !stepKey) return "";
  return `${taskId}:${stepKey}`;
}

/**
 * Creates a Svelte 5 reactive store tracking pending PreToolUse approval requests by `runId`.
 */
export function createApprovalsStore() {
  /** @type {Record<string, import("../types.js").AgentApprovalEvent[]>} */
  let pendingByRunId = $state({});

  /**
   * @param {import("../types.js").AgentApprovalEvent} payload
   */
  function addPending(payload) {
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

  /**
   * @param {string} requestId
   */
  function removePending(requestId) {
    if (!requestId) return;
    /** @type {Record<string, import("../types.js").AgentApprovalEvent[]>} */
    const next = {};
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

  function init() {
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

  /**
   * @param {number | string | null | undefined} taskId
   * @param {string | null | undefined} stepKey
   * @returns {import("../types.js").AgentApprovalEvent | null}
   */
  function getPendingForStep(taskId, stepKey) {
    const runId = formatStepRunId(taskId, stepKey);
    if (!runId) return null;
    const list = pendingByRunId[runId];
    return list && list.length > 0 ? list[0] : null;
  }

  /**
   * @param {string} requestId
   * @param {"allow" | "deny"} decision
   * @param {string | null} [feedback]
   */
  async function resolve(requestId, decision, feedback = null) {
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
