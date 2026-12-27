import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import type {
  GithubAccountStatus,
  GithubIssueSummary,
  SlackAccountStatus,
} from "$lib/features/connectors";
import type { ArchivedProjectTask } from "$lib/features/tasks";
import ProjectPage from "./ProjectPage.svelte";
import ProjectSettingsTab from "./ProjectSettingsTab.svelte";
import type { ProjectSpecItem } from "./ProjectSpecsTab.svelte";
import type { Project } from "../types.js";
import {
  PROJECT_ARCHIVED_TAB_ID,
  PROJECT_ISSUES_TAB_ID,
  PROJECT_NOTES_TAB_ID,
  PROJECT_SETTINGS_TAB_ID,
} from "../projectPageHelpers.js";
import {
  createTerminalsStore,
  DEFAULT_TAB_ID,
  TERMINALS_CONTEXT_KEY,
} from "$lib/features/terminals";

const mockGenerateIssueDraft = vi.fn();
const mockCancelIssueDraft = vi.fn();
const mockCreateAtlassianIssue = vi.fn();
const mockCreateGithubIssue = vi.fn();
const mockListAtlassianProjects = vi.fn();
const mockListAtlassianIssueTypes = vi.fn();
const mockDetectCodingAgents = vi.fn();
const mockListCodingAgentModels = vi.fn();
const mockListProjectWorkflows = vi.fn();
const mockDetectProjectGithubRepo = vi.fn();
const mockOpenProjectInVscode = vi.fn();
const mockIsVscodeAvailable = vi.fn();
const mockOpenExternalUrl = vi.fn();
const mockOnIssueDraftProgress = vi.fn();

const mockRefineIssueDraft = vi.fn();
const mockUpdateAtlassianIssueContent = vi.fn();
const mockUpdateGithubIssueContent = vi.fn();

vi.mock("../../issue-specs/api.js", () => ({
  generateIssueDraft: (...args: unknown[]) => mockGenerateIssueDraft(...args),
  refineIssueDraft: (...args: unknown[]) => mockRefineIssueDraft(...args),
  cancelIssueDraft: (...args: unknown[]) => mockCancelIssueDraft(...args),
  createAtlassianIssue: (...args: unknown[]) =>
    mockCreateAtlassianIssue(...args),
  updateAtlassianIssueContent: (...args: unknown[]) =>
    mockUpdateAtlassianIssueContent(...args),
  createGithubIssue: (...args: unknown[]) => mockCreateGithubIssue(...args),
  updateGithubIssueContent: (...args: unknown[]) =>
    mockUpdateGithubIssueContent(...args),
  listAtlassianProjects: (...args: unknown[]) =>
    mockListAtlassianProjects(...args),
  listAtlassianIssueTypes: (...args: unknown[]) =>
    mockListAtlassianIssueTypes(...args),
}));

vi.mock("../../issue-specs/subscriptions.js", () => ({
  onIssueDraftProgress: (...args: unknown[]) =>
    mockOnIssueDraftProgress(...args),
}));

vi.mock("$lib/features/workflows", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/workflows")>();
  return {
    ...actual,
    detectCodingAgents: (...args: unknown[]) => mockDetectCodingAgents(...args),
    listCodingAgentModels: (...args: unknown[]) =>
      mockListCodingAgentModels(...args),
    listProjectWorkflows: (...args: unknown[]) =>
      mockListProjectWorkflows(...args),
  };
});

vi.mock("../api.js", () => ({
  detectProjectGithubRepo: (...args: unknown[]) =>
    mockDetectProjectGithubRepo(...args),
  readProjectFile: vi.fn(),
  listProjectNotes: vi.fn().mockResolvedValue([]),
  createProjectNote: vi.fn(),
  updateProjectNote: vi.fn(),
  deleteProjectNote: vi.fn(),
}));

const mockGetGithubIssue = vi.fn();
const mockGetAtlassianIssue = vi.fn();

vi.mock("$lib/features/connectors", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("$lib/features/connectors")>();
  return {
    ...actual,
    getGithubIssue: (...args: unknown[]) => mockGetGithubIssue(...args),
    getAtlassianIssue: (...args: unknown[]) => mockGetAtlassianIssue(...args),
  };
});

// onIssueDraftProgress is mocked in $lib/features/issue-specs above

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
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

function makeGithubAccount(
  overrides: Partial<GithubAccountStatus> = {},
): GithubAccountStatus {
  return {
    id: "gh-1",
    provider: "github",
    endpoint: "https://api.github.com",
    status: "connected",
    account_name: "octocat",
    account_email: null,
    account_id: "1",
    scope: "repo",
    client_id: null,
    assigned_project_count: 1,
    last_error: null,
    updated_at: null,
    ...overrides,
  };
}

function makeSlackAccount(
  overrides: Partial<SlackAccountStatus> = {},
): SlackAccountStatus {
  return {
    id: "sl-1",
    provider: "slack",
    endpoint: "https://slack.com",
    status: "connected",
    account_name: "bot",
    account_id: "U1",
    workspace_id: "W1",
    workspace_name: "Acme",
    workspace_url: null,
    scope: null,
    client_id: null,
    assigned_project_count: 1,
    last_error: null,
    updated_at: null,
    ...overrides,
  };
}

const sampleProject: Project = {
  id: 1,
  name: "klingkrunk",
  path: "/Users/dev/Projects/klingkrunk",
  github_connector_id: null,
  slack_connector_id: null,
  created_at: "2026-11-28T10:00:00Z",
  updated_at: "2026-11-28T10:00:00Z",
};

const sampleSpecs: ProjectSpecItem[] = [
  {
    id: 101,
    title: "Backend Story Spec",
    project_id: 1,
    project_name: "klingkrunk",
    project_path: "/Users/dev/Projects/klingkrunk",
    issue_hosting: "jira",
    jira_project_key: "ENG",
    jira_issue_type: "Story",
    github_repo: null,
    labels: ["backend"],
    title_spec: "Imperative",
    description_spec: "Include AC",
    agent_id: "claude",
    agent_model: "sonnet",
    agent_effort: "medium",
  },
  {
    id: 102,
    title: "GitHub Bug Spec",
    project_id: 1,
    project_name: "klingkrunk",
    project_path: "/Users/dev/Projects/klingkrunk",
    issue_hosting: "github",
    jira_project_key: null,
    jira_issue_type: null,
    github_repo: "acme/klingkrunk",
    labels: ["bug"],
    title_spec: "Prefix with [Bug]",
    description_spec: "Include repro steps",
    agent_id: "claude",
    agent_model: null,
    agent_effort: null,
  },
  {
    id: 103,
    title: "Other Project Spec",
    project_id: 2,
    project_name: "other",
    project_path: "/Users/dev/Projects/other",
    issue_hosting: "jira",
    jira_project_key: "OPS",
    jira_issue_type: "Task",
    github_repo: null,
    labels: [],
    title_spec: "",
    description_spec: "",
    agent_id: "claude",
    agent_model: null,
    agent_effort: null,
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  mockOnIssueDraftProgress.mockReturnValue(() => {});
  mockCancelIssueDraft.mockResolvedValue(true);
  mockDetectCodingAgents.mockResolvedValue([
    { id: "claude", name: "Claude Code", path: "/usr/local/bin/claude" },
  ]);
  mockListCodingAgentModels.mockResolvedValue([]);
  mockDetectProjectGithubRepo.mockResolvedValue(["acme", "klingkrunk"]);
  mockOpenProjectInVscode.mockResolvedValue(undefined);
  mockIsVscodeAvailable.mockResolvedValue(false);
  mockOpenExternalUrl.mockResolvedValue(undefined);
  mockListAtlassianProjects.mockResolvedValue([]);
  mockListAtlassianIssueTypes.mockResolvedValue([]);
});

afterEach(() => {
  cleanup();
});

describe("ProjectPage.svelte", () => {
  it("renders project name, directory path, current git branch, back button, and workflows without a Terminal button in the header", () => {
    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
      },
    });

    const header = screen.getByRole("banner");
    expect(
      within(header).getByRole("button", { name: "Back to projects" }),
    ).toBeTruthy();
    expect(
      within(header).queryByRole("button", { name: "Projects" }),
    ).toBeNull();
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
    expect(
      within(header).queryByTestId("project-page-issue-source"),
    ).toBeNull();
    expect(
      within(header).queryByTestId("project-issue-source-error"),
    ).toBeNull();
    expect(
      within(header).getByRole("button", { name: "Open Workflows" }),
    ).toBeTruthy();
    expect(
      within(header).queryByRole("button", {
        name: "Open Terminal in Project Directory",
      }),
    ).toBeNull();
    expect(
      within(header).queryByRole("button", { name: /Terminal/ }),
    ).toBeNull();

    const overviewPanel = screen.getByTestId("project-overview-panel");
    expect(overviewPanel).toBeTruthy();
    expect(overviewPanel.textContent).toContain("from the tab bar.");
    expect(overviewPanel.textContent).not.toContain("header or tab bar");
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

  it("disables terminal creation in new tab menu when project has no directory path", async () => {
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

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(
      within(tablist).getByTestId("project-new-tab-trigger"),
    );
    const terminalItem = screen.getByRole("menuitem", { name: "Terminal" });
    expect(terminalItem.hasAttribute("disabled")).toBe(true);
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

    await fireEvent.click(
      screen.getByRole("button", { name: "Back to projects" }),
    );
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
      within(tablist).getByTestId("project-new-tab-trigger"),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: "Terminal" }));
    expect(terminalsStore.getProjectTabs(sampleProject.id)).toHaveLength(2);
    expect(screen.queryByTestId("project-overview-panel")).toBeNull();

    await fireEvent.click(
      within(tablist).getByTestId("project-new-tab-trigger"),
    );
    await fireEvent.click(screen.getByRole("menuitem", { name: "Terminal" }));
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

  it("displays saved issue source in Settings tab, updates Issues tab, calls onUpdateIssueSource, and shows error with rollback on failure", async () => {
    let resolveSave!: () => void;
    const pendingSave = new Promise<void>((res) => {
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

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    expect(within(tablist).getByRole("tab", { name: "Issues" })).toBeTruthy();
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Settings" }),
    );

    const panel = screen.getByTestId("project-settings-panel");
    const select = within(panel).getByLabelText(
      "Issue source",
    ) as HTMLSelectElement;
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
    expect(within(tablist).getByRole("tab", { name: "Issues" })).toBeTruthy();
    expect(within(panel).getByTestId("project-settings-jira-jql")).toBeTruthy();

    await fireEvent.change(select, { target: { value: "github" } });
    await vi.waitFor(() => {
      expect(
        within(panel).getByTestId("project-issue-source-error").textContent,
      ).toContain("Invalid issue source");
    });
    expect(select.value).toBe("jira");
  });

  it("disables issue source selector in Settings tab when project ID is missing", async () => {
    const { rerender } = render(ProjectSettingsTab, {
      props: {
        project: { ...sampleProject, id: null } as unknown as Project,
      },
    });

    const panel = screen.getByTestId("project-settings-panel");
    const select = within(panel).getByLabelText("Issue source");
    expect(select.hasAttribute("disabled")).toBe(true);

    await rerender({ project: null });
    expect(select.hasAttribute("disabled")).toBe(true);
  });

  it("ignores stale issue source save failure after switching to another project", async () => {
    let rejectSave!: (err: unknown) => void;
    const pendingSave = new Promise((_, rej) => {
      rejectSave = rej;
    });
    const onUpdateIssueSource = vi.fn().mockReturnValueOnce(pendingSave);
    const terminalsStore = createTerminalsStore();
    terminalsStore.selectProjectTab(1, PROJECT_SETTINGS_TAB_ID);
    terminalsStore.selectProjectTab(2, PROJECT_SETTINGS_TAB_ID);

    const { rerender } = render(ProjectPage, {
      props: {
        project: { ...sampleProject, id: 1, issue_source: "jira" },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onUpdateIssueSource,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const panel = screen.getByTestId("project-settings-panel");
    const select = within(panel).getByLabelText("Issue source");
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
    const nextSelect = within(
      screen.getByTestId("project-settings-panel"),
    ).getByLabelText("Issue source") as HTMLSelectElement;
    expect(nextSelect.hasAttribute("disabled")).toBe(false);
    expect(nextSelect.value).toBe("github");

    // Stale rejection from project 1 must not show error or overwrite project 2's value
    rejectSave(new Error("Stale project 1 error"));
    await Promise.resolve();
    await Promise.resolve();
    expect(
      within(screen.getByTestId("project-settings-panel")).queryByTestId(
        "project-issue-source-error",
      ),
    ).toBeNull();
    expect(nextSelect.value).toBe("github");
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
      "Issues",
      "Specs",
      "Notes",
      "Archived",
      "Settings",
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
    let resolveFirst!: (items: ArchivedProjectTask[]) => void;
    const firstPromise = new Promise<ArchivedProjectTask[]>((res) => {
      resolveFirst = res;
    });
    const loadArchivedTasks = vi
      .fn<() => Promise<ArchivedProjectTask[]>>()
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

  it("renders interactive branch badge menu and sync icon button only when gitInfo.is_repo is true", async () => {
    const { rerender } = render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        localBranches: ["main", "feature/ui"],
        pullStatus: {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 2,
          sync_error_kind: null,
          sync_error: null,
        },
      },
    });

    expect(screen.queryByTestId("project-page-branch-select")).toBeNull();
    const branchTrigger = screen.getByTestId("project-page-branch");
    expect(branchTrigger.tagName).toBe("BUTTON");
    expect(branchTrigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(branchTrigger.getAttribute("aria-expanded")).toBe("false");

    await fireEvent.click(branchTrigger);
    expect(branchTrigger.getAttribute("aria-expanded")).toBe("true");
    const menu = screen.getByTestId("project-page-branch-menu");
    const options = within(menu).getAllByRole("menuitemradio");
    expect(options.map((o) => o.textContent?.trim())).toEqual([
      "main",
      "feature/ui",
    ]);
    expect(options[0].getAttribute("aria-checked")).toBe("true");
    expect(options[0].getAttribute("data-active")).toBe("true");
    expect(options[0].className).toContain("bg-accent-subtle");
    expect(options[1].getAttribute("aria-checked")).toBe("false");
    expect(options[1].getAttribute("data-active")).toBe("false");

    const pullBtn = screen.getByTestId("project-page-pull-branch");
    expect(pullBtn.hasAttribute("disabled")).toBe(false);
    expect(pullBtn.getAttribute("data-size")).toBe("icon");
    expect(screen.getByTestId("project-page-sync-icon")).toBeTruthy();

    // Close menu, then rerender as detached HEAD (still interactive when local branches exist)
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();

    const onDetachedSwitch = vi.fn();
    await rerender({
      project: sampleProject,
      gitInfo: { is_repo: true, branch: "abc1234", is_detached: true },
      localBranches: ["main", "feature/ui"],
      pullStatus: { has_uncommitted_changes: false, uncommitted_files: [] },
      onSwitchBranch: onDetachedSwitch,
    });
    const detachedTrigger = screen.getByTestId("project-page-branch");
    expect(detachedTrigger.tagName).toBe("BUTTON");
    expect(detachedTrigger.textContent).toContain("abc1234");
    expect(detachedTrigger.textContent).toContain("(detached)");
    await fireEvent.click(detachedTrigger);
    const detachedOptions = within(
      screen.getByTestId("project-page-branch-menu"),
    ).getAllByRole("menuitemradio");
    expect(detachedOptions.map((o) => o.getAttribute("aria-checked"))).toEqual([
      "false",
      "false",
    ]);
    await fireEvent.click(detachedOptions[0]);
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();
    expect(onDetachedSwitch).toHaveBeenCalledWith(sampleProject, "main");

    // NON_REPO keeps badge non-interactive and hides pull controls
    await rerender({
      project: sampleProject,
      gitInfo: { is_repo: false, branch: null, is_detached: false },
      localBranches: [],
      pullStatus: null,
    });
    const nonRepoBadge = screen.getByTestId("project-page-branch");
    expect(nonRepoBadge.tagName).toBe("SPAN");
    expect(nonRepoBadge.getAttribute("aria-haspopup")).toBeNull();
    await fireEvent.click(nonRepoBadge);
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();
    expect(screen.queryByTestId("project-page-branch-select")).toBeNull();
    expect(screen.queryByTestId("project-page-pull-branch")).toBeNull();

    // UNAVAILABLE keeps badge non-interactive and hides pull controls
    await rerender({
      project: sampleProject,
      gitInfo: null,
      localBranches: [],
      pullStatus: null,
    });
    const unavailableBadge = screen.getByTestId("project-page-branch");
    expect(unavailableBadge.tagName).toBe("SPAN");
    expect(unavailableBadge.getAttribute("aria-haspopup")).toBeNull();
    await fireEvent.click(unavailableBadge);
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();
    expect(screen.queryByTestId("project-page-branch-select")).toBeNull();
    expect(screen.queryByTestId("project-page-pull-branch")).toBeNull();
  });

  it("switches branches from badge menu, disables controls while running, and shows error alert + keeps current branch on failure", async () => {
    let resolveSwitch!: () => void;
    const pendingSwitch = new Promise<void>((res) => {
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
        pullStatus: {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 1,
        },
        onRefreshGitState,
        onSwitchBranch,
      },
    });

    expect(onRefreshGitState).toHaveBeenCalledTimes(1);
    expect(onRefreshGitState).toHaveBeenCalledWith(sampleProject);

    const branchTrigger = screen.getByTestId("project-page-branch");
    const pullBtn = screen.getByTestId("project-page-pull-branch");

    // Clicking the already active branch closes the menu without invoking onSwitchBranch
    await fireEvent.click(branchTrigger);
    await fireEvent.click(screen.getByRole("menuitemradio", { name: "main" }));
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();
    expect(onSwitchBranch).not.toHaveBeenCalled();

    // Selecting a different branch closes menu, calls onSwitchBranch, and disables controls
    await fireEvent.click(branchTrigger);
    await fireEvent.click(
      screen.getByRole("menuitemradio", { name: "feature/ui" }),
    );
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();
    expect(onSwitchBranch).toHaveBeenCalledWith(sampleProject, "feature/ui");
    expect(branchTrigger.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.hasAttribute("disabled")).toBe(true);

    resolveSwitch();
    await rerender({
      project: sampleProject,
      gitInfo: { is_repo: true, branch: "feature/ui", is_detached: false },
      localBranches: ["main", "feature/ui"],
      pullStatus: {
        has_uncommitted_changes: false,
        uncommitted_files: [],
        behind_count: 1,
      },
      onRefreshGitState,
      onSwitchBranch,
    });

    expect(branchTrigger.hasAttribute("disabled")).toBe(false);
    expect(pullBtn.hasAttribute("disabled")).toBe(false);
    expect(branchTrigger.textContent?.trim()).toBe("feature/ui");

    // Failed branch switch shows error alert and keeps current branch label
    await fireEvent.click(branchTrigger);
    await fireEvent.click(screen.getByRole("menuitemradio", { name: "main" }));
    const errAlert = await screen.findByTestId("project-git-error");
    expect(errAlert.textContent).toContain(
      "Local changes would be overwritten",
    );
    expect(branchTrigger.textContent?.trim()).toBe("feature/ui");
  });

  it("closes the branch list on Escape and outside click, and disables trigger when projectId or branches are missing", async () => {
    const { rerender } = render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        localBranches: ["main", "feature/ui"],
        pullStatus: { has_uncommitted_changes: false, uncommitted_files: [] },
      },
    });

    const branchTrigger = screen.getByTestId("project-page-branch");

    // Closes on Escape and restores focus
    await fireEvent.click(branchTrigger);
    expect(screen.getByTestId("project-page-branch-menu")).toBeTruthy();
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();
    expect(document.activeElement).toBe(branchTrigger);

    // Closes on outside click
    await fireEvent.click(branchTrigger);
    expect(screen.getByTestId("project-page-branch-menu")).toBeTruthy();
    await fireEvent.click(document.body);
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();

    // Disabled when projectId is missing
    await rerender({
      project: { ...sampleProject, id: null } as unknown as Project,
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      localBranches: ["main", "feature/ui"],
      pullStatus: null,
    });
    expect(
      screen.getByTestId("project-page-branch").hasAttribute("disabled"),
    ).toBe(true);

    // Disabled when no local branches exist (detached HEAD with empty localBranches)
    await rerender({
      project: sampleProject,
      gitInfo: { is_repo: true, branch: "abc1234", is_detached: true },
      localBranches: [],
      pullStatus: null,
    });
    const emptyBranchTrigger = screen.getByTestId("project-page-branch");
    expect(emptyBranchTrigger.hasAttribute("disabled")).toBe(true);
    await fireEvent.click(emptyBranchTrigger);
    expect(screen.queryByTestId("project-page-branch-menu")).toBeNull();
  });

  it("syncs updates when behind origin, disables controls while pulling, and shows error alert on failure", async () => {
    let resolvePull!: (value: string) => void;
    const pendingPull = new Promise<string>((res) => {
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
        pullStatus: {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 3,
          sync_error_kind: null,
          sync_error: null,
        },
        onPullBranch,
      },
    });

    const branchTrigger = screen.getByTestId("project-page-branch");
    const pullBtn = screen.getByTestId("project-page-pull-branch");
    const wrapper = screen.getByTestId("project-page-pull-wrapper");
    const syncIcon = screen.getByTestId("project-page-sync-icon");

    expect(pullBtn.hasAttribute("disabled")).toBe(false);
    await fireEvent.mouseEnter(wrapper);
    expect(screen.getByRole("tooltip").textContent).toContain(
      "3 commits behind origin",
    );
    await fireEvent.mouseLeave(wrapper);

    await fireEvent.click(pullBtn);
    expect(onPullBranch).toHaveBeenCalledWith(sampleProject);
    expect(branchTrigger.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.hasAttribute("disabled")).toBe(true);
    expect(syncIcon.getAttribute("class")).toContain("animate-spin");

    resolvePull("Already up to date.");
    await vi.waitFor(() => {
      expect(pullBtn.hasAttribute("disabled")).toBe(false);
    });
    expect(branchTrigger.hasAttribute("disabled")).toBe(false);
    expect(syncIcon.getAttribute("class")).not.toContain("animate-spin");

    await fireEvent.click(pullBtn);
    const errAlert = await screen.findByTestId("project-git-error");
    expect(errAlert.textContent).toContain("No tracking information");
  });

  it("disables sync button with up-to-date tooltip when local branch matches origin (0 behind)", async () => {
    const onPullBranch = vi.fn();

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        localBranches: ["main"],
        pullStatus: {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 0,
          sync_error_kind: null,
          sync_error: null,
        },
        onPullBranch,
      },
    });

    const pullBtn = screen.getByTestId("project-page-pull-branch");
    expect(pullBtn.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.getAttribute("data-variant")).toBe("secondary");

    await fireEvent.click(pullBtn);
    expect(onPullBranch).not.toHaveBeenCalled();

    await fireEvent.mouseEnter(screen.getByTestId("project-page-pull-wrapper"));
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.getAttribute("data-testid")).toBe(
      "project-page-sync-tooltip",
    );
    expect(tooltip.getAttribute("data-variant")).toBe("default");
    expect(tooltip.textContent).toContain("up to date");
  });

  it("disables sync button with red danger styling and clear tooltip on detached HEAD, missing upstream, and fetch error", async () => {
    const onPullBranch = vi.fn();
    const { rerender } = render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "abc1234", is_detached: true },
        localBranches: ["main"],
        pullStatus: {
          has_uncommitted_changes: false,
          uncommitted_files: [],
          behind_count: 0,
          sync_error_kind: "detached_head",
          sync_error:
            "HEAD is detached. Switch to a local branch to sync with origin.",
        },
        onPullBranch,
      },
    });

    const pullBtn = screen.getByTestId("project-page-pull-branch");
    const wrapper = screen.getByTestId("project-page-pull-wrapper");
    expect(pullBtn.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.getAttribute("data-variant")).toBe("danger");

    await fireEvent.mouseEnter(wrapper);
    let tooltip = screen.getByRole("tooltip");
    expect(tooltip.getAttribute("data-variant")).toBe("danger");
    expect(tooltip.textContent).toContain("HEAD is detached");
    await fireEvent.mouseLeave(wrapper);

    await rerender({
      project: sampleProject,
      gitInfo: { is_repo: true, branch: "feat/local", is_detached: false },
      localBranches: ["main", "feat/local"],
      pullStatus: {
        has_uncommitted_changes: false,
        uncommitted_files: [],
        behind_count: 0,
        sync_error_kind: "missing_upstream",
        sync_error: "Branch 'feat/local' has no upstream tracking branch.",
      },
      onPullBranch,
    });
    expect(pullBtn.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.getAttribute("data-variant")).toBe("danger");
    await fireEvent.mouseEnter(wrapper);
    tooltip = screen.getByRole("tooltip");
    expect(tooltip.getAttribute("data-variant")).toBe("danger");
    expect(tooltip.textContent).toContain("no upstream tracking branch");
    await fireEvent.mouseLeave(wrapper);

    await rerender({
      project: sampleProject,
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      localBranches: ["main"],
      pullStatus: {
        has_uncommitted_changes: false,
        uncommitted_files: [],
        behind_count: 0,
        sync_error_kind: "fetch_error",
        sync_error: "Failed to fetch from 'origin': Could not resolve host",
      },
      onPullBranch,
    });
    expect(pullBtn.hasAttribute("disabled")).toBe(true);
    expect(pullBtn.getAttribute("data-variant")).toBe("danger");
    await fireEvent.mouseEnter(wrapper);
    tooltip = screen.getByRole("tooltip");
    expect(tooltip.getAttribute("data-variant")).toBe("danger");
    expect(tooltip.textContent).toContain("Failed to fetch from 'origin'");
    expect(onPullBranch).not.toHaveBeenCalled();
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
          behind_count: 2,
          sync_error_kind: null,
          sync_error: null,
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
      "project-page-sync-tooltip",
    );
    expect(tooltip.getAttribute("data-variant")).toBe("warning");
    expect(pullBtn.getAttribute("aria-describedby")).toBe(tooltip.id);
    expect(tooltip.textContent).toContain("Uncommitted changes");
    expect(tooltip.textContent).toContain("README.md");
  });

  it("opens + menu with Terminal and project-filtered Issue submenu and opens New Spec tab on New spec click", async () => {
    const terminalsStore = createTerminalsStore();
    const githubProject: Project = {
      ...sampleProject,
      id: 99,
      name: "no-specs-proj",
      path: "/Users/dev/Projects/no-specs-proj",
      issue_source: "github",
    };

    render(ProjectPage, {
      props: {
        project: githubProject,
        gitInfo: null,
        issueSpecs: sampleSpecs,
        githubAccounts: [makeGithubAccount()],
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    await fireEvent.click(screen.getByTestId("project-new-tab-trigger"));
    expect(screen.getByRole("menuitem", { name: "Terminal" })).toBeTruthy();
    const issueMenuItem = screen.getByRole("menuitem", { name: /Issue/ });
    await fireEvent.click(issueMenuItem);

    const submenu = screen.getByTestId("project-new-tab-issue-submenu");
    expect(
      within(submenu).queryByRole("menuitem", { name: "Backend Story Spec" }),
    ).toBeNull();
    expect(
      within(submenu).queryByRole("menuitem", { name: "Other Project Spec" }),
    ).toBeNull();

    const newSpecItem = within(submenu).getByRole("menuitem", {
      name: "New spec",
    });
    await fireEvent.click(newSpecItem);

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    const newSpecTab = within(tablist).getByRole("tab", { name: "New Spec" });
    expect(newSpecTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("project-page")).toBeTruthy();

    const panel = screen.getByTestId("project-new-spec-panel");
    expect(panel.classList.contains("hidden")).toBe(false);
    expect(within(panel).getByLabelText("Spec Title")).toBeTruthy();
    expect(within(panel).queryByLabelText("KlingKrunk Project")).toBeNull();
    expect(within(panel).queryByText("Issue Hosting")).toBeNull();
    expect(within(panel).queryByLabelText(/GitHub Repository/)).toBeNull();

    await waitFor(() => {
      expect(mockDetectProjectGithubRepo).toHaveBeenCalledWith(
        githubProject.path,
      );
    });
  });

  it("switches away from New Spec tab preserving edits, closes via Cancel or tab close, and handles validation/save errors and success redirect", async () => {
    const terminalsStore = createTerminalsStore();
    const githubProject: Project = {
      ...sampleProject,
      id: 42,
      name: "web-app",
      path: "/Users/dev/Projects/web-app",
      issue_source: "github",
    };
    const onCreateIssueSpec = vi
      .fn()
      .mockRejectedValueOnce(new Error("Spec creation failed"))
      .mockResolvedValueOnce({
        id: 500,
        title: "Frontend Bug Spec",
        project_id: 42,
        issue_hosting: "github",
        github_repo: "acme/web-app",
        agent_id: "claude",
      });

    mockDetectProjectGithubRepo.mockResolvedValue(["acme", "web-app"]);

    render(ProjectPage, {
      props: {
        project: githubProject,
        gitInfo: null,
        issueSpecs: [],
        githubAccounts: [makeGithubAccount()],
        onCreateIssueSpec,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    // Open New Spec tab
    await fireEvent.click(screen.getByTestId("project-new-tab-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: /Issue/ }));
    await fireEvent.click(screen.getByRole("menuitem", { name: "New spec" }));

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    const panel = screen.getByTestId("project-new-spec-panel");

    // Validation error keeps tab open and shows alert
    await fireEvent.click(
      within(panel).getByRole("button", { name: "Create Spec" }),
    );
    expect(within(panel).getByRole("alert").textContent).toContain(
      "Please enter a spec title.",
    );
    expect(onCreateIssueSpec).not.toHaveBeenCalled();

    // Fill title and switch away to Overview and back -> input preserved
    await fireEvent.input(within(panel).getByLabelText("Spec Title"), {
      target: { value: "Frontend Bug Spec" },
    });
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Overview" }),
    );
    expect(panel.classList.contains("hidden")).toBe(true);
    expect(screen.getByTestId("project-overview-panel")).toBeTruthy();

    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "New Spec" }),
    );
    expect(panel.classList.contains("hidden")).toBe(false);
    expect(
      (within(panel).getByLabelText("Spec Title") as HTMLInputElement).value,
    ).toBe("Frontend Bug Spec");

    // Rejection from onCreateIssueSpec shows alert and keeps tab open
    await waitFor(() => {
      expect(mockDetectProjectGithubRepo).toHaveBeenCalledWith(
        githubProject.path,
      );
    });
    await fireEvent.click(
      within(panel).getByRole("button", { name: "Create Spec" }),
    );
    await waitFor(() => {
      expect(within(panel).getByRole("alert").textContent).toContain(
        "Spec creation failed",
      );
    });
    expect(within(tablist).getByRole("tab", { name: "New Spec" })).toBeTruthy();

    // Retry -> submits hydrated fields, closes tab, and selects Specs tab
    await fireEvent.click(
      within(panel).getByRole("button", { name: "Create Spec" }),
    );
    await waitFor(() => {
      expect(onCreateIssueSpec).toHaveBeenLastCalledWith(
        expect.objectContaining({
          title: "Frontend Bug Spec",
          project_id: 42,
          issue_hosting: "github",
          github_repo: "acme/web-app",
        }),
      );
    });
    await waitFor(() => {
      expect(
        within(tablist).queryByRole("tab", { name: "New Spec" }),
      ).toBeNull();
    });
    expect(
      within(tablist)
        .getByRole("tab", { name: "Specs" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.getByTestId("project-specs-panel")).toBeTruthy();

    // Reopen and close via Cancel, then reopen and close via tab close button
    await fireEvent.click(screen.getByTestId("project-new-tab-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: /Issue/ }));
    await fireEvent.click(screen.getByRole("menuitem", { name: "New spec" }));
    const reopenedPanel = screen.getByTestId("project-new-spec-panel");
    await fireEvent.click(
      within(reopenedPanel).getByRole("button", { name: "Cancel" }),
    );
    expect(within(tablist).queryByRole("tab", { name: "New Spec" })).toBeNull();

    await fireEvent.click(screen.getByTestId("project-new-tab-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: /Issue/ }));
    await fireEvent.click(screen.getByRole("menuitem", { name: "New spec" }));
    await fireEvent.click(
      within(tablist).getByRole("button", { name: "Close New Spec tab" }),
    );
    expect(within(tablist).queryByRole("tab", { name: "New Spec" })).toBeNull();
  });

  it("opens multiple issue spec tabs with independent draft state, creates issues via shared callback, and cancels generation on close", async () => {
    let resolvePendingDraft!: (value: {
      title: string;
      description: string;
    }) => void;
    mockGenerateIssueDraft
      .mockResolvedValueOnce({
        title: "Draft: Rate limit login",
        description: "Rate limit description",
      })
      .mockImplementationOnce(
        () =>
          new Promise<{ title: string; description: string }>((resolve) => {
            resolvePendingDraft = resolve;
          }),
      );
    mockCreateAtlassianIssue.mockResolvedValue({
      key: "ENG-202",
      id: "202",
      summary: "Draft: Rate limit login",
      url: "https://acme.atlassian.net/browse/ENG-202",
    });

    const onIssueCreated = vi.fn();
    const terminalsStore = createTerminalsStore();

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        issueSpecs: sampleSpecs,
        connectorStatus: { status: "connected", has_jira_write_scope: true },
        githubAccounts: [makeGithubAccount()],
        onIssueCreated,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    // Open Issue submenu -> confirm only project 1 specs appear (not Other Project Spec)
    await fireEvent.click(screen.getByTestId("project-new-tab-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: /Issue/ }));
    const submenu = screen.getByTestId("project-new-tab-issue-submenu");
    expect(
      within(submenu).queryByRole("menuitem", { name: "Other Project Spec" }),
    ).toBeNull();

    // Open first issue spec tab: Backend Story Spec
    await fireEvent.click(
      within(submenu).getByRole("menuitem", { name: "Backend Story Spec" }),
    );

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    const firstIssueTab = within(tablist).getByRole("tab", {
      name: "Backend Story Spec",
    });
    expect(firstIssueTab.getAttribute("aria-selected")).toBe("true");

    const panels = screen.getAllByTestId("project-issue-spec-panel");
    expect(panels).toHaveLength(1);
    const firstPanel = panels[0];
    expect(firstPanel.querySelector("header")).toBeNull();
    expect(
      within(firstPanel).queryByRole("heading", {
        level: 2,
        name: "Backend Story Spec",
      }),
    ).toBeNull();
    expect(
      within(firstPanel).queryByRole("button", { name: "Edit" }),
    ).toBeNull();
    expect(
      within(firstPanel).queryByRole("button", { name: "Delete" }),
    ).toBeNull();
    await fireEvent.input(
      within(firstPanel).getByLabelText("Describe the task"),
      {
        target: { value: "Rate limit login" },
      },
    );
    await fireEvent.click(
      within(firstPanel).getByRole("button", { name: "Generate Draft" }),
    );
    await waitFor(() => {
      expect(
        within(firstPanel).getByTestId("draft-title").textContent.trim(),
      ).toBe("Draft: Rate limit login");
    });

    // Open second issue spec tab: GitHub Bug Spec
    await fireEvent.click(screen.getByTestId("project-new-tab-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: /Issue/ }));
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "GitHub Bug Spec" }),
    );

    const allPanels = screen.getAllByTestId("project-issue-spec-panel");
    expect(allPanels).toHaveLength(2);
    const secondPanel = allPanels[1];
    expect(firstPanel.classList.contains("hidden")).toBe(true);
    expect(secondPanel.classList.contains("hidden")).toBe(false);

    // Start draft generation in second tab (left in flight)
    await fireEvent.input(
      within(secondPanel).getByLabelText("Describe the task"),
      {
        target: { value: "Fix crash on empty submit" },
      },
    );
    await fireEvent.click(
      within(secondPanel).getByRole("button", { name: "Generate Draft" }),
    );
    expect(mockGenerateIssueDraft).toHaveBeenCalledTimes(2);
    const secondReqId = mockGenerateIssueDraft.mock.calls[1][0].requestId;

    // Switch back to first tab -> draft state is intact
    await fireEvent.click(firstIssueTab);
    expect(firstPanel.classList.contains("hidden")).toBe(false);
    expect(secondPanel.classList.contains("hidden")).toBe(true);
    expect(
      within(firstPanel).getByTestId("draft-title").textContent.trim(),
    ).toBe("Draft: Rate limit login");

    // Approve and create issue from first tab -> uses same onIssueCreated flow,
    // closes the spec tab, and redirects to Issues tab for Jira projects
    await fireEvent.click(
      within(firstPanel).getByRole("button", {
        name: "Approve & Create Issue",
      }),
    );
    await waitFor(() => {
      expect(onIssueCreated).toHaveBeenCalledWith(
        expect.objectContaining({
          hosting: "jira",
          key: "ENG-202",
          projectId: 1,
        }),
      );
    });
    expect(
      within(tablist).queryByRole("tab", { name: "Backend Story Spec" }),
    ).toBeNull();
    expect(screen.getByTestId("project-issues-panel")).toBeTruthy();

    // Close second tab while generation is active -> cancels active draft generation and removes tab
    await fireEvent.click(
      within(tablist).getByRole("button", {
        name: "Close GitHub Bug Spec tab",
      }),
    );
    await waitFor(() => {
      expect(mockCancelIssueDraft).toHaveBeenCalledWith(secondReqId);
    });
    expect(
      within(tablist).queryByRole("tab", { name: "GitHub Bug Spec" }),
    ).toBeNull();
    expect(screen.queryAllByTestId("project-issue-spec-panel")).toHaveLength(0);

    resolvePendingDraft?.({ title: "Late", description: "Late" });
  });

  it("preserves spec tab draft state across ProjectPage unmount/remount and redirects to Issues tab for GitHub projects", async () => {
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Draft: Fix mobile header",
      description: "Repro steps",
    });
    mockCreateGithubIssue.mockResolvedValue({
      number: 88,
      key: "#88",
      repo: "acme/klingkrunk",
      title: "Draft: Fix mobile header",
      url: "https://github.com/acme/klingkrunk/issues/88",
    });

    const githubProject: Project = { ...sampleProject, issue_source: "github" };
    const terminalsStore = createTerminalsStore();
    const tab = terminalsStore.openProjectIssueTab(
      githubProject,
      sampleSpecs[1],
    )!;
    expect(tab).toBeTruthy();
    const onIssueCreated = vi.fn();

    const firstRender = render(ProjectPage, {
      props: {
        project: githubProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        issueSpecs: sampleSpecs,
        githubAccounts: [makeGithubAccount()],
        onIssueCreated,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const panel = screen.getByTestId("project-issue-spec-panel");
    await fireEvent.input(within(panel).getByLabelText("Describe the task"), {
      target: { value: "Fix mobile header" },
    });
    await fireEvent.click(
      within(panel).getByRole("button", { name: "Generate Draft" }),
    );
    await waitFor(() => {
      expect(within(panel).getByTestId("draft-title").textContent?.trim()).toBe(
        "Draft: Fix mobile header",
      );
    });

    // Unmount ProjectPage (simulates navigating away), then remount
    firstRender.unmount();

    render(ProjectPage, {
      props: {
        project: githubProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        issueSpecs: sampleSpecs,
        githubAccounts: [makeGithubAccount()],
        onIssueCreated,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const restoredPanel = screen.getByTestId("project-issue-spec-panel");
    expect(
      within(restoredPanel).getByTestId("draft-title").textContent?.trim(),
    ).toBe("Draft: Fix mobile header");

    // Approving and creating issue closes the tab and redirects to Issues tab
    await fireEvent.click(
      within(restoredPanel).getByRole("button", {
        name: "Approve & Create Issue",
      }),
    );
    await waitFor(() => {
      expect(onIssueCreated).toHaveBeenCalledWith(
        expect.objectContaining({
          hosting: "github",
          key: "#88",
          projectId: 1,
        }),
      );
    });
    expect(terminalsStore.getIssueTabDraft(tab.id)).toBeNull();
    expect(terminalsStore.getProjectActiveTabId(githubProject.id)).toBe(
      PROJECT_ISSUES_TAB_ID,
    );
    expect(screen.getByTestId("project-issues-panel")).toBeTruthy();
  });

  it("refreshes ProjectIssuesTab and displays newly created GitHub issue after creation redirect even when search indexing lags", async () => {
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Draft: Add issue refresh",
      description: "Repro steps",
    });
    mockCreateGithubIssue.mockResolvedValue({
      number: 88,
      key: "#88",
      repo: "acme/klingkrunk",
      title: "Draft: Add issue refresh",
      url: "https://github.com/acme/klingkrunk/issues/88",
    });

    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn().mockResolvedValue([
      {
        key: "#42",
        number: 42,
        repo: "acme/klingkrunk",
        summary: "Existing issue",
        status: "open",
        priority: null,
        issue_type: null,
        assignee: null,
        labels: [],
        updated: null,
        url: "https://github.com/acme/klingkrunk/issues/42",
      },
    ]);

    const githubProject: Project = { ...sampleProject, issue_source: "github" };
    const terminalsStore = createTerminalsStore({
      getProjectById: () => githubProject,
    });
    terminalsStore.selectProjectTab(githubProject.id, PROJECT_ISSUES_TAB_ID);

    render(ProjectPage, {
      props: {
        project: githubProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        issueSpecs: sampleSpecs,
        githubAccounts: [makeGithubAccount()],
        detectGithubRepo,
        loadGithubIssues,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const initialRows = await screen.findAllByTestId("project-issue-item");
    expect(initialRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "#42",
    ]);
    expect(loadGithubIssues).toHaveBeenCalledTimes(1);

    // Open GitHub Bug Spec tab, generate draft, and create issue #88
    await fireEvent.click(screen.getByTestId("project-new-tab-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: /Issue/ }));
    await fireEvent.click(
      screen.getByRole("menuitem", { name: "GitHub Bug Spec" }),
    );

    const specPanel = screen.getByTestId("project-issue-spec-panel");
    await fireEvent.input(
      within(specPanel).getByLabelText("Describe the task"),
      {
        target: { value: "Add issue refresh" },
      },
    );
    await fireEvent.click(
      within(specPanel).getByRole("button", { name: "Generate Draft" }),
    );
    await waitFor(() => {
      expect(
        within(specPanel).getByTestId("draft-title").textContent.trim(),
      ).toBe("Draft: Add issue refresh");
    });

    await fireEvent.click(
      within(specPanel).getByRole("button", {
        name: "Approve & Create Issue",
      }),
    );

    await waitFor(() => {
      expect(loadGithubIssues).toHaveBeenCalledTimes(2);
    });
    expect(terminalsStore.getProjectActiveTabId(githubProject.id)).toBe(
      PROJECT_ISSUES_TAB_ID,
    );
    const refreshedRows = await screen.findAllByTestId("project-issue-item");
    expect(refreshedRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "#88",
      "#42",
    ]);
  });

  it("refreshes already-mounted Jira ProjectIssuesTab with same desiredIssuesKey when issue creation completes and shows new issue despite indexing lag", async () => {
    mockGenerateIssueDraft.mockResolvedValue({
      title: "Draft: Rate limit login",
      description: "Details",
    });
    mockCreateAtlassianIssue.mockResolvedValue({
      key: "ENG-202",
      id: "202",
      summary: "Draft: Rate limit login",
      url: "https://acme.atlassian.net/browse/ENG-202",
    });

    const loadJiraIssues = vi.fn().mockResolvedValue([
      {
        key: "SF-101",
        summary: "Existing Jira issue",
        status: "To Do",
        url: "https://acme.atlassian.net/browse/SF-101",
      },
    ]);

    const jiraProject: Project = {
      ...sampleProject,
      issue_source: "jira",
      jira_jql: "project = ENG",
    };
    const terminalsStore = createTerminalsStore({
      getProjectById: () => jiraProject,
    });
    const tab = terminalsStore.openProjectIssueTab(
      jiraProject,
      sampleSpecs[0],
    )!;
    expect(tab).toBeTruthy();
    terminalsStore.updateIssueTabDraft(tab.id, {
      userDescription: "Rate limit login",
      draft: { title: "Draft: Rate limit login", description: "Details" },
      draftTitle: "Draft: Rate limit login",
      draftDescription: "Details",
    });
    // Switch to Issues tab so ProjectIssuesTab is already mounted with desiredIssuesKey loaded
    terminalsStore.selectProjectTab(jiraProject.id, PROJECT_ISSUES_TAB_ID);

    render(ProjectPage, {
      props: {
        project: jiraProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        issueSpecs: sampleSpecs,
        connectorStatus: {
          status: "connected",
          tenant_id: "cloud-1",
          has_jira_write_scope: true,
        },
        loadJiraIssues,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const initialRows = await screen.findAllByTestId("project-issue-item");
    expect(initialRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "SF-101",
    ]);
    expect(loadJiraIssues).toHaveBeenCalledTimes(1);

    // Complete issue creation while Issues tab is already mounted with identical desiredIssuesKey
    await terminalsStore.approveIssueTabDraft({
      tabId: tab.id,
      spec: sampleSpecs[0],
      project: jiraProject,
    });

    await waitFor(() => {
      expect(loadJiraIssues).toHaveBeenCalledTimes(2);
    });
    const refreshedRows = await screen.findAllByTestId("project-issue-item");
    expect(refreshedRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "ENG-202",
      "SF-101",
    ]);
  });

  it("keeps issue spec tab open when spec deletion fails and closes it when deletion succeeds", async () => {
    const onDeleteIssueSpec = vi
      .fn()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const terminalsStore = createTerminalsStore();
    terminalsStore.openProjectIssueTab(sampleProject, sampleSpecs[0]);

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        issueSpecs: sampleSpecs,
        onDeleteIssueSpec,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    const panel = screen.getByTestId("project-issue-spec-panel");
    expect(panel.querySelector("header")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Delete" })).toBeNull();

    // Failed delete via Specs tab keeps the open issue spec tab
    await fireEvent.click(within(tablist).getByRole("tab", { name: "Specs" }));
    const specsPanel = screen.getByTestId("project-specs-panel");
    const item = within(specsPanel).getAllByTestId("project-spec-item")[0];
    await fireEvent.click(
      within(item).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(
      within(item).getByRole("menuitem", { name: "Delete" }),
    );
    await fireEvent.click(screen.getByTestId("project-spec-delete-confirm"));
    await waitFor(() => {
      expect(onDeleteIssueSpec).toHaveBeenCalledTimes(1);
    });
    expect(
      within(tablist).getByRole("tab", { name: "Backend Story Spec" }),
    ).toBeTruthy();

    // Successful delete via Specs tab removes the open issue spec tab
    const itemAfter = within(
      screen.getByTestId("project-specs-panel"),
    ).getAllByTestId("project-spec-item")[0];
    await fireEvent.click(
      within(itemAfter).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(
      within(itemAfter).getByRole("menuitem", { name: "Delete" }),
    );
    await fireEvent.click(screen.getByTestId("project-spec-delete-confirm"));
    await waitFor(() => {
      expect(
        within(tablist).queryByRole("tab", { name: "Backend Story Spec" }),
      ).toBeNull();
    });
  });

  it("renders Settings tab with GitHub and Slack selectors, persists assignments, and shows connector error alerts on failure", async () => {
    let resolveGh!: (value: { ok: boolean }) => void;
    const pendingGh = new Promise<{ ok: boolean }>((res) => {
      resolveGh = res;
    });
    const onAssignGithubAccount = vi
      .fn()
      .mockReturnValueOnce(pendingGh)
      .mockResolvedValueOnce({ ok: false, error: "GitHub account disabled" });
    const onAssignSlackAccount = vi
      .fn()
      .mockResolvedValueOnce({ ok: true })
      .mockRejectedValueOnce(new Error("Slack workspace missing"));

    const githubAccounts = [
      makeGithubAccount({ id: "gh-1", account_name: "octocat" }),
      makeGithubAccount({ id: "gh-2", account_name: "alice" }),
    ];
    const slackAccounts = [
      makeSlackAccount({
        id: "sl-1",
        workspace_name: "Acme",
        account_name: "ada",
      }),
      makeSlackAccount({
        id: "sl-2",
        workspace_name: "Platform",
        account_name: null,
      }),
    ];

    const { rerender } = render(ProjectPage, {
      props: {
        project: {
          ...sampleProject,
          github_connector_id: "gh-1",
          slack_connector_id: "sl-1",
        },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        githubAccounts,
        slackAccounts,
        onAssignGithubAccount,
        onAssignSlackAccount,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Settings" }),
    );

    const panel = screen.getByTestId("project-settings-panel");
    const ghSelect = within(panel).getByLabelText(
      "GitHub Account",
    ) as HTMLSelectElement;
    const slSelect = within(panel).getByLabelText(
      "Slack Workspace",
    ) as HTMLSelectElement;
    expect(ghSelect.value).toBe("gh-1");
    expect(slSelect.value).toBe("sl-1");

    await fireEvent.change(ghSelect, { target: { value: "gh-2" } });
    expect(onAssignGithubAccount).toHaveBeenCalledWith(
      sampleProject.id,
      "gh-2",
    );
    expect(ghSelect.hasAttribute("disabled")).toBe(true);

    resolveGh({ ok: true });
    await rerender({
      project: {
        ...sampleProject,
        github_connector_id: "gh-2",
        slack_connector_id: "sl-1",
      },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      githubAccounts,
      slackAccounts,
      onAssignGithubAccount,
      onAssignSlackAccount,
    });
    expect(ghSelect.hasAttribute("disabled")).toBe(false);
    expect(ghSelect.value).toBe("gh-2");

    // Store-style { ok: false, error } failure shows alert and reverts select
    await fireEvent.change(ghSelect, { target: { value: "" } });
    const ghErr = await within(panel).findByTestId(
      "project-settings-connector-error",
    );
    expect(ghErr.textContent).toContain("GitHub account disabled");
    expect(ghSelect.value).toBe("gh-2");

    // Slack success clears error, then rejected promise shows alert and reverts
    await fireEvent.change(slSelect, { target: { value: "sl-2" } });
    expect(onAssignSlackAccount).toHaveBeenCalledWith(sampleProject.id, "sl-2");
    await rerender({
      project: {
        ...sampleProject,
        github_connector_id: "gh-2",
        slack_connector_id: "sl-2",
      },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      githubAccounts,
      slackAccounts,
      onAssignGithubAccount,
      onAssignSlackAccount,
    });
    expect(
      within(panel).queryByTestId("project-settings-connector-error"),
    ).toBeNull();

    await fireEvent.change(slSelect, { target: { value: "" } });
    const slErr = await within(panel).findByTestId(
      "project-settings-connector-error",
    );
    expect(slErr.textContent).toContain("Slack workspace missing");
    expect(slSelect.value).toBe("sl-2");
  });

  it("shows connector settings links in Settings tab when no GitHub or Slack accounts exist", async () => {
    const onOpenSettings = vi.fn();

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: null,
        githubAccounts: [],
        slackAccounts: [],
        onOpenSettings,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Settings" }),
    );

    const panel = screen.getByTestId("project-settings-panel");
    expect(within(panel).queryByLabelText("GitHub Account")).toBeNull();
    expect(within(panel).queryByLabelText("Slack Workspace")).toBeNull();
    expect(within(panel).getByLabelText("Issue source")).toBeTruthy();

    await fireEvent.click(
      within(panel).getByRole("button", {
        name: "Connect a GitHub account in Settings",
      }),
    );
    await fireEvent.click(
      within(panel).getByRole("button", {
        name: "Connect a Slack workspace in Settings",
      }),
    );
    expect(onOpenSettings).toHaveBeenCalledTimes(2);
  });

  it("opens header ActionMenu with danger Delete item, deletes project, and shows alert on failure", async () => {
    const onDeleteProject = vi
      .fn()
      .mockResolvedValueOnce({
        ok: false,
        error: "Cannot remove project while 1 task(s) still reference it.",
      })
      .mockResolvedValueOnce({ ok: true });

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onDeleteProject,
      },
    });

    const header = screen.getByRole("banner");
    await fireEvent.click(
      within(header).getByTestId("project-actions-trigger"),
    );

    const menu = within(header).getByTestId("project-actions-menu");
    const deleteItem = within(menu).getByRole("menuitem", { name: "Delete" });
    expect(deleteItem.className).toContain("text-status-danger-text");

    await fireEvent.click(deleteItem);
    expect(onDeleteProject).toHaveBeenCalledWith(sampleProject.id);

    const errorAlert = await within(header).findByTestId(
      "project-delete-error",
    );
    expect(errorAlert.textContent).toContain(
      "Cannot remove project while 1 task(s) still reference it.",
    );

    await fireEvent.click(
      within(header).getByTestId("project-actions-trigger"),
    );
    await fireEvent.click(
      within(header).getByRole("menuitem", { name: "Delete" }),
    );
    expect(onDeleteProject).toHaveBeenCalledTimes(2);
    expect(within(header).queryByTestId("project-delete-error")).toBeNull();
  });

  it("ignores stale connector and delete errors after switching to another project", async () => {
    let rejectDelete!: (err: unknown) => void;
    const pendingDelete = new Promise((_, rej) => {
      rejectDelete = rej;
    });
    const onDeleteProject = vi.fn().mockReturnValueOnce(pendingDelete);

    const { rerender } = render(ProjectPage, {
      props: {
        project: { ...sampleProject, id: 1 },
        gitInfo: null,
        onDeleteProject,
      },
    });

    await fireEvent.click(screen.getByTestId("project-actions-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: "Delete" }));

    await rerender({
      project: { ...sampleProject, id: 2, name: "other-project" },
      gitInfo: null,
      onDeleteProject,
    });

    rejectDelete(new Error("Stale project 1 delete error"));
    await Promise.resolve();
    await Promise.resolve();
    expect(screen.queryByTestId("project-delete-error")).toBeNull();
  });

  it("shows Issues tab for both Jira and GitHub projects and switches loaded issues cleanly", async () => {
    const terminalsStore = createTerminalsStore();
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async () => []);
    const loadJiraIssues = vi.fn(async () => []);

    const { rerender } = render(ProjectPage, {
      props: {
        project: { ...sampleProject, issue_source: "jira" },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        githubAccounts: [makeGithubAccount()],
        detectGithubRepo,
        loadGithubIssues,
        loadJiraIssues,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    const jiraIssuesTab = within(tablist).getByRole("tab", { name: "Issues" });
    expect(
      within(tablist)
        .getAllByRole("tab")
        .map((t) => t.textContent?.trim()),
    ).toEqual(["Overview", "Issues", "Specs", "Notes", "Archived", "Settings"]);
    expect(loadGithubIssues).not.toHaveBeenCalled();

    await fireEvent.click(jiraIssuesTab);
    expect(await screen.findByTestId("project-issues-panel")).toBeTruthy();
    await waitFor(() => {
      expect(loadJiraIssues).toHaveBeenCalledWith("ORDER BY updated DESC", 50);
    });
    expect(terminalsStore.getProjectActiveTabId(sampleProject.id)).toBe(
      PROJECT_ISSUES_TAB_ID,
    );

    // Switching to GitHub keeps Issues tab active and loads GitHub issues
    await rerender({
      project: { ...sampleProject, issue_source: "github" },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      connectorStatus: { status: "connected", tenant_id: "cloud-1" },
      githubAccounts: [makeGithubAccount()],
      detectGithubRepo,
      loadGithubIssues,
      loadJiraIssues,
    });

    await waitFor(() => {
      expect(loadGithubIssues).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId("project-issues-panel")).toBeTruthy();
    expect(terminalsStore.getProjectActiveTabId(sampleProject.id)).toBe(
      PROJECT_ISSUES_TAB_ID,
    );

    // Switching back to Jira reloads Jira issues
    await rerender({
      project: {
        ...sampleProject,
        issue_source: "jira",
        jira_jql: "project = SF",
      },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      connectorStatus: { status: "connected", tenant_id: "cloud-1" },
      githubAccounts: [makeGithubAccount()],
      detectGithubRepo,
      loadGithubIssues,
      loadJiraIssues,
    });
    await waitFor(() => {
      expect(loadJiraIssues).toHaveBeenLastCalledWith("project = SF", 50);
    });
  });

  it("lists open GitHub issues with clickable links, status, title, workflow actions, and Assigned to me filter", async () => {
    const onOpenTask = vi.fn();
    const onRunWorkflowForIssue = vi.fn();
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const rawIssues = [
      {
        key: "#42",
        number: 42,
        repo: "acme/klingkrunk",
        summary: "Add OAuth retry backoff",
        status: "open",
        priority: null,
        issue_type: null,
        assignee: "octocat",
        labels: ["enhancement"],
        updated: null,
        url: "https://github.com/acme/klingkrunk/issues/42",
      },
      {
        key: "#43",
        number: 43,
        repo: "acme/klingkrunk",
        summary: "Fix dark theme border token",
        status: "open",
        priority: null,
        issue_type: null,
        assignee: "alice",
        labels: ["bug"],
        updated: null,
        url: "https://github.com/acme/klingkrunk/issues/43",
      },
      {
        key: "#44",
        number: 44,
        repo: "acme/klingkrunk",
        summary: "Already closed issue",
        status: "closed",
        priority: null,
        issue_type: null,
        assignee: "octocat",
        labels: [],
        updated: null,
        url: "https://github.com/acme/klingkrunk/issues/44",
      },
    ];
    const loadGithubIssues = vi.fn(async () => rawIssues);
    const githubProject: Project = {
      ...sampleProject,
      issue_source: "github",
      github_connector_id: "gh-1",
    };

    render(ProjectPage, {
      props: {
        project: githubProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        githubAccounts: [
          makeGithubAccount({
            id: "gh-1",
            account_name: "The Octocat (@octocat)",
          }),
        ],
        tasks: [
          {
            id: 77,
            project_id: githubProject.id,
            issue_provider: "github",
            issue_repo: "acme/klingkrunk",
            issue_key: "#42",
            archived_at: null,
            updated_at: "2026-11-28T10:00:00Z",
          },
        ],
        onOpenTask,
        onRunWorkflowForIssue,
        detectGithubRepo,
        loadGithubIssues,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(within(tablist).getByRole("tab", { name: "Issues" }));

    const panel = await screen.findByTestId("project-issues-panel");
    const checkbox = within(panel).getByRole("checkbox", {
      name: "Assigned to me",
    }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);

    const rows = await within(panel).findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);
    expect(loadGithubIssues).toHaveBeenCalledWith({
      owner: "acme",
      repo: "klingkrunk",
      query: "is:open",
      connectorId: "gh-1",
      projectId: githubProject.id,
      maxResults: 100,
    });

    // Row 0 (#42) has existing workflow execution
    const link42 = within(rows[0]).getByTestId("project-issue-link");
    expect(link42.getAttribute("href")).toBe(
      "https://github.com/acme/klingkrunk/issues/42",
    );
    expect(link42.textContent).toContain("#42");
    expect(
      within(rows[0]).getByTestId("project-issue-status").textContent?.trim(),
    ).toBe("open");
    expect(
      within(rows[0]).getByTestId("project-issue-title").textContent?.trim(),
    ).toBe("Add OAuth retry backoff");
    await fireEvent.click(
      within(rows[0]).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(77);

    // Row 1 (#43) has no workflow execution
    await fireEvent.click(
      within(rows[1]).getByRole("button", { name: "Run Workflow" }),
    );
    expect(onRunWorkflowForIssue).toHaveBeenCalledWith(
      githubProject,
      rawIssues[1],
    );

    // Check Assigned to me -> filters client-side to issues assigned to current user (#42 only) without semantic search
    await fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(loadGithubIssues).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      const filteredRows = within(panel).getAllByTestId("project-issue-item");
      expect(filteredRows).toHaveLength(1);
      expect(filteredRows[0].getAttribute("data-issue-key")).toBe("#42");
    });

    // Uncheck Assigned to me -> restores full open list
    await fireEvent.click(checkbox);
    expect(loadGithubIssues).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(within(panel).getAllByTestId("project-issue-item")).toHaveLength(
        2,
      );
    });
  });

  it("renders loading, error with Retry, empty, disconnected account, and no-repo states in Issues tab", async () => {
    let resolvePending!: (
      value: Promise<GithubIssueSummary[]> | GithubIssueSummary[],
    ) => void;
    const pendingPromise = new Promise<GithubIssueSummary[]>((res) => {
      resolvePending = res;
    });
    const onOpenSettings = vi.fn();
    const detectGithubRepo = vi.fn(
      async (path: string): Promise<[string, string] | null> =>
        path === "/Users/dev/Projects/klingkrunk"
          ? ["acme", "klingkrunk"]
          : null,
    );
    const loadGithubIssues = vi
      .fn<() => Promise<GithubIssueSummary[]>>()
      .mockReturnValueOnce(pendingPromise)
      .mockResolvedValueOnce([]);

    const { rerender } = render(ProjectPage, {
      props: {
        project: { ...sampleProject, issue_source: "github" },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        githubAccounts: [],
        onOpenSettings,
        detectGithubRepo,
        loadGithubIssues,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(within(tablist).getByRole("tab", { name: "Issues" }));

    // Disconnected account state
    const disconnected = await screen.findByTestId(
      "project-issues-disconnected",
    );
    expect(disconnected.textContent).toContain("GitHub account not connected");
    await fireEvent.click(
      within(disconnected).getByRole("button", {
        name: "Open Connector Settings",
      }),
    );
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(loadGithubIssues).not.toHaveBeenCalled();

    // Connected -> loading state -> error state -> retry -> empty state
    await rerender({
      project: { ...sampleProject, issue_source: "github" },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      githubAccounts: [makeGithubAccount()],
      onOpenSettings,
      detectGithubRepo,
      loadGithubIssues,
    });

    expect(await screen.findByTestId("project-issues-loading")).toBeTruthy();
    resolvePending(Promise.reject(new Error("GitHub rate limit exceeded")));

    const errorAlert = await screen.findByTestId("project-issues-error");
    expect(errorAlert.textContent).toContain("GitHub rate limit exceeded");

    await fireEvent.click(
      within(errorAlert).getByRole("button", { name: "Retry" }),
    );
    const emptyState = await screen.findByTestId("project-issues-empty");
    expect(emptyState.textContent).toContain("No open issues");

    // No GitHub repo state when switching to project without origin remote
    await rerender({
      project: {
        ...sampleProject,
        id: 2,
        name: "local-only",
        path: "/Users/dev/Projects/local-only",
        issue_source: "github",
      },
      gitInfo: null,
      githubAccounts: [makeGithubAccount()],
      onOpenSettings,
      detectGithubRepo,
      loadGithubIssues,
    });

    await fireEvent.click(
      within(screen.getByRole("tablist", { name: "Project tabs" })).getByRole(
        "tab",
        { name: "Issues" },
      ),
    );
    expect(await screen.findByTestId("project-issues-no-repo")).toBeTruthy();
  });

  it("ignores stale GitHub issues responses after switching projects", async () => {
    let resolveFirst!: (value: GithubIssueSummary[]) => void;
    const firstIssues = new Promise<GithubIssueSummary[]>((res) => {
      resolveFirst = res;
    });
    const detectGithubRepo = vi.fn(
      async (path: string): Promise<[string, string] | null> =>
        path.endsWith("project-two")
          ? ["acme", "project-two"]
          : ["acme", "project-one"],
    );
    const loadGithubIssues = vi
      .fn<() => Promise<GithubIssueSummary[]>>()
      .mockReturnValueOnce(firstIssues)
      .mockResolvedValueOnce([
        {
          key: "#99",
          number: 99,
          repo: "acme/project-two",
          summary: "Project 2 fresh issue",
          status: "open",
          priority: null,
          issue_type: null,
          assignee: "octocat",
          labels: [],
          updated: null,
          url: "https://github.com/acme/project-two/issues/99",
        },
      ]);

    const terminalsStore = createTerminalsStore();
    terminalsStore.selectProjectTab(1, PROJECT_ISSUES_TAB_ID);
    terminalsStore.selectProjectTab(2, PROJECT_ISSUES_TAB_ID);

    const { rerender } = render(ProjectPage, {
      props: {
        project: {
          ...sampleProject,
          id: 1,
          path: "/Users/dev/Projects/project-one",
          issue_source: "github",
        },
        gitInfo: null,
        githubAccounts: [makeGithubAccount()],
        detectGithubRepo,
        loadGithubIssues,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    await waitFor(() => {
      expect(loadGithubIssues).toHaveBeenCalledTimes(1);
    });

    await rerender({
      project: {
        ...sampleProject,
        id: 2,
        name: "project-two",
        path: "/Users/dev/Projects/project-two",
        issue_source: "github",
      },
      gitInfo: null,
      githubAccounts: [makeGithubAccount()],
      detectGithubRepo,
      loadGithubIssues,
    });

    const items = await screen.findAllByTestId("project-issue-item");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-issue-key")).toBe("#99");

    resolveFirst([
      {
        key: "#1",
        number: 1,
        repo: "acme/project-one",
        summary: "Stale project 1 issue",
        status: "open",
        priority: null,
        issue_type: null,
        assignee: "octocat",
        labels: [],
        updated: null,
        url: "https://github.com/acme/project-one/issues/1",
      },
    ]);
    await Promise.resolve();
    await Promise.resolve();

    const currentItems = screen.getAllByTestId("project-issue-item");
    expect(currentItems).toHaveLength(1);
    expect(currentItems[0].getAttribute("data-issue-key")).toBe("#99");
  });

  it("auto-refetches GitHub issues when the assigned connector changes after a load error", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi
      .fn<() => Promise<GithubIssueSummary[]>>()
      .mockRejectedValueOnce(new Error("Bad credentials on gh-1"))
      .mockResolvedValueOnce([
        {
          key: "#77",
          number: 77,
          repo: "acme/klingkrunk",
          summary: "Recovered with gh-2",
          status: "open",
          priority: null,
          issue_type: null,
          assignee: "alice",
          labels: [],
          updated: null,
          url: "https://github.com/acme/klingkrunk/issues/77",
        },
      ]);

    const terminalsStore = createTerminalsStore();
    terminalsStore.selectProjectTab(sampleProject.id, PROJECT_ISSUES_TAB_ID);

    const accounts = [
      makeGithubAccount({ id: "gh-1", account_name: "octocat" }),
      makeGithubAccount({ id: "gh-2", account_name: "alice" }),
    ];

    const { rerender } = render(ProjectPage, {
      props: {
        project: {
          ...sampleProject,
          issue_source: "github",
          github_connector_id: "gh-1",
        },
        gitInfo: null,
        githubAccounts: accounts,
        detectGithubRepo,
        loadGithubIssues,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const errAlert = await screen.findByTestId("project-issues-error");
    expect(errAlert.textContent).toContain("Bad credentials on gh-1");

    await rerender({
      project: {
        ...sampleProject,
        issue_source: "github",
        github_connector_id: "gh-2",
      },
      gitInfo: null,
      githubAccounts: accounts,
      detectGithubRepo,
      loadGithubIssues,
    });

    const items = await screen.findAllByTestId("project-issue-item");
    expect(items).toHaveLength(1);
    expect(items[0].getAttribute("data-issue-key")).toBe("#77");
    expect(screen.queryByTestId("project-issues-error")).toBeNull();
  });

  it("opens New task issue tab from Specs tab options menu and closes open tabs on confirmed delete", async () => {
    const onDeleteIssueSpec = vi
      .fn()
      .mockRejectedValueOnce(new Error("Cannot delete spec"))
      .mockResolvedValueOnce(true);
    const terminalsStore = createTerminalsStore();

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        issueSpecs: sampleSpecs,
        onDeleteIssueSpec,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(within(tablist).getByRole("tab", { name: "Specs" }));

    const specsPanel = screen.getByTestId("project-specs-panel");
    const items = within(specsPanel).getAllByTestId("project-spec-item");
    expect(items).toHaveLength(2);

    // Open New task from first spec options menu -> opens issue tab
    await fireEvent.click(
      within(items[0]).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(
      within(items[0]).getByRole("menuitem", { name: "New task" }),
    );
    const issueTab = within(tablist).getByRole("tab", {
      name: "Backend Story Spec",
    });
    expect(issueTab.getAttribute("aria-selected")).toBe("true");

    // Return to Specs tab and attempt delete -> failure keeps issue tab open and shows error
    await fireEvent.click(within(tablist).getByRole("tab", { name: "Specs" }));
    const specsPanelAfter = screen.getByTestId("project-specs-panel");
    const itemAfter =
      within(specsPanelAfter).getAllByTestId("project-spec-item")[0];
    await fireEvent.click(
      within(itemAfter).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(
      within(itemAfter).getByRole("menuitem", { name: "Delete" }),
    );
    await fireEvent.click(screen.getByTestId("project-spec-delete-confirm"));

    const errorAlert = await screen.findByTestId("project-specs-error");
    expect(errorAlert.textContent).toContain("Cannot delete spec");
    expect(
      within(tablist).getByRole("tab", { name: "Backend Story Spec" }),
    ).toBeTruthy();

    // Retry delete -> success closes open issue tab for the deleted spec
    await fireEvent.click(
      within(itemAfter).getByTestId("project-spec-actions-trigger"),
    );
    await fireEvent.click(
      within(itemAfter).getByRole("menuitem", { name: "Delete" }),
    );
    await fireEvent.click(screen.getByTestId("project-spec-delete-confirm"));

    await waitFor(() => {
      expect(
        within(tablist).queryByRole("tab", { name: "Backend Story Spec" }),
      ).toBeNull();
    });
  });

  it("pulses issue spec tab icons during draft generation/regeneration, isolates multiple tabs, persists across tab switches, and clears on stop/close", async () => {
    const pendingDrafts: Array<{
      resolve: (value: { title: string; description: string }) => void;
      reject: (reason?: unknown) => void;
    }> = [];
    mockGenerateIssueDraft.mockImplementation(
      () =>
        new Promise((resolve, reject) => {
          pendingDrafts.push({ resolve, reject });
        }),
    );

    const terminalsStore = createTerminalsStore();
    render(ProjectPage, {
      props: {
        project: { ...sampleProject, issue_source: "github" },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        issueSpecs: sampleSpecs,
        connectorStatus: { status: "connected", has_jira_write_scope: true },
        githubAccounts: [makeGithubAccount()],
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    const getTabIcon = (name: string) =>
      within(within(tablist).getByRole("tab", { name })).getByTestId(
        "issue-spec-tab-icon",
      );
    const activePanel = () => {
      const panels = screen
        .getAllByTestId("project-issue-spec-panel")
        .filter((el) => !el.classList.contains("hidden"));
      expect(panels).toHaveLength(1);
      return panels[0];
    };

    // Open two issue spec tabs in the same project
    const tab1 = terminalsStore.openProjectIssueTab(
      sampleProject,
      sampleSpecs[0],
    )!;
    const tab2 = terminalsStore.openProjectIssueTab(
      sampleProject,
      sampleSpecs[1],
    )!;
    expect(tab1).toBeTruthy();
    expect(tab2).toBeTruthy();

    await waitFor(() => {
      expect(
        within(tablist).getByRole("tab", { name: "Backend Story Spec" }),
      ).toBeTruthy();
      expect(
        within(tablist).getByRole("tab", { name: "GitHub Bug Spec" }),
      ).toBeTruthy();
    });

    // Initially neither tab icon is pulsing
    expect(
      getTabIcon("Backend Story Spec").classList.contains("animate-pulse"),
    ).toBe(false);
    expect(
      getTabIcon("GitHub Bug Spec").classList.contains("animate-pulse"),
    ).toBe(false);

    // Start generation on tab1 (Backend Story Spec)
    terminalsStore.selectProjectTab(sampleProject.id, tab1.id);
    await waitFor(() => {
      expect(activePanel().getAttribute("data-tab-id")).toBe(tab1.id);
    });
    await fireEvent.input(
      within(activePanel()).getByLabelText("Describe the task"),
      {
        target: { value: "Add login rate limit" },
      },
    );
    await fireEvent.click(
      within(activePanel()).getByRole("button", { name: "Generate Draft" }),
    );

    await waitFor(() => {
      expect(
        getTabIcon("Backend Story Spec").classList.contains("animate-pulse"),
      ).toBe(true);
    });
    expect(
      getTabIcon("GitHub Bug Spec").classList.contains("animate-pulse"),
    ).toBe(false);

    // Switch to Overview and then to tab2 -> tab1 keeps pulsing while tab2 stays static
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Overview" }),
    );
    expect(
      getTabIcon("Backend Story Spec").classList.contains("animate-pulse"),
    ).toBe(true);

    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "GitHub Bug Spec" }),
    );
    expect(
      getTabIcon("Backend Story Spec").classList.contains("animate-pulse"),
    ).toBe(true);
    expect(
      getTabIcon("GitHub Bug Spec").classList.contains("animate-pulse"),
    ).toBe(false);

    // Start generation on tab2 as well -> both pulse independently
    await fireEvent.input(
      within(activePanel()).getByLabelText("Describe the task"),
      {
        target: { value: "Fix empty submit crash" },
      },
    );
    await fireEvent.click(
      within(activePanel()).getByRole("button", { name: "Generate Draft" }),
    );
    await waitFor(() => {
      expect(
        getTabIcon("GitHub Bug Spec").classList.contains("animate-pulse"),
      ).toBe(true);
    });

    // Resolve tab1 generation -> tab1 stops pulsing while tab2 keeps pulsing
    pendingDrafts[0].resolve({
      title: "Draft: Add login rate limit",
      description: "Details",
    });
    await waitFor(() => {
      expect(
        getTabIcon("Backend Story Spec").classList.contains("animate-pulse"),
      ).toBe(false);
    });
    expect(
      getTabIcon("GitHub Bug Spec").classList.contains("animate-pulse"),
    ).toBe(true);

    // Fail tab2 generation -> tab2 stops pulsing
    pendingDrafts[1].reject(new Error("Agent failed"));
    await waitFor(() => {
      expect(
        getTabIcon("GitHub Bug Spec").classList.contains("animate-pulse"),
      ).toBe(false);
    });

    // Regenerate on tab1 -> pulses again, then Cancel stops pulsing
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Backend Story Spec" }),
    );
    await fireEvent.click(
      within(activePanel()).getByRole("button", { name: "Regenerate" }),
    );
    await waitFor(() => {
      expect(
        getTabIcon("Backend Story Spec").classList.contains("animate-pulse"),
      ).toBe(true);
    });
    await fireEvent.click(
      within(activePanel()).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => {
      expect(
        getTabIcon("Backend Story Spec").classList.contains("animate-pulse"),
      ).toBe(false);
    });

    // Start generation on tab2 and close tab2 while generating -> clears state & cancels
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "GitHub Bug Spec" }),
    );
    await fireEvent.click(
      within(activePanel()).getByRole("button", { name: "Generate Draft" }),
    );
    await waitFor(() => {
      expect(
        getTabIcon("GitHub Bug Spec").classList.contains("animate-pulse"),
      ).toBe(true);
    });

    await fireEvent.click(
      within(tablist).getByRole("button", {
        name: "Close GitHub Bug Spec tab",
      }),
    );
    await waitFor(() => {
      expect(
        within(tablist).queryByRole("tab", { name: "GitHub Bug Spec" }),
      ).toBeNull();
    });
    expect(mockCancelIssueDraft).toHaveBeenCalledTimes(2);

    // Reopening the closed spec starts clean (not pulsing)
    terminalsStore.openProjectIssueTab(sampleProject, sampleSpecs[1]);
    await waitFor(() => {
      expect(
        within(tablist).getByRole("tab", { name: "GitHub Bug Spec" }),
      ).toBeTruthy();
    });
    expect(
      getTabIcon("GitHub Bug Spec").classList.contains("animate-pulse"),
    ).toBe(false);
  });

  it("configures base JQL query in ProjectSettingsTab for Jira projects only and preserves draft on error", async () => {
    const onUpdateJiraJql = vi
      .fn()
      .mockResolvedValueOnce({
        ...sampleProject,
        issue_source: "jira",
        jira_jql: "project = SF AND status != Done",
      })
      .mockRejectedValueOnce(new Error("Failed to save JQL"));

    const { rerender } = render(ProjectPage, {
      props: {
        project: {
          ...sampleProject,
          issue_source: "jira",
          jira_jql: "project = CORE",
        },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onUpdateJiraJql,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Settings" }),
    );

    const panel = screen.getByTestId("project-settings-panel");
    const jqlInput = within(panel).getByTestId(
      "project-settings-jira-jql",
    ) as HTMLInputElement;
    const saveBtn = within(panel).getByTestId("project-settings-jira-jql-save");
    expect(jqlInput.value).toBe("project = CORE");
    expect(saveBtn.hasAttribute("disabled")).toBe(true);

    await fireEvent.input(jqlInput, {
      target: { value: "  project = SF AND status != Done  " },
    });
    expect(saveBtn.hasAttribute("disabled")).toBe(false);

    await fireEvent.click(saveBtn);
    expect(onUpdateJiraJql).toHaveBeenCalledWith(
      sampleProject.id,
      "project = SF AND status != Done",
    );

    await rerender({
      project: {
        ...sampleProject,
        issue_source: "jira",
        jira_jql: "project = SF AND status != Done",
      },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      onUpdateJiraJql,
    });
    expect(jqlInput.value).toBe("project = SF AND status != Done");
    expect(saveBtn.hasAttribute("disabled")).toBe(true);

    // Failed save shows error and keeps user's draft intact
    await fireEvent.input(jqlInput, {
      target: { value: "project = BROKEN" },
    });
    await fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(
        within(panel).getByTestId("project-settings-jira-jql-error")
          .textContent,
      ).toContain("Failed to save JQL");
    });
    expect(jqlInput.value).toBe("project = BROKEN");

    // Hidden when project uses GitHub issue source
    await rerender({
      project: { ...sampleProject, issue_source: "github" },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      onUpdateJiraJql,
    });
    expect(within(panel).queryByTestId("project-settings-jira-jql")).toBeNull();
  });

  it("shows Open in VS Code button when available, launches code for project directory, and displays launch errors", async () => {
    mockIsVscodeAvailable.mockResolvedValue(true);
    mockOpenProjectInVscode
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(
        "Folder does not exist: /Users/dev/Projects/klingkrunk",
      );

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        checkVscodeAvailable: mockIsVscodeAvailable,
        openInVscode: mockOpenProjectInVscode,
      },
    });

    const vscodeButton = await screen.findByRole("button", {
      name: "Open in VS Code",
    });
    expect(mockIsVscodeAvailable).toHaveBeenCalledTimes(1);

    await fireEvent.click(vscodeButton);
    expect(mockOpenProjectInVscode).toHaveBeenCalledWith(sampleProject.path);
    expect(screen.queryByTestId("project-vscode-error")).toBeNull();

    await fireEvent.click(vscodeButton);
    await waitFor(() => {
      expect(screen.getByTestId("project-vscode-error").textContent).toContain(
        "Folder does not exist: /Users/dev/Projects/klingkrunk",
      );
    });
  });

  it("hides Open in VS Code button when code CLI is unavailable", async () => {
    mockIsVscodeAvailable.mockResolvedValue(false);

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        checkVscodeAvailable: mockIsVscodeAvailable,
        openInVscode: mockOpenProjectInVscode,
      },
    });

    await waitFor(() => {
      expect(mockIsVscodeAvailable).toHaveBeenCalledTimes(1);
    });
    expect(
      screen.queryByRole("button", { name: "Open in VS Code" }),
    ).toBeNull();
  });

  it("renames a project in Settings tab, disables Save for empty/unchanged/in-flight states, and preserves draft on error", async () => {
    let resolveRename!: (value: Project) => void;
    const pendingRename = new Promise<Project>((res) => {
      resolveRename = res;
    });
    const onRenameProject = vi
      .fn()
      .mockReturnValueOnce(pendingRename)
      .mockRejectedValueOnce(new Error("Project rename failed"));

    const { rerender } = render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onRenameProject,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(
      within(tablist).getByRole("tab", { name: "Settings" }),
    );

    const panel = screen.getByTestId("project-settings-panel");
    const nameInput = within(panel).getByTestId(
      "project-settings-name-input",
    ) as HTMLInputElement;
    const saveBtn = within(panel).getByTestId("project-settings-name-save");

    expect(nameInput.value).toBe("klingkrunk");
    expect(saveBtn.hasAttribute("disabled")).toBe(true);

    // Empty or whitespace-only keeps Save disabled
    await fireEvent.input(nameInput, { target: { value: "   " } });
    expect(saveBtn.hasAttribute("disabled")).toBe(true);

    // Same name with surrounding whitespace keeps Save disabled
    await fireEvent.input(nameInput, { target: { value: "  klingkrunk  " } });
    expect(saveBtn.hasAttribute("disabled")).toBe(true);

    // New trimmed name enables Save and triggers callback
    await fireEvent.input(nameInput, { target: { value: "  My Studio  " } });
    expect(saveBtn.hasAttribute("disabled")).toBe(false);

    await fireEvent.click(saveBtn);
    expect(onRenameProject).toHaveBeenCalledWith(sampleProject.id, "My Studio");
    expect(nameInput.hasAttribute("disabled")).toBe(true);
    expect(saveBtn.hasAttribute("disabled")).toBe(true);
    expect(saveBtn.textContent?.trim()).toBe("Saving...");

    resolveRename({ ...sampleProject, name: "My Studio" });
    await rerender({
      project: { ...sampleProject, name: "My Studio" },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
      onRenameProject,
    });

    expect(screen.getByTestId("project-page-name").textContent?.trim()).toBe(
      "My Studio",
    );
    expect(screen.getByTestId("project-page-path").textContent?.trim()).toBe(
      sampleProject.path,
    );
    expect(nameInput.value).toBe("My Studio");
    expect(nameInput.hasAttribute("disabled")).toBe(false);
    expect(saveBtn.hasAttribute("disabled")).toBe(true);

    // Failed save shows error alert and keeps user's draft text
    await fireEvent.input(nameInput, { target: { value: "Broken Draft" } });
    expect(saveBtn.hasAttribute("disabled")).toBe(false);
    await fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(
        within(panel).getByTestId("project-settings-name-error").textContent,
      ).toContain("Project rename failed");
    });
    expect(nameInput.value).toBe("Broken Draft");
    expect(saveBtn.hasAttribute("disabled")).toBe(false);
  });

  it("refines a project issue via matching spec, opens edit tab on changes, and saves updates", async () => {
    mockDetectProjectGithubRepo.mockResolvedValue(["acme", "klingkrunk"]);
    const loadGithubIssues = vi.fn().mockResolvedValue([
      {
        key: "#77",
        number: 77,
        repo: "acme/klingkrunk",
        summary: "Outdated GH issue",
        status: "open",
        assignee: null,
        labels: [],
        url: "https://github.com/acme/klingkrunk/issues/77",
      },
    ]);
    mockGetGithubIssue.mockResolvedValue({
      key: "#77",
      number: 77,
      repo: "acme/klingkrunk",
      summary: "Outdated GH issue",
      description: "Old body",
      url: "https://github.com/acme/klingkrunk/issues/77",
    });
    mockRefineIssueDraft.mockResolvedValue({
      needs_refinement: true,
      title: "Refined GH issue",
      description: "Updated body",
    });
    mockUpdateGithubIssueContent.mockResolvedValue({
      number: 77,
      key: "#77",
      repo: "acme/klingkrunk",
      title: "Refined GH issue",
      url: "https://github.com/acme/klingkrunk/issues/77",
    });

    const onIssueUpdated = vi.fn();
    const ghSpec: ProjectSpecItem = {
      id: 50,
      title: "GH Refine Spec",
      project_id: sampleProject.id,
      project_name: sampleProject.name,
      project_path: sampleProject.path,
      issue_hosting: "github",
      jira_project_key: null,
      jira_issue_type: null,
      github_repo: "acme/klingkrunk",
      labels: [],
      title_spec: "",
      description_spec: "",
      agent_id: "claude",
      agent_model: null,
      agent_effort: null,
    };

    render(ProjectPage, {
      props: {
        project: { ...sampleProject, issue_source: "github" },
        issueSpecs: [ghSpec],
        githubAccounts: [makeGithubAccount()],
        loadGithubIssues,
        onIssueUpdated,
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Project tabs" });
    await fireEvent.click(within(tablist).getByRole("tab", { name: "Issues" }));

    await fireEvent.click(
      await screen.findByTestId("project-issue-actions-trigger"),
    );
    await fireEvent.click(await screen.findByTestId("project-issue-refine"));
    expect(
      (screen.getByTestId("refine-issue-spec-select") as HTMLSelectElement)
        .value,
    ).toBe("50");
    await fireEvent.click(screen.getByTestId("refine-issue-submit"));

    await waitFor(() => {
      expect(mockGetGithubIssue).toHaveBeenCalledWith({
        owner: "acme",
        repo: "klingkrunk",
        issueNumber: 77,
        connectorId: "gh-1",
        projectId: sampleProject.id,
      });
    });

    const editTab = await within(tablist).findByRole("tab", {
      name: "Refine #77",
    });
    expect(editTab.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("draft-title").textContent.trim()).toBe(
      "Refined GH issue",
    );

    await fireEvent.click(screen.getByRole("button", { name: "Save Changes" }));

    await waitFor(() => {
      expect(mockUpdateGithubIssueContent).toHaveBeenCalledWith({
        owner: "acme",
        repo: "klingkrunk",
        issueNumber: 77,
        title: "Refined GH issue",
        body: "Updated body",
        projectId: sampleProject.id,
      });
    });
    expect(onIssueUpdated).toHaveBeenCalledWith(
      expect.objectContaining({
        hosting: "github",
        key: "#77",
        title: "Refined GH issue",
      }),
    );
  });

  it("disables project name controls when project ID is missing", async () => {
    const { rerender } = render(ProjectSettingsTab, {
      props: {
        project: { ...sampleProject, id: null } as unknown as Project,
      },
    });

    const panel = screen.getByTestId("project-settings-panel");
    const nameInput = within(panel).getByTestId("project-settings-name-input");
    const saveBtn = within(panel).getByTestId("project-settings-name-save");
    expect(nameInput.hasAttribute("disabled")).toBe(true);
    expect(saveBtn.hasAttribute("disabled")).toBe(true);

    await rerender({ project: null });
    expect(nameInput.hasAttribute("disabled")).toBe(true);
    expect(saveBtn.hasAttribute("disabled")).toBe(true);
  });

  it("renders orchestrator settings with defaults, loads project workflows, and persists changes", async () => {
    mockListProjectWorkflows.mockResolvedValue([
      { id: 10, project_id: 1, name: "Implement", is_default: true },
      { id: 11, project_id: 1, name: "Quick Fix", is_default: false },
    ]);
    const onUpdateOrchestratorSettings = vi
      .fn()
      .mockImplementation(async (projectId, next) => ({
        ...sampleProject,
        id: projectId,
        orchestrator_agent_id: next.agentId,
        orchestrator_model: next.model,
        orchestrator_workflow_id: next.workflowId,
      }));

    const terminalsStore = createTerminalsStore();
    terminalsStore.selectProjectTab(sampleProject.id, PROJECT_SETTINGS_TAB_ID);

    render(ProjectPage, {
      props: {
        project: {
          ...sampleProject,
          orchestrator_agent_id: "claude",
          orchestrator_model: "sonnet",
          orchestrator_workflow_id: 10,
        },
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        onUpdateOrchestratorSettings,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const panel = screen.getByTestId("project-settings-panel");
    const section = within(panel).getByTestId(
      "project-settings-orchestrator-section",
    );
    const modelSelect = within(section).getByTestId(
      "project-settings-orchestrator-model",
    ) as HTMLSelectElement;
    const workflowSelect = within(section).getByTestId(
      "project-settings-orchestrator-workflow",
    ) as HTMLSelectElement;

    await waitFor(() => {
      expect(mockListProjectWorkflows).toHaveBeenCalledWith(sampleProject.id);
      expect(workflowSelect.value).toBe("10");
    });
    expect(modelSelect.value).toBe("claude:sonnet");

    await fireEvent.change(modelSelect, { target: { value: "claude:opus" } });
    expect(onUpdateOrchestratorSettings).toHaveBeenCalledWith(
      sampleProject.id,
      {
        agentId: "claude",
        model: "opus",
        workflowId: 10,
      },
    );

    expect(Array.from(modelSelect.options).map((o) => o.value)).toContain(
      "codex:gpt-6.2-sol",
    );
    await fireEvent.change(modelSelect, {
      target: { value: "codex:gpt-6.2-sol" },
    });
    expect(onUpdateOrchestratorSettings).toHaveBeenCalledWith(
      sampleProject.id,
      {
        agentId: "codex",
        model: "gpt-6.2-sol",
        workflowId: 10,
      },
    );

    await fireEvent.change(workflowSelect, { target: { value: "11" } });
    expect(onUpdateOrchestratorSettings).toHaveBeenCalledWith(
      sampleProject.id,
      {
        agentId: "claude",
        model: "sonnet",
        workflowId: 11,
      },
    );
  });

  it("detects GitHub repository for project path, opens it via openExternalUrl, and shows inline error alert on failure", async () => {
    mockDetectProjectGithubRepo.mockResolvedValue(["acme", "klingkrunk"]);
    mockOpenExternalUrl
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("Browser failed to launch"));

    render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
        openExternal: mockOpenExternalUrl,
      },
    });

    const githubButton = await screen.findByRole("button", {
      name: "Open GitHub repository",
    });
    expect(mockDetectProjectGithubRepo).toHaveBeenCalledWith(
      sampleProject.path,
    );
    expect(githubButton.getAttribute("data-testid")).toBe(
      "project-page-open-github",
    );
    expect(githubButton.getAttribute("title")).toBe(
      "Open acme/klingkrunk on GitHub",
    );

    await fireEvent.click(githubButton);
    expect(mockOpenExternalUrl).toHaveBeenCalledWith(
      "https://github.com/acme/klingkrunk",
    );
    expect(screen.queryByTestId("project-github-error")).toBeNull();

    await fireEvent.click(githubButton);
    await waitFor(() => {
      const errorAlert = screen.getByTestId("project-github-error");
      expect(errorAlert.getAttribute("role")).toBe("alert");
      expect(errorAlert.textContent).toContain("Browser failed to launch");
    });
  });

  it("hides GitHub icon button when detection returns null, rejects, or project path is empty, and ignores stale results on switch", async () => {
    let resolveSlowRepo!: (value: [string, string] | null) => void;
    const slowPromise = new Promise<[string, string] | null>((res) => {
      resolveSlowRepo = res;
    });
    mockDetectProjectGithubRepo
      .mockReturnValueOnce(slowPromise)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("git failed"));

    const { rerender } = render(ProjectPage, {
      props: {
        project: sampleProject,
        gitInfo: { is_repo: true, branch: "main", is_detached: false },
      },
    });

    await waitFor(() => {
      expect(mockDetectProjectGithubRepo).toHaveBeenCalledWith(
        sampleProject.path,
      );
    });

    // Switch to a non-GitHub project before the first request finishes
    await rerender({
      project: {
        ...sampleProject,
        id: 2,
        name: "local-only",
        path: "/Users/dev/Projects/local-only",
      },
      gitInfo: { is_repo: true, branch: "main", is_detached: false },
    });

    // Resolving the stale first request must not show the button for project 2
    resolveSlowRepo(["acme", "klingkrunk"]);
    await waitFor(() => {
      expect(mockDetectProjectGithubRepo).toHaveBeenCalledWith(
        "/Users/dev/Projects/local-only",
      );
    });
    expect(
      screen.queryByRole("button", { name: "Open GitHub repository" }),
    ).toBeNull();

    // Detection rejection also hides the button without an error alert
    await rerender({
      project: {
        ...sampleProject,
        id: 3,
        name: "broken-git",
        path: "/Users/dev/Projects/broken-git",
      },
      gitInfo: null,
    });
    await waitFor(() => {
      expect(mockDetectProjectGithubRepo).toHaveBeenCalledWith(
        "/Users/dev/Projects/broken-git",
      );
    });
    expect(
      screen.queryByRole("button", { name: "Open GitHub repository" }),
    ).toBeNull();
    expect(screen.queryByTestId("project-github-error")).toBeNull();

    // Empty path skips detection and keeps button hidden
    const callsBeforeEmpty = mockDetectProjectGithubRepo.mock.calls.length;
    await rerender({
      project: { ...sampleProject, id: 4, name: "no-path", path: "   " },
      gitInfo: null,
    });
    expect(mockDetectProjectGithubRepo.mock.calls.length).toBe(
      callsBeforeEmpty,
    );
    expect(
      screen.queryByRole("button", { name: "Open GitHub repository" }),
    ).toBeNull();
  });

  it("renders Notes tab and opens a pre-filled spec tab when creating a draft task from a note", async () => {
    const terminalsStore = createTerminalsStore();
    const loadProjectNotes = vi.fn().mockResolvedValue([
      {
        id: 77,
        project_id: sampleProject.id,
        content: "## Note markdown\nImplement health check",
        updated_at: "2026-01-05T10:00:00Z",
        created_at: "2026-01-05T09:00:00Z",
      },
    ]);

    render(ProjectPage, {
      props: {
        project: sampleProject,
        issueSpecs: sampleSpecs,
        loadProjectNotes,
      },
      context: new Map([[TERMINALS_CONTEXT_KEY, terminalsStore]]),
    });

    const notesTabBtn = screen.getByRole("tab", { name: "Notes" });
    await fireEvent.click(notesTabBtn);

    expect(terminalsStore.getProjectActiveTabId(sampleProject.id)).toBe(
      PROJECT_NOTES_TAB_ID,
    );

    await waitFor(() => {
      expect(screen.getByTestId("project-notes-panel")).toBeTruthy();
      expect(screen.getAllByTestId("project-note-item")).toHaveLength(1);
    });

    await fireEvent.click(screen.getByTestId("project-note-actions-trigger"));
    await fireEvent.click(screen.getByTestId("project-note-action-draft-task"));
    const specItems = await screen.findAllByTestId(
      "project-note-action-draft-spec",
    );
    await fireEvent.click(specItems[0]);

    const issueTabs = terminalsStore.getProjectIssueTabs(sampleProject.id);
    expect(issueTabs).toHaveLength(1);
    expect(
      terminalsStore.getIssueTabDraft(issueTabs[0].id)?.userDescription,
    ).toBe("## Note markdown\nImplement health check");
    const textarea = (await screen.findByLabelText(
      "Describe the task",
    )) as HTMLTextAreaElement;
    expect(textarea.value).toBe("## Note markdown\nImplement health check");
  });
});
