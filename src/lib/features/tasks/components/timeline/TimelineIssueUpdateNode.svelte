<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import {
    isRetryableFailureStatus,
    statusLabel,
    STEP_STATUS,
    stepStatusBadgeVariant,
  } from "../../stepStatus.js";
  import type { TimelineStepLike } from "../../timeline.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";
  import {
    handleTimelineNodeKeydown,
    TIMELINE_SELECTED_NODE_CLASSES,
  } from "./timelineNodeSelection.js";

  interface IssueUpdateNodeData {
    step: TimelineStepLike;
    stepKey: string;
    parentStepKey: string;
  }

  let { data }: { data: IssueUpdateNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let issueUpdateStep = $derived(data.step);
  let isSelected = $derived(ctx.selectedStepKey === issueUpdateStep?.step_key);
  let isInterrupted = $derived(
    issueUpdateStep?.status === STEP_STATUS.INTERRUPTED,
  );
</script>

<div class="relative w-full" data-testid="timeline-issue-update-node">
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-hover/60 bg-surface-canvas"
  />

  <div
    role="button"
    tabindex="0"
    aria-pressed={isSelected}
    onclick={() => ctx.onSelectStep?.(issueUpdateStep)}
    onkeydown={(e) =>
      handleTimelineNodeKeydown(e, () => ctx.onSelectStep?.(issueUpdateStep))}
    class="flex w-full cursor-pointer flex-wrap items-center justify-between gap-ui-2 rounded-ui-lg border px-ui-3-5 py-ui-2-5 text-left transition focus-visible:ring-2 focus-visible:ring-accent-hover focus-visible:outline-none {isSelected
      ? TIMELINE_SELECTED_NODE_CLASSES
      : 'border-border-default bg-surface-subtle hover:border-accent-hover/45 hover:bg-surface-base/80'}"
  >
    <div class="flex min-w-0 items-center gap-ui-2">
      <Badge
        variant={BADGE_VARIANT.ACCENT}
        size={BADGE_SIZE.XS}
        class="tracking-wide uppercase"
      >
        Issue
      </Badge>
      <span class="truncate text-ui-xs font-medium text-text-primary">
        {issueUpdateStep.title}
      </span>
      <Badge
        variant={stepStatusBadgeVariant(issueUpdateStep.status)}
        size={BADGE_SIZE.XS}
        class="gap-ui-1 rounded-ui-full px-ui-2 font-medium"
      >
        {#if issueUpdateStep.status === STEP_STATUS.IN_PROGRESS}
          <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
          ></span>
        {/if}
        {statusLabel(issueUpdateStep.status)}
      </Badge>
    </div>

    {#if issueUpdateStep.status !== STEP_STATUS.IN_PROGRESS && ctx.onRetryIssueUpdate}
      <div class="flex shrink-0 items-center gap-ui-2">
        <Button
          variant={isRetryableFailureStatus(issueUpdateStep.status)
            ? BUTTON_VARIANT.DANGER
            : BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          onclick={(e: MouseEvent) => {
            e.stopPropagation();
            if (issueUpdateStep.step_key) {
              ctx.onRetryIssueUpdate?.(issueUpdateStep.step_key);
            }
          }}
          class="rounded-ui-sm px-ui-2 py-0.5 text-caption"
        >
          Retry
        </Button>
      </div>
    {/if}

    {#if isInterrupted && issueUpdateStep.subtitle}
      <p
        class="w-full truncate font-ui-mono text-caption text-status-warning-text"
      >
        {issueUpdateStep.subtitle}
      </p>
    {/if}
  </div>
</div>
