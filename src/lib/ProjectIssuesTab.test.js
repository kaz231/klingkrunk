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
});
