<script module>
  export const ALERT_VARIANT = Object.freeze({
    DANGER: "danger",
    WARNING: "warning",
    SUCCESS: "success",
    INFO: "info",
  });

  export const ALERT_SIZE = Object.freeze({
    SM: "sm",
    MD: "md",
  });

  const BASE_CLASSES = "rounded-ui-lg border";

  const VARIANT_CLASSES = Object.freeze({
    [ALERT_VARIANT.DANGER]:
      "border-status-danger-border bg-status-danger-subtle text-status-danger-text",
    [ALERT_VARIANT.WARNING]:
      "border-status-warning-border bg-status-warning-subtle text-status-warning-text",
    [ALERT_VARIANT.SUCCESS]:
      "border-status-success-border bg-status-success-subtle text-status-success-text",
    [ALERT_VARIANT.INFO]:
      "border-accent-border bg-accent-subtle text-accent-hover",
  });

  const SIZE_CLASSES = Object.freeze({
    [ALERT_SIZE.SM]: "px-ui-3 py-ui-2 text-ui-xs",
    [ALERT_SIZE.MD]: "px-ui-4 py-ui-3 text-ui-sm",
  });
</script>

<script>
  let {
    variant = ALERT_VARIANT.DANGER,
    size = ALERT_SIZE.SM,
    role = "alert",
    class: className = "",
    children,
    ...rest
  } = $props();

  let variantClass = $derived(
    VARIANT_CLASSES[variant] ?? VARIANT_CLASSES[ALERT_VARIANT.DANGER],
  );
  let sizeClass = $derived(SIZE_CLASSES[size] ?? SIZE_CLASSES[ALERT_SIZE.SM]);
</script>

<div
  {role}
  data-variant={variant}
  data-size={size}
  class="{BASE_CLASSES} {variantClass} {sizeClass} {className}"
  {...rest}
>
  {@render children?.()}
</div>
