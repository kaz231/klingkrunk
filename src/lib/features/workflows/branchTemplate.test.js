import { describe, it, expect } from "vitest";
import {
  MAX_BRANCH_LENGTH,
  slugifyTitle,
  templateUsesAiTitle,
  formatBranchFromTemplate,
} from "./branchTemplate.js";

describe("slugifyTitle", () => {
  it("converts summaries to lowercase hyphen-separated slugs", () => {
    expect(slugifyTitle("Add User Login Flow")).toBe("add-user-login-flow");
    expect(slugifyTitle("  Release v1.2.3_rc1  ")).toBe("release-v1.2.3_rc1");
  });

  it("returns empty string for null, undefined, empty, whitespace, or punctuation-only", () => {
    expect(slugifyTitle(null)).toBe("");
    expect(slugifyTitle(undefined)).toBe("");
    expect(slugifyTitle("")).toBe("");
    expect(slugifyTitle("   \t\n  ")).toBe("");
    expect(slugifyTitle("???!!!")).toBe("");
    expect(slugifyTitle(".")).toBe("");
    expect(slugifyTitle("...")).toBe("");
    expect(slugifyTitle("---")).toBe("");
  });

  it("strips control characters, '..', invalid git ref chars, leading/trailing dots/hyphens, and .lock", () => {
    expect(slugifyTitle("fix\x00auth\x1fbug\x7f")).toBe("fix-auth-bug");
    expect(slugifyTitle("foo..bar...baz")).toBe("foo-bar-baz");
    expect(slugifyTitle('~^:?*[\\@{test}"<>|')).toBe("test");
    expect(slugifyTitle(".hidden.")).toBe("hidden");
    expect(slugifyTitle("-leading-and-trailing-")).toBe("leading-and-trailing");
    expect(slugifyTitle("update yarn.lock")).toBe("update-yarn-lock");
  });

  it("truncates at word boundaries when possible and slices oversized single words cleanly", () => {
    expect(slugifyTitle("alpha beta gamma", 10)).toBe("alpha-beta");
    expect(slugifyTitle("superlongsingleword", 8)).toBe("superlon");
    expect(slugifyTitle("a-b", 2)).toBe("a");
    expect(slugifyTitle("a.b", 2)).toBe("a");
    expect(slugifyTitle("a".repeat(300))).toHaveLength(MAX_BRANCH_LENGTH);
  });

  it("returns empty string when maxLen is 0, negative, or NaN", () => {
    expect(slugifyTitle("hello world", 0)).toBe("");
    expect(slugifyTitle("hello world", -5)).toBe("");
    expect(slugifyTitle("hello world", Number.NaN)).toBe("");
  });
});

describe("templateUsesAiTitle", () => {
  it("detects exact {ai-title} placeholder", () => {
    expect(templateUsesAiTitle("{ai-title}")).toBe(true);
    expect(templateUsesAiTitle("feat/{key}-{ai-title}")).toBe(true);
    expect(templateUsesAiTitle("{title}")).toBe(false);
    expect(templateUsesAiTitle("{key}")).toBe(false);
    expect(templateUsesAiTitle("{AI-TITLE}")).toBe(false);
    expect(templateUsesAiTitle("{ai_title}")).toBe(false);
    expect(templateUsesAiTitle("")).toBe(false);
    expect(templateUsesAiTitle(null)).toBe(false);
    expect(templateUsesAiTitle(undefined)).toBe(false);
  });
});

describe("formatBranchFromTemplate", () => {
  it("preserves issue key casing and converts #123 to gh-123", () => {
    expect(
      formatBranchFromTemplate("feat/{key}-{title}", {
        key: "PROJ-123",
        summary: "Add user login flow",
      }),
    ).toBe("feat/PROJ-123-add-user-login-flow");

    expect(
      formatBranchFromTemplate("{key}-{title}", {
        key: "  #123  ",
        summary: "Fix crash",
      }),
    ).toBe("gh-123-fix-crash");

    expect(
      formatBranchFromTemplate("{task.key.lowercase}-{task.title}", {
        key: "XYZ-245",
        summary: "My Feature",
      }),
    ).toBe("xyz-245-my-feature");

    expect(
      formatBranchFromTemplate("feat/{task.key.lowercase}-{task.key}", {
        key: "PROJ-123",
        summary: "Ignored",
      }),
    ).toBe("feat/proj-123-PROJ-123");

    expect(
      formatBranchFromTemplate("feat/{task.key.lowercase}-{task.title}", {
        key: "#ABC-99",
        summary: "GitHub key",
      }),
    ).toBe("feat/gh-abc-99-github-key");

    expect(
      formatBranchFromTemplate("{task.key.lowercase}", {
        key: "",
        summary: "My Feature",
      }),
    ).toBe("");

    expect(
      formatBranchFromTemplate("feat/{task.key.lowercase}-{task.title}", {
        key: "",
        summary: "My Feature",
      }),
    ).toBe("feat/my-feature");
  });

  it("falls back to {key}-{title} for empty, whitespace, null, or undefined template", () => {
    const issue = { key: "SF-1", summary: "Init" };
    expect(formatBranchFromTemplate("", issue)).toBe("SF-1-init");
    expect(formatBranchFromTemplate("   \t\n", issue)).toBe("SF-1-init");
    expect(formatBranchFromTemplate(null, issue)).toBe("SF-1-init");
    expect(formatBranchFromTemplate(undefined, issue)).toBe("SF-1-init");
  });

  it("uses {ai-title} when valid and falls back to {title} on null, empty, whitespace, or punctuation-only", () => {
    const issue = { key: "SF-2", summary: "Fallback Summary" };
    expect(
      formatBranchFromTemplate(
        "feat/{key}-{ai-title}",
        issue,
        "Short AI Title",
      ),
    ).toBe("feat/SF-2-short-ai-title");
    for (const badAi of [null, undefined, "", "   ", "???"]) {
      expect(
        formatBranchFromTemplate("feat/{key}-{ai-title}", issue, badAi),
      ).toBe("feat/SF-2-fallback-summary");
    }
  });

  it("cleans up dangling '-', '/', '.', and '//' when key or summary is empty", () => {
    expect(
      formatBranchFromTemplate("feat/{key}-{title}", {
        key: "",
        summary: "Hello",
      }),
    ).toBe("feat/hello");
    expect(
      formatBranchFromTemplate("feat/{key}-{title}", {
        key: "SF-3",
        summary: "",
      }),
    ).toBe("feat/SF-3");
    expect(
      formatBranchFromTemplate("feat/{title}/sub", {
        key: "SF-3",
        summary: "",
      }),
    ).toBe("feat/sub");
    expect(
      formatBranchFromTemplate("-/{key}/-", { key: "", summary: "" }),
    ).toBe("");
    expect(
      formatBranchFromTemplate("feat/.-/{key}/.-", {
        key: "SF-4",
        summary: "",
      }),
    ).toBe("feat/SF-4");
    expect(formatBranchFromTemplate("{key}-{title}", null)).toBe("");
  });

  it("sanitizes invalid git ref chars, '..', '.lock', '@', and avoids double-interpolation", () => {
    expect(
      formatBranchFromTemplate("feat/{key}..{title}", {
        key: "bad~key^:1?*[\x00@{x}",
        summary: "ok",
      }),
    ).toBe("feat/bad-key-1-x-ok");
    expect(
      formatBranchFromTemplate("feat/{key}/{title}", {
        key: "foo.lock",
        summary: "update yarn.lock",
      }),
    ).toBe("feat/foo-lock/update-yarn-lock");
    expect(
      formatBranchFromTemplate("{key}-{title}", {
        key: "{title}",
        summary: "real",
      }),
    ).toBe("title-real");
    expect(formatBranchFromTemplate("@", null)).toBe("");
  });

  it("caps output at MAX_BRANCH_LENGTH with no trailing '/', '-', '.', or '.lock'", () => {
    const slashBoundary = `${"a".repeat(239)}/{title}`;
    const res1 = formatBranchFromTemplate(slashBoundary, {
      key: "",
      summary: "extra",
    });
    expect(res1.length).toBeLessThanOrEqual(MAX_BRANCH_LENGTH);
    expect(res1).toBe("a".repeat(239));
    expect(res1).not.toMatch(/[./-]$/);

    const lockBoundary = `${"a".repeat(235)}.lock-suffix`;
    const res2 = formatBranchFromTemplate(lockBoundary, {
      key: "",
      summary: "",
    });
    expect(res2.length).toBeLessThanOrEqual(MAX_BRANCH_LENGTH);
    expect(res2.endsWith(".lock")).toBe(false);

    const lockAfterTrim = `${"a".repeat(234)}.lock-suffix`;
    const res3 = formatBranchFromTemplate(lockAfterTrim, {
      key: "",
      summary: "",
    });
    expect(res3.length).toBeLessThanOrEqual(MAX_BRANCH_LENGTH);
    expect(res3.endsWith(".lock")).toBe(false);
    expect(res3).toBe(`${"a".repeat(234)}-lock`);
  });

  it("normalizes .lock suffixes exposed by trailing separator trimming", () => {
    expect(
      formatBranchFromTemplate(undefined, { key: "foo.lock", summary: "" }),
    ).toBe("foo-lock");
    expect(
      formatBranchFromTemplate("feat/{key}-{title}", {
        key: "foo.lock",
        summary: "",
      }),
    ).toBe("feat/foo-lock");
    expect(
      formatBranchFromTemplate("feat/{key}.", {
        key: "foo.lock",
        summary: "",
      }),
    ).toBe("feat/foo-lock");
    expect(
      formatBranchFromTemplate("feat/{key}", {
        key: "foo.lock-",
        summary: "",
      }),
    ).toBe("feat/foo-lock");
    expect(
      formatBranchFromTemplate("feat/{key}", {
        key: "foo.lock.",
        summary: "",
      }),
    ).toBe("feat/foo-lock");
    expect(
      formatBranchFromTemplate("{key}", {
        key: "foo.lock.lock-",
        summary: "",
      }),
    ).toBe("foo.lock-lock");
    expect(formatBranchFromTemplate("feat/a.lock-", null)).toBe("feat/a-lock");
    expect(
      formatBranchFromTemplate("feat/{key}/bar", {
        key: "foo.lock",
        summary: "",
      }),
    ).toBe("feat/foo-lock/bar");
    expect(formatBranchFromTemplate("[*_.LOCK{", null, "")).toBe("_-lock");
  });

  it("sanitizes C1 control characters (U+0080..U+009F) in slugs and branch names", () => {
    expect(slugifyTitle("fix\u0080auth\u0085bug\u009f")).toBe("fix-auth-bug");
    expect(
      formatBranchFromTemplate("feat/{key}", {
        key: "SF\u0085-1",
        summary: "ok",
      }),
    ).toBe("feat/SF-1");
    expect(
      formatBranchFromTemplate("feat/{key}", {
        key: "SF\u0080-1",
        summary: "ok",
      }),
    ).toBe("feat/SF-1");
    expect(
      formatBranchFromTemplate("feat/{key}", {
        key: "SF\u009f-1",
        summary: "ok",
      }),
    ).toBe("feat/SF-1");
  });

  it("truncates by Unicode code points without splitting UTF-16 surrogate pairs", () => {
    const res = formatBranchFromTemplate("{key}", {
      key: `${"a".repeat(239)}🚀b`,
      summary: "",
    });
    expect(Array.from(res)).toHaveLength(MAX_BRANCH_LENGTH);
    expect(res).toBe(`${"a".repeat(239)}🚀`);
    expect(res).not.toMatch(/[\uD800-\uDBFF]$/);
  });
});
