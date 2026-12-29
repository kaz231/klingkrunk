<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import { getWorkflowEventLabel } from "../stepSchema.js";
  import type {
    WorkflowGraphEdgeDraft,
    WorkflowGraphNodeDraft,
  } from "../types.js";
  import { getGraphNodeDisplayTitle } from "../nodes/displayTitle.js";

  interface Props {
    node: WorkflowGraphNodeDraft;
    nodes?: readonly WorkflowGraphNodeDraft[];
    edges?: readonly WorkflowGraphEdgeDraft[];
    onUpdateLabel?: (label: string) => void;
    onRemove?: () => void;
  }

  let {
    node,
    nodes = [],
    edges = [],
    onUpdateLabel,
    onRemove,
  }: Props = $props();

  let incomingEdges = $derived(
    edges.filter((e) => e.targetNodeKey === node.nodeKey),
  );
  let nodeByKey = $derived(new Map(nodes.map((n) => [n.nodeKey, n])));
</script>

<div class="space-y-ui-4">
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle pb-ui-3"
  >
    <Badge variant={BADGE_VARIANT.SUCCESS} size={BADGE_SIZE.SM}>
      Terminal End Node
    </Badge>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.SM}
      data-testid="remove-end-node-button"
      onclick={() => onRemove?.()}
    >
      Remove End Node
    </Button>
  </div>

  <div>
    <label
      for="wf-end-label-{node.localKey}"
      class="block text-ui-xs font-medium text-text-secondary"
    >
      End Node Label <span class="text-text-subtle">(optional)</span>
    </label>
    <input
      id="wf-end-label-{node.localKey}"
      data-testid="end-node-label-input"
      type="text"
      value={node.label}
      oninput={(e) => onUpdateLabel?.(e.currentTarget.value)}
      placeholder="e.g. Done, No Changes, Failed"
      class="mt-ui-1-5 w-full rounded-ui-lg border border-border-default bg-surface-canvas px-ui-3 py-ui-2 text-ui-sm text-text-primary placeholder:text-text-subtle focus:border-accent-primary focus:ring-1 focus:ring-focus-ring focus:outline-none"
    />
  </div>

  <div class="space-y-ui-2 border-t border-border-subtle pt-ui-3">
    <p class="text-ui-xs font-medium text-text-secondary">
      Incoming Branches ({incomingEdges.length})
    </p>
    {#if incomingEdges.length === 0}
      <p class="text-caption text-status-warning-text">
        This end node is currently unreachable from the start node.
      </p>
    {:else}
      <div class="space-y-ui-1-5">
        {#each incomingEdges as edge (edge.localKey)}
          {@const sourceNode = nodeByKey.get(edge.sourceNodeKey)}
          <div
            class="rounded-ui-lg border border-border-subtle bg-surface-canvas px-ui-3 py-ui-2 text-ui-xs"
          >
            <span class="text-text-primary">
              {sourceNode
                ? getGraphNodeDisplayTitle(sourceNode)
                : edge.sourceNodeKey}
            </span>
            <span class="mx-ui-1 text-text-subtle">--</span>
            <span class="font-medium text-accent-hover">
              {getWorkflowEventLabel(edge.event)}
            </span>
            <span class="mx-ui-1 text-text-subtle">→</span>
            <span class="text-text-secondary">End</span>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>
