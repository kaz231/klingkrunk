export const TITLE_BAR_PLATFORM = Object.freeze({
  MACOS: "macos",
  OTHER: "other",
});

/**
 * Return the platform identifier used by the title bar layout.
 *
 * @param {boolean} isMac
 * @returns {"macos" | "other"}
 */
export function getTitleBarPlatform(isMac) {
  return isMac ? TITLE_BAR_PLATFORM.MACOS : TITLE_BAR_PLATFORM.OTHER;
}
