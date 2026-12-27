<script lang="ts">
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
  } from "$lib/ui";
  import type { BadgeVariant } from "$lib/ui/components/Badge.svelte";
  import ArchiveOrchestratorDialog from "./ArchiveOrchestratorDialog.svelte";
  import {
    MAX_PARALLEL_ORCHESTRATOR_SUBTASKS,
    ORCHESTRATOR_STATUS,
    ORCHESTRATOR_SUBTASK_STATUS,
    isOrchestratorArchived,
  } from "../api.js";
  import type { Orchestrator, OrchestratorSubtask } from "../types.js";
  import { formatAgentLabel } from "$lib/shared/utils/codingAgents.js";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import {
    indexSubtasksByKey,
    isSubtaskBlockedByFailedParent,
    summarizeOrchestratorProgress,
  } from "../orchestratorSubtasks.js";

  interface Props {
    orchestrator?: Orchestrator | null;
    errorMsg?: string;
    onOpenTask?: ((taskId: number) => void) | undefined;
    onOpenProject?: ((projectId: number) => void) | undefined;
    onRetrySubtask?:
      | ((orchestratorId: number, subtaskId: number) => Promise<unknown> | void)
      | undefined;
    onArchiveOrchestrator?:
      | ((
          orchestratorId: number,
          forceWorktree: boolean,
        ) => Promise<unknown> | void)
      | undefined;
  }

  let {
    orchestrator = null,
    errorMsg = "",
    onOpenTask = undefined,
    onOpenProject = undefined,
    onRetrySubtask = undefined,
    onArchiveOrchestrator = undefined,
  }: Props = $props();

  const SUBTASK_BADGE_VARIANT: Readonly<Record<string, BadgeVariant>> =
    Object.freeze({
      [ORCHESTRATOR_SUBTASK_STATUS.PENDING]: BADGE_VARIANT.NEUTRAL,
      [ORCHESTRATOR_SUBTASK_STATUS.RUNNING]: BADGE_VARIANT.ACCENT,
      [ORCHESTRATOR_SUBTASK_STATUS.FAILED]: BADGE_VARIANT.DANGER,
      [ORCHESTRATOR_SUBTASK_STATUS.COMPLETED]: BADGE_VARIANT.SUCCESS,
      [ORCHESTRATOR_SUBTASK_STATUS.ARCHIVED]: BADGE_VARIANT.INFO,
    });

  const ORCHESTRATOR_BADGE_VARIANT: Readonly<Record<string, BadgeVariant>> =
    Object.freeze({
      [ORCHESTRATOR_STATUS.ORDERING]: BADGE_VARIANT.INFO,
      [ORCHESTRATOR_STATUS.RUNNING]: BADGE_VARIANT.ACCENT,
      [ORCHESTRATOR_STATUS.PAUSED]: BADGE_VARIANT.WARNING,
      [ORCHESTRATOR_STATUS.FAILED]: BADGE_VARIANT.DANGER,
      [ORCHESTRATOR_STATUS.COMPLETED]: BADGE_VARIANT.SUCCESS,
      [ORCHESTRATOR_STATUS.ARCHIVED]: BADGE_VARIANT.NEUTRAL,
    });

  let retryingSubtaskId = $state<number | null>(null);
  let archiveDialogOpen = $state(false);

  let isArchived = $derived(isOrchestratorArchived(orchestrator));
  let actionMenuItems = $derived.by(() => {
    if (!orchestrator || isArchived) return [];
    return [
      {
        id: "archive",
        label: "Archive",
        testId: "orchestrator-action-archive",
        onSelect: () => {
          archiveDialogOpen = true;
        },
      },
    ];
  });
  let parentIssueUrl = $derived(safeHttpUrl(orchestrator?.parent_issue_url));
  let subtasks = $derived(
    Array.isArray(orchestrator?.subtasks) ? orchestrator.subtasks : [],
  );
  let subtasksByKey = $derived(indexSubtasksByKey(subtasks));
  let progress = $derived(summarizeOrchestratorProgress(subtasks));

  async function handleRetry(subtask: OrchestratorSubtask): Promise<void> {
    if (!orchestrator || !onRetrySubtask || retryingSubtaskId !== null) return;
    retryingSubtaskId = subtask.id;
    try {
      await onRetrySubtask(orchestrator.id, subtask.id);
    } finally {
      retryingSubtaskId = null;
    }
  }
</script>

{#if !orchestrator}
  <div
    class="flex flex-1 items-center justify-center p-ui-8 text-ui-sm text-text-muted"
    data-testid="orchestrator-empty"
  >
    Select an active orchestrator from the sidebar or start one from a project
    issue with subtasks.
  </div>
{:else}
  <div
    class="flex min-h-0 flex-1 flex-col overflow-hidden"
    data-testid="orchestrator-view"
    data-orchestrator-id={orchestrator.id}
  >
    <header
      class="shrink-0 border-b border-border-subtle bg-surface-subtle/60 px-ui-8 py-ui-5"
      data-testid="orchestrator-header"
    >
      <div class="mx-auto max-w-5xl space-y-ui-3">
        <div class="flex flex-wrap items-center justify-between gap-ui-3">
          <div class="flex flex-wrap items-center gap-ui-2">
            <Badge
              variant={BADGE_VARIANT.NEUTRAL}
              size={BADGE_SIZE.XS}
              class="uppercase"
            >
              {orchestrator.issue_provider}
            </Badge>
            {#if parentIssueUrl}
              <a
                href={parentIssueUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="orchestrator-parent-link"
                class="inline-flex items-center gap-ui-1 rounded-ui-sm bg-accent-subtle px-ui-2 py-0.5 font-ui-mono text-ui-xs font-semibold text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
              >
                <span>{orchestrator.parent_issue_key}</span>
                <span aria-hidden="true">&nearr;</span>
              </a>
            {:else}
              <Badge
                variant={BADGE_VARIANT.ACCENT}
                size={BADGE_SIZE.SM}
                data-testid="orchestrator-parent-key"
                class="font-ui-mono"
              >
                {orchestrator.parent_issue_key}
              </Badge>
            {/if}

            {#if orchestrator.parent_issue_status}
              <Badge
                variant={BADGE_VARIANT.NEUTRAL}
                size={BADGE_SIZE.SM}
                data-testid="orchestrator-parent-status"
              >
                {orchestrator.parent_issue_status}
              </Badge>
            {/if}

            <Badge
              variant={ORCHESTRATOR_BADGE_VARIANT[orchestrator.status] ??
                BADGE_VARIANT.NEUTRAL}
              size={BADGE_SIZE.SM}
              data-testid="orchestrator-status"
              class="capitalize"
            >
              {orchestrator.status}
            </Badge>
          </div>

          <div
            class="flex flex-wrap items-center gap-ui-2 text-ui-xs text-text-muted"
          >
            {#if onOpenProject}
              <button
                type="button"
                onclick={() => onOpenProject?.(orchestrator.project_id)}
                data-testid="orchestrator-project-link"
                class="cursor-pointer rounded-ui-sm px-ui-1-5 py-0.5 font-medium text-text-secondary transition hover:bg-surface-elevated hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
              >
                {orchestrator.project_name}
              </button>
            {:else}
              <span>{orchestrator.project_name}</span>
            {/if}
            {#if orchestrator.workflow_name}
              <span aria-hidden="true">·</span>
              <span data-testid="orchestrator-workflow-name">
                Workflow: {orchestrator.workflow_name}
              </span>
            {/if}
            <span aria-hidden="true">·</span>
            <span data-testid="orchestrator-model-label">
              {formatAgentLabel(orchestrator.agent_id)} ({orchestrator.agent_model})
            </span>
            {#if actionMenuItems.length > 0}
              <ActionMenu
                label="Orchestrator actions"
                menuId={`orchestrator-actions-menu-${orchestrator.id}`}
                triggerTestId="orchestrator-actions-trigger"
                menuTestId="orchestrator-actions-menu"
                items={actionMenuItems}
              />
            {/if}
          </div>
        </div>

        <div>
          <h1
            class="text-ui-lg font-semibold text-text-strong"
            data-testid="orchestrator-parent-summary"
          >
            {orchestrator.parent_issue_summary}
          </h1>
          {#if orchestrator.parent_issue_description?.trim()}
            <p
              class="mt-ui-1 line-clamp-3 text-ui-xs whitespace-pre-line text-text-muted"
              data-testid="orchestrator-parent-description"
            >
              {orchestrator.parent_issue_description.trim()}
            </p>
          {/if}
        </div>
      </div>
    </header>

    <div class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6">
      <div class="mx-auto max-w-5xl space-y-ui-4">
        {#if errorMsg}
          <Alert
            variant={ALERT_VARIANT.DANGER}
            size={ALERT_SIZE.SM}
            data-testid="orchestrator-action-error"
          >
            {errorMsg}
          </Alert>
        {/if}

        {#if orchestrator.status === ORCHESTRATOR_STATUS.ORDERING}
          <Alert
            variant={ALERT_VARIANT.INFO}
            size={ALERT_SIZE.MD}
            data-testid="orchestrator-ordering-banner"
          >
            Determining subtask execution order using
            {formatAgentLabel(orchestrator.agent_id)} ({orchestrator.agent_model})...
          </Alert>
        {:else if orchestrator.status === ORCHESTRATOR_STATUS.PAUSED}
          <Alert
            variant={ALERT_VARIANT.WARNING}
            size={ALERT_SIZE.MD}
            data-testid="orchestrator-paused-banner"
          >
            <p class="font-medium">
              Orchestrator paused because a subtask workflow failed.
            </p>
            <p class="mt-ui-1 text-ui-xs opacity-90">
              {orchestrator.error ||
                "Open the failed workflow to fix and complete it, or retry the failed subtask."}
            </p>
          </Alert>
        {:else if orchestrator.status === ORCHESTRATOR_STATUS.FAILED}
          <Alert
            variant={ALERT_VARIANT.DANGER}
            size={ALERT_SIZE.MD}
            data-testid="orchestrator-failed-banner"
          >
            <p class="font-medium">Orchestrator failed</p>
            {#if orchestrator.error}
              <p class="mt-ui-1 text-ui-xs opacity-90">{orchestrator.error}</p>
            {/if}
          </Alert>
        {:else if orchestrator.status === ORCHESTRATOR_STATUS.ARCHIVED}
          <Alert
            variant={ALERT_VARIANT.SUCCESS}
            size={ALERT_SIZE.MD}
            data-testid="orchestrator-archived-banner"
          >
            This orchestrator and its subtask workflows have been archived.
          </Alert>
        {:else if orchestrator.status === ORCHESTRATOR_STATUS.RUNNING && progress.failed > 0}
          <Alert
            variant={ALERT_VARIANT.WARNING}
            size={ALERT_SIZE.MD}
            data-testid="orchestrator-partial-failure-banner"
          >
            <p class="font-medium">
              {`${progress.failed} ${progress.failed === 1 ? "subtask failed" : "subtasks failed"} while sibling workflows continue running.`}
            </p>
            <p class="mt-ui-1 text-ui-xs opacity-90">
              Open or retry the failed subtask manually; independent subtasks
              remain active.
            </p>
          </Alert>
        {/if}

        <div class="flex flex-wrap items-center justify-between gap-ui-3">
          <div class="flex flex-wrap items-center gap-ui-2">
            <h2 class="text-ui-sm font-semibold text-text-strong">
              Ordered Subtasks
            </h2>
            {#if progress.usesDag || progress.running > 0}
              <Badge
                variant={progress.running > 0
                  ? BADGE_VARIANT.ACCENT
                  : BADGE_VARIANT.NEUTRAL}
                size={BADGE_SIZE.SM}
                data-testid="orchestrator-parallel-status"
              >
                {`${progress.running}/${MAX_PARALLEL_ORCHESTRATOR_SUBTASKS} workflows running`}
              </Badge>
            {/if}
          </div>
          <span
            class="text-ui-xs text-text-muted"
            data-testid="orchestrator-progress-summary"
          >
            {progress.running} running · {progress.completed}/{progress.total}
            completed · {progress.archived}/{progress.total} archived{#if progress.failed > 0}
              · {progress.failed} failed{/if}
          </span>
        </div>

        <ul class="space-y-ui-2-5" data-testid="orchestrator-subtasks-list">
          {#each subtasks as subtask, index (subtask.id)}
            {@const subUrl = safeHttpUrl(subtask.issue_url)}
            {@const subPrUrl = safeHttpUrl(subtask.pr_url)}
            {@const deps = Array.isArray(subtask.depends_on)
              ? subtask.depends_on
              : null}
            {@const isBlocked = isSubtaskBlockedByFailedParent(
              subtask,
              subtasksByKey,
            )}
            <li
              data-testid="orchestrator-subtask-item"
              data-issue-key={subtask.issue_key}
              data-status={subtask.status}
              class="flex flex-wrap items-center justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle px-ui-4 py-ui-3-5"
            >
              <div class="min-w-0 flex-1 space-y-ui-1">
                <div class="flex flex-wrap items-center gap-ui-2">
                  <span
                    class="font-ui-mono text-caption text-text-subtle"
                    data-testid="orchestrator-subtask-order"
                  >
                    #{index + 1}
                  </span>

                  {#if subUrl}
                    <a
                      href={subUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex items-center gap-ui-1 rounded-ui-sm bg-accent-subtle px-ui-2 py-0.5 font-ui-mono text-ui-xs font-semibold text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
                    >
                      <span>{subtask.issue_key}</span>
                      <span aria-hidden="true">&nearr;</span>
                    </a>
                  {:else}
                    <Badge
                      variant={BADGE_VARIANT.NEUTRAL}
                      size={BADGE_SIZE.XS}
                      class="font-ui-mono"
                    >
                      {subtask.issue_key}
                    </Badge>
                  {/if}

                  <Badge
                    variant={SUBTASK_BADGE_VARIANT[subtask.status] ??
                      BADGE_VARIANT.NEUTRAL}
                    size={BADGE_SIZE.SM}
                    data-testid="orchestrator-subtask-status"
                    class="lowercase"
                  >
                    {subtask.status}
                  </Badge>

                  {#if isBlocked}
                    <Badge
                      variant={BADGE_VARIANT.WARNING}
                      size={BADGE_SIZE.SM}
                      data-testid="orchestrator-subtask-blocked"
                    >
                      blocked
                    </Badge>
                  {/if}

                  {#if deps !== null}
                    <Badge
                      variant={deps.length > 0
                        ? BADGE_VARIANT.INFO
                        : BADGE_VARIANT.NEUTRAL}
                      size={BADGE_SIZE.XS}
                      data-testid="orchestrator-subtask-dependencies"
                      class="font-ui-mono"
                    >
                      {deps.length > 0
                        ? `Depends on: ${deps.join(", ")}`
                        : "Independent"}
                    </Badge>
                  {/if}

                  {#if subPrUrl}
                    <Badge
                      href={subPrUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      variant={BADGE_VARIANT.SUCCESS}
                      size={BADGE_SIZE.XS}
                      data-testid="orchestrator-subtask-pr-link"
                    >
                      PR &nearr;
                    </Badge>
                  {/if}

                  {#if subtask.issue_status}
                    <span class="text-caption text-text-subtle">
                      Issue: {subtask.issue_status}
                    </span>
                  {/if}
                </div>

                <p
                  class="truncate text-ui-sm font-medium text-text-strong"
                  title={subtask.issue_summary}
                >
                  {subtask.issue_summary}
                </p>

                {#if subtask.source_branch || subtask.branch_name}
                  <div
                    class="flex flex-wrap items-center gap-ui-3 text-caption text-text-muted"
                    data-testid="orchestrator-subtask-branches"
                  >
                    {#if subtask.source_branch}
                      <span
                        class="font-ui-mono"
                        data-testid="orchestrator-subtask-source-branch"
                      >
                        From: {subtask.source_branch}
                      </span>
                    {/if}
                    {#if subtask.branch_name}
                      <span
                        class="font-ui-mono"
                        data-testid="orchestrator-subtask-branch"
                      >
                        Branch: {subtask.branch_name}
                      </span>
                    {/if}
                  </div>
                {/if}

                {#if subtask.error}
                  <p
                    class="text-ui-xs text-status-danger-text"
                    data-testid="orchestrator-subtask-error"
                  >
                    {subtask.error}
                  </p>
                {/if}
              </div>

              <div class="flex shrink-0 items-center gap-ui-2">
                {#if subtask.status === ORCHESTRATOR_SUBTASK_STATUS.FAILED && onRetrySubtask}
                  <Button
                    variant={BUTTON_VARIANT.WARNING}
                    size={BUTTON_SIZE.SM}
                    disabled={retryingSubtaskId === subtask.id}
                    data-testid="orchestrator-subtask-retry"
                    onclick={() => handleRetry(subtask)}
                  >
                    {retryingSubtaskId === subtask.id ? "Retrying..." : "Retry"}
                  </Button>
                {/if}

                {#if subtask.task_id != null}
                  {@const subtaskTaskId = subtask.task_id}
                  <Button
                    variant={BUTTON_VARIANT.SECONDARY}
                    size={BUTTON_SIZE.SM}
                    data-testid="orchestrator-subtask-open-workflow"
                    onclick={() => onOpenTask?.(subtaskTaskId)}
                  >
                    Open Workflow
                  </Button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      </div>
    </div>

    <ArchiveOrchestratorDialog
      open={archiveDialogOpen}
      {orchestrator}
      onConfirm={async (target, forceWorktree) => {
        await onArchiveOrchestrator?.(target.id, forceWorktree);
      }}
      onClose={() => {
        archiveDialogOpen = false;
      }}
    />
  </div>
{/if}
