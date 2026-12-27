<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { getWorkflowFlowContext } from "../workflowFlowContext.js";
  import {
    WORKFLOW_HANDLE,
    type ManualTriggerNodeData,
  } from "../workflowGraph.js";

  interface Props {
    id: string;
    data: ManualTriggerNodeData;
  }

  let { id, data }: Props = $props();

  const ctx = getWorkflowFlowContext();
  let isSelected = $derived(ctx?.selectedNodeId === id);
  let manualName = $derived(String(data.manualSubWorkflow?.name ?? "").trim());
  let displayTitle = $derived(manualName || "Manual Sub-Workflow");
  let countLabel = $derived(
    data.subStepCount === 0
      ? "No steps yet"
      : `${data.subStepCount} ${data.subStepCount === 1 ? "step" : "steps"}`,
  );
  let isInvalid = $derived(data.isValid === false);
</script>

<div
  class="relative w-full"
  data-testid="workflow-manual-trigger-node"
  data-parent-local-key={data.parentLocalKey}
  data-manual-local-key={data.manualLocalKey}
>
  <Handle
    type="target"
    position={Position.Left}
    id={WORKFLOW_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={WORKFLOW_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-border bg-surface-canvas"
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
    class="group/manual w-full cursor-pointer rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? 'border-accent-hover/80 bg-surface-base/95 ring-1 ring-accent-hover/35'
      : isInvalid
        ? 'border-status-danger-border bg-status-danger-subtle hover:border-status-danger-hover/70'
        : 'border-accent-border bg-accent-subtle hover:border-accent-hover/70 hover:bg-surface-base/80'}"
  >
    <div class="flex items-center justify-between gap-ui-2">
      <Badge
        variant={isInvalid ? BADGE_VARIANT.DANGER : BADGE_VARIANT.ACCENT}
        size={BADGE_SIZE.XS}
        class="tracking-wide uppercase"
      >
        {isInvalid ? "Name Required" : "Manual"}
      </Badge>
      <span class="text-caption font-medium text-text-secondary">
        {countLabel}
      </span>
    </div>

    <p class="mt-ui-1-5 truncate text-ui-xs font-semibold text-text-strong">
      {displayTitle}
    </p>
    <p class="mt-0.5 truncate text-caption text-text-muted">
      {isInvalid
        ? "Add a name to distinguish multiple manual sub-workflows"
        : "Triggered manually with a custom prompt"}
    </p>
  </div>
</div>
