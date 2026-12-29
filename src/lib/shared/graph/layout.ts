import type { GraphContainerLayoutConfig } from "./contracts.js";
import {
  GRAPH_HANDLE_POSITION,
  GRAPH_LAYOUT_DIRECTION,
  type GraphBounds,
  type GraphEdgeInput,
  type GraphEdgeLayoutMeta,
  type GraphInput,
  type GraphLayoutConfig,
  type GraphLayoutDirection,
  type GraphLayoutOptions,
  type GraphLayoutResult,
  type GraphNodeInput,
  type GraphPosition,
} from "./types.js";
import type { GraphStructureValidationOutcome } from "./validation.js";

/**
 * Default container layout spacing used when laying out container nodes.
 */
export const DEFAULT_GRAPH_CONTAINER_LAYOUT_CONFIG: Readonly<GraphContainerLayoutConfig> =
  Object.freeze({
    direction: GRAPH_LAYOUT_DIRECTION.HORIZONTAL,
    headerHeight: 52,
    paddingTop: 18,
    paddingX: 44,
    paddingBottom: 28,
    innerHorizontalGap: 108,
    innerVerticalGap: 48,
    backEdgeMarginBottom: 56,
  });

/**
 * Default graph layout configuration for layered DAG positioning.
 */
export const DEFAULT_GRAPH_LAYOUT_CONFIG: Readonly<GraphLayoutConfig> =
  Object.freeze({
    direction: GRAPH_LAYOUT_DIRECTION.VERTICAL,
    startX: 0,
    startY: 0,
    horizontalGap: 84,
    verticalGap: 84,
    container: DEFAULT_GRAPH_CONTAINER_LAYOUT_CONFIG,
  });

function resolveLayoutConfig(options?: GraphLayoutOptions): GraphLayoutConfig {
  const overrides = options?.config;
  if (!overrides) return DEFAULT_GRAPH_LAYOUT_CONFIG;
  return {
    direction: overrides.direction ?? DEFAULT_GRAPH_LAYOUT_CONFIG.direction,
    startX: overrides.startX ?? DEFAULT_GRAPH_LAYOUT_CONFIG.startX,
    startY: overrides.startY ?? DEFAULT_GRAPH_LAYOUT_CONFIG.startY,
    horizontalGap:
      overrides.horizontalGap ?? DEFAULT_GRAPH_LAYOUT_CONFIG.horizontalGap,
    verticalGap:
      overrides.verticalGap ?? DEFAULT_GRAPH_LAYOUT_CONFIG.verticalGap,
    container: {
      ...DEFAULT_GRAPH_CONTAINER_LAYOUT_CONFIG,
      ...(overrides.container ?? {}),
    },
  };
}

interface LayeredDagOutput {
  positions: Map<string, GraphPosition>;
  layerById: Map<string, number>;
  backEdgeKeys: Set<string>;
  totalWidth: number;
  totalHeight: number;
}

/**
 * Computes acyclic longest-path topological positions for a directed graph,
 * breaking cycles with DFS back-edge detection and ordering layers to reduce crossings.
 */
function computeLayeredDagPositions(
  itemIds: readonly string[],
  itemSizes: ReadonlyMap<string, { width: number; height: number }>,
  edges: readonly { source: string; target: string }[],
  rootIds: readonly string[],
  startX: number,
  startY: number,
  horizontalGap: number,
  verticalGap: number,
  direction: GraphLayoutDirection,
): LayeredDagOutput {
  if (itemIds.length === 0) {
    return {
      positions: new Map(),
      layerById: new Map(),
      backEdgeKeys: new Set(),
      totalWidth: 0,
      totalHeight: 0,
    };
  }

  const idSet = new Set(itemIds);
  const adj = new Map<string, string[]>();
  for (const id of itemIds) adj.set(id, []);
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    if (!idSet.has(edge.source) || !idSet.has(edge.target)) continue;
    adj.get(edge.source)!.push(edge.target);
  }

  const state = new Map<string, number>();
  const backEdgeKeys = new Set<string>();
  const dfs = (u: string): void => {
    state.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const st = state.get(v) ?? 0;
      if (st === 1) {
        backEdgeKeys.add(`${u}->${v}`);
      } else if (st === 0) {
        dfs(v);
      }
    }
    state.set(u, 2);
  };

  for (const rootId of rootIds) {
    if (idSet.has(rootId) && (state.get(rootId) ?? 0) === 0) {
      dfs(rootId);
    }
  }
  for (const id of itemIds) {
    if ((state.get(id) ?? 0) === 0) {
      dfs(id);
    }
  }

  const dagAdj = new Map<string, string[]>();
  const inDegree = new Map<string, number>();
  for (const id of itemIds) {
    dagAdj.set(id, []);
    inDegree.set(id, 0);
  }
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    if (!idSet.has(edge.source) || !idSet.has(edge.target)) continue;
    if (backEdgeKeys.has(`${edge.source}->${edge.target}`)) continue;
    dagAdj.get(edge.source)!.push(edge.target);
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
  }

  const reachable = new Set<string>();
  const validRoots = rootIds.filter((id) => idSet.has(id));
  if (validRoots.length > 0) {
    const rq = [...validRoots];
    for (const r of validRoots) reachable.add(r);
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

  if (validRoots.length > 0 && reachable.size > 0) {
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

  const isHorizontal = direction === GRAPH_LAYOUT_DIRECTION.HORIZONTAL;
  const mainGap = isHorizontal ? horizontalGap : verticalGap;
  const crossGap = isHorizontal ? verticalGap : horizontalGap;
  const crossDim = (sz: { width: number; height: number }) =>
    isHorizontal ? sz.height : sz.width;
  const mainDim = (sz: { width: number; height: number }) =>
    isHorizontal ? sz.width : sz.height;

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

  const positions = new Map<string, GraphPosition>();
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
    backEdgeKeys,
    totalWidth: isHorizontal ? currentMain - startX : maxCrossSpan,
    totalHeight: isHorizontal ? maxCrossSpan : currentMain - startY,
  };
}

function isHorizontalHandle(handle: string): boolean {
  return (
    handle === GRAPH_HANDLE_POSITION.LEFT ||
    handle === GRAPH_HANDLE_POSITION.RIGHT
  );
}

function computeHandleSlotOffset(
  slotIndex: number,
  slotCount: number,
  spanSize: number,
  horizontal: boolean,
): number {
  if (slotCount <= 1) return 0;
  const maxSpread = spanSize * (horizontal ? 0.56 : 0.62);
  const idealStep = horizontal ? 24 : 44;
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

interface EdgeLayoutPlan<TEdgeData> {
  edge: GraphEdgeInput<TEdgeData>;
  sourceHandle: string;
  targetHandle: string;
  isBackEdge: boolean;
  isInternalContainerEdge: boolean;
  isContainerExitEdge: boolean;
  parallelIndex: number;
  parallelCount: number;
  sourceSlotIndex: number;
  sourceSlotCount: number;
  targetSlotIndex: number;
  targetSlotCount: number;
}

/**
 * Computes layered DAG layout, container wrapping sizes, node positions, edge handle
 * slots, and overall graph bounds using registered node/edge handlers.
 */
export function computeGraphLayout<
  TNodeData = unknown,
  TEdgeData = unknown,
  TContext = unknown,
>({
  graph,
  structure,
  context,
  options,
}: {
  graph: GraphInput<TNodeData, TEdgeData>;
  structure: GraphStructureValidationOutcome<TNodeData, TEdgeData, TContext>;
  context: TContext;
  options?: GraphLayoutOptions;
}): GraphLayoutResult {
  const config = resolveLayoutConfig(options);
  const preservePositions = Boolean(options?.preservePositions);
  const explicitRoots = new Set(options?.rootNodeIds ?? []);

  const baseSizes = new Map<string, { width: number; height: number }>();
  const childrenByContainer = new Map<string, GraphNodeInput<TNodeData>[]>();

  for (const node of graph.nodes) {
    const handler = structure.nodeHandlers.get(node.id)!;
    const computed = handler.getLayoutSize(node.data, context);
    baseSizes.set(node.id, {
      width: node.width ?? computed.width,
      height: node.height ?? computed.height,
    });
    if (handler.isContainer) {
      childrenByContainer.set(node.id, []);
    }
  }

  for (const node of graph.nodes) {
    if (node.parentId && childrenByContainer.has(node.parentId)) {
      childrenByContainer.get(node.parentId)!.push(node);
    }
  }

  const sizes = new Map<string, { width: number; height: number }>();
  const relativeChildPositions = new Map<string, GraphPosition>();
  const containerBackEdgeKeys = new Map<string, Set<string>>();

  for (const node of graph.nodes) {
    const handler = structure.nodeHandlers.get(node.id)!;
    if (!handler.isContainer) {
      sizes.set(node.id, baseSizes.get(node.id)!);
      continue;
    }

    const children = childrenByContainer.get(node.id) ?? [];
    const baseSize = baseSizes.get(node.id)!;
    if (children.length === 0) {
      sizes.set(node.id, baseSize);
      continue;
    }

    const containerCfg: GraphContainerLayoutConfig = {
      ...config.container,
      ...(handler.getContainerLayoutConfig?.(node.data, context) ?? {}),
    };
    const innerTopY = containerCfg.headerHeight + containerCfg.paddingTop;
    const childIds = children.map((c) => c.id);
    const childIdSet = new Set(childIds);
    const childSizes = new Map(
      children.map((c) => [c.id, baseSizes.get(c.id)!]),
    );
    const internalEdges = graph.edges
      .filter((e) => childIdSet.has(e.source) && childIdSet.has(e.target))
      .map((e) => ({ source: e.source, target: e.target }));

    const childRoots = children
      .filter(
        (c) =>
          c.isRoot ||
          explicitRoots.has(c.id) ||
          structure.nodeHandlers.get(c.id)?.isRoot,
      )
      .map((c) => c.id);
    if (childRoots.length === 0 && childIds.length > 0) {
      childRoots.push(childIds[0]);
    }

    const innerLayout = computeLayeredDagPositions(
      childIds,
      childSizes,
      internalEdges,
      childRoots,
      containerCfg.paddingX,
      innerTopY,
      containerCfg.innerHorizontalGap,
      containerCfg.innerVerticalGap,
      containerCfg.direction,
    );

    containerBackEdgeKeys.set(node.id, innerLayout.backEdgeKeys);
    for (const [childId, pos] of innerLayout.positions) {
      const child = structure.nodeById.get(childId);
      relativeChildPositions.set(
        childId,
        preservePositions && child?.position ? child.position : pos,
      );
    }

    const backMargin =
      innerLayout.backEdgeKeys.size > 0
        ? containerCfg.backEdgeMarginBottom +
          (innerLayout.backEdgeKeys.size - 1) * 26
        : 0;
    const wrappedWidth = Math.max(
      baseSize.width,
      innerLayout.totalWidth + containerCfg.paddingX * 2,
    );
    const wrappedHeight = Math.max(
      baseSize.height,
      innerTopY +
        innerLayout.totalHeight +
        containerCfg.paddingBottom +
        backMargin,
    );
    sizes.set(node.id, {
      width: node.width ?? wrappedWidth,
      height: node.height ?? wrappedHeight,
    });
  }

  // Build super-node DAG for top-level positioning.
  const toSuperId = (nodeId: string): string => {
    const node = structure.nodeById.get(nodeId);
    if (node?.parentId && childrenByContainer.has(node.parentId)) {
      return node.parentId;
    }
    return nodeId;
  };

  const superIds: string[] = [];
  const superIdSet = new Set<string>();
  const superSizes = new Map<string, { width: number; height: number }>();

  for (const node of graph.nodes) {
    const superId = toSuperId(node.id);
    if (!superIdSet.has(superId)) {
      superIdSet.add(superId);
      superIds.push(superId);
      superSizes.set(superId, sizes.get(superId)!);
    }
  }

  const outerEdges: { source: string; target: string }[] = [];
  for (const edge of graph.edges) {
    const edgeHandler = structure.edgeHandlers.get(edge.id)!;
    const srcNode = structure.nodeById.get(edge.source)!;
    const tgtNode = structure.nodeById.get(edge.target)!;
    const srcParent = srcNode.parentId ?? null;
    const tgtParent = tgtNode.parentId ?? null;
    const hints = edgeHandler.getLayoutHints?.(
      {
        edgeId: edge.id,
        sourceId: edge.source,
        targetId: edge.target,
        sourceParentId: srcParent,
        targetParentId: tgtParent,
        isBackEdge: false,
        data: edge.data,
      },
      context,
    );
    if (hints?.participateInLayout === false) continue;

    const srcSuper = toSuperId(edge.source);
    const tgtSuper = toSuperId(edge.target);
    if (srcSuper !== tgtSuper) {
      outerEdges.push({ source: srcSuper, target: tgtSuper });
    }
  }

  const outerRootSet = new Set<string>();
  for (const node of graph.nodes) {
    const handler = structure.nodeHandlers.get(node.id)!;
    if (node.isRoot || handler.isRoot || explicitRoots.has(node.id)) {
      outerRootSet.add(toSuperId(node.id));
    }
  }

  const outerLayout = computeLayeredDagPositions(
    superIds,
    superSizes,
    outerEdges,
    [...outerRootSet],
    config.startX,
    config.startY,
    config.horizontalGap,
    config.verticalGap,
    config.direction,
  );

  const positions = new Map<string, GraphPosition>();
  const absBounds = new Map<
    string,
    {
      width: number;
      height: number;
      absX: number;
      absY: number;
      centerX: number;
      centerY: number;
    }
  >();

  for (const node of graph.nodes) {
    const size = sizes.get(node.id)!;
    if (node.parentId && childrenByContainer.has(node.parentId)) {
      const relPos = relativeChildPositions.get(node.id) ?? { x: 0, y: 0 };
      const parentNode = structure.nodeById.get(node.parentId);
      const parentPos = (preservePositions && parentNode?.position) ||
        outerLayout.positions.get(node.parentId) || {
          x: config.startX,
          y: config.startY,
        };
      positions.set(node.id, relPos);
      const absX = parentPos.x + relPos.x;
      const absY = parentPos.y + relPos.y;
      absBounds.set(node.id, {
        width: size.width,
        height: size.height,
        absX,
        absY,
        centerX: absX + size.width / 2,
        centerY: absY + size.height / 2,
      });
    } else {
      const pos = (preservePositions && node.position) ||
        outerLayout.positions.get(node.id) || {
          x: config.startX,
          y: config.startY,
        };
      positions.set(node.id, pos);
      absBounds.set(node.id, {
        width: size.width,
        height: size.height,
        absX: pos.x,
        absY: pos.y,
        centerX: pos.x + size.width / 2,
        centerY: pos.y + size.height / 2,
      });
    }
  }

  // Compute edge handle slots & routing metadata.
  const pairTotals = new Map<string, number>();
  for (const edge of graph.edges) {
    const pairKey = `${edge.source}->${edge.target}`;
    pairTotals.set(pairKey, (pairTotals.get(pairKey) ?? 0) + 1);
  }
  const pairCounters = new Map<string, number>();
  const plans: EdgeLayoutPlan<TEdgeData>[] = [];

  for (const edge of graph.edges) {
    const edgeHandler = structure.edgeHandlers.get(edge.id)!;
    const srcNode = structure.nodeById.get(edge.source)!;
    const tgtNode = structure.nodeById.get(edge.target)!;
    const srcParent = srcNode.parentId ?? null;
    const tgtParent = tgtNode.parentId ?? null;

    const pairKey = `${edge.source}->${edge.target}`;
    const parallelIndex = pairCounters.get(pairKey) ?? 0;
    pairCounters.set(pairKey, parallelIndex + 1);
    const parallelCount = pairTotals.get(pairKey) ?? 1;

    const structuralInternal = Boolean(srcParent && srcParent === tgtParent);
    const structuralExit = Boolean(srcParent && srcParent !== tgtParent);
    const structuralBackEdge =
      structuralInternal && srcParent
        ? Boolean(containerBackEdgeKeys.get(srcParent)?.has(pairKey))
        : outerLayout.backEdgeKeys.has(pairKey);

    const hints = edgeHandler.getLayoutHints?.(
      {
        edgeId: edge.id,
        sourceId: edge.source,
        targetId: edge.target,
        sourceParentId: srcParent,
        targetParentId: tgtParent,
        isBackEdge: structuralBackEdge,
        data: edge.data,
      },
      context,
    );

    const isBackEdge = hints?.isBackEdge ?? structuralBackEdge;
    const isInternalContainerEdge =
      hints?.isInternalContainerEdge ?? structuralInternal;
    const isContainerExitEdge = hints?.isContainerExitEdge ?? structuralExit;
    const isHorizontalDefault =
      isInternalContainerEdge ||
      config.direction === GRAPH_LAYOUT_DIRECTION.HORIZONTAL;

    const sourceHandle =
      edge.sourceHandle ??
      hints?.sourceHandle ??
      (isHorizontalDefault
        ? GRAPH_HANDLE_POSITION.RIGHT
        : GRAPH_HANDLE_POSITION.BOTTOM);
    const targetHandle =
      edge.targetHandle ??
      hints?.targetHandle ??
      (isHorizontalDefault
        ? GRAPH_HANDLE_POSITION.LEFT
        : GRAPH_HANDLE_POSITION.TOP);

    plans.push({
      edge,
      sourceHandle,
      targetHandle,
      isBackEdge,
      isInternalContainerEdge,
      isContainerExitEdge,
      parallelIndex,
      parallelCount,
      sourceSlotIndex: 0,
      sourceSlotCount: 1,
      targetSlotIndex: 0,
      targetSlotCount: 1,
    });
  }

  const bySourceHandle = new Map<string, EdgeLayoutPlan<TEdgeData>[]>();
  const byTargetHandle = new Map<string, EdgeLayoutPlan<TEdgeData>[]>();
  for (const plan of plans) {
    const sk = `${plan.edge.source}::${plan.sourceHandle}`;
    const tk = `${plan.edge.target}::${plan.targetHandle}`;
    const sList = bySourceHandle.get(sk) ?? [];
    sList.push(plan);
    bySourceHandle.set(sk, sList);
    const tList = byTargetHandle.get(tk) ?? [];
    tList.push(plan);
    byTargetHandle.set(tk, tList);
  }

  for (const list of bySourceHandle.values()) {
    const horiz = isHorizontalHandle(list[0].sourceHandle);
    list.sort((a, b) => {
      if (horiz) {
        const backOrder = (a.isBackEdge ? 1 : 0) - (b.isBackEdge ? 1 : 0);
        if (backOrder !== 0) return backOrder;
      }
      const bA = absBounds.get(a.edge.target)!;
      const bB = absBounds.get(b.edge.target)!;
      const diff = horiz ? bA.centerY - bB.centerY : bA.centerX - bB.centerX;
      return diff !== 0 ? diff : a.edge.id.localeCompare(b.edge.id);
    });
    list.forEach((plan, idx) => {
      plan.sourceSlotIndex = idx;
      plan.sourceSlotCount = list.length;
    });
  }

  for (const list of byTargetHandle.values()) {
    const horiz = isHorizontalHandle(list[0].targetHandle);
    list.sort((a, b) => {
      if (horiz) {
        const backOrder = (a.isBackEdge ? 1 : 0) - (b.isBackEdge ? 1 : 0);
        if (backOrder !== 0) return backOrder;
      }
      const bA = absBounds.get(a.edge.source)!;
      const bB = absBounds.get(b.edge.source)!;
      const diff = horiz ? bA.centerY - bB.centerY : bA.centerX - bB.centerX;
      return diff !== 0 ? diff : a.edge.id.localeCompare(b.edge.id);
    });
    list.forEach((plan, idx) => {
      plan.targetSlotIndex = idx;
      plan.targetSlotCount = list.length;
    });
  }

  const edgeHandles = new Map<
    string,
    {
      readonly sourceHandle: string;
      readonly targetHandle: string;
      readonly layoutMeta: GraphEdgeLayoutMeta;
    }
  >();

  for (const plan of plans) {
    const srcB = absBounds.get(plan.edge.source)!;
    const tgtB = absBounds.get(plan.edge.target)!;
    const srcHoriz = isHorizontalHandle(plan.sourceHandle);
    const tgtHoriz = isHorizontalHandle(plan.targetHandle);
    const sourceOffset = computeHandleSlotOffset(
      plan.sourceSlotIndex,
      plan.sourceSlotCount,
      srcHoriz ? srcB.height : srcB.width,
      srcHoriz,
    );
    const targetOffset = computeHandleSlotOffset(
      plan.targetSlotIndex,
      plan.targetSlotCount,
      tgtHoriz ? tgtB.height : tgtB.width,
      tgtHoriz,
    );
    const stepPosition = computeEdgeStepPosition(
      plan.parallelIndex,
      plan.parallelCount,
      plan.sourceSlotIndex,
      plan.sourceSlotCount,
      plan.targetSlotIndex,
      plan.targetSlotCount,
    );

    edgeHandles.set(plan.edge.id, {
      sourceHandle: plan.sourceHandle,
      targetHandle: plan.targetHandle,
      layoutMeta: {
        isBackEdge: plan.isBackEdge,
        isInternalContainerEdge: plan.isInternalContainerEdge,
        isContainerExitEdge: plan.isContainerExitEdge,
        parallelIndex: plan.parallelIndex,
        parallelCount: plan.parallelCount,
        sourceSlotIndex: plan.sourceSlotIndex,
        sourceSlotCount: plan.sourceSlotCount,
        sourceOffset,
        targetSlotIndex: plan.targetSlotIndex,
        targetSlotCount: plan.targetSlotCount,
        targetOffset,
        stepPosition,
      },
    });
  }

  let bounds: GraphBounds = { width: 0, height: 0 };
  if (absBounds.size > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const b of absBounds.values()) {
      minX = Math.min(minX, b.absX);
      minY = Math.min(minY, b.absY);
      maxX = Math.max(maxX, b.absX + b.width);
      maxY = Math.max(maxY, b.absY + b.height);
    }
    bounds = {
      width: Math.max(0, maxX - minX),
      height: Math.max(0, maxY - minY),
    };
  }

  return {
    positions,
    sizes,
    edgeHandles,
    bounds,
  };
}
