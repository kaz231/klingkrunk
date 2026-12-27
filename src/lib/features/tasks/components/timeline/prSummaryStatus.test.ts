// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  derivePrSummaryTone,
  formatPrReviewStatusLabel,
  formatPrStepTitle,
  PR_SUMMARY_CONTAINER_CLASSES,
  PR_SUMMARY_TONE,
  type PrSummaryDetailsLike,
} from "./prSummaryStatus.js";

function makePr(
  overrides: Partial<PrSummaryDetailsLike> = {},
): PrSummaryDetailsLike {
  return {
    state: "open",
    checks_status: "passed",
    review_status: "approved",
    approvals_count: 1,
    changes_requested_count: 0,
    comments_count: 0,
    resolved_comments_count: 0,
    review_threads_count: 0,
    ...overrides,
  };
}

describe("prSummaryStatus", () => {
  it("classifies ready-to-merge when open, approved, checks passed/none, and no unresolved threads", () => {
    expect(derivePrSummaryTone({ prDetails: makePr() })).toBe(
      PR_SUMMARY_TONE.READY_TO_MERGE,
    );
    expect(
      derivePrSummaryTone({
        prDetails: makePr({
          checks_status: "none",
          resolved_comments_count: 3,
          review_threads_count: 3,
        }),
      }),
    ).toBe(PR_SUMMARY_TONE.READY_TO_MERGE);
  });

  it("classifies requires-attention for errors, closed PR, failed checks, changes requested, or unresolved threads", () => {
    expect(derivePrSummaryTone({ prError: "GitHub API error" })).toBe(
      PR_SUMMARY_TONE.REQUIRES_ATTENTION,
    );
    expect(
      derivePrSummaryTone({ prDetails: makePr({ state: "closed" }) }),
    ).toBe(PR_SUMMARY_TONE.REQUIRES_ATTENTION);
    expect(
      derivePrSummaryTone({ prDetails: makePr({ checks_status: "failed" }) }),
    ).toBe(PR_SUMMARY_TONE.REQUIRES_ATTENTION);
    expect(
      derivePrSummaryTone({
        prDetails: makePr({ review_status: "changes_requested" }),
      }),
    ).toBe(PR_SUMMARY_TONE.REQUIRES_ATTENTION);
    expect(
      derivePrSummaryTone({
        prDetails: makePr({
          resolved_comments_count: 2,
          review_threads_count: 4,
        }),
      }),
    ).toBe(PR_SUMMARY_TONE.REQUIRES_ATTENTION);
  });

  it("classifies pending for loading, missing details, draft, running checks, or awaiting review", () => {
    expect(derivePrSummaryTone({ prLoading: true })).toBe(
      PR_SUMMARY_TONE.PENDING,
    );
    expect(derivePrSummaryTone({})).toBe(PR_SUMMARY_TONE.PENDING);
    expect(derivePrSummaryTone({ prDetails: makePr({ state: "draft" }) })).toBe(
      PR_SUMMARY_TONE.PENDING,
    );
    expect(
      derivePrSummaryTone({ prDetails: makePr({ checks_status: "running" }) }),
    ).toBe(PR_SUMMARY_TONE.PENDING);
    expect(
      derivePrSummaryTone({ prDetails: makePr({ review_status: "none" }) }),
    ).toBe(PR_SUMMARY_TONE.PENDING);
  });

  it("classifies merged separately and maps every tone to $lib/ui token classes", () => {
    expect(
      derivePrSummaryTone({ prDetails: makePr({ state: "merged" }) }),
    ).toBe(PR_SUMMARY_TONE.MERGED);

    for (const tone of Object.values(PR_SUMMARY_TONE)) {
      expect(PR_SUMMARY_CONTAINER_CLASSES[tone]).toBeTruthy();
    }
  });

  it("formats PR review status labels", () => {
    expect(formatPrReviewStatusLabel(makePr({ approvals_count: 2 }))).toBe(
      "2 approved",
    );
    expect(
      formatPrReviewStatusLabel(
        makePr({
          review_status: "changes_requested",
          changes_requested_count: 0,
        }),
      ),
    ).toBe("Changes requested");
    expect(
      formatPrReviewStatusLabel(
        makePr({
          review_status: "changes_requested",
          changes_requested_count: 2,
        }),
      ),
    ).toBe("2 changes requested");
    expect(
      formatPrReviewStatusLabel(makePr({ review_status: "pending" })),
    ).toBe("No reviews");
  });

  it("strips configuration parentheticals from PR step titles while keeping custom titles", () => {
    expect(formatPrStepTitle("Create PR (Draft -> master, Claude Code)")).toBe(
      "Create PR",
    );
    expect(formatPrStepTitle("Create PR (Open -> main, Local LLM)")).toBe(
      "Create PR",
    );
    expect(
      formatPrStepTitle("Create Pull Request (Draft → develop, Antigravity)"),
    ).toBe("Create Pull Request");
    expect(formatPrStepTitle("Open Pull Request")).toBe("Open Pull Request");
    expect(formatPrStepTitle("Create PR (v2)")).toBe("Create PR (v2)");
    expect(formatPrStepTitle("")).toBe("Create PR");
    expect(formatPrStepTitle(null)).toBe("Create PR");
  });
});
