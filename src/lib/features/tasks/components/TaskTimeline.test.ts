import { vitePreprocess } from "@sveltejs/vite-plugin-svelte";
import { compile, preprocess } from "svelte/compiler";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import TaskTimeline from "./TaskTimeline.svelte";
import taskTimelineSource from "./TaskTimeline.svelte?raw";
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

  it("renders PR review branch steps via unified TimelineStepCard with Review diff, cost, and click selection", async () => {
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

    const reviewCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="review_701_step_0"]',
    ) as HTMLElement;
    expect(reviewCard).toBeTruthy();
    expect(within(reviewCard).getByText("PR Review · @alice")).toBeTruthy();

    const aiSubNode = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="review_701_step_1"]',
    ) as HTMLElement;
    expect(aiSubNode).toBeTruthy();
    expect(within(aiSubNode).getByText("$0.42")).toBeTruthy();

    const commitSubNode = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="review_701_step_2"]',
    ) as HTMLElement;
    expect(commitSubNode).toBeTruthy();
    const reviewBtns = within(commitSubNode).getAllByRole("button", {
      name: "Review",
    });
    expect(reviewBtns).toHaveLength(1);
    await fireEvent.click(reviewBtns[0]);
    expect(onReviewStep).toHaveBeenCalledWith(commitSubStep);

    const reviewBtn = reviewCard.querySelector(
      '[role="button"][tabindex="0"]',
    ) as HTMLElement;
    await fireEvent.click(reviewBtn);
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

  it("never renders manual sub-workflow trigger nodes or dialogs even when legacy manual config is present", () => {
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
              ],
            }),
          },
        ],
      },
    });

    expect(screen.queryByTestId("timeline-manual-trigger-node")).toBeNull();
    expect(screen.queryByTestId("timeline-manual-trigger-button")).toBeNull();
    expect(screen.queryByTestId("manual-sub-workflow-dialog")).toBeNull();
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
      '[data-testid="timeline-step"][data-step-key="review_801_step_1"]',
    ) as HTMLElement;
    expect(reviewStep).toBeTruthy();
    expect(within(reviewStep).getByText("Interrupted")).toBeTruthy();
    expect(
      within(reviewStep).getByText(
        "Queued execution interrupted by app restart",
      ),
    ).toBeTruthy();
    await fireEvent.click(
      within(reviewStep).getByRole("button", { name: "Retry from here" }),
    );
    expect(onRetryWorkflow).toHaveBeenCalledWith("review_801_step_1");
  });

  it("renders unified workflow graph multi-branch fan-out, loop group retries, and reached end nodes", async () => {
    const onSelectStep = vi.fn();

    const graphStep = {
      step_key: "workflow_graph",
      step_type: "workflow_graph",
      title: "Workflow Graph",
      status: "completed",
      config_json: JSON.stringify({
        graph: {
          nodes: [
            { node_key: "start", node_type: "start" },
            {
              node_key: "test",
              node_type: "script",
              label: "Cargo test",
              loop_group_key: "fix_loop",
            },
            {
              node_key: "fix",
              node_type: "ai_agent",
              label: "Fix test",
              loop_group_key: "fix_loop",
            },
            {
              node_key: "branch_a",
              node_type: "script",
              label: "Deploy Staging",
            },
            {
              node_key: "branch_b",
              node_type: "slack_notification",
              label: "Notify Team",
            },
            { node_key: "end_a", node_type: "end", label: "Staged" },
            { node_key: "end_b", node_type: "end", label: "Notified" },
          ],
          edges: [
            {
              source_node_key: "start",
              event: "completed",
              target_node_key: "test",
            },
            {
              source_node_key: "test",
              event: "failed",
              target_node_key: "fix",
            },
            {
              source_node_key: "fix",
              event: "completed",
              target_node_key: "test",
            },
            {
              source_node_key: "test",
              event: "completed",
              target_node_key: "branch_a",
            },
            {
              source_node_key: "test",
              event: "completed",
              target_node_key: "branch_b",
            },
            {
              source_node_key: "branch_a",
              event: "completed",
              target_node_key: "end_a",
            },
            {
              source_node_key: "branch_b",
              event: "completed",
              target_node_key: "end_b",
            },
          ],
          loop_groups: [
            {
              group_key: "fix_loop",
              label: "Fix Loop",
              iteration_limit: 3,
              entry_node_key: "test",
            },
          ],
        },
        node_step_keys: {
          test: "workflow_step_3",
          fix: "workflow_step_2",
          branch_a: "workflow_step_4",
          branch_b: "workflow_step_5",
        },
        step_node_keys: {
          workflow_step_1: "test",
          workflow_step_2: "fix",
          workflow_step_3: "test",
          workflow_step_4: "branch_a",
          workflow_step_5: "branch_b",
        },
      }),
    };

    const loopStep = {
      step_key: "loop_group_fix_loop",
      step_type: "loop_group",
      title: "Fix Loop",
      status: "completed",
      subtitle: "Exited at iteration 2 of 3",
      started_at: "2026-12-20T10:00:00Z",
      completed_at: "2026-12-20T10:01:00Z",
    };

    const steps = [
      graphStep,
      loopStep,
      {
        step_key: "workflow_step_1",
        step_type: "script",
        title: "Cargo test",
        status: "failed",
        started_at: "2026-12-20T10:00:05Z",
        completed_at: "2026-12-20T10:00:20Z",
      },
      {
        step_key: "workflow_step_2",
        step_type: "ai_agent",
        title: "Fix test",
        status: "completed",
        started_at: "2026-12-20T10:00:21Z",
        completed_at: "2026-12-20T10:00:45Z",
      },
      {
        step_key: "workflow_step_3",
        step_type: "script",
        title: "Cargo test",
        status: "completed",
        started_at: "2026-12-20T10:00:46Z",
        completed_at: "2026-12-20T10:01:00Z",
      },
      {
        step_key: "workflow_step_4",
        step_type: "script",
        title: "Deploy Staging",
        status: "completed",
        started_at: "2026-12-20T10:01:01Z",
        completed_at: "2026-12-20T10:01:10Z",
      },
      {
        step_key: "workflow_step_5",
        step_type: "slack_notification",
        title: "Notify Team",
        status: "completed",
        started_at: "2026-12-20T10:01:11Z",
        completed_at: "2026-12-20T10:01:12Z",
      },
    ];

    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask(),
        steps,
        telemetryByStep: { workflow_step_2: { cost_usd: 0.22 } },
        onSelectStep,
      },
    });

    const loopGroupEl = container.querySelector(
      '[data-testid="timeline-loop-group"]',
    ) as HTMLElement;
    expect(loopGroupEl).toBeTruthy();
    expect(
      within(loopGroupEl).getByTestId("loop-group-iteration-count").textContent,
    ).toContain("2 / 3 iterations");
    expect(
      within(loopGroupEl).getByTestId("loop-group-exit-status").textContent,
    ).toContain("Exited");
    expect(
      within(loopGroupEl).getByTestId("loop-group-cost").textContent,
    ).toContain("$0.22");

    await fireEvent.click(
      within(loopGroupEl).getByTestId("timeline-loop-group-header"),
    );
    expect(onSelectStep).toHaveBeenCalledWith(loopStep);

    const attempt1Test = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
    ) as HTMLElement;
    const attempt2Test = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_3"]',
    ) as HTMLElement;
    expect(
      within(attempt1Test).getByTestId("step-attempt-badge").textContent,
    ).toContain("Attempt 1");
    expect(
      within(attempt2Test).getByTestId("step-attempt-badge").textContent,
    ).toContain("Attempt 2");

    expect(
      container.querySelector(
        '[data-testid="timeline-step"][data-step-key="workflow_step_4"]',
      ),
    ).toBeTruthy();
    expect(
      container.querySelector(
        '[data-testid="timeline-step"][data-step-key="workflow_step_5"]',
      ),
    ).toBeTruthy();

    const endNodes = container.querySelectorAll(
      '[data-testid="timeline-end-node"]',
    );
    expect(endNodes).toHaveLength(2);
    expect(
      container.querySelector(
        '[data-testid="timeline-end-node"][data-node-key="end_a"]',
      )?.textContent,
    ).toContain("Staged");
    expect(
      container.querySelector(
        '[data-testid="timeline-end-node"][data-node-key="end_b"]',
      )?.textContent,
    ).toContain("Notified");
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

  it("renders conflict sub-workflow branch steps via unified TimelineStepCard", async () => {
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

    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask({
          id: 42,
          worktree_name: "feat/conflict",
          worktree_path: "/tmp/wt-42",
          pr_url: "https://github.com/acme/web/pull/42",
        }),
        steps: [prStep, conflictEntry, resolveStep, mergeCheckSuccess],
        telemetryByStep: { conflict_1_step_1: { cost_usd: 0.33 } },
        onSelectStep,
      },
    });

    const conflictCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="conflict_1_step_0"]',
    ) as HTMLElement;
    const resolveCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="conflict_1_step_1"]',
    ) as HTMLElement;
    const checkCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="conflict_1_step_2"]',
    ) as HTMLElement;

    expect(conflictCard).toBeTruthy();
    expect(resolveCard).toBeTruthy();
    expect(within(resolveCard).getByText("$0.33")).toBeTruthy();
    expect(checkCard).toBeTruthy();
    expect(checkCard.getAttribute("data-step-type")).toBe("mergeability_check");

    await fireEvent.click(
      conflictCard.querySelector(
        '[role="button"][tabindex="0"]',
      ) as HTMLElement,
    );
    expect(onSelectStep).toHaveBeenCalledWith(conflictEntry);
    await fireEvent.click(
      checkCard.querySelector('[role="button"][tabindex="0"]') as HTMLElement,
    );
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
        selector:
          '[data-testid="timeline-step"][data-step-key="review_501_step_0"] [role="button"][tabindex="0"]',
      },
      {
        stepKey: "review_501_step_1",
        selector:
          '[data-testid="timeline-step"][data-step-key="review_501_step_1"] [role="button"][tabindex="0"]',
      },
      {
        stepKey: "conflict_700_step_0",
        selector:
          '[data-testid="timeline-step"][data-step-key="conflict_700_step_0"] [role="button"][tabindex="0"]',
      },
      {
        stepKey: "merged_800_step_0",
        selector:
          '[data-testid="timeline-step"][data-step-key="merged_800_step_0"] [role="button"][tabindex="0"]',
      },
      {
        stepKey: "action_failure_900_step_0",
        selector:
          '[data-testid="timeline-step"][data-step-key="action_failure_900_step_0"] [role="button"][tabindex="0"]',
      },
      {
        stepKey: "failure_workflow_step_1_try_1_step_0",
        selector:
          '[data-testid="timeline-step"][data-step-key="failure_workflow_step_1_try_1_step_0"] [role="button"][tabindex="0"]',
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

  it("renders loop group containers with explicit container height and all node types via the graph service", () => {
    const graphStep = {
      step_key: "workflow_graph",
      step_type: "workflow_graph",
      title: "Workflow Graph",
      status: "completed",
      config_json: JSON.stringify({
        graph: {
          nodes: [
            { node_key: "start", node_type: "start" },
            {
              node_key: "test",
              node_type: "script",
              label: "Run tests",
              loop_group_key: "verify_loop",
            },
            { node_key: "end_ok", node_type: "end", label: "Finished" },
          ],
          edges: [
            {
              source_node_key: "start",
              event: "completed",
              target_node_key: "test",
            },
            {
              source_node_key: "test",
              event: "completed",
              target_node_key: "end_ok",
            },
          ],
          loop_groups: [
            {
              group_key: "verify_loop",
              label: "Verify Loop",
              iteration_limit: 2,
              entry_node_key: "test",
            },
          ],
        },
        node_step_keys: { test: "workflow_step_1" },
        step_node_keys: { workflow_step_1: "test" },
      }),
    };

    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask({ archived_at: "2026-12-01T12:00:00Z" }),
        steps: [
          graphStep,
          {
            step_key: "loop_group_verify_loop",
            step_type: "loop_group",
            title: "Verify Loop",
            status: "completed",
          },
          {
            step_key: "workflow_step_1",
            step_type: "script",
            title: "Run tests",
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
            title: "Move issue",
            status: "completed",
            config_json: JSON.stringify({ parent_step_key: "workflow_step_1" }),
          },
        ],
      },
    });

    expect(
      container.querySelector('[data-testid="timeline-start-node"]'),
    ).toBeTruthy();
    expect(
      container.querySelector(
        '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
      ),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-testid="timeline-slack-node"]'),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-testid="timeline-issue-update-node"]'),
    ).toBeTruthy();

    const loopGroupEl = container.querySelector(
      '[data-testid="timeline-loop-group"]',
    ) as HTMLElement | null;
    expect(loopGroupEl).toBeTruthy();
    const loopFlowNode = loopGroupEl?.closest(
      ".svelte-flow__node-loop_group",
    ) as HTMLElement | null;
    expect(loopFlowNode).toBeTruthy();
    expect(loopFlowNode?.style.height).toMatch(/^\d+px$/);

    expect(
      container.querySelector(
        '[data-testid="timeline-end-node"][data-node-key="end_ok"]',
      ),
    ).toBeTruthy();
    expect(
      container.querySelector('[data-testid="timeline-archive-step"]'),
    ).toBeTruthy();
  });

  it("renders .svelte-flow__edge-labels above all timeline nodes and edge lines without blocking canvas pointer events", async () => {
    const { container } = render(TaskTimeline, {
      props: {
        task: makeTask({
          id: 50,
          pr_url: "https://github.com/acme/web/pull/50",
        }),
        steps: [
          {
            step_key: "workflow_step_1",
            step_type: "create_pull_request",
            title: "Create Pull Request",
            status: "completed",
            subtitle: "https://github.com/acme/web/pull/50",
          },
          {
            step_key: "review_50_step_0",
            step_type: "pr_review",
            title: "PR Review · @alice",
            status: "completed",
            config_json: JSON.stringify({
              parent_step_key: "workflow_step_1",
              github_review_id: 50,
              review_type: "comments",
              reviewer_login: "alice",
              comment_count: 1,
            }),
          },
        ],
      },
    });

    const canvas = container.querySelector(
      '[data-testid="timeline-flow-canvas"]',
    ) as HTMLElement;
    expect(canvas).toBeTruthy();

    const edgeLabelsLayer = canvas.querySelector(
      ".svelte-flow__edge-labels",
    ) as HTMLElement;
    expect(edgeLabelsLayer).toBeTruthy();

    const scopeClass = Array.from(canvas.classList).find((c) =>
      c.startsWith("svelte-"),
    );
    const preprocessed = await preprocess(
      taskTimelineSource,
      vitePreprocess(),
      {
        filename: "TaskTimeline.svelte",
      },
    );
    const compiled = compile(preprocessed.code, {
      filename: "TaskTimeline.svelte",
      cssHash: scopeClass ? () => scopeClass : undefined,
    });
    expect(compiled.css?.code).toBeTruthy();

    const styleEl = document.createElement("style");
    styleEl.textContent = compiled.css?.code ?? "";
    document.head.appendChild(styleEl);

    try {
      const edgeLabelsStyle = getComputedStyle(edgeLabelsLayer);
      const edgeLabelsZIndex = Number.parseInt(edgeLabelsStyle.zIndex, 10);
      expect(Number.isFinite(edgeLabelsZIndex)).toBe(true);
      expect(edgeLabelsZIndex).toBeGreaterThan(2);
      expect(edgeLabelsStyle.pointerEvents).toBe("none");

      const nodeElements = Array.from(
        canvas.querySelectorAll<HTMLElement>(".svelte-flow__node"),
      );
      expect(nodeElements.length).toBeGreaterThan(0);
      for (const nodeEl of nodeElements) {
        const parsedNodeZ = Number.parseInt(nodeEl.style.zIndex || "0", 10);
        expect(edgeLabelsZIndex).toBeGreaterThan(parsedNodeZ);
      }

      const edgeWrappers = Array.from(
        canvas.querySelectorAll<HTMLElement>(".svelte-flow__edge-wrapper"),
      );
      for (const edgeEl of edgeWrappers) {
        const parsedEdgeZ = Number.parseInt(edgeEl.style.zIndex || "0", 10);
        expect(edgeLabelsZIndex).toBeGreaterThan(parsedEdgeZ);
      }
    } finally {
      styleEl.remove();
    }
  });

  it("shows loop group retry button for failed, limit_expired, and interrupted statuses, disables when rerunning, hides otherwise, and invokes onRetryWorkflow without propagating", async () => {
    const graphStep = {
      step_key: "workflow_graph",
      step_type: "workflow_graph",
      title: "Workflow Graph",
      status: "completed",
      config_json: JSON.stringify({
        graph: {
          nodes: [
            { node_key: "start", node_type: "start" },
            {
              node_key: "test",
              node_type: "script",
              label: "Cargo test",
              loop_group_key: "fix_loop",
            },
            {
              node_key: "fix",
              node_type: "ai_agent",
              label: "Fix test",
              loop_group_key: "fix_loop",
            },
            { node_key: "end_ok", node_type: "end", label: "Done" },
          ],
          edges: [
            {
              source_node_key: "start",
              event: "completed",
              target_node_key: "test",
            },
            {
              source_node_key: "test",
              event: "failed",
              target_node_key: "fix",
            },
            {
              source_node_key: "fix",
              event: "completed",
              target_node_key: "test",
            },
            {
              source_node_key: "test",
              event: "completed",
              target_node_key: "end_ok",
            },
          ],
          loop_groups: [
            {
              group_key: "fix_loop",
              label: "Fix Loop",
              iteration_limit: 2,
              entry_node_key: "test",
            },
          ],
        },
        node_step_keys: { test: "workflow_step_1" },
        step_node_keys: { workflow_step_1: "test" },
      }),
    };

    const innerStep = {
      step_key: "workflow_step_1",
      step_type: "script",
      title: "Cargo test",
      status: "failed",
    };

    const makeStepsForLoop = (loopStep?: Record<string, unknown>) =>
      loopStep ? [graphStep, loopStep, innerStep] : [graphStep, innerStep];

    const onSelectStep = vi.fn();
    const onRetryWorkflow = vi.fn();

    const { container, rerender } = render(TaskTimeline, {
      props: {
        task: makeTask(),
        steps: makeStepsForLoop({
          step_key: "loop_group_fix_loop",
          step_type: "loop_group",
          title: "Fix Loop",
          status: "failed",
          subtitle: "Failed at iteration 1 of 2",
        }),
        rerunningSetup: false,
        onSelectStep,
        onRetryWorkflow,
      },
    });

    const getRetryBtn = () =>
      container.querySelector(
        '[data-testid="loop-group-retry-button"]',
      ) as HTMLButtonElement | null;

    // Visible and enabled for failed status
    const failedBtn = getRetryBtn();
    expect(failedBtn).toBeTruthy();
    expect(failedBtn?.disabled).toBe(false);

    // Click and keyboard propagation must not bubble to header's onSelectStep
    await fireEvent.keyDown(failedBtn!, { key: "Enter" });
    expect(onSelectStep).not.toHaveBeenCalled();

    await fireEvent.click(failedBtn!);
    expect(onRetryWorkflow).toHaveBeenCalledTimes(1);
    expect(onRetryWorkflow).toHaveBeenCalledWith("loop_group_fix_loop");
    expect(onSelectStep).not.toHaveBeenCalled();

    // Disabled while rerunningSetup is true
    await rerender({
      task: makeTask(),
      steps: makeStepsForLoop({
        step_key: "loop_group_fix_loop",
        step_type: "loop_group",
        title: "Fix Loop",
        status: "failed",
        subtitle: "Iteration limit (2) expired",
      }),
      rerunningSetup: true,
      onSelectStep,
      onRetryWorkflow,
    });
    expect(getRetryBtn()?.disabled).toBe(true);

    // Visible for interrupted status
    await rerender({
      task: makeTask(),
      steps: makeStepsForLoop({
        step_key: "loop_group_fix_loop_2",
        step_type: "loop_group",
        title: "Fix Loop",
        status: "interrupted",
        subtitle: "Interrupted",
      }),
      rerunningSetup: false,
      onSelectStep,
      onRetryWorkflow,
    });
    const interruptedBtn = getRetryBtn();
    expect(interruptedBtn).toBeTruthy();
    await fireEvent.click(interruptedBtn!);
    expect(onRetryWorkflow).toHaveBeenCalledWith("loop_group_fix_loop_2");

    // Hidden when onRetryWorkflow is omitted
    await rerender({
      task: makeTask(),
      steps: makeStepsForLoop({
        step_key: "loop_group_fix_loop",
        step_type: "loop_group",
        title: "Fix Loop",
        status: "failed",
      }),
      onSelectStep,
      onRetryWorkflow: undefined,
    });
    expect(getRetryBtn()).toBeNull();

    // Hidden when exitStatus is running
    await rerender({
      task: makeTask(),
      steps: makeStepsForLoop({
        step_key: "loop_group_fix_loop",
        step_type: "loop_group",
        title: "Fix Loop",
        status: "in_progress",
        subtitle: "Iteration 1 of 2",
      }),
      onSelectStep,
      onRetryWorkflow,
    });
    expect(getRetryBtn()).toBeNull();

    // Hidden when exitStatus is exited
    await rerender({
      task: makeTask(),
      steps: makeStepsForLoop({
        step_key: "loop_group_fix_loop",
        step_type: "loop_group",
        title: "Fix Loop",
        status: "completed",
        subtitle: "Exited at iteration 1 of 2",
      }),
      onSelectStep,
      onRetryWorkflow,
    });
    expect(getRetryBtn()).toBeNull();

    // Hidden when loopStep is missing
    await rerender({
      task: makeTask(),
      steps: makeStepsForLoop(undefined),
      onSelectStep,
      onRetryWorkflow,
    });
    expect(getRetryBtn()).toBeNull();
  });
});
