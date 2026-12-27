export interface SearchableProject {
  id: number;
  name?: string | null;
  path?: string | null;
}

/**
 * Filter and rank projects against a search query by project name and path.
 * Prefix name matches rank first, followed by substring name matches, then path
 * matches, preserving original order within each tier.
 */
export function filterProjects<T extends SearchableProject>(
  projects: readonly (T | null | undefined)[] | null | undefined,
  query = "",
): T[] {
  if (!Array.isArray(projects) || projects.length === 0) {
    return [];
  }

  const normalizedQuery =
    typeof query === "string" ? query.trim().toLowerCase() : "";
  if (!normalizedQuery) {
    return projects.filter((p): p is T => Boolean(p));
  }

  const prefixNameMatches: T[] = [];
  const nameMatches: T[] = [];
  const pathMatches: T[] = [];

  for (const project of projects) {
    if (!project || typeof project !== "object") continue;
    const name = String(project.name ?? "").toLowerCase();
    const path = String(project.path ?? "").toLowerCase();

    if (name.startsWith(normalizedQuery)) {
      prefixNameMatches.push(project);
    } else if (name.includes(normalizedQuery)) {
      nameMatches.push(project);
    } else if (path.includes(normalizedQuery)) {
      pathMatches.push(project);
    }
  }

  return [...prefixNameMatches, ...nameMatches, ...pathMatches];
}

/**
 * Step the active project search option index up or down with wrap-around.
 */
export function stepSearchResultIndex(
  currentIndex: number,
  delta: number,
  count: number,
): number {
  if (!Number.isFinite(count) || count <= 0) return -1;
  if (
    !Number.isFinite(currentIndex) ||
    currentIndex < 0 ||
    currentIndex >= count
  ) {
    return delta < 0 ? count - 1 : 0;
  }
  return (currentIndex + delta + count) % count;
}
