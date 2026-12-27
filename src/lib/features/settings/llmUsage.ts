import { computeProgressPercent } from "$lib/shared/utils/format.js";

export interface LlmUsageLogSummaryInput {
  coldLoad?: boolean;
  error?: string | null;
  inferenceMs?: unknown;
  totalMs?: unknown;
}

export interface UsageLogsSummary {
  count: number;
  coldCount: number;
  avgInference: number;
  avgTotal: number;
}

export interface ModelDownloadModelInput {
  id?: string;
  status?: string;
  downloadedBytes?: number | null;
  totalBytes?: number | null;
  expectedSizeBytes?: number | null;
}

export interface ModelDownloadEventInput {
  modelId?: string;
  status?: string;
  downloadedBytes?: number | null;
  totalBytes?: number | null;
}

export interface ModelDownloadState<
  TDownload extends ModelDownloadEventInput = ModelDownloadEventInput,
> {
  activeDownload: TDownload | null;
  isDownloading: boolean;
  isInstalled: boolean;
  downloadedBytes: number;
  totalBytes: number;
  progressPercent: number;
  isVerifying: boolean;
}

export interface UsageTokenSummaryInput {
  promptTokens?: number | null;
  completionTokens?: number | null;
  promptChars?: number | null;
}

/**
 * Coerces a numeric millisecond value, returning 0 for non-finite inputs.
 */
function toFiniteMs(value: unknown): number {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Summarizes local LLM usage logs across all runs and non-error runs.
 */
export function summarizeUsageLogs(
  logs: Array<LlmUsageLogSummaryInput | null | undefined> | null | undefined,
): UsageLogsSummary {
  if (!Array.isArray(logs) || logs.length === 0) {
    return { count: 0, coldCount: 0, avgInference: 0, avgTotal: 0 };
  }

  const entries = logs.filter((entry): entry is LlmUsageLogSummaryInput =>
    Boolean(entry),
  );
  if (entries.length === 0) {
    return { count: 0, coldCount: 0, avgInference: 0, avgTotal: 0 };
  }

  const count = entries.length;
  const coldCount = entries.filter((entry) => Boolean(entry.coldLoad)).length;
  const okLogs = entries.filter((entry) => !entry.error);

  if (okLogs.length === 0) {
    return { count, coldCount, avgInference: 0, avgTotal: 0 };
  }

  let inferenceSum = 0;
  let totalSum = 0;
  for (const entry of okLogs) {
    inferenceSum += toFiniteMs(entry.inferenceMs);
    totalSum += toFiniteMs(entry.totalMs);
  }

  return {
    count,
    coldCount,
    avgInference: inferenceSum / okLogs.length,
    avgTotal: totalSum / okLogs.length,
  };
}

/**
 * Computes download/install UI state for a local LLM model card.
 */
export function computeModelDownloadState<
  TDownload extends ModelDownloadEventInput,
>(
  model: ModelDownloadModelInput | null | undefined,
  llmDownload: TDownload | null | undefined,
): ModelDownloadState<TDownload> {
  const activeDownload =
    llmDownload && model?.id && llmDownload.modelId === model.id
      ? llmDownload
      : null;
  const isDownloading =
    activeDownload !== null || model?.status === "downloading";
  const isInstalled = !isDownloading && model?.status === "installed";

  const rawDownloaded =
    activeDownload?.downloadedBytes ?? model?.downloadedBytes ?? 0;
  const rawTotal =
    activeDownload?.totalBytes ??
    model?.totalBytes ??
    model?.expectedSizeBytes ??
    0;

  const downloadedBytes = Number.isFinite(Number(rawDownloaded))
    ? Math.max(0, Number(rawDownloaded))
    : 0;
  const totalBytes = Number.isFinite(Number(rawTotal))
    ? Math.max(0, Number(rawTotal))
    : 0;

  const progressPercent = computeProgressPercent(downloadedBytes, totalBytes);
  const isVerifying = activeDownload?.status === "verifying";

  return {
    activeDownload,
    isDownloading,
    isInstalled,
    downloadedBytes,
    totalBytes,
    progressPercent,
    isVerifying,
  };
}

/**
 * Formats token or prompt-char summary for an LLM usage log entry.
 */
export function formatUsageTokenSummary(
  log: UsageTokenSummaryInput | null | undefined,
): string {
  if (log?.promptTokens != null && log?.completionTokens != null) {
    return `tokens: ${log.promptTokens} in / ${log.completionTokens} out`;
  }
  return `prompt: ${log?.promptChars ?? 0} chars`;
}
