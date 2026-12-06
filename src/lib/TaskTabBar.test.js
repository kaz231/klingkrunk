import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import TaskTabBar from "./TaskTabBar.svelte";
import { DEFAULT_TAB_ID } from "./stores/terminalsStore.svelte.js";

describe("TaskTabBar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("renders Overview and terminal tabs, selection state, and action callbacks", async () => {
    const onSelectTab = vi.fn();
    const onCloseTab = vi.fn();
    const onNewTerminal = vi.fn();

    render(TaskTabBar, {
      tabs: [
        { id: "t1", title: "zsh" },
        { id: "t2", title: "Claude Code" },
      ],
      activeTabId: "t2",
      canOpenTerminal: true,
      onSelectTab,
      onCloseTab,
      onNewTerminal,
    });

    const tablist = screen.getByRole("tablist", { name: "Task tabs" });
    expect(tablist).toBeTruthy();

    const overviewTab = screen.getByRole("tab", { name: "Overview" });
    const t1Tab = screen.getByRole("tab", { name: /zsh/ });
    const t2Tab = screen.getByRole("tab", { name: /Claude Code/ });
    expect(overviewTab.getAttribute("aria-selected")).toBe("false");
    expect(t1Tab.getAttribute("aria-selected")).toBe("false");
    expect(t2Tab.getAttribute("aria-selected")).toBe("true");

    await fireEvent.click(overviewTab);
    expect(onSelectTab).toHaveBeenCalledWith(DEFAULT_TAB_ID);

    await fireEvent.click(t1Tab);
    expect(onSelectTab).toHaveBeenCalledWith("t1");

    await fireEvent.click(
      screen.getByRole("button", { name: "Close zsh tab" }),
    );
    expect(onCloseTab).toHaveBeenCalledWith("t1");

    await fireEvent.click(
      screen.getByRole("button", { name: "New terminal tab" }),
    );
    expect(onNewTerminal).toHaveBeenCalledTimes(1);
  });

  it("hides new terminal button when canOpenTerminal is false", () => {
    render(TaskTabBar, {
      tabs: [],
      activeTabId: DEFAULT_TAB_ID,
      canOpenTerminal: false,
    });

    expect(
      screen
        .getByRole("tab", { name: "Overview" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(
      screen.queryByRole("button", { name: "New terminal tab" }),
    ).toBeNull();
  });

  it("supports a custom ariaLabel for project tabs", () => {
    render(TaskTabBar, {
      tabs: [{ id: "p1", title: "zsh" }],
      activeTabId: "p1",
      canOpenTerminal: true,
      ariaLabel: "Project tabs",
    });

    expect(screen.getByRole("tablist", { name: "Project tabs" })).toBeTruthy();
  });

  it("renders extraTabs next to Overview and dispatches selection", async () => {
    const onSelectTab = vi.fn();

    render(TaskTabBar, {
      tabs: [{ id: "p1", title: "zsh" }],
      extraTabs: [{ id: "archived", label: "Archived" }],
      activeTabId: "archived",
      canOpenTerminal: true,
      ariaLabel: "Project tabs",
      onSelectTab,
    });

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((el) => el.textContent?.trim())).toEqual([
      "Overview",
      "Archived",
      ">_ zsh",
    ]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("false");
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    expect(tabs[2].getAttribute("aria-selected")).toBe("false");

    await fireEvent.click(tabs[1]);
    expect(onSelectTab).toHaveBeenCalledWith("archived");
  });
});
