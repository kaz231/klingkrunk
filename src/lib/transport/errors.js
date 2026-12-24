// @ts-check

export const TRANSPORT_ERROR_NAME = "TransportError";
export const DEFAULT_TRANSPORT_SOURCE = "transport";

export const TRANSPORT_ERROR_KIND = Object.freeze({
  COMMAND: "command",
  SUBSCRIPTION: "subscription",
  UNLISTEN: "unlisten",
  UNKNOWN: "unknown",
});

export const TRANSPORT_ERROR_CODE = Object.freeze({
  COMMAND_FAILED: "command_failed",
  SUBSCRIPTION_FAILED: "subscription_failed",
  UNLISTEN_FAILED: "unlisten_failed",
  UNAVAILABLE: "unavailable",
  TIMEOUT: "timeout",
  PERMISSION_DENIED: "permission_denied",
  NOT_FOUND: "not_found",
  INVALID_INPUT: "invalid_input",
  UNKNOWN: "unknown",
});

/** @type {Set<string>} */
const VALID_KINDS = new Set(Object.values(TRANSPORT_ERROR_KIND));
/** @type {Set<string>} */
const VALID_CODES = new Set(Object.values(TRANSPORT_ERROR_CODE));

const DEFAULT_ERROR_MESSAGE = "Unknown transport error";

const MESSAGE_KEYS = Object.freeze(["message", "error", "reason"]);

const IGNORED_DETAIL_KEYS = new Set([
  "name",
  "kind",
  "code",
  "rawCode",
  "message",
  "error",
  "reason",
  "source",
  "target",
  "retryable",
  "details",
  "stack",
]);

/**
 * @param {unknown} value
 * @returns {string | null}
 */
function parseNonEmptyString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * @param {unknown} value
 * @param {TransportErrorKind} fallback
 * @returns {TransportErrorKind}
 */
function parseKind(value, fallback = TRANSPORT_ERROR_KIND.UNKNOWN) {
  return typeof value === "string" && VALID_KINDS.has(value)
    ? /** @type {TransportErrorKind} */ (value)
    : fallback;
}

/**
 * @param {unknown} value
 * @param {TransportErrorCode} fallback
 * @returns {TransportErrorCode}
 */
function parseCode(value, fallback = TRANSPORT_ERROR_CODE.UNKNOWN) {
  return typeof value === "string" && VALID_CODES.has(value)
    ? /** @type {TransportErrorCode} */ (value)
    : fallback;
}

/**
 * @typedef {"command" | "subscription" | "unlisten" | "unknown"} TransportErrorKind
 */

/**
 * @typedef {"command_failed"
 *   | "subscription_failed"
 *   | "unlisten_failed"
 *   | "unavailable"
 *   | "timeout"
 *   | "permission_denied"
 *   | "not_found"
 *   | "invalid_input"
 *   | "unknown"} TransportErrorCode
 */

/**
 * @typedef {Object} TransportErrorContext
 * @property {TransportErrorKind} [kind]
 * @property {TransportErrorCode} [defaultCode]
 * @property {string | null} [target]
 * @property {string} [source]
 */

/**
 * Plain, JSON-serializable normalized transport error object.
 *
 * @typedef {Object} TransportError
 * @property {"TransportError"} name
 * @property {TransportErrorKind} kind
 * @property {TransportErrorCode} code
 * @property {string} message
 * @property {string} source
 * @property {string | null} target
 * @property {string | null} rawCode
 * @property {Record<string, unknown> | null} details
 * @property {boolean} retryable
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @param {WeakSet<object>} seen
 * @returns {unknown}
 */
function sanitizeJsonValue(value, seen = new WeakSet()) {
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
    /** @type {Record<string, unknown>} */
    const out = {
      name: value.name || "Error",
      message: value.message || "",
    };
    const record = /** @type {Record<string, unknown>} */ (
      /** @type {unknown} */ (value)
    );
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

  /** @type {Record<string, unknown>} */
  const result = {};
  for (const [key, entry] of Object.entries(value)) {
    const safe = sanitizeJsonValue(entry, seen);
    if (safe !== undefined) {
      result[key] = safe;
    }
  }
  return result;
}

/**
 * @param {Record<string, unknown>} record
 * @returns {Record<string, unknown> | null}
 */
function extractDetails(record) {
  if (isRecord(record.details)) {
    const safe = sanitizeJsonValue(record.details);
    if (isRecord(safe) && Object.keys(safe).length > 0) {
      return safe;
    }
  }

  /** @type {Record<string, unknown>} */
  const extra = {};
  for (const [key, value] of Object.entries(record)) {
    if (IGNORED_DETAIL_KEYS.has(key)) continue;
    const safe = sanitizeJsonValue(value);
    if (safe !== undefined) {
      extra[key] = safe;
    }
  }
  return Object.keys(extra).length > 0 ? extra : null;
}

/**
 * @param {unknown} raw
 * @returns {string}
 */
function extractRawMessage(raw) {
  if (typeof raw === "string") {
    return parseNonEmptyString(raw) ?? DEFAULT_ERROR_MESSAGE;
  }
  if (raw instanceof Error) {
    return (
      parseNonEmptyString(raw.message) ??
      parseNonEmptyString(raw.name) ??
      DEFAULT_ERROR_MESSAGE
    );
  }
  if (isRecord(raw)) {
    for (const key of MESSAGE_KEYS) {
      const candidate = parseNonEmptyString(raw[key]);
      if (candidate) {
        return candidate;
      }
    }
    try {
      const serialized = JSON.stringify(sanitizeJsonValue(raw));
      if (serialized && serialized !== "{}") {
        return serialized;
      }
    } catch {
      // fall through
    }
    return DEFAULT_ERROR_MESSAGE;
  }
  if (raw === null || raw === undefined) {
    return DEFAULT_ERROR_MESSAGE;
  }
  return parseNonEmptyString(String(raw)) ?? DEFAULT_ERROR_MESSAGE;
}

/**
 * @param {unknown} raw
 * @returns {string | null}
 */
function extractRawCode(raw) {
  if (!isRecord(raw)) return null;
  const candidate = raw.rawCode ?? raw.code ?? raw.errorCode;
  const parsed = parseNonEmptyString(candidate);
  if (parsed) {
    return parsed;
  }
  if (typeof candidate === "number" && Number.isFinite(candidate)) {
    return String(candidate);
  }
  return null;
}

/**
 * Attaches a non-enumerable `toString()` returning `message` so existing UI/store
 * callers using `String(err)` display a readable message while preserving plain
 * object identity (`Object.prototype`) and clean `JSON.stringify` output.
 *
 * @param {TransportError} error
 * @returns {TransportError}
 */
function attachReadableToString(error) {
  Object.defineProperty(error, "toString", {
    value() {
      return this.message;
    },
    enumerable: false,
    configurable: true,
    writable: true,
  });
  return error;
}

/**
 * Constructs a plain, JSON-serializable `TransportError` object.
 *
 * @param {{
 *   kind?: TransportErrorKind,
 *   code?: TransportErrorCode,
 *   message: string,
 *   source?: string,
 *   target?: string | null,
 *   rawCode?: string | null,
 *   details?: Record<string, unknown> | null,
 *   retryable?: boolean,
 * }} input
 * @returns {TransportError}
 */
export function createTransportError(input) {
  const kind = parseKind(input.kind, TRANSPORT_ERROR_KIND.UNKNOWN);
  const code = parseCode(input.code, TRANSPORT_ERROR_CODE.UNKNOWN);
  const message = parseNonEmptyString(input.message) ?? DEFAULT_ERROR_MESSAGE;
  const source = parseNonEmptyString(input.source) ?? DEFAULT_TRANSPORT_SOURCE;
  const target = parseNonEmptyString(input.target);
  const rawCode = parseNonEmptyString(input.rawCode);
  const safeDetails = input.details ? sanitizeJsonValue(input.details) : null;
  const details =
    isRecord(safeDetails) && Object.keys(safeDetails).length > 0
      ? safeDetails
      : null;
  const retryable =
    typeof input.retryable === "boolean"
      ? input.retryable
      : code === TRANSPORT_ERROR_CODE.TIMEOUT ||
        code === TRANSPORT_ERROR_CODE.UNAVAILABLE;

  return attachReadableToString({
    name: TRANSPORT_ERROR_NAME,
    kind,
    code,
    message,
    source,
    target,
    rawCode,
    details,
    retryable,
  });
}

/**
 * Type guard for normalized `TransportError` objects.
 *
 * @param {unknown} value
 * @returns {value is TransportError}
 */
export function isTransportError(value) {
  return (
    isRecord(value) &&
    value.name === TRANSPORT_ERROR_NAME &&
    typeof value.kind === "string" &&
    VALID_KINDS.has(value.kind) &&
    typeof value.code === "string" &&
    VALID_CODES.has(value.code) &&
    typeof value.message === "string"
  );
}

/**
 * Normalizes any thrown/rejected command or subscription error into a plain,
 * JSON-serializable `TransportError` object.
 *
 * @param {unknown} error
 * @param {TransportErrorContext} [context]
 * @returns {TransportError}
 */
export function normalizeTransportError(error, context = {}) {
  const defaultKind = parseKind(context.kind, TRANSPORT_ERROR_KIND.UNKNOWN);
  const defaultCode = parseCode(
    context.defaultCode,
    TRANSPORT_ERROR_CODE.UNKNOWN,
  );
  const defaultTarget = parseNonEmptyString(context.target);
  const defaultSource =
    parseNonEmptyString(context.source) ?? DEFAULT_TRANSPORT_SOURCE;

  if (isTransportError(error)) {
    return createTransportError({
      kind:
        error.kind !== TRANSPORT_ERROR_KIND.UNKNOWN ? error.kind : defaultKind,
      code:
        error.code !== TRANSPORT_ERROR_CODE.UNKNOWN ? error.code : defaultCode,
      message: error.message,
      source: error.source || defaultSource,
      target: error.target ?? defaultTarget,
      rawCode: error.rawCode ?? null,
      details: error.details ?? null,
      retryable: error.retryable,
    });
  }

  const rawCode = extractRawCode(error);
  const code = parseCode(rawCode, defaultCode);
  const record = isRecord(error) ? error : null;
  const retryable =
    record && typeof record.retryable === "boolean"
      ? record.retryable
      : undefined;

  return createTransportError({
    kind: defaultKind,
    code,
    message: extractRawMessage(error),
    source: parseNonEmptyString(record?.source) ?? defaultSource,
    target: parseNonEmptyString(record?.target) ?? defaultTarget,
    rawCode,
    details: record ? extractDetails(record) : null,
    retryable,
  });
}

/**
 * Extracts a human-readable message from any error value, including normalized
 * `TransportError` objects, `Error` instances, and raw strings.
 *
 * @param {unknown} error
 * @returns {string}
 */
export function getTransportErrorMessage(error) {
  if (isTransportError(error)) {
    return error.message;
  }
  return extractRawMessage(error);
}
