import { describe, expect, it, vi } from "vitest";
import { APP_VIEW, PROJECT_SUBVIEW } from "./appViews.js";
import { createRouterStore } from "./routerStore.svelte.js";

describe("createRouterStore", () => {
  it("initializes with the provided route and navigates with string or object targets", () => {
    const router = createRouterStore(APP_VIEW.TASK);
    expect(router.view).toBe(APP_VIEW.TASK);
    expect(router.params).toEqual({});

    const onCommit = vi.fn();
    expect(
      router.navigate(
        { view: APP_VIEW.PROJECTS, params: { projectId: 42 } },
        { onCommit },
      ),
    ).toBe(true);
    expect(router.view).toBe(APP_VIEW.PROJECTS);
    expect(router.params).toEqual({ projectId: 42 });
    expect(onCommit).toHaveBeenCalledTimes(1);

    expect(router.navigate(APP_VIEW.ISSUES)).toBe(true);
    expect(router.view).toBe(APP_VIEW.ISSUES);
    expect(router.params).toEqual({});
  });

  it("skips beforeNavigate guards on no-op navigations to the same route", () => {
    const router = createRouterStore({
      view: APP_VIEW.ISSUE_SPECS,
      params: { specId: 1, mode: "run" },
    });
    const guard = vi.fn(({ cancel }: { cancel: () => void }) => cancel());
    router.beforeNavigate(guard);

    const onCommit = vi.fn();
    expect(
      router.navigate(
        { view: APP_VIEW.ISSUE_SPECS, params: { specId: 1, mode: "run" } },
        { onCommit },
      ),
    ).toBe(true);
    expect(guard).not.toHaveBeenCalled();
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("supports cancelling navigation in beforeNavigate and resuming via proceed()", () => {
    const router = createRouterStore({
      view: APP_VIEW.ISSUE_SPECS,
      params: { specId: 1, mode: "run" },
    });
    const onCommit = vi.fn();
    const afterListener = vi.fn();
    router.afterNavigate(afterListener);

    let pendingProceed: (() => boolean) | null = null;
    const guard = vi.fn(({ from, to, cancel, proceed }) => {
      expect(from).toEqual({
        view: APP_VIEW.ISSUE_SPECS,
        params: { specId: 1, mode: "run" },
      });
      expect(to).toEqual({ view: APP_VIEW.PROJECTS, params: {} });
      cancel();
      pendingProceed = proceed;
    });
    router.beforeNavigate(guard);

    expect(router.navigate(APP_VIEW.PROJECTS, { onCommit })).toBe(false);
    expect(router.view).toBe(APP_VIEW.ISSUE_SPECS);
    expect(onCommit).not.toHaveBeenCalled();
    expect(afterListener).not.toHaveBeenCalled();
    expect(typeof pendingProceed).toBe("function");

    // Proceeding commits the route and onCommit without re-running guards
    expect(pendingProceed!()).toBe(true);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(router.view).toBe(APP_VIEW.PROJECTS);
    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(afterListener).toHaveBeenCalledWith({
      from: {
        view: APP_VIEW.ISSUE_SPECS,
        params: { specId: 1, mode: "run" },
      },
      to: { view: APP_VIEW.PROJECTS, params: {} },
    });
  });

  it("supports returning false from beforeNavigate and stops subsequent guards", () => {
    const router = createRouterStore(APP_VIEW.TASK);
    const firstGuard = vi.fn(() => false);
    const secondGuard = vi.fn();
    router.beforeNavigate(firstGuard);
    router.beforeNavigate(secondGuard);

    expect(router.navigate(APP_VIEW.PROJECTS)).toBe(false);
    expect(firstGuard).toHaveBeenCalledTimes(1);
    expect(secondGuard).not.toHaveBeenCalled();
    expect(router.view).toBe(APP_VIEW.TASK);
  });

  it("unregisters guards and listeners on unsubscribe and destroy", () => {
    const router = createRouterStore(APP_VIEW.TASK);
    const guard = vi.fn(({ cancel }: { cancel: () => void }) => cancel());
    const after = vi.fn();

    const unsubGuard = router.beforeNavigate(guard);
    router.afterNavigate(after);

    expect(router.navigate(APP_VIEW.PROJECTS)).toBe(false);
    unsubGuard();
    expect(router.navigate(APP_VIEW.PROJECTS)).toBe(true);
    expect(after).toHaveBeenCalledTimes(1);

    router.destroy();
    expect(router.navigate(APP_VIEW.ISSUES)).toBe(true);
    expect(after).toHaveBeenCalledTimes(1);
  });

  it("tracks history across navigations and supports back() and forward()", () => {
    const router = createRouterStore({
      view: APP_VIEW.TASK,
      params: { taskId: 1 },
    });

    expect(router.canGoBack).toBe(false);
    expect(router.canGoForward).toBe(false);
    expect(router.back()).toBe(false);
    expect(router.forward()).toBe(false);

    expect(
      router.navigate({
        view: APP_VIEW.PROJECTS,
        params: { subview: PROJECT_SUBVIEW.DETAIL, projectId: 10 },
      }),
    ).toBe(true);
    expect(router.canGoBack).toBe(true);
    expect(router.canGoForward).toBe(false);

    expect(router.navigate(APP_VIEW.ISSUES)).toBe(true);
    expect(router.canGoBack).toBe(true);
    expect(router.canGoForward).toBe(false);

    // No-op navigation does not push duplicate history entries
    expect(router.navigate(APP_VIEW.ISSUES)).toBe(true);

    expect(router.back()).toBe(true);
    expect(router.view).toBe(APP_VIEW.PROJECTS);
    expect(router.params).toEqual({
      subview: PROJECT_SUBVIEW.DETAIL,
      projectId: 10,
    });
    expect(router.canGoBack).toBe(true);
    expect(router.canGoForward).toBe(true);

    expect(router.back()).toBe(true);
    expect(router.view).toBe(APP_VIEW.TASK);
    expect(router.params).toEqual({ taskId: 1 });
    expect(router.canGoBack).toBe(false);
    expect(router.canGoForward).toBe(true);
    expect(router.back()).toBe(false);

    expect(router.forward()).toBe(true);
    expect(router.view).toBe(APP_VIEW.PROJECTS);
    expect(router.params).toEqual({
      subview: PROJECT_SUBVIEW.DETAIL,
      projectId: 10,
    });
    expect(router.canGoBack).toBe(true);
    expect(router.canGoForward).toBe(true);

    expect(router.forward()).toBe(true);
    expect(router.view).toBe(APP_VIEW.ISSUES);
    expect(router.canGoForward).toBe(false);
    expect(router.forward()).toBe(false);
  });

  it("clears forward history on a new committed navigation and preserves it on no-op or cancelled navigation", () => {
    const router = createRouterStore(APP_VIEW.TASK);
    router.navigate(APP_VIEW.PROJECTS);
    router.navigate(APP_VIEW.ISSUES);
    expect(router.back()).toBe(true);
    expect(router.view).toBe(APP_VIEW.PROJECTS);
    expect(router.canGoForward).toBe(true);

    // No-op navigation to the same route keeps forward history intact
    expect(router.navigate(APP_VIEW.PROJECTS)).toBe(true);
    expect(router.canGoForward).toBe(true);

    // Cancelled navigation keeps forward history intact
    const unsub = router.beforeNavigate(({ to }) => {
      if (to.view === APP_VIEW.GITHUB_ISSUES) return false;
    });
    expect(router.navigate(APP_VIEW.GITHUB_ISSUES)).toBe(false);
    expect(router.view).toBe(APP_VIEW.PROJECTS);
    expect(router.canGoForward).toBe(true);
    unsub();

    // Committed new navigation truncates forward entries
    expect(router.navigate(APP_VIEW.ISSUE_SPECS)).toBe(true);
    expect(router.view).toBe(APP_VIEW.ISSUE_SPECS);
    expect(router.canGoBack).toBe(true);
    expect(router.canGoForward).toBe(false);

    expect(router.back()).toBe(true);
    expect(router.view).toBe(APP_VIEW.PROJECTS);
  });

  it("runs beforeNavigate guards and afterNavigate listeners during back() and forward(), including cancel and proceed()", () => {
    const router = createRouterStore(APP_VIEW.TASK);
    router.navigate({
      view: APP_VIEW.ISSUE_SPECS,
      params: { specId: 3, mode: "run" },
    });
    router.navigate(APP_VIEW.PROJECTS);
    expect(router.back()).toBe(true);

    const afterListener = vi.fn();
    router.afterNavigate(afterListener);

    let blockTransitions = true;
    let pendingProceed: (() => boolean) | null = null;
    const guard = vi.fn(({ cancel, proceed }) => {
      if (!blockTransitions) return;
      cancel();
      pendingProceed = proceed;
      return false;
    });
    router.beforeNavigate(guard);

    // Cancelled back()
    expect(router.back()).toBe(false);
    expect(guard).toHaveBeenLastCalledWith(
      expect.objectContaining({
        from: {
          view: APP_VIEW.ISSUE_SPECS,
          params: { specId: 3, mode: "run" },
        },
        to: { view: APP_VIEW.TASK, params: {} },
      }),
    );
    expect(router.view).toBe(APP_VIEW.ISSUE_SPECS);
    expect(router.canGoBack).toBe(true);
    expect(router.canGoForward).toBe(true);
    expect(afterListener).not.toHaveBeenCalled();

    // Resuming back() via proceed() commits without re-running guards and keeps forward stack
    expect(pendingProceed!()).toBe(true);
    expect(guard).toHaveBeenCalledTimes(1);
    expect(router.view).toBe(APP_VIEW.TASK);
    expect(router.canGoBack).toBe(false);
    expect(router.canGoForward).toBe(true);
    expect(afterListener).toHaveBeenCalledWith({
      from: {
        view: APP_VIEW.ISSUE_SPECS,
        params: { specId: 3, mode: "run" },
      },
      to: { view: APP_VIEW.TASK, params: {} },
    });

    // Cancelled forward() then proceed()
    afterListener.mockClear();
    expect(router.forward()).toBe(false);
    expect(guard).toHaveBeenLastCalledWith(
      expect.objectContaining({
        from: { view: APP_VIEW.TASK, params: {} },
        to: {
          view: APP_VIEW.ISSUE_SPECS,
          params: { specId: 3, mode: "run" },
        },
      }),
    );
    expect(router.view).toBe(APP_VIEW.TASK);
    expect(afterListener).not.toHaveBeenCalled();

    expect(pendingProceed!()).toBe(true);
    expect(router.view).toBe(APP_VIEW.ISSUE_SPECS);
    expect(router.canGoBack).toBe(true);
    expect(router.canGoForward).toBe(true);
    expect(afterListener).toHaveBeenCalledWith({
      from: { view: APP_VIEW.TASK, params: {} },
      to: {
        view: APP_VIEW.ISSUE_SPECS,
        params: { specId: 3, mode: "run" },
      },
    });

    // Unblocked forward() runs guard and afterListener
    blockTransitions = false;
    afterListener.mockClear();
    expect(router.forward()).toBe(true);
    expect(guard).toHaveBeenCalledTimes(3);
    expect(router.view).toBe(APP_VIEW.PROJECTS);
    expect(afterListener).toHaveBeenCalledWith({
      from: {
        view: APP_VIEW.ISSUE_SPECS,
        params: { specId: 3, mode: "run" },
      },
      to: { view: APP_VIEW.PROJECTS, params: {} },
    });
  });

  it("replaces the current history entry in place without pushing history or running hooks", () => {
    const router = createRouterStore(APP_VIEW.TASK);
    const guard = vi.fn();
    const after = vi.fn();
    router.beforeNavigate(guard);
    router.afterNavigate(after);

    expect(router.replace({ view: APP_VIEW.TASK, params: { taskId: 7 } })).toBe(
      true,
    );
    expect(router.view).toBe(APP_VIEW.TASK);
    expect(router.params).toEqual({ taskId: 7 });
    expect(router.canGoBack).toBe(false);
    expect(router.canGoForward).toBe(false);
    expect(guard).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();

    router.navigate(APP_VIEW.PROJECTS);
    expect(router.back()).toBe(true);
    expect(router.params).toEqual({ taskId: 7 });
  });
});
