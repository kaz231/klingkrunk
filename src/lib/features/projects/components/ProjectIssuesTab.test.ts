import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  GithubIssueDetail,
  GithubIssueSummary,
  JiraIssueDetail,
  JiraIssueSummary,
} from "$lib/features/connectors";
import ProjectIssuesTab from "./ProjectIssuesTab.svelte";
import { GITHUB_PROJECT_ISSUES_QUERY } from "../projectPageHelpers.js";
import type { ProjectIssueSpecSummary } from "../state/projectIssuesController.svelte.js";
import type { Project } from "../types.js";

if (typeof Element !== "undefined") {
  Element.prototype.getAnimations ??= () => [];
}

if (typeof HTMLDialogElement !== "undefined") {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}

const sampleProject: Project = {
  id: 1,
  name: "klingkrunk",
  path: "/Users/dev/Projects/klingkrunk",
  issue_source: "github",
  github_connector_id: "gh-1",
  slack_connector_id: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

function makeGithubAccount(
  overrides: Partial<GithubAccountStatus> = {},
): GithubAccountStatus {
  return {
    id: "gh-1",
    provider: "github",
    endpoint: "https://api.github.com",
    status: "connected",
    account_name: "The Octocat (@octocat)",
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

function makeGithubIssue(
  overrides: Partial<GithubIssueSummary> &
    Pick<GithubIssueSummary, "key" | "number" | "summary">,
): GithubIssueSummary {
  return {
    repo: "acme/klingkrunk",
    status: "open",
    priority: null,
    issue_type: null,
    assignee: null,
    labels: [],
    updated: null,
    url: null,
    ...overrides,
  };
}

function makeJiraIssue(
  overrides: Partial<JiraIssueSummary> &
    Pick<JiraIssueSummary, "key" | "summary">,
): JiraIssueSummary {
  return {
    status: "To Do",
    priority: null,
    issue_type: null,
    assignee: null,
    updated: null,
    url: null,
    ...overrides,
  };
}

const sampleAccount: GithubAccountStatus = makeGithubAccount();

const sampleIssues: GithubIssueSummary[] = [
  makeGithubIssue({
    key: "#42",
    number: 42,
    repo: "acme/klingkrunk",
    summary: "Use list_issues for open issues",
    status: "open",
    assignee: "octocat",
    labels: ["bug"],
    url: "https://github.com/acme/klingkrunk/issues/42",
  }),
  makeGithubIssue({
    key: "#43",
    number: 43,
    repo: "acme/klingkrunk",
    summary: "Other contributor issue",
    status: "open",
    assignee: "alice",
    labels: [],
    url: "https://github.com/acme/klingkrunk/issues/43",
  }),
];

describe("ProjectIssuesTab.svelte", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("loads open issues via default open query without error and filters Assigned to me without semantic search", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async () => sampleIssues);

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);
    expect(screen.queryByTestId("project-issues-error")).toBeNull();
    expect(loadGithubIssues).toHaveBeenCalledTimes(1);
    expect(loadGithubIssues).toHaveBeenCalledWith({
      owner: "acme",
      repo: "klingkrunk",
      query: GITHUB_PROJECT_ISSUES_QUERY.OPEN,
      connectorId: "gh-1",
      projectId: 1,
      maxResults: 100,
    });

    const checkbox = screen.getByTestId(
      "project-issues-assigned-to-me",
    ) as HTMLInputElement;
    await fireEvent.click(checkbox);
    expect(checkbox.checked).toBe(true);
    expect(loadGithubIssues).toHaveBeenCalledTimes(1);

    await waitFor(() => {
      const filtered = screen.getAllByTestId("project-issue-item");
      expect(filtered).toHaveLength(1);
      expect(filtered[0].getAttribute("data-issue-key")).toBe("#42");
    });

    await fireEvent.click(checkbox);
    expect(loadGithubIssues).toHaveBeenCalledTimes(1);
    await waitFor(() => {
      expect(screen.getAllByTestId("project-issue-item")).toHaveLength(2);
    });
  });

  it("retries open issues load with is:open when toggling Assigned to me after an error", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi
      .fn<() => Promise<GithubIssueSummary[]>>()
      .mockRejectedValueOnce(new Error("Temporary MCP timeout"))
      .mockResolvedValueOnce(sampleIssues);

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
      },
    });

    const errAlert = await screen.findByTestId("project-issues-error");
    expect(errAlert.textContent).toContain("Temporary MCP timeout");

    const checkbox = screen.getByTestId("project-issues-assigned-to-me");
    await fireEvent.click(checkbox);

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute("data-issue-key")).toBe("#42");
    expect(loadGithubIssues).toHaveBeenCalledTimes(2);
    expect(loadGithubIssues).toHaveBeenNthCalledWith(2, {
      owner: "acme",
      repo: "klingkrunk",
      query: GITHUB_PROJECT_ISSUES_QUERY.OPEN,
      connectorId: "gh-1",
      projectId: 1,
      maxResults: 100,
    });
  });

  it("shows empty assigned state when Assigned to me is checked and account login cannot be resolved", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async () => sampleIssues);

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: makeGithubAccount({
          account_name: "The Octocat",
        }),
        detectGithubRepo,
        loadGithubIssues,
      },
    });

    expect(await screen.findAllByTestId("project-issue-item")).toHaveLength(2);

    await fireEvent.click(screen.getByTestId("project-issues-assigned-to-me"));

    const empty = await screen.findByTestId("project-issues-empty");
    expect(
      within(empty).getByText("No open issues assigned to you"),
    ).toBeTruthy();
  });

  it("loads Jira issues with base JQL or ORDER BY updated DESC when empty, composes Assigned to me, and wires Open/Run Workflow", async () => {
    const onOpenTask = vi.fn();
    const onRunWorkflow = vi.fn();
    const jiraIssues = [
      {
        key: "SF-101",
        summary: "Add Jira Issues tab",
        status: "In Progress",
        priority: "High",
        issue_type: "Story",
        assignee: "Ada Lovelace",
        updated: "2026-12-01T10:00:00Z",
        url: "https://acme.atlassian.net/browse/SF-101",
      },
      {
        key: "SF-102",
        summary: "Fallback link Jira issue",
        status: "To Do",
        priority: null,
        issue_type: "Task",
        assignee: null,
        updated: null,
        url: null,
      },
    ];
    const loadJiraIssues = vi.fn(async () => jiraIssues);

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: {
          ...sampleProject,
          issue_source: "jira",
          jira_jql: null,
        },
        tasks: [
          {
            id: 91,
            project_id: 1,
            issue_provider: "jira",
            issue_key: "SF-101",
            archived_at: null,
          },
        ],
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        onOpenTask,
        onRunWorkflow,
        loadJiraIssues,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);
    expect(loadJiraIssues).toHaveBeenCalledWith("ORDER BY updated DESC", 50);

    expect(
      within(rows[0]).getByTestId("project-issue-link").getAttribute("href"),
    ).toBe("https://acme.atlassian.net/browse/SF-101");
    expect(
      within(rows[0]).getByTestId("project-issue-status").textContent,
    ).toContain("In Progress");
    expect(
      within(rows[0]).getByTestId("project-issue-assignee").textContent,
    ).toContain("Ada Lovelace");
    await fireEvent.click(
      within(rows[0]).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(91);

    expect(
      within(rows[1]).getByTestId("project-issue-fallback").textContent,
    ).toContain("No link");
    await fireEvent.click(
      within(rows[1]).getByRole("button", { name: "Run Workflow" }),
    );
    expect(onRunWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "SF-102",
        summary: "Fallback link Jira issue",
      }),
    );

    // Update project jira_jql -> reloads with configured base JQL
    await rerender({
      project: {
        ...sampleProject,
        issue_source: "jira",
        jira_jql: "project = SF ORDER BY created DESC",
      },
      tasks: [],
      connectorStatus: { status: "connected", tenant_id: "cloud-1" },
      onOpenTask,
      onRunWorkflow,
      loadJiraIssues,
    });

    await waitFor(() => {
      expect(loadJiraIssues).toHaveBeenLastCalledWith(
        "project = SF ORDER BY created DESC",
        50,
      );
    });

    // Toggle Assigned to me -> composes JQL without breaking ORDER BY
    const checkbox = screen.getByTestId("project-issues-assigned-to-me");
    await fireEvent.click(checkbox);
    await waitFor(() => {
      expect(loadJiraIssues).toHaveBeenLastCalledWith(
        "(project = SF) AND assignee = currentUser() ORDER BY created DESC",
        50,
      );
    });

    await fireEvent.click(checkbox);
    await waitFor(() => {
      expect(loadJiraIssues).toHaveBeenLastCalledWith(
        "project = SF ORDER BY created DESC",
        50,
      );
    });
  });

  it("renders disconnected, loading, error with retry, and empty states for Jira projects", async () => {
    let rejectFirst!: (err: unknown) => void;
    const pendingFirst = new Promise<JiraIssueSummary[]>((_, rej) => {
      rejectFirst = rej;
    });
    const onOpenSettings = vi.fn();
    const loadJiraIssues = vi
      .fn<() => Promise<JiraIssueSummary[]>>()
      .mockReturnValueOnce(pendingFirst)
      .mockResolvedValueOnce([]);

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: {
          ...sampleProject,
          issue_source: "jira",
          jira_jql: "project = SF",
        },
        connectorStatus: { status: "disconnected" },
        onOpenSettings,
        loadJiraIssues,
      },
    });

    const disconnected = await screen.findByTestId(
      "project-issues-disconnected",
    );
    expect(disconnected.textContent).toContain(
      "Atlassian MCP v2 not connected",
    );
    await fireEvent.click(
      within(disconnected).getByRole("button", {
        name: "Open Connector Settings",
      }),
    );
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    expect(loadJiraIssues).not.toHaveBeenCalled();

    await rerender({
      project: {
        ...sampleProject,
        issue_source: "jira",
        jira_jql: "project = SF",
      },
      connectorStatus: { status: "connected", tenant_id: "cloud-1" },
      onOpenSettings,
      loadJiraIssues,
    });

    expect(await screen.findByTestId("project-issues-loading")).toBeTruthy();
    rejectFirst(new Error("Jira rate limit exceeded"));

    const errorAlert = await screen.findByTestId("project-issues-error");
    expect(errorAlert.textContent).toContain("Jira rate limit exceeded");

    await fireEvent.click(
      within(errorAlert).getByRole("button", { name: "Retry" }),
    );
    const empty = await screen.findByTestId("project-issues-empty");
    expect(empty.textContent).toContain("No Jira issues found");
  });

  it("supersedes an in-flight Jira request when Assigned to me is toggled", async () => {
    let rejectFirst!: (err: unknown) => void;
    const pendingFirst = new Promise<JiraIssueSummary[]>((_, rej) => {
      rejectFirst = rej;
    });
    const loadJiraIssues = vi
      .fn<() => Promise<JiraIssueSummary[]>>()
      .mockReturnValueOnce(pendingFirst)
      .mockResolvedValueOnce([
        makeJiraIssue({
          key: "SF-303",
          summary: "Assigned issue loaded after mid-flight toggle",
          status: "In Progress",
          assignee: "Ada Lovelace",
          url: "https://acme.atlassian.net/browse/SF-303",
        }),
      ]);

    render(ProjectIssuesTab, {
      props: {
        project: {
          ...sampleProject,
          issue_source: "jira",
          jira_jql: "project = SF",
        },
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        loadJiraIssues,
      },
    });

    expect(await screen.findByTestId("project-issues-loading")).toBeTruthy();
    expect(loadJiraIssues).toHaveBeenCalledWith("project = SF", 50);

    // Toggle Assigned to me while the first request is still in flight
    await fireEvent.click(screen.getByTestId("project-issues-assigned-to-me"));

    // Rejecting the superseded first request must not overwrite the new results
    rejectFirst(new Error("Stale request failed"));

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute("data-issue-key")).toBe("SF-303");
    expect(loadJiraIssues).toHaveBeenLastCalledWith(
      "(project = SF) AND assignee = currentUser()",
      50,
    );
    expect(screen.queryByTestId("project-issues-error")).toBeNull();
  });

  it("groups Jira sub-tasks under parents, keeps orphans top-level, hides zero counts, collapses by default, and supports expand-collapse without hijacking link/workflow clicks", async () => {
    const onOpenTask = vi.fn();
    const onRunWorkflow = vi.fn();
    const jiraIssues: JiraIssueSummary[] = [
      makeJiraIssue({
        key: "SF-1",
        summary: "Parent story with sub-tasks",
        status: "In Progress",
        issue_type: "Story",
        assignee: "Ada",
        url: "https://acme.atlassian.net/browse/SF-1",
        parent_key: "SF-0",
        is_subtask: false,
      }),
      makeJiraIssue({
        key: "SF-2",
        summary: "First child sub-task",
        status: "To Do",
        issue_type: "Sub-task",
        assignee: "Grace",
        url: "https://acme.atlassian.net/browse/SF-2",
        parent_key: "SF-1",
        is_subtask: true,
      }),
      makeJiraIssue({
        key: "SF-3",
        summary: "Second child sub-task",
        status: "Done",
        issue_type: "Sub-task",
        assignee: "Ada",
        url: null,
        parent_key: "SF-1",
        is_subtask: true,
      }),
      makeJiraIssue({
        key: "SF-4",
        summary: "Standalone issue without sub-tasks",
        status: "To Do",
        issue_type: "Task",
        assignee: null,
        url: "https://acme.atlassian.net/browse/SF-4",
        parent_key: null,
        is_subtask: false,
      }),
      makeJiraIssue({
        key: "SF-5",
        summary: "Orphan sub-task with missing parent",
        status: "To Do",
        issue_type: "Sub-task",
        assignee: null,
        url: "https://acme.atlassian.net/browse/SF-5",
        parent_key: "SF-999",
        is_subtask: true,
      }),
    ];
    const loadJiraIssues = vi.fn(async () => jiraIssues);

    render(ProjectIssuesTab, {
      props: {
        project: { ...sampleProject, issue_source: "jira" },
        tasks: [
          {
            id: 501,
            project_id: 1,
            issue_provider: "jira",
            issue_key: "SF-1",
            archived_at: null,
          },
          {
            id: 502,
            project_id: 1,
            issue_provider: "jira",
            issue_key: "SF-2",
            archived_at: null,
          },
        ],
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        onOpenTask,
        onRunWorkflow,
        loadJiraIssues,
      },
    });

    // Total badge counts all 5 issues; initially only 3 top-level rows render (collapsed by default)
    const countBadge = await screen.findByTestId("project-issues-count");
    expect(countBadge.textContent?.trim()).toBe("5");

    const initialRows = await screen.findAllByTestId("project-issue-item");
    expect(initialRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "SF-1",
      "SF-4",
      "SF-5",
    ]);
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();

    const parentRow = initialRows[0];
    const parentExpandBtn = within(parentRow).getByTestId(
      "project-issue-expand",
    );
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(
      within(parentRow).getByTestId("project-issue-expand-icon"),
    ).toBeTruthy();
    const subtaskCountBadge = within(parentRow).getByTestId(
      "project-issue-subtask-count",
    );
    expect(subtaskCountBadge.textContent?.trim()).toBe("2");
    expect(subtaskCountBadge.querySelector("svg")).toBeTruthy();

    // Parent issues with zero grouped sub-tasks hide the count indicator and expand affordance
    const standaloneRow = initialRows[1];
    expect(
      within(standaloneRow).queryByTestId("project-issue-expand"),
    ).toBeNull();
    expect(
      within(standaloneRow).queryByTestId("project-issue-subtask-count"),
    ).toBeNull();
    expect(
      within(standaloneRow).queryByTestId("project-issue-expand-icon"),
    ).toBeNull();

    // Orphan sub-task renders at top level without count indicator
    const orphanRow = initialRows[2];
    expect(
      within(orphanRow).queryByTestId("project-issue-subtask-count"),
    ).toBeNull();

    // Clicking the issue link on parent does NOT expand sub-tasks
    await fireEvent.click(within(parentRow).getByTestId("project-issue-link"));
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();

    // Clicking Open Workflow on parent invokes onOpenTask and does NOT expand sub-tasks
    await fireEvent.click(
      within(parentRow).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(501);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();

    // Clicking the parent expand button expands its sub-tasks without opening the detail drawer
    await fireEvent.click(parentExpandBtn);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("true");
    expect(
      screen
        .getByTestId("project-issue-detail-drawer")
        .hasAttribute("data-closed"),
    ).toBe(true);
    const subtasksList = screen.getByTestId("project-issue-subtasks");
    const subtaskRows =
      within(subtasksList).getAllByTestId("project-issue-item");
    expect(subtaskRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "SF-2",
      "SF-3",
    ]);

    // Expanded sub-tasks keep Open Workflow and Run Workflow actions without collapsing parent
    await fireEvent.click(
      within(subtaskRows[0]).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(502);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("true");

    await fireEvent.click(
      within(subtaskRows[1]).getByRole("button", { name: "Run Workflow" }),
    );
    expect(onRunWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "SF-3",
        summary: "Second child sub-task",
      }),
    );
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("true");

    // Clicking the expand button again collapses its sub-tasks
    await fireEvent.click(parentExpandBtn);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();

    // Clicking the expand button toggles expansion again
    await fireEvent.click(parentExpandBtn);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("true");
    await fireEvent.click(parentExpandBtn);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("false");
  });

  it("shows expand icon and sub-task count from sub_issues_summary.total, lazily fetches and caches sub-tasks on click, and supports Run Workflow", async () => {
    const onRunWorkflow = vi.fn();
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async (): Promise<GithubIssueSummary[]> => [
      makeGithubIssue({
        key: "#100",
        number: 100,
        repo: "acme/klingkrunk",
        summary: "Parent GitHub issue",
        status: "open",
        assignee: "alice",
        labels: ["epic"],
        url: "https://github.com/acme/klingkrunk/issues/100",
        sub_issues_summary: {
          total: 2,
          completed: 0,
          percent_completed: 0,
        },
      }),
      makeGithubIssue({
        key: "#105",
        number: 105,
        repo: "acme/klingkrunk",
        summary: "Standalone GitHub issue",
        status: "open",
        assignee: "octocat",
        labels: ["task"],
        url: "https://github.com/acme/klingkrunk/issues/105",
        sub_issues_summary: {
          total: 0,
          completed: 0,
          percent_completed: 0,
        },
      }),
    ]);

    let resolveSubtasks!: (value: GithubIssueSummary[]) => void;
    const loadGithubIssueSubtasks = vi.fn(
      () =>
        new Promise<GithubIssueSummary[]>((resolve) => {
          resolveSubtasks = resolve;
        }),
    );

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        onRunWorkflow,
        detectGithubRepo,
        loadGithubIssues,
        loadGithubIssueSubtasks,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);
    expect(loadGithubIssueSubtasks).not.toHaveBeenCalled();

    const parentRow = rows[0];
    const standaloneRow = rows[1];
    const parentExpandBtn = within(parentRow).getByTestId(
      "project-issue-expand",
    );
    expect(parentRow.getAttribute("data-issue-key")).toBe("#100");
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(
      within(parentRow).getByTestId("project-issue-expand-icon"),
    ).toBeTruthy();
    expect(
      within(parentRow)
        .getByTestId("project-issue-subtask-count")
        .textContent?.trim(),
    ).toBe("2");

    // Standalone issue with sub_issues_summary.total === 0 hides expand icon and count badge
    expect(
      within(standaloneRow).queryByTestId("project-issue-expand"),
    ).toBeNull();
    expect(
      within(standaloneRow).queryByTestId("project-issue-expand-icon"),
    ).toBeNull();
    expect(
      within(standaloneRow).queryByTestId("project-issue-subtask-count"),
    ).toBeNull();

    // Clicking Run Workflow on parent invokes handler without expanding or fetching sub-tasks
    await fireEvent.click(
      within(parentRow).getByRole("button", { name: "Run Workflow" }),
    );
    expect(onRunWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ key: "#100" }),
    );
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(loadGithubIssueSubtasks).not.toHaveBeenCalled();

    // Clicking parent expand button expands and shows loading state while sub-tasks load
    await fireEvent.click(parentExpandBtn);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("project-issue-subtasks-loading")).toBeTruthy();
    expect(loadGithubIssueSubtasks).toHaveBeenCalledTimes(1);
    expect(loadGithubIssueSubtasks).toHaveBeenCalledWith({
      owner: "acme",
      repo: "klingkrunk",
      issueNumber: 100,
      connectorId: "gh-1",
      projectId: 1,
    });

    // Resolving sub-tasks renders them and hides loading indicator
    resolveSubtasks([
      makeGithubIssue({
        key: "#101",
        number: 101,
        repo: "acme/klingkrunk",
        summary: "First child sub-issue",
        status: "Todo",
        assignee: "octocat",
        labels: ["task"],
        url: "https://github.com/acme/klingkrunk/issues/101",
        parent_key: "#100",
        parent_number: 100,
      }),
      makeGithubIssue({
        key: "#102",
        number: 102,
        repo: "acme/klingkrunk",
        summary: "Second child sub-issue",
        status: "closed",
        assignee: null,
        labels: [],
        url: "https://github.com/acme/klingkrunk/issues/102",
        parent_key: "#100",
        parent_number: 100,
      }),
    ]);

    const subtasksList = await screen.findByTestId("project-issue-subtasks");
    expect(screen.queryByTestId("project-issue-subtasks-loading")).toBeNull();
    const subtaskRows =
      within(subtasksList).getAllByTestId("project-issue-item");
    expect(subtaskRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "#101",
      "#102",
    ]);

    await fireEvent.click(
      within(subtaskRows[0]).getByRole("button", { name: "Run Workflow" }),
    );
    expect(onRunWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ key: "#101" }),
    );

    // Collapsing and re-expanding uses cached sub-tasks without re-fetching
    await fireEvent.click(parentExpandBtn);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();

    await fireEvent.click(parentExpandBtn);
    expect(parentExpandBtn.getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("project-issue-subtasks")).toBeTruthy();
    expect(loadGithubIssueSubtasks).toHaveBeenCalledTimes(1);
  });

  it("shows an error alert when lazy sub-task loading fails and retries cleanly", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["kaz231", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async (): Promise<GithubIssueSummary[]> => [
      makeGithubIssue({
        key: "#187",
        number: 187,
        repo: "kaz231/klingkrunk",
        summary: "Parent issue #187",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/kaz231/klingkrunk/issues/187",
        sub_issues_summary: {
          total: 1,
          completed: 0,
          percent_completed: 0,
        },
      }),
    ]);
    const loadGithubIssueSubtasks = vi
      .fn<() => Promise<GithubIssueSummary[]>>()
      .mockRejectedValueOnce(new Error("GitHub sub-issues API timeout"))
      .mockResolvedValueOnce([
        makeGithubIssue({
          key: "#188",
          number: 188,
          repo: "kaz231/klingkrunk",
          summary: "Open sub-task #188",
          status: "OPEN",
          assignee: null,
          labels: [],
          url: "https://github.com/kaz231/klingkrunk/issues/188",
          parent_key: "#187",
          parent_number: 187,
        }),
      ]);

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
        loadGithubIssueSubtasks,
      },
    });

    const parentRow = await screen.findByTestId("project-issue-item");
    await fireEvent.click(
      within(parentRow).getByTestId("project-issue-expand"),
    );

    const errBox = await screen.findByTestId("project-issue-subtasks-error");
    expect(errBox.textContent).toContain("Failed to load sub-tasks");
    expect(errBox.textContent).toContain("GitHub sub-issues API timeout");

    // Clicking Retry fetches sub-tasks again and renders them on success
    await fireEvent.click(
      within(errBox).getByTestId("project-issue-subtasks-retry"),
    );
    const subtasksList = await screen.findByTestId("project-issue-subtasks");
    expect(screen.queryByTestId("project-issue-subtasks-error")).toBeNull();
    const nestedRows =
      within(subtasksList).getAllByTestId("project-issue-item");
    expect(nestedRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "#188",
    ]);
    expect(loadGithubIssueSubtasks).toHaveBeenCalledTimes(2);
  });

  it("handles Refine errors (missing matching spec, missing MCP write access, failure) and cancellation", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async () => [sampleIssues[0]]);
    const jiraSpecOnly: ProjectIssueSpecSummary[] = [
      {
        id: 1,
        project_id: 1,
        title: "Jira Only Spec",
        issue_hosting: "jira",
      },
    ];

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        issueSpecs: jiraSpecOnly,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
      },
    });

    await fireEvent.click(
      await screen.findByTestId("project-issue-actions-trigger"),
    );
    const refineBtn = await screen.findByTestId("project-issue-refine");
    await fireEvent.click(refineBtn);

    const noSpecsErr = await screen.findByTestId("refine-issue-no-specs-error");
    expect(noSpecsErr.textContent).toContain(
      "No matching GitHub Issue Spec exists for this project",
    );
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Missing Jira MCP write scope disables Refine Issue and shows warning
    const loadJiraIssues = vi.fn(async (): Promise<JiraIssueSummary[]> => [
      makeJiraIssue({
        key: "ENG-10",
        summary: "Jira standalone issue",
        status: "To Do",
      }),
    ]);
    await rerender({
      project: { ...sampleProject, issue_source: "jira" },
      issueSpecs: jiraSpecOnly,
      connectorStatus: { status: "connected", has_jira_write_scope: false },
      loadJiraIssues,
    });

    await fireEvent.click(
      await screen.findByTestId("project-issue-actions-trigger"),
    );
    const jiraRefineBtn = await screen.findByTestId("project-issue-refine");
    await fireEvent.click(jiraRefineBtn);
    const mcpErr = await screen.findByTestId("refine-issue-mcp-error");
    expect(mcpErr.textContent).toContain("Jira write permission");
    expect(
      screen.getByTestId("refine-issue-submit").hasAttribute("disabled"),
    ).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // With write scope: supports error on failure and cancellation of in-flight refine
    let rejectRefine!: (err: unknown) => void;
    let resolvePendingRefine!: (value: {
      needs_refinement: boolean;
      title: string;
      description: string;
    }) => void;
    const fetchIssueDetails = vi.fn().mockResolvedValue({
      key: "ENG-10",
      number: null,
      repo: null,
      url: "https://acme.atlassian.net/browse/ENG-10",
      hosting: "jira",
      currentTitle: "Jira standalone issue",
      currentDescription: "Old description",
    });
    const runRefineIssue = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectRefine = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePendingRefine = resolve;
          }),
      );
    const cancelRefineIssue = vi.fn().mockResolvedValue(true);

    await rerender({
      project: { ...sampleProject, issue_source: "jira" },
      issueSpecs: jiraSpecOnly,
      connectorStatus: { status: "connected", has_jira_write_scope: true },
      loadJiraIssues,
      fetchIssueDetails,
      runRefineIssue,
      cancelRefineIssue,
      listenRefineProgress: () => () => {},
    });

    await fireEvent.click(
      await screen.findByTestId("project-issue-actions-trigger"),
    );
    await fireEvent.click(await screen.findByTestId("project-issue-refine"));
    await fireEvent.click(screen.getByTestId("refine-issue-submit"));
    await waitFor(() => expect(runRefineIssue).toHaveBeenCalledTimes(1));

    rejectRefine(new Error("Agent crashed"));
    const refineErr = await screen.findByTestId("refine-issue-error");
    expect(refineErr.textContent).toContain("Agent crashed");

    // Retry and cancel in-flight
    await fireEvent.click(screen.getByTestId("refine-issue-submit"));
    await waitFor(() => expect(runRefineIssue).toHaveBeenCalledTimes(2));
    const reqId = runRefineIssue.mock.calls[1][0].requestId;

    await fireEvent.click(screen.getByTestId("refine-issue-cancel"));
    expect(cancelRefineIssue).toHaveBeenCalledWith(reqId);
    resolvePendingRefine({
      needs_refinement: true,
      title: "Late",
      description: "Late",
    });
    await waitFor(() => {
      expect(screen.queryByTestId("refine-issue-progress")).toBeNull();
    });
  });

  it("refines a standalone issue and routes no-changes vs needs-refinement outcomes", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async () => [sampleIssues[0]]);
    const matchingSpecs: ProjectIssueSpecSummary[] = [
      {
        id: 7,
        project_id: 1,
        title: "GH Feature Spec",
        issue_hosting: "github",
      },
    ];
    const fetchIssueDetails = vi.fn().mockResolvedValue({
      key: "#42",
      number: 42,
      repo: "acme/klingkrunk",
      url: "https://github.com/acme/klingkrunk/issues/42",
      hosting: "github",
      currentTitle: "Use list_issues for open issues",
      currentDescription: "Original body",
    });
    const runRefineIssue = vi
      .fn()
      .mockResolvedValueOnce({
        needs_refinement: false,
        title: "Use list_issues for open issues",
        description: "Original body",
      })
      .mockResolvedValueOnce({
        needs_refinement: true,
        title: "Refined title",
        description: "Refined body",
      });
    const onRefineNoChanges = vi.fn();
    const onStartIssueEdit = vi.fn();
    const cancelRefineIssue = vi.fn().mockResolvedValue(true);

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        issueSpecs: matchingSpecs,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
        fetchIssueDetails,
        runRefineIssue,
        cancelRefineIssue,
        listenRefineProgress: () => () => {},
        onRefineNoChanges,
        onStartIssueEdit,
      },
    });

    await fireEvent.click(
      await screen.findByTestId("project-issue-actions-trigger"),
    );
    await fireEvent.click(await screen.findByTestId("project-issue-refine"));
    await fireEvent.click(screen.getByTestId("refine-issue-submit"));

    await waitFor(() => {
      expect(onRefineNoChanges).toHaveBeenCalledWith(
        expect.objectContaining({ issueKey: "#42" }),
      );
    });
    expect(onStartIssueEdit).not.toHaveBeenCalled();
    expect(cancelRefineIssue).not.toHaveBeenCalled();

    await fireEvent.click(screen.getByTestId("project-issue-actions-trigger"));
    await fireEvent.click(screen.getByTestId("project-issue-refine"));
    await fireEvent.click(screen.getByTestId("refine-issue-submit"));

    await waitFor(() => {
      expect(onStartIssueEdit).toHaveBeenCalledWith({
        spec: matchingSpecs[0],
        editIssue: expect.objectContaining({
          key: "#42",
          currentTitle: "Use list_issues for open issues",
          currentDescription: "Original body",
        }),
        refinedDraft: {
          needs_refinement: true,
          title: "Refined title",
          description: "Refined body",
        },
      });
    });
  });

  it("ignores stale lazy sub-task responses after switching projects", async () => {
    let resolveSubtasks!: (value: GithubIssueSummary[]) => void;
    const loadGithubIssueSubtasks = vi.fn(
      () =>
        new Promise<GithubIssueSummary[]>((resolve) => {
          resolveSubtasks = resolve;
        }),
    );
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi
      .fn<() => Promise<GithubIssueSummary[]>>()
      .mockResolvedValueOnce([
        makeGithubIssue({
          key: "#187",
          number: 187,
          repo: "acme/klingkrunk",
          summary: "Project 1 parent",
          status: "OPEN",
          labels: [],
          url: "https://github.com/acme/klingkrunk/issues/187",
          sub_issues_summary: {
            total: 1,
            completed: 0,
            percent_completed: 0,
          },
        }),
      ])
      .mockResolvedValueOnce([
        makeGithubIssue({
          key: "#187",
          number: 187,
          repo: "acme/klingkrunk",
          summary: "Project 2 parent",
          status: "OPEN",
          labels: [],
          url: "https://github.com/acme/klingkrunk/issues/187",
          sub_issues_summary: {
            total: 1,
            completed: 0,
            percent_completed: 0,
          },
        }),
      ]);

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
        loadGithubIssueSubtasks,
      },
    });

    const parentRow = await screen.findByTestId("project-issue-item");
    await fireEvent.click(
      within(parentRow).getByTestId("project-issue-expand"),
    );
    expect(screen.getByTestId("project-issue-subtasks-loading")).toBeTruthy();

    await rerender({
      project: {
        ...sampleProject,
        id: 2,
        path: "/Users/dev/Projects/other-repo",
      },
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      loadGithubIssueSubtasks,
    });

    // Resolve stale project 1 sub-tasks after switching to project 2
    resolveSubtasks([
      makeGithubIssue({
        key: "#999",
        number: 999,
        repo: "acme/klingkrunk",
        summary: "Stale sub-task",
        status: "OPEN",
        labels: [],
      }),
    ]);
    await Promise.resolve();
    await Promise.resolve();

    const p2Row = await screen.findByTestId("project-issue-item");
    expect(
      within(p2Row)
        .getByTestId("project-issue-expand")
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();
  });

  it("shows Run Orchestrator on unexpanded GitHub issues with sub_issues_summary.total > 0, invokes callback without expanding, and renders errors", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async (): Promise<GithubIssueSummary[]> => [
      makeGithubIssue({
        key: "#200",
        number: 200,
        repo: "acme/klingkrunk",
        summary: "Parent with subtasks",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/acme/klingkrunk/issues/200",
        sub_issues_summary: {
          total: 3,
          completed: 0,
          percent_completed: 0,
        },
      }),
      makeGithubIssue({
        key: "#202",
        number: 202,
        repo: "acme/klingkrunk",
        summary: "Standalone issue",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/acme/klingkrunk/issues/202",
      }),
    ]);
    const loadGithubIssueSubtasks = vi.fn(
      async (): Promise<GithubIssueSummary[]> => [],
    );
    const onRunOrchestrator = vi.fn();

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
        loadGithubIssueSubtasks,
        onRunOrchestrator,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);
    const parentRow = rows[0];
    const standaloneRow = rows[1];

    const orchBtn = within(parentRow).getByTestId(
      "project-issue-run-orchestrator",
    );
    expect(orchBtn.getAttribute("aria-label")).toBe("Run Orchestrator");
    expect(orchBtn.querySelector("svg")).toBeTruthy();
    expect(
      within(standaloneRow).queryByTestId("project-issue-run-orchestrator"),
    ).toBeNull();

    await fireEvent.click(orchBtn);
    expect(onRunOrchestrator).toHaveBeenCalledTimes(1);
    expect(onRunOrchestrator.mock.calls[0][0].key).toBe("#200");
    expect(onRunOrchestrator.mock.calls[0][0].subIssuesCount).toBe(3);
    expect(
      within(parentRow)
        .getByTestId("project-issue-expand")
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(loadGithubIssueSubtasks).not.toHaveBeenCalled();

    // Preserves disabled state and "Starting..." tooltip while orchestrator starts
    await rerender({
      project: sampleProject,
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      loadGithubIssueSubtasks,
      onRunOrchestrator,
      startingOrchestratorKey: "#200",
    });
    const startingOrchBtn = within(parentRow).getByTestId(
      "project-issue-run-orchestrator",
    );
    expect(startingOrchBtn.hasAttribute("disabled")).toBe(true);
    expect(startingOrchBtn.getAttribute("aria-label")).toBe("Starting...");
    const orchTooltipWrapper = startingOrchBtn.closest("span");
    expect(orchTooltipWrapper).toBeTruthy();
    await fireEvent.mouseEnter(orchTooltipWrapper as HTMLElement);
    expect(
      screen
        .getByTestId("project-issue-run-orchestrator-tooltip")
        .textContent?.trim(),
    ).toBe("Starting...");

    await rerender({
      project: sampleProject,
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      loadGithubIssueSubtasks,
      onRunOrchestrator,
      orchestratorError:
        "Project has no valid workflow type configured for the orchestrator.",
    });
    expect(
      screen.getByTestId("project-issues-orchestrator-error").textContent,
    ).toContain("no valid workflow type");
  });

  it("displays planning statuses or unknown on GitHub items, opens SideDrawer with loading/error/retry for issues and subtasks, and prevents drawer opening on link/action/menu clicks", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const onRunWorkflow = vi.fn();
    const onOpenTask = vi.fn();
    const onRunOrchestrator = vi.fn();
    const loadGithubIssues = vi.fn(async (): Promise<GithubIssueSummary[]> => [
      makeGithubIssue({
        key: "#300",
        number: 300,
        repo: "acme/klingkrunk",
        summary: "Parent in review",
        status: "In review",
        assignee: "octocat",
        labels: ["epic"],
        url: "https://github.com/acme/klingkrunk/issues/300",
        sub_issues_summary: { total: 1, completed: 0, percent_completed: 0 },
      }),
      makeGithubIssue({
        key: "#301",
        number: 301,
        repo: "acme/klingkrunk",
        summary: "Standalone without planning status",
        status: null,
        assignee: null,
        labels: [],
        url: "https://github.com/acme/klingkrunk/issues/301",
      }),
    ]);
    const loadGithubIssueSubtasks = vi.fn(
      async (): Promise<GithubIssueSummary[]> => [
        makeGithubIssue({
          key: "#302",
          number: 302,
          repo: "acme/klingkrunk",
          summary: "Child subtask in progress",
          status: "In progress",
          assignee: "alice",
          labels: ["backend"],
          url: "https://github.com/acme/klingkrunk/issues/302",
          parent_key: "#300",
          parent_number: 300,
        }),
      ],
    );

    let resolveDetail!: (value: GithubIssueDetail | null) => void;
    const loadGithubIssueDetail = vi
      .fn<() => Promise<GithubIssueDetail | null>>()
      .mockImplementationOnce(
        () =>
          new Promise<GithubIssueDetail | null>((resolve) => {
            resolveDetail = resolve;
          }),
      )
      .mockRejectedValueOnce(new Error("GitHub API rate limit"))
      .mockResolvedValueOnce({
        key: "#302",
        number: 302,
        repo: "acme/klingkrunk",
        summary: "Child subtask in progress",
        status: "In progress",
        priority: null,
        issue_type: "Task",
        assignee: "alice",
        reporter: "octocat",
        labels: ["backend"],
        created: "2026-12-01T10:00:00Z",
        updated: "2026-12-02T10:00:00Z",
        description: "Subtask detailed **markdown** body.",
        comments: [
          {
            author: "octocat",
            created: "2026-12-02T11:00:00Z",
            body: "Ready for review",
          },
        ],
        url: "https://github.com/acme/klingkrunk/issues/302",
      });

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        tasks: [
          {
            id: 77,
            project_id: 1,
            issue_provider: "github",
            issue_repo: "acme/klingkrunk",
            issue_key: "#300",
            archived_at: null,
          },
        ],
        detectGithubRepo,
        loadGithubIssues,
        loadGithubIssueSubtasks,
        loadGithubIssueDetail,
        onRunWorkflow,
        onOpenTask,
        onRunOrchestrator,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);
    expect(
      within(rows[0]).getByTestId("project-issue-status").textContent?.trim(),
    ).toBe("In review");
    expect(
      within(rows[1]).getByTestId("project-issue-status").textContent?.trim(),
    ).toBe("unknown");

    // Hovering Run Workflow icon button shows its tooltip
    const runWorkflowBtn = within(rows[1]).getByTestId(
      "project-issue-run-workflow",
    );
    expect(runWorkflowBtn.getAttribute("aria-label")).toBe("Run Workflow");
    expect(runWorkflowBtn.querySelector("svg")).toBeTruthy();
    await fireEvent.mouseEnter(runWorkflowBtn.closest("span") as HTMLElement);
    expect(
      screen
        .getByTestId("project-issue-run-workflow-tooltip")
        .textContent?.trim(),
    ).toBe("Run Workflow");
    await fireEvent.mouseLeave(runWorkflowBtn.closest("span") as HTMLElement);

    // Clicking link, action buttons, expand button, and ActionMenu does NOT open drawer
    const drawer = screen.getByTestId("project-issue-detail-drawer");
    expect(drawer.hasAttribute("data-closed")).toBe(true);

    await fireEvent.click(within(rows[0]).getByTestId("project-issue-link"));
    await fireEvent.click(
      within(rows[0]).getByTestId("project-issue-open-workflow"),
    );
    await fireEvent.click(
      within(rows[0]).getByTestId("project-issue-run-orchestrator"),
    );
    await fireEvent.click(runWorkflowBtn);
    await fireEvent.click(
      within(rows[1]).getByTestId("project-issue-actions-trigger"),
    );
    await fireEvent.click(within(rows[1]).getByTestId("project-issue-refine"));
    // Close Refine dialog opened by menu item
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));

    expect(loadGithubIssueDetail).not.toHaveBeenCalled();
    expect(drawer.hasAttribute("data-closed")).toBe(true);

    // Clicking standalone row opens drawer and shows loading state
    await fireEvent.click(within(rows[1]).getByTestId("project-issue-title"));
    expect(drawer.hasAttribute("data-closed")).toBe(false);
    expect(
      screen.getByTestId("project-issue-detail-loading").textContent,
    ).toContain("Loading #301...");
    expect(loadGithubIssueDetail).toHaveBeenCalledWith({
      owner: "acme",
      repo: "klingkrunk",
      issueNumber: 301,
      connectorId: "gh-1",
      projectId: 1,
    });

    resolveDetail({
      key: "#301",
      number: 301,
      repo: "acme/klingkrunk",
      summary: "Standalone without planning status",
      status: "unknown",
      priority: null,
      issue_type: null,
      assignee: null,
      reporter: "octocat",
      labels: [],
      created: null,
      updated: null,
      description: "",
      comments: [],
      url: "https://github.com/acme/klingkrunk/issues/301",
    });

    const detailContent = await screen.findByTestId(
      "project-issue-detail-content",
    );
    expect(
      within(detailContent)
        .getByTestId("project-issue-detail-status")
        .textContent?.trim(),
    ).toBe("unknown");
    expect(
      within(detailContent).getByTestId(
        "project-issue-detail-description-empty",
      ),
    ).toBeTruthy();

    // Expanding parent and clicking child sub-task loads sub-task details, handles error + retry
    await fireEvent.click(within(rows[0]).getByTestId("project-issue-expand"));
    const subtasksList = await screen.findByTestId("project-issue-subtasks");
    const subtaskRow = within(subtasksList).getByTestId("project-issue-item");

    await fireEvent.click(
      within(subtaskRow).getByTestId("project-issue-title"),
    );
    const errAlert = await screen.findByTestId("project-issue-detail-error");
    expect(errAlert.textContent).toContain("GitHub API rate limit");

    await fireEvent.click(
      within(errAlert).getByTestId("project-issue-detail-retry"),
    );
    const subDetail = await screen.findByTestId("project-issue-detail-content");
    expect(
      within(subDetail)
        .getByTestId("project-issue-detail-title")
        .textContent?.trim(),
    ).toBe("Child subtask in progress");
    expect(
      within(subDetail).getByTestId("project-issue-detail-description")
        .textContent,
    ).toContain("Subtask detailed markdown body.");
    expect(
      within(subDetail).getByTestId("project-issue-detail-comments")
        .textContent,
    ).toContain("Ready for review");

    // Closing drawer hides it
    await fireEvent.click(
      within(drawer).getByRole("button", { name: "Close issue details" }),
    );
    expect(drawer.hasAttribute("data-closed")).toBe(true);
  });

  it("loads Jira issue details via getAtlassianIssue when clicking a Jira issue row", async () => {
    const loadJiraIssues = vi.fn(async (): Promise<JiraIssueSummary[]> => [
      makeJiraIssue({
        key: "SF-420",
        summary: "Inspect Jira issue details in drawer",
        status: "In Progress",
        priority: "High",
        issue_type: "Story",
        assignee: "Ada Lovelace",
        url: "https://acme.atlassian.net/browse/SF-420",
      }),
    ]);
    const loadJiraIssueDetail = vi.fn(
      async (): Promise<JiraIssueDetail | null> => ({
        key: "SF-420",
        summary: "Inspect Jira issue details in drawer",
        status: "In Progress",
        priority: "High",
        issue_type: "Story",
        assignee: "Ada Lovelace",
        reporter: "Grace Hopper",
        labels: ["frontend"],
        created: "2026-12-01T10:00:00Z",
        updated: "2026-12-02T10:00:00Z",
        description: "Full Jira description",
        comments: [],
        url: "https://acme.atlassian.net/browse/SF-420",
      }),
    );

    render(ProjectIssuesTab, {
      props: {
        project: { ...sampleProject, issue_source: "jira" },
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        loadJiraIssues,
        loadJiraIssueDetail,
      },
    });

    const row = await screen.findByTestId("project-issue-item");
    await fireEvent.click(within(row).getByTestId("project-issue-title"));

    expect(loadJiraIssueDetail).toHaveBeenCalledWith("SF-420");
    const content = await screen.findByTestId("project-issue-detail-content");
    expect(
      within(content)
        .getByTestId("project-issue-detail-title")
        .textContent?.trim(),
    ).toBe("Inspect Jira issue details in drawer");
    expect(
      within(content).getByTestId("project-issue-detail-description")
        .textContent,
    ).toContain("Full Jira description");
  });

  it("refreshes GitHub and Jira issues on refreshTrigger with the same desiredIssuesKey and displays newly created issues despite search indexing lag", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const onCreatedIssuesIndexed = vi.fn();
    const createdGh = {
      hosting: "github",
      projectId: 1,
      key: "#88",
      number: 88,
      repo: "acme/klingkrunk",
      title: "Newly created GH issue",
      url: "https://github.com/acme/klingkrunk/issues/88",
    };
    const loadGithubIssues = vi
      .fn<() => Promise<GithubIssueSummary[]>>()
      .mockResolvedValueOnce([sampleIssues[0]])
      .mockResolvedValueOnce([sampleIssues[0]])
      .mockResolvedValueOnce([
        makeGithubIssue({
          key: "#88",
          number: 88,
          repo: "acme/klingkrunk",
          summary: "Newly created GH issue",
          status: "open",
          assignee: null,
          labels: [],
          url: "https://github.com/acme/klingkrunk/issues/88",
        }),
        sampleIssues[0],
      ]);

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
        onCreatedIssuesIndexed,
      },
    });

    expect(await screen.findAllByTestId("project-issue-item")).toHaveLength(1);
    expect(loadGithubIssues).toHaveBeenCalledTimes(1);

    // Trigger refresh with same desiredIssuesKey while search index omits #88
    await rerender({
      project: sampleProject,
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      refreshTrigger: 1,
      createdIssues: [createdGh],
      onCreatedIssuesIndexed,
    });

    await waitFor(() => {
      expect(loadGithubIssues).toHaveBeenCalledTimes(2);
    });
    const ghRowsAfterLag = await screen.findAllByTestId("project-issue-item");
    expect(ghRowsAfterLag.map((r) => r.getAttribute("data-issue-key"))).toEqual(
      ["#88", "#42"],
    );
    expect(onCreatedIssuesIndexed).not.toHaveBeenCalled();

    // Next refresh once search index catches up deduplicates #88 and notifies indexed keys
    await rerender({
      project: sampleProject,
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      refreshTrigger: 2,
      createdIssues: [createdGh],
      onCreatedIssuesIndexed,
    });

    await waitFor(() => {
      expect(loadGithubIssues).toHaveBeenCalledTimes(3);
      expect(onCreatedIssuesIndexed).toHaveBeenCalledWith(["#88"]);
    });
    const ghRowsIndexed = await screen.findAllByTestId("project-issue-item");
    expect(ghRowsIndexed.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "#88",
      "#42",
    ]);

    // Jira project refresh with same desiredIssuesKey and indexing lag
    const jiraProject: Project = {
      ...sampleProject,
      issue_source: "jira",
      jira_jql: "project = SF",
    };
    const existingJira = makeJiraIssue({
      key: "SF-101",
      summary: "Existing Jira issue",
      status: "To Do",
      url: "https://acme.atlassian.net/browse/SF-101",
    });
    const createdJira = {
      hosting: "jira",
      projectId: 1,
      key: "SF-202",
      title: "Newly created Jira issue",
      url: "https://acme.atlassian.net/browse/SF-202",
    };
    const loadJiraIssues = vi
      .fn<() => Promise<JiraIssueSummary[]>>()
      .mockResolvedValueOnce([existingJira])
      .mockResolvedValueOnce([existingJira]);

    await rerender({
      project: jiraProject,
      connectorStatus: { status: "connected", tenant_id: "cloud-1" },
      loadJiraIssues,
      refreshTrigger: 0,
      createdIssues: [],
      onCreatedIssuesIndexed,
    });

    expect(await screen.findAllByTestId("project-issue-item")).toHaveLength(1);
    expect(loadJiraIssues).toHaveBeenCalledTimes(1);

    await rerender({
      project: jiraProject,
      connectorStatus: { status: "connected", tenant_id: "cloud-1" },
      loadJiraIssues,
      refreshTrigger: 1,
      createdIssues: [createdJira],
      onCreatedIssuesIndexed,
    });

    await waitFor(() => {
      expect(loadJiraIssues).toHaveBeenCalledTimes(2);
    });
    const jiraRowsAfterLag = await screen.findAllByTestId("project-issue-item");
    expect(
      jiraRowsAfterLag.map((r) => r.getAttribute("data-issue-key")),
    ).toEqual(["SF-202", "SF-101"]);
  });

  it("preserves error handling, issuesReqSeq stale-request guards, and disposed guards during refresh", async () => {
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    let rejectStaleRefresh!: (err: unknown) => void;
    let resolveAfterDispose!: (value: GithubIssueSummary[]) => void;
    const onCreatedIssuesIndexed = vi.fn();
    const createdGh = {
      hosting: "github",
      projectId: 1,
      key: "#88",
      number: 88,
      repo: "acme/klingkrunk",
      title: "Created GH issue",
      url: "https://github.com/acme/klingkrunk/issues/88",
    };
    const loadGithubIssues = vi
      .fn<() => Promise<GithubIssueSummary[]>>()
      .mockResolvedValueOnce([sampleIssues[0]])
      .mockRejectedValueOnce(new Error("Refresh MCP failure"))
      .mockImplementationOnce(
        () =>
          new Promise<GithubIssueSummary[]>((_, reject) => {
            rejectStaleRefresh = reject;
          }),
      )
      .mockResolvedValueOnce([
        makeGithubIssue({
          key: "#90",
          number: 90,
          repo: "acme/klingkrunk",
          summary: "Latest issue",
          status: "open",
          assignee: null,
          labels: [],
          url: "https://github.com/acme/klingkrunk/issues/90",
        }),
      ])
      .mockImplementationOnce(
        () =>
          new Promise<GithubIssueSummary[]>((resolve) => {
            resolveAfterDispose = resolve;
          }),
      );

    const { rerender, unmount } = render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
        onCreatedIssuesIndexed,
      },
    });

    expect(await screen.findAllByTestId("project-issue-item")).toHaveLength(1);

    // 1) Refresh error displays error alert and Retry recovers
    await rerender({
      project: sampleProject,
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      refreshTrigger: 1,
      createdIssues: [createdGh],
      onCreatedIssuesIndexed,
    });

    const errAlert = await screen.findByTestId("project-issues-error");
    expect(errAlert.textContent).toContain("Refresh MCP failure");
    expect(onCreatedIssuesIndexed).not.toHaveBeenCalled();

    // 2) Retry kicks off a request that is superseded by refreshTrigger: 2
    await fireEvent.click(
      within(errAlert).getByRole("button", { name: "Retry" }),
    );
    await waitFor(() => expect(loadGithubIssues).toHaveBeenCalledTimes(3));

    await rerender({
      project: sampleProject,
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      refreshTrigger: 2,
      createdIssues: [createdGh],
      onCreatedIssuesIndexed,
    });

    // Rejecting the superseded Retry request must not clobber the newer refresh
    rejectStaleRefresh(new Error("Stale retry failure"));

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "#88",
      "#90",
    ]);
    expect(screen.queryByTestId("project-issues-error")).toBeNull();

    // 3) Unmounting while refresh is in flight guards against post-dispose updates
    await rerender({
      project: sampleProject,
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      refreshTrigger: 3,
      createdIssues: [createdGh],
      onCreatedIssuesIndexed,
    });
    await waitFor(() => expect(loadGithubIssues).toHaveBeenCalledTimes(5));

    unmount();
    resolveAfterDispose([
      makeGithubIssue({
        key: "#88",
        number: 88,
        repo: "acme/klingkrunk",
        summary: "Late after unmount",
        status: "open",
      }),
    ]);
    await Promise.resolve();
    await Promise.resolve();
    expect(onCreatedIssuesIndexed).not.toHaveBeenCalled();
  });

  it("updates Run Workflow to Open Workflow when tasks hydrate after GitHub issues and sub-tasks load and opens the active workflow task", async () => {
    const onOpenTask = vi.fn();
    const onRunWorkflow = vi.fn();
    const detectGithubRepo = vi.fn(
      async (): Promise<[string, string] | null> => ["acme", "klingkrunk"],
    );
    const loadGithubIssues = vi.fn(async (): Promise<GithubIssueSummary[]> => [
      makeGithubIssue({
        key: "#42",
        number: 42,
        repo: "acme/klingkrunk",
        summary: "Parent with running workflow",
        status: "open",
        url: "https://github.com/acme/klingkrunk/issues/42",
        sub_issues_summary: { total: 1, completed: 0, percent_completed: 0 },
      }),
      makeGithubIssue({
        key: "#43",
        number: 43,
        repo: "acme/klingkrunk",
        summary: "Issue without workflow",
        status: "open",
        url: "https://github.com/acme/klingkrunk/issues/43",
      }),
    ]);
    const loadGithubIssueSubtasks = vi.fn(
      async (): Promise<GithubIssueSummary[]> => [
        makeGithubIssue({
          key: "#44",
          number: 44,
          repo: "acme/klingkrunk",
          summary: "Subtask with running workflow",
          status: "open",
          url: "https://github.com/acme/klingkrunk/issues/44",
          parent_key: "#42",
          parent_number: 42,
        }),
      ],
    );

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        tasks: [],
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
        loadGithubIssueSubtasks,
        onOpenTask,
        onRunWorkflow,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);
    expect(
      within(rows[0]).getByRole("button", { name: "Run Workflow" }),
    ).toBeTruthy();
    expect(
      within(rows[1]).getByRole("button", { name: "Run Workflow" }),
    ).toBeTruthy();

    // Expand sub-task while tasks are still empty
    await fireEvent.click(within(rows[0]).getByTestId("project-issue-expand"));
    const subtasksList = await screen.findByTestId("project-issue-subtasks");
    const subtaskRow = within(subtasksList).getByTestId("project-issue-item");
    expect(
      within(subtaskRow).getByRole("button", { name: "Run Workflow" }),
    ).toBeTruthy();

    // Hydrate tasks (with variant provider/key/repo formats) -> matching rows switch to Open Workflow
    await rerender({
      project: sampleProject,
      tasks: [
        {
          id: 401,
          project_id: 1,
          issue_provider: "GitHub",
          issue_repo: "https://github.com/acme/klingkrunk.git",
          issue_key: "GH-42",
          archived_at: null,
          has_in_progress_step: true,
        },
        {
          id: 402,
          project_id: 1,
          issue_provider: "github",
          issue_repo: null,
          issue_key: "acme/klingkrunk#44",
          archived_at: null,
          has_in_progress_step: true,
        },
      ],
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      loadGithubIssueSubtasks,
      onOpenTask,
      onRunWorkflow,
    });

    await waitFor(() => {
      expect(
        within(rows[0]).getByRole("button", { name: "Open Workflow" }),
      ).toBeTruthy();
      expect(
        within(subtaskRow).getByRole("button", { name: "Open Workflow" }),
      ).toBeTruthy();
    });
    expect(
      within(rows[0]).queryByRole("button", { name: "Run Workflow" }),
    ).toBeNull();
    expect(
      within(rows[1]).getByRole("button", { name: "Run Workflow" }),
    ).toBeTruthy();

    await fireEvent.click(
      within(rows[0]).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(401);

    await fireEvent.click(
      within(subtaskRow).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(402);
  });

  it("updates Run Workflow to Open Workflow when Jira tasks hydrate after Jira issues load and keeps Run Workflow for unmatched issues", async () => {
    const onOpenTask = vi.fn();
    const onRunWorkflow = vi.fn();
    const loadJiraIssues = vi.fn(async (): Promise<JiraIssueSummary[]> => [
      makeJiraIssue({
        key: "SF-101",
        summary: "Jira issue with running workflow",
        status: "In Progress",
        url: "https://acme.atlassian.net/browse/SF-101",
      }),
      makeJiraIssue({
        key: "SF-102",
        summary: "Jira issue without workflow",
        status: "To Do",
        url: "https://acme.atlassian.net/browse/SF-102",
      }),
    ]);

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: { ...sampleProject, issue_source: "jira" },
        tasks: [],
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        loadJiraIssues,
        onOpenTask,
        onRunWorkflow,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(2);
    expect(
      within(rows[0]).getByRole("button", { name: "Run Workflow" }),
    ).toBeTruthy();
    expect(
      within(rows[1]).getByRole("button", { name: "Run Workflow" }),
    ).toBeTruthy();

    await rerender({
      project: { ...sampleProject, issue_source: "jira" },
      tasks: [
        {
          id: 511,
          project_id: 1,
          issue_provider: "JIRA",
          issue_key: "sf-101",
          archived_at: null,
          has_in_progress_step: true,
        },
      ],
      connectorStatus: { status: "connected", tenant_id: "cloud-1" },
      loadJiraIssues,
      onOpenTask,
      onRunWorkflow,
    });

    await waitFor(() => {
      expect(
        within(rows[0]).getByRole("button", { name: "Open Workflow" }),
      ).toBeTruthy();
    });
    expect(
      within(rows[1]).getByRole("button", { name: "Run Workflow" }),
    ).toBeTruthy();

    await fireEvent.click(
      within(rows[0]).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(511);
  });

  it("shows Run Orchestrator on Jira stories with inline fields.subtasks even when sub-tasks fall outside the active JQL filter or 50-issue limit", async () => {
    const onRunOrchestrator = vi.fn();
    const loadJiraIssues = vi.fn(async (): Promise<JiraIssueSummary[]> => [
      makeJiraIssue({
        key: "SF-356",
        summary: "Story with sub-tasks outside JQL filter",
        status: "In Progress",
        issue_type: "Story",
        url: "https://acme.atlassian.net/browse/SF-356",
        subtask_count: 2,
        subtasks: [
          makeJiraIssue({
            key: "SF-357",
            summary: "Completed sub-task excluded by JQL",
            status: "Done",
            issue_type: "Sub-task",
            parent_key: "SF-356",
            is_subtask: true,
            url: "https://acme.atlassian.net/browse/SF-357",
          }),
          makeJiraIssue({
            key: "SF-358",
            summary: "Older sub-task past 50-issue limit",
            status: "To Do",
            issue_type: "Sub-task",
            parent_key: "SF-356",
            is_subtask: true,
            url: "https://acme.atlassian.net/browse/SF-358",
          }),
        ],
      }),
      makeJiraIssue({
        key: "SF-360",
        summary: "Standalone Jira story",
        status: "To Do",
        issue_type: "Story",
        subtask_count: 0,
        subtasks: [],
      }),
    ]);

    render(ProjectIssuesTab, {
      props: {
        project: {
          ...sampleProject,
          issue_source: "jira",
          jira_jql: "project = SF AND status != Done",
        },
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        loadJiraIssues,
        onRunOrchestrator,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "SF-356",
      "SF-360",
    ]);

    const storyRow = rows[0];
    const standaloneRow = rows[1];

    expect(
      within(storyRow)
        .getByTestId("project-issue-subtask-count")
        .textContent?.trim(),
    ).toBe("2");
    const orchBtn = within(storyRow).getByTestId(
      "project-issue-run-orchestrator",
    );
    expect(orchBtn.getAttribute("aria-label")).toBe("Run Orchestrator");
    expect(
      within(standaloneRow).queryByTestId("project-issue-run-orchestrator"),
    ).toBeNull();

    // Clicking Run Orchestrator passes inline sub-tasks without expanding or re-fetching
    await fireEvent.click(orchBtn);
    expect(onRunOrchestrator).toHaveBeenCalledTimes(1);
    expect(onRunOrchestrator.mock.calls[0][0].key).toBe("SF-356");
    expect(onRunOrchestrator.mock.calls[0][0].subIssuesCount).toBe(2);
    expect(
      onRunOrchestrator.mock.calls[0][0].subtasks.map(
        (s: { key: string }) => s.key,
      ),
    ).toEqual(["SF-357", "SF-358"]);
    expect(
      within(storyRow)
        .getByTestId("project-issue-expand")
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(loadJiraIssues).toHaveBeenCalledTimes(1);

    // Expanding shows the inline sub-tasks immediately without an extra API call
    await fireEvent.click(within(storyRow).getByTestId("project-issue-expand"));
    const subtasksList = screen.getByTestId("project-issue-subtasks");
    expect(
      within(subtasksList)
        .getAllByTestId("project-issue-item")
        .map((r) => r.getAttribute("data-issue-key")),
    ).toEqual(["SF-357", "SF-358"]);
    expect(loadJiraIssues).toHaveBeenCalledTimes(1);
  });

  it("lazily fetches missing Jira sub-tasks on expand, handles error/retry, caches results, and shows Run Orchestrator", async () => {
    const onRunOrchestrator = vi.fn();
    const loadJiraIssues = vi
      .fn<(jql: string, maxResults: number) => Promise<JiraIssueSummary[]>>()
      .mockResolvedValueOnce([
        makeJiraIssue({
          key: "SF-400",
          summary: "Story with unexpanded sub-tasks",
          status: "In Progress",
          issue_type: "Story",
          subtask_count: 2,
          subtasks: [],
        }),
        makeJiraIssue({
          key: "SF-401",
          summary: "Only one sub-task in initial JQL page",
          status: "To Do",
          issue_type: "Sub-task",
          parent_key: "SF-400",
          is_subtask: true,
        }),
      ])
      .mockRejectedValueOnce(new Error("Jira sub-task search timeout"))
      .mockResolvedValueOnce([
        makeJiraIssue({
          key: "SF-401",
          summary: "Only one sub-task in initial JQL page",
          status: "To Do",
          issue_type: "Sub-task",
          assignee: "Ada",
          parent_key: "SF-400",
          is_subtask: true,
        }),
        makeJiraIssue({
          key: "SF-402",
          summary: "Missing sub-task outside JQL filter",
          status: "Done",
          issue_type: "Sub-task",
          parent_key: "SF-400",
          is_subtask: true,
        }),
      ]);

    render(ProjectIssuesTab, {
      props: {
        project: {
          ...sampleProject,
          issue_source: "jira",
          jira_jql: "project = SF AND status != Done",
        },
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        loadJiraIssues,
        onRunOrchestrator,
      },
    });

    const storyRow = await screen.findByTestId("project-issue-item");
    expect(storyRow.getAttribute("data-issue-key")).toBe("SF-400");
    expect(
      within(storyRow)
        .getByTestId("project-issue-subtask-count")
        .textContent?.trim(),
    ).toBe("2");
    expect(
      within(storyRow).getByTestId("project-issue-run-orchestrator"),
    ).toBeTruthy();

    // Expanding triggers on-demand Jira sub-task fetch; failure renders error + retry
    await fireEvent.click(within(storyRow).getByTestId("project-issue-expand"));
    expect(loadJiraIssues).toHaveBeenLastCalledWith(
      'parent = "SF-400" ORDER BY created ASC',
      50,
    );
    const errBox = await screen.findByTestId("project-issue-subtasks-error");
    expect(errBox.textContent).toContain("Jira sub-task search timeout");

    // Retrying resolves both sub-tasks and renders them
    await fireEvent.click(
      within(errBox).getByTestId("project-issue-subtasks-retry"),
    );
    const subtasksList = await screen.findByTestId("project-issue-subtasks");
    expect(screen.queryByTestId("project-issue-subtasks-error")).toBeNull();
    expect(
      within(subtasksList)
        .getAllByTestId("project-issue-item")
        .map((r) => r.getAttribute("data-issue-key")),
    ).toEqual(["SF-401", "SF-402"]);
    expect(loadJiraIssues).toHaveBeenCalledTimes(3);

    // Collapsing and re-expanding uses cached sub-tasks without re-fetching
    await fireEvent.click(within(storyRow).getByTestId("project-issue-expand"));
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();
    await fireEvent.click(within(storyRow).getByTestId("project-issue-expand"));
    expect(screen.getByTestId("project-issue-subtasks")).toBeTruthy();
    expect(loadJiraIssues).toHaveBeenCalledTimes(3);

    // Clicking Run Orchestrator passes all merged sub-tasks
    await fireEvent.click(
      within(storyRow).getByTestId("project-issue-run-orchestrator"),
    );
    expect(onRunOrchestrator).toHaveBeenCalledTimes(1);
    expect(
      onRunOrchestrator.mock.calls[0][0].subtasks.map(
        (s: { key: string }) => s.key,
      ),
    ).toEqual(["SF-401", "SF-402"]);
  });

  it("keeps parent Jira issues with sub-tasks visible with expand and Run Orchestrator even when parent_key or sub-task fields are unexpected", async () => {
    const onRunOrchestrator = vi.fn();
    const loadJiraIssues = vi.fn(async (): Promise<JiraIssueSummary[]> => [
      makeJiraIssue({
        key: "EPIC-1",
        summary: "Epic parent",
        status: "In Progress",
        issue_type: "Epic",
      }),
      makeJiraIssue({
        key: "SF-360",
        summary: "Story under Epic with inline sub-tasks",
        status: "In Progress",
        issue_type: "Story",
        parent_key: "EPIC-1",
        is_subtask: true,
        subtask_count: 1,
        subtasks: [
          makeJiraIssue({
            key: "SF-361",
            summary: "Inline sub-task",
            status: "To Do",
            issue_type: "Sub-task",
            parent_key: "SF-360",
            is_subtask: true,
          }),
        ],
      }),
      makeJiraIssue({
        key: "SF-362",
        summary: "Story with missing/null sub-task fields",
        status: "To Do",
        issue_type: "Story",
        subtask_count: undefined,
        subtasks: null as unknown as JiraIssueSummary[],
      }),
    ]);

    render(ProjectIssuesTab, {
      props: {
        project: {
          ...sampleProject,
          issue_source: "jira",
          jira_jql: "",
        },
        connectorStatus: { status: "connected", tenant_id: "cloud-1" },
        loadJiraIssues,
        onRunOrchestrator,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "EPIC-1",
      "SF-360",
      "SF-362",
    ]);
    expect(loadJiraIssues).toHaveBeenCalledWith("ORDER BY updated DESC", 50);

    const storyRow = rows[1];
    expect(
      within(storyRow)
        .getByTestId("project-issue-subtask-count")
        .textContent?.trim(),
    ).toBe("1");
    const orchBtn = within(storyRow).getByTestId(
      "project-issue-run-orchestrator",
    );
    expect(orchBtn.getAttribute("aria-label")).toBe("Run Orchestrator");

    await fireEvent.click(within(storyRow).getByTestId("project-issue-expand"));
    const subtasksList = await screen.findByTestId("project-issue-subtasks");
    expect(
      within(subtasksList)
        .getAllByTestId("project-issue-item")
        .map((r) => r.getAttribute("data-issue-key")),
    ).toEqual(["SF-361"]);

    await fireEvent.click(orchBtn);
    expect(onRunOrchestrator).toHaveBeenCalledTimes(1);
    expect(onRunOrchestrator.mock.calls[0][0].key).toBe("SF-360");
    expect(
      onRunOrchestrator.mock.calls[0][0].subtasks.map(
        (s: { key: string }) => s.key,
      ),
    ).toEqual(["SF-361"]);
  });
});
