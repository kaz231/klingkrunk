import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import TaskTimeline from "./TaskTimeline.svelte";
import type { Task } from "../types.js";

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

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 1,
    project_id: 1,
    project_name: "Acme",
    project_path: "/tmp/acme",
    issue_provider: "github",
    issue_repo: "acme/web",
    issue_key: "SF-1",
    issue_summary: "Test task",
    issue_status: "Open",
    issue_priority: null,
    issue_type: null,
    issue_assignee: null,
    issue_description: "",
    issue_url: null,
    worktree_name: "feat/SF-1-test",
    worktree_path: "/tmp/wt/feat-SF-1-test",
    additional_context: null,
    created_at: "2026-11-28T10:00:00Z",
    updated_at: "2026-11-28T10:00:00Z",
    pr_url: null,
    archived_at: null,
    has_in_progress_step: false,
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

    const commitStep = {
      step_key: "workflow_step_2",
      step_type: "commit_push",
      title: "Commit & push",
      status: "completed",
      subtitle: "Pushed branch",
      started_at: "2026-11-28T10:01:00Z",
      completed_at: "2026-11-28T10:01:30Z",
    };

    const slackStep = {
      step_key: "workflow_step_1_notify",
      step_type: "slack_notification",
      title: "Notify #eng",
      status: "failed",
    };

    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask(),
        steps: [mainStep, commitStep, slackStep],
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

    // Completed ai_agent step does not render Review button
    const aiCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"] [role="button"][tabindex="0"]',
    ) as HTMLElement;
    expect(aiCard).toBeTruthy();
    expect(aiCard.querySelector("button")).toBeNull();

    // Completed commit_push step renders Review button
    const reviewBtn = screen.getByRole("button", { name: "Review" });
    const commitCard = reviewBtn.closest(
      '[role="button"][tabindex="0"]',
    ) as HTMLElement;
    expect(commitCard).toBeTruthy();

    // Enter / Space on nested Review button must NOT invoke onSelectStep
    await fireEvent.keyDown(reviewBtn, { key: "Enter" });
    await fireEvent.keyDown(reviewBtn, { key: " " });
    expect(onSelectStep).not.toHaveBeenCalled();

    // Enter / Space directly on the step card invokes onSelectStep
    await fireEvent.keyDown(commitCard, { key: "Enter" });
    await fireEvent.keyDown(commitCard, { key: " " });
    expect(onSelectStep).toHaveBeenCalledTimes(2);
    expect(onSelectStep).toHaveBeenNthCalledWith(1, commitStep);
    expect(onSelectStep).toHaveBeenNthCalledWith(2, commitStep);

    onSelectStep.mockClear();

    await fireEvent.keyDown(aiCard, { key: "Enter" });
    await fireEvent.keyDown(aiCard, { key: " " });
    expect(onSelectStep).toHaveBeenCalledTimes(2);
    expect(onSelectStep).toHaveBeenNthCalledWith(1, mainStep);
    expect(onSelectStep).toHaveBeenNthCalledWith(2, mainStep);

    onSelectStep.mockClear();

    const slackRetryBtn = screen.getByRole("button", { name: "Retry" });
    const slackCard = slackRetryBtn.closest(
      '[role="button"][tabindex="0"]',
    ) as HTMLElement;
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
    const commitSubStep = {
      step_key: "review_701_step_2",
      step_type: "commit_push",
      title: "Commit & Push Fix",
      status: "completed",
      subtitle: "git push",
      started_at: "2026-12-01T10:06:05Z",
      completed_at: "2026-12-01T10:06:25Z",
    };
    const onReviewStep = vi.fn();

    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask({
          id: 1,
          worktree_name: "wt-1",
          worktree_path: "/tmp/wt-1",
          pr_url: "https://github.com/acme/web/pull/9",
        }),
        steps: [prStep, reviewStep, subStep, commitSubStep],
        telemetryByStep: {
          review_701_step_1: { cost_usd: 0.42 },
        },
        onSelectStep,
        onReviewStep,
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
      "1m 20s",
    );
    expect(screen.getByTestId("sub-workflow-cost").textContent.trim()).toBe(
      "$0.42",
    );

    const aiSubNode = container.querySelector(
      '[data-testid="timeline-sub-workflow-step"][data-step-key="review_701_step_1"]',
    ) as HTMLElement;
    expect(aiSubNode).toBeTruthy();
    expect(aiSubNode.querySelector("button")).toBeNull();

    const commitSubNode = container.querySelector(
      '[data-testid="timeline-sub-workflow-step"][data-step-key="review_701_step_2"]',
    ) as HTMLElement;
    expect(commitSubNode).toBeTruthy();
    const diffBtns = screen.getAllByRole("button", { name: "Diff" });
    expect(diffBtns).toHaveLength(1);
    expect(commitSubNode.contains(diffBtns[0])).toBe(true);
    await fireEvent.click(diffBtns[0]);
    expect(onReviewStep).toHaveBeenCalledWith(commitSubStep);

    await fireEvent.click(screen.getByTestId("timeline-review-step"));
    expect(onSelectStep).toHaveBeenCalledWith(reviewStep);
  });

  it("keeps approval Review button on in-progress ai_agent sub-steps with pending approvals", () => {
    const onResolveApproval = vi.fn();
    const prStep = {
      step_key: "workflow_step_1",
      step_type: "create_pull_request",
      title: "Create Pull Request",
      status: "completed",
      subtitle: "https://github.com/acme/web/pull/9",
    };
    const reviewStep = {
      step_key: "review_702_step_0",
      step_type: "pr_review",
      title: "PR Review · @bob",
      status: "completed",
      config_json: JSON.stringify({
        parent_step_key: "workflow_step_1",
        github_review_id: 702,
        review_type: "comments",
        reviewer_login: "bob",
        comment_count: 1,
      }),
    };
    const subStep = {
      step_key: "review_702_step_1",
      step_type: "ai_agent",
      title: "Address Review",
      status: "in_progress",
      subtitle: "Claude Code",
      started_at: "2026-12-01T10:05:05Z",
    };

    render(TaskTimeline, {
      props: {
        task: makeTask({
          id: 1,
          worktree_name: "wt-1",
          worktree_path: "/tmp/wt-1",
        }),
        steps: [prStep, reviewStep, subStep],
        pendingApprovalsByRunId: {
          "1:review_702_step_1": [
            {
              requestId: "req-sub-1",
              runId: "1:review_702_step_1",
              agent: "claude",
              toolName: "Bash",
              target: "pnpm test",
              preview: "pnpm test",
              reason: "Run tests",
            },
          ],
        },
        onResolveApproval,
      },
    });

    expect(screen.getByTestId("open-approval-dialog-btn")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Diff" })).toBeNull();
  });

  it("hides manual trigger node when PR step has no manual sub-workflows", () => {
    render(TaskTimeline, {
      props: {
        task: makeTask({
          id: 2,
          worktree_name: "wt-2",
          worktree_path: "/tmp/wt-2",
          pr_url: "https://github.com/acme/web/pull/2",
        }),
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
        task: makeTask({
          id: 3,
          worktree_name: "wt-3",
          worktree_path: "/tmp/wt-3",
          pr_url: "https://github.com/acme/web/pull/3",
        }),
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
        task: makeTask({
          id: 4,
          worktree_name: "wt-4",
          worktree_path: "/tmp/wt-4",
          pr_url: "https://github.com/acme/web/pull/12",
        }),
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
    ) as HTMLElement;
    expect(wfStep).toBeTruthy();
    expect(within(wfStep).getByText("Interrupted")).toBeTruthy();
    expect(within(wfStep).getByText("Interrupted by app restart")).toBeTruthy();
    await fireEvent.click(
      within(wfStep).getByRole("button", { name: "Retry from here" }),
    );
    expect(onRetryWorkflow).toHaveBeenCalledWith("workflow_step_1");

    const slackNode = container.querySelector(
      '[data-testid="timeline-slack-node"]',
    ) as HTMLElement;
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
    ) as HTMLElement;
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
    ) as HTMLElement;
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

  it("renders horizontal failure sub-workflow branch with try count badge and sub-step card", async () => {
    const onSelectStep = vi.fn();

    const scriptStep = {
      step_key: "workflow_step_1",
      step_type: "script",
      title: "Cargo test",
      status: "completed",
      started_at: "2026-11-28T10:00:00Z",
      completed_at: "2026-11-28T10:02:00Z",
    };

    const failureEntry = {
      step_key: "failure_workflow_step_1_step_0",
      step_type: "failure_sub_workflow",
      title: "Failure Sub-Workflow",
      status: "completed",
      started_at: "2026-11-28T10:00:20Z",
      completed_at: "2026-11-28T10:00:25Z",
      config_json: JSON.stringify({
        parent_step_key: "workflow_step_1",
        try_count: 2,
        retry_limit: 3,
        script_output: "Assertion failed at test_foo",
      }),
    };

    const failureSubStep = {
      step_key: "failure_workflow_step_1_step_1",
      step_type: "ai_agent",
      title: "Repair failing test",
      status: "completed",
      started_at: "2026-11-28T10:00:25Z",
      completed_at: "2026-11-28T10:01:05Z",
    };

    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask(),
        steps: [scriptStep, failureEntry, failureSubStep],
        telemetryByStep: {
          failure_workflow_step_1_step_1: { cost_usd: 0.03 },
        },
        onSelectStep,
      },
    });

    const failureBranch = container.querySelector(
      '[data-testid="failure-sub-workflow-branch"]',
    ) as HTMLElement;
    expect(failureBranch).toBeTruthy();
    expect(failureBranch.getAttribute("data-try-count")).toBe("2");
    expect(
      within(failureBranch).getByTestId("failure-sub-workflow-try-count")
        .textContent,
    ).toContain("Tries: 2 / 3");
    expect(
      within(failureBranch).getByTestId("failure-sub-workflow-duration")
        .textContent,
    ).toContain("40s");

    const entryButton = within(failureBranch).getByTestId(
      "timeline-failure-step",
    );
    await fireEvent.click(entryButton);
    expect(onSelectStep).toHaveBeenCalledWith(failureEntry);

    const subCard = container.querySelector(
      '[data-testid="timeline-failure-sub-step"]',
    ) as HTMLElement;
    expect(subCard).toBeTruthy();
    expect(within(subCard).getByText("Repair failing test")).toBeTruthy();
  });

  it("renders standalone issue_update step as a main timeline card with Retry from here", async () => {
    const onRetryWorkflow = vi.fn();
    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask({
          id: 9,
          worktree_name: "wt-9",
          worktree_path: "/tmp/wt-9",
        }),
        steps: [
          {
            step_key: "workflow_step_1",
            step_type: "script",
            title: "Run tests",
            status: "completed",
            subtitle: "pnpm test",
          },
          {
            step_key: "workflow_step_2",
            step_type: "issue_update",
            title: "Move issue to Done",
            status: "failed",
            subtitle: "Jira 503",
            config_json: JSON.stringify({
              status: "Done",
              parent_step_key: "",
            }),
          },
        ],
        onRetryWorkflow,
      },
    });

    const standaloneCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_2"]',
    ) as HTMLElement;
    expect(standaloneCard).toBeTruthy();
    expect(within(standaloneCard).getByText("Move issue to Done")).toBeTruthy();
    expect(within(standaloneCard).getByText("Failed")).toBeTruthy();
    await fireEvent.click(
      within(standaloneCard).getByRole("button", { name: "Retry from here" }),
    );
    expect(onRetryWorkflow).toHaveBeenCalledWith("workflow_step_2");

    expect(
      container.querySelector('[data-testid="timeline-issue-update-node"]'),
    ).toBeNull();
  });

  it("renders conflict sub-workflow branch, conflict entry metadata, sub-steps, and mergeability check status", async () => {
    const onSelectStep = vi.fn();
    const prStep = {
      step_key: "workflow_step_1",
      step_type: "create_pull_request",
      title: "Create PR",
      status: "completed",
      subtitle: "https://github.com/acme/web/pull/42",
    };
    const conflictEntry = {
      step_key: "conflict_1_step_0",
      step_type: "pr_conflict",
      title: "Merge Conflict · abc1234",
      status: "completed",
      started_at: "2026-12-01T11:00:00Z",
      config_json: JSON.stringify({
        parent_step_key: "workflow_step_1",
        conflict_run_id: 1,
        head_sha: "abc1234567890",
        base_branch: "main",
        pr_number: 42,
        pr_title: "Fix conflict handling",
        detected_at: "2026-12-01T11:00:00Z",
      }),
    };
    const resolveStep = {
      step_key: "conflict_1_step_1",
      step_type: "ai_agent",
      title: "Resolve Conflicts",
      status: "completed",
      started_at: "2026-12-01T11:00:01Z",
      completed_at: "2026-12-01T11:00:41Z",
    };
    const mergeCheckSuccess = {
      step_key: "conflict_1_step_2",
      step_type: "mergeability_check",
      title: "Check Mergeability",
      status: "completed",
      subtitle: "Branch merges cleanly into main",
      started_at: "2026-12-01T11:00:42Z",
      completed_at: "2026-12-01T11:00:45Z",
    };
    const conflictEntryFailed = {
      step_key: "conflict_2_step_0",
      step_type: "pr_conflict",
      title: "Merge Conflict · fff9999",
      status: "completed",
      config_json: JSON.stringify({
        parent_step_key: "workflow_step_1",
        conflict_run_id: 2,
        head_sha: "fff99990000",
        base_branch: "main",
        pr_number: 42,
      }),
    };
    const mergeCheckFailed = {
      step_key: "conflict_2_step_1",
      step_type: "mergeability_check",
      title: "Check Mergeability",
      status: "failed",
      subtitle: "Merge conflicts still present against main",
    };

    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask({
          id: 42,
          worktree_name: "feat/conflict",
          worktree_path: "/tmp/wt-42",
          pr_url: "https://github.com/acme/web/pull/42",
        }),
        steps: [
          prStep,
          conflictEntry,
          resolveStep,
          mergeCheckSuccess,
          conflictEntryFailed,
          mergeCheckFailed,
        ],
        telemetryByStep: { conflict_1_step_1: { cost_usd: 0.33 } },
        onSelectStep,
      },
    });

    const branches = screen.getAllByTestId("conflict-sub-workflow-branch");
    expect(branches).toHaveLength(2);
    expect(within(branches[0]).getByText("PR #42")).toBeTruthy();
    expect(within(branches[0]).getByText("abc1234")).toBeTruthy();
    expect(within(branches[0]).getByText("Target: main")).toBeTruthy();
    expect(within(branches[0]).getByText("$0.33")).toBeTruthy();
    expect(within(branches[0]).getByText("Completed")).toBeTruthy();
    expect(within(branches[1]).getByText("Failed")).toBeTruthy();

    const successCheck = container.querySelector(
      '[data-testid="timeline-sub-workflow-step"][data-step-key="conflict_1_step_2"]',
    ) as HTMLElement;
    expect(successCheck).toBeTruthy();
    expect(successCheck.getAttribute("data-step-type")).toBe(
      "mergeability_check",
    );
    expect(successCheck.getAttribute("data-step-status")).toBe("completed");
    expect(within(successCheck).getByText("Check Mergeability")).toBeTruthy();

    const failedCheck = container.querySelector(
      '[data-testid="timeline-sub-workflow-step"][data-step-key="conflict_2_step_1"]',
    ) as HTMLElement;
    expect(failedCheck).toBeTruthy();
    expect(failedCheck.getAttribute("data-step-status")).toBe("failed");

    await fireEvent.click(
      screen.getAllByTestId("timeline-conflict-entry-step")[0],
    );
    expect(onSelectStep).toHaveBeenCalledWith(conflictEntry);

    await fireEvent.click(
      container.querySelector(
        '[data-testid="timeline-sub-workflow-step"][data-step-key="conflict_1_step_1"]',
      ) as HTMLElement,
    );
    expect(onSelectStep).toHaveBeenCalledWith(resolveStep);

    await fireEvent.click(successCheck);
    expect(onSelectStep).toHaveBeenCalledWith(mergeCheckSuccess);
  });

  it("renders the start node with task key, truncated long title, selection highlight, and invokes onSelectTask on click", async () => {
    const onSelectTask = vi.fn();
    const longSummary =
      "Implement a very long task summary that overflows the horizontal card width and truncates cleanly with an ellipsis";
    const task = makeTask({
      issue_provider: "jira",
      issue_key: "SF-218",
      issue_summary: longSummary,
    });

    const { container, rerender } = render(TaskTimeline, {
      props: {
        task,
        steps: [
          {
            step_key: "workflow_step_1",
            step_type: "ai_agent",
            title: "Implement feature",
            status: "completed",
          },
        ],
        isTaskSelected: false,
        onSelectTask,
      },
    });

    const startNode = container.querySelector(
      '[data-testid="timeline-start-node"]',
    ) as HTMLElement;
    expect(startNode).toBeTruthy();

    const keyBadge = within(startNode).getByTestId("timeline-start-key");
    expect(keyBadge.textContent?.trim()).toBe("SF-218");

    const summaryEl = within(startNode).getByTestId("timeline-start-summary");
    expect(summaryEl.textContent?.trim()).toBe(longSummary);
    expect(summaryEl.getAttribute("title")).toBe(longSummary);
    expect(summaryEl.className).toContain("truncate");
    expect(summaryEl.className).toContain("min-w-0");

    const startBtn = within(startNode).getByTestId("timeline-start-button");
    expect(within(startNode).queryByText("View task →")).toBeNull();
    expect(within(startNode).queryByText("Viewing task")).toBeNull();
    expect(startBtn.getAttribute("aria-pressed")).toBe("false");
    expect(startBtn.className).toContain("border-border-subtle");
    expect(startBtn.className).not.toContain("border-accent-primary");

    await fireEvent.click(startBtn);
    expect(onSelectTask).toHaveBeenCalledTimes(1);
    expect(onSelectTask).toHaveBeenCalledWith(task);

    await rerender({
      task,
      steps: [
        {
          step_key: "workflow_step_1",
          step_type: "ai_agent",
          title: "Implement feature",
          status: "completed",
        },
      ],
      isTaskSelected: true,
      onSelectTask,
    });
    expect(within(startNode).queryByText("Viewing task")).toBeNull();
    expect(startBtn.getAttribute("aria-pressed")).toBe("true");
    expect(startBtn.className).toContain("border-accent-primary");
    expect(startBtn.className).toContain("ring-2");
  });

  it("unifies selection highlight, aria-pressed, keyboard activation, and omits View/Viewing labels across all timeline entry and sidekick nodes", async () => {
    const onSelectStep = vi.fn();
    const steps = [
      {
        step_key: "workflow_step_1",
        step_type: "create_pull_request",
        title: "Create Pull Request",
        status: "completed",
      },
      {
        step_key: "workflow_step_1_notify",
        step_type: "slack_notification",
        title: "Notify #eng",
        status: "completed",
      },
      {
        step_key: "workflow_step_1_issue_update",
        step_type: "issue_update",
        title: "Comment on SF-101",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
        }),
      },
      {
        step_key: "review_501_step_0",
        step_type: "pr_review",
        title: "PR Review · @alice",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          github_review_id: 501,
          review_type: "comments",
          reviewer_login: "alice",
          comment_count: 1,
          submitted_at: "2026-12-01T10:05:00Z",
        }),
      },
      {
        step_key: "review_501_step_1",
        step_type: "ai_agent",
        title: "Address review",
        status: "completed",
      },
      {
        step_key: "conflict_700_step_0",
        step_type: "merge_conflict",
        title: "Resolve conflict",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          pr_number: 88,
          base_branch: "main",
          head_sha: "abcdef123456",
          detected_at: "2026-12-01T10:06:00Z",
        }),
      },
      {
        step_key: "merged_800_step_0",
        step_type: "pr_merged",
        title: "PR Merged",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          pr_number: 88,
          base_branch: "main",
          merged_at: "2026-12-01T10:07:00Z",
        }),
      },
      {
        step_key: "action_failure_900_step_0",
        step_type: "action_failure",
        title: "CI failed",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          workflow: "CI",
          status: "failed",
          step: "Run tests",
          completed_at: "2026-12-01T10:08:00Z",
        }),
      },
      {
        step_key: "manual_600_step_0",
        step_type: "manual_sub_workflow",
        title: "Manual check",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          sub_workflow_name: "Manual check",
          prompt: "Check edge cases",
          triggered_at: "2026-12-01T10:09:00Z",
        }),
      },
      {
        step_key: "failure_workflow_step_1_try_1_step_0",
        step_type: "on_failure",
        title: "Recover from failure",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_1",
          try_count: 1,
          retry_limit: 2,
        }),
      },
    ];

    const { container, rerender } = render(TaskTimeline, {
      props: {
        task: makeTask(),
        steps,
        selectedStepKey: null,
        onSelectStep,
      },
    });

    const nodeSelectors = [
      {
        stepKey: "workflow_step_1_notify",
        selector:
          '[data-testid="timeline-slack-node"] [role="button"][tabindex="0"]',
      },
      {
        stepKey: "workflow_step_1_issue_update",
        selector:
          '[data-testid="timeline-issue-update-node"] [role="button"][tabindex="0"]',
      },
      {
        stepKey: "review_501_step_0",
        selector: '[data-testid="timeline-review-step"]',
      },
      {
        stepKey: "review_501_step_1",
        selector:
          '[data-testid="timeline-sub-workflow-step"][data-step-key="review_501_step_1"]',
      },
      {
        stepKey: "conflict_700_step_0",
        selector: '[data-testid="timeline-conflict-entry-step"]',
      },
      {
        stepKey: "merged_800_step_0",
        selector: '[data-testid="timeline-merged-entry-step"]',
      },
      {
        stepKey: "action_failure_900_step_0",
        selector: '[data-testid="timeline-action-failure-entry-step"]',
      },
      {
        stepKey: "manual_600_step_0",
        selector: '[data-testid="timeline-manual-entry-step"]',
      },
      {
        stepKey: "failure_workflow_step_1_try_1_step_0",
        selector: '[data-testid="timeline-failure-step"]',
      },
    ];

    expect(
      container.textContent?.match(
        /View(ing)? (logs|details|review|prompt|failure|message|task)/i,
      ),
    ).toBeNull();

    for (const { stepKey, selector } of nodeSelectors) {
      const nodeEl = container.querySelector(selector) as HTMLElement;
      expect(nodeEl, `missing node for ${stepKey}`).toBeTruthy();
      expect(nodeEl.getAttribute("aria-pressed")).toBe("false");
      expect(nodeEl.classList.contains("ring-2")).toBe(false);
      expect(nodeEl.classList.contains("border-accent-primary")).toBe(false);

      await fireEvent.keyDown(nodeEl, { key: "Enter" });
      await fireEvent.keyDown(nodeEl, { key: " " });
      await rerender({
        task: makeTask(),
        steps,
        selectedStepKey: stepKey,
        onSelectStep,
      });

      expect(nodeEl.getAttribute("aria-pressed")).toBe("true");
      expect(nodeEl.classList.contains("border-accent-primary")).toBe(true);
      expect(nodeEl.classList.contains("ring-2")).toBe(true);
      expect(nodeEl.classList.contains("ring-accent-primary/40")).toBe(true);
    }

    expect(onSelectStep).toHaveBeenCalledTimes(nodeSelectors.length * 2);
  });
});
