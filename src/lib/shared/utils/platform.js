// @ts-check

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
