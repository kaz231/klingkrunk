// @ts-check

export const BRANCH_GROUP = Object.freeze({
  LOCAL: "local",
  ORIGIN: "origin",
});

/**
 * @typedef {"local" | "origin"} BranchGroup
 */

/**
 * @typedef {Object} BranchOption
 * @property {string} value
 * @property {string} label
 * @property {BranchGroup} group
 * @property {string} groupLabel
 */

/**
 * Normalizes a remote branch name to carry a single `origin/` prefix.
 * Returns empty string if the branch name is empty or `"origin/"`.
 *
 * @param {string | null | undefined} branch
 * @returns {string}
 */
export function normalizeOriginBranchName(branch) {
  const trimmed = typeof branch === "string" ? branch.trim() : "";
  if (!trimmed) return "";
  if (trimmed.startsWith("origin/")) {
    const suffix = trimmed.slice("origin/".length).trim();
    return suffix ? `origin/${suffix}` : "";
  }
  return `origin/${trimmed}`;
}

/**
 * Resolves the default base branch from `getGitInfo` output (current non-detached local branch).
 *
 * @param {{ is_repo?: boolean, branch?: string | null, is_detached?: boolean } | null | undefined} gitInfo
 * @returns {string}
 */
export function resolveDefaultBaseBranch(gitInfo) {
  if (!gitInfo?.is_repo || gitInfo.is_detached) return "";
  return typeof gitInfo.branch === "string" ? gitInfo.branch.trim() : "";
}

/**
 * Builds deduplicated local and `origin/` branch options for the searchable branch selector.
 *
 * @param {{
 *   localBranches?: string[] | null,
 *   remoteBranches?: string[] | null,
 * }} [params]
 * @returns {BranchOption[]}
 */
export function buildBranchOptions({
  localBranches = [],
  remoteBranches = [],
} = {}) {
  /** @type {BranchOption[]} */
  const options = [];
  const seenLocal = new Set();
  const seenOrigin = new Set();

  for (const raw of Array.isArray(localBranches) ? localBranches : []) {
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!name || seenLocal.has(name)) continue;
    seenLocal.add(name);
    options.push({
      value: name,
      label: name,
      group: BRANCH_GROUP.LOCAL,
      groupLabel: "Local",
    });
  }

  for (const raw of Array.isArray(remoteBranches) ? remoteBranches : []) {
    const name = normalizeOriginBranchName(raw);
    if (!name || seenOrigin.has(name)) continue;
    seenOrigin.add(name);
    options.push({
      value: name,
      label: name,
      group: BRANCH_GROUP.ORIGIN,
      groupLabel: "Origin",
    });
  }

  return options;
}

/**
 * Filters local and `origin/` branch options by case-insensitive substring match,
 * including the `origin/` prefix.
 *
 * @param {BranchOption[]} options
 * @param {string} [query=""]
 * @returns {BranchOption[]}
 */
export function filterBranchOptions(options, query = "") {
  if (!Array.isArray(options) || options.length === 0) {
    return [];
  }
  const normalizedQuery =
    typeof query === "string" ? query.trim().toLowerCase() : "";
  if (!normalizedQuery) {
    return [...options];
  }
  return options.filter((option) => {
    if (!option || typeof option !== "object") return false;
    const label = String(option.label ?? option.value ?? "").toLowerCase();
    return label.includes(normalizedQuery);
  });
}

/**
 * Formats branch loading failures into a user-visible error message.
 *
 * @param {{
 *   localError?: string | null,
 *   fetchError?: string | null,
 *   remoteError?: string | null,
 * }} [errors]
 * @returns {string}
 */
export function formatBranchLoadError({
  localError = "",
  fetchError = "",
  remoteError = "",
} = {}) {
  const parts = [];
  const normLocal = typeof localError === "string" ? localError.trim() : "";
  const normFetch = typeof fetchError === "string" ? fetchError.trim() : "";
  const normRemote = typeof remoteError === "string" ? remoteError.trim() : "";

  if (normLocal) {
    parts.push(`Failed to load local branches: ${normLocal}`);
  }
  if (normFetch) {
    parts.push(`Failed to fetch origin branches: ${normFetch}`);
  }
  if (normRemote) {
    parts.push(`Failed to load origin branches: ${normRemote}`);
  }
  return parts.join(" ");
}
