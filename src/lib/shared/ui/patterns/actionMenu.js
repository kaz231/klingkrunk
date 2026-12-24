export const ACTION_MENU_ALIGN = Object.freeze({
  LEFT: "left",
  RIGHT: "right",
});

export const ACTION_MENU_ITEM_TYPE = Object.freeze({
  ITEM: "item",
  RADIO: "radio",
  SEPARATOR: "separator",
});

export const ACTION_MENU_ITEM_VARIANT = Object.freeze({
  DEFAULT: "default",
  DANGER: "danger",
});

export const FLOATING_PLACEMENT = Object.freeze({
  BELOW: "below",
  BESIDE: "beside",
});

export const MENU_NAV_KEYS = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

export function isSubmenuItem(item) {
  return Array.isArray(item?.items);
}

export function isSeparatorItem(item) {
  return item?.type === ACTION_MENU_ITEM_TYPE.SEPARATOR;
}

export function isRadioItem(item) {
  return item?.type === ACTION_MENU_ITEM_TYPE.RADIO;
}

export function findSubmenuItem(items, submenuId) {
  if (!submenuId || !Array.isArray(items)) return null;
  return (
    items.find(
      (item) => isSubmenuItem(item) && (item.id ?? item.label) === submenuId,
    ) ?? null
  );
}

/**
 * Returns enabled `menuitem` elements owned directly by `menuEl` (excluding nested submenus).
 *
 * @param {HTMLElement | null | undefined} menuEl
 * @returns {HTMLElement[]}
 */
export function getOwnMenuItems(menuEl) {
  if (!(menuEl instanceof HTMLElement)) return [];
  return [
    ...menuEl.querySelectorAll(
      '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]',
    ),
  ].filter(
    (el) =>
      el instanceof HTMLElement &&
      el.closest('[role="menu"]') === menuEl &&
      !el.hasAttribute("disabled") &&
      el.getAttribute("aria-disabled") !== "true",
  );
}

/**
 * Resolves the next focusable menuitem within `menuEl` for Arrow/Home/End navigation.
 *
 * @param {HTMLElement | null | undefined} menuEl
 * @param {string} key
 * @param {Element | null | undefined} activeElement
 * @returns {HTMLElement | null}
 */
export function resolveMenuNavTarget(menuEl, key, activeElement) {
  if (!MENU_NAV_KEYS.has(key)) return null;
  const focusable = getOwnMenuItems(menuEl);
  if (focusable.length === 0) return null;
  const current = focusable.indexOf(/** @type {HTMLElement} */ (activeElement));
  let next;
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
 *
 * @param {{ left: number, right: number, top: number, bottom: number }} anchorRect
 * @param {{ width: number, height: number }} menuRect
 * @param {{ width: number, height: number }} viewport
 * @param {{ align?: string, placement?: "below" | "beside", gap?: number, padding?: number }} [options]
 * @returns {{ top: number, left: number }}
 */
export function computeFloatingMenuPosition(
  anchorRect,
  menuRect,
  viewport,
  {
    align = ACTION_MENU_ALIGN.RIGHT,
    placement = FLOATING_PLACEMENT.BELOW,
    gap = 4,
    padding = 8,
  } = {},
) {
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
 *
 * @param {HTMLElement | null | undefined} el
 * @param {HTMLElement | null | undefined} anchorEl
 * @param {{ align?: string, placement?: string }} [options]
 */
export function syncFloatingMenuOverlay(
  el,
  anchorEl,
  {
    align = ACTION_MENU_ALIGN.RIGHT,
    placement = FLOATING_PLACEMENT.BELOW,
  } = {},
) {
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
  const viewport = {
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
 *
 * @param {{
 *   openDelayMs?: number,
 *   closeDelayMs?: number,
 *   getOpenId: () => string | null,
 *   setOpenId: (id: string | null) => void,
 * }} options
 */
export function createSubmenuHoverController({
  openDelayMs = 60,
  closeDelayMs = 180,
  getOpenId,
  setOpenId,
}) {
  let openTimer = null;
  let closeTimer = null;

  function cancelOpen() {
    if (openTimer !== null) {
      clearTimeout(openTimer);
      openTimer = null;
    }
  }

  function cancelClose() {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  function clear() {
    cancelOpen();
    cancelClose();
  }

  function enterTrigger(itemId) {
    cancelClose();
    if (getOpenId() === itemId) return;
    cancelOpen();
    openTimer = setTimeout(() => {
      openTimer = null;
      setOpenId(itemId);
    }, openDelayMs);
  }

  function leaveTrigger(itemId) {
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
