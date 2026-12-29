<script lang="ts">
  import { ACTION_MENU_ALIGN, ActionMenu, type ActionMenuEntry } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";

  interface Props {
    nodeId: string;
    nodeTitle: string;
    triggerTestId: string;
    menuTestId?: string;
  }

  let {
    nodeId,
    nodeTitle,
    triggerTestId,
    menuTestId = "workflow-node-event-menu",
  }: Props = $props();

  const ctx = getWorkflowFlowContext();

  let items = $derived.by<ActionMenuEntry[]>(() => {
    if (!ctx?.graphService || !ctx?.graphInput) return [];
    const result = ctx.graphService.resolveAddOptions(
      ctx.graphInput,
      nodeId,
      {},
      ctx.handlerContext,
    );
    if (!result.ok) return [];
    return result.value.allowedTriggers.map((trigger) => ({
      id: trigger.id,
      label: trigger.label,
      testId: `workflow-event-menu-item-${trigger.id}`,
      onSelect: () => ctx.openAddOptions?.(nodeId, trigger.id),
    }));
  });
</script>

<ActionMenu
  {items}
  label="Add outgoing branch from {nodeTitle}"
  triggerTitle="Add outgoing branch"
  align={ACTION_MENU_ALIGN.RIGHT}
  floating={true}
  triggerBare={true}
  stopPropagation={true}
  {triggerTestId}
  {menuTestId}
  triggerClass="size-ui-6 justify-center rounded-ui-full border border-dashed border-accent-border bg-surface-canvas text-ui-xs font-semibold text-accent-hover opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 hover:border-accent-hover hover:bg-accent-subtle hover:text-text-strong focus-visible:opacity-100 aria-expanded:opacity-100"
>
  {#snippet triggerContent()}
    +
  {/snippet}
</ActionMenu>
