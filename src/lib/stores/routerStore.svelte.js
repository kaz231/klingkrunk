import { APP_VIEW } from "../appViews.js";

/**
 * @typedef {{
 *   view: string,
 *   params: Record<string, unknown>,
 * }} RouteLocation
 */

/**
 * @typedef {{
 *   from: RouteLocation,
 *   to: RouteLocation,
 *   cancel: () => void,
 *   proceed: () => boolean,
 * }} BeforeNavigateEvent
 */

/**
 * @typedef {{
 *   from: RouteLocation,
 *   to: RouteLocation,
 * }} AfterNavigateEvent
 */

/**
 * @typedef {(navigation: BeforeNavigateEvent) => boolean | void} BeforeNavigateGuard
 */

/**
 * @typedef {(navigation: AfterNavigateEvent) => void} AfterNavigateListener
 */

/**
 * @param {string | { view?: string, params?: Record<string, unknown> } | null | undefined} target
 * @returns {RouteLocation}
 */
function normalizeRoute(target) {
  if (typeof target === "string") {
    return { view: target, params: {} };
  }
  const view = target?.view ?? APP_VIEW.TASK;
  const rawParams = target?.params ?? {};
  /** @type {Record<string, unknown>} */
  const params = {};
  for (const [key, value] of Object.entries(rawParams)) {
    if (value !== undefined) {
      params[key] = value;
    }
  }
  return { view, params };
}

/**
 * @param {RouteLocation} a
 * @param {RouteLocation} b
 * @returns {boolean}
 */
function isSameRoute(a, b) {
  if (a.view !== b.view) return false;
  const aKeys = Object.keys(a.params);
  const bKeys = Object.keys(b.params);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => Object.is(a.params[key], b.params[key]));
}

/**
 * Create a reactive internal router store with `beforeNavigate` / `afterNavigate`
 * lifecycle hooks.
 *
 * @param {string | { view?: string, params?: Record<string, unknown> }} [initialRoute]
 */
export function createRouterStore(initialRoute = APP_VIEW.TASK) {
  let current = $state(normalizeRoute(initialRoute));
  /** @type {BeforeNavigateGuard[]} */
  const beforeGuards = [];
  /** @type {AfterNavigateListener[]} */
  const afterListeners = [];

  /**
   * Register a navigation guard invoked before route transitions commit.
   *
   * @param {BeforeNavigateGuard} guard
   * @returns {() => void}
   */
  function beforeNavigate(guard) {
    if (typeof guard !== "function") return () => {};
    if (!beforeGuards.includes(guard)) {
      beforeGuards.push(guard);
    }
    return () => {
      const idx = beforeGuards.indexOf(guard);
      if (idx !== -1) beforeGuards.splice(idx, 1);
    };
  }

  /**
   * Register a listener invoked after a route transition commits.
   *
   * @param {AfterNavigateListener} listener
   * @returns {() => void}
   */
  function afterNavigate(listener) {
    if (typeof listener !== "function") return () => {};
    if (!afterListeners.includes(listener)) {
      afterListeners.push(listener);
    }
    return () => {
      const idx = afterListeners.indexOf(listener);
      if (idx !== -1) afterListeners.splice(idx, 1);
    };
  }

  /**
   * Navigate to a new internal route, running registered `beforeNavigate`
   * guards unless `force` is true.
   *
   * @param {string | { view?: string, params?: Record<string, unknown> }} target
   * @param {{
   *   force?: boolean,
   *   onCommit?: (to: RouteLocation, from: RouteLocation) => void,
   * }} [options]
   * @returns {boolean} `true` if navigation committed, `false` if cancelled.
   */
  function navigate(target, options = {}) {
    const { force = false, onCommit } = options;
    const to = normalizeRoute(target);
    const from = { view: current.view, params: { ...current.params } };

    if (!force && isSameRoute(from, to)) {
      onCommit?.(to, from);
      return true;
    }

    if (!force) {
      let cancelled = false;
      const proceed = () => navigate(to, { ...options, force: true });
      /** @type {BeforeNavigateEvent} */
      const event = {
        from,
        to,
        cancel: () => {
          cancelled = true;
        },
        proceed,
      };

      for (const guard of [...beforeGuards]) {
        const result = guard(event);
        if (result === false) {
          cancelled = true;
        }
        if (cancelled) {
          return false;
        }
      }
    }

    current = to;
    onCommit?.(to, from);
    for (const listener of [...afterListeners]) {
      listener({ from, to });
    }
    return true;
  }

  function destroy() {
    beforeGuards.length = 0;
    afterListeners.length = 0;
  }

  return {
    get current() {
      return current;
    },
    get view() {
      return current.view;
    },
    get params() {
      return current.params;
    },
    navigate,
    beforeNavigate,
    afterNavigate,
    destroy,
  };
}
