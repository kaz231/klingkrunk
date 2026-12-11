import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import TitleBar from "./TitleBar.svelte";
import { TITLE_BAR_PLATFORM } from "./titleBarHelpers.js";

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

    const backBtn = screen.getByRole("button", { name: "Go back" });
    const forwardBtn = screen.getByRole("button", { name: "Go forward" });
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

    const input = screen.getByTestId("project-search-input");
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

    const input = screen.getByTestId("project-search-input");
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

  it("navigates results with ArrowDown/ArrowUp, closes on Escape, and focuses on platform shortcut", async () => {
    const onSelectProject = vi.fn();
    render(TitleBar, {
      props: {
        projects: PROJECTS,
        isMac: true,
        onSelectProject,
      },
    });

    const input = screen.getByTestId("project-search-input");
    await fireEvent.keyDown(window, { key: "k", metaKey: true });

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

  it("updates named shortcut binding when platform changes to non-macOS", async () => {
    const { rerender } = render(TitleBar, {
      props: {
        projects: PROJECTS,
        isMac: true,
      },
    });

    const input = screen.getByTestId("project-search-input");
    await rerender({
      projects: PROJECTS,
      isMac: false,
    });

    await fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(document.activeElement).not.toBe(input);

    await fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(input);
    expect(screen.getByTestId("project-search-results")).toBeTruthy();
  });
});
