<script lang="ts">
  import SvgIcon, { type IconProps } from "./SvgIcon.svelte";

  let { class: className = "size-4", ...rest }: IconProps = $props();
</script>

<SvgIcon class={className} {...rest}>
  <path
    fill-rule="evenodd"
    d="M6 2a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7.414A2 2 0 0 0 15.414 6L12 2.586A2 2 0 0 0 10.586 2H6Zm1 8a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2H7Zm0-3a1 1 0 0 0 0 2h3a1 1 0 1 0 0-2H7Zm0 6a1 1 0 1 0 0 2h4a1 1 0 1 0 0-2H7Z"
    clip-rule="evenodd"
  />
</SvgIcon>
