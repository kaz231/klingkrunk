import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";

function textSnippet(text: string) {
  return createRawSnippet(() => ({
    render: () => `<span>${text}</span>`,
  }));
}

describe("Button", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders with default type, variant, size, and triggers onclick", async () => {
    const onclick = vi.fn();

    render(Button, {
      onclick,
      children: textSnippet("Save changes"),
    });

    const button = screen.getByRole("button", { name: "Save changes" });
    expect(button.getAttribute("type")).toBe("button");
    expect(button.getAttribute("data-variant")).toBe(BUTTON_VARIANT.SECONDARY);
    expect(button.getAttribute("data-size")).toBe(BUTTON_SIZE.SM);
    expect(button.className).toContain("bg-surface-elevated");
    expect(button.className).toContain("px-ui-3");

    await fireEvent.click(button);
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it("applies semantic variant and size classes and merges custom classes", () => {
    render(Button, {
      variant: BUTTON_VARIANT.WARNING,
      size: BUTTON_SIZE.MD,
      class: "w-full",
      children: textSnippet("Force Archive"),
    });

    const button = screen.getByRole("button", { name: "Force Archive" });
    expect(button.getAttribute("data-variant")).toBe(BUTTON_VARIANT.WARNING);
    expect(button.getAttribute("data-size")).toBe(BUTTON_SIZE.MD);
    expect(button.className).toContain("bg-status-warning");
    expect(button.className).toContain("px-ui-4");
    expect(button.className).toContain("w-full");
  });

  it("supports icon size, ghost variant, disabled state, and forwarded ARIA attributes", async () => {
    const onclick = vi.fn();

    render(Button, {
      variant: BUTTON_VARIANT.GHOST,
      size: BUTTON_SIZE.ICON,
      disabled: true,
      "aria-label": "Close dialog",
      title: "Close",
      onclick,
      children: textSnippet("×"),
    });

    const button = screen.getByRole("button", { name: "Close dialog" });
    expect(button.hasAttribute("disabled")).toBe(true);
    expect(button.getAttribute("title")).toBe("Close");
    expect(button.className).toContain("h-ui-7");
    expect(button.className).toContain("w-ui-7");
    expect(button.className).toContain("text-text-muted");

    button.click();
    expect(onclick).not.toHaveBeenCalled();
  });

  it("supports compact icon_sm size", () => {
    render(Button, {
      variant: BUTTON_VARIANT.GHOST,
      size: BUTTON_SIZE.ICON_SM,
      "aria-label": "Clear search",
      children: textSnippet("×"),
    });

    const button = screen.getByRole("button", { name: "Clear search" });
    expect(button.getAttribute("data-size")).toBe(BUTTON_SIZE.ICON_SM);
    expect(button.className).toContain("h-ui-5");
    expect(button.className).toContain("w-ui-5");
  });

  it("falls back to secondary/sm styling for unknown variant or size values", () => {
    render(Button, {
      variant: "unknown",
      size: "huge",
      children: textSnippet("Fallback"),
    });

    const button = screen.getByRole("button", { name: "Fallback" });
    expect(button.className).toContain("bg-surface-elevated");
    expect(button.className).toContain("px-ui-3");
  });

  it("supports the subtle accent variant", () => {
    render(Button, {
      variant: BUTTON_VARIANT.SUBTLE,
      size: BUTTON_SIZE.SM,
      children: textSnippet("New Spec"),
    });

    const button = screen.getByRole("button", { name: "New Spec" });
    expect(button.getAttribute("data-variant")).toBe(BUTTON_VARIANT.SUBTLE);
    expect(button.className).toContain("border-accent-border");
    expect(button.className).toContain("bg-accent-subtle");
    expect(button.className).toContain("text-accent-hover");
  });

  it("supports highlight and highlight_subtle variants", () => {
    const { rerender } = render(Button, {
      variant: BUTTON_VARIANT.HIGHLIGHT,
      size: BUTTON_SIZE.MD,
      children: textSnippet("Archive"),
    });

    let button = screen.getByRole("button", { name: "Archive" });
    expect(button.getAttribute("data-variant")).toBe(BUTTON_VARIANT.HIGHLIGHT);
    expect(button.className).toContain("bg-accent-secondary");

    rerender({
      variant: BUTTON_VARIANT.HIGHLIGHT_SUBTLE,
      size: BUTTON_SIZE.SM,
      children: textSnippet("Claude Session"),
    });
    button = screen.getByRole("button", { name: "Claude Session" });
    expect(button.getAttribute("data-variant")).toBe(
      BUTTON_VARIANT.HIGHLIGHT_SUBTLE,
    );
    expect(button.className).toContain("bg-accent-secondary-subtle");
    expect(button.className).toContain("text-accent-secondary-text");
  });

  it("supports the success variant", () => {
    render(Button, {
      variant: BUTTON_VARIANT.SUCCESS,
      size: BUTTON_SIZE.MD,
      children: textSnippet("Approve"),
    });

    const button = screen.getByRole("button", { name: "Approve" });
    expect(button.getAttribute("data-variant")).toBe(BUTTON_VARIANT.SUCCESS);
    expect(button.className).toContain("bg-status-success");
    expect(button.className).toContain("text-text-inverse");
  });
});
