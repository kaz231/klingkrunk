import { untrack } from "svelte";
import {
  clampPanelWidth,
  computeKeyboardResizedWidth,
  computePointerResizedWidth,
  DEFAULT_KEYBOARD_FAST_STEP_PX,
  DEFAULT_KEYBOARD_STEP_PX,
  DEFAULT_MIN_WIDTH_REM,
  DEFAULT_SIBLING_MIN_WIDTH_REM,
  measurePanelBounds,
  RESIZE_EDGE,
  RESIZING_BODY_ATTR,
  resolvePanelWidthOnStateChange,
  type PanelResizeBounds,
} from "./panelResize.js";

export interface CreateResizablePanelOptions {
  getElement: () => HTMLElement | null;
  getEdge?: () => string;
  getMinWidthRem?: () => number;
  getMaxWidthRem?: () => number | null;
  getSiblingMinWidthRem?: () => number;
  getOpen?: () => boolean;
  getEnabled?: () => boolean;
  getResetOnReopen?: () => boolean;
  cssVarName?: string;
  getKeyboardStepPx?: () => number;
  getKeyboardFastStepPx?: () => number;
}

export interface ResizablePanelController {
  readonly customWidthPx: number | null;
  readonly isResizing: boolean;
  startResize: (event: PointerEvent) => void;
  handleKeyDown: (event: KeyboardEvent) => void;
  stopResize: () => void;
  syncBounds: () => void;
  reset: () => void;
}

/**
 * Creates a reusable Svelte 5 horizontal panel resize controller.
 * Manages pointer drag, keyboard resize, ResizeObserver / window clamping,
 * and imperative CSS custom property synchronization.
 */
export function createResizablePanel({
  getElement,
  getEdge = () => RESIZE_EDGE.LEFT,
  getMinWidthRem = () => DEFAULT_MIN_WIDTH_REM,
  getMaxWidthRem = () => null,
  getSiblingMinWidthRem = () => DEFAULT_SIBLING_MIN_WIDTH_REM,
  getOpen = () => true,
  getEnabled = () => true,
  getResetOnReopen = () => true,
  cssVarName = "--resizable-panel-width",
  getKeyboardStepPx = () => DEFAULT_KEYBOARD_STEP_PX,
  getKeyboardFastStepPx = () => DEFAULT_KEYBOARD_FAST_STEP_PX,
}: CreateResizablePanelOptions): ResizablePanelController {
  let customWidthPx = $state<number | null>(null);
  let isResizing = $state(false);
  let stopActiveDrag: (() => void) | null = null;
  let wasOpen = false;

  function getBounds(el: HTMLElement | null): PanelResizeBounds {
    return measurePanelBounds(el, {
      minWidthRem: getMinWidthRem(),
      maxWidthRem: getMaxWidthRem(),
      siblingMinWidthRem: getSiblingMinWidthRem(),
    });
  }

  function stopResize(): void {
    if (stopActiveDrag) {
      const cleanup = stopActiveDrag;
      stopActiveDrag = null;
      cleanup();
    }
    isResizing = false;
    document.body?.removeAttribute(RESIZING_BODY_ATTR);
  }

  function syncBounds(): void {
    const el = untrack(() => getElement());
    if (!el) return;
    const bounds = untrack(() => getBounds(el));
    const currentWidth = untrack(() => customWidthPx);
    if (currentWidth !== null) {
      customWidthPx = clampPanelWidth(currentWidth, bounds);
    }
  }

  $effect(() => {
    const el = getElement();
    const isOpen = Boolean(getOpen());
    const enabled = Boolean(getEnabled());
    // Track reactive sizing constraints so bounds re-clamp on width config changes.
    const bounds = getBounds(el);

    customWidthPx = resolvePanelWidthOnStateChange({
      wasOpen,
      isOpen,
      customWidthPx: untrack(() => customWidthPx),
      bounds,
      resetOnReopen: Boolean(getResetOnReopen()),
    });
    wasOpen = isOpen;

    if (!isOpen || !enabled) {
      stopResize();
    }
  });

  $effect(() => {
    const el = getElement();
    if (!el) return;
    if (customWidthPx === null) {
      el.style.removeProperty(cssVarName);
    } else {
      el.style.setProperty(cssVarName, `${customWidthPx}px`);
    }
  });

  $effect(() => {
    const el = getElement();
    if (!el) return;
    const parentEl = el.parentElement;
    const observer =
      typeof ResizeObserver !== "undefined" && parentEl
        ? new ResizeObserver(() => {
            syncBounds();
          })
        : null;
    if (observer && parentEl) {
      observer.observe(parentEl);
    }
    window.addEventListener("resize", syncBounds);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", syncBounds);
      stopResize();
    };
  });

  function startResize(event: PointerEvent): void {
    const el = getElement();
    if (event.button !== 0 || !getOpen() || !getEnabled() || !el) return;
    event.preventDefault();
    stopResize();

    const edge = getEdge();
    const bounds = getBounds(el);
    const measuredWidth = Math.round(el.getBoundingClientRect().width);
    const startWidthPx = clampPanelWidth(
      customWidthPx ?? Math.max(bounds.minWidthPx, measuredWidth),
      bounds,
    );
    const startClientX = event.clientX;

    isResizing = true;
    document.body?.toggleAttribute(RESIZING_BODY_ATTR, true);
    const handleEl =
      event.currentTarget instanceof Element ? event.currentTarget : null;
    const pointerId = event.pointerId;
    handleEl?.setPointerCapture?.(pointerId);

    const handlePointerMove = (moveEvent: PointerEvent): void => {
      const currentBounds = getBounds(el);
      customWidthPx = computePointerResizedWidth({
        edge,
        startWidthPx,
        startClientX,
        currentClientX: moveEvent.clientX,
        bounds: currentBounds,
      });
    };

    const handlePointerEnd = (): void => {
      stopResize();
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    window.addEventListener("blur", handlePointerEnd);

    stopActiveDrag = () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
      window.removeEventListener("blur", handlePointerEnd);
      if (handleEl?.hasPointerCapture?.(pointerId)) {
        handleEl.releasePointerCapture(pointerId);
      }
    };
  }

  function handleKeyDown(event: KeyboardEvent): void {
    const el = getElement();
    if (!getOpen() || !getEnabled() || !el) return;
    const bounds = getBounds(el);
    const nextWidth = computeKeyboardResizedWidth({
      edge: getEdge(),
      key: event.key,
      shiftKey: event.shiftKey,
      customWidthPx,
      bounds,
      stepPx: getKeyboardStepPx(),
      fastStepPx: getKeyboardFastStepPx(),
    });
    if (nextWidth === undefined) return;
    event.preventDefault();
    customWidthPx = nextWidth;
  }

  function reset(): void {
    customWidthPx = null;
  }

  return {
    get customWidthPx() {
      return customWidthPx;
    },
    get isResizing() {
      return isResizing;
    },
    startResize,
    handleKeyDown,
    stopResize,
    syncBounds,
    reset,
  };
}
