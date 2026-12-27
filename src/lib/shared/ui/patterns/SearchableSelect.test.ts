import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { SearchableSelect } from "$lib/ui";
import {
  defaultFilterOptions,
  groupSelectOptions,
  resolveNextOptionIndex,
} from "./searchableSelect.js";

describe("SearchableSelect", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const sampleOptions = [
    { value: "main", label: "main", group: "local", groupLabel: "Local" },
    { value: "develop", label: "develop", group: "local", groupLabel: "Local" },
    {
      value: "origin/main",
      label: "origin/main",
      group: "origin",
      groupLabel: "Origin",
    },
    {
      value: "origin/develop",
      label: "origin/develop",
      group: "origin",
      groupLabel: "Origin",
    },
  ];

  it("opens on trigger click, invokes onOpen, filters options, and selects an option", async () => {
    const onOpen = vi.fn();
    const onSelect = vi.fn();

    render(SearchableSelect, {
      id: "branch-select",
      value: "main",
      options: sampleOptions,
      ariaLabel: "Base Branch",
      searchPlaceholder: "Filter branches...",
      onOpen,
      onSelect,
    });

    const trigger = screen.getByRole("combobox", { name: "Base Branch" });
    expect(trigger.textContent).toContain("main");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    await fireEvent.click(trigger);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    const searchInput = screen.getByRole("searchbox");
    await fireEvent.input(searchInput, { target: { value: "origin/dev" } });

    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1);
    expect(options[0].textContent).toContain("origin/develop");

    await fireEvent.click(options[0]);
    expect(onSelect).toHaveBeenCalledWith("origin/develop");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("supports keyboard navigation and Escape without propagating out of the dialog", async () => {
    const onSelect = vi.fn();
    const outerEscape = vi.fn();
    const onWindowKeydown = (event: KeyboardEvent) => {
      if (event.key === "Escape") outerEscape(event);
    };
    window.addEventListener("keydown", onWindowKeydown);

    try {
      render(SearchableSelect, {
        value: "main",
        options: sampleOptions,
        ariaLabel: "Base Branch",
        onSelect,
      });

      const trigger = screen.getByRole("combobox", { name: "Base Branch" });
      await fireEvent.keyDown(trigger, { key: "ArrowDown" });

      const searchInput = screen.getByRole("searchbox");
      await fireEvent.keyDown(searchInput, { key: "ArrowDown" });
      await fireEvent.keyDown(searchInput, { key: "ArrowDown" });
      await fireEvent.keyDown(searchInput, { key: "Enter" });

      expect(onSelect).toHaveBeenCalledWith("origin/main");

      await fireEvent.click(trigger);
      expect(screen.getByRole("listbox")).toBeTruthy();

      await fireEvent.keyDown(screen.getByRole("searchbox"), {
        key: "Escape",
      });
      expect(screen.queryByRole("listbox")).toBeNull();
      expect(outerEscape).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener("keydown", onWindowKeydown);
    }
  });

  it("shows loading indicator and error alert inside dropdown", async () => {
    render(SearchableSelect, {
      value: "",
      options: [],
      loading: true,
      loadingText: "Loading branches...",
      loadingTestId: "branch-loading",
      error: "Failed to fetch origin branches: timeout",
      ariaLabel: "Base Branch",
    });

    await fireEvent.click(
      screen.getByRole("combobox", { name: "Base Branch" }),
    );
    expect(screen.getByTestId("branch-loading").textContent).toContain(
      "Loading branches...",
    );
    expect(screen.getByRole("alert").textContent).toContain(
      "Failed to fetch origin branches: timeout",
    );
  });

  it("helpers group, filter, and wrap indices cleanly", () => {
    expect(
      defaultFilterOptions(sampleOptions, "ORIGIN/").map((o) => o.value),
    ).toEqual(["origin/main", "origin/develop"]);
    expect(groupSelectOptions(sampleOptions).map((g) => g.label)).toEqual([
      "Local",
      "Origin",
    ]);
    expect(resolveNextOptionIndex(3, 2, "ArrowDown")).toBe(0);
    expect(resolveNextOptionIndex(3, 0, "ArrowUp")).toBe(2);
    expect(resolveNextOptionIndex(3, 1, "Home")).toBe(0);
    expect(resolveNextOptionIndex(3, 1, "End")).toBe(2);
    expect(resolveNextOptionIndex(0, -1, "ArrowDown")).toBe(-1);
  });
});
