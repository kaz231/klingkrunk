// @vitest-environment node
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { ESLint } from "eslint";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import viteConfig from "../vite.config.js";

const ROOT_DIR = path.resolve(import.meta.dirname, "..");
const LAYER_DIRS = ["app", "transport", "desktop", "features", "shared"];
const SHARED_SUBDIRS = ["ui", "state", "utils"];
const eslint = new ESLint();

async function lintText(code, filePath) {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages;
}

function restrictedImportMessages(messages) {
  return messages.filter((m) => m.ruleId === "no-restricted-imports");
}

describe("frontend layer directories and path aliases", () => {
  it("has all base layer directories under src/lib/ and shared sublayers", () => {
    for (const layer of LAYER_DIRS) {
      const dirPath = path.join(ROOT_DIR, "src/lib", layer);
      expect(existsSync(dirPath)).toBe(true);
      expect(statSync(dirPath).isDirectory()).toBe(true);
    }

    for (const subdir of SHARED_SUBDIRS) {
      const dirPath = path.join(ROOT_DIR, "src/lib/shared", subdir);
      expect(existsSync(dirPath)).toBe(true);
      expect(statSync(dirPath).isDirectory()).toBe(true);
      expect(
        existsSync(path.join(dirPath, "index.ts")) ||
          existsSync(path.join(dirPath, "index.js")),
      ).toBe(true);
    }
  });

  it("resolves $lib/* and $lib/ui in vite.config.js", () => {
    const libAlias = viteConfig.resolve?.alias?.$lib;
    expect(libAlias).toBe(path.join(ROOT_DIR, "src/lib"));
    expect(viteConfig.resolve?.alias?.["$lib/ui"]).toBe(
      path.join(ROOT_DIR, "src/lib/shared/ui"),
    );

    for (const layer of LAYER_DIRS) {
      const resolvedLayerDir = path.join(libAlias, layer);
      expect(existsSync(resolvedLayerDir)).toBe(true);
      expect(statSync(resolvedLayerDir).isDirectory()).toBe(true);
    }
  });

  it("resolves $lib/* and $lib/ui/* paths in tsconfig.json", () => {
    const tsconfigPath = path.join(ROOT_DIR, "tsconfig.json");
    const raw = JSON.parse(readFileSync(tsconfigPath, "utf8"));
    const parsed = ts.parseJsonConfigFileContent(raw, ts.sys, ROOT_DIR);

    expect(parsed.options.allowJs).toBe(false);
    expect(parsed.options.checkJs).toBe(false);
    expect(parsed.options.strict).toBe(true);
    expect(parsed.options.paths?.$lib).toEqual(["./src/lib"]);
    expect(parsed.options.paths?.["$lib/*"]).toEqual(["./src/lib/*"]);
    expect(parsed.options.paths?.["$lib/ui"]).toEqual(["./src/lib/shared/ui"]);
    expect(parsed.options.paths?.["$lib/ui/*"]).toEqual([
      "./src/lib/shared/ui/*",
    ]);

    const virtualTsFiles = new Set([
      path.join(ROOT_DIR, "src/lib/shared/ui/patterns/typedHelper.ts"),
      path.join(ROOT_DIR, "src/lib/features/typed-only/index.ts"),
    ]);

    const virtualTsDirs = new Set([
      path.join(ROOT_DIR, "src/lib/features/typed-only"),
    ]);

    const host = {
      ...ts.sys,
      directoryExists(dirPath) {
        if (virtualTsDirs.has(dirPath)) {
          return true;
        }
        return ts.sys.directoryExists(dirPath);
      },
      fileExists(filePath) {
        if (virtualTsFiles.has(filePath)) {
          return true;
        }
        for (const layer of LAYER_DIRS) {
          if (filePath === path.join(ROOT_DIR, "src/lib", layer, "index.js")) {
            return true;
          }
        }
        return ts.sys.fileExists(filePath);
      },
    };

    const containingFile = path.join(ROOT_DIR, "src/App.svelte");
    for (const layer of LAYER_DIRS) {
      const expectedIndex = existsSync(
        path.join(ROOT_DIR, "src/lib", layer, "index.ts"),
      )
        ? "index.ts"
        : "index.js";
      const resolution = ts.resolveModuleName(
        `$lib/${layer}`,
        containingFile,
        parsed.options,
        host,
      );
      expect(resolution.resolvedModule?.resolvedFileName).toBe(
        path.join(ROOT_DIR, "src/lib", layer, expectedIndex),
      );
    }

    const uiResolution = ts.resolveModuleName(
      "$lib/ui",
      containingFile,
      parsed.options,
      host,
    );
    expect(uiResolution.resolvedModule?.resolvedFileName).toBe(
      path.join(ROOT_DIR, "src/lib/shared/ui/index.ts"),
    );

    const uiSubpathResolution = ts.resolveModuleName(
      "$lib/ui/patterns/actionMenu.js",
      containingFile,
      parsed.options,
      host,
    );
    expect(uiSubpathResolution.resolvedModule?.resolvedFileName).toBe(
      path.join(ROOT_DIR, "src/lib/shared/ui/patterns/actionMenu.ts"),
    );

    const uiTsSubpathResolution = ts.resolveModuleName(
      "$lib/ui/patterns/typedHelper",
      containingFile,
      parsed.options,
      host,
    );
    expect(uiTsSubpathResolution.resolvedModule?.resolvedFileName).toBe(
      path.join(ROOT_DIR, "src/lib/shared/ui/patterns/typedHelper.ts"),
    );

    const tsFeatureBarrelResolution = ts.resolveModuleName(
      "$lib/features/typed-only",
      containingFile,
      parsed.options,
      host,
    );
    expect(tsFeatureBarrelResolution.resolvedModule?.resolvedFileName).toBe(
      path.join(ROOT_DIR, "src/lib/features/typed-only/index.ts"),
    );
  });

  it("enforces TypeScript-only src/ and removes jsconfig.json", () => {
    expect(existsSync(path.join(ROOT_DIR, "jsconfig.json"))).toBe(false);

    const jsFiles = [];
    const stack = [path.join(ROOT_DIR, "src")];
    while (stack.length > 0) {
      const current = stack.pop();
      for (const entry of readdirSync(current, { withFileTypes: true })) {
        const fullPath = path.join(current, entry.name);
        if (entry.isDirectory()) {
          stack.push(fullPath);
        } else if (/\.(?:js|mjs|cjs)$/.test(entry.name)) {
          jsFiles.push(path.relative(ROOT_DIR, fullPath));
        }
      }
    }

    expect(jsFiles).toEqual([]);
  });
});

describe("frontend layer ESLint import boundaries", () => {
  it("blocks @tauri-apps/* imports in src/lib/features/** and src/lib/shared/**", async () => {
    const blockedFiles = [
      "src/lib/features/tasks/api.js",
      "src/lib/features/tasks/store.svelte.js",
      "src/lib/features/tasks/TaskView.svelte",
      "src/lib/shared/system.js",
      "src/lib/shared/nested/helper.svelte.js",
      "src/lib/shared/SharedBanner.svelte",
    ];

    const blockedImports = [
      'import { invoke } from "@tauri-apps/api/core";',
      'import { listen } from "@tauri-apps/api/event";',
      'import { open } from "@tauri-apps/plugin-dialog";',
    ];

    for (const filePath of blockedFiles) {
      for (const importLine of blockedImports) {
        const code = filePath.endsWith(".svelte")
          ? `<script>\n  ${importLine}\n</script>`
          : `${importLine}\nexport {};`;
        const messages = await lintText(code, filePath);
        const restricted = restrictedImportMessages(messages);
        expect(restricted, `${filePath} -> ${importLine}`).toHaveLength(1);
        expect(restricted[0].severity).toBe(2);
      }
    }
  });

  it("allows @tauri-apps/* imports in src/lib/transport/** and src/lib/desktop/**", async () => {
    const allowedFiles = [
      "src/lib/transport/ipc.js",
      "src/lib/desktop/window.js",
      "src/lib/desktop/Shell.svelte",
    ];

    for (const filePath of allowedFiles) {
      const importLine = 'import { invoke } from "@tauri-apps/api/core";';
      const code = filePath.endsWith(".svelte")
        ? `<script>\n  ${importLine}\n  void invoke;\n</script>`
        : `${importLine}\nexport const call = invoke;`;
      const messages = await lintText(code, filePath);
      expect(restrictedImportMessages(messages)).toEqual([]);
    }
  });

  it("blocks src/lib/shared/** from importing features/ or desktop/", async () => {
    const cases = [
      {
        filePath: "src/lib/shared/utils.js",
        imports: [
          'import { tasks } from "$lib/features";',
          'import { TaskCard } from "$lib/features/tasks";',
          'import { desktopShell } from "$lib/desktop";',
          'import { tray } from "$lib/desktop/tray.js";',
          'import { TaskCard as RelTask } from "../features/tasks";',
          'import { tray as RelTray } from "../desktop/tray.js";',
          'import { tasks as SrcTask } from "src/lib/features/tasks";',
        ],
      },
      {
        filePath: "src/lib/shared/nested/utils.svelte.js",
        imports: [
          'import { TaskCard } from "../../features/tasks";',
          'import { tray } from "../../desktop/tray.js";',
          'import { TaskCard as AliasTask } from "$lib/features/tasks";',
          'import { tray as AliasTray } from "$lib/desktop/tray.js";',
        ],
      },
      {
        filePath: "src/lib/shared/ui/patterns/ToastBanner.svelte",
        imports: [
          'import { TaskCard } from "$lib/features/tasks";',
          'import { tray } from "../../../desktop/tray.js";',
          'import { open } from "@tauri-apps/plugin-dialog";',
        ],
      },
      {
        filePath: "src/lib/shared/SharedWidget.svelte",
        imports: [
          'import { TaskCard } from "$lib/features/tasks";',
          'import { tray } from "../desktop/tray.js";',
        ],
      },
    ];

    for (const { filePath, imports } of cases) {
      for (const importLine of imports) {
        const code = filePath.endsWith(".svelte")
          ? `<script>\n  ${importLine}\n</script>`
          : `${importLine}\nexport {};`;
        const messages = await lintText(code, filePath);
        const restricted = restrictedImportMessages(messages);
        expect(restricted, `${filePath} -> ${importLine}`).toHaveLength(1);
        expect(restricted[0].severity).toBe(2);
      }
    }
  });

  it("allows src/lib/shared/** to import shared/, ui/, transport/, and relative intra-shared files", async () => {
    const messages = await lintText(
      [
        'import { formatDate } from "$lib/shared/date.js";',
        'import { Button } from "$lib/ui";',
        'import { subscribe } from "$lib/transport/events.js";',
        'import { helper } from "./helper.js";',
        'import { other } from "../other/helper.js";',
        "export { formatDate, Button, subscribe, helper, other };",
      ].join("\n"),
      "src/lib/shared/nested/utils.js",
    );

    expect(restrictedImportMessages(messages)).toEqual([]);
  });

  it("blocks deep cross-feature imports across src/lib/features/*", async () => {
    const cases = [
      {
        filePath: "src/lib/features/tasks/TaskCard.svelte",
        imports: [
          'import { ProjectBadge } from "$lib/features/projects/ProjectBadge.svelte";',
          'import { helper } from "$lib/features/projects/internal/helper.js";',
          'import { ProjectBadge as RelBadge } from "../projects/ProjectBadge.svelte";',
          'import { helper as RelHelper } from "../../features/projects/internal/helper.js";',
        ],
      },
      {
        filePath: "src/lib/features/tasks/components/TaskRow.svelte",
        imports: [
          'import { ProjectBadge } from "$lib/features/projects/ProjectBadge.svelte";',
          'import { ProjectBadge as RelBadge } from "../../projects/ProjectBadge.svelte";',
          'import { helper } from "../../../features/projects/internal/helper.js";',
        ],
      },
      {
        filePath: "src/lib/features/tasks/state/tasksStore.svelte.js",
        imports: [
          'import { projectsStore } from "$lib/features/projects/state/projectsStore.svelte.js";',
          'import { projectsStore as RelStore } from "../../projects/state/projectsStore.svelte.js";',
        ],
      },
    ];

    for (const { filePath, imports } of cases) {
      for (const importLine of imports) {
        const code = filePath.endsWith(".svelte")
          ? `<script>\n  ${importLine}\n</script>`
          : `${importLine}\nexport {};`;
        const messages = await lintText(code, filePath);
        const restricted = restrictedImportMessages(messages);
        expect(restricted, `${filePath} -> ${importLine}`).toHaveLength(1);
        expect(restricted[0].severity).toBe(2);
      }
    }
  });

  it("allows shallow cross-feature barrels, intra-feature relative imports, and shared/transport imports", async () => {
    const rootFeatureMessages = await lintText(
      [
        'import { ProjectSummary } from "$lib/features/projects";',
        'import { WorkflowSummary } from "$lib/features/workflows/index.js";',
        'import { IssueSummary } from "../issues";',
        'import { TaskItem } from "./TaskItem.svelte";',
        'import { helper } from "./internal/helper.js";',
        'import { formatDate } from "$lib/shared/date.js";',
        'import { listTasks } from "$lib/transport/tasks.js";',
        'import { Button } from "$lib/ui";',
        "export { ProjectSummary, WorkflowSummary, IssueSummary, TaskItem, helper, formatDate, listTasks, Button };",
      ].join("\n"),
      "src/lib/features/tasks/TaskList.js",
    );
    expect(restrictedImportMessages(rootFeatureMessages)).toEqual([]);

    const nestedFeatureMessages = await lintText(
      [
        'import { tasksStore } from "../state/tasksStore.svelte.js";',
        'import { formatTitle } from "./helpers.js";',
        'import { ProjectSummary } from "$lib/features/projects";',
        'import { IssueSummary } from "../../issues";',
        'import { formatDate } from "../../../shared/date.js";',
        "export { tasksStore, formatTitle, ProjectSummary, IssueSummary, formatDate };",
      ].join("\n"),
      "src/lib/features/tasks/components/TaskRow.js",
    );
    expect(restrictedImportMessages(nestedFeatureMessages)).toEqual([]);
  });

  it("blocks @tauri-apps/* imports outside src/lib/desktop/ and src/lib/transport/", async () => {
    const blockedFiles = [
      "src/App.svelte",
      "src/lib/app/appStores.svelte.ts",
      "src/lib/app/createAppShell.svelte.ts",
      "src/lib/app/components/Sidebar.svelte",
    ];
    const blockedImports = [
      'import { invoke } from "@tauri-apps/api/core";',
      'import { listen } from "@tauri-apps/api/event";',
      'import { open } from "@tauri-apps/plugin-dialog";',
    ];

    for (const filePath of blockedFiles) {
      for (const importLine of blockedImports) {
        const code = filePath.endsWith(".svelte")
          ? `<script>\n  ${importLine}\n</script>`
          : `${importLine}\nexport {};`;
        const messages = await lintText(code, filePath);
        const restricted = restrictedImportMessages(messages);
        expect(restricted, `${filePath} -> ${importLine}`).toHaveLength(1);
        expect(restricted[0].severity).toBe(2);
      }
    }

    const allowedMessages = await lintText(
      'import { open } from "@tauri-apps/plugin-dialog";\nexport { open };',
      "src/lib/desktop/system.js",
    );
    expect(restrictedImportMessages(allowedMessages)).toEqual([]);
  });

  it("blocks deep cross-feature imports from src/App.svelte and src/lib/app/**", async () => {
    const blockedFiles = [
      "src/App.svelte",
      "src/lib/app/appStores.svelte.ts",
      "src/lib/app/components/AppOverlays.svelte",
    ];
    const importLine =
      'import { tasksStore } from "$lib/features/tasks/state/tasksStore.svelte.js";';

    for (const filePath of blockedFiles) {
      const code = filePath.endsWith(".svelte")
        ? `<script>\n  ${importLine}\n</script>`
        : `${importLine}\nexport {};`;
      const messages = await lintText(code, filePath);
      const restricted = restrictedImportMessages(messages);
      expect(restricted, `${filePath} -> ${importLine}`).toHaveLength(1);
      expect(restricted[0].severity).toBe(2);
    }
  });

  it('enforces layer boundaries on .ts, .svelte.ts, and <script lang="ts"> files', async () => {
    const blockedCases = [
      {
        filePath: "src/lib/features/tasks/api.ts",
        importLine: 'import { invoke } from "@tauri-apps/api/core";',
      },
      {
        filePath: "src/lib/features/tasks/state/tasksStore.svelte.ts",
        importLine:
          'import { projectsStore } from "$lib/features/projects/state/projectsStore.svelte.ts";',
      },
      {
        filePath: "src/lib/features/tasks/TaskCard.svelte",
        importLine:
          'import type { ProjectBadgeProps } from "$lib/features/projects/ProjectBadge.svelte";',
        svelteLangTs: true,
      },
      {
        filePath: "src/lib/shared/utils/typed.ts",
        importLine: 'import { TaskCard } from "$lib/features/tasks";',
      },
      {
        filePath: "src/lib/shared/state/typed.svelte.ts",
        importLine: 'import { tray } from "../../desktop/tray.ts";',
      },
      {
        filePath: "src/lib/app/appStores.svelte.ts",
        importLine: 'import { invoke } from "@tauri-apps/api/core";',
      },
      {
        filePath: "src/App.svelte",
        importLine:
          'import { tasksStore } from "$lib/features/tasks/state/tasksStore.svelte.ts";',
        svelteLangTs: true,
      },
    ];

    for (const { filePath, importLine, svelteLangTs } of blockedCases) {
      const code = filePath.endsWith(".svelte")
        ? `<script${svelteLangTs ? ' lang="ts"' : ""}>\n  ${importLine}\n</script>`
        : `${importLine}\nexport {};`;
      const messages = await lintText(code, filePath);
      const restricted = restrictedImportMessages(messages);
      expect(restricted, `${filePath} -> ${importLine}`).toHaveLength(1);
      expect(restricted[0].severity).toBe(2);
    }

    const allowedRootFeatureTs = await lintText(
      [
        'import { ProjectSummary } from "$lib/features/projects";',
        'import { WorkflowSummary } from "$lib/features/workflows/index.ts";',
        'import { TaskSummary } from "$lib/features/tasks/index.svelte.ts";',
        'import { formatDate } from "$lib/shared/date.ts";',
        'import { listTasks } from "$lib/transport/tasks.ts";',
        'import { Button } from "$lib/ui";',
        "export interface TaskViewModel { id: string }",
        "export { ProjectSummary, WorkflowSummary, TaskSummary, formatDate, listTasks, Button };",
      ].join("\n"),
      "src/lib/features/issues/IssueList.ts",
    );
    expect(allowedRootFeatureTs).toEqual([]);

    const allowedTransportTs = await lintText(
      'import { invoke } from "@tauri-apps/api/core";\nexport function callApi<T>(cmd: string): Promise<T> { return invoke<T>(cmd); }\n',
      "src/lib/transport/ipc.ts",
    );
    expect(allowedTransportTs).toEqual([]);

    const allowedDesktopSvelteTs = await lintText(
      '<script lang="ts">\n  import { open } from "@tauri-apps/plugin-dialog";\n  interface Props { label: string }\n  let { label }: Props = $props();\n  void open;\n</script>\n<span>{label}</span>\n',
      "src/lib/desktop/Shell.svelte",
    );
    expect(allowedDesktopSvelteTs).toEqual([]);
  });
});
