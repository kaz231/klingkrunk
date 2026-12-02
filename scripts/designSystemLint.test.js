import { describe, expect, it } from "vitest";
import {
  formatViolations,
  isLintableFrontendFile,
  lintDesignSystemSource,
  LINT_RULE,
} from "./designSystemLint.mjs";

describe("isLintableFrontendFile", () => {
  it("includes Svelte, CSS, and JS files under src/ outside token definitions and tests", () => {
    expect(isLintableFrontendFile("src/app.css")).toBe(true);
    expect(isLintableFrontendFile("src/lib/ForceArchiveDialog.svelte")).toBe(
      true,
    );
    expect(isLintableFrontendFile("src/lib/ui/components/Button.svelte")).toBe(
      true,
    );
    expect(isLintableFrontendFile("src/lib/stepStatus.js")).toBe(true);
    expect(isLintableFrontendFile("./src/lib/Dialog.svelte")).toBe(true);
  });

  it("excludes token definitions, tests, benchmarks, and non-src files", () => {
    expect(isLintableFrontendFile("src/lib/ui/tokens/colors.css")).toBe(false);
    expect(isLintableFrontendFile("src/lib/ui/tokens/spacing.css")).toBe(false);
    expect(isLintableFrontendFile("src/lib/ui/components/Button.test.js")).toBe(
      false,
    );
    expect(isLintableFrontendFile("src/lib/diffParser.bench.js")).toBe(false);
    expect(isLintableFrontendFile("scripts/lint-design-system.mjs")).toBe(
      false,
    );
    expect(isLintableFrontendFile("AGENTS.md")).toBe(false);
  });
});

describe("lintDesignSystemSource", () => {
  it("flags raw hex colors in CSS, Svelte styles, Tailwind utilities, inline styles, and JS literals", () => {
    const svelteSource = [
      "<script>",
      '  const themeColor = "#0ea5e9";',
      "</script>",
      '<div class="bg-[#0f172a]" style="color: #fff">Hello</div>',
      "<style>",
      "  div {",
      "    border-color: #1e293b;",
      "  }",
      "</style>",
    ].join("\n");

    const violations = lintDesignSystemSource(
      "src/lib/Example.svelte",
      svelteSource,
    );
    const hexViolations = violations.filter(
      (v) => v.rule === LINT_RULE.RAW_HEX_COLOR,
    );

    expect(
      hexViolations.map((v) => ({ line: v.line, match: v.match })),
    ).toEqual([
      { line: 2, match: '"#0ea5e9"' },
      { line: 4, match: "bg-[#0f172a]" },
      { line: 4, match: "#fff" },
      { line: 7, match: "#1e293b" },
    ]);
  });

  it("flags raw CSS and Tailwind color functions", () => {
    const svelteSource = [
      '<div class="bg-[rgba(15,23,42,0.5)]" style="border-color: oklch(0.6 0.1 240)">',
      "</div>",
      "<style>",
      "  div { background: rgb(2 6 23 / 0.8); }",
      "</style>",
    ].join("\n");

    const violations = lintDesignSystemSource(
      "src/lib/ColorFn.svelte",
      svelteSource,
    );

    expect(violations.map((v) => ({ line: v.line, rule: v.rule }))).toEqual([
      { line: 1, rule: LINT_RULE.RAW_COLOR_FUNCTION },
      { line: 1, rule: LINT_RULE.RAW_COLOR_FUNCTION },
      { line: 4, rule: LINT_RULE.RAW_COLOR_FUNCTION },
    ]);
  });

  it("flags hardcoded Tailwind arbitrary dimensions and CSS token-governed measurements", () => {
    const svelteSource = [
      '<div class="px-[10px] text-[11px] hover:rounded-[6px]" style="padding: 12px">',
      "</div>",
      "<style>",
      "  div {",
      "    font-size: 13px;",
      "    gap: 0.75rem;",
      "    border-radius: 8px;",
      "  }",
      "</style>",
    ].join("\n");

    const violations = lintDesignSystemSource(
      "src/lib/Spacing.svelte",
      svelteSource,
    );

    expect(
      violations.map((v) => ({ line: v.line, rule: v.rule, match: v.match })),
    ).toEqual([
      { line: 1, rule: LINT_RULE.HARDCODED_VALUE, match: "px-[10px]" },
      { line: 1, rule: LINT_RULE.HARDCODED_VALUE, match: "text-[11px]" },
      {
        line: 1,
        rule: LINT_RULE.HARDCODED_VALUE,
        match: "hover:rounded-[6px]",
      },
      { line: 1, rule: LINT_RULE.HARDCODED_VALUE, match: "padding: 12px" },
      { line: 5, rule: LINT_RULE.HARDCODED_VALUE, match: "font-size: 13px" },
      { line: 6, rule: LINT_RULE.HARDCODED_VALUE, match: "gap: 0.75rem" },
      {
        line: 7,
        rule: LINT_RULE.HARDCODED_VALUE,
        match: "border-radius: 8px",
      },
    ]);
  });

  it("allows design tokens, zero values, dynamic Svelte style bindings, issue numbers, and comments", () => {
    const cleanSvelte = [
      "<script>",
      '  // Example hex in comment: "#020617"',
      '  const placeholder = "Search issues by text, #number (e.g. #123)";',
      "  let pct = 42;",
      "</script>",
      "<!-- text-[11px] bg-[#fff] -->",
      '<div class="bg-surface-elevated px-ui-3 py-ui-1-5 text-ui-xs rounded-ui-md" style="width: {pct}%">',
      "  {placeholder}",
      "</div>",
      "<style>",
      "  /* border-color: #1e293b; font-size: 14px; */",
      "  div {",
      "    color: var(--ui-text-primary);",
      "    padding: var(--ui-space-4);",
      "    margin: 0;",
      "    border: 1px solid var(--ui-border-subtle);",
      "  }",
      "</style>",
    ].join("\n");

    expect(
      lintDesignSystemSource("src/lib/CleanComponent.svelte", cleanSvelte),
    ).toEqual([]);
  });

  it("ignores token files even if passed directly to lintDesignSystemSource", () => {
    const tokenCss =
      ":root { --ui-surface-base: #0f172a; --ui-space-4: 1rem; }";
    expect(
      lintDesignSystemSource("src/lib/ui/tokens/colors.css", tokenCss),
    ).toEqual([]);
  });

  it("flags Svelte style directives, negative Tailwind arbitrary values, mixed var() with hardcoded units, and JS color function literals", () => {
    const svelteSource = [
      "<script>",
      '  const overlay = "rgba(15, 23, 42, 0.5)";',
      "</script>",
      '<div class="-mt-[10px] hover:-translate-x-[4px]" style:color="#0f172a" style:padding="12px">',
      "</div>",
      "<style>",
      "  div {",
      "    padding: var(--ui-space-4) 12px;",
      "  }",
      "</style>",
    ].join("\n");

    const violations = lintDesignSystemSource(
      "src/lib/EdgeCases.svelte",
      svelteSource,
    );

    expect(
      violations.map((v) => ({ line: v.line, rule: v.rule, match: v.match })),
    ).toEqual([
      {
        line: 2,
        rule: LINT_RULE.RAW_COLOR_FUNCTION,
        match: '"rgba(15, 23, 42, 0.5)"',
      },
      { line: 4, rule: LINT_RULE.HARDCODED_VALUE, match: "-mt-[10px]" },
      {
        line: 4,
        rule: LINT_RULE.HARDCODED_VALUE,
        match: "hover:-translate-x-[4px]",
      },
      { line: 4, rule: LINT_RULE.RAW_HEX_COLOR, match: "#0f172a" },
      { line: 4, rule: LINT_RULE.HARDCODED_VALUE, match: "padding: 12px" },
      { line: 8, rule: LINT_RULE.HARDCODED_VALUE, match: "padding: 12px" },
    ]);
  });

  it("formats violations with file path, line number, rule, and message", () => {
    const violations = lintDesignSystemSource(
      "src/lib/Bad.js",
      'export const ACCENT = "#38bdf8";\n',
    );
    expect(formatViolations(violations)).toContain(
      'src/lib/Bad.js:1 [no-raw-hex-color] Raw hex color literal "#38bdf8" is forbidden',
    );
  });
});
