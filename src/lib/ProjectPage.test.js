import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import ProjectPage from "./ProjectPage.svelte";
import { PROJECT_ARCHIVED_TAB_ID } from "./projectPageHelpers.js";
import {
  createTerminalsStore,
  DEFAULT_TAB_ID,
} from "./stores/terminalsStore.svelte.js";
import { TERMINALS_CONTEXT_KEY } from "./terminals.js";

const sampleProject = {
  id: 1,
  name: "klingkrunk",
  path: "/Users/dev/Projects/klingkrunk",
  github_connector_id: null,
  slack_connector_id: null,
  created_at: "2026-11-28T10:00:00Z",
  updated_at: "2026-11-28T10:00:00Z",
};

afterEach(() => {
  cleanup();
});

describe("ProjectPage.svelte", () => {
  it("renders project name, directory path, current git branch, workflows, and terminal button in the header", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
      },
    });

    const header = screen.getByRole("banner");
    expect(
      within(header).getByRole("heading", { level: 1, name: "klingkrunk" }),
    ).toBeTruthy();
    expect(
      within(header).getByTestId("project-page-name").textContent?.trim(),
    ).toBe("klingkrunk");
    expect(
      within(header).getByTestId("project-page-path").textContent?.trim(),
    ).toBe("/Users/dev/Projects/klingkrunk");
    expect(
      within(header).getByTestId("project-page-branch").textContent?.trim(),
    ).toBe("main");
    expect(within(header).getByLabelText("Issue source:").value).toBe("jira");
    expect(
      within(header).getByRole("button", { name: "Open Workflows" }),
    ).toBeTruthy();
    expect(
      within(header).getByRole("button", {
        name: "Open Terminal in Project Directory",
      }),
    ).toBeTruthy();
    expect(screen.getByTestId("project-overview-panel")).toBeTruthy();
  });

  it("renders detached HEAD state in the header without errors", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: null, is_detached: true },
      },
    });

    const header = screen.getByRole("banner");
    const branchEl = within(header).getByTestId("project-page-branch");
    expect(branchEl.textContent).toContain("HEAD");
    expect(branchEl.textContent).toContain("(detached)");
    expect(branchEl.getAttribute("title")).toBe("Detached HEAD at HEAD");
  });

  it("renders non-git directory state in the header without errors", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: false, branch: null, is_detached: false },
      },
    });

    const header = screen.getByRole("banner");
    const branchEl = within(header).getByTestId("project-page-branch");
    expect(branchEl.textContent?.trim()).toBe("Not a git repository");
  });

  it("renders unavailable state in the header when gitInfo is null", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: null,
      },
    });

    const header = screen.getByRole("banner");
    expect(
      within(header).getByTestId("project-page-branch").textContent?.trim(),
    ).toBe("Unavailable");
  });

  it("hides terminal triggers when project has no directory path", () => {
    render(ProjectPage, {
      props: {
        project: { ...sampleProject, path: "" },
        gitInfo: null,
      },
    });

    expect(
      screen.queryByRole("button", {
        name: "Open Terminal in Project Directory",
      }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: "New terminal tab" }),
    ).toBeNull();
  });

  it("opens, switches, and closes project terminal tabs via terminals context while keeping header callbacks", async () => {
    const onBack = vi.fn();
    const onOpenWorkflows = vi.fn();
    const onOpenFolder = vi.fn();
    const terminalsStore = createTerminalsStore();
    terminalsStore.openProjectTerminalTab(sampleProject);
    const initialTabId = terminalsStore.getProjectActiveTabId(sampleProject.id);

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onBack,
        onOpenWorkflows,
        onOpenFolder,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    expect(screen.queryByTestId("project-overview-panel")).toBeNull();
    expect(terminalsStore.getProjectTabs(sampleProject.id)).toHaveLength(1);
    expect(terminalsStore.getProjectTabs(sampleProject.id)[0].cwd).toBe(
      sampleProject.path,
    );

    await fireEvent.click(screen.getByRole("button", { name: "Projects" }));
    expect(onBack).toHaveBeenCalledTimes(1);

    await fireEvent.click(
      screen.getByRole("button", { name: "Open Workflows" }),
    );
    expect(onOpenWorkflows).toHaveBeenCalledWith(sampleProject);

    await fireEvent.click(screen.getByTestId("project-page-path"));
    expect(onOpenFolder).toHaveBeenCalledWith("/Users/dev/Projects/klingkrunk");

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Overview" }),
    );
    expect(terminalsStore.getProjectActiveTabId(sampleProject.id)).toBe(
      DEFAULT_TAB_ID,
    );
    expect(screen.getByTestId("project-overview-panel")).toBeTruthy();

    await fireEvent.click(
      screen.getByRole("button", {
        name: "Open Terminal in Project Directory",
      }),
    );
    expect(terminalsStore.getProjectTabs(sampleProject.id)).toHaveLength(2);
    expect(screen.queryByTestId("project-overview-panel")).toBeNull();

    await fireEvent.click(
      within(tablist).getByRole("button", { name: "New terminal tab" }),
    );
    expect(terminalsStore.getProjectTabs(sampleProject.id)).toHaveLength(3);

    const closeButtons = within(tablist).getAllByRole("button", {
      name: "Close zsh tab",
    });
    await fireEvent.click(closeButtons[0]);
    expect(terminalsStore.getProjectTabs(sampleProject.id)).toHaveLength(2);
    expect(
      terminalsStore
        .getProjectTabs(sampleProject.id)
        .some((t) => t.id === initialTabId),
    ).toBe(false);
  });

  it("displays saved issue source, calls onUpdateIssueSource, and shows error with rollback on failure", async () => {
    let resolveSave;
    const pendingSave = new Promise((res) => {
      resolveSave = res;
    });
    const onUpdateIssueSource = vi
      .fn()
      .mockReturnValueOnce(pendingSave)
      .mockRejectedValueOnce(new Error("Invalid issue source"));

    const { rerender } = render(ProjectPage, {
      props: {
        project: { ...sampleProject, issue_source: "github" },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onUpdateIssueSource,
      },
    });

    const select = screen.getByLabelText("Issue source:");
    expect(select.value).toBe("github");

    await fireEvent.change(select, { target: { value: "jira" } });
    expect(onUpdateIssueSource).toHaveBeenCalledWith(sampleProject.id, "jira");
    expect(select.hasAttribute("disabled")).toBe(true);

    resolveSave();
    await rerender({
      project: { ...sampleProject, issue_source: "jira" },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      onUpdateIssueSource,
    });
    expect(select.hasAttribute("disabled")).toBe(false);
    expect(select.value).toBe("jira");

    await fireEvent.change(select, { target: { value: "github" } });
    await vi.waitFor(() => {
      expect(
        screen.getByTestId("project-issue-source-error").textContent,
      ).toContain("Invalid issue source");
    });
    expect(select.value).toBe("jira");
  });

  it("ignores stale issue source save failure after switching to another project", async () => {
    let rejectSave;
    const pendingSave = new Promise((_, rej) => {
      rejectSave = rej;
    });
    const onUpdateIssueSource = vi.fn().mockReturnValueOnce(pendingSave);

    const { rerender } = render(ProjectPage, {
      props: {
        project: { ...sampleProject, id: 1, issue_source: "jira" },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onUpdateIssueSource,
      },
    });

    const select = screen.getByLabelText("Issue source:");
    await fireEvent.change(select, { target: { value: "github" } });
    expect(select.hasAttribute("disabled")).toBe(true);

    // Switch to another project while save for project 1 is still in flight
    await rerender({
      project: {
        ...sampleProject,
        id: 2,
        name: "other-project",
        issue_source: "github",
      },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      onUpdateIssueSource,
    });
    expect(select.hasAttribute("disabled")).toBe(false);
    expect(select.value).toBe("github");

    // Stale rejection from project 1 must not show error or overwrite project 2's value
    rejectSave(new Error("Stale project 1 error"));
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.queryByTestId("project-issue-source-error")).toBeNull();
    expect(select.value).toBe("github");
  });

  it("renders Archived tab next to Overview, displays sorted archived items, handles missing optionals, and opens TaskView", async () => {
    const onOpenTask = vi.fn();
    const loadArchivedTasks = vi.fn(async () => [
      {
        id: 11,
        project_id: sampleProject.id,
        issue_provider: "jira",
        issue_key: "SF-10",
        issue_summary: "Older archived task",
        issue_url: null,
        pr_url: null,
        archived_at: "2026-11-28T08:00:00Z",
        elapsed_seconds: null,
        total_cost_usd: 0,
      },
      {
        id: 12,
        project_id: sampleProject.id,
        issue_provider: "jira",
        issue_key: "SF-20",
        issue_summary: "Newer archived task",
        issue_url: "https://acme.atlassian.net/browse/SF-20",
        pr_url: "https://github.com/acme/klingkrunk/pull/88",
        archived_at: "2026-11-28T12:00:00Z",
        elapsed_seconds: 135,
        total_cost_usd: 0.42,
      },
    ]);

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onOpenTask,
        loadArchivedTasks,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    const tabs = within(tablist).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent?.trim())).toEqual([
      "Overview",
      "Archived",
    ]);

    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Archived" }),
    );

    const panel = await screen.findByTestId("project-archived-panel");
    expect(loadArchivedTasks).toHaveBeenCalledWith(sampleProject.id);

    const rows = await within(panel).findAllByTestId("archived-project-item");
    expect(rows).toHaveLength(2);

    // Newest first (SF-20 then SF-10)
    expect(rows[0].getAttribute("data-issue-key")).toBe("SF-20");
    const issueLink = within(rows[0]).getByTestId("archived-issue-link");
    expect(issueLink.getAttribute("href")).toBe(
      "https://acme.atlassian.net/browse/SF-20",
    );
    expect(issueLink.getAttribute("target")).toBe("_blank");
    expect(issueLink.textContent).toContain("SF-20");
    expect(
      within(rows[0]).getByTestId("archived-issue-title").textContent?.trim(),
    ).toBe("Newer archived task");
    const prLink = within(rows[0]).getByTestId("archived-pr-link");
    expect(prLink.getAttribute("href")).toBe(
      "https://github.com/acme/klingkrunk/pull/88",
    );
    expect(prLink.textContent).toContain("PR #88");
    expect(
      within(rows[0]).getByTestId("archived-elapsed").textContent,
    ).toContain("2m 15s");
    expect(within(rows[0]).getByTestId("archived-cost").textContent).toContain(
      "$0.42",
    );

    // Fallback handling on SF-10
    expect(rows[1].getAttribute("data-issue-key")).toBe("SF-10");
    expect(within(rows[1]).queryByTestId("archived-issue-link")).toBeNull();
    expect(
      within(rows[1]).getByTestId("archived-issue-fallback").textContent,
    ).toContain("SF-10");
    expect(
      within(rows[1]).getByTestId("archived-issue-fallback").textContent,
    ).toContain("No link");
    expect(within(rows[1]).queryByTestId("archived-pr-link")).toBeNull();
    expect(
      within(rows[1]).getByTestId("archived-pr-fallback").textContent?.trim(),
    ).toBe("No PR");
    expect(
      within(rows[1]).getByTestId("archived-elapsed").textContent,
    ).toContain("—");
    expect(within(rows[1]).getByTestId("archived-cost").textContent).toContain(
      "—",
    );

    await fireEvent.click(
      within(rows[0]).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(12);
  });

  it("shows empty state when project has no archived tasks and error state with retry when loading fails", async () => {
    const loadArchivedTasks = vi
      .fn()
      .mockRejectedValueOnce(new Error("SQLite read error"))
      .mockResolvedValueOnce([]);

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        loadArchivedTasks,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Archived" }),
    );

    const errorAlert = await screen.findByTestId("project-archived-error");
    expect(errorAlert.textContent).toContain("SQLite read error");

    await fireEvent.click(
      within(errorAlert).getByRole("button", { name: "Retry" }),
    );

    const emptyState = await screen.findByTestId("project-archived-empty");
    expect(emptyState.textContent).toContain("No archived issues");
  });

  it("ignores stale archived task responses after switching projects", async () => {
    let resolveFirst;
    const firstPromise = new Promise((res) => {
      resolveFirst = res;
    });
    const loadArchivedTasks = vi
      .fn()
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce([
        {
          id: 99,
          project_id: 2,
          issue_provider: "github",
          issue_key: "#99",
          issue_summary: "Project 2 archived item",
          issue_url: null,
          pr_url: null,
          archived_at: "2026-11-28T10:00:00Z",
          elapsed_seconds: 15,
          total_cost_usd: 0,
        },
      ]);

    const terminalsStore = createTerminalsStore();
    terminalsStore.selectProjectTab(1, PROJECT_ARCHIVED_TAB_ID);
    terminalsStore.selectProjectTab(2, PROJECT_ARCHIVED_TAB_ID);

    const { rerender } = render(ProjectPage, {
      props: {
        project: { ...sampleProject, id: 1 },
        gitInfo: null,
        loadArchivedTasks,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    expect(loadArchivedTasks).toHaveBeenCalledWith(1);

    await rerender({
      project: { ...sampleProject, id: 2, name: "project-two" },
      gitInfo: null,
      loadArchivedTasks,
    });

    const items = await screen.findAllByTestId("archived-project-item");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-issue-key")).toBe("#99");

    // Resolve stale project 1 request — must not overwrite project 2 items
    resolveFirst([
      {
        id: 1,
        project_id: 1,
        issue_provider: "jira",
        issue_key: "SF-STALE",
        issue_summary: "Stale item",
        issue_url: null,
        pr_url: null,
        archived_at: "2026-11-28T10:00:00Z",
        elapsed_seconds: 10,
        total_cost_usd: 0,
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();

    const currentItems = screen.getAllByTestId("archived-project-item");
    expect(currentItems).toHaveLength(1);
    expect(currentItems[0].getAttribute("data-issue-key")).toBe("#99");
  });

  it("shows local branch selector and pull button only when gitInfo.is_repo is true", () => {
    const { rerender } = render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        localBranches: ["main", "feature/ui"],
        pullStatus: { has_uncommitted_changes: false, uncommitted_files: [] },
      },
    });

    const branchSelect = screen.getByTestId("project-page-branch-select");
    expect(branchSelect.value).toBe("main");
    expect(
      Array.from(branchSelect.querySelectorAll("option")).map((o) => o.value),
    ).toEqual(["main", "feature/ui"]);
    const pullBtn = screen.getByTestId("project-page-pull-branch");
    expect(pullBtn.hasAttribute("disabled")).toBe(false);

    rerender({
      project: sampleProject,
      gitInfo: { is_repo: false, branch: null, is_detached: false },
      localBranches: [],
      pullStatus: null,
    });
    expect(screen.queryByTestId("project-page-branch-select")).toBeNull();
    expect(screen.queryByTestId("project-page-pull-branch")).toBeNull();

    rerender({
      project: sampleProject,
      gitInfo: null,
      localBranches: [],
      pullStatus: null,
    });
    expect(screen.queryByTestId("project-page-branch-select")).toBeNull();
    expect(screen.queryByTestId("project-page-pull-branch")).toBeNull();
  });

  it("switches branches, disables controls while running, and shows error alert + reverts on failure", async () => {
    let resolveSwitch;
    const pendingSwitch = new Promise((res) => {
      resolveSwitch = res;
    });
    const onSwitchBranch = vi
      .fn()
      .mockReturnValueOnce(pendingSwitch)
      .mockRejectedValueOnce(new Error("Local changes would be overwritten"));
    const onRefreshGitState = vi.fn();

    const { rerender } = render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        localBranches: ["main", "feature/ui"],
        pullStatus: { has_uncommitted_changes: false, uncommitted_files: [] },
        onRefreshGitState,
        onSwitchBranch,
      },
    });

    expect(onRefreshGitState).toHaveBeenCalledTimes(1);
    expect(onRefreshGitState).toHaveBeenCalledWith(sampleProject);

    const branchSelect = screen.getByTestId("project-page-branch-select");
    const pullBtn = screen.getByTestId("project-page-pull-branch");

    await fireEvent.change(branchSelect, { target: { value: "feature/ui" } });
    expect(onSwitchBranch).toHaveBeenCalledWith(sampleProject, "feature/ui");
    expect(branchSelect.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.hasAttribute("disabled")).toBe(true);

    resolveSwitch();
    await rerender({
      project: sampleProject,
      gitInfo: { is_repo: true, branch: "feature/ui", is_detached: false },
      localBranches: ["main", "feature/ui"],
      pullStatus: { has_uncommitted_changes: false, uncommitted_files: [] },
      onRefreshGitState,
      onSwitchBranch,
    });

    expect(branchSelect.hasAttribute("disabled")).toBe(false);
    expect(pullBtn.hasAttribute("disabled")).toBe(false);
    expect(branchSelect.value).toBe("feature/ui");

    // Failed branch switch shows error alert and reverts select to current branch
    await fireEvent.change(branchSelect, { target: { value: "main" } });
    const errAlert = await screen.findByTestId("project-git-error");
    expect(errAlert.textContent).toContain(
      "Local changes would be overwritten",
    );
    expect(branchSelect.value).toBe("feature/ui");
  });

  it("pulls updates, disables controls while pulling, and shows error alert on failure", async () => {
    let resolvePull;
    const pendingPull = new Promise((res) => {
      resolvePull = res;
    });
    const onPullBranch = vi
      .fn()
      .mockReturnValueOnce(pendingPull)
      .mockRejectedValueOnce(new Error("No tracking information"));

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        localBranches: ["main", "develop"],
        pullStatus: { has_uncommitted_changes: false, uncommitted_files: [] },
        onPullBranch,
      },
    });

    const branchSelect = screen.getByTestId("project-page-branch-select");
    const pullBtn = screen.getByTestId("project-page-pull-branch");

    await fireEvent.click(pullBtn);
    expect(onPullBranch).toHaveBeenCalledWith(sampleProject);
    expect(branchSelect.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.textContent?.trim()).toBe("Pulling...");

    resolvePull("Already up to date.");
    await vi.waitFor(() => {
      expect(pullBtn.hasAttribute("disabled")).toBe(false);
    });
    expect(branchSelect.hasAttribute("disabled")).toBe(false);
    expect(pullBtn.textContent?.trim()).toBe("Pull");

    await fireEvent.click(pullBtn);
    const errAlert = await screen.findByTestId("project-git-error");
    expect(errAlert.textContent).toContain("No tracking information");
  });

  it("disables pull button and shows warning tooltip when uncommitted changes block git pull", async () => {
    const onPullBranch = vi.fn();

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        localBranches: ["main"],
        pullStatus: {
          has_uncommitted_changes: true,
          uncommitted_files: ["README.md"],
        },
        onPullBranch,
      },
    });

    const pullBtn = screen.getByTestId("project-page-pull-branch");
    expect(pullBtn.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.getAttribute("title")).toBeNull();
    expect(pullBtn.getAttribute("aria-describedby")).toBeNull();

    await fireEvent.click(pullBtn);
    expect(onPullBranch).not.toHaveBeenCalled();

    const wrapper = screen.getByTestId("project-page-pull-wrapper");
    await fireEvent.mouseEnter(wrapper);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.getAttribute("data-testid")).toBe(
      "project-page-pull-warning",
    );
    expect(pullBtn.getAttribute("aria-describedby")).toBe(tooltip.id);
    expect(tooltip.textContent).toContain("Uncommitted changes");
    expect(tooltip.textContent).toContain("README.md");
  });
});
