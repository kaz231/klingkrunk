import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import ProjectHeader from "./ProjectHeader.svelte";
import { buildProjectPageInfo } from "../projectPageHelpers.js";
import type { GitInfo, Project } from "../types.js";

describe("ProjectHeader", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const sampleProject: Project = {
    id: 1,
    name: "klingkrunk",
    path: "/Users/dev/Projects/klingkrunk",
    github_connector_id: null,
    slack_connector_id: null,
    created_at: "2026-11-28T10:00:00Z",
    updated_at: "2026-11-28T10:00:00Z",
  };

  function makeInfo(
    gitInfo: GitInfo | null = {
      is_repo: true,
      branch: "main",
      is_detached: false,
    },
  ) {
    return buildProjectPageInfo(sampleProject, gitInfo);
  }

  it("renders list icon back button, slash separator, project title, branch selector, and sync button in one row without a Terminal button", async () => {
    const onBack = vi.fn();
    const onOpenWorkflows = vi.fn();
    const onOpenFolder = vi.fn();
    const onSwitchBranch = vi.fn();
    const onPullBranch = vi.fn();

    render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo(),
      localBranches: ["main", "develop"],
      pullStatus: {
        behind_count: 2,
        has_uncommitted_changes: false,
        uncommitted_files: [],
      },
      onBack,
      onOpenWorkflows,
      onOpenFolder,
      onSwitchBranch,
      onPullBranch,
    });

    const header = screen.getByRole("banner");
    const backButton = within(header).getByRole("button", {
      name: "Back to projects",
    });
    expect(backButton.getAttribute("data-testid")).toBe("project-page-back");
    expect(backButton.getAttribute("title")).toBe("Back to projects");
    expect(backButton.querySelector("svg")).toBeTruthy();

    const heading = within(header).getByRole("heading", {
      level: 1,
      name: "klingkrunk",
    });
    const branchButton = within(header).getByTestId("project-page-branch");
    const syncButton = within(header).getByTestId("project-page-pull-branch");

    // Verify <button> / <project name> order and that branch + sync sit in the same header row
    const titleGroup = backButton.parentElement;
    expect(titleGroup).toBe(heading.parentElement);
    expect(titleGroup?.textContent).toContain("/");
    expect(
      backButton.compareDocumentPosition(heading) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    const titleRow = titleGroup?.parentElement;
    expect(titleRow?.contains(branchButton)).toBe(true);
    expect(titleRow?.contains(syncButton)).toBe(true);
    expect(
      heading.compareDocumentPosition(branchButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      branchButton.compareDocumentPosition(syncButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    // Removed controls must not render
    expect(
      within(header).queryByRole("button", { name: /Projects$/ }),
    ).toBeNull();
    expect(
      within(header).queryByRole("button", {
        name: "Open Terminal in Project Directory",
      }),
    ).toBeNull();
    expect(
      within(header).queryByRole("button", { name: /Terminal/ }),
    ).toBeNull();

    await fireEvent.click(backButton);
    expect(onBack).toHaveBeenCalledTimes(1);

    await fireEvent.click(
      within(header).getByRole("button", { name: "Open Workflows" }),
    );
    expect(onOpenWorkflows).toHaveBeenCalledWith(sampleProject);

    await fireEvent.click(within(header).getByTestId("project-page-path"));
    expect(onOpenFolder).toHaveBeenCalledWith("/Users/dev/Projects/klingkrunk");

    await fireEvent.click(branchButton);
    await fireEvent.click(
      within(header).getByRole("menuitemradio", { name: "develop" }),
    );
    expect(onSwitchBranch).toHaveBeenCalledWith("develop");

    await fireEvent.click(syncButton);
    expect(onPullBranch).toHaveBeenCalledTimes(1);
  });

  it("keeps non-repository and unavailable branch states next to the project title when isRepo is false", async () => {
    const { rerender } = render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo({ is_repo: false, branch: null, is_detached: false }),
    });

    const header = screen.getByRole("banner");
    let heading = within(header).getByTestId("project-page-name");
    let branchBadge = within(header).getByTestId("project-page-branch");
    expect(branchBadge.textContent?.trim()).toBe("Not a git repository");
    expect(heading.parentElement?.parentElement?.contains(branchBadge)).toBe(
      true,
    );
    expect(
      heading.compareDocumentPosition(branchBadge) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(header).queryByTestId("project-page-pull-branch")).toBeNull();

    await rerender({
      project: sampleProject,
      info: makeInfo(null),
    });

    heading = within(header).getByTestId("project-page-name");
    branchBadge = within(header).getByTestId("project-page-branch");
    expect(branchBadge.textContent?.trim()).toBe("Unavailable");
    expect(heading.parentElement?.parentElement?.contains(branchBadge)).toBe(
      true,
    );
    expect(
      heading.compareDocumentPosition(branchBadge) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(within(header).queryByTestId("project-page-pull-branch")).toBeNull();
  });

  it("renders Open in VS Code icon button next to the directory path when code CLI is available and triggers callback on click", async () => {
    const checkVscodeAvailable = vi.fn().mockResolvedValue(true);
    const openInVscode = vi.fn().mockResolvedValue(undefined);

    render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo(),
      checkVscodeAvailable,
      openInVscode,
    });

    const header = screen.getByRole("banner");
    const pathEl = within(header).getByTestId("project-page-path");
    const vscodeButton = await within(header).findByRole("button", {
      name: "Open in VS Code",
    });

    expect(vscodeButton.getAttribute("data-testid")).toBe(
      "project-page-open-vscode",
    );
    expect(vscodeButton.getAttribute("title")).toBe("Open in VS Code");
    expect(vscodeButton.getAttribute("aria-label")).toBe("Open in VS Code");
    expect(vscodeButton.querySelector("svg")).toBeTruthy();
    expect(vscodeButton.parentElement).toBe(pathEl.parentElement);
    expect(
      pathEl.compareDocumentPosition(vscodeButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await fireEvent.click(vscodeButton);
    expect(openInVscode).toHaveBeenCalledTimes(1);
    expect(openInVscode).toHaveBeenCalledWith(sampleProject.path);
  });

  it("hides the Open in VS Code icon button when code CLI is unavailable or project has no directory path", async () => {
    const checkUnavailable = vi.fn().mockResolvedValue(false);
    render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo(),
      checkVscodeAvailable: checkUnavailable,
    });

    const header = screen.getByRole("banner");
    await waitFor(() => {
      expect(checkUnavailable).toHaveBeenCalledTimes(1);
    });
    expect(
      within(header).queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();

    cleanup();

    const checkAvailable = vi.fn().mockResolvedValue(true);
    const { rerender } = render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo(),
      checkVscodeAvailable: checkAvailable,
    });

    const nextHeader = screen.getByRole("banner");
    await within(nextHeader).findByRole("button", { name: "Open in VS Code" });

    await rerender({
      project: { ...sampleProject, path: "" },
      info: buildProjectPageInfo({ ...sampleProject, path: "" }, null),
      checkVscodeAvailable: checkAvailable,
    });
    expect(
      within(nextHeader).queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();
  });

  it("displays an error alert when launching VS Code fails", async () => {
    const openInVscode = vi
      .fn()
      .mockRejectedValueOnce(
        new Error("Folder does not exist: /Users/dev/Projects/klingkrunk"),
      );

    render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo(),
      checkVscodeAvailable: vi.fn().mockResolvedValue(true),
      openInVscode,
    });

    const vscodeButton = await screen.findByRole("button", {
      name: "Open in VS Code",
    });
    await fireEvent.click(vscodeButton);

    await waitFor(() => {
      const errorAlert = screen.getByTestId("project-vscode-error");
      expect(errorAlert.textContent).toContain(
        "Folder does not exist: /Users/dev/Projects/klingkrunk",
      );
    });
  });

  it("renders GitHub icon button to the right of the project title when githubRepo is provided and invokes callback on click", async () => {
    const onOpenGithubRepo = vi.fn();

    render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo(),
      githubRepo: ["acme", "klingkrunk"],
      onOpenGithubRepo,
    });

    const header = screen.getByRole("banner");
    const heading = within(header).getByTestId("project-page-name");
    const branchButton = within(header).getByTestId("project-page-branch");
    const githubButton = within(header).getByRole("button", {
      name: "Open GitHub repository",
    });

    expect(githubButton.getAttribute("data-testid")).toBe(
      "project-page-open-github",
    );
    expect(githubButton.getAttribute("data-variant")).toBe("ghost");
    expect(githubButton.getAttribute("data-size")).toBe("icon_sm");
    expect(githubButton.getAttribute("aria-label")).toBe(
      "Open GitHub repository",
    );
    expect(githubButton.getAttribute("title")).toBe(
      "Open acme/klingkrunk on GitHub",
    );
    expect(githubButton.querySelector("svg")).toBeTruthy();
    expect(githubButton.parentElement).toBe(heading.parentElement);
    expect(
      heading.compareDocumentPosition(githubButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      githubButton.compareDocumentPosition(branchButton) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

    await fireEvent.click(githubButton);
    expect(onOpenGithubRepo).toHaveBeenCalledTimes(1);
    expect(onOpenGithubRepo).toHaveBeenCalledWith({
      owner: "acme",
      repo: "klingkrunk",
    });
  });

  it("hides the GitHub icon button when githubRepo is null, invalid, or project path is empty", async () => {
    const { rerender } = render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo(),
      githubRepo: null,
    });

    const header = screen.getByRole("banner");
    expect(
      within(header).queryByRole("button", { name: "Open GitHub repository" }),
    ).toBeNull();

    await rerender({
      project: sampleProject,
      info: makeInfo(),
      githubRepo: ["", "klingkrunk"],
    });
    expect(
      within(header).queryByRole("button", { name: "Open GitHub repository" }),
    ).toBeNull();

    await rerender({
      project: { ...sampleProject, path: "" },
      info: buildProjectPageInfo({ ...sampleProject, path: "" }, null),
      githubRepo: ["acme", "klingkrunk"],
    });
    expect(
      within(header).queryByRole("button", { name: "Open GitHub repository" }),
    ).toBeNull();
  });

  it("displays an inline error alert when githubRepoError is provided", () => {
    render(ProjectHeader, {
      project: sampleProject,
      info: makeInfo(),
      githubRepo: ["acme", "klingkrunk"],
      githubRepoError: "Failed to open external URL",
    });

    const errorAlert = screen.getByRole("alert");
    expect(errorAlert.getAttribute("data-testid")).toBe("project-github-error");
    expect(errorAlert.textContent).toContain("Failed to open external URL");
  });
});
