import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import TaskTabBar from "./TaskTabBar.svelte";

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
    expect(onSelectTab).toHaveBeenCalledWith("overview");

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
      activeTabId: "overview",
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
});
