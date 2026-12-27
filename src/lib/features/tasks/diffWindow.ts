import type { DiffHunk, ParsedDiffFile } from "$lib/shared/utils/diffParser.js";

export const INITIAL_DIFF_LINE_LIMIT = 100;
export const DIFF_LINE_STEP = 200;
export const INITIAL_DIFF_FILE_LIMIT = 15;
export const DIFF_FILE_STEP = 20;

export interface WindowedDiffFile<
  TFile extends ParsedDiffFile = ParsedDiffFile,
> {
  file: TFile;
  isCollapsed: boolean;
  hunks: DiffHunk[];
  shownLines: number;
  hiddenLines: number;
  totalFileLines: number;
}

export interface WindowedDiffResult<
  TFile extends ParsedDiffFile = ParsedDiffFile,
> {
  files: WindowedDiffFile<TFile>[];
  shownLines: number;
  totalLines: number;
  truncatedLines: number;
  hiddenFilesCount: number;
  hasMore: boolean;
}

export interface DiffLimitWindow {
  truncatedLines: number;
  files: Array<{ hiddenLines: number }>;
}

export interface NextDiffLimits {
  nextLineLimit: number;
  nextFileLimit: number;
}

export interface DiffTotalsInput {
  additions?: number;
  deletions?: number;
}

function isFileCollapsed(
  collapsedMap: Record<string, boolean>,
  path: string,
): boolean {
  return Object.hasOwn(collapsedMap, path) && Boolean(collapsedMap[path]);
}

/**
 * Computes a bounded slice of parsed diff files and lines for rendering.
 */
export function computeWindowedDiff<TFile extends ParsedDiffFile>(
  parsedDiffFiles: TFile[] | null | undefined,
  collapsedFiles: Record<string, boolean> = {},
  diffLineLimit = INITIAL_DIFF_LINE_LIMIT,
  diffFileLimit = INITIAL_DIFF_FILE_LIMIT,
): WindowedDiffResult<TFile> {
  const filesList = Array.isArray(parsedDiffFiles) ? parsedDiffFiles : [];
  const collapsed = collapsedFiles ?? {};
  const totalFiles = filesList.length;
  const visibleSlice = filesList.slice(0, diffFileLimit);
  let remainingLines = diffLineLimit;
  let shownLines = 0;
  let totalLines = 0;
  let truncatedLines = 0;

  const files: WindowedDiffFile<TFile>[] = visibleSlice.map((file) => {
    const isCollapsed = isFileCollapsed(collapsed, file.path);
    let totalFileLines = 0;
    for (const h of file.hunks) {
      totalFileLines += h.lines.length;
    }
    totalLines += totalFileLines;

    if (isCollapsed) {
      return {
        file,
        isCollapsed: true,
        hunks: [],
        shownLines: 0,
        hiddenLines: 0,
        totalFileLines,
      };
    }

    const visibleHunks: DiffHunk[] = [];
    let fileShownLines = 0;
    for (const hunk of file.hunks) {
      if (remainingLines <= 0) break;
      if (hunk.lines.length <= remainingLines) {
        visibleHunks.push(hunk);
        fileShownLines += hunk.lines.length;
        remainingLines -= hunk.lines.length;
      } else {
        visibleHunks.push({
          header: hunk.header,
          lines: hunk.lines.slice(0, remainingLines),
        });
        fileShownLines += remainingLines;
        remainingLines = 0;
        break;
      }
    }

    const hiddenLines = totalFileLines - fileShownLines;
    shownLines += fileShownLines;
    truncatedLines += hiddenLines;

    return {
      file,
      isCollapsed: false,
      hunks: visibleHunks,
      shownLines: fileShownLines,
      hiddenLines,
      totalFileLines,
    };
  });

  const hiddenFilesCount = Math.max(0, totalFiles - diffFileLimit);
  for (let i = diffFileLimit; i < totalFiles; i += 1) {
    let fileLines = 0;
    for (const h of filesList[i].hunks) {
      fileLines += h.lines.length;
    }
    totalLines += fileLines;
    if (!isFileCollapsed(collapsed, filesList[i].path)) {
      truncatedLines += fileLines;
    }
  }

  return {
    files,
    shownLines,
    totalLines,
    truncatedLines,
    hiddenFilesCount,
    hasMore: truncatedLines > 0 || hiddenFilesCount > 0,
  };
}

/**
 * Pure next-limit calculator for incremental diff pagination.
 * Must be called before mutating component state so `currentWindow` stays consistent.
 */
export function computeNextDiffLimits<TFile extends ParsedDiffFile>(
  files: TFile[] | null | undefined,
  collapsed: Record<string, boolean> | null | undefined,
  currentWindow: DiffLimitWindow,
  lineLimit: number,
  fileLimit: number,
): NextDiffLimits {
  const filesList = Array.isArray(files) ? files : [];
  const collapsedMap = collapsed ?? {};
  const targetNewLines = Math.min(DIFF_LINE_STEP, currentWindow.truncatedLines);
  const nextLineLimit = lineLimit + DIFF_LINE_STEP;
  let nextFileLimit = fileLimit;

  if (fileLimit < filesList.length) {
    const minNextFileLimit = Math.min(
      filesList.length,
      fileLimit + DIFF_FILE_STEP,
    );
    let coveredNewLines = currentWindow.files.reduce(
      (sum, entry) => sum + entry.hiddenLines,
      0,
    );
    while (
      nextFileLimit < filesList.length &&
      (nextFileLimit < minNextFileLimit || coveredNewLines < targetNewLines)
    ) {
      const file = filesList[nextFileLimit];
      if (!isFileCollapsed(collapsedMap, file.path)) {
        for (const h of file.hunks) {
          coveredNewLines += h.lines.length;
        }
      }
      nextFileLimit += 1;
    }
  }

  return { nextLineLimit, nextFileLimit };
}

/**
 * Computes total additions and deletions across parsed diff files.
 */
export function computeDiffTotals(
  parsedDiffFiles: DiffTotalsInput[] | null | undefined,
): { additions: number; deletions: number } {
  let additions = 0;
  let deletions = 0;
  if (!Array.isArray(parsedDiffFiles)) {
    return { additions, deletions };
  }
  for (const f of parsedDiffFiles) {
    additions += f?.additions ?? 0;
    deletions += f?.deletions ?? 0;
  }
  return { additions, deletions };
}

/**
 * Returns Tailwind classes for a diff file status pill.
 */
export function fileStatusClasses(status: string | null | undefined): string {
  switch (status) {
    case "added":
      return "border-emerald-500/30 bg-emerald-500/10 text-emerald-300";
    case "deleted":
      return "border-rose-500/30 bg-rose-500/10 text-rose-300";
    case "renamed":
      return "border-amber-500/30 bg-amber-500/10 text-amber-300";
    default:
      return "border-sky-500/30 bg-sky-500/10 text-sky-300";
  }
}
