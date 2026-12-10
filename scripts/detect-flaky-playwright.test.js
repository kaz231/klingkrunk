// @vitest-environment node
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import FailuresOnlyReporter, {
  buildPlaywrightArgs,
  DEFAULT_REPEAT_COUNT,
  describeTestCase,
  formatFailureEvent,
  formatSummaryReport,
  parseCliArgs,
  summarizeFailures,
} from "./detect-flaky-playwright.mjs";

describe("detect-flaky-playwright helpers", () => {
  it("defaults repeatCount to 25 and forwards extra Playwright args", () => {
    expect(DEFAULT_REPEAT_COUNT).toBe(25);
    expect(parseCliArgs(["tests/e2e/smoke.spec.js"])).toEqual({
      repeatCount: 25,
      playwrightArgs: ["tests/e2e/smoke.spec.js"],
    });
    expect(
      parseCliArgs(["--", "--repeat-each", "5", "--grep", "boot"]),
    ).toEqual({
      repeatCount: 5,
      playwrightArgs: ["--grep", "boot"],
    });
    expect(parseCliArgs(["--repeat-each=10"])).toEqual({
      repeatCount: 10,
      playwrightArgs: [],
    });
  });

  it("rejects invalid repeat-each counts", () => {
    expect(() => parseCliArgs(["--repeat-each", "0"])).toThrow(/must be >= 1/);
    expect(() => parseCliArgs(["--repeat-each=abc"])).toThrow(
      /expected positive integer/,
    );
  });

  it("builds Playwright args with repeat-each=25, retries=0, and custom reporter", () => {
    const args = buildPlaywrightArgs({
      reporterPath: "/repo/scripts/detect-flaky-playwright.mjs",
      extraArgs: [
        "--retries",
        "2",
        "--reporter=list",
        "tests/e2e/smoke.spec.js",
      ],
    });
    expect(args).toEqual([
      "exec",
      "playwright",
      "test",
      "--repeat-each=25",
      "--retries=0",
      "--reporter=/repo/scripts/detect-flaky-playwright.mjs",
      "tests/e2e/smoke.spec.js",
    ]);
  });

  it("describes test cases using relative file path and trimmed titlePath", () => {
    const cwd = "/repo";
    const info = describeTestCase(
      {
        location: {
          file: path.join(cwd, "tests/e2e/smoke.spec.js"),
          line: 42,
        },
        title: "boots app",
        titlePath: () => [
          "chromium",
          "tests/e2e/smoke.spec.js",
          "Smoke Suite",
          "boots app",
        ],
      },
      cwd,
    );
    expect(info).toEqual({
      key: "tests/e2e/smoke.spec.js:42::Smoke Suite › boots app",
      location: "tests/e2e/smoke.spec.js:42",
      title: "Smoke Suite › boots app",
    });
  });

  it("summarizes failures grouped by test and omits passing tests", () => {
    const grouped = summarizeFailures([
      {
        key: "a",
        location: "tests/e2e/a.spec.js:10",
        title: "flaky A",
        repeatIndex: 1,
        status: "failed",
        durationMs: 1200,
        errorMessage: "boom 1",
      },
      {
        key: "b",
        location: "tests/e2e/b.spec.js:20",
        title: "flaky B",
        repeatIndex: 0,
        status: "timedOut",
        durationMs: 15000,
        errorMessage: "timeout",
      },
      {
        key: "a",
        location: "tests/e2e/a.spec.js:10",
        title: "flaky A",
        repeatIndex: 4,
        status: "failed",
        durationMs: 900,
        errorMessage: "boom 2",
      },
    ]);

    expect(grouped).toHaveLength(2);
    expect(grouped[0].location).toBe("tests/e2e/a.spec.js:10");
    expect(grouped[0].failures).toHaveLength(2);
    expect(grouped[1].location).toBe("tests/e2e/b.spec.js:20");
    expect(grouped[1].failures).toHaveLength(1);
  });

  it("formats failure event and summary report with only failed tests", () => {
    const entry = {
      key: "a",
      location: "tests/e2e/a.spec.js:10",
      title: "flaky A",
      repeatIndex: 2,
      status: "failed",
      durationMs: 450,
      errorMessage: "Expected 1 to be 2",
    };

    expect(formatFailureEvent(entry)).toContain(
      "FAIL [run #3] tests/e2e/a.spec.js:10 › flaky A (failed, 450ms)",
    );

    const failSummary = formatSummaryReport({
      failures: [entry],
      totalRuns: 25,
      repeatCount: 25,
    });
    expect(failSummary).toContain("1 test(s) failed");
    expect(failSummary).toContain("failed 1/25 runs [#3 (failed)]");
    expect(failSummary).toContain("Expected 1 to be 2");

    const passSummary = formatSummaryReport({
      failures: [],
      totalRuns: 25,
      repeatCount: 25,
    });
    expect(passSummary).toBe(
      "Flaky test check passed: 0 failures across 25 repeats (25 test runs).",
    );
  });

  it("FailuresOnlyReporter logs only failed tests and omits passing ones", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const reporter = new FailuresOnlyReporter({ repeatCount: 25 });
      reporter.onBegin({ repeatEach: 25 }, { allTests: () => [1, 2, 3] });

      reporter.onTestEnd(
        {
          location: { file: "/repo/tests/e2e/pass.spec.js", line: 10 },
          title: "passing test",
          titlePath: () => ["passing test"],
          repeatEachIndex: 0,
        },
        { status: "passed", duration: 100, errors: [] },
      );

      expect(errSpy).not.toHaveBeenCalled();

      reporter.onTestEnd(
        {
          location: { file: "/repo/tests/e2e/fail.spec.js", line: 22 },
          title: "failing test",
          titlePath: () => ["failing test"],
          repeatEachIndex: 3,
        },
        {
          status: "failed",
          duration: 320,
          errors: [{ message: "\u001b[31mAssertion failed\u001b[39m" }],
        },
      );

      expect(errSpy).toHaveBeenCalledTimes(1);
      expect(errSpy.mock.calls[0][0]).toContain("failing test");
      expect(errSpy.mock.calls[0][0]).toContain("Assertion failed");

      reporter.onEnd();
      const summaryCall = errSpy.mock.calls[1][0];
      expect(summaryCall).toContain("failing test");
      expect(summaryCall).not.toContain("passing test");
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
