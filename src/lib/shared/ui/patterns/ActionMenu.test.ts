import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/svelte";
import {
  ActionMenu,
  ACTION_MENU_ALIGN,
  ACTION_MENU_ITEM_TYPE,
  ACTION_MENU_ITEM_VARIANT,
} from "$lib/ui";
import { computeFloatingMenuPosition } from "./actionMenu.js";

describe("ActionMenu", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("toggles menu, invokes item and menu callbacks, and dismisses on outside click", async () => {
    const onDuplicate = vi.fn();
    const onSelect = vi.fn();

    render(ActionMenu, {
      label: "Row actions",
      menuId: "row-actions-1",
      triggerTestId: "menu-trigger",
      menuTestId: "menu-popover",
      items: [
        { id: "dup", label: "Duplicate", onSelect: onDuplicate },
        {
          id: "del",
          label: "Delete",
          variant: ACTION_MENU_ITEM_VARIANT.DANGER,
        },
      ],
      onSelect,
    });

    const trigger = screen.getByTestId("menu-trigger");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(trigger.getAttribute("aria-haspopup")).toBe("menu");
    expect(screen.queryByRole("menu")).toBeNull();

    await fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(trigger.getAttribute("aria-controls")).toBe("row-actions-1");

    const menu = screen.getByTestId("menu-popover");
    expect(menu.getAttribute("id")).toBe("row-actions-1");
    const deleteItem = screen.getByRole("menuitem", { name: "Delete" });
    expect(deleteItem.className).toContain("text-status-danger-text");

    await fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(onDuplicate).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "dup", label: "Duplicate" }),
    );
    expect(screen.queryByRole("menu")).toBeNull();

    await fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeTruthy();
    await fireEvent.click(document.body);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("supports keyboard opening, arrow/Home/End navigation skipping disabled items, Escape focus restore, and Tab close", async () => {
    render(ActionMenu, {
      label: "Item actions",
      align: ACTION_MENU_ALIGN.LEFT,
      triggerTestId: "kbd-trigger",
      items: [
        { id: "edit", label: "Edit" },
        { id: "locked", label: "Locked", disabled: true },
        { id: "duplicate", label: "Duplicate" },
      ],
    });

    const trigger = screen.getByTestId("kbd-trigger");

    await fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const editItem = screen.getByRole("menuitem", { name: "Edit" });
    const duplicateItem = screen.getByRole("menuitem", { name: "Duplicate" });
    const menu = screen.getByRole("menu");
    expect(menu.className).toContain("left-0");

    await waitFor(() => {
      expect(document.activeElement).toBe(editItem);
    });

    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(duplicateItem);

    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(editItem);

    await fireEvent.keyDown(menu, { key: "End" });
    expect(document.activeElement).toBe(duplicateItem);

    await fireEvent.keyDown(menu, { key: "Home" });
    expect(document.activeElement).toBe(editItem);

    await fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(document.activeElement).toBe(duplicateItem);

    await fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await fireEvent.click(trigger);
    await fireEvent.keyDown(screen.getByRole("menu"), { key: "Tab" });
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("closes an open menu when disabled becomes true and ignores clicks while disabled", async () => {
    const onSelect = vi.fn();

    const { rerender } = render(ActionMenu, {
      disabled: false,
      triggerTestId: "disabled-trigger",
      items: [{ id: "dup", label: "Duplicate", onSelect }],
    });

    const trigger = screen.getByTestId("disabled-trigger") as HTMLButtonElement;
    await fireEvent.click(trigger);
    expect(screen.getByRole("menu")).toBeTruthy();

    await rerender({
      disabled: true,
      triggerTestId: "disabled-trigger",
      items: [{ id: "dup", label: "Duplicate", onSelect }],
    });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(trigger.disabled).toBe(true);

    trigger.click();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("supports nested submenus with keyboard navigation, separators, and selection", async () => {
    const onTerminal = vi.fn();
    const onSpec = vi.fn();
    const onNewSpec = vi.fn();

    render(ActionMenu, {
      label: "New tab",
      align: ACTION_MENU_ALIGN.LEFT,
      floating: true,
      triggerTestId: "new-tab-trigger",
      menuTestId: "new-tab-menu",
      items: [
        { id: "terminal", label: "Terminal", onSelect: onTerminal },
        {
          id: "issue",
          label: "Issue",
          submenuTestId: "issue-submenu",
          items: [
            { id: "spec-1", label: "Backend Story", onSelect: onSpec },
            { type: ACTION_MENU_ITEM_TYPE.SEPARATOR },
            { id: "new-spec", label: "New spec", onSelect: onNewSpec },
          ],
        },
      ],
    });

    const trigger = screen.getByTestId("new-tab-trigger");
    await fireEvent.keyDown(trigger, { key: "ArrowDown" });

    const terminalItem = screen.getByRole("menuitem", { name: "Terminal" });
    const issueTrigger = screen.getByRole("menuitem", { name: /Issue/ });
    const rootMenu = screen.getByTestId("new-tab-menu");

    await waitFor(() => {
      expect(document.activeElement).toBe(terminalItem);
    });

    await fireEvent.keyDown(rootMenu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(issueTrigger);
    expect(screen.queryByTestId("issue-submenu")).toBeNull();

    // ArrowRight opens submenu and focuses its first item
    await fireEvent.keyDown(issueTrigger, { key: "ArrowRight" });
    const submenu = await screen.findByTestId("issue-submenu");
    const specItem = screen.getByRole("menuitem", { name: "Backend Story" });
    const newSpecItem = screen.getByRole("menuitem", { name: "New spec" });
    await waitFor(() => {
      expect(document.activeElement).toBe(specItem);
    });

    // ArrowDown skips separator and wraps inside submenu only
    await fireEvent.keyDown(submenu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(newSpecItem);

    // ArrowLeft closes only submenu and restores focus to Issue trigger
    await fireEvent.keyDown(submenu, { key: "ArrowLeft" });
    expect(screen.queryByTestId("issue-submenu")).toBeNull();
    expect(screen.getByTestId("new-tab-menu")).toBeTruthy();
    expect(document.activeElement).toBe(issueTrigger);

    // Reopen via click and select submenu item -> closes everything
    await fireEvent.click(issueTrigger);
    await fireEvent.click(screen.getByRole("menuitem", { name: "New spec" }));
    expect(onNewSpec).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("computes viewport-aware floating menu coordinates with flipping and clamping", () => {
    // Normal below-left placement
    expect(
      computeFloatingMenuPosition(
        { left: 100, right: 130, top: 80, bottom: 108 },
        { width: 160, height: 120 },
        { width: 1024, height: 768 },
        { align: ACTION_MENU_ALIGN.LEFT, placement: "below" },
      ),
    ).toEqual({ left: 100, top: 112 });

    // Flips above when bottom overflows
    expect(
      computeFloatingMenuPosition(
        { left: 100, right: 130, top: 700, bottom: 728 },
        { width: 160, height: 120 },
        { width: 1024, height: 768 },
        { align: ACTION_MENU_ALIGN.LEFT, placement: "below" },
      ),
    ).toEqual({ left: 100, top: 576 });

    // Submenu flips to left side when right side overflows
    expect(
      computeFloatingMenuPosition(
        { left: 880, right: 980, top: 200, bottom: 230 },
        { width: 160, height: 120 },
        { width: 1024, height: 768 },
        { placement: "beside" },
      ),
    ).toEqual({ left: 716, top: 200 });
  });

  it("supports bare trigger, menuClass, and radio items with active highlight and keyboard navigation", async () => {
    const onSelect = vi.fn();

    render(ActionMenu, {
      label: "Switch branch",
      align: ACTION_MENU_ALIGN.LEFT,
      triggerBare: true,
      triggerTestId: "bare-trigger",
      menuTestId: "radio-menu",
      triggerClass: "rounded-ui-full px-ui-2",
      menuClass: "max-h-64 overflow-y-auto",
      items: [
        {
          id: "main",
          label: "main",
          type: ACTION_MENU_ITEM_TYPE.RADIO,
          active: true,
        },
        {
          id: "feature",
          label: "feature/ui",
          type: ACTION_MENU_ITEM_TYPE.RADIO,
          active: false,
        },
      ],
      onSelect,
    });

    const trigger = screen.getByTestId("bare-trigger");
    expect(trigger.className).toContain("rounded-ui-full");
    expect(trigger.className).not.toContain("h-ui-7");

    await fireEvent.keyDown(trigger, { key: "ArrowDown" });
    const menu = screen.getByTestId("radio-menu");
    expect(menu.className).toContain("max-h-64");

    const mainItem = screen.getByRole("menuitemradio", { name: "main" });
    const featureItem = screen.getByRole("menuitemradio", {
      name: "feature/ui",
    });

    expect(mainItem.getAttribute("aria-checked")).toBe("true");
    expect(mainItem.getAttribute("data-active")).toBe("true");
    expect(mainItem.className).toContain("bg-accent-subtle");
    expect(featureItem.getAttribute("aria-checked")).toBe("false");
    expect(featureItem.getAttribute("data-active")).toBe("false");

    await waitFor(() => {
      expect(document.activeElement).toBe(mainItem);
    });
    await fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(featureItem);

    await fireEvent.click(featureItem);
    expect(onSelect).toHaveBeenCalledWith(
      expect.objectContaining({ id: "feature", label: "feature/ui" }),
    );
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
