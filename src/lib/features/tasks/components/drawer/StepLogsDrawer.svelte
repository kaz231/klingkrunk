<script module lang="ts">
  import { logger } from "$lib/transport/index.js";
  import {
    parseFailureStepConfig,
    STEP_TYPE_AI_AGENT,
    STEP_TYPE_FAILURE_SUB_WORKFLOW,
    type TimelineStepLike,
  } from "../../timeline.js";

  export const STEP_TYPE = Object.freeze({
    AI_AGENT: STEP_TYPE_AI_AGENT,
    SLACK_NOTIFICATION: "slack_notification",
    ISSUE_UPDATE: "issue_update",
    FAILURE_SUB_WORKFLOW: STEP_TYPE_FAILURE_SUB_WORKFLOW,
  } as const);

  const STEP_KEY = Object.freeze({
    PROJECT_SETUP: "project_setup",
  } as const);

  interface SlackNotificationMeta {
    workspace_name?: string;
    channel_id?: string;
    sent_message?: string | null;
    message_template?: string;
  }

  interface IssueUpdateMeta {
    provider?: string;
    issue_key?: string;
    status?: string;
    assigned_user?: string;
    status_condition?: string;
    skip_if_failed?: boolean;
    error?: string;
  }
</script>

<script lang="ts">
  import { formatExactDate } from "$lib/shared/utils/date.js";
  import {
    isRetryableFailureStatus,
    statusLabel,
    STEP_STATUS,
    stepStatusBadgeVariant,
  } from "../../stepStatus.js";
  import {
    ALERT_SIZE,
    ALERT_VARIANT,
    Alert,
    BADGE_SIZE,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
    MarkdownContent,
  } from "$lib/ui";

  interface Props {
    open?: boolean;
    step: TimelineStepLike;
    rerunningSetup?: boolean;
    onRerunSetup?: () => void;
    onRetrySlackNotification?: (stepKey: string) => void;
    onRetryIssueUpdate?: (stepKey: string) => void;
  }

  let {
    open = false,
    step,
    rerunningSetup = false,
    onRerunSetup,
    onRetrySlackNotification,
    onRetryIssueUpdate,
  }: Props = $props();

  let logContainer = $state<HTMLElement | null>(null);
  let scrollRafId: number | null = null;

  let statusBadgeVariant = $derived(stepStatusBadgeVariant(step?.status));

  let slackNotificationMeta = $derived.by((): SlackNotificationMeta | null => {
    if (
      step?.step_type !== STEP_TYPE.SLACK_NOTIFICATION ||
      !step?.config_json
    ) {
      return null;
    }
    try {
      return JSON.parse(step.config_json) as SlackNotificationMeta;
    } catch (err) {
      logger.warn(
        "features.tasks",
        "Invalid slack_notification config_json",
        { step_key: step?.step_key ?? null },
        err,
      );
      return null;
    }
  });

  let failureSubWorkflowMeta = $derived.by(() => {
    if (step?.step_type !== STEP_TYPE.FAILURE_SUB_WORKFLOW) {
      return null;
    }
    return parseFailureStepConfig(step);
  });

  let issueUpdateMeta = $derived.by((): IssueUpdateMeta | null => {
    if (step?.step_type !== STEP_TYPE.ISSUE_UPDATE || !step?.config_json) {
      return null;
    }
    try {
      return JSON.parse(step.config_json) as IssueUpdateMeta;
    } catch (err) {
      logger.warn(
        "features.tasks",
        "Invalid issue_update config_json",
        { step_key: step?.step_key ?? null },
        err,
      );
      return null;
    }
  });

  function cancelPendingLogScroll(): void {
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
      <span
        class="truncate font-ui-mono text-ui-xs {step.status ===
        STEP_STATUS.INTERRUPTED
          ? 'text-status-warning-text'
          : 'text-text-muted'}"
      >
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
        : isRetryableFailureStatus(step.status)
          ? "Retry"
          : "Re-run"}
    </Button>
  {:else if step.step_type === STEP_TYPE.SLACK_NOTIFICATION && step.status !== STEP_STATUS.IN_PROGRESS && onRetrySlackNotification}
    <Button
      variant={BUTTON_VARIANT.SUBTLE}
      size={BUTTON_SIZE.SM}
      onclick={() => step.step_key && onRetrySlackNotification?.(step.step_key)}
      class="px-ui-2-5 py-ui-1 text-caption"
    >
      Retry notification
    </Button>
  {:else if step.step_type === STEP_TYPE.ISSUE_UPDATE && step.status !== STEP_STATUS.IN_PROGRESS && onRetryIssueUpdate}
    <Button
      variant={BUTTON_VARIANT.SUBTLE}
      size={BUTTON_SIZE.SM}
      onclick={() => step.step_key && onRetryIssueUpdate?.(step.step_key)}
      class="px-ui-2-5 py-ui-1 text-caption"
    >
      Retry issue update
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

{#if failureSubWorkflowMeta}
  <div
    data-testid="failure-sub-workflow-drawer-meta"
    class="shrink-0 space-y-ui-2-5 border-b border-border-subtle/80 bg-surface-subtle px-ui-5 py-ui-3-5 text-ui-xs"
  >
    <div
      class="flex flex-wrap items-center gap-ui-3 text-caption text-text-muted"
    >
      <span>
        Tries used: <span class="font-ui-mono font-medium text-text-primary">
          {failureSubWorkflowMeta.try_count ?? 1} / {failureSubWorkflowMeta.retry_limit ??
            0}
        </span>
      </span>
      {#if failureSubWorkflowMeta.parent_step_key}
        <span>
          Parent step: <span class="font-ui-mono text-text-secondary">
            {failureSubWorkflowMeta.parent_step_key}
          </span>
        </span>
      {/if}
    </div>
    {#if failureSubWorkflowMeta.script_output}
      <div>
        <p class="mb-ui-1 text-caption font-medium text-text-muted">
          Latest Script Failure Output
        </p>
        <div
          class="max-h-48 overflow-auto rounded-ui-lg border border-border-subtle bg-surface-canvas p-ui-3 font-ui-mono text-ui-xs wrap-break-word whitespace-pre-wrap text-text-primary"
        >
          {failureSubWorkflowMeta.script_output}
        </div>
      </div>
    {/if}
  </div>
{/if}

{#if issueUpdateMeta}
  <div
    data-testid="issue-update-drawer-meta"
    class="shrink-0 space-y-ui-2-5 border-b border-border-subtle/80 bg-surface-subtle px-ui-5 py-ui-3-5 text-ui-xs"
  >
    <div
      class="flex flex-wrap items-center gap-ui-3 text-caption text-text-muted"
    >
      {#if issueUpdateMeta.provider}
        <span>
          Provider: <span class="font-medium text-text-secondary uppercase">
            {issueUpdateMeta.provider}
          </span>
        </span>
      {/if}
      {#if issueUpdateMeta.issue_key}
        <span>
          Issue: <span class="font-ui-mono text-accent-hover">
            {issueUpdateMeta.issue_key}
          </span>
        </span>
      {/if}
      <span>
        Target status: <span class="font-ui-mono text-text-primary">
          {issueUpdateMeta.status}
        </span>
      </span>
      {#if issueUpdateMeta.assigned_user}
        <span>
          Assigned: <span class="font-medium text-text-secondary">
            {issueUpdateMeta.assigned_user}
          </span>
        </span>
      {/if}
      {#if issueUpdateMeta.status_condition}
        <span>
          Condition: <span class="font-ui-mono text-text-secondary">
            {issueUpdateMeta.status_condition}
          </span>
        </span>
      {/if}
      {#if issueUpdateMeta.skip_if_failed}
        <span>
          Failure policy: <span class="text-text-secondary">
            Skip if failed
          </span>
        </span>
      {/if}
    </div>
    {#if issueUpdateMeta.error}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.SM}
        data-testid="issue-update-drawer-error"
      >
        {issueUpdateMeta.error}
      </Alert>
    {/if}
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
