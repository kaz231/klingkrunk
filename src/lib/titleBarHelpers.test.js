import { describe, expect, it } from "vitest";
import {
  getSearchShortcutLabel,
  getTitleBarPlatform,
  isMacPlatform,
  isSearchShortcutEvent,
  TITLE_BAR_PLATFORM,
} from "./titleBarHelpers.js";

describe("titleBar helpers", () => {
  it("detects macOS from userAgentData.platform, platform, or userAgent", () => {
    expect(isMacPlatform({ userAgentData: { platform: "macOS" } })).toBe(true);
    expect(isMacPlatform({ platform: "MacIntel" })).toBe(true);
    expect(
      isMacPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)" }),
    ).toBe(true);
    expect(isMacPlatform({ platform: "Linux x86_64" })).toBe(false);
    expect(isMacPlatform({ platform: "Win32" })).toBe(false);
    expect(isMacPlatform(null)).toBe(false);
  });

  it("formats platform search shortcut labels and platform identifiers", () => {
    expect(getSearchShortcutLabel(true)).toBe("⌘K");
    expect(getSearchShortcutLabel(false)).toBe("Ctrl+K");
    expect(getTitleBarPlatform(true)).toBe(TITLE_BAR_PLATFORM.MACOS);
    expect(getTitleBarPlatform(false)).toBe(TITLE_BAR_PLATFORM.OTHER);
  });

  it("matches Cmd+K on macOS and Ctrl+K on non-macOS", () => {
    expect(
      isSearchShortcutEvent(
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
      isSearchShortcutEvent(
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
      isSearchShortcutEvent(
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
      isSearchShortcutEvent(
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
      isSearchShortcutEvent(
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
});
