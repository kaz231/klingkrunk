import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import TaskHeader from "./TaskHeader.svelte";

describe("TaskHeader", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const baseTask = {
    id: 1,
    project_name: "KlingKrunk",
    issue_key: "SF-12",
    issue_summary: "Split App shell",
    issue_status: "In Progress",
    issue_provider: "github",
    worktree_path: "/tmp/wt-sf-12",
    archived_at: null,
    updated_at: "2026-11-28T11:59:55.000Z",
  };

  it("renders badges, git branch, actions, and wires all callbacks", async () => {
    const onToggleIssueSidebar = vi.fn();
    const onOpenTerminal = vi.fn();
    const onArchive = vi.fn();
    const onOpenFolder = vi.fn();
    const onRefreshIssue = vi.fn();
    const onDelete = vi.fn();

    render(TaskHeader, {
      task: baseTask,
      gitInfo: { is_repo: true, branch: "feat/sf-12", is_detached: true },
      now: Date.parse("2026-11-28T12:00:00.000Z"),
      issueSidebarOpen: true,
      onToggleIssueSidebar,
      onOpenTerminal,
      onArchive,
      onOpenFolder,
      onRefreshIssue,
      onDelete,
    });

    expect(screen.getByText("SF-12")).toBeTruthy();
    expect(screen.getByText("In Progress")).toBeTruthy();
    expect(screen.getByText("feat/sf-12")).toBeTruthy();
    expect(screen.getByText("(detached)")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Split App shell" }),
    ).toBeTruthy();

    const issueBtn = screen.getByRole("button", {
      name: "Toggle issue description",
    });
    expect(issueBtn.getAttribute("aria-pressed")).toBe("true");
    expect(issueBtn.textContent).toContain("GitHub");
    await fireEvent.click(issueBtn);
    expect(onToggleIssueSidebar).toHaveBeenCalledTimes(1);

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Terminal in Worktree" }),
    );
    expect(onOpenTerminal).toHaveBeenCalledTimes(1);

    await fireEvent.click(
      screen.getByRole("button", { name: "Archive task and remove worktree" }),
    );
    expect(onArchive).toHaveBeenCalledTimes(1);

    await fireEvent.click(
      screen.getByRole("button", { name: "/tmp/wt-sf-12" }),
    );
    expect(onOpenFolder).toHaveBeenCalledWith("/tmp/wt-sf-12");

    await fireEvent.click(
      screen.getByRole("button", { name: "Refresh Issue" }),
    );
    expect(onRefreshIssue).toHaveBeenCalledTimes(1);

    await fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("hides worktree/archive actions when archived and reflects busy button states", () => {
    render(TaskHeader, {
      task: {
        ...baseTask,
        issue_provider: "jira",
        archived_at: "2026-11-28T12:00:00.000Z",
      },
      archiving: true,
      refreshingIssue: true,
    });

    expect(screen.getByText("Archived")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Toggle issue description" })
        .textContent,
    ).toContain("Jira");
    expect(
      screen.queryByRole("button", { name: "Open Terminal in Worktree" }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Archive task and remove worktree",
      }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "/tmp/wt-sf-12" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Refreshing..." })
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("renders project_name as a focusable button and invokes onOpenProject when project_id and onOpenProject exist", async () => {
    const onOpenProject = vi.fn();

    render(TaskHeader, {
      task: {
        ...baseTask,
        project_id: 42,
      },
      onOpenProject,
    });

    const projectBtn = screen.getByRole("button", { name: "KlingKrunk" });
    expect(projectBtn.getAttribute("type")).toBe("button");
    expect(projectBtn.className).toContain("focus-visible:ring-focus-ring");

    projectBtn.focus();
    expect(document.activeElement).toBe(projectBtn);

    await fireEvent.click(projectBtn);
    expect(onOpenProject).toHaveBeenCalledTimes(1);
    expect(onOpenProject).toHaveBeenCalledWith(42);
  });

  it("renders project_name as plain text when project_id or onOpenProject is absent", () => {
    const onOpenProject = vi.fn();

    const { rerender } = render(TaskHeader, {
      task: {
        ...baseTask,
        project_id: null,
      },
      onOpenProject,
    });

    expect(screen.queryByRole("button", { name: "KlingKrunk" })).toBeNull();
    expect(screen.getByText("KlingKrunk").tagName).toBe("SPAN");

    rerender({
      task: {
        ...baseTask,
        project_id: 42,
      },
      onOpenProject: undefined,
    });

    expect(screen.queryByRole("button", { name: "KlingKrunk" })).toBeNull();
    expect(screen.getByText("KlingKrunk").tagName).toBe("SPAN");
  });
});
