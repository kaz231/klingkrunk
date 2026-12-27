<script lang="ts">
  import { Button, BUTTON_SIZE, BUTTON_VARIANT } from "$lib/ui";
  import { formatRetryIn } from "$lib/shared/utils/date.js";
  import {
    computeProgressPercent,
    formatBytes,
  } from "$lib/shared/utils/format.js";
  import type { LlmDownloadProgressEvent } from "$lib/features/connectors";
  import {
    PR_POLL_STATUS,
    type PrPollStatusPayload,
  } from "$lib/features/tasks";

  interface Props {
    prPollStatus?: PrPollStatusPayload;
    llmDownload?: LlmDownloadProgressEvent | null;
    onCancelDownload?: () => void;
    onRetryPrPoll?: () => void;
  }

  let {
    prPollStatus = {
      status: PR_POLL_STATUS.IDLE,
      completed: 0,
      total: 0,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    },
    llmDownload = null,
    onCancelDownload,
    onRetryPrPoll,
  }: Props = $props();

  let footerNow = $state(Date.now());
  let pollBarEl = $state<HTMLElement | null>(null);
  let downloadBarEl = $state<HTMLElement | null>(null);

  const isPrRateLimited = $derived(
    prPollStatus?.status === PR_POLL_STATUS.RATE_LIMITED,
  );
  const pollPct = $derived(
    prPollStatus?.total > 1
      ? computeProgressPercent(prPollStatus.completed, prPollStatus.total)
      : 0,
  );
  const downloadPct = $derived(
    computeProgressPercent(
      llmDownload?.downloadedBytes,
      llmDownload?.totalBytes,
    ),
  );

  $effect(() => {
    if (!isPrRateLimited) return;
    footerNow = Date.now();
    const id = setInterval(() => {
      footerNow = Date.now();
    }, 1_000);
    return () => clearInterval(id);
  });

  $effect(() => {
    if (!pollBarEl) return;
    pollBarEl.style.setProperty("--progress-pct", `${pollPct}%`);
  });

  $effect(() => {
    if (!downloadBarEl) return;
    downloadBarEl.style.setProperty("--progress-pct", `${downloadPct}%`);
  });
</script>

<footer
  class="flex h-8 shrink-0 items-center justify-between gap-ui-4 border-t border-border-subtle bg-surface-base/95 px-ui-4 text-ui-xs text-text-secondary"
  aria-live="polite"
>
  <div class="flex min-w-0 items-center gap-ui-2-5">
    {#if prPollStatus.status === PR_POLL_STATUS.POLLING}
      <span
        class="size-2 shrink-0 animate-pulse rounded-ui-full bg-accent-hover"
      ></span>
      <span class="truncate font-medium text-text-primary">
        GitHub: Polling{prPollStatus.total > 1
          ? ` (${prPollStatus.completed}/${prPollStatus.total})`
          : ""}
      </span>
      <div
        class="h-1.5 w-28 shrink-0 overflow-hidden rounded-ui-full bg-surface-elevated"
        role="progressbar"
        aria-label="GitHub polling progress"
        aria-valuemin={0}
        aria-valuemax={prPollStatus.total > 1 ? prPollStatus.total : undefined}
        aria-valuenow={prPollStatus.total > 1
          ? prPollStatus.completed
          : undefined}
      >
        {#if prPollStatus.total > 1}
          <div
            bind:this={pollBarEl}
            data-progress-fill=""
            class="h-full rounded-ui-full bg-accent-primary transition-all duration-150"
          ></div>
        {:else}
          <div
            class="size-full animate-pulse rounded-ui-full bg-accent-primary/80"
          ></div>
        {/if}
      </div>
    {:else if prPollStatus.status === PR_POLL_STATUS.RATE_LIMITED}
      <span class="size-2 shrink-0 rounded-ui-full bg-status-warning"></span>
      <span class="truncate text-status-warning-text">
        GitHub: Rate limited{#if prPollStatus.rateLimitedUntilMs}
          <span class="text-status-warning-text/80">
            · {formatRetryIn(prPollStatus.rateLimitedUntilMs, footerNow)}
          </span>
        {/if}
      </span>
    {:else if prPollStatus.status === PR_POLL_STATUS.OFFLINE}
      <Button
        variant={BUTTON_VARIANT.DANGER}
        size={BUTTON_SIZE.SM}
        onclick={() => onRetryPrPoll?.()}
      >
        <span
          class="size-2 shrink-0 rounded-ui-full bg-status-danger"
          aria-hidden="true"
        ></span>
        <span>GitHub: Offline</span>
        <span class="text-status-danger-text/80">· Retry</span>
      </Button>
    {:else}
      <span
        class="size-2 shrink-0 rounded-ui-full {prPollStatus.lastPolledAtMs
          ? 'bg-status-success'
          : 'bg-text-subtle'}"
      ></span>
      <span class="truncate text-text-muted">
        <span class="font-medium text-text-secondary">GitHub: Idle</span>
        <span>
          · {prPollStatus.total}
          {prPollStatus.total === 1 ? "PR" : "PRs"}
        </span>
      </span>
    {/if}
  </div>

  {#if llmDownload}
    {@const isVerifying = llmDownload.status === "verifying"}
    <div
      class="flex shrink-0 items-center gap-ui-3 border-l border-border-subtle pl-ui-4"
    >
      <div class="flex items-center gap-ui-2">
        <span
          class="size-2 shrink-0 animate-pulse rounded-ui-full bg-accent-hover"
        ></span>
        <span class="max-w-48 truncate font-medium text-text-primary">
          {isVerifying
            ? `Verifying ${llmDownload.modelName}...`
            : `Downloading ${llmDownload.modelName}`}
        </span>
      </div>
      {#if !isVerifying}
        <span class="font-ui-mono text-caption text-text-muted">
          {formatBytes(llmDownload.downloadedBytes)} / {formatBytes(
            llmDownload.totalBytes,
          )}
        </span>
      {/if}
      <div
        class="h-1.5 w-32 overflow-hidden rounded-ui-full bg-surface-elevated"
      >
        <div
          bind:this={downloadBarEl}
          data-progress-fill=""
          class="h-full rounded-ui-full bg-accent-primary transition-all duration-150"
        ></div>
      </div>
      <span
        class="w-8 text-right font-ui-mono text-caption text-text-secondary"
      >
        {downloadPct}%
      </span>
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        disabled={isVerifying}
        onclick={() => onCancelDownload?.()}
      >
        Cancel
      </Button>
    </div>
  {/if}
</footer>

<style>
  [data-progress-fill] {
    width: var(--progress-pct, 0%);
  }
</style>
