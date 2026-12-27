<script module lang="ts">
  export const ALERT_VARIANT = Object.freeze({
    DANGER: "danger",
    WARNING: "warning",
    SUCCESS: "success",
    INFO: "info",
  } as const);

  export type AlertVariant = (typeof ALERT_VARIANT)[keyof typeof ALERT_VARIANT];

  export const ALERT_SIZE = Object.freeze({
    SM: "sm",
    MD: "md",
  } as const);

  export type AlertSize = (typeof ALERT_SIZE)[keyof typeof ALERT_SIZE];

  const BASE_CLASSES = "rounded-ui-lg border";

  const VARIANT_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [ALERT_VARIANT.DANGER]:
      "border-status-danger-border bg-status-danger-subtle text-status-danger-text",
    [ALERT_VARIANT.WARNING]:
      "border-status-warning-border bg-status-warning-subtle text-status-warning-text",
    [ALERT_VARIANT.SUCCESS]:
      "border-status-success-border bg-status-success-subtle text-status-success-text",
    [ALERT_VARIANT.INFO]:
      "border-accent-border bg-accent-subtle text-accent-hover",
  });

  const SIZE_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [ALERT_SIZE.SM]: "px-ui-3 py-ui-2 text-ui-xs",
    [ALERT_SIZE.MD]: "px-ui-4 py-ui-3 text-ui-sm",
  });
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    variant?: AlertVariant | (string & {});
    size?: AlertSize | (string & {});
    role?: string;
    class?: string;
    children?: Snippet;
    [key: string]: unknown;
  }

  let {
    variant = ALERT_VARIANT.DANGER,
    size = ALERT_SIZE.SM,
    role = "alert",
    class: className = "",
    children,
    ...rest
  }: Props = $props();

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
