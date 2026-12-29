import type { Edge, Node } from "@xyflow/svelte";
import type { ActionMenuEntry } from "$lib/ui";
import {
  isProjectGithubHosting,
  projectSupportsIssueUpdate,
} from "$lib/shared/utils/issueHosting.js";
import {
  buildIndexedAdjacency,
  computeEligibleCandidateIndices,
} from "./loopGroupEligibility.js";
import {
  allocLocalKey,
  createWorkflowStep,
  DEFAULT_LOOP_ITERATION_LIMIT,
  getAllowedEventsForNodeType,
  getWorkflowEventLabel,
  supportsNodeEvent,
  validateWorkflowGraphDraft,
  WORKFLOW_EVENT_DESCRIPTORS,
} from "./stepSchema.js";
import {
  buildStepAddOptions,
  isScriptStepType,
  isStepConfigValid,
  summarizeWorkflowStep,
  WORKFLOW_STEP_TYPE,
  type StepAddOption,
} from "./steps/index.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowAddTarget,
  type WorkflowFormLike,
  type WorkflowFormState,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
  type WorkflowGraphNodeType,
  type WorkflowLoopGroupDraft,
  type WorkflowNodeEvent,
  type WorkflowProjectLike,
  type WorkflowStepAny,
  type WorkflowStepContext,
  type WorkflowStepSummary,
} from "./types.js";

export {
  isProjectGithubHosting,
  isScriptStepType,
  isStepConfigValid,
  projectSupportsIssueUpdate,
  summarizeWorkflowStep,
  WORKFLOW_STEP_TYPE,
};

export const WORKFLOW_NODE_TYPE = Object.freeze({
  START: "workflow_start",
  STEP: "workflow_step",
  END: "workflow_end",
  LOOP_GROUP: "workflow_loop_group",
} as const);

export type WorkflowNodeType =
  (typeof WORKFLOW_NODE_TYPE)[keyof typeof WORKFLOW_NODE_TYPE];

export const WORKFLOW_EDGE_TYPE = Object.freeze({
  EVENT: "workflow_event",
} as const);

export type WorkflowEdgeType =
  (typeof WORKFLOW_EDGE_TYPE)[keyof typeof WORKFLOW_EDGE_TYPE];

export const WORKFLOW_HANDLE = Object.freeze({
  TOP: "top",
  BOTTOM: "bottom",
  LEFT: "left",
  RIGHT: "right",
} as const);

export type WorkflowHandle =
  (typeof WORKFLOW_HANDLE)[keyof typeof WORKFLOW_HANDLE];

export const WORKFLOW_EDGE_MARKER = Object.freeze({
  type: "arrowclosed" as const,
  width: 14,
  height: 14,
});

export const SELECTED_NODE_KIND = Object.freeze({
  START: "start",
  STEP: "step",
  END: "end",
  LOOP_GROUP: "loop_group",
  EDGE: "edge",
} as const);

export type SelectedNodeKind =
  (typeof SELECTED_NODE_KIND)[keyof typeof SELECTED_NODE_KIND];

export const ADD_BRANCH_MODE = Object.freeze({
  PARALLEL: "parallel",
  INSERT: "insert",
} as const);

export type AddBranchMode =
  (typeof ADD_BRANCH_MODE)[keyof typeof ADD_BRANCH_MODE];

export const ADD_OPTION_KIND = Object.freeze({
  STEP: "step",
  END: "end",
  EXISTING: "existing",
} as const);

export type AddOptionKind =
  (typeof ADD_OPTION_KIND)[keyof typeof ADD_OPTION_KIND];

export interface WorkflowGraphLayout {
  readonly mainX: number;
  readonly startY: number;
  readonly stepWidth: number;
  readonly stepHeight: number;
  readonly startHeight: number;
  readonly endWidth: number;
  readonly endHeight: number;
  readonly verticalGap: number;
  readonly horizontalGap: number;
  readonly loopHeaderHeight: number;
  readonly loopPaddingTop: number;
  readonly loopPaddingX: number;
  readonly loopPaddingBottom: number;
  readonly loopBackMarginBottom: number;
  readonly loopInnerVerticalGap: number;
  readonly loopInnerHorizontalGap: number;
}

export const WORKFLOW_GRAPH_LAYOUT: Readonly<WorkflowGraphLayout> =
  Object.freeze({
    mainX: 0,
    startY: 0,
    stepWidth: 340,
    stepHeight: 100,
    startHeight: 100,
    endWidth: 260,
    endHeight: 84,
    verticalGap: 84,
    horizontalGap: 84,
    loopHeaderHeight: 52,
    loopPaddingTop: 18,
    loopPaddingX: 44,
    loopPaddingBottom: 28,
    loopBackMarginBottom: 56,
    loopInnerVerticalGap: 48,
    loopInnerHorizontalGap: 108,
  });

export function nodeCanvasId(nodeKey: string): string {
  return `node:${nodeKey}`;
}

export function loopGroupCanvasId(groupKey: string): string {
  return `loop_group:${groupKey}`;
}

export function edgeCanvasId(localKey: number | string): string {
  return `edge:${localKey}`;
}

export type StartNodeData = {
  nodeKey: string;
  label: string;
  branchTemplate: string;
  baseBranch: string;
  outgoingCount: number;
  isValid: boolean;
  validationError: string | null;
};

export type StepNodeData = {
  nodeKey: string;
  nodeType: WorkflowGraphNodeType;
  label: string;
  loopGroupKey: string | null;
  step: WorkflowStepAny;
  index: number;
  badge: string;
  outgoingCount: number;
  summary: WorkflowStepSummary;
  validationError: string | null;
};

export type EndNodeData = {
  nodeKey: string;
  label: string;
  incomingCount: number;
  isValid: boolean;
  validationError: string | null;
};

export type LoopGroupNodeData = {
  groupKey: string;
  label: string;
  iterationLimit: number | string;
  entryNodeKey: string;
  memberCount: number;
  isValid: boolean;
  validationError: string | null;
};

export type WorkflowEventEdgeData = {
  localKey: number;
  sourceNodeKey: string;
  targetNodeKey: string;
  event: WorkflowNodeEvent;
  eventLabel: string;
  isLoopBack: boolean;
  isExit: boolean;
  isValid: boolean;
  parallelIndex: number;
  parallelCount: number;
  sourceSlotIndex: number;
  sourceSlotCount: number;
  sourceOffset: number;
  targetSlotIndex: number;
  targetSlotCount: number;
  targetOffset: number;
  stepPosition: number;
  labelOffsetX: number;
  labelOffsetY: number;
  loopBackClearance: number;
  loopBackLaneIndex: number;
  loopSkipArcHeight: number;
};

export type WorkflowGraphNode =
  | (Node<StartNodeData, typeof WORKFLOW_NODE_TYPE.START> & {
      width: number;
      height: number;
    })
  | (Node<StepNodeData, typeof WORKFLOW_NODE_TYPE.STEP> & {
      width: number;
      height: number;
    })
  | (Node<EndNodeData, typeof WORKFLOW_NODE_TYPE.END> & {
      width: number;
      height: number;
    })
  | (Node<LoopGroupNodeData, typeof WORKFLOW_NODE_TYPE.LOOP_GROUP> & {
      width: number;
      height: number;
    });

export type WorkflowGraphEdge = Edge<
  WorkflowEventEdgeData,
  typeof WORKFLOW_EDGE_TYPE.EVENT
> & {
  sourceHandle: WorkflowHandle;
  targetHandle: WorkflowHandle;
  markerEnd?: { type: "arrowclosed"; width: number; height: number };
  class: string;
};

export interface WorkflowGraph {
  nodes: WorkflowGraphNode[];
  edges: WorkflowGraphEdge[];
}

function getNodeBaseDimensions(
  nodeType: WorkflowGraphNodeType,
  layout: WorkflowGraphLayout,
): { width: number; height: number } {
  if (nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
    return { width: layout.stepWidth, height: layout.startHeight };
  }
  if (nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
    return { width: layout.endWidth, height: layout.endHeight };
  }
  return { width: layout.stepWidth, height: layout.stepHeight };
}

const LAYOUT_DIRECTION = Object.freeze({
  VERTICAL: "vertical",
  HORIZONTAL: "horizontal",
} as const);

type LayoutDirection = (typeof LAYOUT_DIRECTION)[keyof typeof LAYOUT_DIRECTION];

/**
 * Computes acyclic layers for a directed graph using DFS back-edge removal
 * followed by longest-path topological layering.
 */
function computeLayeredDagPositions(
  itemIds: readonly string[],
  itemSizes: ReadonlyMap<string, { width: number; height: number }>,
  edges: readonly { source: string; target: string }[],
  rootId: string | null,
  startX: number,
  startY: number,
  horizontalGap: number,
  verticalGap: number,
  direction: LayoutDirection = LAYOUT_DIRECTION.VERTICAL,
): {
  positions: Map<string, { x: number; y: number }>;
  layerById: Map<string, number>;
  totalWidth: number;
  totalHeight: number;
} {
  const idSet = new Set(itemIds);
  const adj = new Map<string, string[]>();
  for (const id of itemIds) adj.set(id, []);
  for (const e of edges) {
    if (e.source === e.target) continue;
    if (!idSet.has(e.source) || !idSet.has(e.target)) continue;
    adj.get(e.source)!.push(e.target);
  }

  // Detect DFS back-edges to guarantee an acyclic layering graph.
  const state = new Map<string, number>();
  const backEdges = new Set<string>();
  function dfs(u: string): void {
    state.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const st = state.get(v) ?? 0;
      if (st === 1) {
        backEdges.add(`${u}->${v}`);
      } else if (st === 0) {
        dfs(v);
      }
    }
    state.set(u, 2);
  }
  if (rootId && idSet.has(rootId)) {
    dfs(rootId);
  }
  for (const id of itemIds) {
    if ((state.get(id) ?? 0) === 0) dfs(id);
  }

  const dagAdj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of itemIds) {
    dagAdj.set(id, []);
    inDegree.set(id, 0);
  }
  for (const e of edges) {
    if (e.source === e.target) continue;
    if (!idSet.has(e.source) || !idSet.has(e.target)) continue;
    if (backEdges.has(`${e.source}->${e.target}`)) continue;
    dagAdj.get(e.source)!.push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) ?? 0) + 1);
  }

  // Reachable from root get layered from 0; disconnected nodes placed after reachable layers.
  const reachable = new Set<string>();
  if (rootId && idSet.has(rootId)) {
    const rq = [rootId];
    reachable.add(rootId);
    for (let head = 0; head < rq.length; head += 1) {
      const u = rq[head];
      for (const v of dagAdj.get(u) ?? []) {
        if (!reachable.has(v)) {
          reachable.add(v);
          rq.push(v);
        }
      }
    }
  }

  const layer = new Map<string, number>();
  for (const id of itemIds) layer.set(id, 0);

  const queue: string[] = [];
  for (const id of itemIds) {
    if ((inDegree.get(id) ?? 0) === 0) {
      queue.push(id);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const u = queue[head];
    for (const v of dagAdj.get(u) ?? []) {
      const nextLayer = (layer.get(u) ?? 0) + 1;
      if (nextLayer > (layer.get(v) ?? 0)) {
        layer.set(v, nextLayer);
      }
      const rem = (inDegree.get(v) ?? 0) - 1;
      inDegree.set(v, rem);
      if (rem === 0) queue.push(v);
    }
  }

  if (rootId && reachable.size > 0) {
    let maxReachableLayer = 0;
    for (const id of reachable) {
      maxReachableLayer = Math.max(maxReachableLayer, layer.get(id) ?? 0);
    }
    for (const id of itemIds) {
      if (!reachable.has(id)) {
        layer.set(id, maxReachableLayer + 1 + (layer.get(id) ?? 0));
      }
    }
  }

  const layersMap = new Map<number, string[]>();
  const orderIdx = new Map(itemIds.map((id, i) => [id, i]));
  for (const id of itemIds) {
    const l = layer.get(id) ?? 0;
    const list = layersMap.get(l) ?? [];
    list.push(id);
    layersMap.set(l, list);
  }

  const sortedLayerNums = [...layersMap.keys()].sort((a, b) => a - b);
  const parentMap = new Map<string, string[]>();
  for (const [u, vs] of dagAdj) {
    for (const v of vs) {
      const ps = parentMap.get(v) ?? [];
      ps.push(u);
      parentMap.set(v, ps);
    }
  }

  const isHorizontal = direction === LAYOUT_DIRECTION.HORIZONTAL;
  const mainGap = isHorizontal ? horizontalGap : verticalGap;
  const crossGap = isHorizontal ? verticalGap : horizontalGap;
  const crossDim = (sz: { width: number; height: number }) =>
    isHorizontal ? sz.height : sz.width;
  const mainDim = (sz: { width: number; height: number }) =>
    isHorizontal ? sz.width : sz.height;

  // Order nodes inside each layer by average parent cross-axis slot to minimize edge crossings.
  const slotCross = new Map<string, number>();
  let maxCrossSpan = 0;
  const layerCrossSpans = new Map<number, number>();
  const layerMainSpans = new Map<number, number>();

  for (const l of sortedLayerNums) {
    const list = layersMap.get(l)!;
    list.sort((a, b) => {
      const pa = parentMap.get(a) ?? [];
      const pb = parentMap.get(b) ?? [];
      const avgA =
        pa.length > 0
          ? pa.reduce((sum, p) => sum + (slotCross.get(p) ?? 0), 0) / pa.length
          : (orderIdx.get(a) ?? 0);
      const avgB =
        pb.length > 0
          ? pb.reduce((sum, p) => sum + (slotCross.get(p) ?? 0), 0) / pb.length
          : (orderIdx.get(b) ?? 0);
      if (avgA !== avgB) return avgA - avgB;
      return (orderIdx.get(a) ?? 0) - (orderIdx.get(b) ?? 0);
    });

    let crossSum = 0;
    let maxMain = 0;
    list.forEach((id, idx) => {
      const sz = itemSizes.get(id) ?? { width: 300, height: 96 };
      const cSize = crossDim(sz);
      slotCross.set(id, crossSum + cSize / 2);
      crossSum += cSize + (idx < list.length - 1 ? crossGap : 0);
      maxMain = Math.max(maxMain, mainDim(sz));
    });
    layerCrossSpans.set(l, crossSum);
    layerMainSpans.set(l, maxMain);
    maxCrossSpan = Math.max(maxCrossSpan, crossSum);
  }

  const positions = new Map<string, { x: number; y: number }>();
  const centerCross = (isHorizontal ? startY : startX) + maxCrossSpan / 2;
  let currentMain = isHorizontal ? startX : startY;

  for (let i = 0; i < sortedLayerNums.length; i += 1) {
    const l = sortedLayerNums[i];
    const list = layersMap.get(l)!;
    const crossSpan = layerCrossSpans.get(l) ?? 0;
    const mainSpan = layerMainSpans.get(l) ?? 0;
    let cursorCross = Math.round(centerCross - crossSpan / 2);

    for (const id of list) {
      const sz = itemSizes.get(id) ?? { width: 300, height: 96 };
      const mainOffset = Math.round((mainSpan - mainDim(sz)) / 2);
      positions.set(
        id,
        isHorizontal
          ? { x: currentMain + mainOffset, y: cursorCross }
          : { x: cursorCross, y: currentMain + mainOffset },
      );
      cursorCross += crossDim(sz) + crossGap;
    }

    currentMain += mainSpan + (i < sortedLayerNums.length - 1 ? mainGap : 0);
  }

  return {
    positions,
    layerById: layer,
    totalWidth: isHorizontal ? currentMain - startX : maxCrossSpan,
    totalHeight: isHorizontal ? maxCrossSpan : currentMain - startY,
  };
}

interface LoopGroupInnerLayout {
  group: WorkflowLoopGroupDraft;
  width: number;
  height: number;
  maxMemberBottomY: number;
  memberRelativePositions: Map<string, { x: number; y: number }>;
  memberLayers: Map<string, number>;
  memberCount: number;
}

function computeHandleSlotOffset(
  slotIndex: number,
  slotCount: number,
  spanSize: number,
  isHorizontalHandle: boolean,
): number {
  if (slotCount <= 1) return 0;
  const maxSpread = spanSize * (isHorizontalHandle ? 0.56 : 0.62);
  const idealStep = isHorizontalHandle ? 24 : 44;
  const step = Math.min(idealStep, maxSpread / (slotCount - 1));
  return Math.round((slotIndex - (slotCount - 1) / 2) * step * 10) / 10;
}

function computeEdgeStepPosition(
  parallelIndex: number,
  parallelCount: number,
  sourceSlotIndex: number,
  sourceSlotCount: number,
  targetSlotIndex: number,
  targetSlotCount: number,
): number {
  let laneIndex = 0;
  let laneCount = 1;
  if (parallelCount > 1) {
    laneIndex = parallelIndex;
    laneCount = parallelCount;
  } else if (sourceSlotCount > 1) {
    laneIndex = sourceSlotIndex;
    laneCount = sourceSlotCount;
  } else if (targetSlotCount > 1) {
    laneIndex = targetSlotIndex;
    laneCount = targetSlotCount;
  }
  if (laneCount <= 1) return 0.5;
  const normalized = (laneIndex - (laneCount - 1) / 2) / (laneCount - 1);
  return Math.round((0.5 + normalized * 0.32) * 1000) / 1000;
}

/**
 * Builds the `@xyflow/svelte` graph for a unified workflow definition form.
 */
export function buildWorkflowGraph({
  form,
  project = null,
  context = {},
  layout = WORKFLOW_GRAPH_LAYOUT,
}: {
  form: WorkflowFormLike | null | undefined;
  project?: WorkflowProjectLike;
  context?: WorkflowStepContext;
  layout?: WorkflowGraphLayout;
}): WorkflowGraph {
  const rawNodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const rawEdges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
    ? form.edges
    : [];
  const rawGroups: readonly WorkflowLoopGroupDraft[] = Array.isArray(
    form?.loopGroups,
  )
    ? form.loopGroups
    : [];

  if (rawNodes.length === 0) {
    return { nodes: [], edges: [] };
  }

  const branchTemplate = String(form?.branchTemplate ?? "").trim();
  const baseBranch = String(form?.baseBranch ?? "").trim();
  const issues = validateWorkflowGraphDraft(form);

  const nodeIssues = new Map<string, string>();
  const groupIssues = new Map<string, string>();
  for (const issue of issues) {
    if (issue.nodeKey && !nodeIssues.has(issue.nodeKey)) {
      nodeIssues.set(issue.nodeKey, issue.message);
    }
    if (issue.groupKey && !groupIssues.has(issue.groupKey)) {
      groupIssues.set(issue.groupKey, issue.message);
    }
  }

  const nodeByKey = new Map<string, WorkflowGraphNodeDraft>();
  for (const n of rawNodes) nodeByKey.set(n.nodeKey, n);
  const groupByKey = new Map<string, WorkflowLoopGroupDraft>();
  for (const g of rawGroups) groupByKey.set(g.groupKey, g);

  const outgoingCountByKey = new Map<string, number>();
  const incomingCountByKey = new Map<string, number>();
  for (const edge of rawEdges) {
    outgoingCountByKey.set(
      edge.sourceNodeKey,
      (outgoingCountByKey.get(edge.sourceNodeKey) ?? 0) + 1,
    );
    incomingCountByKey.set(
      edge.targetNodeKey,
      (incomingCountByKey.get(edge.targetNodeKey) ?? 0) + 1,
    );
  }

  // 1. Compute internal layouts for each loop group container.
  const loopLayouts = new Map<string, LoopGroupInnerLayout>();
  const activeGroupForNode = new Map<string, string>();

  for (const group of rawGroups) {
    const members = rawNodes.filter(
      (n) =>
        n.loopGroupKey === group.groupKey &&
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END,
    );
    for (const m of members) {
      activeGroupForNode.set(m.nodeKey, group.groupKey);
    }

    const innerTopY = layout.loopHeaderHeight + layout.loopPaddingTop;
    if (members.length === 0) {
      loopLayouts.set(group.groupKey, {
        group,
        width: layout.stepWidth + layout.loopPaddingX * 2,
        height: innerTopY + layout.endHeight + layout.loopPaddingBottom,
        maxMemberBottomY: innerTopY + layout.endHeight,
        memberRelativePositions: new Map(),
        memberLayers: new Map(),
        memberCount: 0,
      });
      continue;
    }

    const memberIds = members.map((m) => m.nodeKey);
    const memberSet = new Set(memberIds);
    const memberSizes = new Map(
      members.map((m) => [
        m.nodeKey,
        getNodeBaseDimensions(m.nodeType, layout),
      ]),
    );
    const loopBackCount = rawEdges.filter(
      (e) =>
        memberSet.has(e.sourceNodeKey) &&
        e.targetNodeKey === group.entryNodeKey,
    ).length;
    const internalEdges = rawEdges
      .filter(
        (e) =>
          memberSet.has(e.sourceNodeKey) &&
          memberSet.has(e.targetNodeKey) &&
          e.targetNodeKey !== group.entryNodeKey,
      )
      .map((e) => ({ source: e.sourceNodeKey, target: e.targetNodeKey }));

    const innerRoot = memberSet.has(group.entryNodeKey)
      ? group.entryNodeKey
      : memberIds[0];
    const inner = computeLayeredDagPositions(
      memberIds,
      memberSizes,
      internalEdges,
      innerRoot,
      layout.loopPaddingX,
      innerTopY,
      layout.loopInnerHorizontalGap,
      layout.loopInnerVerticalGap,
      LAYOUT_DIRECTION.HORIZONTAL,
    );

    const loopBottomMargin =
      loopBackCount > 0
        ? layout.loopBackMarginBottom + (loopBackCount - 1) * 26
        : 0;
    const maxMemberBottomY = innerTopY + inner.totalHeight;
    loopLayouts.set(group.groupKey, {
      group,
      width:
        Math.max(layout.stepWidth, inner.totalWidth) + layout.loopPaddingX * 2,
      height: maxMemberBottomY + layout.loopPaddingBottom + loopBottomMargin,
      maxMemberBottomY,
      memberRelativePositions: inner.positions,
      memberLayers: inner.layerById,
      memberCount: members.length,
    });
  }

  // 2. Build super-node DAG for outer layout (each loop group becomes one super-node).
  const superItemIds: string[] = [];
  const superItemSizes = new Map<string, { width: number; height: number }>();
  const addedGroups = new Set<string>();

  const toSuperId = (nodeKey: string): string => {
    const gk = activeGroupForNode.get(nodeKey);
    return gk ? `group:${gk}` : `node:${nodeKey}`;
  };

  for (const node of rawNodes) {
    const gk = activeGroupForNode.get(node.nodeKey);
    if (gk) {
      if (!addedGroups.has(gk)) {
        addedGroups.add(gk);
        const gl = loopLayouts.get(gk)!;
        superItemIds.push(`group:${gk}`);
        superItemSizes.set(`group:${gk}`, {
          width: gl.width,
          height: gl.height,
        });
      }
    } else {
      const sid = `node:${node.nodeKey}`;
      superItemIds.push(sid);
      superItemSizes.set(sid, getNodeBaseDimensions(node.nodeType, layout));
    }
  }
  for (const group of rawGroups) {
    if (!addedGroups.has(group.groupKey)) {
      addedGroups.add(group.groupKey);
      const gl = loopLayouts.get(group.groupKey)!;
      superItemIds.push(`group:${group.groupKey}`);
      superItemSizes.set(`group:${group.groupKey}`, {
        width: gl.width,
        height: gl.height,
      });
    }
  }

  const outerEdges = rawEdges
    .filter(
      (e) => nodeByKey.has(e.sourceNodeKey) && nodeByKey.has(e.targetNodeKey),
    )
    .map((e) => ({
      source: toSuperId(e.sourceNodeKey),
      target: toSuperId(e.targetNodeKey),
    }))
    .filter((e) => e.source !== e.target);

  const startNode = rawNodes.find(
    (n) => n.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START,
  );
  const outerRoot = startNode ? toSuperId(startNode.nodeKey) : null;
  const outerLayout = computeLayeredDagPositions(
    superItemIds,
    superItemSizes,
    outerEdges,
    outerRoot,
    layout.mainX,
    layout.startY,
    layout.horizontalGap,
    layout.verticalGap,
  );

  const nodes: WorkflowGraphNode[] = [];

  // 3a. Emit loop group container nodes BEFORE their children (required by @xyflow/svelte parentId).
  for (const group of rawGroups) {
    const gl = loopLayouts.get(group.groupKey)!;
    const pos = outerLayout.positions.get(`group:${group.groupKey}`) ?? {
      x: layout.mainX,
      y: layout.startY,
    };
    const err = groupIssues.get(group.groupKey) ?? null;
    nodes.push({
      id: loopGroupCanvasId(group.groupKey),
      type: WORKFLOW_NODE_TYPE.LOOP_GROUP,
      position: pos,
      width: gl.width,
      height: gl.height,
      zIndex: -1,
      data: {
        groupKey: group.groupKey,
        label: group.label,
        iterationLimit: group.iterationLimit,
        entryNodeKey: group.entryNodeKey,
        memberCount: gl.memberCount,
        isValid: err === null,
        validationError: err,
      },
    });
  }

  // 3b. Emit Start, Step, and End nodes.
  let stepBadgeIndex = 0;
  for (const node of rawNodes) {
    const gk = activeGroupForNode.get(node.nodeKey);
    const parentPos = gk
      ? loopLayouts.get(gk)?.memberRelativePositions.get(node.nodeKey)
      : undefined;
    const position =
      gk && parentPos
        ? parentPos
        : (outerLayout.positions.get(`node:${node.nodeKey}`) ?? {
            x: layout.mainX,
            y: layout.startY,
          });
    const dims = getNodeBaseDimensions(node.nodeType, layout);
    const err = nodeIssues.get(node.nodeKey) ?? null;
    const parentProps = gk
      ? { parentId: loopGroupCanvasId(gk), zIndex: 1 }
      : {};

    if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
      nodes.push({
        id: nodeCanvasId(node.nodeKey),
        type: WORKFLOW_NODE_TYPE.START,
        position,
        width: dims.width,
        height: dims.height,
        data: {
          nodeKey: node.nodeKey,
          label: node.label,
          branchTemplate,
          baseBranch,
          outgoingCount: outgoingCountByKey.get(node.nodeKey) ?? 0,
          isValid: branchTemplate.length > 0 && err === null,
          validationError: err,
        },
      });
    } else if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
      nodes.push({
        id: nodeCanvasId(node.nodeKey),
        type: WORKFLOW_NODE_TYPE.END,
        position,
        width: dims.width,
        height: dims.height,
        data: {
          nodeKey: node.nodeKey,
          label: node.label,
          incomingCount: incomingCountByKey.get(node.nodeKey) ?? 0,
          isValid: err === null,
          validationError: err,
        },
      });
    } else {
      stepBadgeIndex += 1;
      const stepInput: WorkflowStepAny = node.step ?? {
        localKey: node.localKey,
        stepType: node.nodeType,
        label: node.label,
        command: "",
      };
      const summary = summarizeWorkflowStep(stepInput, { project, context });
      nodes.push({
        id: nodeCanvasId(node.nodeKey),
        type: WORKFLOW_NODE_TYPE.STEP,
        position,
        width: dims.width,
        height: dims.height,
        ...parentProps,
        data: {
          nodeKey: node.nodeKey,
          nodeType: node.nodeType,
          label: node.label,
          loopGroupKey: node.loopGroupKey,
          step: stepInput,
          index: stepBadgeIndex - 1,
          badge: String(stepBadgeIndex),
          outgoingCount: outgoingCountByKey.get(node.nodeKey) ?? 0,
          summary,
          validationError: err,
        },
      });
    }
  }

  // 4. Emit event edges (including distributed handle slots, loop-back clearance, and exit flags).
  const nodeAbsBounds = new Map<
    string,
    {
      width: number;
      height: number;
      absX: number;
      absY: number;
      absCenterX: number;
      absCenterY: number;
    }
  >();
  for (const node of rawNodes) {
    const gk = activeGroupForNode.get(node.nodeKey);
    const dims = getNodeBaseDimensions(node.nodeType, layout);
    let absX: number;
    let absY: number;
    if (gk) {
      const groupPos = outerLayout.positions.get(`group:${gk}`) ?? {
        x: layout.mainX,
        y: layout.startY,
      };
      const relPos = loopLayouts
        .get(gk)
        ?.memberRelativePositions.get(node.nodeKey) ?? { x: 0, y: 0 };
      absX = groupPos.x + relPos.x;
      absY = groupPos.y + relPos.y;
    } else {
      const pos = outerLayout.positions.get(`node:${node.nodeKey}`) ?? {
        x: layout.mainX,
        y: layout.startY,
      };
      absX = pos.x;
      absY = pos.y;
    }
    nodeAbsBounds.set(node.nodeKey, {
      width: dims.width,
      height: dims.height,
      absX,
      absY,
      absCenterX: absX + dims.width / 2,
      absCenterY: absY + dims.height / 2,
    });
  }

  interface EdgePlan {
    edge: WorkflowGraphEdgeDraft;
    src: WorkflowGraphNodeDraft;
    tgt: WorkflowGraphNodeDraft;
    isLoopBack: boolean;
    isInternalLoopForward: boolean;
    isExit: boolean;
    isValid: boolean;
    sourceHandle: WorkflowHandle;
    targetHandle: WorkflowHandle;
    parallelIndex: number;
    parallelCount: number;
    sourceSlotIndex: number;
    sourceSlotCount: number;
    targetSlotIndex: number;
    targetSlotCount: number;
    loopBackLaneIndex: number;
  }

  const pairTotals = new Map<string, number>();
  for (const edge of rawEdges) {
    if (
      !nodeByKey.has(edge.sourceNodeKey) ||
      !nodeByKey.has(edge.targetNodeKey)
    ) {
      continue;
    }
    const pairKey = `${edge.sourceNodeKey}->${edge.targetNodeKey}`;
    pairTotals.set(pairKey, (pairTotals.get(pairKey) ?? 0) + 1);
  }
  const pairCounters = new Map<string, number>();
  const loopBackCounters = new Map<string, number>();
  const plans: EdgePlan[] = [];

  for (const edge of rawEdges) {
    const src = nodeByKey.get(edge.sourceNodeKey);
    const tgt = nodeByKey.get(edge.targetNodeKey);
    if (!src || !tgt) continue;

    const pairKey = `${edge.sourceNodeKey}->${edge.targetNodeKey}`;
    const parallelIndex = pairCounters.get(pairKey) ?? 0;
    pairCounters.set(pairKey, parallelIndex + 1);
    const parallelCount = pairTotals.get(pairKey) ?? 1;

    const srcGroup = src.loopGroupKey;
    const tgtGroup = tgt.loopGroupKey;
    const inSameGroup = Boolean(srcGroup && srcGroup === tgtGroup);
    const isLoopBack = Boolean(
      inSameGroup &&
      srcGroup &&
      groupByKey.get(srcGroup)?.entryNodeKey === tgt.nodeKey,
    );
    const isInternalLoopForward = Boolean(inSameGroup && !isLoopBack);
    const isExit = Boolean(srcGroup && srcGroup !== tgtGroup);
    const isValid =
      src.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END &&
      supportsNodeEvent(src.nodeType, edge.event);

    const isHorizontalEdge = isLoopBack || isInternalLoopForward;
    const sourceHandle = isHorizontalEdge
      ? WORKFLOW_HANDLE.RIGHT
      : WORKFLOW_HANDLE.BOTTOM;
    const targetHandle = isHorizontalEdge
      ? WORKFLOW_HANDLE.LEFT
      : WORKFLOW_HANDLE.TOP;

    let loopBackLaneIndex = 0;
    if (isLoopBack && srcGroup) {
      loopBackLaneIndex = loopBackCounters.get(srcGroup) ?? 0;
      loopBackCounters.set(srcGroup, loopBackLaneIndex + 1);
    }

    plans.push({
      edge,
      src,
      tgt,
      isLoopBack,
      isInternalLoopForward,
      isExit,
      isValid,
      sourceHandle,
      targetHandle,
      parallelIndex,
      parallelCount,
      sourceSlotIndex: 0,
      sourceSlotCount: 1,
      targetSlotIndex: 0,
      targetSlotCount: 1,
      loopBackLaneIndex,
    });
  }

  const bySourceHandle = new Map<string, EdgePlan[]>();
  const byTargetHandle = new Map<string, EdgePlan[]>();
  for (const plan of plans) {
    const sk = `${plan.edge.sourceNodeKey}::${plan.sourceHandle}`;
    const tk = `${plan.edge.targetNodeKey}::${plan.targetHandle}`;
    const sList = bySourceHandle.get(sk) ?? [];
    sList.push(plan);
    bySourceHandle.set(sk, sList);
    const tList = byTargetHandle.get(tk) ?? [];
    tList.push(plan);
    byTargetHandle.set(tk, tList);
  }

  for (const list of bySourceHandle.values()) {
    const isHoriz =
      list[0].sourceHandle === WORKFLOW_HANDLE.LEFT ||
      list[0].sourceHandle === WORKFLOW_HANDLE.RIGHT;
    list.sort((a, b) => {
      if (isHoriz) {
        const loopOrder = (a.isLoopBack ? 1 : 0) - (b.isLoopBack ? 1 : 0);
        if (loopOrder !== 0) return loopOrder;
      }
      const bA = nodeAbsBounds.get(a.edge.targetNodeKey)!;
      const bB = nodeAbsBounds.get(b.edge.targetNodeKey)!;
      const coordDiff = isHoriz
        ? bA.absCenterY - bB.absCenterY
        : bA.absCenterX - bB.absCenterX;
      if (coordDiff !== 0) return coordDiff;
      return a.edge.localKey - b.edge.localKey;
    });
    list.forEach((plan, idx) => {
      plan.sourceSlotIndex = idx;
      plan.sourceSlotCount = list.length;
    });
  }

  for (const list of byTargetHandle.values()) {
    const isHoriz =
      list[0].targetHandle === WORKFLOW_HANDLE.LEFT ||
      list[0].targetHandle === WORKFLOW_HANDLE.RIGHT;
    list.sort((a, b) => {
      if (isHoriz) {
        const loopOrder = (a.isLoopBack ? 1 : 0) - (b.isLoopBack ? 1 : 0);
        if (loopOrder !== 0) return loopOrder;
      }
      const bA = nodeAbsBounds.get(a.edge.sourceNodeKey)!;
      const bB = nodeAbsBounds.get(b.edge.sourceNodeKey)!;
      const coordDiff = isHoriz
        ? bA.absCenterY - bB.absCenterY
        : bA.absCenterX - bB.absCenterX;
      if (coordDiff !== 0) return coordDiff;
      return a.edge.localKey - b.edge.localKey;
    });
    list.forEach((plan, idx) => {
      plan.targetSlotIndex = idx;
      plan.targetSlotCount = list.length;
    });
  }

  const edges: WorkflowGraphEdge[] = [];

  for (const plan of plans) {
    const { edge, src, tgt } = plan;
    const srcBounds = nodeAbsBounds.get(edge.sourceNodeKey)!;
    const tgtBounds = nodeAbsBounds.get(edge.targetNodeKey)!;
    const isSrcHoriz =
      plan.sourceHandle === WORKFLOW_HANDLE.LEFT ||
      plan.sourceHandle === WORKFLOW_HANDLE.RIGHT;
    const isTgtHoriz =
      plan.targetHandle === WORKFLOW_HANDLE.LEFT ||
      plan.targetHandle === WORKFLOW_HANDLE.RIGHT;

    const sourceOffset = computeHandleSlotOffset(
      plan.sourceSlotIndex,
      plan.sourceSlotCount,
      isSrcHoriz ? srcBounds.height : srcBounds.width,
      isSrcHoriz,
    );
    const targetOffset = computeHandleSlotOffset(
      plan.targetSlotIndex,
      plan.targetSlotCount,
      isTgtHoriz ? tgtBounds.height : tgtBounds.width,
      isTgtHoriz,
    );
    const stepPosition = computeEdgeStepPosition(
      plan.parallelIndex,
      plan.parallelCount,
      plan.sourceSlotIndex,
      plan.sourceSlotCount,
      plan.targetSlotIndex,
      plan.targetSlotCount,
    );

    const parallelCentered =
      plan.parallelCount > 1
        ? plan.parallelIndex - (plan.parallelCount - 1) / 2
        : 0;
    const labelOffsetX =
      plan.isInternalLoopForward && plan.parallelCount > 1
        ? Math.round(parallelCentered * 28)
        : 0;
    const labelOffsetY =
      plan.parallelCount > 1
        ? Math.round(parallelCentered * (plan.isInternalLoopForward ? 18 : 26))
        : 0;

    let loopBackClearance = 0;
    if (plan.isLoopBack && src.loopGroupKey) {
      const gl = loopLayouts.get(src.loopGroupKey);
      const groupPos = outerLayout.positions.get(`group:${src.loopGroupKey}`);
      if (gl && groupPos) {
        const maxMemberAbsBottomY = groupPos.y + gl.maxMemberBottomY;
        const srcHandleY = srcBounds.absCenterY + sourceOffset;
        const tgtHandleY = tgtBounds.absCenterY + targetOffset;
        loopBackClearance = Math.max(
          56,
          Math.round(
            maxMemberAbsBottomY + 26 - Math.max(srcHandleY, tgtHandleY),
          ),
        );
      } else {
        loopBackClearance = 76;
      }
    }

    let loopSkipArcHeight = 0;
    if (plan.isInternalLoopForward && src.loopGroupKey) {
      const gl = loopLayouts.get(src.loopGroupKey);
      const srcLayer = gl?.memberLayers.get(src.nodeKey) ?? 0;
      const tgtLayer = gl?.memberLayers.get(tgt.nodeKey) ?? 0;
      if (
        tgtLayer - srcLayer > 1 &&
        Math.abs(srcBounds.absCenterY - tgtBounds.absCenterY) <
          srcBounds.height * 0.6
      ) {
        loopSkipArcHeight = Math.round(srcBounds.height / 2 + 22);
      }
    }

    edges.push({
      id: edgeCanvasId(edge.localKey),
      source: nodeCanvasId(edge.sourceNodeKey),
      target: nodeCanvasId(edge.targetNodeKey),
      sourceHandle: plan.sourceHandle,
      targetHandle: plan.targetHandle,
      type: WORKFLOW_EDGE_TYPE.EVENT,
      markerEnd: { ...WORKFLOW_EDGE_MARKER },
      class: `workflow-edge workflow-edge--${edge.event}${plan.isLoopBack ? " workflow-edge--loop-back" : ""}${plan.isExit ? " workflow-edge--exit" : ""}${!plan.isValid ? " workflow-edge--invalid" : ""}`,
      data: {
        localKey: edge.localKey,
        sourceNodeKey: edge.sourceNodeKey,
        targetNodeKey: edge.targetNodeKey,
        event: edge.event,
        eventLabel: getWorkflowEventLabel(edge.event),
        isLoopBack: plan.isLoopBack,
        isExit: plan.isExit,
        isValid: plan.isValid,
        parallelIndex: plan.parallelIndex,
        parallelCount: plan.parallelCount,
        sourceSlotIndex: plan.sourceSlotIndex,
        sourceSlotCount: plan.sourceSlotCount,
        sourceOffset,
        targetSlotIndex: plan.targetSlotIndex,
        targetSlotCount: plan.targetSlotCount,
        targetOffset,
        stepPosition,
        labelOffsetX,
        labelOffsetY,
        loopBackClearance,
        loopBackLaneIndex: plan.loopBackLaneIndex,
        loopSkipArcHeight,
      },
    });
  }

  return { nodes, edges };
}

export interface AddDialogEventOption {
  event: WorkflowNodeEvent;
  label: string;
  description: string;
  existingEdgeCount: number;
  hasSingleEndTarget: boolean;
}

export interface AddDialogEndOption {
  id: typeof ADD_OPTION_KIND.END;
  kind: typeof ADD_OPTION_KIND.END;
  label: string;
  description: string;
}

export interface AddDialogExistingNodeOption {
  id: string;
  kind: typeof ADD_OPTION_KIND.EXISTING;
  nodeKey: string;
  nodeType: WorkflowGraphNodeType;
  label: string;
  loopGroupKey: string | null;
  alreadyConnectedByEvent: Record<string, boolean>;
}

export interface AddableOptionsResult {
  sourceNodeKey: string;
  sourceNodeLabel: string;
  sourceNodeType: WorkflowGraphNodeType | null;
  sourceLoopGroupKey: string | null;
  title: string;
  description: string;
  allowedEvents: AddDialogEventOption[];
  defaultEvent: WorkflowNodeEvent;
  stepOptions: StepAddOption[];
  endOption: AddDialogEndOption;
  existingNodeOptions: AddDialogExistingNodeOption[];
}

export function getGraphNodeDisplayTitle(
  node: WorkflowGraphNodeDraft,
  opts: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
): string {
  if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
    return String(node.label ?? "").trim() || "Input Task";
  }
  if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
    return String(node.label ?? "").trim() || "End";
  }
  if (node.step) {
    return summarizeWorkflowStep(
      { ...node.step, label: node.label || node.step.label },
      opts,
    ).title;
  }
  return String(node.label ?? "").trim() || node.nodeKey;
}

/**
 * Computes valid triggering events, new step/end options, and existing target
 * nodes for `AddWorkflowNodeDialog`.
 */
export function getAddableOptionsForTarget({
  target,
  form,
  project = null,
  context = {},
}: {
  target: WorkflowAddTarget | null | undefined;
  form: WorkflowFormLike | null | undefined;
  project?: WorkflowProjectLike;
  context?: WorkflowStepContext;
}): AddableOptionsResult {
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const edges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
    ? form.edges
    : [];
  const sourceNode = target?.sourceNodeKey
    ? nodes.find((n) => n.nodeKey === target.sourceNodeKey)
    : undefined;

  if (!target || !sourceNode) {
    return {
      sourceNodeKey: "",
      sourceNodeLabel: "",
      sourceNodeType: null,
      sourceLoopGroupKey: null,
      title: "Add Branch or Node",
      description: "",
      allowedEvents: [],
      defaultEvent: WORKFLOW_NODE_EVENT.COMPLETED,
      stepOptions: [],
      endOption: {
        id: ADD_OPTION_KIND.END,
        kind: ADD_OPTION_KIND.END,
        label: "End Node",
        description: "Terminate this workflow branch.",
      },
      existingNodeOptions: [],
    };
  }

  const nodeByKey = new Map(nodes.map((n) => [n.nodeKey, n]));
  const sourceNodeLabel = getGraphNodeDisplayTitle(sourceNode, {
    project,
    context,
  });
  const rawAllowed = getAllowedEventsForNodeType(sourceNode.nodeType);
  const allowedEvents: AddDialogEventOption[] = rawAllowed.map((ev) => {
    const matching = edges.filter(
      (e) => e.sourceNodeKey === sourceNode.nodeKey && e.event === ev,
    );
    const hasSingleEndTarget =
      matching.length === 1 &&
      nodeByKey.get(matching[0].targetNodeKey)?.nodeType ===
        WORKFLOW_GRAPH_NODE_TYPE.END;
    return {
      event: ev,
      label: WORKFLOW_EVENT_DESCRIPTORS[ev].label,
      description: WORKFLOW_EVENT_DESCRIPTORS[ev].description,
      existingEdgeCount: matching.length,
      hasSingleEndTarget,
    };
  });

  const defaultEvent =
    target.defaultEvent && rawAllowed.includes(target.defaultEvent)
      ? target.defaultEvent
      : (rawAllowed[0] ?? WORKFLOW_NODE_EVENT.COMPLETED);

  const existingNodeOptions: AddDialogExistingNodeOption[] = nodes
    .filter((n) => n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START)
    .map((n) => {
      const alreadyConnectedByEvent: Record<string, boolean> = {};
      for (const ev of rawAllowed) {
        alreadyConnectedByEvent[ev] = edges.some(
          (e) =>
            e.sourceNodeKey === sourceNode.nodeKey &&
            e.event === ev &&
            e.targetNodeKey === n.nodeKey,
        );
      }
      return {
        id: `existing:${n.nodeKey}`,
        kind: ADD_OPTION_KIND.EXISTING,
        nodeKey: n.nodeKey,
        nodeType: n.nodeType,
        label: getGraphNodeDisplayTitle(n, { project, context }),
        loopGroupKey: n.loopGroupKey,
        alreadyConnectedByEvent,
      };
    });

  return {
    sourceNodeKey: sourceNode.nodeKey,
    sourceNodeLabel,
    sourceNodeType: sourceNode.nodeType,
    sourceLoopGroupKey: sourceNode.loopGroupKey,
    title: `Add Branch from ${sourceNodeLabel}`,
    description:
      "Choose a triggering event and attach a new step, end node, or existing target.",
    allowedEvents,
    defaultEvent,
    stepOptions: buildStepAddOptions({ project, context, kind: "step" }),
    endOption: {
      id: ADD_OPTION_KIND.END,
      kind: ADD_OPTION_KIND.END,
      label: "End Node",
      description: "Add a new terminal end node for this branch.",
    },
    existingNodeOptions,
  };
}

function allocUniqueNodeKey(
  nodes: readonly WorkflowGraphNodeDraft[],
  prefix: string,
): string {
  const existing = new Set(nodes.map((n) => n.nodeKey));
  let idx = 1;
  while (existing.has(`${prefix}_${idx}`)) {
    idx += 1;
  }
  return `${prefix}_${idx}`;
}

function allocUniqueGroupKey(
  groups: readonly WorkflowLoopGroupDraft[],
  prefix: string = "loop",
): string {
  const existing = new Set(groups.map((g) => g.groupKey));
  let idx = 1;
  while (existing.has(`${prefix}_${idx}`)) {
    idx += 1;
  }
  return `${prefix}_${idx}`;
}

export type AddOptionInput =
  | {
      kind: typeof ADD_OPTION_KIND.STEP;
      stepType: string;
      label?: string;
      loopGroupKey?: string | null;
    }
  | { kind: typeof ADD_OPTION_KIND.END; label?: string }
  | { kind: typeof ADD_OPTION_KIND.EXISTING; targetNodeKey: string };

export interface ApplyAddOptionParams {
  form: WorkflowFormLike;
  sourceNodeKey: string;
  event: WorkflowNodeEvent;
  option: AddOptionInput;
  branchMode?: AddBranchMode;
  autoConnectEnd?: boolean;
  context?: WorkflowStepContext;
}

export interface ApplyAddOptionResult {
  nodes: WorkflowGraphNodeDraft[];
  edges: WorkflowGraphEdgeDraft[];
  loopGroups: WorkflowLoopGroupDraft[];
  selectedNodeId: string | null;
}

/**
 * Applies a confirmed option from `AddWorkflowNodeDialog` to the unified graph.
 */
export function applyAddOption({
  form,
  sourceNodeKey,
  event,
  option,
  branchMode,
  autoConnectEnd = false,
  context = {},
}: ApplyAddOptionParams): ApplyAddOptionResult {
  const nodes: WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? [...form.nodes]
    : [];
  const edges: WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
    ? [...form.edges]
    : [];
  const loopGroups: WorkflowLoopGroupDraft[] = Array.isArray(form?.loopGroups)
    ? [...form.loopGroups]
    : [];

  const sourceNode = nodes.find((n) => n.nodeKey === sourceNodeKey);
  if (!sourceNode || !supportsNodeEvent(sourceNode.nodeType, event)) {
    return { nodes, edges, loopGroups, selectedNodeId: null };
  }

  if (option.kind === ADD_OPTION_KIND.EXISTING) {
    const targetExists = nodes.some(
      (n) =>
        n.nodeKey === option.targetNodeKey &&
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START,
    );
    const duplicate = edges.some(
      (e) =>
        e.sourceNodeKey === sourceNodeKey &&
        e.event === event &&
        e.targetNodeKey === option.targetNodeKey,
    );
    if (!targetExists || duplicate) {
      return { nodes, edges, loopGroups, selectedNodeId: null };
    }
    edges.push({
      localKey: allocLocalKey(),
      sourceNodeKey,
      event,
      targetNodeKey: option.targetNodeKey,
    });
    return {
      nodes,
      edges,
      loopGroups,
      selectedNodeId: nodeCanvasId(option.targetNodeKey),
    };
  }

  if (option.kind === ADD_OPTION_KIND.END) {
    const endKey = allocUniqueNodeKey(nodes, "end");
    const newEnd: WorkflowGraphNodeDraft = {
      localKey: allocLocalKey(),
      nodeKey: endKey,
      nodeType: WORKFLOW_GRAPH_NODE_TYPE.END,
      label: String(option.label ?? "").trim(),
      loopGroupKey: null,
      step: null,
    };
    nodes.push(newEnd);
    edges.push({
      localKey: allocLocalKey(),
      sourceNodeKey,
      event,
      targetNodeKey: endKey,
    });
    return {
      nodes,
      edges,
      loopGroups,
      selectedNodeId: nodeCanvasId(endKey),
    };
  }

  // option.kind === "step"
  const stepDraft = createWorkflowStep(option.stepType, context);
  const newNodeKey = allocUniqueNodeKey(nodes, "step");
  const loopGroupKey =
    option.loopGroupKey !== undefined
      ? option.loopGroupKey
      : sourceNode.loopGroupKey;
  const newNode: WorkflowGraphNodeDraft = {
    localKey: stepDraft.localKey,
    nodeKey: newNodeKey,
    nodeType: option.stepType as WorkflowGraphNodeType,
    label: String(option.label ?? "").trim(),
    loopGroupKey: loopGroupKey ?? null,
    step: stepDraft,
  };
  nodes.push(newNode);

  const matchingEdgeIdx = edges.findIndex(
    (e) => e.sourceNodeKey === sourceNodeKey && e.event === event,
  );
  const shouldInsert =
    branchMode === ADD_BRANCH_MODE.INSERT && matchingEdgeIdx >= 0;

  if (shouldInsert) {
    const oldTarget = edges[matchingEdgeIdx].targetNodeKey;
    edges[matchingEdgeIdx] = {
      ...edges[matchingEdgeIdx],
      targetNodeKey: newNodeKey,
    };
    edges.push({
      localKey: allocLocalKey(),
      sourceNodeKey: newNodeKey,
      event: WORKFLOW_NODE_EVENT.COMPLETED,
      targetNodeKey: oldTarget,
    });
  } else {
    edges.push({
      localKey: allocLocalKey(),
      sourceNodeKey,
      event,
      targetNodeKey: newNodeKey,
    });
    if (autoConnectEnd) {
      const firstEnd = nodes.find(
        (n) => n.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END,
      );
      if (firstEnd) {
        edges.push({
          localKey: allocLocalKey(),
          sourceNodeKey: newNodeKey,
          event: WORKFLOW_NODE_EVENT.COMPLETED,
          targetNodeKey: firstEnd.nodeKey,
        });
      }
    }
  }

  return {
    nodes,
    edges,
    loopGroups,
    selectedNodeId: nodeCanvasId(newNodeKey),
  };
}

export type SelectedNode =
  | {
      kind: typeof SELECTED_NODE_KIND.START;
      nodeId: string;
      node: WorkflowGraphNodeDraft;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.STEP;
      nodeId: string;
      node: WorkflowGraphNodeDraft;
      step: WorkflowStepAny;
      index: number;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.END;
      nodeId: string;
      node: WorkflowGraphNodeDraft;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.LOOP_GROUP;
      nodeId: string;
      group: WorkflowLoopGroupDraft;
    }
  | {
      kind: typeof SELECTED_NODE_KIND.EDGE;
      nodeId: string;
      edge: WorkflowGraphEdgeDraft;
    };

/**
 * Resolves a selected canvas node or edge ID to its underlying entity in `form`.
 */
export function resolveSelectedNode(
  form: WorkflowFormLike | null | undefined,
  selectedId: string | null | undefined,
): SelectedNode | null {
  if (!selectedId) return null;
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const edges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
    ? form.edges
    : [];
  const loopGroups: readonly WorkflowLoopGroupDraft[] = Array.isArray(
    form?.loopGroups,
  )
    ? form.loopGroups
    : [];

  let stepIdx = 0;
  for (const node of nodes) {
    const cid = nodeCanvasId(node.nodeKey);
    if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
      if (selectedId === cid) {
        return { kind: SELECTED_NODE_KIND.START, nodeId: cid, node };
      }
    } else if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
      if (selectedId === cid) {
        return { kind: SELECTED_NODE_KIND.END, nodeId: cid, node };
      }
    } else {
      if (selectedId === cid) {
        return {
          kind: SELECTED_NODE_KIND.STEP,
          nodeId: cid,
          node,
          step: node.step ?? {
            localKey: node.localKey,
            stepType: node.nodeType,
            label: node.label,
            command: "",
          },
          index: stepIdx,
        };
      }
      stepIdx += 1;
    }
  }

  for (const group of loopGroups) {
    const gid = loopGroupCanvasId(group.groupKey);
    if (selectedId === gid) {
      return { kind: SELECTED_NODE_KIND.LOOP_GROUP, nodeId: gid, group };
    }
  }

  for (const edge of edges) {
    const eid = edgeCanvasId(edge.localKey);
    if (selectedId === eid) {
      return { kind: SELECTED_NODE_KIND.EDGE, nodeId: eid, edge };
    }
  }

  return null;
}

/**
 * Returns the drawer title for a resolved selected workflow entity.
 */
export function getSelectedNodeTitle(
  selected: SelectedNode | null | undefined,
  {
    project = null,
    context = {},
  }: { project?: WorkflowProjectLike; context?: WorkflowStepContext } = {},
): string {
  if (!selected) return "";
  switch (selected.kind) {
    case SELECTED_NODE_KIND.START:
      return String(selected.node.label ?? "").trim() || "Input Task";
    case SELECTED_NODE_KIND.END:
      return String(selected.node.label ?? "").trim() || "End Node";
    case SELECTED_NODE_KIND.STEP:
      return summarizeWorkflowStep(
        { ...selected.step, label: selected.node.label || selected.step.label },
        { project, context },
      ).title;
    case SELECTED_NODE_KIND.LOOP_GROUP:
      return (
        String(selected.group.label ?? "").trim() ||
        selected.group.groupKey ||
        "Loop Group"
      );
    case SELECTED_NODE_KIND.EDGE:
      return `Edge · ${getWorkflowEventLabel(selected.edge.event)}`;
    default:
      return "Configure Node";
  }
}

export type StepPatch = Record<string, unknown>;

export function updateNodeStepInForm(
  form: WorkflowFormState,
  nodeKey: string,
  patch: StepPatch,
): WorkflowGraphNodeDraft[] {
  return form.nodes.map((node) => {
    if (node.nodeKey !== nodeKey || !node.step) return node;
    const nextStep = {
      ...node.step,
      ...patch,
    } as WorkflowFormState["nodes"][number]["step"];
    const nextLabel =
      typeof patch.label === "string" ? patch.label : node.label;
    return {
      ...node,
      label: nextLabel,
      step: nextStep,
    };
  });
}

export function updateNodeMetaInForm(
  form: WorkflowFormState,
  nodeKey: string,
  patch: Partial<Pick<WorkflowGraphNodeDraft, "label" | "loopGroupKey">>,
): WorkflowGraphNodeDraft[] {
  return form.nodes.map((node) => {
    if (node.nodeKey !== nodeKey) return node;
    const nextLabel = patch.label !== undefined ? patch.label : node.label;
    return {
      ...node,
      ...patch,
      step:
        node.step && patch.label !== undefined
          ? { ...node.step, label: nextLabel }
          : node.step,
    };
  });
}

export function removeNodeFromForm(
  form: WorkflowFormState,
  nodeKey: string,
): Pick<WorkflowFormState, "nodes" | "edges" | "loopGroups"> {
  const target = form.nodes.find((n) => n.nodeKey === nodeKey);
  if (!target || target.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START) {
    return {
      nodes: form.nodes,
      edges: form.edges,
      loopGroups: form.loopGroups,
    };
  }
  const nodes = form.nodes.filter((n) => n.nodeKey !== nodeKey);
  const incoming = form.edges.filter((e) => e.targetNodeKey === nodeKey);
  const outgoing = form.edges.filter((e) => e.sourceNodeKey === nodeKey);
  const remainingEdges = form.edges.filter(
    (e) => e.sourceNodeKey !== nodeKey && e.targetNodeKey !== nodeKey,
  );
  const bridgeTargetKey =
    outgoing.find((e) => e.event === WORKFLOW_NODE_EVENT.COMPLETED)
      ?.targetNodeKey ??
    outgoing[0]?.targetNodeKey ??
    null;
  const bridgeTargetNode = bridgeTargetKey
    ? nodes.find((n) => n.nodeKey === bridgeTargetKey)
    : null;
  const bridgeTargetIsStep = Boolean(
    bridgeTargetNode &&
    bridgeTargetNode.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END,
  );

  const edges = [...remainingEdges];
  if (target.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END && bridgeTargetKey) {
    for (const inc of incoming) {
      if (inc.sourceNodeKey === bridgeTargetKey) continue;
      const sourceHasOtherOutgoing = edges.some(
        (e) => e.sourceNodeKey === inc.sourceNodeKey,
      );
      // Reconnect linear predecessors when deleting a step leaves them dangling
      // or when a middle step leads into another step node.
      if (!bridgeTargetIsStep && sourceHasOtherOutgoing) continue;
      const duplicate = edges.some(
        (e) =>
          e.sourceNodeKey === inc.sourceNodeKey &&
          e.event === inc.event &&
          e.targetNodeKey === bridgeTargetKey,
      );
      if (!duplicate) {
        edges.push({
          localKey: allocLocalKey(),
          sourceNodeKey: inc.sourceNodeKey,
          event: inc.event,
          targetNodeKey: bridgeTargetKey,
        });
      }
    }
  }
  const loopGroups = form.loopGroups.map((g) => {
    if (g.entryNodeKey !== nodeKey) return g;
    const nextMember = nodes.find((n) => n.loopGroupKey === g.groupKey);
    return {
      ...g,
      entryNodeKey: nextMember?.nodeKey ?? "",
    };
  });
  return { nodes, edges, loopGroups };
}

export function addEdgeToForm(
  form: WorkflowFormState,
  sourceNodeKey: string,
  event: WorkflowNodeEvent,
  targetNodeKey: string,
): WorkflowGraphEdgeDraft[] {
  const exists = form.edges.some(
    (e) =>
      e.sourceNodeKey === sourceNodeKey &&
      e.event === event &&
      e.targetNodeKey === targetNodeKey,
  );
  if (exists) return form.edges;
  return [
    ...form.edges,
    {
      localKey: allocLocalKey(),
      sourceNodeKey,
      event,
      targetNodeKey,
    },
  ];
}

export function updateEdgeInForm(
  form: WorkflowFormState,
  edgeLocalKey: number,
  patch: Partial<
    Pick<WorkflowGraphEdgeDraft, "sourceNodeKey" | "event" | "targetNodeKey">
  >,
): WorkflowGraphEdgeDraft[] {
  return form.edges.map((e) =>
    e.localKey === edgeLocalKey ? { ...e, ...patch } : e,
  );
}

export function buildNodeEventMenuItems(
  nodeType: WorkflowGraphNodeType,
  onSelectEvent: (event: WorkflowNodeEvent) => void,
): ActionMenuEntry[] {
  return getAllowedEventsForNodeType(nodeType).map((event) => ({
    id: event,
    label: getWorkflowEventLabel(event),
    testId: `workflow-event-menu-item-${event}`,
    onSelect: () => onSelectEvent(event),
  }));
}

export interface EdgeRemovalPlan {
  edge: WorkflowGraphEdgeDraft | null;
  removedNodes: WorkflowGraphNodeDraft[];
  nodes: WorkflowGraphNodeDraft[];
  edges: WorkflowGraphEdgeDraft[];
  loopGroups: WorkflowLoopGroupDraft[];
}

function collectReachableNodeKeys(
  startKeys: readonly string[],
  edges: readonly WorkflowGraphEdgeDraft[],
): Set<string> {
  const adj = new Map<string, string[]>();
  for (const edge of edges) {
    const targets = adj.get(edge.sourceNodeKey);
    if (targets) {
      targets.push(edge.targetNodeKey);
    } else {
      adj.set(edge.sourceNodeKey, [edge.targetNodeKey]);
    }
  }
  const visited = new Set<string>();
  const queue: string[] = [];
  for (const key of startKeys) {
    if (!visited.has(key)) {
      visited.add(key);
      queue.push(key);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const next of adj.get(current) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }
  return visited;
}

/**
 * Computes the effect of deleting `edgeLocalKey`, including any unshared
 * downstream nodes that become unreachable after the edge is removed while
 * keeping downstream nodes still reached by another path.
 */
export function planEdgeRemoval(
  form: WorkflowFormLike,
  edgeLocalKey: number,
): EdgeRemovalPlan {
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const edges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
    ? form.edges
    : [];
  const loopGroups: readonly WorkflowLoopGroupDraft[] = Array.isArray(
    form?.loopGroups,
  )
    ? form.loopGroups
    : [];

  const targetEdge = edges.find((e) => e.localKey === edgeLocalKey) ?? null;
  if (!targetEdge) {
    return {
      edge: null,
      removedNodes: [],
      nodes: [...nodes],
      edges: [...edges],
      loopGroups: [...loopGroups],
    };
  }

  const edgesWithoutTarget = edges.filter((e) => e.localKey !== edgeLocalKey);
  const nodeKeySet = new Set(nodes.map((n) => n.nodeKey));
  const downstreamKeys = nodeKeySet.has(targetEdge.targetNodeKey)
    ? collectReachableNodeKeys([targetEdge.targetNodeKey], edgesWithoutTarget)
    : new Set<string>();

  const startKeys = nodes
    .filter((n) => n.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START)
    .map((n) => n.nodeKey);

  const removedNodeKeys = new Set<string>();
  if (startKeys.length > 0) {
    const reachableFromStart = collectReachableNodeKeys(
      startKeys,
      edgesWithoutTarget,
    );
    for (const node of nodes) {
      if (
        node.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
        downstreamKeys.has(node.nodeKey) &&
        !reachableFromStart.has(node.nodeKey)
      ) {
        removedNodeKeys.add(node.nodeKey);
      }
    }
  } else {
    let changed = true;
    while (changed) {
      changed = false;
      const incomingCounts = new Map<string, number>();
      for (const edge of edgesWithoutTarget) {
        if (
          removedNodeKeys.has(edge.sourceNodeKey) ||
          removedNodeKeys.has(edge.targetNodeKey) ||
          edge.sourceNodeKey === edge.targetNodeKey
        ) {
          continue;
        }
        incomingCounts.set(
          edge.targetNodeKey,
          (incomingCounts.get(edge.targetNodeKey) ?? 0) + 1,
        );
      }
      for (const key of downstreamKeys) {
        if (!removedNodeKeys.has(key) && (incomingCounts.get(key) ?? 0) === 0) {
          removedNodeKeys.add(key);
          changed = true;
        }
      }
    }
  }

  const removedNodes = nodes.filter((n) => removedNodeKeys.has(n.nodeKey));
  const nextNodes = nodes.filter((n) => !removedNodeKeys.has(n.nodeKey));
  const nextEdges = edgesWithoutTarget.filter(
    (e) =>
      !removedNodeKeys.has(e.sourceNodeKey) &&
      !removedNodeKeys.has(e.targetNodeKey),
  );
  const nextLoopGroups: WorkflowLoopGroupDraft[] = [];
  for (const group of loopGroups) {
    const lostMember = removedNodes.some(
      (n) => n.loopGroupKey === group.groupKey,
    );
    const remainingMembers = nextNodes.filter(
      (n) => n.loopGroupKey === group.groupKey,
    );
    if (lostMember && remainingMembers.length === 0) {
      continue;
    }
    if (removedNodeKeys.has(group.entryNodeKey)) {
      nextLoopGroups.push({
        ...group,
        entryNodeKey: remainingMembers[0]?.nodeKey ?? "",
      });
    } else {
      nextLoopGroups.push(group);
    }
  }

  return {
    edge: targetEdge,
    removedNodes,
    nodes: nextNodes,
    edges: nextEdges,
    loopGroups: nextLoopGroups,
  };
}

export function removeEdgeFromForm(
  form: WorkflowFormState,
  edgeLocalKey: number,
): Pick<WorkflowFormState, "nodes" | "edges" | "loopGroups"> {
  const { nodes, edges, loopGroups } = planEdgeRemoval(form, edgeLocalKey);
  return { nodes, edges, loopGroups };
}

export function createLoopGroupFromNodeInForm(
  form: WorkflowFormState,
  entryNodeKey: string,
  label?: string,
  iterationLimit: number | string = DEFAULT_LOOP_ITERATION_LIMIT,
): {
  nodes: WorkflowGraphNodeDraft[];
  loopGroups: WorkflowLoopGroupDraft[];
  createdGroup: WorkflowLoopGroupDraft;
} {
  const groupKey = allocUniqueGroupKey(form.loopGroups, "loop");
  const entryNode = form.nodes.find((n) => n.nodeKey === entryNodeKey);
  const derivedLabel =
    String(label ?? "").trim() ||
    (entryNode
      ? `${String(entryNode.label || entryNode.step?.label || "Loop").trim()} Loop`
      : "Loop Group");
  const createdGroup: WorkflowLoopGroupDraft = {
    localKey: allocLocalKey(),
    groupKey,
    label: derivedLabel,
    iterationLimit,
    entryNodeKey,
  };
  const nodes = form.nodes.map((n) =>
    n.nodeKey === entryNodeKey ? { ...n, loopGroupKey: groupKey } : n,
  );
  return {
    nodes,
    loopGroups: [...form.loopGroups, createdGroup],
    createdGroup,
  };
}

export function updateLoopGroupInForm(
  form: WorkflowFormState,
  groupKey: string,
  patch: Partial<
    Pick<WorkflowLoopGroupDraft, "label" | "iterationLimit" | "entryNodeKey">
  >,
): WorkflowLoopGroupDraft[] {
  return form.loopGroups.map((g) =>
    g.groupKey === groupKey ? { ...g, ...patch } : g,
  );
}

/**
 * Computes the set of node keys eligible to be added to `groupKey`:
 * non-start, non-end, ungrouped nodes that either seed an empty group or have
 * an incoming/outgoing edge to a current member and no directed path to an end
 * node without passing through a current group member.
 */
export function getEligibleLoopGroupCandidateKeys(
  form: WorkflowFormLike | null | undefined,
  groupKey: string,
): Set<string> {
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const edges: readonly WorkflowGraphEdgeDraft[] = Array.isArray(form?.edges)
    ? form.edges
    : [];
  if (!groupKey || nodes.length === 0) return new Set();

  const keyToIdx = new Map<string, number>();
  const endIndices = new Set<number>();
  const memberIndices = new Set<number>();
  for (let idx = 0; idx < nodes.length; idx += 1) {
    const node = nodes[idx];
    keyToIdx.set(node.nodeKey, idx);
    if (node.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END) {
      endIndices.add(idx);
    } else if (
      node.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
      node.loopGroupKey === groupKey
    ) {
      memberIndices.add(idx);
    }
  }

  const { adj, reverseAdj } = buildIndexedAdjacency(
    nodes.length,
    edges,
    keyToIdx,
  );
  const eligibleIndices = computeEligibleCandidateIndices(
    nodes,
    memberIndices,
    endIndices,
    adj,
    reverseAdj,
  );
  return new Set([...eligibleIndices].map((idx) => nodes[idx].nodeKey));
}

/**
 * Returns `true` when `nodeKey` can be added to `groupKey` (or is already a member).
 */
export function isNodeEligibleForLoopGroup(
  form: WorkflowFormLike | null | undefined,
  groupKey: string,
  nodeKey: string,
): boolean {
  const nodes: readonly WorkflowGraphNodeDraft[] = Array.isArray(form?.nodes)
    ? form.nodes
    : [];
  const target = nodes.find((n) => n.nodeKey === nodeKey);
  if (target?.loopGroupKey === groupKey) {
    return (
      target.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
      target.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END
    );
  }
  return getEligibleLoopGroupCandidateKeys(form, groupKey).has(nodeKey);
}

export function setNodeLoopGroupMembershipInForm(
  form: WorkflowFormState,
  groupKey: string,
  nodeKey: string,
  included: boolean,
): Pick<WorkflowFormState, "nodes" | "loopGroups"> {
  const target = form.nodes.find((n) => n.nodeKey === nodeKey);
  if (
    !target ||
    target.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START ||
    target.nodeType === WORKFLOW_GRAPH_NODE_TYPE.END
  ) {
    return { nodes: form.nodes, loopGroups: form.loopGroups };
  }
  if (included) {
    if (target.loopGroupKey === groupKey) {
      return { nodes: form.nodes, loopGroups: form.loopGroups };
    }
    if (!getEligibleLoopGroupCandidateKeys(form, groupKey).has(nodeKey)) {
      return { nodes: form.nodes, loopGroups: form.loopGroups };
    }
  }
  const nodes = form.nodes.map((n) =>
    n.nodeKey === nodeKey
      ? {
          ...n,
          loopGroupKey: included
            ? groupKey
            : n.loopGroupKey === groupKey
              ? null
              : n.loopGroupKey,
        }
      : n,
  );
  const loopGroups = form.loopGroups.map((g) => {
    if (g.groupKey !== groupKey) return g;
    if (included && !g.entryNodeKey) {
      return { ...g, entryNodeKey: nodeKey };
    }
    if (!included && g.entryNodeKey === nodeKey) {
      const fallback = nodes.find((n) => n.loopGroupKey === groupKey);
      return { ...g, entryNodeKey: fallback?.nodeKey ?? "" };
    }
    return g;
  });
  return { nodes, loopGroups };
}

export function removeLoopGroupFromForm(
  form: WorkflowFormState,
  groupKey: string,
): Pick<WorkflowFormState, "nodes" | "loopGroups"> {
  return {
    nodes: form.nodes.map((n) =>
      n.loopGroupKey === groupKey ? { ...n, loopGroupKey: null } : n,
    ),
    loopGroups: form.loopGroups.filter((g) => g.groupKey !== groupKey),
  };
}
