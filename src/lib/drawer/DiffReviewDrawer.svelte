<script>
  import { parseUnifiedDiff } from "../diffParser.js";
  import {
    DIFF_LINE_STEP,
    INITIAL_DIFF_FILE_LIMIT,
    INITIAL_DIFF_LINE_LIMIT,
    computeDiffTotals,
    computeNextDiffLimits,
    computeWindowedDiff,
    fileStatusClasses,
  } from "../diffWindow.js";
  import { formatCostUsd } from "../format.js";

  let {
    task = null,
    step = null,
    telemetry = null,
    collapsedFiles = {},
    onToggleFileCollapse,
  } = $props();

  let diffLineLimit = $state(INITIAL_DIFF_LINE_LIMIT);
  let diffFileLimit = $state(INITIAL_DIFF_FILE_LIMIT);
  let activeTaskId = null;
  let activeStepKey = null;

  $effect(() => {
    const nextTaskId = task?.id ?? null;
    const nextStepKey = step?.step_key ?? null;
    if (nextTaskId !== activeTaskId || nextStepKey !== activeStepKey) {
      diffLineLimit = INITIAL_DIFF_LINE_LIMIT;
      diffFileLimit = INITIAL_DIFF_FILE_LIMIT;
      activeTaskId = nextTaskId;
      activeStepKey = nextStepKey;
    }
  });

  let diffSnapshot = $derived(telemetry?.diff_snapshot ?? "");
  let parsedDiffFiles = $derived(parseUnifiedDiff(diffSnapshot));
  let windowedDiff = $derived(
    computeWindowedDiff(
      parsedDiffFiles,
      collapsedFiles,
      diffLineLimit,
      diffFileLimit,
    ),
  );
  let diffTotals = $derived(computeDiffTotals(parsedDiffFiles));

  function showMoreDiffLines() {
    const { nextLineLimit, nextFileLimit } = computeNextDiffLimits(
      parsedDiffFiles,
      collapsedFiles,
      windowedDiff,
      diffLineLimit,
      diffFileLimit,
    );
    diffLineLimit = nextLineLimit;
    diffFileLimit = nextFileLimit;
  }

  function showAllDiffLines() {
    diffLineLimit = Number.POSITIVE_INFINITY;
    diffFileLimit = Number.POSITIVE_INFINITY;
  }
</script>

<div
  class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/40 px-5 py-2.5 text-xs"
>
  <div class="flex items-center gap-3">
    <span class="text-slate-400">
      {parsedDiffFiles.length}
      {parsedDiffFiles.length === 1 ? "file" : "files"} changed
    </span>
    {#if parsedDiffFiles.length > 0}
      <span class="font-mono text-emerald-400">
        +{diffTotals.additions}
      </span>
      <span class="font-mono text-rose-400">
        -{diffTotals.deletions}
      </span>
    {/if}
  </div>
  {#if (telemetry?.cost_usd ?? 0) > 0}
    <span
      class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300"
    >
      {formatCostUsd(telemetry.cost_usd)}
    </span>
  {/if}
</div>

<div class="min-h-0 flex-1 space-y-3 overflow-auto bg-slate-950 p-4">
  {#if parsedDiffFiles.length === 0}
    <div
      class="rounded-lg border border-dashed border-slate-800 bg-slate-900/40 p-6 text-center"
    >
      <p class="text-xs font-medium text-slate-300">No code changes recorded</p>
      <p class="mt-1 text-[11px] text-slate-500">
        Git diff snapshot for this step is empty.
      </p>
    </div>
  {:else}
    {#each windowedDiff.files as entry, fileIdx (`${entry.file.path}-${fileIdx}`)}
      {@const file = entry.file}
      {@const isCollapsed = entry.isCollapsed}
      <div
        class="overflow-hidden rounded-lg border border-slate-800 bg-slate-900/50"
      >
        <button
          type="button"
          onclick={() => onToggleFileCollapse?.(file.path)}
          class="flex w-full cursor-pointer items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900/90 px-3 py-2 text-left transition hover:bg-slate-800/70"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span class="text-[10px] text-slate-500">
              {isCollapsed ? "▶" : "▼"}
            </span>
            <span
              class="truncate font-mono text-xs font-medium text-slate-200"
              title={file.path}
            >
              {file.path}
            </span>
            <span
              class="shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase {fileStatusClasses(
                file.status,
              )}"
            >
              {file.status}
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-2 font-mono text-[11px]">
            {#if file.additions > 0}
              <span class="text-emerald-400">+{file.additions}</span>
            {/if}
            {#if file.deletions > 0}
              <span class="text-rose-400">-{file.deletions}</span>
            {/if}
          </div>
        </button>

        {#if !isCollapsed}
          <div class="overflow-x-auto font-mono text-[11px] leading-5">
            {#each entry.hunks as hunk, hunkIdx (`${hunk.header}-${hunkIdx}`)}
              <div
                class="bg-sky-500/10 px-3 py-0.5 text-sky-300/90 select-none"
              >
                {hunk.header}
              </div>
              {#each hunk.lines as line, lineIdx (lineIdx)}
                <div
                  class="flex whitespace-pre {line.type === 'add'
                    ? 'bg-emerald-500/10 text-emerald-300'
                    : line.type === 'del'
                      ? 'bg-rose-500/10 text-rose-300'
                      : line.type === 'meta'
                        ? 'bg-slate-900/60 text-slate-500 italic'
                        : 'text-slate-300'}"
                >
                  <span
                    class="w-9 shrink-0 px-1.5 text-right text-slate-600 select-none"
                  >
                    {line.oldLine ?? ""}
                  </span>
                  <span
                    class="w-9 shrink-0 px-1.5 text-right text-slate-600 select-none"
                  >
                    {line.newLine ?? ""}
                  </span>
                  <span class="w-4 shrink-0 text-center select-none">
                    {line.type === "add"
                      ? "+"
                      : line.type === "del"
                        ? "-"
                        : " "}
                  </span>
                  <span class="pr-3">{line.text}</span>
                </div>
              {/each}
            {/each}
            {#if entry.hiddenLines > 0}
              <div
                class="border-t border-slate-800/80 bg-slate-900/70 px-3 py-1.5 text-[11px] text-slate-400"
              >
                {#if entry.shownLines > 0}
                  Showing {entry.shownLines} of {entry.totalFileLines} lines in this
                  file ({entry.hiddenLines} more below)
                {:else}
                  {entry.totalFileLines} lines hidden by display limit
                {/if}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    {/each}

    {#if windowedDiff.hasMore}
      <div
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-2 text-xs text-slate-300"
      >
        <span class="text-slate-400">
          Showing {windowedDiff.shownLines} of {windowedDiff.totalLines}
          diff lines{#if windowedDiff.hiddenFilesCount > 0}
            · {windowedDiff.hiddenFilesCount} more
            {windowedDiff.hiddenFilesCount === 1 ? "file" : "files"}
          {/if}
        </span>
        <div class="flex items-center gap-2">
          {#if windowedDiff.truncatedLines > 0}
            <button
              type="button"
              onclick={showMoreDiffLines}
              class="cursor-pointer rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
            >
              Show next {Math.min(DIFF_LINE_STEP, windowedDiff.truncatedLines)} lines
            </button>
          {:else}
            <button
              type="button"
              onclick={showMoreDiffLines}
              class="cursor-pointer rounded border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:bg-slate-700"
            >
              Show next files
            </button>
          {/if}
          <button
            type="button"
            onclick={showAllDiffLines}
            class="cursor-pointer rounded border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-300 transition hover:bg-sky-500/25"
          >
            Show all
          </button>
        </div>
      </div>
    {/if}
  {/if}
</div>
