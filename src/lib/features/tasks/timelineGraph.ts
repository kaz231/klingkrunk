import { STEP_STATUS } from "./stepStatus.js";
import {
  deriveTimelineModel,
  formatWorkflowNodeEventLabel,
  GRAPH_EVENT,
  type TimelineGraphNodeRun,
  type TimelineLoopGroupRun,
  type TimelineModel,
  type TimelineReachedEndNode,
  type TimelineStepLike,
  type TimelineTelemetryLike,
  type TimelineUnifiedWorkflowModel,
} from "./timeline.js";
import type { Task } from "./types.js";

export const START_NODE_ID = "task_start";
export const ARCHIVE_NODE_ID = "archive_step";

export const TIMELINE_NODE_TYPE = Object.freeze({
  START: "task_start",
  STEP: "timeline_step",
  SLACK_NOTIFICATION: "slack_notification",
  ISSUE_UPDATE: "issue_update",
  LOOP_GROUP: "loop_group",
  END: "workflow_end",
  ARCHIVE: "archive_step",
} as const);

export type TimelineNodeType =
  (typeof TIMELINE_NODE_TYPE)[keyof typeof TIMELINE_NODE_TYPE];

export const TIMELINE_EDGE_TYPE = Object.freeze({
  SEQUENCE: "sequence",
  EVENT: "event",
  NOTIFICATION: "notification",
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
  branchHorizontalGap: number;
  branchVerticalGap: number;
  loopHeaderHeight: number;
  loopPaddingX: number;
  loopPaddingTop: number;
  loopPaddingBottom: number;
  loopStepGapY: number;
  loopIterGapX: number;
  loopEmptyBodyHeight: number;
  endWidth: number;
  endHeight: number;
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
    branchHorizontalGap: 48,
    branchVerticalGap: 40,
    loopHeaderHeight: 52,
    loopPaddingX: 24,
    loopPaddingTop: 20,
    loopPaddingBottom: 24,
    loopStepGapY: 56,
    loopIterGapX: 72,
    loopEmptyBodyHeight: 64,
    endWidth: 260,
    endHeight: 76,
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
    verticalGap: 68,
    horizontalGap: 72,
    notifyWidth: 360,
    notifyHeight: 72,
    branchHorizontalGap: 56,
    branchVerticalGap: 36,
    loopHeaderHeight: 56,
    loopPaddingX: 28,
    loopPaddingTop: 24,
    loopPaddingBottom: 28,
    loopStepGapY: 64,
    loopIterGapX: 88,
    loopEmptyBodyHeight: 72,
    endWidth: 300,
    endHeight: 84,
    archiveWidth: 540,
    archiveHeight: 112,
  });

export interface TimelineGraphNode {
  id: string;
  type: TimelineNodeType;
  position: { x: number; y: number };
  width: number;
  height: number;
  zIndex?: number;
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
  label?: string;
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
    loopHeaderHeight: finiteNumberOr(
      overrides.loopHeaderHeight,
      TIMELINE_GRAPH_LAYOUT.loopHeaderHeight,
      { min: 1 },
    ),
    loopPaddingX: finiteNumberOr(
      overrides.loopPaddingX,
      TIMELINE_GRAPH_LAYOUT.loopPaddingX,
      { min: 0 },
    ),
    loopPaddingTop: finiteNumberOr(
      overrides.loopPaddingTop,
      TIMELINE_GRAPH_LAYOUT.loopPaddingTop,
      { min: 0 },
    ),
    loopPaddingBottom: finiteNumberOr(
      overrides.loopPaddingBottom,
      TIMELINE_GRAPH_LAYOUT.loopPaddingBottom,
      { min: 0 },
    ),
    loopStepGapY: finiteNumberOr(
      overrides.loopStepGapY,
      TIMELINE_GRAPH_LAYOUT.loopStepGapY,
      { min: 0 },
    ),
    loopIterGapX: finiteNumberOr(
      overrides.loopIterGapX,
      TIMELINE_GRAPH_LAYOUT.loopIterGapX,
      { min: 0 },
    ),
    loopEmptyBodyHeight: finiteNumberOr(
      overrides.loopEmptyBodyHeight,
      TIMELINE_GRAPH_LAYOUT.loopEmptyBodyHeight,
      { min: 1 },
    ),
    endWidth: finiteNumberOr(
      overrides.endWidth,
      TIMELINE_GRAPH_LAYOUT.endWidth,
      { min: 1 },
    ),
    endHeight: finiteNumberOr(
      overrides.endHeight,
      TIMELINE_GRAPH_LAYOUT.endHeight,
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

function createEdge({
  source,
  target,
  type,
  sourceHandle,
  targetHandle,
  label,
  animated = false,
  data = {},
}: {
  source: string;
  target: string;
  type: TimelineEdgeType;
  sourceHandle?: TimelineHandle;
  targetHandle?: TimelineHandle;
  label?: string;
  animated?: boolean;
  data?: Record<string, unknown>;
}): TimelineGraphEdge {
  const isHorizontalDefault = type === TIMELINE_EDGE_TYPE.NOTIFICATION;
  const resolvedSourceHandle =
    sourceHandle ??
    (isHorizontalDefault ? TIMELINE_HANDLE.RIGHT : TIMELINE_HANDLE.BOTTOM);
  const resolvedTargetHandle =
    targetHandle ??
    (isHorizontalDefault ? TIMELINE_HANDLE.LEFT : TIMELINE_HANDLE.TOP);
  const eventSuffix =
    typeof data.event === "string" && data.event
      ? ` timeline-edge--event-${data.event}`
      : "";

  return {
    id: `edge:${type}:${typeof data.event === "string" ? `${data.event}:` : ""}${source}->${target}`,
    source,
    target,
    sourceHandle: resolvedSourceHandle,
    targetHandle: resolvedTargetHandle,
    type,
    ...(label ? { label } : {}),
    animated,
    markerEnd: { ...TIMELINE_EDGE_MARKER },
    class: `timeline-edge timeline-edge--${type}${eventSuffix}`,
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

function buildStartNodeData(task: Task | Record<string, unknown>) {
  const rec = task as Record<string, unknown>;
  return {
    task,
    issueKey: typeof rec.issue_key === "string" ? rec.issue_key.trim() : "",
    issueSummary:
      typeof rec.issue_summary === "string" ? rec.issue_summary.trim() : "",
    issueProvider:
      typeof rec.issue_provider === "string" ? rec.issue_provider.trim() : "",
  };
}

function computeSidekickBlockDimensions(
  slackStep: TimelineStepLike | null | undefined,
  issueUpdateStep: TimelineStepLike | null | undefined,
  layout: TimelineGraphLayout,
): { hasSidekick: boolean; totalHeight: number } {
  const count =
    (isRecord(slackStep) ? 1 : 0) + (isRecord(issueUpdateStep) ? 1 : 0);
  if (count === 0) return { hasSidekick: false, totalHeight: 0 };
  return {
    hasSidekick: true,
    totalHeight:
      count * layout.notifyHeight + (count - 1) * layout.branchVerticalGap,
  };
}

function appendSidekickNodesAndEdges({
  parentNodeId,
  parentX,
  parentY,
  stepWidth,
  slackStep,
  issueUpdateStep,
  layout,
  usedIds,
  nodes,
  edges,
}: {
  parentNodeId: string;
  parentX: number;
  parentY: number;
  stepWidth: number;
  slackStep: TimelineStepLike | null | undefined;
  issueUpdateStep: TimelineStepLike | null | undefined;
  layout: TimelineGraphLayout;
  usedIds: Set<string>;
  nodes: TimelineGraphNode[];
  edges: TimelineGraphEdge[];
}): void {
  const sideStartX = parentX + stepWidth + layout.horizontalGap;
  let sideCursorY = parentY;

  if (isRecord(slackStep)) {
    const notifyNodeId = reserveNodeId(
      slackStep.step_key,
      `${parentNodeId}_notify`,
      usedIds,
    );
    nodes.push({
      id: notifyNodeId,
      type: TIMELINE_NODE_TYPE.SLACK_NOTIFICATION,
      position: { x: sideStartX, y: sideCursorY },
      width: layout.notifyWidth,
      height: layout.notifyHeight,
      zIndex: 2,
      data: {
        step: slackStep,
        stepKey: notifyNodeId,
        parentStepKey: parentNodeId,
      },
    });
    edges.push(
      createEdge({
        source: parentNodeId,
        target: notifyNodeId,
        type: TIMELINE_EDGE_TYPE.NOTIFICATION,
        animated: slackStep.status === STEP_STATUS.IN_PROGRESS,
      }),
    );
    sideCursorY += layout.notifyHeight + layout.branchVerticalGap;
  }

  if (isRecord(issueUpdateStep)) {
    const issueUpdateNodeId = reserveNodeId(
      issueUpdateStep.step_key,
      `${parentNodeId}_issue_update`,
      usedIds,
    );
    nodes.push({
      id: issueUpdateNodeId,
      type: TIMELINE_NODE_TYPE.ISSUE_UPDATE,
      position: { x: sideStartX, y: sideCursorY },
      width: layout.notifyWidth,
      height: layout.notifyHeight,
      zIndex: 2,
      data: {
        step: issueUpdateStep,
        stepKey: issueUpdateNodeId,
        parentStepKey: parentNodeId,
      },
    });
    edges.push(
      createEdge({
        source: parentNodeId,
        target: issueUpdateNodeId,
        type: TIMELINE_EDGE_TYPE.NOTIFICATION,
        animated: issueUpdateStep.status === STEP_STATUS.IN_PROGRESS,
      }),
    );
  }
}

interface UnifiedLayoutUnit {
  id: string;
  kind: "start" | "worktree" | "step" | "loop_group" | "end" | "archive";
  coreWidth: number;
  coreHeight: number;
  width: number;
  height: number;
  x: number;
  y: number;
  layer: number;
  orderHint: number;
  run?: TimelineGraphNodeRun;
  loopGroup?: TimelineLoopGroupRun;
  endNode?: TimelineReachedEndNode;
  loopIterLayout?: {
    iterWidths: number[];
    iterHeights: number[];
    runDimensions: Map<
      string,
      { width: number; height: number; sidekickHeight: number }
    >;
  };
}

function measureLoopGroupUnit(
  loopGroup: TimelineLoopGroupRun,
  task: Task | Record<string, unknown> | null,
  layout: TimelineGraphLayout,
): {
  width: number;
  height: number;
  iterWidths: number[];
  iterHeights: number[];
  runDimensions: Map<
    string,
    { width: number; height: number; sidekickHeight: number }
  >;
} {
  const runDimensions = new Map<
    string,
    { width: number; height: number; sidekickHeight: number }
  >();
  if (loopGroup.iterations.length === 0) {
    return {
      width: layout.stepWidth,
      height: layout.loopHeaderHeight + layout.loopEmptyBodyHeight,
      iterWidths: [],
      iterHeights: [],
      runDimensions,
    };
  }

  const iterWidths: number[] = [];
  const iterHeights: number[] = [];

  for (const iter of loopGroup.iterations) {
    let colWidth = layout.stepWidth;
    let colHeight = 0;

    for (let i = 0; i < iter.runs.length; i += 1) {
      const run = iter.runs[i];
      const isPrStep = run.step.step_type === "create_pull_request";
      const baseHeight =
        layout.stepHeight +
        (isPrStep && isRecord(task) && task.pr_url
          ? layout.prStepExtraHeight
          : 0);
      const sidekick = computeSidekickBlockDimensions(
        run.slackNotifyStep,
        run.issueUpdateStep,
        layout,
      );
      const rowHeight = Math.max(baseHeight, sidekick.totalHeight);
      const rowWidth = sidekick.hasSidekick
        ? layout.stepWidth + layout.horizontalGap + layout.notifyWidth
        : layout.stepWidth;

      colWidth = Math.max(colWidth, rowWidth);
      colHeight += rowHeight + (i > 0 ? layout.loopStepGapY : 0);
      runDimensions.set(run.id, {
        width: layout.stepWidth,
        height: baseHeight,
        sidekickHeight: sidekick.totalHeight,
      });
    }

    iterWidths.push(colWidth);
    iterHeights.push(colHeight);
  }

  const bodyWidth =
    iterWidths.reduce((sum, w) => sum + w, 0) +
    Math.max(0, iterWidths.length - 1) * layout.loopIterGapX;
  const bodyHeight = Math.max(0, ...iterHeights);

  return {
    width: Math.max(layout.stepWidth, bodyWidth + layout.loopPaddingX * 2),
    height:
      layout.loopHeaderHeight +
      layout.loopPaddingTop +
      bodyHeight +
      layout.loopPaddingBottom,
    iterWidths,
    iterHeights,
    runDimensions,
  };
}

function layoutUnifiedWorkflowGraph({
  model,
  unified,
  task,
  layout,
}: {
  model: TimelineModel;
  unified: TimelineUnifiedWorkflowModel;
  task: Task | Record<string, unknown> | null;
  layout: TimelineGraphLayout;
}): TimelineGraphResult {
  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const usedIds = new Set<string>();

  const units = new Map<string, UnifiedLayoutUnit>();
  const runIdToUnitId = new Map<string, string>();
  let orderCounter = 0;

  if (isRecord(task)) {
    units.set(START_NODE_ID, {
      id: START_NODE_ID,
      kind: "start",
      coreWidth: layout.startWidth,
      coreHeight: layout.startHeight,
      width: layout.startWidth,
      height: layout.startHeight,
      x: layout.mainX,
      y: layout.startY,
      layer: 0,
      orderHint: orderCounter++,
    });
  }

  const worktreeStep = model.worktreeStep;
  const worktreeKey =
    typeof worktreeStep?.step_key === "string" && worktreeStep.step_key.trim()
      ? worktreeStep.step_key.trim()
      : "worktree_created";
  units.set(worktreeKey, {
    id: worktreeKey,
    kind: "worktree",
    coreWidth: layout.stepWidth,
    coreHeight: layout.stepHeight,
    width: layout.stepWidth,
    height: layout.stepHeight,
    x: layout.mainX,
    y: layout.startY,
    layer: isRecord(task) ? 1 : 0,
    orderHint: orderCounter++,
  });

  for (const loopGroup of unified.loopGroups) {
    const measured = measureLoopGroupUnit(loopGroup, task, layout);
    units.set(loopGroup.id, {
      id: loopGroup.id,
      kind: "loop_group",
      coreWidth: measured.width,
      coreHeight: measured.height,
      width: measured.width,
      height: measured.height,
      x: layout.mainX,
      y: layout.startY,
      layer: (isRecord(task) ? 1 : 0) + 1,
      orderHint: orderCounter++,
      loopGroup,
      loopIterLayout: {
        iterWidths: measured.iterWidths,
        iterHeights: measured.iterHeights,
        runDimensions: measured.runDimensions,
      },
    });
    for (const iter of loopGroup.iterations) {
      for (const run of iter.runs) {
        runIdToUnitId.set(run.id, loopGroup.id);
      }
    }
  }

  for (const run of unified.nodeRuns) {
    if (run.loopContainerId) continue;
    runIdToUnitId.set(run.id, run.id);
    const isPrStep = run.step.step_type === "create_pull_request";
    const coreHeight =
      layout.stepHeight +
      (isPrStep && isRecord(task) && task.pr_url
        ? layout.prStepExtraHeight
        : 0);
    const sidekick = computeSidekickBlockDimensions(
      run.slackNotifyStep,
      run.issueUpdateStep,
      layout,
    );
    const width = sidekick.hasSidekick
      ? layout.stepWidth + layout.horizontalGap + layout.notifyWidth
      : layout.stepWidth;
    const height = Math.max(coreHeight, sidekick.totalHeight);

    units.set(run.id, {
      id: run.id,
      kind: "step",
      coreWidth: layout.stepWidth,
      coreHeight,
      width,
      height,
      x: layout.mainX,
      y: layout.startY,
      layer: (isRecord(task) ? 1 : 0) + 1,
      orderHint: orderCounter++,
      run,
    });
  }

  for (const endNode of unified.reachedEndNodes) {
    units.set(endNode.id, {
      id: endNode.id,
      kind: "end",
      coreWidth: layout.endWidth,
      coreHeight: layout.endHeight,
      width: layout.endWidth,
      height: layout.endHeight,
      x: layout.mainX,
      y: layout.startY,
      layer: (isRecord(task) ? 1 : 0) + 2,
      orderHint: orderCounter++,
      endNode,
    });
  }

  // Build unit-level DAG edges for topological layering
  const unitAdj = new Map<string, string[]>();
  const unitParents = new Map<string, string[]>();
  const addUnitEdge = (src: string, dst: string) => {
    if (src === dst || !units.has(src) || !units.has(dst)) return;
    const outs = unitAdj.get(src) ?? [];
    if (!outs.includes(dst)) outs.push(dst);
    unitAdj.set(src, outs);
    const ins = unitParents.get(dst) ?? [];
    if (!ins.includes(src)) ins.push(src);
    unitParents.set(dst, ins);
  };

  if (units.has(START_NODE_ID)) {
    addUnitEdge(START_NODE_ID, worktreeKey);
  }
  for (const t of unified.transitions) {
    const srcUnit = runIdToUnitId.get(t.sourceId) ?? t.sourceId;
    const dstUnit = runIdToUnitId.get(t.targetId) ?? t.targetId;
    addUnitEdge(srcUnit, dstUnit);
  }

  // Assign topological longest-path layers with cycle guard
  const maxIterations = units.size * 2 + 4;
  for (let pass = 0; pass < maxIterations; pass += 1) {
    let updated = false;
    for (const [src, outs] of unitAdj.entries()) {
      const srcUnit = units.get(src);
      if (!srcUnit) continue;
      for (const dst of outs) {
        const dstUnit = units.get(dst);
        if (!dstUnit) continue;
        const nextLayer = srcUnit.layer + 1;
        if (nextLayer > dstUnit.layer && nextLayer <= units.size + 2) {
          dstUnit.layer = nextLayer;
          updated = true;
        }
      }
    }
    if (!updated) break;
  }

  let maxLayer = 0;
  for (const unit of units.values()) {
    maxLayer = Math.max(maxLayer, unit.layer);
  }

  if (model.showFinalArchiveStep) {
    const archiveUnit: UnifiedLayoutUnit = {
      id: ARCHIVE_NODE_ID,
      kind: "archive",
      coreWidth: layout.archiveWidth,
      coreHeight: layout.archiveHeight,
      width: layout.archiveWidth,
      height: layout.archiveHeight,
      x: layout.mainX,
      y: layout.startY,
      layer: maxLayer + 1,
      orderHint: orderCounter,
    };
    units.set(ARCHIVE_NODE_ID, archiveUnit);
    maxLayer = archiveUnit.layer;
  }

  // Group units by layer and assign non-overlapping Y and X coordinates
  const layers = new Map<number, UnifiedLayoutUnit[]>();
  for (const unit of units.values()) {
    const list = layers.get(unit.layer) ?? [];
    list.push(unit);
    layers.set(unit.layer, list);
  }

  let currentY = layout.startY;
  const spineCenterX = layout.mainX + layout.stepWidth / 2;

  for (let l = 0; l <= maxLayer; l += 1) {
    const layerUnits = layers.get(l);
    if (!layerUnits || layerUnits.length === 0) continue;

    layerUnits.sort((a, b) => {
      const aParents = unitParents.get(a.id) ?? [];
      const bParents = unitParents.get(b.id) ?? [];
      const avgX = (pids: string[]) => {
        if (pids.length === 0) return spineCenterX;
        let sum = 0;
        for (const pid of pids) {
          const pu = units.get(pid);
          sum += pu ? pu.x + pu.coreWidth / 2 : spineCenterX;
        }
        return sum / pids.length;
      };
      const diff = avgX(aParents) - avgX(bParents);
      return Math.abs(diff) > 0.5 ? diff : a.orderHint - b.orderHint;
    });

    if (layerUnits.length === 1) {
      const unit = layerUnits[0];
      if (unit.kind === "end") {
        unit.x = Math.round(spineCenterX - unit.coreWidth / 2);
      } else if (unit.kind === "loop_group") {
        unit.x = Math.round(
          Math.min(layout.mainX, spineCenterX - unit.width / 2),
        );
      } else {
        unit.x = layout.mainX;
      }
      unit.y = currentY;
    } else {
      const totalWidth =
        layerUnits.reduce((sum, u) => sum + u.width, 0) +
        (layerUnits.length - 1) * layout.branchHorizontalGap;

      // Center around parent centers when possible
      const parentCenters: number[] = [];
      for (const u of layerUnits) {
        for (const pid of unitParents.get(u.id) ?? []) {
          const pu = units.get(pid);
          if (pu) parentCenters.push(pu.x + pu.coreWidth / 2);
        }
      }
      const targetCenter =
        parentCenters.length > 0
          ? parentCenters.reduce((s, c) => s + c, 0) / parentCenters.length
          : spineCenterX;
      let cursorX = Math.round(targetCenter - totalWidth / 2);

      for (const unit of layerUnits) {
        unit.x = cursorX;
        unit.y = currentY;
        cursorX += unit.width + layout.branchHorizontalGap;
      }
    }

    const layerMaxHeight = Math.max(...layerUnits.map((u) => u.height));
    currentY += layerMaxHeight + layout.verticalGap;
  }

  // Emit Svelte Flow nodes
  const innerRunCoords = new Map<
    string,
    { x: number; y: number; iterIndex: number }
  >();

  for (const unit of units.values()) {
    if (unit.kind === "start" && isRecord(task)) {
      const startNodeId = reserveNodeId(START_NODE_ID, START_NODE_ID, usedIds);
      nodes.push({
        id: startNodeId,
        type: TIMELINE_NODE_TYPE.START,
        position: { x: unit.x, y: unit.y },
        width: unit.coreWidth,
        height: unit.coreHeight,
        zIndex: 2,
        data: buildStartNodeData(task),
      });
    } else if (unit.kind === "worktree") {
      const wtId = reserveNodeId(worktreeKey, worktreeKey, usedIds);
      nodes.push({
        id: wtId,
        type: TIMELINE_NODE_TYPE.STEP,
        position: { x: unit.x, y: unit.y },
        width: unit.coreWidth,
        height: unit.coreHeight,
        zIndex: 2,
        data: {
          step: worktreeStep,
          stepKey: wtId,
          telemetry: null,
          isWorktree: true,
          isPrStep: false,
        },
      });
    } else if (unit.kind === "step" && unit.run) {
      const run = unit.run;
      const stepId = reserveNodeId(run.id, run.stepKey, usedIds);
      nodes.push({
        id: stepId,
        type: TIMELINE_NODE_TYPE.STEP,
        position: { x: unit.x, y: unit.y },
        width: unit.coreWidth,
        height: unit.coreHeight,
        zIndex: 2,
        data: {
          step: run.step,
          stepKey: stepId,
          nodeKey: run.nodeKey,
          telemetry: run.telemetry,
          prEventStep: run.prEventStep,
          isWorktree: false,
          isPrStep: run.step.step_type === "create_pull_request",
        },
      });
      appendSidekickNodesAndEdges({
        parentNodeId: stepId,
        parentX: unit.x,
        parentY: unit.y,
        stepWidth: unit.coreWidth,
        slackStep: run.slackNotifyStep,
        issueUpdateStep: run.issueUpdateStep,
        layout,
        usedIds,
        nodes,
        edges,
      });
    } else if (unit.kind === "loop_group" && unit.loopGroup) {
      const lg = unit.loopGroup;
      const containerId = reserveNodeId(lg.id, lg.id, usedIds);
      nodes.push({
        id: containerId,
        type: TIMELINE_NODE_TYPE.LOOP_GROUP,
        position: { x: unit.x, y: unit.y },
        width: unit.width,
        height: unit.height,
        zIndex: 0,
        data: {
          loopGroup: lg,
          step: lg.loopStep,
          stepKey: lg.loopStep?.step_key ?? containerId,
          groupKey: lg.groupKey,
          label: lg.label,
          iterationCount: lg.iterationCount,
          iterationLimit: lg.iterationLimit,
          exitStatus: lg.exitStatus,
          exitLabel: lg.exitLabel,
          duration: lg.duration,
          totalCost: lg.totalCost,
        },
      });

      const iterLayout = unit.loopIterLayout;
      if (iterLayout) {
        let iterX = unit.x + layout.loopPaddingX;
        const iterStartY =
          unit.y + layout.loopHeaderHeight + layout.loopPaddingTop;

        for (let i = 0; i < lg.iterations.length; i += 1) {
          const iter = lg.iterations[i];
          const colW = iterLayout.iterWidths[i] ?? layout.stepWidth;
          let rowY = iterStartY;

          for (const run of iter.runs) {
            const dims = iterLayout.runDimensions.get(run.id) ?? {
              width: layout.stepWidth,
              height: layout.stepHeight,
              sidekickHeight: 0,
            };
            const runNodeId = reserveNodeId(run.id, run.stepKey, usedIds);
            nodes.push({
              id: runNodeId,
              type: TIMELINE_NODE_TYPE.STEP,
              position: { x: iterX, y: rowY },
              width: dims.width,
              height: dims.height,
              zIndex: 2,
              data: {
                step: run.step,
                stepKey: runNodeId,
                nodeKey: run.nodeKey,
                telemetry: run.telemetry,
                loopGroupKey: lg.groupKey,
                loopContainerId: containerId,
                iterationNumber: iter.iterationNumber,
                prEventStep: run.prEventStep,
                isWorktree: false,
                isPrStep: run.step.step_type === "create_pull_request",
              },
            });
            innerRunCoords.set(runNodeId, {
              x: iterX,
              y: rowY,
              iterIndex: i,
            });
            appendSidekickNodesAndEdges({
              parentNodeId: runNodeId,
              parentX: iterX,
              parentY: rowY,
              stepWidth: dims.width,
              slackStep: run.slackNotifyStep,
              issueUpdateStep: run.issueUpdateStep,
              layout,
              usedIds,
              nodes,
              edges,
            });
            rowY +=
              Math.max(dims.height, dims.sidekickHeight) + layout.loopStepGapY;
          }

          iterX += colW + layout.loopIterGapX;
        }
      }
    } else if (unit.kind === "end" && unit.endNode) {
      const end = unit.endNode;
      const endNodeId = reserveNodeId(end.id, end.id, usedIds);
      nodes.push({
        id: endNodeId,
        type: TIMELINE_NODE_TYPE.END,
        position: { x: unit.x, y: unit.y },
        width: unit.coreWidth,
        height: unit.coreHeight,
        zIndex: 2,
        data: {
          nodeKey: end.nodeKey,
          label: end.label,
          reachedStatus: end.reachedStatus,
          reachedFromRunIds: end.reachedFromRunIds,
        },
      });
    } else if (unit.kind === "archive") {
      const archiveNodeId = reserveNodeId(
        ARCHIVE_NODE_ID,
        ARCHIVE_NODE_ID,
        usedIds,
      );
      nodes.push({
        id: archiveNodeId,
        type: TIMELINE_NODE_TYPE.ARCHIVE,
        position: { x: unit.x, y: unit.y },
        width: unit.coreWidth,
        height: unit.coreHeight,
        zIndex: 2,
        data: {
          task: isRecord(task) ? task : null,
          isArchived: Boolean(model.isArchived),
          isPrMerged: Boolean(model.isPrMerged),
        },
      });
    }
  }

  // Emit edges
  if (units.has(START_NODE_ID)) {
    edges.push(
      createEdge({
        source: START_NODE_ID,
        target: worktreeKey,
        type: TIMELINE_EDGE_TYPE.SEQUENCE,
        animated: worktreeStep?.status === STEP_STATUS.IN_PROGRESS,
      }),
    );
  }

  const nodeIdSet = new Set(nodes.map((n) => n.id));
  for (const t of unified.transitions) {
    if (!nodeIdSet.has(t.sourceId) || !nodeIdSet.has(t.targetId)) continue;
    const srcInner = innerRunCoords.get(t.sourceId);
    const dstInner = innerRunCoords.get(t.targetId);
    const isHorizontalLoopJump = Boolean(
      srcInner &&
      dstInner &&
      runIdToUnitId.get(t.sourceId) === runIdToUnitId.get(t.targetId) &&
      dstInner.iterIndex > srcInner.iterIndex,
    );

    edges.push(
      createEdge({
        source: t.sourceId,
        target: t.targetId,
        type: TIMELINE_EDGE_TYPE.EVENT,
        sourceHandle: isHorizontalLoopJump
          ? TIMELINE_HANDLE.RIGHT
          : TIMELINE_HANDLE.BOTTOM,
        targetHandle: isHorizontalLoopJump
          ? TIMELINE_HANDLE.LEFT
          : TIMELINE_HANDLE.TOP,
        label: t.eventLabel,
        animated: t.animated,
        data: {
          event: t.event,
          eventLabel: t.eventLabel,
          sourceNodeKey: t.sourceNodeKey,
          targetNodeKey: t.targetNodeKey,
          prEventStep: t.prEventStep ?? null,
        },
      }),
    );
  }

  if (units.has(ARCHIVE_NODE_ID)) {
    const archiveSources =
      unified.reachedEndNodes.length > 0
        ? unified.reachedEndNodes.map((e) => e.id)
        : [unified.nodeRuns[unified.nodeRuns.length - 1]?.id ?? worktreeKey];
    for (const src of archiveSources) {
      const resolvedSrc = nodeIdSet.has(src) ? src : worktreeKey;
      if (!nodeIdSet.has(resolvedSrc)) continue;
      edges.push(
        createEdge({
          source: resolvedSrc,
          target: ARCHIVE_NODE_ID,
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

interface LegacyBranchDescriptor {
  event: string;
  entryStep: Record<string, unknown>;
  steps: Record<string, unknown>[];
  isInProgress: boolean;
}

function collectLegacyBranchesByParent(
  model: Partial<TimelineModel> | Record<string, unknown>,
): Record<string, LegacyBranchDescriptor[]> {
  const byParent: Record<string, LegacyBranchDescriptor[]> = {};
  const append = (parentKey: string, branch: LegacyBranchDescriptor) => {
    if (!byParent[parentKey]) byParent[parentKey] = [];
    byParent[parentKey].push(branch);
  };

  const addList = (
    mapRaw: unknown,
    event: string,
    entryField: "reviewStep" | "entryStep",
  ) => {
    if (!isRecord(mapRaw)) return;
    for (const [parentKey, list] of Object.entries(mapRaw)) {
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        if (!isRecord(item) || !isRecord(item[entryField])) continue;
        append(parentKey, {
          event,
          entryStep: item[entryField],
          steps: Array.isArray(item.steps) ? item.steps.filter(isRecord) : [],
          isInProgress: Boolean(item.isInProgress),
        });
      }
    }
  };

  addList(
    model.reviewBranchesByParent,
    GRAPH_EVENT.CODE_REVIEW_ASSIGNED,
    "reviewStep",
  );
  addList(model.conflictBranchesByParent, GRAPH_EVENT.PR_CONFLICT, "entryStep");
  addList(model.mergedBranchesByParent, GRAPH_EVENT.MERGED, "entryStep");
  addList(
    model.actionFailureBranchesByParent,
    GRAPH_EVENT.PR_ACTION_FAILED,
    "entryStep",
  );

  if (isRecord(model.failureBranchesByParent)) {
    for (const [parentKey, item] of Object.entries(
      model.failureBranchesByParent,
    )) {
      if (!isRecord(item) || !isRecord(item.entryStep)) continue;
      append(parentKey, {
        event: GRAPH_EVENT.FAILED,
        entryStep: item.entryStep,
        steps: Array.isArray(item.steps) ? item.steps.filter(isRecord) : [],
        isInProgress: Boolean(item.isInProgress),
      });
    }
  }

  return byParent;
}

function layoutLegacyBranch({
  branch,
  parentId,
  startX,
  startY,
  layout,
  telemetryByStep,
  usedIds,
}: {
  branch: LegacyBranchDescriptor;
  parentId: string | null;
  startX: number;
  startY: number;
  layout: TimelineGraphLayout;
  telemetryByStep: Record<string, unknown>;
  usedIds: Set<string>;
}): {
  nodes: TimelineGraphNode[];
  edges: TimelineGraphEdge[];
  bottomY: number;
} {
  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const chainSteps = [branch.entryStep, ...branch.steps];
  const colStride = layout.stepWidth + layout.branchHorizontalGap;
  let prevNodeId = parentId;

  for (let i = 0; i < chainSteps.length; i += 1) {
    const step = chainSteps[i];
    const rawKey =
      typeof step.step_key === "string" && step.step_key.trim()
        ? step.step_key.trim()
        : `branch_step_${i}`;
    const nodeId = reserveNodeId(step.step_key, rawKey, usedIds);
    const x = startX + i * colStride;

    nodes.push({
      id: nodeId,
      type: TIMELINE_NODE_TYPE.STEP,
      position: { x, y: startY },
      width: layout.stepWidth,
      height: layout.stepHeight,
      zIndex: 2,
      data: {
        step,
        stepKey: nodeId,
        telemetry: telemetryByStep[rawKey] ?? null,
        isWorktree: false,
        isPrStep: false,
      },
    });

    if (prevNodeId) {
      const isEntryEdge = i === 0;
      const edgeEvent = isEntryEdge ? branch.event : GRAPH_EVENT.COMPLETED;
      const edgeLabel = formatWorkflowNodeEventLabel(edgeEvent);
      edges.push(
        createEdge({
          source: prevNodeId,
          target: nodeId,
          type: TIMELINE_EDGE_TYPE.EVENT,
          sourceHandle: TIMELINE_HANDLE.RIGHT,
          targetHandle: TIMELINE_HANDLE.LEFT,
          label: edgeLabel,
          animated:
            (isEntryEdge && branch.isInProgress) ||
            step.status === STEP_STATUS.IN_PROGRESS,
          data: {
            event: edgeEvent,
            eventLabel: edgeLabel,
          },
        }),
      );
    }

    prevNodeId = nodeId;
  }

  return {
    nodes,
    edges,
    bottomY: startY + layout.stepHeight,
  };
}

function layoutLegacyTimelineGraph(
  model: Partial<TimelineModel> | Record<string, unknown>,
  task: Task | Record<string, unknown> | null,
  safeTelemetry: Record<string, unknown>,
  layout: TimelineGraphLayout,
): TimelineGraphResult {
  const slackByParent = isRecord(model.slackNotifyByParent)
    ? model.slackNotifyByParent
    : {};
  const issueUpdateByParent = isRecord(model.issueUpdateByParent)
    ? model.issueUpdateByParent
    : {};
  const legacyBranchesByParent = collectLegacyBranchesByParent(model);
  const timelineSteps = Array.isArray(model.timelineSteps)
    ? model.timelineSteps.filter(isRecord)
    : [];

  const nodes: TimelineGraphNode[] = [];
  const edges: TimelineGraphEdge[] = [];
  const usedIds = new Set<string>();
  const attachedBranchParents = new Set<string>();
  const sideStartX = layout.mainX + layout.stepWidth + layout.horizontalGap;

  let currentY = layout.startY;
  let prevMainNodeId: string | null = null;

  if (isRecord(task)) {
    const startNodeId = reserveNodeId(START_NODE_ID, START_NODE_ID, usedIds);
    nodes.push({
      id: startNodeId,
      type: TIMELINE_NODE_TYPE.START,
      position: { x: layout.mainX, y: currentY },
      width: layout.startWidth,
      height: layout.startHeight,
      zIndex: 2,
      data: buildStartNodeData(task),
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
      zIndex: 2,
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

    const slackStep = isRecord(slackByParent[stepKey])
      ? slackByParent[stepKey]
      : null;
    const issueStep = isRecord(issueUpdateByParent[stepKey])
      ? issueUpdateByParent[stepKey]
      : null;
    if (slackStep || issueStep) {
      appendSidekickNodesAndEdges({
        parentNodeId: stepNodeId,
        parentX: layout.mainX,
        parentY: sideCursorY,
        stepWidth: layout.stepWidth,
        slackStep,
        issueUpdateStep: issueStep,
        layout,
        usedIds,
        nodes,
        edges,
      });
      const sidekickDims = computeSidekickBlockDimensions(
        slackStep,
        issueStep,
        layout,
      );
      const sideBottomY = sideCursorY + sidekickDims.totalHeight;
      rowBottomY = Math.max(rowBottomY, sideBottomY);
      sideCursorY = sideBottomY + layout.branchVerticalGap;
    }

    const attachedBranches = legacyBranchesByParent[stepKey] ?? [];
    if (attachedBranches.length > 0) {
      attachedBranchParents.add(stepKey);
      for (const branch of attachedBranches) {
        const result = layoutLegacyBranch({
          branch,
          parentId: stepNodeId,
          startX: sideStartX,
          startY: sideCursorY,
          layout,
          telemetryByStep: safeTelemetry,
          usedIds,
        });
        nodes.push(...result.nodes);
        edges.push(...result.edges);
        rowBottomY = Math.max(rowBottomY, result.bottomY);
        sideCursorY = result.bottomY + layout.branchVerticalGap;
      }
    }

    prevMainNodeId = stepNodeId;
    currentY = rowBottomY + layout.verticalGap;
  }

  for (const [parentKey, branches] of Object.entries(legacyBranchesByParent)) {
    if (attachedBranchParents.has(parentKey)) continue;
    for (const branch of branches) {
      const result = layoutLegacyBranch({
        branch,
        parentId: null,
        startX: sideStartX,
        startY: currentY,
        layout,
        telemetryByStep: safeTelemetry,
        usedIds,
      });
      nodes.push(...result.nodes);
      edges.push(...result.edges);
      currentY = result.bottomY + layout.verticalGap;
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
      zIndex: 2,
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
 * Maps `deriveTimelineModel` output into positioned graph nodes and event-labeled edges.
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
  const task = isRecord(safeOptions.task) ? safeOptions.task : null;
  const safeTelemetry = isRecord(safeOptions.telemetryByStep)
    ? safeOptions.telemetryByStep
    : {};
  const layout = normalizeLayoutConfig(
    safeOptions.layout as Partial<TimelineGraphLayout> | null | undefined,
  );

  if (isRecord(model.unifiedWorkflow)) {
    return layoutUnifiedWorkflowGraph({
      model: model as TimelineModel,
      unified: model.unifiedWorkflow as TimelineUnifiedWorkflowModel,
      task,
      layout,
    });
  }

  return layoutLegacyTimelineGraph(model, task, safeTelemetry, layout);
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
