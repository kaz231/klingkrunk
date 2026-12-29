import { isRecord, parseNonEmptyString } from "../guards.js";
import {
  GRAPH_ELEMENT_KIND,
  GRAPH_VALIDATION_SEVERITY,
  type GraphEdgeHandler,
  type GraphElementKind,
  type GraphNodeHandler,
  type GraphValidationIssue,
  type GraphValidationResult,
} from "./contracts.js";
import type { GraphRegistry } from "./registry.js";
import {
  GRAPH_SERVICE_ERROR_CODE,
  GraphElementId,
  type GraphDocumentValidationResult,
  type GraphEdgeInput,
  type GraphInput,
  type GraphNodeInput,
  type GraphResult,
  type GraphScopedValidationIssue,
  type GraphServiceError,
  type GraphServiceErrorCode,
} from "./types.js";

/**
 * Builds a successful {@link GraphResult}.
 */
export function okResult<T>(
  value: T,
  issues: readonly GraphScopedValidationIssue[] = [],
): GraphResult<T> {
  return {
    ok: true,
    value,
    error: null,
    issues: Object.freeze([...issues]),
  };
}

/**
 * Builds a failed {@link GraphResult} with an explicit error and optional issues.
 */
export function errResult<T = never>(
  error: GraphServiceError,
  issues: readonly GraphScopedValidationIssue[] = [],
): GraphResult<T> {
  return {
    ok: false,
    value: null,
    error,
    issues: Object.freeze([...issues]),
  };
}

/**
 * Creates a {@link GraphServiceError} descriptor.
 */
export function createServiceError(
  code: GraphServiceErrorCode,
  message: string,
  extra: Partial<Omit<GraphServiceError, "code" | "message">> = {},
): GraphServiceError {
  return {
    code,
    message,
    ...extra,
  };
}

export function scopeIssues(
  issues: readonly GraphValidationIssue[],
  elementKind: GraphElementKind,
  elementId: string,
): GraphScopedValidationIssue[] {
  return issues.map((issue) => ({
    ...issue,
    elementKind,
    elementId,
  }));
}

export function hasErrorSeverity(
  issues: readonly GraphValidationIssue[],
): boolean {
  return issues.some(
    (issue) =>
      (issue.severity ?? GRAPH_VALIDATION_SEVERITY.ERROR) ===
      GRAPH_VALIDATION_SEVERITY.ERROR,
  );
}

/**
 * Allocates a unique ID not present in `existingIds` using `prefix`.
 */
export function allocateUniqueId(
  existingIds: ReadonlySet<string>,
  prefix: string,
): string {
  const safePrefix = parseNonEmptyString(prefix) ?? "item";
  let index = 1;
  while (existingIds.has(`${safePrefix}_${index}`)) {
    index += 1;
  }
  return `${safePrefix}_${index}`;
}

/**
 * Collects all node IDs reachable from `startNodeIds` via directed `edges`.
 */
export function collectReachableNodeIds(
  startNodeIds: readonly string[],
  edges: readonly Pick<GraphEdgeInput, "source" | "target">[],
): Set<string> {
  const adjacency = new Map<string, string[]>();
  for (const edge of edges) {
    const list = adjacency.get(edge.source);
    if (list) {
      list.push(edge.target);
    } else {
      adjacency.set(edge.source, [edge.target]);
    }
  }

  const visited = new Set<string>();
  const queue: string[] = [];
  for (const startId of startNodeIds) {
    if (!visited.has(startId)) {
      visited.add(startId);
      queue.push(startId);
    }
  }

  for (let head = 0; head < queue.length; head += 1) {
    const current = queue[head];
    for (const next of adjacency.get(current) ?? []) {
      if (!visited.has(next)) {
        visited.add(next);
        queue.push(next);
      }
    }
  }

  return visited;
}

export interface GraphStructureValidationOutcome<
  TNodeData = unknown,
  TEdgeData = unknown,
  TContext = unknown,
> {
  readonly fatalError: GraphServiceError | null;
  readonly structuralIssues: readonly GraphScopedValidationIssue[];
  readonly nodeById: ReadonlyMap<string, GraphNodeInput<TNodeData>>;
  readonly edgeById: ReadonlyMap<string, GraphEdgeInput<TEdgeData>>;
  readonly nodeHandlers: ReadonlyMap<
    string,
    GraphNodeHandler<TNodeData, TContext>
  >;
  readonly edgeHandlers: ReadonlyMap<
    string,
    GraphEdgeHandler<TEdgeData, TContext>
  >;
}

function detectContainerCycle(
  nodeId: string,
  nodeById: ReadonlyMap<string, GraphNodeInput>,
): boolean {
  const visited = new Set<string>([nodeId]);
  let current = nodeById.get(nodeId)?.parentId ?? null;
  while (current) {
    if (visited.has(current)) return true;
    visited.add(current);
    current = nodeById.get(current)?.parentId ?? null;
  }
  return false;
}

/**
 * Validates graph structural integrity and resolves registered handlers for every
 * node and edge without branching on concrete node or edge types.
 */
export function validateGraphStructure<
  TNodeData = unknown,
  TEdgeData = unknown,
  TContext = unknown,
>(
  registry: GraphRegistry<
    GraphNodeHandler<TNodeData, TContext>,
    GraphEdgeHandler<TEdgeData, TContext>
  >,
  graph: GraphInput<TNodeData, TEdgeData> | null | undefined,
): GraphStructureValidationOutcome<TNodeData, TEdgeData, TContext> {
  const nodeById = new Map<string, GraphNodeInput<TNodeData>>();
  const edgeById = new Map<string, GraphEdgeInput<TEdgeData>>();
  const nodeHandlers = new Map<string, GraphNodeHandler<TNodeData, TContext>>();
  const edgeHandlers = new Map<string, GraphEdgeHandler<TEdgeData, TContext>>();
  const structuralIssues: GraphScopedValidationIssue[] = [];
  let fatalError: GraphServiceError | null = null;

  const recordFatal = (
    error: GraphServiceError,
    elementKind?: GraphElementKind,
    elementId?: string,
  ) => {
    if (!fatalError) {
      fatalError = error;
    }
    structuralIssues.push({
      message: error.message,
      severity: GRAPH_VALIDATION_SEVERITY.ERROR,
      code: error.code,
      elementKind,
      elementId,
    });
  };

  if (
    !isRecord(graph) ||
    !Array.isArray(graph.nodes) ||
    !Array.isArray(graph.edges)
  ) {
    recordFatal(
      createServiceError(
        GRAPH_SERVICE_ERROR_CODE.INVALID_GRAPH,
        "Invalid graph input: expected an object with 'nodes' and 'edges' arrays.",
      ),
    );
    return {
      fatalError,
      structuralIssues,
      nodeById,
      edgeById,
      nodeHandlers,
      edgeHandlers,
    };
  }

  for (const rawNode of graph.nodes) {
    if (!isRecord(rawNode)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.INVALID_NODE,
          "Invalid node entry: expected a node object.",
          { elementKind: GRAPH_ELEMENT_KIND.NODE },
        ),
        GRAPH_ELEMENT_KIND.NODE,
      );
      continue;
    }
    const node = rawNode as unknown as GraphNodeInput<TNodeData>;
    const id = GraphElementId.parse(node.id);
    if (id === null) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.INVALID_NODE,
          `Invalid node id ${JSON.stringify(node.id)}: expected a non-empty string without leading or trailing whitespace.`,
          {
            elementKind: GRAPH_ELEMENT_KIND.NODE,
            targetId: String(node.id ?? ""),
          },
        ),
        GRAPH_ELEMENT_KIND.NODE,
        String(node.id ?? ""),
      );
      continue;
    }
    if (nodeById.has(id)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.DUPLICATE_NODE_ID,
          `Duplicate node id "${id}".`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: id },
        ),
        GRAPH_ELEMENT_KIND.NODE,
        id,
      );
      continue;
    }
    nodeById.set(id, node);

    if (!registry.hasNodeHandler(node.type)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.UNKNOWN_NODE_TYPE,
          `Unknown node handler type "${String(node.type)}" for node "${id}".`,
          {
            elementKind: GRAPH_ELEMENT_KIND.NODE,
            targetId: id,
            handlerType: String(node.type ?? ""),
          },
        ),
        GRAPH_ELEMENT_KIND.NODE,
        id,
      );
      continue;
    }
    nodeHandlers.set(id, registry.getNodeHandler(node.type));
  }

  for (const [id, node] of nodeById) {
    const parentId = node.parentId ?? null;
    if (parentId === null) continue;
    if (parentId === id) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
          `Node "${id}" cannot reference itself as parentId.`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: id },
        ),
        GRAPH_ELEMENT_KIND.NODE,
        id,
      );
      continue;
    }
    const parentNode = nodeById.get(parentId);
    if (!parentNode) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.CONTAINER_NOT_FOUND,
          `Node "${id}" references missing parent container "${parentId}".`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: parentId },
        ),
        GRAPH_ELEMENT_KIND.NODE,
        id,
      );
      continue;
    }
    const parentHandler = nodeHandlers.get(parentId);
    if (parentHandler && !parentHandler.isContainer) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
          `Parent node "${parentId}" (type "${parentNode.type}") referenced by "${id}" is not a container.`,
          {
            elementKind: GRAPH_ELEMENT_KIND.NODE,
            targetId: parentId,
            handlerType: parentNode.type,
          },
        ),
        GRAPH_ELEMENT_KIND.NODE,
        id,
      );
      continue;
    }
    if (detectContainerCycle(id, nodeById)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.INVALID_CONTAINER,
          `Container hierarchy cycle detected involving node "${id}".`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: id },
        ),
        GRAPH_ELEMENT_KIND.NODE,
        id,
      );
    }
  }

  for (const rawEdge of graph.edges) {
    if (!isRecord(rawEdge)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.INVALID_EDGE,
          "Invalid edge entry: expected an edge object.",
          { elementKind: GRAPH_ELEMENT_KIND.EDGE },
        ),
        GRAPH_ELEMENT_KIND.EDGE,
      );
      continue;
    }
    const edge = rawEdge as unknown as GraphEdgeInput<TEdgeData>;
    const id = GraphElementId.parse(edge.id);
    if (id === null) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.INVALID_EDGE,
          `Invalid edge id ${JSON.stringify(edge.id)}: expected a non-empty string without leading or trailing whitespace.`,
          {
            elementKind: GRAPH_ELEMENT_KIND.EDGE,
            targetId: String(edge.id ?? ""),
          },
        ),
        GRAPH_ELEMENT_KIND.EDGE,
        String(edge.id ?? ""),
      );
      continue;
    }
    if (edgeById.has(id)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.DUPLICATE_EDGE_ID,
          `Duplicate edge id "${id}".`,
          { elementKind: GRAPH_ELEMENT_KIND.EDGE, targetId: id },
        ),
        GRAPH_ELEMENT_KIND.EDGE,
        id,
      );
      continue;
    }
    edgeById.set(id, edge);

    if (!registry.hasEdgeHandler(edge.type)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.UNKNOWN_EDGE_TYPE,
          `Unknown edge handler type "${String(edge.type)}" for edge "${id}".`,
          {
            elementKind: GRAPH_ELEMENT_KIND.EDGE,
            targetId: id,
            handlerType: String(edge.type ?? ""),
          },
        ),
        GRAPH_ELEMENT_KIND.EDGE,
        id,
      );
      continue;
    }
    edgeHandlers.set(id, registry.getEdgeHandler(edge.type));

    if (!nodeById.has(edge.source)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
          `Edge "${id}" references missing source node "${edge.source}".`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: edge.source },
        ),
        GRAPH_ELEMENT_KIND.EDGE,
        id,
      );
    }
    if (!nodeById.has(edge.target)) {
      recordFatal(
        createServiceError(
          GRAPH_SERVICE_ERROR_CODE.NODE_NOT_FOUND,
          `Edge "${id}" references missing target node "${edge.target}".`,
          { elementKind: GRAPH_ELEMENT_KIND.NODE, targetId: edge.target },
        ),
        GRAPH_ELEMENT_KIND.EDGE,
        id,
      );
    }
  }

  return {
    fatalError,
    structuralIssues,
    nodeById,
    edgeById,
    nodeHandlers,
    edgeHandlers,
  };
}

/**
 * Evaluates structural and handler-level validation across all nodes and edges.
 */
export function validateGraphElements<
  TNodeData = unknown,
  TEdgeData = unknown,
  TContext = unknown,
>(
  structure: GraphStructureValidationOutcome<TNodeData, TEdgeData, TContext>,
  graph: GraphInput<TNodeData, TEdgeData>,
  context: TContext,
): GraphDocumentValidationResult {
  const issues: GraphScopedValidationIssue[] = [...structure.structuralIssues];
  const nodeValidations = new Map<string, GraphValidationResult>();
  const edgeValidations = new Map<string, GraphValidationResult>();

  if (Array.isArray(graph?.nodes)) {
    for (const rawNode of graph.nodes) {
      if (!isRecord(rawNode) || typeof rawNode.id !== "string") continue;
      const node = rawNode as unknown as GraphNodeInput<TNodeData>;
      const handler = structure.nodeHandlers.get(node.id);
      if (!handler) continue;
      const validation = handler.validate(node.data, context);
      const elementIssues: GraphValidationIssue[] = [...validation.issues];

      if (node.parentId) {
        const containerNode = structure.nodeById.get(node.parentId);
        if (containerNode && handler.canJoinContainer) {
          const joinCheck = handler.canJoinContainer(
            {
              nodeId: node.id,
              data: node.data,
              containerId: containerNode.id,
              containerType: containerNode.type,
              containerData: containerNode.data,
            },
            context,
          );
          if (!joinCheck.allowed) {
            elementIssues.push({
              message:
                joinCheck.reason ??
                `Node "${node.id}" cannot belong to container "${containerNode.id}".`,
              severity: GRAPH_VALIDATION_SEVERITY.ERROR,
              code: GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
            });
          }
        }
      }

      const normalized: GraphValidationResult = {
        isValid: !hasErrorSeverity(elementIssues),
        issues: Object.freeze(elementIssues),
      };
      nodeValidations.set(node.id, normalized);
      issues.push(
        ...scopeIssues(elementIssues, GRAPH_ELEMENT_KIND.NODE, node.id),
      );
    }
  }

  if (Array.isArray(graph?.edges)) {
    for (const rawEdge of graph.edges) {
      if (!isRecord(rawEdge) || typeof rawEdge.id !== "string") continue;
      const edge = rawEdge as unknown as GraphEdgeInput<TEdgeData>;
      const handler = structure.edgeHandlers.get(edge.id);
      if (!handler) continue;
      const validation = handler.validate(edge.data, context);
      const elementIssues: GraphValidationIssue[] = [...validation.issues];

      const sourceNode = structure.nodeById.get(edge.source);
      const targetNode = structure.nodeById.get(edge.target);
      if (sourceNode && targetNode) {
        if (handler.canConnect) {
          const check = handler.canConnect(
            {
              sourceId: sourceNode.id,
              sourceType: sourceNode.type,
              sourceData: sourceNode.data,
              targetId: targetNode.id,
              targetType: targetNode.type,
              targetData: targetNode.data,
              edgeData: edge.data,
            },
            context,
          );
          if (!check.allowed) {
            elementIssues.push({
              message:
                check.reason ??
                `Edge "${edge.id}" cannot connect "${sourceNode.id}" to "${targetNode.id}".`,
              severity: GRAPH_VALIDATION_SEVERITY.ERROR,
              code: GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
            });
          }
        }
        const targetHandler = structure.nodeHandlers.get(targetNode.id);
        if (targetHandler?.canAcceptIncoming) {
          const incomingCheck = targetHandler.canAcceptIncoming(
            {
              targetId: targetNode.id,
              targetData: targetNode.data,
              sourceId: sourceNode.id,
              sourceType: sourceNode.type,
              sourceData: sourceNode.data,
              edgeType: edge.type,
              edgeData: edge.data,
            },
            context,
          );
          if (!incomingCheck.allowed) {
            elementIssues.push({
              message:
                incomingCheck.reason ??
                `Target node "${targetNode.id}" cannot accept incoming edge "${edge.id}".`,
              severity: GRAPH_VALIDATION_SEVERITY.ERROR,
              code: GRAPH_SERVICE_ERROR_CODE.OPERATION_NOT_ALLOWED,
            });
          }
        }
      }

      const normalized: GraphValidationResult = {
        isValid: !hasErrorSeverity(elementIssues),
        issues: Object.freeze(elementIssues),
      };
      edgeValidations.set(edge.id, normalized);
      issues.push(
        ...scopeIssues(elementIssues, GRAPH_ELEMENT_KIND.EDGE, edge.id),
      );
    }
  }

  return {
    isValid: !hasErrorSeverity(issues),
    issues: Object.freeze(issues),
    nodeValidations,
    edgeValidations,
  };
}
