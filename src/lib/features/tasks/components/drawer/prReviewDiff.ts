import { escapeHtml } from "$lib/shared/utils/markdown.js";
import { highlightCode } from "$lib/shared/utils/syntaxHighlight.js";

export const DIFF_LINE_TYPE = Object.freeze({
  HUNK: "hunk",
  ADD: "add",
  DEL: "del",
  CONTEXT: "context",
} as const);

export type ReviewDiffLineType =
  (typeof DIFF_LINE_TYPE)[keyof typeof DIFF_LINE_TYPE];

export interface ParsedDiffHunkLine {
  type: ReviewDiffLineType;
  prefix: string;
  text: string;
  highlightedHtml: string;
}

/**
 * Parses a GitHub PR review comment `diff_hunk` string into typed diff lines
 * with syntax-highlighted HTML for code lines.
 */
export function parseDiffHunk(
  diffHunk: string | null | undefined,
  filePath: string | null | undefined = null,
): ParsedDiffHunkLine[] {
  if (typeof diffHunk !== "string" || !diffHunk.trim()) {
    return [];
  }

  const lines = diffHunk.replace(/\r?\n$/, "").split(/\r?\n/);

  return lines.map((line) => {
    if (line.startsWith("@@")) {
      return {
        type: DIFF_LINE_TYPE.HUNK,
        prefix: "",
        text: line,
        highlightedHtml: escapeHtml(line),
      };
    }

    if (line.startsWith("+")) {
      const text = line.slice(1);
      return {
        type: DIFF_LINE_TYPE.ADD,
        prefix: "+",
        text,
        highlightedHtml: highlightCode(text, { filePath }),
      };
    }

    if (line.startsWith("-")) {
      const text = line.slice(1);
      return {
        type: DIFF_LINE_TYPE.DEL,
        prefix: "-",
        text,
        highlightedHtml: highlightCode(text, { filePath }),
      };
    }

    if (line.startsWith("\\")) {
      return {
        type: DIFF_LINE_TYPE.CONTEXT,
        prefix: "",
        text: line,
        highlightedHtml: escapeHtml(line),
      };
    }

    const text = line.startsWith(" ") ? line.slice(1) : line;
    return {
      type: DIFF_LINE_TYPE.CONTEXT,
      prefix: " ",
      text,
      highlightedHtml: highlightCode(text, { filePath }),
    };
  });
}
