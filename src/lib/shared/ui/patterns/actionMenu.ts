import type { Component } from "svelte";

export const ACTION_MENU_ALIGN = Object.freeze({
  LEFT: "left",
  RIGHT: "right",
} as const);

export type ActionMenuAlign =
  (typeof ACTION_MENU_ALIGN)[keyof typeof ACTION_MENU_ALIGN];

export const ACTION_MENU_ITEM_TYPE = Object.freeze({
  ITEM: "item",
  RADIO: "radio",
  SEPARATOR: "separator",
} as const);

export type ActionMenuItemType =
  (typeof ACTION_MENU_ITEM_TYPE)[keyof typeof ACTION_MENU_ITEM_TYPE];

export const ACTION_MENU_ITEM_VARIANT = Object.freeze({
  DEFAULT: "default",
  DANGER: "danger",
} as const);

export type ActionMenuItemVariant =
  (typeof ACTION_MENU_ITEM_VARIANT)[keyof typeof ACTION_MENU_ITEM_VARIANT];

export const FLOATING_PLACEMENT = Object.freeze({
  BELOW: "below",
  BESIDE: "beside",
} as const);

export type FloatingPlacement =
  (typeof FLOATING_PLACEMENT)[keyof typeof FLOATING_PLACEMENT];

export interface ActionMenuSeparatorItem {
  id?: string;
  type: typeof ACTION_MENU_ITEM_TYPE.SEPARATOR;
}

export interface ActionMenuActionItem {
  type?: typeof ACTION_MENU_ITEM_TYPE.ITEM | typeof ACTION_MENU_ITEM_TYPE.RADIO;
  id?: string;
  label: string;
  disabled?: boolean;
  checked?: boolean;
  active?: boolean;
  testId?: string;
  class?: string;
  variant?: ActionMenuItemVariant | string;
  icon?: Component<{ class?: string }>;
  onSelect?: (item?: ActionMenuActionItem) => void;
}

export interface ActionMenuSubmenuItem {
  id?: string;
  label: string;
  disabled?: boolean;
  testId?: string;
  submenuTestId?: string;
  variant?: ActionMenuItemVariant | string;
  icon?: Component<{ class?: string }>;
  items: ActionMenuEntry[];
}

export type ActionMenuEntry =
  ActionMenuSeparatorItem | ActionMenuActionItem | ActionMenuSubmenuItem;

export interface FloatingAnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface FloatingRectSize {
  width: number;
  height: number;
}

export interface ComputeFloatingMenuPositionOptions {
  align?: string;
  placement?: FloatingPlacement | string;
  gap?: number;
  padding?: number;
}

export interface FloatingMenuCoordinates {
  top: number;
  left: number;
}

export interface SubmenuHoverControllerOptions {
  openDelayMs?: number;
  closeDelayMs?: number;
  getOpenId: () => string | null;
  setOpenId: (id: string | null) => void;
}

export interface SubmenuHoverController {
  clear: () => void;
  cancelOpen: () => void;
  cancelClose: () => void;
  enterTrigger: (itemId: string) => void;
  leaveTrigger: (itemId: string) => void;
}

export const MENU_NAV_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

export function isSubmenuItem(
  item: ActionMenuEntry | null | undefined,
): item is ActionMenuSubmenuItem {
  return Boolean(item && "items" in item && Array.isArray(item.items));
}

export function isSeparatorItem(
  item: ActionMenuEntry | null | undefined,
): item is ActionMenuSeparatorItem {
  return (
    Boolean(item) &&
    "type" in item! &&
    item!.type === ACTION_MENU_ITEM_TYPE.SEPARATOR
  );
}

export function isRadioItem(
  item: ActionMenuEntry | null | undefined,
): item is ActionMenuActionItem {
  return (
    Boolean(item) &&
    "type" in item! &&
    item!.type === ACTION_MENU_ITEM_TYPE.RADIO
  );
}

export function findSubmenuItem(
  items: readonly ActionMenuEntry[] | null | undefined,
  submenuId: string | null | undefined,
): ActionMenuSubmenuItem | null {
  if (!submenuId || !Array.isArray(items)) return null;
  return (
    items.find(
      (item): item is ActionMenuSubmenuItem =>
        isSubmenuItem(item) && (item.id ?? item.label) === submenuId,
    ) ?? null
  );
}

/**
 * Returns enabled `menuitem` elements owned directly by `menuEl` (excluding nested submenus).
 */
export function getOwnMenuItems(
  menuEl: HTMLElement | null | undefined,
): HTMLElement[] {
  if (!(menuEl instanceof HTMLElement)) return [];
  return [
    ...menuEl.querySelectorAll(
      '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]',
    ),
  ].filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement &&
      el.closest('[role="menu"]') === menuEl &&
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-disabled") !== "true",
  );
}

/**
 * Resolves the next focusable menuitem within `menuEl` for Arrow/Home/End navigation.
 */
export function resolveMenuNavTarget(
  menuEl: HTMLElement | null | undefined,
  key: string,
  activeElement: Element | null | undefined,
): HTMLElement | null {
  if (!MENU_NAV_KEYS.has(key)) return null;
  const focusable = getOwnMenuItems(menuEl);
  if (focusable.length === 0) return null;
  const current =
    activeElement instanceof HTMLElement
      ? focusable.indexOf(activeElement)
      : -1;
  let next: number;
  if (key === "Home") {
    next = 0;
  } else if (key === "End") {
    next = focusable.length - 1;
  } else if (current < 0) {
    next = key === "ArrowUp" ? focusable.length - 1 : 0;
  } else {
    next =
      (current + (key === "ArrowUp" ? -1 : 1) + focusable.length) %
      focusable.length;
  }
  return focusable[next] ?? null;
}

/**
 * Computes viewport-clamped `top` and `left` coordinates for a fixed/popover menu.
 */
export function computeFloatingMenuPosition(
  anchorRect: FloatingAnchorRect,
  menuRect: FloatingRectSize,
  viewport: FloatingRectSize,
  {
    align = ACTION_MENU_ALIGN.RIGHT,
    placement = FLOATING_PLACEMENT.BELOW,
    gap = 4,
    padding = 8,
  }: ComputeFloatingMenuPositionOptions = {},
): FloatingMenuCoordinates {
  const maxLeft = Math.max(padding, viewport.width - menuRect.width - padding);
  const maxTop = Math.max(padding, viewport.height - menuRect.height - padding);

  if (placement === FLOATING_PLACEMENT.BESIDE) {
    const fitsRight =
      anchorRect.right + gap + menuRect.width <= viewport.width - padding;
    const fitsLeft = anchorRect.left - gap - menuRect.width >= padding;
    const rawLeft =
      fitsRight || !fitsLeft
        ? anchorRect.right + gap
        : anchorRect.left - gap - menuRect.width;
    const rawTop = anchorRect.top;
    return {
      left: Math.min(Math.max(padding, rawLeft), maxLeft),
      top: Math.min(Math.max(padding, rawTop), maxTop),
    };
  }

  const fitsBelow =
    anchorRect.bottom + gap + menuRect.height <= viewport.height - padding;
  const fitsAbove = anchorRect.top - gap - menuRect.height >= padding;
  const rawTop =
    fitsBelow || !fitsAbove
      ? anchorRect.bottom + gap
      : anchorRect.top - gap - menuRect.height;

  const rawLeft =
    align === ACTION_MENU_ALIGN.LEFT
      ? anchorRect.left
      : anchorRect.right - menuRect.width;

  return {
    left: Math.min(Math.max(padding, rawLeft), maxLeft),
    top: Math.min(Math.max(padding, rawTop), maxTop),
  };
}

/**
 * Promotes a floating menu element to the browser top layer (when supported)
 * and updates its `--menu-top` / `--menu-left` CSS variables relative to `anchorEl`.
 */
export function syncFloatingMenuOverlay(
  el: HTMLElement | null | undefined,
  anchorEl: HTMLElement | null | undefined,
  {
    align = ACTION_MENU_ALIGN.RIGHT,
    placement = FLOATING_PLACEMENT.BELOW,
  }: { align?: string; placement?: string } = {},
): void {
  if (!(el instanceof HTMLElement)) return;
  if (typeof el.showPopover === "function" && !el.matches?.(":popover-open")) {
    try {
      el.showPopover();
    } catch {
      // Ignore if popover state cannot transition in test environments
    }
  }
  if (!(anchorEl instanceof HTMLElement)) return;
  const anchorRect = anchorEl.getBoundingClientRect();
  const menuRect = el.getBoundingClientRect();
  const viewport: FloatingRectSize = {
    width: window.innerWidth || 1024,
    height: window.innerHeight || 768,
  };
  const { top, left } = computeFloatingMenuPosition(
    anchorRect,
    menuRect,
    viewport,
    { align, placement },
  );
  el.style.setProperty("--menu-top", `${top}px`);
  el.style.setProperty("--menu-left", `${left}px`);
}

/**
 * Manages delayed hover open/close timers for nested submenus.
 */
export function createSubmenuHoverController({
  openDelayMs = 60,
  closeDelayMs = 180,
  getOpenId,
  setOpenId,
}: SubmenuHoverControllerOptions): SubmenuHoverController {
  let openTimer: ReturnType<typeof setTimeout> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  function cancelOpen(): void {
    if (openTimer !== null) {
      clearTimeout(openTimer);
      openTimer = null;
    }
  }

  function cancelClose(): void {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  function clear(): void {
    cancelOpen();
    cancelClose();
  }

  function enterTrigger(itemId: string): void {
    cancelClose();
    if (getOpenId() === itemId) return;
    cancelOpen();
    openTimer = setTimeout(() => {
      openTimer = null;
      setOpenId(itemId);
    }, openDelayMs);
  }

  function leaveTrigger(itemId: string): void {
    cancelOpen();
    if (getOpenId() !== itemId) return;
    cancelClose();
    closeTimer = setTimeout(() => {
      closeTimer = null;
      if (getOpenId() === itemId) {
        setOpenId(null);
      }
    }, closeDelayMs);
  }

  return {
    clear,
    cancelOpen,
    cancelClose,
    enterTrigger,
    leaveTrigger,
  };
}
