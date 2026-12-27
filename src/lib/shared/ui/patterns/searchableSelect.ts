import {
  ACTION_MENU_ALIGN,
  computeFloatingMenuPosition,
  FLOATING_PLACEMENT,
} from "./actionMenu.js";

export const SELECT_NAV_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

export interface SearchableSelectOption {
  value: string;
  label?: string;
  description?: string;
  group?: string;
  groupLabel?: string;
  disabled?: boolean;
  [key: string]: unknown;
}

export interface GroupedSelectOption<T extends SearchableSelectOption> {
  key: string;
  label: string;
  items: Array<{ option: T; flatIndex: number }>;
}

/**
 * Default case-insensitive substring filter for `SearchableSelect` options.
 */
export function defaultFilterOptions<T extends SearchableSelectOption>(
  options: readonly T[],
  query: string = "",
): T[] {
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
 */
export function groupSelectOptions<T extends SearchableSelectOption>(
  options: readonly T[],
): Array<GroupedSelectOption<T>> {
  if (!Array.isArray(options) || options.length === 0) return [];
  const groups = new Map<string, GroupedSelectOption<T>>();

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
 */
export function resolveNextOptionIndex(
  count: number,
  currentIndex: number,
  key: string,
): number {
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
 */
export function syncFloatingSelectOverlay(
  panelEl: HTMLElement | null | undefined,
  anchorEl: HTMLElement | null | undefined,
): void {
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
