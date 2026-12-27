export const TOOLTIP_POSITION = Object.freeze({
  BOTTOM: "bottom",
  TOP: "top",
} as const);

export type TooltipPosition =
  (typeof TOOLTIP_POSITION)[keyof typeof TOOLTIP_POSITION];

export interface AnchorRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface SizeRect {
  width: number;
  height: number;
}

export interface ComputeFloatingTooltipPositionOptions {
  position?: string;
  padding?: number;
}

export interface FloatingTooltipPosition {
  top: number;
  left: number;
  placement: TooltipPosition;
}

export interface SyncFloatingTooltipOverlayOptions {
  position?: string;
}

/**
 * Computes viewport-clamped `top` and `left` coordinates plus resolved
 * vertical placement (`"top"` or `"bottom"`) for a floating tooltip overlay.
 */
export function computeFloatingTooltipPosition(
  anchorRect: AnchorRect,
  tooltipRect: SizeRect,
  viewport: SizeRect,
  {
    position = TOOLTIP_POSITION.BOTTOM,
    padding = 8,
  }: ComputeFloatingTooltipPositionOptions = {},
): FloatingTooltipPosition {
  const fitsBelow =
    anchorRect.bottom + tooltipRect.height <= viewport.height - padding;
  const fitsAbove = anchorRect.top - tooltipRect.height >= padding;

  const placement: TooltipPosition =
    position === TOOLTIP_POSITION.TOP
      ? fitsAbove || !fitsBelow
        ? TOOLTIP_POSITION.TOP
        : TOOLTIP_POSITION.BOTTOM
      : fitsBelow || !fitsAbove
        ? TOOLTIP_POSITION.BOTTOM
        : TOOLTIP_POSITION.TOP;

  const rawTop =
    placement === TOOLTIP_POSITION.BOTTOM
      ? anchorRect.bottom
      : anchorRect.top - tooltipRect.height;

  const maxLeft = Math.max(
    padding,
    viewport.width - tooltipRect.width - padding,
  );
  const maxTop = Math.max(
    padding,
    viewport.height - tooltipRect.height - padding,
  );

  return {
    left: Math.min(Math.max(padding, anchorRect.left), maxLeft),
    top: Math.min(Math.max(padding, rawTop), maxTop),
    placement,
  };
}

/**
 * Promotes a floating tooltip element to the browser top layer (when supported)
 * and updates its `--tooltip-top` / `--tooltip-left` CSS variables relative to `anchorEl`.
 */
export function syncFloatingTooltipOverlay(
  el: HTMLElement | null | undefined,
  anchorEl: HTMLElement | null | undefined,
  {
    position = TOOLTIP_POSITION.BOTTOM,
  }: SyncFloatingTooltipOverlayOptions = {},
): TooltipPosition {
  const fallback: TooltipPosition =
    position === TOOLTIP_POSITION.TOP
      ? TOOLTIP_POSITION.TOP
      : TOOLTIP_POSITION.BOTTOM;
  if (!(el instanceof HTMLElement)) return fallback;
  if (typeof el.showPopover === "function" && !el.matches?.(":popover-open")) {
    try {
      el.showPopover();
    } catch {
      // Ignore if popover state cannot transition in test environments
    }
  }
  if (!(anchorEl instanceof HTMLElement)) return fallback;
  const anchorRect = anchorEl.getBoundingClientRect();
  const tooltipRect = el.getBoundingClientRect();
  const viewport: SizeRect = {
    width: window.innerWidth || 1024,
    height: window.innerHeight || 768,
  };
  const { top, left, placement } = computeFloatingTooltipPosition(
    anchorRect,
    tooltipRect,
    viewport,
    { position },
  );
  el.style.setProperty("--tooltip-top", `${top}px`);
  el.style.setProperty("--tooltip-left", `${left}px`);
  return placement;
}
