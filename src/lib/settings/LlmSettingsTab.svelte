<script>
  import { onDestroy } from "svelte";
  import { onLlmUsageRecorded } from "../api/events.js";
  import {
    cancelLlmDownload,
    clearLlmUsageLogs,
    deleteLlmModel,
    downloadLlmModel,
    listLlmUsageLogs,
  } from "../api/llm.js";
  import { formatBytes, formatDurationMs } from "../format.js";
  import {
    computeModelDownloadState,
    formatUsageTokenSummary,
    summarizeUsageLogs,
  } from "../llmUsage.js";

  let {
    open = false,
    llmModels = [],
    llmDownload = null,
    onLlmChange,
  } = $props();

  let llmActionError = $state("");
  let busyModelId = $state(null);
  let usageLogs = $state([]);
  let loadingUsage = $state(false);
  let usageReqSeq = 0;
  let disposed = false;

  onDestroy(() => {
    disposed = true;
  });

  let isOpen = $derived(Boolean(open));
  let usageSummary = $derived(summarizeUsageLogs(usageLogs));

  async function loadUsageLogs() {
    const seq = ++usageReqSeq;
    loadingUsage = true;
    try {
      const logs = await listLlmUsageLogs(30);
      if (disposed || !isOpen || seq !== usageReqSeq) return;
      usageLogs = logs;
    } catch (err) {
      if (!disposed && seq === usageReqSeq) {
        console.warn("Failed to load LLM usage logs:", err);
      }
    } finally {
      if (!disposed && seq === usageReqSeq) {
        loadingUsage = false;
      }
    }
  }

  async function handleClearUsageLogs() {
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

  async function handleDownloadModel(modelId) {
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

  async function handleCancelDownload(modelId) {
    llmActionError = "";
    try {
      await cancelLlmDownload(modelId);
    } catch (err) {
      if (!disposed) llmActionError = String(err);
    }
  }

  async function handleDeleteModel(modelId) {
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
  <p class="text-xs text-slate-400">
    Local LLM models are optional and run embedded on your machine. Downloaded
    models are stored in
    <span class="font-mono text-slate-300">~/.sfapp/llms</span>.
  </p>

  {#if llmActionError}
    <div
      class="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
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

    <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-5">
      <div class="flex items-start justify-between gap-4">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2.5">
            <h4 class="text-sm font-semibold text-white">
              {model.name}
            </h4>
            <span
              class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium {isInstalled
                ? 'bg-emerald-500/15 text-emerald-300 ring-1 ring-emerald-500/30'
                : isDownloading
                  ? 'bg-sky-500/15 text-sky-300 ring-1 ring-sky-500/30'
                  : 'bg-slate-800 text-slate-400'}"
            >
              <span
                class="h-1.5 w-1.5 rounded-full {isInstalled
                  ? 'bg-emerald-400'
                  : isDownloading
                    ? 'bg-sky-400'
                    : 'bg-slate-500'}"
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

          <p class="mt-2 text-xs text-slate-400">
            {model.description}
          </p>

          <div
            class="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500"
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
            class="shrink-0 cursor-pointer rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyModelId === model.id ? "Removing..." : "Delete"}
          </button>
        {:else if isDownloading}
          <button
            type="button"
            disabled={isVerifying}
            onclick={() => handleCancelDownload(model.id)}
            class="shrink-0 cursor-pointer rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Cancel
          </button>
        {:else}
          <button
            type="button"
            disabled={busyModelId === model.id}
            onclick={() => handleDownloadModel(model.id)}
            class="shrink-0 cursor-pointer rounded-lg bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busyModelId === model.id ? "Starting..." : "Download"}
          </button>
        {/if}
      </div>

      {#if isDownloading}
        <div class="mt-4 border-t border-slate-800/80 pt-3">
          <div
            class="mb-1.5 flex items-center justify-between text-[11px] text-slate-400"
          >
            <span>
              {isVerifying
                ? "Verifying SHA-256 checksum..."
                : `${formatBytes(downloaded)} / ${formatBytes(total)}`}
            </span>
            <span class="font-mono text-slate-300">{pct}%</span>
          </div>
          <div class="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
            <div
              class="h-full rounded-full bg-sky-500 transition-all duration-150"
              style="width: {pct}%"
            ></div>
          </div>
        </div>
      {/if}
    </div>
  {/each}

  <div class="rounded-xl border border-slate-800 bg-slate-950/60 p-5">
    <div class="flex items-center justify-between gap-3">
      <div>
        <h4 class="text-sm font-semibold text-white">Profiler &amp; Usage</h4>
        <p class="mt-0.5 text-xs text-slate-400">
          Execution timing and token stats for local LLM invocations.
        </p>
      </div>
      <div class="flex items-center gap-2">
        <button
          type="button"
          disabled={loadingUsage}
          onclick={loadUsageLogs}
          class="cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
        >
          Refresh
        </button>
        {#if usageLogs.length > 0}
          <button
            type="button"
            onclick={handleClearUsageLogs}
            class="cursor-pointer rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-400 transition hover:text-rose-300"
          >
            Clear
          </button>
        {/if}
      </div>
    </div>

    {#if usageLogs.length === 0}
      <p class="mt-4 text-xs text-slate-500">No local LLM runs recorded yet.</p>
    {:else}
      <div class="mt-4 grid grid-cols-4 gap-2.5">
        <div
          class="rounded-lg border border-slate-800/80 bg-slate-900/70 px-3 py-2"
        >
          <span
            class="block text-[10px] tracking-wide text-slate-500 uppercase"
          >
            Runs
          </span>
          <span class="mt-0.5 block font-mono text-sm font-semibold text-white">
            {usageSummary.count}
          </span>
        </div>
        <div
          class="rounded-lg border border-slate-800/80 bg-slate-900/70 px-3 py-2"
        >
          <span
            class="block text-[10px] tracking-wide text-slate-500 uppercase"
          >
            Cold Loads
          </span>
          <span
            class="mt-0.5 block font-mono text-sm font-semibold text-amber-300"
          >
            {usageSummary.coldCount}
          </span>
        </div>
        <div
          data-testid="llm-stat-avg-inference"
          class="rounded-lg border border-slate-800/80 bg-slate-900/70 px-3 py-2"
        >
          <span
            class="block text-[10px] tracking-wide text-slate-500 uppercase"
          >
            Avg Inference
          </span>
          <span
            class="mt-0.5 block font-mono text-sm font-semibold text-sky-300"
          >
            {formatDurationMs(usageSummary.avgInference)}
          </span>
        </div>
        <div
          data-testid="llm-stat-avg-total"
          class="rounded-lg border border-slate-800/80 bg-slate-900/70 px-3 py-2"
        >
          <span
            class="block text-[10px] tracking-wide text-slate-500 uppercase"
          >
            Avg Total
          </span>
          <span
            class="mt-0.5 block font-mono text-sm font-semibold text-emerald-300"
          >
            {formatDurationMs(usageSummary.avgTotal)}
          </span>
        </div>
      </div>

      <div class="mt-4 max-h-48 space-y-2 overflow-y-auto pr-1">
        {#each usageLogs as log (log.id)}
          <div
            class="rounded-lg border border-slate-800/80 bg-slate-900/50 px-3 py-2 text-xs"
          >
            <div class="flex items-center justify-between gap-2">
              <div class="flex min-w-0 items-center gap-2">
                <span
                  class="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300"
                >
                  {log.taskType}
                </span>
                {#if log.coldLoad}
                  <span
                    class="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300"
                  >
                    cold load ({formatDurationMs(log.modelLoadMs)})
                  </span>
                {/if}
                <span
                  class="truncate font-mono text-[11px] {log.error
                    ? 'text-rose-300'
                    : 'text-slate-200'}"
                >
                  {log.error ? log.error : (log.outputText ?? "—")}
                </span>
              </div>
              <span class="shrink-0 font-mono text-[11px] text-slate-300">
                {formatDurationMs(log.totalMs)}
              </span>
            </div>
            <div
              class="mt-1 flex flex-wrap items-center gap-x-3 text-[10px] text-slate-500"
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
