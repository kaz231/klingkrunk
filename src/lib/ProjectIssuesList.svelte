<script>
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ChevronDownIcon,
    ChevronRightIcon,
    ListBulletIcon,
  } from "$lib/ui";

  let {
    groupedItems = [],
    isJira = false,
    expandedParentKeys,
    loadingSubtaskKeys = null,
    subtaskErrorByParentKey = {},
    startingOrchestratorKey = null,
    onToggleParent,
    onRetrySubtasks,
    onOpenTask,
    onRunWorkflow,
    onRefineIssue,
    onRunOrchestrator,
  } = $props();

  function handleParentRowKeydown(event, issueKey) {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggleParent?.(issueKey);
    }
  }
</script>

{#snippet issueRowContent(
  rowItem,
  { hasSubtasks = false, isExpanded = false, subtaskCount = 0 } = {},
)}
  <div class="min-w-0 flex-1">
    <div class="flex flex-wrap items-center gap-ui-2">
      {#if hasSubtasks}
        <span
          class="inline-flex shrink-0 items-center text-text-muted"
          data-testid="project-issue-expand-icon"
          aria-hidden="true"
        >
          {#if isExpanded}
            <ChevronDownIcon class="size-ui-3-5" />
          {:else}
            <ChevronRightIcon class="size-ui-3-5" />
          {/if}
        </span>
      {/if}

      {#if rowItem.url}
        <a
          href={rowItem.url}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="project-issue-link"
          onclick={(e) => e.stopPropagation()}
          title={isJira ? "Open issue in Jira" : "Open issue on GitHub"}
          class="inline-flex items-center gap-ui-1 rounded-ui-sm bg-accent-subtle px-ui-2 py-0.5 font-ui-mono text-ui-xs font-semibold text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
        >
          <span>{rowItem.key}</span>
          <span aria-hidden="true">&nearr;</span>
        </a>
      {:else}
        <span
          class="inline-flex items-center gap-ui-1-5"
          data-testid="project-issue-fallback"
        >
          <Badge
            variant={BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.XS}
            class="font-ui-mono"
          >
            {rowItem.key}
          </Badge>
          <span class="text-caption text-text-subtle">
            {rowItem.issueLinkFallback}
          </span>
        </span>
      {/if}

      <Badge
        variant={BADGE_VARIANT.SUCCESS}
        size={BADGE_SIZE.SM}
        data-testid="project-issue-status"
        class="capitalize"
      >
        {rowItem.status}
      </Badge>

      {#if hasSubtasks}
        <Badge
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
          data-testid="project-issue-subtask-count"
          title={`${subtaskCount} sub-task${subtaskCount === 1 ? "" : "s"}`}
          class="gap-ui-1"
        >
          <ListBulletIcon class="size-ui-3 shrink-0" />
          <span>{subtaskCount}</span>
        </Badge>
      {/if}

      {#if rowItem.assignee}
        <span
          class="text-caption text-text-subtle"
          data-testid="project-issue-assignee"
        >
          Assignee: {rowItem.assignee}
        </span>
      {/if}
    </div>

    <p
      data-testid="project-issue-title"
      class="mt-ui-1-5 truncate text-ui-sm font-medium text-text-strong"
      title={rowItem.summary}
    >
      {rowItem.summary}
    </p>
  </div>

  <div class="flex shrink-0 items-center gap-ui-2">
    {#if !hasSubtasks}
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        data-testid="project-issue-refine"
        onclick={(e) => {
          e.stopPropagation();
          onRefineIssue?.(rowItem.issue);
        }}
      >
        <span>Refine</span>
      </Button>
    {/if}
    {#if hasSubtasks}
      <Button
        variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
        size={BUTTON_SIZE.SM}
        disabled={startingOrchestratorKey === rowItem.key}
        data-testid="project-issue-run-orchestrator"
        onclick={(e) => {
          e.stopPropagation();
          onRunOrchestrator?.(rowItem);
        }}
      >
        <span>
          {startingOrchestratorKey === rowItem.key
            ? "Starting..."
            : "Run Orchestrator"}
        </span>
      </Button>
    {/if}
    {#if rowItem.taskId != null}
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        data-testid="project-issue-open-workflow"
        onclick={(e) => {
          e.stopPropagation();
          onOpenTask?.(rowItem.taskId);
        }}
      >
        <span>Open Workflow</span>
      </Button>
    {:else}
      <Button
        variant={BUTTON_VARIANT.SUBTLE}
        size={BUTTON_SIZE.SM}
        data-testid="project-issue-run-workflow"
        onclick={(e) => {
          e.stopPropagation();
          onRunWorkflow?.(rowItem.issue);
        }}
      >
        <span>Run Workflow</span>
      </Button>
    {/if}
  </div>
{/snippet}

<ul class="space-y-ui-2-5" data-testid="project-issues-list">
  {#each groupedItems as item, index (`${item.key}:${index}`)}
    {@const subtaskCount =
      item.subtasks.length > 0
        ? item.subtasks.length
        : Number(item.subIssuesCount ?? 0) > 0
          ? Number(item.subIssuesCount)
          : 0}
    {@const hasSubtasks = subtaskCount > 0}
    {@const isExpanded = hasSubtasks && expandedParentKeys.has(item.key)}
    {@const subtasksLoading = Boolean(loadingSubtaskKeys?.has(item.key))}
    {@const subtasksError = subtaskErrorByParentKey?.[item.key] ?? ""}
    <li class="space-y-ui-1-5" data-testid="project-issue-group">
      {#if hasSubtasks}
        <div
          role="button"
          tabindex="0"
          aria-expanded={isExpanded}
          data-testid="project-issue-item"
          data-issue-key={item.key}
          onclick={() => onToggleParent?.(item.key)}
          onkeydown={(e) => handleParentRowKeydown(e, item.key)}
          class="flex cursor-pointer flex-wrap items-center justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle px-ui-4 py-ui-3-5 transition hover:border-border-default focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
        >
          {@render issueRowContent(item, {
            hasSubtasks: true,
            isExpanded,
            subtaskCount,
          })}
        </div>
      {:else}
        <div
          data-testid="project-issue-item"
          data-issue-key={item.key}
          class="flex flex-wrap items-center justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle px-ui-4 py-ui-3-5 transition hover:border-border-default"
        >
          {@render issueRowContent(item)}
        </div>
      {/if}

      {#if hasSubtasks && isExpanded}
        {#if subtasksLoading}
          <div
            class="ml-ui-6 rounded-ui-lg border border-border-subtle bg-surface-base px-ui-3-5 py-ui-3 text-ui-xs text-text-muted"
            data-testid="project-issue-subtasks-loading"
          >
            Loading sub-tasks...
          </div>
        {:else if subtasksError}
          <Alert
            variant={ALERT_VARIANT.DANGER}
            size={ALERT_SIZE.SM}
            data-testid="project-issue-subtasks-error"
            class="ml-ui-6 flex flex-wrap items-center justify-between gap-ui-3"
          >
            <div class="min-w-0 flex-1">
              <p class="font-medium">Failed to load sub-tasks</p>
              <p class="mt-ui-1 text-ui-xs opacity-90">{subtasksError}</p>
            </div>
            {#if onRetrySubtasks}
              <Button
                variant={BUTTON_VARIANT.SECONDARY}
                size={BUTTON_SIZE.SM}
                data-testid="project-issue-subtasks-retry"
                onclick={(e) => {
                  e.stopPropagation();
                  onRetrySubtasks?.(item);
                }}
              >
                Retry
              </Button>
            {/if}
          </Alert>
        {:else if item.subtasks.length > 0}
          <ul
            class="ml-ui-6 space-y-ui-1-5 border-l border-border-subtle pl-ui-3"
            data-testid="project-issue-subtasks"
          >
            {#each item.subtasks as subtask, subIndex (`${subtask.key}:${subIndex}`)}
              <li
                data-testid="project-issue-item"
                data-issue-key={subtask.key}
                data-issue-subtask="true"
                class="flex flex-wrap items-center justify-between gap-ui-4 rounded-ui-lg border border-border-subtle bg-surface-base px-ui-3-5 py-ui-3 transition hover:border-border-default"
              >
                {@render issueRowContent(subtask)}
              </li>
            {/each}
          </ul>
        {:else}
          <div
            class="ml-ui-6 rounded-ui-lg border border-dashed border-border-subtle bg-surface-base px-ui-3-5 py-ui-3 text-ui-xs text-text-muted"
            data-testid="project-issue-subtasks-empty"
          >
            No sub-tasks found.
          </div>
        {/if}
      {/if}
    </li>
  {/each}
</ul>
