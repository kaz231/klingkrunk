import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import ProjectIssuesTab from "./ProjectIssuesTab.svelte";
import { GITHUB_PROJECT_ISSUES_QUERY } from "./projectPageHelpers.js";

if (typeof HTMLDialogElement !== "undefined") {
  HTMLDialogElement.prototype.showModal ??= function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function close() {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}

const sampleProject = {
  id: 1,
  name: "klingkrunk",
  path: "/Users/dev/Projects/klingkrunk",
  issue_source: "github",
  github_connector_id: "gh-1",
};

const sampleAccount = {
  id: "gh-1",
  status: "connected",
  account_name: "The Octocat (@octocat)",
};

const sampleIssues = [
  {
    key: "#42",
    number: 42,
    repo: "acme/klingkrunk",
    summary: "Use list_issues for open issues",
    status: "open",
    assignee: "octocat",
    labels: ["bug"],
    url: "https://github.com/acme/klingkrunk/issues/42",
  },
  {
    key: "#43",
    number: 43,
    repo: "acme/klingkrunk",
    summary: "Other contributor issue",
    status: "open",
    assignee: "alice",
    labels: [],
    url: "https://github.com/acme/klingkrunk/issues/43",
  },
];

describe("ProjectIssuesTab.svelte", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("loads open issues via default open query without error and filters Assigned to me without semantic search", async () => {
    const detectGithubRepo = vi.fn(async () => ["acme", "klingkrunk"]);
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

    const checkbox = screen.getByTestId("project-issues-assigned-to-me");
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
    const detectGithubRepo = vi.fn(async () => ["acme", "klingkrunk"]);
    const loadGithubIssues = vi
      .fn()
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
    const detectGithubRepo = vi.fn(async () => ["acme", "klingkrunk"]);
    const loadGithubIssues = vi.fn(async () => sampleIssues);

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: {
          id: "gh-1",
          status: "connected",
          account_name: "The Octocat",
        },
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
    let rejectFirst;
    const pendingFirst = new Promise((_, rej) => {
      rejectFirst = rej;
    });
    const onOpenSettings = vi.fn();
    const loadJiraIssues = vi
      .fn()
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
    let rejectFirst;
    const pendingFirst = new Promise((_, rej) => {
      rejectFirst = rej;
    });
    const loadJiraIssues = vi
      .fn()
      .mockReturnValueOnce(pendingFirst)
      .mockResolvedValueOnce([
        {
          key: "SF-303",
          summary: "Assigned issue loaded after mid-flight toggle",
          status: "In Progress",
          assignee: "Ada Lovelace",
          url: "https://acme.atlassian.net/browse/SF-303",
        },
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
    const jiraIssues = [
      {
        key: "SF-1",
        summary: "Parent story with sub-tasks",
        status: "In Progress",
        issue_type: "Story",
        assignee: "Ada",
        url: "https://acme.atlassian.net/browse/SF-1",
        parent_key: "SF-0",
        is_subtask: false,
      },
      {
        key: "SF-2",
        summary: "First child sub-task",
        status: "To Do",
        issue_type: "Sub-task",
        assignee: "Grace",
        url: "https://acme.atlassian.net/browse/SF-2",
        parent_key: "SF-1",
        is_subtask: true,
      },
      {
        key: "SF-3",
        summary: "Second child sub-task",
        status: "Done",
        issue_type: "Sub-task",
        assignee: "Ada",
        url: null,
        parent_key: "SF-1",
        is_subtask: true,
      },
      {
        key: "SF-4",
        summary: "Standalone issue without sub-tasks",
        status: "To Do",
        issue_type: "Task",
        assignee: null,
        url: "https://acme.atlassian.net/browse/SF-4",
        parent_key: null,
        is_subtask: false,
      },
      {
        key: "SF-5",
        summary: "Orphan sub-task with missing parent",
        status: "To Do",
        issue_type: "Sub-task",
        assignee: null,
        url: "https://acme.atlassian.net/browse/SF-5",
        parent_key: "SF-999",
        is_subtask: true,
      },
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
    expect(parentRow.getAttribute("aria-expanded")).toBe("false");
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
    expect(standaloneRow.getAttribute("aria-expanded")).toBeNull();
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
    expect(parentRow.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();

    // Clicking Open Workflow on parent invokes onOpenTask and does NOT expand sub-tasks
    await fireEvent.click(
      within(parentRow).getByRole("button", { name: "Open Workflow" }),
    );
    expect(onOpenTask).toHaveBeenCalledWith(501);
    expect(parentRow.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();

    // Clicking the parent row expands its sub-tasks
    await fireEvent.click(within(parentRow).getByTestId("project-issue-title"));
    expect(parentRow.getAttribute("aria-expanded")).toBe("true");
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
    expect(parentRow.getAttribute("aria-expanded")).toBe("true");

    await fireEvent.click(
      within(subtaskRows[1]).getByRole("button", { name: "Run Workflow" }),
    );
    expect(onRunWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({
        key: "SF-3",
        summary: "Second child sub-task",
      }),
    );
    expect(parentRow.getAttribute("aria-expanded")).toBe("true");

    // Clicking the parent row again collapses its sub-tasks
    await fireEvent.click(parentRow);
    expect(parentRow.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("project-issue-subtasks")).toBeNull();

    // Keyboard Enter/Space toggles expansion on the parent row
    await fireEvent.keyDown(parentRow, { key: "Enter" });
    expect(parentRow.getAttribute("aria-expanded")).toBe("true");
    await fireEvent.keyDown(parentRow, { key: " " });
    expect(parentRow.getAttribute("aria-expanded")).toBe("false");
  });

  it("groups GitHub sub-issues under parents, keeps Run Workflow on parent and sub-task, and promotes orphan when Assigned to me filters out parent", async () => {
    const onRunWorkflow = vi.fn();
    const detectGithubRepo = vi.fn(async () => ["acme", "klingkrunk"]);
    const loadGithubIssues = vi.fn(async () => [
      {
        key: "#100",
        number: 100,
        repo: "acme/klingkrunk",
        summary: "Parent GitHub issue",
        status: "open",
        assignee: "alice",
        labels: ["epic"],
        url: "https://github.com/acme/klingkrunk/issues/100",
      },
      {
        key: "#101",
        number: 101,
        repo: "acme/klingkrunk",
        summary: "Assigned sub-issue",
        status: "open",
        assignee: "octocat",
        labels: ["task"],
        url: "https://github.com/acme/klingkrunk/issues/101",
        parent_key: "#100",
        parent_number: 100,
      },
    ]);

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        onRunWorkflow,
        detectGithubRepo,
        loadGithubIssues,
      },
    });

    const rows = await screen.findAllByTestId("project-issue-item");
    expect(rows).toHaveLength(1);
    expect(rows[0].getAttribute("data-issue-key")).toBe("#100");
    expect(
      within(rows[0])
        .getByTestId("project-issue-subtask-count")
        .textContent?.trim(),
    ).toBe("1");

    // Clicking Run Workflow on parent invokes handler without expanding sub-tasks
    await fireEvent.click(
      within(rows[0]).getByRole("button", { name: "Run Workflow" }),
    );
    expect(onRunWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ key: "#100" }),
    );
    expect(rows[0].getAttribute("aria-expanded")).toBe("false");

    // Expand parent -> sub-issue renders with Run Workflow
    await fireEvent.click(rows[0]);
    const subtaskRow = within(
      screen.getByTestId("project-issue-subtasks"),
    ).getByTestId("project-issue-item");
    expect(subtaskRow.getAttribute("data-issue-key")).toBe("#101");
    await fireEvent.click(
      within(subtaskRow).getByRole("button", { name: "Run Workflow" }),
    );
    expect(onRunWorkflow).toHaveBeenCalledWith(
      expect.objectContaining({ key: "#101" }),
    );

    // Filter Assigned to me -> parent #100 filtered out, sub-issue #101 renders top-level
    await fireEvent.click(screen.getByTestId("project-issues-assigned-to-me"));
    await waitFor(() => {
      const filteredRows = screen.getAllByTestId("project-issue-item");
      expect(filteredRows).toHaveLength(1);
      expect(filteredRows[0].getAttribute("data-issue-key")).toBe("#101");
      expect(filteredRows[0].getAttribute("aria-expanded")).toBeNull();
    });
  });

  it("groups GitHub sub-task #188 under parent #187 with count badge and expand toggle while keeping orphan and standalone issues top-level", async () => {
    const detectGithubRepo = vi.fn(async () => ["kaz231", "klingkrunk"]);
    const loadGithubIssues = vi.fn(async () => [
      {
        key: "#187",
        number: 187,
        repo: "kaz231/klingkrunk",
        summary: "Parent issue #187",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/kaz231/klingkrunk/issues/187",
        parent_key: null,
        parent_number: null,
      },
      {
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
      },
      {
        key: "#190",
        number: 190,
        repo: "kaz231/klingkrunk",
        summary: "Standalone issue #190",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/kaz231/klingkrunk/issues/190",
        parent_key: null,
        parent_number: null,
      },
      {
        key: "#191",
        number: 191,
        repo: "kaz231/klingkrunk",
        summary: "Orphan sub-task #191",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/kaz231/klingkrunk/issues/191",
        parent_key: "#999",
        parent_number: 999,
      },
    ]);

    render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
      },
    });

    const countBadge = await screen.findByTestId("project-issues-count");
    expect(countBadge.textContent?.trim()).toBe("4");

    const topLevelRows = await screen.findAllByTestId("project-issue-item");
    expect(topLevelRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "#187",
      "#190",
      "#191",
    ]);

    const parentRow = topLevelRows[0];
    expect(parentRow.getAttribute("aria-expanded")).toBe("false");
    expect(
      within(parentRow).getByTestId("project-issue-expand-icon"),
    ).toBeTruthy();
    expect(
      within(parentRow)
        .getByTestId("project-issue-subtask-count")
        .textContent?.trim(),
    ).toBe("1");

    // Standalone and orphan rows render at top level without expand toggle or count badge
    for (const row of [topLevelRows[1], topLevelRows[2]]) {
      expect(row.getAttribute("aria-expanded")).toBeNull();
      expect(within(row).queryByTestId("project-issue-expand-icon")).toBeNull();
      expect(
        within(row).queryByTestId("project-issue-subtask-count"),
      ).toBeNull();
    }

    // Expanding parent #187 reveals sub-task #188
    await fireEvent.click(parentRow);
    expect(parentRow.getAttribute("aria-expanded")).toBe("true");
    const subtasksList = screen.getByTestId("project-issue-subtasks");
    const nestedRows =
      within(subtasksList).getAllByTestId("project-issue-item");
    expect(nestedRows.map((r) => r.getAttribute("data-issue-key"))).toEqual([
      "#188",
    ]);

    // Parent issue with sub-tasks hides Refine; standalone, orphan, and sub-task show Refine
    expect(within(parentRow).queryByTestId("project-issue-refine")).toBeNull();
    expect(
      within(topLevelRows[1]).getByTestId("project-issue-refine"),
    ).toBeTruthy();
    expect(
      within(topLevelRows[2]).getByTestId("project-issue-refine"),
    ).toBeTruthy();
    expect(
      within(nestedRows[0]).getByTestId("project-issue-refine"),
    ).toBeTruthy();
  });

  it("handles Refine errors (missing matching spec, missing MCP write access, failure) and cancellation", async () => {
    const detectGithubRepo = vi.fn(async () => ["acme", "klingkrunk"]);
    const loadGithubIssues = vi.fn(async () => [sampleIssues[0]]);
    const jiraSpecOnly = [
      {
        id: 1,
        project_id: 1,
        title: "Jira Only Spec",
        issue_hosting: "jira",
        agent_id: "claude",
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

    const refineBtn = await screen.findByTestId("project-issue-refine");
    await fireEvent.click(refineBtn);

    const noSpecsErr = await screen.findByTestId("refine-issue-no-specs-error");
    expect(noSpecsErr.textContent).toContain(
      "No matching GitHub Issue Spec exists for this project",
    );
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // Missing Jira MCP write scope disables Refine Issue and shows warning
    const loadJiraIssues = vi.fn(async () => [
      {
        key: "ENG-10",
        summary: "Jira standalone issue",
        status: "To Do",
      },
    ]);
    await rerender({
      project: { ...sampleProject, issue_source: "jira" },
      issueSpecs: jiraSpecOnly,
      connectorStatus: { status: "connected", has_jira_write_scope: false },
      loadJiraIssues,
    });

    const jiraRefineBtn = await screen.findByTestId("project-issue-refine");
    await fireEvent.click(jiraRefineBtn);
    const mcpErr = await screen.findByTestId("refine-issue-mcp-error");
    expect(mcpErr.textContent).toContain("Jira write permission");
    expect(
      screen.getByTestId("refine-issue-submit").hasAttribute("disabled"),
    ).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));

    // With write scope: supports error on failure and cancellation of in-flight refine
    let rejectRefine;
    let resolvePendingRefine;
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
    const detectGithubRepo = vi.fn(async () => ["acme", "klingkrunk"]);
    const loadGithubIssues = vi.fn(async () => [sampleIssues[0]]);
    const matchingSpecs = [
      {
        id: 7,
        project_id: 1,
        title: "GH Feature Spec",
        issue_hosting: "github",
        agent_id: "claude",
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

    await fireEvent.click(await screen.findByTestId("project-issue-refine"));
    await fireEvent.click(screen.getByTestId("refine-issue-submit"));

    await waitFor(() => {
      expect(onRefineNoChanges).toHaveBeenCalledWith(
        expect.objectContaining({ issueKey: "#42" }),
      );
    });
    expect(onStartIssueEdit).not.toHaveBeenCalled();
    expect(cancelRefineIssue).not.toHaveBeenCalled();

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

  it("shows Run Orchestrator only for issues with subtasks, invokes callback without toggling expand, and renders errors", async () => {
    const detectGithubRepo = vi.fn(async () => ["acme", "klingkrunk"]);
    const loadGithubIssues = vi.fn(async () => [
      {
        key: "#200",
        number: 200,
        repo: "acme/klingkrunk",
        summary: "Parent with subtasks",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/acme/klingkrunk/issues/200",
      },
      {
        key: "#201",
        number: 201,
        repo: "acme/klingkrunk",
        summary: "Subtask 1",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/acme/klingkrunk/issues/201",
        parent_key: "#200",
        parent_number: 200,
      },
      {
        key: "#202",
        number: 202,
        repo: "acme/klingkrunk",
        summary: "Standalone issue",
        status: "OPEN",
        assignee: null,
        labels: [],
        url: "https://github.com/acme/klingkrunk/issues/202",
      },
    ]);
    const onRunOrchestrator = vi.fn();

    const { rerender } = render(ProjectIssuesTab, {
      props: {
        project: sampleProject,
        resolvedGithubAccount: sampleAccount,
        detectGithubRepo,
        loadGithubIssues,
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
    expect(orchBtn.textContent?.trim()).toBe("Run Orchestrator");
    expect(
      within(standaloneRow).queryByTestId("project-issue-run-orchestrator"),
    ).toBeNull();

    await fireEvent.click(orchBtn);
    expect(onRunOrchestrator).toHaveBeenCalledTimes(1);
    expect(onRunOrchestrator.mock.calls[0][0].key).toBe("#200");
    expect(parentRow.getAttribute("aria-expanded")).toBe("false");

    await rerender({
      project: sampleProject,
      resolvedGithubAccount: sampleAccount,
      detectGithubRepo,
      loadGithubIssues,
      onRunOrchestrator,
      orchestratorError:
        "Project has no valid workflow type configured for the orchestrator.",
    });
    expect(
      screen.getByTestId("project-issues-orchestrator-error").textContent,
    ).toContain("no valid workflow type");
  });
});
