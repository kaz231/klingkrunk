<script lang="ts">
  import {
    Background,
    BackgroundVariant,
    Controls,
    SmoothStepEdge,
    SvelteFlow,
    type Edge,
    type EdgeTypes,
    type Node,
    type NodeTypes,
  } from "@xyflow/svelte";
  import "@xyflow/svelte/dist/style.css";
  import type { AgentApprovalEvent } from "$lib/features/approvals";
  import { BADGE_SIZE, BADGE_VARIANT, Badge, FlowAutoFit } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import AgentApprovalDialog, {
    type AgentApprovalResolvePayload,
  } from "./timeline/AgentApprovalDialog.svelte";
  import TimelineArchiveStep from "./timeline/TimelineArchiveStep.svelte";
  import TimelineConflictEntryNode from "./timeline/TimelineConflictEntryNode.svelte";
  import TimelineIssueUpdateNode from "./timeline/TimelineIssueUpdateNode.svelte";
  import {
    setTimelineFlowContext,
    type ManualSubWorkflowDialogTarget,
  } from "./timeline/timelineFlowContext.js";
  import TimelineFailureEntryNode from "./timeline/TimelineFailureEntryNode.svelte";
  import TimelineManualEntryNode from "./timeline/TimelineManualEntryNode.svelte";
  import TimelineManualTriggerNode from "./timeline/TimelineManualTriggerNode.svelte";
  import TimelineMergedEntryNode from "./timeline/TimelineMergedEntryNode.svelte";
  import TimelineActionFailureEntryNode from "./timeline/TimelineActionFailureEntryNode.svelte";
  import TimelineReviewEntryNode from "./timeline/TimelineReviewEntryNode.svelte";
  import TimelineReviewStepNode from "./timeline/TimelineReviewStepNode.svelte";
  import TimelineSlackNode from "./timeline/TimelineSlackNode.svelte";
  import TimelineStartNode from "./timeline/TimelineStartNode.svelte";
  import TimelineStepCard from "./timeline/TimelineStepCard.svelte";
  import TriggerManualSubWorkflowDialog, {
    type ManualSubWorkflowSubmitPayload,
  } from "./timeline/TriggerManualSubWorkflowDialog.svelte";
  import type { TimelineStepLike, TimelineTelemetryLike } from "../timeline.js";
  import {
    buildTimelineGraph,
    TIMELINE_EDGE_TYPE,
    TIMELINE_FLOW_LAYOUT,
    TIMELINE_NODE_TYPE,
  } from "../timelineGraph.js";
  import type { PullRequestDetails, Task, TaskStep } from "../types.js";

  const NODE_TYPES: NodeTypes = {
    [TIMELINE_NODE_TYPE.START]: TimelineStartNode,
    [TIMELINE_NODE_TYPE.STEP]: TimelineStepCard,
    [TIMELINE_NODE_TYPE.SLACK_NOTIFICATION]: TimelineSlackNode,
    [TIMELINE_NODE_TYPE.ISSUE_UPDATE]: TimelineIssueUpdateNode,
    [TIMELINE_NODE_TYPE.REVIEW_ENTRY]: TimelineReviewEntryNode,
    [TIMELINE_NODE_TYPE.REVIEW_STEP]: TimelineReviewStepNode,
    [TIMELINE_NODE_TYPE.CONFLICT_ENTRY]: TimelineConflictEntryNode,
    [TIMELINE_NODE_TYPE.MERGED_ENTRY]: TimelineMergedEntryNode,
    [TIMELINE_NODE_TYPE.ACTION_FAILURE_ENTRY]: TimelineActionFailureEntryNode,
    [TIMELINE_NODE_TYPE.MANUAL_TRIGGER]: TimelineManualTriggerNode,
    [TIMELINE_NODE_TYPE.MANUAL_ENTRY]: TimelineManualEntryNode,
    [TIMELINE_NODE_TYPE.FAILURE_ENTRY]: TimelineFailureEntryNode,
    [TIMELINE_NODE_TYPE.ARCHIVE]: TimelineArchiveStep,
  } as unknown as NodeTypes;

  const EDGE_TYPES: EdgeTypes = {
    [TIMELINE_EDGE_TYPE.SEQUENCE]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.NOTIFICATION]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.REVIEW_BRANCH]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.REVIEW_SEQUENCE]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.CONFLICT_BRANCH]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.CONFLICT_SEQUENCE]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.MERGED_BRANCH]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.MERGED_SEQUENCE]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.ACTION_FAILURE_BRANCH]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.ACTION_FAILURE_SEQUENCE]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.MANUAL_TRIGGER]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.MANUAL_BRANCH]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.MANUAL_SEQUENCE]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.FAILURE_BRANCH]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.FAILURE_SEQUENCE]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.ARCHIVE]: SmoothStepEdge,
  } as unknown as EdgeTypes;

  const FIT_VIEW_OPTIONS = {
    padding: 0.16,
    maxZoom: 1,
  };

  interface TriggerManualSubWorkflowPayload extends ManualSubWorkflowSubmitPayload {
    stepKey: string;
  }

  interface TaskTimelineProps {
    task?: Task | null;
    steps?: TimelineStepLike[];
    telemetryByStep?: Record<string, TimelineTelemetryLike>;
    pendingApprovalsByRunId?: Record<string, AgentApprovalEvent[]>;
    selectedStepKey?: string | null;
    isTaskSelected?: boolean;
    now?: number;
    rerunningSetup?: boolean;
    prDetails?: PullRequestDetails | null;
    prLoading?: boolean;
    prError?: string | null;
    onSelectTask?: (task: Task | null | undefined) => void;
    onSelectStep?: (step: TaskStep | TimelineStepLike) => void;
    onReviewStep?: (step: TaskStep | TimelineStepLike) => void;
    onResumeSession?: (
      step: TaskStep | TimelineStepLike,
      telemetry: TimelineTelemetryLike | null | undefined,
    ) => void;
    onRerunSetup?: () => void;
    onRetryWorkflow?: (stepKey?: string | null) => void;
    onRetrySlackNotification?: (stepKey: string) => void;
    onRetryIssueUpdate?: (stepKey: string) => void;
    onTriggerManualSubWorkflow?: (
      payload: TriggerManualSubWorkflowPayload,
    ) => Promise<void> | void;
    onResolveApproval?: (
      requestId: string,
      decision: AgentApprovalResolvePayload["decision"],
      feedback: string | null,
    ) => Promise<void> | void;
    onRefreshPr?: () => void;
    archiving?: boolean;
    onArchiveAndRemoveWorktree?: () => void;
  }

  let {
    task = null,
    steps = [],
    telemetryByStep = {},
    pendingApprovalsByRunId = {},
    selectedStepKey = null,
    isTaskSelected = false,
    now = Date.now(),
    rerunningSetup = false,
    prDetails = null,
    prLoading = false,
    prError = null,
    onSelectTask,
    onSelectStep,
    onReviewStep,
    onResumeSession,
    onRerunSetup,
    onRetryWorkflow,
    onRetrySlackNotification,
    onRetryIssueUpdate,
    onTriggerManualSubWorkflow,
    onResolveApproval,
    onRefreshPr,
    archiving = false,
    onArchiveAndRemoveWorktree,
  }: TaskTimelineProps = $props();

  let manualDialogTarget = $state<ManualSubWorkflowDialogTarget | null>(null);
  let manualSubmitting = $state(false);
  let manualSubmitError = $state("");

  let activeApprovalDialog = $state<AgentApprovalEvent | null>(null);
  let approvalSubmitting = $state(false);
  let approvalSubmitError = $state("");

  $effect(() => {
    if (!activeApprovalDialog) return;
    const stillPending = Object.values(pendingApprovalsByRunId).some((list) =>
      list.some((item) => item.requestId === activeApprovalDialog?.requestId),
    );
    if (!stillPending && !approvalSubmitting) {
      activeApprovalDialog = null;
      approvalSubmitError = "";
    }
  });

  async function handleResolveApproval({
    requestId,
    decision,
    feedback,
  }: AgentApprovalResolvePayload) {
    if (!onResolveApproval || approvalSubmitting) return;
    approvalSubmitting = true;
    approvalSubmitError = "";
    try {
      await onResolveApproval(requestId, decision, feedback);
      activeApprovalDialog = null;
    } catch (err) {
      approvalSubmitError = String(err);
    } finally {
      approvalSubmitting = false;
    }
  }

  async function handleSubmitManualSubWorkflow({
    subWorkflowId,
    prompt,
  }: ManualSubWorkflowSubmitPayload) {
    if (!manualDialogTarget || !onTriggerManualSubWorkflow || manualSubmitting)
      return;
    manualSubmitting = true;
    manualSubmitError = "";
    try {
      await onTriggerManualSubWorkflow({
        stepKey: manualDialogTarget.stepKey,
        subWorkflowId,
        prompt,
      });
      manualDialogTarget = null;
    } catch (err) {
      manualSubmitError = String(err);
    } finally {
      manualSubmitting = false;
    }
  }

  let graph = $derived(
    buildTimelineGraph({
      task,
      steps,
      telemetryByStep,
      prDetails,
      layout: TIMELINE_FLOW_LAYOUT,
    }),
  );

  let model = $derived(graph.model);

  let canvasEl = $state<HTMLElement | null>(null);
  let flowNodes = $state.raw<Node[]>([]);
  let flowEdges = $state.raw<Edge[]>([]);
  let nodeIdsKey = $derived(flowNodes.map((node) => node.id).join("|"));

  $effect.pre(() => {
    flowNodes = graph.nodes.map(({ height, ...node }) => ({
      ...node,
      initialHeight: height,
    })) as unknown as Node[];
    flowEdges = graph.edges as unknown as Edge[];
  });

  setTimelineFlowContext({
    get task() {
      return task;
    },
    get selectedStepKey() {
      return selectedStepKey;
    },
    get isTaskSelected() {
      return isTaskSelected;
    },
    get isArchived() {
      return model.isArchived;
    },
    get now() {
      return now;
    },
    get rerunningSetup() {
      return rerunningSetup;
    },
    get prDetails() {
      return prDetails;
    },
    get prLoading() {
      return prLoading;
    },
    get prError() {
      return prError;
    },
    get archiving() {
      return archiving;
    },
    get onSelectTask() {
      return onSelectTask;
    },
    get onSelectStep() {
      return onSelectStep;
    },
    get onReviewStep() {
      return onReviewStep;
    },
    get onResumeSession() {
      return onResumeSession;
    },
    get onRerunSetup() {
      return onRerunSetup;
    },
    get onRetryWorkflow() {
      return onRetryWorkflow;
    },
    get onRetrySlackNotification() {
      return onRetrySlackNotification;
    },
    get onRetryIssueUpdate() {
      return onRetryIssueUpdate;
    },
    get onOpenManualSubWorkflowDialog() {
      return onTriggerManualSubWorkflow
        ? (target: ManualSubWorkflowDialogTarget) => {
            manualSubmitError = "";
            manualDialogTarget = target;
          }
        : undefined;
    },
    get onRefreshPr() {
      return onRefreshPr;
    },
    get onArchiveAndRemoveWorktree() {
      return onArchiveAndRemoveWorktree;
    },
    get pendingApprovalsByRunId() {
      return pendingApprovalsByRunId;
    },
    get onOpenApprovalDialog() {
      return (approval: AgentApprovalEvent) => {
        approvalSubmitError = "";
        activeApprovalDialog = approval;
      };
    },
  });
</script>

<section class="flex min-h-0 flex-1 flex-col">
  <div
    class="flex shrink-0 flex-wrap items-center justify-between gap-ui-3 border-b border-border-subtle px-ui-6 py-ui-4"
  >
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

  <div
    bind:this={canvasEl}
    data-testid="timeline-flow-canvas"
    class="relative min-h-0 flex-1 bg-surface-canvas"
  >
    {#key task?.id}
      <SvelteFlow
        bind:nodes={flowNodes}
        bind:edges={flowEdges}
        nodeTypes={NODE_TYPES}
        edgeTypes={EDGE_TYPES}
        fitView
        fitViewOptions={FIT_VIEW_OPTIONS}
        minZoom={0.1}
        maxZoom={1.75}
        nodesDraggable={false}
        nodesConnectable={false}
        elementsSelectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        panActivationKey={[]}
        deleteKey={[]}
        defaultMarkerColor={undefined}
        forceColorMode="dark"
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1.5} />
        <Controls
          position="bottom-left"
          showLock={false}
          fitViewOptions={FIT_VIEW_OPTIONS}
        />
        <FlowAutoFit
          containerEl={canvasEl}
          {nodeIdsKey}
          fitViewOptions={FIT_VIEW_OPTIONS}
        />
      </SvelteFlow>
    {/key}
  </div>

  <TriggerManualSubWorkflowDialog
    open={Boolean(manualDialogTarget)}
    manualSubWorkflows={manualDialogTarget?.manualSubWorkflows ?? []}
    submitting={manualSubmitting}
    submitError={manualSubmitError}
    onClose={() => {
      if (!manualSubmitting) {
        manualDialogTarget = null;
        manualSubmitError = "";
      }
    }}
    onSubmit={handleSubmitManualSubWorkflow}
  />

  <AgentApprovalDialog
    open={Boolean(activeApprovalDialog)}
    approval={activeApprovalDialog}
    submitting={approvalSubmitting}
    submitError={approvalSubmitError}
    onClose={() => {
      if (!approvalSubmitting) {
        activeApprovalDialog = null;
        approvalSubmitError = "";
      }
    }}
    onResolve={handleResolveApproval}
  />
</section>

<style>
  [data-testid="timeline-flow-canvas"] :global(.svelte-flow) {
    --xy-background-color: var(--ui-surface-canvas);
    --xy-background-pattern-color: var(--ui-border-default);
    --xy-edge-stroke: var(--ui-border-strong);
    --xy-edge-stroke-width: 1.5;
    --xy-node-border: none;
    --xy-node-background-color: transparent;
    --xy-node-boxshadow-hover: none;
    --xy-node-boxshadow-selected: none;
    --xy-controls-button-background-color: var(--ui-surface-base);
    --xy-controls-button-background-color-hover: var(--ui-surface-elevated);
    --xy-controls-button-color: var(--ui-text-secondary);
    --xy-controls-button-color-hover: var(--ui-text-strong);
    --xy-controls-button-border-color: var(--ui-border-default);
  }

  [data-testid="timeline-flow-canvas"] :global(.svelte-flow__controls) {
    border: 1px solid var(--ui-border-default);
    border-radius: var(--ui-radius-lg);
    overflow: hidden;
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--notification) {
    --xy-edge-stroke: var(--ui-accent-notify-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--review_branch),
  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--review_sequence) {
    --xy-edge-stroke: var(--ui-accent-info-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--failure_branch),
  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--failure_sequence),
  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--action_failure_branch),
  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--action_failure_sequence) {
    --xy-edge-stroke: var(--ui-status-danger-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--conflict_branch),
  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--conflict_sequence) {
    --xy-edge-stroke: var(--ui-status-warning-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--merged_branch),
  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--merged_sequence) {
    --xy-edge-stroke: var(--ui-status-success-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--archive) {
    --xy-edge-stroke: var(--ui-accent-secondary-border);
  }
</style>
