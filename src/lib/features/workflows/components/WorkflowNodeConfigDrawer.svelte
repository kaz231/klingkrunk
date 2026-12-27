<script lang="ts">
  import type { Snippet } from "svelte";
  import { SideDrawer } from "$lib/ui";

  interface Props {
    open?: boolean;
    title?: Snippet | string;
    ariaLabel?: string;
    closeAriaLabel?: string;
    defaultWidthRem?: number;
    minWidthRem?: number;
    maxWidthRem?: number;
    onClose?: (() => void) | undefined;
    children?: Snippet | undefined;
    [key: string]: unknown;
  }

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
  }: Props = $props();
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
