<script>
  import {
    formatDuration,
    formatExactDate,
    formatRelativeTime,
  } from "../date.js";
  import { formatCostUsd } from "../format.js";
  import { statusBadgeClasses, statusLabel } from "../stepStatus.js";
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
  class="relative mt-3 ml-4 border-l-2 pl-4 {branch.hasFailed
    ? 'border-rose-500/50'
    : 'border-teal-500/40'}"
>
  <div class="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
    <div class="flex items-center gap-2">
      <span
        class="rounded border px-1.5 py-0.5 text-[10px] font-semibold tracking-wide uppercase {isRequestChanges
          ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
          : 'border-sky-500/40 bg-sky-500/15 text-sky-300'}"
      >
        PR Review Sub-Workflow
      </span>
      <span class="font-medium text-slate-300">@{reviewerLogin}</span>
      {#if branch.hasFailed}
        <span
          class="rounded-full border border-rose-500/40 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-300"
        >
          Failed
        </span>
      {:else if branch.isInProgress}
        <span
          class="inline-flex items-center gap-1 rounded-full border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300"
        >
          <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400"
          ></span>
          Running
        </span>
      {:else if branch.isFinished}
        <span
          class="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300"
        >
          Completed
        </span>
      {/if}
    </div>

    <div class="flex items-center gap-2">
      {#if branch.duration}
        <span
          data-testid="sub-workflow-duration"
          class="rounded-full border border-slate-700/80 bg-slate-900 px-2 py-0.5 font-mono text-[11px] text-slate-300"
          title={`Started: ${formatExactDate(branch.startedAt)}\nCompleted: ${formatExactDate(branch.completedAt)}`}
        >
          {branch.duration}
        </span>
      {/if}
      {#if branch.totalCost > 0}
        <span
          data-testid="sub-workflow-cost"
          class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-300"
          title="Combined API cost for this review sub-workflow"
        >
          {formatCostUsd(branch.totalCost)}
        </span>
      {/if}
    </div>
  </div>

  <!-- Horizontal execution track -->
  <div
    data-testid="review-sub-workflow-track"
    class="flex flex-row items-stretch gap-2 overflow-x-auto pb-1"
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
      class="group flex w-56 shrink-0 cursor-pointer flex-col justify-between rounded-xl border p-3 text-left transition focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:outline-none {isReviewSelected
        ? 'border-teal-400/70 bg-slate-900/95 ring-1 ring-teal-400/30'
        : isRequestChanges
          ? 'border-amber-500/35 bg-amber-500/5 hover:border-amber-400/60 hover:bg-amber-500/10'
          : 'border-sky-500/35 bg-sky-500/5 hover:border-sky-400/60 hover:bg-sky-500/10'}"
    >
      <div>
        <div class="flex items-center justify-between gap-1.5">
          <span
            data-testid="review-step-type"
            class="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold {isRequestChanges
              ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
              : 'border-sky-500/40 bg-sky-500/15 text-sky-200'}"
          >
            {reviewTypeLabel}
          </span>
          <span
            data-testid="review-step-comment-count"
            class="rounded-full border border-slate-700 bg-slate-950/80 px-2 py-0.5 font-mono text-[10px] font-medium text-slate-200"
          >
            {formatReviewCommentCount(commentCount)}
          </span>
        </div>
        <p class="mt-2 truncate text-xs font-semibold text-white">
          {branch.reviewStep.title}
        </p>
      </div>

      <div
        class="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-400"
      >
        {#if reviewConfig?.submitted_at}
          <time
            datetime={reviewConfig.submitted_at}
            title={formatExactDate(reviewConfig.submitted_at)}
            class="truncate text-[10px] text-slate-500"
          >
            {formatRelativeTime(reviewConfig.submitted_at, now)}
          </time>
        {:else}
          <span></span>
        {/if}
        <span
          class="shrink-0 font-medium text-teal-300 opacity-85 transition group-hover:opacity-100"
        >
          {isReviewSelected ? "Viewing review" : "View review →"}
        </span>
      </div>
    </div>

    {#each branch.steps as subStep (subStep.step_key)}
      {@const stepTelemetry = telemetryByStep[subStep.step_key] ?? null}
      {@const isSelected = selectedStepKey === subStep.step_key}
      {@const isFailed = subStep.status === "failed"}
      <div
        class="flex shrink-0 items-center text-slate-600 select-none"
        aria-hidden="true"
      >
        <span class="h-px w-3 bg-slate-700"></span>
        <span class="text-xs">→</span>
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
        class="group flex w-60 shrink-0 cursor-pointer flex-col justify-between rounded-xl border p-3 text-left transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {isSelected
          ? 'border-sky-500/60 bg-slate-900/95 ring-1 ring-sky-500/30'
          : isFailed
            ? 'border-rose-500/50 bg-rose-500/5 hover:border-rose-400/70 hover:bg-rose-500/10'
            : 'border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900/90'}"
      >
        <div>
          <div class="flex items-start justify-between gap-1.5">
            <span class="truncate text-xs font-semibold text-white">
              {subStep.title}
            </span>
            <span
              class="inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 py-0.5 text-[10px] font-medium {statusBadgeClasses(
                subStep.status,
              )}"
            >
              {#if subStep.status === "in_progress"}
                <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400"
                ></span>
              {/if}
              {statusLabel(subStep.status)}
            </span>
          </div>

          <p class="mt-1.5 truncate font-mono text-[11px] text-slate-400">
            {subStep.subtitle ?? subStep.step_type}
          </p>
        </div>

        <div class="mt-2.5 flex flex-wrap items-center justify-between gap-1.5">
          <div class="flex items-center gap-1.5">
            {#if (stepTelemetry?.cost_usd ?? 0) > 0}
              <span
                data-testid="sub-step-cost"
                class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[10px] font-medium text-emerald-300"
                title="Claude Code session cost"
              >
                {formatCostUsd(stepTelemetry.cost_usd)}
              </span>
            {/if}
            {#if subStep.status === "in_progress" && subStep.started_at}
              <time
                data-testid="sub-step-time"
                datetime={subStep.started_at}
                title={`Started: ${formatExactDate(subStep.started_at)}`}
                class="text-[10px] text-slate-500"
              >
                {formatRelativeTime(subStep.started_at, now)}
              </time>
            {:else if (subStep.status === "completed" || subStep.status === "failed") && subStep.started_at && subStep.completed_at}
              <time
                data-testid="sub-step-time"
                datetime={subStep.completed_at}
                title={`Started: ${formatExactDate(subStep.started_at)}\nEnded: ${formatExactDate(subStep.completed_at)}`}
                class="font-mono text-[10px] text-slate-400"
              >
                {formatDuration(subStep.started_at, subStep.completed_at)}
              </time>
            {/if}
          </div>

          <div class="flex items-center gap-1.5">
            {#if isFailed && onRetryWorkflow}
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onSelectStep?.(subStep);
                  onRetryWorkflow(subStep.step_key);
                }}
                disabled={rerunningSetup}
                class="cursor-pointer rounded border border-rose-500/40 bg-rose-500/15 px-1.5 py-0.5 text-[10px] font-medium text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Retry
              </button>
            {/if}
            {#if isReviewableStep(subStep) && onReviewStep}
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onReviewStep(subStep);
                }}
                class="cursor-pointer rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-200 transition hover:bg-sky-500/25"
              >
                Diff
              </button>
            {/if}
            {#if canResumeSession( subStep, stepTelemetry, { isArchived, worktreePath: task?.worktree_path, hasResumeHandler: Boolean(onResumeSession) } )}
              <button
                type="button"
                onclick={(e) => {
                  e.stopPropagation();
                  onResumeSession(subStep, stepTelemetry);
                }}
                class="cursor-pointer rounded border border-violet-500/40 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-200 transition hover:bg-violet-500/25"
              >
                Resume
              </button>
            {/if}
          </div>
        </div>
      </div>
    {/each}
  </div>
</div>
