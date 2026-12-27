<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import {
    WORKFLOW_HANDLE,
    type FailureTriggerNodeData,
  } from "../workflowGraph.js";

  interface Props {
    id: string;
    data: FailureTriggerNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedNodeId === id);
  let countLabel = $derived(
    data.subStepCount === 0
      ? "No steps yet"
      : `${data.subStepCount} ${data.subStepCount === 1 ? "step" : "steps"}`,
  );
  let isInvalid = $derived(data.isValid === false);
  let retryLabel = $derived(
    isInvalid
      ? "Invalid retry limit"
      : `Max ${data.retryLimit} ${data.retryLimit === 1 ? "retry" : "retries"}`,
  );
</script>

<div
  class="relative w-full"
  data-testid="workflow-failure-trigger-node"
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
    class="group/failure w-full cursor-pointer rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? 'border-status-danger-border bg-surface-base/95 ring-1 ring-status-danger-border'
      : 'border-status-danger-border bg-status-danger-subtle hover:bg-surface-base/80'}"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <Badge
        variant={BADGE_VARIANT.DANGER}
        size={BADGE_SIZE.XS}
        class="tracking-wide uppercase"
      >
        On Failure
      </Badge>
      <span
        class="text-caption font-medium {isInvalid
          ? 'text-status-danger-text'
          : 'text-text-secondary'}"
      >
        {countLabel} · {retryLabel}
      </span>
    </div>

    <p class="mt-ui-1-5 truncate text-ui-xs font-semibold text-text-strong">
      Failure Sub-Workflow
    </p>
    <p class="mt-0.5 truncate text-caption text-text-muted">
      Runs when script fails, then retries
    </p>
  </div>
</div>
