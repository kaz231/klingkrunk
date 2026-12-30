<script lang="ts">
  import { onDestroy } from "svelte";
  import type { ActionReturn } from "svelte/action";
  import { logger } from "$lib/transport/index.js";
  import {
    cancelLlmDownload,
    clearLlmUsageLogs,
    deleteLlmModel,
    downloadLlmModel,
    listLlmUsageLogs,
    onLlmUsageRecorded,
    type LlmDownloadProgressEvent,
    type LlmModelInfo,
    type LlmUsageLog,
  } from "$lib/features/connectors";
  import { formatBytes, formatDurationMs } from "$lib/shared/utils/format.js";
  import {
    computeModelDownloadState,
    formatUsageTokenSummary,
    summarizeUsageLogs,
  } from "../llmUsage.js";

  interface Props {
    open?: boolean;
    llmModels?: LlmModelInfo[];
    llmDownload?: LlmDownloadProgressEvent | null;
    onLlmChange?: (() => Promise<unknown> | void) | undefined;
  }

  let {
    open = false,
    llmModels = [],
    llmDownload = null,
    onLlmChange = undefined,
  }: Props = $props();

  let llmActionError = $state("");
  let busyModelId = $state<string | null>(null);
  let usageLogs = $state<LlmUsageLog[]>([]);
  let loadingUsage = $state(false);
  let usageReqSeq = 0;
  let disposed = false;

  function progressWidth(node: HTMLElement, pct: number): ActionReturn<number> {
    node.style.setProperty("--progress-pct", `${pct}%`);
    return {
      update(nextPct: number) {
        node.style.setProperty("--progress-pct", `${nextPct}%`);
      },
    };
  }

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));
  let usageSummary = $derived(summarizeUsageLogs(usageLogs));

  async function loadUsageLogs(): Promise<void> {
    const seq = ++usageReqSeq;
    loadingUsage = true;
    try {
      const logs = await listLlmUsageLogs(30);
      if (disposed || !isOpen || seq !== usageReqSeq) return;
      usageLogs = logs;
    } catch (err) {
      if (!disposed && seq === usageReqSeq) {
        logger.warn(
          "features.settings",
          "Failed to load LLM usage logs",
          undefined,
          err,
        );
      }
    } finally {
      if (!disposed && seq === usageReqSeq) {
        loadingUsage = false;
      }
    }
  }

  async function handleClearUsageLogs(): Promise<void> {
    const clearSeq = ++usageReqSeq;
    loadingUsage = false;
    try {
      await clearLlmUsageLogs();
      if (disposed || clearSeq !== usageReqSeq) return;
      usageLogs = [];
    } catch (err) {
      if (!disposed && clearSeq === usageReqSeq) {
        llmActionError = String(err);
      }
    }
  }

  $effect(() => {
    if (!isOpen) return;
    llmActionError = "";
    loadUsageLogs();
    return onLlmUsageRecorded(() => {
      loadUsageLogs();
    });
  });

  async function handleDownloadModel(modelId: string): Promise<void> {
    busyModelId = modelId;
    llmActionError = "";
    try {
      await downloadLlmModel(modelId);
      await onLlmChange?.();
    } catch (err) {
      if (!disposed) llmActionError = String(err);
    } finally {
      if (!disposed) busyModelId = null;
    }
  }

  async function handleCancelDownload(modelId: string): Promise<void> {
    llmActionError = "";
    try {
      await cancelLlmDownload(modelId);
    } catch (err) {
      if (!disposed) llmActionError = String(err);
    }
  }

  async function handleDeleteModel(modelId: string): Promise<void> {
    busyModelId = modelId;
    llmActionError = "";
    try {
      await deleteLlmModel(modelId);
      await onLlmChange?.();
    } catch (err) {
      if (!disposed) llmActionError = String(err);
    } finally {
      if (!disposed) busyModelId = null;
    }
  }
</script>

<div class="space-y-4">
  <p class="text-xs text-text-muted">
    Local LLM models are optional and run embedded on your machine. Downloaded
    models are stored in
    <span class="font-mono text-text-secondary">~/.sfapp/llms</span>.
  </p>

  {#if llmActionError}
    <div
      class="rounded-lg border border-status-danger-border bg-status-danger-subtle px-3 py-2 text-xs text-status-danger-text"
    >
      {llmActionError}
    </div>
  {/if}

  {#each llmModels as model (model.id)}
    {@const dlState = computeModelDownloadState(model, llmDownload)}
    {@const isDownloading = dlState.isDownloading}
    {@const isInstalled = dlState.isInstalled}
    {@const downloaded = dlState.downloadedBytes}
    {@const total = dlState.totalBytes}
    {@const pct = dlState.progressPercent}
    {@const isVerifying = dlState.isVerifying}

    <div
      class="rounded-xl border border-border-subtle bg-surface-canvas/60 p-5"
    >
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2.5">
            <h4 class="text-sm font-semibold text-text-strong">
              {model.name}
            </h4>
            <span
              class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-caption font-medium {isInstalled
                ? 'bg-status-success-subtle text-status-success-text ring-1 ring-status-success-border'
                : isDownloading
                  ? 'bg-accent-subtle text-accent-hover ring-1 ring-accent-border'
                  : 'bg-surface-elevated text-text-muted'}"
            >
              <span
                class="size-1.5 rounded-full {isInstalled
                  ? 'bg-status-success'
                  : isDownloading
                    ? 'bg-accent-hover'
                    : 'bg-text-subtle'}"
              ></span>
              {isInstalled
                ? "Installed"
                : isDownloading
                  ? isVerifying
                    ? "Verifying SHA-256"
                    : "Downloading"
                  : "Not installed"}
            </span>
          </div>

          <p class="mt-2 text-xs text-text-muted">
            {model.description}
          </p>

          <div
            class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-caption text-text-subtle"
          >
            <span>
              Size: {formatBytes(
                model.installedBytes ?? model.expectedSizeBytes,
              )}
            </span>
            <span class="max-w-full truncate font-mono" title={model.localPath}>
              {model.filename}
            </span>
          </div>
        </div>

        {#if isInstalled}
          <button
            type="button"
            disabled={busyModelId === model.id}
            onclick={() => handleDeleteModel(model.id)}
            class="shrink-0 cursor-pointer rounded-lg border border-status-danger-border bg-status-danger-subtle px-3 py-1.5 text-xs font-medium text-status-danger-text transition hover:bg-status-danger-subtle disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyModelId === model.id ? "Removing..." : "Delete"}
          </button>
        {:else if isDownloading}
          <button
            type="button"
            disabled={isVerifying}
            onclick={() => handleCancelDownload(model.id)}
            class="shrink-0 cursor-pointer rounded-lg border border-border-default bg-surface-elevated px-3 py-1.5 text-xs font-medium text-text-secondary transition hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
        {:else}
          <button
            type="button"
            disabled={busyModelId === model.id}
            onclick={() => handleDownloadModel(model.id)}
            class="shrink-0 cursor-pointer rounded-lg bg-accent-primary px-3.5 py-1.5 text-xs font-semibold text-text-inverse transition hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyModelId === model.id ? "Starting..." : "Download"}
          </button>
        {/if}
      </div>

      {#if isDownloading}
        <div class="mt-4 border-t border-border-subtle/80 pt-3">
          <div
            class="mb-1.5 flex items-center justify-between text-caption text-text-muted"
          >
            <span>
              {isVerifying
                ? "Verifying SHA-256 checksum..."
                : `${formatBytes(downloaded)} / ${formatBytes(total)}`}
            </span>
            <span class="font-mono text-text-secondary">{pct}%</span>
          </div>
          <div
            class="h-1.5 w-full overflow-hidden rounded-full bg-surface-elevated"
          >
            <div
              use:progressWidth={pct}
              data-progress-fill=""
              class="h-full rounded-full bg-accent-primary transition-all duration-150"
            ></div>
          </div>
        </div>
      {/if}
    </div>
  {/each}

  <div class="rounded-xl border border-border-subtle bg-surface-canvas/60 p-5">
    <div class="flex items-center justify-between gap-3">
      <div>
        <h4 class="text-sm font-semibold text-text-strong">
          Profiler &amp; Usage
        </h4>
        <p class="mt-0.5 text-xs text-text-muted">
          Execution timing and token stats for local LLM invocations.
        </p>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          disabled={loadingUsage}
          onclick={loadUsageLogs}
          class="cursor-pointer rounded-lg border border-border-default bg-surface-base px-2.5 py-1 text-caption font-medium text-text-secondary transition hover:bg-surface-elevated disabled:opacity-50"
        >
          Refresh
        </button>
        {#if usageLogs.length > 0}
          <button
            type="button"
            onclick={handleClearUsageLogs}
            class="cursor-pointer rounded-lg border border-border-default bg-surface-base px-2.5 py-1 text-caption font-medium text-text-muted transition hover:text-status-danger-text"
          >
            Clear
          </button>
        {/if}
      </div>
    </div>

    {#if usageLogs.length === 0}
      <p class="mt-4 text-xs text-text-subtle">
        No local LLM runs recorded yet.
      </p>
    {:else}
      <div class="mt-4 grid grid-cols-4 gap-2.5">
        <div
          class="rounded-lg border border-border-subtle/80 bg-surface-base/70 px-3 py-2"
        >
          <span class="block text-2xs tracking-wide text-text-subtle uppercase">
            Runs
          </span>
          <span
            class="mt-0.5 block font-mono text-sm font-semibold text-text-strong"
          >
            {usageSummary.count}
          </span>
        </div>
        <div
          class="rounded-lg border border-border-subtle/80 bg-surface-base/70 px-3 py-2"
        >
          <span class="block text-2xs tracking-wide text-text-subtle uppercase">
            Cold Loads
          </span>
          <span
            class="mt-0.5 block font-mono text-sm font-semibold text-status-warning-text"
          >
            {usageSummary.coldCount}
          </span>
        </div>
        <div
          data-testid="llm-stat-avg-inference"
          class="rounded-lg border border-border-subtle/80 bg-surface-base/70 px-3 py-2"
        >
          <span class="block text-2xs tracking-wide text-text-subtle uppercase">
            Avg Inference
          </span>
          <span
            class="mt-0.5 block font-mono text-sm font-semibold text-accent-hover"
          >
            {formatDurationMs(usageSummary.avgInference)}
          </span>
        </div>
        <div
          data-testid="llm-stat-avg-total"
          class="rounded-lg border border-border-subtle/80 bg-surface-base/70 px-3 py-2"
        >
          <span class="block text-2xs tracking-wide text-text-subtle uppercase">
            Avg Total
          </span>
          <span
            class="mt-0.5 block font-mono text-sm font-semibold text-status-success-text"
          >
            {formatDurationMs(usageSummary.avgTotal)}
          </span>
        </div>
      </div>

      <div class="mt-4 max-h-48 space-y-2 overflow-y-auto pr-1">
        {#each usageLogs as log (log.id)}
          <div
            class="rounded-lg border border-border-subtle/80 bg-surface-base/50 px-3 py-2 text-xs"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2">
                <span
                  class="rounded-ui-sm bg-surface-elevated px-1.5 py-0.5 font-mono text-2xs text-text-secondary"
                >
                  {log.taskType}
                </span>
                {#if log.coldLoad}
                  <span
                    class="rounded-ui-sm bg-status-warning-subtle px-1.5 py-0.5 text-2xs font-medium text-status-warning-text"
                  >
                    cold load ({formatDurationMs(log.modelLoadMs)})
                  </span>
                {/if}
                <span
                  class="truncate font-mono text-caption {log.error
                    ? 'text-status-danger-text'
                    : 'text-text-secondary'}"
                >
                  {log.error ? log.error : (log.outputText ?? "—")}
                </span>
              </div>
              <span class="shrink-0 font-mono text-caption text-text-secondary">
                {formatDurationMs(log.totalMs)}
              </span>
            </div>
            <div
              class="mt-1 flex flex-wrap items-center gap-x-3 text-2xs text-text-subtle"
            >
              <span>infer: {formatDurationMs(log.inferenceMs)}</span>
              <span>{formatUsageTokenSummary(log)}</span>
              <span>{log.createdAt}</span>
            </div>
          </div>
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  [data-progress-fill] {
    width: var(--progress-pct, 0%);
  }
</style>
