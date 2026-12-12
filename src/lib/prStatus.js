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
const POLLER_CI_TO_CHECKS_STATUS = Object.freeze({
  failure: PR_CHECKS_STATUS.FAILED,
  failed: PR_CHECKS_STATUS.FAILED,
  pending: PR_CHECKS_STATUS.RUNNING,
  running: PR_CHECKS_STATUS.RUNNING,
  success: PR_CHECKS_STATUS.PASSED,
  passed: PR_CHECKS_STATUS.PASSED,
  none: PR_CHECKS_STATUS.NONE,
});

/**
 * Parses a GitHub pull request number from a PR URL path (`/pull/<number>`).
 * @param {string | null | undefined} prUrl
 * @returns {number | null}
 */
export function parsePrNumberFromUrl(prUrl) {
  if (!prUrl || typeof prUrl !== "string") return null;
  try {
    const parsed = new URL(prUrl);
    const parts = parsed.pathname.split("/").filter(Boolean);
    const pullIdx = parts.lastIndexOf("pull");
    if (pullIdx >= 0 && pullIdx + 1 < parts.length) {
      const num = Number(parts[pullIdx + 1]);
      if (Number.isInteger(num) && num > 0) return num;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Normalizes a poller `ci_status` or `checks_status` string to `PR_CHECKS_STATUS`.
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function mapPollerCiStatus(status) {
  if (!status || typeof status !== "string") return PR_CHECKS_STATUS.NONE;
  return (
    POLLER_CI_TO_CHECKS_STATUS[status.trim().toLowerCase()] ??
    PR_CHECKS_STATUS.NONE
  );
}

/**
 * Derives canonical UI PR state (`open` | `draft` | `closed` | `merged`) from a poller payload.
 * @param {Record<string, any> | null | undefined} payload
 * @returns {string}
 */
export function derivePrStateFromPollerPayload(payload) {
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
 * @param {Record<string, any> | null | undefined} existing
 * @param {Record<string, any> | null | undefined} payload
 * @param {string | null | undefined} [fallbackPrUrl=null]
 * @returns {Record<string, any> | null}
 */
export function mergePrDetailsWithPollerPayload(
  existing,
  payload,
  fallbackPrUrl = null,
) {
  if (!payload) return existing ?? null;
  if (payload.details) {
    return payload.details;
  }
  if (payload.last_error && !existing) {
    return null;
  }

  const url = payload.pr_url ?? existing?.url ?? fallbackPrUrl ?? "";
  const nextState = derivePrStateFromPollerPayload(payload);
  const number =
    payload.pr_number ?? existing?.number ?? parsePrNumberFromUrl(url) ?? 0;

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
