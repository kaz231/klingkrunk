import { z } from "zod";
import { isRecord, parseNonEmptyString } from "../shared/index.js";

export const TRANSPORT_ERROR_NAME = "TransportError" as const;
export const DEFAULT_TRANSPORT_SOURCE = "transport" as const;

export const TRANSPORT_ERROR_KIND = Object.freeze({
  COMMAND: "command",
  SUBSCRIPTION: "subscription",
  UNLISTEN: "unlisten",
  UNKNOWN: "unknown",
} as const);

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
} as const);

export type TransportErrorKind =
  (typeof TRANSPORT_ERROR_KIND)[keyof typeof TRANSPORT_ERROR_KIND];

export type TransportErrorCode =
  (typeof TRANSPORT_ERROR_CODE)[keyof typeof TRANSPORT_ERROR_CODE];

export interface TransportErrorContext {
  kind?: TransportErrorKind;
  defaultCode?: TransportErrorCode;
  target?: string | null;
  source?: string;
}

/**
 * Plain, JSON-serializable normalized transport error object.
 */
export interface TransportError {
  name: typeof TRANSPORT_ERROR_NAME;
  kind: TransportErrorKind;
  code: TransportErrorCode;
  message: string;
  source: string;
  target: string | null;
  rawCode: string | null;
  details: Record<string, unknown> | null;
  retryable: boolean;
}

export interface CreateTransportErrorInput {
  kind?: TransportErrorKind;
  code?: TransportErrorCode;
  message: string;
  source?: string;
  target?: string | null;
  rawCode?: string | null;
  details?: Record<string, unknown> | null;
  retryable?: boolean;
}

const DEFAULT_ERROR_MESSAGE = "Unknown transport error";
const UNEXPECTED_ERROR_WARN_PREFIX = "Unexpected transport error shape:";

const NonEmptyStringSchema = z.string().trim().min(1);

const TransportErrorKindSchema = z.enum([
  TRANSPORT_ERROR_KIND.COMMAND,
  TRANSPORT_ERROR_KIND.SUBSCRIPTION,
  TRANSPORT_ERROR_KIND.UNLISTEN,
  TRANSPORT_ERROR_KIND.UNKNOWN,
]);

const TransportErrorCodeSchema = z.enum([
  TRANSPORT_ERROR_CODE.COMMAND_FAILED,
  TRANSPORT_ERROR_CODE.SUBSCRIPTION_FAILED,
  TRANSPORT_ERROR_CODE.UNLISTEN_FAILED,
  TRANSPORT_ERROR_CODE.UNAVAILABLE,
  TRANSPORT_ERROR_CODE.TIMEOUT,
  TRANSPORT_ERROR_CODE.PERMISSION_DENIED,
  TRANSPORT_ERROR_CODE.NOT_FOUND,
  TRANSPORT_ERROR_CODE.INVALID_INPUT,
  TRANSPORT_ERROR_CODE.UNKNOWN,
]);

/**
 * Single canonical structured transport error input shape.
 */
const StructuredTransportErrorSchema = z.strictObject({
  name: z.literal(TRANSPORT_ERROR_NAME).optional(),
  kind: TransportErrorKindSchema.optional(),
  code: TransportErrorCodeSchema.optional(),
  message: NonEmptyStringSchema,
  source: NonEmptyStringSchema.optional(),
  target: NonEmptyStringSchema.nullable().optional(),
  rawCode: NonEmptyStringSchema.nullable().optional(),
  details: z.record(z.string(), z.unknown()).nullable().optional(),
  retryable: z.boolean().optional(),
});

/**
 * Full normalized `TransportError` output shape.
 */
const TransportErrorSchema = z.strictObject({
  name: z.literal(TRANSPORT_ERROR_NAME),
  kind: TransportErrorKindSchema,
  code: TransportErrorCodeSchema,
  message: z.string(),
  source: z.string(),
  target: z.string().nullable(),
  rawCode: z.string().nullable(),
  details: z.record(z.string(), z.unknown()).nullable(),
  retryable: z.boolean(),
});

/**
 * Validated & transformed transport error inputs:
 * - Non-empty string (Rust `Result<T, String>` rejections)
 * - `Error` instance (JS / Tauri runtime errors)
 * - Single canonical structured transport error object
 */
const TransportErrorInputSchema = z.union([
  NonEmptyStringSchema.transform((message) => ({
    kind: undefined,
    code: undefined,
    message,
    source: undefined,
    target: null,
    rawCode: null,
    details: null,
    retryable: undefined,
  })),
  z.instanceof(Error).transform((err) => ({
    kind: undefined,
    code: undefined,
    message:
      parseNonEmptyString(err.message) ??
      parseNonEmptyString(err.name) ??
      DEFAULT_ERROR_MESSAGE,
    source: undefined,
    target: null,
    rawCode: null,
    details: null,
    retryable: undefined,
  })),
  StructuredTransportErrorSchema.transform((structured) => ({
    kind: structured.kind,
    code: structured.code,
    message: structured.message,
    source: structured.source,
    target: structured.target ?? null,
    rawCode: structured.rawCode ?? null,
    details: structured.details ?? null,
    retryable: structured.retryable,
  })),
]);

function parseKind(
  value: unknown,
  fallback: TransportErrorKind = TRANSPORT_ERROR_KIND.UNKNOWN,
): TransportErrorKind {
  const parsed = TransportErrorKindSchema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}

function parseCode(
  value: unknown,
  fallback: TransportErrorCode = TRANSPORT_ERROR_CODE.UNKNOWN,
): TransportErrorCode {
  const parsed = TransportErrorCodeSchema.safeParse(value);
  return parsed.success ? parsed.data : fallback;
}

function sanitizeJsonValue(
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

function logUnexpectedTransportError(
  error: unknown,
  issues: z.ZodError["issues"],
): void {
  console.warn(UNEXPECTED_ERROR_WARN_PREFIX, { error, issues });
}

/**
 * Attaches a non-enumerable `toString()` returning `message` so existing UI/store
 * callers using `String(err)` display a readable message while preserving plain
 * object identity (`Object.prototype`) and clean `JSON.stringify` output.
 */
function attachReadableToString(error: TransportError): TransportError {
  Object.defineProperty(error, "toString", {
    value(this: TransportError) {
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
 */
export function createTransportError(
  input: CreateTransportErrorInput,
): TransportError {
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
 */
export function isTransportError(value: unknown): value is TransportError {
  return TransportErrorSchema.safeParse(value).success;
}

/**
 * Normalizes any thrown/rejected command or subscription error into a plain,
 * JSON-serializable `TransportError` object. Unexpected error shapes are logged
 * and normalized to a fallback `TransportError`.
 */
export function normalizeTransportError(
  error: unknown,
  context: TransportErrorContext = {},
): TransportError {
  const defaultKind = parseKind(context.kind, TRANSPORT_ERROR_KIND.UNKNOWN);
  const defaultCode = parseCode(
    context.defaultCode,
    TRANSPORT_ERROR_CODE.UNKNOWN,
  );
  const defaultTarget = parseNonEmptyString(context.target);
  const defaultSource =
    parseNonEmptyString(context.source) ?? DEFAULT_TRANSPORT_SOURCE;

  const parsed = TransportErrorInputSchema.safeParse(error);
  if (!parsed.success) {
    logUnexpectedTransportError(error, parsed.error.issues);
    return createTransportError({
      kind: defaultKind,
      code: defaultCode,
      message: DEFAULT_ERROR_MESSAGE,
      source: defaultSource,
      target: defaultTarget,
    });
  }

  const data = parsed.data;
  const kind =
    data.kind && data.kind !== TRANSPORT_ERROR_KIND.UNKNOWN
      ? data.kind
      : defaultKind;
  const code =
    data.code && data.code !== TRANSPORT_ERROR_KIND.UNKNOWN
      ? data.code
      : defaultCode;

  return createTransportError({
    kind,
    code,
    message: data.message,
    source: data.source ?? defaultSource,
    target: data.target ?? defaultTarget,
    rawCode: data.rawCode ?? null,
    details: data.details ?? null,
    retryable: data.retryable,
  });
}

/**
 * Extracts a human-readable message from any error value, including normalized
 * `TransportError` objects, `Error` instances, and raw strings.
 */
export function getTransportErrorMessage(error: unknown): string {
  const parsed = TransportErrorInputSchema.safeParse(error);
  if (!parsed.success) {
    logUnexpectedTransportError(error, parsed.error.issues);
    return DEFAULT_ERROR_MESSAGE;
  }
  return parsed.data.message;
}
