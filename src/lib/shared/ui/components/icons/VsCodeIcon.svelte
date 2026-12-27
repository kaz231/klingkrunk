<script lang="ts">
  import SvgIcon, { type IconProps } from "./SvgIcon.svelte";

  let { class: className = "size-4", ...rest }: IconProps = $props();
</script>

<SvgIcon viewBox="0 0 24 24" class={className} {...rest}>
  <path
    fill-rule="evenodd"
    d="M17.5 2 22 4.2v15.6L17.5 22l-8.3-8.3-5.4 4.1-1.8-1L7.1 12 2 7.2l1.8-1 5.4 4.1L17.5 2Zm0 5.2L11.8 12l5.7 4.8V7.2Z"
    clip-rule="evenodd"
  />
</SvgIcon>
