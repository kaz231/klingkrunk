// @ts-check
import { normalizeIssueSource } from "./issueHosting.js";

export const PROJECT_GIT_STATUS = Object.freeze({
  BRANCH: "branch",
  DETACHED: "detached",
  NON_REPO: "non_repo",
  UNAVAILABLE: "unavailable",
});

/**
 * @typedef {Object} FormattedProjectGitBranch
 * @property {string} status
 * @property {string | null} branch
 * @property {string} label
 * @property {string} title
 * @property {boolean} isRepo
 * @property {boolean} isDetached
 */

/**
 * Format git repository and branch state for display on the project page.
 * Handles normal branches, detached HEAD, non-git directories, and missing git info.
 *
 * @param {import("./api/projects.js").GitInfo | null | undefined} gitInfo
 * @returns {FormattedProjectGitBranch}
 */
export function formatProjectGitBranch(gitInfo) {
  if (!gitInfo || typeof gitInfo !== "object") {
    return {
      status: PROJECT_GIT_STATUS.UNAVAILABLE,
      branch: null,
      label: "Unavailable",
      title: "Git status unavailable",
      isRepo: false,
      isDetached: false,
    };
  }

  if (!gitInfo.is_repo) {
    return {
      status: PROJECT_GIT_STATUS.NON_REPO,
      branch: null,
      label: "Not a git repository",
      title: "Directory is not a git repository",
      isRepo: false,
      isDetached: false,
    };
  }

  const normalizedBranch =
    typeof gitInfo.branch === "string" ? gitInfo.branch.trim() : "";
  const branch = normalizedBranch || "HEAD";

  if (gitInfo.is_detached) {
    return {
      status: PROJECT_GIT_STATUS.DETACHED,
      branch,
      label: `${branch} (detached)`,
      title: `Detached HEAD at ${branch}`,
      isRepo: true,
      isDetached: true,
    };
  }

  return {
    status: PROJECT_GIT_STATUS.BRANCH,
    branch,
    label: branch,
    title: `Git branch: ${branch}`,
    isRepo: true,
    isDetached: false,
  };
}

/**
 * Build the normalized display model for the project page.
 *
 * @param {import("./api/projects.js").Project | null | undefined} project
 * @param {import("./api/projects.js").GitInfo | null | undefined} gitInfo
 * @returns {{ name: string, path: string, issueSource: "jira" | "github", git: FormattedProjectGitBranch }}
 */
export function buildProjectPageInfo(project, gitInfo) {
  const name =
    typeof project?.name === "string" && project.name.trim()
      ? project.name.trim()
      : "Untitled project";
  const path = typeof project?.path === "string" ? project.path.trim() : "";

  return {
    name,
    path,
    issueSource: normalizeIssueSource(project?.issue_source),
    git: formatProjectGitBranch(gitInfo),
  };
}
