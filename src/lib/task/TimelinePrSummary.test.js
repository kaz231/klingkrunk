import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";
import { BADGE_VARIANT } from "$lib/ui";
import TimelinePrSummary from "./TimelinePrSummary.svelte";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makePrDetails(overrides = {}) {
  return {
    number: 88,
    title: "Test PR",
    url: "https://github.com/acme/repo/pull/88",
    state: "open",
    author: "octocat",
    head_ref: "feat/test",
    base_ref: "main",
    checks_status: "passed",
    checks: [],
    review_status: "approved",
    approvals_count: 1,
    changes_requested_count: 0,
    reviews: [],
    comments_count: 0,
    resolved_comments_count: 0,
    review_threads_count: 0,
    comments: [],
    ...overrides,
  };
}

describe("TimelinePrSummary", () => {
  it("renders partial review thread resolution with neutral badge", () => {
    render(TimelinePrSummary, {
      props: {
        prDetails: makePrDetails({
          comments_count: 7,
          resolved_comments_count: 3,
          review_threads_count: 5,
        }),
      },
    });

    const badge = screen.getByTestId("pr-comments-badge");
    expect(badge.textContent.trim()).toBe("3/5 resolved");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.NEUTRAL);
    expect(badge.className).toContain("bg-surface-elevated");
    expect(badge.className).not.toContain("bg-status-success-subtle");
  });

  it("renders success badge when all review threads are resolved", () => {
    render(TimelinePrSummary, {
      props: {
        prDetails: makePrDetails({
          comments_count: 6,
          resolved_comments_count: 5,
          review_threads_count: 5,
        }),
      },
    });

    const badge = screen.getByTestId("pr-comments-badge");
    expect(badge.textContent.trim()).toBe("5/5 resolved");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.SUCCESS);
    expect(badge.className).toContain("bg-status-success-subtle");
  });

  it("falls back to neutral comment count when resolution metadata is missing or no review threads exist", async () => {
    const { rerender } = render(TimelinePrSummary, {
      props: {
        prDetails: makePrDetails({
          comments_count: 2,
          resolved_comments_count: null,
          review_threads_count: null,
        }),
      },
    });

    let badge = screen.getByTestId("pr-comments-badge");
    expect(badge.textContent.trim()).toBe("2 comments");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.NEUTRAL);
    expect(badge.className).toContain("bg-surface-elevated");

    await rerender({
      prDetails: makePrDetails({
        comments_count: 1,
        resolved_comments_count: 0,
        review_threads_count: 0,
      }),
    });

    badge = screen.getByTestId("pr-comments-badge");
    expect(badge.textContent.trim()).toBe("1 comment");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.NEUTRAL);
    expect(badge.className).toContain("bg-surface-elevated");
  });
});
