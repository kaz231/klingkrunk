<script>
  import {
    prChecksBadgeClasses,
    prCommentsBadgeClasses,
    prCommentsLabel,
    prReviewBadgeClasses,
    prStateBadgeClasses,
    prStateLabel,
  } from "../stepStatus.js";

  let {
    prDetails = null,
    prLoading = false,
    prError = null,
    onOpenPrDetails,
    onRefreshPr,
  } = $props();
</script>

<div
  class="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800/90 bg-slate-950/70 px-3 py-2"
>
  <button
    type="button"
    onclick={(e) => {
      e.stopPropagation();
      onOpenPrDetails?.();
    }}
    class="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-2 text-left focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none"
    title="Open Pull Request details"
  >
    {#if prDetails}
      <span
        class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium {prStateBadgeClasses(
          prDetails.state,
        )}"
      >
        #{prDetails.number} · {prStateLabel(prDetails.state)}
      </span>

      <span
        class="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium {prChecksBadgeClasses(
          prDetails.checks_status,
        )}"
      >
        {#if prDetails.checks_status === "failed"}
          <span class="h-1.5 w-1.5 rounded-full bg-rose-400"></span>
          Checks failed
        {:else if prDetails.checks_status === "running"}
          <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400"
          ></span>
          Checks running
        {:else if prDetails.checks_status === "passed"}
          <span class="h-1.5 w-1.5 rounded-full bg-emerald-400"></span>
          Checks passed
        {:else}
          No checks
        {/if}
      </span>

      <span
        class="inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium {prReviewBadgeClasses(
          prDetails.review_status,
        )}"
      >
        {prDetails.review_status === "changes_requested"
          ? "Changes requested"
          : prDetails.review_status === "approved"
            ? `${prDetails.approvals_count} approved`
            : "No reviews"}
      </span>

      <span
        data-testid="pr-comments-badge"
        class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium {prCommentsBadgeClasses(
          prDetails.resolved_comments_count,
          prDetails.review_threads_count,
        )}"
      >
        {prCommentsLabel(prDetails)}
      </span>
    {:else if prLoading}
      <span class="inline-flex items-center gap-1.5 text-[11px] text-slate-400">
        <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400"></span>
        Loading PR status...
      </span>
    {:else if prError}
      <span class="text-[11px] text-rose-300">
        PR status unavailable · View details
      </span>
    {:else}
      <span class="text-[11px] text-teal-300"> View Pull Request details </span>
    {/if}
  </button>

  <div class="flex shrink-0 items-center gap-2">
    <button
      type="button"
      onclick={(e) => {
        e.stopPropagation();
        onRefreshPr?.();
      }}
      disabled={prLoading}
      aria-label="Refresh PR status"
      title="Refresh PR status"
      class="cursor-pointer rounded border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
    >
      {prLoading ? "Refreshing..." : "Refresh"}
    </button>
    <button
      type="button"
      onclick={(e) => {
        e.stopPropagation();
        onOpenPrDetails?.();
      }}
      class="cursor-pointer text-[11px] font-medium text-teal-400 transition hover:text-teal-300"
    >
      PR details &rarr;
    </button>
  </div>
</div>
