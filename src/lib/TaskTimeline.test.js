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
});
