import { describe, expect, it } from "vitest";
import {
  highlightCode,
  inferLanguageFromPath,
  normalizeHighlightLanguage,
} from "./syntaxHighlight.js";

describe("syntaxHighlight", () => {
  it("normalizes canonical languages and common fence aliases", () => {
    expect(normalizeHighlightLanguage("javascript")).toBe("javascript");
    expect(normalizeHighlightLanguage("JS")).toBe("javascript");
    expect(normalizeHighlightLanguage("tsx")).toBe("typescript");
    expect(normalizeHighlightLanguage("py")).toBe("python");
    expect(normalizeHighlightLanguage("rs")).toBe("rust");
    expect(normalizeHighlightLanguage("bash")).toBe("shell");
    expect(normalizeHighlightLanguage("yml")).toBe("yaml");
    expect(normalizeHighlightLanguage("txt")).toBe("plaintext");
    expect(normalizeHighlightLanguage("golang")).toBe("go");
    expect(normalizeHighlightLanguage("mjs")).toBe("javascript");
    expect(normalizeHighlightLanguage("hpp")).toBe("cpp");
    expect(normalizeHighlightLanguage("")).toBeUndefined();
    expect(normalizeHighlightLanguage(null)).toBeUndefined();
    expect(normalizeHighlightLanguage("unknown-lang")).toBeUndefined();
  });

  it("infers languages from file paths and special filenames", () => {
    expect(inferLanguageFromPath("src/auth/redirect.js")).toBe("javascript");
    expect(inferLanguageFromPath("src/lib/PrReviewDetailDrawer.svelte")).toBe(
      "svelte",
    );
    expect(inferLanguageFromPath("src-tauri/src/pr_poller.rs")).toBe("rust");
    expect(inferLanguageFromPath("Cargo.toml")).toBe("toml");
    expect(inferLanguageFromPath("docker/Dockerfile")).toBe("dockerfile");
    expect(inferLanguageFromPath("Dockerfile.prod")).toBe("dockerfile");
    expect(inferLanguageFromPath(".gitignore")).toBeUndefined();
    expect(inferLanguageFromPath("")).toBeUndefined();
    expect(inferLanguageFromPath(undefined)).toBeUndefined();
  });

  it("highlights code with sugar-high and escapes HTML characters", () => {
    const html = highlightCode('const msg = "<script>alert(1)</script>";', {
      lang: "js",
    });

    expect(html).toContain("sh__line");
    expect(html).toContain("sh__token--keyword");
    expect(html).toContain("sh__token--string");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("falls back to filePath language inference and handles empty inputs safely", () => {
    const rustHtml = highlightCode("pub fn check() -> bool { true }", {
      filePath: "src-tauri/src/lib.rs",
    });
    expect(rustHtml).toContain("sh__token--keyword");
    expect(rustHtml).toContain("check");

    const plainHtml = highlightCode("const shouldNotHighlight = true;", {
      lang: "text",
    });
    expect(plainHtml).not.toContain("sh__token--keyword");
    expect(plainHtml).toContain("const shouldNotHighlight = true;");

    expect(highlightCode("")).toBe("");
    expect(highlightCode(null)).toBe("");
    expect(highlightCode(undefined)).toBe("");
  });
});
