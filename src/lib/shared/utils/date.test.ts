import { afterEach, describe, it, expect, vi } from "vitest";
import {
  parseTimestampMs,
  formatRelativeTime,
  formatExactDate,
  formatDuration,
  formatDurationSeconds,
  formatRetryIn,
} from "./date.js";

const NOW = Date.parse("2026-06-15T12:00:00.000Z");
const isoOffset = (offsetMs: number): string =>
  new Date(NOW + offsetMs).toISOString();

describe("parseTimestampMs", () => {
  it("returns null for non-string, empty, whitespace, or invalid date inputs", () => {
    expect(parseTimestampMs(null)).toBeNull();
    expect(parseTimestampMs(undefined)).toBeNull();
    expect(parseTimestampMs("")).toBeNull();
    expect(parseTimestampMs("   \t\n")).toBeNull();
    expect(parseTimestampMs("not-a-date")).toBeNull();
    expect(parseTimestampMs(123456)).toBeNull();
    expect(parseTimestampMs({})).toBeNull();
  });

  it("parses valid ISO/date strings into epoch milliseconds", () => {
    expect(parseTimestampMs("2026-06-15T12:00:00.000Z")).toBe(NOW);
    expect(parseTimestampMs("1970-01-01T00:00:00.000Z")).toBe(0);
  });
});

describe("formatRelativeTime", () => {
  it("returns empty string for null, undefined, empty, or whitespace-only inputs", () => {
    expect(formatRelativeTime(null, NOW)).toBe("");
    expect(formatRelativeTime(undefined, NOW)).toBe("");
    expect(formatRelativeTime("", NOW)).toBe("");
    expect(formatRelativeTime("   \t\n", NOW)).toBe("");
  });

  it("returns the raw string for invalid non-empty dates", () => {
    expect(formatRelativeTime("not-a-date", NOW)).toBe("not-a-date");
  });

  it("returns 'just now' for < 10s in past or future", () => {
    expect(formatRelativeTime(isoOffset(-9_000), NOW)).toBe("just now");
    expect(formatRelativeTime(isoOffset(0), NOW)).toBe("just now");
    expect(formatRelativeTime(isoOffset(9_000), NOW)).toBe("just now");
  });

  it("formats past and future unit boundaries accurately", () => {
    expect(formatRelativeTime(isoOffset(-10_000), NOW)).toBe("10 seconds ago");
    expect(formatRelativeTime(isoOffset(10_000), NOW)).toBe("in 10 seconds");
    expect(formatRelativeTime(isoOffset(-60_000), NOW)).toBe("1 minute ago");
    expect(formatRelativeTime(isoOffset(120_000), NOW)).toBe("in 2 minutes");
    expect(formatRelativeTime(isoOffset(-3_600_000), NOW)).toBe("1 hour ago");
    expect(formatRelativeTime(isoOffset(3_600_000), NOW)).toBe("in 1 hour");
    expect(formatRelativeTime(isoOffset(-86_400_000), NOW)).toBe("yesterday");
    expect(formatRelativeTime(isoOffset(86_400_000), NOW)).toBe("tomorrow");
    expect(formatRelativeTime(isoOffset(-172_800_000), NOW)).toBe("2 days ago");
    expect(formatRelativeTime(isoOffset(172_800_000), NOW)).toBe("in 2 days");
    expect(formatRelativeTime(isoOffset(-2_592_000_000), NOW)).toBe(
      "last month",
    );
    expect(formatRelativeTime(isoOffset(2_592_000_000), NOW)).toBe(
      "next month",
    );
    expect(formatRelativeTime(isoOffset(-31_536_000_000), NOW)).toBe(
      "last year",
    );
    expect(formatRelativeTime(isoOffset(31_536_000_000), NOW)).toBe(
      "next year",
    );
  });
});

describe("formatExactDate", () => {
  it("returns empty string for null, undefined, empty, or whitespace-only inputs", () => {
    expect(formatExactDate(null)).toBe("");
    expect(formatExactDate(undefined)).toBe("");
    expect(formatExactDate("")).toBe("");
    expect(formatExactDate("   ")).toBe("");
  });

  it("returns raw string for invalid dates and locale string for valid dates", () => {
    expect(formatExactDate("bad-date")).toBe("bad-date");
    const iso = "2026-06-15T14:30:00.000Z";
    expect(formatExactDate(iso)).toBe(new Date(iso).toLocaleString());
  });
});

describe("formatDuration", () => {
  const start = "2026-06-15T12:00:00.000Z";
  const at = (ms: number): string =>
    new Date(Date.parse(start) + ms).toISOString();

  it("returns empty string for missing or invalid timestamps", () => {
    expect(formatDuration(null, start)).toBe("");
    expect(formatDuration(start, null)).toBe("");
    expect(formatDuration("", start)).toBe("");
    expect(formatDuration("   ", start)).toBe("");
    expect(formatDuration("bad", start)).toBe("");
    expect(formatDuration(start, "bad")).toBe("");
  });

  it("clamps negative durations to 0s and formats seconds, minutes, and hours", () => {
    expect(formatDuration(start, at(-5_000))).toBe("0s");
    expect(formatDuration(start, start)).toBe("0s");
    expect(formatDuration(start, at(499))).toBe("0s");
    expect(formatDuration(start, at(500))).toBe("1s");
    expect(formatDuration(start, at(42_000))).toBe("42s");
    expect(formatDuration(start, at(60_000))).toBe("1m");
    expect(formatDuration(start, at(135_000))).toBe("2m 15s");
    expect(formatDuration(start, at(3_599_000))).toBe("59m 59s");
    expect(formatDuration(start, at(3_600_000))).toBe("1h");
    expect(formatDuration(start, at(3_900_000))).toBe("1h 5m");
    expect(formatDuration(start, at(90_000_000))).toBe("25h");
  });
});

describe("formatDurationSeconds", () => {
  it("returns empty string for missing, boolean, blank, or non-finite inputs", () => {
    expect(formatDurationSeconds(null)).toBe("");
    expect(formatDurationSeconds(undefined)).toBe("");
    expect(formatDurationSeconds("")).toBe("");
    expect(formatDurationSeconds("   ")).toBe("");
    expect(formatDurationSeconds(false as unknown as number)).toBe("");
    expect(formatDurationSeconds(true as unknown as number)).toBe("");
    expect(formatDurationSeconds(Number.NaN)).toBe("");
    expect(formatDurationSeconds(Number.POSITIVE_INFINITY)).toBe("");
  });

  it("clamps negatives to 0s and formats seconds, minutes, and hours", () => {
    expect(formatDurationSeconds(-10)).toBe("0s");
    expect(formatDurationSeconds(0)).toBe("0s");
    expect(formatDurationSeconds(42)).toBe("42s");
    expect(formatDurationSeconds(60)).toBe("1m");
    expect(formatDurationSeconds(135)).toBe("2m 15s");
    expect(formatDurationSeconds(3600)).toBe("1h");
    expect(formatDurationSeconds(3900)).toBe("1h 5m");
  });
});

describe("formatRetryIn", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("returns empty string for missing, falsy, boolean, whitespace, or non-finite inputs", () => {
    expect(formatRetryIn(null, NOW)).toBe("");
    expect(formatRetryIn(undefined, NOW)).toBe("");
    expect(formatRetryIn(0, NOW)).toBe("");
    expect(formatRetryIn(-0, NOW)).toBe("");
    expect(formatRetryIn("", NOW)).toBe("");
    expect(formatRetryIn("   ", NOW)).toBe("");
    expect(formatRetryIn("\t\n ", NOW)).toBe("");
    expect(formatRetryIn(false as unknown as number, NOW)).toBe("");
    expect(formatRetryIn(true as unknown as number, NOW)).toBe("");
    expect(formatRetryIn(Number.NaN, NOW)).toBe("");
    expect(formatRetryIn(Number.POSITIVE_INFINITY, NOW)).toBe("");
    expect(formatRetryIn(Number.NEGATIVE_INFINITY, NOW)).toBe("");
    expect(formatRetryIn("not-a-number", NOW)).toBe("");
    expect(formatRetryIn("Infinity", NOW)).toBe("");
    expect(formatRetryIn(NOW + 5_000, Number.NaN)).toBe("");
    expect(formatRetryIn(NOW + 5_000, Number.POSITIVE_INFINITY)).toBe("");
    expect(formatRetryIn(NOW + 5_000, true as unknown as number)).toBe("");
    expect(formatRetryIn(NOW + 5_000, false as unknown as number)).toBe("");
    expect(formatRetryIn(NOW + 5_000, "")).toBe("");
    expect(formatRetryIn(NOW + 5_000, "   ")).toBe("");
    expect(formatRetryIn(NOW + 5_000, null)).toBe("");
    expect(formatRetryIn(NOW + 5_000, {} as unknown as number)).toBe("");
    expect(formatRetryIn(NOW + 5_000, [] as unknown as number)).toBe("");
    expect(formatRetryIn(5_000, 0)).toBe("retry in 5s");
    expect(formatRetryIn(String(NOW + 5_000), NOW)).toBe("retry in 5s");
  });

  it("returns 'retrying...' when untilMs is at or before nowMs", () => {
    expect(formatRetryIn(NOW, NOW)).toBe("retrying...");
    expect(formatRetryIn(NOW - 5_000, NOW)).toBe("retrying...");
  });

  it("rounds up sub-second and second deltas to seconds below 60s", () => {
    expect(formatRetryIn(NOW + 1, NOW)).toBe("retry in 1s");
    expect(formatRetryIn(NOW + 999, NOW)).toBe("retry in 1s");
    expect(formatRetryIn(NOW + 1_000, NOW)).toBe("retry in 1s");
    expect(formatRetryIn(NOW + 1_500, NOW)).toBe("retry in 2s");
    expect(formatRetryIn(NOW + 10_000, NOW)).toBe("retry in 10s");
    expect(formatRetryIn(NOW + 59_000, NOW)).toBe("retry in 59s");
  });

  it("switches to rounded-up minutes at 60s and above", () => {
    expect(formatRetryIn(NOW + 59_001, NOW)).toBe("retry in 1m");
    expect(formatRetryIn(NOW + 60_000, NOW)).toBe("retry in 1m");
    expect(formatRetryIn(NOW + 60_001, NOW)).toBe("retry in 2m");
    expect(formatRetryIn(NOW + 120_000, NOW)).toBe("retry in 2m");
    expect(formatRetryIn(NOW + 3_600_000, NOW)).toBe("retry in 60m");
  });

  it("defaults nowMs to Date.now() when omitted", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    expect(formatRetryIn(1_007_000)).toBe("retry in 7s");
    expect(formatRetryIn(1_000_000)).toBe("retrying...");
  });
});
