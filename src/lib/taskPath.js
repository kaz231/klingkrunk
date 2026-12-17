// @ts-check
import { appDir } from "./appDir.js";
import { isGithubHosting } from "./issueHosting.js";

export const MY_OPEN_JQL =
  "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";
export const GH_ASSIGNED_TO_ME = "is:open assignee:@me";
export const ADDITIONAL_CONTEXT_PLACEHOLDER = "{additional_context}";
export const DEFAULT_ADDITIONAL_CONTEXT = "None";

/**
 * Extracts the final directory name from a POSIX or Windows project path.
 * Mirrors `project_dir_name` in `src-tauri/src/worktree.rs`.
 * @param {string | null | undefined} projectPath
 * @returns {string}
 */
export function getProjectDirName(projectPath) {
  if (typeof projectPath !== "string" || !projectPath.trim()) return "";
  const trimmed = projectPath.trim().replace(/[/\\]+$/, "");
  if (!trimmed) return "";
  const lastSlash = Math.max(
    trimmed.lastIndexOf("/"),
    trimmed.lastIndexOf("\\"),
  );
  return lastSlash >= 0 ? trimmed.slice(lastSlash + 1) : trimmed;
}

/**
 * Sanitizes a branch name into a worktree directory name.
 * Mirrors `sanitize_worktree_dir_name` in `src-tauri/src/worktree.rs`.
 * @param {string | null | undefined} branchName
 * @returns {string}
 */
export function sanitizeWorktreeDirName(branchName) {
  return String(branchName ?? "")
    .trim()
    .replace(/\//g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Formats the display preview path inside `~/.sfapp/worktrees/...`.
 * @param {string | null | undefined} projectPath
 * @param {string | null | undefined} branchName
 * @returns {string}
 */
export function formatWorktreePreviewPath(projectPath, branchName) {
  const projectDir = getProjectDirName(projectPath);
  const dirName = sanitizeWorktreeDirName(branchName);
  if (!projectDir || !dirName) return "";
  return appDir(`worktrees/${projectDir}/${dirName}`);
}

/**
 * Normalizes optional additional context text, returning null for empty or whitespace-only inputs.
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
function normalizeAdditionalContext(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Strips any leading `origin/` prefix from a branch ref without duplicating it.
 * @param {string | null | undefined} branch
 * @returns {string}
 */
export function normalizeOriginSourceBranch(branch) {
  const trimmed = typeof branch === "string" ? branch.trim() : "";
  if (!trimmed) return "";
  if (trimmed.startsWith("origin/")) {
    return trimmed.slice("origin/".length).trim();
  }
  return trimmed;
}

/**
 * Resolves checkbox availability, label, target ref, and disabled tooltip for the
 * opt-in `origin` worktree base branch option.
 * @param {{
 *   workflowBaseBranch?: string | null,
 *   gitInfo?: { is_repo?: boolean, branch?: string | null, is_detached?: boolean } | null,
 *   remoteBranches?: string[] | null,
 *   checkingOrigin?: boolean,
 *   fetchError?: string | null,
 * }} [params]
 * @returns {{
 *   sourceBranch: string | null,
 *   targetRef: string | null,
 *   available: boolean,
 *   label: string,
 *   tooltipText: string,
 * }}
 */
export function resolveOriginWorktreeOption({
  workflowBaseBranch = null,
  gitInfo = null,
  remoteBranches = [],
  checkingOrigin = false,
  fetchError = null,
} = {}) {
  const trimmedWorkflowBase =
    typeof workflowBaseBranch === "string" ? workflowBaseBranch.trim() : "";
  const normalizedFetchError =
    typeof fetchError === "string" && fetchError.trim()
      ? fetchError.trim()
      : "";

  let sourceBranch = "";
  let unavailableReason = "";

  if (trimmedWorkflowBase) {
    sourceBranch = normalizeOriginSourceBranch(trimmedWorkflowBase);
    if (!sourceBranch) {
      unavailableReason = "Workflow base branch is invalid.";
    }
  } else if (gitInfo?.is_repo && gitInfo?.is_detached) {
    unavailableReason =
      "Origin is unavailable while HEAD is detached and the workflow has no base branch.";
  } else if (gitInfo?.is_repo && typeof gitInfo.branch === "string") {
    sourceBranch = normalizeOriginSourceBranch(gitInfo.branch);
    if (!sourceBranch) {
      unavailableReason = "Current local branch could not be detected.";
    }
  } else if (checkingOrigin) {
    unavailableReason = "Checking origin branches...";
  } else {
    unavailableReason = "Current local branch could not be detected.";
  }

  if (!sourceBranch) {
    return {
      sourceBranch: null,
      targetRef: null,
      available: false,
      label: "Base worktree on origin",
      tooltipText: unavailableReason,
    };
  }

  const targetRef = `origin/${sourceBranch}`;
  const label = `Base worktree on ${targetRef}`;

  if (checkingOrigin) {
    return {
      sourceBranch,
      targetRef,
      available: false,
      label,
      tooltipText: `Checking ${targetRef}...`,
    };
  }

  const hasRemoteBranch =
    Array.isArray(remoteBranches) && remoteBranches.includes(sourceBranch);

  if (!hasRemoteBranch) {
    return {
      sourceBranch,
      targetRef,
      available: false,
      label,
      tooltipText: normalizedFetchError
        ? `${targetRef} was not found on origin (git fetch failed).`
        : `${targetRef} does not exist on origin.`,
    };
  }

  return {
    sourceBranch,
    targetRef,
    available: true,
    label,
    tooltipText: "",
  };
}

/**
 * Builds the 15-key CreateTaskParams payload expected by `createTask` in `src/lib/api/tasks.js`.
 * @param {{
 *   projectId: number,
 *   issueProvider: string,
 *   detectedGithubRepo?: [string, string] | null,
 *   selectedIssue: Record<string, any>,
 *   detail?: Record<string, any> | null,
 *   worktreeName: string,
 *   additionalContext?: string | null,
 *   workflowId?: number | null,
 *   useOrigin?: boolean,
 * }} params
 */
export function buildCreateTaskPayload({
  projectId,
  issueProvider,
  detectedGithubRepo = null,
  selectedIssue,
  detail = null,
  worktreeName,
  additionalContext = null,
  workflowId = null,
  useOrigin = false,
}) {
  const issueRepo =
    isGithubHosting(issueProvider) && detectedGithubRepo
      ? `${detectedGithubRepo[0]}/${detectedGithubRepo[1]}`
      : null;

  return {
    projectId,
    issueProvider,
    issueRepo,
    issueKey: detail?.key ?? selectedIssue.key,
    issueSummary: detail?.summary ?? selectedIssue.summary,
    issueStatus: detail?.status ?? selectedIssue.status ?? null,
    issuePriority: detail?.priority ?? selectedIssue.priority ?? null,
    issueType: detail?.issue_type ?? selectedIssue.issue_type ?? null,
    issueAssignee: detail?.assignee ?? selectedIssue.assignee ?? null,
    issueDescription: detail?.description ?? "",
    issueUrl: detail?.url ?? selectedIssue.url ?? null,
    worktreeName: String(worktreeName ?? "").trim(),
    additionalContext: normalizeAdditionalContext(additionalContext),
    workflowId: workflowId ?? null,
    useOrigin: Boolean(useOrigin),
  };
}

/**
 * Builds the 2-step descriptor array for `MultiStepDialog`.
 * @param {{
 *   selectedProject: unknown,
 *   selectedIssue: unknown,
 *   worktreeName: string,
 *   creating: boolean,
 * }} params
 */
export function buildCreateTaskWizardSteps({
  selectedProject,
  selectedIssue,
  worktreeName,
  creating,
}) {
  const hasProjectAndIssue =
    selectedProject !== null &&
    selectedProject !== undefined &&
    selectedIssue !== null &&
    selectedIssue !== undefined;

  return [
    {
      id: "select-task",
      title: "New Task — Select Task",
      canProceed: hasProjectAndIssue,
    },
    {
      id: "select-workflow",
      title: "New Task — Select Workflow",
      canProceed:
        hasProjectAndIssue &&
        String(worktreeName ?? "").trim().length > 0 &&
        !creating,
    },
  ];
}
