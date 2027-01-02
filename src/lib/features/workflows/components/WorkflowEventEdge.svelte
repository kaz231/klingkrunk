<script lang="ts">
  import { BaseEdge, EdgeLabel, type EdgeProps } from "@xyflow/svelte";
  import { GRAPH_ACTION_VARIANT } from "$lib/shared/graph";
  import {
    ACTION_MENU_ALIGN,
    ACTION_MENU_ITEM_VARIANT,
    ActionMenu,
    type ActionMenuEntry,
  } from "$lib/ui";
  import { eventEdgeService } from "../edges/eventEdgeService.js";
  import type {
    WorkflowEdgeHandler,
    WorkflowEventEdgeData,
    WorkflowEventEdgeRecord,
  } from "../edges/shared.js";
  import { WORKFLOW_EDGE_TYPE } from "../nodes/shared.js";
  import { WORKFLOW_NODE_EVENT } from "../types.js";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";

  let {
    id,
    type,
    source,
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
  let edgeHandler = $derived.by(() => {
    const registry = ctx?.graphService?.getRegistry();
    const edgeType = type ?? WORKFLOW_EDGE_TYPE.EVENT;
    if (registry?.hasEdgeHandler(edgeType)) {
      return registry.getEdgeHandler(
        edgeType,
      ) as WorkflowEdgeHandler<WorkflowEventEdgeRecord>;
    }
    return eventEdgeService;
  });

  let highlight = $derived.by(() => {
    const resolved =
      ctx?.graphService && ctx?.graphInput
        ? ctx.graphService.resolveEdgeHighlight(
            ctx.graphInput,
            id,
            {
              selectedId: ctx.selectedElementId,
              hoveredNodeIds: ctx.hoveredNodeIds,
              hoveredEdgeIds: ctx.hoveredEdgeIds,
            },
            ctx.handlerContext,
          )
        : null;
    if (resolved?.ok) return resolved.value;
    return edgeHandler.getHighlightState(
      {
        edgeId: id,
        sourceId: source,
        targetId: target,
        selectedId: ctx?.selectedElementId,
        hoveredNodeIds: ctx?.hoveredNodeIds,
        hoveredEdgeIds: ctx?.hoveredEdgeIds,
        data,
      },
      ctx?.handlerContext ?? {},
    );
  });

  let routed = $derived(
    edgeHandler.routePath(
      {
        edgeId: id,
        sourceX,
        sourceY,
        targetX,
        targetY,
        sourcePosition,
        targetPosition,
        data,
        routedPath: ctx?.routedEdgePaths?.get(id),
      },
      ctx?.handlerContext ?? {},
    ),
  );
  let path = $derived(routed.path);
  let labelX = $derived(routed.labelX);
  let labelY = $derived(routed.labelY);

  let eventLabel = $derived(data ? edgeHandler.getEventLabel(data) : "");
  let displayLabel = $derived(data ? edgeHandler.formatLabel(data) : "");

  let menuItems = $derived<ActionMenuEntry[]>(
    data
      ? edgeHandler
          .getActions(data, ctx?.handlerContext ?? {})
          .map((action) => ({
            id: action.id,
            label: action.label,
            variant:
              action.variant === GRAPH_ACTION_VARIANT.DANGER
                ? ACTION_MENU_ITEM_VARIANT.DANGER
                : ACTION_MENU_ITEM_VARIANT.DEFAULT,
            testId: action.testId,
            onSelect: () => action.execute(data, ctx?.handlerContext ?? {}),
          }))
      : [],
  );

  let pillClass = $derived.by(() => {
    if (highlight.isHighlighted) {
      return "border-accent-primary bg-surface-elevated text-text-strong ring-1 ring-accent-primary/40";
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
      case WORKFLOW_NODE_EVENT.PR_READY_FOR_REVIEW:
        return "border-accent-info-border bg-surface-base text-accent-info-text";
      default:
        return "border-border-default bg-surface-base text-text-secondary";
    }
  });
</script>

<g
  data-testid="workflow-edge-path"
  data-edge-id={id}
  data-edge-source={source}
  data-edge-target={target}
  data-edge-highlighted={highlight.isHighlighted ? "true" : undefined}
  data-edge-selected={highlight.isSelected ? "true" : undefined}
  data-edge-incoming={highlight.isIncoming ? "true" : undefined}
  data-edge-hovered={highlight.isHovered ? "true" : undefined}
>
  <BaseEdge {id} {path} {markerEnd} />
</g>

{#if data}
  <EdgeLabel x={labelX} y={labelY} transparent>
    <span
      role="presentation"
      class="inline-flex"
      data-edge-label-id={id}
      onpointerenter={() => ctx?.enterEdgeLabel?.(id)}
      onpointerleave={() => ctx?.leaveEdgeLabel?.(id)}
    >
      <ActionMenu
        items={menuItems}
        label="Actions for {eventLabel} edge"
        triggerTitle="{eventLabel} edge actions"
        align={ACTION_MENU_ALIGN.LEFT}
        floating={true}
        triggerBare={true}
        stopPropagation={true}
        triggerTestId="workflow-edge-label"
        menuTestId="workflow-edge-context-menu"
        triggerAttributes={{
          "data-edge-source": data.sourceNodeKey,
          "data-edge-event": data.event,
          "data-edge-target": data.targetNodeKey,
          "data-loop-back": data.isLoopBack ? "true" : undefined,
          "data-exit-edge": data.isExit ? "true" : undefined,
          "data-edge-highlighted": highlight.isHighlighted ? "true" : undefined,
          "data-edge-selected": highlight.isSelected ? "true" : undefined,
          "data-edge-incoming": highlight.isIncoming ? "true" : undefined,
          "data-edge-hovered": highlight.isHovered ? "true" : undefined,
        }}
        onTriggerClick={() => ctx?.selectElement?.(id)}
        triggerClass="rounded-ui-full border px-ui-2 py-0.5 font-ui-mono text-2xs font-semibold shadow-sm hover:border-accent-hover hover:text-text-strong aria-expanded:border-accent-primary aria-expanded:bg-surface-elevated aria-expanded:text-text-strong aria-expanded:ring-1 aria-expanded:ring-accent-primary/40 {pillClass}"
      >
        {#snippet triggerContent()}
          {displayLabel}
        {/snippet}
      </ActionMenu>
    </span>
  </EdgeLabel>
{/if}

<style>
  g[data-edge-highlighted="true"] :global(.svelte-flow__edge-path) {
    --xy-edge-stroke: var(--ui-accent-primary);
    --xy-edge-stroke-width: 2.5;
  }
</style>
