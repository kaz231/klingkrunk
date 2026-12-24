import { defineConfig, globalIgnores } from "eslint/config";
import { builtinRules } from "eslint/use-at-your-own-risk";
import betterTailwindcss from "eslint-plugin-better-tailwindcss";
import { getDefaultSelectors } from "eslint-plugin-better-tailwindcss/defaults";
import {
  MatcherType,
  SelectorKind,
} from "eslint-plugin-better-tailwindcss/types";
import svelte from "eslint-plugin-svelte";
import svelteConfig from "./svelte.config.js";

const DESIGN_SYSTEM_RESTRICTED_CLASSES = [
  {
    pattern: "(?:^|:)[a-z][a-z0-9-]*-\\[#[0-9a-fA-F]{3,8}(?:/[0-9]+)?\\]$",
    message:
      "Raw hex color utility is disallowed; use a design token class from src/lib/shared/ui/tokens.",
  },
  {
    pattern:
      "(?:^|:)[a-z][a-z0-9-]*-\\[(?:rgba?|hsla?|oklch|oklab|lch|lab)\\(.*\\)\\]$",
    message:
      "Raw color function utility is disallowed; use a design token class from src/lib/shared/ui/tokens.",
  },
  {
    pattern:
      "(?:^|:)-?[a-z][a-z0-9-]*-\\[(?:0*[1-9]\\d*(?:\\.\\d+)?|0*\\.\\d*[1-9]\\d*)(?:px|rem|em|pt|ch|vw|vh|dvh|svh)\\]$",
    message:
      "Hardcoded arbitrary value is disallowed; use a design token scale class.",
  },
  {
    pattern:
      "(?:^|:)(?:bg|text|border|ring|outline|fill|stroke|from|via|to|divide|decoration|accent|caret|shadow|placeholder)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-[0-9]{2,3}(?:/[0-9]+)?$",
    message:
      "Raw Tailwind palette color is disallowed; use a semantic color token from src/lib/shared/ui/tokens/colors.css.",
  },
];

const jsRecommendedRules = Object.fromEntries(
  Array.from(builtinRules.entries())
    .filter(([, rule]) => rule.meta?.docs?.recommended)
    .map(([name]) => [name, "error"]),
);

const browserGlobals = {
  AbortController: "readonly",
  AbortSignal: "readonly",
  Blob: "readonly",
  CustomEvent: "readonly",
  DOMParser: "readonly",
  Element: "readonly",
  Event: "readonly",
  File: "readonly",
  FocusEvent: "readonly",
  FormData: "readonly",
  HTMLDialogElement: "readonly",
  HTMLElement: "readonly",
  HTMLInputElement: "readonly",
  HTMLTextAreaElement: "readonly",
  Headers: "readonly",
  InputEvent: "readonly",
  IntersectionObserver: "readonly",
  KeyboardEvent: "readonly",
  MouseEvent: "readonly",
  MutationObserver: "readonly",
  Node: "readonly",
  NodeFilter: "readonly",
  PointerEvent: "readonly",
  Request: "readonly",
  ResizeObserver: "readonly",
  Response: "readonly",
  TextDecoder: "readonly",
  TextEncoder: "readonly",
  URL: "readonly",
  URLSearchParams: "readonly",
  WebSocket: "readonly",
  alert: "readonly",
  atob: "readonly",
  btoa: "readonly",
  cancelAnimationFrame: "readonly",
  clearInterval: "readonly",
  clearTimeout: "readonly",
  confirm: "readonly",
  console: "readonly",
  crypto: "readonly",
  document: "readonly",
  fetch: "readonly",
  getComputedStyle: "readonly",
  getSelection: "readonly",
  localStorage: "readonly",
  matchMedia: "readonly",
  navigator: "readonly",
  performance: "readonly",
  queueMicrotask: "readonly",
  requestAnimationFrame: "readonly",
  sessionStorage: "readonly",
  setInterval: "readonly",
  setTimeout: "readonly",
  structuredClone: "readonly",
  window: "readonly",
};

const nodeGlobals = {
  Buffer: "readonly",
  URL: "readonly",
  console: "readonly",
  process: "readonly",
};

const MAX_LAYER_DEPTH = 8;

const TAURI_RESTRICTED_IMPORT_PATTERNS = [
  {
    regex: "^@tauri-apps(?:/|$)",
    message:
      "Direct @tauri-apps/* imports are disallowed in src/lib/features/** and src/lib/shared/**; route Tauri IPC through src/lib/transport/ or src/lib/desktop/.",
  },
];

const SHARED_LAYER_ALIAS_IMPORT_PATTERNS = [
  {
    regex: "^(?:\\$lib/|src/lib/|(?:\\.\\./)+lib/)(?:features|desktop)(?:/|$)",
    message:
      "src/lib/shared/** cannot import from src/lib/features/** or src/lib/desktop/**.",
  },
];

const CROSS_FEATURE_ALIAS_IMPORT_PATTERNS = [
  {
    regex:
      "^(?:\\$lib/|src/lib/|(?:\\.\\./)+|(?:\\.\\./)+lib/)features/[^/]+/(?!index(?:\\.(?:svelte\\.)?(?:js|mjs))?$)",
    message:
      "Deep cross-feature imports are disallowed; import from the feature's public entrypoint ($lib/features/<feature>) instead.",
  },
];

function createSharedLayerRelativeImportPattern(upLevels) {
  return {
    regex: `^(?:\\.\\./){${upLevels}}(?!\\.\\./)(?:features|desktop)(?:/|$)`,
    message:
      "src/lib/shared/** cannot import from src/lib/features/** or src/lib/desktop/**.",
  };
}

function createCrossFeatureRelativeImportPattern(upLevels) {
  return {
    regex: `^(?:\\.\\./){${upLevels}}(?!\\.\\./)[^/]+/(?!index(?:\\.(?:svelte\\.)?(?:js|mjs))?$)`,
    message:
      "Deep cross-feature imports are disallowed; import from the feature's public entrypoint ($lib/features/<feature>) instead.",
  };
}

const LAYER_BOUNDARY_CONFIGS = [
  {
    files: ["src/lib/shared/**/*.{js,mjs,svelte}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...TAURI_RESTRICTED_IMPORT_PATTERNS,
            ...SHARED_LAYER_ALIAS_IMPORT_PATTERNS,
          ],
        },
      ],
    },
  },
  ...Array.from({ length: MAX_LAYER_DEPTH }, (_, depth) => ({
    files: [`src/lib/shared/${"*/".repeat(depth)}*.{js,mjs,svelte}`],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...TAURI_RESTRICTED_IMPORT_PATTERNS,
            ...SHARED_LAYER_ALIAS_IMPORT_PATTERNS,
            createSharedLayerRelativeImportPattern(depth + 1),
          ],
        },
      ],
    },
  })),
  {
    files: ["src/lib/features/**/*.{js,mjs,svelte}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...TAURI_RESTRICTED_IMPORT_PATTERNS,
            ...CROSS_FEATURE_ALIAS_IMPORT_PATTERNS,
          ],
        },
      ],
    },
  },
  {
    files: ["src/lib/features/*.{js,mjs,svelte}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...TAURI_RESTRICTED_IMPORT_PATTERNS,
            ...CROSS_FEATURE_ALIAS_IMPORT_PATTERNS,
            {
              regex: "^\\./[^/]+/(?!index(?:\\.(?:svelte\\.)?(?:js|mjs))?$)",
              message:
                "Deep cross-feature imports are disallowed; import from the feature's public entrypoint ($lib/features/<feature>) instead.",
            },
          ],
        },
      ],
    },
  },
  ...Array.from({ length: MAX_LAYER_DEPTH }, (_, depth) => ({
    files: [`src/lib/features/${"*/".repeat(depth + 1)}*.{js,mjs,svelte}`],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            ...TAURI_RESTRICTED_IMPORT_PATTERNS,
            ...CROSS_FEATURE_ALIAS_IMPORT_PATTERNS,
            createCrossFeatureRelativeImportPattern(depth + 1),
          ],
        },
      ],
    },
  })),
];

export default defineConfig([
  globalIgnores([
    "dist/**",
    "target/**",
    "crates/**",
    "src-tauri/**",
    "node_modules/**",
    ".playwright/**",
    "playwright-report/**",
    "test-results/**",
  ]),
  {
    files: ["**/*.{js,mjs,svelte}"],
    rules: {
      ...jsRecommendedRules,
      "no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          ignoreRestSiblings: true,
        },
      ],
      "no-unused-expressions": "error",
      eqeqeq: ["error", "always", { null: "ignore" }],
    },
  },
  ...svelte.configs.recommended,
  ...svelte.configs.prettier,
  {
    files: ["**/*.svelte", "**/*.svelte.js"],
    languageOptions: {
      parserOptions: {
        svelteConfig,
      },
    },
    rules: {
      "svelte/no-target-blank": "error",
      "svelte/no-inline-styles": ["warn", { allowTransitions: true }],
    },
  },
  {
    files: ["src/**/*.{js,svelte}"],
    ignores: ["**/*.test.js", "**/*.bench.js"],
    ...betterTailwindcss.configs["recommended-warn"],
    settings: {
      "better-tailwindcss": {
        entryPoint: "src/app.css",
        selectors: [
          ...getDefaultSelectors(),
          {
            kind: SelectorKind.Variable,
            name: ".*_CLASSES$",
            match: [
              { type: MatcherType.String },
              { type: MatcherType.ObjectValue },
            ],
          },
        ],
      },
    },
    rules: {
      ...betterTailwindcss.configs["recommended-warn"].rules,
      "better-tailwindcss/enforce-consistent-line-wrapping": "off",
      "better-tailwindcss/no-restricted-classes": [
        "warn",
        {
          restrict: DESIGN_SYSTEM_RESTRICTED_CLASSES,
        },
      ],
    },
  },
  {
    files: ["src/**/*.js", "src/**/*.svelte"],
    languageOptions: {
      globals: browserGlobals,
    },
  },
  ...LAYER_BOUNDARY_CONFIGS,
  {
    files: ["src/**/*.{js,mjs,svelte}"],
    ignores: [
      "src/lib/desktop/**",
      "src/lib/transport/**",
      "src/lib/features/**",
      "src/lib/shared/**",
      "**/*.test.js",
      "**/*.bench.js",
    ],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@tauri-apps/plugin-dialog",
              message:
                "Direct @tauri-apps/plugin-dialog imports are only allowed in src/lib/desktop/ and src/lib/transport/.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["scripts/**/*.{js,mjs}", "*.config.js", "*.config.mjs"],
    languageOptions: {
      globals: nodeGlobals,
    },
  },
]);
