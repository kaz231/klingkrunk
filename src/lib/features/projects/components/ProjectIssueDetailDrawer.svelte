<script lang="ts">
  import type {
    GithubIssueDetail,
    JiraIssueDetail,
  } from "$lib/features/connectors";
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
    ExternalLinkIcon,
    MarkdownContent,
    SideDrawer,
  } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import {
    GITHUB_ISSUE_FALLBACK,
    JIRA_ISSUE_FALLBACK,
    resolveProjectIssueStatusBadgeVariant,
    type FormattedProjectIssueItem,
  } from "../projectPageHelpers.js";

  interface Props {
    open?: boolean;
    isJira?: boolean;
    selectedItem?: FormattedProjectIssueItem | null;
    detail?: GithubIssueDetail | JiraIssueDetail | null;
    loading?: boolean;
    error?: string;
    onClose?: () => void;
    onAfterClose?: (() => void) | undefined;
    onRetry?: (() => void) | undefined;
  }

  let {
    open = false,
    isJira = false,
    selectedItem = null,
    detail = null,
    loading = false,
    error = "",
    onClose = undefined,
    onAfterClose = undefined,
    onRetry = undefined,
  }: Props = $props();

  let displayKey = $derived(detail?.key || selectedItem?.key || "");
  let drawerTitle = $derived(
    displayKey
      ? `${isJira ? "Jira Issue" : "GitHub Issue"} · ${displayKey}`
      : "Issue Details",
  );
  let displayStatus = $derived(
    detail?.status ||
      selectedItem?.status ||
      (isJira ? JIRA_ISSUE_FALLBACK.STATUS : GITHUB_ISSUE_FALLBACK.STATUS),
  );
  let displaySummary = $derived(detail?.summary || selectedItem?.summary || "");
  let safeUrl = $derived(safeHttpUrl(detail?.url ?? selectedItem?.url));
  let comments = $derived(
    Array.isArray(detail?.comments) ? detail.comments : [],
  );
  let labels = $derived(Array.isArray(detail?.labels) ? detail.labels : []);
  let detailRepo = $derived(
    detail && "repo" in detail && typeof detail.repo === "string"
      ? detail.repo
      : null,
  );
</script>

<SideDrawer
  {open}
  title={drawerTitle}
  ariaLabel="Issue details"
  closeAriaLabel="Close issue details"
  defaultWidthRem={32}
  minWidthRem={24}
  maxWidthRem={48}
  handleAriaLabel="Resize issue detail drawer"
  handleTestId="project-issue-detail-resize-handle"
  {onClose}
  {onAfterClose}
  data-testid="project-issue-detail-drawer"
>
  {#if loading}
    <div
      class="flex min-h-0 flex-1 items-center justify-center p-ui-6 text-ui-xs text-text-muted"
      data-testid="project-issue-detail-loading"
    >
      Loading {displayKey || "issue"}...
    </div>
  {:else if error}
    <div class="min-h-0 flex-1 overflow-y-auto p-ui-5">
      <Alert
        variant={ALERT_VARIANT.DANGER}
        size={ALERT_SIZE.MD}
        data-testid="project-issue-detail-error"
        class="flex flex-wrap items-center justify-between gap-ui-3"
      >
        <div class="min-w-0 flex-1">
          <p class="font-medium">Failed to load issue details</p>
          <p class="mt-ui-1 text-ui-xs opacity-90">{error}</p>
        </div>
        {#if onRetry}
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            data-testid="project-issue-detail-retry"
            onclick={() => onRetry?.()}
          >
            Retry
          </Button>
        {/if}
      </Alert>
    </div>
  {:else if detail}
    <div
      class="min-h-0 flex-1 space-y-ui-5 overflow-y-auto p-ui-5"
      data-testid="project-issue-detail-content"
    >
      <div class="border-b border-border-subtle pb-ui-4">
        <div class="flex flex-wrap items-start justify-between gap-ui-2">
          <div class="flex flex-wrap items-center gap-ui-2">
            <Badge
              variant={resolveProjectIssueStatusBadgeVariant(displayStatus, {
                isJira,
              })}
              size={BADGE_SIZE.SM}
              data-testid="project-issue-detail-status"
            >
              {displayStatus}
            </Badge>
            {#if detail.issue_type}
              <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.SM}>
                {detail.issue_type}
              </Badge>
            {/if}
          </div>

          {#if safeUrl}
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="project-issue-detail-external-link"
              class="inline-flex shrink-0 items-center gap-ui-1 text-ui-xs font-medium text-accent-hover transition hover:underline focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
            >
              <span>{isJira ? "Open in Jira" : "Open in GitHub"}</span>
              <ExternalLinkIcon class="size-ui-3-5" />
            </a>
          {/if}
        </div>

        <h3
          data-testid="project-issue-detail-title"
          class="mt-ui-2-5 text-ui-base font-semibold text-text-strong"
        >
          {displaySummary}
        </h3>
      </div>

      <dl
        class="grid grid-cols-2 gap-ui-3 rounded-ui-lg border border-border-subtle bg-surface-canvas/60 p-ui-3-5 text-ui-xs"
      >
        <div>
          <dt class="text-text-subtle">Assignee</dt>
          <dd class="mt-0.5 font-medium text-text-primary">
            {detail.assignee ?? "Unassigned"}
          </dd>
        </div>
        <div>
          <dt class="text-text-subtle">{isJira ? "Reporter" : "Author"}</dt>
          <dd class="mt-0.5 font-medium text-text-primary">
            {detail.reporter ?? "—"}
          </dd>
        </div>
        {#if detail.priority}
          <div>
            <dt class="text-text-subtle">Priority</dt>
            <dd class="mt-0.5 font-medium text-text-primary">
              {detail.priority}
            </dd>
          </div>
        {/if}
        {#if detailRepo}
          <div>
            <dt class="text-text-subtle">Repository</dt>
            <dd class="mt-0.5 truncate font-ui-mono text-text-primary">
              {detailRepo}
            </dd>
          </div>
        {/if}
        {#if detail.created}
          <div>
            <dt class="text-text-subtle">Created</dt>
            <dd
              class="mt-0.5 text-text-secondary"
              title={formatExactDate(detail.created)}
            >
              {formatRelativeTime(detail.created)}
            </dd>
          </div>
        {/if}
        {#if detail.updated}
          <div>
            <dt class="text-text-subtle">Updated</dt>
            <dd
              class="mt-0.5 text-text-secondary"
              title={formatExactDate(detail.updated)}
            >
              {formatRelativeTime(detail.updated)}
            </dd>
          </div>
        {/if}
        {#if labels.length > 0}
          <div class="col-span-2 border-t border-border-subtle pt-ui-2">
            <dt class="text-text-subtle">Labels</dt>
            <dd class="mt-ui-1-5 flex flex-wrap gap-ui-1-5">
              {#each labels as label, idx (`${label}-${idx}`)}
                <Badge variant={BADGE_VARIANT.NEUTRAL} size={BADGE_SIZE.XS}>
                  {label}
                </Badge>
              {/each}
            </dd>
          </div>
        {/if}
      </dl>

      <div>
        <h4
          class="text-ui-xs font-semibold tracking-wide text-text-muted uppercase"
        >
          Description
        </h4>
        {#if detail.description?.trim()}
          <div
            class="mt-ui-2 rounded-ui-lg border border-border-subtle bg-surface-canvas/40 p-ui-3-5"
            data-testid="project-issue-detail-description"
          >
            <MarkdownContent content={detail.description} />
          </div>
        {:else}
          <p
            class="mt-ui-2 text-ui-xs text-text-subtle italic"
            data-testid="project-issue-detail-description-empty"
          >
            No description provided.
          </p>
        {/if}
      </div>

      {#if comments.length > 0}
        <div data-testid="project-issue-detail-comments">
          <h4
            class="text-ui-xs font-semibold tracking-wide text-text-muted uppercase"
          >
            Comments ({comments.length})
          </h4>
          <div class="mt-ui-2 space-y-ui-2-5">
            {#each comments as comment, idx (idx)}
              <div
                class="rounded-ui-lg border border-border-subtle bg-surface-canvas/40 p-ui-3-5"
              >
                <div
                  class="flex items-center justify-between gap-ui-2 text-caption text-text-muted"
                >
                  <span class="font-medium text-text-primary">
                    {comment.author ?? "Unknown"}
                  </span>
                  {#if comment.created}
                    <span title={formatExactDate(comment.created)}>
                      {formatRelativeTime(comment.created)}
                    </span>
                  {/if}
                </div>
                <div class="mt-ui-1-5">
                  <MarkdownContent content={comment.body} />
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </div>
  {/if}
</SideDrawer>
