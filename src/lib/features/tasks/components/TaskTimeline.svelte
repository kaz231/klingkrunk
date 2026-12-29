<script lang="ts">
  import { untrack } from "svelte";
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
  import {
    BADGE_SIZE,
    BADGE_VARIANT,
    Badge,
    createFlowHoverState,
    FlowAutoFit,
    isFlowEdgeHovered,
  } from "$lib/ui";
  import {
    formatExactDate,
    formatRelativeTime,
  } from "$lib/shared/utils/date.js";
  import { formatCostUsd } from "$lib/shared/utils/format.js";
  import AgentApprovalDialog, {
    type AgentApprovalResolvePayload,
  } from "./timeline/AgentApprovalDialog.svelte";
  import TimelineArchiveStep from "./timeline/TimelineArchiveStep.svelte";
  import TimelineEndNode from "./timeline/TimelineEndNode.svelte";
  import TimelineEventEdge from "./timeline/TimelineEventEdge.svelte";
  import TimelineIssueUpdateNode from "./timeline/TimelineIssueUpdateNode.svelte";
  import { setTimelineFlowContext } from "./timeline/timelineFlowContext.js";
  import TimelineLoopGroupNode from "./timeline/TimelineLoopGroupNode.svelte";
  import TimelineSlackNode from "./timeline/TimelineSlackNode.svelte";
  import TimelineStartNode from "./timeline/TimelineStartNode.svelte";
  import TimelineStepCard from "./timeline/TimelineStepCard.svelte";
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
    [TIMELINE_NODE_TYPE.LOOP_GROUP]: TimelineLoopGroupNode,
    [TIMELINE_NODE_TYPE.END]: TimelineEndNode,
    [TIMELINE_NODE_TYPE.ARCHIVE]: TimelineArchiveStep,
  } as unknown as NodeTypes;

  const EDGE_TYPES: EdgeTypes = {
    [TIMELINE_EDGE_TYPE.SEQUENCE]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.EVENT]: TimelineEventEdge,
    [TIMELINE_EDGE_TYPE.NOTIFICATION]: SmoothStepEdge,
    [TIMELINE_EDGE_TYPE.ARCHIVE]: SmoothStepEdge,
  } as unknown as EdgeTypes;

  const FIT_VIEW_OPTIONS = {
    padding: 0.16,
    maxZoom: 1,
  };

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
    onResolveApproval,
    onRefreshPr,
    archiving = false,
    onArchiveAndRemoveWorktree,
  }: TaskTimelineProps = $props();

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

  const hoverState = createFlowHoverState();
  let canvasEl = $state<HTMLElement | null>(null);
  let flowNodes = $state.raw<Node[]>([]);
  let flowEdges = $state.raw<Edge[]>([]);
  let nodeIdsKey = $derived(flowNodes.map((node) => node.id).join("|"));

  $effect.pre(() => {
    void task?.id;
    untrack(() => hoverState.clear());
  });

  $effect.pre(() => {
    flowNodes = graph.nodes.map(({ height, ...node }) =>
      node.type === TIMELINE_NODE_TYPE.LOOP_GROUP
        ? { ...node, height, initialHeight: height }
        : { ...node, initialHeight: height },
    ) as unknown as Node[];
  });

  $effect.pre(() => {
    const hoveredNodeIds = hoverState.hoveredNodeIds;
    const hoveredEdgeIds = hoverState.hoveredEdgeIds;
    flowEdges = graph.edges.map((edge) => {
      const isHovered = isFlowEdgeHovered({
        edgeId: edge.id,
        sourceId: edge.source,
        targetId: edge.target,
        hoveredNodeIds,
        hoveredEdgeIds,
      });
      if (!isHovered) return edge as unknown as Edge;
      return {
        ...(edge as unknown as Edge),
        zIndex: 1,
        class: `${edge.class ?? ""} timeline-edge--highlighted`.trim(),
      };
    });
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
    get hoveredNodeIds() {
      return hoverState.hoveredNodeIds;
    },
    get hoveredEdgeIds() {
      return hoverState.hoveredEdgeIds;
    },
    onEdgeLabelPointerEnter(edgeId: string) {
      hoverState.enterEdgeLabel(edgeId);
    },
    onEdgeLabelPointerLeave(edgeId: string) {
      hoverState.leaveEdgeLabel(edgeId);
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
        onnodepointerenter={({ node }) => hoverState.enterNode(node.id)}
        onnodepointerleave={({ node }) => hoverState.leaveNode(node.id)}
        onedgepointerenter={({ edge }) => hoverState.enterEdgePath(edge.id)}
        onedgepointerleave={({ edge }) => hoverState.leaveEdgePath(edge.id)}
        onpointerleave={() => hoverState.clear()}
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

  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--event-code_review_assigned),
  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--event-code_modified) {
    --xy-edge-stroke: var(--ui-accent-info-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--event-failed),
  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--event-pr_action_failed) {
    --xy-edge-stroke: var(--ui-status-danger-border);
  }

  [data-testid="timeline-flow-canvas"]
    :global(.timeline-edge--event-pr_conflict) {
    --xy-edge-stroke: var(--ui-status-warning-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--event-completed),
  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--event-merged) {
    --xy-edge-stroke: var(--ui-status-success-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--archive) {
    --xy-edge-stroke: var(--ui-accent-secondary-border);
  }

  [data-testid="timeline-flow-canvas"] :global(.timeline-edge--highlighted) {
    --xy-edge-stroke: var(--ui-accent-primary);
    --xy-edge-stroke-width: 2.5;
  }

  [data-testid="timeline-flow-canvas"] :global(.svelte-flow__edge-labels) {
    z-index: 10;
    pointer-events: none;
  }

  [data-testid="timeline-flow-canvas"] :global(.svelte-flow__node-loop_group) {
    pointer-events: none;
  }
</style>
