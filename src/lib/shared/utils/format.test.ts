import { describe, it, expect } from "vitest";
import {
  formatBytes,
  formatDurationMs,
  formatCostUsd,
  safeHttpUrl,
  computeProgressPercent,
} from "./format.js";

describe("formatBytes", () => {
  it("returns 0 MB for zero, negative, null, undefined, NaN, and Infinity inputs", () => {
    expect(formatBytes(0)).toBe("0 MB");
    expect(formatBytes(-0)).toBe("0 MB");
    expect(formatBytes(null)).toBe("0 MB");
    expect(formatBytes(undefined)).toBe("0 MB");
    expect(formatBytes("")).toBe("0 MB");
    expect(formatBytes(-1)).toBe("0 MB");
    expect(formatBytes(-1024 * 1024)).toBe("0 MB");
    expect(formatBytes(Number.NaN)).toBe("0 MB");
    expect(formatBytes(Number.POSITIVE_INFINITY)).toBe("0 MB");
    expect(formatBytes(Number.NEGATIVE_INFINITY)).toBe("0 MB");
  });

  it("formats MB, GB, and TB ranges accurately", () => {
    expect(formatBytes(500)).toBe("0 MB");
    expect(formatBytes(1024 * 1024)).toBe("1 MB");
    expect(formatBytes(512 * 1024 * 1024)).toBe("512 MB");
    expect(formatBytes(1024 ** 3 - 1)).toBe("1024 MB");
    expect(formatBytes(1024 ** 3)).toBe("1.00 GB");
    expect(formatBytes(1.5 * 1024 ** 3)).toBe("1.50 GB");
    expect(formatBytes(1024 ** 4 - 1)).toBe("1024.00 GB");
    expect(formatBytes(1024 ** 4)).toBe("1.00 TB");
    expect(formatBytes(2.5 * 1024 ** 4)).toBe("2.50 TB");
  });
});

describe("formatDurationMs", () => {
  it("returns em-dash for null, undefined, empty string, NaN, and Infinity", () => {
    expect(formatDurationMs(null)).toBe("—");
    expect(formatDurationMs(undefined)).toBe("—");
    expect(formatDurationMs("")).toBe("—");
    expect(formatDurationMs("   ")).toBe("—");
    expect(formatDurationMs(Number.NaN)).toBe("—");
    expect(formatDurationMs(Number.POSITIVE_INFINITY)).toBe("—");
    expect(formatDurationMs(Number.NEGATIVE_INFINITY)).toBe("—");
  });

  it("clamps negative durations to 0ms and formats ms and seconds boundaries", () => {
    expect(formatDurationMs(-1)).toBe("0ms");
    expect(formatDurationMs(-50)).toBe("0ms");
    expect(formatDurationMs(0)).toBe("0ms");
    expect(formatDurationMs(-0)).toBe("0ms");
    expect(formatDurationMs(42.4)).toBe("42ms");
    expect(formatDurationMs(999.4)).toBe("999ms");
    expect(formatDurationMs(999.5)).toBe("1.00s");
    expect(formatDurationMs(999.6)).toBe("1.00s");
    expect(formatDurationMs(1000)).toBe("1.00s");
    expect(formatDurationMs(1234)).toBe("1.23s");
    expect(formatDurationMs(65432)).toBe("65.43s");
  });
});

describe("formatCostUsd", () => {
  it("returns $0.00 for zero, negative, empty, invalid, NaN, and Infinity inputs", () => {
    expect(formatCostUsd(0)).toBe("$0.00");
    expect(formatCostUsd(-0)).toBe("$0.00");
    expect(formatCostUsd(null)).toBe("$0.00");
    expect(formatCostUsd(undefined)).toBe("$0.00");
    expect(formatCostUsd("")).toBe("$0.00");
    expect(formatCostUsd("invalid")).toBe("$0.00");
    expect(formatCostUsd(-0.5)).toBe("$0.00");
    expect(formatCostUsd(-10)).toBe("$0.00");
    expect(formatCostUsd(Number.NaN)).toBe("$0.00");
    expect(formatCostUsd(Number.POSITIVE_INFINITY)).toBe("$0.00");
    expect(formatCostUsd(Number.NEGATIVE_INFINITY)).toBe("$0.00");
  });

  it("uses 4 decimal places below $0.01 and 2 decimal places at or above $0.01", () => {
    expect(formatCostUsd(0.0001)).toBe("$0.0001");
    expect(formatCostUsd(0.005)).toBe("$0.0050");
    expect(formatCostUsd(0.0099)).toBe("$0.0099");
    expect(formatCostUsd(0.01)).toBe("$0.01");
    expect(formatCostUsd(0.1)).toBe("$0.10");
    expect(formatCostUsd(1.234)).toBe("$1.23");
    expect(formatCostUsd(12.345)).toBe("$12.35");
    expect(formatCostUsd("0.0025")).toBe("$0.0025");
    expect(formatCostUsd("2.5")).toBe("$2.50");
  });
});

describe("safeHttpUrl", () => {
  it("allows http and https URLs and rejects unsafe or invalid schemes", () => {
    expect(safeHttpUrl("https://github.com/org/repo/pull/1")).toBe(
      "https://github.com/org/repo/pull/1",
    );
    expect(safeHttpUrl("  http://localhost:8080/issue  ")).toBe(
      "http://localhost:8080/issue",
    );
    expect(safeHttpUrl("javascript:alert(1)")).toBeNull();
    expect(safeHttpUrl("data:text/html,<script>")).toBeNull();
    expect(safeHttpUrl("vbscript:msgbox(1)")).toBeNull();
    expect(safeHttpUrl("mailto:user@example.com")).toBeNull();
    expect(safeHttpUrl("")).toBeNull();
    expect(safeHttpUrl("   ")).toBeNull();
    expect(safeHttpUrl(null)).toBeNull();
    expect(safeHttpUrl(undefined)).toBeNull();
  });
});

describe("computeProgressPercent", () => {
  it("computes rounded percentages clamped to [0, 100]", () => {
    expect(computeProgressPercent(0, 100)).toBe(0);
    expect(computeProgressPercent(1, 3)).toBe(33);
    expect(computeProgressPercent(2, 3)).toBe(67);
    expect(computeProgressPercent(512, 1024)).toBe(50);
    expect(computeProgressPercent(1024, 1024)).toBe(100);
    expect(computeProgressPercent(1500, 1000)).toBe(100);
    expect(computeProgressPercent(-10, 100)).toBe(0);
  });

  it("returns 0 for non-positive totals and invalid or non-finite inputs", () => {
    expect(computeProgressPercent(5, 0)).toBe(0);
    expect(computeProgressPercent(5, -10)).toBe(0);
    expect(computeProgressPercent(null, 100)).toBe(0);
    expect(computeProgressPercent(10, null)).toBe(0);
    expect(computeProgressPercent(undefined, undefined)).toBe(0);
    expect(computeProgressPercent(Number.NaN, 100)).toBe(0);
    expect(computeProgressPercent(50, Number.POSITIVE_INFINITY)).toBe(0);
  });
});
