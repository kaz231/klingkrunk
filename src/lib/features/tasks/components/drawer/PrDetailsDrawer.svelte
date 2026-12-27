<script module lang="ts">
  import { BADGE_VARIANT } from "$lib/ui";
  import {
    PR_CHECKS_BADGE_VARIANT,
    PR_CHECKS_STATUS,
    PR_REVIEW_BADGE_VARIANT,
    PR_REVIEW_STATUS,
    PR_STATE_BADGE_VARIANT,
  } from "../../prStatus.js";
  import type { TaskBadgeVariant } from "../../stepStatus.js";

  const PR_CHECKS_LABEL: Readonly<Record<string, string>> = Object.freeze({
    [PR_CHECKS_STATUS.FAILED]: "Failed",
    [PR_CHECKS_STATUS.RUNNING]: "Running",
    [PR_CHECKS_STATUS.PASSED]: "All passed",
  });

  const REVIEW_ITEM_STATE = Object.freeze({
    APPROVED: "APPROVED",
    CHANGES_REQUESTED: "CHANGES_REQUESTED",
    DISMISSED: "DISMISSED",
  } as const);

  const REVIEW_ITEM_BADGE_VARIANT: Readonly<Record<string, TaskBadgeVariant>> =
    Object.freeze({
      [REVIEW_ITEM_STATE.APPROVED]: BADGE_VARIANT.SUCCESS,
      [REVIEW_ITEM_STATE.CHANGES_REQUESTED]: BADGE_VARIANT.WARNING,
    });

  const REVIEW_ITEM_LABEL: Readonly<Record<string, string>> = Object.freeze({
    [REVIEW_ITEM_STATE.APPROVED]: "Approved",
    [REVIEW_ITEM_STATE.CHANGES_REQUESTED]: "Changes requested",
    [REVIEW_ITEM_STATE.DISMISSED]: "Dismissed",
  });

  const PR_COMMENT_KIND = Object.freeze({
    REVIEW: "review",
  } as const);
</script>

<script lang="ts">
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    Badge,
    BADGE_SIZE,
    Button,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    MarkdownContent,
  } from "$lib/ui";
  import { formatExactDate } from "$lib/shared/utils/date.js";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import {
    hasResolvedCommentCounts,
    prCommentResolutionLabel,
    prCommentsLabel,
    prStateLabel,
  } from "../../stepStatus.js";
  import type { PullRequestDetails, Task } from "../../types.js";

  interface Props {
    task: Task;
    prDetails?: PullRequestDetails | null;
    prLoading?: boolean;
    prError?: string | null;
    onRefreshPr?: () => void;
  }

  let {
    task,
    prDetails = null,
    prLoading = false,
    prError = null,
    onRefreshPr,
  }: Props = $props();

  let safePrDetailsUrl = $derived(safeHttpUrl(prDetails?.url));
  let allCommentsResolved = $derived(
    hasResolvedCommentCounts(prDetails) &&
      prDetails?.resolved_comments_count === prDetails?.review_threads_count,
  );
</script>

<div class="min-h-0 flex-1 overflow-y-auto p-ui-5">
  {#if prError}
    <Alert variant={ALERT_VARIANT.DANGER} size={ALERT_SIZE.SM} class="mb-ui-4">
      {prError}
    </Alert>
  {/if}

  {#if prLoading && !prDetails}
    <div
      class="flex items-center gap-ui-2 rounded-ui-lg border border-border-subtle bg-surface-canvas/60 px-ui-4 py-ui-6 text-ui-xs text-text-muted"
    >
      <span class="size-2 animate-pulse rounded-ui-full bg-accent-hover"></span>
      <span>Fetching pull request details from GitHub...</span>
    </div>
  {:else if prDetails}
    <div
      class="rounded-ui-lg border border-border-subtle bg-surface-canvas/60 p-ui-4"
    >
      <div class="flex items-start justify-between gap-ui-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-ui-2">
            <Badge
              variant={PR_STATE_BADGE_VARIANT[prDetails.state] ??
                BADGE_VARIANT.SUCCESS}
              size={BADGE_SIZE.SM}
            >
              {prStateLabel(prDetails.state)}
            </Badge>
            <span class="font-ui-mono text-ui-xs text-text-muted">
              #{prDetails.number}
            </span>
            {#if prDetails.author}
              <span class="text-ui-xs text-text-muted">
                by @{prDetails.author}
              </span>
            {/if}
          </div>
          <h2 class="mt-ui-2 text-ui-sm font-semibold text-text-strong">
            {prDetails.title}
          </h2>
        </div>

        <div class="flex shrink-0 items-center gap-ui-2">
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={() => onRefreshPr?.()}
            disabled={prLoading}
          >
            {prLoading ? "Refreshing..." : "Refresh"}
          </Button>
          {#if safePrDetailsUrl}
            <a
              href={safePrDetailsUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="shrink-0 text-ui-xs font-medium text-accent-info-hover transition hover:text-accent-info-text hover:underline"
            >
              Open &nearr;
            </a>
          {/if}
        </div>
      </div>

      {#if prDetails.head_ref && prDetails.base_ref}
        <div
          class="mt-ui-3 flex flex-wrap items-center gap-ui-1-5 text-caption text-text-muted"
        >
          <span
            class="rounded-ui-sm bg-surface-base px-ui-1-5 py-0.5 font-ui-mono text-text-secondary ring-1 ring-border-subtle"
          >
            {prDetails.head_ref}
          </span>
          <span>&rarr;</span>
          <span
            class="rounded-ui-sm bg-surface-base px-ui-1-5 py-0.5 font-ui-mono text-text-secondary ring-1 ring-border-subtle"
          >
            {prDetails.base_ref}
          </span>
        </div>
      {/if}
    </div>

    <!-- Checks -->
    <section class="mt-ui-5">
      <div class="flex items-center justify-between gap-ui-2">
        <h3
          class="text-ui-xs font-medium tracking-wide text-text-muted uppercase"
        >
          Checks ({prDetails.checks.length})
        </h3>
        <Badge
          variant={PR_CHECKS_BADGE_VARIANT[prDetails.checks_status] ??
            BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
        >
          {PR_CHECKS_LABEL[prDetails.checks_status] ?? "None"}
        </Badge>
      </div>

      {#if prDetails.checks.length === 0}
        <p class="mt-ui-2 text-ui-xs text-text-subtle italic">
          No check runs reported for this PR.
        </p>
      {:else}
        <ul
          class="mt-ui-2-5 divide-y divide-border-subtle/80 overflow-hidden rounded-ui-lg border border-border-subtle bg-surface-canvas/50"
        >
          {#each prDetails.checks as check, i (check.id ?? `${check.name}-${i}`)}
            {@const safeCheckUrl = safeHttpUrl(check.details_url)}
            <li
              class="flex items-center justify-between gap-ui-3 px-ui-3-5 py-ui-2-5 text-ui-xs"
            >
              <div class="flex min-w-0 items-center gap-ui-2-5">
                {#if check.status === PR_CHECKS_STATUS.PASSED}
                  <span
                    class="size-2 shrink-0 rounded-ui-full bg-status-success-hover"
                    title="Passed"
                  ></span>
                {:else if check.status === PR_CHECKS_STATUS.FAILED}
                  <span
                    class="size-2 shrink-0 rounded-ui-full bg-status-danger-hover"
                    title="Failed"
                  ></span>
                {:else if check.status === PR_CHECKS_STATUS.RUNNING}
                  <span
                    class="size-2 shrink-0 animate-pulse rounded-ui-full bg-status-warning-hover"
                    title="Running"
                  ></span>
                {:else}
                  <span
                    class="size-2 shrink-0 rounded-ui-full bg-text-subtle"
                    title={check.raw_status}
                  ></span>
                {/if}
                <span class="truncate font-medium text-text-primary">
                  {check.name}
                </span>
              </div>
              <div class="flex shrink-0 items-center gap-ui-2-5">
                <span class="font-ui-mono text-caption text-text-muted">
                  {check.conclusion ?? check.raw_status}
                </span>
                {#if safeCheckUrl}
                  <a
                    href={safeCheckUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-caption font-medium text-accent-hover hover:text-accent-primary hover:underline"
                  >
                    Details &nearr;
                  </a>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- Reviews -->
    <section class="mt-ui-5">
      <div class="flex items-center justify-between gap-ui-2">
        <h3
          class="text-ui-xs font-medium tracking-wide text-text-muted uppercase"
        >
          Reviews ({prDetails.reviews.length})
        </h3>
        <Badge
          variant={PR_REVIEW_BADGE_VARIANT[prDetails.review_status] ??
            BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
        >
          {prDetails.review_status === PR_REVIEW_STATUS.CHANGES_REQUESTED
            ? "Changes requested"
            : prDetails.review_status === PR_REVIEW_STATUS.APPROVED
              ? `${prDetails.approvals_count} approved`
              : "No reviews"}
        </Badge>
      </div>

      {#if prDetails.reviews.length === 0}
        <p class="mt-ui-2 text-ui-xs text-text-subtle italic">
          No reviews submitted yet.
        </p>
      {:else}
        <ul class="mt-ui-2-5 space-y-ui-2">
          {#each prDetails.reviews as review, i (review.id ?? `${review.author}-${i}`)}
            {@const safeReviewUrl = safeHttpUrl(review.html_url)}
            <li
              data-testid="pr-drawer-review-item"
              class="rounded-ui-lg border border-border-subtle bg-surface-canvas/50 px-ui-3-5 py-ui-2-5 text-ui-xs"
            >
              <div class="flex items-center justify-between gap-ui-2">
                <div class="flex items-center gap-ui-2">
                  <span class="font-medium text-text-primary">
                    @{review.author}
                  </span>
                  <Badge
                    variant={REVIEW_ITEM_BADGE_VARIANT[review.state] ??
                      BADGE_VARIANT.NEUTRAL}
                    size={BADGE_SIZE.SM}
                    class="text-2xs"
                  >
                    {REVIEW_ITEM_LABEL[review.state] ?? "Commented"}
                  </Badge>
                </div>
                <div class="flex items-center gap-ui-2">
                  {#if review.submitted_at}
                    <span class="text-caption text-text-subtle">
                      {formatExactDate(review.submitted_at)}
                    </span>
                  {/if}
                  {#if safeReviewUrl}
                    <a
                      href={safeReviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-caption font-medium text-accent-hover hover:text-accent-primary hover:underline"
                    >
                      &nearr;
                    </a>
                  {/if}
                </div>
              </div>
              {#if typeof review.body === "string" && review.body.trim()}
                <div data-testid="pr-drawer-review-body" class="mt-ui-1-5">
                  <MarkdownContent content={review.body} />
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- Comments -->
    <section class="mt-ui-5">
      <div class="flex items-center justify-between gap-ui-2">
        <h3
          class="text-ui-xs font-medium tracking-wide text-text-muted uppercase"
        >
          Comments ({prDetails.comments_count})
        </h3>
        {#if hasResolvedCommentCounts(prDetails)}
          <Badge
            data-testid="pr-drawer-comments-badge"
            variant={allCommentsResolved
              ? BADGE_VARIANT.SUCCESS
              : BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.SM}
          >
            {prCommentsLabel(prDetails)}
          </Badge>
        {/if}
      </div>

      {#if prDetails.comments.length === 0}
        <p class="mt-ui-2 text-ui-xs text-text-subtle italic">
          No comments yet.
        </p>
      {:else}
        <ul class="mt-ui-2-5 space-y-ui-2-5">
          {#each prDetails.comments as comment, i (comment.id ?? `${comment.kind}-${i}`)}
            {@const safeCommentUrl = safeHttpUrl(comment.html_url)}
            <li
              data-testid="pr-drawer-comment-item"
              class="rounded-ui-lg border border-border-subtle bg-surface-canvas/50 px-ui-3-5 py-ui-3 text-ui-xs"
            >
              <div class="flex flex-wrap items-center justify-between gap-ui-2">
                <div class="flex flex-wrap items-center gap-ui-2">
                  <span class="font-medium text-text-primary">
                    @{comment.author}
                  </span>
                  {#if comment.kind === PR_COMMENT_KIND.REVIEW && comment.path}
                    <span
                      class="rounded-ui-sm bg-surface-base px-ui-1-5 py-0.5 font-ui-mono text-2xs text-accent-hover ring-1 ring-border-subtle"
                    >
                      {comment.path}{comment.line ? `:${comment.line}` : ""}
                    </span>
                  {:else}
                    <span
                      class="rounded-ui-sm bg-surface-base px-ui-1-5 py-0.5 text-2xs text-text-muted ring-1 ring-border-subtle"
                    >
                      Conversation
                    </span>
                  {/if}
                  {#if typeof comment.is_resolved === "boolean"}
                    <Badge
                      variant={comment.is_resolved
                        ? BADGE_VARIANT.SUCCESS
                        : BADGE_VARIANT.NEUTRAL}
                      size={BADGE_SIZE.SM}
                      class="text-2xs"
                    >
                      {prCommentResolutionLabel(comment.is_resolved)}
                    </Badge>
                  {/if}
                </div>
                <div class="flex items-center gap-ui-2">
                  {#if comment.created_at}
                    <span class="text-caption text-text-subtle">
                      {formatExactDate(comment.created_at)}
                    </span>
                  {/if}
                  {#if safeCommentUrl}
                    <a
                      href={safeCommentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-caption font-medium text-accent-hover hover:text-accent-primary hover:underline"
                    >
                      &nearr;
                    </a>
                  {/if}
                </div>
              </div>
              {#if typeof comment.body === "string" && comment.body.trim()}
                <div data-testid="pr-drawer-comment-body" class="mt-ui-2">
                  <MarkdownContent content={comment.body} />
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {:else if task.pr_url}
    {@const safeFallbackPrUrl = safeHttpUrl(task.pr_url)}
    <div
      class="rounded-ui-lg border border-border-subtle bg-surface-canvas/60 p-ui-4 text-ui-xs text-text-secondary"
    >
      <p class="text-text-muted">Pull Request</p>
      {#if safeFallbackPrUrl}
        <a
          href={safeFallbackPrUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="mt-ui-1 inline-flex items-center gap-ui-1 font-medium break-all text-accent-info-hover hover:text-accent-info-text hover:underline"
        >
          <span>{safeFallbackPrUrl}</span>
          <span aria-hidden="true">&nearr;</span>
        </a>
      {:else}
        <p class="mt-ui-1 font-medium break-all text-text-secondary">
          {task.pr_url}
        </p>
      {/if}
    </div>
  {/if}
</div>
