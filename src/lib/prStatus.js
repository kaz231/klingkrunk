// @ts-check
import { BADGE_VARIANT } from "$lib/ui";
import { PR_STATE } from "./prCodeReview.js";

export const PR_CHECKS_STATUS = Object.freeze({
  FAILED: "failed",
  RUNNING: "running",
  PASSED: "passed",
  NONE: "none",
});

export const PR_REVIEW_STATUS = Object.freeze({
  CHANGES_REQUESTED: "changes_requested",
  APPROVED: "approved",
  NONE: "none",
});

export const PR_STATE_BADGE_VARIANT = Object.freeze({
  [PR_STATE.MERGED]: BADGE_VARIANT.HIGHLIGHT,
  [PR_STATE.CLOSED]: BADGE_VARIANT.DANGER,
  [PR_STATE.DRAFT]: BADGE_VARIANT.NEUTRAL,
});

export const PR_CHECKS_BADGE_VARIANT = Object.freeze({
  [PR_CHECKS_STATUS.FAILED]: BADGE_VARIANT.DANGER,
  [PR_CHECKS_STATUS.RUNNING]: BADGE_VARIANT.WARNING,
  [PR_CHECKS_STATUS.PASSED]: BADGE_VARIANT.SUCCESS,
});

export const PR_REVIEW_BADGE_VARIANT = Object.freeze({
  [PR_REVIEW_STATUS.CHANGES_REQUESTED]: BADGE_VARIANT.WARNING,
  [PR_REVIEW_STATUS.APPROVED]: BADGE_VARIANT.SUCCESS,
});

/** @type {Record<string, string>} */
const POLLER_CI_STATUS_MAP = Object.freeze({
  success: PR_CHECKS_STATUS.PASSED,
  passed: PR_CHECKS_STATUS.PASSED,
  failure: PR_CHECKS_STATUS.FAILED,
  failed: PR_CHECKS_STATUS.FAILED,
  pending: PR_CHECKS_STATUS.RUNNING,
  running: PR_CHECKS_STATUS.RUNNING,
  none: PR_CHECKS_STATUS.NONE,
});

const DIGITS_RE = /^\d+$/;

/**
 * Parses a GitHub pull request number from a PR URL using `URL`.
 * @param {string | null | undefined} prUrl
 * @returns {number | null}
 */
export function parsePrNumberFromUrl(prUrl) {
  if (typeof prUrl !== "string" || !prUrl.trim()) return null;
  try {
    const parsed = new URL(prUrl.trim());
    const segments = parsed.pathname.split("/").filter(Boolean);
    const pullIdx = segments.lastIndexOf("pull");
    if (pullIdx < 2 || pullIdx + 1 >= segments.length) return null;
    const rawNum = segments[pullIdx + 1];
    if (!DIGITS_RE.test(rawNum)) return null;
    const num = Number(rawNum);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

/**
 * Normalizes a poller `ci_status` string to `PR_CHECKS_STATUS`.
 * @param {string | null | undefined} ciStatus
 * @param {string} [fallback]
 * @returns {string}
 */
export function normalizePollerChecksStatus(
  ciStatus,
  fallback = PR_CHECKS_STATUS.NONE,
) {
  if (typeof ciStatus !== "string") return fallback;
  return POLLER_CI_STATUS_MAP[ciStatus.trim().toLowerCase()] ?? fallback;
}

/**
 * Resolves the UI `PR_STATE` from a poller record or `pr-updated` payload.
 * @param {{ pr_state?: string | null, merged?: boolean, draft?: boolean } | null | undefined} payload
 * @returns {string}
 */
export function resolvePollerPrState(payload) {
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
 * Returns whether a cached poller status record carries real PR status fields
 * (as opposed to an initial failed-poll placeholder that only holds `last_error`).
 * @param {{
 *   last_error?: string | null,
 *   ci_status?: string | null,
 *   review_status?: string | null,
 * } | null | undefined} record
 * @returns {boolean}
 */
export function hasPollerSummaryData(record) {
  if (!record) return false;
  if (!record.last_error) return true;
  return record.ci_status != null || record.review_status != null;
}

/**
 * Merges a poller `PrStatusRecord` or `pr-updated` payload into a `PullRequestDetails`-compatible object.
 * Preserves existing rich fields (`title`, `author`, `head_ref`, `base_ref`, `checks`, `reviews`, `comments`)
 * when already loaded, while defaulting missing fields for immediate `TimelinePrSummary` rendering.
 *
 * @param {Record<string, any> | null | undefined} existingDetails
 * @param {Record<string, any>} payload
 * @param {string | null | undefined} [fallbackPrUrl]
 * @returns {Record<string, any>}
 */
export function mergePollerPrStatus(
  existingDetails,
  payload,
  fallbackPrUrl = null,
) {
  const url = payload?.pr_url || existingDetails?.url || fallbackPrUrl || "";
  const number =
    typeof payload?.pr_number === "number" && payload.pr_number > 0
      ? payload.pr_number
      : (existingDetails?.number ?? parsePrNumberFromUrl(url));
  const checksStatus =
    payload?.ci_status != null
      ? normalizePollerChecksStatus(
          payload.ci_status,
          existingDetails?.checks_status ?? PR_CHECKS_STATUS.NONE,
        )
      : (existingDetails?.checks_status ?? PR_CHECKS_STATUS.NONE);
  const resolvedCommentsCount =
    typeof payload?.resolved_comments_count === "number"
      ? payload.resolved_comments_count
      : (existingDetails?.resolved_comments_count ?? null);
  const reviewThreadsCount =
    typeof payload?.review_threads_count === "number"
      ? payload.review_threads_count
      : (existingDetails?.review_threads_count ?? null);

  return {
    number,
    title: existingDetails?.title ?? "Pull Request",
    url,
    state: resolvePollerPrState(payload),
    author: existingDetails?.author ?? null,
    head_ref: existingDetails?.head_ref ?? null,
    base_ref: existingDetails?.base_ref ?? null,
    checks_status: checksStatus,
    checks: existingDetails?.checks ?? [],
    review_status:
      payload?.review_status ??
      existingDetails?.review_status ??
      PR_REVIEW_STATUS.NONE,
    approvals_count:
      typeof payload?.approvals_count === "number"
        ? payload.approvals_count
        : (existingDetails?.approvals_count ?? 0),
    changes_requested_count:
      typeof payload?.changes_requested_count === "number"
        ? payload.changes_requested_count
        : (existingDetails?.changes_requested_count ?? 0),
    reviews: existingDetails?.reviews ?? [],
    comments_count:
      typeof payload?.comments_count === "number"
        ? payload.comments_count
        : (existingDetails?.comments_count ?? 0),
    resolved_comments_count: resolvedCommentsCount,
    review_threads_count: reviewThreadsCount,
    comments: existingDetails?.comments ?? [],
  };
}
