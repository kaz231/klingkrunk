import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import TaskTimeline from "../TaskTimeline.svelte";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const baseTask = {
  id: 1,
  worktree_name: "wt-pr-ux",
  worktree_path: "/tmp/wt-pr-ux",
  pr_url: "https://github.com/acme/repo/pull/88",
  archived_at: null,
  created_at: "2026-12-01T10:00:00Z",
};

const sampleSteps = [
  {
    id: 1,
    task_id: 1,
    step_key: "workflow_step_1",
    step_type: "ai_agent",
    title: "Implement ticket",
    subtitle: "Claude Code (sonnet)",
    status: "completed",
    started_at: "2026-12-01T10:00:00Z",
    completed_at: "2026-12-01T10:02:00Z",
  },
  {
    id: 2,
    task_id: 1,
    step_key: "workflow_step_2",
    step_type: "create_pull_request",
    title: "Create Pull Request",
    subtitle: "Create PR (Draft -> master, Claude Code)",
    status: "completed",
    started_at: "2026-12-01T10:02:00Z",
    completed_at: "2026-12-01T10:03:00Z",
  },
];

const sampleTelemetry = {
  workflow_step_1: { claude_session_id: "sess-ai-1", cost_usd: 0.12 },
  workflow_step_2: { claude_session_id: "sess-pr-2", cost_usd: 0.05 },
};

const samplePrDetails = {
  number: 88,
  title: "Improve PR card UX",
  url: "https://github.com/acme/repo/pull/88",
  state: "open",
  author: "octocat",
  head_ref: "feat/pr-ux",
  base_ref: "main",
  checks_status: "passed",
  checks: [],
  review_status: "approved",
  approvals_count: 2,
  changes_requested_count: 0,
  reviews: [],
  comments_count: 3,
  resolved_comments_count: 3,
  review_threads_count: 3,
  comments: [],
};

describe("TimelineStepCard PR step UX", () => {
  it("shows only title, Claude icon button, and PR summary box on PR steps while hiding config details, Review, and View logs", async () => {
    const onSelectStep = vi.fn();
    const onReviewStep = vi.fn();
    const onResumeSession = vi.fn();
    const onRefreshPr = vi.fn();

    const { container } = render(TaskTimeline, {
      props: {
        task: baseTask,
        steps: sampleSteps,
        telemetryByStep: sampleTelemetry,
        prDetails: samplePrDetails,
        onSelectStep,
        onReviewStep,
        onResumeSession,
        onRefreshPr,
      },
    });

    const prStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_2"]',
    );
    expect(prStepCard).toBeTruthy();

    expect(within(prStepCard).getByText("Create Pull Request")).toBeTruthy();
    expect(
      within(prStepCard).queryByText(
        "Create PR (Draft -> master, Claude Code)",
      ),
    ).toBeNull();
    expect(within(prStepCard).queryByText(/View logs/i)).toBeNull();
    expect(
      within(prStepCard).queryByRole("button", { name: "Review" }),
    ).toBeNull();
    expect(
      within(prStepCard).queryByRole("button", { name: /PR details/i }),
    ).toBeNull();

    // Claude Code icon button
    const claudeBtn = within(prStepCard).getByRole("button", {
      name: "Claude Session",
    });
    expect(claudeBtn.getAttribute("title")).toBe(
      "Resume Claude Code session (sess-pr-2)",
    );
    expect(claudeBtn.textContent.trim()).toBe("");
    expect(claudeBtn.querySelector("svg")).toBeTruthy();

    // Clicking nested action controls does not trigger onSelectStep
    await fireEvent.click(claudeBtn);
    expect(onResumeSession).toHaveBeenCalledTimes(1);
    expect(onSelectStep).not.toHaveBeenCalled();

    const refreshBtn = within(prStepCard).getByRole("button", {
      name: "Refresh PR status",
    });
    await fireEvent.click(refreshBtn);
    expect(onRefreshPr).toHaveBeenCalledTimes(1);
    expect(onSelectStep).not.toHaveBeenCalled();

    const externalLink = within(prStepCard).getByRole("link", {
      name: "Open Pull Request on GitHub",
    });
    await fireEvent.click(externalLink);
    expect(onSelectStep).not.toHaveBeenCalled();

    // Clicking anywhere on the PR summary or card opens the sidebar
    const prSummary = within(prStepCard).getByTestId("timeline-pr-summary");
    await fireEvent.click(prSummary);
    expect(onSelectStep).toHaveBeenCalledTimes(1);
    expect(onSelectStep).toHaveBeenCalledWith(sampleSteps[1]);

    // Completed ai_agent step hides Review while keeping subtitle, View logs, and Claude icon button
    const aiStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
    );
    expect(
      within(aiStepCard).queryByRole("button", { name: "Review" }),
    ).toBeNull();
    expect(within(aiStepCard).getByText("Claude Code (sonnet)")).toBeTruthy();
    expect(within(aiStepCard).getByText("View logs →")).toBeTruthy();
    expect(
      within(aiStepCard).getByRole("button", { name: "Claude Session" }),
    ).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Claude Session" }),
    ).toHaveLength(2);
  });

  it("renders Review button on completed commit_push steps and approval Review button on steps with pending approvals", async () => {
    const onReviewStep = vi.fn();
    const onResolveApproval = vi.fn();

    const { container } = render(TaskTimeline, {
      props: {
        task: baseTask,
        steps: [
          {
            id: 1,
            task_id: 1,
            step_key: "workflow_step_1",
            step_type: "ai_agent",
            title: "Implement ticket",
            subtitle: "Claude Code (sonnet)",
            status: "in_progress",
            started_at: "2026-12-01T10:00:00Z",
          },
          {
            id: 2,
            task_id: 1,
            step_key: "workflow_step_2",
            step_type: "commit_push",
            title: "Commit & Push",
            subtitle: "Push changes",
            status: "completed",
            started_at: "2026-12-01T10:01:00Z",
            completed_at: "2026-12-01T10:02:00Z",
          },
        ],
        pendingApprovalsByRunId: {
          "1:workflow_step_1": [
            {
              requestId: "req-1",
              toolName: "Bash",
              target: "pnpm test",
            },
          ],
        },
        onReviewStep,
        onResolveApproval,
      },
    });

    const aiStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
    );
    expect(
      within(aiStepCard).getByTestId("open-approval-dialog-btn"),
    ).toBeTruthy();

    const commitStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_2"]',
    );
    const reviewBtn = within(commitStepCard).getByRole("button", {
      name: "Review",
    });
    await fireEvent.click(reviewBtn);
    expect(onReviewStep).toHaveBeenCalledTimes(1);
    expect(onReviewStep).toHaveBeenCalledWith(
      expect.objectContaining({ step_key: "workflow_step_2" }),
    );
  });

  it("hides configuration details like (Draft -> master, Claude Code) when present in the PR step title", () => {
    const { container } = render(TaskTimeline, {
      props: {
        task: baseTask,
        steps: [
          {
            ...sampleSteps[1],
            title: "Create PR (Draft -> master, Claude Code)",
          },
        ],
        telemetryByStep: sampleTelemetry,
        prDetails: samplePrDetails,
      },
    });

    const prStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_2"]',
    );
    expect(within(prStepCard).getByText("Create PR")).toBeTruthy();
    expect(
      within(prStepCard).queryByText(/Draft -> master, Claude Code/),
    ).toBeNull();
  });
});
