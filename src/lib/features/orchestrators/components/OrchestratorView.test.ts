import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Orchestrator } from "../types.js";
import OrchestratorView from "./OrchestratorView.svelte";

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
  HTMLDialogElement.prototype.showModal ??= function () {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function () {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});

function makeOrchestrator(overrides: Partial<Orchestrator> = {}): Orchestrator {
  return {
    id: 42,
    project_id: 1,
    project_name: "klingkrunk",
    project_path: "/repos/klingkrunk",
    workflow_id: 10,
    workflow_name: "Implement",
    agent_id: "claude",
    agent_model: "sonnet",
    issue_provider: "jira",
    issue_repo: null,
    parent_issue_key: "SF-100",
    parent_issue_summary: "Parent Feature",
    parent_issue_status: "In Progress",
    parent_issue_priority: null,
    parent_issue_type: "Story",
    parent_issue_assignee: null,
    parent_issue_description: "Implement end-to-end orchestrator",
    parent_issue_url: "https://acme.atlassian.net/browse/SF-100",
    status: "running",
    error: null,
    archived_at: null,
    subtasks: [
      {
        id: 1,
        orchestrator_id: 42,
        position: 0,
        issue_provider: "jira",
        issue_repo: null,
        issue_key: "SF-101",
        issue_summary: "Schema migration",
        issue_status: "Done",
        issue_priority: null,
        issue_type: "Sub-task",
        issue_assignee: null,
        issue_description: "",
        issue_url: null,
        task_id: 1001,
        status: "archived",
        error: null,
        updated_at: "2026-12-17T10:00:00Z",
        created_at: "2026-12-17T10:00:00Z",
      },
      {
        id: 2,
        orchestrator_id: 42,
        position: 1,
        issue_provider: "jira",
        issue_repo: null,
        issue_key: "SF-102",
        issue_summary: "Backend API",
        issue_status: "In Progress",
        issue_priority: null,
        issue_type: "Sub-task",
        issue_assignee: null,
        issue_description: "",
        issue_url: null,
        task_id: 1002,
        status: "completed",
        error: null,
        updated_at: "2026-12-17T10:01:00Z",
        created_at: "2026-12-17T10:01:00Z",
      },
      {
        id: 3,
        orchestrator_id: 42,
        position: 2,
        issue_provider: "jira",
        issue_repo: null,
        issue_key: "SF-103",
        issue_summary: "Frontend UI",
        issue_status: "In Progress",
        issue_priority: null,
        issue_type: "Sub-task",
        issue_assignee: null,
        issue_description: "",
        issue_url: null,
        task_id: 1003,
        status: "failed",
        error: "Lint failed",
        updated_at: "2026-12-17T10:02:00Z",
        created_at: "2026-12-17T10:02:00Z",
      },
      {
        id: 4,
        orchestrator_id: 42,
        position: 3,
        issue_provider: "jira",
        issue_repo: null,
        issue_key: "SF-104",
        issue_summary: "Running task",
        issue_status: "In Progress",
        issue_priority: null,
        issue_type: "Sub-task",
        issue_assignee: null,
        issue_description: "",
        issue_url: null,
        task_id: 1004,
        status: "running",
        error: null,
        updated_at: "2026-12-17T10:03:00Z",
        created_at: "2026-12-17T10:03:00Z",
      },
      {
        id: 5,
        orchestrator_id: 42,
        position: 4,
        issue_provider: "jira",
        issue_repo: null,
        issue_key: "SF-105",
        issue_summary: "E2E Tests",
        issue_status: "To Do",
        issue_priority: null,
        issue_type: "Sub-task",
        issue_assignee: null,
        issue_description: "",
        issue_url: null,
        task_id: null,
        status: "pending",
        error: null,
        updated_at: "2026-12-17T10:04:00Z",
        created_at: "2026-12-17T10:04:00Z",
      },
    ],
    updated_at: "2026-12-17T10:04:00Z",
    created_at: "2026-12-17T10:00:00Z",
    ...overrides,
  };
}

describe("OrchestratorView", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders parent issue header details, ordered subtasks with all five statuses, and actions", async () => {
    const onOpenTask = vi.fn();
    const onOpenProject = vi.fn();
    const onRetrySubtask = vi.fn().mockResolvedValue(null);

    render(OrchestratorView, {
      props: {
        orchestrator: makeOrchestrator({
          status: "paused",
          error: "Step 'Lint' failed",
        }),
        onOpenTask,
        onOpenProject,
        onRetrySubtask,
      },
    });

    const header = screen.getByTestId("orchestrator-header");
    expect(
      within(header).getByTestId("orchestrator-parent-link").textContent,
    ).toContain("SF-100");
    expect(
      within(header).getByTestId("orchestrator-parent-summary").textContent,
    ).toContain("Parent Feature");
    expect(
      within(header).getByTestId("orchestrator-parent-description").textContent,
    ).toContain("Implement end-to-end orchestrator");
    expect(
      within(header).getByTestId("orchestrator-workflow-name").textContent,
    ).toContain("Implement");
    expect(
      within(header).getByTestId("orchestrator-model-label").textContent,
    ).toContain("Claude Code (sonnet)");

    expect(
      screen.getByTestId("orchestrator-paused-banner").textContent,
    ).toContain("Step 'Lint' failed");

    const rows = screen.getAllByTestId("orchestrator-subtask-item");
    expect(rows).toHaveLength(5);
    expect(rows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "SF-101",
      "SF-102",
      "SF-103",
      "SF-104",
      "SF-105",
    ]);
    expect(
      rows.map((r) =>
        within(r)
          .getByTestId("orchestrator-subtask-status")
          .textContent?.trim(),
      ),
    ).toEqual(["archived", "completed", "failed", "running", "pending"]);

    const retryBtn = within(rows[2]).getByTestId("orchestrator-subtask-retry");
    await fireEvent.click(retryBtn);
    expect(onRetrySubtask).toHaveBeenCalledWith(42, 3);

    const openWorkflowBtn = within(rows[2]).getByTestId(
      "orchestrator-subtask-open-workflow",
    );
    await fireEvent.click(openWorkflowBtn);
    expect(onOpenTask).toHaveBeenCalledWith(1003);

    expect(
      within(rows[4]).queryByTestId("orchestrator-subtask-open-workflow"),
    ).toBeNull();

    await fireEvent.click(screen.getByTestId("orchestrator-project-link"));
    expect(onOpenProject).toHaveBeenCalledWith(1);
  });

  it("renders ordering and archived status banners", () => {
    const { rerender } = render(OrchestratorView, {
      props: {
        orchestrator: makeOrchestrator({ status: "ordering" }),
      },
    });
    expect(screen.getByTestId("orchestrator-ordering-banner")).toBeTruthy();

    rerender({
      orchestrator: makeOrchestrator({
        status: "archived",
        archived_at: "2026-12-17T11:00:00Z",
      }),
    });
    expect(screen.getByTestId("orchestrator-archived-banner")).toBeTruthy();
    expect(screen.queryByTestId("orchestrator-actions-trigger")).toBeNull();
  });

  it("opens confirmation dialog from header ActionMenu, handles dirty worktree error, and archives with force", async () => {
    const onArchiveOrchestrator = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("Worktree 'wt-1' contains modified or untracked files"),
      )
      .mockResolvedValueOnce({
        ...makeOrchestrator(),
        status: "archived",
        archived_at: "2026-12-18T12:00:00Z",
      });

    render(OrchestratorView, {
      props: {
        orchestrator: makeOrchestrator({ status: "running" }),
        onArchiveOrchestrator,
      },
    });

    await fireEvent.click(screen.getByTestId("orchestrator-actions-trigger"));
    const archiveMenuItem = screen.getByTestId("orchestrator-action-archive");
    expect(archiveMenuItem.textContent?.trim()).toBe("Archive");
    await fireEvent.click(archiveMenuItem);

    const dialog = screen.getByRole("dialog");
    expect(dialog.hasAttribute("open")).toBe(true);
    const forceCheckbox = screen.getByTestId(
      "archive-orchestrator-force-checkbox",
    ) as HTMLInputElement;
    expect(forceCheckbox.checked).toBe(false);

    await fireEvent.click(screen.getByTestId("archive-orchestrator-confirm"));
    expect(onArchiveOrchestrator).toHaveBeenCalledWith(42, false);

    const err = await screen.findByTestId("archive-orchestrator-error");
    expect(err.textContent).toContain("modified or untracked files");
    expect(dialog.hasAttribute("open")).toBe(true);

    await fireEvent.click(forceCheckbox);
    expect(forceCheckbox.checked).toBe(true);

    await fireEvent.click(screen.getByTestId("archive-orchestrator-confirm"));
    expect(onArchiveOrchestrator).toHaveBeenLastCalledWith(42, true);
    await vi.waitFor(() => {
      expect(dialog.hasAttribute("open")).toBe(false);
    });
  });

  it("shows Retry button without Open Workflow when a subtask failed before task creation and retries on click", async () => {
    let resolveRetry: ((value: Orchestrator) => void) | undefined;
    const onRetrySubtask = vi.fn(
      () =>
        new Promise<Orchestrator>((resolve) => {
          resolveRetry = resolve;
        }),
    );

    render(OrchestratorView, {
      props: {
        orchestrator: makeOrchestrator({
          status: "paused",
          error: "GitHub REST issue failed (HTTP 502)",
          subtasks: [
            {
              id: 77,
              orchestrator_id: 42,
              position: 0,
              issue_provider: "github",
              issue_repo: "acme/web",
              issue_key: "#201",
              issue_summary: "Subtask with failed fetch",
              issue_status: "open",
              issue_priority: null,
              issue_type: null,
              issue_assignee: null,
              issue_description: "",
              issue_url: null,
              task_id: null,
              status: "failed",
              error: "GitHub REST issue failed (HTTP 502)",
              updated_at: "2026-12-17T10:02:00Z",
              created_at: "2026-12-17T10:00:00Z",
            },
          ],
        }),
        onRetrySubtask,
      },
    });

    const row = screen.getByTestId("orchestrator-subtask-item");
    expect(
      within(row).queryByTestId("orchestrator-subtask-open-workflow"),
    ).toBeNull();
    expect(
      within(row).getByTestId("orchestrator-subtask-error").textContent,
    ).toContain("GitHub REST issue failed (HTTP 502)");

    const retryBtn = within(row).getByTestId("orchestrator-subtask-retry");
    expect(retryBtn.textContent?.trim()).toBe("Retry");

    await fireEvent.click(retryBtn);
    expect(onRetrySubtask).toHaveBeenCalledWith(42, 77);
    expect(retryBtn.textContent?.trim()).toBe("Retrying...");
    expect(retryBtn.hasAttribute("disabled")).toBe(true);

    resolveRetry?.(makeOrchestrator({ status: "running" }));
    await vi.waitFor(() => {
      expect(retryBtn.textContent?.trim()).toBe("Retry");
      expect(retryBtn.hasAttribute("disabled")).toBe(false);
    });
  });

  it("displays parallel workflow status, subtask dependencies, source branches, PR links, and partial-failure blocked state", () => {
    render(OrchestratorView, {
      props: {
        orchestrator: makeOrchestrator({
          status: "running",
          subtasks: [
            {
              id: 1,
              orchestrator_id: 42,
              position: 0,
              issue_provider: "jira",
              issue_repo: null,
              issue_key: "SF-201",
              issue_summary: "Parent API",
              issue_status: "In Progress",
              issue_priority: null,
              issue_type: "Sub-task",
              issue_assignee: null,
              issue_description: "",
              issue_url: null,
              task_id: 1001,
              status: "running",
              error: null,
              depends_on: [],
              source_branch: "main",
              branch_name: "sf-201-parent-api",
              pr_url: "https://github.com/acme/web/pull/10",
              updated_at: "2026-12-17T10:00:00Z",
              created_at: "2026-12-17T10:00:00Z",
            },
            {
              id: 2,
              orchestrator_id: 42,
              position: 1,
              issue_provider: "jira",
              issue_repo: null,
              issue_key: "SF-202",
              issue_summary: "Stacked UI",
              issue_status: "In Progress",
              issue_priority: null,
              issue_type: "Sub-task",
              issue_assignee: null,
              issue_description: "",
              issue_url: null,
              task_id: 1002,
              status: "running",
              error: null,
              depends_on: ["SF-201"],
              source_branch: "sf-201-parent-api",
              branch_name: "sf-202-stacked-ui",
              pr_url: null,
              updated_at: "2026-12-17T10:01:00Z",
              created_at: "2026-12-17T10:01:00Z",
            },
            {
              id: 3,
              orchestrator_id: 42,
              position: 2,
              issue_provider: "jira",
              issue_repo: null,
              issue_key: "SF-203",
              issue_summary: "Failed sibling",
              issue_status: "To Do",
              issue_priority: null,
              issue_type: "Sub-task",
              issue_assignee: null,
              issue_description: "",
              issue_url: null,
              task_id: 1003,
              status: "failed",
              error: "Unit tests failed",
              depends_on: [],
              source_branch: "main",
              branch_name: "sf-203-failed-sibling",
              pr_url: null,
              updated_at: "2026-12-17T10:02:00Z",
              created_at: "2026-12-17T10:02:00Z",
            },
            {
              id: 4,
              orchestrator_id: 42,
              position: 3,
              issue_provider: "jira",
              issue_repo: null,
              issue_key: "SF-204",
              issue_summary: "Blocked dependent",
              issue_status: "To Do",
              issue_priority: null,
              issue_type: "Sub-task",
              issue_assignee: null,
              issue_description: "",
              issue_url: null,
              task_id: null,
              status: "pending",
              error: null,
              depends_on: ["SF-203"],
              source_branch: null,
              branch_name: null,
              pr_url: null,
              updated_at: "2026-12-17T10:03:00Z",
              created_at: "2026-12-17T10:03:00Z",
            },
          ],
        }),
      },
    });

    expect(
      screen.getByTestId("orchestrator-parallel-status").textContent?.trim(),
    ).toBe("2/5 workflows running");
    expect(
      screen.getByTestId("orchestrator-partial-failure-banner").textContent,
    ).toContain("1 subtask failed while sibling workflows continue running");
    expect(
      screen.getByTestId("orchestrator-progress-summary").textContent,
    ).toContain("2 running");

    const rows = screen.getAllByTestId("orchestrator-subtask-item");
    expect(
      within(rows[0])
        .getByTestId("orchestrator-subtask-dependencies")
        .textContent?.trim(),
    ).toBe("Independent");
    expect(
      within(rows[0])
        .getByTestId("orchestrator-subtask-source-branch")
        .textContent?.trim(),
    ).toBe("From: main");
    expect(
      within(rows[0])
        .getByTestId("orchestrator-subtask-pr-link")
        .getAttribute("href"),
    ).toBe("https://github.com/acme/web/pull/10");

    expect(
      within(rows[1])
        .getByTestId("orchestrator-subtask-dependencies")
        .textContent?.trim(),
    ).toBe("Depends on: SF-201");
    expect(
      within(rows[1])
        .getByTestId("orchestrator-subtask-source-branch")
        .textContent?.trim(),
    ).toBe("From: sf-201-parent-api");
    expect(
      within(rows[1])
        .getByTestId("orchestrator-subtask-branch")
        .textContent?.trim(),
    ).toBe("Branch: sf-202-stacked-ui");

    expect(
      within(rows[3])
        .getByTestId("orchestrator-subtask-blocked")
        .textContent?.trim(),
    ).toBe("blocked");
  });
});
