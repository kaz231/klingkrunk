import {
  getGithubIssueSubtasks,
  isConnectorConnected,
  searchAtlassianIssues,
  type GithubIssueSummary,
  type JiraIssueSummary,
} from "$lib/features/connectors";
import {
  buildStartOrchestratorInput,
  type GroupedIssueInput,
  type GroupedIssueSubtaskInput,
  type StartOrchestratorInput,
} from "$lib/features/orchestrators";
import type { ArchivedProjectTask, Task } from "$lib/features/tasks";
import { PROJECT_TAB_KIND } from "$lib/shared/state/appViews.js";
import { resolveActionErrorMessage } from "$lib/shared/utils/asyncAction.js";
import { formatAgentLabel } from "$lib/shared/utils/codingAgents.js";
import {
  formatDurationSeconds,
  parseTimestampMs,
} from "$lib/shared/utils/date.js";
import { formatCostUsd, safeHttpUrl } from "$lib/shared/utils/format.js";
import {
  GITHUB_ISSUE_STATUS,
  GH_ASSIGNED_TO_ME,
  GithubIssue,
  ISSUE_HOSTING,
  JiraIssue,
  isGithubHosting,
  isJiraHosting,
  normalizeIssueSource,
  parseGithubOwnerRepo,
  parseGithubRepoPair,
  type GithubOwnerRepo,
  type IssueHosting,
  type JiraIssueInput,
} from "$lib/shared/utils/issueHosting.js";
import {
  ACTION_MENU_ITEM_TYPE,
  ACTION_MENU_ITEM_VARIANT,
  BADGE_VARIANT,
  BUTTON_VARIANT,
  TOOLTIP_VARIANT,
  type ActionMenuEntry,
} from "$lib/ui";
import { PULL_SYNC_ERROR_KIND, detectProjectGithubRepo } from "./api.js";
import type { GitInfo, Project, PullStatus } from "./types.js";

export const PROJECT_OVERVIEW_TAB_ID = "overview";
export const PROJECT_ISSUES_TAB_ID = "issues";
export const PROJECT_SPECS_TAB_ID = "specs";
export const PROJECT_NOTES_TAB_ID = "notes";
export const PROJECT_ARCHIVED_TAB_ID = "archived";
export const PROJECT_SETTINGS_TAB_ID = "settings";

const PROJECT_NON_OVERVIEW_STATIC_TAB_IDS = [
  PROJECT_ISSUES_TAB_ID,
  PROJECT_SPECS_TAB_ID,
  PROJECT_NOTES_TAB_ID,
  PROJECT_ARCHIVED_TAB_ID,
  PROJECT_SETTINGS_TAB_ID,
] as const;

export const GITHUB_PROJECT_ISSUES_QUERY = Object.freeze({
  OPEN: "is:open",
  ASSIGNED_TO_ME: GH_ASSIGNED_TO_ME,
} as const);

export const JIRA_PROJECT_ISSUES_DEFAULT_ORDER = "ORDER BY updated DESC";
export const JIRA_ASSIGNED_TO_ME_CLAUSE = "assignee = currentUser()";
export const JIRA_PROJECT_ISSUES_MAX_RESULTS = 50;

export const ISSUE_ITEM_FALLBACK = Object.freeze({
  KEY: "—",
  SUMMARY: "Untitled issue",
  LINK: "No link",
} as const);

export const GITHUB_ISSUE_FALLBACK = Object.freeze({
  KEY: ISSUE_ITEM_FALLBACK.KEY,
  SUMMARY: ISSUE_ITEM_FALLBACK.SUMMARY,
  STATUS: GITHUB_ISSUE_STATUS.UNKNOWN,
  LINK: ISSUE_ITEM_FALLBACK.LINK,
} as const);

export const JIRA_ISSUE_FALLBACK = Object.freeze({
  KEY: ISSUE_ITEM_FALLBACK.KEY,
  SUMMARY: ISSUE_ITEM_FALLBACK.SUMMARY,
  STATUS: "Unknown",
  LINK: ISSUE_ITEM_FALLBACK.LINK,
} as const);

export { PROJECT_TAB_KIND };

export const ARCHIVED_ITEM_FALLBACK = Object.freeze({
  ISSUE_KEY: "—",
  ISSUE_SUMMARY: "Untitled issue",
  ISSUE_LINK: "No link",
  PR_LINK: "No PR",
  ELAPSED: "—",
  COST: "—",
  ARCHIVED_AT: "—",
} as const);

export const PROJECT_GIT_STATUS = Object.freeze({
  BRANCH: "branch",
  DETACHED: "detached",
  NON_REPO: "non_repo",
  UNAVAILABLE: "unavailable",
} as const);

export type ProjectGitStatus =
  (typeof PROJECT_GIT_STATUS)[keyof typeof PROJECT_GIT_STATUS];

export interface FormattedProjectGitBranch {
  status: ProjectGitStatus;
  branch: string | null;
  label: string;
  title: string;
  isRepo: boolean;
  isDetached: boolean;
}

export interface ProjectPageInfo {
  name: string;
  path: string;
  issueSource: IssueHosting;
  jiraJql: string;
  git: FormattedProjectGitBranch;
}

/**
 * Format git repository and branch state for display on the project page.
 * Handles normal branches, detached HEAD, non-git directories, and missing git info.
 */
export function formatProjectGitBranch(
  gitInfo: GitInfo | null | undefined,
): FormattedProjectGitBranch {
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
 */
export function buildProjectPageInfo(
  project:
    | {
        name?: string | null;
        path?: string | null;
        issue_source?: string | null;
        jira_jql?: string | null;
      }
    | null
    | undefined,
  gitInfo: GitInfo | null | undefined,
): ProjectPageInfo {
  const name =
    typeof project?.name === "string" && project.name.trim()
      ? project.name.trim()
      : "Untitled project";
  const path = typeof project?.path === "string" ? project.path.trim() : "";
  const jiraJql =
    typeof project?.jira_jql === "string" ? project.jira_jql.trim() : "";

  return {
    name,
    path,
    issueSource: normalizeIssueSource(project?.issue_source),
    jiraJql,
    git: formatProjectGitBranch(gitInfo),
  };
}

export interface LocalBranchOptionsResult {
  options: string[];
  selectedBranch: string;
}

/**
 * Builds local branch select options and active value for a git repository project.
 */
export function buildLocalBranchOptions(
  localBranches: readonly (string | null | undefined)[] | null | undefined,
  formattedGit: FormattedProjectGitBranch | null | undefined,
): LocalBranchOptionsResult {
  if (!formattedGit?.isRepo) {
    return { options: [], selectedBranch: "" };
  }

  const seen = new Set<string>();
  const options: string[] = [];
  if (Array.isArray(localBranches)) {
    for (const raw of localBranches) {
      if (typeof raw !== "string") continue;
      const trimmed = raw.trim();
      if (!trimmed || seen.has(trimmed)) continue;
      seen.add(trimmed);
      options.push(trimmed);
    }
  }

  if (formattedGit.isDetached) {
    return { options, selectedBranch: "" };
  }

  const currentBranch =
    typeof formattedGit.branch === "string" ? formattedGit.branch.trim() : "";
  if (currentBranch && !seen.has(currentBranch)) {
    options.unshift(currentBranch);
  }

  return {
    options,
    selectedBranch: currentBranch,
  };
}

export interface BuildLocalBranchMenuItemsParams {
  localBranches?: readonly (string | null | undefined)[] | null;
  formattedGit?: FormattedProjectGitBranch | null;
  onSelectBranch?: (branch: string) => void;
}

export interface LocalBranchMenuItemsResult extends LocalBranchOptionsResult {
  items: ActionMenuEntry[];
}

/**
 * Builds ActionMenu radio items for local branch switching from `buildLocalBranchOptions`.
 */
export function buildLocalBranchMenuItems({
  localBranches = [],
  formattedGit = null,
  onSelectBranch = undefined,
}: BuildLocalBranchMenuItemsParams = {}): LocalBranchMenuItemsResult {
  const { options, selectedBranch } = buildLocalBranchOptions(
    localBranches,
    formattedGit,
  );
  const items: ActionMenuEntry[] = options.map((branch) => ({
    id: branch,
    label: branch,
    type: ACTION_MENU_ITEM_TYPE.RADIO,
    active: branch === selectedBranch,
    class: "font-ui-mono",
    testId: "project-page-branch-option",
    onSelect: () => onSelectBranch?.(branch),
  }));
  return {
    options,
    selectedBranch,
    items,
  };
}

export { PULL_SYNC_ERROR_KIND };

export const PROJECT_SYNC_STATUS = Object.freeze({
  CHECKING: "checking",
  PULLING: "pulling",
  SWITCHING: "switching",
  UNCOMMITTED_CHANGES: "uncommitted_changes",
  ERROR: "error",
  BEHIND: "behind",
  UP_TO_DATE: "up_to_date",
} as const);

export type ProjectSyncStatus =
  (typeof PROJECT_SYNC_STATUS)[keyof typeof PROJECT_SYNC_STATUS];

export type ProjectButtonVariant =
  (typeof BUTTON_VARIANT)[keyof typeof BUTTON_VARIANT];

export type ProjectTooltipVariant =
  (typeof TOOLTIP_VARIANT)[keyof typeof TOOLTIP_VARIANT];

export type ProjectBadgeVariant =
  (typeof BADGE_VARIANT)[keyof typeof BADGE_VARIANT];

export interface ProjectSyncButtonState {
  status: ProjectSyncStatus;
  behindCount: number;
  disabled: boolean;
  spinning: boolean;
  buttonVariant: ProjectButtonVariant;
  tooltipVariant: ProjectTooltipVariant;
  tooltipText: string;
  ariaLabel: string;
}

/**
 * Builds a concise warning tooltip message explaining why `git pull` is disabled.
 */
export function formatPullWarningTooltip(
  pullStatus: PullStatus | null | undefined,
): string {
  if (!pullStatus?.has_uncommitted_changes) {
    return "";
  }
  const files = Array.isArray(pullStatus.uncommitted_files)
    ? pullStatus.uncommitted_files
        .map((file) => (typeof file === "string" ? file.trim() : ""))
        .filter(Boolean)
    : [];
  if (files.length === 0) {
    return "Uncommitted changes can interrupt git pull. Commit or stash your changes first.";
  }
  const preview = files.slice(0, 3).join(", ");
  const extraCount = files.length - 3;
  const suffix = extraCount > 0 ? ` +${extraCount} more` : "";
  return `Uncommitted changes can interrupt git pull (${preview}${suffix}). Commit or stash your changes first.`;
}

function parseBehindCount(raw: unknown): number {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0
    ? Math.floor(raw)
    : 0;
}

function formatSyncErrorTooltip(
  pullStatus: PullStatus | null | undefined,
): string {
  const rawMessage =
    typeof pullStatus?.sync_error === "string"
      ? pullStatus.sync_error.trim()
      : "";
  if (rawMessage) {
    return rawMessage;
  }
  switch (pullStatus?.sync_error_kind) {
    case PULL_SYNC_ERROR_KIND.DETACHED_HEAD:
      return "HEAD is detached. Switch to a local branch to sync with origin.";
    case PULL_SYNC_ERROR_KIND.MISSING_UPSTREAM:
      return "Current branch has no upstream tracking branch.";
    case PULL_SYNC_ERROR_KIND.FETCH_ERROR:
      return "Failed to fetch updates from origin.";
    default:
      return "Unable to check branch sync status.";
  }
}

function hasSyncError(pullStatus: PullStatus | null | undefined): boolean {
  return Boolean(
    pullStatus?.sync_error_kind ||
    (typeof pullStatus?.sync_error === "string" &&
      pullStatus.sync_error.trim()),
  );
}

/**
 * Returns true only when `pullStatus` indicates the local branch is behind origin
 * with no uncommitted changes or sync errors.
 */
export function canPullProjectBranch(
  pullStatus: PullStatus | null | undefined,
  { checkingSync = false }: { checkingSync?: boolean } = {},
): boolean {
  if (checkingSync || !pullStatus || typeof pullStatus !== "object") {
    return false;
  }
  if (pullStatus.has_uncommitted_changes || hasSyncError(pullStatus)) {
    return false;
  }
  return parseBehindCount(pullStatus.behind_count) > 0;
}

export interface ResolveProjectSyncButtonStateParams {
  projectId?: number | null;
  pullStatus?: PullStatus | null;
  checkingSync?: boolean;
  switchingBranch?: boolean;
  pullingBranch?: boolean;
}

/**
 * Resolves the presentation, disabled state, and tooltip metadata for the
 * project header sync icon button.
 */
export function resolveProjectSyncButtonState({
  projectId = null,
  pullStatus = null,
  checkingSync = false,
  switchingBranch = false,
  pullingBranch = false,
}: ResolveProjectSyncButtonStateParams = {}): ProjectSyncButtonState {
  if (pullingBranch) {
    return {
      status: PROJECT_SYNC_STATUS.PULLING,
      behindCount: parseBehindCount(pullStatus?.behind_count),
      disabled: true,
      spinning: true,
      buttonVariant: BUTTON_VARIANT.SUBTLE,
      tooltipVariant: TOOLTIP_VARIANT.DEFAULT,
      tooltipText: "Syncing branch with origin...",
      ariaLabel: "Syncing branch with origin",
    };
  }
  if (switchingBranch) {
    return {
      status: PROJECT_SYNC_STATUS.SWITCHING,
      behindCount: 0,
      disabled: true,
      spinning: false,
      buttonVariant: BUTTON_VARIANT.SECONDARY,
      tooltipVariant: TOOLTIP_VARIANT.DEFAULT,
      tooltipText: "Switching branch...",
      ariaLabel: "Sync branch with origin",
    };
  }
  if (checkingSync || !projectId || !pullStatus) {
    return {
      status: PROJECT_SYNC_STATUS.CHECKING,
      behindCount: 0,
      disabled: true,
      spinning: Boolean(checkingSync),
      buttonVariant: BUTTON_VARIANT.SECONDARY,
      tooltipVariant: TOOLTIP_VARIANT.DEFAULT,
      tooltipText: checkingSync
        ? "Checking branch sync status..."
        : "Sync status unavailable.",
      ariaLabel: "Sync branch with origin",
    };
  }
  if (pullStatus.has_uncommitted_changes) {
    return {
      status: PROJECT_SYNC_STATUS.UNCOMMITTED_CHANGES,
      behindCount: parseBehindCount(pullStatus.behind_count),
      disabled: true,
      spinning: false,
      buttonVariant: BUTTON_VARIANT.SECONDARY,
      tooltipVariant: TOOLTIP_VARIANT.WARNING,
      tooltipText: formatPullWarningTooltip(pullStatus),
      ariaLabel: "Sync branch with origin",
    };
  }
  if (hasSyncError(pullStatus)) {
    return {
      status: PROJECT_SYNC_STATUS.ERROR,
      behindCount: 0,
      disabled: true,
      spinning: false,
      buttonVariant: BUTTON_VARIANT.DANGER,
      tooltipVariant: TOOLTIP_VARIANT.DANGER,
      tooltipText: formatSyncErrorTooltip(pullStatus),
      ariaLabel: "Sync branch with origin",
    };
  }

  const behindCount = parseBehindCount(pullStatus.behind_count);
  if (behindCount > 0) {
    const commitLabel =
      behindCount === 1 ? "1 commit" : `${behindCount} commits`;
    return {
      status: PROJECT_SYNC_STATUS.BEHIND,
      behindCount,
      disabled: false,
      spinning: false,
      buttonVariant: BUTTON_VARIANT.SUBTLE,
      tooltipVariant: TOOLTIP_VARIANT.DEFAULT,
      tooltipText: `${commitLabel} behind origin. Click to sync.`,
      ariaLabel: `Sync branch with origin (${commitLabel} behind)`,
    };
  }

  return {
    status: PROJECT_SYNC_STATUS.UP_TO_DATE,
    behindCount: 0,
    disabled: true,
    spinning: false,
    buttonVariant: BUTTON_VARIANT.SECONDARY,
    tooltipVariant: TOOLTIP_VARIANT.DEFAULT,
    tooltipText: "Local branch is up to date with origin.",
    ariaLabel: "Sync branch with origin",
  };
}

export interface FormattedArchivedTaskItem {
  id: number;
  projectId: number | null;
  issueProvider: string;
  issueKey: string;
  issueSummary: string;
  issueUrl: string | null;
  issueLinkFallback: string | null;
  prUrl: string | null;
  prLabel: string | null;
  prLinkFallback: string | null;
  elapsedLabel: string;
  costLabel: string;
  archivedAt: string | null;
}

export interface ArchivedTaskInput {
  id?: number;
  project_id?: number | null;
  issue_provider?: string | null;
  issue_key?: string | null;
  issue_summary?: string | null;
  issue_url?: string | null;
  pr_url?: string | null;
  archived_at?: string | null;
  elapsed_seconds?: number | null;
  total_cost_usd?: number | null;
}

/**
 * Filters a task list to only archived tasks belonging to the given project.
 */
export function filterArchivedTasksForProject<
  T extends { project_id?: number | null; archived_at?: string | null },
>(
  items: readonly (T | null | undefined)[] | null | undefined,
  projectId: number | null | undefined,
): T[] {
  if (!Array.isArray(items)) return [];
  return items.filter((item): item is T => {
    if (!item || typeof item !== "object") return false;
    if (typeof item.archived_at !== "string" || !item.archived_at.trim()) {
      return false;
    }
    if (projectId !== null && projectId !== undefined) {
      return item.project_id === projectId;
    }
    return true;
  });
}

/**
 * Sorts archived tasks from newest to oldest by `archived_at` without mutating input.
 */
export function sortArchivedTasksNewestFirst<
  T extends { id?: number; archived_at?: string | null },
>(items: readonly T[] | null | undefined): T[] {
  if (!Array.isArray(items)) return [];
  return [...items].sort((a, b) => {
    const aMs = parseTimestampMs(a?.archived_at);
    const bMs = parseTimestampMs(b?.archived_at);
    const aValid = aMs !== null;
    const bValid = bMs !== null;
    if (aValid && bValid && bMs !== aMs) {
      return bMs - aMs;
    }
    if (aValid !== bValid) {
      return bValid ? 1 : -1;
    }
    const aRaw = typeof a?.archived_at === "string" ? a.archived_at.trim() : "";
    const bRaw = typeof b?.archived_at === "string" ? b.archived_at.trim() : "";
    if (aRaw !== bRaw) {
      return bRaw.localeCompare(aRaw);
    }
    return Number(b?.id ?? 0) - Number(a?.id ?? 0);
  });
}

/**
 * Derives a concise display label for a pull request URL.
 */
export function formatPrLinkLabel(
  prUrl: string | null | undefined,
): string | null {
  const safeUrl = safeHttpUrl(prUrl);
  if (!safeUrl) return null;
  try {
    const parsed = new URL(safeUrl);
    const prMatch = parsed.pathname.match(
      /\/(?:pull|merge_requests)\/(\d+)(?:\/|$)/,
    );
    if (prMatch) {
      return `PR #${prMatch[1]}`;
    }
  } catch {
    return "PR";
  }
  return "PR";
}

/**
 * Formats aggregated step elapsed seconds or returns fallback text when missing.
 */
export function formatArchivedElapsed(
  elapsedSeconds: number | null | undefined,
): string {
  return (
    formatDurationSeconds(elapsedSeconds) || ARCHIVED_ITEM_FALLBACK.ELAPSED
  );
}

/**
 * Formats total USD cost for an archived task or returns fallback text when zero/missing.
 */
export function formatArchivedCost(
  totalCostUsd: number | null | undefined,
): string {
  const cost = Number(totalCostUsd);
  if (!Number.isFinite(cost) || cost <= 0) {
    return ARCHIVED_ITEM_FALLBACK.COST;
  }
  return formatCostUsd(cost);
}

/**
 * Normalizes a single archived task record for display in the Project Archived tab.
 */
export function formatArchivedTaskItem(
  item: ArchivedTaskInput | ArchivedProjectTask | null | undefined,
): FormattedArchivedTaskItem {
  const rawKey =
    typeof item?.issue_key === "string" ? item.issue_key.trim() : "";
  const rawSummary =
    typeof item?.issue_summary === "string" ? item.issue_summary.trim() : "";
  const issueUrl = safeHttpUrl(item?.issue_url);
  const prUrl = safeHttpUrl(item?.pr_url);
  const archivedAt =
    typeof item?.archived_at === "string" && item.archived_at.trim()
      ? item.archived_at.trim()
      : null;

  return {
    id: Number(item?.id ?? 0),
    projectId: typeof item?.project_id === "number" ? item.project_id : null,
    issueProvider:
      typeof item?.issue_provider === "string" && item.issue_provider.trim()
        ? item.issue_provider.trim()
        : ISSUE_HOSTING.JIRA,
    issueKey: rawKey || ARCHIVED_ITEM_FALLBACK.ISSUE_KEY,
    issueSummary: rawSummary || ARCHIVED_ITEM_FALLBACK.ISSUE_SUMMARY,
    issueUrl,
    issueLinkFallback: issueUrl ? null : ARCHIVED_ITEM_FALLBACK.ISSUE_LINK,
    prUrl,
    prLabel: prUrl ? formatPrLinkLabel(prUrl) : null,
    prLinkFallback: prUrl ? null : ARCHIVED_ITEM_FALLBACK.PR_LINK,
    elapsedLabel: formatArchivedElapsed(item?.elapsed_seconds),
    costLabel: formatArchivedCost(item?.total_cost_usd),
    archivedAt,
  };
}

/**
 * Filters, sorts newest-to-oldest, and formats archived tasks for the active project.
 */
export function prepareArchivedTasks(
  items:
    | readonly (ArchivedProjectTask | ArchivedTaskInput | null | undefined)[]
    | null
    | undefined,
  projectId: number | null | undefined,
): FormattedArchivedTaskItem[] {
  return sortArchivedTasksNewestFirst(
    filterArchivedTasksForProject(items, projectId),
  ).map(formatArchivedTaskItem);
}

/**
 * Filters issue specs to only those belonging to the given project.
 */
export function filterIssueSpecsForProject<
  T extends { project_id?: number | null },
>(
  specs: readonly (T | null | undefined)[] | null | undefined,
  projectId: number | null | undefined,
): T[] {
  if (!Array.isArray(specs) || projectId === null || projectId === undefined) {
    return [];
  }
  return specs.filter(
    (spec): spec is T =>
      Boolean(spec) &&
      typeof spec === "object" &&
      spec?.project_id === projectId,
  );
}

/**
 * Filters issue specs to those belonging to the given project and matching its issue hosting.
 */
export function filterMatchingIssueSpecsForProject<
  T extends { project_id?: number | null; issue_hosting?: string | null },
>(
  specs: readonly (T | null | undefined)[] | null | undefined,
  projectId: number | null | undefined,
  issueSource: string | null | undefined,
): T[] {
  const normalizedSource = normalizeIssueSource(issueSource);
  return filterIssueSpecsForProject(specs, projectId).filter(
    (spec) => normalizeIssueSource(spec.issue_hosting) === normalizedSource,
  );
}

/**
 * Formats an issue spec title with a readable fallback when blank/missing.
 */
export function formatProjectSpecTitle(
  spec: { title?: string | null } | null | undefined,
): string {
  return typeof spec?.title === "string" && spec.title.trim()
    ? spec.title.trim()
    : "Untitled Spec";
}

/**
 * Formats the configured agent label (with optional model) for a spec row.
 */
export function formatProjectSpecAgentLabel(
  spec:
    | { agent_id?: string | null; agent_model?: string | null }
    | null
    | undefined,
): string {
  const baseLabel = formatAgentLabel(spec?.agent_id).trim();
  if (!baseLabel) return "—";
  const model =
    typeof spec?.agent_model === "string" ? spec.agent_model.trim() : "";
  return model ? `${baseLabel} (${model})` : baseLabel;
}

export interface BuildProjectSpecItemMenuItemsParams<T> {
  spec: T;
  disabled?: boolean;
  onNewTask?: (spec: T) => void;
  onEdit?: (spec: T) => void;
  onDelete?: (spec: T) => void;
}

/**
 * Builds the three-dot options menu items for a spec row in the Project Specs tab.
 */
export function buildProjectSpecItemMenuItems<T>({
  spec,
  disabled = false,
  onNewTask = undefined,
  onEdit = undefined,
  onDelete = undefined,
}: BuildProjectSpecItemMenuItemsParams<T>): ActionMenuEntry[] {
  return [
    {
      id: "new-task",
      label: "New task",
      testId: "project-spec-action-new-task",
      disabled,
      onSelect: () => onNewTask?.(spec),
    },
    {
      id: "edit",
      label: "Edit",
      testId: "project-spec-action-edit",
      disabled,
      onSelect: () => onEdit?.(spec),
    },
    { id: "spec-actions-sep", type: ACTION_MENU_ITEM_TYPE.SEPARATOR },
    {
      id: "delete",
      label: "Delete",
      variant: ACTION_MENU_ITEM_VARIANT.DANGER,
      testId: "project-spec-action-delete",
      disabled,
      onSelect: () => onDelete?.(spec),
    },
  ];
}

export interface BuildProjectNewTabMenuItemsParams<
  T extends { id: number; title?: string | null; project_id?: number | null },
> {
  specs?: readonly T[] | null;
  projectId?: number | null;
  canOpenTerminal?: boolean;
  onNewTerminal?: () => void;
  onSelectSpec?: (spec: T) => void;
  onNewSpec?: () => void;
}

/**
 * Builds the dropdown menu structure for the ProjectPage `+` new tab menu.
 */
export function buildProjectNewTabMenuItems<
  T extends { id: number; title?: string | null; project_id?: number | null },
>({
  specs = [],
  projectId = null,
  canOpenTerminal = true,
  onNewTerminal = undefined,
  onSelectSpec = undefined,
  onNewSpec = undefined,
}: BuildProjectNewTabMenuItemsParams<T> = {}): ActionMenuEntry[] {
  const projectSpecs = filterIssueSpecsForProject(specs, projectId);
  const specItems: ActionMenuEntry[] = projectSpecs.map((spec) => ({
    id: `issue-spec-${spec.id}`,
    label: formatProjectSpecTitle(spec),
    spec,
    onSelect: () => onSelectSpec?.(spec),
  }));

  const issueSubmenuItems: ActionMenuEntry[] = [
    ...specItems,
    ...(specItems.length > 0
      ? [
          {
            id: "issue-specs-sep",
            type: ACTION_MENU_ITEM_TYPE.SEPARATOR,
          } satisfies ActionMenuEntry,
        ]
      : []),
    {
      id: "new-issue-spec",
      label: "New spec",
      testId: "project-new-tab-new-spec",
      onSelect: () => onNewSpec?.(),
    },
  ];

  return [
    {
      id: "terminal",
      label: "Terminal",
      testId: "project-new-tab-terminal",
      disabled: !canOpenTerminal,
      onSelect: () => onNewTerminal?.(),
    },
    {
      id: "issue",
      label: "Issue",
      testId: "project-new-tab-issue",
      submenuTestId: "project-new-tab-issue-submenu",
      items: issueSubmenuItems,
    },
  ];
}

export interface BuildProjectActionMenuItemsParams {
  deletingProject?: boolean;
  onDelete?: () => void;
}

/**
 * Builds the dropdown menu items for the ProjectPage header ActionMenu.
 */
export function buildProjectActionMenuItems({
  deletingProject = false,
  onDelete = undefined,
}: BuildProjectActionMenuItemsParams = {}): ActionMenuEntry[] {
  return [
    {
      id: "delete",
      label: deletingProject ? "Deleting..." : "Delete",
      variant: ACTION_MENU_ITEM_VARIANT.DANGER,
      disabled: deletingProject,
      testId: "project-action-delete",
      onSelect: () => onDelete?.(),
    },
  ];
}

/**
 * Formats a Slack connector option label for project connector assignment selects.
 */
export function formatSlackAccountOptionLabel(
  account:
    | {
        id?: string | null;
        workspace_name?: string | null;
        account_name?: string | null;
      }
    | null
    | undefined,
): string {
  const base = account?.workspace_name ?? account?.id ?? "";
  return account?.account_name ? `${base} (@${account.account_name})` : base;
}

export { resolveActionErrorMessage };

export interface ProjectTabDescriptor {
  id: string;
  label: string;
}

/**
 * Builds the static extra tabs shown after Overview in the ProjectPage tab bar.
 * Shows the Issues tab when the project uses Jira or GitHub as its issue source.
 */
export function buildProjectExtraTabs(
  issueSource: string | null | undefined,
): ProjectTabDescriptor[] {
  const normalized = normalizeIssueSource(issueSource);
  const tabs: ProjectTabDescriptor[] = [];
  if (isGithubHosting(normalized) || isJiraHosting(normalized)) {
    tabs.push({ id: PROJECT_ISSUES_TAB_ID, label: "Issues" });
  }
  tabs.push(
    { id: PROJECT_SPECS_TAB_ID, label: "Specs" },
    { id: PROJECT_NOTES_TAB_ID, label: "Notes" },
    { id: PROJECT_ARCHIVED_TAB_ID, label: "Archived" },
    { id: PROJECT_SETTINGS_TAB_ID, label: "Settings" },
  );
  return tabs;
}

/**
 * Resolves the project tab ID to redirect to after creating an issue from a
 * project spec tab: `Issues` when available, otherwise `Overview`.
 */
export function resolveIssueCreatedRedirectTabId(
  project: { issue_source?: string | null } | null | undefined,
): string {
  if (!project || typeof project !== "object") {
    return PROJECT_OVERVIEW_TAB_ID;
  }
  const source = normalizeIssueSource(project.issue_source);
  return isGithubHosting(source) || isJiraHosting(source)
    ? PROJECT_ISSUES_TAB_ID
    : PROJECT_OVERVIEW_TAB_ID;
}

/**
 * Resolves the connected GitHub account used for the given project, respecting
 * an explicit `project.github_connector_id` assignment when present.
 */
export function resolveProjectGithubConnector<
  T extends {
    id?: string | null;
    status?: string | null;
    account_name?: string | null;
  },
>(
  project: { github_connector_id?: string | null } | null | undefined,
  githubAccounts: readonly T[] | null | undefined,
): T | null {
  const accounts = Array.isArray(githubAccounts) ? githubAccounts : [];
  const connected = accounts.filter(isConnectorConnected);
  if (connected.length === 0) return null;

  const assignedId =
    typeof project?.github_connector_id === "string"
      ? project.github_connector_id.trim()
      : "";
  if (assignedId) {
    const assigned = accounts.find((acc) => acc?.id === assignedId);
    if (!assigned) return null;
    return isConnectorConnected(assigned) ? assigned : null;
  }

  return connected[0] ?? null;
}

function normalizeGithubLogin(raw: string | null | undefined): string | null {
  const trimmed = typeof raw === "string" ? raw.trim().replace(/^@/, "") : "";
  if (!trimmed || /\s/.test(trimmed) || trimmed.includes("@")) {
    return null;
  }
  return trimmed.toLowerCase();
}

/**
 * Extracts a bare lowercase GitHub login username from stored `account_name`
 * values such as `"Name (@login)"`, `"@login"`, or `"login"`.
 */
export function extractGithubLoginFromAccountName(
  accountName: string | null | undefined,
): string | null {
  const trimmed = typeof accountName === "string" ? accountName.trim() : "";
  if (!trimmed) return null;
  if (trimmed.endsWith(")")) {
    const markerIdx = trimmed.lastIndexOf("(@");
    if (markerIdx >= 0) {
      return normalizeGithubLogin(trimmed.slice(markerIdx + 2, -1));
    }
  }
  return normalizeGithubLogin(trimmed);
}

interface GithubIssueRef {
  key: string;
  repo: string;
}

function formatNormalizedGithubRepo(ownerRepo: GithubOwnerRepo | null): string {
  return ownerRepo ? `${ownerRepo.owner}/${ownerRepo.repo}`.toLowerCase() : "";
}

function parseGithubIssueUrlRef(rawUrl: string | null | undefined): {
  ownerRepo: GithubOwnerRepo | null;
  issueNumber: number | null;
} {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    return { ownerRepo: null, issueNumber: null };
  }
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return { ownerRepo: null, issueNumber: null };
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (
      segments.length >= 4 &&
      segments[2] === "issues" &&
      /^\d+$/.test(segments[3])
    ) {
      return {
        ownerRepo: parseGithubRepoPair([segments[0], segments[1]]),
        issueNumber: GithubIssue.parseIssueNumber(segments[3]),
      };
    }
    if (
      segments.length >= 5 &&
      segments[0] === "repos" &&
      segments[3] === "issues" &&
      /^\d+$/.test(segments[4])
    ) {
      return {
        ownerRepo: parseGithubRepoPair([segments[1], segments[2]]),
        issueNumber: GithubIssue.parseIssueNumber(segments[4]),
      };
    }
  } catch {
    return { ownerRepo: null, issueNumber: null };
  }
  return { ownerRepo: null, issueNumber: null };
}

function parseGithubIssueRef(
  value: string | number | null | undefined,
): GithubIssueRef {
  const directNumber = GithubIssue.parseIssueNumber(value);
  if (directNumber !== null) {
    return { key: `#${directNumber}`, repo: "" };
  }
  if (typeof value !== "string") {
    return { key: "", repo: "" };
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return { key: "", repo: "" };
  }

  const ghPrefixedMatch = /^gh-(\d+)$/i.exec(trimmed);
  if (ghPrefixedMatch) {
    const num = GithubIssue.parseIssueNumber(ghPrefixedMatch[1]);
    if (num !== null) {
      return { key: `#${num}`, repo: "" };
    }
  }

  const hashIdx = trimmed.lastIndexOf("#");
  if (hashIdx > 0) {
    const ownerRepo = parseGithubOwnerRepo(trimmed.slice(0, hashIdx));
    const num = GithubIssue.parseIssueNumber(trimmed.slice(hashIdx + 1));
    if (ownerRepo && num !== null) {
      return {
        key: `#${num}`,
        repo: formatNormalizedGithubRepo(ownerRepo),
      };
    }
  }

  const urlRef = parseGithubIssueUrlRef(trimmed);
  if (urlRef.issueNumber !== null) {
    return {
      key: `#${urlRef.issueNumber}`,
      repo: formatNormalizedGithubRepo(urlRef.ownerRepo),
    };
  }

  return { key: trimmed.toLowerCase(), repo: "" };
}

/**
 * Normalizes a GitHub issue key (`"#42"`, `"42"`, `"GH-42"`, `"owner/repo#42"`, or issue URL) to `"#42"`.
 */
export function normalizeGithubIssueKey(
  value: string | number | null | undefined,
): string {
  return parseGithubIssueRef(value).key;
}

const CLOSED_GITHUB_ISSUE_STATUSES = new Set<string>([
  GITHUB_ISSUE_STATUS.CLOSED,
  GITHUB_ISSUE_STATUS.COMPLETED,
]);

const OPEN_GITHUB_ISSUE_STATUSES = new Set<string>([
  "",
  GITHUB_ISSUE_STATUS.OPEN,
  GITHUB_ISSUE_STATUS.UNKNOWN,
  GITHUB_ISSUE_STATUS.BACKLOG.toLowerCase(),
  GITHUB_ISSUE_STATUS.TODO.toLowerCase(),
  GITHUB_ISSUE_STATUS.IN_PROGRESS.toLowerCase(),
  GITHUB_ISSUE_STATUS.IN_REVIEW.toLowerCase(),
  GITHUB_ISSUE_STATUS.DONE.toLowerCase(),
]);

/**
 * Returns true when a GitHub issue summary represents an open issue (not closed/completed or a PR).
 * Supports GitHub planning statuses (`Backlog`, `Todo`, `In progress`, `In review`, `Done`),
 * `unknown`, and legacy `open` state values.
 */
export function isOpenGithubIssue(
  issue: { status?: string | null; pull_request?: unknown } | null | undefined,
): boolean {
  if (!issue || typeof issue !== "object") return false;
  if (issue.pull_request !== undefined && issue.pull_request !== null) {
    return false;
  }
  const status =
    typeof issue.status === "string" ? issue.status.trim().toLowerCase() : "";
  if (CLOSED_GITHUB_ISSUE_STATUSES.has(status)) {
    return false;
  }
  return OPEN_GITHUB_ISSUE_STATUSES.has(status);
}

/**
 * Maps an issue status string to a `$lib/ui` `Badge` variant.
 */
export function resolveProjectIssueStatusBadgeVariant(
  status: string | null | undefined,
  { isJira = false }: { isJira?: boolean } = {},
): ProjectBadgeVariant {
  if (isJira) {
    return BADGE_VARIANT.SUCCESS;
  }
  const normalized =
    typeof status === "string" ? status.trim().toLowerCase() : "";
  switch (normalized) {
    case GITHUB_ISSUE_STATUS.DONE.toLowerCase():
      return BADGE_VARIANT.SUCCESS;
    case GITHUB_ISSUE_STATUS.IN_REVIEW.toLowerCase():
      return BADGE_VARIANT.HIGHLIGHT;
    case GITHUB_ISSUE_STATUS.IN_PROGRESS.toLowerCase():
      return BADGE_VARIANT.ACCENT;
    case GITHUB_ISSUE_STATUS.TODO.toLowerCase():
      return BADGE_VARIANT.INFO;
    case GITHUB_ISSUE_STATUS.BACKLOG.toLowerCase():
    case GITHUB_ISSUE_STATUS.UNKNOWN:
    case "":
      return BADGE_VARIANT.NEUTRAL;
    default:
      return BADGE_VARIANT.SUCCESS;
  }
}

export interface BuildProjectIssuesRequestKeyParams {
  projectId?: number | null;
  projectPath?: string | null;
  connectorId?: string | null;
  assignedToMe?: boolean;
}

/**
 * Builds a stable request cache key for loading open GitHub issues in `ProjectIssuesTab`.
 */
export function buildProjectIssuesRequestKey({
  projectId = null,
  projectPath = "",
  connectorId = null,
  assignedToMe = false,
}: BuildProjectIssuesRequestKeyParams = {}): string | null {
  if (projectId == null) return null;
  const normalizedPath =
    typeof projectPath === "string" ? projectPath.trim() : "";
  return `${projectId}:${normalizedPath}:${connectorId ?? ""}:${assignedToMe ? "me" : "all"}`;
}

export interface BuildProjectJiraIssuesRequestKeyParams {
  projectId?: number | null;
  jiraJql?: string | null;
  assignedToMe?: boolean;
  tenantId?: string | null;
}

/**
 * Builds a stable request cache key for loading Jira issues in `ProjectIssuesTab`.
 */
export function buildProjectJiraIssuesRequestKey({
  projectId = null,
  jiraJql = "",
  assignedToMe = false,
  tenantId = null,
}: BuildProjectJiraIssuesRequestKeyParams = {}): string | null {
  if (projectId == null) return null;
  const normalizedJql = typeof jiraJql === "string" ? jiraJql.trim() : "";
  const normalizedTenant = typeof tenantId === "string" ? tenantId.trim() : "";
  return `jira:${projectId}:${normalizedTenant}:${assignedToMe ? "me" : "all"}:${normalizedJql}`;
}

function splitJqlOrderBy(jql: string): {
  filterPart: string;
  orderByPart: string;
} {
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let parenDepth = 0;

  for (let i = 0; i < jql.length; i += 1) {
    const ch = jql[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if ((inSingle || inDouble) && ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;

    if (ch === "(") {
      parenDepth += 1;
      continue;
    }
    if (ch === ")") {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }
    if (parenDepth === 0 && (i === 0 || /[\s)]/.test(jql[i - 1]))) {
      const rest = jql.slice(i);
      if (/^ORDER\s+BY(?=\s|$)/i.test(rest)) {
        return {
          filterPart: jql.slice(0, i).trim(),
          orderByPart: rest.trim(),
        };
      }
    }
  }

  return { filterPart: jql, orderByPart: "" };
}

function isWrappedInParentheses(text: string): boolean {
  if (!text.startsWith("(") || !text.endsWith(")")) return false;
  let inSingle = false;
  let inDouble = false;
  let escaped = false;
  let depth = 0;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if ((inSingle || inDouble) && ch === "\\") {
      escaped = true;
      continue;
    }
    if (!inDouble && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (inSingle || inDouble) continue;
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0 && i < text.length - 1) return false;
    }
  }
  return depth === 0;
}

/**
 * Composes the effective Jira JQL query from a project's configured base JQL and
 * the `Assigned to me` filter without breaking empty queries or `ORDER BY` clauses.
 */
export function composeJiraProjectJql(
  baseJql: string | null | undefined,
  { assignedToMe = false }: { assignedToMe?: boolean } = {},
): string {
  const trimmed = typeof baseJql === "string" ? baseJql.trim() : "";
  if (!trimmed) {
    return assignedToMe
      ? `${JIRA_ASSIGNED_TO_ME_CLAUSE} ${JIRA_PROJECT_ISSUES_DEFAULT_ORDER}`
      : JIRA_PROJECT_ISSUES_DEFAULT_ORDER;
  }

  if (!assignedToMe) {
    return trimmed;
  }

  const { filterPart, orderByPart } = splitJqlOrderBy(trimmed);
  if (!filterPart) {
    return `${JIRA_ASSIGNED_TO_ME_CLAUSE} ${orderByPart || JIRA_PROJECT_ISSUES_DEFAULT_ORDER}`;
  }

  const groupedFilter = isWrappedInParentheses(filterPart)
    ? filterPart
    : `(${filterPart})`;
  const combinedFilter = `${groupedFilter} AND ${JIRA_ASSIGNED_TO_ME_CLAUSE}`;
  return orderByPart ? `${combinedFilter} ${orderByPart}` : combinedFilter;
}

/**
 * Returns true when a GitHub issue's `assignee` string includes the given GitHub login.
 */
export function isIssueAssignedToLogin(
  issue: { assignee?: string | null } | null | undefined,
  login: string | null | undefined,
): boolean {
  const normalizedLogin = normalizeGithubLogin(login);
  if (!normalizedLogin) return false;
  const rawAssignee =
    typeof issue?.assignee === "string" ? issue.assignee.trim() : "";
  if (!rawAssignee) return false;
  return rawAssignee
    .split(",")
    .map((part) => normalizeGithubLogin(part))
    .some((part) => part === normalizedLogin);
}

interface MatchableTask {
  id: number;
  project_id?: number | null;
  issue_provider?: string | null;
  issue_repo?: string | null;
  issue_key?: string | null;
  archived_at?: string | null;
  updated_at?: string | null;
  created_at?: string | null;
  has_in_progress_step?: boolean | null;
}

function normalizeTaskIssueProvider(
  provider: string | null | undefined,
): string {
  return typeof provider === "string" ? provider.trim().toLowerCase() : "";
}

function normalizeGithubRepoSlug(rawRepo: string | null | undefined): string {
  if (typeof rawRepo !== "string") return "";
  const trimmed = rawRepo.trim().replace(/\/+$/, "");
  if (!trimmed) return "";

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const cleanPath = parsed.pathname
        .replace(/^\/+|\/+$/g, "")
        .replace(/\.git$/i, "");
      const ownerRepo = parseGithubOwnerRepo(cleanPath);
      return formatNormalizedGithubRepo(ownerRepo);
    } catch {
      return "";
    }
  }

  const stripped = trimmed.replace(/\.git$/i, "");
  const ownerRepo = parseGithubOwnerRepo(stripped);
  return formatNormalizedGithubRepo(ownerRepo) || stripped.toLowerCase();
}

function isTaskArchived(task: { archived_at?: string | null }): boolean {
  return (
    typeof task.archived_at === "string" && task.archived_at.trim().length > 0
  );
}

function pickBestMatchingTask<
  T extends {
    id: number;
    archived_at?: string | null;
    updated_at?: string | null;
    created_at?: string | null;
    has_in_progress_step?: boolean | null;
  },
>(matches: readonly T[]): T | null {
  if (!Array.isArray(matches) || matches.length === 0) return null;
  const sorted = [...matches].sort((a, b) => {
    const aArchived = isTaskArchived(a);
    const bArchived = isTaskArchived(b);
    if (aArchived !== bArchived) {
      return aArchived ? 1 : -1;
    }
    const aRunning = Boolean(a.has_in_progress_step);
    const bRunning = Boolean(b.has_in_progress_step);
    if (aRunning !== bRunning) {
      return bRunning ? 1 : -1;
    }
    const aMs =
      parseTimestampMs(a.updated_at) ?? parseTimestampMs(a.created_at) ?? 0;
    const bMs =
      parseTimestampMs(b.updated_at) ?? parseTimestampMs(b.created_at) ?? 0;
    if (bMs !== aMs) return bMs - aMs;
    return Number(b.id ?? 0) - Number(a.id ?? 0);
  });
  return sorted[0] ?? null;
}

/**
 * Finds the best matching workflow execution (`Task`) for a GitHub issue within a project,
 * preferring active (non-archived) and currently running tasks, then most recently updated records.
 */
export function findTaskForGithubIssue<T extends MatchableTask>(
  tasks: readonly T[] | null | undefined,
  projectId: number | null | undefined,
  issue:
    | {
        key?: string | null;
        number?: number | null;
        repo?: string | null;
        url?: string | null;
      }
    | null
    | undefined,
): T | null {
  if (!Array.isArray(tasks) || projectId == null || !issue) return null;
  const rawIssueKey =
    typeof issue.key === "string" &&
    issue.key.trim() !== "" &&
    issue.key.trim() !== GITHUB_ISSUE_FALLBACK.KEY
      ? issue.key
      : null;
  const issueRef = parseGithubIssueRef(
    rawIssueKey ?? (typeof issue.number === "number" ? issue.number : null),
  );
  const issueKey =
    issueRef.key ||
    (typeof issue.number === "number"
      ? normalizeGithubIssueKey(issue.number)
      : "");
  if (!issueKey) return null;

  const urlRepo = parseGithubRepoFromIssueUrl(issue.url);
  const issueRepo =
    normalizeGithubRepoSlug(issue.repo) ||
    issueRef.repo ||
    formatNormalizedGithubRepo(urlRepo);

  const matches = tasks.filter((task) => {
    if (!task || typeof task !== "object") return false;
    if (task.project_id !== projectId) return false;
    if (
      normalizeTaskIssueProvider(task.issue_provider) !== ISSUE_HOSTING.GITHUB
    ) {
      return false;
    }
    const taskRef = parseGithubIssueRef(task.issue_key);
    if (taskRef.key !== issueKey) return false;
    const taskRepo = normalizeGithubRepoSlug(task.issue_repo) || taskRef.repo;
    if (issueRepo && taskRepo && taskRepo !== issueRepo) return false;
    return true;
  });

  return pickBestMatchingTask(matches);
}

/**
 * Normalizes a Jira issue key (e.g. `" sf-42 "` or Jira browse URL) to uppercase `"SF-42"`.
 */
export function normalizeJiraIssueKey(
  value: string | null | undefined,
): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  if (!trimmed) return "";
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const segments = parsed.pathname.split("/").filter(Boolean);
      const browseIdx = segments.findIndex(
        (seg) => seg.toLowerCase() === "browse",
      );
      if (browseIdx >= 0 && segments[browseIdx + 1]) {
        return segments[browseIdx + 1].trim().toUpperCase();
      }
    } catch {
      return trimmed.toUpperCase();
    }
  }
  return trimmed.toUpperCase();
}

/**
 * Finds the best matching workflow execution (`Task`) for a Jira issue within a project,
 * preferring active (non-archived) and currently running tasks, then most recently updated records.
 */
export function findTaskForJiraIssue<
  T extends Omit<MatchableTask, "issue_repo">,
>(
  tasks: readonly T[] | null | undefined,
  projectId: number | null | undefined,
  issue: { key?: string | null } | null | undefined,
): T | null {
  if (!Array.isArray(tasks) || projectId == null || !issue) return null;
  const issueKey = normalizeJiraIssueKey(issue.key);
  if (!issueKey) return null;

  const matches = tasks.filter((task) => {
    if (!task || typeof task !== "object") return false;
    if (task.project_id !== projectId) return false;
    const provider = normalizeTaskIssueProvider(task.issue_provider);
    if (provider !== ISSUE_HOSTING.JIRA && provider !== "") return false;
    return normalizeJiraIssueKey(task.issue_key) === issueKey;
  });

  return pickBestMatchingTask(matches);
}

export type ProjectGithubIssueInput = Partial<GithubIssueSummary> & {
  pull_request?: unknown;
};

export interface NormalizedProjectGithubIssue extends ProjectGithubIssueInput {
  key: string;
  number: number | undefined;
  repo: string;
  summary: string;
  status: string;
  url: string | null;
  labels: string[];
}

export interface FormattedProjectGithubIssueItem {
  key: string;
  number: number | null;
  repo: string;
  summary: string;
  status: string;
  url: string | null;
  issueLinkFallback: string | null;
  assignee: string | null;
  labels: string[];
  parentKey: string | null;
  isSubtask: boolean;
  subIssuesCount: number;
  taskId: number | null;
  taskArchived: boolean;
  issue: NormalizedProjectGithubIssue;
}

export type TaskMatchList = readonly MatchableTask[] | readonly Task[];

/**
 * Normalizes a GitHub issue summary for display in the Project Issues tab.
 */
export function formatProjectGithubIssueItem(
  issue: ProjectGithubIssueInput,
  {
    tasks = [],
    projectId = null,
    repoPair = null,
  }: {
    tasks?: TaskMatchList | null;
    projectId?: number | null;
    repoPair?: readonly [string, string] | null;
  } = {},
): FormattedProjectGithubIssueItem {
  const number =
    GithubIssue.parseIssueNumber(issue?.number) ??
    GithubIssue.parseIssueNumber(issue?.key);
  const rawKey = typeof issue?.key === "string" ? issue.key.trim() : "";
  const key =
    rawKey || (number !== null ? `#${number}` : GITHUB_ISSUE_FALLBACK.KEY);
  const rawRepo = typeof issue?.repo === "string" ? issue.repo.trim() : "";
  const repo =
    rawRepo ||
    (Array.isArray(repoPair) && repoPair.length === 2
      ? `${repoPair[0]}/${repoPair[1]}`
      : "");
  const rawSummary =
    typeof issue?.summary === "string" ? issue.summary.trim() : "";
  const summary = rawSummary || GITHUB_ISSUE_FALLBACK.SUMMARY;
  const rawStatus =
    typeof issue?.status === "string" ? issue.status.trim() : "";
  const status = rawStatus || GITHUB_ISSUE_FALLBACK.STATUS;
  const url = safeHttpUrl(issue?.url);
  const matchedTask = findTaskForGithubIssue(tasks, projectId, {
    key,
    number,
    repo,
    url,
  });

  const hasResolvedKey = Boolean(rawKey || number !== null);
  const parentNumber =
    GithubIssue.parseIssueNumber(issue?.parent_number) ??
    GithubIssue.parseIssueNumber(issue?.parent_key);
  const rawParentKey =
    typeof issue?.parent_key === "string" ? issue.parent_key.trim() : "";
  const parentKey =
    parentNumber !== null ? `#${parentNumber}` : rawParentKey || null;
  const isSubtask = parentKey !== null;
  const rawSubIssuesTotal = issue?.sub_issues_summary?.total;
  const subIssuesCount =
    typeof rawSubIssuesTotal === "number" &&
    Number.isFinite(rawSubIssuesTotal) &&
    rawSubIssuesTotal > 0
      ? Math.trunc(rawSubIssuesTotal)
      : 0;

  const normalizedIssue: NormalizedProjectGithubIssue = {
    ...issue,
    key: hasResolvedKey ? key : "",
    number: number ?? issue?.number,
    repo,
    summary,
    status,
    url,
    labels: Array.isArray(issue?.labels) ? issue.labels : [],
  };

  return {
    key,
    number,
    repo,
    summary,
    status,
    url,
    issueLinkFallback: url ? null : GITHUB_ISSUE_FALLBACK.LINK,
    assignee:
      typeof issue?.assignee === "string" && issue.assignee.trim()
        ? issue.assignee.trim()
        : null,
    labels: normalizedIssue.labels,
    parentKey,
    isSubtask,
    subIssuesCount,
    taskId: matchedTask?.id ?? null,
    taskArchived: matchedTask ? isTaskArchived(matchedTask) : false,
    issue: normalizedIssue,
  };
}

/**
 * Filters to open GitHub issues (and optionally assigned-to-current-user) and
 * enriches each item with any matching workflow execution.
 */
export function prepareProjectGithubIssues(
  issues:
    readonly (ProjectGithubIssueInput | null | undefined)[] | null | undefined,
  {
    projectId = null,
    repoPair = null,
    tasks = [],
    assignedToMe = false,
    currentLogin = null,
  }: {
    projectId?: number | null;
    repoPair?: readonly [string, string] | null;
    tasks?: TaskMatchList | null;
    assignedToMe?: boolean;
    currentLogin?: string | null;
  } = {},
): FormattedProjectGithubIssueItem[] {
  if (!Array.isArray(issues)) return [];
  return issues
    .filter((issue): issue is ProjectGithubIssueInput =>
      isOpenGithubIssue(issue),
    )
    .filter((issue) =>
      assignedToMe ? isIssueAssignedToLogin(issue, currentLogin) : true,
    )
    .map((issue) =>
      formatProjectGithubIssueItem(issue, { tasks, projectId, repoPair }),
    );
}

export type ProjectJiraIssueInput = Partial<JiraIssueSummary>;

export interface FormattedProjectJiraIssueItem {
  key: string;
  summary: string;
  status: string;
  url: string | null;
  issueLinkFallback: string | null;
  assignee: string | null;
  parentKey: string | null;
  isSubtask: boolean;
  subIssuesCount?: number;
  subtasks?: FormattedProjectJiraIssueItem[];
  taskId: number | null;
  taskArchived: boolean;
  issue: JiraIssue | JiraIssueInput;
}

function collectInlineJiraSubtasks(
  rawSubtasks: unknown,
  parentKey: string,
): JiraIssueSummary[] {
  if (!Array.isArray(rawSubtasks)) return [];
  const normalizedSelfKey = normalizeJiraIssueKey(parentKey);
  const seenInlineKeys = new Set<string>();
  return rawSubtasks.filter((sub): sub is JiraIssueSummary => {
    if (
      !sub ||
      typeof sub !== "object" ||
      typeof sub.key !== "string" ||
      !sub.key.trim()
    ) {
      return false;
    }
    const normalizedSubKey = normalizeJiraIssueKey(sub.key);
    if (
      normalizedSubKey &&
      (normalizedSubKey === normalizedSelfKey ||
        seenInlineKeys.has(normalizedSubKey))
    ) {
      return false;
    }
    if (normalizedSubKey) {
      seenInlineKeys.add(normalizedSubKey);
    }
    return true;
  });
}

/**
 * Normalizes a Jira issue summary for display in the Project Issues tab.
 */
export function formatProjectJiraIssueItem(
  issue: ProjectJiraIssueInput | null | undefined,
  {
    tasks = [],
    projectId = null,
    includeSubtasks = true,
  }: {
    tasks?: TaskMatchList | null;
    projectId?: number | null;
    includeSubtasks?: boolean;
  } = {},
): FormattedProjectJiraIssueItem {
  const rawKey = typeof issue?.key === "string" ? issue.key.trim() : "";
  const key = rawKey || JIRA_ISSUE_FALLBACK.KEY;
  const rawSummary =
    typeof issue?.summary === "string" ? issue.summary.trim() : "";
  const summary = rawSummary || JIRA_ISSUE_FALLBACK.SUMMARY;
  const rawStatus =
    typeof issue?.status === "string" ? issue.status.trim() : "";
  const status = rawStatus || JIRA_ISSUE_FALLBACK.STATUS;
  const url = safeHttpUrl(issue?.url);
  const assignee =
    typeof issue?.assignee === "string" && issue.assignee.trim()
      ? issue.assignee.trim()
      : null;
  const matchedTask = rawKey
    ? findTaskForJiraIssue(tasks, projectId, { key: rawKey })
    : null;

  const normalizedIssue: JiraIssue | JiraIssueInput = JiraIssue.fromSummary({
    ...issue,
    key: rawKey,
    summary,
    status: rawStatus || null,
    assignee,
    url,
  }) ?? {
    key: "",
    summary,
    status: rawStatus || null,
    priority: issue?.priority ?? null,
    issue_type: issue?.issue_type ?? null,
    assignee,
    updated: issue?.updated ?? null,
    url,
  };

  const parentKey = normalizeJiraIssueKey(issue?.parent_key) || null;
  const rawInlineSubtasks = includeSubtasks
    ? collectInlineJiraSubtasks(issue?.subtasks, rawKey)
    : [];
  const formattedInlineSubtasks = rawInlineSubtasks.map((sub) =>
    formatProjectJiraIssueItem(
      {
        ...sub,
        parent_key: sub.parent_key ?? (rawKey || null),
        is_subtask: true,
      },
      { tasks, projectId, includeSubtasks: false },
    ),
  );
  const rawSubtaskCount =
    typeof issue?.subtask_count === "number" &&
    Number.isFinite(issue.subtask_count) &&
    issue.subtask_count > 0
      ? Math.trunc(issue.subtask_count)
      : 0;
  const subIssuesCount = Math.max(
    rawSubtaskCount,
    formattedInlineSubtasks.length,
  );
  const isSubtask =
    includeSubtasks && subIssuesCount > 0 ? false : Boolean(issue?.is_subtask);

  return {
    key,
    summary,
    status,
    url,
    issueLinkFallback: url ? null : JIRA_ISSUE_FALLBACK.LINK,
    assignee,
    parentKey,
    isSubtask,
    ...(subIssuesCount > 0 ? { subIssuesCount } : {}),
    ...(formattedInlineSubtasks.length > 0
      ? { subtasks: formattedInlineSubtasks }
      : {}),
    taskId: matchedTask?.id ?? null,
    taskArchived: matchedTask ? isTaskArchived(matchedTask) : false,
    issue: normalizedIssue,
  };
}

/**
 * Formats Jira issue summaries and enriches each item with any matching workflow execution.
 */
export function prepareProjectJiraIssues(
  issues:
    readonly (ProjectJiraIssueInput | null | undefined)[] | null | undefined,
  {
    projectId = null,
    tasks = [],
  }: {
    projectId?: number | null;
    tasks?: TaskMatchList | null;
  } = {},
): FormattedProjectJiraIssueItem[] {
  if (!Array.isArray(issues)) return [];
  return issues
    .filter(
      (issue): issue is ProjectJiraIssueInput =>
        Boolean(issue) && typeof issue === "object",
    )
    .map((issue) => formatProjectJiraIssueItem(issue, { tasks, projectId }));
}

export type FormattedProjectIssueItem =
  FormattedProjectGithubIssueItem | FormattedProjectJiraIssueItem;

export type GroupedProjectIssueItem<
  T extends { key: string; parentKey?: string | null; isSubtask?: boolean },
> = T & { subtasks: T[] };

function normalizeGroupingIssueKey(
  rawKey: string | null | undefined,
  isJira: boolean,
): string {
  if (typeof rawKey !== "string") return "";
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed === ISSUE_ITEM_FALLBACK.KEY) return "";
  if (isJira) return normalizeJiraIssueKey(trimmed);
  const issueNumber = GithubIssue.parseIssueNumber(trimmed);
  return issueNumber !== null ? `#${issueNumber}` : trimmed;
}

function mergeGroupedSubtasks<T extends { key: string }>(
  primary: readonly T[],
  secondary: readonly T[],
  isJira: boolean,
): T[] {
  if (secondary.length === 0) return [...primary];
  if (primary.length === 0) return [...secondary];
  const merged: T[] = [];
  const seen = new Set<string>();
  for (const list of [primary, secondary]) {
    for (const sub of list) {
      const normalizedKey = normalizeGroupingIssueKey(sub?.key, isJira);
      if (normalizedKey) {
        if (seen.has(normalizedKey)) continue;
        seen.add(normalizedKey);
      }
      merged.push(sub);
    }
  }
  return merged;
}

function hasItemSubtasks<
  T extends { subtasks?: unknown; subIssuesCount?: number | null },
>(item: T | null | undefined): boolean {
  if (!item) return false;
  if (Array.isArray(item.subtasks) && item.subtasks.length > 0) return true;
  const count = Number(item.subIssuesCount ?? 0);
  return Number.isFinite(count) && count > 0;
}

/**
 * Groups sub-tasks under their matching parent issues while keeping orphan
 * sub-tasks and non-subtask issues at the top level.
 */
export function groupProjectIssues<
  T extends {
    key: string;
    parentKey?: string | null;
    isSubtask?: boolean;
    subtasks?: T[];
    subIssuesCount?: number | null;
  },
>(
  items: readonly T[] | null | undefined,
  { isJira = false }: { isJira?: boolean } = {},
): Array<GroupedProjectIssueItem<T>> {
  if (!Array.isArray(items) || items.length === 0) return [];

  const indexByKey = new Map<string, number>();
  items.forEach((item, index) => {
    const k = normalizeGroupingIssueKey(item?.key, isJira);
    if (k && !indexByKey.has(k)) {
      indexByKey.set(k, index);
    }
  });

  const parentIndexByItemIndex: Array<number | null> = new Array(
    items.length,
  ).fill(null);

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item?.isSubtask) continue;
    // Jira parent issues that themselves have sub-tasks must remain top-level rows.
    if (isJira && hasItemSubtasks(item)) continue;
    const directParentKey = normalizeGroupingIssueKey(item.parentKey, isJira);
    if (!directParentKey) continue;
    const directParentIdx = indexByKey.get(directParentKey);
    if (directParentIdx === undefined || directParentIdx === i) continue;

    // Walk ancestors in case a GitHub sub-issue's parent is itself a sub-issue in the list,
    // guarding against cycles so no item is ever dropped.
    let rootIdx = directParentIdx;
    const visited = new Set<number>([i, rootIdx]);
    let hasCycle = false;
    while (items[rootIdx]?.isSubtask) {
      if (isJira && hasItemSubtasks(items[rootIdx])) {
        break;
      }
      const nextParentKey = normalizeGroupingIssueKey(
        items[rootIdx].parentKey,
        isJira,
      );
      const nextIdx = nextParentKey ? indexByKey.get(nextParentKey) : undefined;
      if (nextIdx === undefined || nextIdx === rootIdx) {
        break;
      }
      if (visited.has(nextIdx)) {
        hasCycle = true;
        break;
      }
      visited.add(nextIdx);
      rootIdx = nextIdx;
    }

    if (!hasCycle) {
      parentIndexByItemIndex[i] = rootIdx;
    }
  }

  const subtasksByParentIndex = new Map<number, T[]>();
  for (let i = 0; i < items.length; i += 1) {
    const parentIdx = parentIndexByItemIndex[i];
    if (parentIdx == null) continue;
    const list = subtasksByParentIndex.get(parentIdx);
    if (list) {
      list.push(items[i]);
    } else {
      subtasksByParentIndex.set(parentIdx, [items[i]]);
    }
  }

  const grouped: Array<GroupedProjectIssueItem<T>> = [];
  for (let i = 0; i < items.length; i += 1) {
    if (parentIndexByItemIndex[i] != null) continue;
    const groupedSubtasks = subtasksByParentIndex.get(i) ?? [];
    const inlineSubtasks = Array.isArray(
      (items[i] as { subtasks?: T[] }).subtasks,
    )
      ? ((items[i] as { subtasks?: T[] }).subtasks as T[])
      : [];
    grouped.push({
      ...items[i],
      subtasks: mergeGroupedSubtasks(groupedSubtasks, inlineSubtasks, isJira),
    });
  }
  return grouped;
}

function normalizeCreatedIssueLookupKey(
  rawKey: string | null | undefined,
  rawNumber: number | null | undefined,
  isJira: boolean,
): string {
  if (isJira) {
    return normalizeJiraIssueKey(rawKey);
  }
  return normalizeGithubIssueKey(
    rawKey ?? (typeof rawNumber === "number" ? `#${rawNumber}` : ""),
  );
}

export interface CreatedProjectIssueInput {
  hosting?: string | null;
  projectId?: number | null;
  key?: string | null;
  number?: number | null;
  repo?: string | null;
  labels?: readonly string[] | null;
  url?: string | null;
  title?: string | null;
  subtaskCount?: number | null;
}

/**
 * Builds a raw `GithubIssueSummary` from a newly created issue payload so it can
 * be displayed immediately while GitHub search indexing catches up.
 */
export function toCreatedGithubIssueSummary(
  createdIssue: CreatedProjectIssueInput | null | undefined,
): GithubIssueSummary | null {
  if (!createdIssue || !isGithubHosting(createdIssue.hosting)) return null;
  const number =
    GithubIssue.parseIssueNumber(createdIssue.number) ??
    GithubIssue.parseIssueNumber(createdIssue.key);
  const rawKey =
    typeof createdIssue.key === "string" ? createdIssue.key.trim() : "";
  const key = rawKey || (number !== null ? `#${number}` : "");
  if (!key) return null;
  const subtaskTotal = Number(createdIssue.subtaskCount) || 0;
  return {
    key,
    number: number ?? 0,
    repo: typeof createdIssue.repo === "string" ? createdIssue.repo.trim() : "",
    summary:
      typeof createdIssue.title === "string" && createdIssue.title.trim()
        ? createdIssue.title.trim()
        : GITHUB_ISSUE_FALLBACK.SUMMARY,
    status: GITHUB_ISSUE_STATUS.OPEN,
    priority: null,
    issue_type: null,
    assignee: null,
    labels: Array.isArray(createdIssue.labels) ? [...createdIssue.labels] : [],
    updated: null,
    url: safeHttpUrl(createdIssue.url),
    ...(subtaskTotal > 0
      ? {
          sub_issues_summary: {
            total: subtaskTotal,
            completed: 0,
            percent_completed: 0,
          },
        }
      : {}),
  };
}

/**
 * Builds a raw `JiraIssueSummary` from a newly created issue payload so it can
 * be displayed immediately while Jira search indexing catches up.
 */
export function toCreatedJiraIssueSummary(
  createdIssue: CreatedProjectIssueInput | null | undefined,
): JiraIssueSummary | null {
  if (!createdIssue || !isJiraHosting(createdIssue.hosting)) return null;
  const key =
    typeof createdIssue.key === "string" ? createdIssue.key.trim() : "";
  if (!key) return null;
  const subtaskTotal = Number(createdIssue.subtaskCount) || 0;
  return {
    key,
    summary:
      typeof createdIssue.title === "string" && createdIssue.title.trim()
        ? createdIssue.title.trim()
        : JIRA_ISSUE_FALLBACK.SUMMARY,
    status: null,
    priority: null,
    issue_type: null,
    assignee: null,
    updated: null,
    url: safeHttpUrl(createdIssue.url),
    ...(subtaskTotal > 0 ? { subtask_count: subtaskTotal } : {}),
  };
}

/**
 * Prepends newly created issues that belong to the current project/hosting and
 * are not yet present in fetched search results (e.g. due to search indexing lag).
 */
export function mergeCreatedProjectIssues<
  T extends { key?: string | null; number?: number | null },
>(
  fetchedIssues: readonly T[] | null | undefined,
  createdIssues:
    readonly (CreatedProjectIssueInput | null | undefined)[] | null | undefined,
  {
    projectId = null,
    isJira = false,
    repoPair = null,
    skipMerge = false,
  }: {
    projectId?: number | null;
    isJira?: boolean;
    repoPair?: readonly [string, string] | null;
    skipMerge?: boolean;
  } = {},
): T[] {
  const base = Array.isArray(fetchedIssues) ? [...fetchedIssues] : [];
  if (
    skipMerge ||
    !Array.isArray(createdIssues) ||
    createdIssues.length === 0
  ) {
    return base;
  }

  const existingKeys = new Set(
    base
      .map((item) =>
        normalizeCreatedIssueLookupKey(item?.key, item?.number, isJira),
      )
      .filter(Boolean),
  );

  const targetRepo =
    !isJira && Array.isArray(repoPair) && repoPair.length === 2
      ? `${repoPair[0]}/${repoPair[1]}`.toLowerCase()
      : "";

  const prepended: T[] = [];
  for (let i = createdIssues.length - 1; i >= 0; i -= 1) {
    const created = createdIssues[i];
    if (!created || typeof created !== "object") continue;
    if (
      projectId != null &&
      created.projectId != null &&
      created.projectId !== projectId
    ) {
      continue;
    }
    if (!isJira && targetRepo && typeof created.repo === "string") {
      const createdRepo = created.repo.trim().toLowerCase();
      if (createdRepo && createdRepo !== targetRepo) continue;
    }
    const summary = (
      isJira
        ? toCreatedJiraIssueSummary(created)
        : toCreatedGithubIssueSummary(created)
    ) as T | null;
    if (!summary) continue;
    const normalizedKey = normalizeCreatedIssueLookupKey(
      summary.key,
      created.number,
      isJira,
    );
    if (!normalizedKey || existingKeys.has(normalizedKey)) continue;
    existingKeys.add(normalizedKey);
    prepended.push(summary);
  }

  return prepended.length > 0 ? [...prepended, ...base] : base;
}

/**
 * Returns the raw `key` values from `createdIssues` that are already present
 * in `fetchedIssues` (matching by normalized Jira or GitHub issue key).
 */
export function findIndexedCreatedIssueKeys(
  fetchedIssues:
    | readonly { key?: string | null; number?: number | null }[]
    | null
    | undefined,
  createdIssues:
    | readonly (
        { key?: string | null; number?: number | null } | null | undefined
      )[]
    | null
    | undefined,
  { isJira = false }: { isJira?: boolean } = {},
): string[] {
  if (
    !Array.isArray(fetchedIssues) ||
    fetchedIssues.length === 0 ||
    !Array.isArray(createdIssues) ||
    createdIssues.length === 0
  ) {
    return [];
  }
  const fetchedKeys = new Set(
    fetchedIssues
      .map((item) =>
        normalizeCreatedIssueLookupKey(item?.key, item?.number, isJira),
      )
      .filter(Boolean),
  );
  return createdIssues
    .filter(
      (created): created is { key?: string | null; number?: number | null } => {
        const k = normalizeCreatedIssueLookupKey(
          created?.key,
          created?.number,
          isJira,
        );
        return Boolean(k) && fetchedKeys.has(k);
      },
    )
    .map((created) => String(created.key));
}

/**
 * Merges lazily-fetched raw GitHub sub-task summaries (cached by parent issue key)
 * into grouped project issue items.
 */
export function mergeCachedGithubSubtasks<T extends FormattedProjectIssueItem>(
  groupedItems: readonly GroupedProjectIssueItem<T>[] | null | undefined,
  subtasksByParentKey:
    Record<string, readonly ProjectGithubIssueInput[]> | null | undefined,
  {
    projectId = null,
    repoPair = null,
    tasks = [],
  }: {
    projectId?: number | null;
    repoPair?: readonly [string, string] | null;
    tasks?: TaskMatchList;
  } = {},
): Array<GroupedProjectIssueItem<T>> {
  if (!Array.isArray(groupedItems)) return [];
  if (!subtasksByParentKey || typeof subtasksByParentKey !== "object") {
    return [...groupedItems];
  }
  return groupedItems.map((item) => {
    const cachedRaw = subtasksByParentKey[item.key];
    if (!Array.isArray(cachedRaw)) return item;
    return {
      ...item,
      subtasks: cachedRaw.map(
        (sub) =>
          formatProjectGithubIssueItem(sub, {
            projectId,
            repoPair,
            tasks,
          }) as unknown as T,
      ),
    };
  });
}

/**
 * Builds the JQL query used to fetch all child sub-tasks of a Jira parent issue,
 * bypassing the project's base JQL filter and search limits.
 */
export function buildJiraSubtasksJql(parentKey: string): string {
  const normalized = normalizeJiraIssueKey(parentKey) || parentKey.trim();
  const escaped = normalized.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  return `parent = "${escaped}" ORDER BY created ASC`;
}

/**
 * Filters and normalizes raw Jira sub-task summaries returned for a parent issue,
 * excluding invalid entries and self-references while ensuring `parent_key` and
 * `is_subtask` are populated.
 */
export function normalizeFetchedJiraSubtasks(
  results: readonly ProjectJiraIssueInput[] | null | undefined,
  parentKey: string,
): JiraIssueSummary[] {
  const normalizedParentKey =
    normalizeJiraIssueKey(parentKey) || parentKey.trim();
  if (!Array.isArray(results) || !normalizedParentKey) return [];
  return results
    .filter(
      (sub): sub is ProjectJiraIssueInput =>
        Boolean(sub) &&
        typeof sub === "object" &&
        typeof sub.key === "string" &&
        Boolean(sub.key.trim()) &&
        normalizeJiraIssueKey(sub.key) !== normalizedParentKey,
    )
    .map((sub) => ({
      ...(sub as JiraIssueSummary),
      key: sub.key!.trim(),
      parent_key: sub.parent_key ?? normalizedParentKey,
      is_subtask: true,
    }));
}

function findCachedJiraSubtasks(
  subtasksByParentKey: Record<string, readonly ProjectJiraIssueInput[]>,
  parentKey: string,
): readonly ProjectJiraIssueInput[] | undefined {
  if (Object.hasOwn(subtasksByParentKey, parentKey)) {
    return subtasksByParentKey[parentKey];
  }
  const normalizedTarget = normalizeJiraIssueKey(parentKey);
  if (!normalizedTarget) return undefined;
  if (Object.hasOwn(subtasksByParentKey, normalizedTarget)) {
    return subtasksByParentKey[normalizedTarget];
  }
  for (const [key, value] of Object.entries(subtasksByParentKey)) {
    if (normalizeJiraIssueKey(key) === normalizedTarget) {
      return value;
    }
  }
  return undefined;
}

/**
 * Merges lazily-fetched raw Jira sub-task summaries (cached by parent issue key)
 * into grouped project issue items.
 */
export function mergeCachedJiraSubtasks<T extends FormattedProjectIssueItem>(
  groupedItems: readonly GroupedProjectIssueItem<T>[] | null | undefined,
  subtasksByParentKey:
    Record<string, readonly ProjectJiraIssueInput[]> | null | undefined,
  {
    projectId = null,
    tasks = [],
  }: {
    projectId?: number | null;
    tasks?: TaskMatchList;
  } = {},
): Array<GroupedProjectIssueItem<T>> {
  if (!Array.isArray(groupedItems)) return [];
  if (!subtasksByParentKey || typeof subtasksByParentKey !== "object") {
    return [...groupedItems];
  }
  return groupedItems.map((item) => {
    const cachedRaw = findCachedJiraSubtasks(subtasksByParentKey, item.key);
    if (!Array.isArray(cachedRaw)) return item;
    const formattedCached = normalizeFetchedJiraSubtasks(
      cachedRaw,
      item.key,
    ).map(
      (sub) =>
        formatProjectJiraIssueItem(sub, {
          projectId,
          tasks,
        }) as unknown as T,
    );
    const mergedSubtasks = mergeGroupedSubtasks(
      formattedCached,
      item.subtasks,
      true,
    );
    const currentCount = Number(item.subIssuesCount ?? 0) || 0;
    return {
      ...item,
      subtasks: mergedSubtasks,
      ...(mergedSubtasks.length > currentCount
        ? { subIssuesCount: mergedSubtasks.length }
        : {}),
    };
  });
}

function parseGithubRepoFromIssueUrl(
  rawUrl: string | null | undefined,
): GithubOwnerRepo | null {
  return parseGithubIssueUrlRef(rawUrl).ownerRepo;
}

/**
 * Resolves `{ owner, repo }` for a GitHub issue from explicit repo string,
 * issue URL, or local project remote detection.
 */
export async function resolveGithubIssueOwnerRepo(
  item:
    | {
        repo?: string | null;
        url?: string | null;
        issue?: { repo?: string | null; url?: string | null } | null;
      }
    | null
    | undefined,
  project: { path?: string | null } | null | undefined,
  detectGithubRepo: (
    path: string,
  ) => Promise<[string, string] | null> = detectProjectGithubRepo,
): Promise<GithubOwnerRepo | null> {
  const fromRepo =
    parseGithubOwnerRepo(item?.repo) ?? parseGithubOwnerRepo(item?.issue?.repo);
  if (fromRepo) return fromRepo;

  const fromUrl =
    parseGithubRepoFromIssueUrl(item?.url) ??
    parseGithubRepoFromIssueUrl(item?.issue?.url);
  if (fromUrl) return fromUrl;

  const projectPath =
    typeof project?.path === "string" ? project.path.trim() : "";
  if (!projectPath) return null;
  return parseGithubRepoPair(await detectGithubRepo(projectPath));
}

export type OrchestratorStartPayloadItem = GroupedIssueInput & {
  number?: number | null;
  repo?: string | null;
  url?: string | null;
  subIssuesCount?: number | null;
  issue?: Record<string, unknown>;
};

export interface PrepareOrchestratorStartPayloadDeps {
  fetchGithubSubtasks?: typeof getGithubIssueSubtasks;
  detectGithubRepo?: typeof detectProjectGithubRepo;
  fetchJiraSubtasks?: (parentKey: string) => Promise<JiraIssueSummary[]>;
}

async function defaultFetchJiraSubtasks(
  parentKey: string,
): Promise<JiraIssueSummary[]> {
  return searchAtlassianIssues(
    buildJiraSubtasksJql(parentKey),
    JIRA_PROJECT_ISSUES_MAX_RESULTS,
  );
}

/**
 * Prepares the `start_orchestrator` payload for an issue row. Fetches missing
 * GitHub or Jira sub-tasks on demand independently of UI expand or cache state.
 */
export async function prepareOrchestratorStartPayload(
  project:
    | Pick<Project, "id" | "issue_source" | "path" | "github_connector_id">
    | {
        id: number;
        issue_source?: string | null;
        path?: string | null;
        github_connector_id?: string | null;
      },
  groupedItem: OrchestratorStartPayloadItem,
  {
    fetchGithubSubtasks = getGithubIssueSubtasks,
    detectGithubRepo = detectProjectGithubRepo,
    fetchJiraSubtasks = defaultFetchJiraSubtasks,
  }: PrepareOrchestratorStartPayloadDeps = {},
): Promise<StartOrchestratorInput> {
  const source = normalizeIssueSource(project?.issue_source);
  const projectForBuild: Pick<Project, "id" | "issue_source"> = {
    id: project.id,
    issue_source: source,
  };
  if (!isGithubHosting(source)) {
    const existingSubtasks = Array.isArray(groupedItem?.subtasks)
      ? groupedItem.subtasks
      : [];
    const expectedCount = Number(groupedItem?.subIssuesCount ?? 0) || 0;
    const needsJiraFetch =
      existingSubtasks.length === 0 ||
      (expectedCount > 0 && existingSubtasks.length < expectedCount);
    if (!needsJiraFetch) {
      return buildStartOrchestratorInput(projectForBuild, groupedItem);
    }

    const rawParentKey =
      typeof groupedItem?.key === "string" && groupedItem.key.trim()
        ? groupedItem.key.trim()
        : typeof groupedItem?.issue?.key === "string"
          ? groupedItem.issue.key.trim()
          : "";
    const normalizedParentKey =
      normalizeJiraIssueKey(rawParentKey) || rawParentKey;
    if (!normalizedParentKey) {
      throw new Error("Could not determine Jira issue key for orchestrator.");
    }

    const fetchedRaw = await fetchJiraSubtasks(normalizedParentKey);
    const fetchedSubtasks = normalizeFetchedJiraSubtasks(
      fetchedRaw,
      normalizedParentKey,
    ).map((sub) => formatProjectJiraIssueItem(sub));
    const mergedSubtasks = mergeGroupedSubtasks<GroupedIssueSubtaskInput>(
      fetchedSubtasks as unknown as GroupedIssueSubtaskInput[],
      existingSubtasks,
      true,
    );
    if (mergedSubtasks.length === 0) {
      throw new Error("Cannot start orchestrator: issue has no subtasks.");
    }

    return buildStartOrchestratorInput(projectForBuild, {
      ...groupedItem,
      subtasks: mergedSubtasks,
    });
  }

  const issueNumber =
    GithubIssue.parseIssueNumber(groupedItem?.number) ??
    GithubIssue.parseIssueNumber(groupedItem?.key) ??
    GithubIssue.parseIssueNumber(
      groupedItem?.issue?.number as number | string | null | undefined,
    ) ??
    GithubIssue.parseIssueNumber(
      groupedItem?.issue?.key as number | string | null | undefined,
    );
  if (issueNumber === null) {
    throw new Error(
      "Could not determine GitHub issue number for orchestrator.",
    );
  }

  const ownerRepo = await resolveGithubIssueOwnerRepo(
    groupedItem,
    project,
    detectGithubRepo,
  );
  if (!ownerRepo) {
    throw new Error("Could not determine GitHub repository for orchestrator.");
  }

  const fetchedSubtasks = await fetchGithubSubtasks({
    owner: ownerRepo.owner,
    repo: ownerRepo.repo,
    issueNumber,
    connectorId: project?.github_connector_id ?? null,
    projectId: project?.id ?? null,
  });
  const subtasks = Array.isArray(fetchedSubtasks) ? fetchedSubtasks : [];
  if (subtasks.length === 0) {
    throw new Error("Cannot start orchestrator: issue has no subtasks.");
  }

  return buildStartOrchestratorInput(projectForBuild, {
    ...groupedItem,
    repo: `${ownerRepo.owner}/${ownerRepo.repo}`,
    subtasks: subtasks as unknown as GroupedIssueInput["subtasks"],
  });
}

/**
 * Updates the tracked draft-generation map for an Issue Spec tab.
 */
export function setIssueTabGenerating(
  generatingByTabId: Record<string, boolean> | null | undefined,
  tabId: string | null | undefined,
  isGenerating: boolean,
): Record<string, boolean> {
  const current =
    generatingByTabId && typeof generatingByTabId === "object"
      ? generatingByTabId
      : {};
  if (!tabId) return current;
  if (isGenerating) {
    if (current[tabId] === true) return current;
    return { ...current, [tabId]: true };
  }
  if (!(tabId in current)) return current;
  const next = { ...current };
  delete next[tabId];
  return next;
}

/**
 * Removes tracked draft-generation state for a closed Issue Spec tab.
 */
export function clearIssueTabGenerating(
  generatingByTabId: Record<string, boolean> | null | undefined,
  tabId: string | null | undefined,
): Record<string, boolean> {
  return setIssueTabGenerating(generatingByTabId, tabId, false);
}

export interface ProjectTabDraftHint {
  generating?: boolean;
  editIssue?: { key?: string | null } | null;
}

export interface EnrichProjectTabsParams<
  T extends {
    id: string;
    kind?: string;
    specId?: number;
    title?: string | null;
  },
> {
  tabs?: readonly T[] | null;
  issueSpecs?: readonly { id: number; title?: string | null }[] | null;
  generatingByTabId?: Record<string, boolean> | null;
  draftsByTabId?: Record<string, ProjectTabDraftHint | null | undefined> | null;
}

/**
 * Enriches project tabs with resolved Issue Spec titles and per-tab draft
 * generation flags.
 */
export function enrichProjectTabs<
  T extends {
    id: string;
    kind?: string;
    specId?: number;
    title?: string | null;
  },
>({
  tabs = [],
  issueSpecs = [],
  generatingByTabId = null,
  draftsByTabId = null,
}: EnrichProjectTabsParams<T> = {}): Array<T & { generating?: boolean }> {
  if (!Array.isArray(tabs)) return [];
  const specs = Array.isArray(issueSpecs) ? issueSpecs : [];
  return tabs.map((tab) => {
    if (tab.kind !== PROJECT_TAB_KIND.ISSUE_SPEC) return tab;
    const resolved = specs.find((s) => s.id === tab.specId);
    const draft = draftsByTabId?.[tab.id];
    const editKey =
      typeof draft?.editIssue?.key === "string"
        ? draft.editIssue.key.trim()
        : "";
    const generating = Boolean(
      generatingByTabId?.[tab.id] ?? draft?.generating,
    );
    return {
      ...tab,
      title: editKey
        ? `Refine ${editKey}`
        : resolved
          ? (resolved.title ?? tab.title)
          : tab.title,
      generating,
    };
  });
}

export interface ResolveProjectActiveTabsParams {
  activeTabId?: string | null;
  tabs?: readonly { id: string; kind?: string; specId?: number }[];
  issueSpecs?: readonly { id: number }[];
}

export interface ResolvedProjectActiveTabs {
  effectiveActiveTabId: string;
  activeTabById: Record<string, boolean>;
}

/**
 * Resolves the effective active tab ID and `[TAB_ID] => boolean` map for a
 * project page, falling back to `PROJECT_OVERVIEW_TAB_ID` when the active tab
 * ID is unknown or references an unavailable issue spec.
 */
export function resolveProjectActiveTabs({
  activeTabId = PROJECT_OVERVIEW_TAB_ID,
  tabs = [],
  issueSpecs = [],
}: ResolveProjectActiveTabsParams = {}): ResolvedProjectActiveTabs {
  const validSpecIds = new Set(
    Array.isArray(issueSpecs) ? issueSpecs.map((s) => s.id) : [],
  );
  const dynamicTabIds = (Array.isArray(tabs) ? tabs : [])
    .filter(
      (t) =>
        t &&
        typeof t.id === "string" &&
        (t.kind !== PROJECT_TAB_KIND.ISSUE_SPEC ||
          (t.specId != null && validSpecIds.has(t.specId))),
    )
    .map((t) => t.id);

  const nonOverviewTabIds = [
    ...PROJECT_NON_OVERVIEW_STATIC_TAB_IDS,
    ...dynamicTabIds,
  ];
  const effectiveActiveTabId =
    typeof activeTabId === "string" && nonOverviewTabIds.includes(activeTabId)
      ? activeTabId
      : PROJECT_OVERVIEW_TAB_ID;

  const activeTabById: Record<string, boolean> = Object.fromEntries([
    [PROJECT_OVERVIEW_TAB_ID, effectiveActiveTabId === PROJECT_OVERVIEW_TAB_ID],
    ...nonOverviewTabIds.map((id) => [id, id === effectiveActiveTabId]),
  ]);

  return { effectiveActiveTabId, activeTabById };
}
