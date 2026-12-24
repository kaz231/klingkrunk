// @ts-check
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  TRANSPORT_ERROR_CODE,
  TRANSPORT_ERROR_KIND,
  normalizeTransportError,
} from "./errors.js";

export const TAURI_TRANSPORT_SOURCE = "tauri";
const UNLISTEN_WARN_PREFIX = "Failed to unlisten Tauri event:";

/**
 * @typedef {() => void | Promise<void>} TauriUnlistenFn
 */

/**
 * @typedef {Object} TauriTransportDeps
 * @property {typeof invoke} [invoke]
 * @property {typeof listen} [listen]
 */

/**
 * Invoke an unlisten callback safely, guarding both synchronous throws
 * and async promise rejections (Tauri v2 `listen()` returns an async unlisten).
 *
 * @param {TauriUnlistenFn} fn
 */
function invokeUnlisten(fn) {
  try {
    Promise.resolve(fn()).catch((err) => {
      console.warn(UNLISTEN_WARN_PREFIX, err);
    });
  } catch (err) {
    console.warn(UNLISTEN_WARN_PREFIX, err);
  }
}

/**
 * Creates a Tauri v2 implementation of the platform-agnostic `Transport` contract.
 *
 * @param {TauriTransportDeps} [deps]
 * @returns {import("./types.js").Transport}
 */
export function createTauriTransport(deps = {}) {
  const invokeFn = deps.invoke ?? invoke;
  const listenFn = deps.listen ?? listen;

  /**
   * @template [TResult=unknown]
   * @param {string} command
   * @param {Record<string, unknown>} [args]
   * @returns {Promise<TResult>}
   */
  async function request(command, args) {
    try {
      return /** @type {TResult} */ (
        args === undefined
          ? await invokeFn(command)
          : await invokeFn(command, args)
      );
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
   *
   * @template [TPayload=unknown]
   * @param {string} eventName
   * @param {import("./types.js").EventPayloadHandler<TPayload>} handler
   * @returns {import("./types.js").SubscriptionHandle}
   */
  function subscribeWithReady(eventName, handler) {
    let disposed = false;
    /** @type {TauriUnlistenFn | null} */
    let unlistenFn = null;

    /** @type {Promise<TauriUnlistenFn>} */
    let listenPromise;
    try {
      listenPromise = Promise.resolve(
        listenFn(eventName, (event) => {
          if (!disposed) {
            handler(/** @type {TPayload} */ (event.payload), event);
          }
        }),
      );
    } catch (err) {
      listenPromise = Promise.reject(err);
    }

    const ready = listenPromise.then(
      (fn) => {
        if (disposed) {
          invokeUnlisten(fn);
        } else {
          unlistenFn = fn;
        }
      },
      (err) => {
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

    function unsubscribe() {
      if (disposed) return;
      disposed = true;
      if (unlistenFn) {
        const fn = unlistenFn;
        unlistenFn = null;
        invokeUnlisten(fn);
      }
    }

    return { unsubscribe, ready };
  }

  /**
   * Subscribe to a Tauri event and synchronously return an idempotent
   * `unsubscribe()` function. Rejections from `listen()` are normalized and
   * handled without producing unhandled promise rejections.
   *
   * @template [TPayload=unknown]
   * @param {string} eventName
   * @param {import("./types.js").EventPayloadHandler<TPayload>} handler
   * @param {import("./types.js").SubscribeOptions} [options]
   * @returns {() => void}
   */
  function subscribe(eventName, handler, options = {}) {
    let disposed = false;
    const sub = subscribeWithReady(eventName, handler);

    sub.ready.catch((err) => {
      if (!disposed) {
        const onError =
          options?.onError ??
          ((e) => console.warn(`Failed to subscribe to ${eventName}:`, e));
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
