// @ts-check
import * as issueSpecsApi from "../api/issueSpecs.js";
import { detectProjectGithubRepo } from "../api/projects.js";
import {
  ISSUE_HOSTING,
  isJiraHosting,
  parseGithubOwnerRepo,
} from "../issueHosting.js";

export { parseGithubOwnerRepo };

/**
 * Returns whether `IssueSpecRunner` has active unsaved input, a draft, or an
 * in-flight generation/creation request that should guard against navigation.
 *
 * @param {{
 *   userDescription?: string | null,
 *   generating?: boolean,
 *   creating?: boolean,
 *   draft?: unknown,
 *   draftTitle?: string | null,
 *   draftDescription?: string | null,
 *   draftSubtasks?: Array<{ title?: string | null, description?: string | null }> | null,
 * }} [state]
 * @returns {boolean}
 */
export function hasActiveIssueSpecWork({
  userDescription = "",
  generating = false,
  creating = false,
  draft = null,
  draftTitle = "",
  draftDescription = "",
  draftSubtasks = [],
} = {}) {
  return (
    Boolean(generating) ||
    Boolean(creating) ||
    Boolean(userDescription?.trim()) ||
    Boolean(draft) ||
    Boolean(draftTitle?.trim()) ||
    Boolean(draftDescription?.trim()) ||
    (Array.isArray(draftSubtasks) && draftSubtasks.length > 0)
  );
}

/**
 * @returns {string}
 */
export function makeDraftRequestId() {
  if (
    typeof crypto !== "undefined" &&
    typeof crypto.randomUUID === "function"
  ) {
    return crypto.randomUUID();
  }
  return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * @param {{
 *   spec: import("../api/issueSpecs.js").IssueSpec | null | undefined,
 *   atlassianConnected: boolean,
 *   atlassianHasWriteScope: boolean,
 *   githubConnected: boolean,
 * }} ctx
 * @returns {string | null}
 */
export function getMcpBlockedReason({
  spec,
  atlassianConnected,
  atlassianHasWriteScope,
  githubConnected,
}) {
  if (!spec) return null;
  if (isJiraHosting(spec.issue_hosting)) {
    if (!atlassianConnected) {
      return "Atlassian MCP is not connected. Connect it in Settings to create Jira issues.";
    }
    if (!atlassianHasWriteScope) {
      return "Atlassian MCP needs Jira write permission. Reconnect Atlassian in Settings to create issues.";
    }
  } else if (!githubConnected) {
    return "No GitHub account is connected. Connect GitHub in Settings to create GitHub issues.";
  }
  return null;
}

/**
 * Resolves `{ owner, repo }` from a spec's explicit `github_repo` or falls back
 * to detecting the git remote from `spec.project_path`.
 *
 * @param {Pick<import("../api/issueSpecs.js").IssueSpec, "github_repo" | "project_path">} spec
 * @param {(path: string) => Promise<[string, string] | null>} [detectRepo]
 * @returns {Promise<{ owner: string, repo: string }>}
 */
export async function resolveGithubOwnerRepo(
  spec,
  detectRepo = detectProjectGithubRepo,
) {
  let full = spec.github_repo?.trim() ?? "";
  if (!full && spec.project_path) {
    const detected = await detectRepo(spec.project_path);
    if (detected && detected.length === 2) {
      full = `${detected[0]}/${detected[1]}`;
    }
  }
  const parsed = parseGithubOwnerRepo(full);
  if (!parsed) {
    throw new Error(
      "Could not determine GitHub repository (owner/repo). Edit this spec to set the repository.",
    );
  }
  return parsed;
}

/**
 * Formats a partial sub-task creation error reporting the main issue key and each failed sub-task.
 *
 * @param {string} mainIssueKey
 * @param {number} createdCount
 * @param {number} totalCount
 * @param {import("../api/issueSpecs.js").FailedSubtaskCreation[]} failedSubtasks
 * @returns {string}
 */
export function formatPartialSubtaskCreationError(
  mainIssueKey,
  createdCount,
  totalCount,
  failedSubtasks,
) {
  const details = failedSubtasks
    .map((f) => `"${f.title || `Sub-task ${f.index + 1}`}" (${f.error})`)
    .join("; ");
  return `Created main issue ${mainIssueKey} (${createdCount} of ${totalCount} sub-tasks created), but failed to create sub-tasks: ${details}. Created issues were kept.`;
}

/**
 * Normalizes draft sub-tasks into `{ title, description }[]`.
 *
 * @param {unknown} rawSubtasks
 * @returns {import("../api/issueSpecs.js").SubtaskDraft[]}
 */
export function normalizeDraftSubtasks(rawSubtasks) {
  if (!Array.isArray(rawSubtasks)) return [];
  return rawSubtasks.map((sub) => ({
    title: String(sub?.title ?? ""),
    description: String(sub?.description ?? ""),
  }));
}

/**
 * Validates edited draft fields before creating issues on Jira/GitHub.
 *
 * @param {{
 *   spec: Pick<import("../api/issueSpecs.js").IssueSpec, "split_subtasks"> | null | undefined,
 *   draftTitle: string,
 *   draftSubtasks?: import("../api/issueSpecs.js").SubtaskDraft[],
 * }} params
 * @returns {string | null}
 */
export function validateDraftForApproval({
  spec,
  draftTitle,
  draftSubtasks = [],
}) {
  if (!String(draftTitle ?? "").trim()) {
    return "Issue title cannot be empty.";
  }
  if (spec?.split_subtasks) {
    if (!Array.isArray(draftSubtasks) || draftSubtasks.length === 0) {
      return "At least one sub-task is required.";
    }
    const emptyIdx = draftSubtasks.findIndex(
      (s) => !String(s?.title ?? "").trim(),
    );
    if (emptyIdx !== -1) {
      return `Sub-task ${emptyIdx + 1} title cannot be empty.`;
    }
  }
  return null;
}

/**
 * Creates a Jira or GitHub issue (and sub-tasks when split mode is enabled) for the given spec
 * and returns a normalized created-issue summary.
 *
 * @param {{
 *   spec: import("../api/issueSpecs.js").IssueSpec,
 *   title: string,
 *   description: string,
 *   subtasks?: import("../api/issueSpecs.js").SubtaskDraft[],
 *   deps?: {
 *     createAtlassianIssue?: typeof issueSpecsApi.createAtlassianIssue,
 *     createAtlassianIssueWithSubtasks?: typeof issueSpecsApi.createAtlassianIssueWithSubtasks,
 *     createGithubIssue?: typeof issueSpecsApi.createGithubIssue,
 *     createGithubIssueWithSubtasks?: typeof issueSpecsApi.createGithubIssueWithSubtasks,
 *     detectProjectGithubRepo?: typeof detectProjectGithubRepo,
 *   },
 * }} params
 * @returns {Promise<{
 *   hosting: string,
 *   projectId: number | null,
 *   key: string,
 *   url: string | null,
 *   title: string,
 *   number?: number | null,
 *   repo?: string,
 *   labels?: string[],
 *   subtaskCount?: number,
 * }>}
 */
export async function createIssueForSpec({
  spec,
  title,
  description,
  subtasks = [],
  deps,
}) {
  const detectRepo = deps?.detectProjectGithubRepo ?? detectProjectGithubRepo;
  const hasSplitSubtasks =
    Boolean(spec.split_subtasks) &&
    Array.isArray(subtasks) &&
    subtasks.length > 0;
  const normalizedSubtasks = hasSplitSubtasks
    ? subtasks.map((s) => ({
        title: String(s.title ?? "").trim(),
        description: String(s.description ?? ""),
      }))
    : [];

  if (isJiraHosting(spec.issue_hosting)) {
    if (hasSplitSubtasks) {
      const createJiraWithSubtasks =
        deps?.createAtlassianIssueWithSubtasks ??
        issueSpecsApi.createAtlassianIssueWithSubtasks;
      const result = await createJiraWithSubtasks({
        projectKey: spec.jira_project_key ?? "",
        issueTypeName: spec.jira_issue_type ?? "",
        summary: title,
        description,
        labels: spec.labels ?? [],
        subtasks: normalizedSubtasks,
      });
      if (result.failed_subtasks?.length > 0) {
        throw new Error(
          formatPartialSubtaskCreationError(
            result.main_issue.key,
            result.subtasks?.length ?? 0,
            normalizedSubtasks.length,
            result.failed_subtasks,
          ),
        );
      }
      return {
        hosting: ISSUE_HOSTING.JIRA,
        projectId: spec.project_id ?? null,
        key: result.main_issue.key,
        url: result.main_issue.url,
        title: result.main_issue.summary || title,
        subtaskCount: result.subtasks?.length ?? normalizedSubtasks.length,
      };
    }

    const createJira =
      deps?.createAtlassianIssue ?? issueSpecsApi.createAtlassianIssue;
    const created = await createJira({
      projectKey: spec.jira_project_key ?? "",
      issueTypeName: spec.jira_issue_type ?? "",
      summary: title,
      description,
      labels: spec.labels ?? [],
    });
    return {
      hosting: ISSUE_HOSTING.JIRA,
      projectId: spec.project_id ?? null,
      key: created.key,
      url: created.url,
      title: created.summary || title,
    };
  }

  const { owner, repo } = await resolveGithubOwnerRepo(spec, detectRepo);
  if (hasSplitSubtasks) {
    const createGhWithSubtasks =
      deps?.createGithubIssueWithSubtasks ??
      issueSpecsApi.createGithubIssueWithSubtasks;
    const result = await createGhWithSubtasks({
      owner,
      repo,
      title,
      body: description,
      labels: spec.labels ?? [],
      subtasks: normalizedSubtasks,
      projectId: spec.project_id,
    });
    if (result.failed_subtasks?.length > 0) {
      throw new Error(
        formatPartialSubtaskCreationError(
          result.main_issue.key,
          result.subtasks?.length ?? 0,
          normalizedSubtasks.length,
          result.failed_subtasks,
        ),
      );
    }
    return {
      hosting: ISSUE_HOSTING.GITHUB,
      projectId: spec.project_id ?? null,
      key: result.main_issue.key,
      number:
        typeof result.main_issue.number === "number"
          ? result.main_issue.number
          : Number(String(result.main_issue.key ?? "").replace(/^#/, "")) ||
            null,
      repo: result.main_issue.repo || `${owner}/${repo}`,
      labels: Array.isArray(spec.labels) ? [...spec.labels] : [],
      url: result.main_issue.url,
      title: result.main_issue.title || title,
      subtaskCount: result.subtasks?.length ?? normalizedSubtasks.length,
    };
  }

  const createGh = deps?.createGithubIssue ?? issueSpecsApi.createGithubIssue;
  const created = await createGh({
    owner,
    repo,
    title,
    body: description,
    labels: spec.labels ?? [],
    projectId: spec.project_id,
  });
  return {
    hosting: ISSUE_HOSTING.GITHUB,
    projectId: spec.project_id ?? null,
    key: created.key,
    number:
      typeof created.number === "number"
        ? created.number
        : Number(String(created.key ?? "").replace(/^#/, "")) || null,
    repo: created.repo || `${owner}/${repo}`,
    labels: Array.isArray(spec.labels) ? [...spec.labels] : [],
    url: created.url,
    title: created.title || title,
  };
}
