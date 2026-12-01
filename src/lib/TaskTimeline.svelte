<script>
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
  <div class="mb-5 flex items-center justify-between gap-3">
    <div>
      <h2 class="text-sm font-semibold text-white">Execution Timeline</h2>
      <p class="mt-0.5 text-xs text-slate-400">
        Click any step to inspect its log stream in the right sidebar.
      </p>
    </div>
    <div class="flex flex-wrap items-center justify-end gap-2">
      {#if model.workflowDuration && model.workflowCompletedAt}
        <div
          class="inline-flex items-center gap-1.5 rounded-full border border-slate-700/80 bg-slate-900 px-3 py-1 text-xs font-medium text-slate-300"
          title={`Started: ${formatExactDate(model.workflowStartedAt)}\nCompleted: ${formatExactDate(model.workflowCompletedAt)}`}
        >
          <span class="text-slate-400">Duration</span>
          <span class="font-mono font-semibold text-white">
            {model.workflowDuration}
          </span>
          <span class="text-slate-600">·</span>
          <span class="text-slate-400">
            {model.hasWorkflowFailed ? "Failed" : "Completed"}
            {formatRelativeTime(model.workflowCompletedAt, now)}
          </span>
        </div>
      {:else if model.isWorkflowInProgress && model.workflowStartedAt}
        <div
          class="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-3 py-1 text-xs font-medium text-sky-300"
          title={`Started: ${formatExactDate(model.workflowStartedAt)}`}
        >
          <span class="text-sky-400/80">Started</span>
          <span>{formatRelativeTime(model.workflowStartedAt, now)}</span>
        </div>
      {/if}

      {#if model.totalWorkflowCost > 0}
        <div
          class="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-300"
          title="Combined API cost for all Claude Code sessions in this workflow"
        >
          <span class="text-emerald-400/80">Workflow cost</span>
          <span class="font-mono font-semibold">
            {formatCostUsd(model.totalWorkflowCost)}
          </span>
        </div>
      {/if}
    </div>
  </div>

  <ol
    class="relative space-y-5 before:absolute before:top-4 before:bottom-4 before:left-4 before:w-px before:bg-slate-800"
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
