<script lang="ts">
  import { BUTTON_SIZE, BUTTON_VARIANT, Button, Dialog } from "$lib/ui";
  import { getWorkflowEventLabel } from "../stepSchema.js";
  import type {
    WorkflowGraphEdgeDraft,
    WorkflowGraphNodeDraft,
    WorkflowProjectLike,
    WorkflowStepContext,
  } from "../types.js";
  import { getGraphNodeDisplayTitle } from "../workflowGraph.js";

  interface Props {
    open?: boolean;
    edge?: WorkflowGraphEdgeDraft | null;
    sourceNode?: WorkflowGraphNodeDraft | null;
    targetNode?: WorkflowGraphNodeDraft | null;
    removedNodes?: readonly WorkflowGraphNodeDraft[];
    project?: WorkflowProjectLike;
    context?: WorkflowStepContext;
    onConfirm?: () => void;
    onClose?: () => void;
  }

  let {
    open = false,
    edge = null,
    sourceNode = null,
    targetNode = null,
    removedNodes = [],
    project = null,
    context = {},
    onConfirm,
    onClose,
  }: Props = $props();

  let eventLabel = $derived(edge ? getWorkflowEventLabel(edge.event) : "");
  let sourceTitle = $derived(
    sourceNode
      ? getGraphNodeDisplayTitle(sourceNode, { project, context })
      : (edge?.sourceNodeKey ?? ""),
  );
  let targetTitle = $derived(
    targetNode
      ? getGraphNodeDisplayTitle(targetNode, { project, context })
      : (edge?.targetNodeKey ?? ""),
  );
</script>

<Dialog
  {open}
  title="Delete Edge"
  {onClose}
  class="max-w-md"
  data-testid="delete-workflow-edge-dialog"
>
  <div class="space-y-ui-3">
    <p class="text-ui-sm text-text-secondary">
      Remove the
      <span class="font-semibold text-text-strong">{eventLabel}</span>
      edge from
      <span class="font-semibold text-text-strong">{sourceTitle}</span>
      to
      <span class="font-semibold text-text-strong">{targetTitle}</span>?
    </p>

    {#if removedNodes.length > 0}
      <div
        class="space-y-ui-1-5 rounded-ui-lg border border-status-danger-border bg-status-danger-subtle px-ui-3 py-ui-2-5 text-ui-xs text-status-danger-text"
        data-testid="delete-edge-removed-nodes"
      >
        <p class="font-medium">
          This will also remove {removedNodes.length} unshared downstream
          {removedNodes.length === 1 ? "node" : "nodes"}:
        </p>
        <ul class="list-disc space-y-0.5 pl-ui-4">
          {#each removedNodes as node (node.nodeKey)}
            <li>{getGraphNodeDisplayTitle(node, { project, context })}</li>
          {/each}
        </ul>
      </div>
    {:else}
      <p class="text-ui-xs text-text-muted">
        Downstream nodes remain reachable from another path and will be kept.
      </p>
    {/if}
  </div>

  {#snippet footer({ close })}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.MD}
      onclick={close}
      data-testid="cancel-delete-workflow-edge"
    >
      Cancel
    </Button>
    <Button
      variant={BUTTON_VARIANT.DANGER}
      size={BUTTON_SIZE.MD}
      onclick={() => onConfirm?.()}
      data-testid="confirm-delete-workflow-edge"
    >
      Delete Edge
    </Button>
  {/snippet}
</Dialog>
