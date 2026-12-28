<script module lang="ts">
  import { STEP_STATUS } from "../../stepStatus.js";

  const TIMELINE_NODE_CLASSES: Readonly<Record<string, string>> = Object.freeze(
    {
      [STEP_STATUS.COMPLETED]:
        "border-status-success-border text-status-success",
      [STEP_STATUS.IN_PROGRESS]: "border-accent-primary/50 text-accent-hover",
      [STEP_STATUS.FAILED]: "border-status-danger-border text-status-danger",
      [STEP_STATUS.INTERRUPTED]:
        "border-status-warning-border text-status-warning",
    },
  );

  const DEFAULT_TIMELINE_NODE_CLASSES =
    "border-border-default text-text-subtle";
</script>

<script lang="ts">
  import { Handle, Position } from "@xyflow/svelte";
  import {
    Alert,
    ALERT_SIZE,
    ALERT_VARIANT,
    AntigravityIcon,
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    BUTTON_SIZE,
    BUTTON_VARIANT,
    Button,
    ClaudeIcon,
    CodexIcon,
  } from "$lib/ui";
  import { formatStepRunId } from "$lib/features/approvals";
  import { CODING_AGENT } from "$lib/shared/utils/codingAgents.js";
  import {
    formatDuration,
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd, safeHttpUrl } from "$lib/shared/utils/format.js";
  import {
    isRetryableFailureStatus,
    statusLabel,
    stepStatusBadgeVariant,
  } from "../../stepStatus.js";
  import {
    canResumeSession,
    formatSkillsTooltip,
    getResumeSessionMeta,
    isRetryableWorkflowStepKey,
    isReviewableStep,
    STEP_TYPE_CREATE_PR,
    STEP_TYPE_ISSUE_UPDATE,
    STEP_TYPE_PR_REVIEW,
    type ResumableCodingAgent,
    type TimelineStepLike,
    type TimelineTelemetryLike,
  } from "../../timeline.js";
  import { TIMELINE_HANDLE } from "../../timelineGraph.js";
  import { formatPrStepTitle } from "./prSummaryStatus.js";
  import { getTimelineFlowContext } from "./timelineFlowContext.js";
  import {
    handleTimelineNodeKeydown,
    TIMELINE_SELECTED_NODE_CLASSES,
  } from "./timelineNodeSelection.js";
  import TimelinePrSummary from "./TimelinePrSummary.svelte";

  interface StepNodeData {
    step: TimelineStepLike;
    stepKey: string;
    nodeKey?: string;
    telemetry: TimelineTelemetryLike | null;
    iterationNumber?: number | null;
    loopGroupKey?: string | null;
    loopContainerId?: string | null;
    prEventStep?: TimelineStepLike | null;
    isWorktree: boolean;
    isPrStep: boolean;
  }

  const RESUME_AGENT_ICONS: Readonly<
    Record<ResumableCodingAgent, typeof ClaudeIcon>
  > = Object.freeze({
    [CODING_AGENT.CLAUDE]: ClaudeIcon,
    [CODING_AGENT.ANTIGRAVITY]: AntigravityIcon,
    [CODING_AGENT.CODEX]: CodexIcon,
  });

  let { data }: { data: StepNodeData } = $props();

  const ctx = getTimelineFlowContext();

  let step = $derived(data.step);
  let stepTelemetry = $derived(data.telemetry ?? null);
  let resumeMeta = $derived(
    getResumeSessionMeta(step, stepTelemetry?.claude_session_id),
  );
  let ResumeAgentIcon = $derived(
    RESUME_AGENT_ICONS[resumeMeta.agent] ?? ClaudeIcon,
  );
  let isSelected = $derived(ctx.selectedStepKey === step?.step_key);
  let isPrStep = $derived(step?.step_type === STEP_TYPE_CREATE_PR);
  let displayTitle = $derived(
    isPrStep ? formatPrStepTitle(step?.title) : step?.title,
  );
  let prUrl = $derived(ctx.task?.pr_url ?? safeHttpUrl(step?.subtitle));
  let stepRunId = $derived(formatStepRunId(ctx.task?.id, step?.step_key));
  let prEventStep = $derived(data.prEventStep ?? null);
  let canRetryStep = $derived(
    Boolean(
      !data.loopContainerId &&
      ctx.onRetryWorkflow &&
      isRetryableFailureStatus(step?.status) &&
      isRetryableWorkflowStepKey(step?.step_key),
    ),
  );
  let pendingApproval = $derived(
    step?.status === STEP_STATUS.IN_PROGRESS && stepRunId
      ? (ctx.pendingApprovalsByRunId?.[stepRunId]?.[0] ?? null)
      : null,
  );
</script>

<div
  class="relative w-full"
  data-testid="timeline-step"
  data-step-key={step.step_key}
  data-step-type={step.step_type}
  data-step-status={step.status}
  data-node-key={data.nodeKey ?? undefined}
  data-iteration={data.iterationNumber ?? undefined}
>
  <Handle
    type="target"
    position={Position.Top}
    id={TIMELINE_HANDLE.TOP}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />
  <Handle
    type="target"
    position={Position.Left}
    id={TIMELINE_HANDLE.LEFT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Bottom}
    id={TIMELINE_HANDLE.BOTTOM}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />
  <Handle
    type="source"
    position={Position.Right}
    id={TIMELINE_HANDLE.RIGHT}
    isConnectable={false}
    class="pointer-events-none size-ui-2 border-border-strong bg-surface-canvas"
  />

  <div
    role="button"
    tabindex="0"
    aria-pressed={isSelected}
    onclick={() => ctx.onSelectStep?.(step)}
    onkeydown={(e) =>
      handleTimelineNodeKeydown(e, () => ctx.onSelectStep?.(step))}
    class="w-full cursor-pointer rounded-ui-xl border p-ui-4 text-left transition focus-visible:ring-2 focus-visible:ring-focus-ring focus-visible:outline-none {isSelected
      ? TIMELINE_SELECTED_NODE_CLASSES
      : 'border-border-subtle bg-surface-subtle hover:border-border-default hover:bg-surface-base/80'}"
  >
    <div class="flex flex-wrap items-center justify-between gap-ui-2">
      <div class="flex min-w-0 items-center gap-ui-2-5">
        <span
          class="flex size-ui-7 shrink-0 items-center justify-center rounded-ui-full border bg-surface-canvas {TIMELINE_NODE_CLASSES[
            step.status ?? ''
          ] ?? DEFAULT_TIMELINE_NODE_CLASSES}"
          aria-hidden="true"
        >
          {#if step.status === STEP_STATUS.COMPLETED}
            <svg class="size-ui-3-5" viewBox="0 0 20 20" fill="currentColor">
              <path
                fill-rule="evenodd"
                d="M16.704 4.153a.75.75 0 0 1 .143 1.052l-8 10.5a.75.75 0 0 1-1.127.075l-4.5-4.5a.75.75 0 0 1 1.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 0 1 1.05-.143Z"
                clip-rule="evenodd"
              />
            </svg>
          {:else if step.status === STEP_STATUS.IN_PROGRESS}
            <svg
              class="size-ui-3-5 animate-spin"
              viewBox="0 0 24 24"
              fill="none"
            >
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
            <svg class="size-ui-3-5" viewBox="0 0 20 20" fill="currentColor">
              <path
                d="M6.28 5.22a.75.75 0 0 0-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 1 0 1.06 1.06L10 11.06l3.72 3.72a.75.75 0 1 0 1.06-1.06L11.06 10l3.72-3.72a.75.75 0 0 0-1.06-1.06L10 8.94 6.28 5.22Z"
              />
            </svg>
          {:else if step.status === STEP_STATUS.INTERRUPTED}
            <svg class="size-ui-3-5" viewBox="0 0 20 20" fill="currentColor">
              <path
                fill-rule="evenodd"
                d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 6a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 6Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
                clip-rule="evenodd"
              />
            </svg>
          {:else if step.status === STEP_STATUS.SKIPPED}
            <span class="h-0.5 w-ui-3 rounded-ui-full bg-text-subtle"></span>
          {:else}
            <span class="size-ui-2 rounded-ui-full bg-border-strong"></span>
          {/if}
        </span>

        <span class="text-ui-sm font-semibold text-text-strong">
          {displayTitle}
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
        {#if data.iterationNumber != null}
          <Badge
            data-testid="step-attempt-badge"
            variant={BADGE_VARIANT.NEUTRAL}
            size={BADGE_SIZE.XS}
            class="border border-border-default bg-surface-canvas font-ui-mono text-text-secondary"
          >
            Attempt {data.iterationNumber}
          </Badge>
        {/if}
      </div>

      <div class="flex items-center gap-ui-2-5">
        {#if step.step_key === "project_setup" && step.status !== STEP_STATUS.IN_PROGRESS && ctx.onRerunSetup}
          <Button
            variant={BUTTON_VARIANT.SECONDARY}
            size={BUTTON_SIZE.SM}
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onSelectStep?.(step);
              ctx.onRerunSetup?.();
            }}
            disabled={ctx.rerunningSetup}
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            {step.status === STEP_STATUS.PENDING
              ? "Run setup"
              : isRetryableFailureStatus(step.status)
                ? "Retry"
                : "Re-run"}
          </Button>
        {:else if canRetryStep}
          <Button
            variant={BUTTON_VARIANT.DANGER}
            size={BUTTON_SIZE.SM}
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onSelectStep?.(step);
              ctx.onRetryWorkflow?.(step.step_key);
            }}
            disabled={ctx.rerunningSetup}
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            Retry from here
          </Button>
        {/if}

        {#if prEventStep}
          <Button
            variant={BUTTON_VARIANT.SUBTLE}
            size={BUTTON_SIZE.SM}
            data-testid="step-pr-event-button"
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onSelectStep?.(prEventStep);
            }}
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            {prEventStep.step_type === STEP_TYPE_PR_REVIEW
              ? "Review details"
              : "Event details"}
          </Button>
        {/if}

        {#if isReviewableStep(step) && ctx.onReviewStep}
          <Button
            variant={BUTTON_VARIANT.SUBTLE}
            size={BUTTON_SIZE.SM}
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onReviewStep?.(step);
            }}
            class="px-ui-2-5 py-ui-1 text-caption"
          >
            Review
          </Button>
        {/if}

        {#if canResumeSession( step, stepTelemetry, { isArchived: ctx.isArchived, worktreePath: ctx.task?.worktree_path, hasResumeHandler: Boolean(ctx.onResumeSession) } )}
          <Button
            variant={BUTTON_VARIANT.HIGHLIGHT_SUBTLE}
            size={BUTTON_SIZE.ICON}
            onclick={(e: MouseEvent) => {
              e.stopPropagation();
              ctx.onResumeSession?.(step, stepTelemetry);
            }}
            aria-label={resumeMeta.label}
            title={resumeMeta.tooltip}
          >
            <ResumeAgentIcon class="size-ui-3-5" />
          </Button>
        {/if}

        {#if (stepTelemetry?.cost_usd ?? 0) > 0}
          <Badge
            variant={BADGE_VARIANT.SUCCESS}
            size={BADGE_SIZE.SM}
            class="font-ui-mono"
            title="Claude Code session cost"
          >
            {formatCostUsd(stepTelemetry?.cost_usd ?? 0)}
          </Badge>
        {/if}

        {#if step.status === STEP_STATUS.IN_PROGRESS && step.started_at}
          <time
            data-testid="step-time"
            datetime={step.started_at}
            title={`Started: ${formatExactDate(step.started_at)}`}
            class="text-ui-xs text-text-subtle"
          >
            {formatRelativeTime(step.started_at, ctx.now)}
          </time>
        {:else if (step.status === STEP_STATUS.COMPLETED || isRetryableFailureStatus(step.status)) && step.started_at && step.completed_at}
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

    {#if !isPrStep && stepTelemetry && ((stepTelemetry.skills?.length ?? 0) > 0 || stepTelemetry.mcp_used)}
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

    {#if isPrStep && prUrl}
      <TimelinePrSummary
        prDetails={ctx.prDetails}
        {prUrl}
        prLoading={ctx.prLoading}
        prError={ctx.prError}
        onRefreshPr={ctx.onRefreshPr}
      />
    {/if}

    {#if pendingApproval}
      <Alert
        variant={ALERT_VARIANT.WARNING}
        size={ALERT_SIZE.SM}
        data-testid="step-approval-notice"
        class="mt-ui-2-5 flex flex-wrap items-center justify-between gap-ui-2"
      >
        <div class="min-w-0 flex-1">
          <p class="font-semibold text-status-warning-text">
            Approval required: {pendingApproval.toolName}
          </p>
          <p class="truncate font-ui-mono text-caption text-text-muted">
            {pendingApproval.target}
          </p>
        </div>
        <Button
          variant={BUTTON_VARIANT.PRIMARY}
          size={BUTTON_SIZE.SM}
          data-testid="open-approval-dialog-btn"
          onclick={(e: MouseEvent) => {
            e.stopPropagation();
            ctx.onOpenApprovalDialog?.(pendingApproval);
          }}
        >
          Review approval
        </Button>
      </Alert>
    {/if}

    {#if !isPrStep || step.status === STEP_STATUS.INTERRUPTED}
      <p
        class="mt-ui-2 min-w-0 truncate font-ui-mono text-ui-xs {step.status ===
        STEP_STATUS.INTERRUPTED
          ? 'text-status-warning-text'
          : 'text-text-muted'}"
      >
        {#if step.step_key === "worktree_created"}
          {#if ctx.isArchived || !ctx.task?.worktree_path}
            {step.subtitle || "Worktree removed"}
          {:else}
            {step.subtitle ?? ctx.task.worktree_name} · {ctx.task.worktree_path}
          {/if}
        {:else}
          {step.subtitle ??
            (step.step_type === STEP_TYPE_ISSUE_UPDATE
              ? "Issue update"
              : "Script command")}
        {/if}
      </p>
    {/if}
  </div>
</div>
