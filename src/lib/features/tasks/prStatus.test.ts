import { describe, expect, it } from "vitest";
import {
  derivePrStateFromPollerPayload,
  mapPollerCiStatus,
  mergePrDetailsWithPollerPayload,
  PR_CHECKS_STATUS,
} from "./prStatus.js";
import type { PullRequestDetails } from "./types.js";

describe("prStatus helpers", () => {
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
    const fullDetails: PullRequestDetails = {
      number: 77,
      title: "Cached PR",
      url: "https://github.com/org/repo/pull/77",
      state: "open",
      author: "alice",
      head_ref: "feat/x",
      base_ref: "main",
      checks_status: "passed",
      checks: [
        {
          name: "CI",
          status: "passed",
          raw_status: "completed",
          conclusion: "success",
          details_url: null,
        },
      ],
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

    // Summary hydration from poller payload without full details uses poller-provided pr_number
    const summary = mergePrDetailsWithPollerPayload(
      null,
      {
        task_id: 2,
        pr_url: "https://github.com/org/repo/pull/88",
        pr_number: 88,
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

    // Preserves existing number when payload omits pr_number, and defaults to 0 instead of parsing URL
    expect(
      mergePrDetailsWithPollerPayload(
        { ...fullDetails, number: 77 },
        {
          task_id: 1,
          pr_url: "https://github.com/org/repo/pull/999",
          pr_state: "closed",
          merged: false,
          draft: false,
        },
      ),
    ).toMatchObject({ number: 77, state: "closed" });

    expect(
      mergePrDetailsWithPollerPayload(null, {
        task_id: 3,
        pr_url: "https://github.com/org/repo/pull/123",
        pr_state: "open",
        merged: false,
        draft: false,
      }),
    ).toMatchObject({ number: 0, state: "open" });
  });
});
