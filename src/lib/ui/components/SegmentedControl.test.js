import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { SegmentedControl } from "$lib/ui";

const OPTIONS = [
  { value: "details", label: "PR details" },
  { value: "logs", label: "Logs" },
];

describe("SegmentedControl", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders a tablist with selected state and invokes onChange on click", async () => {
    const onChange = vi.fn();
    render(SegmentedControl, {
      props: {
        options: OPTIONS,
        value: "details",
        onChange,
        ariaLabel: "Pull request view",
      },
    });

    const tablist = screen.getByRole("tablist", { name: "Pull request view" });
    expect(tablist).toBeTruthy();

    const detailsTab = screen.getByRole("tab", { name: "PR details" });
    const logsTab = screen.getByRole("tab", { name: "Logs" });
    expect(detailsTab.getAttribute("aria-selected")).toBe("true");
    expect(detailsTab.getAttribute("tabindex")).toBe("0");
    expect(logsTab.getAttribute("aria-selected")).toBe("false");
    expect(logsTab.getAttribute("tabindex")).toBe("-1");

    await fireEvent.click(logsTab);
    expect(onChange).toHaveBeenCalledWith("logs");
  });

  it("supports ArrowRight, ArrowLeft, Home, and End keyboard navigation", async () => {
    const onChange = vi.fn();
    render(SegmentedControl, {
      props: {
        options: OPTIONS,
        value: "details",
        onChange,
      },
    });

    const detailsTab = screen.getByRole("tab", { name: "PR details" });
    const logsTab = screen.getByRole("tab", { name: "Logs" });

    await fireEvent.keyDown(detailsTab, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("logs");

    await fireEvent.keyDown(logsTab, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("details");

    await fireEvent.keyDown(detailsTab, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("logs");

    await fireEvent.keyDown(logsTab, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("details");
  });
});
