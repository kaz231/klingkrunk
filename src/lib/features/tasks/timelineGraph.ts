import { STEP_STATUS } from "./stepStatus.js";
import {
  deriveTimelineModel,
  STEP_TYPE_FAILURE_SUB_WORKFLOW,
  type TimelineModel,
  type TimelineStepLike,
  type TimelineTelemetryLike,
} from "./timeline.js";
import type { Task } from "./types.js";

export const START_NODE_ID = "task_start";
export const ARCHIVE_NODE_ID = "archive_step";

export const TIMELINE_NODE_TYPE = Object.freeze({
  START: "task_start",
  STEP: "timeline_step",
  SLACK_NOTIFICATION: "slack_notification",
  ISSUE_UPDATE: "issue_update",
  REVIEW_ENTRY: "pr_review",
  REVIEW_STEP: "review_sub_step",
  CONFLICT_ENTRY: "pr_conflict",
  MERGED_ENTRY: "pr_merged",
  ACTION_FAILURE_ENTRY: "pr_action_failure",
  MANUAL_TRIGGER: "manual_trigger",
  MANUAL_ENTRY: "pr_manual",
  FAILURE_ENTRY: STEP_TYPE_FAILURE_SUB_WORKFLOW,
  ARCHIVE: "archive_step",
} as const);

export type TimelineNodeType =
  (typeof TIMELINE_NODE_TYPE)[keyof typeof TIMELINE_NODE_TYPE];

export const TIMELINE_EDGE_TYPE = Object.freeze({
  SEQUENCE: "sequence",
  NOTIFICATION: "notification",
  REVIEW_BRANCH: "review_branch",
  REVIEW_SEQUENCE: "review_sequence",
  CONFLICT_BRANCH: "conflict_branch",
  CONFLICT_SEQUENCE: "conflict_sequence",
  MERGED_BRANCH: "merged_branch",
  MERGED_SEQUENCE: "merged_sequence",
  ACTION_FAILURE_BRANCH: "action_failure_branch",
  ACTION_FAILURE_SEQUENCE: "action_failure_sequence",
  MANUAL_TRIGGER: "manual_trigger",
  MANUAL_BRANCH: "manual_branch",
  MANUAL_SEQUENCE: "manual_sequence",
  FAILURE_BRANCH: "failure_branch",
  FAILURE_SEQUENCE: "failure_sequence",
  ARCHIVE: "archive",
} as const);

export type TimelineEdgeType =
  (typeof TIMELINE_EDGE_TYPE)[keyof typeof TIMELINE_EDGE_TYPE];

export const TIMELINE_HANDLE = Object.freeze({
  TOP: "top",
  BOTTOM: "bottom",
  LEFT: "left",
  RIGHT: "right",
} as const);

export type TimelineHandle =
  (typeof TIMELINE_HANDLE)[keyof typeof TIMELINE_HANDLE];

export const TIMELINE_EDGE_MARKER = Object.freeze({
  type: "arrowclosed" as const,
  width: 16,
  height: 16,
});

export interface TimelineGraphLayout {
  mainX: number;
  startY: number;
  startWidth: number;
  startHeight: number;
  stepWidth: number;
  stepHeight: number;
  prStepExtraHeight: number;
  verticalGap: number;
  horizontalGap: number;
  notifyWidth: number;
  notifyHeight: number;
  reviewStepWidth: number;
  reviewStepHeight: number;
  branchHorizontalGap: number;
  branchVerticalGap: number;
  manualTriggerSize: number;
  archiveWidth: number;
  archiveHeight: number;
}

export const TIMELINE_GRAPH_LAYOUT: Readonly<TimelineGraphLayout> =
  Object.freeze({
    mainX: 0,
    startY: 0,
    startWidth: 360,
    startHeight: 88,
    stepWidth: 360,
    stepHeight: 120,
    prStepExtraHeight: 0,
    verticalGap: 64,
    horizontalGap: 64,
    notifyWidth: 300,
    notifyHeight: 64,
    reviewStepWidth: 240,
    reviewStepHeight: 112,
    branchHorizontalGap: 48,
    branchVerticalGap: 40,
    manualTriggerSize: 44,
    archiveWidth: 360,
    archiveHeight: 104,
  });

export const TIMELINE_FLOW_LAYOUT: Readonly<TimelineGraphLayout> =
  Object.freeze({
    mainX: 0,
    startY: 0,
    startWidth: 540,
    startHeight: 96,
    stepWidth: 540,
    stepHeight: 148,
    prStepExtraHeight: 96,
    verticalGap: 48,
    horizontalGap: 72,
    notifyWidth: 360,
    notifyHeight: 72,
    reviewStepWidth: 264,
    reviewStepHeight: 152,
    branchHorizontalGap: 44,
    branchVerticalGap: 36,
    manualTriggerSize: 44,
    archiveWidth: 540,
    archiveHeight: 112,
  });

export interface TimelineGraphNode {
  id: string;
  type: TimelineNodeType;
  position: { x: number; y: number };
  width: number;
  height: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: Record<string, any>;
}

export interface TimelineGraphEdge {
  id: string;
  source: string;
  target: string;
  sourceHandle: TimelineHandle;
  targetHandle: TimelineHandle;
  type: TimelineEdgeType;
  animated: boolean;
  markerEnd: { type: "arrowclosed"; width: number; height: number };
  class: string;
  data: Record<string, unknown>;
}

export interface TimelineGraphBounds {
  width: number;
  height: number;
}

export interface TimelineGraphResult {
  nodes: TimelineGraphNode[];
  edges: TimelineGraphEdge[];
  bounds: TimelineGraphBounds;
}

export interface BuildTimelineGraphResult extends TimelineGraphResult {
  model: TimelineModel;
}

export interface LayoutTimelineGraphOptions {
  task?: Task | Record<string, unknown> | null;
  telemetryByStep?: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null;
  layout?: Partial<TimelineGraphLayout> | null;
}

export interface BuildTimelineGraphParams {
  task?: Task | Record<string, unknown> | null;
  steps?: TimelineStepLike[] | null;
  telemetryByStep?: Record<
    string,
    TimelineTelemetryLike | null | undefined
  > | null;
  prDetails?: { state?: string | null } | null;
  layout?: Partial<TimelineGraphLayout> | null;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function finiteNumberOr(
  value: unknown,
  fallback: number,
  { min = -Infinity }: { min?: number } = {},
): number {
  return typeof value === "number" && Number.isFinite(value) && value >= min
    ? value
    : fallback;
}

function normalizeLayoutConfig(
  overrides: Partial<TimelineGraphLayout> | null | undefined,
): TimelineGraphLayout {
  if (!isRecord(overrides)) return TIMELINE_GRAPH_LAYOUT;
  return {
    mainX: finiteNumberOr(overrides.mainX, TIMELINE_GRAPH_LAYOUT.mainX),
    startY: finiteNumberOr(overrides.startY, TIMELINE_GRAPH_LAYOUT.startY),
    startWidth: finiteNumberOr(
      overrides.startWidth,
      TIMELINE_GRAPH_LAYOUT.startWidth,
      { min: 1 },
    ),
    startHeight: finiteNumberOr(
      overrides.startHeight,
      TIMELINE_GRAPH_LAYOUT.startHeight,
      { min: 1 },
    ),
    stepWidth: finiteNumberOr(
      overrides.stepWidth,
      TIMELINE_GRAPH_LAYOUT.stepWidth,
      { min: 1 },
    ),
    stepHeight: finiteNumberOr(
      overrides.stepHeight,
      TIMELINE_GRAPH_LAYOUT.stepHeight,
      { min: 1 },
    ),
    prStepExtraHeight: finiteNumberOr(
      overrides.prStepExtraHeight,
      TIMELINE_GRAPH_LAYOUT.prStepExtraHeight,
      { min: 0 },
    ),
    verticalGap: finiteNumberOr(
      overrides.verticalGap,
      TIMELINE_GRAPH_LAYOUT.verticalGap,
      { min: 0 },
    ),
    horizontalGap: finiteNumberOr(
      overrides.horizontalGap,
      TIMELINE_GRAPH_LAYOUT.horizontalGap,
      { min: 0 },
    ),
    notifyWidth: finiteNumberOr(
      overrides.notifyWidth,
      TIMELINE_GRAPH_LAYOUT.notifyWidth,
      { min: 1 },
    ),
    notifyHeight: finiteNumberOr(
      overrides.notifyHeight,
      TIMELINE_GRAPH_LAYOUT.notifyHeight,
      { min: 1 },
    ),
    reviewStepWidth: finiteNumberOr(
      overrides.reviewStepWidth,
      TIMELINE_GRAPH_LAYOUT.reviewStepWidth,
      { min: 1 },
    ),
    reviewStepHeight: finiteNumberOr(
      overrides.reviewStepHeight,
      TIMELINE_GRAPH_LAYOUT.reviewStepHeight,
      { min: 1 },
    ),
    branchHorizontalGap: finiteNumberOr(
      overrides.branchHorizontalGap,
      TIMELINE_GRAPH_LAYOUT.branchHorizontalGap,
      { min: 0 },
    ),
    branchVerticalGap: finiteNumberOr(
      overrides.branchVerticalGap,
      TIMELINE_GRAPH_LAYOUT.branchVerticalGap,
      { min: 0 },
    ),
    manualTriggerSize: finiteNumberOr(
      overrides.manualTriggerSize,
      TIMELINE_GRAPH_LAYOUT.manualTriggerSize,
      { min: 1 },
    ),
    archiveWidth: finiteNumberOr(
      overrides.archiveWidth,
      TIMELINE_GRAPH_LAYOUT.archiveWidth,
      { min: 1 },
    ),
    archiveHeight: finiteNumberOr(
      overrides.archiveHeight,
      TIMELINE_GRAPH_LAYOUT.archiveHeight,
      { min: 1 },
    ),
  };
}

function reserveNodeId(
  rawId: unknown,
  fallbackId: string,
  usedIds: Set<string>,
): string {
  const base =
    typeof rawId === "string" && rawId.trim() ? rawId.trim() : fallbackId;
  let candidate = base;
  let suffix = 2;
  while (usedIds.has(candidate)) {
    candidate = `${base}__${suffix}`;
    suffix += 1;
  }
  usedIds.add(candidate);
  return candidate;
}

const HORIZONTAL_EDGE_TYPES = new Set<TimelineEdgeType>([
  TIMELINE_EDGE_TYPE.NOTIFICATION,
  TIMELINE_EDGE_TYPE.REVIEW_BRANCH,
  TIMELINE_EDGE_TYPE.REVIEW_SEQUENCE,
  TIMELINE_EDGE_TYPE.CONFLICT_BRANCH,
  TIMELINE_EDGE_TYPE.CONFLICT_SEQUENCE,
  TIMELINE_EDGE_TYPE.MERGED_BRANCH,
  TIMELINE_EDGE_TYPE.MERGED_SEQUENCE,
  TIMELINE_EDGE_TYPE.ACTION_FAILURE_BRANCH,
  TIMELINE_EDGE_TYPE.ACTION_FAILURE_SEQUENCE,
  TIMELINE_EDGE_TYPE.MANUAL_TRIGGER,
  TIMELINE_EDGE_TYPE.MANUAL_BRANCH,
  TIMELINE_EDGE_TYPE.MANUAL_SEQUENCE,
  TIMELINE_EDGE_TYPE.FAILURE_BRANCH,
  TIMELINE_EDGE_TYPE.FAILURE_SEQUENCE,
]);

function createEdge({
  source,
  target,
  type,
  animated = false,
  data = {},
}: {
  source: string;
  target: string;
  type: TimelineEdgeType;
  animated?: boolean;
  data?: Record<string, unknown>;
}): TimelineGraphEdge {
  const isHorizontal = HORIZONTAL_EDGE_TYPES.has(type);
  return {
    id: `edge:${type}:${source}->${target}`,
    source,
    target,
    sourceHandle: isHorizontal ? TIMELINE_HANDLE.RIGHT : TIMELINE_HANDLE.BOTTOM,
    targetHandle: isHorizontal ? TIMELINE_HANDLE.LEFT : TIMELINE_HANDLE.TOP,
    type,
    animated,
    markerEnd: { ...TIMELINE_EDGE_MARKER },
    class: `timeline-edge timeline-edge--${type}`,
    data,
  };
}

function computeGraphBounds(nodes: TimelineGraphNode[]): TimelineGraphBounds {
  if (nodes.length === 0) return { width: 0, height: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.position.x);
    minY = Math.min(minY, node.position.y);
    maxX = Math.max(maxX, node.position.x + node.width);
    maxY = Math.max(maxY, node.position.y + node.height);
  }
  return {
    width: Math.max(0, maxX - minX),
    height: Math.max(0, maxY - minY),
  };
}

interface BranchLayoutResult {
  nodes: TimelineGraphNode[];
  edges: TimelineGraphEdge[];
  bottomY: number;
}

function layoutFailureBranch({
  branch,
  parentId,
  startX,
  startY,
  layout,
  telemetryByStep,
  usedIds,
}: {
  branch: Record<string, unknown> | null | undefined;
  parentId: string | null;
  startX: number;
  startY: number;
  layout: TimelineGraphLayout;
  telemetryByStep: Record<string, unknown>;
  usedIds: Set<string>;
}): BranchLayoutResult {
  if (!isRecord(branch) || !isRecord(branch.entryStep)) {
    return { nodes: [], edges: [], bottomY: startY };
  }

  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const entryStep = branch.entryStep;
  const parentStepKey =
    (branch.parentStepKey as string | undefined) ??
    parentId ??
    "workflow_step_1";
  const entryFallbackId = `failure_${parentStepKey}_step_0`;
  const entryNodeId = reserveNodeId(
    entryStep.step_key,
    entryFallbackId,
    usedIds,
  );

  nodes.push({
    id: entryNodeId,
    type: TIMELINE_NODE_TYPE.FAILURE_ENTRY,
    position: { x: startX, y: startY },
    width: layout.reviewStepWidth,
    height: layout.reviewStepHeight,
    data: {
      step: entryStep,
      stepKey: entryNodeId,
      parentStepKey,
      tryCount: Number(branch.tryCount) || 1,
      retryLimit: Number(branch.retryLimit) || 0,
      failureConfig: branch.failureConfig ?? null,
      startedAt: branch.startedAt ?? null,
      completedAt: branch.completedAt ?? null,
      duration: branch.duration ?? "",
      totalCost: Number(branch.totalCost) || 0,
      isInProgress: Boolean(branch.isInProgress),
      hasFailed: Boolean(branch.hasFailed),
      isFinished: Boolean(branch.isFinished),
    },
  });

  if (parentId) {
    edges.push(
      createEdge({
        source: parentId,
        target: entryNodeId,
        type: TIMELINE_EDGE_TYPE.FAILURE_BRANCH,
        animated: Boolean(branch.isInProgress),
      }),
    );
  }

  const subSteps = Array.isArray(branch.steps)
    ? branch.steps.filter(isRecord)
    : [];
  const colStride = layout.reviewStepWidth + layout.branchHorizontalGap;
  let prevNodeId = entryNodeId;

  for (let i = 0; i < subSteps.length; i += 1) {
    const subStep = subSteps[i];
    const subFallbackId = `failure_${parentStepKey}_step_${i + 1}`;
    const subStepKey =
      typeof subStep.step_key === "string" && subStep.step_key.trim()
        ? subStep.step_key.trim()
        : subFallbackId;
    const subNodeId = reserveNodeId(subStep.step_key, subFallbackId, usedIds);
    const x = startX + (i + 1) * colStride;

    nodes.push({
      id: subNodeId,
      type: TIMELINE_NODE_TYPE.REVIEW_STEP,
      position: { x, y: startY },
      width: layout.reviewStepWidth,
      height: layout.reviewStepHeight,
      data: {
        step: subStep,
        stepKey: subNodeId,
        isFailureSubWorkflow: true,
        parentStepKey: parentId,
        telemetry: telemetryByStep[subStepKey] ?? null,
      },
    });

    edges.push(
      createEdge({
        source: prevNodeId,
        target: subNodeId,
        type: TIMELINE_EDGE_TYPE.FAILURE_SEQUENCE,
        animated: subStep.status === STEP_STATUS.IN_PROGRESS,
      }),
    );

    prevNodeId = subNodeId;
  }

  return {
    nodes,
    edges,
    bottomY: startY + layout.reviewStepHeight,
  };
}

function layoutReviewBranch({
  branch,
  branchIndex,
  parentId,
  startX,
  startY,
  layout,
  telemetryByStep,
  usedIds,
}: {
  branch: Record<string, unknown> | null | undefined;
  branchIndex: number;
  parentId: string | null;
  startX: number;
  startY: number;
  layout: TimelineGraphLayout;
  telemetryByStep: Record<string, unknown>;
  usedIds: Set<string>;
}): BranchLayoutResult {
  if (!isRecord(branch) || !isRecord(branch.reviewStep)) {
    return { nodes: [], edges: [], bottomY: startY };
  }

  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const reviewStep = branch.reviewStep;
  const reviewFallbackId = `review_${branch.reviewId ?? "branch"}_step_0`;
  const reviewNodeId = reserveNodeId(
    reviewStep.step_key,
    reviewFallbackId,
    usedIds,
  );

  nodes.push({
    id: reviewNodeId,
    type: TIMELINE_NODE_TYPE.REVIEW_ENTRY,
    position: { x: startX, y: startY },
    width: layout.reviewStepWidth,
    height: layout.reviewStepHeight,
    data: {
      step: reviewStep,
      stepKey: reviewNodeId,
      reviewId: branch.reviewId ?? null,
      branchIndex,
      parentStepKey: parentId,
      reviewConfig: branch.reviewConfig ?? null,
      startedAt: branch.startedAt ?? null,
      completedAt: branch.completedAt ?? null,
      duration: branch.duration ?? "",
      totalCost: Number(branch.totalCost) || 0,
      isInProgress: Boolean(branch.isInProgress),
      hasFailed: Boolean(branch.hasFailed),
      isFinished: Boolean(branch.isFinished),
    },
  });

  if (parentId) {
    edges.push(
      createEdge({
        source: parentId,
        target: reviewNodeId,
        type: TIMELINE_EDGE_TYPE.REVIEW_BRANCH,
        animated: Boolean(branch.isInProgress),
        data: { reviewId: branch.reviewId ?? null },
      }),
    );
  }

  const subSteps = Array.isArray(branch.steps)
    ? branch.steps.filter(isRecord)
    : [];
  const colStride = layout.reviewStepWidth + layout.branchHorizontalGap;
  let prevNodeId = reviewNodeId;

  for (let i = 0; i < subSteps.length; i += 1) {
    const subStep = subSteps[i];
    const subFallbackId = `review_${branch.reviewId ?? "branch"}_step_${i + 1}`;
    const subStepKey =
      typeof subStep.step_key === "string" && subStep.step_key.trim()
        ? subStep.step_key.trim()
        : subFallbackId;
    const subNodeId = reserveNodeId(subStep.step_key, subFallbackId, usedIds);
    const x = startX + (i + 1) * colStride;

    nodes.push({
      id: subNodeId,
      type: TIMELINE_NODE_TYPE.REVIEW_STEP,
      position: { x, y: startY },
      width: layout.reviewStepWidth,
      height: layout.reviewStepHeight,
      data: {
        step: subStep,
        stepKey: subNodeId,
        reviewId: branch.reviewId ?? null,
        branchIndex,
        parentStepKey: parentId,
        telemetry: telemetryByStep[subStepKey] ?? null,
      },
    });

    edges.push(
      createEdge({
        source: prevNodeId,
        target: subNodeId,
        type: TIMELINE_EDGE_TYPE.REVIEW_SEQUENCE,
        animated: subStep.status === STEP_STATUS.IN_PROGRESS,
        data: { reviewId: branch.reviewId ?? null },
      }),
    );

    prevNodeId = subNodeId;
  }

  return {
    nodes,
    edges,
    bottomY: startY + layout.reviewStepHeight,
  };
}

function layoutManualBranch({
  branch,
  branchIndex,
  parentId,
  startX,
  startY,
  layout,
  telemetryByStep,
  usedIds,
}: {
  branch: Record<string, unknown> | null | undefined;
  branchIndex: number;
  parentId: string | null;
  startX: number;
  startY: number;
  layout: TimelineGraphLayout;
  telemetryByStep: Record<string, unknown>;
  usedIds: Set<string>;
}): BranchLayoutResult {
  if (!isRecord(branch) || !isRecord(branch.entryStep)) {
    return { nodes: [], edges: [], bottomY: startY };
  }

  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const entryStep = branch.entryStep;
  const entryFallbackId = `manual_${branch.manualRunId ?? "run"}_step_0`;
  const entryNodeId = reserveNodeId(
    entryStep.step_key,
    entryFallbackId,
    usedIds,
  );

  nodes.push({
    id: entryNodeId,
    type: TIMELINE_NODE_TYPE.MANUAL_ENTRY,
    position: { x: startX, y: startY },
    width: layout.reviewStepWidth,
    height: layout.reviewStepHeight,
    data: {
      step: entryStep,
      stepKey: entryNodeId,
      manualRunId: branch.manualRunId ?? null,
      branchIndex,
      parentStepKey: parentId,
      manualConfig: branch.manualConfig ?? null,
      startedAt: branch.startedAt ?? null,
      completedAt: branch.completedAt ?? null,
      duration: branch.duration ?? "",
      totalCost: Number(branch.totalCost) || 0,
      isInProgress: Boolean(branch.isInProgress),
      hasFailed: Boolean(branch.hasFailed),
      isFinished: Boolean(branch.isFinished),
    },
  });

  if (parentId) {
    edges.push(
      createEdge({
        source: parentId,
        target: entryNodeId,
        type: TIMELINE_EDGE_TYPE.MANUAL_BRANCH,
        animated: Boolean(branch.isInProgress),
        data: { manualRunId: branch.manualRunId ?? null },
      }),
    );
  }

  const subSteps = Array.isArray(branch.steps)
    ? branch.steps.filter(isRecord)
    : [];
  const colStride = layout.reviewStepWidth + layout.branchHorizontalGap;
  let prevNodeId = entryNodeId;

  for (let i = 0; i < subSteps.length; i += 1) {
    const subStep = subSteps[i];
    const subFallbackId = `manual_${branch.manualRunId ?? "run"}_step_${i + 1}`;
    const subStepKey =
      typeof subStep.step_key === "string" && subStep.step_key.trim()
        ? subStep.step_key.trim()
        : subFallbackId;
    const subNodeId = reserveNodeId(subStep.step_key, subFallbackId, usedIds);
    const x = startX + (i + 1) * colStride;

    nodes.push({
      id: subNodeId,
      type: TIMELINE_NODE_TYPE.REVIEW_STEP,
      position: { x, y: startY },
      width: layout.reviewStepWidth,
      height: layout.reviewStepHeight,
      data: {
        step: subStep,
        stepKey: subNodeId,
        manualRunId: branch.manualRunId ?? null,
        branchIndex,
        parentStepKey: parentId,
        telemetry: telemetryByStep[subStepKey] ?? null,
      },
    });

    edges.push(
      createEdge({
        source: prevNodeId,
        target: subNodeId,
        type: TIMELINE_EDGE_TYPE.MANUAL_SEQUENCE,
        animated: subStep.status === STEP_STATUS.IN_PROGRESS,
        data: { manualRunId: branch.manualRunId ?? null },
      }),
    );

    prevNodeId = subNodeId;
  }

  return {
    nodes,
    edges,
    bottomY: startY + layout.reviewStepHeight,
  };
}

function layoutConflictBranch({
  branch,
  branchIndex,
  parentId,
  startX,
  startY,
  layout,
  telemetryByStep,
  usedIds,
}: {
  branch: Record<string, unknown> | null | undefined;
  branchIndex: number;
  parentId: string | null;
  startX: number;
  startY: number;
  layout: TimelineGraphLayout;
  telemetryByStep: Record<string, unknown>;
  usedIds: Set<string>;
}): BranchLayoutResult {
  if (!isRecord(branch) || !isRecord(branch.entryStep)) {
    return { nodes: [], edges: [], bottomY: startY };
  }

  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const entryStep = branch.entryStep;
  const entryFallbackId = `conflict_${branch.conflictRunId ?? "run"}_step_0`;
  const entryNodeId = reserveNodeId(
    entryStep.step_key,
    entryFallbackId,
    usedIds,
  );

  nodes.push({
    id: entryNodeId,
    type: TIMELINE_NODE_TYPE.CONFLICT_ENTRY,
    position: { x: startX, y: startY },
    width: layout.reviewStepWidth,
    height: layout.reviewStepHeight,
    data: {
      step: entryStep,
      stepKey: entryNodeId,
      conflictRunId: branch.conflictRunId ?? null,
      branchIndex,
      parentStepKey: parentId,
      conflictConfig: branch.conflictConfig ?? null,
      startedAt: branch.startedAt ?? null,
      completedAt: branch.completedAt ?? null,
      duration: branch.duration ?? "",
      totalCost: Number(branch.totalCost) || 0,
      isInProgress: Boolean(branch.isInProgress),
      hasFailed: Boolean(branch.hasFailed),
      isFinished: Boolean(branch.isFinished),
    },
  });

  if (parentId) {
    edges.push(
      createEdge({
        source: parentId,
        target: entryNodeId,
        type: TIMELINE_EDGE_TYPE.CONFLICT_BRANCH,
        animated: Boolean(branch.isInProgress),
        data: { conflictRunId: branch.conflictRunId ?? null },
      }),
    );
  }

  const subSteps = Array.isArray(branch.steps)
    ? branch.steps.filter(isRecord)
    : [];
  const colStride = layout.reviewStepWidth + layout.branchHorizontalGap;
  let prevNodeId = entryNodeId;

  for (let i = 0; i < subSteps.length; i += 1) {
    const subStep = subSteps[i];
    const subFallbackId = `conflict_${branch.conflictRunId ?? "run"}_step_${i + 1}`;
    const subStepKey =
      typeof subStep.step_key === "string" && subStep.step_key.trim()
        ? subStep.step_key.trim()
        : subFallbackId;
    const subNodeId = reserveNodeId(subStep.step_key, subFallbackId, usedIds);
    const x = startX + (i + 1) * colStride;

    nodes.push({
      id: subNodeId,
      type: TIMELINE_NODE_TYPE.REVIEW_STEP,
      position: { x, y: startY },
      width: layout.reviewStepWidth,
      height: layout.reviewStepHeight,
      data: {
        step: subStep,
        stepKey: subNodeId,
        conflictRunId: branch.conflictRunId ?? null,
        branchIndex,
        parentStepKey: parentId,
        telemetry: telemetryByStep[subStepKey] ?? null,
      },
    });

    edges.push(
      createEdge({
        source: prevNodeId,
        target: subNodeId,
        type: TIMELINE_EDGE_TYPE.CONFLICT_SEQUENCE,
        animated: subStep.status === STEP_STATUS.IN_PROGRESS,
        data: { conflictRunId: branch.conflictRunId ?? null },
      }),
    );

    prevNodeId = subNodeId;
  }

  return {
    nodes,
    edges,
    bottomY: startY + layout.reviewStepHeight,
  };
}

function layoutMergedBranch({
  branch,
  branchIndex,
  parentId,
  startX,
  startY,
  layout,
  telemetryByStep,
  usedIds,
}: {
  branch: Record<string, unknown> | null | undefined;
  branchIndex: number;
  parentId: string | null;
  startX: number;
  startY: number;
  layout: TimelineGraphLayout;
  telemetryByStep: Record<string, unknown>;
  usedIds: Set<string>;
}): BranchLayoutResult {
  if (!isRecord(branch) || !isRecord(branch.entryStep)) {
    return { nodes: [], edges: [], bottomY: startY };
  }

  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const entryStep = branch.entryStep;
  const entryFallbackId = `merged_${branch.mergedRunId ?? "run"}_step_0`;
  const entryNodeId = reserveNodeId(
    entryStep.step_key,
    entryFallbackId,
    usedIds,
  );

  nodes.push({
    id: entryNodeId,
    type: TIMELINE_NODE_TYPE.MERGED_ENTRY,
    position: { x: startX, y: startY },
    width: layout.reviewStepWidth,
    height: layout.reviewStepHeight,
    data: {
      step: entryStep,
      stepKey: entryNodeId,
      mergedRunId: branch.mergedRunId ?? null,
      branchIndex,
      parentStepKey: parentId,
      mergedConfig: branch.mergedConfig ?? null,
      startedAt: branch.startedAt ?? null,
      completedAt: branch.completedAt ?? null,
      duration: branch.duration ?? "",
      totalCost: Number(branch.totalCost) || 0,
      isInProgress: Boolean(branch.isInProgress),
      hasFailed: Boolean(branch.hasFailed),
      isFinished: Boolean(branch.isFinished),
    },
  });

  if (parentId) {
    edges.push(
      createEdge({
        source: parentId,
        target: entryNodeId,
        type: TIMELINE_EDGE_TYPE.MERGED_BRANCH,
        animated: Boolean(branch.isInProgress),
        data: { mergedRunId: branch.mergedRunId ?? null },
      }),
    );
  }

  const subSteps = Array.isArray(branch.steps)
    ? branch.steps.filter(isRecord)
    : [];
  const colStride = layout.reviewStepWidth + layout.branchHorizontalGap;
  let prevNodeId = entryNodeId;

  for (let i = 0; i < subSteps.length; i += 1) {
    const subStep = subSteps[i];
    const subFallbackId = `merged_${branch.mergedRunId ?? "run"}_step_${i + 1}`;
    const subStepKey =
      typeof subStep.step_key === "string" && subStep.step_key.trim()
        ? subStep.step_key.trim()
        : subFallbackId;
    const subNodeId = reserveNodeId(subStep.step_key, subFallbackId, usedIds);
    const x = startX + (i + 1) * colStride;

    nodes.push({
      id: subNodeId,
      type: TIMELINE_NODE_TYPE.REVIEW_STEP,
      position: { x, y: startY },
      width: layout.reviewStepWidth,
      height: layout.reviewStepHeight,
      data: {
        step: subStep,
        stepKey: subNodeId,
        mergedRunId: branch.mergedRunId ?? null,
        branchIndex,
        parentStepKey: parentId,
        telemetry: telemetryByStep[subStepKey] ?? null,
      },
    });

    edges.push(
      createEdge({
        source: prevNodeId,
        target: subNodeId,
        type: TIMELINE_EDGE_TYPE.MERGED_SEQUENCE,
        animated: subStep.status === STEP_STATUS.IN_PROGRESS,
        data: { mergedRunId: branch.mergedRunId ?? null },
      }),
    );

    prevNodeId = subNodeId;
  }

  return {
    nodes,
    edges,
    bottomY: startY + layout.reviewStepHeight,
  };
}

function layoutActionFailureBranch({
  branch,
  branchIndex,
  parentId,
  startX,
  startY,
  layout,
  telemetryByStep,
  usedIds,
}: {
  branch: Record<string, unknown> | null | undefined;
  branchIndex: number;
  parentId: string | null;
  startX: number;
  startY: number;
  layout: TimelineGraphLayout;
  telemetryByStep: Record<string, unknown>;
  usedIds: Set<string>;
}): BranchLayoutResult {
  if (!isRecord(branch) || !isRecord(branch.entryStep)) {
    return { nodes: [], edges: [], bottomY: startY };
  }

  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const entryStep = branch.entryStep;
  const entryFallbackId = `action_failure_${branch.actionFailureRunId ?? "run"}_step_0`;
  const entryNodeId = reserveNodeId(
    entryStep.step_key,
    entryFallbackId,
    usedIds,
  );

  nodes.push({
    id: entryNodeId,
    type: TIMELINE_NODE_TYPE.ACTION_FAILURE_ENTRY,
    position: { x: startX, y: startY },
    width: layout.reviewStepWidth,
    height: layout.reviewStepHeight,
    data: {
      step: entryStep,
      stepKey: entryNodeId,
      actionFailureRunId: branch.actionFailureRunId ?? null,
      branchIndex,
      parentStepKey: parentId,
      actionFailureConfig: branch.actionFailureConfig ?? null,
      startedAt: branch.startedAt ?? null,
      completedAt: branch.completedAt ?? null,
      duration: branch.duration ?? "",
      totalCost: Number(branch.totalCost) || 0,
      isInProgress: Boolean(branch.isInProgress),
      hasFailed: Boolean(branch.hasFailed),
      isFinished: Boolean(branch.isFinished),
    },
  });

  if (parentId) {
    edges.push(
      createEdge({
        source: parentId,
        target: entryNodeId,
        type: TIMELINE_EDGE_TYPE.ACTION_FAILURE_BRANCH,
        animated: Boolean(branch.isInProgress),
        data: { actionFailureRunId: branch.actionFailureRunId ?? null },
      }),
    );
  }

  const subSteps = Array.isArray(branch.steps)
    ? branch.steps.filter(isRecord)
    : [];
  const colStride = layout.reviewStepWidth + layout.branchHorizontalGap;
  let prevNodeId = entryNodeId;

  for (let i = 0; i < subSteps.length; i += 1) {
    const subStep = subSteps[i];
    const subFallbackId = `action_failure_${branch.actionFailureRunId ?? "run"}_step_${i + 1}`;
    const subStepKey =
      typeof subStep.step_key === "string" && subStep.step_key.trim()
        ? subStep.step_key.trim()
        : subFallbackId;
    const subNodeId = reserveNodeId(subStep.step_key, subFallbackId, usedIds);
    const x = startX + (i + 1) * colStride;

    nodes.push({
      id: subNodeId,
      type: TIMELINE_NODE_TYPE.REVIEW_STEP,
      position: { x, y: startY },
      width: layout.reviewStepWidth,
      height: layout.reviewStepHeight,
      data: {
        step: subStep,
        stepKey: subNodeId,
        actionFailureRunId: branch.actionFailureRunId ?? null,
        branchIndex,
        parentStepKey: parentId,
        telemetry: telemetryByStep[subStepKey] ?? null,
      },
    });

    edges.push(
      createEdge({
        source: prevNodeId,
        target: subNodeId,
        type: TIMELINE_EDGE_TYPE.ACTION_FAILURE_SEQUENCE,
        animated: subStep.status === STEP_STATUS.IN_PROGRESS,
        data: { actionFailureRunId: branch.actionFailureRunId ?? null },
      }),
    );

    prevNodeId = subNodeId;
  }

  return {
    nodes,
    edges,
    bottomY: startY + layout.reviewStepHeight,
  };
}

/**
 * Maps `deriveTimelineModel` output into positioned graph nodes and wired edges.
 */
export function layoutTimelineGraph(
  model: Partial<TimelineModel> | Record<string, unknown> | null | undefined,
  options: LayoutTimelineGraphOptions | null | undefined = {},
): TimelineGraphResult {
  if (!isRecord(model)) {
    return {
      nodes: [],
      edges: [],
      bounds: { width: 0, height: 0 },
    };
  }

  const safeOptions = isRecord(options) ? options : {};
  const task = safeOptions.task ?? null;
  const telemetryByStep = safeOptions.telemetryByStep ?? {};
  const layoutOverrides = safeOptions.layout ?? null;

  const layout = normalizeLayoutConfig(
    layoutOverrides as Partial<TimelineGraphLayout> | null | undefined,
  );
  const safeTelemetry = isRecord(telemetryByStep) ? telemetryByStep : {};
  const slackByParent = isRecord(model.slackNotifyByParent)
    ? model.slackNotifyByParent
    : {};
  const issueUpdateByParent = isRecord(model.issueUpdateByParent)
    ? model.issueUpdateByParent
    : {};
  const branchesByParent = isRecord(model.reviewBranchesByParent)
    ? model.reviewBranchesByParent
    : {};
  const conflictBranchesByParent = isRecord(model.conflictBranchesByParent)
    ? model.conflictBranchesByParent
    : {};
  const mergedBranchesByParent = isRecord(model.mergedBranchesByParent)
    ? model.mergedBranchesByParent
    : {};
  const actionFailureBranchesByParent = isRecord(
    model.actionFailureBranchesByParent,
  )
    ? model.actionFailureBranchesByParent
    : {};
  const manualBranchesByParent = isRecord(model.manualBranchesByParent)
    ? model.manualBranchesByParent
    : {};
  const failureBranchesByParent = isRecord(model.failureBranchesByParent)
    ? model.failureBranchesByParent
    : {};
  const manualSubWorkflowsByParent = isRecord(model.manualSubWorkflowsByParent)
    ? model.manualSubWorkflowsByParent
    : {};
  const timelineSteps = Array.isArray(model.timelineSteps)
    ? model.timelineSteps.filter(isRecord)
    : [];

  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const usedIds = new Set<string>();
  const attachedBranchParents = new Set<string>();
  const attachedConflictBranchParents = new Set<string>();
  const attachedMergedBranchParents = new Set<string>();
  const attachedActionFailureBranchParents = new Set<string>();
  const attachedManualBranchParents = new Set<string>();
  const attachedFailureBranchParents = new Set<string>();
  const sideStartX = layout.mainX + layout.stepWidth + layout.horizontalGap;

  let currentY = layout.startY;
  let prevMainNodeId: string | null = null;
  let nextBranchIndex = 0;
  let nextConflictBranchIndex = 0;
  let nextMergedBranchIndex = 0;
  let nextActionFailureBranchIndex = 0;
  let nextManualBranchIndex = 0;

  if (isRecord(task)) {
    const startNodeId = reserveNodeId(START_NODE_ID, START_NODE_ID, usedIds);
    const issueKey =
      typeof task.issue_key === "string" ? task.issue_key.trim() : "";
    const issueSummary =
      typeof task.issue_summary === "string" ? task.issue_summary.trim() : "";
    const issueProvider =
      typeof task.issue_provider === "string" ? task.issue_provider.trim() : "";

    nodes.push({
      id: startNodeId,
      type: TIMELINE_NODE_TYPE.START,
      position: { x: layout.mainX, y: currentY },
      width: layout.startWidth,
      height: layout.startHeight,
      data: {
        task,
        issueKey,
        issueSummary,
        issueProvider,
      },
    });

    prevMainNodeId = startNodeId;
    currentY += layout.startHeight + layout.verticalGap;
  }

  for (let i = 0; i < timelineSteps.length; i += 1) {
    const step = timelineSteps[i];
    const stepKey =
      typeof step.step_key === "string" && step.step_key.trim()
        ? step.step_key.trim()
        : `step_${i}`;
    const stepNodeId = reserveNodeId(step.step_key, stepKey, usedIds);
    const isPrStep = step.step_type === "create_pull_request";
    const stepNodeHeight =
      layout.stepHeight +
      (isPrStep && isRecord(task) && task.pr_url
        ? layout.prStepExtraHeight
        : 0);

    nodes.push({
      id: stepNodeId,
      type: TIMELINE_NODE_TYPE.STEP,
      position: { x: layout.mainX, y: currentY },
      width: layout.stepWidth,
      height: stepNodeHeight,
      data: {
        step,
        stepKey: stepNodeId,
        telemetry: safeTelemetry[stepKey] ?? null,
        isWorktree: stepKey === "worktree_created",
        isPrStep,
      },
    });

    if (prevMainNodeId) {
      edges.push(
        createEdge({
          source: prevMainNodeId,
          target: stepNodeId,
          type: TIMELINE_EDGE_TYPE.SEQUENCE,
          animated: step.status === STEP_STATUS.IN_PROGRESS,
        }),
      );
    }

    let rowBottomY = currentY + stepNodeHeight;
    let sideCursorY = currentY;

    const notifyStep = slackByParent[stepKey];
    if (isRecord(notifyStep)) {
      const notifyNodeId = reserveNodeId(
        notifyStep.step_key,
        `${stepNodeId}_notify`,
        usedIds,
      );

      nodes.push({
        id: notifyNodeId,
        type: TIMELINE_NODE_TYPE.SLACK_NOTIFICATION,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.notifyWidth,
        height: layout.notifyHeight,
        data: {
          step: notifyStep,
          stepKey: notifyNodeId,
          parentStepKey: stepNodeId,
        },
      });

      edges.push(
        createEdge({
          source: stepNodeId,
          target: notifyNodeId,
          type: TIMELINE_EDGE_TYPE.NOTIFICATION,
          animated: notifyStep.status === STEP_STATUS.IN_PROGRESS,
        }),
      );

      const notifyBottomY = sideCursorY + layout.notifyHeight;
      rowBottomY = Math.max(rowBottomY, notifyBottomY);
      sideCursorY = notifyBottomY + layout.branchVerticalGap;
    }

    const issueUpdateStep = issueUpdateByParent[stepKey];
    if (isRecord(issueUpdateStep)) {
      const issueUpdateNodeId = reserveNodeId(
        issueUpdateStep.step_key,
        `${stepNodeId}_issue_update`,
        usedIds,
      );

      nodes.push({
        id: issueUpdateNodeId,
        type: TIMELINE_NODE_TYPE.ISSUE_UPDATE,
        position: { x: sideStartX, y: sideCursorY },
        width: layout.notifyWidth,
        height: layout.notifyHeight,
        data: {
          step: issueUpdateStep,
          stepKey: issueUpdateNodeId,
          parentStepKey: stepNodeId,
        },
      });

      edges.push(
        createEdge({
          source: stepNodeId,
          target: issueUpdateNodeId,
          type: TIMELINE_EDGE_TYPE.NOTIFICATION,
          animated: issueUpdateStep.status === STEP_STATUS.IN_PROGRESS,
        }),
      );

      const issueUpdateBottomY = sideCursorY + layout.notifyHeight;
      rowBottomY = Math.max(rowBottomY, issueUpdateBottomY);
      sideCursorY = issueUpdateBottomY + layout.branchVerticalGap;
    }

    const attachedBranches = Array.isArray(branchesByParent[stepKey])
      ? branchesByParent[stepKey]
      : [];
    if (attachedBranches.length > 0) {
      attachedBranchParents.add(stepKey);
      for (const branch of attachedBranches) {
        const result = layoutReviewBranch({
          branch,
          branchIndex: nextBranchIndex,
          parentId: stepNodeId,
          startX: sideStartX,
          startY: sideCursorY,
          layout,
          telemetryByStep: safeTelemetry,
          usedIds,
        });
        if (result.nodes.length > 0) {
          nextBranchIndex += 1;
          nodes.push(...result.nodes);
          edges.push(...result.edges);
          rowBottomY = Math.max(rowBottomY, result.bottomY);
          sideCursorY = result.bottomY + layout.branchVerticalGap;
        }
      }
    }

    const attachedConflictBranches = Array.isArray(
      conflictBranchesByParent[stepKey],
    )
      ? conflictBranchesByParent[stepKey]
      : [];
    if (attachedConflictBranches.length > 0) {
      attachedConflictBranchParents.add(stepKey);
      for (const branch of attachedConflictBranches) {
        const result = layoutConflictBranch({
          branch,
          branchIndex: nextConflictBranchIndex,
          parentId: stepNodeId,
          startX: sideStartX,
          startY: sideCursorY,
          layout,
          telemetryByStep: safeTelemetry,
          usedIds,
        });
        if (result.nodes.length > 0) {
          nextConflictBranchIndex += 1;
          nodes.push(...result.nodes);
          edges.push(...result.edges);
          rowBottomY = Math.max(rowBottomY, result.bottomY);
          sideCursorY = result.bottomY + layout.branchVerticalGap;
        }
      }
    }

    const attachedMergedBranches = Array.isArray(
      mergedBranchesByParent[stepKey],
    )
      ? mergedBranchesByParent[stepKey]
      : [];
    if (attachedMergedBranches.length > 0) {
      attachedMergedBranchParents.add(stepKey);
      for (const branch of attachedMergedBranches) {
        const result = layoutMergedBranch({
          branch,
          branchIndex: nextMergedBranchIndex,
          parentId: stepNodeId,
          startX: sideStartX,
          startY: sideCursorY,
          layout,
          telemetryByStep: safeTelemetry,
          usedIds,
        });
        if (result.nodes.length > 0) {
          nextMergedBranchIndex += 1;
          nodes.push(...result.nodes);
          edges.push(...result.edges);
          rowBottomY = Math.max(rowBottomY, result.bottomY);
          sideCursorY = result.bottomY + layout.branchVerticalGap;
        }
      }
    }

    const attachedActionFailureBranches = Array.isArray(
      actionFailureBranchesByParent[stepKey],
    )
      ? actionFailureBranchesByParent[stepKey]
      : [];
    if (attachedActionFailureBranches.length > 0) {
      attachedActionFailureBranchParents.add(stepKey);
      for (const branch of attachedActionFailureBranches) {
        const result = layoutActionFailureBranch({
          branch,
          branchIndex: nextActionFailureBranchIndex,
          parentId: stepNodeId,
          startX: sideStartX,
          startY: sideCursorY,
          layout,
          telemetryByStep: safeTelemetry,
          usedIds,
        });
        if (result.nodes.length > 0) {
          nextActionFailureBranchIndex += 1;
          nodes.push(...result.nodes);
          edges.push(...result.edges);
          rowBottomY = Math.max(rowBottomY, result.bottomY);
          sideCursorY = result.bottomY + layout.branchVerticalGap;
        }
      }
    }

    const attachedManualBranches = Array.isArray(
      manualBranchesByParent[stepKey],
    )
      ? manualBranchesByParent[stepKey]
      : [];
    if (attachedManualBranches.length > 0) {
      attachedManualBranchParents.add(stepKey);
      for (const branch of attachedManualBranches) {
        const result = layoutManualBranch({
          branch,
          branchIndex: nextManualBranchIndex,
          parentId: stepNodeId,
          startX: sideStartX,
          startY: sideCursorY,
          layout,
          telemetryByStep: safeTelemetry,
          usedIds,
        });
        if (result.nodes.length > 0) {
          nextManualBranchIndex += 1;
          nodes.push(...result.nodes);
          edges.push(...result.edges);
          rowBottomY = Math.max(rowBottomY, result.bottomY);
          sideCursorY = result.bottomY + layout.branchVerticalGap;
        }
      }
    }

    const attachedFailureBranch = isRecord(failureBranchesByParent[stepKey])
      ? failureBranchesByParent[stepKey]
      : null;
    if (attachedFailureBranch) {
      attachedFailureBranchParents.add(stepKey);
      const result = layoutFailureBranch({
        branch: attachedFailureBranch,
        parentId: stepNodeId,
        startX: sideStartX,
        startY: sideCursorY,
        layout,
        telemetryByStep: safeTelemetry,
        usedIds,
      });
      if (result.nodes.length > 0) {
        nodes.push(...result.nodes);
        edges.push(...result.edges);
        rowBottomY = Math.max(rowBottomY, result.bottomY);
        sideCursorY = result.bottomY + layout.branchVerticalGap;
      }
    }

    const configuredManualSubWorkflows = Array.isArray(
      manualSubWorkflowsByParent[stepKey],
    )
      ? manualSubWorkflowsByParent[stepKey]
      : [];
    if (isPrStep && configuredManualSubWorkflows.length > 0) {
      const triggerNodeId = reserveNodeId(
        `manual_trigger:${stepNodeId}`,
        `manual_trigger:${stepKey}`,
        usedIds,
      );
      const triggerY =
        sideCursorY === currentY
          ? currentY +
            Math.round((stepNodeHeight - layout.manualTriggerSize) / 2)
          : sideCursorY;
      nodes.push({
        id: triggerNodeId,
        type: TIMELINE_NODE_TYPE.MANUAL_TRIGGER,
        position: { x: sideStartX, y: triggerY },
        width: layout.manualTriggerSize,
        height: layout.manualTriggerSize,
        data: {
          parentStepKey: stepKey,
          manualSubWorkflows: configuredManualSubWorkflows,
        },
      });
      edges.push(
        createEdge({
          source: stepNodeId,
          target: triggerNodeId,
          type: TIMELINE_EDGE_TYPE.MANUAL_TRIGGER,
        }),
      );
      const triggerBottomY = triggerY + layout.manualTriggerSize;
      rowBottomY = Math.max(rowBottomY, triggerBottomY);
    }

    prevMainNodeId = stepNodeId;
    currentY = rowBottomY + layout.verticalGap;
  }

  for (const [parentKey, branches] of Object.entries(branchesByParent)) {
    if (attachedBranchParents.has(parentKey) || !Array.isArray(branches)) {
      continue;
    }
    for (const branch of branches) {
      const result = layoutReviewBranch({
        branch,
        branchIndex: nextBranchIndex,
        parentId: null,
        startX: sideStartX,
        startY: currentY,
        layout,
        telemetryByStep: safeTelemetry,
        usedIds,
      });
      if (result.nodes.length > 0) {
        nextBranchIndex += 1;
        nodes.push(...result.nodes);
        edges.push(...result.edges);
        currentY = result.bottomY + layout.verticalGap;
      }
    }
  }

  for (const [parentKey, branch] of Object.entries(failureBranchesByParent)) {
    if (attachedFailureBranchParents.has(parentKey) || !isRecord(branch)) {
      continue;
    }
    const result = layoutFailureBranch({
      branch,
      parentId: null,
      startX: sideStartX,
      startY: currentY,
      layout,
      telemetryByStep: safeTelemetry,
      usedIds,
    });
    if (result.nodes.length > 0) {
      nodes.push(...result.nodes);
      edges.push(...result.edges);
      currentY = result.bottomY + layout.verticalGap;
    }
  }

  for (const [parentKey, branches] of Object.entries(
    conflictBranchesByParent,
  )) {
    if (
      attachedConflictBranchParents.has(parentKey) ||
      !Array.isArray(branches)
    ) {
      continue;
    }
    for (const branch of branches) {
      const result = layoutConflictBranch({
        branch,
        branchIndex: nextConflictBranchIndex,
        parentId: null,
        startX: sideStartX,
        startY: currentY,
        layout,
        telemetryByStep: safeTelemetry,
        usedIds,
      });
      if (result.nodes.length > 0) {
        nextConflictBranchIndex += 1;
        nodes.push(...result.nodes);
        edges.push(...result.edges);
        currentY = result.bottomY + layout.verticalGap;
      }
    }
  }

  for (const [parentKey, branches] of Object.entries(mergedBranchesByParent)) {
    if (
      attachedMergedBranchParents.has(parentKey) ||
      !Array.isArray(branches)
    ) {
      continue;
    }
    for (const branch of branches) {
      const result = layoutMergedBranch({
        branch,
        branchIndex: nextMergedBranchIndex,
        parentId: null,
        startX: sideStartX,
        startY: currentY,
        layout,
        telemetryByStep: safeTelemetry,
        usedIds,
      });
      if (result.nodes.length > 0) {
        nextMergedBranchIndex += 1;
        nodes.push(...result.nodes);
        edges.push(...result.edges);
        currentY = result.bottomY + layout.verticalGap;
      }
    }
  }

  for (const [parentKey, branches] of Object.entries(
    actionFailureBranchesByParent,
  )) {
    if (
      attachedActionFailureBranchParents.has(parentKey) ||
      !Array.isArray(branches)
    ) {
      continue;
    }
    for (const branch of branches) {
      const result = layoutActionFailureBranch({
        branch,
        branchIndex: nextActionFailureBranchIndex,
        parentId: null,
        startX: sideStartX,
        startY: currentY,
        layout,
        telemetryByStep: safeTelemetry,
        usedIds,
      });
      if (result.nodes.length > 0) {
        nextActionFailureBranchIndex += 1;
        nodes.push(...result.nodes);
        edges.push(...result.edges);
        currentY = result.bottomY + layout.verticalGap;
      }
    }
  }

  if (model.showFinalArchiveStep) {
    const archiveNodeId = reserveNodeId(
      ARCHIVE_NODE_ID,
      ARCHIVE_NODE_ID,
      usedIds,
    );
    nodes.push({
      id: archiveNodeId,
      type: TIMELINE_NODE_TYPE.ARCHIVE,
      position: { x: layout.mainX, y: currentY },
      width: layout.archiveWidth,
      height: layout.archiveHeight,
      data: {
        task: isRecord(task) ? task : null,
        isArchived: Boolean(model.isArchived),
        isPrMerged: Boolean(model.isPrMerged),
      },
    });

    if (prevMainNodeId) {
      edges.push(
        createEdge({
          source: prevMainNodeId,
          target: archiveNodeId,
          type: TIMELINE_EDGE_TYPE.ARCHIVE,
        }),
      );
    }
  }

  return {
    nodes,
    edges,
    bounds: computeGraphBounds(nodes),
  };
}

/**
 * Derives a timeline model from raw task/step inputs and builds its graph layout.
 */
export function buildTimelineGraph(
  params: BuildTimelineGraphParams | null | undefined = {},
): BuildTimelineGraphResult {
  const safeParams = isRecord(params) ? params : {};
  const task = isRecord(safeParams.task)
    ? (safeParams.task as Record<string, unknown>)
    : null;
  const steps = Array.isArray(safeParams.steps) ? safeParams.steps : [];
  const telemetryByStep = isRecord(safeParams.telemetryByStep)
    ? safeParams.telemetryByStep
    : {};
  const prDetails = isRecord(safeParams.prDetails)
    ? safeParams.prDetails
    : null;

  const model = deriveTimelineModel({
    task,
    steps,
    telemetryByStep,
    prDetails,
  });

  const graph = layoutTimelineGraph(model, {
    task,
    telemetryByStep,
    layout: safeParams.layout,
  });

  return {
    ...graph,
    model,
  };
}
