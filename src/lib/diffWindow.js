// @ts-check

export const INITIAL_DIFF_LINE_LIMIT = 100;
export const DIFF_LINE_STEP = 200;
export const INITIAL_DIFF_FILE_LIMIT = 15;
export const DIFF_FILE_STEP = 20;

/**
 * @param {Record<string, boolean>} collapsedMap
 * @param {string} path
 * @returns {boolean}
 */
function isFileCollapsed(collapsedMap, path) {
  return Object.hasOwn(collapsedMap, path) && Boolean(collapsedMap[path]);
}

/**
 * Computes a bounded slice of parsed diff files and lines for rendering.
 * @param {Array<any>} parsedDiffFiles
 * @param {Record<string, boolean>} collapsedFiles
 * @param {number} diffLineLimit
 * @param {number} diffFileLimit
 */
export function computeWindowedDiff(
  parsedDiffFiles,
  collapsedFiles = {},
  diffLineLimit = INITIAL_DIFF_LINE_LIMIT,
  diffFileLimit = INITIAL_DIFF_FILE_LIMIT,
) {
  const filesList = Array.isArray(parsedDiffFiles) ? parsedDiffFiles : [];
  const collapsed = collapsedFiles ?? {};
  const totalFiles = filesList.length;
  const visibleSlice = filesList.slice(0, diffFileLimit);
  let remainingLines = diffLineLimit;
  let shownLines = 0;
  let totalLines = 0;
  let truncatedLines = 0;

  const files = visibleSlice.map((file) => {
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

    const visibleHunks = [];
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
 * @param {Array<any>} files
 * @param {Record<string, boolean>} collapsed
 * @param {{ truncatedLines: number, files: Array<{ hiddenLines: number }> }} currentWindow
 * @param {number} lineLimit
 * @param {number} fileLimit
 */
export function computeNextDiffLimits(
  files,
  collapsed,
  currentWindow,
  lineLimit,
  fileLimit,
) {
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
 * @param {Array<{ additions?: number, deletions?: number }>} parsedDiffFiles
 * @returns {{ additions: number, deletions: number }}
 */
export function computeDiffTotals(parsedDiffFiles) {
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
 * @param {string | null | undefined} status
 * @returns {string}
 */
export function fileStatusClasses(status) {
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
