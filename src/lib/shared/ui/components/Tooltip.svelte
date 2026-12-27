<script module lang="ts">
  import {
    TOOLTIP_POSITION,
    syncFloatingTooltipOverlay,
    type TooltipPosition,
  } from "./tooltip.js";

  export const TOOLTIP_VARIANT = Object.freeze({
    DEFAULT: "default",
    WARNING: "warning",
    DANGER: "danger",
  } as const);

  export type TooltipVariant =
    (typeof TOOLTIP_VARIANT)[keyof typeof TOOLTIP_VARIANT];

  export interface TooltipChildrenContext {
    tooltipId: string | undefined;
    open: boolean;
    show: () => void;
    hide: () => void;
    toggle: () => void;
  }

  const PANEL_BASE_CLASSES =
    "w-max max-w-xs rounded-ui-md border px-ui-2-5 py-ui-1-5 text-ui-xs font-medium wrap-break-word shadow-lg shadow-surface-canvas/60";

  const VARIANT_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [TOOLTIP_VARIANT.DEFAULT]:
      "border-border-default bg-surface-elevated text-text-primary",
    [TOOLTIP_VARIANT.WARNING]:
      "border-status-warning-border bg-surface-base text-status-warning-text",
    [TOOLTIP_VARIANT.DANGER]:
      "border-status-danger-border bg-surface-base text-status-danger-text",
  });

  const POSITION_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [TOOLTIP_POSITION.BOTTOM]: "top-full left-0 pt-ui-1-5",
    [TOOLTIP_POSITION.TOP]: "bottom-full left-0 pb-ui-1-5",
  });

  const FLOATING_PADDING_CLASSES: Readonly<Record<string, string>> =
    Object.freeze({
      [TOOLTIP_POSITION.BOTTOM]: "px-0 pt-ui-1-5 pb-0",
      [TOOLTIP_POSITION.TOP]: "px-0 pt-0 pb-ui-1-5",
    });
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  const supportsPopover =
    typeof HTMLElement !== "undefined" &&
    typeof HTMLElement.prototype.showPopover === "function";

  const generatedId = $props.id();

  interface Props {
    text?: string;
    id?: string | undefined;
    variant?: TooltipVariant | (string & {});
    position?: TooltipPosition | (string & {});
    floating?: boolean;
    fullWidth?: boolean;
    disabled?: boolean;
    tooltipTestId?: string | undefined;
    class?: string;
    children?: Snippet<[TooltipChildrenContext]>;
    [key: string]: unknown;
  }

  let {
    text = "",
    id = undefined,
    variant = TOOLTIP_VARIANT.DEFAULT,
    position = TOOLTIP_POSITION.BOTTOM,
    floating = false,
    fullWidth = false,
    disabled = false,
    tooltipTestId = undefined,
    class: className = "",
    children,
    ...rest
  }: Props = $props();

  let open = $state(false);
  let hovered = $state(false);
  let focused = $state(false);
  let containerEl = $state<HTMLElement | null>(null);
  let tooltipEl = $state<HTMLElement | null>(null);
  let floatingPlacement = $state<TooltipPosition | null>(null);

  let resolvedId = $derived(id ?? `tooltip-${generatedId}`);
  let isEnabled = $derived(!disabled && Boolean(text));
  let isVisible = $derived(open && isEnabled);
  let effectivePosition = $derived(
    floating && floatingPlacement ? floatingPlacement : position,
  );
  let variantClass = $derived(
    VARIANT_CLASSES[variant] ?? VARIANT_CLASSES[TOOLTIP_VARIANT.DEFAULT],
  );
  let positionClass = $derived(
    POSITION_CLASSES[position] ?? POSITION_CLASSES[TOOLTIP_POSITION.BOTTOM],
  );
  let floatingPaddingClass = $derived(
    FLOATING_PADDING_CLASSES[effectivePosition] ??
      FLOATING_PADDING_CLASSES[TOOLTIP_POSITION.BOTTOM],
  );

  $effect(() => {
    if (!isEnabled && open) {
      open = false;
    }
  });

  $effect(() => {
    if (!isVisible) {
      floatingPlacement = null;
      return;
    }
    function handleWindowKeydown(event: KeyboardEvent): void {
      if (event.key === "Escape") {
        hovered = false;
        focused = false;
        open = false;
      }
    }
    window.addEventListener("keydown", handleWindowKeydown);
    return () => {
      window.removeEventListener("keydown", handleWindowKeydown);
    };
  });

  $effect(() => {
    if (!isVisible || !floating || !tooltipEl) return;
    const updatePosition = (): void => {
      floatingPlacement = syncFloatingTooltipOverlay(tooltipEl, containerEl, {
        position,
      });
    };
    updatePosition();
    window.addEventListener("resize", updatePosition);
    window.addEventListener("scroll", updatePosition, true);
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, true);
    };
  });

  function show(): void {
    if (!isEnabled) return;
    open = true;
  }

  function hide(): void {
    open = false;
  }

  function toggle(): void {
    if (!isEnabled) return;
    open = !open;
  }

  function handleMouseEnter(): void {
    hovered = true;
    show();
  }

  function handleMouseLeave(): void {
    hovered = false;
    if (!focused) {
      hide();
    }
  }

  function handleFocusIn(): void {
    focused = true;
    show();
  }

  function handleFocusOut(event: FocusEvent): void {
    const next = event.relatedTarget;
    if (next instanceof Node && containerEl?.contains(next)) {
      return;
    }
    focused = false;
    if (!hovered) {
      hide();
    }
  }
</script>

<span
  bind:this={containerEl}
  class="relative {fullWidth
    ? 'flex w-full min-w-0'
    : 'inline-flex items-center'} {className}"
  onmouseenter={handleMouseEnter}
  onmouseleave={handleMouseLeave}
  onfocusin={handleFocusIn}
  onfocusout={handleFocusOut}
  {...rest}
>
  {@render children?.({
    tooltipId: isVisible ? resolvedId : undefined,
    open: isVisible,
    show,
    hide,
    toggle,
  })}

  {#if isVisible}
    <div
      bind:this={tooltipEl}
      id={resolvedId}
      role="tooltip"
      popover={floating && supportsPopover ? "manual" : undefined}
      data-floating-tooltip={floating ? "" : undefined}
      data-testid={tooltipTestId}
      data-variant={variant}
      data-position={effectivePosition}
      class={floating
        ? `fixed inset-auto z-50 m-0 overflow-visible border-0 bg-transparent ${floatingPaddingClass}`
        : `absolute z-30 ${positionClass}`}
    >
      <div class="{PANEL_BASE_CLASSES} {variantClass}">
        {text}
      </div>
    </div>
  {/if}
</span>

<style>
  div[data-floating-tooltip] {
    top: var(--tooltip-top, 0px);
    left: var(--tooltip-left, 0px);
  }
</style>
