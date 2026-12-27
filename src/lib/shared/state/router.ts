import { getContext, onDestroy, setContext } from "svelte";
import type {
  AfterNavigateListener,
  BeforeNavigateGuard,
  RouterStore,
} from "./routerStore.svelte.js";

const ROUTER_CONTEXT_KEY = Symbol("klingkrunk-router");

/**
 * Provide the internal router instance to descendant components via Svelte context.
 */
export function setRouterContext<T = RouterStore>(router: T): T {
  return setContext(ROUTER_CONTEXT_KEY, router);
}

/**
 * Read the internal router instance from Svelte context, if present.
 */
export function getRouterContext<T = RouterStore>(): T | undefined {
  return getContext<T | undefined>(ROUTER_CONTEXT_KEY);
}

/**
 * Register a `beforeNavigate` guard on the current (or provided) router and
 * automatically unregister it when the calling component is destroyed.
 */
export function beforeNavigate(
  guard: BeforeNavigateGuard,
  router: RouterStore | undefined = getRouterContext(),
): () => void {
  if (!router) return () => {};
  const unsubscribe = router.beforeNavigate(guard);
  onDestroy(unsubscribe);
  return unsubscribe;
}

/**
 * Register an `afterNavigate` listener on the current (or provided) router and
 * automatically unregister it when the calling component is destroyed.
 */
export function afterNavigate(
  listener: AfterNavigateListener,
  router: RouterStore | undefined = getRouterContext(),
): () => void {
  if (!router) return () => {};
  const unsubscribe = router.afterNavigate(listener);
  onDestroy(unsubscribe);
  return unsubscribe;
}
