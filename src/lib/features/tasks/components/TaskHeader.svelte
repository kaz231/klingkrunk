<script lang="ts">
  import {
    ActionMenu,
    ACTION_MENU_ITEM_VARIANT,
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    BADGE_VARIANT,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    ExternalLinkIcon,
    GitIcon,
    VsCodeIcon,
    type ActionMenuEntry,
  } from "$lib/ui";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import type { GitInfo } from "$lib/features/projects";
  import type { Task } from "../types.js";

  interface TaskHeaderProps {
    task: Task;
    gitInfo?: GitInfo | null;
    now?: number;
    archiving?: boolean;
    exporting?: boolean;
    refreshingIssue?: boolean;
    vscodeAvailable?: boolean;
    openingInVscode?: boolean;
    vscodeError?: string;
    onArchive?: () => void;
    onExport?: () => void;
    onOpenFolder?: (path: string) => void;
    onOpenInVscode?: (path: string) => void;
    onOpenProject?: (projectId: number) => void;
    onRefreshIssue?: () => void;
    onDelete?: () => void;
  }

  let {
    task,
    gitInfo = null,
    now = Date.now(),
    archiving = false,
    exporting = false,
    refreshingIssue = false,
    vscodeAvailable = false,
    openingInVscode = false,
    vscodeError = "",
    onArchive,
    onExport,
    onOpenFolder,
    onOpenInVscode,
    onOpenProject,
    onRefreshIssue,
    onDelete,
  }: TaskHeaderProps = $props();

  let safeIssueUrl = $derived(safeHttpUrl(task?.issue_url));
  let trimmedIssueStatus = $derived(task?.issue_status?.trim() || "");
  let trimmedWorktreePath = $derived(task?.worktree_path?.trim() ?? "");
  let canOpenProject = $derived(
    typeof task?.project_id === "number" && typeof onOpenProject === "function",
  );

  let actionMenuItems = $derived.by((): ActionMenuEntry[] => {
    const items: ActionMenuEntry[] = [
      {
        id: "export",
        label: exporting ? "Exporting..." : "Export",
        disabled: exporting,
        testId: "task-action-export",
        onSelect: () => onExport?.(),
      },
    ];
    if (!task?.archived_at) {
      items.push({
        id: "archive",
        label: archiving ? "Archiving..." : "Archive",
        disabled: archiving,
        testId: "task-action-archive",
        onSelect: () => onArchive?.(),
      });
    }
    items.push({
      id: "delete",
      label: "Delete",
      variant: ACTION_MENU_ITEM_VARIANT.DANGER,
      testId: "task-action-delete",
      onSelect: () => onDelete?.(),
    });
    return items;
  });
</script>

<header
  class="w-full shrink-0 border-b border-border-subtle px-ui-8 py-ui-6 text-left"
>
  <div class="flex flex-wrap items-start justify-between gap-ui-4">
    <div class="min-w-0 flex-1">
      <div class="flex flex-wrap items-center gap-ui-2-5">
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.SM}
          href={safeIssueUrl ?? undefined}
          target={safeIssueUrl ? "_blank" : undefined}
          rel={safeIssueUrl ? "noopener noreferrer" : undefined}
          title={safeIssueUrl ? "Open issue in browser" : undefined}
          data-testid="task-issue-badge"
          class="gap-ui-1 border border-accent-border"
        >
          <span class="font-ui-mono">
            {trimmedIssueStatus
              ? `${task.issue_key} · ${trimmedIssueStatus}`
              : task.issue_key}
          </span>
          {#if safeIssueUrl}
            <ExternalLinkIcon class="size-3 shrink-0" />
          {/if}
        </Badge>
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

      <h1
        class="mt-ui-2-5 text-ui-xl font-bold tracking-tight text-text-strong"
      >
        {task.issue_summary}
      </h1>

      <div
        class="mt-ui-3 flex flex-wrap items-center gap-x-ui-6 gap-y-ui-2 text-ui-xs text-text-subtle"
      >
        <span>
          Project:
          {#if canOpenProject}
            <button
              type="button"
              onclick={() => {
                if (typeof task.project_id === "number") {
                  onOpenProject?.(task.project_id);
                }
              }}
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
        {#if !task.archived_at && trimmedWorktreePath}
          <span class="inline-flex max-w-full min-w-0 items-center gap-ui-1-5">
            <span class="shrink-0">Worktree:</span>
            <button
              type="button"
              data-testid="task-worktree-path"
              onclick={() => onOpenFolder?.(task.worktree_path)}
              title="Open worktree folder in Finder"
              class="max-w-full cursor-pointer truncate rounded-ui-sm font-ui-mono text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
            >
              {task.worktree_path}
            </button>
            {#if vscodeAvailable}
              <Button
                variant={BUTTON_VARIANT.GHOST}
                size={BUTTON_SIZE.ICON_SM}
                data-testid="task-open-vscode"
                aria-label="Open in VS Code"
                title="Open in VS Code"
                disabled={openingInVscode}
                class="shrink-0"
                onclick={() => {
                  if (!openingInVscode && trimmedWorktreePath) {
                    onOpenInVscode?.(trimmedWorktreePath);
                  }
                }}
              >
                <VsCodeIcon class="size-3.5" />
              </Button>
            {/if}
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
      <ActionMenu
        label="Task actions"
        menuId={`task-actions-menu-${task.id}`}
        triggerTestId="task-actions-trigger"
        menuTestId="task-actions-menu"
        items={actionMenuItems}
      />
    </div>
  </div>

  {#if vscodeError}
    <Alert
      variant={ALERT_VARIANT.DANGER}
      size={ALERT_SIZE.SM}
      class="mt-ui-3"
      data-testid="task-vscode-error"
    >
      {vscodeError}
    </Alert>
  {/if}
</header>
