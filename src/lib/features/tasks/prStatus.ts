import { BADGE_VARIANT } from "$lib/ui";
import { PR_STATE, type PrState } from "./prCodeReview.js";
import type { TaskBadgeVariant } from "./stepStatus.js";
import type { PullRequestDetails } from "./types.js";

export const PR_POLL_STATUS = Object.freeze({
  IDLE: "idle",
  POLLING: "polling",
  RATE_LIMITED: "rate_limited",
  OFFLINE: "offline",
} as const);

export type PrPollStatus = (typeof PR_POLL_STATUS)[keyof typeof PR_POLL_STATUS];

export const PR_CHECKS_STATUS = Object.freeze({
  FAILED: "failed",
  RUNNING: "running",
  PASSED: "passed",
  NONE: "none",
} as const);

export type PrChecksStatus =
  (typeof PR_CHECKS_STATUS)[keyof typeof PR_CHECKS_STATUS];

export const PR_REVIEW_STATUS = Object.freeze({
  CHANGES_REQUESTED: "changes_requested",
  APPROVED: "approved",
  NONE: "none",
} as const);

export type PrReviewStatus =
  (typeof PR_REVIEW_STATUS)[keyof typeof PR_REVIEW_STATUS];

export const PR_STATE_BADGE_VARIANT: Readonly<
  Record<string, TaskBadgeVariant>
> = Object.freeze({
  [PR_STATE.MERGED]: BADGE_VARIANT.HIGHLIGHT,
  [PR_STATE.CLOSED]: BADGE_VARIANT.DANGER,
  [PR_STATE.DRAFT]: BADGE_VARIANT.NEUTRAL,
});

export const PR_CHECKS_BADGE_VARIANT: Readonly<
  Record<string, TaskBadgeVariant>
> = Object.freeze({
  [PR_CHECKS_STATUS.FAILED]: BADGE_VARIANT.DANGER,
  [PR_CHECKS_STATUS.RUNNING]: BADGE_VARIANT.WARNING,
  [PR_CHECKS_STATUS.PASSED]: BADGE_VARIANT.SUCCESS,
});

export const PR_REVIEW_BADGE_VARIANT: Readonly<
  Record<string, TaskBadgeVariant>
> = Object.freeze({
  [PR_REVIEW_STATUS.CHANGES_REQUESTED]: BADGE_VARIANT.WARNING,
  [PR_REVIEW_STATUS.APPROVED]: BADGE_VARIANT.SUCCESS,
});

const POLLER_CI_TO_CHECKS_STATUS: Readonly<Record<string, PrChecksStatus>> =
  Object.freeze({
    failure: PR_CHECKS_STATUS.FAILED,
    failed: PR_CHECKS_STATUS.FAILED,
    pending: PR_CHECKS_STATUS.RUNNING,
    running: PR_CHECKS_STATUS.RUNNING,
    success: PR_CHECKS_STATUS.PASSED,
    passed: PR_CHECKS_STATUS.PASSED,
    none: PR_CHECKS_STATUS.NONE,
  });

export interface PrStatePollerPayloadLike {
  pr_state?: string | null;
  merged?: boolean;
  draft?: boolean;
}

export interface PrPollerMergePayload extends PrStatePollerPayloadLike {
  task_id?: number;
  pr_url?: string | null;
  pr_number?: number | null;
  mergeable?: boolean | null;
  mergeable_state?: string | null;
  review_status?: string | null;
  approvals_count?: number | null;
  changes_requested_count?: number | null;
  ci_status?: string | null;
  checks_status?: string | null;
  comments_count?: number | null;
  resolved_comments_count?: number | null;
  review_threads_count?: number | null;
  last_error?: string | null;
  details?: PullRequestDetails | null;
}

const PASSING_OR_NONE_CHECK_VALUES = new Set(["success", "passed", "none"]);

function isCheckStatusCompleteAndPassing(
  value: string | null | undefined,
): boolean {
  return (
    typeof value === "string" &&
    PASSING_OR_NONE_CHECK_VALUES.has(value.trim().toLowerCase())
  );
}

/**
 * Evaluates whether a PR poller status payload represents a merge-ready pull request.
 * Requires open non-draft state, no conflicts, `mergeable_state == "clean"`,
 * complete non-failing checks, and no requested changes.
 */
export function isPrReadyForMerge(
  payload: PrPollerMergePayload | null | undefined,
  details: PullRequestDetails | null | undefined = null,
): boolean {
  if (!payload) return false;
  if (payload.merged || payload.draft) return false;
  if (payload.pr_state?.trim().toLowerCase() !== PR_STATE.OPEN) return false;
  if (payload.mergeable === false) return false;
  if (payload.mergeable_state?.trim().toLowerCase() !== "clean") return false;

  const effectiveDetails = details ?? payload.details ?? null;
  if (
    effectiveDetails &&
    effectiveDetails.state.trim().toLowerCase() !== PR_STATE.OPEN
  ) {
    return false;
  }

  const checkCandidates = [
    payload.checks_status,
    payload.ci_status,
    effectiveDetails?.checks_status,
  ].filter((v): v is string => v != null);

  if (
    checkCandidates.length === 0 ||
    !checkCandidates.every((v) => isCheckStatusCompleteAndPassing(v))
  ) {
    return false;
  }

  const reviewValues = [
    payload.review_status,
    effectiveDetails?.review_status,
  ].filter((v): v is string => v != null);
  if (
    reviewValues.some(
      (v) => v.trim().toLowerCase() === PR_REVIEW_STATUS.CHANGES_REQUESTED,
    )
  ) {
    return false;
  }

  return true;
}

export interface MergeReadyTaskCandidate {
  id: number;
  pr_url?: string | null;
  archived_at?: string | null;
}

/**
 * Derives the list of active task IDs whose tracked PR status is merge-ready.
 */
export function deriveMergeReadyTaskIds(
  tasks: readonly MergeReadyTaskCandidate[],
  prStatusesByTask: Readonly<Record<number, PrPollerMergePayload | undefined>>,
  prDetailsByTask: Readonly<
    Record<number, PullRequestDetails | undefined>
  > = {},
): number[] {
  const readyIds: number[] = [];
  for (const task of tasks) {
    if (task.archived_at) continue;
    const taskPrUrl = task.pr_url?.trim();
    if (!taskPrUrl) continue;
    const status = prStatusesByTask[task.id];
    if (!status) continue;
    const statusPrUrl = status.pr_url?.trim();
    if (statusPrUrl && statusPrUrl !== taskPrUrl) continue;
    if (isPrReadyForMerge(status, prDetailsByTask[task.id] ?? null)) {
      readyIds.push(task.id);
    }
  }
  return readyIds;
}

/**
 * Normalizes a poller `ci_status` or `checks_status` string to `PR_CHECKS_STATUS`.
 */
export function mapPollerCiStatus(
  status: string | null | undefined,
): PrChecksStatus {
  if (!status || typeof status !== "string") return PR_CHECKS_STATUS.NONE;
  return (
    POLLER_CI_TO_CHECKS_STATUS[status.trim().toLowerCase()] ??
    PR_CHECKS_STATUS.NONE
  );
}

/**
 * Derives canonical UI PR state (`open` | `draft` | `closed` | `merged`) from a poller payload.
 */
export function derivePrStateFromPollerPayload(
  payload: PrStatePollerPayloadLike | null | undefined,
): PrState {
  if (payload?.merged || payload?.pr_state === PR_STATE.MERGED) {
    return PR_STATE.MERGED;
  }
  if (payload?.pr_state === PR_STATE.CLOSED) {
    return PR_STATE.CLOSED;
  }
  if (payload?.draft || payload?.pr_state === PR_STATE.DRAFT) {
    return PR_STATE.DRAFT;
  }
  return PR_STATE.OPEN;
}

/**
 * Merges cached PR details with a poller status payload (`get_tracked_pr_statuses` item or `pr-updated` event).
 * Preserves error-only state by returning `null` when `payload.last_error` is set and no prior details exist.
 */
export function mergePrDetailsWithPollerPayload(
  existing: PullRequestDetails | null | undefined,
  payload: PrPollerMergePayload | null | undefined,
  fallbackPrUrl: string | null = null,
): PullRequestDetails | null {
  if (!payload) return existing ?? null;
  if (payload.details) {
    return payload.details;
  }
  if (payload.last_error && !existing) {
    return null;
  }

  const url = payload.pr_url ?? existing?.url ?? fallbackPrUrl ?? "";
  const nextState = derivePrStateFromPollerPayload(payload);
  const number = payload.pr_number ?? existing?.number ?? 0;

  let checksStatus = existing?.checks_status ?? PR_CHECKS_STATUS.NONE;
  if (payload.checks_status != null) {
    checksStatus = mapPollerCiStatus(payload.checks_status);
  } else if (payload.ci_status != null) {
    checksStatus = mapPollerCiStatus(payload.ci_status);
  }

  return {
    ...(existing ?? {}),
    number,
    title: existing?.title ?? "Pull Request",
    url,
    state: nextState,
    author: existing?.author ?? null,
    head_ref: existing?.head_ref ?? null,
    base_ref: existing?.base_ref ?? null,
    checks_status: checksStatus,
    checks: existing?.checks ?? [],
    review_status:
      payload.review_status ?? existing?.review_status ?? PR_REVIEW_STATUS.NONE,
    approvals_count: payload.approvals_count ?? existing?.approvals_count ?? 0,
    changes_requested_count:
      payload.changes_requested_count ?? existing?.changes_requested_count ?? 0,
    reviews: existing?.reviews ?? [],
    comments_count: payload.comments_count ?? existing?.comments_count ?? 0,
    resolved_comments_count:
      payload.resolved_comments_count !== undefined
        ? payload.resolved_comments_count
        : (existing?.resolved_comments_count ?? null),
    review_threads_count:
      payload.review_threads_count !== undefined
        ? payload.review_threads_count
        : (existing?.review_threads_count ?? null),
    comments: existing?.comments ?? [],
  };
}
