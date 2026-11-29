// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  prChecksBadgeClasses,
  prReviewBadgeClasses,
  prStateBadgeClasses,
  prStateLabel,
  slackStatusLabel,
  statusBadgeClasses,
  statusLabel,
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
    expect(statusLabel("skipped")).toBe("Skipped");
    expect(statusLabel("pending")).toBe("Pending");
    expect(statusLabel(undefined)).toBe("Pending");
  });

  it("maps slackStatusLabel to Sent for completed and delegates others", () => {
    expect(slackStatusLabel("completed")).toBe("Sent");
    expect(slackStatusLabel("failed")).toBe("Failed");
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
});
