<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import {
    WORKFLOW_ADD_ORIENTATION,
    WORKFLOW_HANDLE,
    type AddNodeData,
  } from "../workflowGraph.js";

  interface Props {
    data: AddNodeData;
  }

  let { data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isHorizontal = $derived(
    data.orientation === WORKFLOW_ADD_ORIENTATION.HORIZONTAL,
  );
</script>

<div class="relative flex size-10 items-center justify-center">
  <Handle
    type="target"
    position={isHorizontal ? Position.Left : Position.Top}
    id={isHorizontal ? WORKFLOW_HANDLE.LEFT : WORKFLOW_HANDLE.TOP}
    isConnectable={false}
    class="pointer-events-none size-ui-1-5 border-border-default bg-surface-canvas"
  />

  <button
    type="button"
    data-testid={data.testId}
    data-step-local-key={data.stepLocalKey ?? undefined}
    data-step-index={data.stepIndex ?? undefined}
    aria-label={data.ariaLabel}
    title={data.ariaLabel}
    onclick={() => ctx?.onOpenAddDialog?.(data.target)}
    class="flex size-10 cursor-pointer items-center justify-center rounded-ui-full border border-dashed border-accent-border bg-surface-base text-ui-base font-semibold text-accent-hover shadow-sm transition hover:border-accent-hover hover:bg-accent-subtle hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
  >
    <span aria-hidden="true">+</span>
  </button>
</div>
