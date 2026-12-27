<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import {
    formatReviewCommentCount,
    formatReviewTypeLabel,
    REVIEW_TYPE,
    type PrReviewStepConfig,
    type TimelineStepLike,
  } from "../../timeline.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";
  import {
    handleTimelineNodeKeydown,
    TIMELINE_SELECTED_NODE_CLASSES,
  } from "./timelineNodeSelection.js";

  interface ReviewEntryNodeData {
    step: TimelineStepLike;
    stepKey: string;
    reviewId: number | null;
    branchIndex: number;
    parentStepKey: string | null;
    reviewConfig: PrReviewStepConfig | null;
    startedAt: string | null;
    completedAt: string | null;
    duration: string;
    totalCost: number;
    isInProgress: boolean;
    hasFailed: boolean;
    isFinished: boolean;
  }

  let { data }: { data: ReviewEntryNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let reviewStep = $derived(data.step);
  let reviewConfig = $derived(data.reviewConfig);
  let reviewType = $derived(reviewConfig?.review_type ?? REVIEW_TYPE.COMMENTS);
  let isRequestChanges = $derived(reviewType === REVIEW_TYPE.REQUEST_CHANGES);
  let reviewTypeLabel = $derived(formatReviewTypeLabel(reviewType));
  let commentCount = $derived(reviewConfig?.comment_count ?? 0);
  let reviewerLogin = $derived(reviewConfig?.reviewer_login ?? "reviewer");
  let isReviewSelected = $derived(ctx.selectedStepKey === reviewStep?.step_key);
</script>

<div
  data-testid="review-sub-workflow-branch"
  data-review-id={data.reviewId}
  data-review-branch-index={data.branchIndex}
  class="relative w-full"
>
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-info-border bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={TIMELINE_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-info-border bg-surface-canvas"
  />

  <div
    class="mb-ui-1-5 flex flex-wrap items-center justify-between gap-ui-1-5 text-ui-xs"
  >
    <div class="flex min-w-0 items-center gap-ui-1-5">
      <span class="truncate font-medium text-text-secondary">
        @{reviewerLogin}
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
          title="Combined API cost for this review sub-workflow"
        >
          {formatCostUsd(data.totalCost)}
        </Badge>
      {/if}
    </div>
  </div>

  <div
    role="button"
    tabindex="0"
    aria-pressed={isReviewSelected}
    data-testid="timeline-review-step"
    data-step-key={reviewStep.step_key}
    onclick={() => ctx.onSelectStep?.(reviewStep)}
    onkeydown={(e) =>
      handleTimelineNodeKeydown(e, () => ctx.onSelectStep?.(reviewStep))}
    class="flex w-full cursor-pointer flex-col justify-between rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-accent-info focus-visible:outline-none {isReviewSelected
      ? TIMELINE_SELECTED_NODE_CLASSES
      : isRequestChanges
        ? 'border-status-warning-border bg-status-warning/5 hover:border-status-warning-hover/60 hover:bg-status-warning-subtle'
        : 'border-accent-border bg-accent-primary/5 hover:border-accent-hover/60 hover:bg-accent-primary/10'}"
  >
    <div>
      <div class="flex items-center justify-between gap-ui-1-5">
        <Badge
          data-testid="review-step-type"
          variant={isRequestChanges
            ? BADGE_VARIANT.WARNING
            : BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full border px-ui-2 {isRequestChanges
            ? 'border-status-warning-border'
            : 'border-accent-border'}"
        >
          {reviewTypeLabel}
        </Badge>
        <Badge
          data-testid="review-step-comment-count"
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full border border-border-default bg-surface-canvas/80 px-ui-2 font-ui-mono font-medium text-text-primary"
        >
          {formatReviewCommentCount(commentCount)}
        </Badge>
      </div>
      <p class="mt-ui-2 truncate text-ui-xs font-semibold text-text-strong">
        {reviewStep.title}
      </p>
    </div>

    {#if reviewConfig?.submitted_at}
      <div class="mt-ui-2-5 flex items-center text-caption text-text-muted">
        <time
          datetime={reviewConfig.submitted_at}
          title={formatExactDate(reviewConfig.submitted_at)}
          class="truncate text-2xs text-text-subtle"
        >
          {formatRelativeTime(reviewConfig.submitted_at, ctx.now)}
        </time>
      </div>
    {/if}
  </div>
</div>
