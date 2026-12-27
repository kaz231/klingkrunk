<script lang="ts">
  import type { Snippet } from "svelte";
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
  import { CloseIcon } from "../components/icons/index.js";
  import { createResizablePanel } from "./createResizablePanel.svelte.js";
  import { DEFAULT_SIBLING_MIN_WIDTH_REM, RESIZE_EDGE } from "./panelResize.js";
  import ResizeHandle from "./ResizeHandle.svelte";

  const DEFAULT_DRAWER_WIDTH_REM = 24;
  const EXIT_ANIMATION_TIMEOUT_MS = 2000;

  interface Props {
    open?: boolean;
    title?: string | Snippet;
    ariaLabel?: string;
    closeAriaLabel?: string;
    defaultWidthRem?: number;
    minWidthRem?: number | undefined;
    maxWidthRem?: number | null;
    siblingMinWidthRem?: number;
    resizable?: boolean;
    resetOnReopen?: boolean;
    handleAriaLabel?: string;
    handleTitle?: string;
    handleTestId?: string | undefined;
    onClose?: (() => void) | undefined;
    onAfterClose?: (() => void) | undefined;
    header?: Snippet<[{ onClose: (() => void) | undefined }]> | undefined;
    headerActions?: Snippet | undefined;
    children?: Snippet | undefined;
    [key: string]: unknown;
  }

  let {
    open = false,
    title = "",
    ariaLabel = "Side drawer",
    closeAriaLabel = "Close sidebar",
    defaultWidthRem = DEFAULT_DRAWER_WIDTH_REM,
    minWidthRem = undefined,
    maxWidthRem = null,
    siblingMinWidthRem = DEFAULT_SIBLING_MIN_WIDTH_REM,
    resizable = true,
    resetOnReopen = true,
    handleAriaLabel = "Resize sidebar",
    handleTitle = "Drag to resize sidebar (ArrowLeft / ArrowRight to adjust)",
    handleTestId = undefined,
    onClose = undefined,
    onAfterClose = undefined,
    header = undefined,
    headerActions = undefined,
    children = undefined,
    ...restProps
  }: Props = $props();

  let asideEl = $state<HTMLElement | null>(null);
  let resolvedMinWidthRem = $derived(minWidthRem ?? defaultWidthRem);
  let wasOpen = false;
  let closeToken = 0;

  const resizer = createResizablePanel({
    getElement: () => asideEl,
    getEdge: () => RESIZE_EDGE.LEFT,
    getMinWidthRem: () => resolvedMinWidthRem,
    getMaxWidthRem: () => maxWidthRem,
    getSiblingMinWidthRem: () => siblingMinWidthRem,
    getOpen: () => open,
    getEnabled: () => resizable,
    getResetOnReopen: () => resetOnReopen,
    cssVarName: "--side-drawer-width",
  });

  let supportsDisplayTransition: boolean | undefined;
  function canTransitionDisplay(): boolean {
    if (supportsDisplayTransition !== undefined)
      return supportsDisplayTransition;
    if (
      !window.CSS?.supports?.("transition-behavior", "allow-discrete") ||
      !document.body
    ) {
      return false;
    }
    const probe = document.createElement("div");
    probe.style.cssText =
      "transition: display 1s allow-discrete !important; display: block;";
    document.body.appendChild(probe);
    void getComputedStyle(probe).display;
    probe.style.display = "none";
    supportsDisplayTransition = getComputedStyle(probe).display === "block";
    probe.remove();
    return supportsDisplayTransition;
  }

  async function waitForExitAnimations(el: HTMLElement): Promise<void> {
    const animations = el.getAnimations?.() ?? [];
    if (animations.length === 0) return;
    await Promise.race([
      Promise.allSettled(animations.map((a) => a.finished)),
      new Promise<void>((resolve) =>
        setTimeout(resolve, EXIT_ANIMATION_TIMEOUT_MS),
      ),
    ]);
  }

  async function hideElement(
    el: HTMLElement,
    token: number,
    shouldNotify: boolean,
  ): Promise<void> {
    if (el.hasAttribute("data-closed") && !el.hasAttribute("data-closing")) {
      if (shouldNotify && token === closeToken) {
        onAfterClose?.();
      }
      return;
    }
    el.inert = true;
    el.setAttribute("inert", "");
    if (canTransitionDisplay()) {
      el.setAttribute("data-closed", "");
      if (shouldNotify) {
        await waitForExitAnimations(el);
        if (token === closeToken && el.hasAttribute("data-closed")) {
          onAfterClose?.();
        }
      }
      return;
    }
    el.setAttribute("data-closing", "");
    await waitForExitAnimations(el);
    if (token === closeToken && el.hasAttribute("data-closing")) {
      el.removeAttribute("data-closing");
      el.setAttribute("data-closed", "");
      if (shouldNotify) {
        onAfterClose?.();
      }
    }
  }

  function showElement(el: HTMLElement): void {
    el.inert = false;
    el.removeAttribute("inert");
    el.removeAttribute("data-closing");
    el.removeAttribute("data-closed");
  }

  $effect(() => {
    if (!asideEl) return;
    asideEl.style.setProperty(
      "--side-drawer-default-width",
      `${defaultWidthRem}rem`,
    );
  });

  $effect(() => {
    const isOpen = Boolean(open);
    if (!asideEl) {
      wasOpen = isOpen;
      return;
    }

    if (isOpen) {
      closeToken += 1;
      wasOpen = true;
      showElement(asideEl);
      return;
    }

    const shouldNotify = wasOpen;
    wasOpen = false;
    const token = ++closeToken;
    hideElement(asideEl, token, shouldNotify);
  });

  $effect(() => {
    return () => {
      closeToken += 1;
    };
  });
</script>

<aside
  bind:this={asideEl}
  data-side-drawer=""
  data-closed=""
  inert
  data-resizing={resizer.isResizing ? "true" : undefined}
  class="flex h-full shrink-0 overflow-hidden bg-surface-base/70"
  aria-label={ariaLabel}
  {...restProps}
>
  <div
    data-side-drawer-inner=""
    class="relative flex h-full shrink-0 flex-col border-l border-border-subtle"
  >
    {#if resizable}
      <ResizeHandle
        edge={RESIZE_EDGE.LEFT}
        isResizing={resizer.isResizing}
        enabled={open && resizable}
        ariaLabel={handleAriaLabel}
        title={handleTitle}
        testId={handleTestId}
        onpointerdown={resizer.startResize}
        onkeydown={resizer.handleKeyDown}
      />
    {/if}

    {#if header}
      {@render header({ onClose })}
    {:else if title || onClose || headerActions}
      <div
        class="flex shrink-0 items-center justify-between gap-ui-3 border-b border-border-subtle px-ui-5 py-ui-3-5"
      >
        <div class="min-w-0">
          {#if typeof title === "function"}
            {@render title()}
          {:else}
            <p
              class="truncate text-ui-xs font-semibold tracking-wide text-text-primary uppercase"
            >
              {title}
            </p>
          {/if}
        </div>
        {#if headerActions || onClose}
          <div class="flex shrink-0 items-center gap-ui-1">
            {@render headerActions?.()}
            {#if onClose}
              <Button
                variant={BUTTON_VARIANT.GHOST}
                size={BUTTON_SIZE.ICON}
                onclick={onClose}
                aria-label={closeAriaLabel}
                title={closeAriaLabel}
                class="shrink-0"
              >
                <CloseIcon />
              </Button>
            {/if}
          </div>
        {/if}
      </div>
    {/if}

    {@render children?.()}
  </div>
</aside>

<style>
  aside[data-side-drawer] {
    display: flex;
    width: var(--side-drawer-width, var(--side-drawer-default-width, 24rem));
    opacity: 1;
    transition:
      display 240ms cubic-bezier(0.22, 1, 0.36, 1),
      width 240ms cubic-bezier(0.22, 1, 0.36, 1),
      opacity 200ms ease-out;
    transition-behavior: allow-discrete;
  }

  aside[data-side-drawer][data-resizing="true"] {
    transition: none;
  }

  [data-side-drawer-inner] {
    width: var(--side-drawer-width, var(--side-drawer-default-width, 24rem));
    translate: 0;
    transition: translate 240ms cubic-bezier(0.22, 1, 0.36, 1);
  }

  @starting-style {
    aside[data-side-drawer] {
      width: 0;
      opacity: 0;
    }

    [data-side-drawer-inner] {
      translate: 16px 0;
    }
  }

  aside[data-side-drawer]:is([data-closed], :global([data-closing])) {
    width: 0;
    opacity: 0;
  }

  aside[data-side-drawer]:is([data-closed], :global([data-closing]))
    [data-side-drawer-inner] {
    translate: 16px 0;
  }

  aside[data-side-drawer][data-closed] {
    display: none;
  }

  @media (prefers-reduced-motion: reduce) {
    aside[data-side-drawer] {
      transition:
        display 0.1s,
        opacity 0.1s ease-out;
      transition-behavior: allow-discrete;
    }

    [data-side-drawer-inner] {
      translate: none;
      transition: none;
    }

    @starting-style {
      [data-side-drawer-inner] {
        translate: none;
      }
    }

    aside[data-side-drawer]:is([data-closed], :global([data-closing]))
      [data-side-drawer-inner] {
      translate: none;
    }
  }
</style>
