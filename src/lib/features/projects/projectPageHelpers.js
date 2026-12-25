// @ts-check
import {
  getGithubIssueSubtasks,
  isConnectorConnected,
} from "$lib/features/connectors";
import { buildStartOrchestratorInput } from "$lib/features/orchestrators";
import { PULL_SYNC_ERROR_KIND, detectProjectGithubRepo } from "./api.js";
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
} from "$lib/shared/utils/issueHosting.js";
import {
  ACTION_MENU_ITEM_TYPE,
  ACTION_MENU_ITEM_VARIANT,
  BADGE_VARIANT,
  BUTTON_VARIANT,
  TOOLTIP_VARIANT,
} from "$lib/ui";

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
];

export const GITHUB_PROJECT_ISSUES_QUERY = Object.freeze({
  OPEN: "is:open",
  ASSIGNED_TO_ME: GH_ASSIGNED_TO_ME,
});

export const JIRA_PROJECT_ISSUES_DEFAULT_ORDER = "ORDER BY updated DESC";
export const JIRA_ASSIGNED_TO_ME_CLAUSE = "assignee = currentUser()";
export const JIRA_PROJECT_ISSUES_MAX_RESULTS = 50;

export const ISSUE_ITEM_FALLBACK = Object.freeze({
  KEY: "—",
  SUMMARY: "Untitled issue",
  LINK: "No link",
});

export const GITHUB_ISSUE_FALLBACK = Object.freeze({
  KEY: ISSUE_ITEM_FALLBACK.KEY,
  SUMMARY: ISSUE_ITEM_FALLBACK.SUMMARY,
  STATUS: GITHUB_ISSUE_STATUS.UNKNOWN,
  LINK: ISSUE_ITEM_FALLBACK.LINK,
});

export const JIRA_ISSUE_FALLBACK = Object.freeze({
  KEY: ISSUE_ITEM_FALLBACK.KEY,
  SUMMARY: ISSUE_ITEM_FALLBACK.SUMMARY,
  STATUS: "Unknown",
  LINK: ISSUE_ITEM_FALLBACK.LINK,
});

import { PROJECT_TAB_KIND } from "../../shared/state/appViews.js";
export { PROJECT_TAB_KIND };

export const ARCHIVED_ITEM_FALLBACK = Object.freeze({
  ISSUE_KEY: "—",
  ISSUE_SUMMARY: "Untitled issue",
  ISSUE_LINK: "No link",
  PR_LINK: "No PR",
  ELAPSED: "—",
  COST: "—",
  ARCHIVED_AT: "—",
});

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
 * @param {import("./api.js").GitInfo | null | undefined} gitInfo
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
 * @param {import("./api.js").Project | null | undefined} project
 * @param {import("./api.js").GitInfo | null | undefined} gitInfo
 * @returns {{ name: string, path: string, issueSource: "jira" | "github", jiraJql: string, git: FormattedProjectGitBranch }}
 */
export function buildProjectPageInfo(project, gitInfo) {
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

/**
 * Builds local branch select options and active value for a git repository project.
 *
 * @param {string[] | null | undefined} localBranches
 * @param {FormattedProjectGitBranch | null | undefined} formattedGit
 * @returns {{ options: string[], selectedBranch: string }}
 */
export function buildLocalBranchOptions(localBranches, formattedGit) {
  if (!formattedGit?.isRepo) {
    return { options: [], selectedBranch: "" };
  }

  const seen = new Set();
  const options = [];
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

/**
 * Builds ActionMenu radio items for local branch switching from `buildLocalBranchOptions`.
 *
 * @param {{
 *   localBranches?: string[] | null,
 *   formattedGit?: FormattedProjectGitBranch | null,
 *   onSelectBranch?: (branch: string) => void,
 * }} [params]
 * @returns {{
 *   options: string[],
 *   selectedBranch: string,
 *   items: Array<Record<string, unknown>>,
 * }}
 */
export function buildLocalBranchMenuItems({
  localBranches = [],
  formattedGit = null,
  onSelectBranch = undefined,
} = {}) {
  const { options, selectedBranch } = buildLocalBranchOptions(
    localBranches,
    formattedGit,
  );
  const items = options.map((branch) => ({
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
});

/**
 * Builds a concise warning tooltip message explaining why `git pull` is disabled.
 *
 * @param {import("./api.js").PullStatus | null | undefined} pullStatus
 * @returns {string}
 */
export function formatPullWarningTooltip(pullStatus) {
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

/**
 * @param {unknown} raw
 * @returns {number}
 */
function parseBehindCount(raw) {
  return typeof raw === "number" && Number.isFinite(raw) && raw > 0
    ? Math.floor(raw)
    : 0;
}

/**
 * @param {import("./api.js").PullStatus | null | undefined} pullStatus
 * @returns {string}
 */
function formatSyncErrorTooltip(pullStatus) {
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

/**
 * @param {import("./api.js").PullStatus | null | undefined} pullStatus
 * @returns {boolean}
 */
function hasSyncError(pullStatus) {
  return Boolean(
    pullStatus?.sync_error_kind ||
    (typeof pullStatus?.sync_error === "string" &&
      pullStatus.sync_error.trim()),
  );
}

/**
 * Returns true only when `pullStatus` indicates the local branch is behind origin
 * with no uncommitted changes or sync errors.
 *
 * @param {import("./api.js").PullStatus | null | undefined} pullStatus
 * @param {{ checkingSync?: boolean }} [options]
 * @returns {boolean}
 */
export function canPullProjectBranch(
  pullStatus,
  { checkingSync = false } = {},
) {
  if (checkingSync || !pullStatus || typeof pullStatus !== "object") {
    return false;
  }
  if (pullStatus.has_uncommitted_changes || hasSyncError(pullStatus)) {
    return false;
  }
  return parseBehindCount(pullStatus.behind_count) > 0;
}

/**
 * Resolves the presentation, disabled state, and tooltip metadata for the
 * project header sync icon button.
 *
 * @param {{
 *   projectId?: number | null,
 *   pullStatus?: import("./api.js").PullStatus | null,
 *   checkingSync?: boolean,
 *   switchingBranch?: boolean,
 *   pullingBranch?: boolean,
 * }} [params]
 */
export function resolveProjectSyncButtonState({
  projectId = null,
  pullStatus = null,
  checkingSync = false,
  switchingBranch = false,
  pullingBranch = false,
} = {}) {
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

/**
 * @typedef {Object} FormattedArchivedTaskItem
 * @property {number} id
 * @property {number | null} projectId
 * @property {string} issueProvider
 * @property {string} issueKey
 * @property {string} issueSummary
 * @property {string | null} issueUrl
 * @property {string | null} issueLinkFallback
 * @property {string | null} prUrl
 * @property {string | null} prLabel
 * @property {string | null} prLinkFallback
 * @property {string} elapsedLabel
 * @property {string} costLabel
 * @property {string | null} archivedAt
 */

/**
 * Filters a task list to only archived tasks belonging to the given project.
 *
 * @template {{ project_id?: number | null, archived_at?: string | null }} T
 * @param {T[] | null | undefined} items
 * @param {number | null | undefined} projectId
 * @returns {T[]}
 */
export function filterArchivedTasksForProject(items, projectId) {
  if (!Array.isArray(items)) return [];
  return items.filter((item) => {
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
 *
 * @template {{ id?: number, archived_at?: string | null }} T
 * @param {T[] | null | undefined} items
 * @returns {T[]}
 */
export function sortArchivedTasksNewestFirst(items) {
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
 *
 * @param {string | null | undefined} prUrl
 * @returns {string | null}
 */
export function formatPrLinkLabel(prUrl) {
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
 *
 * @param {number | null | undefined} elapsedSeconds
 * @returns {string}
 */
export function formatArchivedElapsed(elapsedSeconds) {
  return (
    formatDurationSeconds(elapsedSeconds) || ARCHIVED_ITEM_FALLBACK.ELAPSED
  );
}

/**
 * Formats total USD cost for an archived task or returns fallback text when zero/missing.
 *
 * @param {number | null | undefined} totalCostUsd
 * @returns {string}
 */
export function formatArchivedCost(totalCostUsd) {
  const cost = Number(totalCostUsd);
  if (!Number.isFinite(cost) || cost <= 0) {
    return ARCHIVED_ITEM_FALLBACK.COST;
  }
  return formatCostUsd(cost);
}

/**
 * Normalizes a single archived task record for display in the Project Archived tab.
 *
 * @param {{
 *   id?: number,
 *   project_id?: number | null,
 *   issue_provider?: string | null,
 *   issue_key?: string | null,
 *   issue_summary?: string | null,
 *   issue_url?: string | null,
 *   pr_url?: string | null,
 *   archived_at?: string | null,
 *   elapsed_seconds?: number | null,
 *   total_cost_usd?: number | null,
 * } | null | undefined} item
 * @returns {FormattedArchivedTaskItem}
 */
export function formatArchivedTaskItem(item) {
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
 *
 * @param {Array<import("$lib/features/tasks").ArchivedProjectTask> | null | undefined} items
 * @param {number | null | undefined} projectId
 * @returns {FormattedArchivedTaskItem[]}
 */
export function prepareArchivedTasks(items, projectId) {
  return sortArchivedTasksNewestFirst(
    filterArchivedTasksForProject(items, projectId),
  ).map(formatArchivedTaskItem);
}

/**
 * Filters issue specs to only those belonging to the given project.
 *
 * @template {{ project_id?: number | null }} T
 * @param {T[] | null | undefined} specs
 * @param {number | null | undefined} projectId
 * @returns {T[]}
 */
export function filterIssueSpecsForProject(specs, projectId) {
  if (!Array.isArray(specs) || projectId === null || projectId === undefined) {
    return [];
  }
  return specs.filter(
    (spec) => spec && typeof spec === "object" && spec.project_id === projectId,
  );
}

/**
 * Filters issue specs to those belonging to the given project and matching its issue hosting.
 *
 * @template {{ project_id?: number | null, issue_hosting?: string | null }} T
 * @param {T[] | null | undefined} specs
 * @param {number | null | undefined} projectId
 * @param {string | null | undefined} issueSource
 * @returns {T[]}
 */
export function filterMatchingIssueSpecsForProject(
  specs,
  projectId,
  issueSource,
) {
  const normalizedSource = normalizeIssueSource(issueSource);
  return filterIssueSpecsForProject(specs, projectId).filter(
    (spec) => normalizeIssueSource(spec.issue_hosting) === normalizedSource,
  );
}

/**
 * Formats an issue spec title with a readable fallback when blank/missing.
 *
 * @param {{ title?: string | null } | null | undefined} spec
 * @returns {string}
 */
export function formatProjectSpecTitle(spec) {
  return typeof spec?.title === "string" && spec.title.trim()
    ? spec.title.trim()
    : "Untitled Spec";
}

/**
 * Formats the configured agent label (with optional model) for a spec row.
 *
 * @param {{ agent_id?: string | null, agent_model?: string | null } | null | undefined} spec
 * @returns {string}
 */
export function formatProjectSpecAgentLabel(spec) {
  const baseLabel = formatAgentLabel(spec?.agent_id).trim();
  if (!baseLabel) return "—";
  const model =
    typeof spec?.agent_model === "string" ? spec.agent_model.trim() : "";
  return model ? `${baseLabel} (${model})` : baseLabel;
}

/**
 * Builds the three-dot options menu items for a spec row in the Project Specs tab.
 *
 * @template T
 * @param {{
 *   spec: T,
 *   disabled?: boolean,
 *   onNewTask?: (spec: T) => void,
 *   onEdit?: (spec: T) => void,
 *   onDelete?: (spec: T) => void,
 * }} params
 * @returns {Array<Record<string, unknown>>}
 */
export function buildProjectSpecItemMenuItems({
  spec,
  disabled = false,
  onNewTask = undefined,
  onEdit = undefined,
  onDelete = undefined,
}) {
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

/**
 * Builds the dropdown menu structure for the ProjectPage `+` new tab menu.
 *
 * @template {{ id: number, title?: string | null, project_id?: number | null }} T
 * @param {{
 *   specs?: T[] | null,
 *   projectId?: number | null,
 *   canOpenTerminal?: boolean,
 *   onNewTerminal?: () => void,
 *   onSelectSpec?: (spec: T) => void,
 *   onNewSpec?: () => void,
 * }} [params]
 * @returns {Array<Record<string, unknown>>}
 */
export function buildProjectNewTabMenuItems({
  specs = [],
  projectId = null,
  canOpenTerminal = true,
  onNewTerminal = undefined,
  onSelectSpec = undefined,
  onNewSpec = undefined,
} = {}) {
  const projectSpecs = filterIssueSpecsForProject(specs, projectId);
  const specItems = projectSpecs.map((spec) => ({
    id: `issue-spec-${spec.id}`,
    label: formatProjectSpecTitle(spec),
    spec,
    onSelect: () => onSelectSpec?.(spec),
  }));

  const issueSubmenuItems = [
    ...specItems,
    ...(specItems.length > 0
      ? [{ id: "issue-specs-sep", type: ACTION_MENU_ITEM_TYPE.SEPARATOR }]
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

/**
 * Builds the dropdown menu items for the ProjectPage header ActionMenu.
 *
 * @param {{
 *   deletingProject?: boolean,
 *   onDelete?: () => void,
 * }} [params]
 * @returns {Array<Record<string, unknown>>}
 */
export function buildProjectActionMenuItems({
  deletingProject = false,
  onDelete = undefined,
} = {}) {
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
 *
 * @param {{ id?: string | null, workspace_name?: string | null, account_name?: string | null } | null | undefined} account
 * @returns {string}
 */
export function formatSlackAccountOptionLabel(account) {
  const base = account?.workspace_name ?? account?.id ?? "";
  return account?.account_name ? `${base} (@${account.account_name})` : base;
}

export { resolveActionErrorMessage };

/**
 * Builds the static extra tabs shown after Overview in the ProjectPage tab bar.
 * Shows the Issues tab when the project uses Jira or GitHub as its issue source.
 *
 * @param {string | null | undefined} issueSource
 * @returns {Array<{ id: string, label: string }>}
 */
export function buildProjectExtraTabs(issueSource) {
  const normalized = normalizeIssueSource(issueSource);
  const tabs = [];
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
 *
 * @param {{ issue_source?: string | null } | null | undefined} project
 * @returns {string}
 */
export function resolveIssueCreatedRedirectTabId(project) {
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
 *
 * @template {{ id?: string | null, status?: string | null, account_name?: string | null }} T
 * @param {{ github_connector_id?: string | null } | null | undefined} project
 * @param {T[] | null | undefined} githubAccounts
 * @returns {T | null}
 */
export function resolveProjectGithubConnector(project, githubAccounts) {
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

  return connected[0];
}

/**
 * @param {string | null | undefined} raw
 * @returns {string | null}
 */
function normalizeGithubLogin(raw) {
  const trimmed = typeof raw === "string" ? raw.trim().replace(/^@/, "") : "";
  if (!trimmed || /\s/.test(trimmed) || trimmed.includes("@")) {
    return null;
  }
  return trimmed.toLowerCase();
}

/**
 * Extracts a bare lowercase GitHub login username from stored `account_name`
 * values such as `"Name (@login)"`, `"@login"`, or `"login"`.
 *
 * @param {string | null | undefined} accountName
 * @returns {string | null}
 */
export function extractGithubLoginFromAccountName(accountName) {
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

/**
 * Normalizes a GitHub issue key (`"#42"` or `"42"`) to `"#42"`.
 *
 * @param {string | number | null | undefined} value
 * @returns {string}
 */
export function normalizeGithubIssueKey(value) {
  const parsedNumber = GithubIssue.parseIssueNumber(value);
  if (parsedNumber !== null) {
    return `#${parsedNumber}`;
  }
  const trimmed = typeof value === "string" ? value.trim() : "";
  return trimmed ? trimmed.toLowerCase() : "";
}

/** @type {Set<string>} */
const CLOSED_GITHUB_ISSUE_STATUSES = new Set([
  GITHUB_ISSUE_STATUS.CLOSED,
  GITHUB_ISSUE_STATUS.COMPLETED,
]);

/** @type {Set<string>} */
const OPEN_GITHUB_ISSUE_STATUSES = new Set([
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
 *
 * @param {{ status?: string | null, pull_request?: unknown } | null | undefined} issue
 * @returns {boolean}
 */
export function isOpenGithubIssue(issue) {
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
 *
 * @param {string | null | undefined} status
 * @param {{ isJira?: boolean }} [options]
 * @returns {string}
 */
export function resolveProjectIssueStatusBadgeVariant(
  status,
  { isJira = false } = {},
) {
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

/**
 * Builds a stable request cache key for loading open GitHub issues in `ProjectIssuesTab`.
 *
 * @param {{
 *   projectId?: number | null,
 *   projectPath?: string | null,
 *   connectorId?: string | null,
 *   assignedToMe?: boolean,
 * }} params
 * @returns {string | null}
 */
export function buildProjectIssuesRequestKey({
  projectId = null,
  projectPath = "",
  connectorId = null,
  assignedToMe = false,
} = {}) {
  if (projectId == null) return null;
  const normalizedPath =
    typeof projectPath === "string" ? projectPath.trim() : "";
  return `${projectId}:${normalizedPath}:${connectorId ?? ""}:${assignedToMe ? "me" : "all"}`;
}

/**
 * Builds a stable request cache key for loading Jira issues in `ProjectIssuesTab`.
 *
 * @param {{
 *   projectId?: number | null,
 *   jiraJql?: string | null,
 *   assignedToMe?: boolean,
 *   tenantId?: string | null,
 * }} [params]
 * @returns {string | null}
 */
export function buildProjectJiraIssuesRequestKey({
  projectId = null,
  jiraJql = "",
  assignedToMe = false,
  tenantId = null,
} = {}) {
  if (projectId == null) return null;
  const normalizedJql = typeof jiraJql === "string" ? jiraJql.trim() : "";
  const normalizedTenant = typeof tenantId === "string" ? tenantId.trim() : "";
  return `jira:${projectId}:${normalizedTenant}:${assignedToMe ? "me" : "all"}:${normalizedJql}`;
}

/**
 * Splits a JQL string into its filter predicate and trailing top-level `ORDER BY` clause,
 * ignoring `ORDER BY` inside quoted strings or parenthesized groups.
 *
 * @param {string} jql
 * @returns {{ filterPart: string, orderByPart: string }}
 */
function splitJqlOrderBy(jql) {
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

/**
 * Returns true when `text` is enclosed by a single matching pair of outer parentheses.
 *
 * @param {string} text
 * @returns {boolean}
 */
function isWrappedInParentheses(text) {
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
 *
 * @param {string | null | undefined} baseJql
 * @param {{ assignedToMe?: boolean }} [options]
 * @returns {string}
 */
export function composeJiraProjectJql(baseJql, { assignedToMe = false } = {}) {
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
 *
 * @param {{ assignee?: string | null } | null | undefined} issue
 * @param {string | null | undefined} login
 * @returns {boolean}
 */
export function isIssueAssignedToLogin(issue, login) {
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

/**
 * Ranks matching workflow executions (`Task`), preferring active (non-archived) tasks
 * and most recently updated records.
 *
 * @template {{
 *   id: number,
 *   archived_at?: string | null,
 *   updated_at?: string | null,
 *   created_at?: string | null,
 * }} T
 * @param {T[]} matches
 * @returns {T | null}
 */
function pickBestMatchingTask(matches) {
  if (!Array.isArray(matches) || matches.length === 0) return null;
  const sorted = [...matches].sort((a, b) => {
    const aArchived = Boolean(a.archived_at);
    const bArchived = Boolean(b.archived_at);
    if (aArchived !== bArchived) {
      return aArchived ? 1 : -1;
    }
    const aMs =
      parseTimestampMs(a.updated_at) ?? parseTimestampMs(a.created_at) ?? 0;
    const bMs =
      parseTimestampMs(b.updated_at) ?? parseTimestampMs(b.created_at) ?? 0;
    if (bMs !== aMs) return bMs - aMs;
    return Number(b.id ?? 0) - Number(a.id ?? 0);
  });
  return sorted[0];
}

/**
 * Finds the best matching workflow execution (`Task`) for a GitHub issue within a project,
 * preferring active (non-archived) tasks and most recently updated records.
 *
 * @template {{
 *   id: number,
 *   project_id?: number | null,
 *   issue_provider?: string | null,
 *   issue_repo?: string | null,
 *   issue_key?: string | null,
 *   archived_at?: string | null,
 *   updated_at?: string | null,
 *   created_at?: string | null,
 * }} T
 * @param {T[] | null | undefined} tasks
 * @param {number | null | undefined} projectId
 * @param {{ key?: string | null, number?: number | null, repo?: string | null } | null | undefined} issue
 * @returns {T | null}
 */
export function findTaskForGithubIssue(tasks, projectId, issue) {
  if (!Array.isArray(tasks) || projectId == null || !issue) return null;
  const issueKey = normalizeGithubIssueKey(
    issue.key ?? (typeof issue.number === "number" ? `#${issue.number}` : ""),
  );
  if (!issueKey) return null;
  const issueRepo =
    typeof issue.repo === "string" ? issue.repo.trim().toLowerCase() : "";

  const matches = tasks.filter((task) => {
    if (!task || typeof task !== "object") return false;
    if (task.project_id !== projectId) return false;
    if (!isGithubHosting(task.issue_provider)) return false;
    if (normalizeGithubIssueKey(task.issue_key) !== issueKey) return false;
    const taskRepo =
      typeof task.issue_repo === "string"
        ? task.issue_repo.trim().toLowerCase()
        : "";
    if (issueRepo && taskRepo && taskRepo !== issueRepo) return false;
    return true;
  });

  return pickBestMatchingTask(matches);
}

/**
 * Normalizes a Jira issue key (e.g. `" sf-42 "`) to uppercase `"SF-42"`.
 *
 * @param {string | null | undefined} value
 * @returns {string}
 */
export function normalizeJiraIssueKey(value) {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}

/**
 * Finds the best matching workflow execution (`Task`) for a Jira issue within a project,
 * preferring active (non-archived) tasks and most recently updated records.
 *
 * @template {{
 *   id: number,
 *   project_id?: number | null,
 *   issue_provider?: string | null,
 *   issue_key?: string | null,
 *   archived_at?: string | null,
 *   updated_at?: string | null,
 *   created_at?: string | null,
 * }} T
 * @param {T[] | null | undefined} tasks
 * @param {number | null | undefined} projectId
 * @param {{ key?: string | null } | null | undefined} issue
 * @returns {T | null}
 */
export function findTaskForJiraIssue(tasks, projectId, issue) {
  if (!Array.isArray(tasks) || projectId == null || !issue) return null;
  const issueKey = normalizeJiraIssueKey(issue.key);
  if (!issueKey) return null;

  const matches = tasks.filter((task) => {
    if (!task || typeof task !== "object") return false;
    if (task.project_id !== projectId) return false;
    if (!isJiraHosting(normalizeIssueSource(task.issue_provider))) return false;
    return normalizeJiraIssueKey(task.issue_key) === issueKey;
  });

  return pickBestMatchingTask(matches);
}

/**
 * @typedef {Object} FormattedProjectGithubIssueItem
 * @property {string} key
 * @property {number | null} number
 * @property {string} repo
 * @property {string} summary
 * @property {string} status
 * @property {string | null} url
 * @property {string | null} issueLinkFallback
 * @property {string | null} assignee
 * @property {string[]} labels
 * @property {string | null} parentKey
 * @property {boolean} isSubtask
 * @property {number} subIssuesCount
 * @property {number | null} taskId
 * @property {boolean} taskArchived
 * @property {import("$lib/features/connectors").GithubIssueSummary} issue
 */

/**
 * Normalizes a GitHub issue summary for display in the Project Issues tab.
 *
 * @param {import("$lib/features/connectors").GithubIssueSummary} issue
 * @param {{
 *   tasks?: Array<import("$lib/features/tasks").Task> | null,
 *   projectId?: number | null,
 *   repoPair?: [string, string] | null,
 * }} [options]
 * @returns {FormattedProjectGithubIssueItem}
 */
export function formatProjectGithubIssueItem(
  issue,
  { tasks = [], projectId = null, repoPair = null } = {},
) {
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

  const normalizedIssue = {
    ...issue,
    key: hasResolvedKey ? key : "",
    number: number ?? issue.number,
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
    taskArchived: Boolean(matchedTask?.archived_at),
    issue: normalizedIssue,
  };
}

/**
 * Filters to open GitHub issues (and optionally assigned-to-current-user) and
 * enriches each item with any matching workflow execution.
 *
 * @param {Array<import("$lib/features/connectors").GithubIssueSummary> | null | undefined} issues
 * @param {{
 *   projectId?: number | null,
 *   repoPair?: [string, string] | null,
 *   tasks?: Array<import("$lib/features/tasks").Task> | null,
 *   assignedToMe?: boolean,
 *   currentLogin?: string | null,
 * }} [options]
 * @returns {FormattedProjectGithubIssueItem[]}
 */
export function prepareProjectGithubIssues(
  issues,
  {
    projectId = null,
    repoPair = null,
    tasks = [],
    assignedToMe = false,
    currentLogin = null,
  } = {},
) {
  if (!Array.isArray(issues)) return [];
  return issues
    .filter(isOpenGithubIssue)
    .filter((issue) =>
      assignedToMe ? isIssueAssignedToLogin(issue, currentLogin) : true,
    )
    .map((issue) =>
      formatProjectGithubIssueItem(issue, { tasks, projectId, repoPair }),
    );
}

/**
 * @typedef {Object} FormattedProjectJiraIssueItem
 * @property {string} key
 * @property {string} summary
 * @property {string} status
 * @property {string | null} url
 * @property {string | null} issueLinkFallback
 * @property {string | null} assignee
 * @property {string | null} parentKey
 * @property {boolean} isSubtask
 * @property {number | null} taskId
 * @property {boolean} taskArchived
 * @property {import("$lib/shared/utils/issueHosting.js").JiraIssue | Record<string, unknown>} issue
 */

/**
 * Normalizes a Jira issue summary for display in the Project Issues tab.
 *
 * @param {import("$lib/features/connectors").JiraIssueSummary | null | undefined} issue
 * @param {{
 *   tasks?: Array<import("$lib/features/tasks").Task> | null,
 *   projectId?: number | null,
 * }} [options]
 * @returns {FormattedProjectJiraIssueItem}
 */
export function formatProjectJiraIssueItem(
  issue,
  { tasks = [], projectId = null } = {},
) {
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

  const normalizedIssue = JiraIssue.fromSummary({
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
  const isSubtask = Boolean(issue?.is_subtask);

  return {
    key,
    summary,
    status,
    url,
    issueLinkFallback: url ? null : JIRA_ISSUE_FALLBACK.LINK,
    assignee,
    parentKey,
    isSubtask,
    taskId: matchedTask?.id ?? null,
    taskArchived: Boolean(matchedTask?.archived_at),
    issue: normalizedIssue,
  };
}

/**
 * Formats Jira issue summaries and enriches each item with any matching workflow execution.
 *
 * @param {Array<import("$lib/features/connectors").JiraIssueSummary> | null | undefined} issues
 * @param {{
 *   projectId?: number | null,
 *   tasks?: Array<import("$lib/features/tasks").Task> | null,
 * }} [options]
 * @returns {FormattedProjectJiraIssueItem[]}
 */
export function prepareProjectJiraIssues(
  issues,
  { projectId = null, tasks = [] } = {},
) {
  if (!Array.isArray(issues)) return [];
  return issues
    .filter((issue) => issue && typeof issue === "object")
    .map((issue) => formatProjectJiraIssueItem(issue, { tasks, projectId }));
}

/**
 * Normalizes an issue lookup key for parent-child grouping.
 * Returns empty string for missing or fallback keys so unrelated items never group together.
 *
 * @param {string | null | undefined} rawKey
 * @param {boolean} isJira
 * @returns {string}
 */
function normalizeGroupingIssueKey(rawKey, isJira) {
  if (typeof rawKey !== "string") return "";
  const trimmed = rawKey.trim();
  if (!trimmed || trimmed === ISSUE_ITEM_FALLBACK.KEY) return "";
  if (isJira) return normalizeJiraIssueKey(trimmed);
  const issueNumber = GithubIssue.parseIssueNumber(trimmed);
  return issueNumber !== null ? `#${issueNumber}` : trimmed;
}

/**
 * Groups sub-tasks under their matching parent issues while keeping orphan
 * sub-tasks and non-subtask issues at the top level.
 *
 * @template {{ key: string, parentKey?: string | null, isSubtask?: boolean }} T
 * @param {T[] | null | undefined} items
 * @param {{ isJira?: boolean }} [options]
 * @returns {Array<T & { subtasks: T[] }>}
 */
export function groupProjectIssues(items, { isJira = false } = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];

  /** @type {Map<string, number>} */
  const indexByKey = new Map();
  items.forEach((item, index) => {
    const k = normalizeGroupingIssueKey(item?.key, isJira);
    if (k && !indexByKey.has(k)) {
      indexByKey.set(k, index);
    }
  });

  /** @type {Array<number | null>} */
  const parentIndexByItemIndex = new Array(items.length).fill(null);

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    if (!item?.isSubtask) continue;
    const directParentKey = normalizeGroupingIssueKey(item.parentKey, isJira);
    if (!directParentKey) continue;
    const directParentIdx = indexByKey.get(directParentKey);
    if (directParentIdx === undefined || directParentIdx === i) continue;

    // Walk ancestors in case a GitHub sub-issue's parent is itself a sub-issue in the list,
    // guarding against cycles so no item is ever dropped.
    let rootIdx = directParentIdx;
    const visited = new Set([i, rootIdx]);
    let hasCycle = false;
    while (items[rootIdx]?.isSubtask) {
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

  /** @type {Map<number, T[]>} */
  const subtasksByParentIndex = new Map();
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

  /** @type {Array<T & { subtasks: T[] }>} */
  const grouped = [];
  for (let i = 0; i < items.length; i += 1) {
    if (parentIndexByItemIndex[i] != null) continue;
    grouped.push({
      ...items[i],
      subtasks: subtasksByParentIndex.get(i) ?? [],
    });
  }
  return grouped;
}

/**
 * @param {string | null | undefined} rawKey
 * @param {number | null | undefined} rawNumber
 * @param {boolean} isJira
 * @returns {string}
 */
function normalizeCreatedIssueLookupKey(rawKey, rawNumber, isJira) {
  if (isJira) {
    return normalizeJiraIssueKey(rawKey);
  }
  return normalizeGithubIssueKey(
    rawKey ?? (typeof rawNumber === "number" ? `#${rawNumber}` : ""),
  );
}

/**
 * Builds a raw `GithubIssueSummary` from a newly created issue payload so it can
 * be displayed immediately while GitHub search indexing catches up.
 *
 * @param {{
 *   hosting?: string | null,
 *   projectId?: number | null,
 *   key?: string | null,
 *   number?: number | null,
 *   repo?: string | null,
 *   labels?: string[] | null,
 *   url?: string | null,
 *   title?: string | null,
 *   subtaskCount?: number | null,
 * } | null | undefined} createdIssue
 * @returns {import("$lib/features/connectors").GithubIssueSummary | null}
 */
export function toCreatedGithubIssueSummary(createdIssue) {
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
 *
 * @param {{
 *   hosting?: string | null,
 *   projectId?: number | null,
 *   key?: string | null,
 *   url?: string | null,
 *   title?: string | null,
 * } | null | undefined} createdIssue
 * @returns {import("$lib/features/connectors").JiraIssueSummary | null}
 */
export function toCreatedJiraIssueSummary(createdIssue) {
  if (!createdIssue || !isJiraHosting(createdIssue.hosting)) return null;
  const key =
    typeof createdIssue.key === "string" ? createdIssue.key.trim() : "";
  if (!key) return null;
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
  };
}

/**
 * Prepends newly created issues that belong to the current project/hosting and
 * are not yet present in fetched search results (e.g. due to search indexing lag).
 *
 * @template {{ key?: string | null, number?: number | null }} T
 * @param {T[] | null | undefined} fetchedIssues
 * @param {Array<{
 *   hosting?: string | null,
 *   projectId?: number | null,
 *   key?: string | null,
 *   number?: number | null,
 *   repo?: string | null,
 *   labels?: string[] | null,
 *   url?: string | null,
 *   title?: string | null,
 *   subtaskCount?: number | null,
 * }> | null | undefined} createdIssues
 * @param {{
 *   projectId?: number | null,
 *   isJira?: boolean,
 *   repoPair?: [string, string] | null,
 *   skipMerge?: boolean,
 * }} [options]
 * @returns {T[]}
 */
export function mergeCreatedProjectIssues(
  fetchedIssues,
  createdIssues,
  { projectId = null, isJira = false, repoPair = null, skipMerge = false } = {},
) {
  const base = Array.isArray(fetchedIssues) ? fetchedIssues : [];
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

  /** @type {T[]} */
  const prepended = [];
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
    const summary = /** @type {T | null} */ (
      isJira
        ? toCreatedJiraIssueSummary(created)
        : toCreatedGithubIssueSummary(created)
    );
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
 *
 * @param {Array<{ key?: string | null, number?: number | null }> | null | undefined} fetchedIssues
 * @param {Array<{ key?: string | null, number?: number | null }> | null | undefined} createdIssues
 * @param {{ isJira?: boolean }} [options]
 * @returns {string[]}
 */
export function findIndexedCreatedIssueKeys(
  fetchedIssues,
  createdIssues,
  { isJira = false } = {},
) {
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
    .filter((created) => {
      const k = normalizeCreatedIssueLookupKey(
        created?.key,
        created?.number,
        isJira,
      );
      return Boolean(k) && fetchedKeys.has(k);
    })
    .map((created) => String(created.key));
}

/**
 * Merges lazily-fetched raw GitHub sub-task summaries (cached by parent issue key)
 * into grouped project issue items.
 *
 * @param {ReturnType<typeof groupProjectIssues>} groupedItems
 * @param {Record<string, import("$lib/features/connectors").GithubIssueSummary[]>} subtasksByParentKey
 * @param {{
 *   projectId?: number | null,
 *   repoPair?: [string, string] | null,
 *   tasks?: import("$lib/features/tasks").Task[],
 * }} [options]
 * @returns {ReturnType<typeof groupProjectIssues>}
 */
export function mergeCachedGithubSubtasks(
  groupedItems,
  subtasksByParentKey,
  { projectId = null, repoPair = null, tasks = [] } = {},
) {
  if (!Array.isArray(groupedItems)) return [];
  if (!subtasksByParentKey || typeof subtasksByParentKey !== "object") {
    return groupedItems;
  }
  return groupedItems.map((item) => {
    const cachedRaw = subtasksByParentKey[item.key];
    if (!Array.isArray(cachedRaw)) return item;
    return {
      ...item,
      subtasks: cachedRaw.map((sub) =>
        formatProjectGithubIssueItem(sub, {
          projectId,
          repoPair,
          tasks,
        }),
      ),
    };
  });
}

/**
 * Extracts `{ owner, repo }` from a GitHub web or REST issue URL.
 *
 * @param {string | null | undefined} rawUrl
 * @returns {import("$lib/shared/utils/issueHosting.js").GithubOwnerRepo | null}
 */
function parseGithubRepoFromIssueUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (
      segments.length >= 4 &&
      segments[2] === "issues" &&
      /^\d+$/.test(segments[3])
    ) {
      return parseGithubRepoPair([segments[0], segments[1]]);
    }
    if (
      segments.length >= 5 &&
      segments[0] === "repos" &&
      segments[3] === "issues" &&
      /^\d+$/.test(segments[4])
    ) {
      return parseGithubRepoPair([segments[1], segments[2]]);
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Resolves `{ owner, repo }` for a GitHub issue from explicit repo string,
 * issue URL, or local project remote detection.
 *
 * @param {{
 *   repo?: string | null,
 *   url?: string | null,
 *   issue?: { repo?: string | null, url?: string | null } | null,
 * } | null | undefined} item
 * @param {{ path?: string | null } | null | undefined} project
 * @param {(path: string) => Promise<[string, string] | null>} [detectGithubRepo]
 * @returns {Promise<import("$lib/shared/utils/issueHosting.js").GithubOwnerRepo | null>}
 */
export async function resolveGithubIssueOwnerRepo(
  item,
  project,
  detectGithubRepo = detectProjectGithubRepo,
) {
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

/**
 * Prepares the `start_orchestrator` payload for an issue row. For GitHub issues,
 * fetches sub-tasks on demand via `getGithubIssueSubtasks` independently of UI
 * expand or cache state.
 *
 * @param {import("./api.js").Project} project
 * @param {Parameters<typeof buildStartOrchestratorInput>[1] & {
 *   number?: number | null,
 *   repo?: string | null,
 *   url?: string | null,
 *   issue?: Record<string, unknown>,
 * }} groupedItem
 * @param {{
 *   fetchGithubSubtasks?: typeof getGithubIssueSubtasks,
 *   detectGithubRepo?: typeof detectProjectGithubRepo,
 * }} [deps]
 * @returns {Promise<import("$lib/features/orchestrators").StartOrchestratorInput>}
 */
export async function prepareOrchestratorStartPayload(
  project,
  groupedItem,
  {
    fetchGithubSubtasks = getGithubIssueSubtasks,
    detectGithubRepo = detectProjectGithubRepo,
  } = {},
) {
  const source = normalizeIssueSource(project?.issue_source);
  if (!isGithubHosting(source)) {
    return buildStartOrchestratorInput(project, groupedItem);
  }

  const issueNumber =
    GithubIssue.parseIssueNumber(groupedItem?.number) ??
    GithubIssue.parseIssueNumber(groupedItem?.key) ??
    GithubIssue.parseIssueNumber(
      /** @type {number | string | null | undefined} */ (
        groupedItem?.issue?.number
      ),
    ) ??
    GithubIssue.parseIssueNumber(
      /** @type {number | string | null | undefined} */ (
        groupedItem?.issue?.key
      ),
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

  return buildStartOrchestratorInput(project, {
    ...groupedItem,
    repo: `${ownerRepo.owner}/${ownerRepo.repo}`,
    subtasks,
  });
}

/**
 * Updates the tracked draft-generation map for an Issue Spec tab.
 *
 * @param {Record<string, boolean> | null | undefined} generatingByTabId
 * @param {string | null | undefined} tabId
 * @param {boolean} isGenerating
 * @returns {Record<string, boolean>}
 */
export function setIssueTabGenerating(generatingByTabId, tabId, isGenerating) {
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
 *
 * @param {Record<string, boolean> | null | undefined} generatingByTabId
 * @param {string | null | undefined} tabId
 * @returns {Record<string, boolean>}
 */
export function clearIssueTabGenerating(generatingByTabId, tabId) {
  return setIssueTabGenerating(generatingByTabId, tabId, false);
}

/**
 * Enriches project tabs with resolved Issue Spec titles and per-tab draft
 * generation flags.
 *
 * @template {{ id: string, kind?: string, specId?: number, title?: string | null }} T
 * @param {{
 *   tabs?: T[] | null,
 *   issueSpecs?: Array<{ id: number, title?: string | null }> | null,
 *   generatingByTabId?: Record<string, boolean> | null,
 *   draftsByTabId?: Record<string, { generating?: boolean, editIssue?: { key?: string | null } | null } | null | undefined> | null,
 * }} [params]
 * @returns {Array<T & { generating?: boolean }>}
 */
export function enrichProjectTabs({
  tabs = [],
  issueSpecs = [],
  generatingByTabId = null,
  draftsByTabId = null,
} = {}) {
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
          ? resolved.title
          : tab.title,
      generating,
    };
  });
}

/**
 * Resolves the effective active tab ID and `[TAB_ID] => boolean` map for a
 * project page, falling back to `PROJECT_OVERVIEW_TAB_ID` when the active tab
 * ID is unknown or references an unavailable issue spec.
 *
 * @param {{
 *   activeTabId?: string | null,
 *   tabs?: Array<{ id: string, kind?: string, specId?: number }>,
 *   issueSpecs?: Array<{ id: number }>,
 * }} [params]
 * @returns {{
 *   effectiveActiveTabId: string,
 *   activeTabById: Record<string, boolean>,
 * }}
 */
export function resolveProjectActiveTabs({
  activeTabId = PROJECT_OVERVIEW_TAB_ID,
  tabs = [],
  issueSpecs = [],
} = {}) {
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

  /** @type {Record<string, boolean>} */
  const activeTabById = Object.fromEntries([
    [PROJECT_OVERVIEW_TAB_ID, effectiveActiveTabId === PROJECT_OVERVIEW_TAB_ID],
    ...nonOverviewTabIds.map((id) => [id, id === effectiveActiveTabId]),
  ]);

  return { effectiveActiveTabId, activeTabById };
}
