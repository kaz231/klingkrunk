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
  ACTION_MENU_ITEM_VARIANT,
} from "$lib/ui";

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

    const trigger = screen.getByTestId("disabled-trigger");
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
});
