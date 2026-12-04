export const RIGHT_SIDEBAR_MODE = Object.freeze({
  JIRA: "jira",
  LOGS: "logs",
  REVIEW: "review",
  PR: "pr",
  PR_REVIEW: "pr_review",
});

export const RIGHT_SIDEBAR_NARROW_WIDTH_REM = 24;
export const RIGHT_SIDEBAR_WIDE_WIDTH_REM = 38;
export const MAIN_MIN_WIDTH_REM = 20;
export const DEFAULT_ROOT_FONT_SIZE_PX = 16;
export const RIGHT_SIDEBAR_KEYBOARD_STEP_PX = 16;
export const RIGHT_SIDEBAR_KEYBOARD_FAST_STEP_PX = 48;

const WIDE_MODES = new Set([
  RIGHT_SIDEBAR_MODE.REVIEW,
  RIGHT_SIDEBAR_MODE.PR,
  RIGHT_SIDEBAR_MODE.PR_REVIEW,
]);

/**
 * Returns whether the given right sidebar mode uses the wide default/minimum width.
 *
 * @param {string | null | undefined} mode
 * @returns {boolean}
 */
export function isWideRightSidebarMode(mode) {
  return WIDE_MODES.has(mode);
}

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
 * Returns the default (and minimum) width in pixels for the active sidebar mode.
 *
 * @param {string | null | undefined} mode
 * @param {number} [rootFontSizePx]
 * @returns {number}
 */
export function getDefaultRightSidebarWidthPx(
  mode,
  rootFontSizePx = DEFAULT_ROOT_FONT_SIZE_PX,
) {
  const fontSize = normalizeRootFontSizePx(rootFontSizePx);
  const rem = isWideRightSidebarMode(mode)
    ? RIGHT_SIDEBAR_WIDE_WIDTH_REM
    : RIGHT_SIDEBAR_NARROW_WIDTH_REM;
  return Math.round(rem * fontSize);
}

/**
 * Computes the allowed [minWidthPx, maxWidthPx] range for the right sidebar.
 *
 * @param {object} params
 * @param {string | null | undefined} params.mode
 * @param {number} [params.rootFontSizePx]
 * @param {number} [params.availableWidthPx] Total width shared by main + right sidebar
 * @param {number} [params.mainMinWidthPx] Minimum width reserved for the main content area
 * @returns {{ minWidthPx: number, maxWidthPx: number }}
 */
export function computeRightSidebarBounds({
  mode,
  rootFontSizePx = DEFAULT_ROOT_FONT_SIZE_PX,
  availableWidthPx = Infinity,
  mainMinWidthPx,
}) {
  const fontSize = normalizeRootFontSizePx(rootFontSizePx);
  const minWidthPx = getDefaultRightSidebarWidthPx(mode, fontSize);
  const resolvedMainMinPx =
    Number.isFinite(mainMinWidthPx) && mainMinWidthPx >= 0
      ? mainMinWidthPx
      : Math.round(MAIN_MIN_WIDTH_REM * fontSize);

  if (!Number.isFinite(availableWidthPx)) {
    return { minWidthPx, maxWidthPx: Infinity };
  }

  const maxWidthPx = Math.max(
    minWidthPx,
    Math.floor(availableWidthPx - resolvedMainMinPx),
  );
  return { minWidthPx, maxWidthPx };
}

/**
 * Clamps a candidate sidebar width in pixels within [minWidthPx, maxWidthPx].
 *
 * @param {number} widthPx
 * @param {{ minWidthPx: number, maxWidthPx: number }} bounds
 * @returns {number}
 */
export function clampRightSidebarWidth(widthPx, { minWidthPx, maxWidthPx }) {
  const safeMin =
    Number.isFinite(minWidthPx) && minWidthPx > 0
      ? Math.round(minWidthPx)
      : RIGHT_SIDEBAR_NARROW_WIDTH_REM * DEFAULT_ROOT_FONT_SIZE_PX;
  const safeMax = Number.isFinite(maxWidthPx)
    ? Math.max(safeMin, Math.floor(maxWidthPx))
    : Infinity;

  if (!Number.isFinite(widthPx)) {
    return safeMin;
  }

  return Math.round(Math.min(Math.max(widthPx, safeMin), safeMax));
}

/**
 * Resolves the custom resized width across open/close/mode/bounds transitions.
 * Reopening a closed sidebar always resets customWidthPx to null (default mode width).
 *
 * @param {object} params
 * @param {boolean} params.wasOpen
 * @param {boolean} params.isOpen
 * @param {number | null} params.customWidthPx
 * @param {{ minWidthPx: number, maxWidthPx: number }} params.bounds
 * @returns {number | null}
 */
export function resolveRightSidebarWidthOnStateChange({
  wasOpen,
  isOpen,
  customWidthPx,
  bounds,
}) {
  if (!wasOpen && isOpen) {
    return null;
  }
  if (!isOpen) {
    return customWidthPx;
  }
  if (customWidthPx === null) {
    return null;
  }
  return clampRightSidebarWidth(customWidthPx, bounds);
}

/**
 * Measures the right sidebar's min/max bounds from its parent flex layout.
 *
 * @param {HTMLElement | null} asideEl
 * @param {string | null | undefined} mode
 * @returns {{ minWidthPx: number, maxWidthPx: number }}
 */
export function measureRightSidebarBounds(asideEl, mode) {
  if (!asideEl || typeof window === "undefined") {
    return computeRightSidebarBounds({ mode });
  }

  const rootFontSizePx = normalizeRootFontSizePx(
    parseFloat(getComputedStyle(document.documentElement).fontSize),
  );
  const parentEl = asideEl.parentElement;
  const parentWidth = parentEl?.clientWidth ?? 0;

  if (!parentEl || parentWidth <= 0) {
    const fallbackWidth = window.innerWidth > 0 ? window.innerWidth : Infinity;
    return computeRightSidebarBounds({
      mode,
      rootFontSizePx,
      availableWidthPx: fallbackWidth,
    });
  }

  let mainEl = null;
  let siblingOccupiedWidth = 0;

  for (const child of parentEl.children) {
    if (child === asideEl) continue;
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
  const mainMinWidthPx =
    Number.isFinite(mainMinWidthStyle) && mainMinWidthStyle > 0
      ? mainMinWidthStyle
      : undefined;

  return computeRightSidebarBounds({
    mode,
    rootFontSizePx,
    availableWidthPx: Math.max(0, parentWidth - siblingOccupiedWidth),
    mainMinWidthPx,
  });
}

/**
 * Computes the next custom sidebar width for a keyboard resize event.
 * Returns `undefined` when the key is not a resize shortcut, `null` to reset
 * to the default width, or a clamped pixel width.
 *
 * @param {object} params
 * @param {string} params.key
 * @param {boolean} [params.shiftKey]
 * @param {number | null} params.customWidthPx
 * @param {{ minWidthPx: number, maxWidthPx: number }} params.bounds
 * @returns {number | null | undefined}
 */
export function computeRightSidebarKeyboardWidth({
  key,
  shiftKey = false,
  customWidthPx,
  bounds,
}) {
  if (key === "Home") {
    return null;
  }
  if (key !== "ArrowLeft" && key !== "ArrowRight") {
    return undefined;
  }
  const stepPx = shiftKey
    ? RIGHT_SIDEBAR_KEYBOARD_FAST_STEP_PX
    : RIGHT_SIDEBAR_KEYBOARD_STEP_PX;
  const delta = key === "ArrowLeft" ? stepPx : -stepPx;
  const currentWidth = customWidthPx ?? bounds.minWidthPx;
  return clampRightSidebarWidth(currentWidth + delta, bounds);
}

/**
 * Returns the accessible landmark label for the active right sidebar mode.
 *
 * @param {string | null | undefined} mode
 * @returns {string}
 */
export function getRightSidebarAriaLabel(mode) {
  switch (mode) {
    case RIGHT_SIDEBAR_MODE.JIRA:
      return "Jira description";
    case RIGHT_SIDEBAR_MODE.REVIEW:
      return "Code changes review";
    case RIGHT_SIDEBAR_MODE.PR:
      return "Pull request details";
    case RIGHT_SIDEBAR_MODE.PR_REVIEW:
      return "Pull request review details";
    default:
      return "Execution log stream";
  }
}

/**
 * Formats the header title for the active right sidebar mode.
 *
 * @param {object} params
 * @param {string | null | undefined} params.mode
 * @param {{ issue_provider?: string, issue_key?: string } | null | undefined} params.task
 * @param {{ title?: string } | null | undefined} params.step
 * @param {{ number?: number } | null | undefined} params.prDetails
 * @returns {string}
 */
export function getRightSidebarTitle({ mode, task, step, prDetails }) {
  switch (mode) {
    case RIGHT_SIDEBAR_MODE.JIRA: {
      const providerLabel =
        task?.issue_provider === "github" ? "GitHub Issue" : "Jira Issue";
      return `${providerLabel} · ${task?.issue_key ?? ""}`;
    }
    case RIGHT_SIDEBAR_MODE.REVIEW:
      return `Review Changes · ${step?.title ?? "Step"}`;
    case RIGHT_SIDEBAR_MODE.PR:
      return `Pull Request${prDetails?.number ? ` · #${prDetails.number}` : ""}`;
    case RIGHT_SIDEBAR_MODE.PR_REVIEW:
      return step?.title ?? "PR Review";
    default:
      return step?.title ?? "Step Logs";
  }
}
