// @ts-check

/**
 * @typedef {string & { readonly __brand: "ProjectFilePath" }} ProjectFilePath
 */

/**
 * @typedef {Object} MentionedFileEntry
 * @property {string} name
 * @property {ProjectFilePath} path
 * @property {string | null} lines
 */

/**
 * @typedef {Object} ResolvedFileLink
 * @property {ProjectFilePath} path
 * @property {string | null} lines
 */

const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const LINE_ANCHOR_SUFFIX_RE =
  /(?:#[Ll](\d+(?:-[Ll]?\d+)?)|:(\d+(?:-\d+)?)(?::\d+)?)$/;
const PATH_SEGMENT_RE = /^[A-Za-z0-9._@-]+$/;
const SLASH_EXTENSION_RE = /\.[A-Za-z][A-Za-z0-9_-]{0,11}$/;

const KNOWN_EXTENSIONLESS_FILENAMES = new Set([
  "makefile",
  "dockerfile",
  "containerfile",
  "justfile",
  "procfile",
  "rakefile",
  "gemfile",
  "license",
  "readme",
  "changelog",
]);

const KNOWN_DOTFILES = new Set([
  ".gitignore",
  ".gitattributes",
  ".editorconfig",
  ".prettierrc",
  ".prettierignore",
  ".eslintignore",
  ".npmrc",
  ".env",
  ".env.example",
  ".env.local",
]);

const BARE_FILE_EXTENSIONS = new Set([
  "js",
  "mjs",
  "cjs",
  "ts",
  "mts",
  "cts",
  "jsx",
  "tsx",
  "svelte",
  "vue",
  "rs",
  "toml",
  "json",
  "json5",
  "yaml",
  "yml",
  "md",
  "mdx",
  "css",
  "scss",
  "less",
  "html",
  "htm",
  "sql",
  "sh",
  "bash",
  "zsh",
  "py",
  "go",
  "rb",
  "java",
  "kt",
  "swift",
  "c",
  "h",
  "cpp",
  "hpp",
  "lock",
  "txt",
  "xml",
  "svg",
  "csv",
  "graphql",
  "proto",
  "prisma",
  "tf",
]);

const NON_FILE_PROPER_NOUNS = new Set([
  "node.js",
  "next.js",
  "react.js",
  "vue.js",
  "nuxt.js",
  "three.js",
  "chart.js",
  "express.js",
  "nest.js",
  "alpine.js",
  "ember.js",
  "backbone.js",
  "require.js",
  "solid.js",
  "d3.js",
  "p5.js",
]);

/**
 * Normalizes and validates a candidate project-relative file reference.
 * Rejects URLs, absolute paths, `..` traversal, directories, and non-file prose tokens.
 *
 * @param {string | null | undefined} rawCandidate
 * @param {{
 *   allowExtensionlessWithSlash?: boolean,
 *   ignoreProperNouns?: boolean,
 * }} [options]
 * @returns {ProjectFilePath | null}
 */
export function parseProjectFileReference(rawCandidate, options = {}) {
  if (typeof rawCandidate !== "string") return null;
  const trimmed = rawCandidate.trim();
  if (!trimmed || /[\s\0\\]/.test(trimmed)) return null;

  let withoutLine = trimmed.replace(LINE_ANCHOR_SUFFIX_RE, "");
  if (
    URL_SCHEME_RE.test(withoutLine) ||
    withoutLine.startsWith("/") ||
    withoutLine.startsWith("#") ||
    withoutLine.startsWith("?") ||
    withoutLine.startsWith("~")
  ) {
    return null;
  }

  while (withoutLine.startsWith("./")) {
    withoutLine = withoutLine.slice(2);
  }
  if (!withoutLine || withoutLine.endsWith("/")) return null;

  const segments = withoutLine.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || !PATH_SEGMENT_RE.test(seg)) {
      return null;
    }
  }

  const fileName = segments[segments.length - 1];
  const lowerFileName = fileName.toLowerCase();
  const isKnownExtensionless =
    KNOWN_EXTENSIONLESS_FILENAMES.has(lowerFileName) ||
    lowerFileName.startsWith("dockerfile.");

  if (segments.length > 1) {
    const validWithSlash =
      Boolean(options.allowExtensionlessWithSlash) ||
      SLASH_EXTENSION_RE.test(fileName) ||
      isKnownExtensionless ||
      KNOWN_DOTFILES.has(lowerFileName);
    return validWithSlash ? /** @type {ProjectFilePath} */ (withoutLine) : null;
  }

  // Single-segment file reference (no `/`)
  if (fileName.includes("@")) return null;
  if (options.ignoreProperNouns && NON_FILE_PROPER_NOUNS.has(lowerFileName)) {
    return null;
  }
  if (isKnownExtensionless || KNOWN_DOTFILES.has(lowerFileName)) {
    return /** @type {ProjectFilePath} */ (withoutLine);
  }

  const dotIdx = fileName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === fileName.length - 1) {
    return null;
  }
  const ext = fileName.slice(dotIdx + 1).toLowerCase();
  if (!BARE_FILE_EXTENSIONS.has(ext)) {
    return null;
  }
  return /** @type {ProjectFilePath} */ (withoutLine);
}

/**
 * Normalizes a line/range string (e.g. `"L12-L34"` -> `"12-34"`, `"42"` -> `"42"`).
 *
 * @param {string | number | null | undefined} rawLines
 * @returns {string | null}
 */
export function normalizeFileLineRange(rawLines) {
  if (typeof rawLines === "number") {
    return Number.isInteger(rawLines) && rawLines > 0 ? String(rawLines) : null;
  }
  if (typeof rawLines !== "string") return null;
  const trimmed = rawLines.trim();
  if (!trimmed || /^(?:null|none)$/i.test(trimmed)) return null;
  const cleaned = trimmed.replace(/^#?[Ll]/, "").replace(/-[Ll]/g, "-");
  return cleaned || null;
}

/**
 * Splits a candidate file reference into its path/name portion and optional line anchor.
 *
 * @param {string | null | undefined} rawCandidate
 * @returns {{ pathWithoutLine: string, lines: string | null } | null}
 */
export function splitFileReferenceAndLines(rawCandidate) {
  if (typeof rawCandidate !== "string") return null;
  const trimmed = rawCandidate.trim();
  if (!trimmed || /[\s\0\\]/.test(trimmed)) return null;

  const match = trimmed.match(LINE_ANCHOR_SUFFIX_RE);
  const pathWithoutLine = match ? trimmed.slice(0, match.index) : trimmed;
  if (
    !pathWithoutLine ||
    URL_SCHEME_RE.test(pathWithoutLine) ||
    pathWithoutLine.startsWith("/") ||
    pathWithoutLine.startsWith("#") ||
    pathWithoutLine.startsWith("?") ||
    pathWithoutLine.startsWith("~")
  ) {
    return null;
  }
  const rawAnchor = match ? (match[1] ?? match[2] ?? "") : "";
  return {
    pathWithoutLine,
    lines: match ? normalizeFileLineRange(rawAnchor) : null,
  };
}

/**
 * Validates and normalizes an explicitly provided `{ name, path, lines? }` project file entry.
 *
 * @param {string | null | undefined} rawPath
 * @returns {ProjectFilePath | null}
 */
function parseExplicitProjectPath(rawPath) {
  const split = splitFileReferenceAndLines(rawPath);
  if (!split) return null;
  let clean = split.pathWithoutLine;
  while (clean.startsWith("./")) {
    clean = clean.slice(2);
  }
  if (!clean || clean.endsWith("/")) return null;
  const segments = clean.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === ".." || !PATH_SEGMENT_RE.test(seg)) {
      return null;
    }
  }
  return /** @type {ProjectFilePath} */ (clean);
}

/**
 * Builds a resolver for file references mentioned in a draft's `files` metadata,
 * falling back to `parseProjectFileReference` for explicit relative paths.
 *
 * @param {Array<{ name?: string | null, path?: string | null, lines?: string | number | null }> | null | undefined} mentionedFiles
 */
export function createProjectFileResolver(mentionedFiles) {
  /** @type {Map<string, MentionedFileEntry>} */
  const byPath = new Map();
  /** @type {Map<string, MentionedFileEntry | null>} */
  const byName = new Map();

  if (Array.isArray(mentionedFiles)) {
    for (const item of mentionedFiles) {
      if (!item || typeof item !== "object") continue;
      const splitPath = splitFileReferenceAndLines(item.path);
      const normalizedPath = parseExplicitProjectPath(item.path);
      if (!normalizedPath) continue;

      const derivedName = normalizedPath.split("/").pop() ?? normalizedPath;
      const rawName = typeof item.name === "string" ? item.name.trim() : "";
      const name = rawName
        ? rawName.split("/").pop() || derivedName
        : derivedName;
      const lines =
        normalizeFileLineRange(item.lines) ?? splitPath?.lines ?? null;

      /** @type {MentionedFileEntry} */
      const entry = { name, path: normalizedPath, lines };
      if (!byPath.has(normalizedPath)) {
        byPath.set(normalizedPath, entry);
      }

      const existingByName = byName.get(name);
      if (existingByName === undefined) {
        byName.set(name, entry);
      } else if (
        existingByName !== null &&
        existingByName.path !== entry.path
      ) {
        // Ambiguous filename across multiple paths: require full path to link
        byName.set(name, null);
      }
    }
  }

  /**
   * @param {string | null | undefined} rawCandidate
   * @param {{
   *   allowExtensionlessWithSlash?: boolean,
   *   ignoreProperNouns?: boolean,
   * }} [options]
   * @returns {ResolvedFileLink | null}
   */
  return function resolveProjectFile(rawCandidate, options = {}) {
    const split = splitFileReferenceAndLines(rawCandidate);
    if (!split) return null;

    let clean = split.pathWithoutLine;
    while (clean.startsWith("./")) {
      clean = clean.slice(2);
    }
    if (!clean || clean.endsWith("/")) return null;

    const exactPathMatch = byPath.get(clean);
    if (exactPathMatch) {
      return {
        path: exactPathMatch.path,
        lines: split.lines ?? exactPathMatch.lines,
      };
    }

    if (!clean.includes("/") && byName.has(clean)) {
      const exactNameMatch = byName.get(clean);
      if (!exactNameMatch) {
        return null;
      }
      return {
        path: exactNameMatch.path,
        lines: split.lines ?? exactNameMatch.lines,
      };
    }

    const fallbackPath = parseProjectFileReference(rawCandidate, options);
    if (!fallbackPath) return null;
    return { path: fallbackPath, lines: split.lines };
  };
}
