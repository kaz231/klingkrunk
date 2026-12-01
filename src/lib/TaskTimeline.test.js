import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import TaskTimeline from "./TaskTimeline.svelte";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function makeTask(overrides = {}) {
  return {
    id: 1,
    worktree_name: "feat/SF-1-test",
    worktree_path: "/tmp/wt/feat-SF-1-test",
    created_at: "2026-11-28T10:00:00Z",
    pr_url: null,
    archived_at: null,
    ...overrides,
  };
}

describe("TaskTimeline", () => {
  it("invokes onSelectStep on card Enter/Space, ignores Enter/Space on nested buttons, and renders duplicate skill keys cleanly", async () => {
    const onSelectStep = vi.fn();
    const onReviewStep = vi.fn();
    const onRetrySlackNotification = vi.fn();

    const mainStep = {
      step_key: "workflow_step_1",
      step_type: "ai_agent",
      title: "Implement feature",
      status: "completed",
      subtitle: "Done",
      started_at: "2026-11-28T10:00:00Z",
      completed_at: "2026-11-28T10:01:00Z",
    };

    const slackStep = {
      step_key: "workflow_step_1_notify",
      step_type: "slack_notification",
      title: "Notify #eng",
      status: "failed",
    };

    render(TaskTimeline, {
      props: {
        task: makeTask(),
        steps: [mainStep, slackStep],
        telemetryByStep: {
          workflow_step_1: {
            skills: [
              { name: "git", trigger: "auto", failed: false },
              { name: "git", trigger: "auto", failed: true },
            ],
          },
        },
        onSelectStep,
        onReviewStep,
        onRetrySlackNotification,
      },
    });

    // Duplicate (name, trigger) skills render without each_key_duplicate
    expect(screen.getByText("2 skills used")).toBeTruthy();

    const reviewBtn = screen.getByRole("button", { name: "Review" });
    const mainCard = reviewBtn.closest('[role="button"][tabindex="0"]');
    expect(mainCard).toBeTruthy();

    // Enter / Space on nested Review button must NOT invoke onSelectStep
    await fireEvent.keyDown(reviewBtn, { key: "Enter" });
    await fireEvent.keyDown(reviewBtn, { key: " " });
    expect(onSelectStep).not.toHaveBeenCalled();

    // Enter / Space directly on the step card invokes onSelectStep
    await fireEvent.keyDown(mainCard, { key: "Enter" });
    await fireEvent.keyDown(mainCard, { key: " " });
    expect(onSelectStep).toHaveBeenCalledTimes(2);
    expect(onSelectStep).toHaveBeenNthCalledWith(1, mainStep);
    expect(onSelectStep).toHaveBeenNthCalledWith(2, mainStep);

    onSelectStep.mockClear();

    const slackRetryBtn = screen.getByRole("button", { name: "Retry" });
    const slackCard = slackRetryBtn.closest('[role="button"][tabindex="0"]');
    expect(slackCard).toBeTruthy();

    // Enter / Space on nested Slack Retry button must NOT invoke onSelectStep
    await fireEvent.keyDown(slackRetryBtn, { key: "Enter" });
    await fireEvent.keyDown(slackRetryBtn, { key: " " });
    expect(onSelectStep).not.toHaveBeenCalled();

    // Enter / Space directly on the Slack card invokes onSelectStep with notifyStep
    await fireEvent.keyDown(slackCard, { key: "Enter" });
    await fireEvent.keyDown(slackCard, { key: " " });
    expect(onSelectStep).toHaveBeenCalledTimes(2);
    expect(onSelectStep).toHaveBeenNthCalledWith(1, slackStep);
    expect(onSelectStep).toHaveBeenNthCalledWith(2, slackStep);
  });

  it("renders horizontal PR review sub-workflow branches with comment count, review type, duration, cost, and click selection", async () => {
    const onSelectStep = vi.fn();
    const prStep = {
      step_key: "workflow_step_1",
      step_type: "create_pull_request",
      title: "Create Pull Request",
      status: "completed",
      subtitle: "https://github.com/acme/web/pull/9",
      started_at: "2026-12-01T10:00:00Z",
      completed_at: "2026-12-01T10:01:00Z",
    };
    const reviewStep = {
      step_key: "review_701_step_0",
      step_type: "pr_review",
      title: "PR Review · @alice",
      status: "completed",
      subtitle: "2 comments · request changes",
      config_json: JSON.stringify({
        parent_step_key: "workflow_step_1",
        github_review_id: 701,
        review_type: "request_changes",
        reviewer_login: "alice",
        review_body: "Please handle empty input",
        comments: [
          {
            id: 11,
            author: "alice",
            body: "Guard against null",
            path: "src/app.js",
            line: 24,
          },
        ],
        comment_count: 2,
        submitted_at: "2026-12-01T10:05:00Z",
      }),
    };
    const subStep = {
      step_key: "review_701_step_1",
      step_type: "ai_agent",
      title: "Address Review",
      status: "completed",
      subtitle: "Claude Code",
      started_at: "2026-12-01T10:05:05Z",
      completed_at: "2026-12-01T10:06:05Z",
    };

    render(TaskTimeline, {
      props: {
        task: {
          id: 1,
          worktree_name: "wt-1",
          worktree_path: "/tmp/wt-1",
          pr_url: "https://github.com/acme/web/pull/9",
        },
        steps: [prStep, reviewStep, subStep],
        telemetryByStep: {
          review_701_step_1: { cost_usd: 0.42 },
        },
        onSelectStep,
      },
    });

    expect(screen.getByTestId("review-sub-workflow-branch")).toBeTruthy();
    expect(screen.getByTestId("review-step-type").textContent.trim()).toBe(
      "request changes",
    );
    expect(
      screen.getByTestId("review-step-comment-count").textContent.trim(),
    ).toBe("2 comments");
    expect(screen.getByTestId("sub-workflow-duration").textContent.trim()).toBe(
      "1m",
    );
    expect(screen.getByTestId("sub-workflow-cost").textContent.trim()).toBe(
      "$0.42",
    );

    await fireEvent.click(screen.getByTestId("timeline-review-step"));
    expect(onSelectStep).toHaveBeenCalledWith(reviewStep);
  });
});
