import { describe, expect, it, vi } from "vitest";
import { ISSUE_HOSTING } from "$lib/shared/utils/issueHosting.js";
import {
  buildRefineIssueDraftParams,
  createInitialEditDraftState,
  createIssueForSpec,
  fetchIssueDetailsForRefinement,
  formatPartialSubtaskCreationError,
  getMcpBlockedReason,
  hasActiveIssueSpecWork,
  makeDraftRequestId,
  parseGithubOwnerRepo,
  resolveGithubOwnerRepo,
  updateIssueForSpec,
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

    expect(
      validateDraftForApproval({
        spec: { split_subtasks: true },
        draftTitle: "Refined Single Issue",
        draftSubtasks: [],
        isEditMode: true,
      }),
    ).toBeNull();
  });

  it("fetchIssueDetailsForRefinement fetches full Jira and GitHub issue details", async () => {
    const getAtlassianIssue = vi.fn().mockResolvedValue({
      key: "ENG-42",
      summary: "Existing Jira title",
      description: "Existing Jira body",
      url: "https://acme.atlassian.net/browse/ENG-42",
    });
    const jiraDetails = await fetchIssueDetailsForRefinement({
      issue: { key: "ENG-42", summary: "Summary fallback" },
      project: { id: 1, path: "/tmp/proj" },
      isJira: true,
      deps: { getAtlassianIssue },
    });
    expect(getAtlassianIssue).toHaveBeenCalledWith("ENG-42");
    expect(jiraDetails).toEqual({
      key: "ENG-42",
      number: null,
      repo: null,
      url: "https://acme.atlassian.net/browse/ENG-42",
      hosting: ISSUE_HOSTING.JIRA,
      currentTitle: "Existing Jira title",
      currentDescription: "Existing Jira body",
    });

    const getGithubIssue = vi.fn().mockResolvedValue({
      key: "#55",
      number: 55,
      repo: "acme/web",
      summary: "Existing GH title",
      description: "Existing GH body",
      url: "https://github.com/acme/web/issues/55",
    });
    const detectProjectGithubRepo = vi.fn().mockResolvedValue(["acme", "web"]);
    const ghDetails = await fetchIssueDetailsForRefinement({
      issue: { key: "#55", number: 55, summary: "Fallback" },
      project: { id: 2, path: "/tmp/web" },
      isJira: false,
      resolvedGithubAccount: { id: "gh-1" },
      deps: { getGithubIssue, detectProjectGithubRepo },
    });
    expect(detectProjectGithubRepo).toHaveBeenCalledWith("/tmp/web");
    expect(getGithubIssue).toHaveBeenCalledWith({
      owner: "acme",
      repo: "web",
      issueNumber: 55,
      connectorId: "gh-1",
      projectId: 2,
    });
    expect(ghDetails).toEqual({
      key: "#55",
      number: 55,
      repo: "acme/web",
      url: "https://github.com/acme/web/issues/55",
      hosting: ISSUE_HOSTING.GITHUB,
      currentTitle: "Existing GH title",
      currentDescription: "Existing GH body",
    });
  });

  it("updateIssueForSpec updates existing Jira and GitHub issues instead of creating new ones", async () => {
    const updateAtlassianIssueContent = vi.fn().mockResolvedValue({
      key: "ENG-42",
      summary: "Refined Jira title",
      url: "https://acme.atlassian.net/browse/ENG-42",
    });
    const jiraUpdated = await updateIssueForSpec({
      spec: {
        id: 1,
        project_id: 10,
        issue_hosting: ISSUE_HOSTING.JIRA,
      },
      editIssue: {
        key: "ENG-42",
        url: "https://acme.atlassian.net/browse/ENG-42",
      },
      title: "Refined Jira title",
      description: "Refined Jira body",
      deps: { updateAtlassianIssueContent },
    });
    expect(updateAtlassianIssueContent).toHaveBeenCalledWith({
      issueKey: "ENG-42",
      summary: "Refined Jira title",
      description: "Refined Jira body",
    });
    expect(jiraUpdated).toEqual({
      hosting: ISSUE_HOSTING.JIRA,
      projectId: 10,
      key: "ENG-42",
      url: "https://acme.atlassian.net/browse/ENG-42",
      title: "Refined Jira title",
    });

    const updateGithubIssueContent = vi.fn().mockResolvedValue({
      number: 55,
      key: "#55",
      repo: "acme/web",
      title: "Refined GH title",
      url: "https://github.com/acme/web/issues/55",
    });
    const ghUpdated = await updateIssueForSpec({
      spec: {
        id: 2,
        project_id: 11,
        issue_hosting: ISSUE_HOSTING.GITHUB,
        github_repo: "acme/web",
      },
      editIssue: { key: "#55", number: 55, repo: "acme/web" },
      title: "Refined GH title",
      description: "Refined GH body",
      deps: { updateGithubIssueContent },
    });
    expect(updateGithubIssueContent).toHaveBeenCalledWith({
      owner: "acme",
      repo: "web",
      issueNumber: 55,
      title: "Refined GH title",
      body: "Refined GH body",
      projectId: 11,
    });
    expect(ghUpdated).toEqual({
      hosting: ISSUE_HOSTING.GITHUB,
      projectId: 11,
      key: "#55",
      number: 55,
      repo: "acme/web",
      url: "https://github.com/acme/web/issues/55",
      title: "Refined GH title",
    });
  });

  it("getMcpBlockedReason reports edit-mode and GitHub repo write scope blocks", () => {
    expect(
      getMcpBlockedReason({
        spec: { issue_hosting: ISSUE_HOSTING.JIRA },
        atlassianConnected: true,
        atlassianHasWriteScope: false,
        githubConnected: false,
        isEditMode: true,
      }),
    ).toContain("update issues");

    expect(
      getMcpBlockedReason({
        spec: { issue_hosting: ISSUE_HOSTING.GITHUB },
        atlassianConnected: false,
        atlassianHasWriteScope: false,
        githubConnected: true,
        githubAccount: { scope: "read:user" },
        isEditMode: true,
      }),
    ).toContain("repo scope");
  });

  it("createInitialEditDraftState populates edit mode fields and falls back to clean draft state", () => {
    const clean = createInitialEditDraftState(null, null);
    expect(clean.editIssue).toBeNull();
    expect(clean.draft).toBeNull();
    expect(clean.draftTitle).toBe("");

    const editIssue = {
      key: "#42",
      currentTitle: "Old title",
      currentDescription: "Old body",
    };
    const initialDraft = {
      needs_refinement: true,
      title: "Refined title",
      description: "Refined body",
    };
    const populated = createInitialEditDraftState(editIssue, initialDraft);
    expect(populated.editIssue).toBe(editIssue);
    expect(populated.draft).toBe(initialDraft);
    expect(populated.draftTitle).toBe("Refined title");
    expect(populated.draftDescription).toBe("Refined body");
  });

  it("buildRefineIssueDraftParams builds refinement regeneration payload and trims feedback", () => {
    expect(
      buildRefineIssueDraftParams({
        requestId: "req-1",
        specId: 7,
        editIssue: {
          key: "ENG-9",
          currentTitle: "Original title",
          currentDescription: "Original body",
        },
        draftTitle: "Draft title",
        draftDescription: "Draft body",
        regenFeedback: "  Add edge cases  ",
      }),
    ).toEqual({
      requestId: "req-1",
      specId: 7,
      issueKey: "ENG-9",
      currentTitle: "Original title",
      currentDescription: "Original body",
      previousDraft: {
        title: "Draft title",
        description: "Draft body",
      },
      feedback: "Add edge cases",
    });

    expect(
      buildRefineIssueDraftParams({
        requestId: "req-2",
        specId: 7,
        editIssue: {
          key: "ENG-9",
          currentTitle: "Original title",
          currentDescription: "Original body",
        },
        draftTitle: "Draft title",
        draftDescription: "Draft body",
        regenFeedback: "   ",
      }).feedback,
    ).toBeNull();
  });
});
