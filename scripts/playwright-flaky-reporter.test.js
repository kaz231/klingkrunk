// @vitest-environment node
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import PlaywrightFlakyReporter, {
  describeTestCase,
  formatFailureEvent,
  formatSummaryReport,
  summarizeFailures,
} from "./playwright-flaky-reporter.mjs";

describe("playwright-flaky-reporter", () => {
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

  it("summarizes failures and distinguishes flaky tests from consistent failures", () => {
    const runCountsByTest = new Map([
      ["a", { total: 25, passed: 23, failed: 2 }],
      ["b", { total: 25, passed: 0, failed: 25 }],
    ]);

    const grouped = summarizeFailures(
      [
        {
          key: "b",
          location: "tests/e2e/b.spec.js:20",
          title: "broken B",
          repeatIndex: 0,
          status: "timedOut",
          durationMs: 15000,
          errorMessage: "timeout",
        },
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
          key: "a",
          location: "tests/e2e/a.spec.js:10",
          title: "flaky A",
          repeatIndex: 4,
          status: "failed",
          durationMs: 900,
          errorMessage: "boom 2",
        },
      ],
      runCountsByTest,
    );

    expect(grouped).toHaveLength(2);
    expect(grouped[0].location).toBe("tests/e2e/a.spec.js:10");
    expect(grouped[0].isFlaky).toBe(true);
    expect(grouped[0].failures).toHaveLength(2);
    expect(grouped[1].location).toBe("tests/e2e/b.spec.js:20");
    expect(grouped[1].isFlaky).toBe(false);
    expect(grouped[1].failures).toHaveLength(1);
  });

  it("formats failure event and summary report with only failed/flaky tests", () => {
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
      runCountsByTest: new Map([["a", { total: 25, passed: 24, failed: 1 }]]),
      totalRuns: 25,
      repeatCount: 25,
      runStatus: "failed",
    });
    expect(failSummary).toContain("1 test(s) failed (1 flaky");
    expect(failSummary).toContain("[FLAKY]");
    expect(failSummary).toContain("failed 1/25 runs [#3 (failed)]");
    expect(failSummary).toContain("Expected 1 to be 2");

    const passSummary = formatSummaryReport({
      failures: [],
      totalRuns: 25,
      repeatCount: 25,
      runStatus: "passed",
    });
    expect(passSummary).toBe(
      "Flaky test check passed: 0 failures across 25 repeats (25 test runs).",
    );
  });

  it("ignores passing/skipped tests, expected failures, and stdout/stderr logs", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const errSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const reporter = new PlaywrightFlakyReporter();
      expect(reporter.printsToStdio()).toBe(true);

      reporter.onBegin({ projects: [{ repeatEach: 25 }] });
      expect(logSpy).not.toHaveBeenCalled();

      // Worker/webServer logs are ignored
      reporter.onStdOut("noisy worker stdout\n");
      reporter.onStdErr("noisy worker stderr\n");
      expect(logSpy).not.toHaveBeenCalled();
      expect(errSpy).not.toHaveBeenCalled();

      reporter.onTestEnd(
        {
          location: { file: "/repo/tests/e2e/pass.spec.js", line: 10 },
          title: "passing test",
          titlePath: () => ["passing test"],
          repeatEachIndex: 0,
          outcome: () => "expected",
        },
        { status: "passed", duration: 100, errors: [] },
      );

      reporter.onTestEnd(
        {
          location: { file: "/repo/tests/e2e/expected-fail.spec.js", line: 15 },
          title: "expected fail test",
          titlePath: () => ["expected fail test"],
          repeatEachIndex: 0,
          outcome: () => "expected",
        },
        { status: "failed", duration: 100, errors: [{ message: "expected" }] },
      );

      reporter.onTestEnd(
        {
          location: { file: "/repo/tests/e2e/flaky.spec.js", line: 22 },
          title: "flaky test",
          titlePath: () => ["flaky test"],
          repeatEachIndex: 0,
          outcome: () => "expected",
        },
        { status: "passed", duration: 120, errors: [] },
      );

      reporter.onTestEnd(
        {
          location: { file: "/repo/tests/e2e/flaky.spec.js", line: 22 },
          title: "flaky test",
          titlePath: () => ["flaky test"],
          repeatEachIndex: 3,
          outcome: () => "unexpected",
        },
        {
          status: "failed",
          duration: 320,
          errors: [{ message: "\u001b[31mAssertion failed\u001b[39m" }],
        },
      );

      reporter.onError({ message: "\u001b[31mGlobal worker crash\u001b[39m" });

      expect(errSpy).toHaveBeenCalledTimes(2);
      expect(errSpy.mock.calls[0][0]).toContain("flaky test");
      expect(errSpy.mock.calls[0][0]).toContain("Assertion failed");
      expect(errSpy.mock.calls[1][0]).toContain("ERROR: Global worker crash");

      reporter.onEnd({ status: "failed" });
      const summaryCall = errSpy.mock.calls[2][0];
      expect(summaryCall).toContain("[FLAKY]");
      expect(summaryCall).toContain("flaky test");
      expect(summaryCall).toContain("failed 1/2 runs");
      expect(summaryCall).toContain("Global worker crash");
      expect(summaryCall).not.toContain("passing test");
      expect(summaryCall).not.toContain("expected fail test");
      expect(logSpy).not.toHaveBeenCalled();
    } finally {
      logSpy.mockRestore();
      errSpy.mockRestore();
    }
  });
});
