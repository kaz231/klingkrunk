<script lang="ts">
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
  } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import {
    ARCHIVED_ITEM_FALLBACK,
    type FormattedArchivedTaskItem,
  } from "../projectPageHelpers.js";

  interface Props {
    items?: FormattedArchivedTaskItem[];
    loading?: boolean;
    error?: string;
    now?: number;
    onOpenTask?: (taskId: number) => void;
    onRetry?: () => void;
  }

  let {
    items = [],
    loading = false,
    error = "",
    now = Date.now(),
    onOpenTask = undefined,
    onRetry = undefined,
  }: Props = $props();
</script>

<div
  class="min-h-0 flex-1 overflow-y-auto px-ui-8 py-ui-6"
  role="tabpanel"
  data-testid="project-archived-panel"
>
  <div class="mx-auto max-w-5xl space-y-ui-4">
    <div class="flex flex-wrap items-center justify-between gap-ui-3">
      <div class="flex items-center gap-ui-2">
        <h2 class="text-ui-sm font-semibold text-text-strong">
          Archived Issues
        </h2>
        {#if !loading && !error}
          <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.XS}>
            {items.length}
          </Badge>
        {/if}
      </div>
    </div>

    {#if error}
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.MD}
        data-testid="project-archived-error"
        class="flex flex-wrap items-center justify-between gap-ui-3"
      >
        <div class="min-w-0 flex-1">
          <p class="font-medium">Failed to load archived issues</p>
          <p class="mt-0.5 text-ui-xs opacity-90">{error}</p>
        </div>
        {#if onRetry}
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={() => onRetry?.()}
          >
            Retry
          </Button>
        {/if}
      </Alert>
    {:else if loading && items.length === 0}
      <div
        class="rounded-ui-xl border border-border-subtle bg-surface-subtle p-ui-8 text-center text-ui-xs text-text-muted"
        data-testid="project-archived-loading"
      >
        Loading archived issues...
      </div>
    {:else if items.length === 0}
      <div
        class="rounded-ui-xl border border-dashed border-border-default bg-surface-subtle p-ui-8 text-center"
        data-testid="project-archived-empty"
      >
        <h3 class="text-ui-sm font-semibold text-text-primary">
          No archived issues
        </h3>
        <p class="mt-ui-1 text-ui-xs text-text-muted">
          Archived tasks for this project will appear here once completed and
          archived.
        </p>
      </div>
    {:else}
      <ul class="space-y-ui-2-5" data-testid="project-archived-list">
        {#each items as item (item.id)}
          <li
            data-testid="archived-project-item"
            data-task-id={item.id}
            data-issue-key={item.issueKey}
            class="flex flex-wrap items-center justify-between gap-ui-4 rounded-ui-xl border border-border-subtle bg-surface-subtle px-ui-4 py-ui-3-5 transition hover:border-border-default"
          >
            <div class="min-w-0 flex-1">
              <div class="flex flex-wrap items-center gap-ui-2">
                {#if item.issueUrl}
                  <a
                    href={item.issueUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="archived-issue-link"
                    title="Open issue in browser"
                    class="inline-flex items-center gap-ui-1 rounded-ui-sm bg-accent-subtle px-ui-2 py-0.5 font-ui-mono text-ui-xs font-semibold text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
                  >
                    <span>{item.issueKey}</span>
                    <span aria-hidden="true">&nearr;</span>
                  </a>
                {:else}
                  <span
                    class="inline-flex items-center gap-ui-1-5"
                    data-testid="archived-issue-fallback"
                  >
                    <Badge
                      variant={BADGE_VARIANT.NEUTRAL}
                      size={BADGE_SIZE.XS}
                      class="font-ui-mono"
                    >
                      {item.issueKey}
                    </Badge>
                    <span class="text-caption text-text-subtle">
                      {item.issueLinkFallback}
                    </span>
                  </span>
                {/if}

                <span class="text-caption text-text-subtle">
                  {#if item.archivedAt}
                    Archived
                    <time
                      datetime={item.archivedAt}
                      title={formatExactDate(item.archivedAt)}
                      class="text-text-muted"
                    >
                      {formatRelativeTime(item.archivedAt, now)}
                    </time>
                  {:else}
                    Archived {ARCHIVED_ITEM_FALLBACK.ARCHIVED_AT}
                  {/if}
                </span>
              </div>

              <p
                data-testid="archived-issue-title"
                class="mt-ui-1-5 truncate text-ui-sm font-medium text-text-strong"
                title={item.issueSummary}
              >
                {item.issueSummary}
              </p>
            </div>

            <div class="flex shrink-0 flex-wrap items-center gap-ui-4">
              <div class="text-right" data-testid="archived-pr-cell">
                <div class="text-caption text-text-subtle">PR</div>
                {#if item.prUrl}
                  <a
                    href={item.prUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    data-testid="archived-pr-link"
                    title={item.prUrl}
                    class="inline-flex items-center gap-ui-1 font-ui-mono text-ui-xs font-medium text-accent-info-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
                  >
                    <span>{item.prLabel}</span>
                    <span aria-hidden="true">&nearr;</span>
                  </a>
                {:else}
                  <span
                    data-testid="archived-pr-fallback"
                    class="text-ui-xs text-text-subtle"
                  >
                    {item.prLinkFallback}
                  </span>
                {/if}
              </div>

              <div class="text-right" data-testid="archived-elapsed">
                <div class="text-caption text-text-subtle">Elapsed</div>
                <span
                  class="font-ui-mono text-ui-xs font-medium text-text-primary"
                >
                  {item.elapsedLabel}
                </span>
              </div>

              <div class="text-right" data-testid="archived-cost">
                <div class="text-caption text-text-subtle">Cost</div>
                <span
                  class="font-ui-mono text-ui-xs font-medium text-text-primary"
                >
                  {item.costLabel}
                </span>
              </div>

              <Button
                variant={BUTTON_VARIANT.SECONDARY}
                size={BUTTON_SIZE.SM}
                data-testid="archived-open-workflow"
                onclick={() => onOpenTask?.(item.id)}
              >
                <span>Open Workflow</span>
              </Button>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</div>
