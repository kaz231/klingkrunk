export const BRANCH_GROUP = Object.freeze({
  LOCAL: "local",
  ORIGIN: "origin",
} as const);

export type BranchGroup = (typeof BRANCH_GROUP)[keyof typeof BRANCH_GROUP];

export interface BranchOption {
  [key: string]: unknown;
  value: string;
  label: string;
  group: BranchGroup;
  groupLabel: string;
}

export interface GitInfoLike {
  is_repo?: boolean;
  branch?: string | null;
  is_detached?: boolean;
}

export interface BuildBranchOptionsParams {
  localBranches?: string[] | null;
  remoteBranches?: string[] | null;
}

export interface BranchLoadErrors {
  localError?: string | null;
  fetchError?: string | null;
  remoteError?: string | null;
}

/**
 * Normalizes a remote branch name to carry a single `origin/` prefix.
 * Returns empty string if the branch name is empty or `"origin/"`.
 */
export function normalizeOriginBranchName(
  branch: string | null | undefined,
): string {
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
 */
export function resolveDefaultBaseBranch(
  gitInfo: GitInfoLike | null | undefined,
): string {
  if (!gitInfo?.is_repo || gitInfo.is_detached) return "";
  return typeof gitInfo.branch === "string" ? gitInfo.branch.trim() : "";
}

/**
 * Builds deduplicated local and `origin/` branch options for the searchable branch selector.
 */
export function buildBranchOptions({
  localBranches = [],
  remoteBranches = [],
}: BuildBranchOptionsParams = {}): BranchOption[] {
  const options: BranchOption[] = [];
  const seenLocal = new Set<string>();
  const seenOrigin = new Set<string>();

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
 */
export function filterBranchOptions<
  TOption extends { label?: unknown; value?: unknown },
>(options: readonly TOption[], query = ""): TOption[] {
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
 */
export function formatBranchLoadError({
  localError = "",
  fetchError = "",
  remoteError = "",
}: BranchLoadErrors = {}): string {
  const parts: string[] = [];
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
