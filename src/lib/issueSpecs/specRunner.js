// @ts-check
import * as connectorsApi from "../api/connectors.js";
import * as issueSpecsApi from "../api/issueSpecs.js";
import { detectProjectGithubRepo } from "$lib/features/projects";
import { createSpecTabDraftState } from "../issueSpecDrafts.js";
import {
  GithubIssue,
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
 * @param {{ scope?: string | null } | null | undefined} githubAccount
 * @returns {boolean}
 */
export function hasGithubWriteScope(githubAccount) {
  const raw =
    typeof githubAccount?.scope === "string" ? githubAccount.scope.trim() : "";
  if (!raw) return true;
  return raw
    .split(/[\s,]+/)
    .some((token) => token === "repo" || token === "public_repo");
}

/**
 * @param {{
 *   spec: Pick<import("../api/issueSpecs.js").IssueSpec, "issue_hosting"> | null | undefined,
 *   atlassianConnected: boolean,
 *   atlassianHasWriteScope: boolean,
 *   githubConnected: boolean,
 *   githubAccount?: { scope?: string | null } | null,
 *   isEditMode?: boolean,
 * }} ctx
 * @returns {string | null}
 */
export function getMcpBlockedReason({
  spec,
  atlassianConnected,
  atlassianHasWriteScope,
  githubConnected,
  githubAccount = null,
  isEditMode = false,
}) {
  if (!spec) return null;
  const actionVerb = isEditMode ? "update" : "create";
  if (isJiraHosting(spec.issue_hosting)) {
    if (!atlassianConnected) {
      return `Atlassian MCP is not connected. Connect it in Settings to ${actionVerb} Jira issues.`;
    }
    if (!atlassianHasWriteScope) {
      return `Atlassian MCP needs Jira write permission. Reconnect Atlassian in Settings to ${actionVerb} issues.`;
    }
  } else if (!githubConnected) {
    return `No GitHub account is connected. Connect GitHub in Settings to ${actionVerb} GitHub issues.`;
  } else if (githubAccount && !hasGithubWriteScope(githubAccount)) {
    return `GitHub account needs repository write permission (repo scope). Reconnect GitHub in Settings to ${actionVerb} issues.`;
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
 *   isEditMode?: boolean,
 * }} params
 * @returns {string | null}
 */
export function validateDraftForApproval({
  spec,
  draftTitle,
  draftSubtasks = [],
  isEditMode = false,
}) {
  if (!String(draftTitle ?? "").trim()) {
    return "Issue title cannot be empty.";
  }
  if (!isEditMode && spec?.split_subtasks) {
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

/**
 * Fetches full issue details (title and description) from Jira or GitHub before starting refinement.
 *
 * @param {{
 *   issue: { key?: string | null, number?: number | null, repo?: string | null, summary?: string | null, url?: string | null },
 *   project?: { id?: number | null, path?: string | null } | null,
 *   isJira: boolean,
 *   resolvedGithubAccount?: { id?: string | null } | null,
 *   deps?: {
 *     getAtlassianIssue?: typeof connectorsApi.getAtlassianIssue,
 *     getGithubIssue?: typeof connectorsApi.getGithubIssue,
 *     detectProjectGithubRepo?: typeof detectProjectGithubRepo,
 *   },
 * }} params
 * @returns {Promise<{
 *   key: string,
 *   number: number | null,
 *   repo: string | null,
 *   url: string | null,
 *   hosting: "jira" | "github",
 *   currentTitle: string,
 *   currentDescription: string,
 * }>}
 */
export async function fetchIssueDetailsForRefinement({
  issue,
  project = null,
  isJira,
  resolvedGithubAccount = null,
  deps,
}) {
  if (isJira) {
    const issueKey = typeof issue?.key === "string" ? issue.key.trim() : "";
    if (!issueKey) {
      throw new Error("Cannot refine issue: missing Jira issue key.");
    }
    const getJira = deps?.getAtlassianIssue ?? connectorsApi.getAtlassianIssue;
    const detail = await getJira(issueKey);
    const currentTitle = String(detail?.summary ?? issue?.summary ?? "").trim();
    if (!currentTitle) {
      throw new Error(`Issue ${issueKey} has no title.`);
    }
    const currentDescription =
      typeof detail?.description === "string" ? detail.description : "";
    return {
      key: detail?.key?.trim() || issueKey,
      number: null,
      repo: null,
      url: detail?.url ?? issue?.url ?? null,
      hosting: ISSUE_HOSTING.JIRA,
      currentTitle,
      currentDescription,
    };
  }

  const issueNumber =
    GithubIssue.parseIssueNumber(issue?.number) ??
    GithubIssue.parseIssueNumber(issue?.key);
  if (issueNumber === null) {
    throw new Error("Cannot refine issue: invalid GitHub issue number.");
  }

  const detectRepo = deps?.detectProjectGithubRepo ?? detectProjectGithubRepo;
  let parsedRepo = parseGithubOwnerRepo(issue?.repo);
  if (!parsedRepo && project?.path) {
    const detected = await detectRepo(project.path);
    if (detected && detected.length === 2) {
      parsedRepo = parseGithubOwnerRepo(`${detected[0]}/${detected[1]}`);
    }
  }
  if (!parsedRepo) {
    throw new Error(
      "Could not determine GitHub repository (owner/repo) for this issue.",
    );
  }

  const getGh = deps?.getGithubIssue ?? connectorsApi.getGithubIssue;
  const detail = await getGh({
    owner: parsedRepo.owner,
    repo: parsedRepo.repo,
    issueNumber,
    connectorId: resolvedGithubAccount?.id ?? null,
    projectId: project?.id ?? null,
  });
  const currentTitle = String(detail?.summary ?? issue?.summary ?? "").trim();
  if (!currentTitle) {
    throw new Error(`Issue #${issueNumber} has no title.`);
  }
  const currentDescription =
    typeof detail?.description === "string" ? detail.description : "";
  return {
    key: detail?.key?.trim() || `#${issueNumber}`,
    number: issueNumber,
    repo: detail?.repo?.trim() || `${parsedRepo.owner}/${parsedRepo.repo}`,
    url: detail?.url ?? issue?.url ?? null,
    hosting: ISSUE_HOSTING.GITHUB,
    currentTitle,
    currentDescription,
  };
}

/**
 * Updates an existing Jira or GitHub issue's title and description via MCP.
 *
 * @param {{
 *   spec: import("../api/issueSpecs.js").IssueSpec,
 *   editIssue: { key: string, number?: number | null, repo?: string | null, url?: string | null },
 *   title: string,
 *   description: string,
 *   deps?: {
 *     updateAtlassianIssueContent?: typeof issueSpecsApi.updateAtlassianIssueContent,
 *     updateGithubIssueContent?: typeof issueSpecsApi.updateGithubIssueContent,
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
 * }>}
 */
export async function updateIssueForSpec({
  spec,
  editIssue,
  title,
  description,
  deps,
}) {
  if (isJiraHosting(spec.issue_hosting)) {
    const issueKey = String(editIssue?.key ?? "").trim();
    if (!issueKey) {
      throw new Error("Cannot update Jira issue: missing issue key.");
    }
    const updateJira =
      deps?.updateAtlassianIssueContent ??
      issueSpecsApi.updateAtlassianIssueContent;
    const updated = await updateJira({
      issueKey,
      summary: title,
      description,
    });
    return {
      hosting: ISSUE_HOSTING.JIRA,
      projectId: spec.project_id ?? null,
      key: updated.key || issueKey,
      url: updated.url ?? editIssue?.url ?? null,
      title: updated.summary || title,
    };
  }

  const detectRepo = deps?.detectProjectGithubRepo ?? detectProjectGithubRepo;
  const parsedRepo =
    parseGithubOwnerRepo(editIssue?.repo) ??
    (await resolveGithubOwnerRepo(spec, detectRepo));
  const issueNumber =
    GithubIssue.parseIssueNumber(editIssue?.number) ??
    GithubIssue.parseIssueNumber(editIssue?.key);
  if (issueNumber === null) {
    throw new Error("Cannot update GitHub issue: invalid issue number.");
  }

  const updateGh =
    deps?.updateGithubIssueContent ?? issueSpecsApi.updateGithubIssueContent;
  const updated = await updateGh({
    owner: parsedRepo.owner,
    repo: parsedRepo.repo,
    issueNumber,
    title,
    body: description,
    projectId: spec.project_id,
  });
  return {
    hosting: ISSUE_HOSTING.GITHUB,
    projectId: spec.project_id ?? null,
    key: updated.key || `#${issueNumber}`,
    number: updated.number ?? issueNumber,
    repo: updated.repo || `${parsedRepo.owner}/${parsedRepo.repo}`,
    url: updated.url ?? editIssue?.url ?? null,
    title: updated.title || title,
  };
}

/**
 * Builds the initial draft state for an `IssueSpecRunner` (or tab), pre-populated
 * when opening an existing issue in refinement edit mode.
 *
 * @param {{
 *   key: string,
 *   number?: number | null,
 *   repo?: string | null,
 *   url?: string | null,
 *   hosting?: string | null,
 *   currentTitle: string,
 *   currentDescription: string,
 * } | null | undefined} editIssue
 * @param {{ title?: string | null, description?: string | null } | null | undefined} initialDraft
 */
export function createInitialEditDraftState(editIssue, initialDraft) {
  const base = createSpecTabDraftState();
  if (!editIssue || !initialDraft) {
    return base;
  }
  return {
    ...base,
    editIssue,
    draft: initialDraft,
    draftTitle: String(initialDraft.title ?? ""),
    draftDescription: String(initialDraft.description ?? ""),
  };
}

/**
 * Builds the IPC parameters for regenerating a refined issue draft with user feedback.
 *
 * @param {{
 *   requestId: string,
 *   specId: number,
 *   editIssue: { key: string, currentTitle: string, currentDescription: string },
 *   draftTitle: string,
 *   draftDescription: string,
 *   regenFeedback?: string | null,
 * }} params
 */
export function buildRefineIssueDraftParams({
  requestId,
  specId,
  editIssue,
  draftTitle,
  draftDescription,
  regenFeedback = "",
}) {
  return {
    requestId,
    specId,
    issueKey: editIssue.key,
    currentTitle: editIssue.currentTitle,
    currentDescription: editIssue.currentDescription,
    previousDraft: {
      title: draftTitle,
      description: draftDescription,
    },
    feedback: String(regenFeedback ?? "").trim() || null,
  };
}
