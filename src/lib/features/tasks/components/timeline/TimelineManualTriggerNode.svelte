<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import type { ManualSubWorkflowDefinition } from "../../timeline.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";

  interface ManualTriggerNodeData {
    parentStepKey: string;
    manualSubWorkflows: ManualSubWorkflowDefinition[];
  }

  let { data }: { data: ManualTriggerNodeData } = $props();

  const ctx = getTimelineFlowContext();
  let isDisabled = $derived(
    Boolean(ctx.isArchived || !ctx.onOpenManualSubWorkflowDialog),
  );
</script>

<div
  class="relative flex size-11 items-center justify-center"
  data-testid="timeline-manual-trigger-node"
  data-parent-step-key={data.parentStepKey}
>
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-1-5 border-accent-border bg-surface-canvas"
  />

  <button
    type="button"
    data-testid="timeline-manual-trigger-button"
    aria-label="Run manual sub-workflow"
    title="Run manual sub-workflow"
    disabled={isDisabled}
    onclick={() =>
      ctx.onOpenManualSubWorkflowDialog?.({
        stepKey: data.parentStepKey,
        manualSubWorkflows: data.manualSubWorkflows ?? [],
      })}
    class="flex size-11 cursor-pointer items-center justify-center rounded-ui-full border border-accent-border bg-accent-subtle text-accent-hover shadow-sm transition hover:border-accent-hover hover:bg-accent-primary/20 hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
  >
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      class="ml-0.5 size-4 shrink-0"
    >
      <polygon points="6,4 20,12 6,20" />
    </svg>
  </button>
</div>
