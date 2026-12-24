// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  buildCreateTaskPayload,
  buildCreateTaskWizardSteps,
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
        baseBranch: null,
      });
    });

    it("falls back to selectedIssue and normalizes empty/whitespace additionalContext and baseBranch to null", () => {
      for (const emptyText of [undefined, null, "", "   \n\t  "]) {
        const payload = buildCreateTaskPayload({
          projectId: 2,
          issueProvider: "jira",
          detectedGithubRepo: ["ignored", "repo"],
          selectedIssue: { key: "SF-9", summary: "Jira task" },
          detail: null,
          worktreeName: "SF-9-jira-task",
          additionalContext: emptyText,
          workflowId: undefined,
          baseBranch: emptyText,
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
          baseBranch: null,
        });
      }

      const originPayload = buildCreateTaskPayload({
        projectId: 2,
        issueProvider: "jira",
        selectedIssue: { key: "SF-9", summary: "Jira task" },
        worktreeName: "SF-9-jira-task",
        baseBranch: "  origin/develop  ",
      });
      expect(originPayload.baseBranch).toBe("origin/develop");
    });
  });

  describe("buildCreateTaskWizardSteps", () => {
    it("returns two steps (Select Task and Select Workflow) with expected ids and titles", () => {
      const steps = buildCreateTaskWizardSteps({
        selectedProject: { id: 1 },
        selectedIssue: { key: "SF-1" },
        worktreeName: "feat/SF-1-test",
        creating: false,
      });

      expect(steps).toEqual([
        {
          id: "select-task",
          title: "New Task — Select Task",
          canProceed: true,
        },
        {
          id: "select-workflow",
          title: "New Task — Select Workflow",
          canProceed: true,
        },
      ]);
    });

    it("requires both project and issue to proceed from Step 1", () => {
      expect(
        buildCreateTaskWizardSteps({
          selectedProject: null,
          selectedIssue: null,
          worktreeName: "",
          creating: false,
        })[0].canProceed,
      ).toBe(false);

      expect(
        buildCreateTaskWizardSteps({
          selectedProject: { id: 1 },
          selectedIssue: null,
          worktreeName: "",
          creating: false,
        })[0].canProceed,
      ).toBe(false);

      expect(
        buildCreateTaskWizardSteps({
          selectedProject: null,
          selectedIssue: { key: "SF-1" },
          worktreeName: "",
          creating: false,
        })[0].canProceed,
      ).toBe(false);

      expect(
        buildCreateTaskWizardSteps({
          selectedProject: { id: 1 },
          selectedIssue: { key: "SF-1" },
          worktreeName: "",
          creating: false,
        })[0].canProceed,
      ).toBe(true);
    });

    it("disables Step 2 proceed when branch name is empty or creating is true", () => {
      expect(
        buildCreateTaskWizardSteps({
          selectedProject: { id: 1 },
          selectedIssue: { key: "SF-1" },
          worktreeName: "   ",
          creating: false,
        })[1].canProceed,
      ).toBe(false);

      expect(
        buildCreateTaskWizardSteps({
          selectedProject: { id: 1 },
          selectedIssue: { key: "SF-1" },
          worktreeName: "feat/SF-1",
          creating: true,
        })[1].canProceed,
      ).toBe(false);
    });
  });
});
