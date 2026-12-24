// @ts-check
import { isMacPlatform } from "../shared/utils/platform.js";
import { listenShortcut, SHORTCUT_ID } from "./shortcuts.js";
import { openExternalUrl } from "./system.js";

/**
 * Mount global desktop shell listeners (external HTTP(S) link interception
 * and global keyboard shortcut registration) and return an idempotent teardown.
 *
 * @param {Object} [options]
 * @param {boolean} [options.isMac]
 * @param {() => void} [options.onProjectSearch]
 * @param {(url: string) => Promise<void>} [options.openExternal]
 * @param {Document | null} [options.doc]
 * @param {EventTarget | null} [options.shortcutTarget]
 * @returns {() => void}
 */
export function mountDesktopListeners(options = {}) {
  const {
    isMac = isMacPlatform(),
    onProjectSearch,
    openExternal = openExternalUrl,
    doc = typeof document !== "undefined" ? document : null,
    shortcutTarget = typeof window !== "undefined" ? window : null,
  } = options;

  let disposed = false;

  /** @param {MouseEvent} event */
  const handleExternalLinkClick = (event) => {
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
    Promise.resolve(openExternal(href)).catch((err) => {
      console.error("Failed to open external URL:", err);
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
