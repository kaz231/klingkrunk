export const MAX_BRANCH_LENGTH = 240;
export const DEFAULT_BRANCH_TEMPLATE = "{key}-{title}";

export interface BranchTemplateIssueLike {
  key?: string | null;
  summary?: string | null;
}

/**
 * Converts an issue summary into a lowercase hyphen-separated git-safe slug.
 */
export function slugifyTitle(
  summary: string | null | undefined,
  maxLen: number = MAX_BRANCH_LENGTH,
): string {
  if (!(maxLen > 0)) return "";
  const sanitized = Array.from(String(summary ?? ""), (ch) => {
    const code = ch.charCodeAt(0);
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? " " : ch;
  }).join("");
  const words = sanitized
    .toLowerCase()
    .replace(/[/\\:*?"<>|~^[\]]+/g, " ")
    .replace(/\.{2,}/g, " ")
    .replace(/[^a-z0-9._-]+/g, " ")
    .trim()
    .split(/\s+/)
    .map((w) => w.replace(/^[.-]+|[.-]+$/g, "").replace(/\.lock$/i, "-lock"))
    .filter(Boolean);

  let slug = "";
  for (const word of words) {
    const candidate = slug ? `${slug}-${word}` : word;
    if (candidate.length > maxLen) break;
    slug = candidate;
  }

  if (!slug && words.length > 0) {
    slug = words[0].slice(0, maxLen).replace(/^[.-]+|[.-]+$/g, "");
  }

  return slug.replace(/^[.-]+|[.-]+$/g, "").replace(/\.lock$/i, "-lock");
}

/**
 * Returns true if the template contains the `{ai-title}` placeholder.
 */
export function templateUsesAiTitle(
  template: string | null | undefined,
): boolean {
  return String(template ?? "").includes("{ai-title}");
}

/**
 * Formats a git branch name from a template supporting `{key}`, `{title}`,
 * `{task.key}`, `{task.key.lowercase}`, `{task.title}`, and `{ai-title}`.
 */
export function formatBranchFromTemplate(
  template: string | null | undefined,
  issue: BranchTemplateIssueLike | null | undefined,
  aiTitle: string | null | undefined = null,
): string {
  const rawTemplate = String(template ?? "").trim() || DEFAULT_BRANCH_TEMPLATE;
  const rawKey = String(issue?.key ?? "").trim();
  const key = rawKey.startsWith("#") ? `gh-${rawKey.slice(1)}` : rawKey;
  const keyLowercase = key.toLowerCase();
  const titleSlug = slugifyTitle(issue?.summary ?? "", 120);
  const aiTitleSlug = slugifyTitle(aiTitle, 80) || titleSlug;

  const placeholders: Record<string, string> = {
    "{key}": key,
    "{title}": titleSlug,
    "{task.key}": key,
    "{task.key.lowercase}": keyLowercase,
    "{task.title}": titleSlug,
    "{ai-title}": aiTitleSlug,
  };
  let result = rawTemplate.replace(
    /\{(?:task\.key\.lowercase|task\.key|task\.title|key|title|ai-title)\}/g,
    (match) => placeholders[match] ?? "",
  );

  // Replace control chars and invalid git ref characters (preserving '/' and case)
  result = Array.from(result, (ch) => {
    const code = ch.charCodeAt(0);
    return code <= 0x1f || (code >= 0x7f && code <= 0x9f) ? "-" : ch;
  })
    .join("")
    .replace(/@\{/g, "-")
    .replace(/\.{2,}/g, "-")
    .replace(/[\s\\:*?"<>|~^[\]{}]+/g, "-");

  // Clean up dangling separators, adjacent dots/hyphens around '/', and repeated slashes
  result = result
    .replace(/--+/g, "-")
    .replace(/\/[.-]+/g, "/")
    .replace(/[.-]+\//g, "/")
    .replace(/\/{2,}/g, "/");

  let prev: string;
  do {
    prev = result;
    result = result
      .replace(/^[./-]+|[./-]+$/g, "")
      .replace(/\.lock(?=\/|$)/gi, "-lock");
  } while (result !== prev);

  if (result === "@") return "";

  const chars = Array.from(result);
  if (chars.length > MAX_BRANCH_LENGTH) {
    result = chars.slice(0, MAX_BRANCH_LENGTH).join("");
    do {
      prev = result;
      result = result
        .replace(/^[./-]+|[./-]+$/g, "")
        .replace(/\.lock(?=\/|$)/gi, "-lock");
    } while (result !== prev);
  }

  return result === "@" ? "" : result;
}
