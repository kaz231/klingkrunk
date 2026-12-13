<script>
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { formatExactDate, formatRelativeTime } from "../date.js";
  import { formatCostUsd } from "../format.js";
  import { TIMELINE_HANDLE } from "../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";

  let { data } = $props();

  const ctx = getTimelineFlowContext();

  let mergedStep = $derived(data.step);
  let mergedConfig = $derived(data.mergedConfig);
  let baseBranch = $derived(mergedConfig?.base_branch || "main");
  let prNumber = $derived(mergedConfig?.pr_number || 0);
  let mergedAt = $derived(
    mergedConfig?.merged_at || mergedStep?.started_at || null,
  );
  let isMergedSelected = $derived(ctx.selectedStepKey === mergedStep?.step_key);
</script>

<div
  data-testid="merged-sub-workflow-branch"
  data-merged-run-id={data.mergedRunId}
  data-merged-branch-index={data.branchIndex}
  class="relative w-full"
>
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-success-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={TIMELINE_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-status-success-border bg-surface-canvas"
  />

  <div
    class="mb-ui-1-5 flex flex-wrap items-center justify-between gap-ui-1-5 text-ui-xs"
  >
    <div class="flex min-w-0 items-center gap-ui-1-5">
      <span class="truncate font-medium text-text-secondary">
        {prNumber > 0 ? `PR #${prNumber}` : "PR merged"}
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
          variant={BADGE_VARIANT.INFO}
          size={BADGE_SIZE.XS}
          class="gap-ui-1 rounded-ui-full border border-status-success-border px-ui-1-5 font-medium"
        >
          <span
            class="size-ui-1-5 animate-pulse rounded-ui-full bg-status-success-hover"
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
          title="Combined API cost for this merged sub-workflow"
        >
          {formatCostUsd(data.totalCost)}
        </Badge>
      {/if}
    </div>
  </div>

  <div
    role="button"
    tabindex="0"
    data-testid="timeline-merged-entry-step"
    data-step-key={mergedStep.step_key}
    onclick={() => ctx.onSelectStep?.(mergedStep)}
    onkeydown={(e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ctx.onSelectStep?.(mergedStep);
      }
    }}
    class="group flex w-full cursor-pointer flex-col justify-between rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isMergedSelected
      ? 'border-status-success-hover/80 bg-surface-base/95 ring-1 ring-status-success-hover/35'
      : 'border-status-success-border bg-status-success-subtle hover:border-status-success-hover/70 hover:bg-surface-base/80'}"
  >
    <div>
      <div class="flex items-center justify-between gap-ui-1-5">
        <Badge
          data-testid="merged-step-type"
          variant={BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full border border-status-success-border px-ui-2"
        >
          PR Merged
        </Badge>
      </div>
      <p class="mt-ui-2 truncate text-ui-xs font-semibold text-text-strong">
        {mergedStep.title}
      </p>
      <p class="mt-ui-1 truncate text-caption text-text-muted">
        Merged into: {baseBranch}
      </p>
    </div>

    <div
      class="mt-ui-2 flex items-center justify-between gap-ui-2 text-caption text-text-muted"
    >
      {#if mergedAt}
        <time
          datetime={mergedAt}
          title={formatExactDate(mergedAt)}
          class="truncate text-caption text-text-subtle"
        >
          {formatRelativeTime(mergedAt, ctx.now)}
        </time>
      {:else}
        <span></span>
      {/if}
      <span
        class="shrink-0 font-medium text-status-success-text opacity-85 transition group-hover:opacity-100"
      >
        {isMergedSelected ? "Viewing details" : "View details →"}
      </span>
    </div>
  </div>
</div>
