<script lang="ts">
  import { parseUnifiedDiff } from "$lib/shared/utils/diffParser.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import {
    DIFF_LINE_STEP,
    INITIAL_DIFF_FILE_LIMIT,
    INITIAL_DIFF_LINE_LIMIT,
    computeDiffTotals,
    computeNextDiffLimits,
    computeWindowedDiff,
    fileStatusClasses,
  } from "../../diffWindow.js";
  import type {
    TimelineStepLike,
    TimelineTelemetryLike,
  } from "../../timeline.js";
  import type { Task } from "../../types.js";

  interface Props {
    task?: Task | null;
    step?: TimelineStepLike | null;
    telemetry?: TimelineTelemetryLike | null;
    collapsedFiles?: Record<string, boolean>;
    onToggleFileCollapse?: (path: string) => void;
  }

  let {
    task = null,
    step = null,
    telemetry = null,
    collapsedFiles = {},
    onToggleFileCollapse,
  }: Props = $props();

  let diffLineLimit = $state(INITIAL_DIFF_LINE_LIMIT);
  let diffFileLimit = $state(INITIAL_DIFF_FILE_LIMIT);
  let activeTaskId: number | null = null;
  let activeStepKey: string | null = null;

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

  function showMoreDiffLines(): void {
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

  function showAllDiffLines(): void {
    diffLineLimit = Number.POSITIVE_INFINITY;
    diffFileLimit = Number.POSITIVE_INFINITY;
  }
</script>

<div
  class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-subtle/80 bg-surface-canvas/40 px-5 py-2.5 text-xs"
>
  <div class="flex items-center gap-3">
    <span class="text-text-muted">
      {parsedDiffFiles.length}
      {parsedDiffFiles.length === 1 ? "file" : "files"} changed
    </span>
    {#if parsedDiffFiles.length > 0}
      <span class="font-mono text-status-success">
        +{diffTotals.additions}
      </span>
      <span class="font-mono text-status-danger">
        -{diffTotals.deletions}
      </span>
    {/if}
  </div>
  {#if (telemetry?.cost_usd ?? 0) > 0}
    <span
      class="rounded-full border border-status-success-border bg-status-success-subtle px-2 py-0.5 font-mono text-caption text-status-success-text"
    >
      {formatCostUsd(telemetry?.cost_usd ?? 0)}
    </span>
  {/if}
</div>

<div class="min-h-0 flex-1 space-y-3 overflow-auto bg-surface-canvas p-4">
  {#if parsedDiffFiles.length === 0}
    <div
      class="rounded-lg border border-dashed border-border-subtle bg-surface-base/40 p-6 text-center"
    >
      <p class="text-xs font-medium text-text-secondary">
        No code changes recorded
      </p>
      <p class="mt-1 text-caption text-text-subtle">
        Git diff snapshot for this step is empty.
      </p>
    </div>
  {:else}
    {#each windowedDiff.files as entry, fileIdx (`${entry.file.path}-${fileIdx}`)}
      {@const file = entry.file}
      {@const isCollapsed = entry.isCollapsed}
      <div
        class="overflow-hidden rounded-lg border border-border-subtle bg-surface-base/50"
      >
        <button
          type="button"
          onclick={() => onToggleFileCollapse?.(file.path)}
          class="flex w-full cursor-pointer items-center justify-between gap-2 border-b border-border-subtle/80 bg-surface-base/90 px-3 py-2 text-left transition hover:bg-surface-elevated/70"
        >
          <div class="flex min-w-0 items-center gap-2">
            <span class="text-2xs text-text-subtle">
              {isCollapsed ? "▶" : "▼"}
            </span>
            <span
              class="truncate font-mono text-xs font-medium text-text-secondary"
              title={file.path}
            >
              {file.path}
            </span>
            <span
              class="shrink-0 rounded-ui-sm border px-1.5 py-0.5 text-2xs font-medium uppercase {fileStatusClasses(
                file.status,
              )}"
            >
              {file.status}
            </span>
          </div>
          <div class="flex shrink-0 items-center gap-2 font-mono text-caption">
            {#if file.additions > 0}
              <span class="text-status-success">+{file.additions}</span>
            {/if}
            {#if file.deletions > 0}
              <span class="text-status-danger">-{file.deletions}</span>
            {/if}
          </div>
        </button>

        {#if !isCollapsed}
          <div class="overflow-x-auto font-mono text-caption/5">
            {#each entry.hunks as hunk, hunkIdx (`${hunk.header}-${hunkIdx}`)}
              <div
                class="bg-accent-subtle px-3 py-0.5 text-accent-hover/90 select-none"
              >
                {hunk.header}
              </div>
              {#each hunk.lines as line, lineIdx (lineIdx)}
                <div
                  class="flex whitespace-pre {line.type === 'add'
                    ? 'bg-status-success-subtle text-status-success-text'
                    : line.type === 'del'
                      ? 'bg-status-danger-subtle text-status-danger-text'
                      : line.type === 'meta'
                        ? 'bg-surface-base/60 text-text-subtle italic'
                        : 'text-text-secondary'}"
                >
                  <span
                    class="w-9 shrink-0 px-1.5 text-right text-text-subtle select-none"
                  >
                    {line.oldLine ?? ""}
                  </span>
                  <span
                    class="w-9 shrink-0 px-1.5 text-right text-text-subtle select-none"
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
                class="border-t border-border-subtle/80 bg-surface-base/70 px-3 py-1.5 text-caption text-text-muted"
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
        class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface-base/80 px-3 py-2 text-xs text-text-secondary"
      >
        <span class="text-text-muted">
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
              class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-elevated px-2.5 py-1 text-caption font-medium text-text-secondary transition hover:bg-surface-hover"
            >
              Show next {Math.min(DIFF_LINE_STEP, windowedDiff.truncatedLines)} lines
            </button>
          {:else}
            <button
              type="button"
              onclick={showMoreDiffLines}
              class="cursor-pointer rounded-ui-sm border border-border-default bg-surface-elevated px-2.5 py-1 text-caption font-medium text-text-secondary transition hover:bg-surface-hover"
            >
              Show next files
            </button>
          {/if}
          <button
            type="button"
            onclick={showAllDiffLines}
            class="cursor-pointer rounded-ui-sm border border-accent-border bg-accent-subtle px-2.5 py-1 text-caption font-medium text-accent-hover transition hover:bg-accent-subtle"
          >
            Show all
          </button>
        </div>
      </div>
    {/if}
  {/if}
</div>
