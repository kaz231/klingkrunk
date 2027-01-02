// @vitest-environment node
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";
import { isLintableFile, parseCliArgs } from "./lint-design-system.mjs";

const eslint = new ESLint();

async function lintText(code, filePath = "src/lib/TestComponent.svelte") {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages;
}

describe("lint-design-system helpers", () => {
  it("recognizes ESLint target file extensions", () => {
    expect(isLintableFile("src/lib/shared/ui/components/Button.svelte")).toBe(
      true,
    );
    expect(isLintableFile("src/lib/stores/tasksStore.svelte.js")).toBe(true);
    expect(isLintableFile("src/lib/stores/tasksStore.svelte.ts")).toBe(true);
    expect(isLintableFile("src/lib/transport/ipc.ts")).toBe(true);
    expect(isLintableFile("scripts/lint-design-system.mjs")).toBe(true);
    expect(isLintableFile("src/lib/shared/ui/tokens/colors.css")).toBe(false);
    expect(isLintableFile("README.md")).toBe(false);
  });

  it("parses CLI arguments for --all, --base, and explicit files", () => {
    expect(parseCliArgs(["--all"])).toEqual({
      checkAll: true,
      baseRef: "",
      explicitFiles: [],
    });
    expect(parseCliArgs(["--base", "origin/main", "src/App.svelte"])).toEqual({
      checkAll: false,
      baseRef: "origin/main",
      explicitFiles: ["src/App.svelte"],
    });
  });
});

describe("design system ESLint rules", { timeout: 30_000 }, () => {
  beforeAll(async () => {
    // Warm up ESLint and eslint-plugin-better-tailwindcss's Tailwind v4 workers
    // (including custom @theme tokens) so cold-start compilation on slower or
    // CPU-contended CI runners does not time out a test.
    await lintText(
      '<button type="button" class="inline-flex items-center rounded-ui-md border border-border-default bg-surface-elevated text-text-primary">Warmup</button>',
    );
  }, 45_000);
  it("allows valid design token classes with zero errors or warnings", async () => {
    const messages = await lintText(`
      <button
        type="button"
        class="inline-flex items-center rounded-ui-md border border-border-default bg-surface-elevated px-ui-3 py-ui-1-5 text-ui-xs font-medium text-text-primary hover:bg-surface-hover"
      >
        Save
      </button>
    `);

    expect(messages).toEqual([]);
  });

  it("warns on raw hex color utility classes", async () => {
    const messages = await lintText(`
      <div class="bg-[#0f172a] text-[#ffffff]">Hello</div>
    `);

    const restricted = messages.filter(
      (m) => m.ruleId === "better-tailwindcss/no-restricted-classes",
    );
    expect(restricted).toHaveLength(2);
    expect(restricted.every((m) => m.severity === 1)).toBe(true);
  });

  it("warns on raw color function utility classes", async () => {
    const messages = await lintText(`
      <div class="bg-[rgba(15,23,42,0.5)]">Hello</div>
    `);

    const restricted = messages.filter(
      (m) => m.ruleId === "better-tailwindcss/no-restricted-classes",
    );
    expect(restricted).toHaveLength(1);
    expect(restricted[0].severity).toBe(1);
  });

  it("warns on hardcoded arbitrary spacing and typography utilities", async () => {
    const messages = await lintText(`
      <div class="px-[10px] text-[11px]">Hello</div>
    `);

    const restricted = messages.filter(
      (m) => m.ruleId === "better-tailwindcss/no-restricted-classes",
    );
    expect(restricted).toHaveLength(2);
    expect(restricted.every((m) => m.severity === 1)).toBe(true);
  });

  it("warns on raw Tailwind palette colors instead of semantic tokens", async () => {
    const messages = await lintText(`
      <div class="bg-slate-900 text-sky-400">Hello</div>
    `);

    const restricted = messages.filter(
      (m) => m.ruleId === "better-tailwindcss/no-restricted-classes",
    );
    expect(restricted).toHaveLength(2);
    expect(restricted.every((m) => m.severity === 1)).toBe(true);
  });

  it("warns on unknown Tailwind classes", async () => {
    const messages = await lintText(`
      <div class="bg-nonexistent-token">Hello</div>
    `);

    const unknown = messages.filter(
      (m) => m.ruleId === "better-tailwindcss/no-unknown-classes",
    );
    expect(unknown).toHaveLength(1);
    expect(unknown[0].severity).toBe(1);
  });

  it("warns on inline style attributes and style directives", async () => {
    const messages = await lintText(`
      <div style="padding: 12px" style:color="red">Hello</div>
    `);

    const inlineStyles = messages.filter(
      (m) => m.ruleId === "svelte/no-inline-styles",
    );
    expect(inlineStyles).toHaveLength(2);
    expect(inlineStyles.every((m) => m.severity === 1)).toBe(true);
  });

  it("lints *_CLASSES constants inside script blocks", async () => {
    const messages = await lintText(`
      <script>
        const BAD_CLASSES = "bg-slate-900 px-[10px]";
      </script>
      <div class={BAD_CLASSES}>Hello</div>
    `);

    const restricted = messages.filter(
      (m) => m.ruleId === "better-tailwindcss/no-restricted-classes",
    );
    expect(restricted).toHaveLength(2);
  });

  it('lints *_CLASSES constants inside .ts and <script lang="ts"> files', async () => {
    const tsMessages = await lintText(
      `export const BAD_CLASSES: string = "bg-slate-900 px-[10px]";\n`,
      "src/lib/shared/ui/typedTokens.ts",
    );
    const tsRestricted = tsMessages.filter(
      (m) => m.ruleId === "better-tailwindcss/no-restricted-classes",
    );
    expect(tsRestricted).toHaveLength(2);

    const svelteTsMessages = await lintText(`
      <script lang="ts">
        const BAD_CLASSES: string = "bg-slate-900 px-[10px]";
      </script>
      <div class={BAD_CLASSES}>Hello</div>
    `);
    const svelteTsRestricted = svelteTsMessages.filter(
      (m) => m.ruleId === "better-tailwindcss/no-restricted-classes",
    );
    expect(svelteTsRestricted).toHaveLength(2);
  });
});
