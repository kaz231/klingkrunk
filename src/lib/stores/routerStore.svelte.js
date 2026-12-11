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
 * @param {RouteLocation} route
 * @returns {RouteLocation}
 */
function cloneRoute(route) {
  return {
    view: route.view,
    params: { ...route.params },
  };
}

/**
 * Create a reactive internal router store with history navigation and
 * `beforeNavigate` / `afterNavigate` lifecycle hooks.
 *
 * @param {string | { view?: string, params?: Record<string, unknown> }} [initialRoute]
 */
export function createRouterStore(initialRoute = APP_VIEW.TASK) {
  const initial = normalizeRoute(initialRoute);
  let history = $state([cloneRoute(initial)]);
  let historyIndex = $state(0);
  let current = $state(cloneRoute(initial));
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
   * @param {RouteLocation} from
   * @param {RouteLocation} to
   * @param {() => boolean} proceed
   * @returns {boolean}
   */
  function runBeforeGuards(from, to, proceed) {
    let cancelled = false;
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
    return true;
  }

  /**
   * @param {RouteLocation} from
   * @param {RouteLocation} to
   */
  function notifyAfterListeners(from, to) {
    for (const listener of [...afterListeners]) {
      listener({ from, to });
    }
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
    const from = cloneRoute(current);

    if (!force && isSameRoute(from, to)) {
      onCommit?.(to, from);
      return true;
    }

    if (!force) {
      const proceed = () => navigate(to, { ...options, force: true });
      if (!runBeforeGuards(from, to, proceed)) {
        return false;
      }
    }

    const currentHistoryEntry = history[historyIndex];
    if (!currentHistoryEntry || !isSameRoute(currentHistoryEntry, to)) {
      history = [...history.slice(0, historyIndex + 1), cloneRoute(to)];
      historyIndex = history.length - 1;
    }

    current = cloneRoute(to);
    onCommit?.(to, from);
    notifyAfterListeners(from, to);
    return true;
  }

  /**
   * @param {number} targetIndex
   * @param {{
   *   force?: boolean,
   *   onCommit?: (to: RouteLocation, from: RouteLocation) => void,
   * }} [options]
   * @returns {boolean}
   */
  function goToHistoryIndex(targetIndex, options = {}) {
    const { force = false, onCommit } = options;
    if (targetIndex < 0 || targetIndex >= history.length) {
      return false;
    }

    const to = cloneRoute(history[targetIndex]);
    const from = cloneRoute(current);

    if (!force) {
      const proceed = () =>
        history[targetIndex] && isSameRoute(history[targetIndex], to)
          ? goToHistoryIndex(targetIndex, { ...options, force: true })
          : navigate(to, { ...options, force: true });
      if (!runBeforeGuards(from, to, proceed)) {
        return false;
      }
    }

    historyIndex = targetIndex;
    current = cloneRoute(to);
    onCommit?.(to, from);
    notifyAfterListeners(from, to);
    return true;
  }

  /**
   * Navigate backward one entry in the history stack.
   *
   * @param {{
   *   force?: boolean,
   *   onCommit?: (to: RouteLocation, from: RouteLocation) => void,
   * }} [options]
   * @returns {boolean}
   */
  function back(options = {}) {
    if (historyIndex <= 0) return false;
    return goToHistoryIndex(historyIndex - 1, options);
  }

  /**
   * Navigate forward one entry in the history stack.
   *
   * @param {{
   *   force?: boolean,
   *   onCommit?: (to: RouteLocation, from: RouteLocation) => void,
   * }} [options]
   * @returns {boolean}
   */
  function forward(options = {}) {
    if (historyIndex >= history.length - 1) return false;
    return goToHistoryIndex(historyIndex + 1, options);
  }

  /**
   * Replace the current history entry in place without pushing or truncating
   * history or running navigation guards/listeners.
   *
   * @param {string | { view?: string, params?: Record<string, unknown> }} target
   * @returns {boolean}
   */
  function replace(target) {
    const to = normalizeRoute(target);
    if (isSameRoute(current, to)) return true;
    history = history.map((entry, idx) =>
      idx === historyIndex ? cloneRoute(to) : entry,
    );
    current = cloneRoute(to);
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
    get canGoBack() {
      return historyIndex > 0;
    },
    get canGoForward() {
      return historyIndex < history.length - 1;
    },
    navigate,
    back,
    forward,
    replace,
    beforeNavigate,
    afterNavigate,
    destroy,
  };
}
