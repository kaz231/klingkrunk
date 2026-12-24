import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createShortcutService,
  formatShortcutBinding,
  getShortcut,
  getShortcutLabel,
  listenShortcut,
  listShortcuts,
  matchesShortcut,
  SHORTCUT_CATEGORY,
  SHORTCUT_ID,
} from "./shortcuts.js";

describe("shortcuts service", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("lists registered shortcuts with metadata and platform-specific labels", () => {
    const macList = listShortcuts({ isMac: true });
    expect(macList).toEqual([
      expect.objectContaining({
        id: SHORTCUT_ID.PROJECT_SEARCH,
        label: "Search projects",
        description: "Focus project search in the title bar",
        category: SHORTCUT_CATEGORY.NAVIGATION,
        shortcutLabel: "⌘K",
      }),
    ]);

    const linuxList = listShortcuts({ isMac: false });
    expect(linuxList[0].shortcutLabel).toBe("Ctrl+K");

    expect(
      listShortcuts({
        isMac: true,
        category: SHORTCUT_CATEGORY.NAVIGATION,
      }),
    ).toHaveLength(1);
    expect(listShortcuts({ isMac: true, category: "nonexistent" })).toEqual([]);
  });

  it("gets single shortcut metadata and formatted labels", () => {
    expect(getShortcut(SHORTCUT_ID.PROJECT_SEARCH, true)?.shortcutLabel).toBe(
      "⌘K",
    );
    expect(getShortcutLabel(SHORTCUT_ID.PROJECT_SEARCH, true)).toBe("⌘K");
    expect(getShortcutLabel(SHORTCUT_ID.PROJECT_SEARCH, false)).toBe("Ctrl+K");
    expect(getShortcut("unknown", true)).toBeNull();
    expect(getShortcutLabel("unknown", true)).toBe("");
    expect(
      formatShortcutBinding({ key: "p", mod: true, shift: true }, true),
    ).toBe("⇧⌘P");
    expect(
      formatShortcutBinding({ key: "p", mod: true, shift: true }, false),
    ).toBe("Ctrl+Shift+P");
  });

  it("matches named shortcuts per platform and ignores composing or extra modifiers", () => {
    expect(
      matchesShortcut(
        SHORTCUT_ID.PROJECT_SEARCH,
        {
          key: "k",
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          isComposing: false,
        },
        true,
      ),
    ).toBe(true);

    expect(
      matchesShortcut(
        SHORTCUT_ID.PROJECT_SEARCH,
        {
          key: "K",
          metaKey: false,
          ctrlKey: true,
          altKey: false,
          shiftKey: false,
          isComposing: false,
        },
        true,
      ),
    ).toBe(false);

    expect(
      matchesShortcut(
        SHORTCUT_ID.PROJECT_SEARCH,
        {
          key: "k",
          metaKey: false,
          ctrlKey: true,
          altKey: false,
          shiftKey: false,
          isComposing: false,
        },
        false,
      ),
    ).toBe(true);

    expect(
      matchesShortcut(
        SHORTCUT_ID.PROJECT_SEARCH,
        {
          key: "k",
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: true,
          isComposing: false,
        },
        true,
      ),
    ).toBe(false);

    expect(
      matchesShortcut(
        SHORTCUT_ID.PROJECT_SEARCH,
        {
          key: "k",
          metaKey: true,
          ctrlKey: false,
          altKey: false,
          shiftKey: false,
          isComposing: true,
        },
        true,
      ),
    ).toBe(false);
  });

  it("listens on a named shortcut, enforces dialog/terminal guards, and cleans up listeners", () => {
    const target = new window.EventTarget();
    const addSpy = vi.spyOn(target, "addEventListener");
    const removeSpy = vi.spyOn(target, "removeEventListener");
    const handler = vi.fn();

    const unsubscribe = listenShortcut(SHORTCUT_ID.PROJECT_SEARCH, handler, {
      isMac: false,
      target,
    });
    expect(addSpy).toHaveBeenCalledTimes(1);

    const matchingEvent = new KeyboardEvent("keydown", {
      key: "k",
      ctrlKey: true,
      cancelable: true,
    });
    target.dispatchEvent(matchingEvent);
    expect(handler).toHaveBeenCalledTimes(1);
    expect(matchingEvent.defaultPrevented).toBe(true);

    // Blocked when an open modal dialog exists
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    document.body.appendChild(dialog);
    target.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "k",
        ctrlKey: true,
        cancelable: true,
      }),
    );
    expect(handler).toHaveBeenCalledTimes(1);
    dialog.remove();

    unsubscribe();
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });

  it("ignores non-macOS Ctrl+K inside .xterm and shares a single target listener across subscriptions", () => {
    const service = createShortcutService([
      {
        id: SHORTCUT_ID.PROJECT_SEARCH,
        label: "Search projects",
        description: "Focus project search",
        category: SHORTCUT_CATEGORY.NAVIGATION,
        binding: { key: "k", mod: true },
        allowInDialog: false,
        ignoreInTerminalOnNonMac: true,
      },
      {
        id: "open_settings",
        label: "Open settings",
        description: "Open settings dialog",
        category: SHORTCUT_CATEGORY.NAVIGATION,
        binding: { key: ",", mod: true },
      },
    ]);

    const addSpy = vi.spyOn(window, "addEventListener");
    const removeSpy = vi.spyOn(window, "removeEventListener");
    const searchHandler = vi.fn();
    const settingsHandler = vi.fn();

    const unsub1 = service.listenShortcut(
      SHORTCUT_ID.PROJECT_SEARCH,
      searchHandler,
      { isMac: false },
    );
    const unsub2 = service.listenShortcut("open_settings", settingsHandler, {
      isMac: false,
    });
    expect(addSpy).toHaveBeenCalledTimes(1);

    const xterm = document.createElement("div");
    xterm.className = "xterm";
    const input = document.createElement("textarea");
    xterm.appendChild(input);
    document.body.appendChild(xterm);

    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "k",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    expect(searchHandler).not.toHaveBeenCalled();

    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: ",",
        ctrlKey: true,
        cancelable: true,
      }),
    );
    expect(settingsHandler).toHaveBeenCalledTimes(1);

    unsub1();
    expect(removeSpy).not.toHaveBeenCalled();
    unsub2();
    expect(removeSpy).toHaveBeenCalledTimes(1);
    // Idempotent unsubscribe
    unsub2();
    expect(removeSpy).toHaveBeenCalledTimes(1);
  });
});
