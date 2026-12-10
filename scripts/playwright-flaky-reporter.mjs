import path from "node:path";

const IGNORED_TEST_STATUSES = new Set(["passed", "skipped"]);
const MAX_EVENT_ERROR_LINES = 12;
const MAX_SUMMARY_ERROR_LINES = 8;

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
export function describeTestCase(test, cwd = process.cwd()) {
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
 * Aggregates individual failed test run records by test identity and classifies
 * partial failures across repeats as flaky.
 */
export function summarizeFailures(failures, runCountsByTest = new Map()) {
  const byTest = new Map();

  for (const entry of failures) {
    let group = byTest.get(entry.key);
    if (!group) {
      const counts = runCountsByTest.get(entry.key);
      const totalForTest = counts?.total ?? 0;
      const passedForTest = counts?.passed ?? 0;
      group = {
        key: entry.key,
        location: entry.location,
        title: entry.title,
        totalRuns: totalForTest,
        passedRuns: passedForTest,
        failures: [],
        isFlaky: false,
      };
      byTest.set(entry.key, group);
    }
    group.failures.push(entry);
    group.isFlaky = group.passedRuns > 0 || entry.outcome === "flaky";
  }

  return Array.from(byTest.values()).sort(
    (a, b) =>
      Number(b.isFlaky) - Number(a.isFlaky) ||
      b.failures.length - a.failures.length ||
      a.location.localeCompare(b.location),
  );
}

/**
 * Formats a single failed repeat run line and indented error preview.
 */
export function formatFailureEvent(entry) {
  const runNumber = entry.repeatIndex + 1;
  const header = `FAIL [run #${runNumber}] ${entry.location} › ${entry.title} (${entry.status}, ${entry.durationMs}ms)`;
  if (!entry.errorMessage) {
    return header;
  }
  const indented = entry.errorMessage
    .split(/\r?\n/)
    .slice(0, MAX_EVENT_ERROR_LINES)
    .map((line) => `  ${line}`)
    .join("\n");
  return `${header}\n${indented}`;
}

/**
 * Formats the end-of-run summary, reporting only flaky/failed tests and errors.
 */
export function formatSummaryReport({
  failures,
  globalErrors = [],
  runCountsByTest = new Map(),
  totalRuns,
  repeatCount,
  runStatus = "passed",
}) {
  const lines = [];
  const grouped = summarizeFailures(failures, runCountsByTest);
  const hasUnexpectedRunStatus =
    runStatus !== undefined && runStatus !== "passed";

  if (
    grouped.length === 0 &&
    globalErrors.length === 0 &&
    !hasUnexpectedRunStatus
  ) {
    return `Flaky test check passed: 0 failures across ${repeatCount} repeats (${totalRuns} test runs).`;
  }

  const flakyCount = grouped.filter((group) => group.isFlaky).length;
  lines.push("");
  lines.push(
    `Flaky test check failed: ${grouped.length} test(s) failed (${flakyCount} flaky, ${failures.length} failure(s) across ${totalRuns} test runs, repeat-each=${repeatCount}, status=${runStatus}):`,
  );

  for (const group of grouped) {
    const label = group.isFlaky ? "FLAKY" : "FAILED";
    const totalForTest = group.totalRuns || repeatCount;
    const runsList = group.failures
      .map((f) => `#${f.repeatIndex + 1} (${f.status})`)
      .join(", ");
    lines.push("");
    lines.push(
      `- [${label}] ${group.location} › ${group.title} — failed ${group.failures.length}/${totalForTest} runs [${runsList}]`,
    );
    const firstError = group.failures.find((f) => f.errorMessage)?.errorMessage;
    if (firstError) {
      const preview = firstError
        .split(/\r?\n/)
        .slice(0, MAX_SUMMARY_ERROR_LINES)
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
 * Playwright custom reporter that ignores passing tests and non-error logs,
 * reporting only flaky tests, failures, and global Playwright errors.
 */
export default class PlaywrightFlakyReporter {
  constructor(options = {}) {
    this.repeatCount = Number(options?.repeatCount ?? 1);
    this.totalRuns = 0;
    this.failures = [];
    this.globalErrors = [];
    this.runCountsByTest = new Map();
  }

  printsToStdio() {
    return true;
  }

  onBegin(config) {
    const projectRepeat = config?.projects?.[0]?.repeatEach;
    if (projectRepeat != null) {
      this.repeatCount = Number(projectRepeat);
    }
  }

  // Intentionally ignore worker and webServer stdout/stderr logs.
  onStdOut() {}

  onStdErr() {}

  onTestEnd(test, result) {
    this.totalRuns += 1;
    const status = result?.status ?? "unknown";
    const outcome = typeof test?.outcome === "function" ? test.outcome() : null;
    const { key, location, title } = describeTestCase(test);

    if (outcome === "skipped" || status === "skipped") {
      return;
    }

    let counts = this.runCountsByTest.get(key);
    if (!counts) {
      counts = { total: 0, passed: 0, failed: 0 };
      this.runCountsByTest.set(key, counts);
    }
    counts.total += 1;

    if (IGNORED_TEST_STATUSES.has(status) || outcome === "expected") {
      counts.passed += 1;
      return;
    }

    counts.failed += 1;
    const entry = {
      key,
      location,
      title,
      repeatIndex: test?.repeatEachIndex ?? 0,
      status,
      outcome,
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

  onEnd(result) {
    const runStatus = result?.status ?? "passed";
    const report = formatSummaryReport({
      failures: this.failures,
      globalErrors: this.globalErrors,
      runCountsByTest: this.runCountsByTest,
      totalRuns: this.totalRuns,
      repeatCount: this.repeatCount,
      runStatus,
    });
    if (
      this.failures.length > 0 ||
      this.globalErrors.length > 0 ||
      runStatus !== "passed"
    ) {
      console.error(report);
    } else {
      console.log(report);
    }
  }
}
