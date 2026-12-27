import { describe, test } from "vitest";
import { parseUnifiedDiff } from "./diffParser.js";

function build5kLineUnifiedDiff(): string {
  const sections: string[] = [];

  sections.push(
    [
      "diff --git a/src/lib/newFeature.js b/src/lib/newFeature.js",
      "new file mode 100644",
      "index 0000000..1111111",
      "--- /dev/null",
      "+++ b/src/lib/newFeature.js",
      "@@ -0,0 +1,200 @@",
      ...Array.from(
        { length: 200 },
        (_, idx) => `+export const addedLine${idx + 1} = ${idx + 1};`,
      ),
    ].join("\n"),
  );

  for (let fileIdx = 0; fileIdx < 8; fileIdx += 1) {
    const lines = [
      `diff --git a/src/modules/module${fileIdx}.js b/src/modules/module${fileIdx}.js`,
      `index 2222222..3333333 100644`,
      `--- a/src/modules/module${fileIdx}.js`,
      `+++ b/src/modules/module${fileIdx}.js`,
      "@@ -10,280 +10,320 @@ export function processBatch(items) {",
    ];
    for (let i = 0; i < 580; i += 1) {
      if (i % 5 === 0) {
        lines.push(`-  const legacyValue${i} = items[${i}] ?? null;`);
      } else if (i % 5 === 1 || i % 5 === 2) {
        lines.push(`+  const nextValue${i} = normalizeItem(items[${i}]);`);
      } else {
        lines.push(`   const contextLine${i} = ${i};`);
      }
    }
    sections.push(lines.join("\n"));
  }

  sections.push(
    [
      "diff --git a/src/legacy/oldHelper.js b/src/legacy/oldHelper.js",
      "deleted file mode 100644",
      "index 4444444..0000000",
      "--- a/src/legacy/oldHelper.js",
      "+++ /dev/null",
      "@@ -1,100 +0,0 @@",
      ...Array.from(
        { length: 100 },
        (_, idx) => `-export function removedHelper${idx}() { return ${idx}; }`,
      ),
      "diff --git a/src/oldName.js b/src/newName.js",
      "similarity index 94%",
      "rename from src/oldName.js",
      "rename to src/newName.js",
      "index 5555555..6666666 100644",
      "--- a/src/oldName.js",
      "+++ b/src/newName.js",
      "@@ -1,3 +1,3 @@",
      " export function getName() {",
      "-  return 'old';",
      "+  return 'new';",
      " }",
    ].join("\n"),
  );

  return sections.join("\n");
}

const diff5k = build5kLineUnifiedDiff();

describe("diffParser benchmarks", () => {
  test("parseUnifiedDiff handles a 5,000-line unified diff", async ({
    bench,
  }) => {
    const parse = parseUnifiedDiff;
    await bench("parseUnifiedDiff (5,000 lines)", () => {
      parse(diff5k);
    }).run({ time: 500, warmupTime: 100 });
  });
});
