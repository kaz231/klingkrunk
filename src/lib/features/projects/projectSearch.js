/**
 * Filter and rank projects against a search query by project name and path.
 * Prefix name matches rank first, followed by substring name matches, then path
 * matches, preserving original order within each tier.
 *
 * @param {Array<{ id: number, name?: string | null, path?: string | null }>} projects
 * @param {string} [query=""]
 * @returns {Array<{ id: number, name?: string | null, path?: string | null }>}
 */
export function filterProjects(projects, query = "") {
  if (!Array.isArray(projects) || projects.length === 0) {
    return [];
  }

  const normalizedQuery =
    typeof query === "string" ? query.trim().toLowerCase() : "";
  if (!normalizedQuery) {
    return [...projects];
  }

  const prefixNameMatches = [];
  const nameMatches = [];
  const pathMatches = [];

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
 *
 * @param {number} currentIndex
 * @param {number} delta
 * @param {number} count
 * @returns {number}
 */
export function stepSearchResultIndex(currentIndex, delta, count) {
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
