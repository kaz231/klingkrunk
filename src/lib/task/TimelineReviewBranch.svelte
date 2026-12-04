<script>
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
  } from "$lib/ui";
  import {
    formatDuration,
    formatExactDate,
    formatRelativeTime,
  } from "../date.js";
  import { formatCostUsd } from "../format.js";
  import {
    statusLabel,
    STEP_STATUS,
    stepStatusBadgeVariant,
  } from "../stepStatus.js";
  import {
    canResumeSession,
    formatReviewCommentCount,
    formatReviewTypeLabel,
    isReviewableStep,
    REVIEW_TYPE,
  } from "../timeline.js";

  let {
    task = null,
    branch,
    telemetryByStep = {},
    selectedStepKey = null,
    isArchived = false,
    now = Date.now(),
    rerunningSetup = false,
    onSelectStep,
    onReviewStep,
    onResumeSession,
    onRetryWorkflow,
  } = $props();

  let reviewConfig = $derived(branch.reviewConfig);
  let reviewType = $derived(reviewConfig?.review_type ?? REVIEW_TYPE.COMMENTS);
  let isRequestChanges = $derived(reviewType === REVIEW_TYPE.REQUEST_CHANGES);
  let reviewTypeLabel = $derived(formatReviewTypeLabel(reviewType));
  let commentCount = $derived(reviewConfig?.comment_count ?? 0);
  let reviewerLogin = $derived(reviewConfig?.reviewer_login ?? "reviewer");
  let isReviewSelected = $derived(
    selectedStepKey === branch.reviewStep.step_key,
  );
</script>

<div
  data-testid="review-sub-workflow-branch"
  data-review-id={branch.reviewId}
  class="relative mt-ui-3 ml-ui-4 border-l-2 pl-ui-4 {branch.hasFailed
    ? 'border-status-danger/50'
    : 'border-accent-info-border'}"
>
  <div
    class="mb-ui-2 flex flex-wrap items-center justify-between gap-ui-2 text-ui-xs"
  >
    <div class="flex items-center gap-ui-2">
      <Badge
        variant={isRequestChanges
          ? BADGE_VARIANT.WARNING
          : BADGE_VARIANT.ACCENT}
        size={BADGE_SIZE.XS}
        class="border tracking-wide uppercase {isRequestChanges
          ? 'border-status-warning-border'
          : 'border-accent-border'}"
      >
        PR Review Sub-Workflow
      </Badge>
      <span class="font-medium text-text-secondary">@{reviewerLogin}</span>
      {#if branch.hasFailed}
        <Badge
          variant={BADGE_VARIANT.DANGER}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full px-ui-2 font-medium"
        >
          Failed
        </Badge>
      {:else if branch.isInProgress}
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.XS}
          class="gap-ui-1 rounded-ui-full border border-accent-border px-ui-2 font-medium"
        >
          <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
          ></span>
          Running
        </Badge>
      {:else if branch.isFinished}
        <Badge
          variant={BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.XS}
          class="rounded-ui-full px-ui-2 font-medium"
        >
          Completed
        </Badge>
      {/if}
    </div>

    <div class="flex items-center gap-ui-2">
      {#if branch.duration}
        <Badge
          data-testid="sub-workflow-duration"
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
          class="border border-border-default/80 bg-surface-base font-ui-mono text-text-secondary"
          title={`Started: ${formatExactDate(branch.startedAt)}\nCompleted: ${formatExactDate(branch.completedAt)}`}
        >
          {branch.duration}
        </Badge>
      {/if}
      {#if branch.totalCost > 0}
        <Badge
          data-testid="sub-workflow-cost"
          variant={BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.SM}
          class="font-ui-mono"
          title="Combined API cost for this review sub-workflow"
        >
          {formatCostUsd(branch.totalCost)}
        </Badge>
      {/if}
    </div>
  </div>

  <!-- Horizontal execution track -->
  <div
    data-testid="review-sub-workflow-track"
    class="flex flex-row items-stretch gap-ui-2 overflow-x-auto pb-ui-1"
  >
    <!-- Auto-generated PR Review first step -->
    <div
      role="button"
      tabindex="0"
      data-testid="timeline-review-step"
      data-step-key={branch.reviewStep.step_key}
      onclick={() => onSelectStep?.(branch.reviewStep)}
      onkeydown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onSelectStep?.(branch.reviewStep);
        }
      }}
      class="group flex w-56 shrink-0 cursor-pointer flex-col justify-between rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-accent-info focus-visible:outline-none {isReviewSelected
        ? 'border-accent-info-hover/70 bg-surface-base/95 ring-1 ring-accent-info-hover/30'
        : isRequestChanges
          ? 'border-status-warning-border bg-status-warning/5 hover:border-status-warning-hover/60 hover:bg-status-warning-subtle'
          : 'border-accent-border bg-accent-primary/5 hover:border-accent-hover/60 hover:bg-accent-primary/10'}"
    >
      <div>
        <div class="flex items-center justify-between gap-ui-1-5">
          <Badge
            data-testid="review-step-type"
            variant={isRequestChanges
              ? BADGE_VARIANT.WARNING
              : BADGE_VARIANT.ACCENT}
            size={BADGE_SIZE.XS}
            class="rounded-ui-full border px-ui-2 {isRequestChanges
              ? 'border-status-warning-border'
              : 'border-accent-border'}"
          >
            {reviewTypeLabel}
          </Badge>
          <Badge
            data-testid="review-step-comment-count"
            variant={BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.XS}
            class="rounded-ui-full border border-border-default bg-surface-canvas/80 px-ui-2 font-ui-mono font-medium text-text-primary"
          >
            {formatReviewCommentCount(commentCount)}
          </Badge>
        </div>
        <p class="mt-ui-2 truncate text-ui-xs font-semibold text-text-strong">
          {branch.reviewStep.title}
        </p>
      </div>

      <div
        class="mt-ui-2-5 flex items-center justify-between gap-ui-2 text-caption text-text-muted"
      >
        {#if reviewConfig?.submitted_at}
          <time
            datetime={reviewConfig.submitted_at}
            title={formatExactDate(reviewConfig.submitted_at)}
            class="truncate text-2xs text-text-subtle"
          >
            {formatRelativeTime(reviewConfig.submitted_at, now)}
          </time>
        {:else}
          <span></span>
        {/if}
        <span
          class="shrink-0 font-medium text-accent-info-text opacity-85 transition group-hover:opacity-100"
        >
          {isReviewSelected ? "Viewing review" : "View review →"}
        </span>
      </div>
    </div>

    {#each branch.steps as subStep (subStep.step_key)}
      {@const stepTelemetry = telemetryByStep[subStep.step_key] ?? null}
      {@const isSelected = selectedStepKey === subStep.step_key}
      {@const isFailed = subStep.status === STEP_STATUS.FAILED}
      <div
        class="flex shrink-0 items-center text-text-subtle select-none"
        aria-hidden="true"
      >
        <span class="h-px w-ui-3 bg-border-default"></span>
        <span class="text-ui-xs">→</span>
      </div>

      <div
        role="button"
        tabindex="0"
        data-testid="timeline-sub-workflow-step"
        data-step-key={subStep.step_key}
        data-step-status={subStep.status}
        onclick={() => onSelectStep?.(subStep)}
        onkeydown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectStep?.(subStep);
          }
        }}
        class="group flex w-60 shrink-0 cursor-pointer flex-col justify-between rounded-ui-xl border p-ui-3 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
          ? 'border-accent-primary/60 bg-surface-base/95 ring-1 ring-accent-primary/30'
          : isFailed
            ? 'border-status-danger/50 bg-status-danger/5 hover:border-status-danger-hover/70 hover:bg-status-danger-subtle'
            : 'border-border-subtle bg-surface-base/60 hover:border-border-default hover:bg-surface-base/90'}"
      >
        <div>
          <div class="flex items-start justify-between gap-ui-1-5">
            <span class="truncate text-ui-xs font-semibold text-text-strong">
              {subStep.title}
            </span>
            <Badge
              variant={stepStatusBadgeVariant(subStep.status)}
              size={BADGE_SIZE.XS}
              class="shrink-0 gap-ui-1 rounded-ui-full font-medium"
            >
              {#if subStep.status === STEP_STATUS.IN_PROGRESS}
                <span
                  class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
                ></span>
              {/if}
              {statusLabel(subStep.status)}
            </Badge>
          </div>

          <p
            class="mt-ui-1-5 truncate font-ui-mono text-caption text-text-muted"
          >
            {subStep.subtitle ?? subStep.step_type}
          </p>
        </div>

        <div
          class="mt-ui-2-5 flex flex-wrap items-center justify-between gap-ui-1-5"
        >
          <div class="flex items-center gap-ui-1-5">
            {#if (stepTelemetry?.cost_usd ?? 0) > 0}
              <Badge
                data-testid="sub-step-cost"
                variant={BADGE_VARIANT.SUCCESS}
                size={BADGE_SIZE.XS}
                class="rounded-ui-full font-ui-mono font-medium"
                title="Claude Code session cost"
              >
                {formatCostUsd(stepTelemetry.cost_usd)}
              </Badge>
            {/if}
            {#if subStep.status === STEP_STATUS.IN_PROGRESS && subStep.started_at}
              <time
                data-testid="sub-step-time"
                datetime={subStep.started_at}
                title={`Started: ${formatExactDate(subStep.started_at)}`}
                class="text-2xs text-text-subtle"
              >
                {formatRelativeTime(subStep.started_at, now)}
              </time>
            {:else if (subStep.status === STEP_STATUS.COMPLETED || subStep.status === STEP_STATUS.FAILED) && subStep.started_at && subStep.completed_at}
              <time
                data-testid="sub-step-time"
                datetime={subStep.completed_at}
                title={`Started: ${formatExactDate(subStep.started_at)}\nEnded: ${formatExactDate(subStep.completed_at)}`}
                class="font-ui-mono text-2xs text-text-muted"
              >
                {formatDuration(subStep.started_at, subStep.completed_at)}
              </time>
            {/if}
          </div>

          <div class="flex items-center gap-ui-1-5">
            {#if isFailed && onRetryWorkflow}
              <Button
                variant={BUTTON_VARIANT.DANGER}
                size={BUTTON_SIZE.SM}
                onclick={(e) => {
                  e.stopPropagation();
                  onSelectStep?.(subStep);
                  onRetryWorkflow(subStep.step_key);
                }}
                disabled={rerunningSetup}
                class="rounded-ui-sm px-ui-1-5 py-0.5 text-2xs"
              >
                Retry
              </Button>
            {/if}
            {#if isReviewableStep(subStep) && onReviewStep}
              <Button
                variant={BUTTON_VARIANT.SUBTLE}
                size={BUTTON_SIZE.SM}
                onclick={(e) => {
                  e.stopPropagation();
                  onReviewStep(subStep);
                }}
                class="rounded-ui-sm px-ui-1-5 py-0.5 text-2xs"
              >
                Diff
              </Button>
            {/if}
            {#if canResumeSession( subStep, stepTelemetry, { isArchived, worktreePath: task?.worktree_path, hasResumeHandler: Boolean(onResumeSession) } )}
              <Button
                variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
                size={BUTTON_SIZE.SM}
                onclick={(e) => {
                  e.stopPropagation();
                  onResumeSession(subStep, stepTelemetry);
                }}
                class="rounded-ui-sm px-ui-1-5 py-0.5 text-2xs"
              >
                Resume
              </Button>
            {/if}
          </div>
        </div>
      </div>
    {/each}
  </div>
</div>
