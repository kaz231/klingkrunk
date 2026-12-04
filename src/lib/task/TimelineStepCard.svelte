<script module>
  import { STEP_STATUS } from "../stepStatus.js";

  const TIMELINE_NODE_CLASSES = Object.freeze({
    [STEP_STATUS.COMPLETED]: "border-status-success-border text-status-success",
    [STEP_STATUS.IN_PROGRESS]: "border-accent-primary/50 text-accent-hover",
    [STEP_STATUS.FAILED]: "border-status-danger-border text-status-danger",
  });

  const DEFAULT_TIMELINE_NODE_CLASSES =
    "border-border-default text-text-subtle";
</script>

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
  import { formatCostUsd, safeHttpUrl } from "../format.js";
  import {
    slackStatusLabel,
    statusLabel,
    stepStatusBadgeVariant,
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
    class="absolute top-3.5 left-0 flex size-ui-8 items-center justify-center rounded-ui-full border bg-surface-canvas {TIMELINE_NODE_CLASSES[
      step.status
    ] ?? DEFAULT_TIMELINE_NODE_CLASSES}"
    aria-hidden="true"
  >
    {#if step.status === STEP_STATUS.COMPLETED}
      <svg class="size-ui-4" viewBox="0 0 20 20" fill="currentColor">
        <path
          fill-rule="evenodd"
          d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
          clip-rule="evenodd"
        />
      </svg>
    {:else if step.status === STEP_STATUS.IN_PROGRESS}
      <svg class="size-ui-4 animate-spin" viewBox="0 0 24 24" fill="none">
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
    {:else if step.status === STEP_STATUS.FAILED}
      <svg class="size-ui-4" viewBox="0 0 20 20" fill="currentColor">
        <path
          d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
        />
      </svg>
    {:else if step.status === STEP_STATUS.SKIPPED}
      <span class="h-0.5 w-ui-3 rounded-ui-full bg-text-subtle"></span>
    {:else}
      <span class="size-ui-2 rounded-ui-full bg-border-strong"></span>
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
    class="group w-full cursor-pointer rounded-ui-xl border p-ui-4 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? 'border-accent-primary/50 bg-surface-base/90 ring-1 ring-accent-primary/30'
      : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-base/80'}"
  >
    <div class="flex flex-wrap items-center justify-between gap-ui-2">
      <div class="flex min-w-0 items-center gap-ui-2-5">
        <span class="text-ui-sm font-semibold text-text-strong">
          {step.title}
        </span>
        <Badge
          variant={stepStatusBadgeVariant(step.status)}
          size={BADGE_SIZE.SM}
          class="gap-ui-1-5"
        >
          {#if step.status === STEP_STATUS.IN_PROGRESS}
            <span class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
            ></span>
          {/if}
          {statusLabel(step.status)}
        </Badge>
      </div>

      <div class="flex items-center gap-ui-2-5">
        {#if step.step_key === "project_setup" && step.status !== STEP_STATUS.IN_PROGRESS && onRerunSetup}
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={(e) => {
              e.stopPropagation();
              onSelectStep?.(step);
              onRerunSetup();
            }}
            disabled={rerunningSetup}
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            {step.status === STEP_STATUS.PENDING
              ? "Run setup"
              : step.status === STEP_STATUS.FAILED
                ? "Retry"
                : "Re-run"}
          </Button>
        {:else if step.step_key.startsWith("workflow_step_") && step.status === STEP_STATUS.FAILED && onRetryWorkflow}
          <Button
            variant={BUTTON_VARIANT.DANGER}
            size={BUTTON_SIZE.SM}
            onclick={(e) => {
              e.stopPropagation();
              onSelectStep?.(step);
              onRetryWorkflow(step.step_key);
            }}
            disabled={rerunningSetup}
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            Retry from here
          </Button>
        {/if}

        {#if isReviewableStep(step) && onReviewStep}
          <Button
            variant={BUTTON_VARIANT.SUBTLE}
            size={BUTTON_SIZE.SM}
            onclick={(e) => {
              e.stopPropagation();
              onReviewStep(step);
            }}
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            Review
          </Button>
        {/if}

        {#if canResumeSession( step, stepTelemetry, { isArchived, worktreePath: task?.worktree_path, hasResumeHandler: Boolean(onResumeSession) } )}
          <Button
            variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
            size={BUTTON_SIZE.SM}
            onclick={(e) => {
              e.stopPropagation();
              onResumeSession(step, stepTelemetry);
            }}
            title={`Resume Claude Code session (${stepTelemetry.claude_session_id})`}
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            Claude Session
          </Button>
        {/if}

        {#if (stepTelemetry?.cost_usd ?? 0) > 0}
          <Badge
            variant={BADGE_VARIANT.SUCCESS}
            size={BADGE_SIZE.SM}
            class="font-ui-mono"
            title="Claude Code session cost"
          >
            {formatCostUsd(stepTelemetry.cost_usd)}
          </Badge>
        {/if}

        {#if step.status === STEP_STATUS.IN_PROGRESS && step.started_at}
          <time
            data-testid="step-time"
            datetime={step.started_at}
            title={`Started: ${formatExactDate(step.started_at)}`}
            class="text-ui-xs text-text-subtle"
          >
            {formatRelativeTime(step.started_at, now)}
          </time>
        {:else if (step.status === STEP_STATUS.COMPLETED || step.status === STEP_STATUS.FAILED) && step.started_at && step.completed_at}
          <time
            data-testid="step-time"
            datetime={step.completed_at}
            title={`Started: ${formatExactDate(step.started_at)}\nEnded: ${formatExactDate(step.completed_at)}`}
            class="font-ui-mono text-ui-xs text-text-subtle"
          >
            {formatDuration(step.started_at, step.completed_at)}
          </time>
        {/if}
      </div>
    </div>

    {#if stepTelemetry && (stepTelemetry.skills?.length > 0 || stepTelemetry.mcp_used)}
      {@const skills = stepTelemetry.skills ?? []}
      {@const skillsTooltip = formatSkillsTooltip(skills)}
      <div class="mt-ui-2-5 flex flex-wrap items-center gap-ui-1-5">
        {#if skills.length > 0}
          <Badge
            variant={BADGE_VARIANT.WARNING}
            size={BADGE_SIZE.XS}
            class="group/skills relative cursor-default gap-ui-1 rounded-ui-md px-ui-2 text-caption font-medium"
            title={skillsTooltip}
          >
            <span>
              {skills.length}
              {skills.length === 1 ? "skill" : "skills"} used
            </span>
            <span
              class="pointer-events-none absolute bottom-full left-0 z-20 mb-ui-1-5 hidden w-max max-w-xs rounded-ui-lg border border-border-default bg-surface-base px-ui-2-5 py-ui-2 text-left text-caption text-text-primary shadow-lg group-hover/skills:block"
              role="tooltip"
            >
              <span
                class="mb-ui-1 block text-2xs font-semibold tracking-wide text-text-muted uppercase"
              >
                Skills used
              </span>
              <ul class="space-y-0.5">
                {#each skills as skill, i (`${skill.name}-${skill.trigger}-${i}`)}
                  <li class="flex items-center gap-ui-1-5">
                    <span class="font-ui-mono text-status-warning-text">
                      {skill.name}
                    </span>
                    <span class="text-text-muted">
                      ({skill.trigger === "invoked"
                        ? "invoked"
                        : "auto"}{skill.failed ? ", failed" : ""})
                    </span>
                  </li>
                {/each}
              </ul>
            </span>
          </Badge>
        {/if}
        {#if stepTelemetry.mcp_used}
          <Badge
            variant={BADGE_VARIANT.HIGHLIGHT}
            size={BADGE_SIZE.XS}
            class="rounded-ui-md px-ui-2 text-caption font-medium"
            title="MCP tools were used in this session"
          >
            MCP used
          </Badge>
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

    <div class="mt-ui-2 flex items-center justify-between gap-ui-3 text-ui-xs">
      <p class="min-w-0 truncate font-ui-mono text-text-muted">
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
              class="text-accent-info-hover transition hover:text-accent-info-text hover:underline"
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
        class="shrink-0 text-caption font-medium text-accent-hover opacity-80 transition group-hover:opacity-100"
      >
        {isSelected ? "Viewing logs" : "View logs →"}
      </span>
    </div>
  </div>

  {#if notifyStep}
    {@const isNotifySelected = selectedStepKey === notifyStep.step_key}
    <div
      class="relative mt-ui-2 ml-ui-4 pl-ui-5 before:absolute before:top-0 before:bottom-ui-4 before:left-ui-1-5 before:w-px before:bg-border-subtle"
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
        class="group/notify flex w-full cursor-pointer flex-wrap items-center justify-between gap-ui-2 rounded-ui-lg border px-ui-3-5 py-ui-2-5 text-left transition focus-visible:ring-2 focus-visible:ring-accent-notify focus-visible:outline-none {isNotifySelected
          ? 'border-accent-notify/60 bg-surface-base/90 ring-1 ring-accent-notify/30'
          : 'border-accent-notify/25 bg-surface-subtle hover:border-accent-notify/45 hover:bg-surface-base/80'}"
      >
        <div class="flex min-w-0 items-center gap-ui-2">
          <Badge
            variant={BADGE_VARIANT.NOTIFY}
            size={BADGE_SIZE.XS}
            class="tracking-wide uppercase"
          >
            Slack
          </Badge>
          <span class="truncate text-ui-xs font-medium text-text-primary">
            {notifyStep.title}
          </span>
          <Badge
            variant={stepStatusBadgeVariant(notifyStep.status)}
            size={BADGE_SIZE.XS}
            class="gap-ui-1 rounded-ui-full px-ui-2 font-medium"
          >
            {#if notifyStep.status === STEP_STATUS.IN_PROGRESS}
              <span
                class="size-1.5 animate-pulse rounded-ui-full bg-accent-hover"
              ></span>
            {/if}
            {slackStatusLabel(notifyStep.status)}
          </Badge>
        </div>

        <div class="flex shrink-0 items-center gap-ui-2">
          {#if notifyStep.status !== STEP_STATUS.IN_PROGRESS && onRetrySlackNotification}
            <Button
              variant={notifyStep.status === STEP_STATUS.FAILED
                ? BUTTON_VARIANT.DANGER
                : BUTTON_VARIANT.SECONDARY}
              size={BUTTON_SIZE.SM}
              onclick={(e) => {
                e.stopPropagation();
                onRetrySlackNotification(notifyStep.step_key);
              }}
              class="rounded-ui-sm px-ui-2 py-0.5 text-caption"
            >
              Retry
            </Button>
          {/if}
          <span
            class="text-caption font-medium text-accent-notify-text opacity-80 transition group-hover/notify:opacity-100"
          >
            {isNotifySelected ? "Viewing message" : "View message →"}
          </span>
        </div>
      </div>
    </div>
  {/if}

  {#if reviewBranches.length > 0}
    <div data-testid="pr-review-branches" class="mt-ui-2 space-y-ui-3">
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
