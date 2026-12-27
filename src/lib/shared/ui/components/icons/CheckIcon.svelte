<script lang="ts">
  import SvgIcon, { type IconProps } from "./SvgIcon.svelte";

  let { class: className = "size-4", ...rest }: IconProps = $props();
</script>

<SvgIcon class={className} {...rest}>
  <path
    fill-rule="evenodd"
    d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
    clip-rule="evenodd"
  />
</SvgIcon>
