import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { BADGE_VARIANT } from "$lib/ui";
import type { PullRequestDetails } from "../../types.js";
import { PR_SUMMARY_TONE } from "./prSummaryStatus.js";
import TimelinePrSummary from "./TimelinePrSummary.svelte";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function makePrDetails(
  overrides: Partial<PullRequestDetails> = {},
): PullRequestDetails {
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
  it("renders partial review thread resolution with neutral badge and requires-attention tone", () => {
    render(TimelinePrSummary, {
      props: {
        prDetails: makePrDetails({
          comments_count: 7,
          resolved_comments_count: 3,
          review_threads_count: 5,
        }),
      },
    });

    const summary = screen.getByTestId("timeline-pr-summary");
    expect(summary.getAttribute("data-pr-status")).toBe(
      PR_SUMMARY_TONE.REQUIRES_ATTENTION,
    );
    expect(summary.className).toContain("border-status-danger-border");
    expect(summary.className).toContain("bg-status-danger-subtle");

    const badge = screen.getByTestId("pr-comments-badge");
    expect(badge.textContent?.trim()).toBe("3/5 resolved");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.NEUTRAL);
    expect(badge.className).toContain("bg-surface-elevated");
    expect(badge.className).not.toContain("bg-status-success-subtle");
  });

  it("renders success badge and ready-to-merge container tone when approved, checks passed, and all threads resolved", () => {
    render(TimelinePrSummary, {
      props: {
        prDetails: makePrDetails({
          comments_count: 6,
          resolved_comments_count: 5,
          review_threads_count: 5,
        }),
      },
    });

    const summary = screen.getByTestId("timeline-pr-summary");
    expect(summary.getAttribute("data-pr-status")).toBe(
      PR_SUMMARY_TONE.READY_TO_MERGE,
    );
    expect(summary.className).toContain("border-status-success-border");
    expect(summary.className).toContain("bg-status-success-subtle");

    expect(screen.getByTestId("pr-checks-badge").textContent).toContain(
      "Checks passed",
    );
    expect(screen.getByTestId("pr-review-badge").textContent?.trim()).toBe(
      "1 approved",
    );

    const badge = screen.getByTestId("pr-comments-badge");
    expect(badge.textContent?.trim()).toBe("5/5 resolved");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.SUCCESS);
    expect(badge.className).toContain("bg-status-success-subtle");
  });

  it("renders pending container tone when checks are running or PR is draft", async () => {
    const { rerender } = render(TimelinePrSummary, {
      props: {
        prDetails: makePrDetails({ checks_status: "running" }),
      },
    });

    const summary = screen.getByTestId("timeline-pr-summary");
    expect(summary.getAttribute("data-pr-status")).toBe(
      PR_SUMMARY_TONE.PENDING,
    );
    expect(summary.className).toContain("border-status-warning-border");
    expect(summary.className).toContain("bg-status-warning-subtle");

    await rerender({
      prDetails: makePrDetails({ state: "draft", checks_status: "passed" }),
    });
    expect(summary.getAttribute("data-pr-status")).toBe(
      PR_SUMMARY_TONE.PENDING,
    );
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
    expect(badge.textContent?.trim()).toBe("2 comments");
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
    expect(badge.textContent?.trim()).toBe("1 comment");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.NEUTRAL);
    expect(badge.className).toContain("bg-surface-elevated");
  });

  it("renders refresh icon button that spins on click and while loading, external link icon, and no PR details button", async () => {
    vi.useFakeTimers();
    const onRefreshPr = vi.fn();

    const { rerender } = render(TimelinePrSummary, {
      props: {
        prDetails: makePrDetails(),
        prLoading: false,
        onRefreshPr,
      },
    });

    expect(screen.queryByRole("button", { name: /PR details/i })).toBeNull();

    const refreshBtn = screen.getByRole("button", {
      name: "Refresh PR status",
    });
    expect(refreshBtn.getAttribute("title")).toBe("Refresh PR status");
    const refreshIcon = screen.getByTestId("pr-refresh-icon");
    expect(refreshIcon.getAttribute("class")).not.toContain("animate-spin");

    await fireEvent.click(refreshBtn);
    expect(onRefreshPr).toHaveBeenCalledTimes(1);
    expect(refreshIcon.getAttribute("class")).toContain("animate-spin");

    vi.advanceTimersByTime(500);
    await Promise.resolve();
    expect(refreshIcon.getAttribute("class")).not.toContain("animate-spin");

    await rerender({
      prDetails: makePrDetails(),
      prLoading: true,
      onRefreshPr,
    });
    expect(refreshBtn.hasAttribute("disabled")).toBe(true);
    expect(refreshIcon.getAttribute("class")).toContain("animate-spin");

    const externalLink = screen.getByRole("link", {
      name: "Open Pull Request on GitHub",
    });
    expect(externalLink.getAttribute("href")).toBe(
      "https://github.com/acme/repo/pull/88",
    );
    expect(externalLink.getAttribute("title")).toBe(
      "https://github.com/acme/repo/pull/88",
    );
  });

  it("falls back to prUrl prop for external link when prDetails has not loaded yet", () => {
    render(TimelinePrSummary, {
      props: {
        prDetails: null,
        prUrl: "https://github.com/acme/repo/pull/99",
        prLoading: true,
      },
    });

    const externalLink = screen.getByRole("link", {
      name: "Open Pull Request on GitHub",
    });
    expect(externalLink.getAttribute("href")).toBe(
      "https://github.com/acme/repo/pull/99",
    );
  });
});
