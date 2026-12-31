import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  normalizeTransportError,
} from "./errors.js";
import { logger } from "./logger.js";
import type {
  EventPayloadHandler,
  SubscribeOptions,
  SubscriptionHandle,
  Transport,
} from "./types.js";

export const TAURI_TRANSPORT_SOURCE = "tauri" as const;
const UNLISTEN_WARN_MESSAGE = "Failed to unlisten Tauri event";

export type TauriUnlistenFn = () => void | Promise<void>;

export interface TauriTransportDeps {
  invoke?: typeof invoke;
  listen?: typeof listen;
}

/**
 * Invoke an unlisten callback safely, guarding both synchronous throws
 * and async promise rejections (Tauri v2 `listen()` returns an async unlisten).
 */
function invokeUnlisten(fn: TauriUnlistenFn, eventName?: string): void {
  try {
    Promise.resolve(fn()).catch((err: unknown) => {
      logger.warn(
        "transport.tauri",
        UNLISTEN_WARN_MESSAGE,
        { event_name: eventName ?? null },
        err,
      );
    });
  } catch (err) {
    logger.warn(
      "transport.tauri",
      UNLISTEN_WARN_MESSAGE,
      { event_name: eventName ?? null },
      err,
    );
  }
}

/**
 * Creates a Tauri v2 implementation of the platform-agnostic `Transport` contract.
 */
export function createTauriTransport(deps: TauriTransportDeps = {}): Transport {
  const invokeFn = deps.invoke ?? invoke;
  const listenFn = deps.listen ?? listen;

  async function request<TResult = unknown>(
    command: string,
    args?: Record<string, unknown>,
  ): Promise<TResult> {
    try {
      return args === undefined
        ? await invokeFn<TResult>(command)
        : await invokeFn<TResult>(command, args);
    } catch (err) {
      throw normalizeTransportError(err, {
        kind: TRANSPORT_ERROR_KIND.COMMAND,
        defaultCode: TRANSPORT_ERROR_CODE.COMMAND_FAILED,
        target: command,
        source: TAURI_TRANSPORT_SOURCE,
      });
    }
  }

  /**
   * Subscribe to a Tauri event and return both an idempotent synchronous
   * `unsubscribe()` handle and a `ready` promise that settles once `listen()`
   * completes (or rejects with a normalized `TransportError` if `listen()` rejects).
   *
   * If `unsubscribe()` is called before `listen()` resolves, the resolved
   * unlisten handle is immediately invoked and no events are ever delivered.
   */
  function subscribeWithReady<TPayload = unknown>(
    eventName: string,
    handler: EventPayloadHandler<TPayload>,
  ): SubscriptionHandle {
    let disposed = false;
    let unlistenFn: TauriUnlistenFn | null = null;

    let listenPromise: Promise<TauriUnlistenFn>;
    try {
      listenPromise = Promise.resolve(
        listenFn<TPayload>(eventName, (event) => {
          if (!disposed) {
            handler(event.payload, event);
          }
        }),
      );
    } catch (err) {
      listenPromise = Promise.reject(err);
    }

    const ready = listenPromise.then(
      (fn) => {
        if (disposed) {
          invokeUnlisten(fn, eventName);
        } else {
          unlistenFn = fn;
        }
      },
      (err: unknown) => {
        throw normalizeTransportError(err, {
          kind: TRANSPORT_ERROR_KIND.SUBSCRIPTION,
          defaultCode: TRANSPORT_ERROR_CODE.SUBSCRIPTION_FAILED,
          target: eventName,
          source: TAURI_TRANSPORT_SOURCE,
        });
      },
    );

    // Absorb unhandled rejections when callers only use `unsubscribe()`.
    ready.catch(() => {});

    function unsubscribe(): void {
      if (disposed) return;
      disposed = true;
      if (unlistenFn) {
        const fn = unlistenFn;
        unlistenFn = null;
        invokeUnlisten(fn, eventName);
      }
    }

    return { unsubscribe, ready };
  }

  /**
   * Subscribe to a Tauri event and synchronously return an idempotent
   * `unsubscribe()` function. Rejections from `listen()` are normalized and
   * handled without producing unhandled promise rejections.
   */
  function subscribe<TPayload = unknown>(
    eventName: string,
    handler: EventPayloadHandler<TPayload>,
    options: SubscribeOptions = {},
  ): () => void {
    let disposed = false;
    const sub = subscribeWithReady(eventName, handler);

    sub.ready.catch((err) => {
      if (!disposed) {
        const onError =
          options?.onError ??
          ((e) =>
            logger.warn(
              "transport.tauri",
              "Failed to subscribe to Tauri event",
              { event_name: eventName },
              e,
            ));
        onError(err);
      }
    });

    return () => {
      disposed = true;
      sub.unsubscribe();
    };
  }

  return Object.freeze({
    request,
    subscribe,
    subscribeWithReady,
  });
}
