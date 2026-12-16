import { describe, expect, it, vi } from "vitest";
import { ISSUE_HOSTING } from "../issueHosting.js";
import {
  createIssueForSpec,
  formatPartialSubtaskCreationError,
  getMcpBlockedReason,
  hasActiveIssueSpecWork,
  makeDraftRequestId,
  parseGithubOwnerRepo,
  resolveGithubOwnerRepo,
  validateDraftForApproval,
} from "./specRunner.js";

describe("specRunner helpers", () => {
  it("hasActiveIssueSpecWork detects each active guard condition and clean state", () => {
    expect(hasActiveIssueSpecWork()).toBe(false);
    expect(
      hasActiveIssueSpecWork({
        userDescription: "   \n\t  ",
        generating: false,
        creating: false,
        draft: null,
        draftTitle: "   ",
        draftDescription: "\n",
      }),
    ).toBe(false);

    expect(
      hasActiveIssueSpecWork({ userDescription: "  Fix login bug  " }),
    ).toBe(true);
    expect(hasActiveIssueSpecWork({ generating: true })).toBe(true);
    expect(hasActiveIssueSpecWork({ creating: true })).toBe(true);
    expect(
      hasActiveIssueSpecWork({
        draft: { title: "", description: "" },
      }),
    ).toBe(true);
    expect(hasActiveIssueSpecWork({ draftTitle: "Draft title" })).toBe(true);
    expect(
      hasActiveIssueSpecWork({ draftDescription: "Draft description" }),
    ).toBe(true);
    expect(
      hasActiveIssueSpecWork({
        draftSubtasks: [{ title: "Sub 1", description: "Desc 1" }],
      }),
    ).toBe(true);
  });

  it("makeDraftRequestId returns unique non-empty identifiers", () => {
    const first = makeDraftRequestId();
    const second = makeDraftRequestId();
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(first).not.toBe(second);
  });

  it("getMcpBlockedReason checks Jira connection, write scope, and GitHub connection", () => {
    const jiraSpec = { issue_hosting: ISSUE_HOSTING.JIRA };
    const githubSpec = { issue_hosting: ISSUE_HOSTING.GITHUB };

    expect(
      getMcpBlockedReason({
        spec: null,
        atlassianConnected: false,
        atlassianHasWriteScope: false,
        githubConnected: false,
      }),
    ).toBeNull();

    expect(
      getMcpBlockedReason({
        spec: jiraSpec,
        atlassianConnected: false,
        atlassianHasWriteScope: false,
        githubConnected: true,
      }),
    ).toContain("Atlassian MCP is not connected");

    expect(
      getMcpBlockedReason({
        spec: jiraSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: false,
        githubConnected: true,
      }),
    ).toContain("Jira write permission");

    expect(
      getMcpBlockedReason({
        spec: jiraSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        githubConnected: false,
      }),
    ).toBeNull();

    expect(
      getMcpBlockedReason({
        spec: githubSpec,
        atlassianConnected: true,
        atlassianHasWriteScope: true,
        githubConnected: false,
      }),
    ).toContain("No GitHub account is connected");

    expect(
      getMcpBlockedReason({
        spec: githubSpec,
        atlassianConnected: false,
        atlassianHasWriteScope: false,
        githubConnected: true,
      }),
    ).toBeNull();
  });

  it("parseGithubOwnerRepo parses valid owner/repo strings and rejects invalid ones", () => {
    expect(parseGithubOwnerRepo("acme/klingkrunk")).toEqual({
      owner: "acme",
      repo: "klingkrunk",
    });
    expect(parseGithubOwnerRepo(" acme / web ")).toEqual({
      owner: "acme",
      repo: "web",
    });
    expect(parseGithubOwnerRepo("invalid")).toBeNull();
    expect(parseGithubOwnerRepo("a/b/c")).toBeNull();
    expect(parseGithubOwnerRepo("")).toBeNull();
  });

  it("resolveGithubOwnerRepo uses explicit github_repo, falls back to git detection, or throws", async () => {
    const detectRepo = vi.fn().mockResolvedValue(["detected-org", "app"]);

    await expect(
      resolveGithubOwnerRepo(
        { github_repo: "acme/web", project_path: "/tmp/web" },
        detectRepo,
      ),
    ).resolves.toEqual({ owner: "acme", repo: "web" });
    expect(detectRepo).not.toHaveBeenCalled();

    await expect(
      resolveGithubOwnerRepo(
        { github_repo: null, project_path: "/tmp/app" },
        detectRepo,
      ),
    ).resolves.toEqual({ owner: "detected-org", repo: "app" });
    expect(detectRepo).toHaveBeenCalledWith("/tmp/app");

    const detectNone = vi.fn().mockResolvedValue(null);
    await expect(
      resolveGithubOwnerRepo(
        { github_repo: "", project_path: "/tmp/missing" },
        detectNone,
      ),
    ).rejects.toThrow("Could not determine GitHub repository");
  });

  it("createIssueForSpec dispatches Jira and GitHub issue creation cleanly", async () => {
    const createJira = vi.fn().mockResolvedValue({
      key: "ENG-99",
      summary: "Add feature",
      url: "https://acme.atlassian.net/browse/ENG-99",
    });
    const createGh = vi.fn().mockResolvedValue({
      number: 42,
      key: "#42",
      repo: "acme/web",
      title: "Fix bug",
      url: "https://github.com/acme/web/issues/42",
    });

    const jiraResult = await createIssueForSpec({
      spec: {
        id: 1,
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.JIRA,
        jira_project_key: "ENG",
        jira_issue_type: "Story",
        labels: ["backend"],
      },
      title: "Add feature",
      description: "Details",
      deps: { createAtlassianIssue: createJira, createGithubIssue: createGh },
    });
    expect(jiraResult).toEqual({
      hosting: ISSUE_HOSTING.JIRA,
      projectId: 10,
      key: "ENG-99",
      url: "https://acme.atlassian.net/browse/ENG-99",
      title: "Add feature",
    });

    const ghResult = await createIssueForSpec({
      spec: {
        id: 2,
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.GITHUB,
        github_repo: "acme/web",
        labels: ["bug"],
      },
      title: "Fix bug",
      description: "Steps",
      deps: { createAtlassianIssue: createJira, createGithubIssue: createGh },
    });
    expect(ghResult).toEqual({
      hosting: ISSUE_HOSTING.GITHUB,
      projectId: 10,
      key: "#42",
      number: 42,
      repo: "acme/web",
      labels: ["bug"],
      url: "https://github.com/acme/web/issues/42",
      title: "Fix bug",
    });
  });

  it("createIssueForSpec dispatches split sub-tasks for Jira and GitHub and reports partial failures", async () => {
    const createJiraSubtasks = vi.fn().mockResolvedValue({
      main_issue: {
        key: "ENG-201",
        summary: "Main Story",
        url: "https://acme.atlassian.net/browse/ENG-201",
      },
      subtasks: [{ key: "ENG-202" }, { key: "ENG-203" }],
      failed_subtasks: [],
    });

    const jiraSplit = await createIssueForSpec({
      spec: {
        id: 1,
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.JIRA,
        jira_project_key: "ENG",
        jira_issue_type: "Story",
        labels: ["api"],
        split_subtasks: true,
      },
      title: "Main Story",
      description: "Main Desc",
      subtasks: [
        { title: " Sub 1 ", description: "D1" },
        { title: "Sub 2", description: "D2" },
      ],
      deps: { createAtlassianIssueWithSubtasks: createJiraSubtasks },
    });
    expect(createJiraSubtasks).toHaveBeenCalledWith({
      projectKey: "ENG",
      issueTypeName: "Story",
      summary: "Main Story",
      description: "Main Desc",
      labels: ["api"],
      subtasks: [
        { title: "Sub 1", description: "D1" },
        { title: "Sub 2", description: "D2" },
      ],
    });
    expect(jiraSplit.subtaskCount).toBe(2);
    expect(jiraSplit.key).toBe("ENG-201");

    const createGhSubtasks = vi.fn().mockResolvedValue({
      main_issue: {
        number: 77,
        key: "#77",
        repo: "acme/web",
        title: "Main GH",
        url: "https://github.com/acme/web/issues/77",
      },
      subtasks: [{ number: 78, key: "#78" }],
      failed_subtasks: [
        { index: 1, title: "Sub 2", error: "Secondary rate limit" },
      ],
    });

    await expect(
      createIssueForSpec({
        spec: {
          id: 2,
          project_id: 10,
          issue_hosting: ISSUE_HOSTING.GITHUB,
          github_repo: "acme/web",
          labels: ["feature"],
          split_subtasks: true,
        },
        title: "Main GH",
        description: "Body",
        subtasks: [
          { title: "Sub 1", description: "D1" },
          { title: "Sub 2", description: "D2" },
        ],
        deps: { createGithubIssueWithSubtasks: createGhSubtasks },
      }),
    ).rejects.toThrow(
      formatPartialSubtaskCreationError("#77", 1, 2, [
        { index: 1, title: "Sub 2", error: "Secondary rate limit" },
      ]),
    );
  });

  it("validateDraftForApproval checks main title and sub-task titles when splitting", () => {
    expect(
      validateDraftForApproval({
        spec: { split_subtasks: false },
        draftTitle: " ",
      }),
    ).toBe("Issue title cannot be empty.");

    expect(
      validateDraftForApproval({
        spec: { split_subtasks: true },
        draftTitle: "Main",
        draftSubtasks: [],
      }),
    ).toBe("At least one sub-task is required.");

    expect(
      validateDraftForApproval({
        spec: { split_subtasks: true },
        draftTitle: "Main",
        draftSubtasks: [
          { title: "OK", description: "" },
          { title: "  ", description: "" },
        ],
      }),
    ).toBe("Sub-task 2 title cannot be empty.");

    expect(
      validateDraftForApproval({
        spec: { split_subtasks: true },
        draftTitle: "Main",
        draftSubtasks: [{ title: "OK", description: "" }],
      }),
    ).toBeNull();
  });
});
