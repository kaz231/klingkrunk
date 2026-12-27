<script lang="ts">
  import SvgIcon, { type IconProps } from "./SvgIcon.svelte";

  let { class: className = "size-4", ...rest }: IconProps = $props();
</script>

<SvgIcon viewBox="0 0 24 24" class={className} {...rest}>
  <path
    d="M12 2.5C13.6 2.5 14.9 3.6 15.8 5.6L21.3 18.2C21.9 19.6 20.6 21.1 19.1 20.6C17.2 20 15.6 18.5 14.3 16.5C13.3 15 12.6 14.3 12 14.3C11.4 14.3 10.7 15 9.7 16.5C8.4 18.5 6.8 20 4.9 20.6C3.4 21.1 2.1 19.6 2.7 18.2L8.2 5.6C9.1 3.6 10.4 2.5 12 2.5Z"
  />
</SvgIcon>
