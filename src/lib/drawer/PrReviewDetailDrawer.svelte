<script>
  import { formatExactDate } from "../date.js";
  import { safeHttpUrl } from "../format.js";
  import {
    formatReviewCommentCount,
    formatReviewTypeLabel,
    parseReviewStepConfig,
    REVIEW_TYPE,
  } from "../timeline.js";

  let { step } = $props();

  let review = $derived(parseReviewStepConfig(step));
  let isRequestChanges = $derived(
    review?.review_type === REVIEW_TYPE.REQUEST_CHANGES,
  );
  let reviewTypeLabel = $derived(formatReviewTypeLabel(review?.review_type));
  let safeReviewUrl = $derived(safeHttpUrl(review?.html_url));
</script>

<div
  data-testid="pr-review-detail-drawer"
  class="min-h-0 flex-1 overflow-y-auto px-5 py-5 space-y-5"
>
  {#if review}
    <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span
              data-testid="pr-review-drawer-type"
              class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold {isRequestChanges
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-sky-500/40 bg-sky-500/15 text-sky-200'}"
            >
              {reviewTypeLabel}
            </span>
            <span class="text-xs font-medium text-slate-200">
              @{review.reviewer_login}
            </span>
            <span
              data-testid="pr-review-drawer-comment-count"
              class="rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300"
            >
              {formatReviewCommentCount(review.comment_count)}
            </span>
          </div>
          {#if review.submitted_at}
            <p class="mt-2 text-[11px] text-slate-400">
              Submitted {formatExactDate(review.submitted_at)}
            </p>
          {/if}
        </div>

        {#if safeReviewUrl}
          <a
            href={safeReviewUrl}
            target="_blank"
            rel="noopener noreferrer"
            class="shrink-0 text-xs font-medium text-teal-400 transition hover:text-teal-300 hover:underline"
          >
            Open on GitHub &nearr;
          </a>
        {/if}
      </div>

      {#if review.review_body.trim()}
        <div
          data-testid="pr-review-drawer-body"
          class="mt-3 rounded-lg border border-slate-800/80 bg-slate-900/60 p-3 text-xs whitespace-pre-wrap text-slate-200"
        >
          {review.review_body.trim()}
        </div>
      {/if}
    </div>

    <section>
      <h3 class="text-xs font-medium tracking-wide text-slate-400 uppercase">
        Review Comments ({review.comments.length})
      </h3>

      {#if review.comments.length === 0}
        <p class="mt-2 text-xs text-slate-500 italic">
          No inline code comments attached to this review.
        </p>
      {:else}
        <ul class="mt-2.5 space-y-3">
          {#each review.comments as comment, idx (comment.id ?? idx)}
            {@const safeCommentUrl = safeHttpUrl(comment.html_url)}
            <li
              data-testid="pr-review-comment-item"
              class="rounded-lg border border-slate-800 bg-slate-950/60 p-3.5 space-y-2"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex min-w-0 items-center gap-2">
                  {#if comment.path}
                    <span
                      class="truncate rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[11px] text-sky-300 ring-1 ring-slate-800"
                    >
                      {comment.path}{comment.line ? `:${comment.line}` : ""}
                    </span>
                  {/if}
                  <span class="text-[11px] font-medium text-slate-300">
                    @{comment.author || review.reviewer_login}
                  </span>
                </div>
                {#if safeCommentUrl}
                  <a
                    href={safeCommentUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="shrink-0 text-[11px] font-medium text-teal-400 hover:underline"
                  >
                    View &nearr;
                  </a>
                {/if}
              </div>

              {#if comment.diff_hunk}
                <pre
                  class="overflow-x-auto rounded border border-slate-800/80 bg-slate-950 p-2 font-mono text-[11px] text-slate-400"><code
                    >{comment.diff_hunk}</code
                  ></pre>
              {/if}

              <p class="text-xs whitespace-pre-wrap text-slate-200">
                {comment.body}
              </p>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {:else}
    <p class="text-xs text-slate-400">
      Review details are unavailable for this step.
    </p>
  {/if}
</div>
