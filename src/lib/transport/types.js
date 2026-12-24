// @ts-check

/**
 * @typedef {import("./errors.js").TransportError} TransportError
 * @typedef {import("./errors.js").TransportErrorCode} TransportErrorCode
 * @typedef {import("./errors.js").TransportErrorKind} TransportErrorKind
 * @typedef {import("./errors.js").TransportErrorContext} TransportErrorContext
 */

/**
 * Platform-agnostic transport event envelope.
 *
 * @template T
 * @typedef {Object} TransportEvent
 * @property {string} event
 * @property {T} payload
 * @property {number} [id]
 */

/**
 * Callback invoked for each event payload received on a subscription.
 *
 * @template T
 * @typedef {(payload: T, event: TransportEvent<T>) => void} EventPayloadHandler
 */

/**
 * Options accepted by `transport.subscribe`.
 *
 * @typedef {Object} SubscribeOptions
 * @property {(err: TransportError) => void} [onError]
 */

/**
 * Handle returned by `transport.subscribeWithReady`.
 *
 * @typedef {Object} SubscriptionHandle
 * @property {() => void} unsubscribe
 * @property {Promise<void>} ready
 */

/**
 * Platform-agnostic IPC request and event subscription contract.
 *
 * @typedef {Object} Transport
 * @property {<TResult = unknown>(command: string, args?: Record<string, unknown>) => Promise<TResult>} request
 * @property {<TPayload = unknown>(eventName: string, handler: EventPayloadHandler<TPayload>, options?: SubscribeOptions) => () => void} subscribe
 * @property {<TPayload = unknown>(eventName: string, handler: EventPayloadHandler<TPayload>) => SubscriptionHandle} subscribeWithReady
 */

export {};
