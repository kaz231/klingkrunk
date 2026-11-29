<script>
  import { formatExactDate } from "../date.js";
  import { statusBadgeClasses, statusLabel } from "../stepStatus.js";

  let {
    open = false,
    step,
    rerunningSetup = false,
    onRerunSetup,
    onRetrySlackNotification,
  } = $props();

  let logContainer = $state(null);
  let scrollRafId = null;

  let slackNotificationMeta = $derived.by(() => {
    if (step?.step_type !== "slack_notification" || !step?.config_json) {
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
  class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/40 px-5 py-3"
>
  <div class="flex min-w-0 items-center gap-2">
    <span
      class="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium {statusBadgeClasses(
        step.status,
      )}"
    >
      {#if step.status === "in_progress"}
        <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400"></span>
      {/if}
      {statusLabel(step.status)}
    </span>
    {#if step.subtitle}
      <span class="truncate font-mono text-xs text-slate-400">
        {step.subtitle}
      </span>
    {/if}
  </div>

  {#if step.step_key === "project_setup" && step.status !== "in_progress" && onRerunSetup}
    <button
      type="button"
      onclick={onRerunSetup}
      disabled={rerunningSetup}
      class="cursor-pointer rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {rerunningSetup
        ? "Starting..."
        : step.status === "failed"
          ? "Retry"
          : "Re-run"}
    </button>
  {:else if step.step_type === "slack_notification" && step.status !== "in_progress" && onRetrySlackNotification}
    <button
      type="button"
      onclick={() => onRetrySlackNotification(step.step_key)}
      class="cursor-pointer rounded-md border border-fuchsia-500/40 bg-fuchsia-500/10 px-2.5 py-1 text-[11px] font-medium text-fuchsia-200 transition hover:bg-fuchsia-500/20"
    >
      Retry notification
    </button>
  {/if}
</div>

{#if slackNotificationMeta}
  <div
    class="shrink-0 space-y-2.5 border-b border-slate-800/80 bg-slate-900/40 px-5 py-3.5 text-xs"
  >
    <div class="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
      {#if slackNotificationMeta.workspace_name}
        <span>
          Workspace: <span class="font-medium text-slate-200">
            {slackNotificationMeta.workspace_name}
          </span>
        </span>
      {/if}
      <span>
        Channel: <span class="font-mono text-fuchsia-300">
          {slackNotificationMeta.channel_id}
        </span>
      </span>
    </div>
    <div>
      <p class="mb-1 text-[11px] font-medium text-slate-400">
        {slackNotificationMeta.sent_message
          ? "Sent Message"
          : "Message Template (Pending)"}
      </p>
      <div
        class="max-h-48 overflow-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-xs break-words whitespace-pre-wrap text-slate-100"
      >
        {slackNotificationMeta.sent_message ??
          slackNotificationMeta.message_template}
      </div>
    </div>
  </div>
{/if}

{#if step.started_at || step.completed_at}
  <div
    class="flex shrink-0 flex-wrap gap-x-4 gap-y-1 border-b border-slate-800/60 px-5 py-2 text-[11px] text-slate-500"
  >
    {#if step.started_at}
      <span>
        Started: <span class="text-slate-400">
          {formatExactDate(step.started_at)}
        </span>
      </span>
    {/if}
    {#if step.completed_at}
      <span>
        Finished: <span class="text-slate-400">
          {formatExactDate(step.completed_at)}
        </span>
      </span>
    {/if}
  </div>
{/if}

<div
  bind:this={logContainer}
  class="min-h-0 flex-1 overflow-auto bg-slate-950 p-4"
>
  {#if step.logs?.trim()}
    <pre
      class="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-slate-200">{step.logs}</pre>
  {:else}
    <p class="font-mono text-xs text-slate-500">
      {step.status === "in_progress"
        ? "Waiting for output..."
        : "No log output recorded."}
    </p>
  {/if}
</div>
