export const TITLE_BAR_PLATFORM = Object.freeze({
  MACOS: "macos",
  OTHER: "other",
} as const);

export type TitleBarPlatform =
  (typeof TITLE_BAR_PLATFORM)[keyof typeof TITLE_BAR_PLATFORM];

/**
 * Return the platform identifier used by the title bar layout.
 */
export function getTitleBarPlatform(isMac: boolean): TitleBarPlatform {
  return isMac ? TITLE_BAR_PLATFORM.MACOS : TITLE_BAR_PLATFORM.OTHER;
}
