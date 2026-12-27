<script lang="ts">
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
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import type { Task } from "../../types.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";

  interface ArchiveStepNodeData {
    task: Task | null;
    isArchived: boolean;
    isPrMerged: boolean;
  }

  let { data }: { data: ArchiveStepNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let task = $derived(ctx.task ?? data.task);
  let isArchived = $derived(Boolean(ctx.isArchived ?? data.isArchived));
</script>

<div class="relative w-full" data-testid="timeline-archive-step">
  <Handle
    type="target"
    position={Position.Top}
    id={TIMELINE_HANDLE.TOP}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-accent-secondary-border bg-surface-canvas"
  />

  <div
    class="w-full rounded-ui-xl border p-ui-4 text-left {isArchived
      ? 'border-status-success/30 bg-status-success/5'
      : 'border-accent-secondary-border/80 bg-accent-secondary/5'}"
  >
    <div class="flex flex-wrap items-center justify-between gap-ui-3">
      <div class="flex min-w-0 items-start gap-ui-3">
        <span
          class="mt-0.5 flex size-ui-7 shrink-0 items-center justify-center rounded-ui-full border bg-surface-canvas {isArchived
            ? 'border-status-success/50 text-status-success'
            : 'border-accent-secondary-border text-accent-secondary-text'}"
          aria-hidden="true"
        >
          {#if isArchived}
            <!-- Checkered race flag icon -->
            <svg
              class="size-ui-3-5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="1.75"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M4 21V4" />
              <path d="M4 4h14l-2 4 2 4H4" />
              <rect
                x="4"
                y="4"
                width="3.5"
                height="4"
                fill="currentColor"
                stroke="none"
              />
              <rect
                x="11"
                y="4"
                width="3.5"
                height="4"
                fill="currentColor"
                stroke="none"
              />
              <rect
                x="7.5"
                y="8"
                width="3.5"
                height="4"
                fill="currentColor"
                stroke="none"
              />
              <rect
                x="14.5"
                y="8"
                width="2.5"
                height="4"
                fill="currentColor"
                stroke="none"
              />
            </svg>
          {:else}
            <svg class="size-ui-3-5" viewBox="0 0 20 20" fill="currentColor">
              <path
                fill-rule="evenodd"
                d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
                clip-rule="evenodd"
              />
            </svg>
          {/if}
        </span>

        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-ui-2">
            <h3 class="text-ui-sm font-semibold text-text-strong">
              {isArchived ? "Task archived & worktree removed" : "PR merged"}
            </h3>
            {#if isArchived}
              <Badge variant={BADGE_VARIANT.SUCCESS} size={BADGE_SIZE.SM}>
                Completed
              </Badge>
            {:else}
              <Badge variant={BADGE_VARIANT.HIGHLIGHT} size={BADGE_SIZE.SM}>
                Final step
              </Badge>
            {/if}
          </div>
          <p class="mt-ui-1 text-ui-xs text-text-muted">
            {isArchived
              ? "This task is archived and read-only. Worktree has been removed."
              : "Wrap up this task by archiving it and removing its local git worktree."}
          </p>
        </div>
      </div>

      {#if isArchived}
        {#if task?.archived_at}
          <time
            datetime={task.archived_at}
            title={`Archived: ${formatExactDate(task.archived_at)}`}
            class="text-ui-xs text-text-muted"
          >
            {formatRelativeTime(task.archived_at, ctx.now)}
          </time>
        {/if}
      {:else if ctx.onArchiveAndRemoveWorktree}
        <Button
          variant={BUTTON_VARIANT.HIGHLIGHT}
          size={BUTTON_SIZE.MD}
          onclick={ctx.onArchiveAndRemoveWorktree}
          disabled={ctx.archiving}
          class="shrink-0 rounded-ui-lg px-ui-3-5 text-ui-xs shadow-sm"
        >
          <span>
            {ctx.archiving ? "Archiving..." : "Archive & Remove Worktree"}
          </span>
        </Button>
      {/if}
    </div>
  </div>
</div>
