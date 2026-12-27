import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import RightSidebar from "./RightSidebar.svelte";
import { PR_STATE } from "../prCodeReview.js";
import { RIGHT_SIDEBAR_MODE } from "../rightSidebarConfig.js";
import { STEP_TYPE_CREATE_PR } from "../timeline.js";
import type { PullRequestDetails, Task } from "../types.js";

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 1,
    project_id: 1,
    project_name: "KlingKrunk",
    project_path: "/tmp/repo",
    issue_provider: "github",
    issue_repo: "org/repo",
    issue_key: "SF-1",
    issue_summary: "Sidebar task",
    issue_status: "open",
    issue_priority: null,
    issue_type: null,
    issue_assignee: null,
    issue_description: "",
    issue_url: null,
    worktree_name: "wt-1",
    worktree_path: "/tmp/wt-1",
    additional_context: null,
    pr_url: null,
    archived_at: null,
    updated_at: "2026-12-01T10:00:00Z",
    created_at: "2026-12-01T10:00:00Z",
    has_in_progress_step: false,
    ...overrides,
  };
}

function makePrDetails(
  overrides: Partial<PullRequestDetails> = {},
): PullRequestDetails {
  return {
    number: 1,
    title: "PR",
    url: "https://github.com/org/repo/pull/1",
    state: "open",
    author: "octocat",
    head_ref: "feat/x",
    base_ref: "main",
    checks_status: "none",
    checks: [],
    review_status: "none",
    approvals_count: 0,
    changes_requested_count: 0,
    reviews: [],
    comments_count: 0,
    comments: [],
    ...overrides,
  };
}

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("RightSidebar 4-mode coverage", () => {
  it("renders jira mode for both GitHub and Jira issues with metadata and description", async () => {
    const onClose = vi.fn();
    const baseTask = makeTask({
      id: 1,
      issue_provider: "github",
      issue_key: "#42",
      issue_summary: "Fix sidebar drawer",
      issue_status: "open",
      issue_priority: "High",
      issue_type: "bug",
      issue_assignee: "octocat",
      issue_repo: "org/repo",
      issue_url: "https://github.com/org/repo/issues/42",
      pr_url: "https://github.com/org/repo/pull/99",
      issue_description: "Details here",
    });

    const { rerender } = render(RightSidebar, {
      props: { open: true, mode: "jira", task: baseTask, onClose },
    });

    expect(screen.getByText("GitHub Issue · #42")).toBeTruthy();
    expect(screen.getByText("org/repo")).toBeTruthy();
    expect(screen.getByText("Details here")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Open/ }).getAttribute("rel")).toBe(
      "noopener noreferrer",
    );

    await fireEvent.click(
      screen.getByRole("button", { name: "Close sidebar" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);

    await rerender({
      open: true,
      mode: "jira",
      task: {
        ...baseTask,
        issue_provider: "jira",
        issue_key: "SF-9",
        issue_description: "",
        issue_url: "",
      },
      onClose,
    });
    expect(screen.getByText("Jira Issue · SF-9")).toBeTruthy();
    expect(screen.getByText(/No description cached/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open/ })).toBeNull();

    await rerender({
      open: true,
      mode: "jira",
      task: {
        ...baseTask,
        issue_provider: "jira",
        issue_key: "SF-10",
        issue_description: null as unknown as string,
        issue_url: "javascript:alert(1)",
      },
      onClose,
    });
    expect(screen.getByText("Jira Issue · SF-10")).toBeTruthy();
    expect(screen.getByText(/No description cached/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: /Open/ })).toBeNull();
  });

  it("renders pr mode states: loading, error, details (checks/reviews/comments), refresh, and fallback pr_url", async () => {
    const onRefreshPr = vi.fn();
    const task = makeTask({
      id: 2,
      issue_key: "SF-2",
      issue_summary: "PR task",
      pr_url: "https://github.com/org/repo/pull/77",
    });

    const { rerender } = render(RightSidebar, {
      props: {
        open: true,
        mode: RIGHT_SIDEBAR_MODE.PR,
        task,
        prLoading: true,
        prError: "Rate limited",
        prDetails: null,
        onRefreshPr,
      },
    });

    expect(screen.getByText("Rate limited")).toBeTruthy();
    expect(
      screen.getByText("Fetching pull request details from GitHub..."),
    ).toBeTruthy();

    await rerender({
      open: true,
      mode: "pr",
      task,
      prLoading: false,
      prError: null,
      prDetails: makePrDetails({
        state: "merged",
        number: 77,
        title: "Merge PR",
        url: "https://github.com/org/repo/pull/77",
        author: "ada",
        head_ref: "feat/x",
        base_ref: "main",
        checks_status: "passed",
        checks: [
          {
            id: 1,
            name: "build",
            status: "passed",
            raw_status: "completed",
            conclusion: "success",
            details_url: null,
          },
        ],
        review_status: "approved",
        approvals_count: 1,
        reviews: [
          {
            id: 10,
            author: "bob",
            state: "APPROVED",
            body: "LGTM",
            submitted_at: "2026-11-28T10:00:00Z",
            html_url: null,
          },
        ],
        comments_count: 3,
        resolved_comments_count: 1,
        review_threads_count: 2,
        comments: [
          {
            id: 20,
            author: "carol",
            kind: "review",
            path: "src/App.svelte",
            line: 12,
            body: "Nice",
            created_at: "2026-11-28T10:05:00Z",
            html_url: null,
            is_resolved: true,
          },
          {
            id: 21,
            author: "dave",
            kind: "review",
            path: "src/lib/api.js",
            line: 8,
            body: "Needs retry",
            created_at: "2026-11-28T10:06:00Z",
            html_url: null,
            is_resolved: false,
          },
          {
            id: 22,
            author: "eve",
            kind: "issue",
            path: null,
            line: null,
            body: "Deployed to staging",
            created_at: "2026-11-28T10:07:00Z",
            html_url: null,
            is_resolved: null,
          },
        ],
      }),
      onRefreshPr,
    });

    expect(screen.getByText("Pull Request · #77")).toBeTruthy();
    expect(screen.getByText("Merged")).toBeTruthy();
    expect(screen.getByText("All passed")).toBeTruthy();
    expect(screen.getByText("1 approved")).toBeTruthy();
    expect(screen.getByText("src/App.svelte:12")).toBeTruthy();
    expect(
      screen.getByTestId("pr-drawer-comments-badge").textContent.trim(),
    ).toBe("1/2 resolved");
    expect(screen.getByText("Resolved")).toBeTruthy();
    expect(screen.getByText("Unresolved")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(onRefreshPr).toHaveBeenCalledTimes(1);

    await rerender({
      open: true,
      mode: "pr",
      task,
      prLoading: false,
      prError: null,
      prDetails: null,
      onRefreshPr,
    });
    expect(
      screen.getByRole("link", { name: /github\.com\/org\/repo\/pull\/77/ }),
    ).toBeTruthy();
  });

  it("renders logs mode actions, slack metadata, and cancels pending rAF on mode switch", async () => {
    const rafQueue = new Map<number, FrameRequestCallback>();
    let nextId = 1;
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      const id = nextId++;
      rafQueue.set(id, cb);
      return id;
    });
    const cafSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation((id) => {
        rafQueue.delete(id);
      });

    const onRerunSetup = vi.fn();
    const onRetrySlackNotification = vi.fn();

    const { rerender } = render(RightSidebar, {
      props: {
        open: true,
        mode: "logs",
        task: makeTask({ id: 3, issue_key: "SF-3", issue_summary: "Setup" }),
        step: {
          step_key: "project_setup",
          title: "Project Setup",
          status: "failed",
          subtitle: "pnpm install",
          logs: "ERR!\n",
        },
        rerunningSetup: false,
        onRerunSetup,
        onRetrySlackNotification,
      },
    });

    await fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRerunSetup).toHaveBeenCalledTimes(1);
    expect(rafQueue.size).toBe(1);

    // Switching mode logs -> review unmounts StepLogsDrawer and cancels pending rAF
    await rerender({
      open: true,
      mode: "review",
      task: makeTask({ id: 3, issue_key: "SF-3", issue_summary: "Setup" }),
      step: {
        step_key: "project_setup",
        title: "Project Setup",
        status: "failed",
        logs: "ERR!\n",
      },
      telemetry: { diff_snapshot: "" },
    });
    await tick();
    expect(cafSpy).toHaveBeenCalled();
    expect(rafQueue.size).toBe(0);

    // Slack notification metadata & retry
    await rerender({
      open: true,
      mode: "logs",
      task: makeTask({ id: 3, issue_key: "SF-3", issue_summary: "Setup" }),
      step: {
        step_key: "workflow_step_1_notify",
        step_type: "slack_notification",
        title: "Notify Slack",
        status: "completed",
        logs: "",
        config_json: JSON.stringify({
          workspace_name: "Acme",
          channel_id: "C123",
          sent_message: "Done!",
        }),
      },
      onRetrySlackNotification,
    });
    expect(screen.getByText("Acme")).toBeTruthy();
    expect(screen.getByText("C123")).toBeTruthy();
    expect(screen.getByText("Done!")).toBeTruthy();
    await fireEvent.click(
      screen.getByRole("button", { name: "Retry notification" }),
    );
    expect(onRetrySlackNotification).toHaveBeenCalledWith(
      "workflow_step_1_notify",
    );
  });

  it("renders review mode empty state, cost pill, and preserves collapsedFiles across open toggle", async () => {
    const diff = [
      "diff --git a/src/a.js b/src/a.js",
      "new file mode 100644",
      "--- /dev/null",
      "+++ b/src/a.js",
      "@@ -0,0 +1,1 @@",
      "+hello",
    ].join("\n");

    const baseProps = {
      open: true,
      mode: "review",
      task: makeTask({ id: 4, issue_key: "SF-4", issue_summary: "Review" }),
      step: {
        step_key: "workflow_step_1",
        title: "Code",
        status: "completed",
        logs: "",
      },
      telemetry: { diff_snapshot: "", cost_usd: 0.025 },
    };

    const { rerender } = render(RightSidebar, { props: baseProps });
    expect(screen.getByText("No code changes recorded")).toBeTruthy();
    expect(screen.getByText("$0.03")).toBeTruthy();

    await rerender({
      ...baseProps,
      telemetry: { diff_snapshot: diff, cost_usd: 0.025 },
    });
    expect(screen.getByText("hello")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: /src\/a\.js/ }));
    expect(screen.queryByText("hello")).toBeNull();

    // Close and reopen same (task, step) -> collapsedFiles preserved
    await rerender({
      ...baseProps,
      open: false,
      telemetry: { diff_snapshot: diff },
    });
    await rerender({
      ...baseProps,
      open: true,
      telemetry: { diff_snapshot: diff },
    });
    expect(screen.queryByText("hello")).toBeNull();
  });

  it("renders explicit unavailable fallback instead of a blank body when step is null in logs or review mode", async () => {
    const task = makeTask({
      id: 5,
      issue_key: "SF-5",
      issue_summary: "Missing step",
    });
    const { rerender } = render(RightSidebar, {
      props: {
        open: true,
        mode: "logs",
        task,
        step: null,
      },
    });

    expect(screen.getByText("Step Logs")).toBeTruthy();
    expect(
      screen.getByText("Step logs unavailable for this task."),
    ).toBeTruthy();

    await rerender({
      open: true,
      mode: "review",
      task,
      step: null,
      telemetry: null,
    });

    expect(screen.getByText("Review Changes · Step")).toBeTruthy();
    expect(
      screen.getByText("Step review unavailable for this task."),
    ).toBeTruthy();
  });

  it("renders pr_review mode with full review details and inline comments", () => {
    render(RightSidebar, {
      props: {
        open: true,
        mode: "pr_review",
        task: makeTask({
          id: 6,
          issue_key: "GH-6",
          issue_summary: "Sub-workflows",
        }),
        step: {
          step_key: "review_888_step_0",
          step_type: "pr_review",
          title: "PR Review · @alice",
          status: "completed",
          config_json: JSON.stringify({
            parent_step_key: "workflow_step_1",
            github_review_id: 888,
            review_type: "request_changes",
            reviewer_login: "alice",
            review_body: "Please add error handling for timeouts.",
            comments: [
              {
                id: 1,
                author: "alice",
                body: "Check for null before dereferencing.",
                path: "src/lib/timeline.js",
                line: 42,
              },
            ],
            comment_count: 2,
            submitted_at: "2026-12-01T11:00:00Z",
            html_url:
              "https://github.com/acme/web/pull/6#pullrequestreview-888",
          }),
        },
      },
    });

    expect(screen.getByTestId("pr-review-detail-drawer")).toBeTruthy();
    expect(screen.getByTestId("pr-review-drawer-type").textContent.trim()).toBe(
      "request changes",
    );
    expect(
      screen.getByTestId("pr-review-drawer-comment-count").textContent.trim(),
    ).toBe("2 comments");
    expect(
      screen.getByText("Please add error handling for timeouts."),
    ).toBeTruthy();
    expect(screen.getByText("src/lib/timeline.js:42")).toBeTruthy();
    expect(
      screen.getByText("Check for null before dereferencing."),
    ).toBeTruthy();
  });

  it("shows the Code review icon button with tooltip only in PR mode and invokes onOpenPrCodeReview", async () => {
    const onOpenPrCodeReview = vi.fn();
    const task = makeTask({
      id: 7,
      issue_key: "SF-7",
      issue_summary: "Code review button",
      pr_url: "https://github.com/org/repo/pull/7",
    });
    const step = {
      step_key: "workflow_step_1",
      step_type: "ai_agent",
      title: "Implement",
      status: "completed",
      logs: "",
    };

    const { rerender } = render(RightSidebar, {
      props: {
        open: true,
        mode: RIGHT_SIDEBAR_MODE.PR,
        task,
        prDetails: makePrDetails({
          state: "open",
          number: 7,
          title: "Add code review",
          url: task.pr_url ?? "",
        }),
        onOpenPrCodeReview,
      },
    });

    const codeReviewBtn = screen.getByRole("button", { name: "Code review" });
    expect(codeReviewBtn.getAttribute("title")).toBe("Code review");
    await fireEvent.click(codeReviewBtn);
    expect(onOpenPrCodeReview).toHaveBeenCalledTimes(1);

    for (const otherMode of [
      RIGHT_SIDEBAR_MODE.JIRA,
      RIGHT_SIDEBAR_MODE.LOGS,
      RIGHT_SIDEBAR_MODE.REVIEW,
      RIGHT_SIDEBAR_MODE.PR_REVIEW,
    ]) {
      await rerender({
        open: true,
        mode: otherMode,
        task,
        step,
        telemetry: { diff_snapshot: "" },
        onOpenPrCodeReview,
      });
      expect(screen.queryByRole("button", { name: "Code review" })).toBeNull();
    }
  });

  it("hides pr-code-review-button when PR state is merged or task.archived_at has a value", async () => {
    const onOpenPrCodeReview = vi.fn();
    const activeTask = makeTask({
      id: 8,
      issue_key: "SF-8",
      issue_summary: "Active PR task",
      pr_url: "https://github.com/org/repo/pull/8",
      archived_at: null,
    });
    const basePrDetails = makePrDetails({
      state: PR_STATE.OPEN,
      number: 8,
      title: "Open PR",
      url: activeTask.pr_url ?? "",
    });

    const { rerender } = render(RightSidebar, {
      props: {
        open: true,
        mode: RIGHT_SIDEBAR_MODE.PR,
        task: activeTask,
        prDetails: basePrDetails,
        onOpenPrCodeReview,
      },
    });

    expect(screen.getByTestId("pr-code-review-button")).toBeTruthy();

    // Still visible for draft and when prDetails is null (active task before PR details load)
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.PR,
      task: activeTask,
      prDetails: { ...basePrDetails, state: PR_STATE.DRAFT },
      onOpenPrCodeReview,
    });
    expect(screen.getByTestId("pr-code-review-button")).toBeTruthy();

    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.PR,
      task: activeTask,
      prDetails: null,
      onOpenPrCodeReview,
    });
    expect(screen.getByTestId("pr-code-review-button")).toBeTruthy();

    // Hidden when PR is merged
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.PR,
      task: activeTask,
      prDetails: { ...basePrDetails, state: PR_STATE.MERGED },
      onOpenPrCodeReview,
    });
    expect(screen.queryByTestId("pr-code-review-button")).toBeNull();

    // Hidden when task.archived_at has a value even if PR is open
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.PR,
      task: { ...activeTask, archived_at: "2026-12-09T12:00:00Z" },
      prDetails: basePrDetails,
      onOpenPrCodeReview,
    });
    expect(screen.queryByTestId("pr-code-review-button")).toBeNull();
  });

  it("renders segmented control for PR steps defaulting to PR details, switching to Logs, and resetting on reopen", async () => {
    const task = makeTask({
      id: 99,
      issue_key: "SF-79",
      pr_url: "https://github.com/acme/repo/pull/79",
      archived_at: null,
    });
    const prStep = {
      step_key: "workflow_step_2",
      step_type: STEP_TYPE_CREATE_PR,
      title: "Create Pull Request",
      status: "completed",
      logs: "Created PR #79 cleanly\n",
      started_at: "2026-12-10T10:00:00Z",
      completed_at: "2026-12-10T10:00:10Z",
    };
    const prDetails = makePrDetails({
      number: 79,
      title: "PR UX improvements",
      state: PR_STATE.OPEN,
      url: task.pr_url ?? "",
      author: "octocat",
      head_ref: "feat/pr-ux",
      base_ref: "main",
      checks_status: "passed",
      review_status: "approved",
      approvals_count: 1,
    });

    const { rerender } = render(RightSidebar, {
      props: {
        open: true,
        mode: RIGHT_SIDEBAR_MODE.PR,
        task,
        step: prStep,
        prDetails,
      },
    });

    const segmented = screen.getByTestId("pr-sidebar-segmented-control");
    expect(segmented).toBeTruthy();

    const detailsTab = screen.getByRole("tab", { name: "PR details" });
    const logsTab = screen.getByRole("tab", { name: "Logs" });
    expect(detailsTab.getAttribute("aria-selected")).toBe("true");
    expect(logsTab.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByText("PR UX improvements")).toBeTruthy();
    expect(screen.queryByText(/Created PR #79 cleanly/)).toBeNull();

    // Switch to Logs tab
    await fireEvent.click(logsTab);
    expect(logsTab.getAttribute("aria-selected")).toBe("true");
    expect(detailsTab.getAttribute("aria-selected")).toBe("false");
    expect(screen.getByText(/Created PR #79 cleanly/)).toBeTruthy();
    expect(screen.queryByText("PR UX improvements")).toBeNull();

    // Switch back to PR details tab
    await fireEvent.click(detailsTab);
    expect(detailsTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("PR UX improvements")).toBeTruthy();

    // Switch to Logs, close, and reopen -> resets to PR details
    await fireEvent.click(logsTab);
    expect(logsTab.getAttribute("aria-selected")).toBe("true");

    await rerender({
      open: false,
      mode: RIGHT_SIDEBAR_MODE.PR,
      task,
      step: prStep,
      prDetails,
    });
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.PR,
      task,
      step: prStep,
      prDetails,
    });

    expect(
      screen
        .getByRole("tab", { name: "PR details" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByText("PR UX improvements")).toBeTruthy();

    // Without a PR step, segmented control is hidden
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.PR,
      task,
      step: null,
      prDetails,
    });
    expect(screen.queryByTestId("pr-sidebar-segmented-control")).toBeNull();
  });

  it("renders segmented control for ai_agent steps showing Summary and complete Logs, and Logs tab in review mode", async () => {
    const task = makeTask({
      id: 106,
      issue_key: "GH-106",
      issue_summary: "Exit envelope",
      archived_at: null,
    });
    const fullLogs = [
      "[Tool: Read (src/lib.rs)]",
      "Checked AGENTS.md rules.",
      "<EXIT_ENVELOPE>",
      '{"requires_approval":"no","approval_request":"","summary":"Implemented exit envelope cleanly","code_was_modified":"yes"}',
      "</EXIT_ENVELOPE>",
      "Completed Claude Code (exit 0).",
    ].join("\n");
    const agentStep = {
      step_key: "workflow_step_1",
      step_type: "ai_agent",
      title: "Implement",
      status: "completed",
      subtitle: "Claude Code",
      logs: fullLogs,
      exit_envelope: {
        requires_approval: "no" as const,
        approval_request: "",
        summary: "Implemented exit envelope cleanly",
        code_was_modified: "yes" as const,
      },
    };

    const { rerender } = render(RightSidebar, {
      props: {
        open: true,
        mode: RIGHT_SIDEBAR_MODE.LOGS,
        task,
        step: agentStep,
      },
    });

    expect(screen.getByTestId("agent-sidebar-segmented-control")).toBeTruthy();
    expect(
      screen
        .getByRole("tab", { name: "Summary" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByText("Implemented exit envelope cleanly")).toBeTruthy();
    expect(
      screen.getByTestId("agent-summary-code-modified").textContent,
    ).toContain("Yes");

    await fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    expect(
      screen.getByRole("tab", { name: "Logs" }).getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByTestId("step-logs-output").textContent).toContain(
      "[Tool: Read (src/lib.rs)]",
    );
    expect(screen.getByTestId("step-logs-output").textContent).toContain(
      "Completed Claude Code (exit 0).",
    );

    // In review mode for ai_agent steps, segmented control switches between Changes and complete Logs
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.REVIEW,
      task,
      step: agentStep,
      telemetry: { diff_snapshot: "" },
    });
    expect(screen.getByTestId("review-sidebar-segmented-control")).toBeTruthy();
    expect(screen.getByText("No code changes recorded")).toBeTruthy();

    await fireEvent.click(screen.getByRole("tab", { name: "Logs" }));
    expect(screen.getByTestId("step-logs-output").textContent).toContain(
      "[Tool: Read (src/lib.rs)]",
    );
  });

  it("renders Context tab across all workflow node drawers with workflow/task fields, step fields, empty states, and malformed JSON handling", async () => {
    const task = makeTask({
      id: 222,
      issue_provider: "github",
      issue_key: "#222",
      issue_summary: "Add Context tab",
      issue_description: "Inspect blackboard",
      pr_url: "https://github.com/acme/web/pull/222",
      archived_at: null,
    });

    const blackboard = {
      workflow: {
        project: "KlingKrunk",
        repository: "acme/web",
        branch: "feat/gh-222",
        pr_url: "https://github.com/acme/web/pull/222",
      },
      task: {
        key: "#222",
        title: "Add Context tab",
        description: "Inspect blackboard",
        url: "https://github.com/acme/web/issues/222",
        additional_context: "Keep existing tabs intact",
      },
      steps: {},
      step_contexts: {
        workflow_step_1: {
          blackboard_key: "implement_1",
          fields: {
            name: "Implement",
            output: "Implemented feature",
          },
        },
        workflow_step_2: {
          blackboard_key: "create_pull_request_1",
          fields: {
            name: "Create Pull Request",
            output: "https://github.com/acme/web/pull/222",
          },
        },
        workflow_step_3: {
          blackboard_key: "commit_push_1",
          fields: {
            name: "Commit & Push",
            output: "Pushed branch feat/gh-222",
          },
        },
        review_101_step_0: {
          blackboard_key: "code_review_event_1",
          fields: {
            output: "Review feedback from @alice",
          },
        },
        review_101_step_1: {
          blackboard_key: "fix_review_1",
          fields: {
            name: "Fix Review",
            output: "Addressed review feedback",
          },
        },
      },
    };

    // 1. Input task node (jira mode)
    const { rerender } = render(RightSidebar, {
      props: {
        open: true,
        mode: RIGHT_SIDEBAR_MODE.JIRA,
        task,
        blackboard,
      },
    });

    expect(screen.getByTestId("jira-sidebar-segmented-control")).toBeTruthy();
    expect(
      screen
        .getByRole("tab", { name: "Issue details" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    await fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(screen.getByTestId("context-workflow-section")).toBeTruthy();
    expect(screen.getByTestId("context-task-section")).toBeTruthy();
    expect(screen.getByText("KlingKrunk")).toBeTruthy();
    expect(screen.getByText("Keep existing tabs intact")).toBeTruthy();

    // 2. Parent PR step (pr mode) keeps PR details & Logs and adds Context
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.PR,
      task,
      step: {
        step_key: "workflow_step_2",
        step_type: STEP_TYPE_CREATE_PR,
        title: "Create Pull Request",
        status: "completed",
        logs: "Created PR #222\n",
      },
      blackboard,
      prDetails: makePrDetails({
        number: 222,
        title: "Add Context tab",
        state: PR_STATE.OPEN,
        url: task.pr_url ?? "",
        checks_status: "passed",
      }),
    });
    expect(screen.getByTestId("pr-sidebar-segmented-control")).toBeTruthy();
    await fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(
      screen.getByTestId("context-blackboard-key").textContent.trim(),
    ).toBe("steps.create_pull_request_1");

    // 3. Sub-workflow event (pr_review mode)
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.PR_REVIEW,
      task,
      step: {
        step_key: "review_101_step_0",
        step_type: "pr_review",
        title: "PR Review · @alice",
        status: "completed",
        logs: "Review feedback from @alice",
        config_json: JSON.stringify({
          github_review_id: 101,
          review_type: "comments",
          reviewer_login: "alice",
          review_body: "Please check",
          comments: [],
          comment_count: 0,
        }),
      },
      blackboard,
    });
    expect(
      screen.getByTestId("pr-review-sidebar-segmented-control"),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(
      screen.getByTestId("context-blackboard-key").textContent.trim(),
    ).toBe("steps.code_review_event_1");
    expect(screen.getByText("Review feedback from @alice")).toBeTruthy();

    // 4. Non-ai_agent sub-workflow step (logs mode)
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.LOGS,
      task,
      step: {
        step_key: "review_101_step_1",
        step_type: "script",
        title: "Fix Review",
        status: "completed",
        logs: "Addressed review feedback",
      },
      blackboard,
    });
    expect(screen.getByTestId("logs-sidebar-segmented-control")).toBeTruthy();
    await fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(
      screen.getByTestId("context-blackboard-key").textContent.trim(),
    ).toBe("steps.fix_review_1");
    expect(screen.getByText("Addressed review feedback")).toBeTruthy();

    // 5. Commit & push review mode shows Changes and Context
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.REVIEW,
      task,
      step: {
        step_key: "workflow_step_3",
        step_type: "commit_push",
        title: "Commit & Push",
        status: "completed",
        logs: "Pushed branch feat/gh-222",
      },
      telemetry: { diff_snapshot: "" },
      blackboard,
    });
    expect(screen.getByTestId("review-sidebar-segmented-control")).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Changes" })).toBeTruthy();
    await fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(screen.getByText("Pushed branch feat/gh-222")).toBeTruthy();

    // 6. Incomplete step shows empty state in Context tab
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.LOGS,
      task,
      step: {
        step_key: "workflow_step_4",
        step_type: "script",
        title: "Pending step",
        status: "pending",
        logs: "",
      },
      blackboard,
    });
    await fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(screen.getByTestId("context-empty-state")).toBeTruthy();
    expect(screen.getByText("No context generated yet")).toBeTruthy();

    // 7. Malformed blackboard JSON renders empty state without crashing
    await rerender({
      open: true,
      mode: RIGHT_SIDEBAR_MODE.JIRA,
      task,
      step: null,
      blackboard: "{malformed",
    });
    await fireEvent.click(screen.getByRole("tab", { name: "Context" }));
    expect(screen.getByTestId("context-empty-state")).toBeTruthy();
    expect(screen.getByText("No blackboard context recorded")).toBeTruthy();
  });
});
