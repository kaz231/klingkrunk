<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import type {
    PrConflictStepConfig,
    TimelineStepLike,
  } from "../../timeline.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";
  import {
    handleTimelineNodeKeydown,
    TIMELINE_SELECTED_NODE_CLASSES,
  } from "./timelineNodeSelection.js";

  interface ConflictEntryNodeData {
    step: TimelineStepLike;
    stepKey: string;
    conflictRunId: number | null;
    branchIndex: number;
    parentStepKey: string | null;
    conflictConfig: PrConflictStepConfig | null;
    startedAt: string | null;
    completedAt: string | null;
    duration: string;
    totalCost: number;
    isInProgress: boolean;
    hasFailed: boolean;
    isFinished: boolean;
  }

  let { data }: { data: ConflictEntryNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let conflictStep = $derived(data.step);
  let conflictConfig = $derived(data.conflictConfig);
  let baseBranch = $derived(conflictConfig?.base_branch || "main");
  let shortSha = $derived(
    conflictConfig?.head_sha ? conflictConfig.head_sha.slice(0, 7) : "",
  );
  let prNumber = $derived(conflictConfig?.pr_number || 0);
  let detectedAt = $derived(
    conflictConfig?.detected_at || conflictStep?.started_at || null,
  );
  let isConflictSelected = $derived(
    ctx.selectedStepKey === conflictStep?.step_key,
  );
</script>

<div
  data-testid="conflict-sub-workflow-branch"
  data-conflict-run-id={data.conflictRunId}
  data-conflict-branch-index={data.branchIndex}
  class="relative w-full"
>
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-warning-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={TIMELINE_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-warning-border bg-surface-canvas"
  />

  <div
    class="mb-ui-1-5 flex flex-wrap items-center justify-between gap-ui-1-5 text-ui-xs"
  >
    <div class="flex min-w-0 items-center gap-ui-1-5">
      <span class="truncate font-medium text-text-secondary">
        {prNumber > 0 ? `PR #${prNumber}` : "Merge conflict"}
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
          variant={BADGE_VARIANT.WARNING}
          size={BADGE_SIZE.XS}
          class="gap-ui-1 rounded-ui-full border border-status-warning-border px-ui-1-5 font-medium"
        >
          <span
            class="size-ui-1-5 animate-pulse rounded-ui-full bg-status-warning-hover"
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
          data-testid="sub-workflow-duration"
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
          data-testid="sub-workflow-cost"
          variant={BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.XS}
          class="font-ui-mono"
          title="Combined API cost for this merge conflict sub-workflow"
        >
          {formatCostUsd(data.totalCost)}
        </Badge>
      {/if}
    </div>
  </div>

  <div
    role="button"
    tabindex="0"
    aria-pressed={isConflictSelected}
    data-testid="timeline-conflict-entry-step"
    data-step-key={conflictStep.step_key}
    onclick={() => ctx.onSelectStep?.(conflictStep)}
    onkeydown={(e) =>
      handleTimelineNodeKeydown(e, () => ctx.onSelectStep?.(conflictStep))}
    class="flex w-full cursor-pointer flex-col justify-between rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isConflictSelected
      ? TIMELINE_SELECTED_NODE_CLASSES
      : 'border-status-warning-border bg-status-warning-subtle hover:border-status-warning-hover/70 hover:bg-surface-base/80'}"
  >
    <div>
      <div class="flex items-center justify-between gap-ui-1-5">
        <Badge
          data-testid="conflict-step-type"
          variant={BADGE_VARIANT.WARNING}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full border border-status-warning-border px-ui-2"
        >
          Merge Conflict
        </Badge>
        {#if shortSha}
          <Badge
            data-testid="conflict-step-sha"
            variant={BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.XS}
            class="rounded-ui-full border border-border-default bg-surface-canvas/80 px-ui-2 font-ui-mono font-medium text-text-primary"
          >
            {shortSha}
          </Badge>
        {/if}
      </div>
      <p class="mt-ui-2 truncate text-ui-xs font-semibold text-text-strong">
        {conflictStep.title}
      </p>
      <p class="mt-ui-1 truncate text-caption text-text-muted">
        Target: {baseBranch}
      </p>
    </div>

    {#if detectedAt}
      <div class="mt-ui-2 flex items-center text-caption text-text-muted">
        <time
          datetime={detectedAt}
          title={formatExactDate(detectedAt)}
          class="truncate text-caption text-text-subtle"
        >
          {formatRelativeTime(detectedAt, ctx.now)}
        </time>
      </div>
    {/if}
  </div>
</div>
