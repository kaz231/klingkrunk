import { describe, expect, it } from "vitest";
import {
  hasPollerSummaryData,
  mergePollerPrStatus,
  normalizePollerChecksStatus,
  parsePrNumberFromUrl,
  PR_CHECKS_STATUS,
  resolvePollerPrState,
} from "./prStatus.js";

describe("prStatus helpers", () => {
  it("parses PR number from GitHub pull URLs", () => {
    expect(parsePrNumberFromUrl("https://github.com/org/repo/pull/88")).toBe(
      88,
    );
    expect(
      parsePrNumberFromUrl("https://github.com/org/repo/pull/123/files"),
    ).toBe(123);
    expect(parsePrNumberFromUrl("https://github.com/org/repo/issues/12")).toBe(
      null,
    );
    expect(parsePrNumberFromUrl("not-a-url")).toBe(null);
    expect(parsePrNumberFromUrl(null)).toBe(null);
  });

  it("normalizes poller ci_status and pr_state values", () => {
    expect(normalizePollerChecksStatus("success")).toBe(
      PR_CHECKS_STATUS.PASSED,
    );
    expect(normalizePollerChecksStatus("failure")).toBe(
      PR_CHECKS_STATUS.FAILED,
    );
    expect(normalizePollerChecksStatus("pending")).toBe(
      PR_CHECKS_STATUS.RUNNING,
    );
    expect(normalizePollerChecksStatus("none")).toBe(PR_CHECKS_STATUS.NONE);
    expect(normalizePollerChecksStatus("passed")).toBe(PR_CHECKS_STATUS.PASSED);

    expect(
      resolvePollerPrState({ pr_state: "open", merged: false, draft: true }),
    ).toBe("draft");
    expect(
      resolvePollerPrState({ pr_state: "closed", merged: false, draft: false }),
    ).toBe("closed");
    expect(
      resolvePollerPrState({ pr_state: "open", merged: true, draft: false }),
    ).toBe("merged");
  });

  it("detects usable poller summary vs initial error placeholder", () => {
    expect(hasPollerSummaryData(null)).toBe(false);
    expect(
      hasPollerSummaryData({
        last_error: "HTTP 502",
        ci_status: null,
        review_status: null,
      }),
    ).toBe(false);
    expect(
      hasPollerSummaryData({
        last_error: "HTTP 502",
        ci_status: "success",
        review_status: null,
      }),
    ).toBe(true);
    expect(
      hasPollerSummaryData({
        last_error: null,
        ci_status: null,
        review_status: null,
      }),
    ).toBe(true);
  });

  it("merges poller payload onto empty and existing PR details", () => {
    const fresh = mergePollerPrStatus(null, {
      pr_url: "https://github.com/acme/repo/pull/42",
      pr_number: 42,
      pr_state: "open",
      merged: false,
      draft: false,
      ci_status: "success",
      review_status: "approved",
      approvals_count: 2,
      changes_requested_count: 0,
      comments_count: 5,
      resolved_comments_count: 2,
      review_threads_count: 3,
    });
    expect(fresh).toMatchObject({
      number: 42,
      url: "https://github.com/acme/repo/pull/42",
      state: "open",
      checks_status: "passed",
      review_status: "approved",
      approvals_count: 2,
      changes_requested_count: 0,
      comments_count: 5,
      resolved_comments_count: 2,
      review_threads_count: 3,
      checks: [],
      reviews: [],
      comments: [],
    });

    const updated = mergePollerPrStatus(
      {
        ...fresh,
        title: "Existing title",
        author: "octocat",
        checks: [{ name: "ci", status: "passed" }],
      },
      {
        pr_url: "https://github.com/acme/repo/pull/42",
        pr_state: "closed",
        merged: true,
        draft: false,
        ci_status: "failure",
        review_status: "changes_requested",
        approvals_count: 1,
        changes_requested_count: 1,
        comments_count: 6,
      },
    );
    expect(updated.title).toBe("Existing title");
    expect(updated.author).toBe("octocat");
    expect(updated.checks).toEqual([{ name: "ci", status: "passed" }]);
    expect(updated.state).toBe("merged");
    expect(updated.checks_status).toBe("failed");
    expect(updated.review_status).toBe("changes_requested");
    expect(updated.changes_requested_count).toBe(1);
    expect(updated.comments_count).toBe(6);
    expect(updated.resolved_comments_count).toBe(2);
    expect(updated.review_threads_count).toBe(3);
  });
});
