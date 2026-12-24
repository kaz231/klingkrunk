// @ts-check
import { appDir } from "$lib/shared/utils/appDir.js";
import {
  GH_ASSIGNED_TO_ME,
  isGithubHosting,
} from "$lib/shared/utils/issueHosting.js";

export const MY_OPEN_JQL =
  "assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC";
export { GH_ASSIGNED_TO_ME };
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
 * Normalizes an optional base branch name, returning null for empty or whitespace-only inputs.
 * @param {string | null | undefined} value
 * @returns {string | null}
 */
function normalizeBaseBranch(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Builds the 15-key CreateTaskParams payload expected by `createTask` in `src/lib/features/tasks/api.js`.
 * @param {{
 *   projectId: number,
 *   issueProvider: string,
 *   detectedGithubRepo?: [string, string] | null,
 *   selectedIssue: Record<string, any>,
 *   detail?: Record<string, any> | null,
 *   worktreeName: string,
 *   additionalContext?: string | null,
 *   workflowId?: number | null,
 *   baseBranch?: string | null,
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
  baseBranch = null,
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
    baseBranch: normalizeBaseBranch(baseBranch),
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
