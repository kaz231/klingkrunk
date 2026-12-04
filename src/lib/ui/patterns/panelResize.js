export const RESIZE_EDGE = Object.freeze({
  LEFT: "left",
  RIGHT: "right",
});

export const DEFAULT_ROOT_FONT_SIZE_PX = 16;
export const DEFAULT_MIN_WIDTH_REM = 16;
export const DEFAULT_SIBLING_MIN_WIDTH_REM = 20;
export const DEFAULT_KEYBOARD_STEP_PX = 16;
export const DEFAULT_KEYBOARD_FAST_STEP_PX = 48;
export const RESIZING_BODY_ATTR = "data-resizing-panel";

/**
 * Resolves a valid positive root font size in pixels.
 *
 * @param {number} [rootFontSizePx]
 * @returns {number}
 */
export function normalizeRootFontSizePx(
  rootFontSizePx = DEFAULT_ROOT_FONT_SIZE_PX,
) {
  return Number.isFinite(rootFontSizePx) && rootFontSizePx > 0
    ? rootFontSizePx
    : DEFAULT_ROOT_FONT_SIZE_PX;
}

/**
 * Converts a rem measurement into rounded pixels.
 *
 * @param {number} rem
 * @param {number} [rootFontSizePx]
 * @returns {number}
 */
export function remToPx(rem, rootFontSizePx = DEFAULT_ROOT_FONT_SIZE_PX) {
  const fontSize = normalizeRootFontSizePx(rootFontSizePx);
  const safeRem = Number.isFinite(rem) && rem > 0 ? rem : DEFAULT_MIN_WIDTH_REM;
  return Math.round(safeRem * fontSize);
}

/**
 * Computes the allowed [minWidthPx, maxWidthPx] range for a resizable panel.
 *
 * @param {object} params
 * @param {number} [params.minWidthRem]
 * @param {number | null} [params.maxWidthRem]
 * @param {number} [params.rootFontSizePx]
 * @param {number} [params.availableWidthPx] Total width shared by flexible main sibling + panel
 * @param {number} [params.siblingMinWidthPx] Minimum width reserved for the flexible main sibling
 * @param {number} [params.siblingMinWidthRem] Fallback minimum width in rem for the main sibling
 * @returns {{ minWidthPx: number, maxWidthPx: number }}
 */
export function computePanelResizeBounds({
  minWidthRem = DEFAULT_MIN_WIDTH_REM,
  maxWidthRem = null,
  rootFontSizePx = DEFAULT_ROOT_FONT_SIZE_PX,
  availableWidthPx = Infinity,
  siblingMinWidthPx,
  siblingMinWidthRem = DEFAULT_SIBLING_MIN_WIDTH_REM,
} = {}) {
  const fontSize = normalizeRootFontSizePx(rootFontSizePx);
  const minWidthPx = remToPx(minWidthRem, fontSize);
  const explicitMaxPx =
    Number.isFinite(maxWidthRem) && maxWidthRem > 0
      ? Math.round(maxWidthRem * fontSize)
      : Infinity;

  const resolvedSiblingMinPx =
    Number.isFinite(siblingMinWidthPx) && siblingMinWidthPx >= 0
      ? siblingMinWidthPx
      : Math.round(
          (Number.isFinite(siblingMinWidthRem) && siblingMinWidthRem >= 0
            ? siblingMinWidthRem
            : DEFAULT_SIBLING_MIN_WIDTH_REM) * fontSize,
        );

  const layoutMaxPx = Number.isFinite(availableWidthPx)
    ? Math.floor(availableWidthPx - resolvedSiblingMinPx)
    : Infinity;

  const rawMax = Math.min(explicitMaxPx, layoutMaxPx);
  const maxWidthPx = Number.isFinite(rawMax)
    ? Math.max(minWidthPx, rawMax)
    : Infinity;

  return { minWidthPx, maxWidthPx };
}

/**
 * Clamps a candidate panel width in pixels within [minWidthPx, maxWidthPx].
 *
 * @param {number} widthPx
 * @param {{ minWidthPx: number, maxWidthPx: number }} bounds
 * @returns {number}
 */
export function clampPanelWidth(widthPx, { minWidthPx, maxWidthPx }) {
  const safeMin =
    Number.isFinite(minWidthPx) && minWidthPx > 0
      ? Math.round(minWidthPx)
      : DEFAULT_MIN_WIDTH_REM * DEFAULT_ROOT_FONT_SIZE_PX;
  const safeMax = Number.isFinite(maxWidthPx)
    ? Math.max(safeMin, Math.floor(maxWidthPx))
    : Infinity;

  if (!Number.isFinite(widthPx)) {
    return safeMin;
  }

  return Math.round(Math.min(Math.max(widthPx, safeMin), safeMax));
}

/**
 * Resolves the custom resized width across open/close/bounds transitions.
 *
 * @param {object} params
 * @param {boolean} params.wasOpen
 * @param {boolean} params.isOpen
 * @param {number | null} params.customWidthPx
 * @param {{ minWidthPx: number, maxWidthPx: number }} params.bounds
 * @param {boolean} [params.resetOnReopen]
 * @returns {number | null}
 */
export function resolvePanelWidthOnStateChange({
  wasOpen,
  isOpen,
  customWidthPx,
  bounds,
  resetOnReopen = true,
}) {
  if (!wasOpen && isOpen && resetOnReopen) {
    return null;
  }
  if (!isOpen) {
    return customWidthPx;
  }
  if (customWidthPx === null) {
    return null;
  }
  return clampPanelWidth(customWidthPx, bounds);
}

/**
 * Measures a panel's min/max bounds from its parent flex layout.
 *
 * @param {HTMLElement | null} panelEl
 * @param {object} [options]
 * @param {number} [options.minWidthRem]
 * @param {number | null} [options.maxWidthRem]
 * @param {number} [options.siblingMinWidthRem]
 * @returns {{ minWidthPx: number, maxWidthPx: number }}
 */
export function measurePanelBounds(
  panelEl,
  {
    minWidthRem = DEFAULT_MIN_WIDTH_REM,
    maxWidthRem = null,
    siblingMinWidthRem = DEFAULT_SIBLING_MIN_WIDTH_REM,
  } = {},
) {
  if (!panelEl || typeof window === "undefined") {
    return computePanelResizeBounds({
      minWidthRem,
      maxWidthRem,
      siblingMinWidthRem,
    });
  }

  const rootFontSizePx = normalizeRootFontSizePx(
    parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
  const parentEl = panelEl.parentElement;
  const parentWidth = parentEl?.clientWidth ?? 0;

  if (!parentEl || parentWidth <= 0) {
    const fallbackWidth = window.innerWidth > 0 ? window.innerWidth : Infinity;
    return computePanelResizeBounds({
      minWidthRem,
      maxWidthRem,
      rootFontSizePx,
      availableWidthPx: fallbackWidth,
      siblingMinWidthRem,
    });
  }

  let mainEl = null;
  let siblingOccupiedWidth = 0;

  for (const child of parentEl.children) {
    if (child === panelEl) continue;
    if (child.tagName === "MAIN") {
      mainEl = child;
      continue;
    }
    if (child.tagName === "DIALOG") continue;
    const style = getComputedStyle(child);
    if (style.position === "fixed" || style.position === "absolute") continue;
    siblingOccupiedWidth += child.getBoundingClientRect().width;
  }

  const mainMinWidthStyle = mainEl
    ? parseFloat(getComputedStyle(mainEl).minWidth)
    : NaN;
  const siblingMinWidthPx =
    Number.isFinite(mainMinWidthStyle) && mainMinWidthStyle > 0
      ? mainMinWidthStyle
      : undefined;

  return computePanelResizeBounds({
    minWidthRem,
    maxWidthRem,
    rootFontSizePx,
    availableWidthPx: Math.max(0, parentWidth - siblingOccupiedWidth),
    siblingMinWidthPx,
    siblingMinWidthRem,
  });
}

/**
 * Computes the clamped width for a pointer drag delta relative to the handle edge.
 *
 * @param {object} params
 * @param {string} [params.edge]
 * @param {number} params.startWidthPx
 * @param {number} params.startClientX
 * @param {number} params.currentClientX
 * @param {{ minWidthPx: number, maxWidthPx: number }} params.bounds
 * @returns {number}
 */
export function computePointerResizedWidth({
  edge = RESIZE_EDGE.LEFT,
  startWidthPx,
  startClientX,
  currentClientX,
  bounds,
}) {
  const deltaX =
    edge === RESIZE_EDGE.RIGHT
      ? currentClientX - startClientX
      : startClientX - currentClientX;
  return clampPanelWidth(startWidthPx + deltaX, bounds);
}

/**
 * Computes the next custom panel width for a keyboard resize event.
 * Returns `undefined` when the key is not a resize shortcut, `null` to reset
 * to the default width, or a clamped pixel width.
 *
 * @param {object} params
 * @param {string} [params.edge]
 * @param {string} params.key
 * @param {boolean} [params.shiftKey]
 * @param {number | null} params.customWidthPx
 * @param {{ minWidthPx: number, maxWidthPx: number }} params.bounds
 * @param {number} [params.stepPx]
 * @param {number} [params.fastStepPx]
 * @returns {number | null | undefined}
 */
export function computeKeyboardResizedWidth({
  edge = RESIZE_EDGE.LEFT,
  key,
  shiftKey = false,
  customWidthPx,
  bounds,
  stepPx = DEFAULT_KEYBOARD_STEP_PX,
  fastStepPx = DEFAULT_KEYBOARD_FAST_STEP_PX,
}) {
  if (key === "Home") {
    return null;
  }
  if (key !== "ArrowLeft" && key !== "ArrowRight") {
    return undefined;
  }
  const step = shiftKey ? fastStepPx : stepPx;
  const growKey = edge === RESIZE_EDGE.RIGHT ? "ArrowRight" : "ArrowLeft";
  const delta = key === growKey ? step : -step;
  const currentWidth = customWidthPx ?? bounds.minWidthPx;
  return clampPanelWidth(currentWidth + delta, bounds);
}
