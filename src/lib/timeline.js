// @ts-check
import { formatDuration } from "./date.js";

export const REVIEWABLE_STEP_TYPES = new Set([
  "ai_agent",
  "commit_push",
  "create_pull_request",
]);

/**
 * Picks the earliest ("min") or latest ("max") valid ISO timestamp across steps.
 * @param {Array<Record<string, any>>} stepsList
 * @param {string} field
 * @param {"min" | "max"} mode
 * @returns {string | null}
 */
export function pickBoundaryTimestamp(stepsList, field, mode) {
  if (!Array.isArray(stepsList)) return null;
  let bestIso = null;
  let bestMs = null;
  for (const s of stepsList) {
    const value = s?.[field];
    if (!value) continue;
    const ms = new Date(value).getTime();
    if (Number.isNaN(ms)) continue;
    if (bestMs === null || (mode === "min" ? ms < bestMs : ms > bestMs)) {
      bestMs = ms;
      bestIso = value;
    }
  }
  return bestIso;
}

/**
 * Computes total API cost across step telemetry entries, ignoring non-finite values.
 * @param {Record<string, { cost_usd?: number | null } | null | undefined> | null | undefined} telemetryByStep
 * @returns {number}
 */
export function computeTotalWorkflowCost(telemetryByStep) {
  if (!telemetryByStep || typeof telemetryByStep !== "object") return 0;
  let total = 0;
  for (const entry of Object.values(telemetryByStep)) {
    const cost = Number(entry?.cost_usd);
    if (Number.isFinite(cost) && cost > 0) {
      total += cost;
    }
  }
  return total;
}

/**
 * Returns the persisted `worktree_created` step or a synthetic fallback from task metadata.
 * @param {Record<string, any> | null | undefined} task
 * @param {Array<Record<string, any>>} steps
 */
export function buildWorktreeStep(task, steps) {
  const existing = Array.isArray(steps)
    ? steps.find((s) => s?.step_key === "worktree_created")
    : null;
  if (existing) return existing;

  return {
    step_key: "worktree_created",
    title: "Worktree created",
    status: "completed",
    subtitle: task?.worktree_name ?? null,
    logs: task
      ? `Created git worktree '${task.worktree_name}' at ${task.worktree_path}\n`
      : "",
    started_at: task?.created_at ?? null,
    completed_at: task?.created_at ?? null,
    created_at: task?.created_at ?? null,
  };
}

/**
 * Groups Slack notification steps keyed by their parent workflow step key.
 * @param {Array<Record<string, any>>} steps
 * @returns {Record<string, Record<string, any>>}
 */
export function groupSlackNotificationsByParent(steps) {
  /** @type {Record<string, Record<string, any>>} */
  const map = {};
  if (!Array.isArray(steps)) return map;
  for (const s of steps) {
    if (
      s?.step_type === "slack_notification" &&
      typeof s.step_key === "string"
    ) {
      const parentKey = s.step_key.replace(/_notify$/, "");
      map[parentKey] = s;
    }
  }
  return map;
}

/**
 * Derives the complete TaskTimeline view model from task, steps, telemetry, and PR details.
 * @param {{
 *   task?: Record<string, any> | null,
 *   steps?: Array<Record<string, any>>,
 *   telemetryByStep?: Record<string, any> | null,
 *   prDetails?: Record<string, any> | null,
 * }} params
 */
export function deriveTimelineModel({
  task = null,
  steps = [],
  telemetryByStep = {},
  prDetails = null,
} = {}) {
  const stepsList = Array.isArray(steps) ? steps : [];
  const isPrMerged = prDetails?.state === "merged";
  const isArchived = Boolean(task?.archived_at);
  const showFinalArchiveStep = isPrMerged || isArchived;
  const totalWorkflowCost = computeTotalWorkflowCost(telemetryByStep);
  const worktreeStep = buildWorktreeStep(task, stepsList);

  const workflowScriptSteps = stepsList.filter(
    (s) =>
      typeof s?.step_key === "string" &&
      s.step_key.startsWith("workflow_step_") &&
      s.step_type !== "slack_notification",
  );
  const slackNotifyByParent = groupSlackNotificationsByParent(stepsList);
  const legacySetupStep =
    stepsList.find((s) => s?.step_key === "project_setup") ?? null;

  const timelineSteps =
    workflowScriptSteps.length > 0
      ? [worktreeStep, ...workflowScriptSteps]
      : legacySetupStep
        ? [worktreeStep, legacySetupStep]
        : [worktreeStep];

  const executionSteps =
    workflowScriptSteps.length > 0
      ? workflowScriptSteps
      : legacySetupStep
        ? [legacySetupStep]
        : [];

  const workflowStartedAt = pickBoundaryTimestamp(
    executionSteps,
    "started_at",
    "min",
  );
  const isWorkflowInProgress = executionSteps.some(
    (s) => s?.status === "in_progress",
  );
  const hasWorkflowFailed = executionSteps.some((s) => s?.status === "failed");
  const isWorkflowFinished =
    !isWorkflowInProgress &&
    executionSteps.length > 0 &&
    (hasWorkflowFailed ||
      executionSteps.every(
        (s) => s?.status === "completed" || s?.status === "skipped",
      ));
  const workflowCompletedAt = isWorkflowFinished
    ? pickBoundaryTimestamp(executionSteps, "completed_at", "max")
    : null;
  const workflowDuration =
    workflowStartedAt && workflowCompletedAt
      ? formatDuration(workflowStartedAt, workflowCompletedAt)
      : "";

  return {
    isPrMerged,
    isArchived,
    showFinalArchiveStep,
    totalWorkflowCost,
    worktreeStep,
    workflowScriptSteps,
    slackNotifyByParent,
    legacySetupStep,
    timelineSteps,
    executionSteps,
    workflowStartedAt,
    isWorkflowInProgress,
    hasWorkflowFailed,
    isWorkflowFinished,
    workflowCompletedAt,
    workflowDuration,
  };
}

/**
 * Checks whether a timeline step supports diff review.
 * @param {Record<string, any> | null | undefined} step
 * @returns {boolean}
 */
export function isReviewableStep(step) {
  return Boolean(
    typeof step?.step_key === "string" &&
    step.step_key.startsWith("workflow_step_") &&
    step.status === "completed" &&
    REVIEWABLE_STEP_TYPES.has(step.step_type),
  );
}

/**
 * Checks whether a step has a resumable Claude Code session.
 * @param {Record<string, any> | null | undefined} step
 * @param {Record<string, any> | null | undefined} stepTelemetry
 * @param {{
 *   isArchived?: boolean,
 *   worktreePath?: string | null,
 *   hasResumeHandler?: boolean,
 * }} [options]
 * @returns {boolean}
 */
export function canResumeSession(
  step,
  stepTelemetry,
  { isArchived = false, worktreePath = null, hasResumeHandler = false } = {},
) {
  return (
    !isArchived &&
    Boolean(worktreePath) &&
    Boolean(hasResumeHandler) &&
    Boolean(stepTelemetry?.claude_session_id?.trim()) &&
    (step?.status === "completed" ||
      step?.status === "failed" ||
      step?.status === "stopped")
  );
}

/**
 * Formats newline-separated skill usage tooltip text.
 * @param {Array<{ name?: string, trigger?: string, failed?: boolean }> | null | undefined} skills
 * @returns {string}
 */
export function formatSkillsTooltip(skills) {
  if (!Array.isArray(skills) || skills.length === 0) return "";
  return skills
    .map(
      (s) =>
        `${s?.name ?? ""} (${s?.trigger === "invoked" ? "invoked" : "auto"}${s?.failed ? ", failed" : ""})`,
    )
    .join("\n");
}
