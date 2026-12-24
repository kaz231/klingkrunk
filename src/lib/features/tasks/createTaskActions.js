// @ts-check
import {
  getAtlassianIssue,
  getGithubIssue,
  searchAtlassianIssues,
  searchGithubIssues,
} from "../../api/connectors.js";
import { generateBranchTitle } from "../../api/llm.js";
import {
  detectProjectGithubRepo,
  fetchProjectOrigin,
  getGitInfo,
  listProjectLocalBranches,
  listProjectRemoteBranches,
} from "$lib/features/projects";
import { createTask } from "./api.js";
import { listProjectWorkflows } from "$lib/features/workflows";
import { buildBranchOptions, formatBranchLoadError } from "./branchSelector.js";
import { parseGithubOwnerRepo } from "../../issueHosting.js";
import { buildCreateTaskPayload } from "./taskPath.js";

/**
 * Extracts `[owner, repo]` from a prefill descriptor's GitHub issue, if valid.
 * @param {{ issue?: { repo?: string | null } | null } | null | undefined} prefillObj
 * @returns {[string, string] | null}
 */
export function resolvePrefillRepoPair(prefillObj) {
  const parsed = parseGithubOwnerRepo(prefillObj?.issue?.repo);
  return parsed ? [parsed.owner, parsed.repo] : null;
}

/**
 * Loads project workflows, GitHub repo, and git info (current local branch).
 * @param {{
 *   project: { id: number, path: string },
 *   isCurrent: () => boolean,
 *   onWorkflows: (workflows: any[]) => void,
 *   onRepo: (pair: [string, string] | null) => void,
 *   onGitInfo?: (info: import("$lib/features/projects").GitInfo | null) => void,
 *   onDone: () => void,
 * }} params
 */
export function loadProjectSetup({
  project,
  isCurrent,
  onWorkflows,
  onRepo,
  onGitInfo,
  onDone,
}) {
  listProjectWorkflows(project.id)
    .then((list) => {
      if (isCurrent()) onWorkflows(list);
    })
    .catch((err) => {
      if (!isCurrent()) return;
      console.warn("Failed to load project workflows:", err);
      onWorkflows([]);
    })
    .finally(() => {
      if (isCurrent()) onDone();
    });

  detectProjectGithubRepo(project.path)
    .then((pair) => {
      if (isCurrent()) onRepo(pair ?? null);
    })
    .catch((err) => {
      if (!isCurrent()) return;
      console.warn("Failed to detect project GitHub repo:", err);
      onRepo(null);
    });

  getGitInfo(project.path)
    .then((info) => {
      if (isCurrent()) onGitInfo?.(info ?? null);
    })
    .catch((err) => {
      if (!isCurrent()) return;
      console.warn("Failed to detect project git info:", err);
      onGitInfo?.(null);
    });
}

/**
 * Loads local and `origin/` branches for a project (after fetching origin).
 * @param {number} projectId
 * @returns {Promise<{
 *   options: import("./branchSelector.js").BranchOption[],
 *   error: string,
 * }>}
 */
export async function loadProjectBranches(projectId) {
  /** @type {string[]} */
  let localBranches = [];
  /** @type {string[]} */
  let remoteBranches = [];
  let localError = "";
  let fetchError = "";
  let remoteError = "";

  const localPromise = listProjectLocalBranches(projectId)
    .then((branches) => {
      localBranches = Array.isArray(branches) ? branches : [];
    })
    .catch((err) => {
      console.warn("Failed to list local branches:", err);
      localError = err instanceof Error ? err.message : String(err);
    });

  const remotePromise = Promise.resolve()
    .then(() => fetchProjectOrigin(projectId))
    .catch((err) => {
      console.warn("Failed to fetch project origin:", err);
      fetchError = err instanceof Error ? err.message : String(err);
    })
    .then(() => listProjectRemoteBranches(projectId))
    .then((branches) => {
      remoteBranches = Array.isArray(branches) ? branches : [];
    })
    .catch((err) => {
      console.warn("Failed to list remote branches:", err);
      remoteError = err instanceof Error ? err.message : String(err);
    });

  await Promise.all([localPromise, remotePromise]);

  return {
    options: buildBranchOptions({ localBranches, remoteBranches }),
    error: formatBranchLoadError({ localError, fetchError, remoteError }),
  };
}

/**
 * Resolves the repository-scoped cache key for an issue detail record.
 * @param {{
 *   issueProvider: string,
 *   detectedGithubRepo?: [string, string] | null,
 *   issue: Record<string, any>,
 * }} params
 * @returns {string}
 */
export function buildIssueCacheKey({
  issueProvider,
  detectedGithubRepo,
  issue,
}) {
  if (issueProvider === "github" && detectedGithubRepo) {
    return `github:${detectedGithubRepo[0]}/${detectedGithubRepo[1]}:${issue.key}`;
  }
  return `${issueProvider}:${issue.key}`;
}

/**
 * Resolves the active GitHub connector ID for a project and connected accounts list.
 * @param {{
 *   project: { github_connector_id?: string | null },
 *   accounts: Array<{ id: string }>,
 *   currentConnectorId: string,
 *   isNewProject: boolean,
 * }} params
 * @returns {string}
 */
export function resolveGithubConnectorId({
  project,
  accounts,
  currentConnectorId,
  isNewProject,
}) {
  if (isNewProject) {
    return project.github_connector_id || accounts[0]?.id || "";
  }
  if (project.github_connector_id) {
    return project.github_connector_id;
  }
  if (accounts.length === 0) {
    return "";
  }
  if (!accounts.some((a) => a.id === currentConnectorId)) {
    return accounts[0].id;
  }
  return currentConnectorId;
}

/**
 * Searches Jira or GitHub issues for the active provider.
 * @param {{
 *   issueProvider: string,
 *   query: string,
 *   isAtlassianConnected: boolean,
 *   isGithubConnected: boolean,
 *   detectedGithubRepo?: [string, string] | null,
 *   selectedProject?: { id: number } | null,
 *   selectedGithubConnectorId?: string,
 * }} params
 */
export async function searchProviderIssues({
  issueProvider,
  query,
  isAtlassianConnected,
  isGithubConnected,
  detectedGithubRepo,
  selectedProject,
  selectedGithubConnectorId,
}) {
  if (issueProvider === "jira") {
    if (!isAtlassianConnected) return null;
    return await searchAtlassianIssues(query, 25);
  }
  if (!isGithubConnected || !detectedGithubRepo || !selectedProject) {
    return null;
  }
  const [owner, repo] = detectedGithubRepo;
  return await searchGithubIssues({
    owner,
    repo,
    query,
    connectorId: selectedGithubConnectorId || null,
    projectId: selectedProject.id,
    maxResults: 25,
  });
}

/**
 * Fetches and caches full issue details for the active provider.
 * @param {{
 *   issue: Record<string, any>,
 *   issueProvider: string,
 *   detectedGithubRepo?: [string, string] | null,
 *   selectedProject?: { id: number } | null,
 *   selectedGithubConnectorId?: string,
 *   issueDetailCache: Record<string, any>,
 * }} params
 */
export async function fetchProviderIssueDetail({
  issue,
  issueProvider,
  detectedGithubRepo,
  selectedProject,
  selectedGithubConnectorId,
  issueDetailCache,
}) {
  const cacheKey = buildIssueCacheKey({
    issueProvider,
    detectedGithubRepo,
    issue,
  });
  if (issueDetailCache[cacheKey]) {
    return { detail: issueDetailCache[cacheKey], cacheKey, fromCache: true };
  }

  let detail;
  if (issueProvider === "github") {
    if (!detectedGithubRepo || !selectedProject) {
      return { detail: null, cacheKey, fromCache: false };
    }
    const [owner, repo] = detectedGithubRepo;
    detail = await getGithubIssue({
      owner,
      repo,
      issueNumber: issue.number,
      connectorId: selectedGithubConnectorId || null,
      projectId: selectedProject.id,
    });
  } else {
    detail = await getAtlassianIssue(issue.key);
  }

  return { detail, cacheKey, fromCache: false };
}

/**
 * Best-effort detail lookup followed by AI branch title generation.
 * @param {{
 *   issue: Record<string, any>,
 *   issueProvider: string,
 *   detectedGithubRepo?: [string, string] | null,
 *   selectedProject?: { id: number } | null,
 *   selectedGithubConnectorId?: string,
 *   issueDetailCache: Record<string, any>,
 *   onDetailCached?: (cacheKey: string, detail: any) => void,
 *   isStale?: () => boolean,
 * }} params
 */
export async function generateAiBranchSlug({
  issue,
  issueProvider,
  detectedGithubRepo,
  selectedProject,
  selectedGithubConnectorId,
  issueDetailCache,
  onDetailCached,
  isStale,
}) {
  let detail = null;
  try {
    const fetched = await fetchProviderIssueDetail({
      issue,
      issueProvider,
      detectedGithubRepo,
      selectedProject,
      selectedGithubConnectorId,
      issueDetailCache,
    });
    detail = fetched.detail;
    if (!fetched.fromCache && detail && !isStale?.()) {
      onDetailCached?.(fetched.cacheKey, detail);
    }
  } catch (err) {
    console.warn(
      "Failed to fetch full issue detail for AI branch title; falling back to summary:",
      err,
    );
  }
  if (isStale?.()) return null;

  return await generateBranchTitle(
    detail?.summary ?? issue.summary ?? "",
    detail?.description ?? "",
  );
}

/**
 * Fetches optional full issue detail and submits `createTask`.
 * @param {{
 *   project: { id: number },
 *   issue: Record<string, any>,
 *   issueProvider: string,
 *   detectedGithubRepo?: [string, string] | null,
 *   selectedGithubConnectorId?: string,
 *   issueDetailCache: Record<string, any>,
 *   worktreeName: string,
 *   additionalContext?: string | null,
 *   workflowId: number | null,
 *   baseBranch?: string | null,
 *   onDetailCached?: (cacheKey: string, detail: any) => void,
 *   isStale?: () => boolean,
 * }} params
 */
export async function submitCreateTask({
  project,
  issue,
  issueProvider,
  detectedGithubRepo,
  selectedGithubConnectorId,
  issueDetailCache,
  worktreeName,
  additionalContext = null,
  workflowId,
  baseBranch = null,
  onDetailCached,
  isStale,
}) {
  let detail = null;
  try {
    const fetched = await fetchProviderIssueDetail({
      issue,
      issueProvider,
      detectedGithubRepo,
      selectedProject: project,
      selectedGithubConnectorId,
      issueDetailCache,
    });
    detail = fetched.detail;
    if (!fetched.fromCache && detail && !isStale?.()) {
      onDetailCached?.(fetched.cacheKey, detail);
    }
  } catch (err) {
    console.warn(
      "Failed to fetch full issue detail on task creation; falling back to summary:",
      err,
    );
  }
  if (isStale?.()) return null;

  return await createTask(
    buildCreateTaskPayload({
      projectId: project.id,
      issueProvider,
      detectedGithubRepo,
      selectedIssue: issue,
      detail,
      worktreeName,
      additionalContext,
      workflowId,
      baseBranch,
    }),
  );
}
