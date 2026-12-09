import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { TOOLTIP_POSITION, TOOLTIP_VARIANT, Tooltip } from "$lib/ui";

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
});
