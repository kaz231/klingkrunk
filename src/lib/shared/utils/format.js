/**
 * Formats a byte count as a human-readable MB, GB, or TB string.
 * @param {number | null | undefined} bytes
 */
export function formatBytes(bytes) {
  const num = Number(bytes);
  if (!Number.isFinite(num) || num <= 0) return "0 MB";
  const tb = num / (1024 * 1024 * 1024 * 1024);
  if (tb >= 1) return `${tb.toFixed(2)} TB`;
  const gb = num / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(2)} GB`;
  const mb = num / (1024 * 1024);
  return `${mb.toFixed(0)} MB`;
}

/**
 * Formats a millisecond duration into ms or seconds.
 * @param {number | null | undefined} ms
 */
export function formatDurationMs(ms) {
  if (
    ms === null ||
    ms === undefined ||
    typeof ms === "boolean" ||
    (typeof ms === "string" && !ms.trim())
  ) {
    return "—";
  }
  const num = Number(ms);
  if (!Number.isFinite(num)) return "—";
  const clamped = Math.max(0, num);
  const rounded = Math.round(clamped);
  if (rounded < 1000) return `${rounded}ms`;
  return `${(clamped / 1000).toFixed(2)}s`;
}

/**
 * Formats a USD cost value with 4 decimals below $0.01 and 2 decimals otherwise.
 * @param {number | null | undefined} cost
 */
export function formatCostUsd(cost) {
  const num = Number(cost ?? 0);
  if (!Number.isFinite(num) || num <= 0) return "$0.00";
  if (num < 0.01) return `$${num.toFixed(4)}`;
  return `$${num.toFixed(2)}`;
}

/**
 * Returns a trimmed URL string if it uses http: or https:, otherwise null.
 * @param {string | null | undefined} rawUrl
 * @returns {string | null}
 */
export function safeHttpUrl(rawUrl) {
  if (typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Computes a clamped integer percentage in `[0, 100]` for `completed / total`.
 * Returns `0` when `total` is non-positive or either input is non-finite.
 * @param {number | null | undefined} completed
 * @param {number | null | undefined} total
 * @returns {number}
 */
export function computeProgressPercent(completed, total) {
  const done = Number(completed);
  const max = Number(total);
  if (!Number.isFinite(done) || !Number.isFinite(max) || max <= 0) {
    return 0;
  }
  const rawPct = Math.round((done / max) * 100);
  return Math.max(0, Math.min(100, rawPct));
}
