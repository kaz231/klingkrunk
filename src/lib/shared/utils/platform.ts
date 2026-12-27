export interface NavigatorPlatformInfo {
  userAgentData?: { platform?: string };
  platform?: string;
  userAgent?: string;
}

/**
 * Detect whether the current runtime environment is macOS.
 */
export function isMacPlatform(
  nav: NavigatorPlatformInfo | null = typeof navigator !== "undefined"
    ? (navigator as unknown as NavigatorPlatformInfo)
    : null,
): boolean {
  if (!nav || typeof nav !== "object") return false;
  const candidate =
    nav.userAgentData?.platform ?? nav.platform ?? nav.userAgent ?? "";
  return /mac/i.test(String(candidate));
}
