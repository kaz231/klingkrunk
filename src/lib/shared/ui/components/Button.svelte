<script module lang="ts">
  export const BUTTON_VARIANT = Object.freeze({
    PRIMARY: "primary",
    SECONDARY: "secondary",
    SUBTLE: "subtle",
    SUCCESS: "success",
    WARNING: "warning",
    DANGER: "danger",
    GHOST: "ghost",
    HIGHLIGHT: "highlight",
    HIGHLIGHT_SUBTLE: "highlight_subtle",
  } as const);

  export type ButtonVariant =
    (typeof BUTTON_VARIANT)[keyof typeof BUTTON_VARIANT];

  export const BUTTON_SIZE = Object.freeze({
    SM: "sm",
    MD: "md",
    ICON: "icon",
    ICON_SM: "icon_sm",
  } as const);

  export type ButtonSize = (typeof BUTTON_SIZE)[keyof typeof BUTTON_SIZE];

  const BASE_CLASSES =
    "inline-flex cursor-pointer items-center justify-center rounded-ui-md transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50";

  const VARIANT_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [BUTTON_VARIANT.PRIMARY]:
      "bg-accent-primary font-semibold text-text-inverse hover:bg-accent-hover",
    [BUTTON_VARIANT.SECONDARY]:
      "border border-border-default bg-surface-elevated font-medium text-text-primary hover:bg-surface-hover",
    [BUTTON_VARIANT.SUBTLE]:
      "border border-accent-border bg-accent-subtle font-medium text-accent-hover hover:bg-accent-primary/20",
    [BUTTON_VARIANT.SUCCESS]:
      "bg-status-success font-semibold text-text-inverse hover:bg-status-success-hover",
    [BUTTON_VARIANT.WARNING]:
      "bg-status-warning font-semibold text-text-inverse hover:bg-status-warning-hover",
    [BUTTON_VARIANT.DANGER]:
      "border border-status-danger-border bg-status-danger-subtle font-medium text-status-danger-text hover:bg-status-danger/20",
    [BUTTON_VARIANT.GHOST]:
      "text-text-muted hover:bg-surface-elevated hover:text-text-strong",
    [BUTTON_VARIANT.HIGHLIGHT]:
      "bg-accent-secondary font-semibold text-text-strong hover:bg-accent-secondary-hover active:bg-accent-secondary-active",
    [BUTTON_VARIANT.HIGHLIGHT_SUBTLE]:
      "border border-accent-secondary-border bg-accent-secondary-subtle font-medium text-accent-secondary-text hover:bg-accent-secondary/25",
  });

  const SIZE_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [BUTTON_SIZE.SM]: "gap-ui-1-5 px-ui-3 py-ui-1-5 text-ui-xs",
    [BUTTON_SIZE.MD]: "gap-ui-2 px-ui-4 py-ui-2 text-ui-sm",
    [BUTTON_SIZE.ICON]: "h-ui-7 w-ui-7",
    [BUTTON_SIZE.ICON_SM]: "h-ui-5 w-ui-5",
  });
</script>

<script lang="ts">
  import type { Snippet } from "svelte";

  interface Props {
    type?: "button" | "submit" | "reset";
    variant?: ButtonVariant | (string & {});
    size?: ButtonSize | (string & {});
    disabled?: boolean;
    class?: string;
    children?: Snippet;
    [key: string]: unknown;
  }

  let {
    type = "button",
    variant = BUTTON_VARIANT.SECONDARY,
    size = BUTTON_SIZE.SM,
    disabled = false,
    class: className = "",
    children,
    ...rest
  }: Props = $props();

  let variantClass = $derived(
    VARIANT_CLASSES[variant] ?? VARIANT_CLASSES[BUTTON_VARIANT.SECONDARY],
  );
  let sizeClass = $derived(SIZE_CLASSES[size] ?? SIZE_CLASSES[BUTTON_SIZE.SM]);
</script>

<button
  {type}
  {disabled}
  data-variant={variant}
  data-size={size}
  class="{BASE_CLASSES} {variantClass} {sizeClass} {className}"
  {...rest}
>
  {@render children?.()}
</button>
