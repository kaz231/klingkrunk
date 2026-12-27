/**
 * Validated, trimmed non-empty project display name.
 */
export type ProjectName = string & { readonly __brand: "ProjectName" };

export interface ProjectNameTarget {
  id?: number | null;
  name?: unknown;
}

export interface ProjectNamedItem {
  project_id: number;
  project_name?: string | null;
}

/**
 * Trims a raw project name value, returning `null` when empty or not a string.
 */
function parse(raw: unknown): ProjectName | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed ? (trimmed as ProjectName) : null;
}

/**
 * Trims a raw project name value, returning `""` when empty or not a string.
 */
function normalize(raw: unknown): string {
  return parse(raw) ?? "";
}

/**
 * Purely updates `project_name` on items belonging to `project.id`.
 * Returns the original array reference when no item changed.
 */
function syncItems<T extends ProjectNamedItem>(
  items: T[],
  project: ProjectNameTarget | null | undefined,
): T[] {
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
