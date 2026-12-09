<script>
  let {
    viewBox = "0 0 20 20",
    class: className = "size-4",
    children,
    ...rest
  } = $props();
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
