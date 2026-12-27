import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet, tick } from "svelte";
import SideDrawer from "./SideDrawer.svelte";

function makeTextSnippet(text: string) {
  return createRawSnippet(() => ({
    render: () => `<div data-testid="drawer-body">${text}</div>`,
  }));
}

function makeHeaderSnippet(text: string) {
  return createRawSnippet(() => ({
    render: () => `<div data-testid="custom-header">${text}</div>`,
  }));
}

beforeAll(() => {
  Element.prototype.getAnimations ??= () => [];
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("SideDrawer", () => {
  it("renders title, close button, and injected children snippet", async () => {
    const onClose = vi.fn();
    const { container } = render(SideDrawer, {
      props: {
        open: true,
        title: "Details",
        ariaLabel: "Details drawer",
        defaultWidthRem: 30,
        onClose,
        children: makeTextSnippet("Hello drawer"),
      },
    });

    const aside = container.querySelector(
      "aside[data-side-drawer]",
    ) as HTMLElement;
    expect(aside).toBeTruthy();
    expect(aside.hasAttribute("data-closed")).toBe(false);
    expect(aside.getAttribute("aria-label")).toBe("Details drawer");
    expect(aside.style.getPropertyValue("--side-drawer-default-width")).toBe(
      "30rem",
    );
    expect(screen.getByText("Details")).toBeTruthy();
    expect(screen.getByTestId("drawer-body").textContent).toBe("Hello drawer");

    await fireEvent.click(
      screen.getByRole("button", { name: "Close sidebar" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports a custom header snippet", () => {
    render(SideDrawer, {
      props: {
        open: true,
        header: makeHeaderSnippet("Custom Header"),
        children: makeTextSnippet("Body"),
      },
    });

    expect(screen.getByTestId("custom-header").textContent).toBe(
      "Custom Header",
    );
  });

  it("does not fire onAfterClose on initial closed mount, and fires once after closing", async () => {
    const onAfterClose = vi.fn();
    const { rerender } = render(SideDrawer, {
      props: {
        open: false,
        title: "Panel",
        onAfterClose,
        children: makeTextSnippet("Body"),
      },
    });

    await tick();
    expect(onAfterClose).not.toHaveBeenCalled();

    await rerender({
      open: true,
      title: "Panel",
      onAfterClose,
      children: makeTextSnippet("Body"),
    });
    expect(onAfterClose).not.toHaveBeenCalled();

    await rerender({
      open: false,
      title: "Panel",
      onAfterClose,
      children: makeTextSnippet("Body"),
    });
    await tick();
    expect(onAfterClose).toHaveBeenCalledTimes(1);
  });

  it("waits for exit animations before firing onAfterClose and cancels if reopened mid-exit", async () => {
    let resolveAnimation!: () => void;
    const finished = new Promise<void>((resolve) => {
      resolveAnimation = resolve;
    });

    const onAfterClose = vi.fn();
    const { container, rerender } = render(SideDrawer, {
      props: {
        open: true,
        title: "Animated",
        onAfterClose,
        children: makeTextSnippet("Body"),
      },
    });

    const aside = container.querySelector(
      "aside[data-side-drawer]",
    ) as HTMLElement;
    vi.spyOn(aside, "getAnimations").mockReturnValue([
      { finished },
    ] as unknown as Animation[]);

    // Begin closing: animation is still pending -> onAfterClose must not have fired yet
    await rerender({
      open: false,
      title: "Animated",
      onAfterClose,
      children: makeTextSnippet("Body"),
    });
    await tick();
    expect(onAfterClose).not.toHaveBeenCalled();

    // Reopen before animation finishes -> stale close callback must be cancelled
    await rerender({
      open: true,
      title: "Animated",
      onAfterClose,
      children: makeTextSnippet("Body"),
    });
    resolveAnimation();
    await finished;
    await tick();
    expect(onAfterClose).not.toHaveBeenCalled();

    // Now close and let the animation complete -> onAfterClose fires once
    let resolveSecond!: () => void;
    const secondFinished = new Promise<void>((resolve) => {
      resolveSecond = resolve;
    });
    vi.spyOn(aside, "getAnimations").mockReturnValue([
      { finished: secondFinished },
    ] as unknown as Animation[]);

    await rerender({
      open: false,
      title: "Animated",
      onAfterClose,
      children: makeTextSnippet("Body"),
    });
    await tick();
    expect(onAfterClose).not.toHaveBeenCalled();

    resolveSecond();
    await secondFinished;
    await vi.waitFor(() => {
      expect(onAfterClose).toHaveBeenCalledTimes(1);
    });
  });

  it("supports a title snippet alongside the default close button", async () => {
    const onClose = vi.fn();
    render(SideDrawer, {
      props: {
        open: true,
        title: createRawSnippet(() => ({
          render: () => `<span data-testid="snippet-title">Custom Title</span>`,
        })),
        onClose,
        children: makeTextSnippet("Body"),
      },
    });

    expect(screen.getByTestId("snippet-title").textContent).toBe(
      "Custom Title",
    );
    await fireEvent.click(
      screen.getByRole("button", { name: "Close sidebar" }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("renders optional headerActions alongside the close button", () => {
    render(SideDrawer, {
      props: {
        open: true,
        title: "PR Drawer",
        onClose: vi.fn(),
        headerActions: createRawSnippet(() => ({
          render: () => `<button type="button">Extra Action</button>`,
        })),
        children: makeTextSnippet("Body"),
      },
    });

    expect(screen.getByRole("button", { name: "Extra Action" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Close sidebar" })).toBeTruthy();
  });
});
