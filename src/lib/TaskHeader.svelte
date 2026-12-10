<script>
  import {
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
  } from "$lib/ui";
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
    onOpenProject,
    onRefreshIssue,
    onDelete,
  } = $props();

  let canOpenProject = $derived(
    task?.project_id != null &&
      task.project_id !== "" &&
      typeof onOpenProject === "function",
  );
</script>

<header
  class="w-full shrink-0 border-b border-border-subtle px-ui-8 py-ui-6 text-left"
>
  <div class="flex flex-wrap items-start justify-between gap-ui-4">
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-ui-2-5">
        <span
          class="rounded-ui-md bg-accent-subtle px-ui-2 py-0.5 font-ui-mono text-ui-xs font-semibold text-accent-hover ring-1 ring-accent-border"
        >
          {task.issue_key}
        </span>
        {#if task.issue_status}
          <span
            class="rounded-ui-full border border-border-default bg-surface-base px-ui-2-5 py-0.5 text-ui-xs font-medium text-text-primary"
          >
            {task.issue_status}
          </span>
        {/if}
        {#if gitInfo?.is_repo}
          <span
            class="inline-flex items-center gap-ui-1-5 rounded-ui-full border border-border-default bg-surface-base px-ui-2-5 py-0.5 text-ui-xs font-medium text-text-primary"
            title={gitInfo.is_detached
              ? `Detached HEAD at ${gitInfo.branch ?? "HEAD"}`
              : `Git branch: ${gitInfo.branch ?? "unknown"}`}
          >
            <GitIcon class="size-3.5 shrink-0 text-status-warning" />
            <span class="font-ui-mono">
              {gitInfo.branch ?? "HEAD"}
            </span>
            {#if gitInfo.is_detached}
              <span class="text-2xs text-status-warning-hover">(detached)</span>
            {/if}
          </span>
        {/if}
        {#if task.archived_at}
          <Badge variant={BADGE_VARIANT.WARNING} size={BADGE_SIZE.SM}>
            Archived
          </Badge>
        {/if}
      </div>

      <div class="mt-ui-2-5 flex flex-wrap items-center gap-ui-2-5">
        <h1 class="text-ui-xl font-bold tracking-tight text-text-strong">
          {task.issue_summary}
        </h1>

        <div class="flex items-center gap-ui-1-5">
          <Button
            variant={issueSidebarOpen
              ? BUTTON_VARIANT.SUBTLE
              : BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={() => onToggleIssueSidebar?.()}
            aria-label="Toggle issue description"
            aria-pressed={issueSidebarOpen}
            title="View issue description"
          >
            <svg
              class="size-3.5 shrink-0"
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
          </Button>

          {#if !task.archived_at && task.worktree_path}
            <Button
              variant={BUTTON_VARIANT.SECONDARY}
              size={BUTTON_SIZE.SM}
              onclick={() => onOpenTerminal?.()}
              aria-label="Open Terminal in Worktree"
              title="Open Terminal in Worktree"
            >
              <span
                class="font-ui-mono text-caption text-accent-hover"
                aria-hidden="true"
              >
                &gt;_
              </span>
              <span>Terminal</span>
            </Button>
          {/if}

          {#if !task.archived_at}
            <Button
              variant={BUTTON_VARIANT.SECONDARY}
              size={BUTTON_SIZE.SM}
              onclick={() => onArchive?.()}
              disabled={archiving}
              aria-label="Archive task and remove worktree"
              title="Archive task and remove worktree"
            >
              <span>
                {archiving ? "Archiving..." : "Archive"}
              </span>
            </Button>
          {/if}
        </div>
      </div>

      <div
        class="mt-ui-3 flex flex-wrap items-center gap-x-ui-6 gap-y-ui-2 text-ui-xs text-text-subtle"
      >
        <span>
          Project:
          {#if canOpenProject}
            <button
              type="button"
              onclick={() => onOpenProject(task.project_id)}
              title={`Open ${task.project_name} project`}
              class="cursor-pointer rounded-ui-sm font-medium text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
            >
              {task.project_name}
            </button>
          {:else}
            <span class="font-medium text-text-secondary">
              {task.project_name}
            </span>
          {/if}
        </span>
        {#if !task.archived_at && task.worktree_path}
          <span>
            Worktree:
            <button
              type="button"
              onclick={() => onOpenFolder?.(task.worktree_path)}
              title="Open worktree folder in Finder"
              class="cursor-pointer rounded-ui-sm font-ui-mono text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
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
            class="text-text-secondary"
          >
            {formatRelativeTime(task.updated_at, now)}
          </time>
        </span>
      </div>
    </div>

    <div class="flex shrink-0 items-center gap-ui-2">
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        onclick={() => onRefreshIssue?.()}
        disabled={refreshingIssue}
      >
        {refreshingIssue ? "Refreshing..." : "Refresh Issue"}
      </Button>
      <Button
        variant={BUTTON_VARIANT.DANGER}
        size={BUTTON_SIZE.SM}
        onclick={() => onDelete?.()}
      >
        Delete
      </Button>
    </div>
  </div>
</header>
