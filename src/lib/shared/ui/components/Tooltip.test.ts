import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { TOOLTIP_POSITION, TOOLTIP_VARIANT, Tooltip } from "$lib/ui";
import {
  computeFloatingTooltipPosition,
  syncFloatingTooltipOverlay,
} from "./tooltip.js";

function triggerSnippet(label = "Hover me") {
  return createRawSnippet(() => ({
    render: () => `<button type="button">${label}</button>`,
  }));
}

describe("Tooltip", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows tooltip on hover/focus and dismisses on mouseleave or Escape", async () => {
    render(Tooltip, {
      text: "Commit changes before pulling",
      variant: TOOLTIP_VARIANT.WARNING,
      position: TOOLTIP_POSITION.TOP,
      tooltipTestId: "warning-tip",
      "data-testid": "tip-wrapper",
      children: triggerSnippet("Pull"),
    });

    expect(screen.queryByRole("tooltip")).toBeNull();

    const wrapper = screen.getByTestId("tip-wrapper");
    await fireEvent.mouseEnter(wrapper);

    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.getAttribute("data-testid")).toBe("warning-tip");
    expect(tooltip.getAttribute("data-variant")).toBe(TOOLTIP_VARIANT.WARNING);
    expect(tooltip.getAttribute("data-position")).toBe(TOOLTIP_POSITION.TOP);
    expect(tooltip.textContent?.trim()).toBe("Commit changes before pulling");

    // Dismiss via Escape (WCAG 1.4.13)
    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).toBeNull();

    // Open on focusin and close on focusout outside wrapper
    await fireEvent.focusIn(wrapper);
    expect(screen.getByRole("tooltip")).toBeTruthy();

    await fireEvent.focusOut(wrapper, { relatedTarget: document.body });
    expect(screen.queryByRole("tooltip")).toBeNull();

    await fireEvent.mouseEnter(wrapper);
    expect(screen.getByRole("tooltip")).toBeTruthy();
    await fireEvent.mouseLeave(wrapper);
    expect(screen.queryByRole("tooltip")).toBeNull();

    // Focusout does not dismiss while pointer remains hovered; mouseleave dismisses once unfocused
    await fireEvent.mouseEnter(wrapper);
    await fireEvent.focusIn(wrapper);
    await fireEvent.focusOut(wrapper, { relatedTarget: document.body });
    expect(screen.getByRole("tooltip")).toBeTruthy();
    await fireEvent.mouseLeave(wrapper);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("does not render tooltip when disabled or text is empty", async () => {
    const { rerender } = render(Tooltip, {
      text: "Hidden when disabled",
      disabled: true,
      "data-testid": "tip-wrapper",
      children: triggerSnippet("Pull"),
    });

    const wrapper = screen.getByTestId("tip-wrapper");
    await fireEvent.mouseEnter(wrapper);
    expect(screen.queryByRole("tooltip")).toBeNull();

    await rerender({
      text: "",
      disabled: false,
      "data-testid": "tip-wrapper",
      children: triggerSnippet("Pull"),
    });
    await fireEvent.mouseEnter(wrapper);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("supports floating and fullWidth modes and clamps/flips floating tooltip positions", async () => {
    expect(
      computeFloatingTooltipPosition(
        { left: 20, right: 200, top: 730, bottom: 760 },
        { width: 240, height: 48 },
        { width: 800, height: 768 },
      ),
    ).toEqual({
      left: 20,
      top: 682,
      placement: TOOLTIP_POSITION.TOP,
    });

    expect(
      computeFloatingTooltipPosition(
        { left: 700, right: 790, top: 10, bottom: 40 },
        { width: 240, height: 48 },
        { width: 800, height: 768 },
        { position: TOOLTIP_POSITION.TOP },
      ),
    ).toEqual({
      left: 552,
      top: 40,
      placement: TOOLTIP_POSITION.BOTTOM,
    });

    render(Tooltip, {
      text: "Full spec title",
      floating: true,
      fullWidth: true,
      tooltipTestId: "floating-tip",
      "data-testid": "floating-tip-wrapper",
      children: triggerSnippet("Spec"),
    });

    const wrapper = screen.getByTestId("floating-tip-wrapper");
    expect(wrapper.className).toContain("flex");
    expect(wrapper.className).toContain("w-full");
    expect(wrapper.className).toContain("min-w-0");

    await fireEvent.mouseEnter(wrapper);
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip.hasAttribute("data-floating-tooltip")).toBe(true);
    expect(tooltip.textContent?.trim()).toBe("Full spec title");
  });

  it("clamps floating tooltip position on left edge and when neither side fits", () => {
    expect(
      computeFloatingTooltipPosition(
        { left: -20, right: 80, top: 30, bottom: 50 },
        { width: 120, height: 100 },
        { width: 300, height: 110 },
        { position: TOOLTIP_POSITION.BOTTOM, padding: 8 },
      ),
    ).toEqual({
      left: 8,
      top: 8,
      placement: TOOLTIP_POSITION.BOTTOM,
    });
  });

  it("handles missing elements, showPopover errors, and sets CSS vars in syncFloatingTooltipOverlay", () => {
    expect(
      syncFloatingTooltipOverlay(null, null, {
        position: TOOLTIP_POSITION.TOP,
      }),
    ).toBe(TOOLTIP_POSITION.TOP);

    const tooltipEl = document.createElement("div");
    const anchorEl = document.createElement("button");
    const showPopover = vi.fn(() => {
      throw new Error("Unsupported in jsdom");
    });
    tooltipEl.showPopover = showPopover;
    tooltipEl.matches = vi.fn(() => false) as unknown as HTMLElement["matches"];
    tooltipEl.getBoundingClientRect = () => ({
      left: 0,
      right: 200,
      top: 0,
      bottom: 40,
      width: 200,
      height: 40,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    anchorEl.getBoundingClientRect = () => ({
      left: 24,
      right: 224,
      top: 40,
      bottom: 72,
      width: 200,
      height: 32,
      x: 24,
      y: 40,
      toJSON: () => ({}),
    });

    expect(
      syncFloatingTooltipOverlay(tooltipEl, null, {
        position: TOOLTIP_POSITION.BOTTOM,
      }),
    ).toBe(TOOLTIP_POSITION.BOTTOM);
    expect(showPopover).toHaveBeenCalledTimes(1);

    const placement = syncFloatingTooltipOverlay(tooltipEl, anchorEl, {
      position: TOOLTIP_POSITION.BOTTOM,
    });
    expect(placement).toBe(TOOLTIP_POSITION.BOTTOM);
    expect(tooltipEl.style.getPropertyValue("--tooltip-top")).toBe("72px");
    expect(tooltipEl.style.getPropertyValue("--tooltip-left")).toBe("24px");
  });
});
