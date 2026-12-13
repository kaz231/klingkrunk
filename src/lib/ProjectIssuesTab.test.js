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
});
