<script>
  import {
    formatDuration,
    formatExactDate,
    formatRelativeTime,
  } from "../date.js";
  import { formatCostUsd, safeHttpUrl } from "../format.js";
  import {
    slackStatusLabel,
    statusBadgeClasses,
    statusLabel,
    timelineNodeClasses,
  } from "../stepStatus.js";
  import {
    canResumeSession,
    formatSkillsTooltip,
    isReviewableStep,
  } from "../timeline.js";
  import TimelinePrSummary from "./TimelinePrSummary.svelte";
  import TimelineReviewBranch from "./TimelineReviewBranch.svelte";

  let {
    task,
    step,
    stepTelemetry = null,
    telemetryByStep = {},
    notifyStep = null,
    reviewBranches = [],
    selectedStepKey = null,
    isArchived = false,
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
  } = $props();

  let isSelected = $derived(selectedStepKey === step.step_key);
</script>

<li
  class="relative pl-11"
  data-testid="timeline-step"
  data-step-key={step.step_key}
>
  <!-- Timeline node indicator -->
  <span
    class="absolute top-3.5 left-0 flex h-8 w-8 items-center justify-center rounded-full border bg-slate-950 {timelineNodeClasses(
      step.status,
    )}"
    aria-hidden="true"
  >
    {#if step.status === "completed"}
      <svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
        <path
          fill-rule="evenodd"
          d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
          clip-rule="evenodd"
        />
      </svg>
    {:else if step.status === "in_progress"}
      <svg class="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none">
        <circle
          class="opacity-25"
          cx="12"
          cy="12"
          r="10"
          stroke="currentColor"
          stroke-width="3"
        />
        <path
          class="opacity-90"
          fill="currentColor"
          d="M4 12a8 8 0 0 1 8-8V1C5.925 1 1 5.925 1 12h3Z"
        />
      </svg>
    {:else if step.status === "failed"}
      <svg class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
        <path
          d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
        />
      </svg>
    {:else if step.status === "skipped"}
      <span class="h-0.5 w-3 rounded-full bg-slate-500"></span>
    {:else}
      <span class="h-2 w-2 rounded-full bg-slate-600"></span>
    {/if}
  </span>

  <div
    role="button"
    tabindex="0"
    onclick={() => onSelectStep?.(step)}
    onkeydown={(e) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        onSelectStep?.(step);
      }
    }}
    class="group w-full cursor-pointer rounded-xl border p-4 text-left transition focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:outline-none {isSelected
      ? 'border-sky-500/50 bg-slate-900/90 ring-1 ring-sky-500/30'
      : 'border-slate-800 bg-slate-900/50 hover:border-slate-700 hover:bg-slate-900/80'}"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <div class="flex min-w-0 items-center gap-2.5">
        <span class="text-sm font-semibold text-white">{step.title}</span>
        <span
          class="inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium {statusBadgeClasses(
            step.status,
          )}"
        >
          {#if step.status === "in_progress"}
            <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400"
            ></span>
          {/if}
          {statusLabel(step.status)}
        </span>
      </div>

      <div class="flex items-center gap-2.5">
        {#if step.step_key === "project_setup" && step.status !== "in_progress" && onRerunSetup}
          <button
            type="button"
            onclick={(e) => {
              e.stopPropagation();
              onSelectStep?.(step);
              onRerunSetup();
            }}
            disabled={rerunningSetup}
            class="cursor-pointer rounded-md border border-slate-700/80 bg-slate-950/70 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-white disabled:cursor-not-allowed disabled:opacity-50"
          >
            {step.status === "pending"
              ? "Run setup"
              : step.status === "failed"
                ? "Retry"
                : "Re-run"}
          </button>
        {:else if step.step_key.startsWith("workflow_step_") && step.status === "failed" && onRetryWorkflow}
          <button
            type="button"
            onclick={(e) => {
              e.stopPropagation();
              onSelectStep?.(step);
              onRetryWorkflow(step.step_key);
            }}
            disabled={rerunningSetup}
            class="cursor-pointer rounded-md border border-rose-500/40 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Retry from here
          </button>
        {/if}

        {#if isReviewableStep(step) && onReviewStep}
          <button
            type="button"
            onclick={(e) => {
              e.stopPropagation();
              onReviewStep(step);
            }}
            class="cursor-pointer rounded-md border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-[11px] font-medium text-sky-200 transition hover:bg-sky-500/25"
          >
            Review
          </button>
        {/if}

        {#if canResumeSession( step, stepTelemetry, { isArchived, worktreePath: task?.worktree_path, hasResumeHandler: Boolean(onResumeSession) } )}
          <button
            type="button"
            onclick={(e) => {
              e.stopPropagation();
              onResumeSession(step, stepTelemetry);
            }}
            title={`Resume Claude Code session (${stepTelemetry.claude_session_id})`}
            class="cursor-pointer rounded-md border border-violet-500/40 bg-violet-500/15 px-2.5 py-1 text-[11px] font-medium text-violet-200 transition hover:bg-violet-500/25"
          >
            Claude Session
          </button>
        {/if}

        {#if (stepTelemetry?.cost_usd ?? 0) > 0}
          <span
            class="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] font-medium text-emerald-300"
            title="Claude Code session cost"
          >
            {formatCostUsd(stepTelemetry.cost_usd)}
          </span>
        {/if}

        {#if step.status === "in_progress" && step.started_at}
          <time
            data-testid="step-time"
            datetime={step.started_at}
            title={`Started: ${formatExactDate(step.started_at)}`}
            class="text-xs text-slate-500"
          >
            {formatRelativeTime(step.started_at, now)}
          </time>
        {:else if (step.status === "completed" || step.status === "failed") && step.started_at && step.completed_at}
          <time
            data-testid="step-time"
            datetime={step.completed_at}
            title={`Started: ${formatExactDate(step.started_at)}\nEnded: ${formatExactDate(step.completed_at)}`}
            class="font-mono text-xs text-slate-500"
          >
            {formatDuration(step.started_at, step.completed_at)}
          </time>
        {/if}
      </div>
    </div>

    {#if stepTelemetry && (stepTelemetry.skills?.length > 0 || stepTelemetry.mcp_used)}
      {@const skills = stepTelemetry.skills ?? []}
      {@const skillsTooltip = formatSkillsTooltip(skills)}
      <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
        {#if skills.length > 0}
          <span
            class="group/skills relative inline-flex cursor-default items-center gap-1 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300"
            title={skillsTooltip}
          >
            <span>
              {skills.length}
              {skills.length === 1 ? "skill" : "skills"} used
            </span>
            <span
              class="pointer-events-none absolute bottom-full left-0 z-20 mb-1.5 hidden w-max max-w-xs rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-left text-[11px] text-slate-200 shadow-lg group-hover/skills:block"
              role="tooltip"
            >
              <span
                class="mb-1 block text-[10px] font-semibold tracking-wide text-slate-400 uppercase"
              >
                Skills used
              </span>
              <ul class="space-y-0.5">
                {#each skills as skill, i (`${skill.name}-${skill.trigger}-${i}`)}
                  <li class="flex items-center gap-1.5">
                    <span class="font-mono text-amber-300">
                      {skill.name}
                    </span>
                    <span class="text-slate-400">
                      ({skill.trigger === "invoked"
                        ? "invoked"
                        : "auto"}{skill.failed ? ", failed" : ""})
                    </span>
                  </li>
                {/each}
              </ul>
            </span>
          </span>
        {/if}
        {#if stepTelemetry.mcp_used}
          <span
            class="inline-flex items-center rounded-md border border-violet-500/30 bg-violet-500/10 px-2 py-0.5 text-[11px] font-medium text-violet-300"
            title="MCP tools were used in this session"
          >
            MCP used
          </span>
        {/if}
      </div>
    {/if}

    {#if step.step_type === "create_pull_request" && task?.pr_url}
      <TimelinePrSummary
        {prDetails}
        {prLoading}
        {prError}
        {onOpenPrDetails}
        {onRefreshPr}
      />
    {/if}

    <div class="mt-2 flex items-center justify-between gap-3 text-xs">
      <p class="min-w-0 truncate font-mono text-slate-400">
        {#if step.step_key === "worktree_created"}
          {#if isArchived || !task?.worktree_path}
            {step.subtitle || "Worktree removed"}
          {:else}
            {step.subtitle ?? task.worktree_name} · {task.worktree_path}
          {/if}
        {:else if step.step_type === "create_pull_request"}
          {@const prSubtitleUrl = safeHttpUrl(step.subtitle)}
          {#if prSubtitleUrl}
            <a
              href={prSubtitleUrl}
              target="_blank"
              rel="noopener noreferrer"
              onclick={(e) => e.stopPropagation()}
              title={prSubtitleUrl}
              class="text-teal-400 transition hover:text-teal-300 hover:underline"
            >
              {prSubtitleUrl}
            </a>
          {:else}
            {step.subtitle ?? "Script command"}
          {/if}
        {:else}
          {step.subtitle ?? "Script command"}
        {/if}
      </p>
      <span
        class="shrink-0 text-[11px] font-medium text-sky-400 opacity-80 transition group-hover:opacity-100"
      >
        {isSelected ? "Viewing logs" : "View logs →"}
      </span>
    </div>
  </div>

  {#if notifyStep}
    {@const isNotifySelected = selectedStepKey === notifyStep.step_key}
    <div
      class="relative mt-2 ml-4 pl-5 before:absolute before:top-0 before:bottom-4 before:left-1.5 before:w-px before:bg-slate-800"
    >
      <div
        role="button"
        tabindex="0"
        onclick={() => onSelectStep?.(notifyStep)}
        onkeydown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            onSelectStep?.(notifyStep);
          }
        }}
        class="group/notify flex w-full cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg border px-3.5 py-2.5 text-left transition focus-visible:ring-2 focus-visible:ring-fuchsia-500 focus-visible:outline-none {isNotifySelected
          ? 'border-fuchsia-500/60 bg-slate-900/90 ring-1 ring-fuchsia-500/30'
          : 'border-fuchsia-500/25 bg-slate-900/50 hover:border-fuchsia-500/45 hover:bg-slate-900/80'}"
      >
        <div class="flex min-w-0 items-center gap-2">
          <span
            class="rounded border border-fuchsia-500/35 bg-fuchsia-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-fuchsia-300 uppercase"
          >
            Slack
          </span>
          <span class="truncate text-xs font-medium text-slate-200">
            {notifyStep.title}
          </span>
          <span
            class="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium {statusBadgeClasses(
              notifyStep.status,
            )}"
          >
            {#if notifyStep.status === "in_progress"}
              <span class="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400"
              ></span>
            {/if}
            {slackStatusLabel(notifyStep.status)}
          </span>
        </div>

        <div class="flex shrink-0 items-center gap-2">
          {#if notifyStep.status !== "in_progress" && onRetrySlackNotification}
            <button
              type="button"
              onclick={(e) => {
                e.stopPropagation();
                onRetrySlackNotification(notifyStep.step_key);
              }}
              class="cursor-pointer rounded border px-2 py-0.5 text-[11px] font-medium transition {notifyStep.status ===
              'failed'
                ? 'border-rose-500/40 bg-rose-500/10 text-rose-200 hover:bg-rose-500/20'
                : 'border-slate-700 bg-slate-950/70 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'}"
            >
              Retry
            </button>
          {/if}
          <span
            class="text-[11px] font-medium text-fuchsia-300 opacity-80 transition group-hover/notify:opacity-100"
          >
            {isNotifySelected ? "Viewing message" : "View message →"}
          </span>
        </div>
      </div>
    </div>
  {/if}

  {#if reviewBranches.length > 0}
    <div data-testid="pr-review-branches" class="mt-2 space-y-3">
      {#each reviewBranches as branch (branch.reviewId)}
        <TimelineReviewBranch
          {task}
          {branch}
          {telemetryByStep}
          {selectedStepKey}
          {isArchived}
          {now}
          {rerunningSetup}
          {onSelectStep}
          {onReviewStep}
          {onResumeSession}
          {onRetryWorkflow}
        />
      {/each}
    </div>
  {/if}
</li>
