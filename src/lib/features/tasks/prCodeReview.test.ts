import { describe, expect, it } from "vitest";
import { BADGE_VARIANT } from "$lib/ui";
import { parseUnifiedDiff } from "$lib/shared/utils/diffParser.js";
import {
  buildDiffFileTree,
  buildFileDiffPresentation,
  canOpenPrCodeReview,
  DIFF_LINE_NUM_CLASSES,
  DIFF_LINE_PREFIX_CLASSES,
  DIFF_LINE_ROW_CLASSES,
  DIFF_ROW_TYPE,
  formatFileDisplayTitle,
  getFileStatusMeta,
  PR_STATE,
  resolveSelectedFilePath,
  TREE_NODE_KIND,
  type DiffTreeDirNode,
  type DiffTreeFileLike,
} from "./prCodeReview.js";

describe("prCodeReview helpers", () => {
  it("builds a sorted, directory-compacted file tree and handles prototype-named segments safely", () => {
    const files: DiffTreeFileLike[] = [
      { path: "README.md", status: "modified", additions: 1, deletions: 0 },
      {
        path: "src/lib/api/tasks.js",
        status: "modified",
        additions: 4,
        deletions: 2,
      },
      {
        path: "src/lib/api/index.js",
        status: "modified",
        additions: 1,
        deletions: 0,
      },
      {
        path: "src/App.svelte",
        status: "modified",
        additions: 2,
        deletions: 1,
      },
      {
        path: "constructor/toString.js",
        status: "added",
        additions: 3,
        deletions: 0,
      },
    ];

    const tree = buildDiffFileTree(files);

    expect(buildDiffFileTree([])).toEqual([]);
    expect(buildDiffFileTree(null)).toEqual([]);

    // Directories first (sorted alphabetically), then root files
    expect(tree.map((n) => [n.kind, n.name])).toEqual([
      [TREE_NODE_KIND.DIR, "constructor"],
      [TREE_NODE_KIND.DIR, "src"],
      [TREE_NODE_KIND.FILE, "README.md"],
    ]);

    // src has both lib/api (compacted) and App.svelte (file)
    const srcNode = tree[1] as DiffTreeDirNode<DiffTreeFileLike>;
    expect(srcNode.children.map((n) => [n.kind, n.name, n.path])).toEqual([
      [TREE_NODE_KIND.DIR, "lib/api", "src/lib/api"],
      [TREE_NODE_KIND.FILE, "App.svelte", "src/App.svelte"],
    ]);

    const apiNode = srcNode.children[0] as DiffTreeDirNode<DiffTreeFileLike>;
    expect(apiNode.children.map((n) => n.name)).toEqual([
      "index.js",
      "tasks.js",
    ]);
  });

  it("resolves selected file path, file status metadata, and display titles", () => {
    const files = [
      { path: "src/a.js", status: "added" },
      {
        path: "src/b.js",
        oldPath: "src/oldB.js",
        newPath: "src/b.js",
        status: "renamed",
      },
    ];

    expect(resolveSelectedFilePath([], null)).toBeNull();
    expect(resolveSelectedFilePath(files, null)).toBe("src/a.js");
    expect(resolveSelectedFilePath(files, "src/missing.js")).toBe("src/a.js");
    expect(resolveSelectedFilePath(files, "src/b.js")).toBe("src/b.js");

    expect(getFileStatusMeta("added")).toMatchObject({
      label: "added",
      shortLabel: "A",
      badgeVariant: BADGE_VARIANT.SUCCESS,
    });
    expect(getFileStatusMeta("deleted")).toMatchObject({
      label: "deleted",
      shortLabel: "D",
      badgeVariant: BADGE_VARIANT.DANGER,
    });
    expect(getFileStatusMeta("renamed")).toMatchObject({
      label: "renamed",
      shortLabel: "R",
      badgeVariant: BADGE_VARIANT.WARNING,
    });
    expect(getFileStatusMeta("unknown")).toMatchObject({
      label: "modified",
      shortLabel: "M",
      badgeVariant: BADGE_VARIANT.ACCENT,
    });

    expect(formatFileDisplayTitle(files[1])).toBe("src/oldB.js → src/b.js");
    expect(formatFileDisplayTitle(files[0])).toBe("src/a.js");
    expect(formatFileDisplayTitle(null)).toBe("");
  });

  it("builds syntax-highlighted unified diff presentation using design-token classes and escapes HTML", () => {
    const rawDiff = [
      "diff --git a/src/demo.js b/src/demo.js",
      "index 1111111..2222222 100644",
      "--- a/src/demo.js",
      "+++ b/src/demo.js",
      "@@ -1,3 +1,3 @@",
      ' const tag = "<script>";',
      "-return false;",
      "\\ No newline at end of file",
      "+return true;",
    ].join("\n");

    const [parsedFile] = parseUnifiedDiff(rawDiff);
    const presentation = buildFileDiffPresentation(parsedFile);

    expect(buildFileDiffPresentation(null)).toBeNull();
    expect(presentation).not.toBeNull();
    if (!presentation) throw new Error("expected presentation");

    expect(presentation.path).toBe("src/demo.js");
    expect(presentation.displayTitle).toBe("src/demo.js");
    expect(presentation.additions).toBe(1);
    expect(presentation.deletions).toBe(1);
    expect(presentation.hunks).toHaveLength(1);

    const lines = presentation.hunks[0].lines;
    expect(lines.map((l) => l.type)).toEqual([
      DIFF_ROW_TYPE.CONTEXT,
      DIFF_ROW_TYPE.DEL,
      DIFF_ROW_TYPE.META,
      DIFF_ROW_TYPE.ADD,
    ]);
    expect(lines.map((l) => l.prefix)).toEqual([" ", "-", "", "+"]);
    expect(lines[0].oldLine).toBe(1);
    expect(lines[0].newLine).toBe(1);
    expect(lines[1].oldLine).toBe(2);
    expect(lines[1].newLine).toBeNull();
    expect(lines[3].oldLine).toBeNull();
    expect(lines[3].newLine).toBe(2);

    // Syntax highlighted and XSS-escaped
    expect(lines[0].highlightedHtml).toContain("sh__token--keyword");
    expect(lines[0].highlightedHtml).not.toContain("<script>");
    expect(lines[0].highlightedHtml).toContain("&lt;script&gt;");
    expect(lines[2].highlightedHtml).toBe("\\ No newline at end of file");
    expect(lines[3].highlightedHtml).toContain("sh__token--keyword");

    // Token classes use semantic design tokens
    expect(DIFF_LINE_ROW_CLASSES[DIFF_ROW_TYPE.ADD]).toContain(
      "bg-status-success-subtle",
    );
    expect(DIFF_LINE_ROW_CLASSES[DIFF_ROW_TYPE.DEL]).toContain(
      "bg-status-danger-subtle",
    );
    expect(DIFF_LINE_PREFIX_CLASSES[DIFF_ROW_TYPE.ADD]).toContain(
      "text-status-success-text",
    );
    expect(DIFF_LINE_PREFIX_CLASSES[DIFF_ROW_TYPE.DEL]).toContain(
      "text-status-danger-text",
    );
    expect(DIFF_LINE_NUM_CLASSES[DIFF_ROW_TYPE.ADD]).toContain(
      "text-status-success-text",
    );
  });

  it("blocks code review only when task is missing, archived, or PR is merged", () => {
    const activeTask = { archived_at: null };
    expect(canOpenPrCodeReview(null, null)).toBe(false);
    expect(canOpenPrCodeReview(undefined, { state: PR_STATE.OPEN })).toBe(
      false,
    );

    expect(canOpenPrCodeReview(activeTask, null)).toBe(true);
    expect(canOpenPrCodeReview(activeTask, { state: PR_STATE.OPEN })).toBe(
      true,
    );
    expect(canOpenPrCodeReview(activeTask, { state: PR_STATE.DRAFT })).toBe(
      true,
    );
    expect(canOpenPrCodeReview(activeTask, { state: PR_STATE.CLOSED })).toBe(
      true,
    );
    expect(canOpenPrCodeReview({ archived_at: "   " }, null)).toBe(true);

    expect(canOpenPrCodeReview(activeTask, { state: PR_STATE.MERGED })).toBe(
      false,
    );
    expect(
      canOpenPrCodeReview(
        { archived_at: "2026-12-09T12:00:00Z" },
        { state: PR_STATE.OPEN },
      ),
    ).toBe(false);
    expect(
      canOpenPrCodeReview(
        { archived_at: "2026-12-09T12:00:00Z" },
        { state: PR_STATE.MERGED },
      ),
    ).toBe(false);
  });
});
