<script lang="ts">
  import {
    BaseEdge,
    EdgeLabel,
    getSmoothStepPath,
    type EdgeProps,
  } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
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
    [GRAPH_EVENT.NOT_MODIFIED]: BADGE_VARIANT.NEUTRAL,
  });

  let {
    id,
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

  let [path, labelX, labelY] = $derived(
    getSmoothStepPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
    }),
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
</script>

<BaseEdge {id} {path} {markerStart} {markerEnd} {interactionWidth} {style} />

{#if eventLabel}
  <EdgeLabel x={labelX} y={labelY} transparent>
    {#if prEventStep}
      <button
        type="button"
        data-testid="timeline-edge-label"
        data-edge-event={eventName}
        onclick={(e: MouseEvent) => {
          e.stopPropagation();
          ctx.onSelectStep?.(prEventStep);
        }}
        class="cursor-pointer rounded-ui-full focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
        title={prEventStep.title || eventLabel}
      >
        <Badge
          variant={badgeVariant}
          size={BADGE_SIZE.XS}
          class="border border-border-default/80 bg-surface-base shadow-sm"
        >
          {eventLabel}
        </Badge>
      </button>
    {:else}
      <Badge
        data-testid="timeline-edge-label"
        data-edge-event={eventName}
        variant={badgeVariant}
        size={BADGE_SIZE.XS}
        class="border border-border-default/80 bg-surface-base shadow-sm"
      >
        {eventLabel}
      </Badge>
    {/if}
  </EdgeLabel>
{/if}
