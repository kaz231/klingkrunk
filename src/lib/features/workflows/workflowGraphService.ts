import type { Edge, Node } from "@xyflow/svelte";
import {
  createGraphService,
  GRAPH_ADD_BRANCH_MODE,
  GRAPH_ADD_OPTION_KIND,
  type GraphApplyAddOptionParams,
  type GraphApplyAddOptionResult,
  type GraphEdge,
  type GraphEdgeHandler,
  type GraphEdgeRemovalPlan,
  type GraphInput,
  type GraphLayoutOptions,
  type GraphModel,
  type GraphMutationResult,
  type GraphNode,
  type GraphNodeHandler,
  type GraphRegistry,
  type GraphResult,
  type GraphSelection,
  type GraphService,
} from "$lib/shared/graph";
import {
  edgeCanvasId,
  loopGroupCanvasId,
  nodeCanvasId,
  resolveWorkflowNodeHandlerType,
  WORKFLOW_EDGE_TYPE,
  WORKFLOW_GRAPH_LAYOUT,
  WORKFLOW_NODE_TYPE,
  workflowGraphRegistry,
  type EndNodeData,
  type LoopGroupNodeData,
  type LoopGroupPatch,
  type StartNodeData,
  type StartNodePatch,
  type StepNodeData,
  type StepPatch,
  type WorkflowGraphLayout,
  type WorkflowHandle,
  type WorkflowNodeActionCallbacks,
  type WorkflowNodeHandler,
  type WorkflowNodeHandlerContext,
} from "./nodes/index.js";
import {
  eventEdgeHandler,
  type WorkflowEdgeHandler,
  type WorkflowEventEdgeData,
  type WorkflowEventEdgeRecord,
} from "./edges/index.js";
import {
  allocLocalKey,
  DEFAULT_LOOP_ITERATION_LIMIT,
  validateWorkflowGraphDraft,
} from "./stepSchema.js";
import {
  WORKFLOW_GRAPH_NODE_TYPE,
  WORKFLOW_NODE_EVENT,
  type WorkflowFormLike,
  type WorkflowFormState,
  type WorkflowGraphEdgeDraft,
  type WorkflowGraphNodeDraft,
  type WorkflowLoopGroupDraft,
  type WorkflowProjectLike,
  type WorkflowStepContext,
} from "./types.js";

export type WorkflowGraphNodeRecord =
  WorkflowGraphNodeDraft | WorkflowLoopGroupDraft;

export type WorkflowGraphInputDoc = GraphInput<
  WorkflowGraphNodeRecord,
  WorkflowGraphEdgeDraft
>;

export type WorkflowGraphService = GraphService<
  WorkflowGraphNodeRecord,
  WorkflowGraphEdgeDraft,
  WorkflowNodeHandlerContext
>;

export type WorkflowGraphSelection = GraphSelection<
  WorkflowGraphNodeRecord,
  WorkflowGraphEdgeDraft,
  WorkflowNodeHandlerContext
>;

export type WorkflowGraphEdgeRemovalPlan = GraphEdgeRemovalPlan<
  WorkflowGraphNodeRecord,
  WorkflowGraphEdgeDraft
>;

export type WorkflowCanvasNode =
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

export type WorkflowCanvasEdge = Edge<
  WorkflowEventEdgeData,
  typeof WORKFLOW_EDGE_TYPE.EVENT
> & {
  sourceHandle: WorkflowHandle;
  targetHandle: WorkflowHandle;
  markerEnd?: { type: "arrowclosed"; width: number; height: number };
  class: string;
};

export interface WorkflowCanvasGraph {
  nodes: WorkflowCanvasNode[];
  edges: WorkflowCanvasEdge[];
}

export const WORKFLOW_EDGE_MARKER = Object.freeze({
  type: "arrowclosed" as const,
  width: 14,
  height: 14,
});

/**
 * Creates a {@link GraphService} backed by {@link workflowGraphRegistry}.
 */
export type WorkflowElementHandler =
  | WorkflowNodeHandler<WorkflowGraphNodeRecord>
  | WorkflowEdgeHandler<WorkflowEventEdgeRecord>;

export function createWorkflowGraphService(
  options: {
    editable?: boolean;
    defaultContext?: WorkflowNodeHandlerContext;
  } = {},
): WorkflowGraphService {
  return createGraphService<
    WorkflowGraphNodeRecord,
    WorkflowGraphEdgeDraft,
    WorkflowNodeHandlerContext
  >({
    registry: workflowGraphRegistry as unknown as GraphRegistry<
      GraphNodeHandler<WorkflowGraphNodeRecord, WorkflowNodeHandlerContext>,
      GraphEdgeHandler<WorkflowGraphEdgeDraft, WorkflowNodeHandlerContext>
    >,
    editable: options.editable ?? true,
    defaultContext: options.defaultContext,
  });
}

let cachedWorkflowGraphService: WorkflowGraphService | null = null;

/**
 * Returns the shared workflow {@link GraphService} singleton, creating it
 * lazily on first access so module evaluation order cannot observe partially
 * initialized handler cycles.
 */
export function getWorkflowGraphService(): WorkflowGraphService {
  if (!cachedWorkflowGraphService) {
    cachedWorkflowGraphService = createWorkflowGraphService();
  }
  return cachedWorkflowGraphService;
}

function isLoopGroupDraft(
  record: WorkflowGraphNodeRecord,
): record is WorkflowLoopGroupDraft {
  return "groupKey" in record && !("nodeKey" in record);
}

/**
 * Converts a {@link WorkflowFormLike} draft into an abstract {@link GraphInput}
 * suitable for {@link GraphService} operations.
 */
export function formToGraphInput(
  form: WorkflowFormLike | null | undefined,
): WorkflowGraphInputDoc {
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

  const nodeKeySet = new Set(rawNodes.map((n) => n.nodeKey));
  const groupKeySet = new Set(rawGroups.map((g) => g.groupKey));

  const containerNodes = rawGroups.map((group) => ({
    id: loopGroupCanvasId(group.groupKey),
    type: WORKFLOW_NODE_TYPE.LOOP_GROUP,
    parentId: null,
    zIndex: -1,
    data: group,
  }));

  const draftNodes = rawNodes.map((node) => {
    const hasValidGroup = Boolean(
      node.loopGroupKey &&
      groupKeySet.has(node.loopGroupKey) &&
      node.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
      node.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END,
    );
    return {
      id: nodeCanvasId(node.nodeKey),
      type: resolveWorkflowNodeHandlerType(node.nodeType),
      parentId: hasValidGroup ? loopGroupCanvasId(node.loopGroupKey!) : null,
      data: node,
    };
  });

  const graphEdges = rawEdges
    .filter(
      (edge) =>
        nodeKeySet.has(edge.sourceNodeKey) &&
        nodeKeySet.has(edge.targetNodeKey),
    )
    .map((edge) => ({
      id: edgeCanvasId(edge.localKey),
      type: WORKFLOW_EDGE_TYPE.EVENT,
      source: nodeCanvasId(edge.sourceNodeKey),
      target: nodeCanvasId(edge.targetNodeKey),
      data: edge,
    }));

  return {
    nodes: [...containerNodes, ...draftNodes],
    edges: graphEdges,
  };
}

/**
 * Projects a {@link WorkflowGraphInputDoc} back into `WorkflowFormState` arrays,
 * keeping `loopGroupKey`, `sourceNodeKey`, `targetNodeKey`, and `localKey` consistent.
 */
export function syncGraphToForm(
  graph: WorkflowGraphInputDoc,
): Pick<WorkflowFormState, "nodes" | "edges" | "loopGroups"> {
  const loopGroups: WorkflowLoopGroupDraft[] = [];
  const containerGroupKeyById = new Map<string, string>();
  const nodeKeyById = new Map<string, string>();

  for (const node of graph.nodes) {
    if (isLoopGroupDraft(node.data)) {
      loopGroups.push(node.data);
      containerGroupKeyById.set(node.id, node.data.groupKey);
    } else {
      nodeKeyById.set(node.id, node.data.nodeKey);
    }
  }

  const nodes: WorkflowGraphNodeDraft[] = [];
  for (const node of graph.nodes) {
    if (isLoopGroupDraft(node.data)) continue;
    const loopGroupKey = node.parentId
      ? (containerGroupKeyById.get(node.parentId) ?? null)
      : null;
    nodes.push(
      node.data.loopGroupKey === loopGroupKey
        ? node.data
        : { ...node.data, loopGroupKey },
    );
  }

  const seenLocalKeys = new Set<number>();
  const edges: WorkflowGraphEdgeDraft[] = graph.edges.map((edge) => {
    let localKey = edge.data.localKey;
    if (typeof localKey !== "number" || seenLocalKeys.has(localKey)) {
      localKey = allocLocalKey();
    }
    seenLocalKeys.add(localKey);
    return {
      ...edge.data,
      localKey,
      sourceNodeKey: nodeKeyById.get(edge.source) ?? edge.data.sourceNodeKey,
      targetNodeKey: nodeKeyById.get(edge.target) ?? edge.data.targetNodeKey,
    };
  });

  return { nodes, edges, loopGroups };
}

function allocUniqueKey(
  existingKeys: ReadonlySet<string>,
  prefix: string,
): string {
  let idx = 1;
  while (existingKeys.has(`${prefix}_${idx}`)) {
    idx += 1;
  }
  return `${prefix}_${idx}`;
}

function computeNodeAbsBounds(
  model: GraphModel<WorkflowGraphNodeRecord, WorkflowGraphEdgeDraft>,
): Map<
  string,
  {
    width: number;
    height: number;
    absX: number;
    absY: number;
    absCenterX: number;
    absCenterY: number;
  }
> {
  const byId = new Map(model.nodes.map((n) => [n.id, n]));
  const absBounds = new Map<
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
  for (const node of model.nodes) {
    const parent = node.parentId ? byId.get(node.parentId) : undefined;
    const absX = parent ? parent.position.x + node.position.x : node.position.x;
    const absY = parent ? parent.position.y + node.position.y : node.position.y;
    absBounds.set(node.id, {
      width: node.width,
      height: node.height,
      absX,
      absY,
      absCenterX: absX + node.width / 2,
      absCenterY: absY + node.height / 2,
    });
  }
  return absBounds;
}

function computeContainerBottomY(
  model: GraphModel<WorkflowGraphNodeRecord, WorkflowGraphEdgeDraft>,
  absBounds: ReadonlyMap<
    string,
    {
      width: number;
      height: number;
      absX: number;
      absY: number;
      absCenterX: number;
      absCenterY: number;
    }
  >,
): Map<string, number> {
  const maxBottomByContainer = new Map<string, number>();
  for (const node of model.nodes) {
    if (!node.parentId) continue;
    const b = absBounds.get(node.id);
    if (!b) continue;
    const bottom = b.absY + b.height;
    const prev = maxBottomByContainer.get(node.parentId) ?? 0;
    if (bottom > prev) {
      maxBottomByContainer.set(node.parentId, bottom);
    }
  }
  return maxBottomByContainer;
}

function toWorkflowLayoutOptions(
  form: WorkflowFormLike | null | undefined,
  graphInput: WorkflowGraphInputDoc,
  layout: WorkflowGraphLayout,
): GraphLayoutOptions {
  const nodeIds = new Set(graphInput.nodes.map((n) => n.id));
  const groups = Array.isArray(form?.loopGroups) ? form.loopGroups : [];
  const rootNodeIds = groups
    .map((g) => nodeCanvasId(g.entryNodeKey))
    .filter((id) => nodeIds.has(id));

  return {
    rootNodeIds,
    config: {
      startX: layout.mainX,
      startY: layout.startY,
      horizontalGap: layout.horizontalGap,
      verticalGap: layout.verticalGap,
      container: {
        headerHeight: layout.loopHeaderHeight,
        paddingTop: layout.loopPaddingTop,
        paddingX: layout.loopPaddingX,
        paddingBottom: layout.loopPaddingBottom,
        innerHorizontalGap: layout.loopInnerHorizontalGap,
        innerVerticalGap: layout.loopInnerVerticalGap,
        backEdgeMarginBottom: layout.loopBackMarginBottom,
      },
    },
  };
}

/**
 * Builds the `@xyflow/svelte` canvas graph by running {@link GraphService.buildGraph}
 * and projecting each built node and edge through its registered handler.
 */
export function buildWorkflowCanvasGraph({
  service = getWorkflowGraphService(),
  form,
  project = null,
  context = {},
  layout = WORKFLOW_GRAPH_LAYOUT,
}: {
  service?: WorkflowGraphService;
  form: WorkflowFormLike | null | undefined;
  project?: WorkflowProjectLike;
  context?: WorkflowStepContext;
  layout?: WorkflowGraphLayout;
}): WorkflowCanvasGraph {
  const graphInput = formToGraphInput(form);
  if (graphInput.nodes.length === 0) {
    return { nodes: [], edges: [] };
  }

  const handlerContext: WorkflowNodeHandlerContext = {
    form,
    project,
    stepContext: context,
    layout,
  };
  const built = service.buildGraph(
    graphInput,
    toWorkflowLayoutOptions(form, graphInput, layout),
    handlerContext,
  );
  if (!built.ok) {
    return { nodes: [], edges: [] };
  }

  const model = built.value;
  const draftIssues = validateWorkflowGraphDraft(form);
  const nodeIssues = new Map<string, string>();
  const groupIssues = new Map<string, string>();
  for (const issue of draftIssues) {
    if (issue.nodeKey && !nodeIssues.has(issue.nodeKey)) {
      nodeIssues.set(issue.nodeKey, issue.message);
    }
    if (issue.groupKey && !groupIssues.has(issue.groupKey)) {
      groupIssues.set(issue.groupKey, issue.message);
    }
  }

  const outgoingCountById = new Map<string, number>();
  const incomingCountById = new Map<string, number>();
  for (const edge of model.edges) {
    outgoingCountById.set(
      edge.source,
      (outgoingCountById.get(edge.source) ?? 0) + 1,
    );
    incomingCountById.set(
      edge.target,
      (incomingCountById.get(edge.target) ?? 0) + 1,
    );
  }
  const memberCountByContainerId = new Map<string, number>();
  for (const node of model.nodes) {
    if (node.parentId) {
      memberCountByContainerId.set(
        node.parentId,
        (memberCountByContainerId.get(node.parentId) ?? 0) + 1,
      );
    }
  }

  const registry = service.getRegistry();
  let stepIndex = 0;
  const canvasNodes: WorkflowCanvasNode[] = model.nodes.map((builtNode) => {
    const handler = registry.getNodeHandler(
      builtNode.type,
    ) as WorkflowNodeHandler;
    const isStepNode =
      !handler.isRoot &&
      !handler.isContainer &&
      handler.canBridgeOnRemove === true;
    const currentStepIdx = isStepNode ? stepIndex++ : 0;

    const validationError = isLoopGroupDraft(builtNode.data)
      ? (groupIssues.get(builtNode.data.groupKey) ??
        builtNode.validation.issues[0]?.message ??
        null)
      : (nodeIssues.get(builtNode.data.nodeKey) ??
        builtNode.validation.issues[0]?.message ??
        null);

    const data = handler.toCanvasData
      ? handler.toCanvasData({
          data: builtNode.data,
          form,
          stepIndex: currentStepIdx,
          outgoingCount: outgoingCountById.get(builtNode.id) ?? 0,
          incomingCount: incomingCountById.get(builtNode.id) ?? 0,
          memberCount: memberCountByContainerId.get(builtNode.id) ?? 0,
          validationError,
          context: handlerContext,
        })
      : builtNode.data;

    return {
      id: builtNode.id,
      type: builtNode.type,
      position: builtNode.position,
      width: builtNode.width,
      height: builtNode.height,
      ...(builtNode.parentId ? { parentId: builtNode.parentId } : {}),
      ...(builtNode.isContainer
        ? { zIndex: -1 }
        : builtNode.parentId
          ? { zIndex: 1 }
          : {}),
      data,
    } as WorkflowCanvasNode;
  });

  const absBounds = computeNodeAbsBounds(model);
  const maxBottomByContainer = computeContainerBottomY(model, absBounds);
  const nodeById = new Map<string, GraphNode<WorkflowGraphNodeRecord>>(
    model.nodes.map((n) => [n.id, n]),
  );
  const loopBackCounters = new Map<string, number>();

  const canvasEdges: WorkflowCanvasEdge[] = model.edges.map(
    (builtEdge: GraphEdge<WorkflowGraphEdgeDraft>) => {
      const meta = builtEdge.layoutMeta;
      const srcNode = nodeById.get(builtEdge.source);
      const srcBounds = absBounds.get(builtEdge.source);
      const tgtBounds = absBounds.get(builtEdge.target);

      const parallelCentered =
        meta.parallelCount > 1
          ? meta.parallelIndex - (meta.parallelCount - 1) / 2
          : 0;
      const labelOffsetX =
        meta.isInternalContainerEdge && meta.parallelCount > 1
          ? Math.round(parallelCentered * 28)
          : 0;
      const labelOffsetY =
        meta.parallelCount > 1
          ? Math.round(
              parallelCentered * (meta.isInternalContainerEdge ? 18 : 26),
            )
          : 0;

      let loopBackLaneIndex = 0;
      let loopBackClearance = 0;
      if (meta.isBackEdge && srcNode?.parentId && srcBounds && tgtBounds) {
        loopBackLaneIndex = loopBackCounters.get(srcNode.parentId) ?? 0;
        loopBackCounters.set(srcNode.parentId, loopBackLaneIndex + 1);
        const maxMemberAbsBottomY = maxBottomByContainer.get(srcNode.parentId);
        if (maxMemberAbsBottomY !== undefined) {
          const srcHandleY = srcBounds.absCenterY + meta.sourceOffset;
          const tgtHandleY = tgtBounds.absCenterY + meta.targetOffset;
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
      if (
        meta.isInternalContainerEdge &&
        srcBounds &&
        tgtBounds &&
        Math.abs(srcBounds.absCenterY - tgtBounds.absCenterY) <
          srcBounds.height * 0.6 &&
        tgtBounds.absX - (srcBounds.absX + srcBounds.width) >
          layout.loopInnerHorizontalGap * 1.5
      ) {
        loopSkipArcHeight = Math.round(srcBounds.height / 2 + 22);
      }

      const isValid = builtEdge.validation.isValid;
      const edgeClass = eventEdgeHandler.getCanvasClass({
        event: builtEdge.data.event,
        isLoopBack: meta.isBackEdge,
        isExit: meta.isContainerExitEdge,
        isValid,
      });

      const edgeData = eventEdgeHandler.buildCanvasData(builtEdge.data, {
        isLoopBack: meta.isBackEdge,
        isExit: meta.isContainerExitEdge,
        isValid,
        parallelIndex: meta.parallelIndex,
        parallelCount: meta.parallelCount,
        sourceSlotIndex: meta.sourceSlotIndex,
        sourceSlotCount: meta.sourceSlotCount,
        sourceOffset: meta.sourceOffset,
        targetSlotIndex: meta.targetSlotIndex,
        targetSlotCount: meta.targetSlotCount,
        targetOffset: meta.targetOffset,
        stepPosition: meta.stepPosition,
        labelOffsetX,
        labelOffsetY,
        loopBackClearance,
        loopBackLaneIndex,
        loopSkipArcHeight,
      });

      return {
        id: builtEdge.id,
        source: builtEdge.source,
        target: builtEdge.target,
        sourceHandle: builtEdge.sourceHandle as WorkflowHandle,
        targetHandle: builtEdge.targetHandle as WorkflowHandle,
        type: builtEdge.type as typeof WORKFLOW_EDGE_TYPE.EVENT,
        markerEnd: { ...WORKFLOW_EDGE_MARKER },
        class: edgeClass,
        data: edgeData,
      };
    },
  );

  return { nodes: canvasNodes, edges: canvasEdges };
}

/**
 * Resolves the display title for a {@link WorkflowGraphSelection} in the config drawer.
 */
export function getWorkflowSelectionTitle(
  selection: WorkflowGraphSelection | null | undefined,
  context: WorkflowNodeHandlerContext = {},
): string {
  if (!selection) return "";
  const handler = selection.handler as WorkflowElementHandler;
  if (handler.getDrawerTitle) {
    return handler.getDrawerTitle(selection.element.data as never, context);
  }
  return selection.title;
}

/**
 * Applies an add-node or connect-existing option via {@link GraphService.applyAddOption},
 * generating unique workflow node keys and handling loop container exit boundaries.
 */
export function applyWorkflowAddOption({
  service = getWorkflowGraphService(),
  form,
  params,
  context = {},
}: {
  service?: WorkflowGraphService;
  form: WorkflowFormLike;
  params: GraphApplyAddOptionParams<
    WorkflowGraphNodeRecord,
    WorkflowGraphEdgeDraft
  >;
  context?: WorkflowNodeHandlerContext;
}): GraphResult<
  GraphApplyAddOptionResult<WorkflowGraphNodeRecord, WorkflowGraphEdgeDraft>
> {
  const graphInput = formToGraphInput(form);
  const existingKeys = new Set(
    (Array.isArray(form.nodes) ? form.nodes : []).map((n) => n.nodeKey),
  );

  if (params.kind === GRAPH_ADD_OPTION_KIND.EXISTING_NODE) {
    const edgeDraft = eventEdgeHandler.createDefaultData(context, {
      event: params.edgeData?.event ?? WORKFLOW_NODE_EVENT.COMPLETED,
    });
    return service.applyAddOption(
      graphInput,
      {
        ...params,
        edgeData: edgeDraft,
      },
      context,
    );
  }

  const isEnd = params.nodeType === WORKFLOW_NODE_TYPE.END;
  const nodeKey = allocUniqueKey(existingKeys, isEnd ? "end" : "step");
  const nodeId = params.nodeId ?? nodeCanvasId(nodeKey);
  const handler = service.getRegistry().getNodeHandler(params.nodeType);
  const baseDraft = (params.nodeData ??
    handler.createDefaultData?.(context)) as WorkflowGraphNodeDraft;
  const nodeDraft: WorkflowGraphNodeDraft = {
    ...baseDraft,
    nodeKey,
  };

  let resolvedParentId = params.parentId;
  if (resolvedParentId === undefined) {
    if (isEnd) {
      resolvedParentId = null;
    } else {
      const sourceNode = graphInput.nodes.find(
        (n) => n.id === params.sourceNodeId,
      );
      const sourceParentId = sourceNode?.parentId ?? null;
      if (
        sourceParentId &&
        params.branchMode === GRAPH_ADD_BRANCH_MODE.INSERT
      ) {
        const edgeEvent = params.edgeData?.event;
        const splicedEdge = graphInput.edges.find(
          (e) =>
            e.source === params.sourceNodeId &&
            (edgeEvent === undefined || e.data.event === edgeEvent),
        );
        const oldTarget = splicedEdge
          ? graphInput.nodes.find((n) => n.id === splicedEdge.target)
          : undefined;
        resolvedParentId =
          oldTarget?.parentId === sourceParentId ? sourceParentId : null;
      } else {
        resolvedParentId = sourceParentId;
      }
    }
  }

  const edgeEvent = params.edgeData?.event ?? WORKFLOW_NODE_EVENT.COMPLETED;
  const edgeDraft = eventEdgeHandler.createDefaultData(context, {
    event: edgeEvent,
  });
  const followUpDraft = eventEdgeHandler.createDefaultData(context, {
    event: WORKFLOW_NODE_EVENT.COMPLETED,
  });

  return service.applyAddOption(
    graphInput,
    {
      ...params,
      nodeId,
      nodeData: {
        ...nodeDraft,
        loopGroupKey: resolvedParentId ? nodeDraft.loopGroupKey : null,
      },
      parentId: resolvedParentId,
      edgeData: edgeDraft,
      followUpEdgeType: params.followUpEdgeType ?? WORKFLOW_EDGE_TYPE.EVENT,
      followUpEdgeData: params.followUpEdgeData ?? followUpDraft,
    },
    context,
  );
}

/**
 * Updates start-node fields (`branchTemplate`, `baseBranch`, `label`) on `form`
 * via {@link GraphService.updateNode}.
 */
export function updateWorkflowStartNode({
  service = getWorkflowGraphService(),
  form,
  patch,
  context = {},
}: {
  service?: WorkflowGraphService;
  form: WorkflowFormState;
  patch: StartNodePatch;
  context?: WorkflowNodeHandlerContext;
}): void {
  if (patch.branchTemplate !== undefined) {
    form.branchTemplate = patch.branchTemplate;
  }
  if (patch.baseBranch !== undefined) {
    form.baseBranch = patch.baseBranch;
  }
  if (patch.label !== undefined) {
    const startNode = form.nodes.find(
      (n) => n.nodeType === WORKFLOW_GRAPH_NODE_TYPE.START,
    );
    if (!startNode) return;
    const result = service.updateNode(
      formToGraphInput(form),
      nodeCanvasId(startNode.nodeKey),
      { label: patch.label },
      context,
    );
    if (result.ok) {
      form.nodes = syncGraphToForm(result.value.graph).nodes;
    }
  }
}

/**
 * Creates a new loop group container anchored at `entryNodeKey` via
 * {@link GraphService.createContainer}.
 */
export function createWorkflowLoopGroup({
  service = getWorkflowGraphService(),
  form,
  entryNodeKey,
  label,
  iterationLimit = DEFAULT_LOOP_ITERATION_LIMIT,
  context = {},
}: {
  service?: WorkflowGraphService;
  form: WorkflowFormLike;
  entryNodeKey: string;
  label?: string;
  iterationLimit?: number | string;
  context?: WorkflowNodeHandlerContext;
}): GraphResult<
  GraphMutationResult<WorkflowGraphNodeRecord, WorkflowGraphEdgeDraft>
> {
  const existingGroups = Array.isArray(form.loopGroups) ? form.loopGroups : [];
  const groupKey = allocUniqueKey(
    new Set(existingGroups.map((g) => g.groupKey)),
    "loop",
  );
  const entryNode = (Array.isArray(form.nodes) ? form.nodes : []).find(
    (n) => n.nodeKey === entryNodeKey,
  );
  const derivedLabel =
    String(label ?? "").trim() ||
    (entryNode
      ? `${String(entryNode.label || entryNode.step?.label || "Loop").trim()} Loop`
      : "Loop Group");

  const handler = service
    .getRegistry()
    .getNodeHandler(WORKFLOW_NODE_TYPE.LOOP_GROUP);
  const groupData = handler.createDefaultData?.(context, {
    groupKey,
    label: derivedLabel,
    iterationLimit,
    entryNodeKey,
  }) as WorkflowLoopGroupDraft;

  return service.createContainer(
    formToGraphInput(form),
    {
      id: loopGroupCanvasId(groupKey),
      type: WORKFLOW_NODE_TYPE.LOOP_GROUP,
      data: groupData,
      memberNodeIds: [nodeCanvasId(entryNodeKey)],
    },
    context,
  );
}

/**
 * Picks an eligible step node and creates a loop group container for it via
 * {@link createWorkflowLoopGroup}.
 */
export function createWorkflowLoopGroupFromCanvas({
  service = getWorkflowGraphService(),
  form,
  context = {},
}: {
  service?: WorkflowGraphService;
  form: WorkflowFormLike;
  context?: WorkflowNodeHandlerContext;
}): GraphResult<
  GraphMutationResult<WorkflowGraphNodeRecord, WorkflowGraphEdgeDraft>
> | null {
  const nodes = Array.isArray(form.nodes) ? form.nodes : [];
  const candidate =
    nodes.find(
      (n) =>
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END &&
        !n.loopGroupKey,
    ) ??
    nodes.find(
      (n) =>
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
        n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END,
    );
  if (!candidate) return null;
  return createWorkflowLoopGroup({
    service,
    form,
    entryNodeKey: candidate.nodeKey,
    context,
  });
}

export interface WorkflowEdgeRemovalPreview {
  readonly edge: WorkflowGraphEdgeDraft | null;
  readonly removedNodes: WorkflowGraphNodeDraft[];
  readonly sourceNode: WorkflowGraphNodeDraft | null;
  readonly targetNode: WorkflowGraphNodeDraft | null;
}

/**
 * Applies a successful {@link GraphService} mutation result onto a mutable
 * {@link WorkflowFormState}, returning the updated graph document or `null`.
 */
export function applyWorkflowGraphMutation(
  form: WorkflowFormState,
  result: GraphResult<{ readonly graph: WorkflowGraphInputDoc }> | null,
): WorkflowGraphInputDoc | null {
  if (!result || !result.ok) return null;
  const synced = syncGraphToForm(result.value.graph);
  form.nodes = synced.nodes;
  form.edges = synced.edges;
  form.loopGroups = synced.loopGroups;
  return result.value.graph;
}

/**
 * Returns whether the workflow draft has at least one ungrouped step node
 * eligible to start a new loop group container.
 */
export function canCreateWorkflowLoopGroup(
  form: WorkflowFormLike | null | undefined,
): boolean {
  const nodes = Array.isArray(form?.nodes) ? form.nodes : [];
  return nodes.some(
    (n) =>
      n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.START &&
      n.nodeType !== WORKFLOW_GRAPH_NODE_TYPE.END &&
      !n.loopGroupKey,
  );
}

/**
 * Projects a {@link WorkflowGraphEdgeRemovalPlan} into the dialog preview
 * records (target edge, removed downstream nodes, and source/target nodes).
 */
export function resolveEdgeRemovalPreview(
  plan: WorkflowGraphEdgeRemovalPlan | null | undefined,
  nodes: readonly WorkflowGraphNodeDraft[],
): WorkflowEdgeRemovalPreview {
  const edge = plan?.edge.data ?? null;
  const removedNodes = (plan?.removedNodes ?? [])
    .map((n) => n.data as WorkflowGraphNodeRecord)
    .filter((d): d is WorkflowGraphNodeDraft => "nodeKey" in d);
  const sourceNode = edge
    ? (nodes.find((n) => n.nodeKey === edge.sourceNodeKey) ?? null)
    : null;
  const targetNode = edge
    ? (nodes.find((n) => n.nodeKey === edge.targetNodeKey) ?? null)
    : null;
  return { edge, removedNodes, sourceNode, targetNode };
}

/**
 * Builds the {@link WorkflowNodeActionCallbacks} table wired to {@link GraphService}
 * mutations for a workflow editor form.
 */
export function createWorkflowGraphActionCallbacks({
  service = getWorkflowGraphService(),
  getForm,
  getContext,
  setSelectedElementId,
  openAddBranch,
  requestRemoveEdge,
}: {
  service?: WorkflowGraphService;
  getForm: () => WorkflowFormState;
  getContext: () => WorkflowNodeHandlerContext;
  setSelectedElementId: (elementId: string | null) => void;
  openAddBranch: (sourceNodeKey: string) => void;
  requestRemoveEdge: (edgeLocalKey: number) => void;
}): WorkflowNodeActionCallbacks {
  return {
    onUpdateStart(patch) {
      updateWorkflowStartNode({
        service,
        form: getForm(),
        patch,
        context: getContext(),
      });
    },
    onUpdateStep(nodeKey, patch) {
      const form = getForm();
      applyWorkflowGraphMutation(
        form,
        service.updateNode(
          formToGraphInput(form),
          nodeCanvasId(nodeKey),
          patch,
          getContext(),
        ),
      );
    },
    onUpdateEndLabel(nodeKey, label) {
      const form = getForm();
      applyWorkflowGraphMutation(
        form,
        service.updateNode(
          formToGraphInput(form),
          nodeCanvasId(nodeKey),
          { label },
          getContext(),
        ),
      );
    },
    onRemoveNode(nodeKey) {
      const form = getForm();
      const updated = applyWorkflowGraphMutation(
        form,
        service.removeNode(
          formToGraphInput(form),
          nodeCanvasId(nodeKey),
          undefined,
          getContext(),
        ),
      );
      if (updated) {
        setSelectedElementId(null);
      }
    },
    onOpenAddBranch(sourceNodeKey) {
      openAddBranch(sourceNodeKey);
    },
    onAssignLoopGroup(nodeKey, groupKey) {
      const form = getForm();
      const input = formToGraphInput(form);
      const targetId = nodeCanvasId(nodeKey);
      if (groupKey) {
        applyWorkflowGraphMutation(
          form,
          service.assignContainerMember(
            input,
            loopGroupCanvasId(groupKey),
            targetId,
            true,
            getContext(),
          ),
        );
        return;
      }
      const currentNode = form.nodes.find((n) => n.nodeKey === nodeKey);
      if (currentNode?.loopGroupKey) {
        applyWorkflowGraphMutation(
          form,
          service.assignContainerMember(
            input,
            loopGroupCanvasId(currentNode.loopGroupKey),
            targetId,
            false,
            getContext(),
          ),
        );
      }
    },
    onCreateLoopGroupFromNode(entryNodeKey) {
      const form = getForm();
      const result = createWorkflowLoopGroup({
        service,
        form,
        entryNodeKey,
        context: getContext(),
      });
      if (
        applyWorkflowGraphMutation(form, result) &&
        result.ok &&
        result.value.affectedContainerId
      ) {
        setSelectedElementId(result.value.affectedContainerId);
      }
    },
    onSelectLoopGroup(groupKey) {
      setSelectedElementId(loopGroupCanvasId(groupKey));
    },
    onUpdateLoopGroup(groupKey, patch) {
      const form = getForm();
      applyWorkflowGraphMutation(
        form,
        service.updateContainer(
          formToGraphInput(form),
          loopGroupCanvasId(groupKey),
          patch,
          getContext(),
        ),
      );
    },
    onToggleLoopMember(groupKey, nodeKey, included) {
      const form = getForm();
      applyWorkflowGraphMutation(
        form,
        service.assignContainerMember(
          formToGraphInput(form),
          loopGroupCanvasId(groupKey),
          nodeCanvasId(nodeKey),
          included,
          getContext(),
        ),
      );
    },
    onRemoveLoopGroup(groupKey) {
      const form = getForm();
      const updated = applyWorkflowGraphMutation(
        form,
        service.removeContainer(
          formToGraphInput(form),
          loopGroupCanvasId(groupKey),
          { removeMembers: false },
          getContext(),
        ),
      );
      if (updated) {
        setSelectedElementId(null);
      }
    },
    onAddEdge(sourceNodeKey, event, targetNodeKey) {
      const form = getForm();
      const localKey = allocLocalKey();
      applyWorkflowGraphMutation(
        form,
        service.addEdge(
          formToGraphInput(form),
          {
            id: edgeCanvasId(localKey),
            type: WORKFLOW_EDGE_TYPE.EVENT,
            source: nodeCanvasId(sourceNodeKey),
            target: nodeCanvasId(targetNodeKey),
            data: {
              localKey,
              sourceNodeKey,
              event,
              targetNodeKey,
            },
          },
          getContext(),
        ),
      );
    },
    onUpdateEdge(edgeLocalKey, patch) {
      const form = getForm();
      applyWorkflowGraphMutation(
        form,
        service.updateEdge(
          formToGraphInput(form),
          edgeCanvasId(edgeLocalKey),
          {
            ...(patch.targetNodeKey !== undefined
              ? { target: nodeCanvasId(patch.targetNodeKey) }
              : {}),
            data: patch,
          },
          getContext(),
        ),
      );
    },
    onRemoveEdge(edgeLocalKey) {
      requestRemoveEdge(edgeLocalKey);
    },
  };
}

export type { LoopGroupPatch, StartNodePatch, StepPatch };
