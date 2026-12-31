import { logger } from "$lib/transport/index.js";
import {
  generateBranchTitle,
  getAtlassianIssue,
  getGithubIssue,
  searchAtlassianIssues,
  searchGithubIssues,
  type GithubIssueDetail,
  type GithubIssueSummary,
  type JiraIssueDetail,
  type JiraIssueSummary,
} from "$lib/features/connectors";
import {
  detectProjectGithubRepo,
  fetchProjectOrigin,
  getGitInfo,
  listProjectLocalBranches,
  listProjectRemoteBranches,
  type GitInfo,
} from "$lib/features/projects";
import { listProjectWorkflows } from "$lib/features/workflows";
import { parseGithubOwnerRepo } from "$lib/shared/utils/issueHosting.js";
import { createTask } from "./api.js";
import {
  buildBranchOptions,
  formatBranchLoadError,
  type BranchOption,
} from "./branchSelector.js";
import {
  buildCreateTaskPayload,
  type CreateTaskIssueDetailInput,
  type CreateTaskIssueSummaryInput,
} from "./taskPath.js";
import type { Task } from "./types.js";

export type CreateTaskIssueSummary = CreateTaskIssueSummaryInput & {
  number?: number;
};

export type CreateTaskIssueDetail =
  | (CreateTaskIssueDetailInput & Record<string, unknown>)
  | GithubIssueDetail
  | JiraIssueDetail;

export interface CreateTaskPrefill {
  projectId?: number | null;
  issueProvider?: string | null;
  issue?: {
    key?: string | null;
    summary?: string | null;
    status?: string | null;
    priority?: string | null;
    issue_type?: string | null;
    assignee?: string | null;
    url?: string | null;
    repo?: string | null;
    number?: number | null;
    description?: string | null;
  } | null;
  additionalContext?: string | null;
  worktreeName?: string | null;
  workflowId?: number | null;
}

export interface LoadProjectSetupParams {
  project: { id: number; path: string };
  isCurrent: () => boolean;
  onWorkflows: (workflows: Record<string, unknown>[]) => void;
  onRepo: (pair: [string, string] | null) => void;
  onGitInfo?: (info: GitInfo | null) => void;
  onDone: () => void;
}

export interface LoadProjectBranchesResult {
  options: BranchOption[];
  error: string;
}

export interface BuildIssueCacheKeyParams {
  issueProvider: string;
  detectedGithubRepo?: [string, string] | null;
  issue: { key: string };
}

export interface ResolveGithubConnectorIdParams {
  project: { github_connector_id?: string | null };
  accounts: Array<{ id: string }>;
  currentConnectorId: string;
  isNewProject: boolean;
}

export interface SearchProviderIssuesParams {
  issueProvider: string;
  query: string;
  isAtlassianConnected: boolean;
  isGithubConnected: boolean;
  detectedGithubRepo?: [string, string] | null;
  selectedProject?: { id: number } | null;
  selectedGithubConnectorId?: string;
}

export interface FetchProviderIssueDetailParams {
  issue: CreateTaskIssueSummary;
  issueProvider: string;
  detectedGithubRepo?: [string, string] | null;
  selectedProject?: { id: number } | null;
  selectedGithubConnectorId?: string;
  issueDetailCache: Record<string, CreateTaskIssueDetail>;
}

export interface FetchProviderIssueDetailResult {
  detail: CreateTaskIssueDetail | null;
  cacheKey: string;
  fromCache: boolean;
}

export interface GenerateAiBranchSlugParams {
  issue: CreateTaskIssueSummary;
  issueProvider: string;
  detectedGithubRepo?: [string, string] | null;
  selectedProject?: { id: number } | null;
  selectedGithubConnectorId?: string;
  issueDetailCache: Record<string, CreateTaskIssueDetail>;
  onDetailCached?: (cacheKey: string, detail: CreateTaskIssueDetail) => void;
  isStale?: () => boolean;
}

export interface SubmitCreateTaskParams {
  project: { id: number };
  issue: CreateTaskIssueSummary;
  issueProvider: string;
  detectedGithubRepo?: [string, string] | null;
  selectedGithubConnectorId?: string;
  issueDetailCache: Record<string, CreateTaskIssueDetail>;
  worktreeName: string;
  additionalContext?: string | null;
  workflowId: number | null;
  baseBranch?: string | null;
  onDetailCached?: (cacheKey: string, detail: CreateTaskIssueDetail) => void;
  isStale?: () => boolean;
}

/**
 * Extracts `[owner, repo]` from a prefill descriptor's GitHub issue, if valid.
 */
export function resolvePrefillRepoPair(
  prefillObj: { issue?: { repo?: string | null } | null } | null | undefined,
): [string, string] | null {
  const parsed = parseGithubOwnerRepo(prefillObj?.issue?.repo);
  return parsed ? [parsed.owner, parsed.repo] : null;
}

/**
 * Loads project workflows, GitHub repo, and git info (current local branch).
 */
export function loadProjectSetup({
  project,
  isCurrent,
  onWorkflows,
  onRepo,
  onGitInfo,
  onDone,
}: LoadProjectSetupParams): void {
  listProjectWorkflows(project.id)
    .then((list) => {
      if (isCurrent()) onWorkflows(list);
    })
    .catch((err) => {
      if (!isCurrent()) return;
      logger.warn(
        "features.tasks",
        "Failed to load project workflows",
        { project_id: project.id },
        err,
      );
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
      logger.warn(
        "features.tasks",
        "Failed to detect project GitHub repo",
        { project_id: project.id },
        err,
      );
      onRepo(null);
    });

  getGitInfo(project.path)
    .then((info) => {
      if (isCurrent()) onGitInfo?.(info ?? null);
    })
    .catch((err) => {
      if (!isCurrent()) return;
      logger.warn(
        "features.tasks",
        "Failed to detect project git info",
        { project_id: project.id },
        err,
      );
      onGitInfo?.(null);
    });
}

/**
 * Loads local and `origin/` branches for a project (after fetching origin).
 */
export async function loadProjectBranches(
  projectId: number,
): Promise<LoadProjectBranchesResult> {
  let localBranches: string[] = [];
  let remoteBranches: string[] = [];
  let localError = "";
  let fetchError = "";
  let remoteError = "";

  const localPromise = listProjectLocalBranches(projectId)
    .then((branches) => {
      localBranches = Array.isArray(branches) ? branches : [];
    })
    .catch((err) => {
      logger.warn(
        "features.tasks",
        "Failed to list local branches",
        { project_id: projectId },
        err,
      );
      localError = err instanceof Error ? err.message : String(err);
    });

  const remotePromise = Promise.resolve()
    .then(() => fetchProjectOrigin(projectId))
    .catch((err) => {
      logger.warn(
        "features.tasks",
        "Failed to fetch project origin",
        { project_id: projectId },
        err,
      );
      fetchError = err instanceof Error ? err.message : String(err);
    })
    .then(() => listProjectRemoteBranches(projectId))
    .then((branches) => {
      remoteBranches = Array.isArray(branches) ? branches : [];
    })
    .catch((err) => {
      logger.warn(
        "features.tasks",
        "Failed to list remote branches",
        { project_id: projectId },
        err,
      );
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
 */
export function buildIssueCacheKey({
  issueProvider,
  detectedGithubRepo,
  issue,
}: BuildIssueCacheKeyParams): string {
  if (issueProvider === "github" && detectedGithubRepo) {
    return `github:${detectedGithubRepo[0]}/${detectedGithubRepo[1]}:${issue.key}`;
  }
  return `${issueProvider}:${issue.key}`;
}

/**
 * Resolves the active GitHub connector ID for a project and connected accounts list.
 */
export function resolveGithubConnectorId({
  project,
  accounts,
  currentConnectorId,
  isNewProject,
}: ResolveGithubConnectorIdParams): string {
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
 */
export async function searchProviderIssues({
  issueProvider,
  query,
  isAtlassianConnected,
  isGithubConnected,
  detectedGithubRepo,
  selectedProject,
  selectedGithubConnectorId,
}: SearchProviderIssuesParams): Promise<Array<
  JiraIssueSummary | GithubIssueSummary
> | null> {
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
 */
export async function fetchProviderIssueDetail({
  issue,
  issueProvider,
  detectedGithubRepo,
  selectedProject,
  selectedGithubConnectorId,
  issueDetailCache,
}: FetchProviderIssueDetailParams): Promise<FetchProviderIssueDetailResult> {
  const cacheKey = buildIssueCacheKey({
    issueProvider,
    detectedGithubRepo,
    issue,
  });
  if (issueDetailCache[cacheKey]) {
    return { detail: issueDetailCache[cacheKey], cacheKey, fromCache: true };
  }

  let detail: CreateTaskIssueDetail;
  if (issueProvider === "github") {
    if (!detectedGithubRepo || !selectedProject) {
      return { detail: null, cacheKey, fromCache: false };
    }
    const [owner, repo] = detectedGithubRepo;
    detail = await getGithubIssue({
      owner,
      repo,
      issueNumber: issue.number ?? 0,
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
}: GenerateAiBranchSlugParams): Promise<string | null> {
  let detail: CreateTaskIssueDetail | null = null;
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
    logger.warn(
      "features.tasks",
      "Failed to fetch full issue detail for AI branch title; falling back to summary",
      { project_id: selectedProject?.id ?? null },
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
}: SubmitCreateTaskParams): Promise<Task | null> {
  let detail: CreateTaskIssueDetail | null = null;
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
    logger.warn(
      "features.tasks",
      "Failed to fetch full issue detail on task creation; falling back to summary",
      { project_id: project.id },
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
