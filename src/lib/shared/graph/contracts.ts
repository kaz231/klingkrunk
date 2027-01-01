import type { Position } from "@xyflow/svelte";
import type { Component } from "svelte";
import { isFlowEdgeHovered } from "../utils/flowHover.js";

/**
 * Layout orientation for layered DAG positioning.
 */
export const GRAPH_LAYOUT_DIRECTION = Object.freeze({
  VERTICAL: "vertical",
  HORIZONTAL: "horizontal",
} as const);

export type GraphLayoutDirection =
  (typeof GRAPH_LAYOUT_DIRECTION)[keyof typeof GRAPH_LAYOUT_DIRECTION];

/**
 * Graph element kinds managed by the shared graph contracts and registry.
 */
export const GRAPH_ELEMENT_KIND = Object.freeze({
  NODE: "node",
  EDGE: "edge",
} as const);

export type GraphElementKind =
  (typeof GRAPH_ELEMENT_KIND)[keyof typeof GRAPH_ELEMENT_KIND];

/**
 * Result of checking whether a graph element permits a structural operation.
 */
export interface GraphCapabilityCheck {
  readonly allowed: boolean;
  readonly reason?: string;
}

/**
 * Creates a permissive {@link GraphCapabilityCheck} result.
 */
export function allowGraphCapability(): GraphCapabilityCheck {
  return { allowed: true };
}

/**
 * Creates a denied {@link GraphCapabilityCheck} result with an explicit reason.
 */
export function denyGraphCapability(reason: string): GraphCapabilityCheck {
  return { allowed: false, reason };
}

/**
 * Severity levels for node and edge validation issues.
 */
export const GRAPH_VALIDATION_SEVERITY = Object.freeze({
  ERROR: "error",
  WARNING: "warning",
} as const);

export type GraphValidationSeverity =
  (typeof GRAPH_VALIDATION_SEVERITY)[keyof typeof GRAPH_VALIDATION_SEVERITY];

/**
 * Visual intent variants for graph node and edge actions.
 */
export const GRAPH_ACTION_VARIANT = Object.freeze({
  DEFAULT: "default",
  DANGER: "danger",
} as const);

export type GraphActionVariant =
  (typeof GRAPH_ACTION_VARIANT)[keyof typeof GRAPH_ACTION_VARIANT];

/**
 * Layout dimensions of a graph node in canvas coordinates.
 */
export interface GraphSize {
  readonly width: number;
  readonly height: number;
}

/**
 * Descriptive metadata for a registered graph node or edge type.
 */
export interface GraphElementMetadata {
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly badge?: string;
}

export type GraphNodeMetadata = GraphElementMetadata;
export type GraphEdgeMetadata = GraphElementMetadata;

/**
 * Single validation diagnostic reported for a node or edge instance.
 */
export interface GraphValidationIssue {
  readonly message: string;
  readonly severity?: GraphValidationSeverity;
  readonly field?: string;
  readonly code?: string;
}

/**
 * Aggregate validation outcome for a node or edge instance.
 */
export interface GraphValidationResult {
  readonly isValid: boolean;
  readonly issues: readonly GraphValidationIssue[];
}

/**
 * Builds a frozen {@link GraphValidationResult} from an issue list.
 * Warnings alone do not mark the element invalid.
 */
export function createGraphValidationResult(
  issues: readonly GraphValidationIssue[] = [],
): GraphValidationResult {
  const normalizedIssues = Object.freeze([...issues]);
  const hasError = normalizedIssues.some(
    (issue) =>
      (issue.severity ?? GRAPH_VALIDATION_SEVERITY.ERROR) ===
      GRAPH_VALIDATION_SEVERITY.ERROR,
  );
  return Object.freeze({
    isValid: !hasError,
    issues: normalizedIssues,
  });
}

/**
 * Action descriptor exposed by a graph node or edge handler.
 */
export interface GraphAction<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TContext = any,
> {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly variant?: GraphActionVariant;
  readonly disabled?: boolean;
  readonly testId?: string;
  readonly execute: (data: TData, context: TContext) => void | Promise<void>;
}

/**
 * Svelte component rendered on a `@xyflow/svelte` canvas for a graph element.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type GraphCanvasComponent = Component<any>;

/**
 * Svelte component rendered on the `@xyflow/svelte` canvas for a node.
 */
export type GraphNodeCanvasComponent = GraphCanvasComponent;

/**
 * Svelte component rendered on the `@xyflow/svelte` canvas for an edge.
 */
export type GraphEdgeCanvasComponent = GraphCanvasComponent;

/**
 * Optional Svelte component rendered in an inspector/drawer to configure an element.
 */
export type GraphConfigComponent = GraphCanvasComponent;

/**
 * Selection and hover inputs passed to a node handler's highlight resolver.
 */
export interface GraphNodeHighlightInput<TData = unknown> {
  readonly nodeId: string;
  readonly selectedId?: string | null;
  readonly hoveredNodeIds?: ReadonlySet<string> | null;
  readonly hoveredEdgeIds?: ReadonlySet<string> | null;
  readonly connectedEdgeIds?: readonly string[];
  readonly connectedToSelected?: boolean;
  readonly connectedToHovered?: boolean;
  readonly data?: TData;
}

/**
 * Visual highlight state derived for a node on the canvas.
 */
export interface GraphNodeHighlightState {
  readonly isSelected: boolean;
  readonly isHovered: boolean;
  readonly isConnected: boolean;
  readonly isHighlighted: boolean;
}

/**
 * Default node highlight resolver based on direct selection, direct hover,
 * and incident edge/node connections.
 */
export function resolveDefaultNodeHighlight(
  input: GraphNodeHighlightInput,
): GraphNodeHighlightState {
  const isSelected =
    input.selectedId !== undefined &&
    input.selectedId !== null &&
    input.selectedId === input.nodeId;
  const isHovered = Boolean(input.hoveredNodeIds?.has(input.nodeId));
  const isConnected = Boolean(
    input.connectedToSelected || input.connectedToHovered,
  );
  return {
    isSelected,
    isHovered,
    isConnected,
    isHighlighted: isSelected || isHovered || isConnected,
  };
}

/**
 * Outgoing trigger option advertised by a node handler when resolving add options.
 */
export interface GraphAddTriggerOption<TEdgeData = unknown> {
  readonly id: string;
  readonly edgeType: string;
  readonly label: string;
  readonly description?: string;
  readonly edgeData?: TEdgeData;
}

/**
 * Inputs passed to a node handler to describe addable outgoing branches/targets.
 */
export interface GraphNodeAddOptionsInput<TData = unknown> {
  readonly nodeId: string;
  readonly data: TData;
  readonly outgoingEdges: readonly {
    readonly id: string;
    readonly type: string;
    readonly target: string;
    readonly targetType: string;
    readonly data: unknown;
  }[];
}

/**
 * Outgoing branch and add-mode capabilities advertised by a source node handler.
 */
export interface GraphNodeAddOptionsDescriptor<TEdgeData = unknown> {
  readonly canAddOutgoing: boolean;
  readonly reason?: string;
  readonly allowedTriggers: readonly GraphAddTriggerOption<TEdgeData>[];
  readonly defaultTriggerId?: string;
  readonly allowInsert?: boolean;
  readonly allowParallel?: boolean;
  readonly allowExistingTargets?: boolean;
}

/**
 * Template option advertised by a node handler for creating a new node.
 */
export interface GraphNodeCreateOption<TData = unknown> {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
  readonly category?: string;
  readonly defaultData: TData;
}

/**
 * Inputs passed to a target node handler when evaluating an incoming edge.
 */
export interface GraphIncomingConnectionInput<TData = unknown> {
  readonly targetId: string;
  readonly targetData: TData;
  readonly sourceId: string;
  readonly sourceType: string;
  readonly sourceData: unknown;
  readonly edgeType: string;
  readonly edgeData: unknown;
}

/**
 * Inputs passed to a node handler when evaluating container membership.
 */
export interface GraphContainerJoinInput<TData = unknown> {
  readonly nodeId: string;
  readonly data: TData;
  readonly containerId: string;
  readonly containerType: string;
  readonly containerData: unknown;
}

/**
 * Layout configuration overrides exposed by a container node handler.
 */
export interface GraphContainerLayoutConfig {
  readonly direction: GraphLayoutDirection;
  readonly headerHeight: number;
  readonly paddingTop: number;
  readonly paddingX: number;
  readonly paddingBottom: number;
  readonly innerHorizontalGap: number;
  readonly innerVerticalGap: number;
  readonly backEdgeMarginBottom: number;
}

/**
 * Minimal node snapshot passed to container eligibility hooks.
 */
export interface GraphContainerNodeRef {
  readonly id: string;
  readonly type: string;
  readonly parentId?: string | null;
  readonly data: unknown;
}

/**
 * Minimal edge snapshot passed to container eligibility hooks.
 */
export interface GraphContainerEdgeRef {
  readonly id: string;
  readonly type: string;
  readonly source: string;
  readonly target: string;
  readonly data: unknown;
}

/**
 * Inputs passed to a container handler to verify whether a candidate node can join.
 */
export interface GraphContainerEligibilityInput<TContainerData = unknown> {
  readonly containerId: string;
  readonly containerData: TContainerData;
  readonly candidateNode: GraphContainerNodeRef;
  readonly nodes: readonly GraphContainerNodeRef[];
  readonly edges: readonly GraphContainerEdgeRef[];
  readonly memberNodeIds: ReadonlySet<string>;
}

/**
 * Inputs passed to a container handler when members are added or removed.
 */
export interface GraphContainerReconcileInput<TContainerData = unknown> {
  readonly containerId: string;
  readonly containerData: TContainerData;
  readonly addedMemberIds: readonly string[];
  readonly removedMemberIds: readonly string[];
  readonly remainingMemberIds: readonly string[];
}

/**
 * Abstract contract implemented by every graph node type handler.
 */
export interface GraphNodeHandler<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TContext = any,
  TType extends string = string,
> {
  readonly type: TType;
  readonly metadata: GraphNodeMetadata;
  readonly getLayoutSize: (data: TData, context: TContext) => GraphSize;
  readonly validate: (data: TData, context: TContext) => GraphValidationResult;
  readonly getActions: (
    data: TData,
    context: TContext,
  ) => readonly GraphAction<TData, TContext>[];
  readonly canvasComponent: GraphNodeCanvasComponent;
  readonly configComponent?: GraphConfigComponent;
  readonly isRoot?: boolean;
  readonly isContainer?: boolean;
  readonly canBeOrphaned?: boolean;
  readonly canBridgeOnRemove?: boolean;
  readonly getTitle?: (data: TData, context: TContext) => string;
  readonly getHighlightState?: (
    input: GraphNodeHighlightInput<TData>,
    context: TContext,
  ) => GraphNodeHighlightState;
  readonly createDefaultData?: (
    context: TContext,
    params?: Record<string, unknown>,
  ) => TData;
  readonly updateData?: (
    data: TData,
    patch: unknown,
    context: TContext,
  ) => TData;
  readonly canRemove?: (data: TData, context: TContext) => GraphCapabilityCheck;
  readonly getAddOptions?: (
    input: GraphNodeAddOptionsInput<TData>,
    context: TContext,
  ) => GraphNodeAddOptionsDescriptor;
  readonly getCreateOptions?: (
    context: TContext,
  ) => readonly GraphNodeCreateOption<TData>[];
  readonly canAcceptIncoming?: (
    input: GraphIncomingConnectionInput<TData>,
    context: TContext,
  ) => GraphCapabilityCheck;
  readonly canJoinContainer?: (
    input: GraphContainerJoinInput<TData>,
    context: TContext,
  ) => GraphCapabilityCheck;
  readonly checkMemberEligibility?: (
    input: GraphContainerEligibilityInput<TData>,
    context: TContext,
  ) => GraphCapabilityCheck;
  readonly reconcileContainer?: (
    input: GraphContainerReconcileInput<TData>,
    context: TContext,
  ) => TData;
  readonly getContainerLayoutConfig?: (
    data: TData,
    context: TContext,
  ) => Partial<GraphContainerLayoutConfig>;
}

/**
 * Axis-aligned obstacle rectangle in canvas coordinates used for edge routing.
 */
export interface GraphObstacleRect {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Geometry and payload inputs passed to an edge handler's path router.
 */
export interface GraphEdgePathInput<TData = unknown> {
  readonly edgeId?: string;
  readonly sourceX: number;
  readonly sourceY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly sourcePosition: Position;
  readonly targetPosition: Position;
  readonly data?: TData;
  readonly routedPath?: GraphEdgePath;
  readonly obstacles?: readonly GraphObstacleRect[];
}

/**
 * Computed SVG path and label coordinates returned by an edge path router.
 */
export interface GraphEdgePath {
  readonly path: string;
  readonly labelX: number;
  readonly labelY: number;
}

/**
 * Selection and hover inputs passed to an edge handler's highlight resolver.
 */
export interface GraphEdgeHighlightInput<TData = unknown> {
  readonly edgeId: string;
  readonly sourceId?: string | null;
  readonly targetId: string;
  readonly selectedId?: string | null;
  readonly hoveredNodeIds?: ReadonlySet<string> | null;
  readonly hoveredEdgeIds?: ReadonlySet<string> | null;
  readonly data?: TData;
}

/**
 * Visual highlight state derived for an edge on the canvas.
 */
export interface GraphEdgeHighlightState {
  readonly isSelected: boolean;
  readonly isIncoming: boolean;
  readonly isHovered: boolean;
  readonly isHighlighted: boolean;
}

/**
 * Default edge highlight resolver based on direct selection, incoming target
 * selection, and edge or endpoint node hover state.
 */
export function resolveDefaultEdgeHighlight(
  input: GraphEdgeHighlightInput,
): GraphEdgeHighlightState {
  const selectedId = input.selectedId ?? null;
  const isSelected = selectedId !== null && selectedId === input.edgeId;
  const isIncoming = selectedId !== null && selectedId === input.targetId;
  const isHovered = isFlowEdgeHovered({
    edgeId: input.edgeId,
    sourceId: input.sourceId,
    targetId: input.targetId,
    hoveredNodeIds: input.hoveredNodeIds,
    hoveredEdgeIds: input.hoveredEdgeIds,
  });
  return {
    isSelected,
    isIncoming,
    isHovered,
    isHighlighted: isSelected || isIncoming || isHovered,
  };
}

/**
 * Inputs passed to an edge handler to check if an edge connection is permitted.
 */
export interface GraphEdgeConnectInput<TEdgeData = unknown> {
  readonly sourceId: string;
  readonly sourceType: string;
  readonly sourceData: unknown;
  readonly targetId: string;
  readonly targetType: string;
  readonly targetData: unknown;
  readonly edgeData: TEdgeData;
}

/**
 * Inputs passed to an edge handler's optional layout hint hook.
 */
export interface GraphEdgeLayoutHintsInput<TEdgeData = unknown> {
  readonly edgeId: string;
  readonly sourceId: string;
  readonly targetId: string;
  readonly sourceParentId: string | null;
  readonly targetParentId: string | null;
  readonly isBackEdge: boolean;
  readonly data: TEdgeData;
}

/**
 * Optional layout routing hints returned by an edge handler.
 */
export interface GraphEdgeLayoutHints {
  readonly sourceHandle?: string;
  readonly targetHandle?: string;
  readonly participateInLayout?: boolean;
  readonly isBackEdge?: boolean;
  readonly isInternalContainerEdge?: boolean;
  readonly isContainerExitEdge?: boolean;
}

/**
 * Abstract contract implemented by every graph edge type handler.
 */
export interface GraphEdgeHandler<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TData = any,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TContext = any,
  TType extends string = string,
> {
  readonly type: TType;
  readonly metadata: GraphEdgeMetadata;
  readonly routePath: (
    input: GraphEdgePathInput<TData>,
    context: TContext,
  ) => GraphEdgePath;
  readonly getHighlightState: (
    input: GraphEdgeHighlightInput<TData>,
    context: TContext,
  ) => GraphEdgeHighlightState;
  readonly validate: (data: TData, context: TContext) => GraphValidationResult;
  readonly getActions: (
    data: TData,
    context: TContext,
  ) => readonly GraphAction<TData, TContext>[];
  readonly canvasComponent: GraphEdgeCanvasComponent;
  readonly configComponent?: GraphConfigComponent;
  readonly allowParallel?: boolean;
  readonly getTitle?: (data: TData, context: TContext) => string;
  readonly createDefaultData?: (
    context: TContext,
    params?: Record<string, unknown>,
  ) => TData;
  readonly updateData?: (
    data: TData,
    patch: unknown,
    context: TContext,
  ) => TData;
  readonly canConnect?: (
    input: GraphEdgeConnectInput<TData>,
    context: TContext,
  ) => GraphCapabilityCheck;
  readonly isEquivalent?: (a: TData, b: TData) => boolean;
  readonly getLayoutHints?: (
    input: GraphEdgeLayoutHintsInput<TData>,
    context: TContext,
  ) => GraphEdgeLayoutHints;
}
