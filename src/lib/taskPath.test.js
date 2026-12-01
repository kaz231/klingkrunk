// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildCreateTaskPayload,
  formatWorktreePreviewPath,
  getProjectDirName,
  sanitizeWorktreeDirName,
} from "./taskPath.js";

describe("taskPath", () => {
  describe("getProjectDirName", () => {
    it("extracts trailing directory name across POSIX and Windows separators", () => {
      expect(getProjectDirName("/Users/dev/Projects/KlingKrunk")).toBe(
        "KlingKrunk",
      );
      expect(getProjectDirName("/Users/dev/Projects/KlingKrunk///")).toBe(
        "KlingKrunk",
      );
      expect(getProjectDirName("C:\\Repos\\My App\\")).toBe("My App");
      expect(getProjectDirName("KlingKrunk")).toBe("KlingKrunk");
    });

    it("returns empty string for root, blank, or non-string inputs", () => {
      expect(getProjectDirName("/")).toBe("");
      expect(getProjectDirName("\\\\")).toBe("");
      expect(getProjectDirName("")).toBe("");
      expect(getProjectDirName("   ")).toBe("");
      expect(getProjectDirName(null)).toBe("");
      expect(getProjectDirName(undefined)).toBe("");
    });
  });

  describe("sanitizeWorktreeDirName", () => {
    it("replaces slashes with hyphens and trims leading/trailing hyphens", () => {
      expect(sanitizeWorktreeDirName("  feat/SF-1/fix-bug  ")).toBe(
        "feat-SF-1-fix-bug",
      );
      expect(sanitizeWorktreeDirName("/leading-and-trailing/")).toBe(
        "leading-and-trailing",
      );
      expect(sanitizeWorktreeDirName("///")).toBe("");
      expect(sanitizeWorktreeDirName(null)).toBe("");
    });
  });

  describe("formatWorktreePreviewPath", () => {
    it("formats ~/.sfapp/worktrees/<project>/<sanitized-branch>", () => {
      expect(
        formatWorktreePreviewPath(
          "/Users/dev/Projects/KlingKrunk/",
          "feat/SF-1-fix",
        ),
      ).toBe("~/.sfapp/worktrees/KlingKrunk/feat-SF-1-fix");
    });

    it("returns empty string when project dir or sanitized branch is empty", () => {
      expect(formatWorktreePreviewPath("/", "feat/SF-1")).toBe("");
      expect(formatWorktreePreviewPath("/tmp/app", "///")).toBe("");
      expect(formatWorktreePreviewPath("", "")).toBe("");
    });
  });

  describe("buildCreateTaskPayload", () => {
    it("builds exact 14-key CreateTaskParams for GitHub with detail overrides and additionalContext", () => {
      const payload = buildCreateTaskPayload({
        projectId: 7,
        issueProvider: "github",
        detectedGithubRepo: ["acme", "app"],
        selectedIssue: {
          key: "#12",
          summary: "Short summary",
          status: "open",
        },
        detail: {
          key: "#12",
          summary: "Full summary",
          status: "open",
          priority: "High",
          issue_type: "bug",
          assignee: "octocat",
          description: "Detailed body",
          url: "https://github.com/acme/app/issues/12",
        },
        worktreeName: "  fix/gh-12  ",
        additionalContext: "  Focus on auth edge cases.\nKeep API stable.  ",
        workflowId: 3,
      });

      expect(payload).toEqual({
        projectId: 7,
        issueProvider: "github",
        issueRepo: "acme/app",
        issueKey: "#12",
        issueSummary: "Full summary",
        issueStatus: "open",
        issuePriority: "High",
        issueType: "bug",
        issueAssignee: "octocat",
        issueDescription: "Detailed body",
        issueUrl: "https://github.com/acme/app/issues/12",
        worktreeName: "fix/gh-12",
        additionalContext: "Focus on auth edge cases.\nKeep API stable.",
        workflowId: 3,
      });
    });

    it("falls back to selectedIssue and normalizes empty/whitespace additionalContext to null", () => {
      for (const emptyContext of [undefined, null, "", "   \n\t  "]) {
        const payload = buildCreateTaskPayload({
          projectId: 2,
          issueProvider: "jira",
          detectedGithubRepo: ["ignored", "repo"],
          selectedIssue: { key: "SF-9", summary: "Jira task" },
          detail: null,
          worktreeName: "SF-9-jira-task",
          additionalContext: emptyContext,
          workflowId: undefined,
        });

        expect(payload).toEqual({
          projectId: 2,
          issueProvider: "jira",
          issueRepo: null,
          issueKey: "SF-9",
          issueSummary: "Jira task",
          issueStatus: null,
          issuePriority: null,
          issueType: null,
          issueAssignee: null,
          issueDescription: "",
          issueUrl: null,
          worktreeName: "SF-9-jira-task",
          additionalContext: null,
          workflowId: null,
        });
      }
    });
  });
});
