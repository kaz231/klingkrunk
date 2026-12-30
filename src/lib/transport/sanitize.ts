/**
 * Converts an arbitrary value into a plain, JSON-safe structure,
 * breaking circular references and preserving Error metadata.
 */
export function sanitizeJsonValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
): unknown {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === "bigint") {
    return String(value);
  }
  if (
    value === undefined ||
    typeof value === "function" ||
    typeof value === "symbol"
  ) {
    return undefined;
  }
  if (value instanceof Error) {
    const out: Record<string, unknown> = {
      name: value.name || "Error",
      message: value.message || "",
    };
    const record = value as unknown as Record<string, unknown>;
    if (record.code !== undefined) {
      const safeCode = sanitizeJsonValue(record.code, seen);
      if (safeCode !== undefined) out.code = safeCode;
    }
    return out;
  }
  if (typeof value !== "object") {
    return String(value);
  }
  if (seen.has(value)) {
    return "[Circular]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => {
      const safe = sanitizeJsonValue(item, seen);
      return safe === undefined ? null : safe;
    });
  }

  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    const safe = sanitizeJsonValue(entry, seen);
    if (safe !== undefined) {
      result[key] = safe;
    }
  }
  return result;
}
