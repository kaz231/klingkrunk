import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/svelte";
import { createRawSnippet } from "svelte";
import { Badge, BADGE_SIZE, BADGE_VARIANT } from "$lib/ui";

function textSnippet(text: string) {
  return createRawSnippet(() => ({
    render: () => `<span>${text}</span>`,
  }));
}

describe("Badge", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders with default neutral variant and sm size", () => {
    render(Badge, {
      "data-testid": "badge",
      children: textSnippet("github"),
    });

    const badge = screen.getByTestId("badge");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.NEUTRAL);
    expect(badge.getAttribute("data-size")).toBe(BADGE_SIZE.SM);
    expect(badge.className).toContain("bg-surface-elevated");
    expect(badge.className).toContain("rounded-ui-full");
  });

  it("applies accent variant, xs size, and custom classes", () => {
    render(Badge, {
      variant: BADGE_VARIANT.ACCENT,
      size: BADGE_SIZE.XS,
      class: "shrink-0 uppercase",
      "data-testid": "badge",
      children: textSnippet("jira"),
    });

    const badge = screen.getByTestId("badge");
    expect(badge.getAttribute("data-variant")).toBe(BADGE_VARIANT.ACCENT);
    expect(badge.getAttribute("data-size")).toBe(BADGE_SIZE.XS);
    expect(badge.className).toContain("bg-accent-subtle");
    expect(badge.className).toContain("text-accent-hover");
    expect(badge.className).toContain("rounded-ui-sm");
    expect(badge.className).toContain("shrink-0");
    expect(badge.className).toContain("uppercase");
  });

  it("falls back to neutral/sm for unknown variant or size", () => {
    render(Badge, {
      variant: "unknown",
      size: "huge",
      "data-testid": "badge",
      children: textSnippet("Fallback"),
    });

    const badge = screen.getByTestId("badge");
    expect(badge.className).toContain("bg-surface-elevated");
    expect(badge.className).toContain("rounded-ui-full");
  });

  it("supports highlight, notify, and info semantic variants", () => {
    const { rerender } = render(Badge, {
      variant: BADGE_VARIANT.HIGHLIGHT,
      "data-testid": "badge",
      children: textSnippet("MCP"),
    });

    let badge = screen.getByTestId("badge");
    expect(badge.className).toContain("bg-accent-secondary-subtle");

    rerender({
      variant: BADGE_VARIANT.NOTIFY,
      "data-testid": "badge",
      children: textSnippet("Slack"),
    });
    badge = screen.getByTestId("badge");
    expect(badge.className).toContain("bg-accent-notify-subtle");

    rerender({
      variant: BADGE_VARIANT.INFO,
      "data-testid": "badge",
      children: textSnippet("Review"),
    });
    badge = screen.getByTestId("badge");
    expect(badge.className).toContain("bg-accent-info-subtle");
  });

  it("renders as an anchor with link interaction styles when href is provided", () => {
    render(Badge, {
      props: {
        variant: BADGE_VARIANT.ACCENT,
        href: "https://github.com/acme/klingkrunk/issues/12",
        target: "_blank",
        rel: "noopener noreferrer",
        "data-testid": "link-badge",
        children: textSnippet("SF-12 · In Progress"),
      },
    });

    const badge = screen.getByTestId("link-badge");
    expect(badge.tagName).toBe("A");
    expect(badge.getAttribute("href")).toBe(
      "https://github.com/acme/klingkrunk/issues/12",
    );
    expect(badge.getAttribute("target")).toBe("_blank");
    expect(badge.getAttribute("rel")).toBe("noopener noreferrer");
    expect(badge.className).toContain("hover:underline");
    expect(badge.className).toContain("focus-visible:ring-focus-ring");
  });
});
