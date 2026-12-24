import { describe, expect, it } from "vitest";
import { DIFF_LINE_TYPE, parseDiffHunk } from "./prReviewDiff.js";

describe("prReviewDiff", () => {
  it("parses hunk headers, added, removed, and context lines", () => {
    const hunk = [
      "@@ -40,4 +40,5 @@ function redirect() {",
      " const user = getUser();",
      "-const token = session.token;",
      "+const token = session?.token;",
      "+if (!token) return null;",
      " return token;",
    ].join("\n");

    const parsed = parseDiffHunk(hunk, "src/auth/redirect.js");
    expect(parsed).toHaveLength(6);

    expect(parsed[0]).toMatchObject({
      type: DIFF_LINE_TYPE.HUNK,
      prefix: "",
      text: "@@ -40,4 +40,5 @@ function redirect() {",
    });
    expect(parsed[1]).toMatchObject({
      type: DIFF_LINE_TYPE.CONTEXT,
      prefix: " ",
      text: "const user = getUser();",
    });
    expect(parsed[2]).toMatchObject({
      type: DIFF_LINE_TYPE.DEL,
      prefix: "-",
      text: "const token = session.token;",
    });
    expect(parsed[3]).toMatchObject({
      type: DIFF_LINE_TYPE.ADD,
      prefix: "+",
      text: "const token = session?.token;",
    });
    expect(parsed[4]).toMatchObject({
      type: DIFF_LINE_TYPE.ADD,
      prefix: "+",
      text: "if (!token) return null;",
    });
    expect(parsed[5]).toMatchObject({
      type: DIFF_LINE_TYPE.CONTEXT,
      prefix: " ",
      text: "return token;",
    });

    // Syntax highlighting applied to code lines, not hunk headers
    expect(parsed[0].highlightedHtml).not.toContain("sh__line");
    expect(parsed[2].highlightedHtml).toContain("sh__token--keyword");
    expect(parsed[3].highlightedHtml).toContain("sh__token--keyword");
    expect(parsed[4].highlightedHtml).toContain("sh__token--keyword");
  });

  it("escapes HTML in diff lines and hunk headers", () => {
    const hunk = [
      "@@ -1,2 +1,2 @@ <tag>",
      '-const x = "<script>alert(1)</script>";',
      '+const x = "<span>safe</span>";',
    ].join("\n");

    const parsed = parseDiffHunk(hunk, "app.ts");
    expect(parsed[0].highlightedHtml).toBe("@@ -1,2 +1,2 @@ &lt;tag&gt;");
    expect(parsed[1].highlightedHtml).not.toContain("<script>");
    expect(parsed[1].highlightedHtml).toContain("&lt;script&gt;");
    expect(parsed[2].highlightedHtml).not.toContain("<span>safe</span>");
    expect(parsed[2].highlightedHtml).toContain(
      "&lt;span&gt;safe&lt;/span&gt;",
    );
  });

  it("handles CRLF line endings, empty lines, no-newline markers, and missing inputs", () => {
    expect(parseDiffHunk(null)).toEqual([]);
    expect(parseDiffHunk(undefined)).toEqual([]);
    expect(parseDiffHunk("")).toEqual([]);
    expect(parseDiffHunk("   \n  ")).toEqual([]);

    const crlfHunk =
      "@@ -1,2 +1,3 @@\r\n+\r\n-old\r\n\\ No newline at end of file\r\n";
    const parsed = parseDiffHunk(crlfHunk, "main.rs");
    expect(parsed).toHaveLength(4);
    expect(parsed[0].type).toBe(DIFF_LINE_TYPE.HUNK);
    expect(parsed[1]).toMatchObject({
      type: DIFF_LINE_TYPE.ADD,
      prefix: "+",
      text: "",
      highlightedHtml: "",
    });
    expect(parsed[2]).toMatchObject({
      type: DIFF_LINE_TYPE.DEL,
      prefix: "-",
      text: "old",
    });
    expect(parsed[3]).toMatchObject({
      type: DIFF_LINE_TYPE.CONTEXT,
      prefix: "",
      text: "\\ No newline at end of file",
    });
  });
});
