import { describe, expect, it } from "vitest";
import { ISSUE_HOSTING } from "../issueHosting.js";
import {
  getMcpBlockedReason,
  makeDraftRequestId,
  parseGithubOwnerRepo,
} from "./specRunner.js";

describe("specRunner helpers", () => {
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
});
