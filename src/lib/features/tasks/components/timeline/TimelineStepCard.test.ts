import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import TaskTimeline from "../TaskTimeline.svelte";
import type { Task } from "../../types.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const baseTask: Task = {
  id: 1,
  project_id: 1,
  project_name: "Acme",
  project_path: "/tmp/acme",
  issue_provider: "github",
  issue_repo: "acme/repo",
  issue_key: "GH-88",
  issue_summary: "Improve PR card UX",
  issue_status: "Open",
  issue_priority: null,
  issue_type: null,
  issue_assignee: null,
  issue_description: "",
  issue_url: null,
  worktree_name: "wt-pr-ux",
  worktree_path: "/tmp/wt-pr-ux",
  additional_context: null,
  pr_url: "https://github.com/acme/repo/pull/88",
  archived_at: null,
  updated_at: "2026-12-01T10:00:00Z",
  created_at: "2026-12-01T10:00:00Z",
  has_in_progress_step: false,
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

    const { container, rerender } = render(TaskTimeline, {
      props: {
        task: baseTask,
        steps: sampleSteps,
        telemetryByStep: sampleTelemetry,
        prDetails: samplePrDetails,
        selectedStepKey: null,
        onSelectStep,
        onReviewStep,
        onResumeSession,
        onRefreshPr,
      },
    });

    const prStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_2"]',
    ) as HTMLElement;
    expect(prStepCard).toBeTruthy();

    expect(within(prStepCard).getByText("Create Pull Request")).toBeTruthy();
    expect(
      within(prStepCard).queryByText(
        "Create PR (Draft -> master, Claude Code)",
      ),
    ).toBeNull();
    expect(within(prStepCard).queryByText(/View(ing)? logs/i)).toBeNull();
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
    expect(claudeBtn.textContent?.trim()).toBe("");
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

    // Completed ai_agent step hides Review and View/Viewing logs while tracking selection with aria-pressed
    const aiStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
    ) as HTMLElement;
    const aiStepButton = aiStepCard.querySelector(
      '[role="button"][tabindex="0"]',
    ) as HTMLElement;
    expect(aiStepButton).toBeTruthy();
    expect(aiStepButton.getAttribute("aria-pressed")).toBe("false");
    expect(aiStepButton.classList.contains("ring-2")).toBe(false);
    expect(aiStepButton.classList.contains("border-accent-primary")).toBe(
      false,
    );
    expect(
      within(aiStepCard).queryByRole("button", { name: "Review" }),
    ).toBeNull();
    expect(within(aiStepCard).getByText("Claude Code (sonnet)")).toBeTruthy();
    expect(within(aiStepCard).queryByText(/View(ing)? logs/i)).toBeNull();
    expect(
      within(aiStepCard).getByRole("button", { name: "Claude Session" }),
    ).toBeTruthy();
    expect(
      screen.getAllByRole("button", { name: "Claude Session" }),
    ).toHaveLength(2);

    await rerender({
      task: baseTask,
      steps: sampleSteps,
      telemetryByStep: sampleTelemetry,
      prDetails: samplePrDetails,
      selectedStepKey: "workflow_step_1",
      onSelectStep,
      onReviewStep,
      onResumeSession,
      onRefreshPr,
    });

    expect(aiStepButton.getAttribute("aria-pressed")).toBe("true");
    expect(aiStepButton.classList.contains("border-accent-primary")).toBe(true);
    expect(aiStepButton.classList.contains("ring-2")).toBe(true);
    expect(aiStepButton.classList.contains("ring-accent-primary/40")).toBe(
      true,
    );
    expect(within(aiStepCard).queryByText(/View(ing)? logs/i)).toBeNull();
    const prStepButton = prStepCard.querySelector(
      '[role="button"][tabindex="0"]',
    ) as HTMLElement;
    expect(prStepButton.getAttribute("aria-pressed")).toBe("false");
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
              runId: "1:workflow_step_1",
              agent: "claude",
              toolName: "Bash",
              target: "pnpm test",
              preview: "pnpm test",
              reason: "Run tests",
            },
          ],
        },
        onReviewStep,
        onResolveApproval,
      },
    });

    const aiStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
    ) as HTMLElement;
    expect(
      within(aiStepCard).getByTestId("open-approval-dialog-btn"),
    ).toBeTruthy();

    const commitStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_2"]',
    ) as HTMLElement;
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
    ) as HTMLElement;
    expect(within(prStepCard).getByText("Create PR")).toBeTruthy();
    expect(
      within(prStepCard).queryByText(/Draft -> master, Claude Code/),
    ).toBeNull();
  });

  it("renders AntigravityIcon, label, and tooltip for Antigravity steps and review sub-steps", async () => {
    const onResumeSession = vi.fn();
    const antigravitySteps = [
      {
        id: 1,
        task_id: 1,
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        title: "Implement with Antigravity",
        subtitle: "Antigravity",
        status: "completed",
        config_json: JSON.stringify({ agent: "antigravity" }),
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
        config_json: null,
        started_at: "2026-12-01T10:02:00Z",
        completed_at: "2026-12-01T10:03:00Z",
      },
      {
        id: 3,
        task_id: 1,
        step_key: "review_501_step_0",
        step_type: "pr_review",
        title: "PR Review · @alice",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_2",
          github_review_id: 501,
          review_type: "request_changes",
          reviewer_login: "alice",
          review_body: "Fix edge case",
          comments: [],
          comment_count: 1,
          submitted_at: "2026-12-01T10:05:00Z",
        }),
      },
      {
        id: 4,
        task_id: 1,
        step_key: "review_501_step_1",
        step_type: "ai_agent",
        title: "Address review",
        subtitle: "Antigravity",
        status: "completed",
        config_json: JSON.stringify({ agent: "antigravity" }),
        started_at: "2026-12-01T10:05:05Z",
        completed_at: "2026-12-01T10:06:05Z",
      },
    ];
    const telemetryByStep = {
      workflow_step_1: { claude_session_id: "conv-agy-1", cost_usd: 0.1 },
      workflow_step_2: { claude_session_id: "sess-pr-2", cost_usd: 0.05 },
      review_501_step_1: { claude_session_id: "conv-agy-rev", cost_usd: 0.2 },
    };

    const { container } = render(TaskTimeline, {
      props: {
        task: baseTask,
        steps: antigravitySteps,
        telemetryByStep,
        prDetails: samplePrDetails,
        onResumeSession,
      },
    });

    const agyStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
    ) as HTMLElement;
    const agyBtn = within(agyStepCard).getByRole("button", {
      name: "Antigravity Session",
    });
    expect(agyBtn.getAttribute("title")).toBe(
      "Resume Antigravity session (conv-agy-1)",
    );
    expect(agyBtn.querySelector("svg")?.getAttribute("viewBox")).toBe(
      "0 0 24 24",
    );
    await fireEvent.click(agyBtn);
    expect(onResumeSession).toHaveBeenNthCalledWith(
      1,
      antigravitySteps[0],
      telemetryByStep.workflow_step_1,
    );

    // Step without config_json falls back to Claude Code
    const prStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_2"]',
    ) as HTMLElement;
    const claudeBtn = within(prStepCard).getByRole("button", {
      name: "Claude Session",
    });
    expect(claudeBtn.getAttribute("title")).toBe(
      "Resume Claude Code session (sess-pr-2)",
    );
    expect(agyBtn.querySelector("svg path")?.getAttribute("d")).not.toBe(
      claudeBtn.querySelector("svg path")?.getAttribute("d"),
    );

    // Review sub-step renders as TimelineStepCard with agent-specific icon button and passes subStep to onResumeSession
    const subStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="review_501_step_1"]',
    ) as HTMLElement;
    const subResumeBtn = within(subStepCard).getByRole("button", {
      name: "Antigravity Session",
    });
    expect(subResumeBtn.getAttribute("title")).toBe(
      "Resume Antigravity session (conv-agy-rev)",
    );
    await fireEvent.click(subResumeBtn);
    expect(onResumeSession).toHaveBeenNthCalledWith(
      2,
      antigravitySteps[3],
      telemetryByStep.review_501_step_1,
    );
  });

  it("renders CodexIcon, label, and tooltip for Codex steps and review sub-steps", async () => {
    const onResumeSession = vi.fn();
    const codexSteps = [
      {
        id: 1,
        task_id: 1,
        step_key: "workflow_step_1",
        step_type: "ai_agent",
        title: "Implement with Codex",
        subtitle: "Codex",
        status: "completed",
        config_json: JSON.stringify({ agent: "codex" }),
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
        config_json: null,
        started_at: "2026-12-01T10:02:00Z",
        completed_at: "2026-12-01T10:03:00Z",
      },
      {
        id: 3,
        task_id: 1,
        step_key: "review_501_step_0",
        step_type: "pr_review",
        title: "PR Review · @alice",
        status: "completed",
        config_json: JSON.stringify({
          parent_step_key: "workflow_step_2",
          github_review_id: 501,
          review_type: "request_changes",
          reviewer_login: "alice",
          review_body: "Fix edge case",
          comments: [],
          comment_count: 1,
          submitted_at: "2026-12-01T10:05:00Z",
        }),
      },
      {
        id: 4,
        task_id: 1,
        step_key: "review_501_step_1",
        step_type: "ai_agent",
        title: "Address review",
        subtitle: "Codex",
        status: "completed",
        config_json: JSON.stringify({ agent: "codex" }),
        started_at: "2026-12-01T10:05:05Z",
        completed_at: "2026-12-01T10:06:05Z",
      },
    ];
    const telemetryByStep = {
      workflow_step_1: { claude_session_id: "thr-codex-1", cost_usd: 0.1 },
      workflow_step_2: { claude_session_id: "sess-pr-2", cost_usd: 0.05 },
      review_501_step_1: { claude_session_id: "thr-codex-rev", cost_usd: 0.2 },
    };

    const { container } = render(TaskTimeline, {
      props: {
        task: baseTask,
        steps: codexSteps,
        telemetryByStep,
        prDetails: samplePrDetails,
        onResumeSession,
      },
    });

    const codexStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_1"]',
    ) as HTMLElement;
    const codexBtn = within(codexStepCard).getByRole("button", {
      name: "Codex Session",
    });
    expect(codexBtn.getAttribute("title")).toBe(
      "Resume Codex session (thr-codex-1)",
    );
    expect(codexBtn.querySelector("svg")?.getAttribute("viewBox")).toBe(
      "0 0 24 24",
    );
    await fireEvent.click(codexBtn);
    expect(onResumeSession).toHaveBeenNthCalledWith(
      1,
      codexSteps[0],
      telemetryByStep.workflow_step_1,
    );

    const prStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="workflow_step_2"]',
    ) as HTMLElement;
    const claudeBtn = within(prStepCard).getByRole("button", {
      name: "Claude Session",
    });
    expect(codexBtn.querySelector("svg path")?.getAttribute("d")).not.toBe(
      claudeBtn.querySelector("svg path")?.getAttribute("d"),
    );

    const subStepCard = container.querySelector(
      '[data-testid="timeline-step"][data-step-key="review_501_step_1"]',
    ) as HTMLElement;
    const subResumeBtn = within(subStepCard).getByRole("button", {
      name: "Codex Session",
    });
    expect(subResumeBtn.getAttribute("title")).toBe(
      "Resume Codex session (thr-codex-rev)",
    );
    await fireEvent.click(subResumeBtn);
    expect(onResumeSession).toHaveBeenNthCalledWith(
      2,
      codexSteps[3],
      telemetryByStep.review_501_step_1,
    );
  });
});
