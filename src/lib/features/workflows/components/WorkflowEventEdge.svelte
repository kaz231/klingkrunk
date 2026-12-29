<script lang="ts">
  import { BaseEdge, EdgeLabel, type EdgeProps } from "@xyflow/svelte";
  import { WORKFLOW_NODE_EVENT } from "../types.js";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import type { WorkflowEventEdgeData } from "../workflowGraph.js";
  import { resolveWorkflowEdgeHighlight } from "./workflowEdgeHighlight.js";
  import { computeWorkflowEdgePath } from "./workflowEdgePath.js";

  let {
    id,
    target,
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
  let highlight = $derived(
    resolveWorkflowEdgeHighlight({
      edgeId: id,
      targetId: target,
      selectedNodeId: ctx?.selectedNodeId,
    }),
  );

  let routed = $derived(
    computeWorkflowEdgePath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      data,
    }),
  );
  let path = $derived(routed.path);
  let labelX = $derived(routed.labelX);
  let labelY = $derived(routed.labelY);

  let pillClass = $derived.by(() => {
    if (highlight.isHighlighted) {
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

<g
  data-testid="workflow-edge-path"
  data-edge-id={id}
  data-edge-target={target}
  data-edge-highlighted={highlight.isHighlighted ? "true" : undefined}
  data-edge-selected={highlight.isSelected ? "true" : undefined}
  data-edge-incoming={highlight.isIncoming ? "true" : undefined}
>
  <BaseEdge {id} {path} {markerEnd} />
</g>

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
      data-edge-highlighted={highlight.isHighlighted ? "true" : undefined}
      data-edge-selected={highlight.isSelected ? "true" : undefined}
      data-edge-incoming={highlight.isIncoming ? "true" : undefined}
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

<style>
  g[data-edge-highlighted="true"] :global(.svelte-flow__edge-path) {
    --xy-edge-stroke: var(--ui-accent-primary);
    --xy-edge-stroke-width: 2.5;
  }
</style>
