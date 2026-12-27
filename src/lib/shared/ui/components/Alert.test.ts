import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { Alert, ALERT_SIZE, ALERT_VARIANT } from "$lib/ui";

function textSnippet(text: string) {
  return createRawSnippet(() => ({
    render: () => `<span>${text}</span>`,
  }));
}

describe("Alert", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders with role=alert and default danger/sm styling", () => {
    render(Alert, {
      "data-testid": "banner",
      children: textSnippet("Failed to save"),
    });

    const alert = screen.getByRole("alert");
    expect(alert.getAttribute("data-testid")).toBe("banner");
    expect(alert.getAttribute("data-variant")).toBe(ALERT_VARIANT.DANGER);
    expect(alert.getAttribute("data-size")).toBe(ALERT_SIZE.SM);
    expect(alert.className).toContain("bg-status-danger-subtle");
    expect(alert.className).toContain("text-status-danger-text");
    expect(alert.textContent).toContain("Failed to save");
  });

  it("supports warning/md styling and custom role", () => {
    render(Alert, {
      variant: ALERT_VARIANT.WARNING,
      size: ALERT_SIZE.MD,
      role: "status",
      class: "mt-ui-2",
      children: textSnippet("Check connection"),
    });

    const alert = screen.getByRole("status");
    expect(alert.className).toContain("bg-status-warning-subtle");
    expect(alert.className).toContain("px-ui-4");
    expect(alert.className).toContain("mt-ui-2");
  });

  it("falls back to danger/sm for unknown variant or size", () => {
    render(Alert, {
      variant: "unknown",
      size: "huge",
      children: textSnippet("Fallback"),
    });

    const alert = screen.getByRole("alert");
    expect(alert.className).toContain("bg-status-danger-subtle");
    expect(alert.className).toContain("px-ui-3");
  });
});
