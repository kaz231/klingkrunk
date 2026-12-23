// @ts-check
import { ORCHESTRATOR_SUBTASK_STATUS } from "./api/orchestrators.js";

/**
 * Returns true if any subtask carries dependency graph metadata (`depends_on` array).
 *
 * @param {import("./api/orchestrators.js").OrchestratorSubtask[]} subtasks
 * @returns {boolean}
 */
export function usesDependencyGraph(subtasks) {
  return subtasks.some((sub) => Array.isArray(sub?.depends_on));
}

/**
 * Indexes subtasks by normalized uppercase `issue_key`.
 *
 * @param {import("./api/orchestrators.js").OrchestratorSubtask[]} subtasks
 * @returns {Map<string, import("./api/orchestrators.js").OrchestratorSubtask>}
 */
export function indexSubtasksByKey(subtasks) {
  const byKey = new Map();
  for (const sub of subtasks) {
    const key = String(sub?.issue_key ?? "")
      .trim()
      .toUpperCase();
    if (key) {
      byKey.set(key, sub);
    }
  }
  return byKey;
}

/**
 * Returns true when a pending subtask is blocked because a parent subtask failed
 * without creating a pull request.
 *
 * @param {import("./api/orchestrators.js").OrchestratorSubtask} subtask
 * @param {Map<string, import("./api/orchestrators.js").OrchestratorSubtask>} subtasksByKey
 * @returns {boolean}
 */
export function isSubtaskBlockedByFailedParent(subtask, subtasksByKey) {
  if (
    subtask?.status !== ORCHESTRATOR_SUBTASK_STATUS.PENDING ||
    !Array.isArray(subtask?.depends_on) ||
    subtask.depends_on.length === 0
  ) {
    return false;
  }
  return subtask.depends_on.some((depKey) => {
    const parent = subtasksByKey.get(
      String(depKey ?? "")
        .trim()
        .toUpperCase(),
    );
    if (!parent) return false;
    const hasPr =
      typeof parent.pr_url === "string" && parent.pr_url.trim().length > 0;
    return parent.status === ORCHESTRATOR_SUBTASK_STATUS.FAILED && !hasPr;
  });
}

/**
 * Summarizes subtask execution counts for the orchestrator header/progress bar.
 *
 * @param {import("./api/orchestrators.js").OrchestratorSubtask[]} subtasks
 */
export function summarizeOrchestratorProgress(subtasks) {
  const byKey = indexSubtasksByKey(subtasks);
  let running = 0;
  let completed = 0;
  let archived = 0;
  let failed = 0;
  let blocked = 0;

  for (const sub of subtasks) {
    if (sub.status === ORCHESTRATOR_SUBTASK_STATUS.RUNNING) {
      running += 1;
    } else if (sub.status === ORCHESTRATOR_SUBTASK_STATUS.COMPLETED) {
      completed += 1;
    } else if (sub.status === ORCHESTRATOR_SUBTASK_STATUS.ARCHIVED) {
      completed += 1;
      archived += 1;
    } else if (sub.status === ORCHESTRATOR_SUBTASK_STATUS.FAILED) {
      failed += 1;
    } else if (isSubtaskBlockedByFailedParent(sub, byKey)) {
      blocked += 1;
    }
  }

  return {
    total: subtasks.length,
    running,
    completed,
    archived,
    failed,
    blocked,
    usesDag: usesDependencyGraph(subtasks),
  };
}
