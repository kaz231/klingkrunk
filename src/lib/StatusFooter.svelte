<script>
  import { formatRetryIn } from "./date.js";
  import { formatBytes } from "./format.js";

  let {
    prPollStatus = {
      status: "idle",
      completed: 0,
      total: 0,
      lastPolledAtMs: null,
      rateLimitedUntilMs: null,
    },
    llmDownload = null,
    onCancelDownload,
  } = $props();

  let footerNow = $state(Date.now());
  let isPrRateLimited = $derived(prPollStatus?.status === "rate_limited");

  $effect(() => {
    if (!isPrRateLimited) return;
    footerNow = Date.now();
    const id = setInterval(() => {
      footerNow = Date.now();
    }, 1_000);
    return () => clearInterval(id);
  });
</script>

<footer
  class="flex h-8 shrink-0 items-center justify-between gap-4 border-t border-slate-800 bg-slate-900/95 px-4 text-xs text-slate-300"
  aria-live="polite"
>
  <div class="flex min-w-0 items-center gap-2.5">
    {#if prPollStatus.status === "polling"}
      {@const pollPct =
        prPollStatus.total > 1
          ? Math.min(
              100,
              Math.round((prPollStatus.completed / prPollStatus.total) * 100),
            )
          : 0}
      <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400"
      ></span>
      <span class="truncate font-medium text-slate-200">
        GitHub: Polling{prPollStatus.total > 1
          ? ` (${prPollStatus.completed}/${prPollStatus.total})`
          : ""}
      </span>
      <div
        class="h-1.5 w-28 shrink-0 overflow-hidden rounded-full bg-slate-800"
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
            class="h-full rounded-full bg-sky-500 transition-all duration-150"
            style="width: {pollPct}%"
          ></div>
        {:else}
          <div
            class="h-full w-full animate-pulse rounded-full bg-sky-500/80"
          ></div>
        {/if}
      </div>
    {:else if prPollStatus.status === "rate_limited"}
      <span class="h-2 w-2 shrink-0 rounded-full bg-amber-400"></span>
      <span class="truncate text-amber-200">
        GitHub: Rate limited{#if prPollStatus.rateLimitedUntilMs}
          <span class="text-amber-300/80">
            · {formatRetryIn(prPollStatus.rateLimitedUntilMs, footerNow)}
          </span>
        {/if}
      </span>
    {:else}
      <span
        class="h-2 w-2 shrink-0 rounded-full {prPollStatus.lastPolledAtMs
          ? 'bg-emerald-400'
          : 'bg-slate-500'}"
      ></span>
      <span class="truncate text-slate-400">
        <span class="font-medium text-slate-300">GitHub: Idle</span>
        <span>
          · {prPollStatus.total}
          {prPollStatus.total === 1 ? "PR" : "PRs"}
        </span>
      </span>
    {/if}
  </div>

  {#if llmDownload}
    {@const pct =
      llmDownload.totalBytes > 0
        ? Math.min(
            100,
            Math.round(
              (llmDownload.downloadedBytes / llmDownload.totalBytes) * 100,
            ),
          )
        : 0}
    {@const isVerifying = llmDownload.status === "verifying"}
    <div
      class="flex shrink-0 items-center gap-3 border-l border-slate-800 pl-4"
    >
      <div class="flex items-center gap-2">
        <span class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-sky-400"
        ></span>
        <span class="max-w-48 truncate font-medium text-slate-200">
          {isVerifying
            ? `Verifying ${llmDownload.modelName}...`
            : `Downloading ${llmDownload.modelName}`}
        </span>
      </div>
      {#if !isVerifying}
        <span class="font-mono text-[11px] text-slate-400">
          {formatBytes(llmDownload.downloadedBytes)} / {formatBytes(
            llmDownload.totalBytes,
          )}
        </span>
      {/if}
      <div class="h-1.5 w-32 overflow-hidden rounded-full bg-slate-800">
        <div
          class="h-full rounded-full bg-sky-500 transition-all duration-150"
          style="width: {pct}%"
        ></div>
      </div>
      <span class="w-8 text-right font-mono text-[11px] text-slate-300">
        {pct}%
      </span>
      <button
        type="button"
        disabled={isVerifying}
        onclick={() => onCancelDownload?.()}
        class="cursor-pointer rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
      >
        Cancel
      </button>
    </div>
  {/if}
</footer>
