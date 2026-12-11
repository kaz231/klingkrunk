// @ts-check

export const MAX_SIDEBAR_PROJECTS = 5;

/**
 * Parse an ISO/date string into epoch milliseconds, returning `null` if invalid.
 *
 * @param {unknown} raw
 * @returns {number | null}
 */
function parseTimestampMs(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * @param {number | null} currentMax
 * @param {unknown} candidateRaw
 * @returns {number | null}
 */
function maxTimestampMs(currentMax, candidateRaw) {
  const candidate = parseTimestampMs(candidateRaw);
  if (candidate === null) return currentMax;
  return currentMax === null || candidate > currentMax ? candidate : currentMax;
}

/**
 * Compute the latest workflow execution timestamp (ms) per `project_id`
 * from tasks and any loaded workflow steps.
 *
 * @param {Array<{ id?: number, project_id?: number, latest_execution_at?: string | null, created_at?: string | null, updated_at?: string | null }> | null | undefined} tasks
 * @param {Record<number, Array<{ started_at?: string | null, completed_at?: string | null, created_at?: string | null }>> | null | undefined} stepsByTask
 * @returns {Map<number, number>}
 */
function buildLatestExecutionByProject(tasks, stepsByTask) {
  /** @type {Map<number, number>} */
  const latestByProject = new Map();
  if (!Array.isArray(tasks)) return latestByProject;

  for (const task of tasks) {
    if (!task || typeof task !== "object" || task.project_id == null) {
      continue;
    }

    let taskLatestMs = maxTimestampMs(null, task.latest_execution_at);

    const steps = task.id != null ? stepsByTask?.[task.id] : undefined;
    if (Array.isArray(steps)) {
      for (const step of steps) {
        if (!step || typeof step !== "object") continue;
        taskLatestMs = maxTimestampMs(taskLatestMs, step.completed_at);
        taskLatestMs = maxTimestampMs(taskLatestMs, step.started_at);
        taskLatestMs = maxTimestampMs(taskLatestMs, step.created_at);
      }
    }

    const fallbackTaskTimestamp =
      parseTimestampMs(task.created_at) !== null
        ? task.created_at
        : task.updated_at;
    taskLatestMs = maxTimestampMs(taskLatestMs, fallbackTaskTimestamp);

    if (taskLatestMs === null) continue;
    const prev = latestByProject.get(task.project_id);
    if (prev === undefined || taskLatestMs > prev) {
      latestByProject.set(task.project_id, taskLatestMs);
    }
  }

  return latestByProject;
}

/**
 * Compare two nullable descending timestamps; non-null values rank before null.
 *
 * @param {number | null} aMs
 * @param {number | null} bMs
 * @returns {number}
 */
function compareNullableDesc(aMs, bMs) {
  if (aMs !== null && bMs !== null) {
    return bMs - aMs;
  }
  if (aMs !== null) return -1;
  if (bMs !== null) return 1;
  return 0;
}

/**
 * Return up to `limit` projects sorted descending by date of latest workflow
 * execution, then descending by `created_at` (and `id` as a final tie-breaker).
 *
 * @template {{ id: number, created_at?: string | null }} T
 * @param {T[] | null | undefined} projects
 * @param {Array<{ id?: number, project_id?: number, latest_execution_at?: string | null, created_at?: string | null, updated_at?: string | null }> | null | undefined} [tasks=[]]
 * @param {Record<number, Array<{ started_at?: string | null, completed_at?: string | null, created_at?: string | null }>> | null | undefined} [stepsByTask={}]
 * @param {number} [limit=MAX_SIDEBAR_PROJECTS]
 * @returns {T[]}
 */
export function getRecentSidebarProjects(
  projects,
  tasks = [],
  stepsByTask = {},
  limit = MAX_SIDEBAR_PROJECTS,
) {
  if (!Array.isArray(projects) || projects.length === 0 || limit <= 0) {
    return [];
  }

  const latestByProject = buildLatestExecutionByProject(tasks, stepsByTask);

  return [...projects]
    .filter((project) => Boolean(project && typeof project === "object"))
    .sort((a, b) => {
      const aExecMs = latestByProject.get(a.id) ?? null;
      const bExecMs = latestByProject.get(b.id) ?? null;
      const execDiff = compareNullableDesc(aExecMs, bExecMs);
      if (execDiff !== 0) return execDiff;

      const createdDiff = compareNullableDesc(
        parseTimestampMs(a.created_at),
        parseTimestampMs(b.created_at),
      );
      if (createdDiff !== 0) return createdDiff;

      return (b.id ?? 0) - (a.id ?? 0);
    })
    .slice(0, limit);
}
