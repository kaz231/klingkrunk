<script module>
  import { BADGE_VARIANT } from "$lib/ui";

  const PR_STATE = Object.freeze({
    MERGED: "merged",
    CLOSED: "closed",
    DRAFT: "draft",
  });

  const PR_CHECKS_STATUS = Object.freeze({
    FAILED: "failed",
    RUNNING: "running",
    PASSED: "passed",
  });

  const PR_REVIEW_STATUS = Object.freeze({
    CHANGES_REQUESTED: "changes_requested",
    APPROVED: "approved",
  });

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
</script>

<script>
  import {
    BADGE_SIZE,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import {
    hasResolvedCommentCounts,
    prCommentsLabel,
    prStateLabel,
  } from "../stepStatus.js";

  let {
    prDetails = null,
    prLoading = false,
    prError = null,
    onOpenPrDetails,
    onRefreshPr,
  } = $props();

  let allCommentsResolved = $derived(
    hasResolvedCommentCounts(prDetails) &&
      prDetails.resolved_comments_count === prDetails.review_threads_count,
  );
</script>

<div
  class="mt-ui-2-5 flex flex-wrap items-center justify-between gap-ui-2 rounded-ui-lg border border-border-subtle/90 bg-surface-canvas/70 px-ui-3 py-ui-2"
>
  <button
    type="button"
    onclick={(e) => {
      e.stopPropagation();
      onOpenPrDetails?.();
    }}
    class="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-ui-2 rounded-ui-md text-left focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none"
    title="Open Pull Request details"
  >
    {#if prDetails}
      <Badge
        variant={PR_STATE_BADGE_VARIANT[prDetails.state] ??
          BADGE_VARIANT.SUCCESS}
        size={BADGE_SIZE.SM}
        class="gap-ui-1"
      >
        #{prDetails.number} · {prStateLabel(prDetails.state)}
      </Badge>

      <Badge
        variant={PR_CHECKS_BADGE_VARIANT[prDetails.checks_status] ??
          BADGE_VARIANT.NEUTRAL}
        size={BADGE_SIZE.SM}
        class="gap-ui-1-5"
      >
        {#if prDetails.checks_status === PR_CHECKS_STATUS.FAILED}
          <span class="size-1.5 rounded-ui-full bg-status-danger-hover"></span>
          Checks failed
        {:else if prDetails.checks_status === PR_CHECKS_STATUS.RUNNING}
          <span
            class="size-1.5 animate-pulse rounded-ui-full bg-status-warning-hover"
          ></span>
          Checks running
        {:else if prDetails.checks_status === PR_CHECKS_STATUS.PASSED}
          <span class="size-1.5 rounded-ui-full bg-status-success-hover"></span>
          Checks passed
        {:else}
          No checks
        {/if}
      </Badge>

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
        PR status unavailable · View details
      </span>
    {:else}
      <span class="text-caption text-accent-info-text">
        View Pull Request details
      </span>
    {/if}
  </button>

  <div class="flex shrink-0 items-center gap-ui-2">
    <Button
      variant={BUTTON_VARIANT.SECONDARY}
      size={BUTTON_SIZE.SM}
      onclick={(e) => {
        e.stopPropagation();
        onRefreshPr?.();
      }}
      disabled={prLoading}
      aria-label="Refresh PR status"
      title="Refresh PR status"
      class="px-ui-2 py-0.5 text-caption"
    >
      {prLoading ? "Refreshing..." : "Refresh"}
    </Button>
    <Button
      variant={BUTTON_VARIANT.GHOST}
      size={BUTTON_SIZE.SM}
      onclick={(e) => {
        e.stopPropagation();
        onOpenPrDetails?.();
      }}
      class="px-ui-1-5 py-0.5 text-caption font-medium text-accent-info-hover hover:bg-transparent hover:text-accent-info-text"
    >
      PR details &rarr;
    </Button>
  </div>
</div>
