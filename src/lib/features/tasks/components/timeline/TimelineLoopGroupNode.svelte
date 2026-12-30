<script lang="ts">
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import {
    isRetryableWorkflowStepKey,
    LOOP_EXIT_STATUS,
    type LoopExitStatus,
    type TimelineLoopGroupRun,
    type TimelineStepLike,
  } from "../../timeline.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";
  import {
    handleTimelineNodeKeydown,
    TIMELINE_SELECTED_NODE_CLASSES,
  } from "./timelineNodeSelection.js";

  interface LoopGroupNodeData {
    loopGroup: TimelineLoopGroupRun;
    step: TimelineStepLike | null;
    stepKey: string;
    groupKey: string;
    label: string;
    iterationCount: number;
    iterationLimit: number;
    exitStatus: LoopExitStatus;
    exitLabel: string;
    duration: string;
    totalCost: number;
  }

  const CONTAINER_CLASSES: Readonly<Record<LoopExitStatus, string>> =
    Object.freeze({
      [LOOP_EXIT_STATUS.RUNNING]: "border-accent-border bg-accent-primary/5",
      [LOOP_EXIT_STATUS.EXITED]:
        "border-status-success-border/70 bg-status-success/5",
      [LOOP_EXIT_STATUS.LIMIT_EXPIRED]:
        "border-status-danger-border bg-status-danger/5",
      [LOOP_EXIT_STATUS.FAILED]:
        "border-status-danger-border bg-status-danger/5",
      [LOOP_EXIT_STATUS.INTERRUPTED]:
        "border-status-warning-border bg-status-warning/5",
    });

  const EXIT_BADGE_META: Readonly<
    Record<LoopExitStatus, { label: string; variant: string }>
  > = Object.freeze({
    [LOOP_EXIT_STATUS.RUNNING]: {
      label: "Running",
      variant: BADGE_VARIANT.ACCENT,
    },
    [LOOP_EXIT_STATUS.EXITED]: {
      label: "Exited",
      variant: BADGE_VARIANT.SUCCESS,
    },
    [LOOP_EXIT_STATUS.LIMIT_EXPIRED]: {
      label: "Limit expired",
      variant: BADGE_VARIANT.DANGER,
    },
    [LOOP_EXIT_STATUS.FAILED]: {
      label: "Failed",
      variant: BADGE_VARIANT.DANGER,
    },
    [LOOP_EXIT_STATUS.INTERRUPTED]: {
      label: "Interrupted",
      variant: BADGE_VARIANT.WARNING,
    },
  });

  const RETRYABLE_LOOP_EXIT_STATUSES = new Set<LoopExitStatus>([
    LOOP_EXIT_STATUS.FAILED,
    LOOP_EXIT_STATUS.LIMIT_EXPIRED,
    LOOP_EXIT_STATUS.INTERRUPTED,
  ]);

  let { data }: { data: LoopGroupNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let loopStep = $derived(data.step ?? null);
  let isSelected = $derived(
    Boolean(loopStep?.step_key && ctx.selectedStepKey === loopStep.step_key),
  );
  let canRetryLoop = $derived(
    Boolean(
      loopStep &&
      ctx.onRetryWorkflow &&
      RETRYABLE_LOOP_EXIT_STATUSES.has(data.exitStatus) &&
      isRetryableWorkflowStepKey(loopStep.step_key),
    ),
  );
  let exitMeta = $derived(
    EXIT_BADGE_META[data.exitStatus] ??
      EXIT_BADGE_META[LOOP_EXIT_STATUS.RUNNING],
  );
  let containerTone = $derived(
    CONTAINER_CLASSES[data.exitStatus] ??
      CONTAINER_CLASSES[LOOP_EXIT_STATUS.RUNNING],
  );
  let iterationLabel = $derived(
    `${data.iterationCount} / ${data.iterationLimit} ${
      data.iterationLimit === 1 ? "iteration" : "iterations"
    }`,
  );
</script>

<div
  data-testid="timeline-loop-group"
  data-loop-group-key={data.groupKey}
  data-loop-exit-status={data.exitStatus}
  class="pointer-events-none flex size-full flex-col rounded-ui-2xl border border-dashed {isSelected
    ? TIMELINE_SELECTED_NODE_CLASSES
    : containerTone}"
>
  {#if loopStep}
    <div
      role="button"
      tabindex="0"
      aria-pressed={isSelected}
      data-testid="timeline-loop-group-header"
      data-step-key={loopStep.step_key}
      onclick={() => ctx.onSelectStep?.(loopStep)}
      onkeydown={(e) =>
        handleTimelineNodeKeydown(e, () => ctx.onSelectStep?.(loopStep))}
      class="pointer-events-auto flex w-full cursor-pointer flex-wrap items-center justify-between gap-ui-2 rounded-t-ui-2xl border-b border-border-subtle/70 bg-surface-base/75 px-ui-4 py-ui-2-5 text-left transition hover:bg-surface-base focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
    >
      <div class="flex min-w-0 items-center gap-ui-2">
        <span
          class="flex size-ui-6 shrink-0 items-center justify-center rounded-ui-full border border-border-default bg-surface-canvas text-text-secondary"
          aria-hidden="true"
        >
          <svg
            class="size-ui-3-5 {data.exitStatus === LOOP_EXIT_STATUS.RUNNING
              ? 'animate-spin'
              : ''}"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
            <path d="M21 3v5h-5" />
          </svg>
        </span>
        <span class="truncate text-ui-xs font-semibold text-text-strong">
          {data.label}
        </span>
        <Badge
          data-testid="loop-group-iteration-count"
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.XS}
          class="border border-border-default bg-surface-canvas font-ui-mono text-text-primary"
        >
          {iterationLabel}
        </Badge>
        <Badge
          data-testid="loop-group-exit-status"
          variant={exitMeta.variant}
          size={BADGE_SIZE.XS}
          class="gap-ui-1 rounded-ui-full font-medium"
          title={data.exitLabel || undefined}
        >
          {#if data.exitStatus === LOOP_EXIT_STATUS.RUNNING}
            <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
            ></span>
          {/if}
          {exitMeta.label}
        </Badge>
      </div>

      <div class="flex shrink-0 items-center gap-ui-1-5">
        {#if canRetryLoop}
          <Button
            variant={BUTTON_VARIANT.DANGER}
            size={BUTTON_SIZE.SM}
            data-testid="loop-group-retry-button"
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              if (loopStep?.step_key) {
                ctx.onRetryWorkflow?.(loopStep.step_key);
              }
            }}
            onkeydown={(e: KeyboardEvent) => {
              e.stopPropagation();
            }}
            disabled={ctx.rerunningSetup}
            title="Retry loop from iteration 1"
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            Retry loop
          </Button>
        {/if}
        {#if data.totalCost > 0}
          <Badge
            data-testid="loop-group-cost"
            variant={BADGE_VARIANT.SUCCESS}
            size={BADGE_SIZE.XS}
            class="font-ui-mono"
          >
            {formatCostUsd(data.totalCost)}
          </Badge>
        {/if}
        {#if data.duration}
          <Badge
            data-testid="loop-group-duration"
            variant={BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.XS}
            class="border border-border-default/80 bg-surface-canvas font-ui-mono text-text-secondary"
            title={data.loopGroup?.startedAt && data.loopGroup?.completedAt
              ? `Started: ${formatExactDate(data.loopGroup.startedAt)}\nCompleted: ${formatExactDate(data.loopGroup.completedAt)}`
              : undefined}
          >
            {data.duration}
          </Badge>
        {:else if data.loopGroup?.startedAt}
          <time
            datetime={data.loopGroup.startedAt}
            title={formatExactDate(data.loopGroup.startedAt)}
            class="text-caption text-text-subtle"
          >
            {formatRelativeTime(data.loopGroup.startedAt, ctx.now)}
          </time>
        {/if}
      </div>
    </div>
  {:else}
    <div
      data-testid="timeline-loop-group-header"
      class="flex w-full flex-wrap items-center justify-between gap-ui-2 rounded-t-ui-2xl border-b border-border-subtle/70 bg-surface-base/75 px-ui-4 py-ui-2-5 text-left"
    >
      <div class="flex min-w-0 items-center gap-ui-2">
        <span class="truncate text-ui-xs font-semibold text-text-strong">
          {data.label}
        </span>
        <Badge
          data-testid="loop-group-iteration-count"
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.XS}
          class="border border-border-default bg-surface-canvas font-ui-mono text-text-primary"
        >
          {iterationLabel}
        </Badge>
        <Badge
          data-testid="loop-group-exit-status"
          variant={exitMeta.variant}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full font-medium"
        >
          {exitMeta.label}
        </Badge>
      </div>
    </div>
  {/if}

  {#if data.iterationCount === 0}
    <div
      class="flex flex-1 items-center justify-center px-ui-4 py-ui-3 text-ui-xs text-text-muted"
    >
      {data.exitLabel || "No iterations executed"}
    </div>
  {/if}
</div>
