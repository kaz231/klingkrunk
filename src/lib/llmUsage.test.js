// @vitest-environment node
import { describe, expect, it } from "vitest";
import {
  computeModelDownloadState,
  formatUsageTokenSummary,
  summarizeUsageLogs,
} from "./llmUsage.js";

describe("llmUsage", () => {
  describe("summarizeUsageLogs", () => {
    it("returns zeroed summary for empty or non-array inputs", () => {
      const zero = { count: 0, coldCount: 0, avgInference: 0, avgTotal: 0 };
      expect(summarizeUsageLogs(null)).toEqual(zero);
      expect(summarizeUsageLogs(undefined)).toEqual(zero);
      expect(summarizeUsageLogs([])).toEqual(zero);
      expect(summarizeUsageLogs([null, undefined])).toEqual(zero);
    });

    it("counts cold loads across all logs and averages timings only across non-error logs", () => {
      const logs = [
        { coldLoad: true, inferenceMs: 100, totalMs: 300, error: null },
        { coldLoad: false, inferenceMs: 200, totalMs: 250, error: null },
        { coldLoad: true, inferenceMs: 9999, totalMs: 9999, error: "timeout" },
      ];
      expect(summarizeUsageLogs(logs)).toEqual({
        count: 3,
        coldCount: 2,
        avgInference: 150,
        avgTotal: 275,
      });
    });

    it("returns 0 averages without NaN when all logs have errors or malformed numbers", () => {
      expect(
        summarizeUsageLogs([
          { coldLoad: true, inferenceMs: 100, totalMs: 200, error: "boom" },
        ]),
      ).toEqual({
        count: 1,
        coldCount: 1,
        avgInference: 0,
        avgTotal: 0,
      });

      expect(
        summarizeUsageLogs([
          {
            coldLoad: false,
            inferenceMs: Number.NaN,
            totalMs: "bad",
            error: null,
          },
          {
            coldLoad: false,
            inferenceMs: Infinity,
            totalMs: 400,
            error: null,
          },
        ]),
      ).toEqual({
        count: 2,
        coldCount: 0,
        avgInference: 0,
        avgTotal: 200,
      });
    });
  });

  describe("computeModelDownloadState", () => {
    it("handles installed and not-installed models when no active download matches", () => {
      const model = {
        id: "qwen-2.5",
        status: "installed",
        expectedSizeBytes: 1000,
      };
      expect(
        computeModelDownloadState(model, {
          modelId: "other-model",
          downloadedBytes: 500,
          totalBytes: 1000,
          status: "downloading",
        }),
      ).toEqual({
        activeDownload: null,
        isDownloading: false,
        isInstalled: true,
        downloadedBytes: 0,
        totalBytes: 1000,
        progressPercent: 0,
        isVerifying: false,
      });

      expect(
        computeModelDownloadState(
          { id: "m2", status: "not_installed", expectedSizeBytes: 0 },
          null,
        ),
      ).toEqual({
        activeDownload: null,
        isDownloading: false,
        isInstalled: false,
        downloadedBytes: 0,
        totalBytes: 0,
        progressPercent: 0,
        isVerifying: false,
      });
    });

    it("computes clamped progress and verifying state from active download", () => {
      const model = {
        id: "m1",
        status: "not_installed",
        expectedSizeBytes: 1000,
      };
      expect(
        computeModelDownloadState(model, {
          modelId: "m1",
          downloadedBytes: 1500,
          totalBytes: 1000,
          status: "verifying",
        }),
      ).toEqual({
        activeDownload: {
          modelId: "m1",
          downloadedBytes: 1500,
          totalBytes: 1000,
          status: "verifying",
        },
        isDownloading: true,
        isInstalled: false,
        downloadedBytes: 1500,
        totalBytes: 1000,
        progressPercent: 100,
        isVerifying: true,
      });
    });

    it("falls back to model download metadata when model status is downloading", () => {
      expect(
        computeModelDownloadState(
          {
            id: "m1",
            status: "downloading",
            downloadedBytes: 250,
            totalBytes: 1000,
          },
          null,
        ),
      ).toEqual({
        activeDownload: null,
        isDownloading: true,
        isInstalled: false,
        downloadedBytes: 250,
        totalBytes: 1000,
        progressPercent: 25,
        isVerifying: false,
      });
    });
  });

  describe("formatUsageTokenSummary", () => {
    it("formats explicit zero token counts instead of falling back to chars", () => {
      expect(
        formatUsageTokenSummary({
          promptTokens: 0,
          completionTokens: 0,
          promptChars: 42,
        }),
      ).toBe("tokens: 0 in / 0 out");
    });

    it("falls back to promptChars when either token count is nullish", () => {
      expect(
        formatUsageTokenSummary({
          promptTokens: null,
          completionTokens: 12,
          promptChars: 88,
        }),
      ).toBe("prompt: 88 chars");
      expect(formatUsageTokenSummary(null)).toBe("prompt: 0 chars");
    });
  });
});
