import { describe, expect, it } from "vitest";
import {
  deriveMergeReadyTaskIds,
  derivePrStateFromPollerPayload,
  isPrReadyForMerge,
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

  it("evaluates merge readiness from mergeable_state, PR state, checks, and reviews", () => {
    const base = {
      task_id: 1,
      pr_url: "https://github.com/org/repo/pull/10",
      pr_state: "open",
      merged: false,
      draft: false,
      mergeable: true,
      mergeable_state: "clean",
      ci_status: "success",
      checks_status: "passed",
      review_status: "approved",
    };

    expect(isPrReadyForMerge(base)).toBe(true);
    expect(
      isPrReadyForMerge({
        ...base,
        ci_status: "none",
        checks_status: "none",
        review_status: "none",
      }),
    ).toBe(true);
    expect(
      isPrReadyForMerge({
        ...base,
        review_status: "review_required",
      }),
    ).toBe(true);

    expect(isPrReadyForMerge({ ...base, draft: true })).toBe(false);
    expect(isPrReadyForMerge({ ...base, pr_state: "closed" })).toBe(false);
    expect(isPrReadyForMerge({ ...base, merged: true })).toBe(false);
    expect(isPrReadyForMerge({ ...base, mergeable: false })).toBe(false);
    expect(isPrReadyForMerge({ ...base, mergeable_state: "blocked" })).toBe(
      false,
    );
    expect(isPrReadyForMerge({ ...base, mergeable_state: "behind" })).toBe(
      false,
    );
    expect(isPrReadyForMerge({ ...base, mergeable_state: null })).toBe(false);
    expect(
      isPrReadyForMerge({
        ...base,
        ci_status: "pending",
        checks_status: "running",
      }),
    ).toBe(false);
    expect(
      isPrReadyForMerge({
        ...base,
        ci_status: "failure",
        checks_status: "failed",
      }),
    ).toBe(false);
    expect(
      isPrReadyForMerge({
        ...base,
        ci_status: null,
        checks_status: null,
      }),
    ).toBe(false);
    expect(
      isPrReadyForMerge({ ...base, review_status: "changes_requested" }),
    ).toBe(false);
  });

  it("derives merge-ready task IDs only for active tasks with matching PR URLs", () => {
    const readyStatus = {
      task_id: 1,
      pr_url: "https://github.com/org/repo/pull/1",
      pr_state: "open",
      merged: false,
      draft: false,
      mergeable: true,
      mergeable_state: "clean",
      ci_status: "success",
      review_status: "none",
    };

    const ids = deriveMergeReadyTaskIds(
      [
        { id: 1, pr_url: "https://github.com/org/repo/pull/1" },
        {
          id: 2,
          pr_url: "https://github.com/org/repo/pull/2",
          archived_at: "2026-12-01T00:00:00Z",
        },
        { id: 3, pr_url: null },
        { id: 4, pr_url: "https://github.com/org/repo/pull/4" },
      ],
      {
        1: readyStatus,
        2: {
          ...readyStatus,
          task_id: 2,
          pr_url: "https://github.com/org/repo/pull/2",
        },
        4: {
          ...readyStatus,
          task_id: 4,
          pr_url: "https://github.com/org/repo/pull/999",
        },
      },
    );

    expect(ids).toEqual([1]);
  });
});
