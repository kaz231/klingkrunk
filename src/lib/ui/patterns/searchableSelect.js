// @ts-check
import {
  ACTION_MENU_ALIGN,
  computeFloatingMenuPosition,
  FLOATING_PLACEMENT,
} from "./actionMenu.js";

export const SELECT_NAV_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

/**
 * Default case-insensitive substring filter for `SearchableSelect` options.
 *
 * @template {{ value: string, label?: string }} T
 * @param {T[]} options
 * @param {string} [query=""]
 * @returns {T[]}
 */
export function defaultFilterOptions(options, query = "") {
  if (!Array.isArray(options) || options.length === 0) return [];
  const normalized =
    typeof query === "string" ? query.trim().toLowerCase() : "";
  if (!normalized) return [...options];
  return options.filter((opt) => {
    if (!opt || typeof opt !== "object") return false;
    const text = String(opt.label ?? opt.value ?? "").toLowerCase();
    return text.includes(normalized);
  });
}

/**
 * Groups flat options by `groupLabel` (or ungrouped) while attaching each item's flat index.
 *
 * @template {{ value: string, label?: string, group?: string, groupLabel?: string }} T
 * @param {T[]} options
 * @returns {Array<{ key: string, label: string, items: Array<{ option: T, flatIndex: number }> }>}
 */
export function groupSelectOptions(options) {
  if (!Array.isArray(options) || options.length === 0) return [];
  /** @type {Map<string, { key: string, label: string, items: Array<{ option: T, flatIndex: number }> }>} */
  const groups = new Map();

  options.forEach((option, flatIndex) => {
    const label =
      typeof option?.groupLabel === "string" ? option.groupLabel : "";
    const key =
      typeof option?.group === "string" && option.group
        ? option.group
        : label || "__default__";
    let entry = groups.get(key);
    if (!entry) {
      entry = { key, label, items: [] };
      groups.set(key, entry);
    }
    entry.items.push({ option, flatIndex });
  });

  return Array.from(groups.values());
}

/**
 * Resolves the next highlighted option index for Arrow/Home/End keys.
 *
 * @param {number} count
 * @param {number} currentIndex
 * @param {string} key
 * @returns {number}
 */
export function resolveNextOptionIndex(count, currentIndex, key) {
  if (count <= 0) return -1;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  if (key === "ArrowDown") {
    return currentIndex < 0 ? 0 : (currentIndex + 1) % count;
  }
  if (key === "ArrowUp") {
    return currentIndex < 0 ? count - 1 : (currentIndex - 1 + count) % count;
  }
  return currentIndex;
}

/**
 * Promotes a floating select panel to the top layer and aligns it to `anchorEl`.
 *
 * @param {HTMLElement | null | undefined} panelEl
 * @param {HTMLElement | null | undefined} anchorEl
 */
export function syncFloatingSelectOverlay(panelEl, anchorEl) {
  if (!(panelEl instanceof HTMLElement)) return;
  if (
    typeof panelEl.showPopover === "function" &&
    !panelEl.matches?.(":popover-open")
  ) {
    try {
      panelEl.showPopover();
    } catch {
      // Ignore if popover state cannot transition in test environments
    }
  }
  if (!(anchorEl instanceof HTMLElement)) return;
  const anchorRect = anchorEl.getBoundingClientRect();
  panelEl.style.setProperty("--select-width", `${anchorRect.width}px`);
  const panelRect = panelEl.getBoundingClientRect();
  const viewport = {
    width: window.innerWidth || 1024,
    height: window.innerHeight || 768,
  };
  const { top, left } = computeFloatingMenuPosition(
    anchorRect,
    panelRect,
    viewport,
    {
      align: ACTION_MENU_ALIGN.LEFT,
      placement: FLOATING_PLACEMENT.BELOW,
    },
  );
  panelEl.style.setProperty("--select-top", `${top}px`);
  panelEl.style.setProperty("--select-left", `${left}px`);
}
