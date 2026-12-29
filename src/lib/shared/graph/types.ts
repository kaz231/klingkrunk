import { parseNonEmptyString } from "../guards.js";
import {
  GRAPH_ELEMENT_KIND,
  GRAPH_LAYOUT_DIRECTION,
  type GraphAction,
  type GraphAddTriggerOption,
  type GraphConfigComponent,
  type GraphContainerLayoutConfig,
  type GraphEdgeHandler,
  type GraphEdgeHighlightState,
  type GraphEdgeMetadata,
  type GraphElementKind,
  type GraphLayoutDirection,
  type GraphNodeHandler,
  type GraphNodeHighlightState,
  type GraphNodeMetadata,
  type GraphValidationIssue,
  type GraphValidationResult,
} from "./contracts.js";

export { GRAPH_LAYOUT_DIRECTION, type GraphLayoutDirection };

/**
 * Validated non-empty graph node or edge identifier without leading or trailing whitespace.
 */
export type GraphElementId = string & {
  readonly __brand: "GraphElementId";
};

function parseGraphElementId(raw: unknown): GraphElementId | null {
  const parsed = parseNonEmptyString(raw);
  if (parsed === null || parsed !== raw) {
    return null;
  }
  return parsed as GraphElementId;
}

export const GraphElementId = Object.freeze({
  parse: parseGraphElementId,
});

/**
 * Standard handle anchor positions used for default edge routing.
 */
export const GRAPH_HANDLE_POSITION = Object.freeze({
  TOP: "top",
  BOTTOM: "bottom",
  LEFT: "left",
  RIGHT: "right",
} as const);

export type GraphHandlePosition =
  (typeof GRAPH_HANDLE_POSITION)[keyof typeof GRAPH_HANDLE_POSITION];

/**
 * Branch attachment modes supported when applying an add-node option.
 */
export const GRAPH_ADD_BRANCH_MODE = Object.freeze({
  PARALLEL: "parallel",
  INSERT: "insert",
} as const);

export type GraphAddBranchMode =
  (typeof GRAPH_ADD_BRANCH_MODE)[keyof typeof GRAPH_ADD_BRANCH_MODE];

/**
 * Target kinds supported when applying an add-node option.
 */
export const GRAPH_ADD_OPTION_KIND = Object.freeze({
  NEW_NODE: "new_node",
  EXISTING_NODE: "existing_node",
} as const);

export type GraphAddOptionKind =
  (typeof GRAPH_ADD_OPTION_KIND)[keyof typeof GRAPH_ADD_OPTION_KIND];

/**
 * Explicit error codes returned by {@link GraphService} operations.
 */
export const GRAPH_SERVICE_ERROR_CODE = Object.freeze({
  INVALID_GRAPH: "INVALID_GRAPH",
  READ_ONLY_GRAPH: "READ_ONLY_GRAPH",
  NODE_NOT_FOUND: "NODE_NOT_FOUND",
  EDGE_NOT_FOUND: "EDGE_NOT_FOUND",
  CONTAINER_NOT_FOUND: "CONTAINER_NOT_FOUND",
  DUPLICATE_NODE_ID: "DUPLICATE_NODE_ID",
  DUPLICATE_EDGE_ID: "DUPLICATE_EDGE_ID",
  DUPLICATE_EDGE: "DUPLICATE_EDGE",
  UNKNOWN_NODE_TYPE: "UNKNOWN_NODE_TYPE",
  UNKNOWN_EDGE_TYPE: "UNKNOWN_EDGE_TYPE",
  INVALID_NODE: "INVALID_NODE",
  INVALID_EDGE: "INVALID_EDGE",
  INVALID_CONTAINER: "INVALID_CONTAINER",
  OPERATION_NOT_ALLOWED: "OPERATION_NOT_ALLOWED",
} as const);

export type GraphServiceErrorCode =
  (typeof GRAPH_SERVICE_ERROR_CODE)[keyof typeof GRAPH_SERVICE_ERROR_CODE];

/**
 * Canvas 2D coordinates for a graph node.
 */
export interface GraphPosition {
  readonly x: number;
  readonly y: number;
}

/**
 * Bounding dimensions of a laid-out graph.
 */
export interface GraphBounds {
  readonly width: number;
  readonly height: number;
}

/**
 * Validation issue scoped to a specific node or edge element when applicable.
 */
export interface GraphScopedValidationIssue extends GraphValidationIssue {
  readonly elementKind?: GraphElementKind;
  readonly elementId?: string;
}

/**
 * Explicit error payload returned when a graph service operation fails.
 */
export interface GraphServiceError {
  readonly code: GraphServiceErrorCode;
  readonly message: string;
  readonly elementKind?: GraphElementKind;
  readonly targetId?: string;
  readonly handlerType?: string;
}

/**
 * Discriminated result returned by {@link GraphService} operations.
 */
export type GraphResult<T> =
  | {
      readonly ok: true;
      readonly value: T;
      readonly error: null;
      readonly issues: readonly GraphScopedValidationIssue[];
    }
  | {
      readonly ok: false;
      readonly value: null;
      readonly error: GraphServiceError;
      readonly issues: readonly GraphScopedValidationIssue[];
    };

/**
 * Abstract input descriptor for a node in a graph document.
 */
export interface GraphNodeInput<TData = unknown> {
  readonly id: string;
  readonly type: string;
  readonly data: TData;
  readonly parentId?: string | null;
  readonly position?: GraphPosition;
  readonly width?: number;
  readonly height?: number;
  readonly zIndex?: number;
  readonly isRoot?: boolean;
}

/**
 * Abstract input descriptor for an edge in a graph document.
 */
export interface GraphEdgeInput<TData = unknown> {
  readonly id: string;
  readonly type: string;
  readonly source: string;
  readonly target: string;
  readonly data: TData;
  readonly sourceHandle?: string;
  readonly targetHandle?: string;
  readonly label?: string;
  readonly animated?: boolean;
  readonly class?: string;
  readonly zIndex?: number;
}

/**
 * Abstract graph document containing nodes and edges.
 */
export interface GraphInput<TNodeData = unknown, TEdgeData = unknown> {
  readonly nodes: readonly GraphNodeInput<TNodeData>[];
  readonly edges: readonly GraphEdgeInput<TEdgeData>[];
}

/**
 * Edge geometry metadata computed during graph layout.
 */
export interface GraphEdgeLayoutMeta {
  readonly isBackEdge: boolean;
  readonly isInternalContainerEdge: boolean;
  readonly isContainerExitEdge: boolean;
  readonly parallelIndex: number;
  readonly parallelCount: number;
  readonly sourceSlotIndex: number;
  readonly sourceSlotCount: number;
  readonly sourceOffset: number;
  readonly targetSlotIndex: number;
  readonly targetSlotCount: number;
  readonly targetOffset: number;
  readonly stepPosition: number;
}

/**
 * Fully built and laid-out graph node produced by {@link GraphService.buildGraph}.
 */
export interface GraphNode<TData = unknown> {
  readonly id: string;
  readonly type: string;
  readonly data: TData;
  readonly parentId: string | null;
  readonly position: GraphPosition;
  readonly width: number;
  readonly height: number;
  readonly zIndex?: number;
  readonly isRoot: boolean;
  readonly isContainer: boolean;
  readonly title: string;
  readonly metadata: GraphNodeMetadata;
  readonly validation: GraphValidationResult;
}

/**
 * Fully built and laid-out graph edge produced by {@link GraphService.buildGraph}.
 */
export interface GraphEdge<TData = unknown> {
  readonly id: string;
  readonly type: string;
  readonly source: string;
  readonly target: string;
  readonly sourceHandle: string;
  readonly targetHandle: string;
  readonly data: TData;
  readonly label?: string;
  readonly animated?: boolean;
  readonly class?: string;
  readonly zIndex?: number;
  readonly title: string;
  readonly metadata: GraphEdgeMetadata;
  readonly validation: GraphValidationResult;
  readonly layoutMeta: GraphEdgeLayoutMeta;
}

/**
 * Built graph model with positioned elements, bounds, and aggregate validation.
 */
export interface GraphModel<TNodeData = unknown, TEdgeData = unknown> {
  readonly nodes: readonly GraphNode<TNodeData>[];
  readonly edges: readonly GraphEdge<TEdgeData>[];
  readonly bounds: GraphBounds;
  readonly isValid: boolean;
  readonly issues: readonly GraphScopedValidationIssue[];
}

/**
 * Layout configuration options for {@link computeGraphLayout} and {@link GraphService}.
 */
export interface GraphLayoutConfig {
  readonly direction: GraphLayoutDirection;
  readonly startX: number;
  readonly startY: number;
  readonly horizontalGap: number;
  readonly verticalGap: number;
  readonly container: GraphContainerLayoutConfig;
}

/**
 * Optional overrides passed to layout or build operations.
 */
export interface GraphLayoutOptions {
  readonly config?: Partial<
    Omit<GraphLayoutConfig, "container"> & {
      readonly container?: Partial<GraphContainerLayoutConfig>;
    }
  >;
  readonly rootNodeIds?: readonly string[];
  readonly preservePositions?: boolean;
}

/**
 * Result of computing layout positions, dimensions, and edge handle metadata.
 */
export interface GraphLayoutResult {
  readonly positions: ReadonlyMap<string, GraphPosition>;
  readonly sizes: ReadonlyMap<
    string,
    { readonly width: number; readonly height: number }
  >;
  readonly edgeHandles: ReadonlyMap<
    string,
    {
      readonly sourceHandle: string;
      readonly targetHandle: string;
      readonly layoutMeta: GraphEdgeLayoutMeta;
    }
  >;
  readonly bounds: GraphBounds;
}

/**
 * Aggregate validation output for an entire graph document.
 */
export interface GraphDocumentValidationResult {
  readonly isValid: boolean;
  readonly issues: readonly GraphScopedValidationIssue[];
  readonly nodeValidations: ReadonlyMap<string, GraphValidationResult>;
  readonly edgeValidations: ReadonlyMap<string, GraphValidationResult>;
}

/**
 * Resolved selection descriptor for either a graph node or edge.
 */
export type GraphSelection<
  TNodeData = unknown,
  TEdgeData = unknown,
  TContext = unknown,
> =
  | {
      readonly kind: typeof GRAPH_ELEMENT_KIND.NODE;
      readonly id: string;
      readonly type: string;
      readonly element: GraphNodeInput<TNodeData>;
      readonly handler: GraphNodeHandler<TNodeData, TContext>;
      readonly title: string;
      readonly metadata: GraphNodeMetadata;
      readonly validation: GraphValidationResult;
      readonly actions: readonly GraphAction<TNodeData, TContext>[];
      readonly configComponent?: GraphConfigComponent;
    }
  | {
      readonly kind: typeof GRAPH_ELEMENT_KIND.EDGE;
      readonly id: string;
      readonly type: string;
      readonly element: GraphEdgeInput<TEdgeData>;
      readonly handler: GraphEdgeHandler<TEdgeData, TContext>;
      readonly title: string;
      readonly metadata: GraphEdgeMetadata;
      readonly validation: GraphValidationResult;
      readonly actions: readonly GraphAction<TEdgeData, TContext>[];
      readonly configComponent?: GraphConfigComponent;
    };

/**
 * Selection and hover state query passed to highlight resolution methods.
 */
export interface GraphHighlightQuery {
  readonly selectedId?: string | null;
  readonly hoveredNodeIds?: ReadonlySet<string> | null;
  readonly hoveredEdgeIds?: ReadonlySet<string> | null;
}

/**
 * Resolved highlight states keyed by node ID and edge ID.
 */
export interface GraphHighlightMap {
  readonly nodes: ReadonlyMap<string, GraphNodeHighlightState>;
  readonly edges: ReadonlyMap<string, GraphEdgeHighlightState>;
}

/**
 * Trigger option enriched with existing outgoing edge counts from the source node.
 */
export interface GraphResolvedAddTrigger extends GraphAddTriggerOption {
  readonly existingEdgeCount: number;
}

/**
 * Node template option advertised by a registered node handler.
 */
export interface GraphCreatableNodeOption<TData = unknown> {
  readonly id: string;
  readonly nodeType: string;
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly defaultData: TData;
}

/**
 * Existing node in the graph evaluated as a potential connection target.
 */
export interface GraphExistingTargetOption {
  readonly nodeId: string;
  readonly nodeType: string;
  readonly title: string;
  readonly parentId: string | null;
  readonly connectedTriggerIds: readonly string[];
}

/**
 * Result of resolving valid add options from a source node.
 */
export interface GraphAddOptionsResult {
  readonly sourceNodeId: string;
  readonly sourceNodeType: string;
  readonly sourceTitle: string;
  readonly sourceParentId: string | null;
  readonly canAddOutgoing: boolean;
  readonly reason?: string;
  readonly allowedTriggers: readonly GraphResolvedAddTrigger[];
  readonly defaultTriggerId?: string;
  readonly allowInsert: boolean;
  readonly allowParallel: boolean;
  readonly allowExistingTargets: boolean;
  readonly creatableNodeOptions: readonly GraphCreatableNodeOption[];
  readonly existingTargetOptions: readonly GraphExistingTargetOption[];
}

/**
 * Options controlling add-option resolution.
 */
export interface GraphResolveAddOptionsParams {
  readonly defaultTriggerId?: string;
}

/**
 * Edge-removal impact plan produced before mutating the graph.
 */
export interface GraphEdgeRemovalPlan<
  TNodeData = unknown,
  TEdgeData = unknown,
> {
  readonly edge: GraphEdgeInput<TEdgeData>;
  readonly removedNodes: readonly GraphNodeInput<TNodeData>[];
  readonly removedContainerIds: readonly string[];
  readonly nodes: readonly GraphNodeInput<TNodeData>[];
  readonly edges: readonly GraphEdgeInput<TEdgeData>[];
}

/**
 * Options controlling edge-removal planning and execution.
 */
export interface GraphEdgeRemovalOptions {
  readonly rootNodeIds?: readonly string[];
  readonly pruneUnreachable?: boolean;
}

/**
 * Input for adding a standalone node to a graph.
 */
export interface GraphAddNodeInput<TNodeData = unknown> {
  readonly id?: string;
  readonly type: string;
  readonly data?: TNodeData;
  readonly parentId?: string | null;
  readonly position?: GraphPosition;
  readonly width?: number;
  readonly height?: number;
  readonly zIndex?: number;
  readonly isRoot?: boolean;
}

/**
 * Options for removing a node from a graph.
 */
export interface GraphRemoveNodeOptions {
  readonly bridgeEdges?: boolean;
  readonly bridgeEdgeType?: string;
  readonly bridgeEdgeData?: unknown;
}

/**
 * Input for adding an edge between two existing nodes.
 */
export interface GraphAddEdgeInput<TEdgeData = unknown> {
  readonly id?: string;
  readonly type: string;
  readonly source: string;
  readonly target: string;
  readonly data?: TEdgeData;
  readonly sourceHandle?: string;
  readonly targetHandle?: string;
  readonly label?: string;
  readonly animated?: boolean;
  readonly class?: string;
  readonly zIndex?: number;
}

/**
 * Patch payload for updating an existing edge.
 */
export interface GraphUpdateEdgeInput<TEdgeData = unknown> {
  readonly source?: string;
  readonly target?: string;
  readonly data?:
    TEdgeData | Partial<TEdgeData> | ((prev: TEdgeData) => TEdgeData);
  readonly sourceHandle?: string;
  readonly targetHandle?: string;
  readonly label?: string;
  readonly animated?: boolean;
  readonly class?: string;
  readonly zIndex?: number;
}

/**
 * Input for creating a container node and optionally assigning initial members.
 */
export interface GraphCreateContainerInput<TNodeData = unknown> {
  readonly id?: string;
  readonly type: string;
  readonly data?: TNodeData;
  readonly memberNodeIds?: readonly string[];
  readonly position?: GraphPosition;
  readonly zIndex?: number;
}

/**
 * Options for removing a container node.
 */
export interface GraphRemoveContainerOptions {
  readonly removeMembers?: boolean;
}

/**
 * Input for applying an add-option (either creating & connecting a new node or
 * connecting an existing target node).
 */
export type GraphApplyAddOptionParams<
  TNodeData = unknown,
  TEdgeData = unknown,
> =
  | {
      readonly kind: typeof GRAPH_ADD_OPTION_KIND.NEW_NODE;
      readonly sourceNodeId: string;
      readonly edgeType: string;
      readonly edgeData?: TEdgeData;
      readonly nodeId?: string;
      readonly nodeType: string;
      readonly nodeData?: TNodeData;
      readonly parentId?: string | null;
      readonly branchMode?: GraphAddBranchMode;
      readonly followUpEdgeType?: string;
      readonly followUpEdgeData?: TEdgeData;
    }
  | {
      readonly kind: typeof GRAPH_ADD_OPTION_KIND.EXISTING_NODE;
      readonly sourceNodeId: string;
      readonly edgeType: string;
      readonly edgeData?: TEdgeData;
      readonly targetNodeId: string;
      readonly branchMode?: GraphAddBranchMode;
    };

/**
 * Result payload of mutating the graph via {@link GraphService.applyAddOption}.
 */
export interface GraphApplyAddOptionResult<
  TNodeData = unknown,
  TEdgeData = unknown,
> {
  readonly graph: GraphInput<TNodeData, TEdgeData>;
  readonly selectedElementId: string;
  readonly createdNodeId: string | null;
  readonly createdEdgeId: string;
}

/**
 * Result payload of mutating a graph node, edge, or container.
 */
export interface GraphMutationResult<TNodeData = unknown, TEdgeData = unknown> {
  readonly graph: GraphInput<TNodeData, TEdgeData>;
  readonly affectedNodeId?: string;
  readonly affectedEdgeId?: string;
  readonly affectedContainerId?: string;
}
