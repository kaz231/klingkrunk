// @ts-check

/**
 * Coerces a numeric millisecond value, returning 0 for non-finite inputs.
 * @param {unknown} value
 * @returns {number}
 */
function toFiniteMs(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : 0;
}

/**
 * Summarizes local LLM usage logs across all runs and non-error runs.
 * @param {Array<{
 *   coldLoad?: boolean,
 *   error?: string | null,
 *   inferenceMs?: number | null,
 *   totalMs?: number | null,
 * } | null | undefined> | null | undefined} logs
 */
export function summarizeUsageLogs(logs) {
  if (!Array.isArray(logs) || logs.length === 0) {
    return { count: 0, coldCount: 0, avgInference: 0, avgTotal: 0 };
  }

  const entries = logs.filter(
    /**
     * @param {NonNullable<typeof logs>[number]} entry
     * @returns {entry is NonNullable<NonNullable<typeof logs>[number]>}
     */
    (entry) => Boolean(entry),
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
 * @param {{
 *   id?: string,
 *   status?: string,
 *   downloadedBytes?: number | null,
 *   totalBytes?: number | null,
 *   expectedSizeBytes?: number | null,
 * } | null | undefined} model
 * @param {{
 *   modelId?: string,
 *   status?: string,
 *   downloadedBytes?: number | null,
 *   totalBytes?: number | null,
 * } | null | undefined} llmDownload
 */
export function computeModelDownloadState(model, llmDownload) {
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

  const rawPct =
    totalBytes > 0 ? Math.round((downloadedBytes / totalBytes) * 100) : 0;
  const progressPercent = Math.max(0, Math.min(100, rawPct));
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
 * @param {{
 *   promptTokens?: number | null,
 *   completionTokens?: number | null,
 *   promptChars?: number | null,
 * } | null | undefined} log
 */
export function formatUsageTokenSummary(log) {
  if (log?.promptTokens != null && log?.completionTokens != null) {
    return `tokens: ${log.promptTokens} in / ${log.completionTokens} out`;
  }
  return `prompt: ${log?.promptChars ?? 0} chars`;
}
