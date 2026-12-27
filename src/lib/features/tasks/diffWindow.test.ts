// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { ParsedDiffFile } from "$lib/shared/utils/diffParser.js";
import {
  DIFF_FILE_STEP,
  DIFF_LINE_STEP,
  INITIAL_DIFF_FILE_LIMIT,
  INITIAL_DIFF_LINE_LIMIT,
  computeDiffTotals,
  computeNextDiffLimits,
  computeWindowedDiff,
  fileStatusClasses,
} from "./diffWindow.js";

function makeFiles(specs: Array<[string, number]>): ParsedDiffFile[] {
  return specs.map(([path, lineCount]) => ({
    path,
    oldPath: path,
    newPath: path,
    status: "modified",
    additions: lineCount,
    deletions: 0,
    hunks:
      lineCount > 0
        ? [
            {
              header: `@@ -0,0 +1,${lineCount} @@`,
              lines: Array.from({ length: lineCount }, (_, i) => ({
                type: "add" as const,
                oldLine: null,
                newLine: i + 1,
                text: `${path}-${i}`,
              })),
            },
          ]
        : [],
  }));
}

describe("diffWindow", () => {
  it("computes totals and fileStatusClasses", () => {
    expect(computeDiffTotals(null)).toEqual({ additions: 0, deletions: 0 });
    expect(
      computeDiffTotals([
        { additions: 10, deletions: 3 },
        { additions: 2, deletions: 7 },
      ]),
    ).toEqual({ additions: 12, deletions: 10 });

    expect(fileStatusClasses("added")).toContain("emerald");
    expect(fileStatusClasses("deleted")).toContain("rose");
    expect(fileStatusClasses("renamed")).toContain("amber");
    expect(fileStatusClasses("modified")).toContain("sky");
  });

  it("windows lines and files, frees collapsed budgets, and skips collapsed beyond-limit truncatedLines", () => {
    const files = makeFiles([
      ["a.js", 80],
      ["b.js", 50],
      ["c.js", 30],
    ]);

    const win1 = computeWindowedDiff(files, {}, 100, 2);
    expect(win1.shownLines).toBe(100);
    expect(win1.totalLines).toBe(160);
    expect(win1.truncatedLines).toBe(60);
    expect(win1.hiddenFilesCount).toBe(1);
    expect(win1.hasMore).toBe(true);
    expect(win1.files[0].hiddenLines).toBe(0);
    expect(win1.files[1].shownLines).toBe(20);
    expect(win1.files[1].hiddenLines).toBe(30);

    // Collapsing a.js frees 80 lines for b.js; collapsing c.js (beyond fileLimit) keeps truncatedLines = 0
    const win2 = computeWindowedDiff(
      files,
      { "a.js": true, "c.js": true },
      100,
      2,
    );
    expect(win2.shownLines).toBe(50);
    expect(win2.truncatedLines).toBe(0);
    expect(win2.hiddenFilesCount).toBe(1);
    expect(win2.hasMore).toBe(true);
  });

  it("advances next limits across empty and small files without exploding", () => {
    const files = makeFiles([
      ["big.js", 150],
      ...Array.from({ length: 40 }, (_, i): [string, number] => [
        `empty-${i}.txt`,
        0,
      ]),
      ...Array.from({ length: 30 }, (_, i): [string, number] => [
        `small-${i}.js`,
        1,
      ]),
    ]);

    const win = computeWindowedDiff(
      files,
      {},
      INITIAL_DIFF_LINE_LIMIT,
      INITIAL_DIFF_FILE_LIMIT,
    );
    const { nextLineLimit, nextFileLimit } = computeNextDiffLimits(
      files,
      {},
      win,
      INITIAL_DIFF_LINE_LIMIT,
      INITIAL_DIFF_FILE_LIMIT,
    );

    expect(nextLineLimit).toBe(INITIAL_DIFF_LINE_LIMIT + DIFF_LINE_STEP);
    expect(nextFileLimit).toBeGreaterThanOrEqual(
      INITIAL_DIFF_FILE_LIMIT + DIFF_FILE_STEP,
    );
    expect(nextFileLimit).toBe(files.length);
  });

  it("does not treat Object.prototype keys like constructor or toString as collapsed", () => {
    const files = makeFiles([
      ["constructor", 4],
      ["toString", 3],
      ["hasOwnProperty", 2],
    ]);

    const win = computeWindowedDiff(files, {}, 5, 2);
    expect(win.files[0].isCollapsed).toBe(false);
    expect(win.files[1].isCollapsed).toBe(false);
    expect(win.shownLines).toBe(5);
    expect(win.truncatedLines).toBe(4);

    const limits = computeNextDiffLimits(files, {}, win, 5, 2);
    expect(limits.nextFileLimit).toBe(3);

    const explicitlyCollapsed = computeWindowedDiff(
      files,
      { constructor: true, toString: true },
      5,
      2,
    );
    expect(explicitlyCollapsed.files[0].isCollapsed).toBe(true);
    expect(explicitlyCollapsed.files[1].isCollapsed).toBe(true);
    expect(explicitlyCollapsed.shownLines).toBe(0);
    expect(explicitlyCollapsed.truncatedLines).toBe(2);
  });
});
