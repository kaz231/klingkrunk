import { logger } from "../transport/index.js";
import { isMacPlatform } from "../shared/utils/platform.js";
import { SHORTCUT_ID, listenShortcut } from "./shortcuts.js";
import { openExternalUrl } from "./system.js";

export interface MountDesktopListenersOptions {
  isMac?: boolean;
  onProjectSearch?: () => void;
  openExternal?: (url: string) => Promise<void>;
  doc?: Document | null;
  shortcutTarget?: EventTarget | null;
}

/**
 * Mount global desktop shell listeners (external HTTP(S) link interception
 * and global keyboard shortcut registration) and return an idempotent teardown.
 */
export function mountDesktopListeners(
  options: MountDesktopListenersOptions = {},
): () => void {
  const {
    isMac = isMacPlatform(),
    onProjectSearch,
    openExternal = openExternalUrl,
    doc = typeof document !== "undefined" ? document : null,
    shortcutTarget = typeof window !== "undefined" ? window : null,
  } = options;

  let disposed = false;

  const handleExternalLinkClick = (event: MouseEvent): void => {
    if (event.defaultPrevented || event.button !== 0) return;
    const target =
      event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!target) return;
    const href = target.getAttribute("href")?.trim();
    if (
      !href ||
      (!href.startsWith("https://") && !href.startsWith("http://"))
    ) {
      return;
    }
    event.preventDefault();
    Promise.resolve(openExternal(href)).catch((err: unknown) => {
      logger.error(
        "desktop.listeners",
        "Failed to open external URL",
        { url: href },
        err,
      );
    });
  };

  if (doc) {
    doc.addEventListener("click", handleExternalLinkClick, true);
  }

  const unlistenShortcut =
    typeof onProjectSearch === "function"
      ? listenShortcut(SHORTCUT_ID.PROJECT_SEARCH, () => onProjectSearch(), {
          isMac,
          target: shortcutTarget,
        })
      : () => {};

  return () => {
    if (disposed) return;
    disposed = true;
    unlistenShortcut();
    if (doc) {
      doc.removeEventListener("click", handleExternalLinkClick, true);
    }
  };
}
