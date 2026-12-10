import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_REPEAT_COUNT = 25;

const REPEAT_EACH_ENV_VAR = "PLAYWRIGHT_REPEAT_EACH";
const REPEAT_EACH_FLAG = "--repeat-each";
const BLOCKED_FORWARD_FLAGS = ["--retries", "--reporter"];
const IGNORED_TEST_STATUSES = new Set(["passed", "skipped"]);

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const PROJECT_ROOT = path.resolve(path.dirname(SCRIPT_PATH), "..");

/**
 * Parses CLI arguments for detect-flaky-playwright.
 * Strips a leading "--" separator (forwarded by pnpm) and extracts an optional
 * "--repeat-each" override while forwarding remaining args to Playwright.
 */
export function parseCliArgs(argv) {
  const rawArgs = argv[0] === "--" ? argv.slice(1) : [...argv];
  let repeatCount = DEFAULT_REPEAT_COUNT;
  const playwrightArgs = [];

  for (let i = 0; i < rawArgs.length; i += 1) {
    const arg = rawArgs[i];
    if (arg === REPEAT_EACH_FLAG && rawArgs[i + 1] !== undefined) {
      repeatCount = parsePositiveInt(rawArgs[i + 1], REPEAT_EACH_FLAG);
      i += 1;
    } else if (arg.startsWith(`${REPEAT_EACH_FLAG}=`)) {
      repeatCount = parsePositiveInt(
        arg.slice(REPEAT_EACH_FLAG.length + 1),
        REPEAT_EACH_FLAG,
      );
    } else {
      playwrightArgs.push(arg);
    }
  }

  return { repeatCount, playwrightArgs };
}

function parsePositiveInt(rawValue, flagName) {
  const trimmed = String(rawValue).trim();
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid ${flagName} "${rawValue}": expected positive integer`,
    );
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`Invalid ${flagName} "${rawValue}": must be >= 1`);
  }
  return value;
}

/**
 * Builds Playwright CLI arguments enforcing repeat count, zero retries, and
 * the failures-only reporter.
 */
export function buildPlaywrightArgs({
  repeatCount = DEFAULT_REPEAT_COUNT,
  reporterPath = SCRIPT_PATH,
  extraArgs = [],
} = {}) {
  const filteredArgs = extraArgs.filter(
    (arg, index, list) =>
      !BLOCKED_FORWARD_FLAGS.some(
        (flag) =>
          arg === flag ||
          arg.startsWith(`${flag}=`) ||
          (index > 0 && list[index - 1] === flag),
      ),
  );

  return [
    "exec",
    "playwright",
    "test",
    `${REPEAT_EACH_FLAG}=${repeatCount}`,
    "--retries=0",
    `--reporter=${reporterPath}`,
    ...filteredArgs,
  ];
}

/**
 * Strips ANSI escape sequences from Playwright error output for readable logs.
 */
export function stripAnsi(text) {
  // eslint-disable-next-line no-control-regex
  return String(text ?? "").replace(/\u001b\[[0-9;]*m/g, "");
}

/**
 * Builds a stable test key and readable label from a Playwright TestCase.
 */
export function describeTestCase(test, cwd = PROJECT_ROOT) {
  const rawFile = test?.location?.file;
  const relFile = rawFile
    ? path.relative(cwd, rawFile).replaceAll("\\", "/")
    : "unknown";
  const line = test?.location?.line ?? 0;
  const location = line > 0 ? `${relFile}:${line}` : relFile;
  const titleParts =
    typeof test?.titlePath === "function"
      ? test.titlePath().filter(Boolean)
      : [test?.title].filter(Boolean);
  // Omit redundant project/file prefixes from titlePath when already in location
  const cleanedParts =
    titleParts.length > 2 && titleParts[1]?.endsWith(".spec.js")
      ? titleParts.slice(2)
      : titleParts;
  const title = cleanedParts.join(" › ") || test?.title || "unnamed test";

  return {
    key: `${location}::${title}`,
    location,
    title,
  };
}

/**
 * Aggregates individual failed test run records by test identity.
 */
export function summarizeFailures(failures) {
  const byTest = new Map();

  for (const entry of failures) {
    let group = byTest.get(entry.key);
    if (!group) {
      group = {
        key: entry.key,
        location: entry.location,
        title: entry.title,
        failures: [],
      };
      byTest.set(entry.key, group);
    }
    group.failures.push(entry);
  }

  return Array.from(byTest.values()).sort(
    (a, b) =>
      b.failures.length - a.failures.length ||
      a.location.localeCompare(b.location),
  );
}

/**
 * Formats a single failed repeat run line + error detail.
 */
export function formatFailureEvent(entry) {
  const runNumber = entry.repeatIndex + 1;
  const header = `FAIL [run #${runNumber}] ${entry.location} › ${entry.title} (${entry.status}, ${entry.durationMs}ms)`;
  if (!entry.errorMessage) {
    return header;
  }
  const indented = entry.errorMessage
    .split(/\r?\n/)
    .slice(0, 12)
    .map((line) => `  ${line}`)
    .join("\n");
  return `${header}\n${indented}`;
}

/**
 * Formats the end-of-run summary. Emits only failed tests and omits passing ones.
 */
export function formatSummaryReport({
  failures,
  globalErrors = [],
  totalRuns,
  repeatCount,
}) {
  const lines = [];
  const grouped = summarizeFailures(failures);

  if (grouped.length === 0 && globalErrors.length === 0) {
    lines.push(
      `Flaky test check passed: 0 failures across ${repeatCount} repeats (${totalRuns} test runs).`,
    );
    return lines.join("\n");
  }

  lines.push("");
  lines.push(
    `Flaky test check failed: ${grouped.length} test(s) failed (${failures.length} failure(s) across ${totalRuns} test runs, repeat-each=${repeatCount}):`,
  );

  for (const group of grouped) {
    const runsList = group.failures
      .map((f) => `#${f.repeatIndex + 1} (${f.status})`)
      .join(", ");
    lines.push("");
    lines.push(
      `- ${group.location} › ${group.title} — failed ${group.failures.length}/${repeatCount} runs [${runsList}]`,
    );
    const firstError = group.failures.find((f) => f.errorMessage)?.errorMessage;
    if (firstError) {
      const preview = firstError
        .split(/\r?\n/)
        .slice(0, 8)
        .map((line) => `    ${line}`)
        .join("\n");
      lines.push(preview);
    }
  }

  if (globalErrors.length > 0) {
    lines.push("");
    lines.push(`Global Playwright errors (${globalErrors.length}):`);
    for (const err of globalErrors) {
      lines.push(`- ${err}`);
    }
  }

  return lines.join("\n");
}

function extractErrorMessage(result) {
  const errors = Array.isArray(result?.errors) ? result.errors : [];
  if (errors.length === 0 && result?.error) {
    errors.push(result.error);
  }
  const messages = errors
    .map((err) => stripAnsi(err?.message || err?.value || String(err)).trim())
    .filter(Boolean);
  return messages.join("\n---\n");
}

/**
 * Playwright custom reporter that omits passing tests and reports only failures.
 */
export default class FailuresOnlyReporter {
  constructor(options = {}) {
    this.repeatCount = Number(
      options?.repeatCount ??
        process.env[REPEAT_EACH_ENV_VAR] ??
        DEFAULT_REPEAT_COUNT,
    );
    this.totalRuns = 0;
    this.failures = [];
    this.globalErrors = [];
  }

  printsToStdio() {
    return true;
  }

  onBegin(config, suite) {
    this.repeatCount = Number(
      process.env[REPEAT_EACH_ENV_VAR] ??
        config?.projects?.[0]?.repeatEach ??
        this.repeatCount ??
        DEFAULT_REPEAT_COUNT,
    );
    const plannedCount =
      typeof suite?.allTests === "function" ? suite.allTests().length : 0;
    console.log(
      `Running ${plannedCount} Playwright test executions (repeat-each=${this.repeatCount}, reporting failures only)...`,
    );
  }

  onTestEnd(test, result) {
    this.totalRuns += 1;
    const status = result?.status ?? "unknown";
    if (IGNORED_TEST_STATUSES.has(status)) {
      return;
    }

    const { key, location, title } = describeTestCase(test);
    const entry = {
      key,
      location,
      title,
      repeatIndex: test?.repeatEachIndex ?? 0,
      status,
      durationMs: Math.round(result?.duration ?? 0),
      errorMessage: extractErrorMessage(result),
    };
    this.failures.push(entry);
    console.error(formatFailureEvent(entry));
  }

  onError(error) {
    const message = stripAnsi(
      error?.message || error?.stack || String(error),
    ).trim();
    this.globalErrors.push(message);
    console.error(`ERROR: ${message}`);
  }

  onEnd() {
    const report = formatSummaryReport({
      failures: this.failures,
      globalErrors: this.globalErrors,
      totalRuns: this.totalRuns,
      repeatCount: this.repeatCount,
    });
    if (this.failures.length > 0 || this.globalErrors.length > 0) {
      console.error(report);
    } else {
      console.log(report);
    }
  }
}

async function runCli() {
  const { repeatCount, playwrightArgs } = parseCliArgs(process.argv.slice(2));
  const args = buildPlaywrightArgs({
    repeatCount,
    reporterPath: SCRIPT_PATH,
    extraArgs: playwrightArgs,
  });

  const child = spawn("pnpm", args, {
    cwd: PROJECT_ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      [REPEAT_EACH_ENV_VAR]: String(repeatCount),
    },
  });

  const exitCode = await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code, signal) => {
      if (signal) {
        resolve(1);
        return;
      }
      resolve(code ?? 1);
    });
  });

  process.exit(exitCode);
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(SCRIPT_PATH);

if (isDirectExecution) {
  await runCli();
}
