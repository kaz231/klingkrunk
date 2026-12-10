<script module>
  import { BADGE_VARIANT } from "$lib/ui";
  import { PR_STATE } from "../prCodeReview.js";
  import { PR_CHECKS_STATUS, PR_REVIEW_STATUS } from "./prSummaryStatus.js";

  const PR_STATE_BADGE_VARIANT = Object.freeze({
    [PR_STATE.MERGED]: BADGE_VARIANT.HIGHLIGHT,
    [PR_STATE.CLOSED]: BADGE_VARIANT.DANGER,
    [PR_STATE.DRAFT]: BADGE_VARIANT.NEUTRAL,
  });

  const PR_CHECKS_BADGE_VARIANT = Object.freeze({
    [PR_CHECKS_STATUS.FAILED]: BADGE_VARIANT.DANGER,
    [PR_CHECKS_STATUS.RUNNING]: BADGE_VARIANT.WARNING,
    [PR_CHECKS_STATUS.PASSED]: BADGE_VARIANT.SUCCESS,
  });

  const PR_REVIEW_BADGE_VARIANT = Object.freeze({
    [PR_REVIEW_STATUS.CHANGES_REQUESTED]: BADGE_VARIANT.WARNING,
    [PR_REVIEW_STATUS.APPROVED]: BADGE_VARIANT.SUCCESS,
  });

  const REFRESH_SPIN_MIN_MS = 450;
</script>

<script>
  import {
    BADGE_SIZE,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
    ExternalLinkIcon,
    RefreshIcon,
  } from "$lib/ui";
  import { safeHttpUrl } from "../format.js";
  import {
    hasResolvedCommentCounts,
    prCommentsLabel,
    prStateLabel,
  } from "../stepStatus.js";
  import {
    derivePrSummaryTone,
    formatPrReviewStatusLabel,
    PR_SUMMARY_CONTAINER_CLASSES,
    PR_SUMMARY_TONE,
  } from "./prSummaryStatus.js";

  let {
    prDetails = null,
    prUrl = null,
    prLoading = false,
    prError = null,
    onRefreshPr,
  } = $props();

  let clickSpinning = $state(false);
  let spinTimer = null;

  let allCommentsResolved = $derived(
    hasResolvedCommentCounts(prDetails) &&
      prDetails.resolved_comments_count === prDetails.review_threads_count,
  );
  let summaryTone = $derived(
    derivePrSummaryTone({ prDetails, prLoading, prError }),
  );
  let containerClasses = $derived(
    PR_SUMMARY_CONTAINER_CLASSES[summaryTone] ??
      PR_SUMMARY_CONTAINER_CLASSES[PR_SUMMARY_TONE.PENDING],
  );
  let safePrUrl = $derived(safeHttpUrl(prDetails?.url ?? prUrl));
  let isRefreshSpinning = $derived(prLoading || clickSpinning);

  function handleRefreshClick(event) {
    event.stopPropagation();
    clickSpinning = true;
    if (spinTimer !== null) {
      clearTimeout(spinTimer);
    }
    spinTimer = setTimeout(() => {
      clickSpinning = false;
      spinTimer = null;
    }, REFRESH_SPIN_MIN_MS);
    onRefreshPr?.();
  }

  $effect(() => {
    return () => {
      if (spinTimer !== null) {
        clearTimeout(spinTimer);
        spinTimer = null;
      }
    };
  });
</script>

<div
  data-testid="timeline-pr-summary"
  data-pr-status={summaryTone}
  class="mt-ui-2-5 flex items-center justify-between gap-ui-2 rounded-ui-lg border px-ui-3 py-ui-2-5 transition-colors {containerClasses}"
>
  <div class="flex min-w-0 flex-1 flex-col gap-ui-1-5">
    {#if prDetails}
      <div class="flex flex-wrap items-center gap-ui-2">
        <Badge
          variant={PR_STATE_BADGE_VARIANT[prDetails.state] ??
            BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.SM}
          class="gap-ui-1"
        >
          #{prDetails.number} · {prStateLabel(prDetails.state)}
        </Badge>

        <Badge
          data-testid="pr-checks-badge"
          variant={PR_CHECKS_BADGE_VARIANT[prDetails.checks_status] ??
            BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
          class="gap-ui-1-5 font-semibold"
        >
          {#if prDetails.checks_status === PR_CHECKS_STATUS.FAILED}
            <span class="size-1.5 rounded-ui-full bg-status-danger-hover"
            ></span>
            Checks failed
          {:else if prDetails.checks_status === PR_CHECKS_STATUS.RUNNING}
            <span
              class="size-1.5 animate-pulse rounded-ui-full bg-status-warning-hover"
            ></span>
            Checks running
          {:else if prDetails.checks_status === PR_CHECKS_STATUS.PASSED}
            <span class="size-1.5 rounded-ui-full bg-status-success-hover"
            ></span>
            Checks passed
          {:else}
            No checks
          {/if}
        </Badge>
      </div>

      <div class="flex flex-wrap items-center gap-ui-2">
        <Badge
          data-testid="pr-review-badge"
          variant={PR_REVIEW_BADGE_VARIANT[prDetails.review_status] ??
            BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
          class="font-semibold"
        >
          {formatPrReviewStatusLabel(prDetails)}
        </Badge>

        <Badge
          data-testid="pr-comments-badge"
          variant={allCommentsResolved
            ? BADGE_VARIANT.SUCCESS
            : BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
          class="gap-ui-1"
        >
          {prCommentsLabel(prDetails)}
        </Badge>
      </div>
    {:else if prLoading}
      <span
        class="inline-flex items-center gap-ui-1-5 text-caption text-text-muted"
      >
        <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
        ></span>
        Loading PR status...
      </span>
    {:else if prError}
      <span class="text-caption text-status-danger-text">
        PR status unavailable
      </span>
    {:else}
      <span class="text-caption text-text-secondary">
        Pull Request status pending
      </span>
    {/if}
  </div>

  <div class="flex shrink-0 items-center gap-ui-1">
    <Button
      variant={BUTTON_VARIANT.GHOST}
      size={BUTTON_SIZE.ICON}
      onclick={handleRefreshClick}
      disabled={prLoading}
      aria-label="Refresh PR status"
      title="Refresh PR status"
    >
      <RefreshIcon
        data-testid="pr-refresh-icon"
        class={isRefreshSpinning ? "size-ui-3-5 animate-spin" : "size-ui-3-5"}
      />
    </Button>

    {#if safePrUrl}
      <a
        href={safePrUrl}
        target="_blank"
        rel="noopener noreferrer"
        onclick={(e) => e.stopPropagation()}
        aria-label="Open Pull Request on GitHub"
        title={safePrUrl}
        class="inline-flex size-ui-7 items-center justify-center rounded-ui-md text-text-muted transition hover:bg-surface-elevated hover:text-text-strong focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
      >
        <ExternalLinkIcon class="size-ui-3-5" />
      </a>
    {/if}
  </div>
</div>
