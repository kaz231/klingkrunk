<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import type {
    FailureSubWorkflowStepConfig,
    TimelineStepLike,
  } from "../../timeline.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";
  import {
    handleTimelineNodeKeydown,
    TIMELINE_SELECTED_NODE_CLASSES,
  } from "./timelineNodeSelection.js";

  interface FailureEntryNodeData {
    step: TimelineStepLike;
    stepKey: string;
    parentStepKey: string;
    tryCount: number;
    retryLimit: number;
    failureConfig: FailureSubWorkflowStepConfig | null;
    startedAt: string | null;
    completedAt: string | null;
    duration: string;
    totalCost: number;
    isInProgress: boolean;
    hasFailed: boolean;
    isFinished: boolean;
  }

  let { data }: { data: FailureEntryNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let entryStep = $derived(data.step);
  let tryCount = $derived(Number(data.tryCount) || 1);
  let retryLimit = $derived(Number(data.retryLimit) || 0);
  let isEntrySelected = $derived(ctx.selectedStepKey === entryStep?.step_key);
</script>

<div
  data-testid="failure-sub-workflow-branch"
  data-parent-step-key={data.parentStepKey}
  data-try-count={tryCount}
  class="relative w-full"
>
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-danger-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={TIMELINE_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-danger-border bg-surface-canvas"
  />

  <div
    class="mb-ui-1-5 flex flex-wrap items-center justify-between gap-ui-1-5 text-ui-xs"
  >
    <div class="flex min-w-0 items-center gap-ui-1-5">
      <Badge
        data-testid="failure-sub-workflow-try-count"
        variant={BADGE_VARIANT.DANGER}
        size={BADGE_SIZE.XS}
        class="rounded-ui-full px-ui-1-5 font-ui-mono font-medium"
      >
        Tries: {tryCount} / {retryLimit}
      </Badge>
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
          data-testid="failure-sub-workflow-duration"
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
          data-testid="failure-sub-workflow-cost"
          variant={BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.XS}
          class="font-ui-mono"
          title="Combined API cost for this failure sub-workflow"
        >
          {formatCostUsd(data.totalCost)}
        </Badge>
      {/if}
    </div>
  </div>

  <div
    role="button"
    tabindex="0"
    aria-pressed={isEntrySelected}
    data-testid="timeline-failure-step"
    data-step-key={entryStep.step_key}
    onclick={() => ctx.onSelectStep?.(entryStep)}
    onkeydown={(e) =>
      handleTimelineNodeKeydown(e, () => ctx.onSelectStep?.(entryStep))}
    class="flex w-full cursor-pointer flex-col justify-between rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isEntrySelected
      ? TIMELINE_SELECTED_NODE_CLASSES
      : 'border-status-danger-border bg-status-danger-subtle hover:bg-surface-base/80'}"
  >
    <div>
      <div class="flex items-center justify-between gap-ui-1-5">
        <Badge
          variant={BADGE_VARIANT.DANGER}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full px-ui-2"
        >
          On Failure
        </Badge>
        <Badge
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full border border-border-default bg-surface-canvas/80 px-ui-2 font-ui-mono font-medium text-text-primary"
        >
          Try {tryCount} of {retryLimit}
        </Badge>
      </div>
      <p class="mt-ui-2 truncate text-ui-xs font-semibold text-text-strong">
        {entryStep.title}
      </p>
    </div>

    {#if data.startedAt}
      <div class="mt-ui-2-5 flex items-center text-caption text-text-muted">
        <time
          datetime={data.startedAt}
          title={formatExactDate(data.startedAt)}
          class="truncate text-2xs text-text-subtle"
        >
          {formatRelativeTime(data.startedAt, ctx.now)}
        </time>
      </div>
    {/if}
  </div>
</div>
