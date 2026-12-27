<script lang="ts">
  import type { SvelteSet } from "svelte/reactivity";
  import {
    ActionMenu,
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
    PlayIcon,
    Tooltip,
    TOOLTIP_POSITION,
  } from "$lib/ui";
  import {
    resolveProjectIssueStatusBadgeVariant,
    type FormattedProjectIssueItem,
    type GroupedProjectIssueItem,
  } from "../projectPageHelpers.js";

  interface Props {
    groupedItems?: Array<GroupedProjectIssueItem<FormattedProjectIssueItem>>;
    isJira?: boolean;
    expandedParentKeys: Set<string> | SvelteSet<string>;
    loadingSubtaskKeys?: Set<string> | SvelteSet<string> | null;
    subtaskErrorByParentKey?: Record<string, string>;
    startingOrchestratorKey?: string | null;
    selectedIssueKey?: string | null;
    onSelectIssue?: (rowItem: FormattedProjectIssueItem) => void;
    onToggleParent?: (issueKey: string) => void;
    onRetrySubtasks?: (
      item: GroupedProjectIssueItem<FormattedProjectIssueItem>,
    ) => void;
    onOpenTask?: (taskId: number | null) => void;
    onRunWorkflow?: (issue: FormattedProjectIssueItem["issue"]) => void;
    onRefineIssue?: (issue: FormattedProjectIssueItem["issue"]) => void;
    onRunOrchestrator?: (
      item: GroupedProjectIssueItem<FormattedProjectIssueItem>,
    ) => void;
  }

  let {
    groupedItems = [],
    isJira = false,
    expandedParentKeys,
    loadingSubtaskKeys = null,
    subtaskErrorByParentKey = {},
    startingOrchestratorKey = null,
    selectedIssueKey = null,
    onSelectIssue = undefined,
    onToggleParent = undefined,
    onRetrySubtasks = undefined,
    onOpenTask = undefined,
    onRunWorkflow = undefined,
    onRefineIssue = undefined,
    onRunOrchestrator = undefined,
  }: Props = $props();

  function isInteractiveRowTarget(target: unknown): boolean {
    return (
      target instanceof Element &&
      Boolean(
        target.closest(
          "a, button, [role='menu'], [role='menuitem'], [data-issue-row-actions]",
        ),
      )
    );
  }

  function handleRowClick(
    event: MouseEvent,
    rowItem: FormattedProjectIssueItem,
  ): void {
    if (isInteractiveRowTarget(event.target)) return;
    onSelectIssue?.(rowItem);
  }

  function handleRowKeydown(
    event: KeyboardEvent,
    rowItem: FormattedProjectIssueItem,
  ): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onSelectIssue?.(rowItem);
    }
  }
</script>

{#snippet issueRowContent(
  rowItem: FormattedProjectIssueItem,
  {
    hasSubtasks = false,
    isExpanded = false,
    subtaskCount = 0,
  }: {
    hasSubtasks?: boolean;
    isExpanded?: boolean;
    subtaskCount?: number;
  } = {},
)}
  <div class="min-w-0 flex-1">
    <div class="flex flex-wrap items-center gap-ui-2">
      {#if hasSubtasks}
        <Button
          variant={BUTTON_VARIANT.GHOST}
          size={BUTTON_SIZE.ICON_SM}
          aria-expanded={isExpanded}
          aria-label={isExpanded
            ? `Collapse sub-tasks for ${rowItem.key}`
            : `Expand sub-tasks for ${rowItem.key}`}
          data-testid="project-issue-expand"
          class="shrink-0"
          onclick={(e: MouseEvent) => {
            e.stopPropagation();
            onToggleParent?.(rowItem.key);
          }}
        >
          <span
            class="inline-flex items-center text-text-muted"
            data-testid="project-issue-expand-icon"
            aria-hidden="true"
          >
            {#if isExpanded}
              <ChevronDownIcon class="size-ui-3-5" />
            {:else}
              <ChevronRightIcon class="size-ui-3-5" />
            {/if}
          </span>
        </Button>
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
        variant={resolveProjectIssueStatusBadgeVariant(rowItem.status, {
          isJira,
        })}
        size={BADGE_SIZE.SM}
        data-testid="project-issue-status"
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

  <div class="flex shrink-0 items-center gap-ui-2" data-issue-row-actions="">
    {#if hasSubtasks}
      {@const isStartingOrchestrator = startingOrchestratorKey === rowItem.key}
      {@const orchestratorActionLabel = isStartingOrchestrator
        ? "Starting..."
        : "Run Orchestrator"}
      <Tooltip
        text={orchestratorActionLabel}
        position={TOOLTIP_POSITION.TOP}
        floating={true}
        tooltipTestId="project-issue-run-orchestrator-tooltip"
        class={isStartingOrchestrator ? "cursor-not-allowed" : ""}
      >
        {#snippet children({ tooltipId })}
          <Button
            variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
            size={BUTTON_SIZE.ICON}
            disabled={isStartingOrchestrator}
            aria-label={orchestratorActionLabel}
            aria-describedby={tooltipId}
            data-testid="project-issue-run-orchestrator"
            class="disabled:pointer-events-none"
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              onRunOrchestrator?.(
                "subtasks" in rowItem
                  ? (rowItem as GroupedProjectIssueItem<FormattedProjectIssueItem>)
                  : { ...rowItem, subtasks: [] },
              );
            }}
          >
            <PlayIcon class="size-ui-3-5" />
          </Button>
        {/snippet}
      </Tooltip>
    {/if}

    {#if rowItem.taskId != null}
      <Button
        variant={BUTTON_VARIANT.SECONDARY}
        size={BUTTON_SIZE.SM}
        data-testid="project-issue-open-workflow"
        onclick={(e: MouseEvent) => {
          e.stopPropagation();
          onOpenTask?.(rowItem.taskId);
        }}
      >
        <span>Open Workflow</span>
      </Button>
    {:else}
      <Tooltip
        text="Run Workflow"
        position={TOOLTIP_POSITION.TOP}
        floating={true}
        tooltipTestId="project-issue-run-workflow-tooltip"
      >
        {#snippet children({ tooltipId })}
          <Button
            variant={BUTTON_VARIANT.SUBTLE}
            size={BUTTON_SIZE.ICON}
            aria-label="Run Workflow"
            aria-describedby={tooltipId}
            data-testid="project-issue-run-workflow"
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              onRunWorkflow?.(rowItem.issue);
            }}
          >
            <PlayIcon class="size-ui-3-5" />
          </Button>
        {/snippet}
      </Tooltip>
    {/if}

    {#if !hasSubtasks}
      <ActionMenu
        label={`Actions for ${rowItem.key}`}
        triggerTestId="project-issue-actions-trigger"
        menuTestId="project-issue-actions-menu"
        floating={true}
        stopPropagation={true}
        items={[
          {
            id: "refine",
            label: "Refine",
            testId: "project-issue-refine",
            onSelect: () => onRefineIssue?.(rowItem.issue),
          },
        ]}
      />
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
    {@const isSelected = selectedIssueKey === item.key}
    <li class="space-y-ui-1-5" data-testid="project-issue-group">
      <div
        role="button"
        tabindex="0"
        aria-current={isSelected ? "true" : undefined}
        data-testid="project-issue-item"
        data-issue-key={item.key}
        onclick={(e) => handleRowClick(e, item)}
        onkeydown={(e) => handleRowKeydown(e, item)}
        class="flex cursor-pointer flex-wrap items-center justify-between gap-ui-4 rounded-ui-xl border px-ui-4 py-ui-3-5 transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
          ? 'border-accent-border bg-accent-subtle/40'
          : 'border-border-subtle bg-surface-subtle hover:border-border-default'}"
      >
        {@render issueRowContent(item, {
          hasSubtasks,
          isExpanded,
          subtaskCount,
        })}
      </div>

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
                onclick={(e: MouseEvent) => {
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
              {@const isSubtaskSelected = selectedIssueKey === subtask.key}
              <li>
                <div
                  role="button"
                  tabindex="0"
                  aria-current={isSubtaskSelected ? "true" : undefined}
                  data-testid="project-issue-item"
                  data-issue-key={subtask.key}
                  data-issue-subtask="true"
                  onclick={(e) => handleRowClick(e, subtask)}
                  onkeydown={(e) => handleRowKeydown(e, subtask)}
                  class="flex cursor-pointer flex-wrap items-center justify-between gap-ui-4 rounded-ui-lg border px-ui-3-5 py-ui-3 transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSubtaskSelected
                    ? 'border-accent-border bg-accent-subtle/40'
                    : 'border-border-subtle bg-surface-base hover:border-border-default'}"
                >
                  {@render issueRowContent(subtask)}
                </div>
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
