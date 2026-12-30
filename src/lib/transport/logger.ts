import { invoke } from "@tauri-apps/api/core";
import { isRecord } from "../shared/guards.js";
import { sanitizeJsonValue } from "./sanitize.js";

export const LOG_LEVEL = Object.freeze({
  DEBUG: "debug",
  INFO: "info",
  WARN: "warn",
  ERROR: "error",
} as const);

export const LOG_SOURCE = Object.freeze({
  FRONTEND: "frontend",
  BACKEND: "backend",
} as const);

export const FRONTEND_LOG_COMMAND = "write_frontend_log" as const;
export const REDACTED_LOG_VALUE = "[REDACTED]" as const;

export type LogLevel = (typeof LOG_LEVEL)[keyof typeof LOG_LEVEL];
export type LogSource = (typeof LOG_SOURCE)[keyof typeof LOG_SOURCE];

export interface FrontendLogEntry {
  timestamp: string;
  level: LogLevel;
  source: typeof LOG_SOURCE.FRONTEND;
  target: string;
  message: string;
  context: Record<string, unknown>;
}

export interface LogContextInput extends Record<string, unknown> {
  project_id?: number | null;
  origin_error?: unknown;
  stack_trace?: string | null;
  request?: unknown;
  response?: unknown;
  duration_ms?: number;
}

export interface FrontendLoggerDeps {
  invoke?: typeof invoke;
  hasIpc?: () => boolean;
  now?: () => Date;
  console?: Pick<Console, "debug" | "info" | "warn" | "error">;
}

export interface FrontendLogger {
  log: (
    level: LogLevel,
    target: string,
    message: string,
    context?: LogContextInput,
    error?: unknown,
  ) => void;
  debug: (
    target: string,
    message: string,
    context?: LogContextInput,
    error?: unknown,
  ) => void;
  info: (
    target: string,
    message: string,
    context?: LogContextInput,
    error?: unknown,
  ) => void;
  warn: (
    target: string,
    message: string,
    context?: LogContextInput,
    error?: unknown,
  ) => void;
  error: (
    target: string,
    message: string,
    context?: LogContextInput,
    error?: unknown,
  ) => void;
}

const SENSITIVE_EXACT_KEYS = new Set([
  "authorization",
  "proxy_authorization",
  "access_token",
  "refresh_token",
  "id_token",
  "auth_token",
  "bearer_token",
  "oauth_token",
  "token",
  "client_secret",
  "secret",
  "api_key",
  "apikey",
  "private_key",
  "secret_key",
  "access_key",
  "password",
  "passwd",
  "cookie",
  "set_cookie",
  "x_api_key",
  "x_auth_token",
]);

const SENSITIVE_SUFFIXES = [
  "_access_token",
  "_refresh_token",
  "_auth_token",
  "_bearer_token",
  "_client_secret",
  "_api_key",
  "_secret",
  "_password",
];

function isSensitiveLogKey(key: string): boolean {
  const normalized = key.trim().toLowerCase().replaceAll("-", "_");
  if (SENSITIVE_EXACT_KEYS.has(normalized)) {
    return true;
  }
  return SENSITIVE_SUFFIXES.some((suffix) => normalized.endsWith(suffix));
}

/**
 * Redacts common bearer/query credential patterns from log strings.
 */
export function redactLogString(value: string): string {
  return value
    .replace(/\b(Bearer|Basic)\s+[^\s"',;)\]}]+/gi, `$1 ${REDACTED_LOG_VALUE}`)
    .replace(
      /\b(access_token|refresh_token|client_secret|api_key|token)=[^\s&"',;)\]}]+/gi,
      `$1=${REDACTED_LOG_VALUE}`,
    );
}

/**
 * Recursively redacts sensitive keys and credential strings in a JSON-safe value.
 */
export function redactLogValue(value: unknown): unknown {
  if (typeof value === "string") {
    return redactLogString(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactLogValue(item));
  }
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      out[key] = isSensitiveLogKey(key)
        ? REDACTED_LOG_VALUE
        : redactLogValue(entry);
    }
    return out;
  }
  return value;
}

function extractOriginError(error: unknown): unknown {
  if (error instanceof Error) {
    return redactLogString(error.message || error.name || "Error");
  }
  const safe = sanitizeJsonValue(error);
  return redactLogValue(safe ?? String(error));
}

/**
 * Normalizes log context into a plain, redacted JSON object, extracting
 * `origin_error` and `stack_trace` when an error object is supplied.
 */
export function normalizeLogContext(
  context?: LogContextInput,
  error?: unknown,
): Record<string, unknown> {
  const safeBase = context ? sanitizeJsonValue(context) : {};
  const normalized: Record<string, unknown> = isRecord(safeBase)
    ? (redactLogValue(safeBase) as Record<string, unknown>)
    : {};

  const errorSource =
    error !== undefined ? error : (context?.origin_error ?? undefined);
  if (errorSource !== undefined) {
    if (error !== undefined || normalized.origin_error === undefined) {
      normalized.origin_error = extractOriginError(errorSource);
    }
    if (
      errorSource instanceof Error &&
      typeof errorSource.stack === "string" &&
      errorSource.stack.trim().length > 0 &&
      normalized.stack_trace === undefined
    ) {
      normalized.stack_trace = redactLogString(errorSource.stack);
    }
  }

  return normalized;
}

/**
 * Builds a Canonical JSON Log Schema entry originating from the frontend runtime.
 */
export function buildFrontendLogEntry(
  level: LogLevel,
  target: string,
  message: string,
  context?: LogContextInput,
  error?: unknown,
  now: () => Date = () => new Date(),
): FrontendLogEntry {
  return {
    timestamp: now().toISOString(),
    level,
    source: LOG_SOURCE.FRONTEND,
    target: target.trim() || "frontend",
    message: message.trim() || "Frontend log event",
    context: normalizeLogContext(context, error),
  };
}

function defaultHasIpc(): boolean {
  return (
    typeof globalThis !== "undefined" &&
    "__TAURI_INTERNALS__" in
      (globalThis as unknown as Record<string, unknown>) &&
    Boolean(
      (globalThis as unknown as { __TAURI_INTERNALS__?: unknown })
        .__TAURI_INTERNALS__,
    )
  );
}

/**
 * Creates a structured frontend logger that forwards entries over Tauri IPC
 * when running inside the desktop shell and falls back to `console` otherwise.
 */
export function createFrontendLogger(
  deps: FrontendLoggerDeps = {},
): FrontendLogger {
  const invokeFn = deps.invoke ?? invoke;
  const hasExplicitInvoke = typeof deps.invoke === "function";
  const hasIpc = deps.hasIpc ?? (() => hasExplicitInvoke || defaultHasIpc());
  const now = deps.now ?? (() => new Date());
  const consoleObj = deps.console ?? globalThis.console;

  function log(
    level: LogLevel,
    target: string,
    message: string,
    context?: LogContextInput,
    error?: unknown,
  ): void {
    const entry = buildFrontendLogEntry(
      level,
      target,
      message,
      context,
      error,
      now,
    );

    if (hasIpc()) {
      try {
        Promise.resolve(
          invokeFn(FRONTEND_LOG_COMMAND, {
            level: entry.level,
            target: entry.target,
            message: entry.message,
            context: entry.context,
            timestamp: entry.timestamp,
          }),
        ).catch(() => {
          // Never throw or recurse if the log IPC command fails.
        });
      } catch {
        // Ignore synchronous IPC dispatch errors.
      }
      return;
    }

    const consoleFn = consoleObj?.[level] ?? consoleObj?.warn;
    consoleFn?.call(consoleObj, entry.message, entry.context);
  }

  return Object.freeze({
    log,
    debug: (
      target: string,
      message: string,
      context?: LogContextInput,
      error?: unknown,
    ) => log(LOG_LEVEL.DEBUG, target, message, context, error),
    info: (
      target: string,
      message: string,
      context?: LogContextInput,
      error?: unknown,
    ) => log(LOG_LEVEL.INFO, target, message, context, error),
    warn: (
      target: string,
      message: string,
      context?: LogContextInput,
      error?: unknown,
    ) => log(LOG_LEVEL.WARN, target, message, context, error),
    error: (
      target: string,
      message: string,
      context?: LogContextInput,
      error?: unknown,
    ) => log(LOG_LEVEL.ERROR, target, message, context, error),
  });
}

export const logger: FrontendLogger = createFrontendLogger();
