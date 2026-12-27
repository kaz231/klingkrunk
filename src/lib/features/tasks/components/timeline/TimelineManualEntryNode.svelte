<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import type { PrManualStepConfig, TimelineStepLike } from "../../timeline.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";
  import {
    handleTimelineNodeKeydown,
    TIMELINE_SELECTED_NODE_CLASSES,
  } from "./timelineNodeSelection.js";

  interface ManualEntryNodeData {
    step: TimelineStepLike;
    stepKey: string;
    manualRunId: number | null;
    branchIndex: number;
    parentStepKey: string | null;
    manualConfig: PrManualStepConfig | null;
    startedAt: string | null;
    completedAt: string | null;
    duration: string;
    totalCost: number;
    isInProgress: boolean;
    hasFailed: boolean;
    isFinished: boolean;
  }

  let { data }: { data: ManualEntryNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let entryStep = $derived(data.step);
  let manualConfig = $derived(data.manualConfig);
  let subWorkflowName = $derived(
    manualConfig?.sub_workflow_name?.trim() ||
      entryStep?.title ||
      "Manual Sub-Workflow",
  );
  let promptPreview = $derived(
    manualConfig?.prompt?.trim() || entryStep?.subtitle || "",
  );
  let triggeredAt = $derived(
    manualConfig?.triggered_at ??
      entryStep?.started_at ??
      entryStep?.created_at ??
      null,
  );
  let isSelected = $derived(ctx.selectedStepKey === entryStep?.step_key);
</script>

<div
  data-testid="manual-sub-workflow-branch"
  data-manual-run-id={data.manualRunId}
  data-manual-branch-index={data.branchIndex}
  class="relative w-full"
>
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={TIMELINE_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-border bg-surface-canvas"
  />

  <div
    class="mb-ui-1-5 flex flex-wrap items-center justify-between gap-ui-1-5 text-ui-xs"
  >
    <div class="flex min-w-0 items-center gap-ui-1-5">
      <span class="truncate font-medium text-text-secondary">
        {subWorkflowName}
      </span>
      {#if data.hasFailed}
        <Badge
          variant={BADGE_VARIANT.DANGER}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full px-ui-1-5 font-medium"
        >
          Failed
        </Badge>
      {:else if data.isInProgress}
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.XS}
          class="gap-ui-1 rounded-ui-full border border-accent-border px-ui-1-5 font-medium"
        >
          <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
          ></span>
          Running
        </Badge>
      {:else if data.isFinished}
        <Badge
          variant={BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full px-ui-1-5 font-medium"
        >
          Completed
        </Badge>
      {/if}
    </div>

    <div class="flex items-center gap-ui-1">
      {#if data.duration}
        <Badge
          data-testid="manual-sub-workflow-duration"
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.XS}
          class="border border-border-default/80 bg-surface-base font-ui-mono text-text-secondary"
          title={`Started: ${formatExactDate(data.startedAt)}\nCompleted: ${formatExactDate(data.completedAt)}`}
        >
          {data.duration}
        </Badge>
      {/if}
      {#if data.totalCost > 0}
        <Badge
          data-testid="manual-sub-workflow-cost"
          variant={BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.XS}
          class="font-ui-mono"
          title="Combined API cost for this manual sub-workflow"
        >
          {formatCostUsd(data.totalCost)}
        </Badge>
      {/if}
    </div>
  </div>

  <div
    role="button"
    tabindex="0"
    aria-pressed={isSelected}
    data-testid="timeline-manual-entry-step"
    data-step-key={entryStep.step_key}
    onclick={() => ctx.onSelectStep?.(entryStep)}
    onkeydown={(e) =>
      handleTimelineNodeKeydown(e, () => ctx.onSelectStep?.(entryStep))}
    class="flex w-full cursor-pointer flex-col justify-between rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? TIMELINE_SELECTED_NODE_CLASSES
      : 'border-accent-border bg-accent-subtle hover:border-accent-hover/60 hover:bg-accent-primary/10'}"
  >
    <div>
      <div class="flex items-center justify-between gap-ui-1-5">
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full border border-accent-border px-ui-2"
        >
          Manual
        </Badge>
      </div>
      <p class="mt-ui-2 truncate text-ui-xs font-semibold text-text-strong">
        {subWorkflowName}
      </p>
      {#if promptPreview}
        <p class="mt-ui-1 truncate text-caption text-text-muted">
          {promptPreview}
        </p>
      {/if}
    </div>

    {#if triggeredAt}
      <div class="mt-ui-2-5 flex items-center text-caption text-text-muted">
        <time
          datetime={triggeredAt}
          title={formatExactDate(triggeredAt)}
          class="truncate text-2xs text-text-subtle"
        >
          {formatRelativeTime(triggeredAt, ctx.now)}
        </time>
      </div>
    {/if}
  </div>
</div>
