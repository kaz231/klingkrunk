import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/svelte";
import { CloseIcon, CodeBracketIcon } from "$lib/ui";

describe("UI icons", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders CloseIcon with default sizing, aria-hidden, and custom attributes", () => {
    const { container, rerender } = render(CloseIcon);
    let svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg.getAttribute("viewBox")).toBe("0 0 20 20");
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("class")).toContain("size-4");
    expect(svg.querySelector("path")).toBeTruthy();

    rerender({ class: "size-5", "data-testid": "custom-close-icon" });
    svg = container.querySelector("svg");
    expect(svg.getAttribute("class")).toContain("size-5");
    expect(svg.getAttribute("data-testid")).toBe("custom-close-icon");
  });

  it("renders CodeBracketIcon with default sizing, aria-hidden, and custom attributes", () => {
    const { container, rerender } = render(CodeBracketIcon);
    let svg = container.querySelector("svg");
    expect(svg).toBeTruthy();
    expect(svg.getAttribute("viewBox")).toBe("0 0 20 20");
    expect(svg.getAttribute("fill")).toBe("currentColor");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("class")).toContain("size-4");
    expect(svg.querySelector("path")?.getAttribute("fill-rule")).toBe(
      "evenodd",
    );

    rerender({ class: "size-3.5", "data-testid": "code-icon" });
    svg = container.querySelector("svg");
    expect(svg.getAttribute("class")).toContain("size-3.5");
    expect(svg.getAttribute("data-testid")).toBe("code-icon");
  });
});
