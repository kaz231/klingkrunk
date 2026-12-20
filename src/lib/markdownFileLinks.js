// @ts-check

/**
 * @typedef {string & { readonly __brand: "ProjectFilePath" }} ProjectFilePath
 */

const URL_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const LINE_ANCHOR_SUFFIX_RE = /(?:#L\d+(?:-L?\d+)?|:\d+(?::\d+)?)$/;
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

  if (
    URL_SCHEME_RE.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("?") ||
    trimmed.startsWith("~")
  ) {
    return null;
  }

  let withoutLine = trimmed.replace(LINE_ANCHOR_SUFFIX_RE, "");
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
