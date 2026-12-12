<script>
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
    slackStatusLabel,
    STEP_STATUS,
    stepStatusBadgeVariant,
  } from "../stepStatus.js";
  import { TIMELINE_HANDLE } from "../timelineGraph.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";

  let { data } = $props();

  const ctx = getTimelineFlowContext();

  let notifyStep = $derived(data.step);
  let isNotifySelected = $derived(ctx.selectedStepKey === notifyStep?.step_key);
  let isInterrupted = $derived(notifyStep?.status === STEP_STATUS.INTERRUPTED);
</script>

<div class="relative w-full" data-testid="timeline-slack-node">
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-notify/60 bg-surface-canvas"
  />

  <div
    role="button"
    tabindex="0"
    onclick={() => ctx.onSelectStep?.(notifyStep)}
    onkeydown={(e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        ctx.onSelectStep?.(notifyStep);
      }
    }}
    class="group/notify flex w-full cursor-pointer flex-wrap items-center justify-between gap-ui-2 rounded-ui-lg border px-ui-3-5 py-ui-2-5 text-left transition focus-visible:ring-2 focus-visible:ring-accent-notify focus-visible:outline-none {isNotifySelected
      ? 'border-accent-notify/60 bg-surface-base/90 ring-1 ring-accent-notify/30'
      : 'border-accent-notify/25 bg-surface-subtle hover:border-accent-notify/45 hover:bg-surface-base/80'}"
  >
    <div class="flex min-w-0 items-center gap-ui-2">
      <Badge
        variant={BADGE_VARIANT.NOTIFY}
        size={BADGE_SIZE.XS}
        class="tracking-wide uppercase"
      >
        Slack
      </Badge>
      <span class="truncate text-ui-xs font-medium text-text-primary">
        {notifyStep.title}
      </span>
      <Badge
        variant={stepStatusBadgeVariant(notifyStep.status)}
        size={BADGE_SIZE.XS}
        class="gap-ui-1 rounded-ui-full px-ui-2 font-medium"
      >
        {#if notifyStep.status === STEP_STATUS.IN_PROGRESS}
          <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
          ></span>
        {/if}
        {slackStatusLabel(notifyStep.status)}
      </Badge>
    </div>

    <div class="flex shrink-0 items-center gap-ui-2">
      {#if notifyStep.status !== STEP_STATUS.IN_PROGRESS && ctx.onRetrySlackNotification}
        <Button
          variant={isRetryableFailureStatus(notifyStep.status)
            ? BUTTON_VARIANT.DANGER
            : BUTTON_VARIANT.SECONDARY}
          size={BUTTON_SIZE.SM}
          onclick={(e) => {
            e.stopPropagation();
            ctx.onRetrySlackNotification(notifyStep.step_key);
          }}
          class="rounded-ui-sm px-ui-2 py-0.5 text-caption"
        >
          Retry
        </Button>
      {/if}
      <span
        class="text-caption font-medium text-accent-notify-text opacity-80 transition group-hover/notify:opacity-100"
      >
        {isNotifySelected ? "Viewing message" : "View message →"}
      </span>
    </div>

    {#if isInterrupted && notifyStep.subtitle}
      <p
        class="w-full truncate font-ui-mono text-caption text-status-warning-text"
      >
        {notifyStep.subtitle}
      </p>
    {/if}
  </div>
</div>
