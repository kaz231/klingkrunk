import { getContext, onDestroy, setContext } from "svelte";

const ROUTER_CONTEXT_KEY = Symbol("klingkrunk-router");

/**
 * Provide the internal router instance to descendant components via Svelte context.
 *
 * @template T
 * @param {T} router
 * @returns {T}
 */
export function setRouterContext(router) {
  return setContext(ROUTER_CONTEXT_KEY, router);
}

/**
 * Read the internal router instance from Svelte context, if present.
 */
export function getRouterContext() {
  return getContext(ROUTER_CONTEXT_KEY);
}

/**
 * Register a `beforeNavigate` guard on the current (or provided) router and
 * automatically unregister it when the calling component is destroyed.
 *
 * @param {Parameters<ReturnType<typeof import("./stores/routerStore.svelte.js").createRouterStore>["beforeNavigate"]>[0]} guard
 * @param {ReturnType<typeof import("./stores/routerStore.svelte.js").createRouterStore>} [router]
 * @returns {() => void}
 */
export function beforeNavigate(guard, router = getRouterContext()) {
  if (!router) return () => {};
  const unsubscribe = router.beforeNavigate(guard);
  onDestroy(unsubscribe);
  return unsubscribe;
}

/**
 * Register an `afterNavigate` listener on the current (or provided) router and
 * automatically unregister it when the calling component is destroyed.
 *
 * @param {Parameters<ReturnType<typeof import("./stores/routerStore.svelte.js").createRouterStore>["afterNavigate"]>[0]} listener
 * @param {ReturnType<typeof import("./stores/routerStore.svelte.js").createRouterStore>} [router]
 * @returns {() => void}
 */
export function afterNavigate(listener, router = getRouterContext()) {
  if (!router) return () => {};
  const unsubscribe = router.afterNavigate(listener);
  onDestroy(unsubscribe);
  return unsubscribe;
}
