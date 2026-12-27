<script module lang="ts">
  import type { Snippet } from "svelte";

  export interface IconProps {
    class?: string;
    [key: string]: unknown;
  }

  export interface SvgIconProps extends IconProps {
    viewBox?: string | null;
    children?: Snippet;
  }
</script>

<script lang="ts">
  let {
    viewBox = "0 0 20 20",
    class: className = "size-4",
    children,
    ...rest
  }: SvgIconProps = $props();
</script>

<svg
  {viewBox}
  fill="currentColor"
  aria-hidden="true"
  class={className}
  {...rest}
>
  {@render children?.()}
</svg>
