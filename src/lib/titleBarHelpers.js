export const TITLE_BAR_PLATFORM = Object.freeze({
  MACOS: "macos",
  OTHER: "other",
});

/**
 * Detect whether the current runtime environment is macOS.
 *
 * @param {{ userAgentData?: { platform?: string }, platform?: string, userAgent?: string } | null} [nav]
 * @returns {boolean}
 */
export function isMacPlatform(
  nav = typeof navigator !== "undefined" ? navigator : null,
) {
  if (!nav || typeof nav !== "object") return false;
  const candidate =
    nav.userAgentData?.platform ?? nav.platform ?? nav.userAgent ?? "";
  return /mac/i.test(String(candidate));
}

/**
 * Return the platform identifier used by the title bar layout.
 *
 * @param {boolean} isMac
 * @returns {"macos" | "other"}
 */
export function getTitleBarPlatform(isMac) {
  return isMac ? TITLE_BAR_PLATFORM.MACOS : TITLE_BAR_PLATFORM.OTHER;
}

/**
 * Return the human-readable shortcut hint for focusing project search.
 *
 * @param {boolean} isMac
 * @returns {string}
 */
export function getSearchShortcutLabel(isMac) {
  return isMac ? "⌘K" : "Ctrl+K";
}

/**
 * Return true when a KeyboardEvent matches the platform search shortcut
 * (`Cmd+K` on macOS, `Ctrl+K` on other platforms).
 *
 * @param {Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey" | "isComposing"> | null | undefined} event
 * @param {boolean} isMac
 * @returns {boolean}
 */
export function isSearchShortcutEvent(event, isMac) {
  if (!event || event.isComposing || event.altKey || event.shiftKey) {
    return false;
  }
  if (String(event.key ?? "").toLowerCase() !== "k") {
    return false;
  }
  return isMac
    ? Boolean(event.metaKey && !event.ctrlKey)
    : Boolean(event.ctrlKey && !event.metaKey);
}
