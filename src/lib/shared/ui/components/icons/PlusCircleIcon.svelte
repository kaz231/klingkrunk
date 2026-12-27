<script lang="ts">
  import SvgIcon, { type IconProps } from "./SvgIcon.svelte";

  let { class: className = "size-4", ...rest }: IconProps = $props();
</script>

<SvgIcon
  viewBox="0 0 16 16"
  fill="none"
  stroke="currentColor"
  stroke-width="1.5"
  class={className}
  {...rest}
>
  <circle cx="8" cy="8" r="5.5" />
  <path d="M8 5.5v5M5.5 8h5" stroke-linecap="round" />
</SvgIcon>
