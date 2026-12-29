import { isRecord } from "../guards.js";
import {
  GRAPH_ELEMENT_KIND,
  type GraphEdgeHandler,
  type GraphNodeHandler,
} from "./contracts.js";
import type { GraphRegistry } from "./registry.js";
import {
  GRAPH_ADD_BRANCH_MODE,
  GRAPH_ADD_OPTION_KIND,
  GRAPH_SERVICE_ERROR_CODE,
  GraphElementId,
  type GraphAddEdgeInput,
  type GraphAddNodeInput,
  type GraphApplyAddOptionParams,
  type GraphApplyAddOptionResult,
  type GraphCreateContainerInput,
  type GraphEdgeInput,
  type GraphEdgeRemovalOptions,
  type GraphEdgeRemovalPlan,
  type GraphInput,
  type GraphMutationResult,
  type GraphNodeInput,
  type GraphRemoveContainerOptions,
  type GraphRemoveNodeOptions,
  type GraphResult,
  type GraphUpdateEdgeInput,
} from "./types.js";
import {
  allocateUniqueId,
  collectReachableNodeIds,
  createServiceError,
  errResult,
  okResult,
  scopeIssues,
  validateGraphStructure,
  type GraphStructureValidationOutcome,
} from "./validation.js";

function mergeOrUpdateData<TData>(
  current: TData,
  patch: unknown,
  context: unknown,
  customUpdater?: (data: TData, patch: unknown, context: unknown) => TData,
): TData {
  if (customUpdater) {
    return customUpdater(current, patch, context);
  }
  if (typeof patch === "function") {
    return (patch as (prev: TData) => TData)(current);
  }
  if (isRecord(current) && isRecord(patch)) {
    return { ...current, ...patch } as TData;
  }
  return patch as TData;
}

function validateEdgeConnection<TNodeData, TEdgeData, TContext>(
  edgeHandler: GraphEdgeHandler<TEdgeData, TContext>,
  sourceNode: GraphNodeInput<TNodeData>,
  targetNode: GraphNodeInput<TNodeData>,
  targetHandler: GraphNodeHandler<TNodeData, TContext>,
  edgeData: TEdgeData,
  context: TContext,
) {
  if (edgeHandler.canConnect) {
    const check = edgeHandler.canConnect(
      {
        sourceId: sourceNode.id,
        sourceType: sourceNode.type,
        sourceData: sourceNode.data,
        targetId: targetNode.id,
        targetType: targetNode.type,
        targetData: targetNode.data,
        edgeData,
      },
      context,
    );
    if (!check.allowed) {
      return createServiceError(
        GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
        check.reason ??
          `Edge type "${edgeHandler.type}" cannot connect "${sourceNode.id}" to "${targetNode.id}".`,
        {
          elementKind: GRAPH_ELEMENT_KIND.EDGE,
          handlerType: edgeHandler.type,
        },
      );
    }
  }

  if (targetHandler.canAcceptIncoming) {
    const check = targetHandler.canAcceptIncoming(
      {
        targetId: targetNode.id,
        targetData: targetNode.data,
        sourceId: sourceNode.id,
        sourceType: sourceNode.type,
        sourceData: sourceNode.data,
        edgeType: edgeHandler.type,
        edgeData,
      },
      context,
    );
    if (!check.allowed) {
      return createServiceError(
        GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
        check.reason ??
          `Node "${targetNode.id}" cannot accept incoming edge from "${sourceNode.id}".`,
        {
          elementKind: GRAPH_ELEMENT_KIND.NODE,
          targetId: targetNode.id,
        },
      );
    }
  }

  return null;
}

function hasDuplicateEdge<TEdgeData, TContext>(
  edges: readonly GraphEdgeInput<TEdgeData>[],
  edgeHandler: GraphEdgeHandler<TEdgeData, TContext>,
  sourceId: string,
  targetId: string,
  edgeData: TEdgeData,
  ignoreEdgeId?: string,
): boolean {
  for (const existing of edges) {
    if (ignoreEdgeId && existing.id === ignoreEdgeId) continue;
    if (
      existing.type !== edgeHandler.type ||
      existing.source !== sourceId ||
      existing.target !== targetId
    ) {
      continue;
    }
    if (edgeHandler.isEquivalent) {
      if (edgeHandler.isEquivalent(existing.data, edgeData)) return true;
    } else if (!edgeHandler.allowParallel) {
      return true;
    }
  }
  return false;
}

function checkContainerJoin<TNodeData, TContext>(
  node: GraphNodeInput<TNodeData>,
  nodeHandler: GraphNodeHandler<TNodeData, TContext>,
  container: GraphNodeInput<TNodeData>,
  containerHandler: GraphNodeHandler<TNodeData, TContext>,
  graph: GraphInput<TNodeData, unknown>,
  context: TContext,
  memberNodeIdsOverride?: ReadonlySet<string>,
) {
  if (!containerHandler.isContainer) {
    return createServiceError(
      GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
      `Node "${container.id}" (type "${container.type}") is not a container.`,
      {
        elementKind: GRAPH_ELEMENT_KIND.NODE,
        targetId: container.id,
        handlerType: container.type,
      },
    );
  }
  if (node.id === container.id) {
    return createServiceError(
      GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
      `Container "${container.id}" cannot contain itself.`,
      { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: node.id },
    );
  }
  if (nodeHandler.canJoinContainer) {
    const joinCheck = nodeHandler.canJoinContainer(
      {
        nodeId: node.id,
        data: node.data,
        containerId: container.id,
        containerType: container.type,
        containerData: container.data,
      },
      context,
    );
    if (!joinCheck.allowed) {
      return createServiceError(
        GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
        joinCheck.reason ??
          `Node "${node.id}" cannot join container "${container.id}".`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: node.id },
      );
    }
  }
  if (containerHandler.checkMemberEligibility) {
    const memberNodeIds =
      memberNodeIdsOverride ??
      new Set(
        graph.nodes.filter((n) => n.parentId === container.id).map((n) => n.id),
      );
    const eligCheck = containerHandler.checkMemberEligibility(
      {
        containerId: container.id,
        containerData: container.data,
        candidateNode: {
          id: node.id,
          type: node.type,
          parentId: node.parentId ?? null,
          data: node.data,
        },
        nodes: graph.nodes.map((n) => ({
          id: n.id,
          type: n.type,
          parentId: n.parentId ?? null,
          data: n.data,
        })),
        edges: graph.edges.map((e) => ({
          id: e.id,
          type: e.type,
          source: e.source,
          target: e.target,
          data: e.data,
        })),
        memberNodeIds,
      },
      context,
    );
    if (!eligCheck.allowed) {
      return createServiceError(
        GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
        eligCheck.reason ??
          `Node "${node.id}" is not eligible for container "${container.id}".`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: node.id },
      );
    }
  }
  return null;
}

function reconcileContainersAfterRemoval<TNodeData, TEdgeData, TContext>(
  nodes: readonly GraphNodeInput<TNodeData>[],
  removedNodeIds: ReadonlySet<string>,
  structure: GraphStructureValidationOutcome<TNodeData, TEdgeData, TContext>,
  context: TContext,
): GraphNodeInput<TNodeData>[] {
  return nodes.map((node) => {
    const handler = structure.nodeHandlers.get(node.id);
    if (!handler?.isContainer || !handler.reconcileContainer) {
      return node;
    }
    const removedMembers = [...removedNodeIds].filter(
      (id) => structure.nodeById.get(id)?.parentId === node.id,
    );
    if (removedMembers.length === 0) return node;
    const remainingMemberIds = nodes
      .filter((n) => n.parentId === node.id)
      .map((n) => n.id);
    return {
      ...node,
      data: handler.reconcileContainer(
        {
          containerId: node.id,
          containerData: node.data,
          addedMemberIds: [],
          removedMemberIds: removedMembers,
          remainingMemberIds,
        },
        context,
      ),
    };
  });
}

/**
 * Computes the impact of removing an edge, including downstream nodes that
 * become unreachable and containers emptied by those removals.
 */
export function computeEdgeRemovalPlan<TNodeData, TEdgeData, TContext>(
  structure: GraphStructureValidationOutcome<TNodeData, TEdgeData, TContext>,
  graph: GraphInput<TNodeData, TEdgeData>,
  edgeId: string,
  options: GraphEdgeRemovalOptions | undefined,
  context: TContext,
): GraphResult<GraphEdgeRemovalPlan<TNodeData, TEdgeData>> {
  const targetEdge = structure.edgeById.get(edgeId);
  if (!targetEdge) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.EDGE_NOT_FOUND,
        `Edge "${edgeId}" does not exist in the graph.`,
        { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: edgeId },
      ),
    );
  }

  const edgesWithoutTarget = graph.edges.filter((e) => e.id !== edgeId);
  const explicitRoots = new Set(options?.rootNodeIds ?? []);
  const protectedIds = new Set<string>();
  const rootIds: string[] = [];

  for (const node of graph.nodes) {
    const handler = structure.nodeHandlers.get(node.id);
    const isRoot = Boolean(
      node.isRoot || handler?.isRoot || explicitRoots.has(node.id),
    );
    if (isRoot) {
      rootIds.push(node.id);
      protectedIds.add(node.id);
    } else if (handler?.canBeOrphaned === false) {
      protectedIds.add(node.id);
    }
  }

  const downstreamIds = structure.nodeById.has(targetEdge.target)
    ? collectReachableNodeIds([targetEdge.target], edgesWithoutTarget)
    : new Set<string>();

  const removedNodeIds = new Set<string>();
  if (rootIds.length > 0) {
    const reachableFromRoots = collectReachableNodeIds(
      rootIds,
      edgesWithoutTarget,
    );
    for (const node of graph.nodes) {
      if (
        !protectedIds.has(node.id) &&
        downstreamIds.has(node.id) &&
        !reachableFromRoots.has(node.id)
      ) {
        removedNodeIds.add(node.id);
      }
    }
  } else {
    let changed = true;
    while (changed) {
      changed = false;
      const incomingCounts = new Map<string, number>();
      for (const edge of edgesWithoutTarget) {
        if (
          removedNodeIds.has(edge.source) ||
          removedNodeIds.has(edge.target) ||
          edge.source === edge.target
        ) {
          continue;
        }
        incomingCounts.set(
          edge.target,
          (incomingCounts.get(edge.target) ?? 0) + 1,
        );
      }
      for (const id of downstreamIds) {
        if (
          !protectedIds.has(id) &&
          !removedNodeIds.has(id) &&
          (incomingCounts.get(id) ?? 0) === 0
        ) {
          removedNodeIds.add(id);
          changed = true;
        }
      }
    }
  }

  const removedNodes = graph.nodes.filter((n) => removedNodeIds.has(n.id));
  const survivingNonEmptied = graph.nodes.filter(
    (n) => !removedNodeIds.has(n.id),
  );

  const removedContainerIds: string[] = [];
  for (const node of survivingNonEmptied) {
    const handler = structure.nodeHandlers.get(node.id);
    if (!handler?.isContainer) continue;
    const lostMember = removedNodes.some((rn) => rn.parentId === node.id);
    const hasRemainingMember = survivingNonEmptied.some(
      (sn) => sn.parentId === node.id,
    );
    if (lostMember && !hasRemainingMember) {
      removedContainerIds.push(node.id);
      removedNodeIds.add(node.id);
    }
  }

  const nextNodesRaw = graph.nodes.filter((n) => !removedNodeIds.has(n.id));
  const nextNodes = reconcileContainersAfterRemoval(
    nextNodesRaw,
    removedNodeIds,
    structure,
    context,
  );
  const nextEdges = edgesWithoutTarget.filter(
    (e) => !removedNodeIds.has(e.source) && !removedNodeIds.has(e.target),
  );

  return okResult({
    edge: targetEdge,
    removedNodes,
    removedContainerIds,
    nodes: nextNodes,
    edges: nextEdges,
  });
}

export function executeAddNode<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  input: GraphAddNodeInput<TNodeData>,
  context: TContext,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  if (!registry.hasNodeHandler(input.type)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.UNKNOWN_NODE_TYPE,
        `Unknown node handler type "${String(input.type)}".`,
        {
          elementKind: GRAPH_ELEMENT_KIND.NODE,
          handlerType: String(input.type ?? ""),
        },
      ),
    );
  }

  const handler = registry.getNodeHandler(input.type);
  const existingIds = new Set(structure.nodeById.keys());
  const nodeId =
    input.id !== undefined
      ? GraphElementId.parse(input.id)
      : allocateUniqueId(existingIds, input.type);

  if (nodeId === null) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_NODE,
        `Invalid node id ${JSON.stringify(input.id)}.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE },
      ),
    );
  }
  if (structure.nodeById.has(nodeId)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.DUPLICATE_NODE_ID,
        `Node "${nodeId}" already exists.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nodeId },
      ),
    );
  }

  const nodeData =
    input.data !== undefined
      ? input.data
      : handler.createDefaultData
        ? handler.createDefaultData(context)
        : ({} as TNodeData);

  const newNode: GraphNodeInput<TNodeData> = {
    id: nodeId,
    type: input.type,
    data: nodeData,
    parentId: input.parentId ?? null,
    ...(input.position ? { position: input.position } : {}),
    ...(input.width !== undefined ? { width: input.width } : {}),
    ...(input.height !== undefined ? { height: input.height } : {}),
    ...(input.zIndex !== undefined ? { zIndex: input.zIndex } : {}),
    ...(input.isRoot !== undefined ? { isRoot: input.isRoot } : {}),
  };

  let nextNodes: GraphNodeInput<TNodeData>[] = [...graph.nodes, newNode];

  if (newNode.parentId) {
    const container = structure.nodeById.get(newNode.parentId);
    const containerHandler = structure.nodeHandlers.get(newNode.parentId);
    if (!container || !containerHandler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.CONTAINER_NOT_FOUND,
          `Container "${newNode.parentId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: newNode.parentId },
        ),
      );
    }
    const joinErr = checkContainerJoin(
      newNode,
      handler,
      container,
      containerHandler,
      graph,
      context,
    );
    if (joinErr) return errResult(joinErr);

    if (containerHandler.reconcileContainer) {
      const remainingMemberIds = nextNodes
        .filter((n) => n.parentId === container.id)
        .map((n) => n.id);
      nextNodes = nextNodes.map((n) =>
        n.id === container.id
          ? {
              ...n,
              data: containerHandler.reconcileContainer!(
                {
                  containerId: container.id,
                  containerData: container.data,
                  addedMemberIds: [nodeId],
                  removedMemberIds: [],
                  remainingMemberIds,
                },
                context,
              ),
            }
          : n,
      );
    }
  }

  const validation = handler.validate(newNode.data, context);
  return okResult(
    {
      graph: { nodes: nextNodes, edges: [...graph.edges] },
      affectedNodeId: nodeId,
    },
    scopeIssues(validation.issues, GRAPH_ELEMENT_KIND.NODE, nodeId),
  );
}

export function executeUpdateNode<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  nodeId: string,
  patchOrUpdater:
    Partial<TNodeData> | ((current: TNodeData) => TNodeData) | unknown,
  context: TContext,
  requireContainer: boolean = false,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  const existing = structure.nodeById.get(nodeId);
  const handler = structure.nodeHandlers.get(nodeId);
  if (!existing || !handler) {
    return errResult(
      createServiceError(
        requireContainer
          ? GRAPH_SERVICE_ERROR_CODE.CONTAINER_NOT_FOUND
          : GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `${requireContainer ? "Container" : "Node"} "${nodeId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nodeId },
      ),
    );
  }

  if (requireContainer && !handler.isContainer) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
        `Node "${nodeId}" (type "${existing.type}") is not a container.`,
        {
          elementKind: GRAPH_ELEMENT_KIND.NODE,
          targetId: nodeId,
          handlerType: existing.type,
        },
      ),
    );
  }

  const nextData = mergeOrUpdateData(
    existing.data,
    patchOrUpdater,
    context,
    handler.updateData as
      | ((data: TNodeData, patch: unknown, context: unknown) => TNodeData)
      | undefined,
  );
  const validation = handler.validate(nextData, context);
  const nextNodes = graph.nodes.map((n) =>
    n.id === nodeId ? { ...n, data: nextData } : n,
  );

  return okResult(
    {
      graph: { nodes: nextNodes, edges: [...graph.edges] },
      ...(requireContainer
        ? { affectedContainerId: nodeId }
        : { affectedNodeId: nodeId }),
    },
    scopeIssues(validation.issues, GRAPH_ELEMENT_KIND.NODE, nodeId),
  );
}

export function executeRemoveNode<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  nodeId: string,
  options: GraphRemoveNodeOptions | undefined,
  context: TContext,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  const target = structure.nodeById.get(nodeId);
  const handler = structure.nodeHandlers.get(nodeId);
  if (!target || !handler) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `Node "${nodeId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nodeId },
      ),
    );
  }

  if (handler.canRemove) {
    const check = handler.canRemove(target.data, context);
    if (!check.allowed) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
          check.reason ?? `Node "${nodeId}" cannot be removed.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nodeId },
        ),
      );
    }
  }

  const incoming = graph.edges.filter((e) => e.target === nodeId);
  const outgoing = graph.edges.filter((e) => e.source === nodeId);
  const remainingEdges = graph.edges.filter(
    (e) => e.source !== nodeId && e.target !== nodeId,
  );

  const shouldBridge =
    options?.bridgeEdges !== false && handler.canBridgeOnRemove !== false;
  if (
    shouldBridge &&
    options?.bridgeEdgeType !== undefined &&
    !registry.hasEdgeHandler(options.bridgeEdgeType)
  ) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.UNKNOWN_EDGE_TYPE,
        `Unknown bridge edge handler type "${String(options.bridgeEdgeType)}".`,
        {
          elementKind: GRAPH_ELEMENT_KIND.EDGE,
          handlerType: String(options.bridgeEdgeType),
        },
      ),
    );
  }
  const nextEdges = [...remainingEdges];

  if (shouldBridge && outgoing.length > 0) {
    const bridgeEdge = outgoing[0];
    const bridgeTargetId = bridgeEdge.target;
    const bridgeTargetNode = structure.nodeById.get(bridgeTargetId);
    const bridgeTargetHandler = structure.nodeHandlers.get(bridgeTargetId);
    const bridgeTargetAllowsBridging =
      bridgeTargetHandler?.canBridgeOnRemove !== false;

    for (const inc of incoming) {
      if (inc.source === bridgeTargetId) continue;
      const sourceHasOtherOutgoing = nextEdges.some(
        (e) => e.source === inc.source,
      );
      if (!bridgeTargetAllowsBridging && sourceHasOtherOutgoing) continue;

      const edgeType = options?.bridgeEdgeType ?? inc.type;
      const edgeData =
        options?.bridgeEdgeData !== undefined
          ? (options.bridgeEdgeData as TEdgeData)
          : inc.data;
      const edgeHandler = registry.hasEdgeHandler(edgeType)
        ? registry.getEdgeHandler(edgeType)
        : null;
      const incSourceNode = structure.nodeById.get(inc.source);
      if (
        edgeHandler &&
        incSourceNode &&
        bridgeTargetNode &&
        bridgeTargetHandler &&
        validateEdgeConnection(
          edgeHandler,
          incSourceNode,
          bridgeTargetNode,
          bridgeTargetHandler,
          edgeData,
          context,
        ) !== null
      ) {
        continue;
      }
      const duplicate = edgeHandler
        ? hasDuplicateEdge(
            nextEdges,
            edgeHandler,
            inc.source,
            bridgeTargetId,
            edgeData,
          )
        : nextEdges.some(
            (e) => e.source === inc.source && e.target === bridgeTargetId,
          );
      if (!duplicate) {
        const edgeIds = new Set(nextEdges.map((e) => e.id));
        nextEdges.push({
          id: allocateUniqueId(edgeIds, edgeType),
          type: edgeType,
          source: inc.source,
          target: bridgeTargetId,
          data: edgeData,
        });
      }
    }
  }

  const filteredNodes = graph.nodes
    .filter((n) => n.id !== nodeId)
    .map((n) => (n.parentId === nodeId ? { ...n, parentId: null } : n));
  const nextNodes = reconcileContainersAfterRemoval(
    filteredNodes,
    new Set([nodeId]),
    structure,
    context,
  );

  return okResult({
    graph: { nodes: nextNodes, edges: nextEdges },
    affectedNodeId: nodeId,
  });
}

export function executeApplyAddOption<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  params: GraphApplyAddOptionParams<TNodeData, TEdgeData>,
  context: TContext,
): GraphResult<GraphApplyAddOptionResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  const sourceNode = structure.nodeById.get(params.sourceNodeId);
  const sourceHandler = structure.nodeHandlers.get(params.sourceNodeId);
  if (!sourceNode || !sourceHandler) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `Source node "${params.sourceNodeId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: params.sourceNodeId },
      ),
    );
  }

  if (!registry.hasEdgeHandler(params.edgeType)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.UNKNOWN_EDGE_TYPE,
        `Unknown edge handler type "${String(params.edgeType)}".`,
        {
          elementKind: GRAPH_ELEMENT_KIND.EDGE,
          handlerType: String(params.edgeType ?? ""),
        },
      ),
    );
  }
  const edgeHandler = registry.getEdgeHandler(params.edgeType);

  const edgeData =
    params.edgeData !== undefined
      ? params.edgeData
      : edgeHandler.createDefaultData
        ? edgeHandler.createDefaultData(context)
        : ({} as TEdgeData);

  if (sourceHandler.getAddOptions) {
    const outgoingEdges = graph.edges
      .filter((e) => e.source === sourceNode.id)
      .map((e) => ({
        id: e.id,
        type: e.type,
        target: e.target,
        targetType: structure.nodeById.get(e.target)?.type ?? "",
        data: e.data,
      }));
    const descriptor = sourceHandler.getAddOptions(
      { nodeId: sourceNode.id, data: sourceNode.data, outgoingEdges },
      context,
    );
    if (!descriptor.canAddOutgoing) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
          descriptor.reason ??
            `Node "${sourceNode.id}" does not permit outgoing branches.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: sourceNode.id },
        ),
      );
    }
    if (
      params.kind === GRAPH_ADD_OPTION_KIND.EXISTING_NODE &&
      descriptor.allowExistingTargets === false
    ) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
          `Node "${sourceNode.id}" does not permit connecting to existing target nodes.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: sourceNode.id },
        ),
      );
    }
    if (
      params.branchMode === GRAPH_ADD_BRANCH_MODE.INSERT &&
      descriptor.allowInsert === false
    ) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
          `Node "${sourceNode.id}" does not permit insert branch mode.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: sourceNode.id },
        ),
      );
    }
    if (
      params.branchMode !== GRAPH_ADD_BRANCH_MODE.INSERT &&
      descriptor.allowParallel === false
    ) {
      const hasMatchingOutgoing = outgoingEdges.some((e) => {
        if (e.type !== params.edgeType) return false;
        if (edgeHandler.isEquivalent) {
          return edgeHandler.isEquivalent(e.data as TEdgeData, edgeData);
        }
        return true;
      });
      if (hasMatchingOutgoing) {
        return errResult(
          createServiceError(
            GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
            `Node "${sourceNode.id}" does not permit parallel branches for edge type "${params.edgeType}".`,
            { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: sourceNode.id },
          ),
        );
      }
    }
  }

  if (params.kind === GRAPH_ADD_OPTION_KIND.EXISTING_NODE) {
    const targetNode = structure.nodeById.get(params.targetNodeId);
    const targetHandler = structure.nodeHandlers.get(params.targetNodeId);
    if (!targetNode || !targetHandler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
          `Target node "${params.targetNodeId}" does not exist.`,
          {
            elementKind: GRAPH_ELEMENT_KIND.NODE,
            targetId: params.targetNodeId,
          },
        ),
      );
    }
    const connErr = validateEdgeConnection(
      edgeHandler,
      sourceNode,
      targetNode,
      targetHandler,
      edgeData,
      context,
    );
    if (connErr) return errResult(connErr);

    if (
      hasDuplicateEdge(
        graph.edges,
        edgeHandler,
        sourceNode.id,
        targetNode.id,
        edgeData,
      )
    ) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.DUPLICATE_EDGE,
          `An equivalent "${params.edgeType}" edge already connects "${sourceNode.id}" to "${targetNode.id}".`,
          { elementKind: GRAPH_ELEMENT_KIND.EDGE },
        ),
      );
    }

    const edgeId = allocateUniqueId(
      new Set(graph.edges.map((e) => e.id)),
      params.edgeType,
    );
    const newEdge: GraphEdgeInput<TEdgeData> = {
      id: edgeId,
      type: params.edgeType,
      source: sourceNode.id,
      target: targetNode.id,
      data: edgeData,
    };

    return okResult({
      graph: { nodes: [...graph.nodes], edges: [...graph.edges, newEdge] },
      selectedElementId: targetNode.id,
      createdNodeId: null,
      createdEdgeId: edgeId,
    });
  }

  // GRAPH_ADD_OPTION_KIND.NEW_NODE
  if (!registry.hasNodeHandler(params.nodeType)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.UNKNOWN_NODE_TYPE,
        `Unknown node handler type "${String(params.nodeType)}".`,
        {
          elementKind: GRAPH_ELEMENT_KIND.NODE,
          handlerType: String(params.nodeType ?? ""),
        },
      ),
    );
  }

  const nodeHandler = registry.getNodeHandler(params.nodeType);
  const existingNodeIds = new Set(structure.nodeById.keys());
  const newNodeId =
    params.nodeId !== undefined
      ? GraphElementId.parse(params.nodeId)
      : allocateUniqueId(existingNodeIds, params.nodeType);

  if (newNodeId === null) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_NODE,
        `Invalid node id ${JSON.stringify(params.nodeId)}.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE },
      ),
    );
  }
  if (structure.nodeById.has(newNodeId)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.DUPLICATE_NODE_ID,
        `Node "${newNodeId}" already exists.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: newNodeId },
      ),
    );
  }

  const newNodeData =
    params.nodeData !== undefined
      ? params.nodeData
      : nodeHandler.createDefaultData
        ? nodeHandler.createDefaultData(context)
        : ({} as TNodeData);

  const parentId =
    params.parentId !== undefined
      ? params.parentId
      : (sourceNode.parentId ?? null);

  const newNode: GraphNodeInput<TNodeData> = {
    id: newNodeId,
    type: params.nodeType,
    data: newNodeData,
    parentId,
  };

  const connErr = validateEdgeConnection(
    edgeHandler,
    sourceNode,
    newNode,
    nodeHandler,
    edgeData,
    context,
  );
  if (connErr) return errResult(connErr);

  const nextEdges = [...graph.edges];
  const edgeIds = new Set(nextEdges.map((e) => e.id));

  const matchingEdgeIdx =
    params.branchMode === GRAPH_ADD_BRANCH_MODE.INSERT
      ? nextEdges.findIndex((e) => {
          if (e.source !== sourceNode.id || e.type !== params.edgeType) {
            return false;
          }
          if (edgeHandler.isEquivalent) {
            return edgeHandler.isEquivalent(e.data, edgeData);
          }
          return true;
        })
      : -1;

  let createdEdgeId: string;
  if (matchingEdgeIdx >= 0) {
    const splicedEdge = nextEdges[matchingEdgeIdx];
    const oldTargetId = splicedEdge.target;
    const oldTargetNode = structure.nodeById.get(oldTargetId);
    const oldTargetHandler = structure.nodeHandlers.get(oldTargetId);

    const followUpType = params.followUpEdgeType ?? params.edgeType;
    if (!registry.hasEdgeHandler(followUpType)) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.UNKNOWN_EDGE_TYPE,
          `Unknown follow-up edge handler type "${String(followUpType)}".`,
          { elementKind: GRAPH_ELEMENT_KIND.EDGE, handlerType: followUpType },
        ),
      );
    }
    const followUpHandler = registry.getEdgeHandler(followUpType);
    const followUpData =
      params.followUpEdgeData !== undefined
        ? params.followUpEdgeData
        : followUpHandler.createDefaultData
          ? followUpHandler.createDefaultData(context)
          : edgeData;
    if (oldTargetNode && oldTargetHandler) {
      const followUpErr = validateEdgeConnection(
        followUpHandler,
        newNode,
        oldTargetNode,
        oldTargetHandler,
        followUpData,
        context,
      );
      if (followUpErr) return errResult(followUpErr);
    }

    nextEdges[matchingEdgeIdx] = {
      ...splicedEdge,
      target: newNodeId,
    };
    createdEdgeId = splicedEdge.id;

    const followUpId = allocateUniqueId(edgeIds, followUpType);
    edgeIds.add(followUpId);
    nextEdges.push({
      id: followUpId,
      type: followUpType,
      source: newNodeId,
      target: oldTargetId,
      data: followUpData,
    });
  } else {
    createdEdgeId = allocateUniqueId(edgeIds, params.edgeType);
    edgeIds.add(createdEdgeId);
    nextEdges.push({
      id: createdEdgeId,
      type: params.edgeType,
      source: sourceNode.id,
      target: newNodeId,
      data: edgeData,
    });
  }

  let nextNodes: GraphNodeInput<TNodeData>[] = [...graph.nodes, newNode];

  if (parentId) {
    const container = structure.nodeById.get(parentId);
    const containerHandler = structure.nodeHandlers.get(parentId);
    if (!container || !containerHandler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.CONTAINER_NOT_FOUND,
          `Container "${parentId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: parentId },
        ),
      );
    }
    const prospectiveGraph: GraphInput<TNodeData, TEdgeData> = {
      nodes: graph.nodes,
      edges: nextEdges,
    };
    const joinErr = checkContainerJoin(
      newNode,
      nodeHandler,
      container,
      containerHandler,
      prospectiveGraph,
      context,
    );
    if (joinErr) return errResult(joinErr);

    if (containerHandler.reconcileContainer) {
      const remainingMemberIds = nextNodes
        .filter((n) => n.parentId === container.id)
        .map((n) => n.id);
      nextNodes = nextNodes.map((n) =>
        n.id === container.id
          ? {
              ...n,
              data: containerHandler.reconcileContainer!(
                {
                  containerId: container.id,
                  containerData: container.data,
                  addedMemberIds: [newNodeId],
                  removedMemberIds: [],
                  remainingMemberIds,
                },
                context,
              ),
            }
          : n,
      );
    }
  }

  const validation = nodeHandler.validate(newNode.data, context);
  return okResult(
    {
      graph: { nodes: nextNodes, edges: nextEdges },
      selectedElementId: newNodeId,
      createdNodeId: newNodeId,
      createdEdgeId,
    },
    scopeIssues(validation.issues, GRAPH_ELEMENT_KIND.NODE, newNodeId),
  );
}

export function executeAddEdge<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  input: GraphAddEdgeInput<TEdgeData>,
  context: TContext,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  if (!registry.hasEdgeHandler(input.type)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.UNKNOWN_EDGE_TYPE,
        `Unknown edge handler type "${String(input.type)}".`,
        {
          elementKind: GRAPH_ELEMENT_KIND.EDGE,
          handlerType: String(input.type ?? ""),
        },
      ),
    );
  }
  const edgeHandler = registry.getEdgeHandler(input.type);

  const sourceNode = structure.nodeById.get(input.source);
  if (!sourceNode) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `Source node "${input.source}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: input.source },
      ),
    );
  }
  const targetNode = structure.nodeById.get(input.target);
  const targetHandler = structure.nodeHandlers.get(input.target);
  if (!targetNode || !targetHandler) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `Target node "${input.target}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: input.target },
      ),
    );
  }

  const existingIds = new Set(structure.edgeById.keys());
  const edgeId =
    input.id !== undefined
      ? GraphElementId.parse(input.id)
      : allocateUniqueId(existingIds, input.type);

  if (edgeId === null) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_EDGE,
        `Invalid edge id ${JSON.stringify(input.id)}.`,
        { elementKind: GRAPH_ELEMENT_KIND.EDGE },
      ),
    );
  }
  if (structure.edgeById.has(edgeId)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.DUPLICATE_EDGE_ID,
        `Edge "${edgeId}" already exists.`,
        { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: edgeId },
      ),
    );
  }

  const edgeData =
    input.data !== undefined
      ? input.data
      : edgeHandler.createDefaultData
        ? edgeHandler.createDefaultData(context)
        : ({} as TEdgeData);

  const connErr = validateEdgeConnection(
    edgeHandler,
    sourceNode,
    targetNode,
    targetHandler,
    edgeData,
    context,
  );
  if (connErr) return errResult(connErr);

  if (
    hasDuplicateEdge(
      graph.edges,
      edgeHandler,
      sourceNode.id,
      targetNode.id,
      edgeData,
    )
  ) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.DUPLICATE_EDGE,
        `An equivalent "${input.type}" edge already connects "${sourceNode.id}" to "${targetNode.id}".`,
        { elementKind: GRAPH_ELEMENT_KIND.EDGE },
      ),
    );
  }

  const newEdge: GraphEdgeInput<TEdgeData> = {
    id: edgeId,
    type: input.type,
    source: sourceNode.id,
    target: targetNode.id,
    data: edgeData,
    ...(input.sourceHandle !== undefined
      ? { sourceHandle: input.sourceHandle }
      : {}),
    ...(input.targetHandle !== undefined
      ? { targetHandle: input.targetHandle }
      : {}),
    ...(input.label !== undefined ? { label: input.label } : {}),
    ...(input.animated !== undefined ? { animated: input.animated } : {}),
    ...(input.class !== undefined ? { class: input.class } : {}),
    ...(input.zIndex !== undefined ? { zIndex: input.zIndex } : {}),
  };

  const validation = edgeHandler.validate(newEdge.data, context);
  return okResult(
    {
      graph: { nodes: [...graph.nodes], edges: [...graph.edges, newEdge] },
      affectedEdgeId: edgeId,
    },
    scopeIssues(validation.issues, GRAPH_ELEMENT_KIND.EDGE, edgeId),
  );
}

export function executeUpdateEdge<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  edgeId: string,
  patch: GraphUpdateEdgeInput<TEdgeData>,
  context: TContext,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  const existing = structure.edgeById.get(edgeId);
  const edgeHandler = structure.edgeHandlers.get(edgeId);
  if (!existing || !edgeHandler) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.EDGE_NOT_FOUND,
        `Edge "${edgeId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: edgeId },
      ),
    );
  }

  const nextSourceId = patch.source ?? existing.source;
  const nextTargetId = patch.target ?? existing.target;
  const sourceNode = structure.nodeById.get(nextSourceId);
  if (!sourceNode) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `Source node "${nextSourceId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nextSourceId },
      ),
    );
  }
  const targetNode = structure.nodeById.get(nextTargetId);
  const targetHandler = structure.nodeHandlers.get(nextTargetId);
  if (!targetNode || !targetHandler) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `Target node "${nextTargetId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nextTargetId },
      ),
    );
  }

  const nextData =
    patch.data !== undefined
      ? mergeOrUpdateData(
          existing.data,
          patch.data,
          context,
          edgeHandler.updateData as
            | ((data: TEdgeData, patch: unknown, context: unknown) => TEdgeData)
            | undefined,
        )
      : existing.data;

  const connErr = validateEdgeConnection(
    edgeHandler,
    sourceNode,
    targetNode,
    targetHandler,
    nextData,
    context,
  );
  if (connErr) return errResult(connErr);

  if (
    hasDuplicateEdge(
      graph.edges,
      edgeHandler,
      nextSourceId,
      nextTargetId,
      nextData,
      edgeId,
    )
  ) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.DUPLICATE_EDGE,
        `An equivalent "${existing.type}" edge already connects "${nextSourceId}" to "${nextTargetId}".`,
        { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: edgeId },
      ),
    );
  }

  const { data: _data, ...metaPatch } = patch;
  const nextEdges = graph.edges.map((e) =>
    e.id === edgeId
      ? {
          ...e,
          ...metaPatch,
          source: nextSourceId,
          target: nextTargetId,
          data: nextData,
        }
      : e,
  );

  const validation = edgeHandler.validate(nextData, context);
  return okResult(
    {
      graph: { nodes: [...graph.nodes], edges: nextEdges },
      affectedEdgeId: edgeId,
    },
    scopeIssues(validation.issues, GRAPH_ELEMENT_KIND.EDGE, edgeId),
  );
}

export function executeRemoveEdge<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  edgeId: string,
  options: GraphEdgeRemovalOptions | undefined,
  context: TContext,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  if (options?.pruneUnreachable === false) {
    if (!structure.edgeById.has(edgeId)) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.EDGE_NOT_FOUND,
          `Edge "${edgeId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: edgeId },
        ),
      );
    }
    return okResult({
      graph: {
        nodes: [...graph.nodes],
        edges: graph.edges.filter((e) => e.id !== edgeId),
      },
      affectedEdgeId: edgeId,
    });
  }

  const planResult = computeEdgeRemovalPlan(
    structure,
    graph,
    edgeId,
    options,
    context,
  );
  if (!planResult.ok) return planResult;

  return okResult({
    graph: {
      nodes: planResult.value.nodes,
      edges: planResult.value.edges,
    },
    affectedEdgeId: edgeId,
  });
}

export function executeCreateContainer<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  input: GraphCreateContainerInput<TNodeData>,
  context: TContext,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  if (!registry.hasNodeHandler(input.type)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.UNKNOWN_NODE_TYPE,
        `Unknown container handler type "${String(input.type)}".`,
        {
          elementKind: GRAPH_ELEMENT_KIND.NODE,
          handlerType: String(input.type ?? ""),
        },
      ),
    );
  }

  const containerHandler = registry.getNodeHandler(input.type);
  if (!containerHandler.isContainer) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
        `Node handler type "${input.type}" is not a container.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, handlerType: input.type },
      ),
    );
  }

  const existingIds = new Set(structure.nodeById.keys());
  const containerId =
    input.id !== undefined
      ? GraphElementId.parse(input.id)
      : allocateUniqueId(existingIds, input.type);

  if (containerId === null) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
        `Invalid container id ${JSON.stringify(input.id)}.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE },
      ),
    );
  }
  if (structure.nodeById.has(containerId)) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.DUPLICATE_NODE_ID,
        `Node "${containerId}" already exists.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: containerId },
      ),
    );
  }

  const memberIds = [...new Set(input.memberNodeIds ?? [])];
  const containerData =
    input.data !== undefined
      ? input.data
      : containerHandler.createDefaultData
        ? containerHandler.createDefaultData(context, {
            memberNodeIds: memberIds,
          })
        : ({} as TNodeData);

  const containerNode: GraphNodeInput<TNodeData> = {
    id: containerId,
    type: input.type,
    data: containerData,
    parentId: null,
    ...(input.position ? { position: input.position } : {}),
    ...(input.zIndex !== undefined ? { zIndex: input.zIndex } : {}),
  };

  const acceptedMemberIds = new Set<string>();
  for (const memberId of memberIds) {
    const member = structure.nodeById.get(memberId);
    const memberHandler = structure.nodeHandlers.get(memberId);
    if (!member || !memberHandler) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
          `Member node "${memberId}" does not exist.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: memberId },
        ),
      );
    }
    if (member.parentId) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
          `Node "${memberId}" already belongs to container "${member.parentId}".`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: memberId },
        ),
      );
    }
    const joinErr = checkContainerJoin(
      member,
      memberHandler,
      containerNode,
      containerHandler,
      graph,
      context,
      acceptedMemberIds,
    );
    if (joinErr) return errResult(joinErr);
    acceptedMemberIds.add(memberId);
  }

  const memberIdSet = new Set(memberIds);
  const reconciledContainer: GraphNodeInput<TNodeData> =
    memberIds.length > 0 && containerHandler.reconcileContainer
      ? {
          ...containerNode,
          data: containerHandler.reconcileContainer(
            {
              containerId,
              containerData: containerNode.data,
              addedMemberIds: memberIds,
              removedMemberIds: [],
              remainingMemberIds: memberIds,
            },
            context,
          ),
        }
      : containerNode;

  const nextNodes = [
    reconciledContainer,
    ...graph.nodes.map((n) =>
      memberIdSet.has(n.id) ? { ...n, parentId: containerId } : n,
    ),
  ];

  const validation = containerHandler.validate(
    reconciledContainer.data,
    context,
  );
  return okResult(
    {
      graph: { nodes: nextNodes, edges: [...graph.edges] },
      affectedContainerId: containerId,
    },
    scopeIssues(validation.issues, GRAPH_ELEMENT_KIND.NODE, containerId),
  );
}

export function executeAssignContainerMember<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  containerId: string,
  nodeId: string,
  included: boolean,
  context: TContext,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  const container = structure.nodeById.get(containerId);
  const containerHandler = structure.nodeHandlers.get(containerId);
  if (!container || !containerHandler) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.CONTAINER_NOT_FOUND,
        `Container "${containerId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: containerId },
      ),
    );
  }
  if (!containerHandler.isContainer) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
        `Node "${containerId}" (type "${container.type}") is not a container.`,
        {
          elementKind: GRAPH_ELEMENT_KIND.NODE,
          targetId: containerId,
          handlerType: container.type,
        },
      ),
    );
  }

  const node = structure.nodeById.get(nodeId);
  const nodeHandler = structure.nodeHandlers.get(nodeId);
  if (!node || !nodeHandler) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
        `Node "${nodeId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nodeId },
      ),
    );
  }

  if (included) {
    if (node.parentId === containerId) {
      return okResult({
        graph: { nodes: [...graph.nodes], edges: [...graph.edges] },
        affectedNodeId: nodeId,
        affectedContainerId: containerId,
      });
    }
    if (node.parentId && node.parentId !== containerId) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
          `Node "${nodeId}" already belongs to container "${node.parentId}".`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: nodeId },
        ),
      );
    }
    const joinErr = checkContainerJoin(
      node,
      nodeHandler,
      container,
      containerHandler,
      graph,
      context,
    );
    if (joinErr) return errResult(joinErr);
  }

  const wasMember = node.parentId === containerId;
  let nextNodes = graph.nodes.map((n) => {
    if (n.id !== nodeId) return n;
    return {
      ...n,
      parentId: included
        ? containerId
        : n.parentId === containerId
          ? null
          : n.parentId,
    };
  });

  if (containerHandler.reconcileContainer && (included || wasMember)) {
    const remainingMemberIds = nextNodes
      .filter((n) => n.parentId === containerId)
      .map((n) => n.id);
    nextNodes = nextNodes.map((n) =>
      n.id === containerId
        ? {
            ...n,
            data: containerHandler.reconcileContainer!(
              {
                containerId,
                containerData: n.data,
                addedMemberIds: included ? [nodeId] : [],
                removedMemberIds: included ? [] : [nodeId],
                remainingMemberIds,
              },
              context,
            ),
          }
        : n,
    );
  }

  return okResult({
    graph: { nodes: nextNodes, edges: [...graph.edges] },
    affectedNodeId: nodeId,
    affectedContainerId: containerId,
  });
}

export function executeRemoveContainer<TNodeData, TEdgeData, TContext>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData>,
  containerId: string,
  options: GraphRemoveContainerOptions | undefined,
  context: TContext,
): GraphResult<GraphMutationResult<TNodeData, TEdgeData>> {
  const structure = validateGraphStructure(registry, graph);
  if (structure.fatalError) {
    return errResult(structure.fatalError, structure.structuralIssues);
  }

  const container = structure.nodeById.get(containerId);
  const containerHandler = structure.nodeHandlers.get(containerId);
  if (!container || !containerHandler) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.CONTAINER_NOT_FOUND,
        `Container "${containerId}" does not exist.`,
        { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: containerId },
      ),
    );
  }
  if (!containerHandler.isContainer) {
    return errResult(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
        `Node "${containerId}" (type "${container.type}") is not a container.`,
        {
          elementKind: GRAPH_ELEMENT_KIND.NODE,
          targetId: containerId,
          handlerType: container.type,
        },
      ),
    );
  }

  if (containerHandler.canRemove) {
    const check = containerHandler.canRemove(container.data, context);
    if (!check.allowed) {
      return errResult(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
          check.reason ?? `Container "${containerId}" cannot be removed.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: containerId },
        ),
      );
    }
  }

  const removeMembers = Boolean(options?.removeMembers);
  const removedIds = new Set<string>([containerId]);
  if (removeMembers) {
    for (const node of graph.nodes) {
      if (node.parentId === containerId) {
        removedIds.add(node.id);
      }
    }
  }

  const nextNodes = graph.nodes
    .filter((n) => !removedIds.has(n.id))
    .map((n) => (n.parentId === containerId ? { ...n, parentId: null } : n));
  const nextEdges = graph.edges.filter(
    (e) => !removedIds.has(e.source) && !removedIds.has(e.target),
  );

  return okResult({
    graph: { nodes: nextNodes, edges: nextEdges },
    affectedContainerId: containerId,
  });
}
