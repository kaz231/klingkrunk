<script>
  import GitIcon from "./GitIcon.svelte";
  import { APP_VIEW } from "./appViews.js";
  import logoUrl from "../../resources/logo.jpeg";

  let {
    tasks = [],
    inProgressTaskIds = new Set(),
    projectsCount = 0,
    issueSpecsCount = 0,
    selectedTaskId = null,
    activeView = APP_VIEW.TASK,
    atlassianConnected = false,
    githubConnected = false,
    loading = false,
    onSelectTask,
    onSelectProjects,
    onSelectIssueSpecs,
    onSelectIssues,
    onSelectGithubIssues,
    onAddTask,
    onOpenSettings,
  } = $props();

  let showArchived = $state(false);
  let activeTasks = $derived(tasks.filter((t) => !t.archived_at));
  let archivedTasks = $derived(tasks.filter((t) => Boolean(t.archived_at)));
</script>

<aside
  class="flex h-full w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60"
  aria-label="Task sidebar"
>
  <div class="flex items-center gap-2.5 border-b border-slate-800 px-4 py-4">
    <img
      src={logoUrl}
      alt="KlingKrunk logo"
      class="h-7 w-7 rounded-lg object-cover ring-1 ring-slate-700/80"
    />
    <span class="text-sm font-semibold tracking-tight text-slate-100">
      KlingKrunk
    </span>
  </div>

  <div class="flex items-center justify-between px-4 pt-4 pb-2">
    <div class="flex items-center gap-2">
      <h2 class="text-xs font-semibold tracking-wider text-slate-400 uppercase">
        Tasks
      </h2>
      <span
        data-testid="active-tasks-count"
        class="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-400"
      >
        {activeTasks.length}
      </span>
    </div>

    <button
      type="button"
      onclick={() => onAddTask?.()}
      aria-label="New task"
      title="New task"
      class="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-slate-700/80 bg-slate-800/80 text-sm font-medium text-slate-300 transition hover:border-sky-500/50 hover:bg-sky-500/15 hover:text-sky-300 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
    >
      <span aria-hidden="true">+</span>
      <span class="sr-only">New task</span>
    </button>
  </div>

  <nav class="flex-1 space-y-1 overflow-y-auto px-2 pb-4" aria-label="Tasks">
    {#if loading}
      <p class="px-2.5 py-6 text-center text-xs text-slate-500">
        Loading tasks...
      </p>
    {:else if tasks.length === 0}
      <div
        class="mx-1 mt-2 rounded-lg border border-dashed border-slate-800 bg-slate-950/40 px-3 py-5 text-center"
      >
        <p class="text-xs font-medium text-slate-400">No tasks yet</p>
        <p class="mt-1 text-[11px] text-slate-500">
          Combine an issue and a project to start a task.
        </p>
        <button
          type="button"
          onclick={() => onAddTask?.()}
          class="mt-3 inline-flex cursor-pointer items-center gap-1 rounded-md bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-400 ring-1 ring-sky-500/30 transition hover:bg-sky-500/25 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
        >
          <span aria-hidden="true">+</span>
          <span>New task</span>
        </button>
      </div>
    {:else}
      {#each activeTasks as task (task.id)}
        {@const isSelected =
          activeView === APP_VIEW.TASK && task.id === selectedTaskId}
        {@const isInProgress = inProgressTaskIds.has(task.id)}
        <button
          type="button"
          onclick={() => onSelectTask?.(task.id)}
          aria-current={isSelected ? "page" : undefined}
          data-testid="task-item"
          data-issue-key={task.issue_key}
          data-in-progress={isInProgress ? "true" : "false"}
          title={`${task.issue_key}: ${task.issue_summary}`}
          class="group flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {isSelected
            ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/30'
            : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'}"
        >
          <span
            class="mt-1.5 h-2 w-2 shrink-0 rounded-full {isInProgress
              ? 'animate-pulse bg-sky-400'
              : isSelected
                ? 'bg-sky-400'
                : 'bg-slate-600 group-hover:bg-slate-400'}"
          ></span>
          <span class="min-w-0 flex-1">
            <span
              class="block truncate font-mono text-xs font-semibold text-sky-400"
            >
              {task.issue_key}
            </span>
            <span class="mt-0.5 block truncate text-sm font-medium">
              {task.issue_summary}
            </span>
            <span
              class="mt-0.5 flex items-center gap-1.5 truncate text-[11px] text-slate-400"
            >
              <span class="truncate">{task.project_name}</span>
              <span aria-hidden="true">·</span>
              <GitIcon class="h-3 w-3 shrink-0 text-orange-400" />
              <span class="truncate font-mono">{task.worktree_name}</span>
            </span>
          </span>
        </button>
      {/each}

      {#if archivedTasks.length > 0}
        <div class="pt-3">
          <button
            type="button"
            onclick={() => (showArchived = !showArchived)}
            class="flex w-full cursor-pointer items-center justify-between rounded-md px-2.5 py-1.5 text-[11px] font-semibold tracking-wider text-slate-500 uppercase transition hover:bg-slate-800/50 hover:text-slate-300"
          >
            <span>Archived ({archivedTasks.length})</span>
            <span>{showArchived ? "▾" : "▸"}</span>
          </button>
          {#if showArchived}
            <div class="mt-1 space-y-1">
              {#each archivedTasks as task (task.id)}
                {@const isSelected =
                  activeView === "task" && task.id === selectedTaskId}
                <button
                  type="button"
                  onclick={() => onSelectTask?.(task.id)}
                  aria-current={isSelected ? "page" : undefined}
                  data-testid="archived-task-item"
                  data-issue-key={task.issue_key}
                  title={`${task.issue_key}: ${task.issue_summary} (Archived)`}
                  class="group flex w-full cursor-pointer items-start gap-2.5 rounded-lg px-2.5 py-2 text-left opacity-75 transition hover:opacity-100 focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {isSelected
                    ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/30 opacity-100'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'}"
                >
                  <span
                    class="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-slate-600"
                  ></span>
                  <span class="min-w-0 flex-1">
                    <span
                      class="block truncate font-mono text-xs font-semibold text-slate-400"
                    >
                      {task.issue_key}
                    </span>
                    <span class="mt-0.5 block truncate text-sm font-medium">
                      {task.issue_summary}
                    </span>
                  </span>
                </button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    {/if}
  </nav>

  <div class="shrink-0 space-y-1 border-t border-slate-800 p-2">
    <button
      type="button"
      onclick={() => onSelectProjects?.()}
      aria-current={activeView === APP_VIEW.PROJECTS ? "page" : undefined}
      class="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {activeView ===
      APP_VIEW.PROJECTS
        ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/30'
        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'}"
    >
      <span class="flex items-center gap-2.5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="h-4 w-4 shrink-0 {activeView === APP_VIEW.PROJECTS
            ? 'text-sky-400'
            : 'text-slate-400'}"
        >
          <path
            d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
          />
        </svg>
        <span>Projects</span>
      </span>
      <span
        class="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-400"
      >
        {projectsCount}
      </span>
    </button>
    <button
      type="button"
      onclick={() => onSelectIssueSpecs?.()}
      aria-current={activeView === APP_VIEW.ISSUE_SPECS ? "page" : undefined}
      class="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {activeView ===
      APP_VIEW.ISSUE_SPECS
        ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/30'
        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'}"
    >
      <span class="flex items-center gap-2.5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="h-4 w-4 shrink-0 {activeView === APP_VIEW.ISSUE_SPECS
            ? 'text-sky-400'
            : 'text-slate-400'}"
        >
          <path
            d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
          />
          <path d="M14 2v6h6" />
          <path d="m9 15 2 2 4-4" />
        </svg>
        <span>Issue Specs</span>
      </span>
      <span
        class="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-400"
      >
        {issueSpecsCount}
      </span>
    </button>
    <button
      type="button"
      onclick={() => onSelectIssues?.()}
      aria-current={activeView === APP_VIEW.ISSUES ? "page" : undefined}
      class="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {activeView ===
      APP_VIEW.ISSUES
        ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/30'
        : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'}"
    >
      <span class="flex items-center gap-2.5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="h-4 w-4 shrink-0 {activeView === APP_VIEW.ISSUES
            ? 'text-sky-400'
            : 'text-slate-400'}"
        >
          <rect width="18" height="18" x="3" y="3" rx="2" />
          <path d="M8 9h8" />
          <path d="M8 13h6" />
          <path d="M8 17h4" />
        </svg>
        <span>Atlassian Issues</span>
      </span>
      <span
        data-testid="connector-status"
        data-connected={atlassianConnected ? "true" : "false"}
        class="h-2 w-2 rounded-full {atlassianConnected
          ? 'bg-emerald-400'
          : 'bg-slate-600'}"
        title={atlassianConnected
          ? "Atlassian MCP v2 connected"
          : "Atlassian MCP v2 disconnected"}
      ></span>
    </button>

    {#if githubConnected}
      <button
        type="button"
        onclick={() => onSelectGithubIssues?.()}
        aria-current={activeView === APP_VIEW.GITHUB_ISSUES
          ? "page"
          : undefined}
        class="flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {activeView ===
        APP_VIEW.GITHUB_ISSUES
          ? 'bg-sky-500/15 text-white ring-1 ring-sky-500/30'
          : 'text-slate-300 hover:bg-slate-800/70 hover:text-white'}"
      >
        <span class="flex items-center gap-2.5">
          <svg
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
            class="h-4 w-4 shrink-0 {activeView === APP_VIEW.GITHUB_ISSUES
              ? 'text-sky-400'
              : 'text-slate-400'}"
          >
            <path
              fill-rule="evenodd"
              clip-rule="evenodd"
              d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
            />
          </svg>
          <span>GitHub Issues</span>
        </span>
        <span
          data-testid="connector-status"
          data-connected="true"
          class="h-2 w-2 rounded-full bg-emerald-400"
          title="GitHub connected"
        ></span>
      </button>
    {/if}

    <button
      type="button"
      onclick={() => onOpenSettings?.()}
      class="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-sm font-medium text-slate-300 transition hover:bg-slate-800/70 hover:text-white focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        class="h-4 w-4 shrink-0 text-slate-400"
      >
        <path
          d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
        />
        <circle cx="12" cy="12" r="3" />
      </svg>
      <span>Settings</span>
    </button>
  </div>
</aside>
