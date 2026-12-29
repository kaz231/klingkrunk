<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import {
    getAllowedEventsForNodeType,
    getWorkflowEventLabel,
    supportsNodeEvent,
  } from "../stepSchema.js";
  import {
    WORKFLOW_GRAPH_NODE_TYPE,
    type WorkflowGraphEdgeDraft,
    type WorkflowGraphNodeDraft,
    type WorkflowNodeEvent,
  } from "../types.js";
  import { getGraphNodeDisplayTitle } from "../nodes/displayTitle.js";

  interface Props {
    edge: WorkflowGraphEdgeDraft;
    nodes?: readonly WorkflowGraphNodeDraft[];
    onUpdateEdge?: (
      patch: Partial<Pick<WorkflowGraphEdgeDraft, "event" | "targetNodeKey">>,
    ) => void;
    onRemoveEdge?: () => void;
  }

  let { edge, nodes = [], onUpdateEdge, onRemoveEdge }: Props = $props();

  let sourceNode = $derived(
    nodes.find((n) => n.nodeKey === edge.sourceNodeKey) ?? null,
  );
  let allowedEvents = $derived(
    sourceNode ? getAllowedEventsForNodeType(sourceNode.nodeType) : [],
  );
  let eventValid = $derived(
    sourceNode ? supportsNodeEvent(sourceNode.nodeType, edge.event) : false,
  );
  let targetOptions = $derived(
    nodes.filter((n) => n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START),
  );
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge
      variant={eventValid ? BADGE_VARIANT.ACCENT : BADGE_VARIANT.DANGER}
      size={BADGE_SIZE.SM}
    >
      {eventValid ? "Event Transition" : "Invalid Event"}
    </Badge>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.SM}
      data-testid="remove-edge-button"
      onclick={() => onRemoveEdge?.()}
    >
      Remove Edge
    </Button>
  </div>

  <div class="text-ui-xs text-text-muted">
    From:
    <span class="font-semibold text-text-primary">
      {sourceNode ? getGraphNodeDisplayTitle(sourceNode) : edge.sourceNodeKey}
    </span>
  </div>

  <div>
    <label
      for="edge-event-{edge.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Triggering Event
    </label>
    <select
      id="edge-event-{edge.localKey}"
      data-testid="edge-event-select"
      value={edge.event}
      onchange={(e) =>
        onUpdateEdge?.({ event: e.currentTarget.value as WorkflowNodeEvent })}
      class="mt-ui-1-5 w-full rounded-ui-lg border bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:ring-1 focus:outline-none {eventValid
        ? 'border-border-default focus:border-accent-primary focus:ring-focus-ring'
        : 'border-status-danger-border focus:border-status-danger-border focus:ring-status-danger-border'}"
    >
      {#if !eventValid}
        <option value={edge.event}>
          {getWorkflowEventLabel(edge.event)} (unsupported)
        </option>
      {/if}
      {#each allowedEvents as ev (ev)}
        <option value={ev}>{getWorkflowEventLabel(ev)}</option>
      {/each}
    </select>
  </div>

  <div>
    <label
      for="edge-target-{edge.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      Target Node
    </label>
    <select
      id="edge-target-{edge.localKey}"
      data-testid="edge-target-select"
      value={edge.targetNodeKey}
      onchange={(e) => onUpdateEdge?.({ targetNodeKey: e.currentTarget.value })}
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    >
      {#each targetOptions as target (target.nodeKey)}
        <option value={target.nodeKey}>
          {getGraphNodeDisplayTitle(target)}
        </option>
      {/each}
    </select>
  </div>
</div>
