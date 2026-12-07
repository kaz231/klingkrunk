<script>
  import { SideDrawer } from "$lib/ui";

  let {
    open = false,
    title = undefined,
    ariaLabel = "Node configuration",
    closeAriaLabel = "Close configuration drawer",
    defaultWidthRem = 28,
    minWidthRem = 22,
    maxWidthRem = 44,
    onClose = undefined,
    children = undefined,
    ...restProps
  } = $props();
</script>

<SideDrawer
  {open}
  {title}
  {ariaLabel}
  {closeAriaLabel}
  {defaultWidthRem}
  {minWidthRem}
  {maxWidthRem}
  {onClose}
  data-testid="workflow-config-drawer"
  {...restProps}
>
  <div class="min-h-0 flex-1 overflow-y-auto p-ui-5">
    {@render children?.()}
  </div>
</SideDrawer>
