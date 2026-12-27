<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import { formatStepRunId } from "$lib/features/approvals";
  import {
    formatDuration,
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import {
    isRetryableFailureStatus,
    statusLabel,
    STEP_STATUS,
    stepStatusBadgeVariant,
  } from "../../stepStatus.js";
  import {
    canResumeSession,
    getResumeSessionMeta,
    isReviewableStep,
    type TimelineStepLike,
    type TimelineTelemetryLike,
  } from "../../timeline.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";
  import {
    handleTimelineNodeKeydown,
    TIMELINE_SELECTED_NODE_CLASSES,
  } from "./timelineNodeSelection.js";

  interface ReviewSubStepNodeData {
    step: TimelineStepLike;
    stepKey: string;
    reviewId?: number | null;
    manualRunId?: number | null;
    conflictRunId?: number | null;
    mergedRunId?: number | null;
    actionFailureRunId?: number | null;
    branchIndex?: number;
    isFailureSubWorkflow?: boolean;
    parentStepKey: string | null;
    telemetry: TimelineTelemetryLike | null;
  }

  let { data }: { data: ReviewSubStepNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let subStep = $derived(data.step);
  let stepTelemetry = $derived(data.telemetry ?? null);
  let resumeMeta = $derived(
    getResumeSessionMeta(subStep, stepTelemetry?.claude_session_id),
  );
  let isSelected = $derived(ctx.selectedStepKey === subStep?.step_key);
  let isFailed = $derived(subStep?.status === STEP_STATUS.FAILED);
  let isInterrupted = $derived(subStep?.status === STEP_STATUS.INTERRUPTED);
  let isRetryable = $derived(isRetryableFailureStatus(subStep?.status));
  let stepRunId = $derived(formatStepRunId(ctx.task?.id, subStep?.step_key));
  let pendingApproval = $derived(
    subStep?.status === STEP_STATUS.IN_PROGRESS && stepRunId
      ? (ctx.pendingApprovalsByRunId?.[stepRunId]?.[0] ?? null)
      : null,
  );
</script>

<div class="relative w-full">
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={TIMELINE_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />

  <div
    role="button"
    tabindex="0"
    aria-pressed={isSelected}
    data-testid={data.isFailureSubWorkflow
      ? "timeline-failure-sub-step"
      : "timeline-sub-workflow-step"}
    data-review-id={data.reviewId}
    data-review-branch-index={data.branchIndex}
    data-conflict-run-id={data.conflictRunId}
    data-step-key={subStep.step_key}
    data-step-type={subStep.step_type}
    data-step-status={subStep.status}
    onclick={() => ctx.onSelectStep?.(subStep)}
    onkeydown={(e) =>
      handleTimelineNodeKeydown(e, () => ctx.onSelectStep?.(subStep))}
    class="flex w-full cursor-pointer flex-col justify-between rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? TIMELINE_SELECTED_NODE_CLASSES
      : isFailed
        ? 'border-status-danger/50 bg-status-danger/5 hover:border-status-danger-hover/70 hover:bg-status-danger-subtle'
        : isInterrupted
          ? 'border-status-warning-border bg-status-warning-subtle hover:border-status-warning-hover/70'
          : 'border-border-subtle bg-surface-base/60 hover:border-border-default hover:bg-surface-base/90'}"
  >
    <div>
      <div class="flex items-start justify-between gap-ui-1-5">
        <span class="truncate text-ui-xs font-semibold text-text-strong">
          {subStep.title}
        </span>
        <Badge
          variant={stepStatusBadgeVariant(subStep.status)}
          size={BADGE_SIZE.XS}
          class="shrink-0 gap-ui-1 rounded-ui-full font-medium"
        >
          {#if subStep.status === STEP_STATUS.IN_PROGRESS}
            <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
            ></span>
          {/if}
          {statusLabel(subStep.status)}
        </Badge>
      </div>

      <p
        class="mt-ui-1-5 truncate font-ui-mono text-caption {isInterrupted
          ? 'text-status-warning-text'
          : 'text-text-muted'}"
      >
        {subStep.subtitle ?? subStep.step_type}
      </p>

      {#if pendingApproval}
        <Alert
          variant={ALERT_VARIANT.WARNING}
          size={ALERT_SIZE.SM}
          data-testid="step-approval-notice"
          class="mt-ui-2 flex items-center justify-between gap-ui-1-5"
        >
          <span
            class="truncate text-2xs font-semibold text-status-warning-text"
          >
            Approval required
          </span>
          <Button
            variant={BUTTON_VARIANT.PRIMARY}
            size={BUTTON_SIZE.SM}
            data-testid="open-approval-dialog-btn"
            class="rounded-ui-sm px-ui-1-5 py-0.5 text-2xs"
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onOpenApprovalDialog?.(pendingApproval);
            }}
          >
            Review
          </Button>
        </Alert>
      {/if}
    </div>

    <div
      class="mt-ui-2-5 flex flex-wrap items-center justify-between gap-ui-1-5"
    >
      <div class="flex items-center gap-ui-1-5">
        {#if (stepTelemetry?.cost_usd ?? 0) > 0}
          <Badge
            data-testid="sub-step-cost"
            variant={BADGE_VARIANT.SUCCESS}
            size={BADGE_SIZE.XS}
            class="rounded-ui-full font-ui-mono font-medium"
            title="Claude Code session cost"
          >
            {formatCostUsd(stepTelemetry?.cost_usd ?? 0)}
          </Badge>
        {/if}
        {#if subStep.status === STEP_STATUS.IN_PROGRESS && subStep.started_at}
          <time
            data-testid="sub-step-time"
            datetime={subStep.started_at}
            title={`Started: ${formatExactDate(subStep.started_at)}`}
            class="text-2xs text-text-subtle"
          >
            {formatRelativeTime(subStep.started_at, ctx.now)}
          </time>
        {:else if (subStep.status === STEP_STATUS.COMPLETED || isRetryable) && subStep.started_at && subStep.completed_at}
          <time
            data-testid="sub-step-time"
            datetime={subStep.completed_at}
            title={`Started: ${formatExactDate(subStep.started_at)}\nEnded: ${formatExactDate(subStep.completed_at)}`}
            class="font-ui-mono text-2xs text-text-muted"
          >
            {formatDuration(subStep.started_at, subStep.completed_at)}
          </time>
        {/if}
      </div>

      <div class="flex items-center gap-ui-1-5">
        {#if isRetryable && !data.isFailureSubWorkflow && ctx.onRetryWorkflow}
          <Button
            variant={BUTTON_VARIANT.DANGER}
            size={BUTTON_SIZE.SM}
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onSelectStep?.(subStep);
              ctx.onRetryWorkflow?.(subStep.step_key);
            }}
            disabled={ctx.rerunningSetup}
            class="rounded-ui-sm px-ui-1-5 py-0.5 text-2xs"
          >
            Retry
          </Button>
        {/if}
        {#if isReviewableStep(subStep) && ctx.onReviewStep}
          <Button
            variant={BUTTON_VARIANT.SUBTLE}
            size={BUTTON_SIZE.SM}
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onReviewStep?.(subStep);
            }}
            class="rounded-ui-sm px-ui-1-5 py-0.5 text-2xs"
          >
            Diff
          </Button>
        {/if}
        {#if canResumeSession( subStep, stepTelemetry, { isArchived: ctx.isArchived, worktreePath: ctx.task?.worktree_path, hasResumeHandler: Boolean(ctx.onResumeSession) } )}
          <Button
            variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
            size={BUTTON_SIZE.SM}
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onResumeSession?.(subStep, stepTelemetry);
            }}
            title={resumeMeta.tooltip}
            class="rounded-ui-sm px-ui-1-5 py-0.5 text-2xs"
          >
            Resume
          </Button>
        {/if}
      </div>
    </div>
  </div>
</div>
