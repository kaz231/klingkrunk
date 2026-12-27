import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import ResizablePanel from "./ResizablePanel.svelte";
import { RESIZE_EDGE, RESIZING_BODY_ATTR } from "./panelResize.js";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("ResizablePanel", () => {
  it("supports dragging and keyboard resizing on a right-edge (left-docked) panel", async () => {
    const row = document.createElement("div");
    const main = document.createElement("main");
    const target = document.createElement("div");
    main.style.minWidth = "320px";
    Object.defineProperty(row, "clientWidth", {
      configurable: true,
      get: () => 1000,
    });
    row.append(target, main);
    document.body.appendChild(row);

    const { container } = render(ResizablePanel, {
      target,
      props: {
        edge: RESIZE_EDGE.RIGHT,
        defaultWidthRem: 16,
        minWidthRem: 16,
        maxWidthRem: 30,
        ariaLabel: "Navigation",
        handleTestId: "nav-resize-handle",
      },
    });

    const aside = container.querySelector(
      "aside[data-resizable-panel]",
    ) as HTMLElement;
    const handle = screen.getByTestId("nav-resize-handle");
    expect(aside).toBeTruthy();

    row.replaceChildren(aside, main);
    aside.getBoundingClientRect = () =>
      ({
        width:
          parseFloat(aside.style.getPropertyValue("--resizable-panel-width")) ||
          256,
      }) as DOMRect;

    const EventCtor = window.PointerEvent ?? window.MouseEvent;

    // Drag right by 100px -> 256 + 100 = 356px
    await fireEvent.pointerDown(handle, { button: 0, clientX: 256 });
    expect(aside.getAttribute("data-resizing")).toBe("true");
    expect(document.body.hasAttribute(RESIZING_BODY_ATTR)).toBe(true);

    window.dispatchEvent(new EventCtor("pointermove", { clientX: 356 }));
    await tick();
    expect(aside.style.getPropertyValue("--resizable-panel-width")).toBe(
      "356px",
    );

    // Drag past maxWidthRem (30 * 16 = 480px) -> clamps to 480px
    window.dispatchEvent(new EventCtor("pointermove", { clientX: 700 }));
    await tick();
    expect(aside.style.getPropertyValue("--resizable-panel-width")).toBe(
      "480px",
    );

    window.dispatchEvent(new EventCtor("pointerup"));
    await tick();
    expect(aside.hasAttribute("data-resizing")).toBe(false);
    expect(document.body.hasAttribute(RESIZING_BODY_ATTR)).toBe(false);

    // Keyboard resize & Home reset
    await fireEvent.keyDown(handle, { key: "ArrowLeft" });
    expect(aside.style.getPropertyValue("--resizable-panel-width")).toBe(
      "464px",
    );

    await fireEvent.keyDown(handle, { key: "Home" });
    expect(aside.style.getPropertyValue("--resizable-panel-width")).toBe("");
  });

  it("omits resize handle when resizable is false", () => {
    render(ResizablePanel, {
      props: {
        resizable: false,
        handleTestId: "disabled-handle",
      },
    });

    expect(screen.queryByTestId("disabled-handle")).toBeNull();
  });
});
