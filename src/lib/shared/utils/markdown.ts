import {
  createProjectFileResolver,
  type MentionedFileInput,
} from "./markdownFileLinks.js";
import { highlightCode } from "./syntaxHighlight.js";

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);
const BARE_FILE_PATH_RE =
  /(^|[\s(["'])((?:\.\/)?[A-Za-z0-9._/@-]+(?::\d+(?:-\d+|:\d+)?)?(?:#[Ll]\d+(?:-[Ll]?\d+)?)?)/g;
const TRAILING_FILE_PUNCT_RE = /[.,;:!?"')\]}]+$/;

export interface RenderMarkdownOptions {
  enableFileLinks?: boolean;
  mentionedFiles?: readonly MentionedFileInput[] | null;
}

/**
 * Escapes HTML special characters so raw HTML in Markdown cannot execute.
 */
export function escapeHtml(str: unknown): string {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Validates that a URL uses a safe protocol (http, https, mailto).
 * Returns the escaped URL if safe, or null otherwise.
 */
function sanitizeUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!SAFE_URL_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    return escapeHtml(trimmed);
  } catch {
    return null;
  }
}

function renderFileLinkHtml(
  filePath: string,
  innerHtml: string,
  lines: string | null = null,
): string {
  const safePath = escapeHtml(filePath);
  const safeHref = `#file-${escapeHtml(encodeURIComponent(filePath))}`;
  const linesAttr = lines ? ` data-file-lines="${escapeHtml(lines)}"` : "";
  return `<a href="${safeHref}" data-file-path="${safePath}"${linesAttr} class="md-file-link">${innerHtml}</a>`;
}

/**
 * Formats inline Markdown (code spans, links, autolinks, optional project file links,
 * bold, italic, strikethrough) on already-plain text (HTML-escaping everything safely).
 */
export function renderInlineMarkdown(
  text: string,
  options: RenderMarkdownOptions = {},
): string {
  const enableFileLinks = Boolean(options?.enableFileLinks);
  const resolveProjectFile = enableFileLinks
    ? createProjectFileResolver(options?.mentionedFiles)
    : null;
  const input = String(text);
  let marker = "\uE000MD";
  while (input.includes(marker)) {
    marker += "X";
  }

  const tokens: string[] = [];
  const codeSpanValues = new Map<number, string>();
  const stash = (html: string): string => {
    const idx = tokens.length;
    tokens.push(html);
    return `${marker}:${idx}\uE001`;
  };

  // 1. Stash inline code spans first so their contents are never formatted.
  let working = input.replace(
    /``([^`]+)``|`([^`\n]+)`/g,
    (_, dbl: string | undefined, sgl: string) => {
      const code = dbl !== undefined ? dbl.trim() : sgl;
      const idx = tokens.length;
      codeSpanValues.set(idx, code);
      tokens.push(`<code>${escapeHtml(code)}</code>`);
      return `${marker}:${idx}\uE001`;
    },
  );

  // 2. Stash Markdown links [label](url), allowing one level of balanced parens in URLs.
  if (working.includes("](")) {
    working = working.replace(
      /\[([^[\]\n]+)\]\(((?:[^\s()]|\([^\s()]*\))+)\)/g,
      (match: string, label: string, url: string) => {
        const safeHref = sanitizeUrl(url);
        if (safeHref) {
          return stash(
            `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${renderInlineFormattingOnly(label)}</a>`,
          );
        }
        if (resolveProjectFile) {
          const resolved = resolveProjectFile(url, {
            allowExtensionlessWithSlash: true,
          });
          if (resolved) {
            return stash(
              renderFileLinkHtml(
                resolved.path,
                renderInlineFormattingOnly(label),
                resolved.lines,
              ),
            );
          }
        }
        return match;
      },
    );
  }

  // 3. Stash bare http(s) URLs, allowing balanced parens and keeping trailing punctuation outside.
  working = working.replace(
    /(^|[\s(])(https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))+)/g,
    (_, prefix: string, rawUrl: string) => {
      let url = rawUrl;
      let trailing = "";
      const punctMatch = url.match(/[.,;:!?"']+$/);
      if (punctMatch) {
        trailing = punctMatch[0];
        url = url.slice(0, -trailing.length);
      }
      const safeHref = sanitizeUrl(url);
      if (!safeHref) return `${prefix}${rawUrl}`;
      return `${prefix}${stash(`<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeHref}</a>`)}${trailing}`;
    },
  );

  // 4. When enabled, turn project file references in standalone code spans and bare prose into links.
  if (resolveProjectFile) {
    for (const [idx, code] of codeSpanValues.entries()) {
      const resolved = resolveProjectFile(code);
      if (!resolved) continue;
      const placeholder = `${marker}:${idx}\uE001`;
      // Upgrade standalone code span token (skip if already consumed inside a link label)
      if (working.includes(placeholder)) {
        tokens[idx] = renderFileLinkHtml(
          resolved.path,
          tokens[idx],
          resolved.lines,
        );
      }
    }

    working = working.replace(
      BARE_FILE_PATH_RE,
      (_, prefix: string, rawCandidate: string) => {
        let candidate = rawCandidate;
        let trailing = "";
        const punctMatch = candidate.match(TRAILING_FILE_PUNCT_RE);
        if (punctMatch) {
          trailing = punctMatch[0];
          candidate = candidate.slice(0, -trailing.length);
        }
        const resolved = resolveProjectFile(candidate, {
          ignoreProperNouns: true,
        });
        if (!resolved) return `${prefix}${rawCandidate}`;
        return `${prefix}${stash(renderFileLinkHtml(resolved.path, escapeHtml(candidate), resolved.lines))}${trailing}`;
      },
    );
  }

  // 5. Escape remaining HTML and apply inline emphasis.
  let out = renderInlineFormattingOnly(working);

  // 6. Restore stashed HTML tokens (loop handles nested tokens e.g. [`code`](url)).
  const restorePattern = new RegExp(`${marker}:(\\d+)\uE001`, "g");
  while (out.includes(marker)) {
    const next = out.replace(
      restorePattern,
      (_, idx: string) => tokens[Number(idx)] ?? "",
    );
    if (next === out) break;
    out = next;
  }
  return out;
}

function renderInlineFormattingOnly(text: string): string {
  let out = escapeHtml(text);
  // Bold + italic (***text***)
  out = out.replace(/\*\*\*([^\n*]+?)\*\*\*/g, "<strong><em>$1</em></strong>");
  // Bold (**text** or __text__)
  out = out.replace(/\*\*([^\n*]+?)\*\*/g, "<strong>$1</strong>");
  out = out.replace(
    /(^|[^\w])__([^\n_]+?)__(?=[^\w]|$)/g,
    "$1<strong>$2</strong>",
  );
  // Strikethrough (~~text~~)
  out = out.replace(/~~([^\n~]+?)~~/g, "<del>$1</del>");
  // Italic (*text* or _text_)
  out = out.replace(/\*([^\n*]+?)\*/g, "<em>$1</em>");
  out = out.replace(/(^|[^\w])_([^\n_]+?)_(?=[^\w]|$)/g, "$1<em>$2</em>");
  return out;
}

function isTableSeparator(line: string): boolean {
  return (
    line.includes("|") &&
    /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)
  );
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").map((cell) => cell.trim());
}

const MAX_BLOCKQUOTE_DEPTH = 64;
const FENCE_START_RE = /^\s*(`{3,}|~{3,})(.*)$/;
const HR_RE = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const HEADING_RE = /^\s*(#{1,6})\s+(.+?)\s*#*$/;
const BLOCKQUOTE_RE = /^\s*>\s?/;
const UL_RE = /^\s*[-*+]\s+/;
const OL_RE = /^\s*\d+\.\s+/;

function matchFenceStart(line: string): { fence: string; lang: string } | null {
  const match = line.match(FENCE_START_RE);
  if (!match) return null;
  const fence = match[1];
  const info = match[2];
  // CommonMark: backtick fence info strings cannot contain backticks.
  if (fence[0] === "`" && info.includes("`")) return null;
  const firstToken = info.trim().split(/\s+/)[0] ?? "";
  const lang = /^[\w.+-]+$/.test(firstToken) ? firstToken : "";
  return { fence, lang };
}

function isBlockStarter(
  line: string,
  allowBlockquote: boolean = true,
): boolean {
  return (
    matchFenceStart(line) !== null ||
    HEADING_RE.test(line) ||
    HR_RE.test(line) ||
    (allowBlockquote && BLOCKQUOTE_RE.test(line)) ||
    UL_RE.test(line) ||
    OL_RE.test(line)
  );
}

/**
 * Converts Markdown text into sanitized HTML.
 */
export function renderMarkdownToHtml(
  markdown: string | null | undefined,
  options: RenderMarkdownOptions = {},
): string {
  return renderMarkdownBlocks(markdown, 0, options);
}

function renderMarkdownBlocks(
  markdown: string | null | undefined,
  depth: number,
  options: RenderMarkdownOptions = {},
): string {
  if (!markdown || !String(markdown).trim()) return "";

  const lines = String(markdown).replace(/\r\n?/g, "\n").split("\n");
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (!line.trim()) {
      i++;
      continue;
    }

    // Fenced code block (``` or ~~~)
    const fenceMatch = matchFenceStart(line);
    if (fenceMatch) {
      const { fence, lang } = fenceMatch;
      const closeRe = new RegExp(`^\\s*${fence[0]}{${fence.length},}\\s*$`);
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !closeRe.test(lines[i])) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing fence
      const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : "";
      const langBadge = lang
        ? `<div class="md-code-lang">${escapeHtml(lang)}</div>`
        : "";
      const highlightedCode = highlightCode(codeLines.join("\n"), { lang });
      blocks.push(
        `<div class="md-pre-wrap">${langBadge}<pre${langAttr}><code>${highlightedCode}</code></pre></div>`,
      );
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push("<hr />");
      i++;
      continue;
    }

    // Heading (# through ######)
    const headingMatch = line.match(HEADING_RE);
    if (headingMatch) {
      const level = headingMatch[1].length;
      blocks.push(
        `<h${level}>${renderInlineMarkdown(headingMatch[2], options)}</h${level}>`,
      );
      i++;
      continue;
    }

    // Table (header row + separator row)
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      const thead = `<thead><tr>${headers.map((h) => `<th>${renderInlineMarkdown(h, options)}</th>`).join("")}</tr></thead>`;
      const tbody =
        rows.length > 0
          ? `<tbody>${rows
              .map(
                (r) =>
                  `<tr>${headers
                    .map(
                      (_, idx) =>
                        `<td>${renderInlineMarkdown(r[idx] ?? "", options)}</td>`,
                    )
                    .join("")}</tr>`,
              )
              .join("")}</tbody>`
          : "";
      blocks.push(
        `<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`,
      );
      continue;
    }

    // Blockquote (> ...)
    if (depth < MAX_BLOCKQUOTE_DEPTH && BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && BLOCKQUOTE_RE.test(lines[i])) {
        quoteLines.push(lines[i].replace(BLOCKQUOTE_RE, ""));
        i++;
      }
      const inner = renderMarkdownBlocks(
        quoteLines.join("\n"),
        depth + 1,
        options,
      );
      blocks.push(`<blockquote>${inner}</blockquote>`);
      continue;
    }

    // Unordered list (-, *, +) or task list (- [ ] / - [x])
    if (UL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && UL_RE.test(lines[i])) {
        const rawItem = lines[i].replace(UL_RE, "");
        const taskMatch = rawItem.match(/^\[([ xX])\]\s+(.*)$/);
        if (taskMatch) {
          const checked = taskMatch[1].toLowerCase() === "x";
          items.push(
            `<li class="md-task-item"><input type="checkbox" disabled${checked ? " checked" : ""} /><span>${renderInlineMarkdown(taskMatch[2], options)}</span></li>`,
          );
        } else {
          items.push(`<li>${renderInlineMarkdown(rawItem, options)}</li>`);
        }
        i++;
      }
      blocks.push(`<ul>${items.join("")}</ul>`);
      continue;
    }

    // Ordered list (1. ...)
    if (OL_RE.test(line)) {
      const items: string[] = [];
      while (i < lines.length && OL_RE.test(lines[i])) {
        const rawItem = lines[i].replace(OL_RE, "");
        items.push(`<li>${renderInlineMarkdown(rawItem, options)}</li>`);
        i++;
      }
      blocks.push(`<ol>${items.join("")}</ol>`);
      continue;
    }

    // Paragraph (consecutive non-empty, non-block-starter lines)
    const allowBlockquote = depth < MAX_BLOCKQUOTE_DEPTH;
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !isBlockStarter(lines[i], allowBlockquote)
    ) {
      // Stop before a table header
      if (
        lines[i].includes("|") &&
        i + 1 < lines.length &&
        isTableSeparator(lines[i + 1])
      ) {
        break;
      }
      paraLines.push(lines[i]);
      i++;
    }
    // Unconditional progress guard: never allow `i` to stall on an unhandled line.
    if (paraLines.length === 0 && i < lines.length) {
      paraLines.push(lines[i]);
      i++;
    }
    if (paraLines.length > 0) {
      const formatted = paraLines
        .map((l) => renderInlineMarkdown(l, options))
        .join("<br />");
      blocks.push(`<p>${formatted}</p>`);
    }
  }

  return blocks.join("\n");
}
