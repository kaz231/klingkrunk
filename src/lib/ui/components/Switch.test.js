import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { Switch } from "$lib/ui";

describe("Switch", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders unchecked by default with semantic tokens and triggers onclick", async () => {
    const onclick = vi.fn();

    render(Switch, {
      ariaLabel: "Toggle prevent idle system sleep",
      onclick,
    });

    const sw = screen.getByRole("switch", {
      name: "Toggle prevent idle system sleep",
    });
    expect(sw.getAttribute("type")).toBe("button");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(sw.className).toContain("bg-surface-hover");

    await fireEvent.click(sw);
    expect(onclick).toHaveBeenCalledTimes(1);
  });

  it("applies checked styling and disabled state", () => {
    const onclick = vi.fn();

    render(Switch, {
      checked: true,
      disabled: true,
      ariaLabel: "Toggle prevent display sleep",
      onclick,
    });

    const sw = screen.getByRole("switch", {
      name: "Toggle prevent display sleep",
    });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(sw.className).toContain("bg-accent-primary");

    sw.click();
    expect(onclick).not.toHaveBeenCalled();
  });
});
