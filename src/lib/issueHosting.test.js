import { describe, expect, it } from "vitest";
import { TOAST_TYPE } from "./ToastBanner.svelte";
import {
  formatIssueCreatedToast,
  formatIssueHostingLabel,
  ISSUE_HOSTING,
  isGithubHosting,
  isJiraHosting,
} from "./issueHosting.js";

describe("issueHosting helpers", () => {
  it("identifies Jira and GitHub hosting via enum constants", () => {
    expect(isJiraHosting(ISSUE_HOSTING.JIRA)).toBe(true);
    expect(isJiraHosting(ISSUE_HOSTING.GITHUB)).toBe(false);
    expect(isGithubHosting(ISSUE_HOSTING.GITHUB)).toBe(true);
    expect(isGithubHosting(ISSUE_HOSTING.JIRA)).toBe(false);
    expect(formatIssueHostingLabel(ISSUE_HOSTING.JIRA)).toBe("Jira");
    expect(formatIssueHostingLabel(ISSUE_HOSTING.GITHUB)).toBe("GitHub");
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

    expect(
      formatIssueCreatedToast({
        hosting: ISSUE_HOSTING.GITHUB,
        key: "#77",
        url: "https://github.com/acme/web/issues/77",
      }),
    ).toEqual({
      message: "Created GitHub issue #77.",
      type: TOAST_TYPE.SUCCESS,
      linkUrl: "https://github.com/acme/web/issues/77",
      linkLabel: "Open #77",
      persistent: true,
    });
  });
});
