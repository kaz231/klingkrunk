import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium, defineConfig, devices } from "@playwright/test";

function resolvePort(rawValue, fallback = 4173) {
  if (rawValue === undefined || rawValue === null) return fallback;
  const trimmed = String(rawValue).trim();
  if (trimmed === "") return fallback;
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid PLAYWRIGHT_PORT "${rawValue}": expected integer 1..65535`,
    );
  }
  const port = Number(trimmed);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `Invalid PLAYWRIGHT_PORT "${rawValue}": must be between 1 and 65535`,
    );
  }
  return port;
}

function findCachedChromiumExecutable() {
  const browsersRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH?.trim() ||
    path.join(os.homedir(), "Library", "Caches", "ms-playwright");

  if (fs.existsSync(browsersRoot)) {
    const entries = fs.readdirSync(browsersRoot);

    const headlessDirs = entries
      .filter((name) => /^chromium_headless_shell-\d+$/.test(name))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const dir of headlessDirs) {
      for (const rel of [
        ["chrome-headless-shell-mac-arm64", "chrome-headless-shell"],
        ["chrome-headless-shell-mac-x64", "chrome-headless-shell"],
        ["chrome-headless-shell-linux64", "chrome-headless-shell"],
      ]) {
        const candidate = path.join(browsersRoot, dir, ...rel);
        if (fs.existsSync(candidate)) return candidate;
      }
    }

    const chromiumDirs = entries
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const dir of chromiumDirs) {
      for (const rel of [
        [
          "chrome-mac-arm64",
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
          "Google Chrome for Testing",
        ],
        [
          "chrome-mac-x64",
          "Google Chrome for Testing.app",
          "Contents",
          "MacOS",
          "Google Chrome for Testing",
        ],
        ["chrome-linux64", "chrome"],
      ]) {
        const candidate = path.join(browsersRoot, dir, ...rel);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }

  return undefined;
}

function resolveBrowserLaunchUse() {
  const envPath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim();
  if (envPath && fs.existsSync(envPath)) {
    return { launchOptions: { executablePath: envPath } };
  }

  try {
    const defaultExecutable = chromium.executablePath();
    if (defaultExecutable && fs.existsSync(defaultExecutable)) {
      // Let Playwright launch its matching headless shell natively instead of
      // forcing the full Chrome for Testing .app via launchOptions.executablePath.
      return {};
    }
  } catch {
    // Fall back to local cache / system Chrome below.
  }

  const cachedExecutable = findCachedChromiumExecutable();
  if (cachedExecutable) {
    return { launchOptions: { executablePath: cachedExecutable } };
  }

  const systemChromePath =
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
  return fs.existsSync(systemChromePath) ? { channel: "chrome" } : {};
}

const port = resolvePort(process.env.PLAYWRIGHT_PORT, 4173);
const baseURL = `http://127.0.0.1:${port}`;
const sandboxStaticMode = process.env.PLAYWRIGHT_SANDBOX_STATIC === "1";
const includePerfSpec =
  process.env.PLAYWRIGHT_PERF === "1" ||
  process.argv.some((arg) => arg.includes("perf.spec.js"));
const browserLaunchUse = resolveBrowserLaunchUse();

export default defineConfig({
  testDir: "./tests/e2e",
  ...(includePerfSpec
    ? {
        testMatch: /perf\.spec\.js/,
        fullyParallel: false,
        workers: 1,
      }
    : {
        testMatch: /.*\.spec\.js/,
        testIgnore: /perf\.spec\.js/,
        fullyParallel: true,
        workers: process.env.CI
          ? 4
          : Math.min(6, Math.max(2, Math.floor(os.cpus().length / 2))),
      }),
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  timeout: 15_000,
  expect: {
    timeout: 5_000,
  },
  outputDir: "test-results",
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report" }],
  ],
  use: {
    baseURL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    actionTimeout: 5_000,
    navigationTimeout: 10_000,
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        ...browserLaunchUse,
      },
    },
  ],
  ...(sandboxStaticMode
    ? {}
    : {
        webServer: {
          command: `pnpm exec vite preview --port ${port} --strictPort --host 127.0.0.1`,
          url: baseURL,
          reuseExistingServer: process.env.PLAYWRIGHT_REUSE_SERVER === "1",
          timeout: 20_000,
        },
      }),
});
