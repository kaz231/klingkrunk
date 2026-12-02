import { defineConfig, globalIgnores } from "eslint/config";
import { builtinRules } from "eslint/use-at-your-own-risk";
import svelte from "eslint-plugin-svelte";
import svelteConfig from "./svelte.config.js";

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

export default defineConfig([
  globalIgnores([
    "dist/**",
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
    },
  },
  {
    files: ["src/**/*.js", "src/**/*.svelte"],
    languageOptions: {
      globals: browserGlobals,
    },
  },
  {
    files: ["scripts/**/*.{js,mjs}", "*.config.js", "*.config.mjs"],
    languageOptions: {
      globals: nodeGlobals,
    },
  },
]);
