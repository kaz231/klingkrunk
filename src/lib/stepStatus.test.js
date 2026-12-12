// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  hasResolvedCommentCounts,
  isRetryableFailureStatus,
  prChecksBadgeClasses,
  prCommentResolutionBadgeClasses,
  prCommentResolutionLabel,
  prCommentsBadgeClasses,
  prCommentsLabel,
  prReviewBadgeClasses,
  prStateBadgeClasses,
  prStateLabel,
  slackStatusLabel,
  statusBadgeClasses,
  statusLabel,
  STEP_STATUS,
  stepStatusBadgeVariant,
  timelineNodeClasses,
} from "./stepStatus.js";

describe("stepStatus", () => {
  it("maps statusBadgeClasses and statusLabel across all statuses and fallbacks", () => {
    expect(statusBadgeClasses("completed")).toContain("emerald");
    expect(statusBadgeClasses("in_progress")).toContain("sky");
    expect(statusBadgeClasses("failed")).toContain("rose");
    expect(statusBadgeClasses("skipped")).toContain("slate-800");
    expect(statusBadgeClasses("pending")).toContain("slate-900");
    expect(statusBadgeClasses(null)).toContain("slate-900");
    expect(statusBadgeClasses("unknown")).toContain("slate-900");

    expect(statusLabel("completed")).toBe("Completed");
    expect(statusLabel("in_progress")).toBe("In progress");
    expect(statusLabel("failed")).toBe("Failed");
    expect(statusLabel(STEP_STATUS.INTERRUPTED)).toBe("Interrupted");
    expect(statusLabel("skipped")).toBe("Skipped");
    expect(statusLabel("pending")).toBe("Pending");
    expect(statusLabel(undefined)).toBe("Pending");

    expect(stepStatusBadgeVariant("completed")).toBe("success");
    expect(stepStatusBadgeVariant("in_progress")).toBe("accent");
    expect(stepStatusBadgeVariant("failed")).toBe("danger");
    expect(stepStatusBadgeVariant(STEP_STATUS.INTERRUPTED)).toBe("warning");
    expect(stepStatusBadgeVariant("skipped")).toBe("neutral");
    expect(stepStatusBadgeVariant("pending")).toBe("neutral");
    expect(stepStatusBadgeVariant(null)).toBe("neutral");

    expect(isRetryableFailureStatus(STEP_STATUS.FAILED)).toBe(true);
    expect(isRetryableFailureStatus(STEP_STATUS.INTERRUPTED)).toBe(true);
    expect(isRetryableFailureStatus(STEP_STATUS.COMPLETED)).toBe(false);
    expect(isRetryableFailureStatus(STEP_STATUS.IN_PROGRESS)).toBe(false);
    expect(isRetryableFailureStatus(null)).toBe(false);
  });

  it("maps slackStatusLabel to Sent for completed and delegates others", () => {
    expect(slackStatusLabel("completed")).toBe("Sent");
    expect(slackStatusLabel("failed")).toBe("Failed");
    expect(slackStatusLabel(STEP_STATUS.INTERRUPTED)).toBe("Interrupted");
    expect(slackStatusLabel("in_progress")).toBe("In progress");
    expect(slackStatusLabel(null)).toBe("Pending");
  });

  it("maps timelineNodeClasses across statuses", () => {
    expect(timelineNodeClasses("completed")).toContain("emerald");
    expect(timelineNodeClasses("in_progress")).toContain("sky");
    expect(timelineNodeClasses("failed")).toContain("rose");
    expect(timelineNodeClasses("skipped")).toContain("slate-700");
    expect(timelineNodeClasses(undefined)).toContain("slate-700");
  });

  it("maps PR state, checks, and review badge helpers", () => {
    expect(prStateLabel("merged")).toBe("Merged");
    expect(prStateLabel("closed")).toBe("Closed");
    expect(prStateLabel("draft")).toBe("Draft");
    expect(prStateLabel("open")).toBe("Open");
    expect(prStateLabel(null)).toBe("Open");

    expect(prStateBadgeClasses("merged")).toContain("violet");
    expect(prStateBadgeClasses("closed")).toContain("rose");
    expect(prStateBadgeClasses("draft")).toContain("slate-800");
    expect(prStateBadgeClasses("open")).toContain("emerald");
    expect(prStateBadgeClasses(undefined)).toContain("emerald");

    expect(prChecksBadgeClasses("failed")).toContain("rose");
    expect(prChecksBadgeClasses("running")).toContain("amber");
    expect(prChecksBadgeClasses("passed")).toContain("emerald");
    expect(prChecksBadgeClasses("none")).toContain("slate");

    expect(prReviewBadgeClasses("changes_requested")).toContain("amber");
    expect(prReviewBadgeClasses("approved")).toContain("emerald");
    expect(prReviewBadgeClasses("none")).toContain("slate");
  });

  it("maps prCommentsBadgeClasses to emerald when all threads resolved and slate otherwise", () => {
    expect(prCommentsBadgeClasses(5, 5)).toContain("emerald");
    expect(prCommentsBadgeClasses(1, 1)).toContain("emerald");
    expect(prCommentsBadgeClasses(3, 5)).toContain("slate");
    expect(prCommentsBadgeClasses(0, 2)).toContain("slate");
    expect(prCommentsBadgeClasses(0, 0)).toContain("slate");
    expect(prCommentsBadgeClasses(null, null)).toContain("slate");
    expect(prCommentsBadgeClasses(undefined, 3)).toContain("slate");
  });

  it("formats prCommentsLabel for resolved review threads and fallback comment counts", () => {
    expect(
      prCommentsLabel({
        comments_count: 7,
        resolved_comments_count: 3,
        review_threads_count: 5,
      }),
    ).toBe("3/5 resolved");
    expect(
      prCommentsLabel({
        comments_count: 5,
        resolved_comments_count: 5,
        review_threads_count: 5,
      }),
    ).toBe("5/5 resolved");
    expect(
      prCommentsLabel({
        comments_count: 2,
        resolved_comments_count: 0,
        review_threads_count: 0,
      }),
    ).toBe("2 comments");
    expect(
      prCommentsLabel({
        comments_count: 1,
        resolved_comments_count: null,
        review_threads_count: null,
      }),
    ).toBe("1 comment");
    expect(prCommentsLabel({ comments_count: 0 })).toBe("0 comments");
    expect(prCommentsLabel(null)).toBe("0 comments");
  });

  it("checks hasResolvedCommentCounts and formats individual comment resolution badges", () => {
    expect(
      hasResolvedCommentCounts({
        resolved_comments_count: 1,
        review_threads_count: 2,
      }),
    ).toBe(true);
    expect(
      hasResolvedCommentCounts({
        resolved_comments_count: 0,
        review_threads_count: 0,
      }),
    ).toBe(false);
    expect(
      hasResolvedCommentCounts({
        resolved_comments_count: null,
        review_threads_count: null,
      }),
    ).toBe(false);
    expect(hasResolvedCommentCounts(null)).toBe(false);

    expect(prCommentResolutionBadgeClasses(true)).toContain("emerald");
    expect(prCommentResolutionBadgeClasses(false)).toContain("slate");
    expect(prCommentResolutionLabel(true)).toBe("Resolved");
    expect(prCommentResolutionLabel(false)).toBe("Unresolved");
  });
});
