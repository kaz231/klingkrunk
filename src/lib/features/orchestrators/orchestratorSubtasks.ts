import {
  ORCHESTRATOR_SUBTASK_STATUS,
  type OrchestratorSubtask,
} from "./types.js";

export type SubtaskSummaryInput = Pick<
  OrchestratorSubtask,
  "issue_key" | "status" | "depends_on" | "pr_url"
>;

export interface OrchestratorProgressSummary {
  total: number;
  running: number;
  completed: number;
  archived: number;
  failed: number;
  blocked: number;
  usesDag: boolean;
}

/**
 * Returns true if any subtask carries dependency graph metadata (`depends_on` array).
 */
export function usesDependencyGraph(
  subtasks: Pick<OrchestratorSubtask, "depends_on">[],
): boolean {
  return subtasks.some((sub) => Array.isArray(sub?.depends_on));
}

/**
 * Indexes subtasks by normalized uppercase `issue_key`.
 */
export function indexSubtasksByKey<
  T extends Pick<OrchestratorSubtask, "issue_key">,
>(subtasks: T[]): Map<string, T> {
  const byKey = new Map<string, T>();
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
 */
export function isSubtaskBlockedByFailedParent(
  subtask: Pick<OrchestratorSubtask, "status" | "depends_on">,
  subtasksByKey: Map<string, Pick<OrchestratorSubtask, "status" | "pr_url">>,
): boolean {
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
 */
export function summarizeOrchestratorProgress(
  subtasks: SubtaskSummaryInput[],
): OrchestratorProgressSummary {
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
