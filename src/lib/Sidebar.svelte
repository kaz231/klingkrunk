<script>
  import {
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronLeftIcon,
    ChevronRightIcon,
  } from "$lib/ui";
  import GitIcon from "./GitIcon.svelte";
  import { APP_VIEW } from "./appViews.js";
  import logoUrl from "../../resources/logo.jpeg";

  const NAV_BUTTON_BASE_CLASSES =
    "flex w-full cursor-pointer items-center justify-between gap-ui-2-5 rounded-ui-lg px-ui-2-5 py-ui-2 text-left text-ui-sm font-medium transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none";
  const NAV_BUTTON_ACTIVE_CLASSES =
    "bg-accent-subtle text-text-strong ring-1 ring-accent-border";
  const NAV_BUTTON_INACTIVE_CLASSES =
    "text-text-secondary hover:bg-surface-elevated/70 hover:text-text-strong";
  const COUNT_PILL_CLASSES =
    "rounded-ui-full bg-surface-elevated px-ui-2 py-0.5 text-caption font-medium text-text-muted";

  let {
    tasks = [],
    inProgressTaskIds = new Set(),
    projectsCount = 0,
    issueSpecsCount = 0,
    selectedTaskId = null,
    activeView = APP_VIEW.TASK,
    canGoBack = false,
    canGoForward = false,
    atlassianConnected = false,
    githubConnected = false,
    loading = false,
    onSelectTask,
    onSelectProjects,
    onSelectIssueSpecs,
    onSelectIssues,
    onSelectGithubIssues,
    onBack,
    onForward,
    onAddTask,
    onOpenSettings,
  } = $props();

  let showArchived = $state(false);
  let activeTasks = $derived(tasks.filter((t) => !t.archived_at));
  let archivedTasks = $derived(tasks.filter((t) => Boolean(t.archived_at)));
</script>

<aside
  class="flex h-full w-64 shrink-0 flex-col border-r border-border-subtle bg-surface-base/60"
  aria-label="Task sidebar"
>
  <div
    class="flex items-center justify-between gap-ui-2 border-b border-border-subtle p-ui-4"
  >
    <div class="flex min-w-0 items-center gap-ui-2-5">
      <img
        src={logoUrl}
        alt="KlingKrunk logo"
        class="size-ui-7 shrink-0 rounded-ui-lg object-cover ring-1 ring-border-default/80"
      />
      <span
        class="truncate text-ui-sm font-semibold tracking-tight text-text-primary"
      >
        KlingKrunk
      </span>
    </div>

    <div
      class="flex shrink-0 items-center gap-ui-1"
      role="group"
      aria-label="Navigation history"
    >
      <Button
        variant={BUTTON_VARIANT.GHOST}
        size={BUTTON_SIZE.ICON}
        disabled={!canGoBack}
        aria-label="Go back"
        title="Go back"
        onclick={() => onBack?.()}
      >
        <ChevronLeftIcon class="size-4" />
      </Button>
      <Button
        variant={BUTTON_VARIANT.GHOST}
        size={BUTTON_SIZE.ICON}
        disabled={!canGoForward}
        aria-label="Go forward"
        title="Go forward"
        onclick={() => onForward?.()}
      >
        <ChevronRightIcon class="size-4" />
      </Button>
    </div>
  </div>

  <div class="flex items-center justify-between px-ui-4 pt-ui-4 pb-ui-2">
    <div class="flex items-center gap-ui-2">
      <h2
        class="text-ui-xs font-semibold tracking-wider text-text-muted uppercase"
      >
        Tasks
      </h2>
      <span data-testid="active-tasks-count" class={COUNT_PILL_CLASSES}>
        {activeTasks.length}
      </span>
    </div>

    <button
      type="button"
      onclick={() => onAddTask?.()}
      aria-label="New task"
      title="New task"
      class="flex size-ui-6 cursor-pointer items-center justify-center rounded-ui-md border border-border-default/80 bg-surface-elevated/80 text-ui-sm font-medium text-text-secondary transition hover:border-accent-border hover:bg-accent-subtle hover:text-accent-hover focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
    >
      <span aria-hidden="true">+</span>
      <span class="sr-only">New task</span>
    </button>
  </div>

  <nav
    class="flex-1 space-y-ui-1 overflow-y-auto px-ui-2 pb-ui-4"
    aria-label="Tasks"
  >
    {#if loading}
      <p class="px-ui-2-5 py-ui-6 text-center text-ui-xs text-text-subtle">
        Loading tasks...
      </p>
    {:else if tasks.length === 0}
      <div
        class="mx-ui-1 mt-ui-2 rounded-ui-lg border border-dashed border-border-subtle bg-surface-canvas/40 px-ui-3 py-ui-5 text-center"
      >
        <p class="text-ui-xs font-medium text-text-muted">No tasks yet</p>
        <p class="mt-ui-1 text-caption text-text-subtle">
          Combine an issue and a project to start a task.
        </p>
        <button
          type="button"
          onclick={() => onAddTask?.()}
          class="mt-ui-3 inline-flex cursor-pointer items-center gap-ui-1 rounded-ui-md bg-accent-subtle px-ui-2-5 py-ui-1 text-ui-xs font-medium text-accent-hover ring-1 ring-accent-border transition hover:bg-accent-primary/25 focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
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
          class="group flex w-full cursor-pointer items-start gap-ui-2-5 rounded-ui-lg px-ui-2-5 py-ui-2 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
            ? NAV_BUTTON_ACTIVE_CLASSES
            : NAV_BUTTON_INACTIVE_CLASSES}"
        >
          <span
            class="mt-ui-1-5 size-ui-2 shrink-0 rounded-ui-full {isInProgress
              ? 'animate-pulse bg-accent-hover'
              : isSelected
                ? 'bg-accent-hover'
                : 'bg-text-subtle group-hover:bg-text-muted'}"
          ></span>
          <span class="min-w-0 flex-1">
            <span
              class="block truncate font-ui-mono text-ui-xs font-semibold text-accent-hover"
            >
              {task.issue_key}
            </span>
            <span class="mt-0.5 block truncate text-ui-sm font-medium">
              {task.issue_summary}
            </span>
            <span
              class="mt-0.5 flex items-center gap-ui-1-5 truncate text-caption text-text-muted"
            >
              <span class="truncate">{task.project_name}</span>
              <span aria-hidden="true">·</span>
              <GitIcon class="size-3 shrink-0 text-status-warning" />
              <span class="truncate font-ui-mono">{task.worktree_name}</span>
            </span>
          </span>
        </button>
      {/each}

      {#if archivedTasks.length > 0}
        <div class="pt-ui-3">
          <button
            type="button"
            onclick={() => (showArchived = !showArchived)}
            class="flex w-full cursor-pointer items-center justify-between rounded-ui-md px-ui-2-5 py-ui-1-5 text-caption font-semibold tracking-wider text-text-subtle uppercase transition hover:bg-surface-elevated/50 hover:text-text-secondary"
          >
            <span>Archived ({archivedTasks.length})</span>
            <span>{showArchived ? "▾" : "▸"}</span>
          </button>
          {#if showArchived}
            <div class="mt-ui-1 space-y-ui-1">
              {#each archivedTasks as task (task.id)}
                {@const isSelected =
                  activeView === APP_VIEW.TASK && task.id === selectedTaskId}
                <button
                  type="button"
                  onclick={() => onSelectTask?.(task.id)}
                  aria-current={isSelected ? "page" : undefined}
                  data-testid="archived-task-item"
                  data-issue-key={task.issue_key}
                  title={`${task.issue_key}: ${task.issue_summary} (Archived)`}
                  class="group flex w-full cursor-pointer items-start gap-ui-2-5 rounded-ui-lg px-ui-2-5 py-ui-2 text-left opacity-75 transition hover:opacity-100 focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
                    ? 'bg-accent-subtle text-text-strong opacity-100 ring-1 ring-accent-border'
                    : 'text-text-muted hover:bg-surface-elevated/70 hover:text-text-primary'}"
                >
                  <span
                    class="mt-ui-1-5 size-ui-2 shrink-0 rounded-ui-full bg-text-subtle"
                  ></span>
                  <span class="min-w-0 flex-1">
                    <span
                      class="block truncate font-ui-mono text-ui-xs font-semibold text-text-muted"
                    >
                      {task.issue_key}
                    </span>
                    <span class="mt-0.5 block truncate text-ui-sm font-medium">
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

  <div class="shrink-0 space-y-ui-1 border-t border-border-subtle p-ui-2">
    <button
      type="button"
      onclick={() => onSelectProjects?.()}
      aria-current={activeView === APP_VIEW.PROJECTS ? "page" : undefined}
      class="{NAV_BUTTON_BASE_CLASSES} {activeView === APP_VIEW.PROJECTS
        ? NAV_BUTTON_ACTIVE_CLASSES
        : NAV_BUTTON_INACTIVE_CLASSES}"
    >
      <span class="flex items-center gap-ui-2-5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="size-4 shrink-0 {activeView === APP_VIEW.PROJECTS
            ? 'text-accent-hover'
            : 'text-text-muted'}"
        >
          <path
            d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"
          />
        </svg>
        <span>Projects</span>
      </span>
      <span class={COUNT_PILL_CLASSES}>
        {projectsCount}
      </span>
    </button>
    <button
      type="button"
      onclick={() => onSelectIssueSpecs?.()}
      aria-current={activeView === APP_VIEW.ISSUE_SPECS ? "page" : undefined}
      class="{NAV_BUTTON_BASE_CLASSES} {activeView === APP_VIEW.ISSUE_SPECS
        ? NAV_BUTTON_ACTIVE_CLASSES
        : NAV_BUTTON_INACTIVE_CLASSES}"
    >
      <span class="flex items-center gap-ui-2-5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="size-4 shrink-0 {activeView === APP_VIEW.ISSUE_SPECS
            ? 'text-accent-hover'
            : 'text-text-muted'}"
        >
          <path
            d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"
          />
          <path d="M14 2v6h6" />
          <path d="m9 15 2 2 4-4" />
        </svg>
        <span>Issue Specs</span>
      </span>
      <span class={COUNT_PILL_CLASSES}>
        {issueSpecsCount}
      </span>
    </button>
    <button
      type="button"
      onclick={() => onSelectIssues?.()}
      aria-current={activeView === APP_VIEW.ISSUES ? "page" : undefined}
      class="{NAV_BUTTON_BASE_CLASSES} {activeView === APP_VIEW.ISSUES
        ? NAV_BUTTON_ACTIVE_CLASSES
        : NAV_BUTTON_INACTIVE_CLASSES}"
    >
      <span class="flex items-center gap-ui-2-5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="size-4 shrink-0 {activeView === APP_VIEW.ISSUES
            ? 'text-accent-hover'
            : 'text-text-muted'}"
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
        class="size-ui-2 rounded-ui-full {atlassianConnected
          ? 'bg-status-success-hover'
          : 'bg-text-subtle'}"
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
        class="{NAV_BUTTON_BASE_CLASSES} {activeView === APP_VIEW.GITHUB_ISSUES
          ? NAV_BUTTON_ACTIVE_CLASSES
          : NAV_BUTTON_INACTIVE_CLASSES}"
      >
        <span class="flex items-center gap-ui-2-5">
          <svg
            viewBox="0 0 24 24"
            fill="currentColor"
            aria-hidden="true"
            class="size-4 shrink-0 {activeView === APP_VIEW.GITHUB_ISSUES
              ? 'text-accent-hover'
              : 'text-text-muted'}"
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
          class="size-ui-2 rounded-ui-full bg-status-success-hover"
          title="GitHub connected"
        ></span>
      </button>
    {/if}

    <button
      type="button"
      onclick={() => onOpenSettings?.()}
      class="{NAV_BUTTON_BASE_CLASSES} {NAV_BUTTON_INACTIVE_CLASSES}"
    >
      <span class="flex items-center gap-ui-2-5">
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.75"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
          class="size-4 shrink-0 text-text-muted"
        >
          <path
            d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"
          />
          <circle cx="12" cy="12" r="3" />
        </svg>
        <span>Settings</span>
      </span>
    </button>
  </div>
</aside>
