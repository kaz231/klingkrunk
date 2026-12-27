import { afterEach, describe, expect, it } from "vitest";
import {
  clampPanelWidth,
  computeKeyboardResizedWidth,
  computePanelResizeBounds,
  computePointerResizedWidth,
  DEFAULT_SIBLING_MIN_WIDTH_REM,
  measurePanelBounds,
  remToPx,
  RESIZE_EDGE,
  resolvePanelWidthOnStateChange,
} from "./panelResize.js";

describe("panelResize", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.style.fontSize = "";
  });

  it("converts rem values to pixels with safe fallbacks", () => {
    expect(remToPx(24)).toBe(384);
    expect(remToPx(38)).toBe(608);
    expect(remToPx(38, 20)).toBe(760);
    expect(remToPx(24, NaN)).toBe(384);
  });

  it("computes min and max bounds respecting explicit max and sibling minimum", () => {
    expect(
      computePanelResizeBounds({
        minWidthRem: 24,
        availableWidthPx: 1024,
      }),
    ).toEqual({
      minWidthPx: 384,
      maxWidthPx: 704,
    });

    expect(
      computePanelResizeBounds({
        minWidthRem: 16,
        maxWidthRem: 30,
        availableWidthPx: 1200,
      }),
    ).toEqual({
      minWidthPx: 256,
      maxWidthPx: 480,
    });

    expect(
      computePanelResizeBounds({
        minWidthRem: 38,
        availableWidthPx: 700,
        siblingMinWidthPx: 320,
      }),
    ).toEqual({
      minWidthPx: 608,
      maxWidthPx: 608,
    });

    expect(
      computePanelResizeBounds({
        minWidthRem: 24,
        availableWidthPx: 900.9,
        siblingMinWidthPx: DEFAULT_SIBLING_MIN_WIDTH_REM * 16,
      }),
    ).toEqual({
      minWidthPx: 384,
      maxWidthPx: 580,
    });
  });

  it("clamps candidate widths within bounds", () => {
    const bounds = { minWidthPx: 384, maxWidthPx: 704 };

    expect(clampPanelWidth(200, bounds)).toBe(384);
    expect(clampPanelWidth(512.4, bounds)).toBe(512);
    expect(clampPanelWidth(900, bounds)).toBe(704);
    expect(clampPanelWidth(NaN, bounds)).toBe(384);
    expect(
      clampPanelWidth(650, { minWidthPx: 608, maxWidthPx: Infinity }),
    ).toBe(650);
  });

  it("resolves width across open/close transitions respecting resetOnReopen", () => {
    const narrowBounds = { minWidthPx: 384, maxWidthPx: 704 };
    const wideBounds = { minWidthPx: 608, maxWidthPx: 704 };

    expect(
      resolvePanelWidthOnStateChange({
        wasOpen: false,
        isOpen: true,
        customWidthPx: 550,
        bounds: narrowBounds,
        resetOnReopen: true,
      }),
    ).toBeNull();

    expect(
      resolvePanelWidthOnStateChange({
        wasOpen: false,
        isOpen: true,
        customWidthPx: 550,
        bounds: narrowBounds,
        resetOnReopen: false,
      }),
    ).toBe(550);

    expect(
      resolvePanelWidthOnStateChange({
        wasOpen: true,
        isOpen: false,
        customWidthPx: 550,
        bounds: narrowBounds,
      }),
    ).toBe(550);

    expect(
      resolvePanelWidthOnStateChange({
        wasOpen: true,
        isOpen: true,
        customWidthPx: 450,
        bounds: wideBounds,
      }),
    ).toBe(608);
  });

  it("measures bounds from parent container, siblings, and main min-width", () => {
    const row = document.createElement("div");
    const leftSidebar = document.createElement("aside");
    const main = document.createElement("main");
    const rightSidebar = document.createElement("aside");
    const dialog = document.createElement("dialog");

    main.style.minWidth = "320px";
    Object.defineProperty(row, "clientWidth", { value: 1280 });
    leftSidebar.getBoundingClientRect = () => ({ width: 256 }) as DOMRect;
    dialog.getBoundingClientRect = () => ({ width: 400 }) as DOMRect;

    row.append(leftSidebar, main, rightSidebar, dialog);
    document.body.appendChild(row);

    expect(measurePanelBounds(rightSidebar, { minWidthRem: 24 })).toEqual({
      minWidthPx: 384,
      maxWidthPx: 704,
    });
    expect(measurePanelBounds(rightSidebar, { minWidthRem: 38 })).toEqual({
      minWidthPx: 608,
      maxWidthPx: 704,
    });
  });

  it("computes pointer drag deltas for both left and right edges", () => {
    const bounds = { minWidthPx: 256, maxWidthPx: 600 };

    // Left-edge handle (right-docked panel): dragging left grows width
    expect(
      computePointerResizedWidth({
        edge: RESIZE_EDGE.LEFT,
        startWidthPx: 384,
        startClientX: 800,
        currentClientX: 700,
        bounds,
      }),
    ).toBe(484);

    // Right-edge handle (left-docked panel): dragging right grows width
    expect(
      computePointerResizedWidth({
        edge: RESIZE_EDGE.RIGHT,
        startWidthPx: 256,
        startClientX: 256,
        currentClientX: 356,
        bounds,
      }),
    ).toBe(356);
  });

  it("computes keyboard resize widths for left and right edges with Home reset", () => {
    const bounds = { minWidthPx: 384, maxWidthPx: 450 };

    expect(
      computeKeyboardResizedWidth({
        edge: RESIZE_EDGE.LEFT,
        key: "ArrowLeft",
        customWidthPx: null,
        bounds,
      }),
    ).toBe(400);

    expect(
      computeKeyboardResizedWidth({
        edge: RESIZE_EDGE.LEFT,
        key: "ArrowLeft",
        shiftKey: true,
        customWidthPx: 420,
        bounds,
      }),
    ).toBe(450);

    expect(
      computeKeyboardResizedWidth({
        edge: RESIZE_EDGE.RIGHT,
        key: "ArrowRight",
        customWidthPx: null,
        bounds,
      }),
    ).toBe(400);

    expect(
      computeKeyboardResizedWidth({
        edge: RESIZE_EDGE.RIGHT,
        key: "ArrowLeft",
        customWidthPx: 400,
        bounds,
      }),
    ).toBe(384);

    expect(
      computeKeyboardResizedWidth({
        edge: RESIZE_EDGE.LEFT,
        key: "Home",
        customWidthPx: 440,
        bounds,
      }),
    ).toBeNull();

    expect(
      computeKeyboardResizedWidth({
        edge: RESIZE_EDGE.LEFT,
        key: "Escape",
        customWidthPx: 440,
        bounds,
      }),
    ).toBeUndefined();
  });
});
