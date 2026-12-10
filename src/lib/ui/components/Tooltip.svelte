<script module>
  export const TOOLTIP_VARIANT = Object.freeze({
    DEFAULT: "default",
    WARNING: "warning",
    DANGER: "danger",
  });

  export const TOOLTIP_POSITION = Object.freeze({
    BOTTOM: "bottom",
    TOP: "top",
  });

  const PANEL_BASE_CLASSES =
    "w-max max-w-xs rounded-ui-md border px-ui-2-5 py-ui-1-5 text-ui-xs font-medium shadow-lg shadow-surface-canvas/60";

  const VARIANT_CLASSES = Object.freeze({
    [TOOLTIP_VARIANT.DEFAULT]:
      "border-border-default bg-surface-elevated text-text-primary",
    [TOOLTIP_VARIANT.WARNING]:
      "border-status-warning-border bg-surface-base text-status-warning-text",
    [TOOLTIP_VARIANT.DANGER]:
      "border-status-danger-border bg-surface-base text-status-danger-text",
  });

  const POSITION_CLASSES = Object.freeze({
    [TOOLTIP_POSITION.BOTTOM]: "top-full left-0 pt-ui-1-5",
    [TOOLTIP_POSITION.TOP]: "bottom-full left-0 pb-ui-1-5",
  });
</script>

<script>
  const generatedId = $props.id();

  let {
    text = "",
    id = undefined,
    variant = TOOLTIP_VARIANT.DEFAULT,
    position = TOOLTIP_POSITION.BOTTOM,
    disabled = false,
    tooltipTestId = undefined,
    class: className = "",
    children,
    ...rest
  } = $props();

  let open = $state(false);
  let containerEl = $state(null);

  let resolvedId = $derived(id ?? `tooltip-${generatedId}`);
  let isEnabled = $derived(!disabled && Boolean(text));
  let isVisible = $derived(open && isEnabled);
  let variantClass = $derived(
    VARIANT_CLASSES[variant] ?? VARIANT_CLASSES[TOOLTIP_VARIANT.DEFAULT],
  );
  let positionClass = $derived(
    POSITION_CLASSES[position] ?? POSITION_CLASSES[TOOLTIP_POSITION.BOTTOM],
  );

  $effect(() => {
    if (!isEnabled && open) {
      open = false;
    }
  });

  $effect(() => {
    if (!isVisible) return;
    function handleWindowKeydown(event) {
      if (event.key === "Escape") {
        open = false;
      }
    }
    window.addEventListener("keydown", handleWindowKeydown);
    return () => {
      window.removeEventListener("keydown", handleWindowKeydown);
    };
  });

  function show() {
    if (!isEnabled) return;
    open = true;
  }

  function hide() {
    open = false;
  }

  function toggle() {
    if (!isEnabled) return;
    open = !open;
  }

  function handleFocusOut(event) {
    const next = event.relatedTarget;
    if (next instanceof Node && containerEl?.contains(next)) {
      return;
    }
    open = false;
  }
</script>

<span
  bind:this={containerEl}
  class="relative inline-flex items-center {className}"
  onmouseenter={show}
  onmouseleave={hide}
  onfocusin={show}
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
      id={resolvedId}
      role="tooltip"
      data-testid={tooltipTestId}
      data-variant={variant}
      data-position={position}
      class="absolute z-30 {positionClass}"
    >
      <div class="{PANEL_BASE_CLASSES} {variantClass}">
        {text}
      </div>
    </div>
  {/if}
</span>
