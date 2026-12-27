import { APP_VIEW } from "./appViews.js";

export interface RouteLocation {
  view: string;
  params: Record<string, unknown>;
}

export type RouteTarget =
  | string
  | {
      view?: string;
      params?: Record<string, unknown>;
    };

export interface BeforeNavigateEvent {
  from: RouteLocation;
  to: RouteLocation;
  cancel: () => void;
  proceed: () => boolean;
}

export interface AfterNavigateEvent {
  from: RouteLocation;
  to: RouteLocation;
}

export type BeforeNavigateGuard = (
  navigation: BeforeNavigateEvent,
) => boolean | void;

export type AfterNavigateListener = (navigation: AfterNavigateEvent) => void;

export interface NavigateOptions {
  force?: boolean;
  onCommit?: (to: RouteLocation, from: RouteLocation) => void;
}

export interface RouterStore {
  readonly current: RouteLocation;
  readonly view: string;
  readonly params: Record<string, unknown>;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  navigate: (target: RouteTarget, options?: NavigateOptions) => boolean;
  back: (options?: NavigateOptions) => boolean;
  forward: (options?: NavigateOptions) => boolean;
  replace: (target: RouteTarget) => boolean;
  beforeNavigate: (guard: BeforeNavigateGuard) => () => void;
  afterNavigate: (listener: AfterNavigateListener) => () => void;
  destroy: () => void;
}

function normalizeRoute(target: RouteTarget | null | undefined): RouteLocation {
  if (typeof target === "string") {
    return { view: target, params: {} };
  }
  const view = target?.view ?? APP_VIEW.TASK;
  const rawParams = target?.params ?? {};
  const params: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(rawParams)) {
    if (value !== undefined) {
      params[key] = value;
    }
  }
  return { view, params };
}

function isSameRoute(a: RouteLocation, b: RouteLocation): boolean {
  if (a.view !== b.view) return false;
  const aKeys = Object.keys(a.params);
  const bKeys = Object.keys(b.params);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => Object.is(a.params[key], b.params[key]));
}

function cloneRoute(route: RouteLocation): RouteLocation {
  return {
    view: route.view,
    params: { ...route.params },
  };
}

/**
 * Create a reactive internal router store with history navigation and
 * `beforeNavigate` / `afterNavigate` lifecycle hooks.
 */
export function createRouterStore(
  initialRoute: RouteTarget = APP_VIEW.TASK,
): RouterStore {
  const initial = normalizeRoute(initialRoute);
  let history = $state<RouteLocation[]>([cloneRoute(initial)]);
  let historyIndex = $state(0);
  let current = $state<RouteLocation>(cloneRoute(initial));
  const beforeGuards: BeforeNavigateGuard[] = [];
  const afterListeners: AfterNavigateListener[] = [];

  /**
   * Register a navigation guard invoked before route transitions commit.
   */
  function beforeNavigate(guard: BeforeNavigateGuard): () => void {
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
   */
  function afterNavigate(listener: AfterNavigateListener): () => void {
    if (typeof listener !== "function") return () => {};
    if (!afterListeners.includes(listener)) {
      afterListeners.push(listener);
    }
    return () => {
      const idx = afterListeners.indexOf(listener);
      if (idx !== -1) afterListeners.splice(idx, 1);
    };
  }

  function runBeforeGuards(
    from: RouteLocation,
    to: RouteLocation,
    proceed: () => boolean,
  ): boolean {
    let cancelled = false;
    const event: BeforeNavigateEvent = {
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

  function notifyAfterListeners(from: RouteLocation, to: RouteLocation): void {
    for (const listener of [...afterListeners]) {
      listener({ from, to });
    }
  }

  /**
   * Navigate to a new internal route, running registered `beforeNavigate`
   * guards unless `force` is true.
   */
  function navigate(
    target: RouteTarget,
    options: NavigateOptions = {},
  ): boolean {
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

  function goToHistoryIndex(
    targetIndex: number,
    options: NavigateOptions = {},
  ): boolean {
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
   */
  function back(options: NavigateOptions = {}): boolean {
    if (historyIndex <= 0) return false;
    return goToHistoryIndex(historyIndex - 1, options);
  }

  /**
   * Navigate forward one entry in the history stack.
   */
  function forward(options: NavigateOptions = {}): boolean {
    if (historyIndex >= history.length - 1) return false;
    return goToHistoryIndex(historyIndex + 1, options);
  }

  /**
   * Replace the current history entry in place without pushing or truncating
   * history or running navigation guards/listeners.
   */
  function replace(target: RouteTarget): boolean {
    const to = normalizeRoute(target);
    if (isSameRoute(current, to)) return true;
    history = history.map((entry, idx) =>
      idx === historyIndex ? cloneRoute(to) : entry,
    );
    current = cloneRoute(to);
    return true;
  }

  function destroy(): void {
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
