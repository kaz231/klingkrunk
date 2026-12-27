import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import {
  PENDING_SPEC_TASK_STATUS,
  type PendingSpecTaskItem,
} from "$lib/features/issue-specs";
import TitleBar from "./TitleBar.svelte";
import { TITLE_BAR_PLATFORM } from "../titleBarHelpers.js";

const PROJECTS = [
  { id: 1, name: "klingkrunk", path: "/Users/dev/Projects/klingkrunk" },
  { id: 2, name: "payments-api", path: "/Users/dev/Projects/payments-api" },
  { id: 3, name: "web-dashboard", path: "/Users/dev/work/web-dashboard" },
];

describe("TitleBar.svelte", () => {
  afterEach(() => {
    cleanup();
  });

  it("renders branding, drag regions, macOS traffic-light padding, and shortcut label", () => {
    render(TitleBar, {
      props: {
        projects: PROJECTS,
        isMac: true,
        searchShortcutLabel: "⌘K",
      },
    });

    const header = screen.getByTestId("title-bar");
    expect(header.hasAttribute("data-tauri-drag-region")).toBe(true);
    expect(header.getAttribute("data-platform")).toBe(TITLE_BAR_PLATFORM.MACOS);
    expect(header.className).toContain("h-ui-title-bar");
    expect(header.className).not.toContain("h-ui-10");
    expect(header.className).toContain("items-center");
    expect(header.className).toContain("pl-20");
    expect(screen.getByAltText("KlingKrunk logo")).toBeTruthy();
    expect(screen.getByText("KlingKrunk")).toBeTruthy();
    expect(
      screen.getByTestId("project-search-shortcut").textContent?.trim(),
    ).toBe("⌘K");
  });

  it("renders compact non-macOS layout with Ctrl+K shortcut hint", () => {
    render(TitleBar, {
      props: {
        projects: PROJECTS,
        isMac: false,
        searchShortcutLabel: "Ctrl+K",
      },
    });

    const header = screen.getByTestId("title-bar");
    expect(header.getAttribute("data-platform")).toBe(TITLE_BAR_PLATFORM.OTHER);
    expect(header.className).toContain("pl-ui-4");
    expect(header.className).not.toContain("pl-20");
    expect(
      screen.getByTestId("project-search-shortcut").textContent?.trim(),
    ).toBe("Ctrl+K");
  });

  it("connects Go back and Go forward buttons to callbacks and disabled states", async () => {
    const onBack = vi.fn();
    const onForward = vi.fn();

    const { rerender } = render(TitleBar, {
      props: {
        projects: PROJECTS,
        canGoBack: false,
        canGoForward: false,
        onBack,
        onForward,
      },
    });

    const backBtn = screen.getByRole("button", {
      name: "Go back",
    }) as HTMLButtonElement;
    const forwardBtn = screen.getByRole("button", {
      name: "Go forward",
    }) as HTMLButtonElement;
    expect(backBtn.disabled).toBe(true);
    expect(forwardBtn.disabled).toBe(true);

    await rerender({
      projects: PROJECTS,
      canGoBack: true,
      canGoForward: true,
      onBack,
      onForward,
    });

    expect(backBtn.disabled).toBe(false);
    expect(forwardBtn.disabled).toBe(false);

    await fireEvent.click(backBtn);
    await fireEvent.click(forwardBtn);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onForward).toHaveBeenCalledTimes(1);
  });

  it("filters projects as the user types, supports keyboard selection, and clears query", async () => {
    const onSelectProject = vi.fn();
    render(TitleBar, {
      props: {
        projects: PROJECTS,
        isMac: true,
        onSelectProject,
      },
    });

    const input = screen.getByTestId(
      "project-search-input",
    ) as HTMLInputElement;
    await fireEvent.focus(input);

    expect(screen.getAllByTestId("project-search-option")).toHaveLength(3);

    await fireEvent.input(input, { target: { value: "pay" } });
    const filtered = screen.getAllByTestId("project-search-option");
    expect(filtered).toHaveLength(1);
    expect(filtered[0].textContent).toContain("payments-api");

    await fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectProject).toHaveBeenCalledTimes(1);
    expect(onSelectProject).toHaveBeenCalledWith(PROJECTS[1]);
    expect(input.value).toBe("");
    expect(screen.queryByTestId("project-search-results")).toBeNull();
  });

  it("shows empty-state messages when no projects match or no projects exist", async () => {
    const { rerender } = render(TitleBar, {
      props: {
        projects: PROJECTS,
      },
    });

    const input = screen.getByTestId(
      "project-search-input",
    ) as HTMLInputElement;
    await fireEvent.focus(input);
    await fireEvent.input(input, { target: { value: "missing-repo" } });
    expect(screen.getByTestId("project-search-empty").textContent?.trim()).toBe(
      "No matching projects",
    );

    await fireEvent.click(
      screen.getByRole("button", { name: "Clear project search" }),
    );
    expect(input.value).toBe("");
    expect(screen.getAllByTestId("project-search-option")).toHaveLength(3);

    await rerender({ projects: [] });
    expect(screen.getByTestId("project-search-empty").textContent?.trim()).toBe(
      "No projects added yet",
    );
  });

  it("navigates results with ArrowDown/ArrowUp, closes on Escape, and exposes focusProjectSearch()", async () => {
    const onSelectProject = vi.fn();
    const { component } = render(TitleBar, {
      props: {
        projects: PROJECTS,
        isMac: true,
        searchShortcutLabel: "⌘K",
        onSelectProject,
      },
    });

    const input = screen.getByTestId("project-search-input");
    component.focusProjectSearch();
    await Promise.resolve();

    expect(document.activeElement).toBe(input);
    expect(screen.getByTestId("project-search-results")).toBeTruthy();

    await fireEvent.keyDown(input, { key: "ArrowDown" });
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelectProject).toHaveBeenCalledWith(PROJECTS[1]);

    await fireEvent.focus(input);
    expect(screen.getByTestId("project-search-results")).toBeTruthy();
    await fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByTestId("project-search-results")).toBeNull();
  });

  it("hides shortcut hint when searchShortcutLabel is omitted and updates hint on prop change", async () => {
    const { rerender } = render(TitleBar, {
      props: {
        projects: PROJECTS,
        isMac: true,
      },
    });

    expect(screen.queryByTestId("project-search-shortcut")).toBeNull();

    await rerender({
      projects: PROJECTS,
      isMac: false,
      searchShortcutLabel: "Ctrl+K",
    });

    expect(
      screen.getByTestId("project-search-shortcut").textContent?.trim(),
    ).toBe("Ctrl+K");
  });

  it("opens pending spec tasks menu with empty state, renders all statuses, selects task, and closes on Escape or outside click", async () => {
    const onSelectPendingSpecTask = vi.fn();
    const pendingSpecTasks: PendingSpecTaskItem[] = [
      {
        tabId: "tab-1",
        projectId: 1,
        specId: 10,
        specTitle: "Backend Story Spec",
        projectName: "klingkrunk",
        status: PENDING_SPEC_TASK_STATUS.DESCRIBING,
        statusLabel: "Describing",
      },
      {
        tabId: "tab-2",
        projectId: 2,
        specId: 20,
        specTitle: "Billing Bug Spec",
        projectName: "payments-api",
        status: PENDING_SPEC_TASK_STATUS.GENERATING,
        statusLabel: "Generating",
      },
      {
        tabId: "tab-3",
        projectId: 1,
        specId: 11,
        specTitle: "Auth Spec",
        projectName: "klingkrunk",
        status: PENDING_SPEC_TASK_STATUS.WAITING_FOR_APPROVAL,
        statusLabel: "Waiting for approval",
      },
      {
        tabId: "tab-4",
        projectId: 3,
        specId: 30,
        specTitle: "Dashboard Spec",
        projectName: "web-dashboard",
        status: PENDING_SPEC_TASK_STATUS.REGENERATING,
        statusLabel: "Regenerating",
      },
    ];

    const { rerender } = render(TitleBar, {
      props: {
        projects: PROJECTS,
        pendingSpecTasks: [],
        onSelectPendingSpecTask,
      },
    });

    const trigger = screen.getByTestId("pending-spec-tasks-trigger");
    expect(screen.queryByTestId("pending-spec-tasks-count")).toBeNull();
    expect(screen.queryByTestId("pending-spec-tasks-menu")).toBeNull();

    // Open menu when empty -> displays empty state
    await fireEvent.click(trigger);
    expect(screen.getByTestId("pending-spec-tasks-menu")).toBeTruthy();
    expect(
      screen.getByTestId("pending-spec-tasks-empty").textContent,
    ).toContain("No pending spec tasks");

    // Escape closes menu and restores focus
    await fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByTestId("pending-spec-tasks-menu")).toBeNull();

    // Rerender with pending tasks across projects
    await rerender({
      projects: PROJECTS,
      pendingSpecTasks,
      onSelectPendingSpecTask,
    });

    expect(
      screen.getByTestId("pending-spec-tasks-count").textContent?.trim(),
    ).toBe("4");

    await fireEvent.click(trigger);
    const items = screen.getAllByTestId("pending-spec-task-item");
    expect(items).toHaveLength(4);
    expect(items[0].textContent).toContain("Backend Story Spec");
    expect(items[0].textContent).toContain("klingkrunk");
    expect(items[0].textContent).toContain("Describing");
    expect(items[1].textContent).toContain("Generating");
    expect(items[2].textContent).toContain("Waiting for approval");
    expect(items[3].textContent).toContain("Regenerating");

    // Clicking an item closes menu and invokes callback with task
    await fireEvent.click(items[2]);
    expect(onSelectPendingSpecTask).toHaveBeenCalledTimes(1);
    expect(onSelectPendingSpecTask).toHaveBeenCalledWith(pendingSpecTasks[2]);
    expect(screen.queryByTestId("pending-spec-tasks-menu")).toBeNull();

    // Outside click closes menu
    await fireEvent.click(trigger);
    expect(screen.getByTestId("pending-spec-tasks-menu")).toBeTruthy();
    await fireEvent.pointerDown(document.body);
    expect(screen.queryByTestId("pending-spec-tasks-menu")).toBeNull();
  });
});
