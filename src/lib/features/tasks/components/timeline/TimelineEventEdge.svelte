<script lang="ts">
  import { BaseEdge, EdgeLabel, type EdgeProps } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import {
    TIMELINE_EDGE_TYPE,
    TIMELINE_FLOW_LAYOUT,
    timelineEventEdgeHandler,
    type TimelineEventEdgeData,
    type TimelineGraphContext,
  } from "../../graph/index.js";
  import { GRAPH_EVENT, type TimelineStepLike } from "../../timeline.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";

  const EVENT_BADGE_VARIANTS: Readonly<Record<string, string>> = Object.freeze({
    [GRAPH_EVENT.COMPLETED]: BADGE_VARIANT.SUCCESS,
    [GRAPH_EVENT.MERGED]: BADGE_VARIANT.SUCCESS,
    [GRAPH_EVENT.FAILED]: BADGE_VARIANT.DANGER,
    [GRAPH_EVENT.PR_ACTION_FAILED]: BADGE_VARIANT.DANGER,
    [GRAPH_EVENT.PR_CONFLICT]: BADGE_VARIANT.WARNING,
    [GRAPH_EVENT.CODE_MODIFIED]: BADGE_VARIANT.INFO,
    [GRAPH_EVENT.CODE_REVIEW_ASSIGNED]: BADGE_VARIANT.ACCENT,
    [GRAPH_EVENT.PR_READY_FOR_REVIEW]: BADGE_VARIANT.INFO,
    [GRAPH_EVENT.NOT_MODIFIED]: BADGE_VARIANT.NEUTRAL,
  });

  let {
    id,
    type,
    source,
    target,
    interactionWidth,
    label,
    style,
    markerEnd,
    markerStart,
    sourcePosition,
    sourceX,
    sourceY,
    targetPosition,
    targetX,
    targetY,
    data,
  }: EdgeProps = $props();

  const ctx = getTimelineFlowContext();

  let edgeHandler = $derived.by(() => {
    const registry = ctx.graphService?.getRegistry();
    const edgeType = type ?? TIMELINE_EDGE_TYPE.EVENT;
    if (registry?.hasEdgeHandler(edgeType)) {
      return registry.getEdgeHandler(edgeType);
    }
    return timelineEventEdgeHandler;
  });

  let graphContext = $derived<TimelineGraphContext>({
    layout: ctx.layoutConfig ?? TIMELINE_FLOW_LAYOUT,
    task: ctx.task,
    selectedStepKey: ctx.selectedStepKey,
    isTaskSelected: ctx.isTaskSelected,
  });

  let { path, labelX, labelY } = $derived(
    edgeHandler.routePath(
      {
        edgeId: id,
        sourceX,
        sourceY,
        targetX,
        targetY,
        sourcePosition,
        targetPosition,
        data: data as TimelineEventEdgeData | undefined,
        routedPath: ctx.routedEdgePaths?.get(id),
      },
      graphContext,
    ),
  );

  let eventName = $derived(typeof data?.event === "string" ? data.event : "");
  let eventLabel = $derived(
    typeof data?.eventLabel === "string" && data.eventLabel
      ? data.eventLabel
      : typeof label === "string"
        ? label
        : "",
  );
  let badgeVariant = $derived(
    EVENT_BADGE_VARIANTS[eventName] ?? BADGE_VARIANT.NEUTRAL,
  );
  let prEventStep = $derived(
    (data?.prEventStep as TimelineStepLike | null | undefined) ?? null,
  );

  let highlightState = $derived(
    ctx.edgeHighlights?.get(id) ??
      edgeHandler.getHighlightState(
        {
          edgeId: id,
          sourceId: source,
          targetId: target,
          hoveredNodeIds: ctx.hoveredNodeIds,
          hoveredEdgeIds: ctx.hoveredEdgeIds,
          data: data as TimelineEventEdgeData | undefined,
        },
        graphContext,
      ),
  );
  let isHovered = $derived(highlightState.isHovered);
  let isHighlighted = $derived(highlightState.isHighlighted);
  let isLabelVisible = $derived(Boolean(eventLabel) && isHighlighted);
  let resolvedBadgeVariant = $derived(
    isHighlighted ? BADGE_VARIANT.ACCENT : badgeVariant,
  );
  let badgeClass = $derived(
    isHighlighted
      ? "border border-accent-primary shadow-sm ring-1 ring-accent-primary/40"
      : "border border-border-default/80 bg-surface-base shadow-sm",
  );
</script>

<g
  data-testid="timeline-edge-path"
  data-edge-id={id}
  data-edge-source={source}
  data-edge-target={target}
  data-edge-event={eventName || undefined}
  data-edge-highlighted={isHighlighted ? "true" : undefined}
  data-edge-hovered={isHovered ? "true" : undefined}
>
  <BaseEdge {id} {path} {markerStart} {markerEnd} {interactionWidth} {style} />
</g>

{#if isLabelVisible}
  <EdgeLabel x={labelX} y={labelY} transparent>
    <span
      role="presentation"
      class="inline-flex rounded-ui-sm bg-surface-base"
      data-edge-label-id={id}
      onpointerenter={() => ctx.onEdgeLabelPointerEnter?.(id)}
      onpointerleave={() => ctx.onEdgeLabelPointerLeave?.(id)}
    >
      {#if prEventStep}
        <button
          type="button"
          data-testid="timeline-edge-label"
          data-edge-event={eventName}
          data-edge-source={source}
          data-edge-target={target}
          data-edge-highlighted={isHighlighted ? "true" : undefined}
          data-edge-hovered={isHovered ? "true" : undefined}
          onclick={(e: MouseEvent) => {
            e.stopPropagation();
            ctx.onSelectStep?.(prEventStep);
          }}
          class="inline-flex cursor-pointer rounded-ui-full focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
          title={prEventStep.title || eventLabel}
        >
          <Badge
            variant={resolvedBadgeVariant}
            size={BADGE_SIZE.XS}
            class={badgeClass}
          >
            {eventLabel}
          </Badge>
        </button>
      {:else}
        <Badge
          data-testid="timeline-edge-label"
          data-edge-event={eventName}
          data-edge-source={source}
          data-edge-target={target}
          data-edge-highlighted={isHighlighted ? "true" : undefined}
          data-edge-hovered={isHovered ? "true" : undefined}
          variant={resolvedBadgeVariant}
          size={BADGE_SIZE.XS}
          class={badgeClass}
        >
          {eventLabel}
        </Badge>
      {/if}
    </span>
  </EdgeLabel>
{/if}

<style>
  g[data-edge-highlighted="true"] :global(.svelte-flow__edge-path) {
    --xy-edge-stroke: var(--ui-accent-primary);
    --xy-edge-stroke-width: 2.5;
  }
</style>
