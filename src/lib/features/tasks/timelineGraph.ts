import { isRecord } from "$lib/shared/guards.js";
import type {
  GraphEdgeInput,
  GraphNodeInput,
  GraphSize,
} from "$lib/shared/graph";
import {
  ARCHIVE_NODE_ID,
  computeSidekickBlockDimensions,
  formatTimelineEdgeClass,
  measureLoopGroupUnit,
  normalizeLayoutConfig,
  START_NODE_ID,
  TIMELINE_EDGE_MARKER,
  TIMELINE_EDGE_TYPE,
  TIMELINE_FLOW_LAYOUT,
  TIMELINE_GRAPH_LAYOUT,
  TIMELINE_HANDLE,
  TIMELINE_NODE_TYPE,
  timelineGraphRegistry,
  timelineGraphService,
  type BuildTimelineGraphParams,
  type BuildTimelineGraphResult,
  type LayoutTimelineGraphOptions,
  type TimelineArchiveNodeData,
  type TimelineEdgeData,
  type TimelineEdgeType,
  type TimelineEndNodeData,
  type TimelineGraphContext,
  type TimelineGraphEdge,
  type TimelineGraphLayout,
  type TimelineGraphNode,
  type TimelineGraphResult,
  type TimelineHandle,
  type TimelineLoopGroupNodeData,
  type TimelineNodeData,
  type TimelineNodeType,
  type TimelineSidekickNodeData,
  type TimelineStartNodeData,
  type TimelineStepNodeData,
} from "./graph/index.js";
import { STEP_STATUS } from "./stepStatus.js";
import {
  deriveTimelineModel,
  formatWorkflowNodeEventLabel,
  GRAPH_EVENT,
  STEP_TYPE_CREATE_PR,
  type TimelineGraphNodeRun,
  type TimelineLoopGroupRun,
  type TimelineModel,
  type TimelineReachedEndNode,
  type TimelineStepLike,
  type TimelineUnifiedWorkflowModel,
} from "./timeline.js";
import type { Task } from "./types.js";

export {
  ARCHIVE_NODE_ID,
  START_NODE_ID,
  TIMELINE_EDGE_MARKER,
  TIMELINE_EDGE_TYPE,
  TIMELINE_FLOW_LAYOUT,
  TIMELINE_GRAPH_LAYOUT,
  TIMELINE_HANDLE,
  TIMELINE_NODE_TYPE,
  timelineGraphRegistry,
  timelineGraphService,
};
export type {
  BuildTimelineGraphParams,
  BuildTimelineGraphResult,
  LayoutTimelineGraphOptions,
  TimelineEdgeData,
  TimelineEdgeType,
  TimelineGraphBounds,
  TimelineGraphContext,
  TimelineGraphEdge,
  TimelineGraphLayout,
  TimelineGraphNode,
  TimelineGraphResult,
  TimelineHandle,
  TimelineNodeData,
  TimelineNodeType,
} from "./graph/index.js";

type TimelineRawNode = GraphNodeInput<TimelineNodeData>;
type TimelineRawEdge = GraphEdgeInput<TimelineEdgeData>;

function getNodeLayoutSize(
  type: TimelineNodeType,
  data: TimelineNodeData,
  context: TimelineGraphContext,
): GraphSize {
  return timelineGraphRegistry
    .getNodeHandler(type)
    .getLayoutSize(data, context);
}

function reserveUniqueId(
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

function createRawEdge({
  source,
  target,
  type,
  sourceHandle,
  targetHandle,
  label,
  animated = false,
  data = {},
  usedEdgeIds,
}: {
  source: string;
  target: string;
  type: TimelineEdgeType;
  sourceHandle?: TimelineHandle;
  targetHandle?: TimelineHandle;
  label?: string;
  animated?: boolean;
  data?: TimelineEdgeData;
  usedEdgeIds: Set<string>;
}): TimelineRawEdge {
  const eventSegment =
    isRecord(data) && typeof data.event === "string" && data.event
      ? `${data.event}:`
      : "";
  const rawId = `edge:${type}:${eventSegment}${source}->${target}`;
  const id = reserveUniqueId(rawId, rawId, usedEdgeIds);

  return {
    id,
    source,
    target,
    ...(sourceHandle ? { sourceHandle } : {}),
    ...(targetHandle ? { targetHandle } : {}),
    type,
    ...(label ? { label } : {}),
    animated,
    class: formatTimelineEdgeClass(type, data),
    data,
  };
}

function finalizeTimelineGraph(
  nodes: TimelineRawNode[],
  edges: TimelineRawEdge[],
  context: TimelineGraphContext,
): TimelineGraphResult {
  const built = timelineGraphService.buildGraph(
    { nodes, edges },
    { preservePositions: true },
    context,
  );
  if (!built.ok) {
    throw new Error(`Failed to build timeline graph: ${built.error.message}`);
  }

  return {
    nodes: built.value.nodes.map(
      (node) => node as unknown as TimelineGraphNode,
    ),
    edges: built.value.edges.map((edge) => ({
      ...edge,
      markerEnd: { ...TIMELINE_EDGE_MARKER },
    })) as unknown as TimelineGraphEdge[],
    bounds: built.value.bounds,
  };
}

function buildStartNodeData(
  task: Task | Record<string, unknown>,
): TimelineStartNodeData {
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

function appendSidekickNodesAndEdges({
  parentNodeId,
  parentX,
  parentY,
  stepWidth,
  slackStep,
  issueUpdateStep,
  layout,
  context,
  usedNodeIds,
  usedEdgeIds,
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
  context: TimelineGraphContext;
  usedNodeIds: Set<string>;
  usedEdgeIds: Set<string>;
  nodes: TimelineRawNode[];
  edges: TimelineRawEdge[];
}): void {
  const sideStartX = parentX + stepWidth + layout.horizontalGap;
  let sideCursorY = parentY;

  if (isRecord(slackStep)) {
    const notifyNodeId = reserveUniqueId(
      slackStep.step_key,
      `${parentNodeId}_notify`,
      usedNodeIds,
    );
    const data: TimelineSidekickNodeData = {
      step: slackStep,
      stepKey: notifyNodeId,
      parentStepKey: parentNodeId,
    };
    const size = getNodeLayoutSize(
      TIMELINE_NODE_TYPE.SLACK_NOTIFICATION,
      data,
      context,
    );
    nodes.push({
      id: notifyNodeId,
      type: TIMELINE_NODE_TYPE.SLACK_NOTIFICATION,
      position: { x: sideStartX, y: sideCursorY },
      zIndex: 2,
      data,
    });
    edges.push(
      createRawEdge({
        source: parentNodeId,
        target: notifyNodeId,
        type: TIMELINE_EDGE_TYPE.NOTIFICATION,
        animated: slackStep.status === STEP_STATUS.IN_PROGRESS,
        usedEdgeIds,
      }),
    );
    sideCursorY += size.height + layout.branchVerticalGap;
  }

  if (isRecord(issueUpdateStep)) {
    const issueUpdateNodeId = reserveUniqueId(
      issueUpdateStep.step_key,
      `${parentNodeId}_issue_update`,
      usedNodeIds,
    );
    const data: TimelineSidekickNodeData = {
      step: issueUpdateStep,
      stepKey: issueUpdateNodeId,
      parentStepKey: parentNodeId,
    };
    nodes.push({
      id: issueUpdateNodeId,
      type: TIMELINE_NODE_TYPE.ISSUE_UPDATE,
      position: { x: sideStartX, y: sideCursorY },
      zIndex: 2,
      data,
    });
    edges.push(
      createRawEdge({
        source: parentNodeId,
        target: issueUpdateNodeId,
        type: TIMELINE_EDGE_TYPE.NOTIFICATION,
        animated: issueUpdateStep.status === STEP_STATUS.IN_PROGRESS,
        usedEdgeIds,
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

function layoutUnifiedWorkflowGraph({
  model,
  unified,
  task,
  layout,
  context,
}: {
  model: TimelineModel;
  unified: TimelineUnifiedWorkflowModel;
  task: Task | Record<string, unknown> | null;
  layout: TimelineGraphLayout;
  context: TimelineGraphContext;
}): TimelineGraphResult {
  const nodes: TimelineRawNode[] = [];
  const edges: TimelineRawEdge[] = [];
  const usedNodeIds = new Set<string>();
  const usedEdgeIds = new Set<string>();

  const units = new Map<string, UnifiedLayoutUnit>();
  const runIdToUnitId = new Map<string, string>();
  let orderCounter = 0;

  if (isRecord(task)) {
    const startData = buildStartNodeData(task);
    const startSize = getNodeLayoutSize(
      TIMELINE_NODE_TYPE.START,
      startData,
      context,
    );
    units.set(START_NODE_ID, {
      id: START_NODE_ID,
      kind: "start",
      coreWidth: startSize.width,
      coreHeight: startSize.height,
      width: startSize.width,
      height: startSize.height,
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
  const worktreeData: TimelineStepNodeData = {
    step: worktreeStep,
    stepKey: worktreeKey,
    telemetry: null,
    isWorktree: true,
    isPrStep: false,
  };
  const worktreeSize = getNodeLayoutSize(
    TIMELINE_NODE_TYPE.STEP,
    worktreeData,
    context,
  );
  units.set(worktreeKey, {
    id: worktreeKey,
    kind: "worktree",
    coreWidth: worktreeSize.width,
    coreHeight: worktreeSize.height,
    width: worktreeSize.width,
    height: worktreeSize.height,
    x: layout.mainX,
    y: layout.startY,
    layer: isRecord(task) ? 1 : 0,
    orderHint: orderCounter++,
  });

  for (const loopGroup of unified.loopGroups) {
    const measured = measureLoopGroupUnit(loopGroup, task, layout);
    const loopData: TimelineLoopGroupNodeData = {
      loopGroup,
      step: loopGroup.loopStep,
      stepKey: loopGroup.loopStep?.step_key ?? loopGroup.id,
      groupKey: loopGroup.groupKey,
      label: loopGroup.label,
      iterationCount: loopGroup.iterationCount,
      iterationLimit: loopGroup.iterationLimit,
      exitStatus: loopGroup.exitStatus,
      exitLabel: loopGroup.exitLabel,
      duration: loopGroup.duration,
      totalCost: loopGroup.totalCost,
    };
    const loopSize = getNodeLayoutSize(
      TIMELINE_NODE_TYPE.LOOP_GROUP,
      loopData,
      context,
    );
    units.set(loopGroup.id, {
      id: loopGroup.id,
      kind: "loop_group",
      coreWidth: loopSize.width,
      coreHeight: loopSize.height,
      width: loopSize.width,
      height: loopSize.height,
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
    const stepData: TimelineStepNodeData = {
      step: run.step,
      stepKey: run.id,
      nodeKey: run.nodeKey,
      telemetry: run.telemetry,
      prEventStep: run.prEventStep,
      isWorktree: false,
      isPrStep: run.step.step_type === STEP_TYPE_CREATE_PR,
    };
    const coreSize = getNodeLayoutSize(
      TIMELINE_NODE_TYPE.STEP,
      stepData,
      context,
    );
    const sidekick = computeSidekickBlockDimensions(
      run.slackNotifyStep,
      run.issueUpdateStep,
      layout,
    );
    const width = sidekick.hasSidekick
      ? coreSize.width + layout.horizontalGap + layout.notifyWidth
      : coreSize.width;
    const height = Math.max(coreSize.height, sidekick.totalHeight);

    units.set(run.id, {
      id: run.id,
      kind: "step",
      coreWidth: coreSize.width,
      coreHeight: coreSize.height,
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
    const endData: TimelineEndNodeData = {
      nodeKey: endNode.nodeKey,
      label: endNode.label,
      reachedStatus: endNode.reachedStatus,
      reachedFromRunIds: endNode.reachedFromRunIds,
    };
    const endSize = getNodeLayoutSize(TIMELINE_NODE_TYPE.END, endData, context);
    units.set(endNode.id, {
      id: endNode.id,
      kind: "end",
      coreWidth: endSize.width,
      coreHeight: endSize.height,
      width: endSize.width,
      height: endSize.height,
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
    const archiveData: TimelineArchiveNodeData = {
      task: isRecord(task) ? task : null,
      isArchived: Boolean(model.isArchived),
      isPrMerged: Boolean(model.isPrMerged),
    };
    const archiveSize = getNodeLayoutSize(
      TIMELINE_NODE_TYPE.ARCHIVE,
      archiveData,
      context,
    );
    const archiveUnit: UnifiedLayoutUnit = {
      id: ARCHIVE_NODE_ID,
      kind: "archive",
      coreWidth: archiveSize.width,
      coreHeight: archiveSize.height,
      width: archiveSize.width,
      height: archiveSize.height,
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

  // Emit raw graph nodes
  const innerRunCoords = new Map<
    string,
    { x: number; y: number; iterIndex: number }
  >();

  for (const unit of units.values()) {
    if (unit.kind === "start" && isRecord(task)) {
      const startNodeId = reserveUniqueId(
        START_NODE_ID,
        START_NODE_ID,
        usedNodeIds,
      );
      nodes.push({
        id: startNodeId,
        type: TIMELINE_NODE_TYPE.START,
        position: { x: unit.x, y: unit.y },
        zIndex: 2,
        isRoot: true,
        data: buildStartNodeData(task),
      });
    } else if (unit.kind === "worktree") {
      const wtId = reserveUniqueId(worktreeKey, worktreeKey, usedNodeIds);
      nodes.push({
        id: wtId,
        type: TIMELINE_NODE_TYPE.STEP,
        position: { x: unit.x, y: unit.y },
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
      const stepId = reserveUniqueId(run.id, run.stepKey, usedNodeIds);
      nodes.push({
        id: stepId,
        type: TIMELINE_NODE_TYPE.STEP,
        position: { x: unit.x, y: unit.y },
        zIndex: 2,
        data: {
          step: run.step,
          stepKey: stepId,
          nodeKey: run.nodeKey,
          telemetry: run.telemetry,
          prEventStep: run.prEventStep,
          isWorktree: false,
          isPrStep: run.step.step_type === STEP_TYPE_CREATE_PR,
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
        context,
        usedNodeIds,
        usedEdgeIds,
        nodes,
        edges,
      });
    } else if (unit.kind === "loop_group" && unit.loopGroup) {
      const lg = unit.loopGroup;
      const containerId = reserveUniqueId(lg.id, lg.id, usedNodeIds);
      nodes.push({
        id: containerId,
        type: TIMELINE_NODE_TYPE.LOOP_GROUP,
        position: { x: unit.x, y: unit.y },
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
            const runNodeId = reserveUniqueId(run.id, run.stepKey, usedNodeIds);
            nodes.push({
              id: runNodeId,
              type: TIMELINE_NODE_TYPE.STEP,
              position: { x: iterX, y: rowY },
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
                isPrStep: run.step.step_type === STEP_TYPE_CREATE_PR,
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
              context,
              usedNodeIds,
              usedEdgeIds,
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
      const endNodeId = reserveUniqueId(end.id, end.id, usedNodeIds);
      nodes.push({
        id: endNodeId,
        type: TIMELINE_NODE_TYPE.END,
        position: { x: unit.x, y: unit.y },
        zIndex: 2,
        data: {
          nodeKey: end.nodeKey,
          label: end.label,
          reachedStatus: end.reachedStatus,
          reachedFromRunIds: end.reachedFromRunIds,
        },
      });
    } else if (unit.kind === "archive") {
      const archiveNodeId = reserveUniqueId(
        ARCHIVE_NODE_ID,
        ARCHIVE_NODE_ID,
        usedNodeIds,
      );
      nodes.push({
        id: archiveNodeId,
        type: TIMELINE_NODE_TYPE.ARCHIVE,
        position: { x: unit.x, y: unit.y },
        zIndex: 2,
        data: {
          task: isRecord(task) ? task : null,
          isArchived: Boolean(model.isArchived),
          isPrMerged: Boolean(model.isPrMerged),
        },
      });
    }
  }

  // Emit raw graph edges
  if (units.has(START_NODE_ID)) {
    edges.push(
      createRawEdge({
        source: START_NODE_ID,
        target: worktreeKey,
        type: TIMELINE_EDGE_TYPE.SEQUENCE,
        animated: worktreeStep?.status === STEP_STATUS.IN_PROGRESS,
        usedEdgeIds,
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
      createRawEdge({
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
        usedEdgeIds,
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
        createRawEdge({
          source: resolvedSrc,
          target: ARCHIVE_NODE_ID,
          type: TIMELINE_EDGE_TYPE.ARCHIVE,
          usedEdgeIds,
        }),
      );
    }
  }

  return finalizeTimelineGraph(nodes, edges, context);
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
    model.readyForReviewBranchesByParent,
    GRAPH_EVENT.PR_READY_FOR_REVIEW,
    "entryStep",
  );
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
  context,
  telemetryByStep,
  usedNodeIds,
  usedEdgeIds,
}: {
  branch: LegacyBranchDescriptor;
  parentId: string | null;
  startX: number;
  startY: number;
  layout: TimelineGraphLayout;
  context: TimelineGraphContext;
  telemetryByStep: Record<string, unknown>;
  usedNodeIds: Set<string>;
  usedEdgeIds: Set<string>;
}): {
  nodes: TimelineRawNode[];
  edges: TimelineRawEdge[];
  bottomY: number;
} {
  const nodes: TimelineRawNode[] = [];
  const edges: TimelineRawEdge[] = [];
  const chainSteps = [branch.entryStep, ...branch.steps];
  const colStride = layout.stepWidth + layout.branchHorizontalGap;
  let prevNodeId = parentId;
  let maxBottomY = startY + layout.stepHeight;

  for (let i = 0; i < chainSteps.length; i += 1) {
    const step = chainSteps[i];
    const rawKey =
      typeof step.step_key === "string" && step.step_key.trim()
        ? step.step_key.trim()
        : `branch_step_${i}`;
    const nodeId = reserveUniqueId(step.step_key, rawKey, usedNodeIds);
    const x = startX + i * colStride;
    const data: TimelineStepNodeData = {
      step,
      stepKey: nodeId,
      telemetry: telemetryByStep[rawKey] ?? null,
      isWorktree: false,
      isPrStep: false,
    };
    const size = getNodeLayoutSize(TIMELINE_NODE_TYPE.STEP, data, context);
    maxBottomY = Math.max(maxBottomY, startY + size.height);

    nodes.push({
      id: nodeId,
      type: TIMELINE_NODE_TYPE.STEP,
      position: { x, y: startY },
      zIndex: 2,
      data,
    });

    if (prevNodeId) {
      const isEntryEdge = i === 0;
      const edgeEvent = isEntryEdge ? branch.event : GRAPH_EVENT.COMPLETED;
      const edgeLabel = formatWorkflowNodeEventLabel(edgeEvent);
      edges.push(
        createRawEdge({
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
          usedEdgeIds,
        }),
      );
    }

    prevNodeId = nodeId;
  }

  return {
    nodes,
    edges,
    bottomY: maxBottomY,
  };
}

function layoutLegacyTimelineGraph(
  model: Partial<TimelineModel> | Record<string, unknown>,
  task: Task | Record<string, unknown> | null,
  safeTelemetry: Record<string, unknown>,
  layout: TimelineGraphLayout,
  context: TimelineGraphContext,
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

  const nodes: TimelineRawNode[] = [];
  const edges: TimelineRawEdge[] = [];
  const usedNodeIds = new Set<string>();
  const usedEdgeIds = new Set<string>();
  const attachedBranchParents = new Set<string>();
  const sideStartX = layout.mainX + layout.stepWidth + layout.horizontalGap;

  let currentY = layout.startY;
  let prevMainNodeId: string | null = null;

  if (isRecord(task)) {
    const startNodeId = reserveUniqueId(
      START_NODE_ID,
      START_NODE_ID,
      usedNodeIds,
    );
    const startData = buildStartNodeData(task);
    const startSize = getNodeLayoutSize(
      TIMELINE_NODE_TYPE.START,
      startData,
      context,
    );
    nodes.push({
      id: startNodeId,
      type: TIMELINE_NODE_TYPE.START,
      position: { x: layout.mainX, y: currentY },
      zIndex: 2,
      isRoot: true,
      data: startData,
    });
    prevMainNodeId = startNodeId;
    currentY += startSize.height + layout.verticalGap;
  }

  for (let i = 0; i < timelineSteps.length; i += 1) {
    const step = timelineSteps[i];
    const stepKey =
      typeof step.step_key === "string" && step.step_key.trim()
        ? step.step_key.trim()
        : `step_${i}`;
    const stepNodeId = reserveUniqueId(step.step_key, stepKey, usedNodeIds);
    const isPrStep = step.step_type === STEP_TYPE_CREATE_PR;
    const stepData: TimelineStepNodeData = {
      step,
      stepKey: stepNodeId,
      telemetry: safeTelemetry[stepKey] ?? null,
      isWorktree: stepKey === "worktree_created",
      isPrStep,
    };
    const stepSize = getNodeLayoutSize(
      TIMELINE_NODE_TYPE.STEP,
      stepData,
      context,
    );

    nodes.push({
      id: stepNodeId,
      type: TIMELINE_NODE_TYPE.STEP,
      position: { x: layout.mainX, y: currentY },
      zIndex: 2,
      data: stepData,
    });

    if (prevMainNodeId) {
      edges.push(
        createRawEdge({
          source: prevMainNodeId,
          target: stepNodeId,
          type: TIMELINE_EDGE_TYPE.SEQUENCE,
          animated: step.status === STEP_STATUS.IN_PROGRESS,
          usedEdgeIds,
        }),
      );
    }

    let rowBottomY = currentY + stepSize.height;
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
        stepWidth: stepSize.width,
        slackStep,
        issueUpdateStep: issueStep,
        layout,
        context,
        usedNodeIds,
        usedEdgeIds,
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
          context,
          telemetryByStep: safeTelemetry,
          usedNodeIds,
          usedEdgeIds,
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
        context,
        telemetryByStep: safeTelemetry,
        usedNodeIds,
        usedEdgeIds,
      });
      nodes.push(...result.nodes);
      edges.push(...result.edges);
      currentY = result.bottomY + layout.verticalGap;
    }
  }

  if (model.showFinalArchiveStep) {
    const archiveNodeId = reserveUniqueId(
      ARCHIVE_NODE_ID,
      ARCHIVE_NODE_ID,
      usedNodeIds,
    );
    nodes.push({
      id: archiveNodeId,
      type: TIMELINE_NODE_TYPE.ARCHIVE,
      position: { x: layout.mainX, y: currentY },
      zIndex: 2,
      data: {
        task: isRecord(task) ? task : null,
        isArchived: Boolean(model.isArchived),
        isPrMerged: Boolean(model.isPrMerged),
      },
    });
    if (prevMainNodeId) {
      edges.push(
        createRawEdge({
          source: prevMainNodeId,
          target: archiveNodeId,
          type: TIMELINE_EDGE_TYPE.ARCHIVE,
          usedEdgeIds,
        }),
      );
    }
  }

  return finalizeTimelineGraph(nodes, edges, context);
}

/**
 * Maps `deriveTimelineModel` output into positioned graph nodes and event-labeled edges
 * via the shared {@link timelineGraphService}.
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
  const context: TimelineGraphContext = { layout, task };

  if (isRecord(model.unifiedWorkflow)) {
    return layoutUnifiedWorkflowGraph({
      model: model as TimelineModel,
      unified: model.unifiedWorkflow as unknown as TimelineUnifiedWorkflowModel,
      task,
      layout,
      context,
    });
  }

  return layoutLegacyTimelineGraph(model, task, safeTelemetry, layout, context);
}

/**
 * Derives a timeline model from raw task/step inputs and builds its graph layout
 * through the shared {@link timelineGraphService}.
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
    ? (safeParams.telemetryByStep as BuildTimelineGraphParams["telemetryByStep"])
    : {};
  const prDetails = isRecord(safeParams.prDetails)
    ? (safeParams.prDetails as BuildTimelineGraphParams["prDetails"])
    : null;
  const layout = isRecord(safeParams.layout)
    ? (safeParams.layout as BuildTimelineGraphParams["layout"])
    : undefined;

  const model = deriveTimelineModel({
    task,
    steps,
    telemetryByStep,
    prDetails,
  });

  const graph = layoutTimelineGraph(model, {
    task,
    telemetryByStep,
    layout,
  });

  return {
    ...graph,
    model,
  };
}
