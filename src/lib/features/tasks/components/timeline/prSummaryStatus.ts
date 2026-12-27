import { PR_STATE } from "../../prCodeReview.js";
import { PR_CHECKS_STATUS, PR_REVIEW_STATUS } from "../../prStatus.js";
import { hasResolvedCommentCounts } from "../../stepStatus.js";

export { PR_CHECKS_STATUS, PR_REVIEW_STATUS };

const PR_STEP_CONFIG_SUFFIX_RE = /\s*\((?:Draft|Open)\s*(?:->|→)\s*[^)]+\)\s*$/;
const DEFAULT_PR_STEP_TITLE = "Create PR";

export const PR_SUMMARY_TONE = Object.freeze({
  PENDING: "pending",
  READY_TO_MERGE: "ready-to-merge",
  REQUIRES_ATTENTION: "requires-attention",
  MERGED: "merged",
} as const);

export type PrSummaryTone =
  (typeof PR_SUMMARY_TONE)[keyof typeof PR_SUMMARY_TONE];

export const PR_SUMMARY_CONTAINER_CLASSES: Readonly<Record<string, string>> =
  Object.freeze({
    [PR_SUMMARY_TONE.READY_TO_MERGE]:
      "border-status-success-border bg-status-success-subtle",
    [PR_SUMMARY_TONE.REQUIRES_ATTENTION]:
      "border-status-danger-border bg-status-danger-subtle",
    [PR_SUMMARY_TONE.PENDING]:
      "border-status-warning-border bg-status-warning-subtle",
    [PR_SUMMARY_TONE.MERGED]:
      "border-accent-secondary-border bg-accent-secondary-subtle",
  });

export interface PrSummaryDetailsLike {
  state?: string | null;
  checks_status?: string | null;
  review_status?: string | null;
  approvals_count?: number | null;
  changes_requested_count?: number | null;
  comments_count?: number | null;
  resolved_comments_count?: number | null;
  review_threads_count?: number | null;
}

export interface DerivePrSummaryToneParams {
  prDetails?: PrSummaryDetailsLike | null;
  prLoading?: boolean;
  prError?: string | null;
}

/**
 * Derives the overall visual tone for the PR summary box from PR details, loading, and error state.
 */
export function derivePrSummaryTone({
  prDetails = null,
  prLoading = false,
  prError = null,
}: DerivePrSummaryToneParams = {}): PrSummaryTone {
  if (prError) return PR_SUMMARY_TONE.REQUIRES_ATTENTION;
  if (prLoading && !prDetails) return PR_SUMMARY_TONE.PENDING;
  if (!prDetails) return PR_SUMMARY_TONE.PENDING;

  if (prDetails.state === PR_STATE.MERGED) {
    return PR_SUMMARY_TONE.MERGED;
  }

  if (
    prDetails.state === PR_STATE.CLOSED ||
    prDetails.checks_status === PR_CHECKS_STATUS.FAILED ||
    prDetails.review_status === PR_REVIEW_STATUS.CHANGES_REQUESTED
  ) {
    return PR_SUMMARY_TONE.REQUIRES_ATTENTION;
  }

  const hasUnresolvedThreads =
    hasResolvedCommentCounts(prDetails) &&
    (prDetails.resolved_comments_count ?? 0) <
      (prDetails.review_threads_count ?? 0);
  if (hasUnresolvedThreads) {
    return PR_SUMMARY_TONE.REQUIRES_ATTENTION;
  }

  const checksReady =
    prDetails.checks_status === PR_CHECKS_STATUS.PASSED ||
    prDetails.checks_status === PR_CHECKS_STATUS.NONE ||
    !prDetails.checks_status;

  if (
    prDetails.state === PR_STATE.OPEN &&
    checksReady &&
    prDetails.review_status === PR_REVIEW_STATUS.APPROVED
  ) {
    return PR_SUMMARY_TONE.READY_TO_MERGE;
  }

  return PR_SUMMARY_TONE.PENDING;
}

/**
 * Formats a human-readable code review status label (approvals or changes requested).
 */
export function formatPrReviewStatusLabel(
  prDetails: PrSummaryDetailsLike | null | undefined,
): string {
  if (prDetails?.review_status === PR_REVIEW_STATUS.CHANGES_REQUESTED) {
    const count = Number(prDetails?.changes_requested_count ?? 0);
    return count > 0 ? `${count} changes requested` : "Changes requested";
  }
  if (prDetails?.review_status === PR_REVIEW_STATUS.APPROVED) {
    const approvals = Number(prDetails?.approvals_count ?? 0);
    return `${approvals} approved`;
  }
  return "No reviews";
}

/**
 * Strips trailing workflow configuration details like `(Draft -> master, Claude Code)`
 * from a PR step title so the timeline card shows only the step title.
 */
export function formatPrStepTitle(title: string | null | undefined): string {
  const cleaned = String(title ?? "")
    .replace(PR_STEP_CONFIG_SUFFIX_RE, "")
    .trim();
  return cleaned || DEFAULT_PR_STEP_TITLE;
}
