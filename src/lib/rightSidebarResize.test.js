import { afterEach, describe, expect, it } from "vitest";
import {
  clampRightSidebarWidth,
  computeRightSidebarBounds,
  computeRightSidebarKeyboardWidth,
  getDefaultRightSidebarWidthPx,
  getRightSidebarAriaLabel,
  getRightSidebarTitle,
  isWideRightSidebarMode,
  MAIN_MIN_WIDTH_REM,
  measureRightSidebarBounds,
  resolveRightSidebarWidthOnStateChange,
  RIGHT_SIDEBAR_MODE,
  RIGHT_SIDEBAR_NARROW_WIDTH_REM,
  RIGHT_SIDEBAR_WIDE_WIDTH_REM,
} from "./rightSidebarResize.js";

describe("rightSidebarResize", () => {
  afterEach(() => {
    document.body.innerHTML = "";
    document.documentElement.style.fontSize = "";
  });

  it("identifies narrow vs wide modes and computes default widths", () => {
    expect(isWideRightSidebarMode("jira")).toBe(false);
    expect(isWideRightSidebarMode("logs")).toBe(false);
    expect(isWideRightSidebarMode("review")).toBe(true);
    expect(isWideRightSidebarMode("pr")).toBe(true);
    expect(isWideRightSidebarMode("pr_review")).toBe(true);
    expect(isWideRightSidebarMode(null)).toBe(false);

    expect(getDefaultRightSidebarWidthPx("jira")).toBe(
      RIGHT_SIDEBAR_NARROW_WIDTH_REM * 16,
    );
    expect(getDefaultRightSidebarWidthPx("logs")).toBe(384);
    expect(getDefaultRightSidebarWidthPx("review")).toBe(
      RIGHT_SIDEBAR_WIDE_WIDTH_REM * 16,
    );
    expect(getDefaultRightSidebarWidthPx("pr")).toBe(608);
    expect(getDefaultRightSidebarWidthPx("pr_review", 20)).toBe(760);
    expect(getDefaultRightSidebarWidthPx("jira", NaN)).toBe(384);
  });

  it("computes min and max bounds respecting main content minimum width", () => {
    // 1280px viewport - 256px left sidebar = 1024px available; mainMinWidth = 320px
    expect(
      computeRightSidebarBounds({
        mode: "jira",
        availableWidthPx: 1024,
      }),
    ).toEqual({
      minWidthPx: 384,
      maxWidthPx: 704,
    });

    expect(
      computeRightSidebarBounds({
        mode: "review",
        availableWidthPx: 1024,
      }),
    ).toEqual({
      minWidthPx: 608,
      maxWidthPx: 704,
    });

    // When available space cannot accommodate both minWidthPx and mainMinWidthPx,
    // maxWidthPx floors at minWidthPx so the sidebar never shrinks below its minimum.
    expect(
      computeRightSidebarBounds({
        mode: "review",
        availableWidthPx: 700,
        mainMinWidthPx: 320,
      }),
    ).toEqual({
      minWidthPx: 608,
      maxWidthPx: 608,
    });

    // Floors fractional available widths so main never dips below mainMinWidthPx
    expect(
      computeRightSidebarBounds({
        mode: "jira",
        availableWidthPx: 900.9,
        mainMinWidthPx: MAIN_MIN_WIDTH_REM * 16,
      }),
    ).toEqual({
      minWidthPx: 384,
      maxWidthPx: 580,
    });

    expect(
      computeRightSidebarBounds({
        mode: "jira",
        availableWidthPx: Infinity,
      }),
    ).toEqual({
      minWidthPx: 384,
      maxWidthPx: Infinity,
    });
  });

  it("clamps widths within minimum and maximum bounds", () => {
    const bounds = { minWidthPx: 384, maxWidthPx: 704 };

    expect(clampRightSidebarWidth(200, bounds)).toBe(384);
    expect(clampRightSidebarWidth(384, bounds)).toBe(384);
    expect(clampRightSidebarWidth(512.4, bounds)).toBe(512);
    expect(clampRightSidebarWidth(704, bounds)).toBe(704);
    expect(clampRightSidebarWidth(900, bounds)).toBe(704);
    expect(clampRightSidebarWidth(NaN, bounds)).toBe(384);
    expect(clampRightSidebarWidth(Infinity, bounds)).toBe(384);
    expect(
      clampRightSidebarWidth(650, { minWidthPx: 608, maxWidthPx: Infinity }),
    ).toBe(650);
  });

  it("resets resized width on reopen and clamps on bounds/mode changes while open", () => {
    const narrowBounds = { minWidthPx: 384, maxWidthPx: 704 };
    const wideBounds = { minWidthPx: 608, maxWidthPx: 704 };
    const shrunkWindowBounds = { minWidthPx: 384, maxWidthPx: 440 };

    // Opening or reopening always resets width to null (default for active mode)
    expect(
      resolveRightSidebarWidthOnStateChange({
        wasOpen: false,
        isOpen: true,
        customWidthPx: 550,
        bounds: narrowBounds,
      }),
    ).toBeNull();

    // Closing keeps width untouched until exit animation completes; reopen resets it
    expect(
      resolveRightSidebarWidthOnStateChange({
        wasOpen: true,
        isOpen: false,
        customWidthPx: 550,
        bounds: narrowBounds,
      }),
    ).toBe(550);

    // Switching to wide mode while open raises resized narrow width to wide minimum
    expect(
      resolveRightSidebarWidthOnStateChange({
        wasOpen: true,
        isOpen: true,
        customWidthPx: 450,
        bounds: wideBounds,
      }),
    ).toBe(608);

    // Shrinking the window while open clamps customWidthPx down to the new max
    expect(
      resolveRightSidebarWidthOnStateChange({
        wasOpen: true,
        isOpen: true,
        customWidthPx: 620,
        bounds: shrunkWindowBounds,
      }),
    ).toBe(440);

    // Default (unresized) width remains null across mode/window updates
    expect(
      resolveRightSidebarWidthOnStateChange({
        wasOpen: true,
        isOpen: true,
        customWidthPx: null,
        bounds: wideBounds,
      }),
    ).toBeNull();
  });

  it("measures bounds from parent container, left sibling, and main min-width", () => {
    const row = document.createElement("div");
    const leftSidebar = document.createElement("aside");
    const main = document.createElement("main");
    const rightSidebar = document.createElement("aside");
    const dialog = document.createElement("dialog");

    main.style.minWidth = "320px";
    Object.defineProperty(row, "clientWidth", { value: 1280 });
    leftSidebar.getBoundingClientRect = () => ({ width: 256 });
    dialog.getBoundingClientRect = () => ({ width: 400 });

    row.append(leftSidebar, main, rightSidebar, dialog);
    document.body.appendChild(row);

    expect(measureRightSidebarBounds(rightSidebar, "jira")).toEqual({
      minWidthPx: 384,
      maxWidthPx: 704,
    });
    expect(measureRightSidebarBounds(rightSidebar, "review")).toEqual({
      minWidthPx: 608,
      maxWidthPx: 704,
    });
  });

  it("computes keyboard resize widths with clamping and Home reset", () => {
    const bounds = { minWidthPx: 384, maxWidthPx: 450 };

    expect(
      computeRightSidebarKeyboardWidth({
        key: "ArrowLeft",
        customWidthPx: null,
        bounds,
      }),
    ).toBe(400);

    expect(
      computeRightSidebarKeyboardWidth({
        key: "ArrowLeft",
        shiftKey: true,
        customWidthPx: 420,
        bounds,
      }),
    ).toBe(450);

    expect(
      computeRightSidebarKeyboardWidth({
        key: "ArrowRight",
        customWidthPx: 390,
        bounds,
      }),
    ).toBe(384);

    expect(
      computeRightSidebarKeyboardWidth({
        key: "Home",
        customWidthPx: 440,
        bounds,
      }),
    ).toBeNull();

    expect(
      computeRightSidebarKeyboardWidth({
        key: "Escape",
        customWidthPx: 440,
        bounds,
      }),
    ).toBeUndefined();
  });

  it("resolves sidebar aria labels and titles for all modes", () => {
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.JIRA)).toBe(
      "Jira description",
    );
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.REVIEW)).toBe(
      "Code changes review",
    );
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.PR)).toBe(
      "Pull request details",
    );
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.PR_REVIEW)).toBe(
      "Pull request review details",
    );
    expect(getRightSidebarAriaLabel(RIGHT_SIDEBAR_MODE.LOGS)).toBe(
      "Execution log stream",
    );

    expect(
      getRightSidebarTitle({
        mode: RIGHT_SIDEBAR_MODE.JIRA,
        task: { issue_provider: "github", issue_key: "#29" },
      }),
    ).toBe("GitHub Issue · #29");
    expect(
      getRightSidebarTitle({
        mode: RIGHT_SIDEBAR_MODE.PR,
        prDetails: { number: 42 },
      }),
    ).toBe("Pull Request · #42");
    expect(
      getRightSidebarTitle({
        mode: RIGHT_SIDEBAR_MODE.REVIEW,
        step: { title: "Implement" },
      }),
    ).toBe("Review Changes · Implement");
  });
});
