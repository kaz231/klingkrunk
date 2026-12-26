import type {
  TransportError,
  TransportErrorCode,
  TransportErrorContext,
  TransportErrorKind,
} from "./errors.js";

export type {
  TransportError,
  TransportErrorCode,
  TransportErrorContext,
  TransportErrorKind,
};

/**
 * Platform-agnostic transport event envelope.
 */
export interface TransportEvent<T = unknown> {
  event: string;
  payload: T;
  id?: number;
}

/**
 * Callback invoked for each event payload received on a subscription.
 */
export type EventPayloadHandler<T = unknown> = (
  payload: T,
  event: TransportEvent<T>,
) => void;

/**
 * Options accepted by `transport.subscribe`.
 */
export interface SubscribeOptions {
  onError?: (err: TransportError) => void;
}

/**
 * Handle returned by `transport.subscribeWithReady`.
 */
export interface SubscriptionHandle {
  unsubscribe: () => void;
  ready: Promise<void>;
}

/**
 * Platform-agnostic IPC request and event subscription contract.
 */
export interface Transport {
  request<TResult = unknown>(
    command: string,
    args?: Record<string, unknown>,
  ): Promise<TResult>;
  subscribe<TPayload = unknown>(
    eventName: string,
    handler: EventPayloadHandler<TPayload>,
    options?: SubscribeOptions,
  ): () => void;
  subscribeWithReady<TPayload = unknown>(
    eventName: string,
    handler: EventPayloadHandler<TPayload>,
  ): SubscriptionHandle;
}
