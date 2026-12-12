import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import TaskTimeline from "./TaskTimeline.svelte";

beforeAll(() => {
  if (typeof HTMLDialogElement !== "undefined") {
    HTMLDialogElement.prototype.showModal ??= function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close ??= function close() {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
});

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

  it("hides manual trigger node when PR step has no manual sub-workflows", () => {
    render(TaskTimeline, {
      props: {
        task: {
          id: 2,
          worktree_name: "wt-2",
          worktree_path: "/tmp/wt-2",
          pr_url: "https://github.com/acme/web/pull/2",
        },
        steps: [
          {
            step_key: "workflow_step_1",
            step_type: "create_pull_request",
            title: "Create PR",
            status: "completed",
            config_json: JSON.stringify({
              agent: "claude",
              manual_sub_workflows: [],
            }),
          },
        ],
        onTriggerManualSubWorkflow: vi.fn(),
      },
    });

    expect(screen.queryByTestId("timeline-manual-trigger-node")).toBeNull();
    expect(screen.queryByTestId("timeline-manual-trigger-button")).toBeNull();
  });

  it("renders play button for PR step with manual sub-workflows, validates prompt, and submits selected sub-workflow", async () => {
    const onTriggerManualSubWorkflow = vi.fn().mockResolvedValue(undefined);
    render(TaskTimeline, {
      props: {
        task: {
          id: 3,
          worktree_name: "wt-3",
          worktree_path: "/tmp/wt-3",
          pr_url: "https://github.com/acme/web/pull/3",
        },
        steps: [
          {
            step_key: "workflow_step_1",
            step_type: "create_pull_request",
            title: "Create PR",
            status: "completed",
            config_json: JSON.stringify({
              agent: "claude",
              manual_sub_workflows: [
                {
                  id: "fix_lint",
                  name: "Fix Lint",
                  steps: [{ step_type: "script", command: "pnpm lint" }],
                },
                {
                  id: "add_tests",
                  name: "Add Tests",
                  steps: [
                    {
                      step_type: "ai_agent",
                      config: { agent: "claude", prompt: "{prompt}" },
                    },
                  ],
                },
              ],
            }),
          },
        ],
        onTriggerManualSubWorkflow,
      },
    });

    const playBtn = screen.getByTestId("timeline-manual-trigger-button");
    expect(playBtn).toBeTruthy();
    expect(playBtn.querySelector("svg")).toBeTruthy();

    await fireEvent.click(playBtn);

    const selectEl = screen.getByTestId("manual-sub-workflow-select");
    const promptEl = screen.getByTestId("manual-sub-workflow-prompt");
    const submitBtn = screen.getByTestId("manual-sub-workflow-submit");

    // Empty prompt blocks submission and shows a validation error
    await fireEvent.click(submitBtn);
    expect(screen.getByTestId("manual-sub-workflow-prompt-error")).toBeTruthy();
    expect(onTriggerManualSubWorkflow).not.toHaveBeenCalled();

    // Whitespace-only prompt also blocks submission
    await fireEvent.input(promptEl, { target: { value: "   \n  " } });
    await fireEvent.click(submitBtn);
    expect(screen.getByTestId("manual-sub-workflow-prompt-error")).toBeTruthy();
    expect(onTriggerManualSubWorkflow).not.toHaveBeenCalled();

    // Select second manual sub-workflow, enter valid prompt, and submit
    await fireEvent.change(selectEl, { target: { value: "add_tests" } });
    await fireEvent.input(promptEl, {
      target: { value: "Add edge-case tests for empty prompts" },
    });
    expect(screen.queryByTestId("manual-sub-workflow-prompt-error")).toBeNull();

    await fireEvent.click(submitBtn);
    expect(onTriggerManualSubWorkflow).toHaveBeenCalledWith({
      stepKey: "workflow_step_1",
      subWorkflowId: "add_tests",
      prompt: "Add edge-case tests for empty prompts",
    });
  });

  it("displays interruption status, reason, and retry actions on interrupted workflow, review, Slack, and issue update steps", async () => {
    const onRetryWorkflow = vi.fn();
    const onRetrySlackNotification = vi.fn();
    const onRetryIssueUpdate = vi.fn();

    const { container } = render(TaskTimeline, {
      props: {
        task: {
          id: 4,
          worktree_name: "wt-4",
          worktree_path: "/tmp/wt-4",
          pr_url: "https://github.com/acme/web/pull/12",
        },
        steps: [
          {
            step_key: "workflow_step_1",
            step_type: "ai_agent",
            title: "Implement feature",
            status: "interrupted",
            subtitle: "Interrupted by app restart",
            started_at: "2026-12-01T10:00:00Z",
            completed_at: "2026-12-01T10:01:00Z",
          },
          {
            step_key: "workflow_step_1_notify",
            step_type: "slack_notification",
            title: "Slack → #dev",
            status: "interrupted",
            subtitle: "Interrupted by app restart",
            config_json: JSON.stringify({
              channel_id: "#dev",
              message_template: "Done",
              parent_step_key: "workflow_step_1",
            }),
          },
          {
            step_key: "workflow_step_1_issue_update",
            step_type: "issue_update",
            title: "Issue → In Review",
            status: "interrupted",
            subtitle: "Interrupted by app restart",
            config_json: JSON.stringify({
              status: "In Review",
              parent_step_key: "workflow_step_1",
            }),
          },
          {
            step_key: "workflow_step_2",
            step_type: "create_pull_request",
            title: "Create PR",
            status: "completed",
            subtitle: "https://github.com/acme/web/pull/12",
          },
          {
            step_key: "review_801_step_0",
            step_type: "pr_review",
            title: "PR Review",
            status: "completed",
            config_json: JSON.stringify({
              github_review_id: 801,
              reviewer: "alice",
              review_state: "CHANGES_REQUESTED",
              comment_count: 1,
            }),
          },
          {
            step_key: "review_801_step_1",
            step_type: "ai_agent",
            title: "Fix review comments",
            status: "interrupted",
            subtitle: "Queued execution interrupted by app restart",
          },
        ],
        onRetryWorkflow,
        onRetrySlackNotification,
        onRetryIssueUpdate,
      },
    });

    const wfStep = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
    );
    expect(wfStep).toBeTruthy();
    expect(within(wfStep).getByText("Interrupted")).toBeTruthy();
    expect(within(wfStep).getByText("Interrupted by app restart")).toBeTruthy();
    await fireEvent.click(
      within(wfStep).getByRole("button", { name: "Retry from here" }),
    );
    expect(onRetryWorkflow).toHaveBeenCalledWith("workflow_step_1");

    const slackNode = container.querySelector(
      '[data-testid="timeline-slack-node"]',
    );
    expect(slackNode).toBeTruthy();
    expect(within(slackNode).getByText("Interrupted")).toBeTruthy();
    expect(
      within(slackNode).getByText("Interrupted by app restart"),
    ).toBeTruthy();
    await fireEvent.click(
      within(slackNode).getByRole("button", { name: "Retry" }),
    );
    expect(onRetrySlackNotification).toHaveBeenCalledWith(
      "workflow_step_1_notify",
    );

    const issueNode = container.querySelector(
      '[data-testid="timeline-issue-update-node"]',
    );
    expect(issueNode).toBeTruthy();
    expect(within(issueNode).getByText("Interrupted")).toBeTruthy();
    expect(
      within(issueNode).getByText("Interrupted by app restart"),
    ).toBeTruthy();
    await fireEvent.click(
      within(issueNode).getByRole("button", { name: "Retry" }),
    );
    expect(onRetryIssueUpdate).toHaveBeenCalledWith(
      "workflow_step_1_issue_update",
    );

    const reviewStep = container.querySelector(
      '[data-testid="timeline-sub-workflow-step"][data-step-key="review_801_step_1"]',
    );
    expect(reviewStep).toBeTruthy();
    expect(within(reviewStep).getByText("Interrupted")).toBeTruthy();
    expect(
      within(reviewStep).getByText(
        "Queued execution interrupted by app restart",
      ),
    ).toBeTruthy();
    await fireEvent.click(
      within(reviewStep).getByRole("button", { name: "Retry" }),
    );
    expect(onRetryWorkflow).toHaveBeenCalledWith("review_801_step_1");
  });
});
