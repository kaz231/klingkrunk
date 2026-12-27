<script module lang="ts">
  import { DIFF_LINE_TYPE } from "./prReviewDiff.js";

  const DIFF_LINE_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [DIFF_LINE_TYPE.HUNK]: "bg-accent-subtle text-accent-hover select-none",
    [DIFF_LINE_TYPE.ADD]: "bg-status-success-subtle text-text-primary",
    [DIFF_LINE_TYPE.DEL]: "bg-status-danger-subtle text-text-primary",
    [DIFF_LINE_TYPE.CONTEXT]: "text-text-secondary",
  });

  const DIFF_PREFIX_CLASSES: Readonly<Record<string, string>> = Object.freeze({
    [DIFF_LINE_TYPE.HUNK]: "text-accent-hover",
    [DIFF_LINE_TYPE.ADD]: "text-status-success-text",
    [DIFF_LINE_TYPE.DEL]: "text-status-danger-text",
    [DIFF_LINE_TYPE.CONTEXT]: "text-text-subtle",
  });
</script>

<script lang="ts">
  import { formatExactDate } from "$lib/shared/utils/date.js";
  import { safeHttpUrl } from "$lib/shared/utils/format.js";
  import {
    formatReviewCommentCount,
    formatReviewTypeLabel,
    parseReviewStepConfig,
    REVIEW_TYPE,
    type TimelineStepLike,
  } from "../../timeline.js";
  import { BADGE_SIZE, BADGE_VARIANT, Badge, MarkdownContent } from "$lib/ui";
  import { parseDiffHunk } from "./prReviewDiff.js";

  interface Props {
    step?: TimelineStepLike | null;
  }

  let { step = null }: Props = $props();

  let review = $derived(parseReviewStepConfig(step));
  let isRequestChanges = $derived(
    review?.review_type === REVIEW_TYPE.REQUEST_CHANGES,
  );
  let reviewTypeLabel = $derived(formatReviewTypeLabel(review?.review_type));
  let safeReviewUrl = $derived(safeHttpUrl(review?.html_url));
</script>

<div
  data-testid="pr-review-detail-drawer"
  class="min-h-0 flex-1 space-y-ui-5 overflow-y-auto p-ui-5"
>
  {#if review}
    <div
      class="rounded-ui-lg border border-border-subtle bg-surface-canvas/60 p-ui-4"
    >
      <div class="flex flex-wrap items-start justify-between gap-ui-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-ui-2">
            <Badge
              data-testid="pr-review-drawer-type"
              variant={isRequestChanges
                ? BADGE_VARIANT.WARNING
                : BADGE_VARIANT.ACCENT}
              size={BADGE_SIZE.SM}
            >
              {reviewTypeLabel}
            </Badge>
            <span class="text-ui-xs font-medium text-text-primary">
              @{review.reviewer_login}
            </span>
            <Badge
              data-testid="pr-review-drawer-comment-count"
              variant={BADGE_VARIANT.NEUTRAL}
              size={BADGE_SIZE.SM}
              class="border border-border-default font-ui-mono"
            >
              {formatReviewCommentCount(review.comment_count)}
            </Badge>
          </div>
          {#if review.submitted_at}
            <p class="mt-ui-2 text-caption text-text-muted">
              Submitted {formatExactDate(review.submitted_at)}
            </p>
          {/if}
        </div>

        {#if safeReviewUrl}
          <a
            href={safeReviewUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="shrink-0 text-ui-xs font-medium text-accent-info-hover transition hover:text-accent-info-text hover:underline"
          >
            Open on GitHub &nearr;
          </a>
        {/if}
      </div>

      {#if review.review_body?.trim()}
        <div
          data-testid="pr-review-drawer-body"
          class="mt-ui-3 rounded-ui-lg border border-border-subtle/80 bg-surface-base/60 p-ui-3"
        >
          <MarkdownContent content={review.review_body} />
        </div>
      {/if}
    </div>

    <section>
      <h3
        class="text-ui-xs font-medium tracking-wide text-text-muted uppercase"
      >
        Review Comments ({review.comments.length})
      </h3>

      {#if review.comments.length === 0}
        <p class="mt-ui-2 text-ui-xs text-text-subtle italic">
          No inline code comments attached to this review.
        </p>
      {:else}
        <ul class="mt-ui-2-5 space-y-ui-3">
          {#each review.comments as comment, idx (comment?.id ?? idx)}
            {@const safeCommentUrl = safeHttpUrl(comment?.html_url)}
            {@const diffLines = parseDiffHunk(
              comment?.diff_hunk,
              comment?.path,
            )}
            <li
              data-testid="pr-review-comment-item"
              class="space-y-ui-2 rounded-ui-lg border border-border-subtle bg-surface-canvas/60 p-ui-3-5"
            >
              <div class="flex flex-wrap items-center justify-between gap-ui-2">
                <div class="flex min-w-0 items-center gap-ui-2">
                  {#if comment?.path}
                    <span
                      class="truncate rounded-ui-sm bg-surface-base px-ui-1-5 py-0.5 font-ui-mono text-caption text-accent-hover ring-1 ring-border-subtle"
                    >
                      {comment.path}{comment.line ? `:${comment.line}` : ""}
                    </span>
                  {/if}
                  <span class="text-caption font-medium text-text-secondary">
                    @{comment?.author || review.reviewer_login}
                  </span>
                </div>
                {#if safeCommentUrl}
                  <a
                    href={safeCommentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="shrink-0 text-caption font-medium text-accent-info-hover transition hover:text-accent-info-text hover:underline"
                  >
                    View &nearr;
                  </a>
                {/if}
              </div>

              {#if diffLines.length > 0}
                <div
                  data-testid="pr-review-diff-hunk"
                  class="overflow-x-auto rounded-ui-md border border-border-subtle/80 bg-surface-canvas py-ui-1 font-ui-mono text-caption"
                >
                  <div class="w-max min-w-full">
                    {#each diffLines as line, lineIdx (lineIdx)}
                      <div
                        data-testid="pr-review-diff-line"
                        data-diff-line-type={line.type}
                        class="flex px-ui-2 whitespace-pre {DIFF_LINE_CLASSES[
                          line.type
                        ]}"
                      >
                        {#if line.type === DIFF_LINE_TYPE.HUNK}
                          <span class="select-none">{line.text}</span>
                        {:else}
                          <span
                            class="w-4 shrink-0 select-none {DIFF_PREFIX_CLASSES[
                              line.type
                            ]}"
                          >
                            {line.prefix}
                          </span>
                          <!-- eslint-disable-next-line svelte/no-at-html-tags -- parseDiffHunk escapes HTML and highlights tokens via sugar-high -->
                          <span>{@html line.highlightedHtml}</span>
                        {/if}
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}

              {#if typeof comment?.body === "string" && comment.body.trim()}
                <div data-testid="pr-review-comment-body">
                  <MarkdownContent content={comment.body} />
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {:else}
    <p class="text-ui-xs text-text-muted">
      Review details are unavailable for this step.
    </p>
  {/if}
</div>
