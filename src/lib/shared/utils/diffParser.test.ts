import { describe, it, expect } from "vitest";
import { parseUnifiedDiff } from "./diffParser.js";

describe("parseUnifiedDiff", () => {
  it("returns empty array for null, undefined, empty, whitespace, or non-string inputs", () => {
    expect(parseUnifiedDiff(null)).toEqual([]);
    expect(parseUnifiedDiff(undefined)).toEqual([]);
    expect(parseUnifiedDiff("")).toEqual([]);
    expect(parseUnifiedDiff("   \r\n\t  ")).toEqual([]);
    expect(parseUnifiedDiff(123 as unknown as string)).toEqual([]);
    expect(parseUnifiedDiff({} as unknown as string)).toEqual([]);
    expect(parseUnifiedDiff([] as unknown as string)).toEqual([]);
  });

  it("ignores preamble text before the first diff --git header", () => {
    const diff = [
      "commit 1234567890abcdef",
      "Author: Test <test@example.com>",
      "",
      "diff --git a/src/a.js b/src/a.js",
      "index 111..222 100644",
      "--- a/src/a.js",
      "+++ b/src/a.js",
      "@@ -1,1 +1,1 @@",
      "-old",
      "+new",
    ].join("\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(1);
    expect(files[0].path).toBe("src/a.js");
    expect(files[0].additions).toBe(1);
    expect(files[0].deletions).toBe(1);
  });

  it("strips single trailing LF or CRLF without adding a phantom context line", () => {
    const lfDiff = [
      "diff --git a/a.txt b/a.txt",
      "--- a/a.txt",
      "+++ b/a.txt",
      "@@ -1,2 +1,2 @@",
      " line1",
      "-line2",
      "+line2b",
      "",
    ].join("\n");

    const crlfDiff = [
      "diff --git a/a.txt b/a.txt",
      "--- a/a.txt",
      "+++ b/a.txt",
      "@@ -1,2 +1,2 @@",
      " line1",
      "-line2",
      "+line2b",
      "",
    ].join("\r\n");

    for (const diff of [lfDiff, crlfDiff]) {
      const files = parseUnifiedDiff(diff);
      expect(files).toHaveLength(1);
      expect(files[0].hunks).toHaveLength(1);
      expect(files[0].hunks[0].lines).toEqual([
        { type: "context", text: "line1", oldLine: 1, newLine: 1 },
        { type: "del", text: "line2", oldLine: 2, newLine: null },
        { type: "add", text: "line2b", oldLine: null, newLine: 2 },
      ]);
    }
  });

  it("tracks line numbers across multiple hunks accurately", () => {
    const diff = [
      "diff --git a/src/app.js b/src/app.js",
      "--- a/src/app.js",
      "+++ b/src/app.js",
      "@@ -1,3 +1,4 @@",
      " line1",
      "-line2",
      "+line2a",
      "+line2b",
      " line3",
      "@@ -20,2 +21,3 @@ function foo()",
      " line20",
      "+added",
      " line21",
    ].join("\n");

    const [file] = parseUnifiedDiff(diff);
    expect(file.status).toBe("modified");
    expect(file.additions).toBe(3);
    expect(file.deletions).toBe(1);
    expect(file.hunks).toHaveLength(2);
    expect(file.hunks[0].header).toBe("@@ -1,3 +1,4 @@");
    expect(file.hunks[0].lines).toEqual([
      { type: "context", text: "line1", oldLine: 1, newLine: 1 },
      { type: "del", text: "line2", oldLine: 2, newLine: null },
      { type: "add", text: "line2a", oldLine: null, newLine: 2 },
      { type: "add", text: "line2b", oldLine: null, newLine: 3 },
      { type: "context", text: "line3", oldLine: 3, newLine: 4 },
    ]);
    expect(file.hunks[1].header).toBe("@@ -20,2 +21,3 @@ function foo()");
    expect(file.hunks[1].lines).toEqual([
      { type: "context", text: "line20", oldLine: 20, newLine: 21 },
      { type: "add", text: "added", oldLine: null, newLine: 22 },
      { type: "context", text: "line21", oldLine: 21, newLine: 23 },
    ]);
  });

  it("parses added, deleted, and single-line hunks", () => {
    const diff = [
      "diff --git a/added.txt b/added.txt",
      "new file mode 100644",
      "index 0000000..1111111",
      "--- /dev/null",
      "+++ b/added.txt",
      "@@ -0,0 +1,2 @@",
      "+first",
      "+second",
      "diff --git a/deleted.txt b/deleted.txt",
      "deleted file mode 100644",
      "index 1111111..0000000",
      "--- a/deleted.txt",
      "+++ /dev/null",
      "@@ -1,2 +0,0 @@",
      "-one",
      "-two",
      "diff --git a/single.txt b/single.txt",
      "--- a/single.txt",
      "+++ b/single.txt",
      "@@ -1 +1 @@",
      "-a",
      "+b",
    ].join("\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(3);

    expect(files[0].status).toBe("added");
    expect(files[0].path).toBe("added.txt");
    expect(files[0].additions).toBe(2);
    expect(files[0].deletions).toBe(0);
    expect(files[0].hunks[0].lines.map((l) => l.newLine)).toEqual([1, 2]);

    expect(files[1].status).toBe("deleted");
    expect(files[1].path).toBe("deleted.txt");
    expect(files[1].additions).toBe(0);
    expect(files[1].deletions).toBe(2);
    expect(files[1].hunks[0].lines.map((l) => l.oldLine)).toEqual([1, 2]);

    expect(files[2].status).toBe("modified");
    expect(files[2].hunks[0].lines).toEqual([
      { type: "del", text: "a", oldLine: 1, newLine: null },
      { type: "add", text: "b", oldLine: null, newLine: 1 },
    ]);
  });

  it("parses renamed files with and without hunks", () => {
    const diff = [
      "diff --git a/old.js b/new.js",
      "similarity index 100%",
      "rename from old.js",
      "rename to new.js",
      "diff --git a/sub b/old.js b/sub b/new.js",
      "similarity index 90%",
      "rename from sub b/old.js",
      "rename to sub b/new.js",
      "--- a/sub b/old.js",
      "+++ b/sub b/new.js",
      "@@ -1,1 +1,1 @@",
      "-x",
      "+y",
    ].join("\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(2);
    expect(files[0]).toMatchObject({
      status: "renamed",
      oldPath: "old.js",
      newPath: "new.js",
      path: "new.js",
      hunks: [],
    });
    expect(files[1]).toMatchObject({
      status: "renamed",
      oldPath: "sub b/old.js",
      newPath: "sub b/new.js",
      path: "sub b/new.js",
      additions: 1,
      deletions: 1,
    });
  });

  it("handles spaces, ' b/' substrings, C-quoted, and mixed quoted paths", () => {
    const diff = [
      "diff --git a/my dir/file name.js b/my dir/file name.js",
      "--- a/my dir/file name.js",
      "+++ b/my dir/file name.js",
      "@@ -1 +1 @@",
      "-1",
      "+2",
      "diff --git a/sub b/file.js b/sub b/file.js",
      "--- a/sub b/file.js",
      "+++ b/sub b/file.js",
      "@@ -1 +1 @@",
      "-1",
      "+2",
      'diff --git "a/dir/quote \\"x\\".js" "b/dir/quote \\"x\\".js"',
      '--- "a/dir/quote \\"x\\".js"',
      '+++ "b/dir/quote \\"x\\".js"',
      "@@ -1 +1 @@",
      "-1",
      "+2",
      'diff --git a/plain.js "b/with \\"quote\\".js"',
      "similarity index 80%",
      "rename from plain.js",
      'rename to "with \\"quote\\".js"',
    ].join("\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(4);
    expect(files[0].path).toBe("my dir/file name.js");
    expect(files[1]).toMatchObject({
      path: "sub b/file.js",
      oldPath: "sub b/file.js",
      newPath: "sub b/file.js",
    });
    expect(files[2]).toMatchObject({
      path: 'dir/quote "x".js',
      oldPath: 'dir/quote "x".js',
      newPath: 'dir/quote "x".js',
    });
    expect(files[3]).toMatchObject({
      status: "renamed",
      oldPath: "plain.js",
      newPath: 'with "quote".js',
      path: 'with "quote".js',
    });
  });

  it("handles binary files without trailing phantom context lines", () => {
    const diff = [
      "diff --git a/logo.png b/logo.png",
      "new file mode 100644",
      "index 0000000..1234567",
      "Binary files /dev/null and b/logo.png differ",
      "diff --git a/next.txt b/next.txt",
      "--- a/next.txt",
      "+++ b/next.txt",
      "@@ -1 +1 @@",
      "-a",
      "+b",
      "",
    ].join("\n");

    const files = parseUnifiedDiff(diff);
    expect(files).toHaveLength(2);
    expect(files[0].status).toBe("added");
    expect(files[0].hunks).toEqual([
      {
        header: "Binary file",
        lines: [
          {
            type: "meta",
            text: "Binary files /dev/null and b/logo.png differ",
            oldLine: null,
            newLine: null,
          },
        ],
      },
    ]);
    expect(files[1].path).toBe("next.txt");
  });

  it("preserves '\\ No newline at end of file' as a meta line", () => {
    const diff = [
      "diff --git a/noeof.txt b/noeof.txt",
      "--- a/noeof.txt",
      "+++ b/noeof.txt",
      "@@ -1,1 +1,1 @@",
      "-old",
      "\\ No newline at end of file",
      "+new",
      "\\ No newline at end of file",
    ].join("\n");

    const [file] = parseUnifiedDiff(diff);
    expect(file.additions).toBe(1);
    expect(file.deletions).toBe(1);
    expect(file.hunks[0].lines).toEqual([
      { type: "del", text: "old", oldLine: 1, newLine: null },
      {
        type: "meta",
        text: "\\ No newline at end of file",
        oldLine: null,
        newLine: null,
      },
      { type: "add", text: "new", oldLine: null, newLine: 1 },
      {
        type: "meta",
        text: "\\ No newline at end of file",
        oldLine: null,
        newLine: null,
      },
    ]);
  });

  it("treats --- and +++ lines inside active hunks as del and add lines", () => {
    const diff = [
      "diff --git a/code.c b/code.c",
      "--- a/code.c",
      "+++ b/code.c",
      "@@ -1,2 +1,2 @@",
      "--- comment",
      "+++ counter",
      " context",
    ].join("\n");

    const [file] = parseUnifiedDiff(diff);
    expect(file.additions).toBe(1);
    expect(file.deletions).toBe(1);
    expect(file.hunks[0].lines).toEqual([
      { type: "del", text: "-- comment", oldLine: 1, newLine: null },
      { type: "add", text: "++ counter", oldLine: null, newLine: 1 },
      { type: "context", text: "context", oldLine: 2, newLine: 2 },
    ]);
  });
});
