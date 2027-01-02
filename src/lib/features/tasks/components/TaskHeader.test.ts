import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import TaskHeader from "./TaskHeader.svelte";
import type { Task } from "../types.js";

describe("TaskHeader", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const baseTask: Task = {
    id: 1,
    project_id: 1,
    project_name: "KlingKrunk",
    project_path: "/tmp/klingkrunk",
    issue_key: "SF-12",
    issue_summary: "Split App shell",
    issue_status: "In Progress",
    issue_provider: "github",
    issue_repo: "acme/klingkrunk",
    issue_priority: null,
    issue_type: null,
    issue_assignee: null,
    issue_description: "",
    issue_url: "https://github.com/acme/klingkrunk/issues/12",
    worktree_name: "wt-sf-12",
    worktree_path: "/tmp/wt-sf-12",
    additional_context: null,
    pr_url: null,
    archived_at: null,
    updated_at: "2026-11-28T11:59:55.000Z",
    created_at: "2026-11-28T11:00:00.000Z",
    has_in_progress_step: false,
  };

  it("renders combined clickable issue badge, git branch, Refresh Issue, and ActionMenu callbacks", async () => {
    const onArchive = vi.fn();
    const onExport = vi.fn();
    const onOpenFolder = vi.fn();
    const onRefreshIssue = vi.fn();
    const onDelete = vi.fn();

    render(TaskHeader, {
      task: baseTask,
      gitInfo: { is_repo: true, branch: "feat/sf-12", is_detached: true },
      now: Date.parse("2026-11-28T12:00:00.000Z"),
      onArchive,
      onExport,
      onOpenFolder,
      onRefreshIssue,
      onDelete,
    });

    const issueLink = screen.getByRole("link", { name: "SF-12 · In Progress" });
    expect(issueLink.getAttribute("href")).toBe(
      "https://github.com/acme/klingkrunk/issues/12",
    );
    expect(issueLink.getAttribute("target")).toBe("_blank");
    expect(issueLink.getAttribute("rel")).toBe("noopener noreferrer");

    expect(screen.getByText("feat/sf-12")).toBeTruthy();
    expect(screen.getByText("(detached)")).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: "Split App shell" }),
    ).toBeTruthy();

    // Removed header buttons are no longer rendered
    expect(
      screen.queryByRole("button", { name: "Toggle issue description" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /GitHub|Jira/ })).toBeNull();
    expect(
      screen.queryByRole("button", { name: "Open Terminal in Worktree" }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: /Terminal/ })).toBeNull();
    expect(
      screen.queryByRole("button", {
        name: "Archive task and remove worktree",
      }),
    ).toBeNull();
    expect(screen.queryByRole("button", { name: "Archive" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Delete" })).toBeNull();

    await fireEvent.click(
      screen.getByRole("button", { name: "/tmp/wt-sf-12" }),
    );
    expect(onOpenFolder).toHaveBeenCalledWith("/tmp/wt-sf-12");

    await fireEvent.click(
      screen.getByRole("button", { name: "Refresh Issue" }),
    );
    expect(onRefreshIssue).toHaveBeenCalledTimes(1);

    // Three-dots ActionMenu opens Export, Archive, and Delete
    const menuTrigger = screen.getByTestId("task-actions-trigger");
    await fireEvent.click(menuTrigger);
    expect(screen.getByRole("menu", { name: "Task actions" })).toBeTruthy();

    await fireEvent.click(screen.getByRole("menuitem", { name: "Export" }));
    expect(onExport).toHaveBeenCalledTimes(1);

    await fireEvent.click(menuTrigger);
    await fireEvent.click(screen.getByRole("menuitem", { name: "Archive" }));
    expect(onArchive).toHaveBeenCalledTimes(1);

    await fireEvent.click(menuTrigger);
    await fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));
    expect(onDelete).toHaveBeenCalledTimes(1);
  });

  it("renders only issue_key when issue_status is empty and non-clickable text when issue_url is missing or invalid", () => {
    const { rerender } = render(TaskHeader, {
      task: {
        ...baseTask,
        issue_status: "",
        issue_url: null,
      },
    });

    expect(screen.queryByRole("link")).toBeNull();
    const missingUrlBadge = screen.getByTestId("task-issue-badge");
    expect(missingUrlBadge.tagName).toBe("SPAN");
    expect(missingUrlBadge.textContent?.trim()).toBe("SF-12");

    rerender({
      task: {
        ...baseTask,
        issue_status: "   ",
        issue_url: "javascript:alert(1)",
      },
    });

    expect(screen.queryByRole("link")).toBeNull();
    const invalidUrlBadge = screen.getByTestId("task-issue-badge");
    expect(invalidUrlBadge.tagName).toBe("SPAN");
    expect(invalidUrlBadge.textContent?.trim()).toBe("SF-12");

    rerender({
      task: {
        ...baseTask,
        issue_status: null,
        issue_url: "https://acme.atlassian.net/browse/SF-12",
      },
    });

    const linkBadge = screen.getByRole("link", { name: "SF-12" });
    expect(linkBadge.getAttribute("href")).toBe(
      "https://acme.atlassian.net/browse/SF-12",
    );
  });

  it("disables Archive and shows Archiving... while archiving is true", async () => {
    const onArchive = vi.fn();

    render(TaskHeader, {
      task: baseTask,
      archiving: true,
      onArchive,
    });

    await fireEvent.click(screen.getByTestId("task-actions-trigger"));
    const archivingItem = screen.getByRole("menuitem", {
      name: "Archiving...",
    });
    expect(archivingItem.hasAttribute("disabled")).toBe(true);
    await fireEvent.click(archivingItem);
    expect(onArchive).not.toHaveBeenCalled();
  });

  it("disables Export and shows Exporting... while exporting is true", async () => {
    const onExport = vi.fn();

    render(TaskHeader, {
      task: baseTask,
      exporting: true,
      onExport,
    });

    await fireEvent.click(screen.getByTestId("task-actions-trigger"));
    const exportingItem = screen.getByRole("menuitem", {
      name: "Exporting...",
    });
    expect(exportingItem.hasAttribute("disabled")).toBe(true);
    await fireEvent.click(exportingItem);
    expect(onExport).not.toHaveBeenCalled();
  });

  it("hides Archive in menu and worktree link when archived, keeps Export, and reflects Refresh Issue busy state", async () => {
    const onExport = vi.fn();
    render(TaskHeader, {
      task: {
        ...baseTask,
        issue_provider: "jira",
        archived_at: "2026-11-28T12:00:00.000Z",
      },
      archiving: true,
      refreshingIssue: true,
      onExport,
    });

    expect(screen.getByText("Archived")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "/tmp/wt-sf-12" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Refreshing..." })
        .hasAttribute("disabled"),
    ).toBe(true);

    await fireEvent.click(screen.getByTestId("task-actions-trigger"));
    expect(screen.queryByRole("menuitem", { name: /Archive/ })).toBeNull();
    await fireEvent.click(screen.getByRole("menuitem", { name: "Export" }));
    expect(onExport).toHaveBeenCalledTimes(1);
    await fireEvent.click(screen.getByTestId("task-actions-trigger"));
    expect(screen.getByRole("menuitem", { name: "Delete" })).toBeTruthy();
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
        project_id: null as unknown as number,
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

  it("renders Open in VS Code ghost icon button next to worktree path and invokes callback with trimmed path", async () => {
    const checkVscodeAvailable = vi.fn().mockResolvedValue(true);
    const openInVscode = vi.fn().mockResolvedValue(undefined);

    render(TaskHeader, {
      task: {
        ...baseTask,
        worktree_path: "  /tmp/wt-sf-12  ",
      },
      checkVscodeAvailable,
      openInVscode,
    });

    const header = screen.getByRole("banner");
    const pathEl = within(header).getByTestId("task-worktree-path");
    const vscodeButton = await within(header).findByRole("button", {
      name: "Open in VS Code",
    });

    expect(vscodeButton.getAttribute("data-testid")).toBe("task-open-vscode");
    expect(vscodeButton.getAttribute("data-variant")).toBe("ghost");
    expect(vscodeButton.getAttribute("data-size")).toBe("icon_sm");
    expect(vscodeButton.getAttribute("aria-label")).toBe("Open in VS Code");
    expect(vscodeButton.getAttribute("title")).toBe("Open in VS Code");
    expect(vscodeButton.querySelector("svg")).toBeTruthy();
    expect(vscodeButton.parentElement).toBe(pathEl.parentElement);
    expect(
      pathEl.compareDocumentPosition(vscodeButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await fireEvent.click(vscodeButton);
    expect(openInVscode).toHaveBeenCalledTimes(1);
    expect(openInVscode).toHaveBeenCalledWith("/tmp/wt-sf-12");
  });

  it("hides Open in VS Code button when archived, worktree_path is empty/whitespace, or CLI is unavailable", async () => {
    const checkUnavailable = vi.fn().mockResolvedValue(false);
    render(TaskHeader, {
      task: baseTask,
      checkVscodeAvailable: checkUnavailable,
    });

    await waitFor(() => {
      expect(checkUnavailable).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();

    cleanup();

    const checkAvailable = vi.fn().mockResolvedValue(true);
    const { rerender } = render(TaskHeader, {
      task: baseTask,
      checkVscodeAvailable: checkAvailable,
    });

    await screen.findByRole("button", { name: "Open in VS Code" });
    expect(checkAvailable).toHaveBeenCalledTimes(1);

    await rerender({
      task: { ...baseTask, worktree_path: "" },
      checkVscodeAvailable: checkAvailable,
    });
    expect(
      screen.queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();

    await rerender({
      task: { ...baseTask, worktree_path: "   " },
      checkVscodeAvailable: checkAvailable,
    });
    expect(
      screen.queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();

    await rerender({
      task: { ...baseTask, archived_at: "2026-11-28T12:00:00.000Z" },
      checkVscodeAvailable: checkAvailable,
    });
    expect(
      screen.queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();
  });

  it("disables Open in VS Code button while launching, ignores clicks, and displays launch errors", async () => {
    let rejectLaunch!: (err: Error) => void;
    const pendingLaunch = new Promise<void>((_, reject) => {
      rejectLaunch = reject;
    });
    const openInVscode = vi.fn().mockReturnValueOnce(pendingLaunch);

    render(TaskHeader, {
      task: baseTask,
      checkVscodeAvailable: vi.fn().mockResolvedValue(true),
      openInVscode,
    });

    const vscodeButton = await screen.findByRole("button", {
      name: "Open in VS Code",
    });
    await fireEvent.click(vscodeButton);
    expect(vscodeButton.hasAttribute("disabled")).toBe(true);
    await fireEvent.click(vscodeButton);
    expect(openInVscode).toHaveBeenCalledTimes(1);

    rejectLaunch(new Error("Folder does not exist: /tmp/wt-sf-12"));
    await waitFor(() => {
      const errorAlert = screen.getByTestId("task-vscode-error");
      expect(errorAlert.getAttribute("role")).toBe("alert");
      expect(errorAlert.textContent).toContain(
        "Folder does not exist: /tmp/wt-sf-12",
      );
    });
    expect(vscodeButton.hasAttribute("disabled")).toBe(false);
  });
});
