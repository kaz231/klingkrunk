<script>
  import GitIcon from "./GitIcon.svelte";
  import { formatExactDate, formatRelativeTime } from "./date.js";

  let {
    task,
    gitInfo = null,
    now = Date.now(),
    issueSidebarOpen = false,
    archiving = false,
    refreshingIssue = false,
    onToggleIssueSidebar,
    onOpenTerminal,
    onArchive,
    onOpenFolder,
    onRefreshIssue,
    onDelete,
  } = $props();
</script>

<header class="w-full shrink-0 border-b border-slate-800 px-8 py-6 text-left">
  <div class="flex flex-wrap items-start justify-between gap-4">
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-2.5">
        <span
          class="rounded-md bg-sky-500/15 px-2 py-0.5 font-mono text-xs font-semibold text-sky-400 ring-1 ring-sky-500/30"
        >
          {task.issue_key}
        </span>
        {#if task.issue_status}
          <span
            class="rounded-full border border-slate-700 bg-slate-900 px-2.5 py-0.5 text-xs font-medium text-slate-200"
          >
            {task.issue_status}
          </span>
        {/if}
        {#if gitInfo?.is_repo}
          <span
            class="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900 px-2.5 py-0.5 text-xs font-medium text-slate-200"
            title={gitInfo.is_detached
              ? `Detached HEAD at ${gitInfo.branch ?? "HEAD"}`
              : `Git branch: ${gitInfo.branch ?? "unknown"}`}
          >
            <GitIcon class="h-3.5 w-3.5 shrink-0 text-orange-400" />
            <span class="font-mono">
              {gitInfo.branch ?? "HEAD"}
            </span>
            {#if gitInfo.is_detached}
              <span class="text-[10px] text-amber-400">(detached)</span>
            {/if}
          </span>
        {/if}
        {#if task.archived_at}
          <span
            class="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-300"
          >
            Archived
          </span>
        {/if}
      </div>

      <div class="mt-2.5 flex flex-wrap items-center gap-2.5">
        <h1 class="text-xl font-bold tracking-tight text-white">
          {task.issue_summary}
        </h1>

        <div class="flex items-center gap-1.5">
          <button
            type="button"
            onclick={() => onToggleIssueSidebar?.()}
            aria-label="Toggle issue description"
            aria-pressed={issueSidebarOpen}
            title="View issue description"
            class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-xs font-medium transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {issueSidebarOpen
              ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
              : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'}"
          >
            <svg
              class="h-3.5 w-3.5 shrink-0"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path
                fill-rule="evenodd"
                d="M4.5 2A2.5 2.5 0 0 0 2 4.5v11A2.5 2.5 0 0 0 4.5 18h11a2.5 2.5 0 0 0 2.5-2.5v-11A2.5 2.5 0 0 0 15.5 2h-11ZM6 6.75a.75.75 0 0 1 .75-.75h6.5a.75.75 0 0 1 0 1.5h-6.5A.75.75 0 0 1 6 6.75Zm.75 2.25a.75.75 0 0 0 0 1.5h6.5a.75.75 0 0 0 0-1.5h-6.5ZM6 12.75a.75.75 0 0 1 .75-.75h3.5a.75.75 0 0 1 0 1.5h-3.5a.75.75 0 0 1-.75-.75Z"
                clip-rule="evenodd"
              />
            </svg>
            <span>
              {task.issue_provider === "github" ? "GitHub" : "Jira"}
            </span>
          </button>

          {#if !task.archived_at && task.worktree_path}
            <button
              type="button"
              onclick={() => onOpenTerminal?.()}
              aria-label="Open Terminal in Worktree"
              title="Open Terminal in Worktree"
              class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900 px-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
            >
              <span
                class="font-mono text-[11px] text-sky-400"
                aria-hidden="true"
              >
                &gt;_
              </span>
              <span>Terminal</span>
            </button>
          {/if}

          {#if !task.archived_at}
            <button
              type="button"
              onclick={() => onArchive?.()}
              disabled={archiving}
              aria-label="Archive task and remove worktree"
              title="Archive task and remove worktree"
              class="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-900 px-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span>
                {archiving ? "Archiving..." : "Archive"}
              </span>
            </button>
          {/if}
        </div>
      </div>

      <div
        class="mt-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-slate-500"
      >
        <span>
          Project:
          <span class="font-medium text-slate-300">
            {task.project_name}
          </span>
        </span>
        {#if !task.archived_at && task.worktree_path}
          <span>
            Worktree:
            <button
              type="button"
              onclick={() => onOpenFolder?.(task.worktree_path)}
              title="Open worktree folder in Finder"
              class="cursor-pointer rounded font-mono text-sky-400 transition hover:text-sky-300 hover:underline focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
            >
              {task.worktree_path}
            </button>
          </span>
        {/if}
        <span>
          Updated:
          <time
            datetime={task.updated_at}
            title={formatExactDate(task.updated_at)}
            class="text-slate-300"
          >
            {formatRelativeTime(task.updated_at, now)}
          </time>
        </span>
      </div>
    </div>

    <div class="flex shrink-0 items-center gap-2">
      <button
        type="button"
        onclick={() => onRefreshIssue?.()}
        disabled={refreshingIssue}
        class="cursor-pointer rounded-lg border border-slate-700/80 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50"
      >
        {refreshingIssue ? "Refreshing..." : "Refresh Issue"}
      </button>
      <button
        type="button"
        onclick={() => onDelete?.()}
        class="cursor-pointer rounded-lg border border-slate-800 bg-slate-900/80 px-3 py-1.5 text-xs font-medium text-slate-400 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300 focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:outline-none"
      >
        Delete
      </button>
    </div>
  </div>
</header>
