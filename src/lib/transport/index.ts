import { createTauriTransport } from "./tauri.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
  SubscriptionHandle,
  Transport,
} from "./types.js";

/**
 * Default platform transport instance backed by Tauri v2 IPC and events.
 */
export const transport: Transport = createTauriTransport();

export function request<TResult = unknown>(
  command: string,
  args?: Record<string, unknown>,
): Promise<TResult> {
  return transport.request<TResult>(command, args);
}

export function subscribe<TPayload = unknown>(
  eventName: string,
  handler: EventPayloadHandler<TPayload>,
  options?: SubscribeOptions,
): () => void {
  return transport.subscribe<TPayload>(eventName, handler, options);
}

export function subscribeWithReady<TPayload = unknown>(
  eventName: string,
  handler: EventPayloadHandler<TPayload>,
): SubscriptionHandle {
  return transport.subscribeWithReady<TPayload>(eventName, handler);
}

export { createTauriTransport, TAURI_TRANSPORT_SOURCE } from "./tauri.js";
export type { TauriTransportDeps, TauriUnlistenFn } from "./tauri.js";
export {
  DEFAULT_TRANSPORT_SOURCE,
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  TRANSPORT_ERROR_NAME,
  createTransportError,
  getTransportErrorMessage,
  isTransportError,
  normalizeTransportError,
} from "./errors.js";
export type {
  CreateTransportErrorInput,
  TransportError,
  TransportErrorCode,
  TransportErrorContext,
  TransportErrorKind,
} from "./errors.js";
export type {
  EventPayloadHandler,
  SubscribeOptions,
  SubscriptionHandle,
  Transport,
  TransportEvent,
} from "./types.js";
export {
  FRONTEND_LOG_COMMAND,
  LOG_LEVEL,
  LOG_SOURCE,
  REDACTED_LOG_VALUE,
  buildFrontendLogEntry,
  createFrontendLogger,
  logger,
  normalizeLogContext,
  redactLogString,
  redactLogValue,
} from "./logger.js";
export type {
  FrontendLogEntry,
  FrontendLogger,
  FrontendLoggerDeps,
  LogContextInput,
  LogLevel,
  LogSource,
} from "./logger.js";
