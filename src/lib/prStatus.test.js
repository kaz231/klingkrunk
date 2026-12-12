import { describe, expect, it } from "vitest";
import {
  derivePrStateFromPollerPayload,
  mapPollerCiStatus,
  mergePrDetailsWithPollerPayload,
  parsePrNumberFromUrl,
  PR_CHECKS_STATUS,
} from "./prStatus.js";

describe("prStatus helpers", () => {
  it("parses PR numbers from valid GitHub pull URLs and rejects invalid ones", () => {
    expect(parsePrNumberFromUrl("https://github.com/org/repo/pull/42")).toBe(
      42,
    );
    expect(
      parsePrNumberFromUrl("https://github.com/org/repo/pull/108/files"),
    ).toBe(108);
    expect(parsePrNumberFromUrl("https://github.com/org/repo/issues/5")).toBe(
      null,
    );
    expect(parsePrNumberFromUrl("not-a-url")).toBe(null);
    expect(parsePrNumberFromUrl(null)).toBe(null);
  });

  it("maps poller ci_status and checks_status strings to PR_CHECKS_STATUS", () => {
    expect(mapPollerCiStatus("failure")).toBe(PR_CHECKS_STATUS.FAILED);
    expect(mapPollerCiStatus("failed")).toBe(PR_CHECKS_STATUS.FAILED);
    expect(mapPollerCiStatus("pending")).toBe(PR_CHECKS_STATUS.RUNNING);
    expect(mapPollerCiStatus("running")).toBe(PR_CHECKS_STATUS.RUNNING);
    expect(mapPollerCiStatus("success")).toBe(PR_CHECKS_STATUS.PASSED);
    expect(mapPollerCiStatus("passed")).toBe(PR_CHECKS_STATUS.PASSED);
    expect(mapPollerCiStatus("none")).toBe(PR_CHECKS_STATUS.NONE);
    expect(mapPollerCiStatus(null)).toBe(PR_CHECKS_STATUS.NONE);
  });

  it("derives canonical PR state from poller payload flags", () => {
    expect(
      derivePrStateFromPollerPayload({
        pr_state: "open",
        merged: true,
        draft: false,
      }),
    ).toBe("merged");
    expect(
      derivePrStateFromPollerPayload({
        pr_state: "closed",
        merged: false,
        draft: false,
      }),
    ).toBe("closed");
    expect(
      derivePrStateFromPollerPayload({
        pr_state: "open",
        merged: false,
        draft: true,
      }),
    ).toBe("draft");
    expect(
      derivePrStateFromPollerPayload({
        pr_state: "open",
        merged: false,
        draft: false,
      }),
    ).toBe("open");
  });

  it("merges full details payload directly and patches summary fields while preserving error-only state", () => {
    const fullDetails = {
      number: 77,
      title: "Cached PR",
      url: "https://github.com/org/repo/pull/77",
      state: "open",
      checks_status: "passed",
      checks: [{ name: "CI", status: "passed" }],
      review_status: "approved",
      approvals_count: 2,
      changes_requested_count: 0,
      reviews: [],
      comments_count: 4,
      resolved_comments_count: 2,
      review_threads_count: 2,
      comments: [],
    };
    expect(
      mergePrDetailsWithPollerPayload(null, {
        task_id: 1,
        details: fullDetails,
      }),
    ).toEqual(fullDetails);

    // Error without existing details returns null so TimelinePrSummary renders error state
    expect(
      mergePrDetailsWithPollerPayload(null, {
        task_id: 1,
        pr_state: "open",
        last_error: "GitHub 502 Bad Gateway",
      }),
    ).toBeNull();

    // Summary hydration from poller payload without full details
    const summary = mergePrDetailsWithPollerPayload(
      null,
      {
        task_id: 2,
        pr_url: "https://github.com/org/repo/pull/88",
        pr_state: "open",
        merged: false,
        draft: false,
        ci_status: "success",
        review_status: "approved",
        approvals_count: 1,
        comments_count: 3,
      },
      null,
    );
    expect(summary).toMatchObject({
      number: 88,
      state: "open",
      checks_status: "passed",
      review_status: "approved",
      approvals_count: 1,
      comments_count: 3,
    });
  });
});
