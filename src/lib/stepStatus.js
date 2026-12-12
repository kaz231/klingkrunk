// @ts-check
import { BADGE_VARIANT } from "$lib/ui";

export const STEP_STATUS = Object.freeze({
  PENDING: "pending",
  IN_PROGRESS: "in_progress",
  COMPLETED: "completed",
  FAILED: "failed",
  INTERRUPTED: "interrupted",
  SKIPPED: "skipped",
});

/** @type {Record<string, string>} */
const STEP_STATUS_BADGE_VARIANTS = Object.freeze({
  [STEP_STATUS.COMPLETED]: BADGE_VARIANT.SUCCESS,
  [STEP_STATUS.IN_PROGRESS]: BADGE_VARIANT.ACCENT,
  [STEP_STATUS.FAILED]: BADGE_VARIANT.DANGER,
  [STEP_STATUS.INTERRUPTED]: BADGE_VARIANT.WARNING,
});

/**
 * Returns true when a step terminated with a failure or restart interruption that can be retried.
 * @param {string | null | undefined} status
 * @returns {boolean}
 */
export function isRetryableFailureStatus(status) {
  return status === STEP_STATUS.FAILED || status === STEP_STATUS.INTERRUPTED;
}

/**
 * Maps a task/step status to its `$lib/ui` Badge variant.
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function stepStatusBadgeVariant(status) {
  return STEP_STATUS_BADGE_VARIANTS[status ?? ""] ?? BADGE_VARIANT.NEUTRAL;
}

/**
 * Returns Tailwind classes for a task/step status badge.
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function statusBadgeClasses(status) {
  switch (status) {
    case "completed":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "in_progress":
      return "border-sky-500/30 bg-sky-500/15 text-sky-300";
    case "failed":
      return "border-rose-500/30 bg-rose-500/10 text-rose-300";
    case "skipped":
      return "border-slate-700 bg-slate-800/80 text-slate-400";
    default:
      return "border-slate-700/80 bg-slate-900 text-slate-400";
  }
}

/**
 * Returns a human-readable label for a task/step status.
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function statusLabel(status) {
  switch (status) {
    case STEP_STATUS.IN_PROGRESS:
      return "In progress";
    case STEP_STATUS.COMPLETED:
      return "Completed";
    case STEP_STATUS.FAILED:
      return "Failed";
    case STEP_STATUS.INTERRUPTED:
      return "Interrupted";
    case STEP_STATUS.SKIPPED:
      return "Skipped";
    default:
      return "Pending";
  }
}

/**
 * Returns the Slack notification step status label ("Sent" when completed).
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function slackStatusLabel(status) {
  return status === STEP_STATUS.COMPLETED ? "Sent" : statusLabel(status);
}

/**
 * Returns border and icon color classes for a timeline step node indicator.
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function timelineNodeClasses(status) {
  switch (status) {
    case "completed":
      return "border-emerald-500/40 text-emerald-400";
    case "in_progress":
      return "border-sky-500/50 text-sky-400";
    case "failed":
      return "border-rose-500/40 text-rose-400";
    default:
      return "border-slate-700 text-slate-500";
  }
}

/**
 * Returns Tailwind classes for a pull request state badge.
 * @param {string | null | undefined} state
 * @returns {string}
 */
export function prStateBadgeClasses(state) {
  switch (state) {
    case "merged":
      return "border-violet-500/40 bg-violet-500/15 text-violet-300";
    case "closed":
      return "border-rose-500/40 bg-rose-500/15 text-rose-300";
    case "draft":
      return "border-slate-600/80 bg-slate-800 text-slate-300";
    default:
      return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
  }
}

/**
 * Returns a human-readable label for a pull request state.
 * @param {string | null | undefined} state
 * @returns {string}
 */
export function prStateLabel(state) {
  switch (state) {
    case "merged":
      return "Merged";
    case "closed":
      return "Closed";
    case "draft":
      return "Draft";
    default:
      return "Open";
  }
}

/**
 * Returns Tailwind classes for a PR checks summary badge.
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function prChecksBadgeClasses(status) {
  switch (status) {
    case "failed":
      return "border-rose-500/35 bg-rose-500/10 text-rose-300";
    case "running":
      return "border-amber-500/35 bg-amber-500/10 text-amber-300";
    case "passed":
      return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
    default:
      return "border-slate-700 bg-slate-800/80 text-slate-400";
  }
}

/**
 * Returns Tailwind classes for a PR review summary badge.
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function prReviewBadgeClasses(status) {
  switch (status) {
    case "changes_requested":
      return "border-amber-500/35 bg-amber-500/10 text-amber-300";
    case "approved":
      return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
    default:
      return "border-slate-700 bg-slate-800/80 text-slate-400";
  }
}

/**
 * Returns whether a pull request details payload includes review thread resolution counts.
 * @param {{
 *   resolved_comments_count?: number | null,
 *   review_threads_count?: number | null,
 * } | null | undefined} prDetails
 * @returns {boolean}
 */
export function hasResolvedCommentCounts(prDetails) {
  return (
    typeof prDetails?.resolved_comments_count === "number" &&
    typeof prDetails?.review_threads_count === "number" &&
    prDetails.review_threads_count > 0
  );
}

/**
 * Returns Tailwind classes for a PR comments resolution badge.
 * Returns green emerald classes when all review threads are resolved (`totalCount > 0 && resolvedCount === totalCount`),
 * and neutral slate classes otherwise.
 * @param {number | null | undefined} resolvedCount
 * @param {number | null | undefined} totalCount
 * @returns {string}
 */
export function prCommentsBadgeClasses(resolvedCount, totalCount) {
  if (
    typeof resolvedCount === "number" &&
    typeof totalCount === "number" &&
    totalCount > 0 &&
    resolvedCount === totalCount
  ) {
    return "border-emerald-500/35 bg-emerald-500/10 text-emerald-300";
  }
  return "border-slate-700/80 bg-slate-900 text-slate-300";
}

/**
 * Returns a human-readable label for a PR comments summary badge.
 * Displays `resolved/total resolved` when review thread counts are available (`total > 0`),
 * otherwise falls back to the total comment count (`N comment(s)`).
 * @param {{
 *   comments_count?: number | null,
 *   resolved_comments_count?: number | null,
 *   review_threads_count?: number | null,
 * } | null | undefined} prDetails
 * @returns {string}
 */
export function prCommentsLabel(prDetails) {
  if (hasResolvedCommentCounts(prDetails)) {
    return `${prDetails?.resolved_comments_count}/${prDetails?.review_threads_count} resolved`;
  }
  const count = prDetails?.comments_count ?? 0;
  return `${count} ${count === 1 ? "comment" : "comments"}`;
}

/**
 * Returns Tailwind classes for an individual PR review comment resolution badge.
 * @param {boolean} isResolved
 * @returns {string}
 */
export function prCommentResolutionBadgeClasses(isResolved) {
  return isResolved
    ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
    : "border-slate-700 bg-slate-800/80 text-slate-300";
}

/**
 * Returns a human-readable label for an individual PR review comment resolution state.
 * @param {boolean} isResolved
 * @returns {string}
 */
export function prCommentResolutionLabel(isResolved) {
  return isResolved ? "Resolved" : "Unresolved";
}
