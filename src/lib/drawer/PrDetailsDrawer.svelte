<script>
  import { formatExactDate } from "../date.js";
  import { safeHttpUrl } from "../format.js";
  import {
    hasResolvedCommentCounts,
    prChecksBadgeClasses,
    prCommentResolutionBadgeClasses,
    prCommentResolutionLabel,
    prCommentsBadgeClasses,
    prCommentsLabel,
    prReviewBadgeClasses,
    prStateBadgeClasses,
    prStateLabel,
  } from "../stepStatus.js";

  let {
    task,
    prDetails = null,
    prLoading = false,
    prError = null,
    onRefreshPr,
  } = $props();

  let safePrDetailsUrl = $derived(safeHttpUrl(prDetails?.url));
</script>

<div class="min-h-0 flex-1 overflow-y-auto px-5 py-5">
  {#if prError}
    <div
      class="mb-4 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300"
    >
      {prError}
    </div>
  {/if}

  {#if prLoading && !prDetails}
    <div
      class="flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-6 text-xs text-slate-400"
    >
      <span class="h-2 w-2 animate-pulse rounded-full bg-sky-400"></span>
      <span>Fetching pull request details from GitHub...</span>
    </div>
  {:else if prDetails}
    <div class="rounded-lg border border-slate-800 bg-slate-950/60 p-4">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            <span
              class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium {prStateBadgeClasses(
                prDetails.state,
              )}"
            >
              {prStateLabel(prDetails.state)}
            </span>
            <span class="font-mono text-xs text-slate-400">
              #{prDetails.number}
            </span>
            {#if prDetails.author}
              <span class="text-xs text-slate-400">
                by @{prDetails.author}
              </span>
            {/if}
          </div>
          <h2 class="mt-2 text-sm font-semibold text-white">
            {prDetails.title}
          </h2>
        </div>

        <div class="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onclick={() => onRefreshPr?.()}
            disabled={prLoading}
            class="cursor-pointer rounded-md border border-slate-700/80 bg-slate-900 px-2.5 py-1 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {prLoading ? "Refreshing..." : "Refresh"}
          </button>
          {#if safePrDetailsUrl}
            <a
              href={safePrDetailsUrl}
              target="_blank"
              rel="noopener noreferrer"
              class="shrink-0 text-xs font-medium text-teal-400 transition hover:text-teal-300 hover:underline"
            >
              Open &nearr;
            </a>
          {/if}
        </div>
      </div>

      {#if prDetails.head_ref && prDetails.base_ref}
        <div
          class="mt-3 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400"
        >
          <span
            class="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-slate-300 ring-1 ring-slate-800"
          >
            {prDetails.head_ref}
          </span>
          <span>&rarr;</span>
          <span
            class="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-slate-300 ring-1 ring-slate-800"
          >
            {prDetails.base_ref}
          </span>
        </div>
      {/if}
    </div>

    <!-- Checks -->
    <section class="mt-5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-medium tracking-wide text-slate-400 uppercase">
          Checks ({prDetails.checks.length})
        </h3>
        <span
          class="rounded-full border px-2 py-0.5 text-[11px] font-medium {prChecksBadgeClasses(
            prDetails.checks_status,
          )}"
        >
          {prDetails.checks_status === "failed"
            ? "Failed"
            : prDetails.checks_status === "running"
              ? "Running"
              : prDetails.checks_status === "passed"
                ? "All passed"
                : "None"}
        </span>
      </div>

      {#if prDetails.checks.length === 0}
        <p class="mt-2 text-xs text-slate-500 italic">
          No check runs reported for this PR.
        </p>
      {:else}
        <ul
          class="mt-2.5 divide-y divide-slate-800/80 overflow-hidden rounded-lg border border-slate-800 bg-slate-950/50"
        >
          {#each prDetails.checks as check, i (check.id ?? `${check.name}-${i}`)}
            {@const safeCheckUrl = safeHttpUrl(check.details_url)}
            <li
              class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
            >
              <div class="flex min-w-0 items-center gap-2.5">
                {#if check.status === "passed"}
                  <span
                    class="h-2 w-2 shrink-0 rounded-full bg-emerald-400"
                    title="Passed"
                  ></span>
                {:else if check.status === "failed"}
                  <span
                    class="h-2 w-2 shrink-0 rounded-full bg-rose-400"
                    title="Failed"
                  ></span>
                {:else if check.status === "running"}
                  <span
                    class="h-2 w-2 shrink-0 animate-pulse rounded-full bg-amber-400"
                    title="Running"
                  ></span>
                {:else}
                  <span
                    class="h-2 w-2 shrink-0 rounded-full bg-slate-500"
                    title={check.raw_status}
                  ></span>
                {/if}
                <span class="truncate font-medium text-slate-200">
                  {check.name}
                </span>
              </div>
              <div class="flex shrink-0 items-center gap-2.5">
                <span class="font-mono text-[11px] text-slate-400">
                  {check.conclusion ?? check.raw_status}
                </span>
                {#if safeCheckUrl}
                  <a
                    href={safeCheckUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="text-[11px] font-medium text-sky-400 hover:text-sky-300 hover:underline"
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
    <section class="mt-5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-medium tracking-wide text-slate-400 uppercase">
          Reviews ({prDetails.reviews.length})
        </h3>
        <span
          class="rounded-full border px-2 py-0.5 text-[11px] font-medium {prReviewBadgeClasses(
            prDetails.review_status,
          )}"
        >
          {prDetails.review_status === "changes_requested"
            ? "Changes requested"
            : prDetails.review_status === "approved"
              ? `${prDetails.approvals_count} approved`
              : "No reviews"}
        </span>
      </div>

      {#if prDetails.reviews.length === 0}
        <p class="mt-2 text-xs text-slate-500 italic">
          No reviews submitted yet.
        </p>
      {:else}
        <ul class="mt-2.5 space-y-2">
          {#each prDetails.reviews as review, i (review.id ?? `${review.author}-${i}`)}
            {@const safeReviewUrl = safeHttpUrl(review.html_url)}
            {@const revBadge =
              review.state === "APPROVED"
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300"
                : review.state === "CHANGES_REQUESTED"
                  ? "border-amber-500/35 bg-amber-500/10 text-amber-300"
                  : "border-slate-700 bg-slate-800/80 text-slate-300"}
            {@const revLabel =
              review.state === "APPROVED"
                ? "Approved"
                : review.state === "CHANGES_REQUESTED"
                  ? "Changes requested"
                  : review.state === "DISMISSED"
                    ? "Dismissed"
                    : "Commented"}
            <li
              class="rounded-lg border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-xs"
            >
              <div class="flex items-center justify-between gap-2">
                <div class="flex items-center gap-2">
                  <span class="font-medium text-slate-200">
                    @{review.author}
                  </span>
                  <span
                    class="rounded-full border px-2 py-0.5 text-[10px] font-medium {revBadge}"
                  >
                    {revLabel}
                  </span>
                </div>
                <div class="flex items-center gap-2">
                  {#if review.submitted_at}
                    <span class="text-[11px] text-slate-500">
                      {formatExactDate(review.submitted_at)}
                    </span>
                  {/if}
                  {#if safeReviewUrl}
                    <a
                      href={safeReviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-[11px] font-medium text-sky-400 hover:text-sky-300 hover:underline"
                    >
                      &nearr;
                    </a>
                  {/if}
                </div>
              </div>
              {#if review.body}
                <p
                  class="mt-1.5 text-xs leading-relaxed whitespace-pre-wrap text-slate-300"
                >
                  {review.body}
                </p>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>

    <!-- Comments -->
    <section class="mt-5">
      <div class="flex items-center justify-between gap-2">
        <h3 class="text-xs font-medium tracking-wide text-slate-400 uppercase">
          Comments ({prDetails.comments_count})
        </h3>
        {#if hasResolvedCommentCounts(prDetails)}
          <span
            data-testid="pr-drawer-comments-badge"
            class="rounded-full border px-2 py-0.5 text-[11px] font-medium {prCommentsBadgeClasses(
              prDetails.resolved_comments_count,
              prDetails.review_threads_count,
            )}"
          >
            {prCommentsLabel(prDetails)}
          </span>
        {/if}
      </div>

      {#if prDetails.comments.length === 0}
        <p class="mt-2 text-xs text-slate-500 italic">No comments yet.</p>
      {:else}
        <ul class="mt-2.5 space-y-2.5">
          {#each prDetails.comments as comment, i (comment.id ?? `${comment.kind}-${i}`)}
            {@const safeCommentUrl = safeHttpUrl(comment.html_url)}
            <li
              class="rounded-lg border border-slate-800 bg-slate-950/50 px-3.5 py-3 text-xs"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-medium text-slate-200">
                    @{comment.author}
                  </span>
                  {#if comment.kind === "review" && comment.path}
                    <span
                      class="rounded bg-slate-900 px-1.5 py-0.5 font-mono text-[10px] text-sky-300 ring-1 ring-slate-800"
                    >
                      {comment.path}{comment.line ? `:${comment.line}` : ""}
                    </span>
                  {:else}
                    <span
                      class="rounded bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400 ring-1 ring-slate-800"
                    >
                      Conversation
                    </span>
                  {/if}
                  {#if typeof comment.is_resolved === "boolean"}
                    <span
                      class="rounded-full border px-2 py-0.5 text-[10px] font-medium {prCommentResolutionBadgeClasses(
                        comment.is_resolved,
                      )}"
                    >
                      {prCommentResolutionLabel(comment.is_resolved)}
                    </span>
                  {/if}
                </div>
                <div class="flex items-center gap-2">
                  {#if comment.created_at}
                    <span class="text-[11px] text-slate-500">
                      {formatExactDate(comment.created_at)}
                    </span>
                  {/if}
                  {#if safeCommentUrl}
                    <a
                      href={safeCommentUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="text-[11px] font-medium text-sky-400 hover:text-sky-300 hover:underline"
                    >
                      &nearr;
                    </a>
                  {/if}
                </div>
              </div>
              <p
                class="mt-2 text-xs leading-relaxed whitespace-pre-wrap text-slate-300"
              >
                {comment.body}
              </p>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {:else if task.pr_url}
    {@const safeFallbackPrUrl = safeHttpUrl(task.pr_url)}
    <div
      class="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-300"
    >
      <p class="text-slate-400">Pull Request</p>
      {#if safeFallbackPrUrl}
        <a
          href={safeFallbackPrUrl}
          target="_blank"
          rel="noopener noreferrer"
          class="mt-1 inline-flex items-center gap-1 font-medium break-all text-teal-400 hover:text-teal-300 hover:underline"
        >
          <span>{safeFallbackPrUrl}</span>
          <span aria-hidden="true">&nearr;</span>
        </a>
      {:else}
        <p class="mt-1 font-medium break-all text-slate-300">{task.pr_url}</p>
      {/if}
    </div>
  {/if}
</div>
