<script lang="ts">
  import { ACTION_MENU_ALIGN, ActionMenu } from "$lib/ui";
  import type { WorkflowGraphNodeType, WorkflowNodeEvent } from "../types.js";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import { buildNodeEventMenuItems } from "../workflowGraph.js";

  interface Props {
    nodeKey: string;
    nodeType: WorkflowGraphNodeType;
    nodeTitle: string;
    triggerTestId: string;
    menuTestId?: string;
  }

  let {
    nodeKey,
    nodeType,
    nodeTitle,
    triggerTestId,
    menuTestId = "workflow-node-event-menu",
  }: Props = $props();

  const ctx = getWorkflowFlowContext();

  function handleSelectEvent(event: WorkflowNodeEvent): void {
    ctx?.onOpenAddDialog?.({ sourceNodeKey: nodeKey, defaultEvent: event });
  }

  let items = $derived(buildNodeEventMenuItems(nodeType, handleSelectEvent));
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
