// @ts-check

/**
 * Checks whether a value is a non-null, non-array object record.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
export function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Trims a string value and returns it when non-empty, otherwise `null`.
 *
 * @param {unknown} value
 * @returns {string | null}
 */
export function parseNonEmptyString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}
