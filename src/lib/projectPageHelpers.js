// @ts-check
import { formatAgentLabel } from "./codingAgents.js";
import { formatDurationSeconds, parseTimestampMs } from "./date.js";
import { formatCostUsd, safeHttpUrl } from "./format.js";
import { ISSUE_HOSTING, normalizeIssueSource } from "./issueHosting.js";
import { ACTION_MENU_ITEM_TYPE, ACTION_MENU_ITEM_VARIANT } from "$lib/ui";

export const PROJECT_SPECS_TAB_ID = "specs";
export const PROJECT_ARCHIVED_TAB_ID = "archived";
export const PROJECT_SETTINGS_TAB_ID = "settings";

export const PROJECT_EXTRA_TABS = Object.freeze([
  Object.freeze({ id: PROJECT_SPECS_TAB_ID, label: "Specs" }),
  Object.freeze({ id: PROJECT_ARCHIVED_TAB_ID, label: "Archived" }),
  Object.freeze({ id: PROJECT_SETTINGS_TAB_ID, label: "Settings" }),
]);

export const PROJECT_TAB_KIND = Object.freeze({
  TERMINAL: "terminal",
  ISSUE_SPEC: "issue_spec",
});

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

/**
 * Builds local branch select options and active value for a git repository project.
 *
 * @param {string[] | null | undefined} localBranches
 * @param {FormattedProjectGitBranch} formattedGit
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
 * Builds a concise warning tooltip message explaining why `git pull` is disabled.
 *
 * @param {import("./api/projects.js").PullStatus | null | undefined} pullStatus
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
 * @param {Array<import("./api/tasks.js").ArchivedProjectTask> | null | undefined} items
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

/**
 * Extracts a human-readable error message from a thrown value or `{ ok: false, error }` store result.
 *
 * @param {unknown} errorOrResult
 * @param {string} [fallback]
 * @returns {string}
 */
export function resolveActionErrorMessage(
  errorOrResult,
  fallback = "Action failed.",
) {
  if (errorOrResult instanceof Error) {
    return errorOrResult.message || fallback;
  }
  if (
    errorOrResult &&
    typeof errorOrResult === "object" &&
    "error" in errorOrResult
  ) {
    const msg =
      typeof errorOrResult.error === "string"
        ? errorOrResult.error
        : String(errorOrResult.error ?? "");
    return msg || fallback;
  }
  if (typeof errorOrResult === "string") {
    return errorOrResult || fallback;
  }
  return errorOrResult ? String(errorOrResult) : fallback;
}
