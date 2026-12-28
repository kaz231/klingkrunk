<script lang="ts">
  import {
    BaseEdge,
    EdgeLabel,
    getSmoothStepPath,
    type EdgeProps,
  } from "@xyflow/svelte";
  import { WORKFLOW_NODE_EVENT } from "../types.js";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import type { WorkflowEventEdgeData } from "../workflowGraph.js";

  let {
    id,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    markerEnd,
    data,
  }: EdgeProps & { data?: WorkflowEventEdgeData } = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedNodeId === id);

  let [path, labelX, labelY] = $derived.by(() => {
    if (data?.isLoopBack) {
      const rightX = Math.max(sourceX, targetX) + 42;
      const loopPath = `M ${sourceX} ${sourceY} L ${rightX - 12} ${sourceY} Q ${rightX} ${sourceY} ${rightX} ${sourceY - 12} L ${rightX} ${targetY + 12} Q ${rightX} ${targetY} ${rightX - 12} ${targetY} L ${targetX} ${targetY}`;
      return [loopPath, rightX, (sourceY + targetY) / 2] as const;
    }

    const parallelCount = data?.parallelCount ?? 1;
    const parallelIndex = data?.parallelIndex ?? 0;
    const offsetX =
      parallelCount > 1 ? (parallelIndex - (parallelCount - 1) / 2) * 32 : 0;
    const [p, lx, ly] = getSmoothStepPath({
      sourceX: sourceX + offsetX * 0.25,
      sourceY,
      sourcePosition,
      targetX: targetX + offsetX * 0.25,
      targetY,
      targetPosition,
      borderRadius: 12,
    });
    return [p, lx + offsetX, ly] as const;
  });

  let pillClass = $derived.by(() => {
    if (isSelected) {
      return "border-accent-primary bg-accent-subtle text-text-strong ring-1 ring-accent-primary/40";
    }
    if (data && !data.isValid) {
      return "border-status-danger-border bg-status-danger-subtle text-status-danger-text";
    }
    if (data?.isLoopBack) {
      return "border-accent-secondary-border bg-accent-secondary-subtle text-accent-secondary-text";
    }
    switch (data?.event) {
      case WORKFLOW_NODE_EVENT.FAILED:
      case WORKFLOW_NODE_EVENT.PR_ACTION_FAILED:
        return "border-status-danger-border bg-surface-base text-status-danger-text";
      case WORKFLOW_NODE_EVENT.CODE_MODIFIED:
      case WORKFLOW_NODE_EVENT.MERGED:
        return "border-status-success-border bg-surface-base text-status-success-text";
      case WORKFLOW_NODE_EVENT.NOT_MODIFIED:
      case WORKFLOW_NODE_EVENT.PR_CONFLICT:
        return "border-status-warning-border bg-surface-base text-status-warning-text";
      case WORKFLOW_NODE_EVENT.CODE_REVIEW_ASSIGNED:
        return "border-accent-info-border bg-surface-base text-accent-info-text";
      default:
        return "border-border-default bg-surface-base text-text-secondary";
    }
  });
</script>

<BaseEdge {id} {path} {markerEnd} />

{#if data}
  <EdgeLabel x={labelX} y={labelY} transparent>
    <button
      type="button"
      data-testid="workflow-edge-label"
      data-edge-source={data.sourceNodeKey}
      data-edge-event={data.event}
      data-edge-target={data.targetNodeKey}
      data-loop-back={data.isLoopBack ? "true" : undefined}
      data-exit-edge={data.isExit ? "true" : undefined}
      onclick={() => ctx?.onSelectNode?.(id)}
      class="cursor-pointer rounded-ui-full border px-ui-2 py-0.5 font-ui-mono text-2xs font-semibold shadow-sm transition hover:border-accent-hover hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {pillClass}"
    >
      {#if data.isLoopBack}
        ↺ {data.event}
      {:else if data.isExit}
        ↪ {data.event}
      {:else}
        {data.event}
      {/if}
    </button>
  </EdgeLabel>
{/if}
