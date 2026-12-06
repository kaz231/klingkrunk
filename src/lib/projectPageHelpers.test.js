import { describe, expect, it } from "vitest";
import {
  PROJECT_GIT_STATUS,
  buildProjectPageInfo,
  formatProjectGitBranch,
} from "./projectPageHelpers.js";

describe("formatProjectGitBranch", () => {
  it("formats a normal git branch", () => {
    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: "main",
        is_detached: false,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.BRANCH,
      branch: "main",
      label: "main",
      title: "Git branch: main",
      isRepo: true,
      isDetached: false,
    });
  });

  it("formats detached HEAD with a named ref or commit hash", () => {
    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: "release/v2",
        is_detached: true,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.DETACHED,
      branch: "release/v2",
      label: "release/v2 (detached)",
      title: "Detached HEAD at release/v2",
      isRepo: true,
      isDetached: true,
    });
  });

  it("falls back to HEAD when detached branch name is null or blank", () => {
    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: null,
        is_detached: true,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.DETACHED,
      branch: "HEAD",
      label: "HEAD (detached)",
      title: "Detached HEAD at HEAD",
      isRepo: true,
      isDetached: true,
    });

    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: "   ",
        is_detached: true,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.DETACHED,
      branch: "HEAD",
      label: "HEAD (detached)",
      title: "Detached HEAD at HEAD",
      isRepo: true,
      isDetached: true,
    });
  });

  it("handles non-git directories cleanly", () => {
    expect(
      formatProjectGitBranch({
        is_repo: false,
        branch: null,
        is_detached: false,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.NON_REPO,
      branch: null,
      label: "Not a git repository",
      title: "Directory is not a git repository",
      isRepo: false,
      isDetached: false,
    });
  });

  it("handles null or undefined git info without throwing", () => {
    const expected = {
      status: PROJECT_GIT_STATUS.UNAVAILABLE,
      branch: null,
      label: "Unavailable",
      title: "Git status unavailable",
      isRepo: false,
      isDetached: false,
    };

    expect(formatProjectGitBranch(null)).toEqual(expected);
    expect(formatProjectGitBranch(undefined)).toEqual(expected);
  });

  it("falls back to HEAD when is_repo is true but branch is missing", () => {
    expect(
      formatProjectGitBranch({
        is_repo: true,
        branch: null,
        is_detached: false,
      }),
    ).toEqual({
      status: PROJECT_GIT_STATUS.BRANCH,
      branch: "HEAD",
      label: "HEAD",
      title: "Git branch: HEAD",
      isRepo: true,
      isDetached: false,
    });
  });
});

describe("buildProjectPageInfo", () => {
  it("builds normalized project display info", () => {
    const info = buildProjectPageInfo(
      {
        id: 1,
        name: "  klingkrunk  ",
        path: " /Users/dev/Projects/klingkrunk ",
        github_connector_id: null,
        slack_connector_id: null,
        created_at: "2026-11-28T10:00:00Z",
        updated_at: "2026-11-28T10:00:00Z",
      },
      { is_repo: true, branch: "feat/project-page", is_detached: false },
    );

    expect(info.name).toBe("klingkrunk");
    expect(info.path).toBe("/Users/dev/Projects/klingkrunk");
    expect(info.issueSource).toBe("jira");
    expect(info.git.status).toBe(PROJECT_GIT_STATUS.BRANCH);
    expect(info.git.branch).toBe("feat/project-page");
  });

  it("uses saved github issue_source when present and falls back safely when fields are missing", () => {
    const ghInfo = buildProjectPageInfo(
      {
        id: 2,
        name: "gh-proj",
        path: "/tmp/gh",
        issue_source: "github",
      },
      null,
    );
    expect(ghInfo.issueSource).toBe("github");

    const info = buildProjectPageInfo(null, null);
    expect(info.name).toBe("Untitled project");
    expect(info.path).toBe("");
    expect(info.issueSource).toBe("jira");
    expect(info.git.status).toBe(PROJECT_GIT_STATUS.UNAVAILABLE);
  });
});
