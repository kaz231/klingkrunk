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
