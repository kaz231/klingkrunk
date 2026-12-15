// @ts-check

/**
 * Validated, trimmed non-empty project display name.
 * @typedef {string & { readonly __brand: "ProjectName" }} ProjectName
 */

/**
 * Trims a raw project name value, returning `null` when empty or not a string.
 * @param {unknown} raw
 * @returns {ProjectName | null}
 */
function parse(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? /** @type {ProjectName} */ (trimmed) : null;
}

/**
 * Trims a raw project name value, returning `""` when empty or not a string.
 * @param {unknown} raw
 * @returns {string}
 */
function normalize(raw) {
  return parse(raw) ?? "";
}

/**
 * Purely updates `project_name` on items belonging to `project.id`.
 * Returns the original array reference when no item changed.
 *
 * @template {{ project_id: number, project_name?: string | null }} T
 * @param {T[]} items
 * @param {{ id?: number | null, name?: unknown } | null | undefined} project
 * @returns {T[]}
 */
function syncItems(items, project) {
  if (!project?.id) return items;
  const nextName = parse(project.name);
  if (!nextName) return items;
  let changed = false;
  const nextItems = items.map((item) => {
    if (item.project_id !== project.id || item.project_name === nextName) {
      return item;
    }
    changed = true;
    return { ...item, project_name: nextName };
  });
  return changed ? nextItems : items;
}

export const ProjectName = Object.freeze({
  parse,
  normalize,
  syncItems,
});
