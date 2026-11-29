<script>
  import { formatExactDate, formatRelativeTime } from "../date.js";

  let {
    task,
    isArchived = false,
    now = Date.now(),
    archiving = false,
    onArchiveAndRemoveWorktree,
  } = $props();
</script>

<li class="relative pl-11">
  <span
    class="absolute top-3.5 left-0 flex h-8 w-8 items-center justify-center rounded-full border bg-slate-950 {isArchived
      ? 'border-emerald-500/50 text-emerald-400'
      : 'border-violet-500/50 text-violet-300'}"
    aria-hidden="true"
  >
    {#if isArchived}
      <!-- Checkered race flag icon -->
      <svg
        class="h-4 w-4"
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
      <svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
        <path
          fill-rule="evenodd"
          d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
          clip-rule="evenodd"
        />
      </svg>
    {/if}
  </span>

  <div
    class="w-full rounded-xl border p-4 text-left {isArchived
      ? 'border-emerald-500/30 bg-emerald-950/15'
      : 'border-violet-500/35 bg-violet-950/15'}"
  >
    <div class="flex flex-wrap items-center justify-between gap-3">
      <div class="min-w-0">
        <div class="flex flex-wrap items-center gap-2">
          <h3 class="text-sm font-semibold text-white">
            {isArchived ? "Task archived & worktree removed" : "PR merged"}
          </h3>
          {#if isArchived}
            <span
              class="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300"
            >
              Completed
            </span>
          {:else}
            <span
              class="inline-flex items-center gap-1 rounded-full border border-violet-500/35 bg-violet-500/15 px-2 py-0.5 text-[11px] font-medium text-violet-300"
            >
              Final step
            </span>
          {/if}
        </div>
        <p class="mt-1 text-xs text-slate-400">
          {isArchived
            ? "This task is archived and read-only. Worktree has been removed."
            : "Wrap up this task by archiving it and removing its local git worktree."}
        </p>
      </div>

      {#if isArchived}
        {#if task?.archived_at}
          <time
            datetime={task.archived_at}
            title={`Archived: ${formatExactDate(task.archived_at)}`}
            class="text-xs text-slate-400"
          >
            {formatRelativeTime(task.archived_at, now)}
          </time>
        {/if}
      {:else if onArchiveAndRemoveWorktree}
        <button
          type="button"
          onclick={onArchiveAndRemoveWorktree}
          disabled={archiving}
          class="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-violet-500 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-violet-400 focus-visible:ring-2 focus-visible:ring-violet-400 focus-visible:outline-none active:bg-violet-600 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <span>
            {archiving ? "Archiving..." : "Archive & Remove Worktree"}
          </span>
        </button>
      {/if}
    </div>
  </div>
</li>
