<script lang="ts">
  import type { Snippet } from "svelte";
  import { createResizablePanel } from "./createResizablePanel.svelte.js";
  import {
    DEFAULT_KEYBOARD_FAST_STEP_PX,
    DEFAULT_KEYBOARD_STEP_PX,
    DEFAULT_MIN_WIDTH_REM,
    DEFAULT_SIBLING_MIN_WIDTH_REM,
    RESIZE_EDGE,
    type ResizeEdge,
  } from "./panelResize.js";
  import ResizeHandle from "./ResizeHandle.svelte";

  interface Props {
    edge?: ResizeEdge | (string & {});
    defaultWidthRem?: number;
    minWidthRem?: number | undefined;
    maxWidthRem?: number | null;
    siblingMinWidthRem?: number;
    resizable?: boolean;
    resetOnReopen?: boolean;
    keyboardStepPx?: number;
    keyboardFastStepPx?: number;
    ariaLabel?: string | undefined;
    handleAriaLabel?: string;
    handleTitle?: string;
    handleTestId?: string | undefined;
    class?: string;
    children?:
      | Snippet<
          [
            {
              customWidthPx: number | null;
              isResizing: boolean;
              resetWidth: () => void;
            },
          ]
        >
      | undefined;
    [key: string]: unknown;
  }

  let {
    edge = RESIZE_EDGE.RIGHT,
    defaultWidthRem = DEFAULT_MIN_WIDTH_REM,
    minWidthRem = undefined,
    maxWidthRem = null,
    siblingMinWidthRem = DEFAULT_SIBLING_MIN_WIDTH_REM,
    resizable = true,
    resetOnReopen = false,
    keyboardStepPx = DEFAULT_KEYBOARD_STEP_PX,
    keyboardFastStepPx = DEFAULT_KEYBOARD_FAST_STEP_PX,
    ariaLabel = undefined,
    handleAriaLabel = "Resize panel",
    handleTitle = "Drag to resize panel (ArrowLeft / ArrowRight to adjust)",
    handleTestId = undefined,
    class: className = "",
    children,
    ...restProps
  }: Props = $props();

  let panelEl = $state<HTMLElement | null>(null);
  let resolvedMinWidthRem = $derived(minWidthRem ?? defaultWidthRem);

  const resizer = createResizablePanel({
    getElement: () => panelEl,
    getEdge: () => edge,
    getMinWidthRem: () => resolvedMinWidthRem,
    getMaxWidthRem: () => maxWidthRem,
    getSiblingMinWidthRem: () => siblingMinWidthRem,
    getEnabled: () => resizable,
    getResetOnReopen: () => resetOnReopen,
    cssVarName: "--resizable-panel-width",
    getKeyboardStepPx: () => keyboardStepPx,
    getKeyboardFastStepPx: () => keyboardFastStepPx,
  });

  $effect(() => {
    if (!panelEl) return;
    panelEl.style.setProperty(
      "--resizable-panel-default-width",
      `${defaultWidthRem}rem`,
    );
  });
</script>

<aside
  bind:this={panelEl}
  data-resizable-panel=""
  data-resizing={resizer.isResizing ? "true" : undefined}
  aria-label={ariaLabel}
  class="relative flex h-full shrink-0 flex-col {className}"
  {...restProps}
>
  {#if resizable}
    <ResizeHandle
      {edge}
      isResizing={resizer.isResizing}
      enabled={resizable}
      ariaLabel={handleAriaLabel}
      title={handleTitle}
      testId={handleTestId}
      onpointerdown={resizer.startResize}
      onkeydown={resizer.handleKeyDown}
    />
  {/if}
  {@render children?.({
    customWidthPx: resizer.customWidthPx,
    isResizing: resizer.isResizing,
    resetWidth: resizer.reset,
  })}
</aside>

<style>
  aside[data-resizable-panel] {
    width: var(
      --resizable-panel-width,
      var(--resizable-panel-default-width, 16rem)
    );
  }
</style>
