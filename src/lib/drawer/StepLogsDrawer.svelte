<script module>
  import { BADGE_VARIANT } from "$lib/ui";

  export const STEP_TYPE = Object.freeze({
    AI_AGENT: "ai_agent",
    SLACK_NOTIFICATION: "slack_notification",
  });

  export const STEP_STATUS = Object.freeze({
    COMPLETED: "completed",
    IN_PROGRESS: "in_progress",
    FAILED: "failed",
  });

  const STEP_KEY = Object.freeze({
    PROJECT_SETUP: "project_setup",
  });

  const STEP_STATUS_BADGE_VARIANT = Object.freeze({
    [STEP_STATUS.COMPLETED]: BADGE_VARIANT.SUCCESS,
    [STEP_STATUS.IN_PROGRESS]: BADGE_VARIANT.ACCENT,
    [STEP_STATUS.FAILED]: BADGE_VARIANT.DANGER,
  });
</script>

<script>
  import { formatExactDate } from "../date.js";
  import MarkdownContent from "../MarkdownContent.svelte";
  import { statusLabel } from "../stepStatus.js";
  import {
    BADGE_SIZE,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";

  let {
    open = false,
    step,
    rerunningSetup = false,
    onRerunSetup,
    onRetrySlackNotification,
  } = $props();

  let logContainer = $state(null);
  let scrollRafId = null;

  let statusBadgeVariant = $derived(
    STEP_STATUS_BADGE_VARIANT[step?.status] ?? BADGE_VARIANT.NEUTRAL,
  );

  let slackNotificationMeta = $derived.by(() => {
    if (
      step?.step_type !== STEP_TYPE.SLACK_NOTIFICATION ||
      !step?.config_json
    ) {
      return null;
    }
    try {
      return JSON.parse(step.config_json);
    } catch (err) {
      console.warn("Invalid slack_notification config_json:", err);
      return null;
    }
  });

  function cancelPendingLogScroll() {
    if (scrollRafId !== null) {
      cancelAnimationFrame(scrollRafId);
      scrollRafId = null;
    }
  }

  $effect(() => {
    return () => cancelPendingLogScroll();
  });

  $effect(() => {
    const logs = step?.logs;
    const isLogsOpen = open;
    const container = logContainer;

    if (!isLogsOpen || logs === undefined || !container) {
      cancelPendingLogScroll();
      return;
    }

    if (scrollRafId === null) {
      scrollRafId = requestAnimationFrame(() => {
        scrollRafId = null;
        if (open && logContainer) {
          logContainer.scrollTop = logContainer.scrollHeight;
        }
      });
    }
  });
</script>

<div
  class="flex shrink-0 flex-wrap items-center justify-between gap-ui-2 border-b border-border-subtle/80 bg-surface-canvas/40 px-ui-5 py-ui-3"
>
  <div class="flex min-w-0 items-center gap-ui-2">
    <Badge variant={statusBadgeVariant} size={BADGE_SIZE.SM} class="gap-ui-1-5">
      {#if step.status === STEP_STATUS.IN_PROGRESS}
        <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
        ></span>
      {/if}
      {statusLabel(step.status)}
    </Badge>
    {#if step.subtitle}
      <span class="truncate font-ui-mono text-ui-xs text-text-muted">
        {step.subtitle}
      </span>
    {/if}
  </div>

  {#if step.step_key === STEP_KEY.PROJECT_SETUP && step.status !== STEP_STATUS.IN_PROGRESS && onRerunSetup}
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.SM}
      onclick={onRerunSetup}
      disabled={rerunningSetup}
      class="px-ui-2-5 py-ui-1 text-caption"
    >
      {rerunningSetup
        ? "Starting..."
        : step.status === STEP_STATUS.FAILED
          ? "Retry"
          : "Re-run"}
    </Button>
  {:else if step.step_type === STEP_TYPE.SLACK_NOTIFICATION && step.status !== STEP_STATUS.IN_PROGRESS && onRetrySlackNotification}
    <Button
      variant={BUTTON_VARIANT.SUBTLE}
      size={BUTTON_SIZE.SM}
      onclick={() => onRetrySlackNotification(step.step_key)}
      class="px-ui-2-5 py-ui-1 text-caption"
    >
      Retry notification
    </Button>
  {/if}
</div>

{#if slackNotificationMeta}
  <div
    class="shrink-0 space-y-ui-2-5 border-b border-border-subtle/80 bg-surface-subtle px-ui-5 py-ui-3-5 text-ui-xs"
  >
    <div
      class="flex flex-wrap items-center gap-ui-3 text-caption text-text-muted"
    >
      {#if slackNotificationMeta.workspace_name}
        <span>
          Workspace: <span class="font-medium text-text-secondary">
            {slackNotificationMeta.workspace_name}
          </span>
        </span>
      {/if}
      <span>
        Channel: <span class="font-ui-mono text-accent-hover">
          {slackNotificationMeta.channel_id}
        </span>
      </span>
    </div>
    <div>
      <p class="mb-ui-1 text-caption font-medium text-text-muted">
        {slackNotificationMeta.sent_message
          ? "Sent Message"
          : "Message Template (Pending)"}
      </p>
      <div
        class="max-h-48 overflow-auto rounded-ui-lg border border-border-subtle bg-surface-canvas p-ui-3 font-ui-mono text-ui-xs wrap-break-word whitespace-pre-wrap text-text-primary"
      >
        {slackNotificationMeta.sent_message ??
          slackNotificationMeta.message_template}
      </div>
    </div>
  </div>
{/if}

{#if step.started_at || step.completed_at}
  <div
    class="flex shrink-0 flex-wrap gap-x-ui-4 gap-y-ui-1 border-b border-border-subtle/60 px-ui-5 py-ui-2 text-caption text-text-subtle"
  >
    {#if step.started_at}
      <span>
        Started: <span class="text-text-muted">
          {formatExactDate(step.started_at)}
        </span>
      </span>
    {/if}
    {#if step.completed_at}
      <span>
        Finished: <span class="text-text-muted">
          {formatExactDate(step.completed_at)}
        </span>
      </span>
    {/if}
  </div>
{/if}

<div
  bind:this={logContainer}
  data-testid="step-logs-output"
  class="min-h-0 flex-1 overflow-auto bg-surface-canvas p-ui-4"
>
  {#if step.logs?.trim()}
    {#if step.step_type === STEP_TYPE.AI_AGENT}
      <MarkdownContent content={step.logs} />
    {:else}
      <pre
        class="font-ui-mono text-ui-xs/relaxed wrap-break-word whitespace-pre-wrap text-text-secondary">{step.logs}</pre>
    {/if}
  {:else}
    <p class="font-ui-mono text-ui-xs text-text-subtle">
      {step.status === STEP_STATUS.IN_PROGRESS
        ? "Waiting for output..."
        : "No log output recorded."}
    </p>
  {/if}
</div>
