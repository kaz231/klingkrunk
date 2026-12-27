<script lang="ts">
  import type { GithubIssueDetail } from "$lib/features/connectors";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import { MarkdownContent } from "$lib/ui";

  interface Props {
    loadingDetail?: boolean;
    detailError?: string;
    issueDetail?: GithubIssueDetail | null;
    selectedNumber?: number | null;
  }

  let {
    loadingDetail = false,
    detailError = "",
    issueDetail = null,
    selectedNumber = null,
  }: Props = $props();

  let safeIssueUrl = $derived(safeHttpUrl(issueDetail?.url));
</script>

<section
  class="min-h-0 overflow-y-auto bg-surface-canvas/50 p-6 lg:col-span-7"
  aria-label="GitHub issue details"
>
  {#if loadingDetail}
    <div
      class="flex h-full items-center justify-center text-sm text-text-subtle"
    >
      Loading #{selectedNumber}...
    </div>
  {:else if detailError}
    <div
      class="rounded-xl border border-status-danger-border bg-status-danger-subtle p-4 text-sm text-status-danger-text"
    >
      {detailError}
    </div>
  {:else if issueDetail}
    <article class="space-y-6">
      <div
        class="flex flex-wrap items-start justify-between gap-4 border-b border-border-subtle pb-4"
      >
        <div>
          <div class="flex items-center gap-2.5">
            <span class="font-mono text-sm font-semibold text-accent-hover">
              {issueDetail.key}
            </span>
            <span class="text-xs text-text-subtle">{issueDetail.repo}</span>
            {#if issueDetail.status}
              <span
                class="rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize {issueDetail.status ===
                'open'
                  ? 'border-status-success-border bg-status-success-subtle text-status-success-text'
                  : 'border-border-default bg-surface-base text-text-secondary'}"
              >
                {issueDetail.status}
              </span>
            {/if}
            {#if issueDetail.issue_type}
              <span
                class="rounded-full bg-surface-elevated px-2.5 py-0.5 text-xs text-text-secondary"
              >
                {issueDetail.issue_type}
              </span>
            {/if}
          </div>
          <h2 class="mt-2 text-lg font-semibold text-text-strong">
            {issueDetail.summary}
          </h2>
        </div>

        {#if safeIssueUrl}
          <a
            href={safeIssueUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="shrink-0 rounded-lg border border-border-default bg-surface-base px-3 py-1.5 text-xs font-medium text-accent-hover transition hover:border-accent-border hover:text-accent-hover"
          >
            Open in GitHub
          </a>
        {/if}
      </div>

      <dl
        class="grid grid-cols-2 gap-4 rounded-xl border border-border-subtle bg-surface-base/40 p-4 text-xs sm:grid-cols-3"
      >
        <div>
          <dt class="text-text-subtle">Assignee</dt>
          <dd class="mt-1 font-medium text-text-secondary">
            {issueDetail.assignee ?? "Unassigned"}
          </dd>
        </div>
        <div>
          <dt class="text-text-subtle">Author</dt>
          <dd class="mt-1 font-medium text-text-secondary">
            {issueDetail.reporter ?? "—"}
          </dd>
        </div>
        {#if issueDetail.created}
          <div>
            <dt class="text-text-subtle">Created</dt>
            <dd
              class="mt-1 text-text-secondary"
              title={formatExactDate(issueDetail.created)}
            >
              {formatRelativeTime(issueDetail.created)}
            </dd>
          </div>
        {/if}
        {#if issueDetail.updated}
          <div>
            <dt class="text-text-subtle">Updated</dt>
            <dd
              class="mt-1 text-text-secondary"
              title={formatExactDate(issueDetail.updated)}
            >
              {formatRelativeTime(issueDetail.updated)}
            </dd>
          </div>
        {/if}
        {#if issueDetail.labels?.length > 0}
          <div class="col-span-2 sm:col-span-3">
            <dt class="text-text-subtle">Labels</dt>
            <dd class="mt-1.5 flex flex-wrap gap-1.5">
              {#each issueDetail.labels as label, i (`${label}-${i}`)}
                <span
                  class="rounded-ui-sm bg-surface-elevated px-2 py-0.5 text-caption text-text-secondary"
                >
                  {label}
                </span>
              {/each}
            </dd>
          </div>
        {/if}
      </dl>

      <div>
        <h3
          class="text-xs font-semibold tracking-wider text-text-muted uppercase"
        >
          Description
        </h3>
        {#if issueDetail.description?.trim()}
          <div
            class="mt-2 rounded-xl border border-border-subtle bg-surface-base/30 p-4"
          >
            <MarkdownContent content={issueDetail.description} />
          </div>
        {:else}
          <p class="mt-2 text-sm text-text-subtle italic">
            No description provided.
          </p>
        {/if}
      </div>

      {#if issueDetail.comments?.length > 0}
        <div>
          <h3
            class="text-xs font-semibold tracking-wider text-text-muted uppercase"
          >
            Comments ({issueDetail.comments.length})
          </h3>
          <div class="mt-2 space-y-3">
            {#each issueDetail.comments as comment, idx (idx)}
              <div
                class="rounded-xl border border-border-subtle bg-surface-base/30 p-4"
              >
                <div
                  class="flex items-center justify-between gap-2 text-xs text-text-muted"
                >
                  <span class="font-medium text-text-secondary">
                    {comment.author ?? "Unknown"}
                  </span>
                  {#if comment.created}
                    <span title={formatExactDate(comment.created)}>
                      {formatRelativeTime(comment.created)}
                    </span>
                  {/if}
                </div>
                <div class="mt-2">
                  <MarkdownContent content={comment.body} />
                </div>
              </div>
            {/each}
          </div>
        </div>
      {/if}
    </article>
  {:else}
    <div
      class="flex h-full items-center justify-center text-sm text-text-subtle"
    >
      Select an issue from the list to read its details.
    </div>
  {/if}
</section>
