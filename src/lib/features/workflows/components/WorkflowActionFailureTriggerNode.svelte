<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import {
    WORKFLOW_HANDLE,
    type ActionFailureTriggerNodeData,
  } from "../workflowGraph.js";

  interface Props {
    id: string;
    data: ActionFailureTriggerNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedNodeId === id);
  let countLabel = $derived(
    data.subStepCount === 0
      ? "No steps yet"
      : `${data.subStepCount} ${data.subStepCount === 1 ? "step" : "steps"}`,
  );
  let watchedSummary = $derived(
    data.watchedCount > 0
      ? `${data.watchedCount} ${data.watchedCount === 1 ? "workflow" : "workflows"}${data.autoRetry ? " · Auto-retry" : ""}`
      : "No workflows selected",
  );
</script>

<div
  class="relative w-full"
  data-testid="workflow-action-failure-trigger-node"
  data-parent-local-key={data.parentLocalKey}
>
  <Handle
    type="target"
    position={Position.Left}
    id={WORKFLOW_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-danger-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={WORKFLOW_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-danger-border bg-surface-canvas"
  />

  <div
    role="button"
    tabindex="0"
    onclick={() => ctx?.onSelectNode?.(id)}
    onkeydown={(e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ctx?.onSelectNode?.(id);
      }
    }}
    class="group/action-failure w-full cursor-pointer rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? 'border-status-danger-hover/75 bg-surface-base/95 ring-1 ring-status-danger-hover/35'
      : 'border-status-danger-border bg-status-danger-subtle hover:border-status-danger-hover/70 hover:bg-surface-base/80'}"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <Badge
        variant={BADGE_VARIANT.DANGER}
        size={BADGE_SIZE.XS}
        class="tracking-wide uppercase"
      >
        Action Failed
      </Badge>
      <span class="text-caption font-medium text-text-secondary">
        {countLabel}
      </span>
    </div>

    <p class="mt-ui-1-5 truncate text-ui-xs font-semibold text-text-strong">
      GitHub Action Failure Sub-Workflow
    </p>
    <p class="mt-0.5 truncate text-caption text-text-muted">
      {watchedSummary}
    </p>
  </div>
</div>
