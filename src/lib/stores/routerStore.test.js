import { describe, expect, it, vi } from "vitest";
import { APP_VIEW } from "../appViews.js";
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
    const guard = vi.fn(({ cancel }) => cancel());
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

    let pendingProceed = null;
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
    expect(pendingProceed()).toBe(true);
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
    const guard = vi.fn(({ cancel }) => cancel());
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
});
