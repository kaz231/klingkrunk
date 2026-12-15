import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import TaskTabBar from "./TaskTabBar.svelte";
import { PROJECT_TAB_KIND } from "./projectPageHelpers.js";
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

  it("renders issue spec tabs and opens dropdown menu when newTabMenuItems is provided", async () => {
    const onSelectTerminal = vi.fn();
    const onSelectSpec = vi.fn();

    render(TaskTabBar, {
      tabs: [
        { id: "t1", title: "zsh", kind: PROJECT_TAB_KIND.TERMINAL },
        { id: "i1", title: "Bug Spec", kind: PROJECT_TAB_KIND.ISSUE_SPEC },
      ],
      activeTabId: "i1",
      ariaLabel: "Project tabs",
      newTabMenuItems: [
        { id: "terminal", label: "Terminal", onSelect: onSelectTerminal },
        {
          id: "issue",
          label: "Issue",
          items: [{ id: "spec-1", label: "Bug Spec", onSelect: onSelectSpec }],
        },
      ],
    });

    const issueTab = screen.getByRole("tab", { name: "Bug Spec" });
    expect(issueTab.getAttribute("aria-selected")).toBe("true");
    expect(
      screen.queryByRole("button", { name: "New terminal tab" }),
    ).toBeNull();

    await fireEvent.click(screen.getByTestId("project-new-tab-trigger"));
    await fireEvent.click(screen.getByRole("menuitem", { name: "Terminal" }));
    expect(onSelectTerminal).toHaveBeenCalledTimes(1);
  });

  it("pulses only generating issue spec tab icons, persists across tab switches, and stops when finished", async () => {
    const { rerender } = render(TaskTabBar, {
      tabs: [
        {
          id: "i1",
          title: "Bug Spec",
          kind: PROJECT_TAB_KIND.ISSUE_SPEC,
          generating: true,
        },
        {
          id: "i2",
          title: "Story Spec",
          kind: PROJECT_TAB_KIND.ISSUE_SPEC,
          generating: false,
        },
      ],
      activeTabId: "i1",
      ariaLabel: "Project tabs",
    });

    const getIcon = (tabName) =>
      within(screen.getByRole("tab", { name: tabName })).getByTestId(
        "issue-spec-tab-icon",
      );

    expect(getIcon("Bug Spec").getAttribute("data-generating")).toBe("true");
    expect(getIcon("Bug Spec").classList.contains("animate-pulse")).toBe(true);
    expect(getIcon("Story Spec").getAttribute("data-generating")).toBe("false");
    expect(getIcon("Story Spec").classList.contains("animate-pulse")).toBe(
      false,
    );

    // Switching activeTabId to Overview keeps the generating issue spec tab pulsing
    await rerender({
      tabs: [
        {
          id: "i1",
          title: "Bug Spec",
          kind: PROJECT_TAB_KIND.ISSUE_SPEC,
          generating: true,
        },
        {
          id: "i2",
          title: "Story Spec",
          kind: PROJECT_TAB_KIND.ISSUE_SPEC,
          generating: false,
        },
      ],
      activeTabId: DEFAULT_TAB_ID,
      ariaLabel: "Project tabs",
    });

    expect(getIcon("Bug Spec").classList.contains("animate-pulse")).toBe(true);
    expect(getIcon("Story Spec").classList.contains("animate-pulse")).toBe(
      false,
    );

    // Stopping generation removes animate-pulse
    await rerender({
      tabs: [
        {
          id: "i1",
          title: "Bug Spec",
          kind: PROJECT_TAB_KIND.ISSUE_SPEC,
          generating: false,
        },
        {
          id: "i2",
          title: "Story Spec",
          kind: PROJECT_TAB_KIND.ISSUE_SPEC,
          generating: false,
        },
      ],
      activeTabId: DEFAULT_TAB_ID,
      ariaLabel: "Project tabs",
    });

    expect(getIcon("Bug Spec").getAttribute("data-generating")).toBe("false");
    expect(getIcon("Bug Spec").classList.contains("animate-pulse")).toBe(false);
  });

  it("renders, selects, and closes new issue spec tabs without a terminal icon", async () => {
    const onSelectTab = vi.fn();
    const onCloseTab = vi.fn();

    render(TaskTabBar, {
      tabs: [
        {
          id: "ns-1",
          title: "New Spec",
          kind: PROJECT_TAB_KIND.NEW_ISSUE_SPEC,
        },
      ],
      activeTabId: "ns-1",
      ariaLabel: "Project tabs",
      onSelectTab,
      onCloseTab,
    });

    const newSpecTab = screen.getByRole("tab", { name: "New Spec" });
    expect(newSpecTab.getAttribute("aria-selected")).toBe("true");
    expect(
      within(newSpecTab).getByTestId("new-issue-spec-tab-icon"),
    ).toBeTruthy();
    expect(within(newSpecTab).queryByText(">_")).toBeNull();

    await fireEvent.click(screen.getByRole("tab", { name: "Overview" }));
    expect(onSelectTab).toHaveBeenCalledWith(DEFAULT_TAB_ID);

    await fireEvent.click(newSpecTab);
    expect(onSelectTab).toHaveBeenCalledWith("ns-1");

    await fireEvent.click(
      screen.getByRole("button", { name: "Close New Spec tab" }),
    );
    expect(onCloseTab).toHaveBeenCalledWith("ns-1");
  });
});
