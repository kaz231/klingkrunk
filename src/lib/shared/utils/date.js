const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

/** @type {Array<{ unit: Intl.RelativeTimeFormatUnit, seconds: number }>} */
const TIME_UNITS = [
  { unit: "year", seconds: 31536000 },
  { unit: "month", seconds: 2592000 },
  { unit: "day", seconds: 86400 },
  { unit: "hour", seconds: 3600 },
  { unit: "minute", seconds: 60 },
  { unit: "second", seconds: 1 },
];

/**
 * Parse an ISO/date string into epoch milliseconds, returning `null` if invalid.
 *
 * @param {unknown} raw
 * @returns {number | null}
 */
export function parseTimestampMs(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : null;
}

/**
 * Formats an ISO timestamp string as a human-friendly relative time (e.g. "1 hour ago").
 */
export function formatRelativeTime(dateString, now = Date.now()) {
  if (!dateString || (typeof dateString === "string" && !dateString.trim())) {
    return "";
  }
  const timestamp = new Date(dateString).getTime();
  if (Number.isNaN(timestamp)) return dateString;

  const diffSeconds = Math.round((timestamp - now) / 1000);
  if (Math.abs(diffSeconds) < 10) {
    return "just now";
  }

  for (const { unit, seconds } of TIME_UNITS) {
    if (Math.abs(diffSeconds) >= seconds || unit === "second") {
      return rtf.format(Math.round(diffSeconds / seconds), unit);
    }
  }

  return "just now";
}

/**
 * Formats an ISO timestamp string for tooltip display in the user's local timezone.
 */
export function formatExactDate(dateString) {
  if (!dateString || (typeof dateString === "string" && !dateString.trim())) {
    return "";
  }
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) return dateString;
  return date.toLocaleString();
}

/**
 * Formats a duration in seconds into a human-readable string (e.g. "42s", "2m 15s", "1h 5m").
 * Returns an empty string when the input is missing or non-finite.
 *
 * @param {number | string | null | undefined} totalSeconds
 * @returns {string}
 */
export function formatDurationSeconds(totalSeconds) {
  const diffSeconds = parseFiniteNumber(totalSeconds);
  if (!Number.isFinite(diffSeconds)) return "";

  const clamped = Math.max(0, Math.round(diffSeconds));
  if (clamped < 60) {
    return `${clamped}s`;
  }
  if (clamped < 3600) {
    const mins = Math.floor(clamped / 60);
    const secs = clamped % 60;
    return secs === 0 ? `${mins}m` : `${mins}m ${secs}s`;
  }
  const hours = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  return mins === 0 ? `${hours}h` : `${hours}h ${mins}m`;
}

/**
 * Formats the elapsed duration between two ISO timestamp strings (e.g. "42s", "2m 15s", "1h 5m").
 */
export function formatDuration(startDateString, endDateString) {
  const start = parseTimestampMs(startDateString);
  const end = parseTimestampMs(endDateString);
  if (start === null || end === null) return "";

  return formatDurationSeconds((end - start) / 1000);
}

function parseFiniteNumber(value) {
  if (
    value === null ||
    value === undefined ||
    typeof value === "boolean" ||
    (typeof value === "string" && !value.trim())
  ) {
    return Number.NaN;
  }
  if (typeof value !== "number" && typeof value !== "string") {
    return Number.NaN;
  }
  const num = Number(value);
  return Number.isFinite(num) ? num : Number.NaN;
}

/**
 * Formats a future epoch-millisecond timestamp as a retry countdown string
 * (e.g. "retrying...", "retry in 10s", "retry in 2m").
 *
 * @param {number | null | undefined} untilMs
 * @param {number} [nowMs=Date.now()]
 * @returns {string}
 */
export function formatRetryIn(untilMs, nowMs = Date.now()) {
  if (!untilMs) {
    return "";
  }
  const until = parseFiniteNumber(untilMs);
  const now = parseFiniteNumber(nowMs);
  if (!Number.isFinite(until) || !Number.isFinite(now)) {
    return "";
  }
  const diffSec = Math.max(0, Math.ceil((until - now) / 1000));
  if (diffSec === 0) return "retrying...";
  if (diffSec < 60) return `retry in ${diffSec}s`;
  const diffMin = Math.ceil(diffSec / 60);
  return `retry in ${diffMin}m`;
}
