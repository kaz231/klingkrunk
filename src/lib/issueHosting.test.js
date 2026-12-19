import { describe, expect, it, vi } from "vitest";
import { TOAST_TYPE } from "$lib/ui";
import {
  buildCreateTaskPrefillFromCreatedIssue,
  buildCreateTaskPrefillFromGithubIssue,
  buildCreateTaskPrefillFromJiraIssue,
  buildCreateTaskPrefillFromProjectIssue,
  formatGithubRepoUrl,
  formatIssueCreatedToast,
  formatIssueHostingLabel,
  formatIssueNoChangesToast,
  formatIssueUpdatedToast,
  GithubIssue,
  ISSUE_HOSTING,
  ISSUE_SOURCE_OPTIONS,
  isGithubHosting,
  isJiraHosting,
  JiraIssue,
  normalizeIssueSource,
  parseGithubOwnerRepo,
  parseGithubRepoPair,
  RUN_WORKFLOW_ACTION_LABEL,
} from "./issueHosting.js";

describe("issueHosting helpers", () => {
  it("identifies Jira and GitHub hosting via enum constants", () => {
    expect(isJiraHosting(ISSUE_HOSTING.JIRA)).toBe(true);
    expect(isJiraHosting(ISSUE_HOSTING.GITHUB)).toBe(false);
    expect(isGithubHosting(ISSUE_HOSTING.GITHUB)).toBe(true);
    expect(isGithubHosting(ISSUE_HOSTING.JIRA)).toBe(false);
    expect(formatIssueHostingLabel(ISSUE_HOSTING.JIRA)).toBe("Jira");
    expect(formatIssueHostingLabel(ISSUE_HOSTING.GITHUB)).toBe("GitHub");
    expect(ISSUE_SOURCE_OPTIONS).toEqual([
      { value: ISSUE_HOSTING.JIRA, label: "Jira" },
      { value: ISSUE_HOSTING.GITHUB, label: "GitHub" },
    ]);
    expect(normalizeIssueSource(ISSUE_HOSTING.GITHUB)).toBe(
      ISSUE_HOSTING.GITHUB,
    );
    expect(normalizeIssueSource(ISSUE_HOSTING.JIRA)).toBe(ISSUE_HOSTING.JIRA);
    expect(normalizeIssueSource(undefined)).toBe(ISSUE_HOSTING.JIRA);
    expect(normalizeIssueSource("gitlab")).toBe(ISSUE_HOSTING.JIRA);
  });

  it("formats created-issue toast payloads for Jira and GitHub", () => {
    expect(
      formatIssueCreatedToast({
        hosting: ISSUE_HOSTING.JIRA,
        key: "ENG-42",
        url: "https://acme.atlassian.net/browse/ENG-42",
      }),
    ).toEqual({
      message: "Created Jira issue ENG-42.",
      type: TOAST_TYPE.SUCCESS,
      linkUrl: "https://acme.atlassian.net/browse/ENG-42",
      linkLabel: "Open ENG-42",
      persistent: true,
    });

    const onRunWorkflow = vi.fn();
    expect(
      formatIssueCreatedToast(
        {
          hosting: ISSUE_HOSTING.GITHUB,
          key: "#77",
          url: "https://github.com/acme/web/issues/77",
        },
        { onRunWorkflow },
      ),
    ).toEqual({
      message: "Created GitHub issue #77.",
      type: TOAST_TYPE.SUCCESS,
      inlineLink: {
        text: "#77",
        url: "https://github.com/acme/web/issues/77",
      },
      actionLabel: RUN_WORKFLOW_ACTION_LABEL,
      onAction: onRunWorkflow,
      persistent: true,
    });

    expect(
      formatIssueCreatedToast({
        hosting: ISSUE_HOSTING.GITHUB,
        key: "#78",
        url: null,
      }),
    ).toEqual({
      message: "Created GitHub issue #78.",
      type: TOAST_TYPE.SUCCESS,
      inlineLink: {
        text: "#78",
        url: null,
      },
      actionLabel: RUN_WORKFLOW_ACTION_LABEL,
      persistent: true,
    });

    expect(
      formatIssueCreatedToast({
        hosting: ISSUE_HOSTING.JIRA,
        key: "ENG-99",
        url: "https://acme.atlassian.net/browse/ENG-99",
        subtaskCount: 3,
      }).message,
    ).toBe("Created Jira issue ENG-99 with 3 sub-tasks.");

    expect(
      formatIssueCreatedToast({
        hosting: ISSUE_HOSTING.GITHUB,
        key: "#88",
        url: "https://github.com/acme/web/issues/88",
        subtaskCount: 1,
      }).message,
    ).toBe("Created GitHub issue #88 with 1 sub-task.");
  });

  it("parses GitHub owner/repo pairs and builds step-2 CreateTaskDialog prefill for GitHub issues", () => {
    expect(parseGithubOwnerRepo("acme/web")).toEqual({
      owner: "acme",
      repo: "web",
    });
    expect(parseGithubOwnerRepo(" acme / web ")).toEqual({
      owner: "acme",
      repo: "web",
    });
    expect(parseGithubOwnerRepo("invalid")).toBeNull();
    expect(parseGithubOwnerRepo(null)).toBeNull();

    expect(
      buildCreateTaskPrefillFromCreatedIssue({
        hosting: ISSUE_HOSTING.JIRA,
        projectId: 10,
        key: "ENG-42",
        title: "Add rate limiter",
      }),
    ).toBeNull();

    expect(
      buildCreateTaskPrefillFromCreatedIssue({
        hosting: ISSUE_HOSTING.GITHUB,
        projectId: null,
        key: "#77",
      }),
    ).toBeNull();

    expect(
      buildCreateTaskPrefillFromCreatedIssue({
        hosting: ISSUE_HOSTING.GITHUB,
        projectId: 10,
        key: "#77",
        number: 77,
        repo: "acme/web",
        labels: ["bug"],
        url: "https://github.com/acme/web/issues/77",
        title: "Fix crash",
      }),
    ).toEqual({
      projectId: 10,
      issueProvider: ISSUE_HOSTING.GITHUB,
      stepIndex: 1,
      issue: {
        key: "#77",
        number: 77,
        repo: "acme/web",
        summary: "Fix crash",
        status: "open",
        labels: ["bug"],
        url: "https://github.com/acme/web/issues/77",
      },
    });

    expect(
      buildCreateTaskPrefillFromGithubIssue(null, { key: "#42" }),
    ).toBeNull();
    expect(buildCreateTaskPrefillFromGithubIssue(10, null)).toBeNull();
    expect(
      buildCreateTaskPrefillFromGithubIssue(10, {
        key: "#42",
        repo: "acme/web",
        summary: "Add OAuth retry",
        status: "open",
        labels: ["enhancement"],
        url: "https://github.com/acme/web/issues/42",
      }),
    ).toEqual({
      projectId: 10,
      issueProvider: ISSUE_HOSTING.GITHUB,
      stepIndex: 1,
      issue: {
        key: "#42",
        number: 42,
        repo: "acme/web",
        summary: "Add OAuth retry",
        status: "open",
        labels: ["enhancement"],
        url: "https://github.com/acme/web/issues/42",
      },
    });
  });

  it("constructs validated GithubIssue numbers and models via smart constructors", () => {
    expect(GithubIssue.parseIssueNumber(42)).toBe(42);
    expect(GithubIssue.parseIssueNumber("42")).toBe(42);
    expect(GithubIssue.parseIssueNumber("#42")).toBe(42);
    expect(GithubIssue.parseIssueNumber("  #42  ")).toBe(42);
    expect(GithubIssue.parseIssueNumber(0)).toBeNull();
    expect(GithubIssue.parseIssueNumber(-5)).toBeNull();
    expect(GithubIssue.parseIssueNumber(1.5)).toBeNull();
    expect(GithubIssue.parseIssueNumber(Number.NaN)).toBeNull();
    expect(GithubIssue.parseIssueNumber(Number.POSITIVE_INFINITY)).toBeNull();
    expect(GithubIssue.parseIssueNumber("0")).toBeNull();
    expect(GithubIssue.parseIssueNumber("#")).toBeNull();
    expect(GithubIssue.parseIssueNumber("#12abc")).toBeNull();
    expect(GithubIssue.parseIssueNumber(null)).toBeNull();

    expect(GithubIssue.fromSummary(null)).toBeNull();
    expect(GithubIssue.fromSummary({ key: "   " })).toBeNull();

    const sourceLabels = ["bug"];
    const parsedSummary = GithubIssue.fromSummary({
      key: " #42 ",
      number: 0,
      repo: "acme/web",
      summary: "Handle retry",
      labels: sourceLabels,
    });
    expect(parsedSummary).toEqual({
      key: "#42",
      number: 42,
      repo: "acme/web",
      summary: "Handle retry",
      status: "open",
      labels: ["bug"],
      url: null,
    });
    sourceLabels.push("mutated");
    expect(parsedSummary?.labels).toEqual(["bug"]);

    expect(
      GithubIssue.fromCreated({ hosting: ISSUE_HOSTING.JIRA, key: "ENG-1" }),
    ).toBeNull();
    expect(
      GithubIssue.fromCreated({
        hosting: ISSUE_HOSTING.GITHUB,
        key: "#99",
        title: "Created issue",
      }),
    ).toEqual({
      key: "#99",
      number: 99,
      repo: "",
      summary: "Created issue",
      status: "open",
      labels: [],
      url: null,
    });
  });

  it("constructs JiraIssue models and builds step-2 CreateTaskDialog prefill for Jira issues", () => {
    expect(JiraIssue.fromSummary(null)).toBeNull();
    expect(JiraIssue.fromSummary({ key: "   " })).toBeNull();

    const jiraIssue = JiraIssue.fromSummary({
      key: " SF-42 ",
      summary: " Add JQL config ",
      status: " In Progress ",
      priority: " High ",
      issue_type: " Story ",
      assignee: " Ada Lovelace ",
      updated: " 2026-12-01T10:00:00Z ",
      url: " https://acme.atlassian.net/browse/SF-42 ",
    });
    expect(jiraIssue).toEqual({
      key: "SF-42",
      summary: "Add JQL config",
      status: "In Progress",
      priority: "High",
      issue_type: "Story",
      assignee: "Ada Lovelace",
      updated: "2026-12-01T10:00:00Z",
      url: "https://acme.atlassian.net/browse/SF-42",
    });

    expect(buildCreateTaskPrefillFromJiraIssue(null, jiraIssue)).toBeNull();
    expect(buildCreateTaskPrefillFromJiraIssue(10, null)).toBeNull();
    expect(buildCreateTaskPrefillFromJiraIssue(10, jiraIssue)).toEqual({
      projectId: 10,
      issueProvider: ISSUE_HOSTING.JIRA,
      stepIndex: 1,
      issue: jiraIssue,
    });

    expect(
      buildCreateTaskPrefillFromProjectIssue(
        { id: 10, issue_source: "jira" },
        jiraIssue,
      ),
    ).toEqual({
      projectId: 10,
      issueProvider: ISSUE_HOSTING.JIRA,
      stepIndex: 1,
      issue: jiraIssue,
    });

    expect(
      buildCreateTaskPrefillFromProjectIssue(
        { id: 10, issue_source: "github" },
        { key: "#42", repo: "acme/web", summary: "Fix bug" },
      ),
    ).toEqual({
      projectId: 10,
      issueProvider: ISSUE_HOSTING.GITHUB,
      stepIndex: 1,
      issue: {
        key: "#42",
        number: 42,
        repo: "acme/web",
        summary: "Fix bug",
        status: "open",
        labels: [],
        url: null,
      },
    });
  });

  it("formats updated and no-changes toasts for refined issues", () => {
    expect(
      formatIssueUpdatedToast({
        hosting: ISSUE_HOSTING.GITHUB,
        key: "#42",
        url: "https://github.com/acme/web/issues/42",
      }),
    ).toEqual({
      message: "Updated GitHub issue #42.",
      type: "success",
      inlineLink: {
        text: "#42",
        url: "https://github.com/acme/web/issues/42",
      },
      persistent: true,
    });

    expect(
      formatIssueUpdatedToast({
        hosting: ISSUE_HOSTING.JIRA,
        key: "ENG-42",
        url: "https://acme.atlassian.net/browse/ENG-42",
      }),
    ).toEqual({
      message: "Updated Jira issue ENG-42.",
      type: "success",
      linkUrl: "https://acme.atlassian.net/browse/ENG-42",
      linkLabel: "Open ENG-42",
      persistent: true,
    });

    expect(formatIssueNoChangesToast("#42")).toEqual({
      message: "Issue #42 needs no changes.",
      type: "success",
    });
  });

  it("parses [owner, repo] tuples and formats GitHub repository URLs", () => {
    expect(parseGithubRepoPair([" acme ", " klingkrunk "])).toEqual({
      owner: "acme",
      repo: "klingkrunk",
    });
    expect(parseGithubRepoPair(null)).toBeNull();
    expect(parseGithubRepoPair(["acme"])).toBeNull();
    expect(parseGithubRepoPair(["", "klingkrunk"])).toBeNull();
    expect(parseGithubRepoPair(["acme", "   "])).toBeNull();

    expect(formatGithubRepoUrl(["acme", "klingkrunk"])).toBe(
      "https://github.com/acme/klingkrunk",
    );
    expect(formatGithubRepoUrl({ owner: "acme", repo: "klingkrunk" })).toBe(
      "https://github.com/acme/klingkrunk",
    );
    expect(formatGithubRepoUrl(null)).toBeNull();
    expect(formatGithubRepoUrl(["", "klingkrunk"])).toBeNull();
  });
});
