<script>
  import { BADGE_SIZE, BADGE_VARIANT, Badge } from "$lib/ui";
  import { formatExactDate, formatRelativeTime } from "./date.js";
  import { formatCostUsd } from "./format.js";
  import TimelineArchiveStep from "./task/TimelineArchiveStep.svelte";
  import TimelineStepCard from "./task/TimelineStepCard.svelte";
  import { deriveTimelineModel } from "./timeline.js";

  let {
    task,
    steps = [],
    telemetryByStep = {},
    selectedStepKey = null,
    now = Date.now(),
    rerunningSetup = false,
    prDetails = null,
    prLoading = false,
    prError = null,
    onSelectStep,
    onReviewStep,
    onResumeSession,
    onRerunSetup,
    onRetryWorkflow,
    onRetrySlackNotification,
    onOpenPrDetails,
    onRefreshPr,
    archiving = false,
    onArchiveAndRemoveWorktree,
  } = $props();

  let model = $derived(
    deriveTimelineModel({
      task,
      steps,
      telemetryByStep,
      prDetails,
    }),
  );
</script>

<section class="mx-auto {model.hasReviewBranches ? 'max-w-5xl' : 'max-w-3xl'}">
  <div class="mb-ui-5 flex items-center justify-between gap-ui-3">
    <div>
      <h2 class="text-ui-sm font-semibold text-text-strong">
        Execution Timeline
      </h2>
      <p class="mt-0.5 text-ui-xs text-text-muted">
        Click any step to inspect its log stream in the right sidebar.
      </p>
    </div>
    <div class="flex flex-wrap items-center justify-end gap-ui-2">
      {#if model.workflowDuration && model.workflowCompletedAt}
        <Badge
          variant={BADGE_VARIANT.NEUTRAL}
          size={BADGE_SIZE.SM}
          class="gap-ui-1-5 border border-border-default/80 bg-surface-base px-ui-3 py-ui-1 text-ui-xs text-text-secondary"
          title={`Started: ${formatExactDate(model.workflowStartedAt)}\nCompleted: ${formatExactDate(model.workflowCompletedAt)}`}
        >
          <span class="text-text-muted">Duration</span>
          <span class="font-ui-mono font-semibold text-text-strong">
            {model.workflowDuration}
          </span>
          <span class="text-text-subtle">·</span>
          <span class="text-text-muted">
            {model.hasWorkflowFailed ? "Failed" : "Completed"}
            {formatRelativeTime(model.workflowCompletedAt, now)}
          </span>
        </Badge>
      {:else if model.isWorkflowInProgress && model.workflowStartedAt}
        <Badge
          variant={BADGE_VARIANT.ACCENT}
          size={BADGE_SIZE.SM}
          class="gap-ui-1-5 border border-accent-border px-ui-3 py-ui-1 text-ui-xs"
          title={`Started: ${formatExactDate(model.workflowStartedAt)}`}
        >
          <span class="text-accent-hover/80">Started</span>
          <span>{formatRelativeTime(model.workflowStartedAt, now)}</span>
        </Badge>
      {/if}

      {#if model.totalWorkflowCost > 0}
        <Badge
          variant={BADGE_VARIANT.SUCCESS}
          size={BADGE_SIZE.SM}
          class="gap-ui-1-5 px-ui-3 py-ui-1 text-ui-xs"
          title="Combined API cost for all Claude Code sessions in this workflow"
        >
          <span class="text-status-success-hover/80">Workflow cost</span>
          <span class="font-ui-mono font-semibold">
            {formatCostUsd(model.totalWorkflowCost)}
          </span>
        </Badge>
      {/if}
    </div>
  </div>

  <ol
    class="relative space-y-ui-5 before:absolute before:inset-y-ui-4 before:left-ui-4 before:w-px before:bg-border-subtle"
  >
    {#each model.timelineSteps as step (step.step_key)}
      <TimelineStepCard
        {task}
        {step}
        stepTelemetry={telemetryByStep[step.step_key] ?? null}
        {telemetryByStep}
        notifyStep={model.slackNotifyByParent[step.step_key] ?? null}
        reviewBranches={model.reviewBranchesByParent[step.step_key] ?? []}
        {selectedStepKey}
        isArchived={model.isArchived}
        {now}
        {rerunningSetup}
        {prDetails}
        {prLoading}
        {prError}
        {onSelectStep}
        {onReviewStep}
        {onResumeSession}
        {onRerunSetup}
        {onRetryWorkflow}
        {onRetrySlackNotification}
        {onOpenPrDetails}
        {onRefreshPr}
      />
    {/each}

    {#if model.showFinalArchiveStep}
      <TimelineArchiveStep
        {task}
        isArchived={model.isArchived}
        {now}
        {archiving}
        {onArchiveAndRemoveWorktree}
      />
    {/if}
  </ol>
</section>
