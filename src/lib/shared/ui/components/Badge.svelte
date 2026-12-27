<script module lang="ts">
  export const BADGE_VARIANT = Object.freeze({
    NEUTRAL: "neutral",
    ACCENT: "accent",
    SUCCESS: "success",
    WARNING: "warning",
    DANGER: "danger",
    HIGHLIGHT: "highlight",
    NOTIFY: "notify",
    INFO: "info",
  } as const);

  export type BadgeVariant = (typeof BADGE_VARIANT)[keyof typeof BADGE_VARIANT];

  export const BADGE_SIZE = Object.freeze({
    XS: "xs",
    SM: "sm",
  } as const);

  export type BadgeSize = (typeof BADGE_SIZE)[keyof typeof BADGE_SIZE];

  const BASE_CLASSES = "inline-flex items-center font-semibold";
  const LINK_CLASSES =
    "transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none";

  const VARIANT_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [BADGE_VARIANT.NEUTRAL]: "bg-surface-elevated text-text-secondary",
    [BADGE_VARIANT.ACCENT]: "bg-accent-subtle text-accent-hover",
    [BADGE_VARIANT.SUCCESS]:
      "border border-status-success-border bg-status-success-subtle text-status-success-text",
    [BADGE_VARIANT.WARNING]:
      "border border-status-warning-border bg-status-warning-subtle text-status-warning-text",
    [BADGE_VARIANT.DANGER]:
      "border border-status-danger-border bg-status-danger-subtle text-status-danger-text",
    [BADGE_VARIANT.HIGHLIGHT]:
      "border border-accent-secondary-border bg-accent-secondary-subtle text-accent-secondary-text",
    [BADGE_VARIANT.NOTIFY]:
      "border border-accent-notify-border bg-accent-notify-subtle text-accent-notify-text",
    [BADGE_VARIANT.INFO]:
      "border border-accent-info-border bg-accent-info-subtle text-accent-info-text",
  });

  const SIZE_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [BADGE_SIZE.XS]: "rounded-ui-sm px-ui-1-5 py-0.5 text-2xs",
    [BADGE_SIZE.SM]: "rounded-ui-full px-ui-2 py-0.5 text-caption font-medium",
  });
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    variant?: BadgeVariant | (string & {});
    size?: BadgeSize | (string & {});
    href?: string;
    class?: string;
    children?: Snippet;
    [key: string]: unknown;
  }

  let {
    variant = BADGE_VARIANT.NEUTRAL,
    size = BADGE_SIZE.SM,
    href = undefined,
    class: className = "",
    children,
    ...rest
  }: Props = $props();

  let variantClass = $derived(
    VARIANT_CLASSES[variant] ?? VARIANT_CLASSES[BADGE_VARIANT.NEUTRAL],
  );
  let sizeClass = $derived(SIZE_CLASSES[size] ?? SIZE_CLASSES[BADGE_SIZE.SM]);
</script>

{#if href}
  <a
    {href}
    data-variant={variant}
    data-size={size}
    class="{BASE_CLASSES} {LINK_CLASSES} {variantClass} {sizeClass} {className}"
    {...rest}
  >
    {@render children?.()}
  </a>
{:else}
  <span
    data-variant={variant}
    data-size={size}
    class="{BASE_CLASSES} {variantClass} {sizeClass} {className}"
    {...rest}
  >
    {@render children?.()}
  </span>
{/if}
